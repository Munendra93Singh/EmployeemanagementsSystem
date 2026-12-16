import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { authenticateJwt, canAccessEmployee, requireRoles, signJwt } from '../middleware/auth.mjs';
import { ROLES } from '../services/UserService.mjs';

function cleanStr(v, maxLen = 200) {
  if (v === undefined || v === null) return '';
  return String(v).trim().slice(0, maxLen);
}

export function createApiRouter(services, { jwtSecret } = {}) {
  const router = express.Router();
  const auth = authenticateJwt(services.users, jwtSecret);

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Please try again later.' },
  });

  // Health Check
  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      storage: 'XML-Only',
      timestamp: new Date().toISOString(),
    });
  });

  // ================== AUTHENTICATION ==================
  router.post('/auth/login', authLimiter, async (req, res) => {
    try {
      const identifier = cleanStr(req.body?.identifier || req.body?.email || req.body?.username, 120);
      const password = String(req.body?.password || '');

      if (!identifier || !password) {
        return res.status(400).json({ error: 'Email/username and password are required' });
      }

      const user = await services.users.verifyCredentials(identifier, password);
      if (!user) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      await services.audit.log({
        actorUserId: user.UserId,
        actorRole: user.Role,
        action: 'AUTH_LOGIN',
        targetType: 'User',
        targetId: user.UserId,
        details: 'Successful login',
        ipAddress: req.ip,
      });

      const token = signJwt(user, jwtSecret);
      return res.json({ token, user });
    } catch (err) {
      return res.status(401).json({ error: err.message });
    }
  });

  router.get('/auth/me', auth, async (req, res) => {
    const user = await services.users.getUserById(req.user.userId);
    res.json({ user });
  });

  /**
   * Authorized registration: only Admin or SuperAdmin can register new employee/user accounts.
   */
  router.post(
    '/auth/register',
    auth,
    requireRoles(ROLES.SUPER_ADMIN, ROLES.ADMIN),
    async (req, res) => {
      try {
        const requestedRole = cleanStr(req.body?.role || ROLES.EMPLOYEE, 30);
        if (
          (requestedRole === ROLES.SUPER_ADMIN || requestedRole === ROLES.ADMIN) &&
          req.user.role !== ROLES.SUPER_ADMIN
        ) {
          return res.status(403).json({
            error: 'Only Super Admin can create Admin or Super Admin accounts',
          });
        }

        if (requestedRole === ROLES.EMPLOYEE) {
          const employee = await services.employees.createEmployee(
            {
              name: cleanStr(req.body?.name, 120),
              email: cleanStr(req.body?.email, 120),
              phone: cleanStr(req.body?.phone, 30),
              department: cleanStr(req.body?.department || 'IT', 60),
              designation: cleanStr(req.body?.designation || 'Software Developer', 80),
              managerId: cleanStr(req.body?.managerId, 30),
              role: ROLES.EMPLOYEE,
              joiningDate: cleanStr(req.body?.joiningDate, 20),
              password: req.body?.password,
            },
            req.user,
          );
          const user = await services.users.getUserById(employee.UserId);
          return res.status(201).json({ employee, user });
        }

        const user = await services.users.createUser(
          {
            name: cleanStr(req.body?.name, 120),
            email: cleanStr(req.body?.email, 120),
            password: req.body?.password,
            role: requestedRole,
          },
          req.user,
        );
        return res.status(201).json({ user });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    },
  );

  // ================== SUPER ADMIN USER / ADMIN MANAGEMENT ==================
  router.get(
    '/users',
    auth,
    requireRoles(ROLES.SUPER_ADMIN, ROLES.ADMIN),
    async (req, res) => {
      try {
        const users = await services.users.listUsers({
          role: cleanStr(req.query.role, 30),
          status: cleanStr(req.query.status, 20),
        });
        res.json({ users });
      } catch (err) {
        res.status(500).json({ error: err.message });
      }
    },
  );

  router.post(
    '/users/admins',
    auth,
    requireRoles(ROLES.SUPER_ADMIN),
    async (req, res) => {
      try {
        const requestedRole = req.body?.role === ROLES.SUPER_ADMIN ? ROLES.SUPER_ADMIN : ROLES.ADMIN;
        const user = await services.users.createUser(
          {
            name: cleanStr(req.body?.name, 120),
            email: cleanStr(req.body?.email, 120),
            password: req.body?.password,
            role: requestedRole,
          },
          req.user,
        );
        res.status(201).json({ user });
      } catch (err) {
        res.status(400).json({ error: err.message });
      }
    },
  );

  router.patch(
    '/users/:userId/status',
    auth,
    requireRoles(ROLES.SUPER_ADMIN),
    async (req, res) => {
      try {
        const status = req.body?.status === 'Inactive' ? 'Inactive' : 'Active';
        const user = await services.users.updateUser(req.params.userId, { status }, req.user);
        res.json({ user });
      } catch (err) {
        res.status(400).json({ error: err.message });
      }
    },
  );

  // ================== DASHBOARD SUMMARY ==================
  router.get('/dashboard/summary', auth, async (req, res) => {
    try {
      const { stats } = await services.employees.listEmployees({ page: 1, pageSize: 1 }, req.user);
      const managers =
        req.user.role === ROLES.EMPLOYEE
          ? []
          : await services.managers.listManagers();
      const departments = await services.departments.listDepartments();
      const alerts = await services.notifications.listAlerts({ limit: 20 }, req.user);
      const todayAttendance = await services.attendance.getDailyAttendanceForAll(
        new Date().toISOString().slice(0, 10),
        req.user,
      );

      res.json({
        stats: {
          ...stats,
          totalManagers: managers.length,
          unreadAlerts: alerts.filter((a) => a.Status === 'Unread').length,
          checkedInToday: todayAttendance.filter((a) => a.Status === 'CheckedIn').length,
        },
        departments,
        managers,
        recentAlerts: alerts.slice(0, 8),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ================== EMPLOYEES ==================
  router.get('/employees', auth, async (req, res) => {
    try {
      const result = await services.employees.listEmployees(
        {
          search: cleanStr(req.query.search, 100),
          department: cleanStr(req.query.department, 60),
          managerId: cleanStr(req.query.managerId, 30),
          status: cleanStr(req.query.status, 20),
          page: Number(req.query.page || 1),
          pageSize: Number(req.query.pageSize || 20),
        },
        req.user,
      );
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/employees/:employeeId', auth, async (req, res) => {
    try {
      const access = await canAccessEmployee(req, services.employees, req.params.employeeId);
      if (access.notFound) return res.status(404).json({ error: 'Employee not found' });
      if (!access.allowed) return res.status(403).json({ error: 'Forbidden' });
      return res.json({ employee: access.employee });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.post(
    '/employees',
    auth,
    requireRoles(ROLES.SUPER_ADMIN, ROLES.ADMIN),
    async (req, res) => {
      try {
        const employee = await services.employees.createEmployee(
          {
            name: cleanStr(req.body?.name, 120),
            email: cleanStr(req.body?.email, 120),
            phone: cleanStr(req.body?.phone, 30),
            department: cleanStr(req.body?.department || 'IT', 60),
            designation: cleanStr(req.body?.designation || 'Software Developer', 80),
            managerId: cleanStr(req.body?.managerId, 30),
            role: ROLES.EMPLOYEE,
            joiningDate: cleanStr(req.body?.joiningDate, 20),
            status: cleanStr(req.body?.status || 'Active', 20),
            password: req.body?.password,
          },
          req.user,
        );
        res.status(201).json({ employee });
      } catch (err) {
        res.status(400).json({ error: err.message });
      }
    },
  );

  router.put('/employees/:employeeId', auth, async (req, res) => {
    try {
      const { employeeId } = req.params;
      if (req.user.role === ROLES.EMPLOYEE) {
        if (req.user.employeeId !== employeeId) {
          return res.status(403).json({ error: 'Employees can only update their own profile' });
        }
        // Employees can only update permitted profile fields
        const employee = await services.employees.updateEmployee(
          employeeId,
          { phone: cleanStr(req.body?.phone, 30) },
          req.user,
        );
        return res.json({ employee });
      }

      if (req.user.role !== ROLES.SUPER_ADMIN && req.user.role !== ROLES.ADMIN) {
        return res.status(403).json({ error: 'Forbidden: Admin access required' });
      }

      const employee = await services.employees.updateEmployee(
        employeeId,
        {
          name: req.body?.name !== undefined ? cleanStr(req.body.name, 120) : undefined,
          email: req.body?.email !== undefined ? cleanStr(req.body.email, 120) : undefined,
          phone: req.body?.phone !== undefined ? cleanStr(req.body.phone, 30) : undefined,
          department: req.body?.department !== undefined ? cleanStr(req.body.department, 60) : undefined,
          designation: req.body?.designation !== undefined ? cleanStr(req.body.designation, 80) : undefined,
          managerId: req.body?.managerId !== undefined ? cleanStr(req.body.managerId, 30) : undefined,
          joiningDate: req.body?.joiningDate !== undefined ? cleanStr(req.body.joiningDate, 20) : undefined,
          status: req.body?.status !== undefined ? cleanStr(req.body.status, 20) : undefined,
        },
        req.user,
      );
      return res.json({ employee });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  router.post(
    '/employees/:employeeId/assign-manager',
    auth,
    requireRoles(ROLES.SUPER_ADMIN, ROLES.ADMIN),
    async (req, res) => {
      try {
        const employee = await services.employees.assignManager(
          req.params.employeeId,
          cleanStr(req.body?.managerId, 30),
          req.user,
        );
        res.json({ employee });
      } catch (err) {
        res.status(400).json({ error: err.message });
      }
    },
  );

  router.post(
    '/employees/:employeeId/transfer',
    auth,
    requireRoles(ROLES.SUPER_ADMIN, ROLES.ADMIN),
    async (req, res) => {
      try {
        const employee = await services.employees.transferDepartment(
          req.params.employeeId,
          cleanStr(req.body?.department, 60),
          req.body?.managerId !== undefined ? cleanStr(req.body.managerId, 30) : undefined,
          req.user,
        );
        res.json({ employee });
      } catch (err) {
        res.status(400).json({ error: err.message });
      }
    },
  );

  router.post(
    '/employees/:employeeId/deactivate',
    auth,
    requireRoles(ROLES.SUPER_ADMIN, ROLES.ADMIN),
    async (req, res) => {
      try {
        const employee = await services.employees.deactivateEmployee(req.params.employeeId, req.user);
        res.json({ employee });
      } catch (err) {
        res.status(400).json({ error: err.message });
      }
    },
  );

  // ================== MANAGERS & DEPARTMENTS ==================
  router.get(
    '/managers',
    auth,
    requireRoles(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.MANAGER),
    async (req, res) => {
      try {
        let managers = await services.managers.listManagers();
        if (req.user.role === ROLES.MANAGER) {
          managers = managers.filter((m) => m.ManagerId === req.user.managerId);
        }
        res.json({ managers });
      } catch (err) {
        res.status(500).json({ error: err.message });
      }
    },
  );

  router.post(
    '/managers',
    auth,
    requireRoles(ROLES.SUPER_ADMIN, ROLES.ADMIN),
    async (req, res) => {
      try {
        const manager = await services.managers.createManager(
          {
            name: cleanStr(req.body?.name, 120),
            email: cleanStr(req.body?.email, 120),
            phone: cleanStr(req.body?.phone, 30),
            department: cleanStr(req.body?.department || 'IT', 60),
            designation: cleanStr(req.body?.designation || 'Team Manager', 80),
            password: req.body?.password,
          },
          req.user,
        );
        res.status(201).json({ manager });
      } catch (err) {
        res.status(400).json({ error: err.message });
      }
    },
  );

  router.get('/departments', auth, async (_req, res) => {
    try {
      const departments = await services.departments.listDepartments();
      res.json({ departments });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post(
    '/departments',
    auth,
    requireRoles(ROLES.SUPER_ADMIN, ROLES.ADMIN),
    async (req, res) => {
      try {
        const department = await services.departments.createDepartment(
          {
            code: cleanStr(req.body?.code, 20),
            name: cleanStr(req.body?.name, 100),
            headManagerId: cleanStr(req.body?.headManagerId, 30),
          },
          req.user,
        );
        res.status(201).json({ department });
      } catch (err) {
        res.status(400).json({ error: err.message });
      }
    },
  );

  // ================== ATTENDANCE ==================
  router.get('/attendance/daily', auth, async (req, res) => {
    try {
      const dateStr = cleanStr(req.query.date, 20) || new Date().toISOString().slice(0, 10);
      const records = await services.attendance.getDailyAttendanceForAll(dateStr, req.user);
      res.json({ date: dateStr, records });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/attendance/:employeeId', auth, async (req, res) => {
    try {
      const access = await canAccessEmployee(req, services.employees, req.params.employeeId);
      if (access.notFound) return res.status(404).json({ error: 'Employee not found' });
      if (!access.allowed) return res.status(403).json({ error: 'Forbidden' });

      const month = cleanStr(req.query.month, 10) || new Date().toISOString().slice(0, 7);
      const data = await services.attendance.getMonthlyAttendance(req.params.employeeId, month);
      return res.json(data);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/attendance/:employeeId/check-in', auth, async (req, res) => {
    try {
      const access = await canAccessEmployee(req, services.employees, req.params.employeeId);
      if (access.notFound) return res.status(404).json({ error: 'Employee not found' });
      if (!access.allowed) return res.status(403).json({ error: 'Forbidden' });

      const record = await services.attendance.checkIn(
        req.params.employeeId,
        {
          timestamp: cleanStr(req.body?.timestamp, 40) || new Date().toISOString(),
          activityNote: cleanStr(req.body?.activityNote, 200),
        },
        req.user,
      );
      return res.status(201).json({ record });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  router.post('/attendance/:employeeId/check-out', auth, async (req, res) => {
    try {
      const access = await canAccessEmployee(req, services.employees, req.params.employeeId);
      if (access.notFound) return res.status(404).json({ error: 'Employee not found' });
      if (!access.allowed) return res.status(403).json({ error: 'Forbidden' });

      const record = await services.attendance.checkOut(
        req.params.employeeId,
        {
          timestamp: cleanStr(req.body?.timestamp, 40) || new Date().toISOString(),
          activityNote: cleanStr(req.body?.activityNote, 200),
        },
        req.user,
      );
      return res.json({ record });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  router.post('/attendance/:employeeId/correction', auth, async (req, res) => {
    try {
      const access = await canAccessEmployee(req, services.employees, req.params.employeeId);
      if (access.notFound) return res.status(404).json({ error: 'Employee not found' });
      if (!access.allowed) return res.status(403).json({ error: 'Forbidden' });

      const record = await services.attendance.submitCorrection(
        req.params.employeeId,
        {
          date: cleanStr(req.body?.date, 20),
          checkInTime: cleanStr(req.body?.checkInTime, 40),
          checkOutTime: cleanStr(req.body?.checkOutTime, 40),
          reason: cleanStr(req.body?.reason, 300),
          workActivityNote: cleanStr(req.body?.workActivityNote, 200),
        },
        req.user,
      );
      return res.json({ record });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  // ================== BREAKS & 1-HOUR REMINDER ==================
  router.get('/breaks/:employeeId', auth, async (req, res) => {
    try {
      const access = await canAccessEmployee(req, services.employees, req.params.employeeId);
      if (access.notFound) return res.status(404).json({ error: 'Employee not found' });
      if (!access.allowed) return res.status(403).json({ error: 'Forbidden' });

      const month = cleanStr(req.query.month, 10) || new Date().toISOString().slice(0, 7);
      const breaks = await services.breaks.listBreaks(req.params.employeeId, month);
      return res.json({ employeeId: req.params.employeeId, month, breaks });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/breaks/:employeeId/start', auth, async (req, res) => {
    try {
      const access = await canAccessEmployee(req, services.employees, req.params.employeeId);
      if (access.notFound) return res.status(404).json({ error: 'Employee not found' });
      if (!access.allowed) return res.status(403).json({ error: 'Forbidden' });

      const breakRecord = await services.breaks.startBreak(
        req.params.employeeId,
        {
          breakType: cleanStr(req.body?.breakType || 'RestBreak', 40),
          notes: cleanStr(req.body?.notes, 200),
        },
        req.user,
      );
      return res.status(201).json({ breakRecord });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  router.post('/breaks/:employeeId/complete', auth, async (req, res) => {
    try {
      const access = await canAccessEmployee(req, services.employees, req.params.employeeId);
      if (access.notFound) return res.status(404).json({ error: 'Employee not found' });
      if (!access.allowed) return res.status(403).json({ error: 'Forbidden' });

      const breakRecord = await services.breaks.completeBreak(
        req.params.employeeId,
        { breakId: cleanStr(req.body?.breakId, 30) },
        req.user,
      );
      return res.json({ breakRecord });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  router.post('/breaks/:employeeId/check-reminder', auth, async (req, res) => {
    try {
      const access = await canAccessEmployee(req, services.employees, req.params.employeeId);
      if (access.notFound) return res.status(404).json({ error: 'Employee not found' });
      if (!access.allowed) return res.status(403).json({ error: 'Forbidden' });

      const simMin =
        req.body?.simulatedContinuousMinutes !== undefined
          ? Number(req.body.simulatedContinuousMinutes)
          : null;
      const result = await services.breaks.evaluateContinuousWorkReminder(
        req.params.employeeId,
        { simulatedContinuousMinutes: simMin },
        req.user,
      );
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  // ================== ALERTS & NOTIFICATIONS ==================
  router.get('/alerts', auth, async (req, res) => {
    try {
      const alerts = await services.notifications.listAlerts(
        {
          type: cleanStr(req.query.type, 40),
          status: cleanStr(req.query.status, 30),
          limit: Number(req.query.limit || 100),
        },
        req.user,
      );
      res.json({ alerts });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/alerts/:alertId/acknowledge', auth, async (req, res) => {
    try {
      const alert = await services.notifications.acknowledgeAlert(
        req.params.alertId,
        {
          notes: cleanStr(req.body?.notes, 300),
          status: cleanStr(req.body?.status || 'Acknowledged', 30),
        },
        req.user,
      );
      res.json({ alert });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // ================== LIVE MONITORING (TRANSPARENT & CONSENT-GATED) ==================
  router.get('/monitoring/overview', auth, async (req, res) => {
    try {
      const overview = await services.monitoring.getMonitoringOverview(req.user);
      res.json(overview);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/monitoring/:employeeId/consent', auth, async (req, res) => {
    try {
      const access = await canAccessEmployee(req, services.employees, req.params.employeeId);
      if (access.notFound) return res.status(404).json({ error: 'Employee not found' });
      if (!access.allowed) return res.status(403).json({ error: 'Forbidden' });

      const consent = await services.monitoring.updateConsent(
        req.params.employeeId,
        {
          webcamConsent: Boolean(req.body?.webcamConsent),
          faceRecognitionConsent: Boolean(req.body?.faceRecognitionConsent),
        },
        req.user,
      );
      return res.json({ consent });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  router.post('/monitoring/:employeeId/status', auth, async (req, res) => {
    try {
      const access = await canAccessEmployee(req, services.employees, req.params.employeeId);
      if (access.notFound) return res.status(404).json({ error: 'Employee not found' });
      if (!access.allowed) return res.status(403).json({ error: 'Forbidden' });

      const liveStatus = await services.monitoring.updateLiveStatus(
        req.params.employeeId,
        {
          presenceStatus: cleanStr(req.body?.presenceStatus || 'Online', 30),
          cameraIndicatorActive: Boolean(req.body?.cameraIndicatorActive),
          currentActivity: cleanStr(req.body?.currentActivity || 'Working', 100),
        },
        req.user,
      );
      return res.json({ liveStatus });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  router.post('/monitoring/voice-command', auth, async (req, res) => {
    try {
      const event = await services.monitoring.recordVoiceCommand(
        {
          employeeId: cleanStr(req.body?.employeeId || req.user.employeeId, 30),
          commandText: cleanStr(req.body?.commandText, 200),
          channel: cleanStr(req.body?.channel || 'DashboardVoice', 40),
        },
        req.user,
      );
      res.status(201).json({ event });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/monitoring/emergency', auth, async (req, res) => {
    try {
      const result = await services.monitoring.triggerEmergencyAlert(
        {
          employeeId: cleanStr(req.body?.employeeId || req.user.employeeId, 30),
          location: cleanStr(req.body?.location || 'Office Floor', 80),
          description: cleanStr(req.body?.description, 300),
        },
        req.user,
      );
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // ================== SETTINGS & AUDIT LOGS (SUPER ADMIN / ADMIN) ==================
  router.get('/settings', auth, async (_req, res) => {
    try {
      const settings = await services.settings.getSettings();
      res.json({ settings });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.put(
    '/settings',
    auth,
    requireRoles(ROLES.SUPER_ADMIN),
    async (req, res) => {
      try {
        const settings = await services.settings.updateSettings(req.body || {}, req.user);
        res.json({ settings });
      } catch (err) {
        res.status(400).json({ error: err.message });
      }
    },
  );

  router.get(
    '/audit-logs',
    auth,
    requireRoles(ROLES.SUPER_ADMIN, ROLES.ADMIN),
    async (req, res) => {
      try {
        const logs = await services.audit.getRecentLogs(Number(req.query.limit || 50));
        res.json({ logs });
      } catch (err) {
        res.status(500).json({ error: err.message });
      }
    },
  );

  return router;
}
