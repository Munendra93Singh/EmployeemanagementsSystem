import { config } from './config/env.mjs';
import { createBackendApp } from './app.mjs';

const { server } = await createBackendApp();

server.listen(config.port, () => {
  console.log(`EMS XML Backend + WebSocket server running on http://localhost:${config.port}`);
  console.log(`XML Database root: ${config.dbRoot}`);
});
