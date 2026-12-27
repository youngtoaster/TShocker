import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { appStore, APP_VERSION } from './store.ts';
import { jobManager } from './jobs.ts';
import { processManager, type ServerEngine } from './processManager.ts';
import { getDataRoot, getDotnetDir, getEngineDir, getServerDir, getSteamCmdDir } from './paths.ts';
import {
  checkAppRelease,
  checkTModLoaderRelease,
  checkTShockRelease,
  readInstalledVersions,
  startAppUpdateDownloadJob,
  startDotnetInstallJob,
  startServerEngineInstallOrUpdateJob,
} from './updater.ts';
import {
  checkInstalledModpackUpdates,
  extractWorkshopId,
  findLocalSteamWorkshopModDirs,
  getModpackDetails,
  getSteamCmdExe,
  readInstalledModpacks,
  searchOnlineModpacks,
  startInstallOrUpdateModpackJob,
  writeInstalledModpacks,
} from './modpacks.ts';

export function createDesktopRoutes() {
  const router = express.Router();

  // --- System Info ---
  router.get('/system/info', (_req, res) => {
    const installed = readInstalledVersions();
    const dotnetExe = processManager.findDotnetExecutable();
    res.json({
      appVersion: APP_VERSION,
      platform: process.platform,
      arch: process.arch,
      dataRoot: getDataRoot(),
      tshockDir: getEngineDir('tshock'),
      tmodloaderDir: getEngineDir('tmodloader'),
      dotnetDir: getDotnetDir(),
      steamCmdInstalled: Boolean(getSteamCmdExe()),
      steamCmdDir: getSteamCmdDir(),
      localSteamWorkshopDirs: findLocalSteamWorkshopModDirs(),
      dotnetDetected: Boolean(dotnetExe),
      dotnetPath: dotnetExe,
      installed,
      runningServers: processManager.listRunningIds(),
    });
  });

  // --- Real-time Jobs & Progress ---
  router.get('/jobs', (_req, res) => {
    res.json({ jobs: jobManager.snapshot() });
  });

  router.get('/jobs/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (jobs: unknown) => {
      res.write(`data: ${JSON.stringify(jobs)}\n\n`);
    };

    send(jobManager.snapshot());
    const handler = (jobs: unknown) => send(jobs);
    jobManager.on('update', handler);
    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(keepAlive);
      jobManager.off('update', handler);
    });
  });

  router.post('/jobs/:jobId/cancel', (req, res) => {
    const ok = jobManager.cancel(String(req.params.jobId));
    res.json({ ok });
  });

  router.post('/jobs/clear', (_req, res) => {
    jobManager.clearFinished();
    res.json({ ok: true });
  });

  // --- Real-time Server Log SSE Stream ---
  router.get('/servers/:id/logs/stream', (req, res) => {
    const serverId = String(req.params.id);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const onLog = (evt: { serverId: string; level: string; line: string; ts: string }) => {
      if (evt.serverId !== serverId) return;
      res.write(`event: log\ndata: ${JSON.stringify(evt)}\n\n`);
    };
    const onStatus = (evt: { serverId: string; status: string; pid: number | null; engine: string }) => {
      if (evt.serverId !== serverId) return;
      res.write(`event: status\ndata: ${JSON.stringify(evt)}\n\n`);
    };

    processManager.on('log', onLog);
    processManager.on('status', onStatus);
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);

    req.on('close', () => {
      clearInterval(ping);
      processManager.off('log', onLog);
      processManager.off('status', onStatus);
    });
  });

  // --- Switch server engine (TShock / tModLoader) ---
  router.put('/servers/:id/engine', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const nextEngine: ServerEngine = req.body?.engine === 'tmodloader' ? 'tmodloader' : 'tshock';
    if (processManager.isRunning(server.id)) {
      return res.status(409).json({ error: 'Stop the server before switching its engine.' });
    }
    server.engine = nextEngine;
    server.addLog('info', 'Engine', `Switched server engine to ${nextEngine === 'tshock' ? 'TShock' : 'tModLoader'}.`);
    appStore.saveNow();
    return res.json({ server: server.toDetail() });
  });

  // --- Dedicated Server & App Updates ---
  router.get('/updates/status', async (req, res) => {
    const force = req.query.force === '1' || req.query.force === 'true';
    const installed = readInstalledVersions();
    const [tshockRes, tmlRes, appRes] = await Promise.allSettled([
      checkTShockRelease(force),
      checkTModLoaderRelease(force),
      checkAppRelease(APP_VERSION, force),
    ]);

    const tshockLatest = tshockRes.status === 'fulfilled' ? tshockRes.value : null;
    const tmlLatest = tmlRes.status === 'fulfilled' ? tmlRes.value : null;
    const appCheck =
      appRes.status === 'fulfilled'
        ? appRes.value
        : { currentVersion: APP_VERSION, updateAvailable: false, latest: null, error: 'Failed to reach GitHub.' };

    const tshockInstalled = Boolean(processManager.getEngineExecutable('tshock'));
    const tmlInstalled = Boolean(processManager.getEngineExecutable('tmodloader'));

    res.json({
      checkedAt: new Date().toISOString(),
      installed,
      dotnetReady: Boolean(processManager.findDotnetExecutable()),
      engines: {
        tshock: {
          installedOnDisk: tshockInstalled,
          installedVersion: installed.tshock.version,
          installedTerrariaVersion: installed.tshock.terrariaVersion,
          latest: tshockLatest,
          updateAvailable: Boolean(
            tshockInstalled && tshockLatest && installed.tshock.version && installed.tshock.version !== tshockLatest.version
          ),
          error: tshockRes.status === 'rejected' ? String(tshockRes.reason?.message || tshockRes.reason) : null,
        },
        tmodloader: {
          installedOnDisk: tmlInstalled,
          installedVersion: installed.tmodloader.version,
          installedTerrariaVersion: installed.tmodloader.terrariaVersion,
          latest: tmlLatest,
          updateAvailable: Boolean(
            tmlInstalled && tmlLatest && installed.tmodloader.version && installed.tmodloader.version !== tmlLatest.version
          ),
          error: tmlRes.status === 'rejected' ? String(tmlRes.reason?.message || tmlRes.reason) : null,
        },
      },
      app: appCheck,
    });
  });

  router.post('/updates/server/install', async (req, res) => {
    try {
      const engine: ServerEngine = req.body?.engine === 'tmodloader' ? 'tmodloader' : 'tshock';
      const { jobId, release } = await startServerEngineInstallOrUpdateJob(engine, appStore.listServers());
      appStore.saveNow();
      res.status(202).json({ jobId, release });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/updates/dotnet/install', async (req, res) => {
    try {
      const version = String(req.body?.version || '9.0.4').trim();
      const jobId = await startDotnetInstallJob(version);
      res.status(202).json({ jobId });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/updates/app/download', async (_req, res) => {
    try {
      const { jobId, release } = await startAppUpdateDownloadJob(APP_VERSION);
      res.status(202).json({ jobId, release });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // --- Online Modpacks Discovery & Management ---
  router.get('/modpacks/online', async (req, res) => {
    try {
      const q = String(req.query.q || '');
      const sortRaw = String(req.query.sort || 'toprated');
      const sort = sortRaw === 'trend' || sortRaw === 'mostrecent' ? sortRaw : 'toprated';
      const page = Number.parseInt(String(req.query.page || '1'), 10) || 1;
      const force = req.query.force === '1';
      const result = await searchOnlineModpacks({ query: q, sort, page, force });
      res.json(result);
    } catch (err: any) {
      res.status(502).json({ error: err.message || 'Failed to fetch online modpacks.' });
    }
  });

  router.get('/modpacks/online/:collectionId', async (req, res) => {
    try {
      const details = await getModpackDetails(String(req.params.collectionId));
      res.json(details);
    } catch (err: any) {
      res.status(404).json({ error: err.message || 'Failed to fetch modpack metadata.' });
    }
  });

  router.get('/servers/:id/modpacks', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const serverDir = getServerDir(server.id);
    const modsDir = path.join(serverDir, 'Mods');
    let localTmods: string[] = [];
    try {
      localTmods = fs.readdirSync(modsDir).filter((f) => f.toLowerCase().endsWith('.tmod'));
    } catch {}
    res.json({
      modpacks: readInstalledModpacks(server.id),
      localTmods,
      modsDir,
      steamCmdInstalled: Boolean(getSteamCmdExe()),
      localSteamWorkshopDirs: findLocalSteamWorkshopModDirs(),
    });
  });

  router.post('/servers/:id/modpacks/check-updates', async (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    try {
      const modpacks = await checkInstalledModpackUpdates(server.id);
      res.json({ modpacks });
    } catch (err: any) {
      res.status(502).json({ error: err.message });
    }
  });

  router.post('/servers/:id/modpacks/install', async (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    try {
      const rawId = String(req.body?.collectionId || '').trim();
      const collectionId = extractWorkshopId(rawId);
      if (!collectionId) {
        return res.status(400).json({ error: 'Enter a valid Steam Workshop collection ID or URL.' });
      }
      const { jobId, modpack } = await startInstallOrUpdateModpackJob(server, collectionId, {
        isUpdate: Boolean(req.body?.isUpdate),
        useSteamCmd: req.body?.useSteamCmd !== false,
        steamUser: req.body?.steamUser ? String(req.body.steamUser).trim() : undefined,
        steamPass: req.body?.steamPass ? String(req.body.steamPass) : undefined,
        steamGuard: req.body?.steamGuard ? String(req.body.steamGuard).trim() : undefined,
      });
      res.status(202).json({ jobId, modpack });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/servers/:id/modpacks/:modpackId/activate', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const targetId = String(req.params.modpackId);
    const list = readInstalledModpacks(server.id);
    const found = list.find((m) => m.id === targetId);
    if (!found) return res.status(404).json({ error: 'Modpack not installed.' });
    const modsDir = path.join(getServerDir(server.id), 'Mods');
    fs.mkdirSync(modsDir, { recursive: true });
    const enabledNames = found.installedModFiles.map((f) => f.replace(/\.tmod$/i, ''));
    fs.writeFileSync(path.join(modsDir, 'enabled.json'), JSON.stringify(enabledNames, null, 2), 'utf8');
    fs.writeFileSync(path.join(modsDir, 'install.txt'), found.mods.map((m) => m.id).join('\n'), 'utf8');
    const updated = list.map((m) => ({ ...m, active: m.id === targetId }));
    writeInstalledModpacks(server.id, updated);
    server.addLog('info', 'Modpacks', `Activated modpack "${found.title}" (${enabledNames.length} mods enabled).`);
    appStore.saveNow();
    res.json({ modpacks: updated });
  });

  router.delete('/servers/:id/modpacks/:modpackId', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const targetId = String(req.params.modpackId);
    const list = readInstalledModpacks(server.id);
    const next = list.filter((m) => m.id !== targetId);
    writeInstalledModpacks(server.id, next);
    server.addLog('info', 'Modpacks', `Removed modpack #${targetId} from server manifest.`);
    appStore.saveNow();
    res.json({ modpacks: next });
  });

  router.post('/servers/:id/modpacks/import-tmods', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const filePaths: string[] = Array.isArray(req.body?.filePaths) ? req.body.filePaths : [];
    const modsDir = path.join(getServerDir(server.id), 'Mods');
    fs.mkdirSync(modsDir, { recursive: true });
    const copied: string[] = [];
    for (const fp of filePaths) {
      if (typeof fp !== 'string' || !fp.toLowerCase().endsWith('.tmod')) continue;
      if (!fs.existsSync(fp)) continue;
      const name = path.basename(fp);
      fs.copyFileSync(fp, path.join(modsDir, name));
      copied.push(name);
    }
    if (copied.length > 0) {
      server.addLog('info', 'Modpacks', `Imported ${copied.length} local .tmod file(s).`);
      appStore.saveNow();
    }
    res.json({ copied });
  });

  return router;
}
