import bcrypt from 'bcryptjs';
import { encryptSensitive } from '../utils/crypto.mjs';

export const ROLES = {
  SUPER_ADMIN: 'SuperAdmin',
  ADMIN: 'Admin',
  MANAGER: 'Manager',
  EMPLOYEE: 'Employee',
};

const ALLOWED_ROLES = new Set(Object.values(ROLES));

export class UserService {
  constructor(xmlService, auditService) {
    this.xml = xmlService;
    this.audit = auditService;
    this.indexPath = 'Indexes/UsersIndex.xml';
  }

  static sanitizeUser(user) {
    if (!user) return null;
    const {
      PasswordHash: _ph,
      EncryptedBiometricTemplate: _bio,
      ...safe
    } = user;
    return {
      ...safe,
      HasBiometricTemplate: Boolean(user.EncryptedBiometricTemplate),
    };
  }

  async listUsers({ role = '', status = '' } = {}) {
    const doc = await this.xml.readXmlFile(this.indexPath, {
      defaultValue: { UsersIndex: { Users: { UserSummary: [] } } },
    });
    let users = this.xml.ensureArray(doc?.UsersIndex?.Users?.UserSummary);
    if (role) {
      users = users.filter((u) => u.Role === role);
    }
    if (status) {
      users = users.filter((u) => u.Status === status);
    }
    return users;
  }

  async getUserById(userId, { includeSecrets = false } = {}) {
    const cleanId = String(userId || '').trim();
    if (!cleanId) return null;
    const doc = await this.xml.readXmlFile(`Users/${cleanId}.xml`, {
      defaultValue: null,
    });
    const user = doc?.User || null;
    if (!user) return null;
    return includeSecrets ? user : UserService.sanitizeUser(user);
  }

  async findByEmailOrUsername(identifier, { includeSecrets = false } = {}) {
    const clean = String(identifier || '').trim().toLowerCase();
    if (!clean) return null;
    const summaries = await this.listUsers();
    const match = summaries.find(
      (u) =>
        String(u.Email || '').toLowerCase() === clean ||
        String(u.Username || '').toLowerCase() === clean,
    );
    if (!match) return null;
    return this.getUserById(match.UserId, { includeSecrets });
  }

  async createUser(
    {
      name,
      email,
      username,
      password,
      role = ROLES.EMPLOYEE,
      employeeId = '',
      managerId = '',
      status = 'Active',
      biometricTemplate = '',
      userId: explicitUserId = '',
    },
    actor = null,
  ) {
    if (!ALLOWED_ROLES.has(role)) {
      throw new Error(`Invalid role: ${role}`);
    }
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(name || '').trim();
    const cleanUsername = String(username || cleanEmail.split('@')[0] || '').trim().toLowerCase();

    if (!cleanEmail || !cleanName || !password) {
      throw new Error('Name, email, and password are required');
    }
    if (String(password).length < 6) {
      throw new Error('Password must be at least 6 characters');
    }

    const existing = await this.findByEmailOrUsername(cleanEmail);
    if (existing) {
      throw new Error(`User with email "${cleanEmail}" already exists`);
    }
    const existingByUsername = await this.findByEmailOrUsername(cleanUsername);
    const finalUsername = existingByUsername
      ? `${cleanUsername}_${Date.now().toString().slice(-4)}`
      : cleanUsername;

    const userId = explicitUserId || (await this.xml.generateUniqueId('USR', 3));
    const passwordHash = await bcrypt.hash(String(password), 10);
    const now = new Date().toISOString();

    const userRecord = {
      UserId: userId,
      Username: finalUsername,
      Name: cleanName,
      Email: cleanEmail,
      PasswordHash: passwordHash,
      Role: role,
      EmployeeId: employeeId || '',
      ManagerId: managerId || '',
      Status: status || 'Active',
      EncryptedBiometricTemplate: biometricTemplate
        ? encryptSensitive(biometricTemplate)
        : '',
      CreatedAt: now,
      UpdatedAt: now,
      LastLoginAt: '',
    };

    await this.xml.writeXmlFile(`Users/${userId}.xml`, { User: userRecord }, { createBackup: false });
    await this.#upsertIndex(userRecord);

    if (this.audit) {
      await this.audit.log({
        actorUserId: actor?.userId || userId,
        actorRole: actor?.role || role,
        action: 'USER_CREATED',
        targetType: 'User',
        targetId: userId,
        details: `Role=${role}, Email=${cleanEmail}`,
      });
    }

    return UserService.sanitizeUser(userRecord);
  }

  async updateUser(userId, updates = {}, actor = null) {
    const existing = await this.getUserById(userId, { includeSecrets: true });
    if (!existing) {
      throw new Error(`User ${userId} not found`);
    }
    if (updates.role && !ALLOWED_ROLES.has(updates.role)) {
      throw new Error(`Invalid role: ${updates.role}`);
    }

    const now = new Date().toISOString();
    let updatedPasswordHash = existing.PasswordHash;
    if (updates.password) {
      if (String(updates.password).length < 6) {
        throw new Error('Password must be at least 6 characters');
      }
      updatedPasswordHash = await bcrypt.hash(String(updates.password), 10);
    }

    const nextUser = {
      ...existing,
      Name: updates.name !== undefined ? String(updates.name).trim() : existing.Name,
      Email: updates.email !== undefined ? String(updates.email).trim().toLowerCase() : existing.Email,
      Role: updates.role !== undefined ? updates.role : existing.Role,
      EmployeeId: updates.employeeId !== undefined ? updates.employeeId : existing.EmployeeId,
      ManagerId: updates.managerId !== undefined ? updates.managerId : existing.ManagerId,
      Status: updates.status !== undefined ? updates.status : existing.Status,
      LastLoginAt: updates.lastLoginAt !== undefined ? updates.lastLoginAt : existing.LastLoginAt,
      PasswordHash: updatedPasswordHash,
      EncryptedBiometricTemplate:
        updates.biometricTemplate !== undefined
          ? encryptSensitive(updates.biometricTemplate)
          : existing.EncryptedBiometricTemplate,
      UpdatedAt: now,
    };

    await this.xml.writeXmlFile(`Users/${userId}.xml`, { User: nextUser });
    await this.#upsertIndex(nextUser);

    if (this.audit && !updates._skipAudit) {
      await this.audit.log({
        actorUserId: actor?.userId,
        actorRole: actor?.role,
        action: 'USER_UPDATED',
        targetType: 'User',
        targetId: userId,
        details: `Status=${nextUser.Status}, Role=${nextUser.Role}`,
      });
    }

    return UserService.sanitizeUser(nextUser);
  }

  async verifyCredentials(identifier, password) {
    const user = await this.findByEmailOrUsername(identifier, { includeSecrets: true });
    if (!user) return null;
    if (user.Status !== 'Active') {
      throw new Error('Account is inactive. Please contact Administrator.');
    }
    const valid = await bcrypt.compare(String(password || ''), user.PasswordHash);
    if (!valid) return null;

    await this.updateUser(
      user.UserId,
      { lastLoginAt: new Date().toISOString(), _skipAudit: true },
      null,
    );
    return UserService.sanitizeUser(user);
  }

  async #upsertIndex(userRecord) {
    const now = new Date().toISOString();
    const summary = {
      UserId: userRecord.UserId,
      Username: userRecord.Username,
      Name: userRecord.Name,
      Email: userRecord.Email,
      Role: userRecord.Role,
      EmployeeId: userRecord.EmployeeId || '',
      ManagerId: userRecord.ManagerId || '',
      Status: userRecord.Status,
      FilePath: `Users/${userRecord.UserId}.xml`,
    };

    await this.xml.updateXmlFile(
      this.indexPath,
      (doc) => {
        const list = this.xml.ensureArray(doc?.UsersIndex?.Users?.UserSummary);
        const idx = list.findIndex((u) => u.UserId === userRecord.UserId);
        if (idx >= 0) {
          list[idx] = summary;
        } else {
          list.push(summary);
        }
        return {
          UsersIndex: {
            UpdatedAt: now,
            TotalCount: String(list.length),
            Users: {
              UserSummary: list,
            },
          },
        };
      },
      { defaultValue: { UsersIndex: { Users: { UserSummary: [] } } } },
    );
  }
}
