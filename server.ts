import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { createAdminApiRouter } from './server/adminApi.ts';
import { createRestRouter } from './server/restRouter.ts';
import { appStore, APP_VERSION, TSHOCK_VERSION, TERRARIA_VERSION } from './server/store.ts';
import { processManager } from './server/processManager.ts';

export interface EmbeddedServerOptions {
  port?: number;
  host?: string;
  distDir?: string;
  isDesktop?: boolean;
}

export interface EmbeddedServerHandle {
  url: string;
  port: number;
  server: http.Server;
  shutdown: () => Promise<void>;
}

export async function startEmbeddedServer(opts: EmbeddedServerOptions = {}): Promise<EmbeddedServerHandle> {
  if (opts.isDesktop) {
    process.env.TSHOCKER_DESKTOP = '1';
  }

  const host = opts.host || (opts.isDesktop ? '127.0.0.1' : '0.0.0.0');
  const desiredPort = opts.port ?? (Number.parseInt(process.env.PORT || '3000', 10) || 3000);
  const distDir = opts.distDir || path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' || opts.isDesktop || fs.existsSync(path.join(distDir, 'index.html'));

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '16mb' }));
  app.use(express.urlencoded({ extended: true }));

  // GUI Management API
  app.use('/api', createAdminApiRouter());

  // TShock-compatible REST API
  const restRouter = createRestRouter();
  app.use(restRouter);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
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

  const server = http.createServer(app);
  const actualPort = await new Promise<number>((resolve, reject) => {
    const onError = (err: any) => {
      if (err?.code === 'EADDRINUSE' && opts.isDesktop && desiredPort !== 0) {
        server.listen(0, host);
      } else {
        reject(err);
      }
    };
    server.once('error', onError);
    server.listen(desiredPort, host, () => {
      server.removeListener('error', onError);
      const addr = server.address();
      resolve(typeof addr === 'object' && addr ? addr.port : desiredPort);
    });
  });

  const url = `http://${host}:${actualPort}`;
  console.log(`TShocker v${APP_VERSION} (TShock ${TSHOCK_VERSION} / Terraria ${TERRARIA_VERSION}) listening on ${url}`);

  const shutdown = async () => {
    try {
      await processManager.stopAll();
    } catch {}
    try {
      appStore.saveNow();
    } catch {}
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      setTimeout(resolve, 1500);
    });
  };

  return { url, port: actualPort, server, shutdown };
}

// Run directly when executed from CLI (not imported by Electron bundle)
const isDirectMain =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  /server\.(ts|js|cjs|mjs)$/i.test(process.argv[1]) &&
  !process.versions?.electron;

if (isDirectMain) {
  startEmbeddedServer()
    .then((handle) => {
      const exitClean = () => {
        handle.shutdown().finally(() => process.exit(0));
      };
      process.once('SIGINT', exitClean);
      process.once('SIGTERM', exitClean);
    })
    .catch((err) => {
      console.error('Failed to start TShocker server:', err);
      process.exit(1);
    });
}
