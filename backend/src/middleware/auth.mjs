import jwt from 'jsonwebtoken';
import { config } from '../config/env.mjs';
import { ROLES } from '../services/UserService.mjs';

export function signJwt(user, secret = config.jwtSecret) {
  return jwt.sign(
    {
      userId: user.UserId,
      username: user.Username,
      name: user.Name,
      email: user.Email,
      role: user.Role,
      employeeId: user.EmployeeId || '',
      managerId: user.ManagerId || '',
    },
    secret,
    { expiresIn: config.jwtExpiresIn },
  );
}

export function authenticateJwt(userService, secret = config.jwtSecret) {
  return async (req, res, next) => {
    try {
      const authHeader = req.headers.authorization || '';
      if (!authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Missing Bearer authentication token' });
      }
      const token = authHeader.slice(7).trim();
      const claims = jwt.verify(token, secret);

      // Re-verify user status against XML store on sensitive API access
      const currentUser = await userService.getUserById(claims.userId);
      if (!currentUser || currentUser.Status !== 'Active') {
        return res.status(401).json({ error: 'User account is inactive or missing' });
      }

      req.user = {
        userId: currentUser.UserId,
        username: currentUser.Username,
        name: currentUser.Name,
        email: currentUser.Email,
        role: currentUser.Role,
        employeeId: currentUser.EmployeeId || '',
        managerId: currentUser.ManagerId || '',
      };
      next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired authentication token' });
    }
  };
}

export function requireRoles(...allowedRoles) {
  const allowed = new Set(allowedRoles);
  return (req, res, next) => {
    if (!req.user || !allowed.has(req.user.role)) {
      return res.status(403).json({
        error: 'Forbidden: insufficient role permissions',
      });
    }
    next();
  };
}

export async function canAccessEmployee(req, employeeService, employeeId) {
  if (!req.user) return { allowed: false, employee: null };
  const emp = await employeeService.getEmployeeById(employeeId);
  if (!emp) return { allowed: false, employee: null, notFound: true };

  if (req.user.role === ROLES.SUPER_ADMIN || req.user.role === ROLES.ADMIN) {
    return { allowed: true, employee: emp };
  }
  if (req.user.role === ROLES.MANAGER) {
    return {
      allowed: Boolean(req.user.managerId && emp.ManagerId === req.user.managerId),
      employee: emp,
    };
  }
  if (req.user.role === ROLES.EMPLOYEE) {
    return {
      allowed: Boolean(req.user.employeeId && emp.EmployeeId === req.user.employeeId),
      employee: emp,
    };
  }
  return { allowed: false, employee: emp };
}
