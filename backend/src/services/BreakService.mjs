import { ROLES } from './UserService.mjs';

export class BreakService {
  constructor(
    xmlService,
    employeeService,
    attendanceService,
    notificationService,
    settingsService,
    auditService,
    wsHub = null,
  ) {
    this.xml = xmlService;
    this.employees = employeeService;
    this.attendance = attendanceService;
    this.notifications = notificationService;
    this.settings = settingsService;
    this.audit = auditService;
    this.wsHub = wsHub;
  }

  setWsHub(wsHub) {
    this.wsHub = wsHub;
  }

  #filePathFor(employeeId, monthKey) {
    return `Breaks/${employeeId}/${monthKey}.xml`;
  }

  async listBreaks(employeeId, monthKey = new Date().toISOString().slice(0, 7)) {
    const doc = await this.xml.readXmlFile(this.#filePathFor(employeeId, monthKey), {
      defaultValue: { MonthlyBreaks: { EmployeeId: employeeId, Month: monthKey, BreakRecord: [] } },
    });
    return this.xml.ensureArray(doc?.MonthlyBreaks?.BreakRecord);
  }

  async startBreak(employeeId, { breakType = 'RestBreak', notes = '' } = {}, actor = null) {
    const emp = await this.employees.getEmployeeById(employeeId);
    if (!emp) throw new Error(`Employee ${employeeId} not found`);

    const now = new Date();
    const nowIso = now.toISOString();
    const monthKey = nowIso.slice(0, 7);
    const dateStr = nowIso.slice(0, 10);
    const breakId = await this.xml.generateUniqueId('BRK', 4);

    let createdBreak = null;
    await this.xml.updateXmlFile(
      this.#filePathFor(employeeId, monthKey),
      (doc) => {
        const list = this.xml.ensureArray(doc?.MonthlyBreaks?.BreakRecord);
        const active = list.find((b) => b.Status === 'Active');
        if (active) {
          throw new Error('Employee already has an active break in progress');
        }
        createdBreak = {
          BreakId: breakId,
          EmployeeId: employeeId,
          Date: dateStr,
          BreakType: String(breakType || 'RestBreak'),
          StartTime: nowIso,
          EndTime: '',
          DurationMinutes: '0',
          Status: 'Active',
          Notes: String(notes || ''),
        };
        list.push(createdBreak);
        return {
          MonthlyBreaks: {
            EmployeeId: employeeId,
            Month: monthKey,
            UpdatedAt: nowIso,
            BreakRecord: list,
          },
        };
      },
      { defaultValue: { MonthlyBreaks: { EmployeeId: employeeId, Month: monthKey, BreakRecord: [] } } },
    );

    if (this.audit) {
      await this.audit.log({
        actorUserId: actor?.userId || emp.UserId,
        actorRole: actor?.role || emp.Role,
        action: 'BREAK_STARTED',
        targetType: 'Break',
        targetId: breakId,
        details: `Employee=${employeeId}, Type=${breakType}`,
      });
    }

    if (this.wsHub) {
      this.wsHub.broadcastAuthorized({
        type: 'break.started',
        timestamp: nowIso,
        payload: { employeeId, employeeName: emp.Name, managerId: emp.ManagerId, breakRecord: createdBreak },
        targetRoles: [ROLES.SUPER_ADMIN, ROLES.ADMIN],
        targetManagerIds: emp.ManagerId ? [emp.ManagerId] : [],
        targetEmployeeId: employeeId,
      });
    }

    return createdBreak;
  }

  async completeBreak(employeeId, { breakId = '' } = {}, actor = null) {
    const emp = await this.employees.getEmployeeById(employeeId);
    if (!emp) throw new Error(`Employee ${employeeId} not found`);

    const nowIso = new Date().toISOString();
    const monthKey = nowIso.slice(0, 7);
    let completedBreak = null;

    await this.xml.updateXmlFile(
      this.#filePathFor(employeeId, monthKey),
      (doc) => {
        const list = this.xml.ensureArray(doc?.MonthlyBreaks?.BreakRecord);
        const idx = breakId
          ? list.findIndex((b) => b.BreakId === breakId && b.Status === 'Active')
          : list.findIndex((b) => b.Status === 'Active');

        if (idx < 0) {
          throw new Error('No active break found to complete');
        }

        const current = list[idx];
        const durationMin = Math.max(
          1,
          Math.round((new Date(nowIso).getTime() - new Date(current.StartTime).getTime()) / 60000),
        );

        completedBreak = {
          ...current,
          EndTime: nowIso,
          DurationMinutes: String(durationMin),
          Status: 'Completed',
        };
        list[idx] = completedBreak;

        return {
          MonthlyBreaks: {
            EmployeeId: employeeId,
            Month: monthKey,
            UpdatedAt: nowIso,
            BreakRecord: list,
          },
        };
      },
      { defaultValue: { MonthlyBreaks: { EmployeeId: employeeId, Month: monthKey, BreakRecord: [] } } },
    );

    await this.attendance.addBreakMinutesToDay(
      employeeId,
      completedBreak.Date,
      Number(completedBreak.DurationMinutes),
    );

    if (this.audit) {
      await this.audit.log({
        actorUserId: actor?.userId || emp.UserId,
        actorRole: actor?.role || emp.Role,
        action: 'BREAK_COMPLETED',
        targetType: 'Break',
        targetId: completedBreak.BreakId,
        details: `Duration=${completedBreak.DurationMinutes}m`,
      });
    }

    if (this.wsHub) {
      this.wsHub.broadcastAuthorized({
        type: 'break.completed',
        timestamp: nowIso,
        payload: { employeeId, employeeName: emp.Name, managerId: emp.ManagerId, breakRecord: completedBreak },
        targetRoles: [ROLES.SUPER_ADMIN, ROLES.ADMIN],
        targetManagerIds: emp.ManagerId ? [emp.ManagerId] : [],
        targetEmployeeId: employeeId,
      });
    }

    return completedBreak;
  }

  /**
   * Checks whether an employee has worked continuously past the configured threshold (default 60 min)
   * and emits a polite 5-minute break reminder alert.
   */
  async evaluateContinuousWorkReminder(employeeId, { simulatedContinuousMinutes = null } = {}, actor = null) {
    const emp = await this.employees.getEmployeeById(employeeId);
    if (!emp) throw new Error(`Employee ${employeeId} not found`);

    const cfg = await this.settings.getSettings();
    const thresholdMinutes = Number(cfg.ContinuousWorkReminderMinutes || 60);
    const suggestedBreakMinutes = Number(cfg.SuggestedBreakMinutes || 5);

    const today = new Date().toISOString().slice(0, 10);
    const monthKey = today.slice(0, 7);

    let continuousMinutes = simulatedContinuousMinutes;
    if (continuousMinutes === null || continuousMinutes === undefined) {
      const monthlyAtt = await this.attendance.getMonthlyAttendance(employeeId, monthKey);
      const todayAtt = monthlyAtt.records.find((r) => r.Date === today);
      if (!todayAtt || !todayAtt.CheckInTime || todayAtt.CheckOutTime) {
        return { reminderTriggered: false, continuousMinutes: 0, thresholdMinutes };
      }

      const breaks = await this.listBreaks(employeeId, monthKey);
      const todayBreaks = breaks.filter((b) => b.Date === today);
      if (todayBreaks.some((b) => b.Status === 'Active')) {
        return { reminderTriggered: false, continuousMinutes: 0, thresholdMinutes };
      }

      const lastBreakEnd = todayBreaks
        .filter((b) => b.EndTime)
        .map((b) => new Date(b.EndTime).getTime())
        .sort((a, b) => b - a)[0];

      const workSinceMs = lastBreakEnd || new Date(todayAtt.CheckInTime).getTime();
      continuousMinutes = Math.floor((Date.now() - workSinceMs) / 60000);
    }

    if (Number(continuousMinutes) >= thresholdMinutes) {
      const message = `Hello ${emp.Name}, you have completed one hour of continuous work. Please take a five-minute break.`;
      const alert = await this.notifications.createAlert(
        {
          type: 'BREAK_REMINDER',
          severity: 'Info',
          employeeId: emp.EmployeeId,
          employeeName: emp.Name,
          managerId: emp.ManagerId || '',
          title: `${suggestedBreakMinutes}-Minute Break Reminder`,
          message,
          requiresHumanVerification: false,
          source: 'WellnessTimer',
        },
        actor,
      );
      return {
        reminderTriggered: true,
        continuousMinutes: Number(continuousMinutes),
        thresholdMinutes,
        alert,
      };
    }

    return {
      reminderTriggered: false,
      continuousMinutes: Number(continuousMinutes),
      thresholdMinutes,
    };
  }
}
