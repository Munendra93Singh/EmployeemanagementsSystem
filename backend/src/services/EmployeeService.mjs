import { ROLES } from './UserService.mjs';

export class EmployeeService {
  constructor(xmlService, userService, managerService, auditService, wsHub = null) {
    this.xml = xmlService;
    this.users = userService;
    this.managers = managerService;
    this.audit = auditService;
    this.wsHub = wsHub;
    this.indexPath = 'Indexes/EmployeesIndex.xml';
  }

  setWsHub(wsHub) {
    this.wsHub = wsHub;
  }

  async listEmployees(
    {
      search = '',
      department = '',
      managerId = '',
      status = '',
      page = 1,
      pageSize = 20,
    } = {},
    viewer = null,
  ) {
    const doc = await this.xml.readXmlFile(this.indexPath, {
      defaultValue: { EmployeesIndex: { Employees: { EmployeeSummary: [] } } },
    });
    let all = this.xml.ensureArray(doc?.EmployeesIndex?.Employees?.EmployeeSummary);

    // Server-side RBAC scoping
    if (viewer?.role === ROLES.MANAGER) {
      all = all.filter((e) => e.ManagerId === viewer.managerId);
    } else if (viewer?.role === ROLES.EMPLOYEE) {
      all = all.filter((e) => e.EmployeeId === viewer.employeeId);
    }

    const stats = this.#computeStats(all);

    let filtered = all;
    if (search) {
      const q = String(search).trim().toLowerCase();
      filtered = filtered.filter(
        (e) =>
          String(e.EmployeeId || '').toLowerCase().includes(q) ||
          String(e.Name || '').toLowerCase().includes(q) ||
          String(e.Email || '').toLowerCase().includes(q) ||
          String(e.Designation || '').toLowerCase().includes(q) ||
          String(e.Department || '').toLowerCase().includes(q),
      );
    }
    if (department) {
      filtered = filtered.filter((e) => e.Department === department);
    }
    if (managerId) {
      filtered = filtered.filter((e) => e.ManagerId === managerId);
    }
    if (status) {
      filtered = filtered.filter((e) => e.Status === status);
    }

    const safePage = Math.max(1, Number(page) || 1);
    const safePageSize = Math.min(100, Math.max(1, Number(pageSize) || 20));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const offset = (safePage - 1) * safePageSize;
    const items = filtered.slice(offset, offset + safePageSize);

    return {
      items,
      pagination: {
        page: safePage,
        pageSize: safePageSize,
        total,
        totalPages,
      },
      stats,
    };
  }

  async getEmployeeById(employeeId) {
    const cleanId = String(employeeId || '').trim();
    if (!cleanId) return null;
    const doc = await this.xml.readXmlFile(`Employees/${cleanId}.xml`, {
      defaultValue: null,
    });
    return doc?.Employee || null;
  }

  async createEmployee(
    {
      name,
      email,
      phone = '',
      department = 'IT',
      designation = 'Software Developer',
      managerId = '',
      role = ROLES.EMPLOYEE,
      joiningDate = new Date().toISOString().slice(0, 10),
      status = 'Active',
      password = '',
      biometricTemplate = '',
    },
    actor = null,
  ) {
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanName || !cleanEmail) {
      throw new Error('Employee name and email are required');
    }

    if (managerId) {
      const mgr = await this.managers.getManagerById(managerId);
      if (!mgr) {
        throw new Error(`Assigned Manager ${managerId} does not exist`);
      }
    }

    const existingUser = await this.users.findByEmailOrUsername(cleanEmail);
    if (existingUser) {
      throw new Error(`An account with email "${cleanEmail}" already exists`);
    }

    // 1. Automatically generate unique Employee ID and User ID
    const employeeId = await this.xml.generateUniqueId('EMP', 3);
    const userId = await this.xml.generateUniqueId('USR', 3);

    // 2. Create User XML & update UsersIndex.xml
    await this.users.createUser(
      {
        userId,
        name: cleanName,
        email: cleanEmail,
        password: password || 'Employee@123',
        role: role || ROLES.EMPLOYEE,
        employeeId,
        managerId: managerId || '',
        status,
        biometricTemplate,
      },
      actor,
    );

    const now = new Date().toISOString();
    // 3. Create individual Employee XML file
    const employeeRecord = {
      EmployeeId: employeeId,
      UserId: userId,
      Name: cleanName,
      Email: cleanEmail,
      Phone: String(phone || ''),
      Department: String(department || 'IT'),
      Designation: String(designation || 'Software Developer'),
      ManagerId: managerId || '',
      Role: role || ROLES.EMPLOYEE,
      JoiningDate: String(joiningDate || now.slice(0, 10)),
      Status: status || 'Active',
      CreatedAt: now,
      UpdatedAt: now,
    };

    await this.xml.writeXmlFile(
      `Employees/${employeeId}.xml`,
      { Employee: employeeRecord },
      { createBackup: false },
    );

    // 4. Update central EmployeesIndex.xml
    await this.#upsertIndex(employeeRecord);

    // 5. Sync manager team assignment if ManagerId set
    if (managerId) {
      await this.managers.syncEmployeeAssignment(employeeId, managerId, '');
    }

    // 6. Audit log
    if (this.audit) {
      await this.audit.log({
        actorUserId: actor?.userId,
        actorRole: actor?.role,
        action: 'EMPLOYEE_CREATED',
        targetType: 'Employee',
        targetId: employeeId,
        details: `Name=${cleanName}, Dept=${employeeRecord.Department}, ManagerId=${managerId || 'NONE'}`,
      });
    }

    // 7. Notify Admin and assigned Manager via WebSocket
    this.#emitSyncEvent('employee.created', employeeRecord);
    if (managerId) {
      this.#emitSyncEvent('employee.assigned', employeeRecord);
    }

    return employeeRecord;
  }

  async updateEmployee(employeeId, updates = {}, actor = null, { eventName = 'employee.updated' } = {}) {
    const existing = await this.getEmployeeById(employeeId);
    if (!existing) {
      throw new Error(`Employee ${employeeId} not found`);
    }

    const prevManagerId = existing.ManagerId || '';
    const nextManagerId =
      updates.managerId !== undefined ? String(updates.managerId || '') : prevManagerId;

    if (nextManagerId && nextManagerId !== prevManagerId) {
      const mgr = await this.managers.getManagerById(nextManagerId);
      if (!mgr) {
        throw new Error(`Target Manager ${nextManagerId} not found`);
      }
    }

    const now = new Date().toISOString();
    const updated = {
      ...existing,
      Name: updates.name !== undefined ? String(updates.name).trim() : existing.Name,
      Email: updates.email !== undefined ? String(updates.email).trim().toLowerCase() : existing.Email,
      Phone: updates.phone !== undefined ? String(updates.phone).trim() : existing.Phone,
      Department: updates.department !== undefined ? String(updates.department).trim() : existing.Department,
      Designation: updates.designation !== undefined ? String(updates.designation).trim() : existing.Designation,
      ManagerId: nextManagerId,
      Role: updates.role !== undefined ? updates.role : existing.Role,
      JoiningDate: updates.joiningDate !== undefined ? String(updates.joiningDate) : existing.JoiningDate,
      Status: updates.status !== undefined ? String(updates.status) : existing.Status,
      UpdatedAt: now,
    };

    await this.xml.writeXmlFile(`Employees/${employeeId}.xml`, { Employee: updated });
    await this.#upsertIndex(updated);

    if (existing.UserId) {
      await this.users.updateUser(
        existing.UserId,
        {
          name: updated.Name,
          email: updated.Email,
          managerId: updated.ManagerId,
          status: updated.Status,
          role: updated.Role,
        },
        actor,
      );
    }

    if (nextManagerId !== prevManagerId) {
      await this.managers.syncEmployeeAssignment(employeeId, nextManagerId, prevManagerId);
    }

    if (this.audit) {
      await this.audit.log({
        actorUserId: actor?.userId,
        actorRole: actor?.role,
        action: eventName.toUpperCase().replace('.', '_'),
        targetType: 'Employee',
        targetId: employeeId,
        details: `Dept=${updated.Department}, Manager=${updated.ManagerId || 'NONE'}, Status=${updated.Status}`,
      });
    }

    // Notify both previous and new manager when reassigned/transferred
    this.#emitSyncEvent(eventName, updated, [prevManagerId, nextManagerId]);
    return updated;
  }

  async assignManager(employeeId, managerId, actor = null) {
    return this.updateEmployee(
      employeeId,
      { managerId },
      actor,
      { eventName: 'employee.assigned' },
    );
  }

  async transferDepartment(employeeId, department, managerId, actor = null) {
    const patch = { department };
    if (managerId !== undefined) {
      patch.managerId = managerId;
    }
    return this.updateEmployee(employeeId, patch, actor, {
      eventName: 'employee.transferred',
    });
  }

  async deactivateEmployee(employeeId, actor = null) {
    return this.updateEmployee(
      employeeId,
      { status: 'Inactive' },
      actor,
      { eventName: 'employee.deactivated' },
    );
  }

  #computeStats(employees) {
    const departmentCounts = {};
    let active = 0;
    let inactive = 0;
    for (const emp of employees) {
      if (emp.Status === 'Active') active += 1;
      else inactive += 1;
      const dept = emp.Department || 'Unassigned';
      departmentCounts[dept] = (departmentCounts[dept] || 0) + 1;
    }
    return {
      totalEmployees: employees.length,
      activeEmployees: active,
      inactiveEmployees: inactive,
      departmentCounts,
    };
  }

  #emitSyncEvent(eventType, employee, extraManagerIds = []) {
    if (!this.wsHub) return;
    const targetManagers = new Set(
      [employee.ManagerId, ...extraManagerIds].filter(Boolean),
    );
    this.wsHub.broadcastAuthorized({
      type: eventType,
      timestamp: new Date().toISOString(),
      payload: {
        employee: {
          EmployeeId: employee.EmployeeId,
          UserId: employee.UserId,
          Name: employee.Name,
          Email: employee.Email,
          Department: employee.Department,
          Designation: employee.Designation,
          ManagerId: employee.ManagerId,
          Status: employee.Status,
        },
      },
      targetRoles: [ROLES.SUPER_ADMIN, ROLES.ADMIN],
      targetManagerIds: Array.from(targetManagers),
      targetEmployeeId: employee.EmployeeId,
    });
  }

  async #upsertIndex(employeeRecord) {
    const now = new Date().toISOString();
    const summary = {
      EmployeeId: employeeRecord.EmployeeId,
      UserId: employeeRecord.UserId,
      Name: employeeRecord.Name,
      Email: employeeRecord.Email,
      Phone: employeeRecord.Phone || '',
      Department: employeeRecord.Department,
      Designation: employeeRecord.Designation,
      ManagerId: employeeRecord.ManagerId || '',
      Role: employeeRecord.Role,
      JoiningDate: employeeRecord.JoiningDate,
      Status: employeeRecord.Status,
      FilePath: `Employees/${employeeRecord.EmployeeId}.xml`,
    };

    await this.xml.updateXmlFile(
      this.indexPath,
      (doc) => {
        const list = this.xml.ensureArray(doc?.EmployeesIndex?.Employees?.EmployeeSummary);
        const idx = list.findIndex((e) => e.EmployeeId === employeeRecord.EmployeeId);
        if (idx >= 0) {
          list[idx] = summary;
        } else {
          list.push(summary);
        }
        return {
          EmployeesIndex: {
            UpdatedAt: now,
            TotalCount: String(list.length),
            Employees: {
              EmployeeSummary: list,
            },
          },
        };
      },
      { defaultValue: { EmployeesIndex: { Employees: { EmployeeSummary: [] } } } },
    );
  }
}
