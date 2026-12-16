import { ROLES } from './UserService.mjs';

export class MonitoringService {
  constructor(xmlService, employeeService, notificationService, settingsService, auditService, wsHub = null) {
    this.xml = xmlService;
    this.employees = employeeService;
    this.notifications = notificationService;
    this.settings = settingsService;
    this.audit = auditService;
    this.wsHub = wsHub;
    this.liveStatusPath = 'Monitoring/LiveStatus.xml';
    this.eventsPath = 'Monitoring/MonitoringEvents.xml';
    this.consentPath = 'Monitoring/ConsentRecords.xml';
  }

  setWsHub(wsHub) {
    this.wsHub = wsHub;
  }

  async getMonitoringOverview(viewer = null) {
    const { items: employees } = await this.employees.listEmployees({ page: 1, pageSize: 500 }, viewer);
    const allowedIds = new Set(employees.map((e) => e.EmployeeId));

    const statusDoc = await this.xml.readXmlFile(this.liveStatusPath, {
      defaultValue: { LiveStatusBoard: { EmployeeStatus: [] } },
    });
    const consentDoc = await this.xml.readXmlFile(this.consentPath, {
      defaultValue: { ConsentRecords: { Consent: [] } },
    });
    const eventsDoc = await this.xml.readXmlFile(this.eventsPath, {
      defaultValue: { MonitoringEvents: { Event: [] } },
    });
    const cfg = await this.settings.getSettings();

    const statusMap = new Map();
    for (const s of this.xml.ensureArray(statusDoc?.LiveStatusBoard?.EmployeeStatus)) {
      statusMap.set(s.EmployeeId, s);
    }

    const consentMap = new Map();
    for (const c of this.xml.ensureArray(consentDoc?.ConsentRecords?.Consent)) {
      consentMap.set(c.EmployeeId, c);
    }

    const liveEmployees = employees.map((emp) => {
      const st = statusMap.get(emp.EmployeeId);
      const consent = consentMap.get(emp.EmployeeId);
      return {
        EmployeeId: emp.EmployeeId,
        Name: emp.Name,
        Department: emp.Department,
        ManagerId: emp.ManagerId,
        PresenceStatus: st?.PresenceStatus || 'Offline',
        CameraIndicatorActive: st?.CameraIndicatorActive === 'true',
        MonitoringNoticeShown: st?.MonitoringNoticeShown === 'true',
        WebcamConsented: consent?.WebcamConsent === 'true',
        FaceAttendanceConsented: consent?.FaceRecognitionConsent === 'true',
        LastHeartbeatAt: st?.LastHeartbeatAt || '',
        CurrentActivity: st?.CurrentActivity || 'Standard Workspace',
      };
    });

    const events = this.xml
      .ensureArray(eventsDoc?.MonitoringEvents?.Event)
      .filter((ev) => !ev.EmployeeId || allowedIds.has(ev.EmployeeId))
      .slice(-50)
      .reverse();

    const cctvFeeds = [
      { CameraId: 'CAM-LOBBY-01', Location: 'Main Office Lobby', Status: 'Online', NoticePosted: true },
      { CameraId: 'CAM-ENG-02', Location: 'IT Floor Corridor', Status: 'Online', NoticePosted: true },
      { CameraId: 'CAM-CONF-03', Location: 'Conference Wing', Status: 'Standby', NoticePosted: true },
    ];

    return {
      policy: {
        requireWebcamConsent: cfg.RequireWebcamConsent === 'true',
        showVisibleCameraIndicator: cfg.ShowVisibleCameraIndicator === 'true',
        requireFaceRecognitionConsent: cfg.RequireFaceRecognitionConsent === 'true',
        retentionDays: Number(cfg.MonitoringRetentionDays || 30),
        covertMonitoringAllowed: false,
      },
      liveEmployees,
      cctvFeeds: viewer?.role === ROLES.EMPLOYEE ? [] : cctvFeeds,
      recentEvents: events,
    };
  }

  async updateConsent(employeeId, { webcamConsent, faceRecognitionConsent }, actor = null) {
    const emp = await this.employees.getEmployeeById(employeeId);
    if (!emp) throw new Error(`Employee ${employeeId} not found`);

    const now = new Date().toISOString();
    let saved = null;

    await this.xml.updateXmlFile(
      this.consentPath,
      (doc) => {
        const list = this.xml.ensureArray(doc?.ConsentRecords?.Consent);
        const idx = list.findIndex((c) => c.EmployeeId === employeeId);
        saved = {
          EmployeeId: employeeId,
          WebcamConsent: String(Boolean(webcamConsent)),
          FaceRecognitionConsent: String(Boolean(faceRecognitionConsent)),
          NoticeAcknowledgedAt: now,
          UpdatedBy: actor?.userId || emp.UserId,
        };
        if (idx >= 0) list[idx] = saved;
        else list.push(saved);

        return {
          ConsentRecords: {
            UpdatedAt: now,
            Consent: list,
          },
        };
      },
      { defaultValue: { ConsentRecords: { Consent: [] } } },
    );

    if (this.audit) {
      await this.audit.log({
        actorUserId: actor?.userId || emp.UserId,
        actorRole: actor?.role || emp.Role,
        action: 'MONITORING_CONSENT_UPDATED',
        targetType: 'MonitoringConsent',
        targetId: employeeId,
        details: `Webcam=${saved.WebcamConsent}, Face=${saved.FaceRecognitionConsent}`,
      });
    }

    return saved;
  }

  async updateLiveStatus(
    employeeId,
    { presenceStatus = 'Online', cameraIndicatorActive = false, currentActivity = 'Working' },
    actor = null,
  ) {
    const emp = await this.employees.getEmployeeById(employeeId);
    if (!emp) throw new Error(`Employee ${employeeId} not found`);

    if (cameraIndicatorActive) {
      const consentDoc = await this.xml.readXmlFile(this.consentPath, {
        defaultValue: { ConsentRecords: { Consent: [] } },
      });
      const consent = this.xml
        .ensureArray(consentDoc?.ConsentRecords?.Consent)
        .find((c) => c.EmployeeId === employeeId);
      if (!consent || consent.WebcamConsent !== 'true') {
        throw new Error('Explicit employee webcam consent is required before activating camera indicator');
      }
    }

    const now = new Date().toISOString();
    let saved = null;
    await this.xml.updateXmlFile(
      this.liveStatusPath,
      (doc) => {
        const list = this.xml.ensureArray(doc?.LiveStatusBoard?.EmployeeStatus);
        const idx = list.findIndex((s) => s.EmployeeId === employeeId);
        saved = {
          EmployeeId: employeeId,
          PresenceStatus: String(presenceStatus),
          CameraIndicatorActive: String(Boolean(cameraIndicatorActive)),
          MonitoringNoticeShown: 'true', // Visible notice always enforced
          CurrentActivity: String(currentActivity || 'Working'),
          LastHeartbeatAt: now,
        };
        if (idx >= 0) list[idx] = saved;
        else list.push(saved);
        return {
          LiveStatusBoard: {
            UpdatedAt: now,
            EmployeeStatus: list,
          },
        };
      },
      { defaultValue: { LiveStatusBoard: { EmployeeStatus: [] } } },
    );

    return saved;
  }

  async recordVoiceCommand({ employeeId = '', commandText, channel = 'DashboardVoice' }, actor = null) {
    const cleanCmd = String(commandText || '').trim();
    if (!cleanCmd) throw new Error('Voice command text is required');
    const eventId = await this.xml.generateUniqueId('MON', 4);
    const now = new Date().toISOString();

    const event = {
      EventId: eventId,
      Category: 'VoiceCommand',
      EmployeeId: String(employeeId || actor?.employeeId || ''),
      Channel: String(channel),
      Summary: cleanCmd,
      RequiresHumanVerification: 'false',
      CreatedAt: now,
      ExpiresAt: await this.#computeExpiry(now),
    };

    await this.#appendEvent(event);
    return event;
  }

  async triggerEmergencyAlert({ employeeId = '', location = 'Office Floor', description }, actor = null) {
    const emp = employeeId ? await this.employees.getEmployeeById(employeeId) : null;
    const now = new Date().toISOString();
    const eventId = await this.xml.generateUniqueId('MON', 4);

    const event = {
      EventId: eventId,
      Category: 'EmergencyAlert',
      EmployeeId: emp?.EmployeeId || employeeId || '',
      Channel: String(location),
      Summary: String(description || 'Emergency assistance requested'),
      RequiresHumanVerification: 'true',
      CreatedAt: now,
      ExpiresAt: await this.#computeExpiry(now),
    };
    await this.#appendEvent(event);

    const alert = await this.notifications.createAlert(
      {
        type: 'EMERGENCY',
        severity: 'Critical',
        employeeId: emp?.EmployeeId || '',
        employeeName: emp?.Name || actor?.name || '',
        managerId: emp?.ManagerId || '',
        title: `Emergency Alert (${location})`,
        message: String(description || 'Emergency assistance requested. Immediate human verification required.'),
        requiresHumanVerification: true,
        source: 'EmergencyModule',
      },
      actor,
    );

    return { event, alert };
  }

  async purgeExpiredEvents() {
    const nowMs = Date.now();
    let removedCount = 0;
    await this.xml.updateXmlFile(
      this.eventsPath,
      (doc) => {
        const list = this.xml.ensureArray(doc?.MonitoringEvents?.Event);
        const kept = list.filter((ev) => {
          if (!ev.ExpiresAt) return true;
          const keep = new Date(ev.ExpiresAt).getTime() > nowMs;
          if (!keep) removedCount += 1;
          return keep;
        });
        return {
          MonitoringEvents: {
            UpdatedAt: new Date().toISOString(),
            Event: kept,
          },
        };
      },
      { defaultValue: { MonitoringEvents: { Event: [] } } },
    );
    return { removedCount };
  }

  async #computeExpiry(fromIso) {
    const cfg = await this.settings.getSettings();
    const days = Number(cfg.MonitoringRetentionDays || 30);
    const d = new Date(fromIso);
    d.setDate(d.getDate() + days);
    return d.toISOString();
  }

  async #appendEvent(event) {
    await this.xml.updateXmlFile(
      this.eventsPath,
      (doc) => {
        const list = this.xml.ensureArray(doc?.MonitoringEvents?.Event);
        list.push(event);
        return {
          MonitoringEvents: {
            UpdatedAt: new Date().toISOString(),
            Event: list,
          },
        };
      },
      { defaultValue: { MonitoringEvents: { Event: [] } } },
    );
  }
}
