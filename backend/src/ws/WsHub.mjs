import jwt from 'jsonwebtoken';
import { WebSocketServer } from 'ws';
import { config } from '../config/env.mjs';
import { ROLES } from '../services/UserService.mjs';

export class WsHub {
  constructor(server, { jwtSecret = config.jwtSecret } = {}) {
    this.jwtSecret = jwtSecret;
    this.clients = new Set();
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', (socket, req) => {
      try {
        const url = new URL(req.url || '/ws', 'http://localhost');
        const token =
          url.searchParams.get('token') ||
          req.headers['sec-websocket-protocol'] ||
          '';

        if (!token) {
          socket.close(4001, 'Authentication token required');
          return;
        }

        const claims = jwt.verify(token, this.jwtSecret);
        const clientInfo = {
          socket,
          userId: claims.userId,
          role: claims.role,
          employeeId: claims.employeeId || '',
          managerId: claims.managerId || '',
          name: claims.name || '',
        };

        this.clients.add(clientInfo);
        socket.send(
          JSON.stringify({
            type: 'ws.connected',
            timestamp: new Date().toISOString(),
            payload: {
              userId: clientInfo.userId,
              role: clientInfo.role,
            },
          }),
        );

        socket.on('close', () => {
          this.clients.delete(clientInfo);
        });

        socket.on('error', () => {
          this.clients.delete(clientInfo);
        });
      } catch {
        socket.close(4003, 'Invalid or expired token');
      }
    });
  }

  /**
   * Sends real-time events strictly to authorized clients only.
   */
  broadcastAuthorized({
    type,
    timestamp = new Date().toISOString(),
    payload,
    targetRoles = [ROLES.SUPER_ADMIN, ROLES.ADMIN],
    targetManagerIds = [],
    targetEmployeeId = null,
  }) {
    const message = JSON.stringify({ type, timestamp, payload });
    const managerSet = new Set((targetManagerIds || []).filter(Boolean));
    const roleSet = new Set(targetRoles || []);

    for (const client of this.clients) {
      if (client.socket.readyState !== 1) continue;

      const isAdminRole = roleSet.has(client.role);
      const isTargetManager =
        client.role === ROLES.MANAGER &&
        client.managerId &&
        managerSet.has(client.managerId);
      const isTargetEmployee =
        client.role === ROLES.EMPLOYEE &&
        targetEmployeeId &&
        client.employeeId === targetEmployeeId;

      if (isAdminRole || isTargetManager || isTargetEmployee) {
        client.socket.send(message);
      }
    }
  }

  close() {
    for (const client of this.clients) {
      try {
        client.socket.close();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
    this.wss.close();
  }
}
