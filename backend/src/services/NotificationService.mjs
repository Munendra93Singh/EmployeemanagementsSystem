import { ROLES } from './UserService.mjs';

export class NotificationService {
  constructor(xmlService, auditService, wsHub = null) {
    this.xml = xmlService;
    this.audit = auditService;
    this.wsHub = wsHub;
    this.filePath = 'Alerts/Alerts.xml';
  }

  setWsHub(wsHub) {
    this.wsHub = wsHub;
  }

  async listAlerts({ employeeId = '', managerId = '', type = '', status = '', limit = 100 } = {}, viewer = null) {
    const doc = await this.xml.readXmlFile(this.filePath, {
      defaultValue: { Alerts: { Alert: [] } },
    });
    let list = this.xml.ensureArray(doc?.Alerts?.Alert);

    // Scope alerts by role
    if (viewer?.role === ROLES.EMPLOYEE) {
      list = list.filter((a) => a.EmployeeId === viewer.employeeId);
    } else if (viewer?.role === ROLES.MANAGER) {
      list = list.filter(
        (a) => a.ManagerId === viewer.managerId || a.EmployeeId === viewer.employeeId,
      );
    }

    if (employeeId) list = list.filter((a) => a.EmployeeId === employeeId);
    if (managerId) list = list.filter((a) => a.ManagerId === managerId);
    if (type) list = list.filter((a) => a.Type === type);
    if (status) list = list.filter((a) => a.Status === status);

    return list.slice(-limit).reverse();
  }

  async createAlert(
    {
      type = 'INFO',
      severity = 'Normal',
      employeeId = '',
      employeeName = '',
      managerId = '',
      title = '',
      message,
      requiresHumanVerification = false,
      source = 'System',
    },
    actor = null,
  ) {
    if (!message) {
      throw new Error('Alert message is required');
    }

    const alertId = await this.xml.generateUniqueId('ALT', 4);
    const now = new Date().toISOString();

    const alert = {
      AlertId: alertId,
      Type: String(type),
      Severity: String(severity),
      EmployeeId: String(employeeId || ''),
      EmployeeName: String(employeeName || ''),
      ManagerId: String(managerId || ''),
      Title: String(title || type),
      Message: String(message),
      Source: String(source),
      Status: 'Unread',
      RequiresHumanVerification: String(Boolean(requiresHumanVerification)),
      VerifiedBy: '',
      VerifiedAt: '',
      VerificationNotes: '',
      CreatedAt: now,
    };

    await this.xml.updateXmlFile(
      this.filePath,
      (doc) => {
        const list = this.xml.ensureArray(doc?.Alerts?.Alert);
        list.push(alert);
        return {
          Alerts: {
            UpdatedAt: now,
            Alert: list,
          },
        };
      },
      { defaultValue: { Alerts: { Alert: [] } } },
    );

    if (this.audit) {
      await this.audit.log({
        actorUserId: actor?.userId || 'SYSTEM',
        actorRole: actor?.role || 'System',
        action: 'ALERT_CREATED',
        targetType: 'Alert',
        targetId: alertId,
        details: `Type=${type}, Employee=${employeeId || 'ALL'}`,
      });
    }

    if (this.wsHub) {
      this.wsHub.broadcastAuthorized({
        type: 'alert.created',
        timestamp: now,
        payload: { alert },
        targetRoles: [ROLES.SUPER_ADMIN, ROLES.ADMIN],
        targetManagerIds: managerId ? [managerId] : [],
        targetEmployeeId: employeeId || null,
      });
    }

    return alert;
  }

  async acknowledgeAlert(alertId, { notes = '', status = 'Acknowledged' } = {}, actor = null) {
    const now = new Date().toISOString();
    let updatedAlert = null;

    await this.xml.updateXmlFile(
      this.filePath,
      (doc) => {
        const list = this.xml.ensureArray(doc?.Alerts?.Alert);
        const idx = list.findIndex((a) => a.AlertId === alertId);
        if (idx < 0) {
          throw new Error(`Alert ${alertId} not found`);
        }
        const existing = list[idx];
        updatedAlert = {
          ...existing,
          Status: status,
          VerifiedBy: actor?.userId || '',
          VerifiedAt: now,
          VerificationNotes: String(notes || existing.VerificationNotes || ''),
        };
        list[idx] = updatedAlert;
        return {
          Alerts: {
            UpdatedAt: now,
            Alert: list,
          },
        };
      },
      { defaultValue: { Alerts: { Alert: [] } } },
    );

    if (this.audit) {
      await this.audit.log({
        actorUserId: actor?.userId,
        actorRole: actor?.role,
        action: 'ALERT_VERIFIED',
        targetType: 'Alert',
        targetId: alertId,
        details: `Status=${status}`,
      });
    }

    return updatedAlert;
  }
}
