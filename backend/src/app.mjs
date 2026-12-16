import http from 'node:http';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import { config } from './config/env.mjs';
import { createServiceContainer } from './services/container.mjs';
import { createApiRouter } from './routes/apiRoutes.mjs';
import { WsHub } from './ws/WsHub.mjs';

export async function createBackendApp({
  dbRoot = config.dbRoot,
  jwtSecret = config.jwtSecret,
  seedDemo = true,
} = {}) {
  const services = await createServiceContainer({ dbRoot, seedDemo });

  const app = express();
  app.use(
    helmet({
      contentSecurityPolicy: false,
    }),
  );
  app.use(
    cors({
      origin: [config.corsOrigin, 'http://localhost:4000', 'http://localhost:4200'],
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  const globalLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use('/api', globalLimiter);

  app.use('/api', createApiRouter(services, { jwtSecret }));

  // Block any direct static access to Database XML folder
  app.use('/Database', (_req, res) => {
    res.status(403).json({ error: 'Direct access to XML storage is prohibited' });
  });

  const server = http.createServer(app);
  const wsHub = new WsHub(server, { jwtSecret });
  services.attachWsHub(wsHub);

  return { app, server, services, wsHub };
}
