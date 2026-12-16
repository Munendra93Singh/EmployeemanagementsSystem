import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PROJECT_ROOT = path.resolve(__dirname, '..', '..', '..');

export const config = {
  port: Number(process.env.PORT || 3001),
  dbRoot: path.resolve(process.env.EMS_DB_ROOT || path.join(PROJECT_ROOT, 'Database')),
  jwtSecret: process.env.JWT_SECRET || 'ems-dev-jwt-secret-change-in-production-2026',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h',
  encryptionKey:
    process.env.EMS_ENCRYPTION_KEY || 'ems-32-byte-aes-gcm-secret-key!!', // 32 chars
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:4200',
  breakReminderMinutes: Number(process.env.BREAK_REMINDER_MINUTES || 60),
  suggestedBreakMinutes: Number(process.env.SUGGESTED_BREAK_MINUTES || 5),
  retentionDaysMonitoring: Number(process.env.MONITORING_RETENTION_DAYS || 30),
};
