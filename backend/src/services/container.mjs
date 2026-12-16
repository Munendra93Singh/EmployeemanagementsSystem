import { config } from '../config/env.mjs';
import { XmlFileService } from './XmlFileService.mjs';
import { AuditLogService } from './AuditLogService.mjs';
import { SettingsService } from './SettingsService.mjs';
import { DepartmentService } from './DepartmentService.mjs';
import { UserService, ROLES } from './UserService.mjs';
import { ManagerService } from './ManagerService.mjs';
import { EmployeeService } from './EmployeeService.mjs';
import { NotificationService } from './NotificationService.mjs';
import { AttendanceService } from './AttendanceService.mjs';
import { BreakService } from './BreakService.mjs';
import { MonitoringService } from './MonitoringService.mjs';

export async function createServiceContainer({ dbRoot = config.dbRoot, seedDemo = true } = {}) {
  const xml = new XmlFileService(dbRoot);
  await xml.ensureDatabaseDirectories();

  const audit = new AuditLogService(xml);
  const settings = new SettingsService(xml, audit);
  const departments = new DepartmentService(xml, audit);
  const users = new UserService(xml, audit);
  const managers = new ManagerService(xml, users, audit);
  const employees = new EmployeeService(xml, users, managers, audit);
  const notifications = new NotificationService(xml, audit);
  const attendance = new AttendanceService(xml, employees, settings, audit);
  const breaks = new BreakService(xml, employees, attendance, notifications, settings, audit);
  const monitoring = new MonitoringService(xml, employees, notifications, settings, audit);

  await settings.ensureDefaultSettings();
  await departments.ensureDefaultDepartments();

  if (seedDemo) {
    await seedInitialData({ users, managers, employees });
  }

  return {
    xml,
    audit,
    settings,
    departments,
    users,
    managers,
    employees,
    notifications,
    attendance,
    breaks,
    monitoring,
    attachWsHub(wsHub) {
      employees.setWsHub(wsHub);
      notifications.setWsHub(wsHub);
      attendance.setWsHub(wsHub);
      breaks.setWsHub(wsHub);
      monitoring.setWsHub(wsHub);
    },
  };
}

async function seedInitialData({ users, managers, employees }) {
  const existingUsers = await users.listUsers();
  if (existingUsers.length > 0) {
    return;
  }

  // 1. Seed Super Admin
  await users.createUser({
    name: 'Vikram Mehta',
    email: 'superadmin@ems.local',
    username: 'superadmin',
    password: 'SuperAdmin@123',
    role: ROLES.SUPER_ADMIN,
  });

  // 2. Seed Admin
  await users.createUser({
    name: 'Ananya Verma',
    email: 'admin@ems.local',
    username: 'admin',
    password: 'Admin@123',
    role: ROLES.ADMIN,
  });

  // 3. Seed Managers
  const mgrIt = await managers.createManager({
    name: 'Rohan Kulkarni',
    email: 'manager.it@ems.local',
    phone: '9876543210',
    department: 'IT',
    designation: 'Engineering Manager',
    password: 'Manager@123',
  });

  const mgrHr = await managers.createManager({
    name: 'Sneha Kapoor',
    email: 'manager.hr@ems.local',
    phone: '9876543211',
    department: 'HR',
    designation: 'HR Operations Manager',
    password: 'Manager@123',
  });

  // 4. Seed Employees assigned to respective Managers
  await employees.createEmployee({
    name: 'Rahul Sharma',
    email: 'rahul@example.com',
    phone: '9999999999',
    department: 'IT',
    designation: 'Software Developer',
    managerId: mgrIt.ManagerId,
    role: ROLES.EMPLOYEE,
    joiningDate: '2026-12-16',
    password: 'Employee@123',
  });

  await employees.createEmployee({
    name: 'Priya Nair',
    email: 'priya@example.com',
    phone: '9888888888',
    department: 'HR',
    designation: 'People Partner',
    managerId: mgrHr.ManagerId,
    role: ROLES.EMPLOYEE,
    joiningDate: '2026-12-16',
    password: 'Employee@123',
  });
}
