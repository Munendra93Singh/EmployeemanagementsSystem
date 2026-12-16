import { ROLES } from './UserService.mjs';

export class ManagerService {
  constructor(xmlService, userService, auditService) {
    this.xml = xmlService;
    this.users = userService;
    this.audit = auditService;
    this.indexPath = 'Indexes/ManagersIndex.xml';
  }

  async listManagers({ department = '', status = '' } = {}) {
    const doc = await this.xml.readXmlFile(this.indexPath, {
      defaultValue: { ManagersIndex: { Managers: { ManagerSummary: [] } } },
    });
    let list = this.xml.ensureArray(doc?.ManagersIndex?.Managers?.ManagerSummary);
    if (department) {
      list = list.filter((m) => m.Department === department);
    }
    if (status) {
      list = list.filter((m) => m.Status === status);
    }
    return list;
  }

  async getManagerById(managerId) {
    const cleanId = String(managerId || '').trim();
    if (!cleanId) return null;
    const doc = await this.xml.readXmlFile(`Managers/${cleanId}.xml`, {
      defaultValue: null,
    });
    if (!doc?.Manager) return null;
    return {
      ...doc.Manager,
      AssignedEmployeeIds: this.xml.ensureArray(
        doc.Manager.AssignedEmployeeIds?.EmployeeId,
      ),
    };
  }

  async createManager(
    {
      name,
      email,
      phone = '',
      department = 'IT',
      designation = 'Team Manager',
      password,
      employeeId = '',
      userId: existingUserId = '',
    },
    actor = null,
  ) {
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanName || !cleanEmail) {
      throw new Error('Manager name and email are required');
    }

    const managerId = await this.xml.generateUniqueId('MGR', 3);
    let user;
    if (existingUserId) {
      user = await this.users.updateUser(
        existingUserId,
        { role: ROLES.MANAGER, managerId },
        actor,
      );
    } else {
      user = await this.users.createUser(
        {
          name: cleanName,
          email: cleanEmail,
          password: password || 'Manager@123',
          role: ROLES.MANAGER,
          employeeId,
          managerId,
        },
        actor,
      );
    }

    const now = new Date().toISOString();
    const managerRecord = {
      ManagerId: managerId,
      UserId: user.UserId,
      EmployeeId: employeeId || '',
      Name: cleanName,
      Email: cleanEmail,
      Phone: String(phone || ''),
      Department: String(department || 'IT'),
      Designation: String(designation || 'Team Manager'),
      Status: 'Active',
      AssignedEmployeeIds: { EmployeeId: [] },
      CreatedAt: now,
      UpdatedAt: now,
    };

    await this.xml.writeXmlFile(
      `Managers/${managerId}.xml`,
      { Manager: managerRecord },
      { createBackup: false },
    );
    await this.#upsertIndex(managerRecord);

    if (this.audit) {
      await this.audit.log({
        actorUserId: actor?.userId,
        actorRole: actor?.role,
        action: 'MANAGER_CREATED',
        targetType: 'Manager',
        targetId: managerId,
        details: `${cleanName} (${department})`,
      });
    }

    return {
      ...managerRecord,
      AssignedEmployeeIds: [],
    };
  }

  async syncEmployeeAssignment(employeeId, newManagerId, oldManagerId = '') {
    if (oldManagerId && oldManagerId !== newManagerId) {
      await this.#removeEmployeeFromManager(oldManagerId, employeeId);
    }
    if (newManagerId) {
      await this.#addEmployeeToManager(newManagerId, employeeId);
    }
  }

  async #addEmployeeToManager(managerId, employeeId) {
    const exists = await this.xml.exists(`Managers/${managerId}.xml`);
    if (!exists) return;

    const now = new Date().toISOString();
    const updated = await this.xml.updateXmlFile(`Managers/${managerId}.xml`, (doc) => {
      const mgr = doc.Manager;
      const ids = this.xml.ensureArray(mgr.AssignedEmployeeIds?.EmployeeId);
      if (!ids.includes(employeeId)) {
        ids.push(employeeId);
      }
      return {
        Manager: {
          ...mgr,
          AssignedEmployeeIds: { EmployeeId: ids },
          UpdatedAt: now,
        },
      };
    });
    await this.#upsertIndex(updated.Manager);
  }

  async #removeEmployeeFromManager(managerId, employeeId) {
    const exists = await this.xml.exists(`Managers/${managerId}.xml`);
    if (!exists) return;

    const now = new Date().toISOString();
    const updated = await this.xml.updateXmlFile(`Managers/${managerId}.xml`, (doc) => {
      const mgr = doc.Manager;
      const ids = this.xml
        .ensureArray(mgr.AssignedEmployeeIds?.EmployeeId)
        .filter((id) => id !== employeeId);
      return {
        Manager: {
          ...mgr,
          AssignedEmployeeIds: { EmployeeId: ids },
          UpdatedAt: now,
        },
      };
    });
    await this.#upsertIndex(updated.Manager);
  }

  async #upsertIndex(managerRecord) {
    const now = new Date().toISOString();
    const assigned = this.xml.ensureArray(
      managerRecord.AssignedEmployeeIds?.EmployeeId,
    );
    const summary = {
      ManagerId: managerRecord.ManagerId,
      UserId: managerRecord.UserId,
      Name: managerRecord.Name,
      Email: managerRecord.Email,
      Phone: managerRecord.Phone || '',
      Department: managerRecord.Department,
      Designation: managerRecord.Designation,
      Status: managerRecord.Status,
      TeamCount: String(assigned.length),
      FilePath: `Managers/${managerRecord.ManagerId}.xml`,
    };

    await this.xml.updateXmlFile(
      this.indexPath,
      (doc) => {
        const list = this.xml.ensureArray(doc?.ManagersIndex?.Managers?.ManagerSummary);
        const idx = list.findIndex((m) => m.ManagerId === managerRecord.ManagerId);
        if (idx >= 0) {
          list[idx] = summary;
        } else {
          list.push(summary);
        }
        return {
          ManagersIndex: {
            UpdatedAt: now,
            TotalCount: String(list.length),
            Managers: {
              ManagerSummary: list,
            },
          },
        };
      },
      { defaultValue: { ManagersIndex: { Managers: { ManagerSummary: [] } } } },
    );
  }
}
