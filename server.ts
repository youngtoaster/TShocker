import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { createAdminApiRouter } from './server/adminApi.ts';
import { createRestRouter } from './server/restRouter.ts';
import { TSHOCK_VERSION, TERRARIA_VERSION } from './server/store.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number.parseInt(process.env.PORT || '3000', 10);
const HOST = '0.0.0.0';
const isProd = process.env.NODE_ENV === 'production' || fs.existsSync(path.join(__dirname, 'dist', 'index.html'));

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));

  // GUI Management API
  app.use('/api', createAdminApiRouter());

  // TShock-compatible REST API
  const restRouter = createRestRouter();
  app.use(restRouter);

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (
        req.path.startsWith('/api/') ||
        req.path.startsWith('/v2/') ||
        req.path.startsWith('/v3/') ||
        req.path.startsWith('/v4/') ||
        req.path.startsWith('/world/') ||
        req.path.startsWith('/lists/') ||
        req.path.startsWith('/token')
      ) {
        return next();
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[TShocker Error]', err);
    res.status(500).json({ status: '500', error: 'Internal server error.' });
  });

  app.listen(PORT, HOST, () => {
    console.log(`TShocker Studio (TShock ${TSHOCK_VERSION} / Terraria ${TERRARIA_VERSION}) listening on http://${HOST}:${PORT}`);
  });

  const flushAndExit = () => {
    try {
      import('./server/store.ts').then((m) => m.appStore.saveNow()).finally(() => process.exit(0));
    } catch {
      process.exit(0);
    }
  };
  process.once('SIGINT', flushAndExit);
  process.once('SIGTERM', flushAndExit);
}

startServer().catch((err) => {
  console.error('Failed to start TShocker server:', err);
  process.exit(1);
});
