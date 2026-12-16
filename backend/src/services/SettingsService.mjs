export class SettingsService {
  constructor(xmlService, auditService) {
    this.xml = xmlService;
    this.audit = auditService;
    this.filePath = 'Settings/Settings.xml';
  }

  getDefaultSettings() {
    return {
      ShiftStartTime: '09:30',
      ShiftEndTime: '18:30',
      LateGraceMinutes: '15',
      ContinuousWorkReminderMinutes: '60',
      SuggestedBreakMinutes: '5',
      MonitoringRetentionDays: '30',
      RequireWebcamConsent: 'true',
      ShowVisibleCameraIndicator: 'true',
      RequireFaceRecognitionConsent: 'true',
      AllowEmployeeAttendanceCorrections: 'true',
      UpdatedAt: new Date().toISOString(),
    };
  }

  async ensureDefaultSettings() {
    const exists = await this.xml.exists(this.filePath);
    if (exists) return;
    await this.xml.writeXmlFile(
      this.filePath,
      { Settings: this.getDefaultSettings() },
      { createBackup: false },
    );
  }

  async getSettings() {
    const doc = await this.xml.readXmlFile(this.filePath, {
      defaultValue: { Settings: this.getDefaultSettings() },
    });
    return {
      ...this.getDefaultSettings(),
      ...(doc?.Settings || {}),
    };
  }

  async updateSettings(patch = {}, actor = null) {
    const allowedKeys = new Set(Object.keys(this.getDefaultSettings()));
    const now = new Date().toISOString();

    const updated = await this.xml.updateXmlFile(
      this.filePath,
      (doc) => {
        const current = { ...this.getDefaultSettings(), ...(doc?.Settings || {}) };
        for (const [key, val] of Object.entries(patch)) {
          if (allowedKeys.has(key) && key !== 'UpdatedAt' && val !== undefined) {
            current[key] = String(val);
          }
        }
        current.UpdatedAt = now;
        return { Settings: current };
      },
      { defaultValue: { Settings: this.getDefaultSettings() } },
    );

    if (this.audit) {
      await this.audit.log({
        actorUserId: actor?.userId,
        actorRole: actor?.role,
        action: 'SETTINGS_UPDATED',
        targetType: 'Settings',
        targetId: 'Settings.xml',
        details: Object.keys(patch).join(', '),
      });
    }

    return updated.Settings;
  }
}
