export class AuditLogService {
  constructor(xmlService) {
    this.xml = xmlService;
  }

  async log({
    actorUserId = 'SYSTEM',
    actorRole = 'System',
    action,
    targetType,
    targetId,
    details = '',
    ipAddress = '',
  }) {
    const now = new Date();
    const monthKey = now.toISOString().slice(0, 7);
    const filePath = `AuditLogs/Audit-${monthKey}.xml`;
    const auditId = await this.xml.generateUniqueId('AUD', 4);

    const entry = {
      AuditId: auditId,
      Timestamp: now.toISOString(),
      ActorUserId: String(actorUserId),
      ActorRole: String(actorRole),
      Action: String(action),
      TargetType: String(targetType),
      TargetId: String(targetId || ''),
      Details: String(details || ''),
      IpAddress: String(ipAddress || ''),
    };

    await this.xml.updateXmlFile(
      filePath,
      (doc) => {
        const root = doc.AuditLogs || {};
        const logs = this.xml.ensureArray(root.AuditEntry);
        logs.push(entry);
        return {
          AuditLogs: {
            Month: monthKey,
            UpdatedAt: now.toISOString(),
            AuditEntry: logs,
          },
        };
      },
      { defaultValue: { AuditLogs: { Month: monthKey, AuditEntry: [] } } },
    );

    return entry;
  }

  async getRecentLogs(limit = 50, monthKey = new Date().toISOString().slice(0, 7)) {
    const filePath = `AuditLogs/Audit-${monthKey}.xml`;
    const doc = await this.xml.readXmlFile(filePath, {
      defaultValue: { AuditLogs: { AuditEntry: [] } },
    });
    const logs = this.xml.ensureArray(doc?.AuditLogs?.AuditEntry);
    return logs.slice(-limit).reverse();
  }
}
