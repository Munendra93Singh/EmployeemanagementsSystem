import { ROLES } from './UserService.mjs';

function diffMinutes(startIso, endIso) {
  if (!startIso || !endIso) return 0;
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return 0;
  return Math.round((end - start) / 60000);
}

function parseClockMinutes(hhmm) {
  const [h, m] = String(hhmm || '09:30').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function localClockMinutes(isoString) {
  const d = new Date(isoString);
  return d.getHours() * 60 + d.getMinutes();
}

export class AttendanceService {
  constructor(xmlService, employeeService, settingsService, auditService, wsHub = null) {
    this.xml = xmlService;
    this.employees = employeeService;
    this.settings = settingsService;
    this.audit = auditService;
    this.wsHub = wsHub;
  }

  setWsHub(wsHub) {
    this.wsHub = wsHub;
  }

  #filePathFor(employeeId, monthKey) {
    return `Attendance/${employeeId}/${monthKey}.xml`;
  }

  async getMonthlyAttendance(employeeId, monthKey = new Date().toISOString().slice(0, 7)) {
    const filePath = this.#filePathFor(employeeId, monthKey);
    const doc = await this.xml.readXmlFile(filePath, {
      defaultValue: { MonthlyAttendance: { EmployeeId: employeeId, Month: monthKey, Record: [] } },
    });
    const records = this.xml.ensureArray(doc?.MonthlyAttendance?.Record);
    return {
      employeeId,
      month: monthKey,
      records,
      summary: this.#summarizeMonth(records),
    };
  }

  async getDailyAttendanceForAll(dateStr = new Date().toISOString().slice(0, 10), viewer = null) {
    const monthKey = dateStr.slice(0, 7);
    const { items: employees } = await this.employees.listEmployees({ page: 1, pageSize: 500 }, viewer);

    const results = [];
    for (const emp of employees) {
      const monthly = await this.getMonthlyAttendance(emp.EmployeeId, monthKey);
      const dayRecord = monthly.records.find((r) => r.Date === dateStr) || null;
      results.push({
        EmployeeId: emp.EmployeeId,
        Name: emp.Name,
        Department: emp.Department,
        ManagerId: emp.ManagerId,
        Date: dateStr,
        CheckInTime: dayRecord?.CheckInTime || '',
        CheckOutTime: dayRecord?.CheckOutTime || '',
        TotalOfficeMinutes: Number(dayRecord?.TotalOfficeMinutes || 0),
        TotalBreakMinutes: Number(dayRecord?.TotalBreakMinutes || 0),
        ActualWorkingMinutes: Number(dayRecord?.ActualWorkingMinutes || 0),
        LateArrival: dayRecord?.LateArrival === 'true',
        EarlyDeparture: dayRecord?.EarlyDeparture === 'true',
        Status: dayRecord?.Status || 'NotCheckedIn',
        WorkActivityNote: dayRecord?.WorkActivityNote || '',
        CorrectionStatus: dayRecord?.CorrectionStatus || '',
      });
    }
    return results;
  }

  async checkIn(employeeId, { timestamp = new Date().toISOString(), activityNote = '' } = {}, actor = null) {
    const emp = await this.employees.getEmployeeById(employeeId);
    if (!emp) throw new Error(`Employee ${employeeId} not found`);

    const dateStr = timestamp.slice(0, 10);
    const monthKey = timestamp.slice(0, 7);
    const cfg = await this.settings.getSettings();
    const shiftStartMin = parseClockMinutes(cfg.ShiftStartTime) + Number(cfg.LateGraceMinutes || 15);
    const arrivalMin = localClockMinutes(timestamp);
    const isLate = arrivalMin > shiftStartMin;

    let savedRecord = null;
    await this.xml.updateXmlFile(
      this.#filePathFor(employeeId, monthKey),
      (doc) => {
        const records = this.xml.ensureArray(doc?.MonthlyAttendance?.Record);
        const existingIdx = records.findIndex((r) => r.Date === dateStr);
        if (existingIdx >= 0 && records[existingIdx].CheckInTime && !records[existingIdx].CheckOutTime) {
          throw new Error('Employee is already checked in for today');
        }

        const record = {
          AttendanceId: existingIdx >= 0 ? records[existingIdx].AttendanceId : `ATT-${employeeId}-${dateStr}`,
          EmployeeId: employeeId,
          Date: dateStr,
          CheckInTime: timestamp,
          CheckOutTime: existingIdx >= 0 ? records[existingIdx].CheckOutTime || '' : '',
          TotalOfficeMinutes: existingIdx >= 0 ? records[existingIdx].TotalOfficeMinutes || '0' : '0',
          TotalBreakMinutes: existingIdx >= 0 ? records[existingIdx].TotalBreakMinutes || '0' : '0',
          ActualWorkingMinutes: existingIdx >= 0 ? records[existingIdx].ActualWorkingMinutes || '0' : '0',
          LateArrival: String(isLate),
          EarlyDeparture: 'false',
          Status: 'CheckedIn',
          WorkActivityNote: String(activityNote || 'Active work session'),
          CorrectionStatus: '',
          CorrectionReason: '',
          UpdatedAt: new Date().toISOString(),
        };

        if (existingIdx >= 0) records[existingIdx] = record;
        else records.push(record);
        savedRecord = record;

        return {
          MonthlyAttendance: {
            EmployeeId: employeeId,
            Month: monthKey,
            UpdatedAt: new Date().toISOString(),
            Record: records,
          },
        };
      },
      { defaultValue: { MonthlyAttendance: { EmployeeId: employeeId, Month: monthKey, Record: [] } } },
    );

    if (this.audit) {
      await this.audit.log({
        actorUserId: actor?.userId || emp.UserId,
        actorRole: actor?.role || emp.Role,
        action: 'ATTENDANCE_CHECK_IN',
        targetType: 'Attendance',
        targetId: savedRecord.AttendanceId,
        details: `Date=${dateStr}, Late=${isLate}`,
      });
    }

    this.#broadcastAttendance(emp, savedRecord);
    return savedRecord;
  }

  async checkOut(employeeId, { timestamp = new Date().toISOString(), activityNote = '' } = {}, actor = null) {
    const emp = await this.employees.getEmployeeById(employeeId);
    if (!emp) throw new Error(`Employee ${employeeId} not found`);

    const dateStr = timestamp.slice(0, 10);
    const monthKey = timestamp.slice(0, 7);
    const cfg = await this.settings.getSettings();
    const shiftEndMin = parseClockMinutes(cfg.ShiftEndTime);
    const outMin = localClockMinutes(timestamp);
    const isEarly = outMin < shiftEndMin;

    let savedRecord = null;
    await this.xml.updateXmlFile(
      this.#filePathFor(employeeId, monthKey),
      (doc) => {
        const records = this.xml.ensureArray(doc?.MonthlyAttendance?.Record);
        const idx = records.findIndex((r) => r.Date === dateStr);
        if (idx < 0 || !records[idx].CheckInTime) {
          throw new Error('No check-in found for today');
        }

        const current = records[idx];
        const totalOfficeMinutes = diffMinutes(current.CheckInTime, timestamp);
        const totalBreakMinutes = Number(current.TotalBreakMinutes || 0);
        const actualWorkingMinutes = Math.max(0, totalOfficeMinutes - totalBreakMinutes);

        savedRecord = {
          ...current,
          CheckOutTime: timestamp,
          TotalOfficeMinutes: String(totalOfficeMinutes),
          TotalBreakMinutes: String(totalBreakMinutes),
          ActualWorkingMinutes: String(actualWorkingMinutes),
          EarlyDeparture: String(isEarly),
          Status: 'CheckedOut',
          WorkActivityNote: activityNote ? String(activityNote) : current.WorkActivityNote,
          UpdatedAt: new Date().toISOString(),
        };
        records[idx] = savedRecord;

        return {
          MonthlyAttendance: {
            EmployeeId: employeeId,
            Month: monthKey,
            UpdatedAt: new Date().toISOString(),
            Record: records,
          },
        };
      },
      { defaultValue: { MonthlyAttendance: { EmployeeId: employeeId, Month: monthKey, Record: [] } } },
    );

    if (this.audit) {
      await this.audit.log({
        actorUserId: actor?.userId || emp.UserId,
        actorRole: actor?.role || emp.Role,
        action: 'ATTENDANCE_CHECK_OUT',
        targetType: 'Attendance',
        targetId: savedRecord.AttendanceId,
        details: `Office=${savedRecord.TotalOfficeMinutes}m, Break=${savedRecord.TotalBreakMinutes}m, Work=${savedRecord.ActualWorkingMinutes}m`,
      });
    }

    this.#broadcastAttendance(emp, savedRecord);
    return savedRecord;
  }

  async addBreakMinutesToDay(employeeId, dateStr, breakMinutesAdded) {
    const monthKey = dateStr.slice(0, 7);
    const emp = await this.employees.getEmployeeById(employeeId);
    let savedRecord = null;

    await this.xml.updateXmlFile(
      this.#filePathFor(employeeId, monthKey),
      (doc) => {
        const records = this.xml.ensureArray(doc?.MonthlyAttendance?.Record);
        const idx = records.findIndex((r) => r.Date === dateStr);
        if (idx < 0) return doc;

        const current = records[idx];
        const nextBreak = Number(current.TotalBreakMinutes || 0) + Number(breakMinutesAdded || 0);
        const refEnd = current.CheckOutTime || new Date().toISOString();
        const officeMin = current.CheckInTime ? diffMinutes(current.CheckInTime, refEnd) : 0;
        const workingMin = Math.max(0, officeMin - nextBreak);

        savedRecord = {
          ...current,
          TotalBreakMinutes: String(nextBreak),
          TotalOfficeMinutes: String(officeMin),
          ActualWorkingMinutes: String(workingMin),
          UpdatedAt: new Date().toISOString(),
        };
        records[idx] = savedRecord;
        return {
          MonthlyAttendance: {
            EmployeeId: employeeId,
            Month: monthKey,
            UpdatedAt: new Date().toISOString(),
            Record: records,
          },
        };
      },
      { defaultValue: { MonthlyAttendance: { EmployeeId: employeeId, Month: monthKey, Record: [] } } },
    );

    if (savedRecord && emp) {
      this.#broadcastAttendance(emp, savedRecord);
    }
    return savedRecord;
  }

  /**
   * Allows legitimate employee attendance/activity corrections instead of automated penalties.
   */
  async submitCorrection(employeeId, { date, checkInTime, checkOutTime, reason, workActivityNote }, actor) {
    const emp = await this.employees.getEmployeeById(employeeId);
    if (!emp) throw new Error(`Employee ${employeeId} not found`);

    const dateStr = String(date || new Date().toISOString().slice(0, 10));
    const monthKey = dateStr.slice(0, 7);
    let updated = null;

    await this.xml.updateXmlFile(
      this.#filePathFor(employeeId, monthKey),
      (doc) => {
        const records = this.xml.ensureArray(doc?.MonthlyAttendance?.Record);
        const idx = records.findIndex((r) => r.Date === dateStr);
        const base = idx >= 0
          ? records[idx]
          : {
              AttendanceId: `ATT-${employeeId}-${dateStr}`,
              EmployeeId: employeeId,
              Date: dateStr,
              CheckInTime: '',
              CheckOutTime: '',
              TotalOfficeMinutes: '0',
              TotalBreakMinutes: '0',
              ActualWorkingMinutes: '0',
              LateArrival: 'false',
              EarlyDeparture: 'false',
              Status: 'CorrectionRequested',
              WorkActivityNote: '',
            };

        const nextIn = checkInTime || base.CheckInTime;
        const nextOut = checkOutTime || base.CheckOutTime;
        const officeMin = nextIn && nextOut ? diffMinutes(nextIn, nextOut) : Number(base.TotalOfficeMinutes || 0);
        const breakMin = Number(base.TotalBreakMinutes || 0);
        const workMin = Math.max(0, officeMin - breakMin);

        updated = {
          ...base,
          CheckInTime: nextIn,
          CheckOutTime: nextOut,
          TotalOfficeMinutes: String(officeMin),
          ActualWorkingMinutes: String(workMin),
          WorkActivityNote: String(workActivityNote || base.WorkActivityNote || ''),
          CorrectionStatus: 'PendingReview',
          CorrectionReason: String(reason || ''),
          UpdatedAt: new Date().toISOString(),
        };

        if (idx >= 0) records[idx] = updated;
        else records.push(updated);

        return {
          MonthlyAttendance: {
            EmployeeId: employeeId,
            Month: monthKey,
            UpdatedAt: new Date().toISOString(),
            Record: records,
          },
        };
      },
      { defaultValue: { MonthlyAttendance: { EmployeeId: employeeId, Month: monthKey, Record: [] } } },
    );

    if (this.audit) {
      await this.audit.log({
        actorUserId: actor?.userId,
        actorRole: actor?.role,
        action: 'ATTENDANCE_CORRECTION_SUBMITTED',
        targetType: 'Attendance',
        targetId: updated.AttendanceId,
        details: `Reason=${reason || 'Employee adjustment'}`,
      });
    }

    return updated;
  }

  #summarizeMonth(records) {
    let totalOfficeMinutes = 0;
    let totalBreakMinutes = 0;
    let actualWorkingMinutes = 0;
    let lateDays = 0;
    let earlyDepartures = 0;

    for (const r of records) {
      totalOfficeMinutes += Number(r.TotalOfficeMinutes || 0);
      totalBreakMinutes += Number(r.TotalBreakMinutes || 0);
      actualWorkingMinutes += Number(r.ActualWorkingMinutes || 0);
      if (r.LateArrival === 'true') lateDays += 1;
      if (r.EarlyDeparture === 'true') earlyDepartures += 1;
    }

    return {
      daysPresent: records.length,
      totalOfficeMinutes,
      totalBreakMinutes,
      actualWorkingMinutes,
      lateDays,
      earlyDepartures,
    };
  }

  #broadcastAttendance(emp, record) {
    if (!this.wsHub) return;
    this.wsHub.broadcastAuthorized({
      type: 'attendance.updated',
      timestamp: new Date().toISOString(),
      payload: {
        employeeId: emp.EmployeeId,
        employeeName: emp.Name,
        managerId: emp.ManagerId,
        record,
      },
      targetRoles: [ROLES.SUPER_ADMIN, ROLES.ADMIN],
      targetManagerIds: emp.ManagerId ? [emp.ManagerId] : [],
      targetEmployeeId: emp.EmployeeId,
    });
  }
}
