import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { appStore, APP_VERSION } from './store.ts';
import { jobManager } from './jobs.ts';
import { processManager, checkTcpPortOpen, type ServerEngine } from './processManager.ts';
import { playitManager } from './playitManager.ts';
import {
  getQuickJoinModStatus,
  readQuickJoinAssetDataUrl,
  removeQuickJoinAsset,
  saveAndBuildQuickJoinMod,
  saveQuickJoinAsset,
} from './quickJoinMod.ts';
import { getDataRoot, getDotnetDir, getEngineDir, getServerDir, getSteamCmdDir } from './paths.ts';
import { getSceneTiles, getTileInfoAt, parseTerrariaWorld, renderWorldRegionPng } from './worldParser.ts';
import { getLanNetworkInfo, readDesktopConfig, writeDesktopConfig } from './network.ts';
import { getPresetById } from './presets.ts';
import {
  checkAppRelease,
  checkTModLoaderRelease,
  checkTShockRelease,
  checkVanillaTerrariaRelease,
  detectLocalSteamTerrariaVersion,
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
  installSingleWorkshopModJob,
  readInstalledModpacks,
  repairServerModsFromCache,
  searchOnlineModpacks,
  startInstallOrUpdateModpackJob,
  TML_SSC_MOD_ID,
  toggleInstalledTmlSscMod,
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
    res.write(': connected\n\n');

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
    res.write(': connected\n\n');

    const onLog = (evt: { serverId: string; level: string; line: string; ts: string }) => {
      if (evt.serverId !== serverId) return;
      res.write(`event: log\ndata: ${JSON.stringify(evt)}\n\n`);
    };
    const onStatus = (evt: { serverId: string; status: string; pid: number | null; engine: string }) => {
      if (evt.serverId !== serverId) return;
      res.write(`event: status\ndata: ${JSON.stringify(evt)}\n\n`);
    };
    const onPlayers = (evt: { serverId: string; players: unknown[] }) => {
      if (evt.serverId !== serverId) return;
      res.write(`event: players\ndata: ${JSON.stringify(evt)}\n\n`);
    };
    const onWorldSaved = (evt: { serverId: string; ts: string }) => {
      if (evt.serverId !== serverId) return;
      res.write(`event: world-saved\ndata: ${JSON.stringify(evt)}\n\n`);
    };
    const onWorldLive = (evt: { serverId: string; world: unknown }) => {
      if (evt.serverId !== serverId) return;
      res.write(`event: world-live\ndata: ${JSON.stringify(evt)}\n\n`);
    };

    processManager.on('log', onLog);
    processManager.on('status', onStatus);
    processManager.on('players', onPlayers);
    processManager.on('world-saved', onWorldSaved);
    processManager.on('world-live', onWorldLive);
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);

    req.on('close', () => {
      clearInterval(ping);
      processManager.off('log', onLog);
      processManager.off('status', onStatus);
      processManager.off('players', onPlayers);
      processManager.off('world-saved', onWorldSaved);
      processManager.off('world-live', onWorldLive);
    });
  });

  // --- Switch server engine (TShock / tModLoader) ---
  router.put('/servers/:id/engine', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const nextEngine: ServerEngine =
      req.body?.engine === 'tmodloader' ? 'tmodloader' : req.body?.engine === 'vanilla' ? 'vanilla' : 'tshock';
    if (processManager.isRunning(server.id)) {
      return res.status(409).json({ error: 'Stop the server before switching its engine.' });
    }
    server.engine = nextEngine;
    server.addLog('info', 'Engine', `Switched server engine to ${nextEngine === 'vanilla' ? 'Official Terraria' : nextEngine === 'tshock' ? 'TShock' : 'tModLoader'}.`);
    appStore.saveNow();
    return res.json({ server: server.toDetail() });
  });

  // --- Dedicated Server & App Updates ---
  router.get('/updates/status', async (req, res) => {
    const force = req.query.force === '1' || req.query.force === 'true';
    const installed = readInstalledVersions();
    const localSteamTerraria = detectLocalSteamTerrariaVersion();
    const [vanillaRes, tshockRes, tmlRes, appRes] = await Promise.allSettled([
      checkVanillaTerrariaRelease(force),
      checkTShockRelease(force),
      checkTModLoaderRelease(force),
      checkAppRelease(APP_VERSION, force),
    ]);

    const vanillaLatest = vanillaRes.status === 'fulfilled' ? vanillaRes.value : null;
    const tshockLatest = tshockRes.status === 'fulfilled' ? tshockRes.value : null;
    const tmlLatest = tmlRes.status === 'fulfilled' ? tmlRes.value : null;
    const appCheck =
      appRes.status === 'fulfilled'
        ? appRes.value
        : { currentVersion: APP_VERSION, updateAvailable: false, latest: null, error: 'Failed to reach GitHub.' };

    const vanillaInstalled = Boolean(processManager.getEngineExecutable('vanilla'));
    const tshockInstalled = Boolean(processManager.getEngineExecutable('tshock'));
    const tmlInstalled = Boolean(processManager.getEngineExecutable('tmodloader'));

    const effectiveVanillaVer = installed.vanilla.version || localSteamTerraria.version;
    const tshockMismatch = Boolean(
      localSteamTerraria.version &&
        tshockLatest?.terrariaVersion &&
        localSteamTerraria.version !== tshockLatest.terrariaVersion
    );

    res.json({
      checkedAt: new Date().toISOString(),
      installed,
      dotnetReady: Boolean(processManager.findDotnetExecutable()),
      localSteamTerrariaVersion: localSteamTerraria.version,
      tshockVersionMismatch: tshockMismatch,
      engines: {
        vanilla: {
          installedOnDisk: vanillaInstalled,
          installedVersion: effectiveVanillaVer,
          installedTerrariaVersion: effectiveVanillaVer,
          latest: vanillaLatest,
          updateAvailable: Boolean(
            vanillaInstalled && vanillaLatest && effectiveVanillaVer && effectiveVanillaVer !== vanillaLatest.version
          ),
          error: vanillaRes.status === 'rejected' ? String(vanillaRes.reason?.message || vanillaRes.reason) : null,
        },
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
      const engine: ServerEngine =
        req.body?.engine === 'tmodloader' ? 'tmodloader' : req.body?.engine === 'vanilla' ? 'vanilla' : 'tshock';
      const { jobId, release } = await startServerEngineInstallOrUpdateJob(engine, appStore.listServers());
      appStore.saveNow();
      res.status(202).json({ jobId, release });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/updates/dotnet/install', async (req, res) => {
    try {
      const version = String(req.body?.version || '8.0.34').trim();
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
    let enabledMods: string[] = [];
    try {
      localTmods = fs.readdirSync(modsDir).filter((f) => f.toLowerCase().endsWith('.tmod')).sort();
    } catch {}
    try {
      const enabledPath = path.join(modsDir, 'enabled.json');
      if (fs.existsSync(enabledPath)) {
        const parsed = JSON.parse(fs.readFileSync(enabledPath, 'utf8'));
        if (Array.isArray(parsed)) enabledMods = parsed.map(String);
      }
    } catch {}
    const enabledLower = new Set(enabledMods.map((n) => n.toLowerCase()));
    const modpacks = readInstalledModpacks(server.id).map((pack) => {
      const packNames = pack.installedModFiles.map((f) => f.replace(/\.tmod$/i, ''));
      const enabledInPack = packNames.filter((n) => enabledLower.has(n.toLowerCase())).length;
      return {
        ...pack,
        enabledCount: enabledInPack,
        active: Boolean(pack.active || (packNames.length > 0 && enabledInPack === packNames.length)),
      };
    });
    res.json({
      modpacks,
      localTmods,
      enabledMods,
      modsDir,
      steamCmdInstalled: Boolean(getSteamCmdExe()),
      localSteamWorkshopDirs: findLocalSteamWorkshopModDirs(),
    });
  });

  // --- Update Mods/enabled.json directly ---
  router.put('/servers/:id/modpacks/enabled', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const enabled: string[] = Array.isArray(req.body?.enabledMods)
      ? req.body.enabledMods.map((m: unknown) => String(m).replace(/\.tmod$/i, '').trim()).filter(Boolean)
      : [];
    const modsDir = path.join(getServerDir(server.id), 'Mods');
    fs.mkdirSync(modsDir, { recursive: true });
    fs.writeFileSync(path.join(modsDir, 'enabled.json'), JSON.stringify(enabled, null, 2), 'utf8');
    server.addLog('info', 'Modpacks', `Updated enabled.json (${enabled.length} mod(s) enabled).`);
    appStore.saveNow();
    res.json({ ok: true, enabledMods: enabled });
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
    const enabledPath = path.join(modsDir, 'enabled.json');
    const existing = fs.existsSync(enabledPath)
      ? (() => { try { const p = JSON.parse(fs.readFileSync(enabledPath, 'utf8')); return Array.isArray(p) ? p.map(String) : []; } catch { return []; } })()
      : [];
    const preserve = existing.filter((name) => name === 'WorldgenPacketGuard' || name === 'QuickJoinServer');
    const enabledNames = Array.from(new Set([...preserve, ...found.installedModFiles.map((f) => f.replace(/\.tmod$/i, ''))]));
    fs.writeFileSync(enabledPath, JSON.stringify(enabledNames, null, 2), 'utf8');
    fs.writeFileSync(path.join(modsDir, 'install.txt'), found.mods.map((m) => m.id).join('\n'), 'utf8');
    const updated = list.map((m) => ({ ...m, active: m.id === targetId }));
    writeInstalledModpacks(server.id, updated);
    server.addLog('info', 'Modpacks', `Activated modpack "${found.title}" (${enabledNames.length} mods enabled).`);
    appStore.saveNow();
    res.json({ modpacks: updated, enabledMods: enabledNames });
  });

  router.post('/servers/:id/modpacks/:modpackId/toggle', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const targetId = String(req.params.modpackId);
    const list = readInstalledModpacks(server.id);
    const found = list.find((m) => m.id === targetId);
    if (!found) return res.status(404).json({ error: 'Modpack not installed.' });

    const nextActive = typeof req.body?.enabled === 'boolean' ? req.body.enabled : !found.active;
    const modsDir = path.join(getServerDir(server.id), 'Mods');
    fs.mkdirSync(modsDir, { recursive: true });
    const enabledPath = path.join(modsDir, 'enabled.json');
    let enabledList: string[] = [];
    try {
      if (fs.existsSync(enabledPath)) {
        const parsed = JSON.parse(fs.readFileSync(enabledPath, 'utf8'));
        if (Array.isArray(parsed)) enabledList = parsed.map(String);
      }
    } catch {}

    const packModNames = found.installedModFiles.map((f) => f.replace(/\.tmod$/i, ''));
    const packSet = new Set(packModNames.map((n) => n.toLowerCase()));
    const otherActiveModNames = new Set(
      list
        .filter((m) => m.id !== targetId && m.active)
        .flatMap((m) => m.installedModFiles.map((f) => f.replace(/\.tmod$/i, '').toLowerCase()))
    );

    if (nextActive) {
      const existingLower = new Set(enabledList.map((n) => n.toLowerCase()));
      for (const name of packModNames) {
        if (!existingLower.has(name.toLowerCase())) {
          enabledList.push(name);
          existingLower.add(name.toLowerCase());
        }
      }
    } else {
      enabledList = enabledList.filter((name) => {
        const lower = name.toLowerCase();
        if (name === 'WorldgenPacketGuard' || name === 'QuickJoinServer') return true;
        if (packSet.has(lower) && !otherActiveModNames.has(lower)) return false;
        return true;
      });
    }

    fs.writeFileSync(enabledPath, JSON.stringify(enabledList, null, 2), 'utf8');
    const updated = list.map((m) => (m.id === targetId ? { ...m, active: nextActive } : m));
    writeInstalledModpacks(server.id, updated);
    server.addLog(
      'info',
      'Modpacks',
      `${nextActive ? 'Enabled' : 'Disabled'} modpack "${found.title}" (${packModNames.length} mod(s)).`
    );
    appStore.saveNow();
    res.json({ modpacks: updated, enabledMods: enabledList, active: nextActive, count: packModNames.length });
  });

  router.delete('/servers/:id/modpacks/:modpackId', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const targetId = String(req.params.modpackId);
    const list = readInstalledModpacks(server.id);
    const target = list.find((m) => m.id === targetId);
    const next = list.filter((m) => m.id !== targetId);

    const modsDir = path.join(getServerDir(server.id), 'Mods');
    const protectedLower = new Set(['worldgenpacketguard.tmod', 'quickjoinserver.tmod']);
    const sharedByOthers = new Set(
      next.flatMap((m) => m.installedModFiles.map((f) => path.basename(f).toLowerCase()))
    );

    const deletedFiles: string[] = [];
    const keptShared: string[] = [];
    const removedModNames = new Set<string>();

    if (target && fs.existsSync(modsDir)) {
      const diskFiles = new Map<string, string>();
      try {
        for (const f of fs.readdirSync(modsDir)) {
          diskFiles.set(f.toLowerCase(), f);
        }
      } catch {}

      for (const rawFile of target.installedModFiles) {
        const base = path.basename(rawFile);
        const lower = base.toLowerCase();
        if (protectedLower.has(lower) || sharedByOthers.has(lower)) {
          keptShared.push(base);
          continue;
        }
        const actualName = diskFiles.get(lower);
        if (actualName) {
          const full = path.join(modsDir, actualName);
          try {
            fs.unlinkSync(full);
            deletedFiles.push(actualName);
            removedModNames.add(actualName.replace(/\.tmod$/i, '').toLowerCase());
          } catch {}
        } else {
          removedModNames.add(base.replace(/\.tmod$/i, '').toLowerCase());
        }
      }

      // Clean deleted mods out of enabled.json as well
      const enabledPath = path.join(modsDir, 'enabled.json');
      if (fs.existsSync(enabledPath) && removedModNames.size > 0) {
        try {
          const parsed = JSON.parse(fs.readFileSync(enabledPath, 'utf8'));
          if (Array.isArray(parsed)) {
            const nextEnabled = parsed
              .map(String)
              .filter((n) => !removedModNames.has(n.toLowerCase()));
            fs.writeFileSync(enabledPath, JSON.stringify(nextEnabled, null, 2), 'utf8');
          }
        } catch {}
      }

      // Update install.txt cleanly if the deleted pack was active
      if (target.active) {
        const installTxt = path.join(modsDir, 'install.txt');
        const nextActivePack = next.find((m) => m.active);
        try {
          if (nextActivePack) {
            fs.writeFileSync(installTxt, nextActivePack.mods.map((m) => m.id).join('\n'), 'utf8');
          } else if (fs.existsSync(installTxt)) {
            fs.unlinkSync(installTxt);
          }
        } catch {}
      }
    }

    writeInstalledModpacks(server.id, next);
    server.addLog(
      'info',
      'Modpacks',
      `Deleted modpack "${target?.title || `#${targetId}`}" (${deletedFiles.length} .tmod file(s) removed${keptShared.length ? `, ${keptShared.length} shared kept` : ''}).`
    );
    appStore.saveNow();
    res.json({ modpacks: next, deletedCount: deletedFiles.length, keptSharedCount: keptShared.length });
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

  // --- Repair installed modpack .tmod versions (pick 1.4.4 stable over 1.4.3!) ---
  router.post('/servers/:id/modpacks/repair', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    try {
      const result = repairServerModsFromCache(server.id);
      server.addLog('info', 'Modpacks', `Repaired mod versions: updated ${result.replaced} .tmod file(s) to latest 1.4.4 build (${result.kept} already current).`);
      appStore.saveNow();
      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // --- Live TCP port readiness check ---
  router.get('/servers/:id/port-status', async (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const port = Number(server.settings.ServerPort) || 7777;
    const listening = await checkTcpPortOpen(port, '127.0.0.1', 500);
    const rt = processManager.getStatus(server.id);
    res.json({ port, listening, runtimeStatus: rt.runtimeStatus, pid: rt.pid });
  });

  // --- Direct Connect: launches server if needed, waits until TCP port is truly ready, returns Steam launch URI ---
  router.post('/servers/:id/direct-connect', async (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });

    const port = Number(server.settings.ServerPort) || 7777;
    const engine: ServerEngine =
      server.engine === 'tmodloader' ? 'tmodloader' : server.engine === 'vanilla' ? 'vanilla' : 'tshock';
    const steamAppId = engine === 'tmodloader' ? '1281930' : '105600';
    const steamUri = `steam://run/${steamAppId}`;

    // Already listening? Instant return!
    if (await checkTcpPortOpen(port, '127.0.0.1', 500)) {
      return res.json({
        ready: true,
        host: '127.0.0.1',
        port,
        password: server.settings.ServerPassword || '',
        joinAddress: `127.0.0.1:${port}`,
        engine,
        steamUri,
      });
    }

    // Start the server headless if not running
    if (!processManager.isRunning(server.id)) {
      const startRes = processManager.start(server);
      if (!startRes.ok) {
        return res.status(409).json({
          ready: false,
          error: startRes.error || 'Could not start server.',
          engine,
        });
      }
    }

    const waitRes = await processManager.waitForPortReady(server.id, port, 120000);
    if (!waitRes.ready) {
      return res.status(500).json({
        ready: false,
        status: waitRes.status,
        error: waitRes.error || `Port ${port} did not open.`,
      });
    }

    return res.json({
      ready: true,
      host: '127.0.0.1',
      port,
      password: server.settings.ServerPassword || '',
      joinAddress: `127.0.0.1:${port}`,
      engine,
      steamUri,
    });
  });

  // --- Browser Access & LAN Network Info ---
  router.get('/network/info', (_req, res) => {
    const net = getLanNetworkInfo();
    const cfg = readDesktopConfig();
    const port = Number(process.env.TSHOCKER_ACTIVE_PORT || cfg.browserAccessPort || 47821);
    const boundHost = process.env.TSHOCKER_ACTIVE_HOST || (cfg.browserAccessEnabled ? '0.0.0.0' : '127.0.0.1');
    const lanActive = boundHost === '0.0.0.0';

    res.json({
      lanIps: net.lanIps,
      primaryLanIp: net.primaryLanIp,
      hostname: net.hostname,
      browserAccessEnabled: cfg.browserAccessEnabled,
      browserAccessActive: lanActive,
      browserAccessPort: port,
      hasPasscode: Boolean(cfg.browserAccessPasscode),
      browserAccessPasscode: cfg.browserAccessPasscode || '',
      localBrowserUrl: `http://127.0.0.1:${port}`,
      lanBrowserUrl: net.primaryLanIp ? `http://${net.primaryLanIp}:${port}` : null,
      restartRequired: cfg.browserAccessEnabled !== lanActive || cfg.browserAccessPort !== port,
    });
  });

  router.put('/network/browser-access', (req, res) => {
    const patch: Record<string, any> = {};
    if (typeof req.body?.enabled === 'boolean') patch.browserAccessEnabled = req.body.enabled;
    if (req.body?.port !== undefined) patch.browserAccessPort = Number(req.body.port) || 47821;
    if (req.body?.regeneratePasscode) {
      patch.browserAccessPasscode = crypto.randomBytes(4).toString('hex').toUpperCase();
    } else if (typeof req.body?.passcode === 'string' && req.body.passcode.trim().length >= 4) {
      patch.browserAccessPasscode = req.body.passcode.trim();
    }
    const next = writeDesktopConfig(patch);
    const net = getLanNetworkInfo();
    res.json({
      settings: next,
      localBrowserUrl: `http://127.0.0.1:${next.browserAccessPort}`,
      lanBrowserUrl: net.primaryLanIp ? `http://${net.primaryLanIp}:${next.browserAccessPort}` : null,
    });
  });

  // --- Real Terraria .wld File Parser & Live Map Image ---
  function listWorldFiles(serverId: string) {
    const worldsDir = path.join(getServerDir(serverId), 'worlds');
    fs.mkdirSync(worldsDir, { recursive: true });
    return fs
      .readdirSync(worldsDir)
      .filter((f) => f.toLowerCase().endsWith('.wld'))
      .map((f) => {
        const full = path.join(worldsDir, f);
        const st = fs.statSync(full);
        return { fileName: f, filePath: full, sizeBytes: st.size, modifiedAt: st.mtime.toISOString() };
      })
      .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  }

  function resolveActiveWld(serverId: string, preferredName?: string): string | null {
    const server = appStore.servers.get(serverId);
    const files = listWorldFiles(serverId);
    if (files.length === 0) return null;
    if (preferredName) {
      const exact = files.find((f) => f.fileName.toLowerCase() === preferredName.toLowerCase());
      return exact?.filePath ?? null;
    }
    if (server?.install.worldFile) {
      const active = files.find(f => f.filePath.toLowerCase() === server.install.worldFile.toLowerCase());
      if (active) return active.filePath;
    }
    if (server?.world?.name) {
      const safeTarget = `${server.world.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.wld`.toLowerCase();
      const match = files.find((f) => f.fileName.toLowerCase() === safeTarget || f.fileName.toLowerCase().startsWith(server.world.name.toLowerCase()));
      if (match) return match.filePath;
    }
    return files[0].filePath;
  }

  router.get('/servers/:id/world/files', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    res.json({
      worldsDir: path.join(getServerDir(server.id), 'worlds'),
      files: listWorldFiles(server.id),
      activeFile: path.basename(resolveActiveWld(server.id) || ''),
    });
  });

  router.get('/servers/:id/world/parsed', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const fileParam = req.query.file ? path.basename(String(req.query.file)) : undefined;
    const wldPath = resolveActiveWld(server.id, fileParam);
    if (!wldPath) {
      return res.json({ available: false, meta: null, worldsDir: path.join(getServerDir(server.id), 'worlds') });
    }
    try {
      const { meta } = parseTerrariaWorld(wldPath, { renderPng: false });
      // Sync live server world metadata from real .wld
      server.world.name = meta.name || server.world.name;
      server.world.maxTilesX = meta.maxTilesX;
      server.world.maxTilesY = meta.maxTilesY;
      server.world.hardmode = meta.hardmode;
      server.world.difficulty = meta.gameMode;
      if (!processManager.isRunning(server.id)) {
        server.world.time = Math.round(meta.time);
        server.world.dayTime = meta.dayTime;
        server.world.bloodMoon = meta.bloodMoon;
        server.world.eclipse = meta.eclipse;
      }
      return res.json({ available: true, meta });
    } catch (err: any) {
      return res.status(422).json({ available: false, error: err.message });
    }
  });

  router.get('/servers/:id/world/map-image', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const fileParam = req.query.file ? path.basename(String(req.query.file)) : undefined;
    const wldPath = resolveActiveWld(server.id, fileParam);
    if (!wldPath) {
      return res.status(404).json({ error: 'No .wld file found for this realm yet.' });
    }
    const outW = Number.parseInt(String(req.query.w || '1600'), 10) || 1600;
    const outH = Number.parseInt(String(req.query.h || '500'), 10) || 500;
    try {
      const { png } = parseTerrariaWorld(wldPath, { renderPng: true, outWidth: outW, outHeight: outH });
      if (!png) return res.status(500).json({ error: 'Failed to render map image.' });
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(png);
    } catch (err: any) {
      return res.status(422).json({ error: err.message });
    }
  });

  // --- High-detail 1:1 cropped region slice for smooth zoomed-in map inspection ---
  router.get('/servers/:id/world/map-region', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const fileParam = req.query.file ? path.basename(String(req.query.file)) : undefined;
    const wldPath = resolveActiveWld(server.id, fileParam);
    if (!wldPath) return res.status(404).json({ error: 'No .wld file found.' });
    try {
      const png = renderWorldRegionPng(wldPath, {
        x: Number(req.query.x || 0),
        y: Number(req.query.y || 0),
        w: Number(req.query.w || 640),
        h: Number(req.query.h || 360),
        outW: Number(req.query.outW || 1280),
        outH: Number(req.query.outH || 720),
      });
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(png);
    } catch (err: any) {
      return res.status(422).json({ error: err.message });
    }
  });

  router.get('/servers/:id/world/scene', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const file = resolveActiveWld(server.id, path.basename(String(req.query.file || '')));
    if (!file) return res.status(404).json({ error: 'World file unavailable.' });
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json(getSceneTiles(file, Number(req.query.x), Number(req.query.y)));
    } catch (error: any) {
      res.status(422).json({ error: error.message });
    }
  });

  // --- Instant hover tile inspector from cached .wld grid ---
  router.get('/servers/:id/world/tile-at', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const fileParam = req.query.file ? path.basename(String(req.query.file)) : undefined;
    const wldPath = resolveActiveWld(server.id, fileParam);
    if (!wldPath) return res.status(404).json({ error: 'No .wld file found.' });
    try {
      const info = getTileInfoAt(wldPath, Number(req.query.x || 0), Number(req.query.y || 0));
      return res.json(info);
    } catch (err: any) {
      return res.status(422).json({ error: err.message });
    }
  });

  router.post('/servers/:id/world/import-wld', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const worldsDir = path.join(getServerDir(server.id), 'worlds');
    fs.mkdirSync(worldsDir, { recursive: true });

    try {
      let targetPath = '';
      if (typeof req.body?.filePath === 'string' && fs.existsSync(req.body.filePath)) {
        const name = path.basename(req.body.filePath);
        if (!name.toLowerCase().endsWith('.wld')) {
          return res.status(400).json({ error: 'Only .wld files can be imported.' });
        }
        targetPath = path.join(worldsDir, name);
        fs.copyFileSync(req.body.filePath, targetPath);
        // Copy companion modded world data (.twld) if present next to the .wld
        const companionTwld = req.body.filePath.replace(/\.wld$/i, '.twld');
        if (fs.existsSync(companionTwld)) {
          fs.copyFileSync(companionTwld, targetPath.replace(/\.wld$/i, '.twld'));
          server.addLog('info', 'World', `Also imported companion modded data file ${path.basename(companionTwld)}.`);
        }
      } else if (typeof req.body?.fileName === 'string' && typeof req.body?.base64 === 'string') {
        const safeName = path.basename(req.body.fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
        if (!safeName.toLowerCase().endsWith('.wld')) {
          return res.status(400).json({ error: 'Only .wld files can be imported.' });
        }
        targetPath = path.join(worldsDir, safeName);
        const buf = Buffer.from(req.body.base64, 'base64');
        fs.writeFileSync(targetPath, buf);
      } else {
        return res.status(400).json({ error: 'Provide either a local filePath or fileName + base64 content.' });
      }

      const { meta } = parseTerrariaWorld(targetPath, { renderPng: false });
      server.world.name = meta.name || path.basename(targetPath, '.wld');
      server.world.maxTilesX = meta.maxTilesX;
      server.world.maxTilesY = meta.maxTilesY;
      server.world.difficulty = meta.gameMode;
      server.world.hardmode = meta.hardmode;
      server.install.worldFile = targetPath;
      server.install.worldEvil = meta.crimson ? 'crimson' : 'corrupt';
      server.addLog('info', 'World', `Imported real world "${server.world.name}" (${meta.maxTilesX}×${meta.maxTilesY}, seed: ${meta.seed}).`);
      appStore.saveNow();
      return res.json({ ok: true, meta });
    } catch (err: any) {
      return res.status(400).json({ error: `Failed to import world: ${err.message}` });
    }
  });

  router.post('/servers/:id/world/select-wld', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const fileName = path.basename(String(req.body?.fileName || ''));
    const full = path.join(getServerDir(server.id), 'worlds', fileName);
    if (!fs.existsSync(full)) return res.status(404).json({ error: 'World file not found.' });
    try {
      const { meta } = parseTerrariaWorld(full, { renderPng: false });
      server.world.name = meta.name || path.basename(fileName, '.wld');
      server.world.maxTilesX = meta.maxTilesX;
      server.world.maxTilesY = meta.maxTilesY;
      server.world.difficulty = meta.gameMode;
      server.world.hardmode = meta.hardmode;
      server.install.worldFile = full;
      server.install.worldEvil = meta.crimson ? 'crimson' : 'corrupt';
      server.addLog('info', 'World', `Switched active world to "${server.world.name}".`);
      appStore.saveNow();
      return res.json({ ok: true, meta });
    } catch (err: any) {
      return res.status(400).json({ error: err.message });
    }
  });

  // --- Cross-engine Server-Side Characters (SSC) toggle ---
  router.post('/servers/:id/ssc/toggle', async (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const enable = typeof req.body?.enabled === 'boolean' ? req.body.enabled : !Boolean(server.ssc.Enabled);

    if (server.engine === 'tshock') {
      server.ssc.Enabled = enable;
      try {
        const tshockDir = path.join(getServerDir(server.id), 'tshock');
        fs.mkdirSync(tshockDir, { recursive: true });
        fs.writeFileSync(path.join(tshockDir, 'sscconfig.json'), JSON.stringify({ Settings: server.ssc }, null, 2), 'utf8');
      } catch {}
      if (processManager.isRunning(server.id)) processManager.sendCommand(server, 'reload');
      server.addLog('info', 'SSC', `TShock SSC ${enable ? 'enabled' : 'disabled'} (sscconfig.json updated).`);
      appStore.saveNow();
      return res.json({ ok: true, mode: 'native-tshock', enabled: enable, ssc: server.ssc });
    }

    if (server.engine === 'tmodloader') {
      const toggled = toggleInstalledTmlSscMod(server.id, enable);
      if (toggled.found) {
        server.ssc.Enabled = enable;
        server.addLog('info', 'SSC', `tModLoader SSC mod (${toggled.modName}) ${enable ? 'enabled' : 'disabled'} in enabled.json.`);
        appStore.saveNow();
        return res.json({ ok: true, mode: 'tml-mod', enabled: enable, modName: toggled.modName, ssc: server.ssc });
      }
      if (enable) {
        // Install real SSC mod from Steam Workshop (#2961902830)
        const { jobId } = await installSingleWorkshopModJob(server, TML_SSC_MOD_ID, 'SSC - Server Side Character');
        appStore.saveNow();
        return res.status(202).json({ ok: true, mode: 'tml-mod-installing', jobId, workshopId: TML_SSC_MOD_ID, enabled: true });
      }
      server.ssc.Enabled = false;
      appStore.saveNow();
      return res.json({ ok: true, mode: 'tml-mod', enabled: false, ssc: server.ssc });
    }

    // Official Vanilla TerrariaServer.exe has no built-in SSC protocol support — store preference honestly
    server.ssc.Enabled = enable;
    server.addLog(
      'warn',
      'SSC',
      enable
        ? 'SSC preference saved. Note: Official Vanilla TerrariaServer.exe does not enforce SSC natively — use TShock or tModLoader for real server-side characters.'
        : 'SSC preference disabled.'
    );
    appStore.saveNow();
    return res.json({
      ok: true,
      mode: 'vanilla-unsupported',
      enabled: enable,
      note: 'Official Vanilla TerrariaServer.exe has no native SSC enforcement. Switch to TShock (native) or tModLoader (auto-installs SSC mod #2961902830) for real server-side characters.',
      ssc: server.ssc,
    });
  });

  router.post('/servers/:id/world/teleport', async (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const runtime = processManager.getStatus(server.id);
    if (server.mode === 'remote' || runtime.runtimeStatus !== 'running' || runtime.engine !== server.engine) {
      return res.status(409).json({ error: 'A running local server is required.' });
    }
    const { name, id, target, x, y, worldId, confirmed } = req.body || {};
    const player = server.players.find(p => p.active && !p.dead && p.id === id && p.name === name);
    if (!player || confirmed !== true) return res.status(409).json({ error: 'Confirm an active player first.' });
    let command: string;
    if (server.engine === 'tmodloader') {
      if (!processManager.isMapTeleportReady(server.id)) {
        return res.status(409).json({
          error: 'Restart the server once to load WorldgenPacketGuard v1.4.0 for live map teleport and controls.',
        });
      }
      const file = resolveActiveWld(server.id);
      if (!file) return res.status(409).json({ error: 'No active world.' });
      const { meta } = parseTerrariaWorld(file);
      if (meta.worldId !== worldId || !Number.isInteger(x) || !Number.isInteger(y) ||
          x < 10 || y < 10 || x >= meta.maxTilesX - 10 || y >= meta.maxTilesY - 10) {
        return res.status(400).json({ error: 'Choose a point inside the active world, away from its edges.' });
      }
      const waitPromise = processManager.waitForTeleportResult(server.id, 3500);
      const sent = processManager.isBridgeReady(server.id)
        ? processManager.sendBridgeAction(server, 'teleport', {
            slot: player.id,
            name: player.name,
            worldId: meta.worldId,
            x,
            y,
          })
        : processManager.sendCommand(
            server,
            `tshockermapmove ${player.id} ${Buffer.from(player.name).toString('base64')} ${meta.worldId} ${x} ${y}`
          );
      if (!sent) {
        return res.status(409).json({ error: 'Live server bridge unavailable. Restart the server once to activate v1.4.0.' });
      }
      const result = await waitPromise;
      if (result && !result.ok) {
        return res.status(409).json({ error: result.error || 'Teleport rejected by server.' });
      }
      if (result && result.ok) {
        return res.json({
          sent: true,
          confirmed: true,
          x: result.x,
          y: result.y,
          message: `Teleported ${result.name || player.name} to (${result.x}, ${result.y}).`,
        });
      }
      return res.status(202).json({
        sent: true,
        confirmed: false,
        message: 'Command sent — check the player position or Console tab if they did not move.',
      });
    } else if (server.engine === 'tshock') {
      const destination = server.players.find(p => p.active && !p.dead && p.name === target && p !== player);
      const valid = (v: string) => /^[\p{L}\p{N} _.-]{1,24}$/u.test(v) && !/^\d+$/.test(v);
      if (!destination || !valid(player.name) || !valid(destination.name)) {
        return res.status(400).json({ error: 'Choose two distinct active players with unambiguous names.' });
      }
      command = `tp "${player.name}" "${destination.name}"`;
      if (!processManager.sendCommand(server, command)) return res.status(409).json({ error: 'Console unavailable.' });
      return res.status(202).json({
        sent: true,
        message: `Teleported ${player.name} to ${destination.name}.`,
      });
    } else {
      return res.status(409).json({ error: 'This server does not support map teleport.' });
    }
  });

  // --- Save world & trigger live .wld map refresh ---
  router.post('/servers/:id/world/save-and-refresh', async (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    if (processManager.isRunning(server.id)) {
      const before = resolveActiveWld(server.id);
      const previous = before && fs.statSync(before).mtimeMs;
      if (!processManager.sendCommand(server, 'save')) {
        return res.status(409).json({ error: 'Server cannot accept a save command right now.' });
      }
      // Wait for a changed file that has settled, even on large modded worlds.
      let last = '';
      let stable = 0;
      for (let attempt = 0; attempt < 60; attempt++) {
        await new Promise(r => setTimeout(r, 250));
        try {
          const file = resolveActiveWld(server.id);
          if (!file) continue;
          const stat = fs.statSync(file);
          if (!stat.size || stat.mtimeMs === previous) continue;
          const key = stat.mtimeMs + '/' + stat.size;
          stable = key === last ? stable + 1 : 0;
          last = key;
          if (stable >= 2) return res.json({ ok: true, savedAt: stat.mtime.toISOString() });
        } catch { /* Save may be swapping files. */ }
      }
      return res.status(504).json({ error: 'Save requested, but no updated world file was confirmed within 15 seconds.' });
    }
    res.json({ ok: true, savedAt: new Date().toISOString() });
  });

  // --- Local ServerPlugins .dll scanner ---
  router.get('/servers/:id/plugins/files', (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const pluginsDir = path.join(getServerDir(server.id), 'plugins');
    fs.mkdirSync(pluginsDir, { recursive: true });
    const files = fs
      .readdirSync(pluginsDir)
      .filter((f) => f.toLowerCase().endsWith('.dll'))
      .map((f) => {
        const st = fs.statSync(path.join(pluginsDir, f));
        return { fileName: f, sizeBytes: st.size, modifiedAt: st.mtime.toISOString() };
      });
    res.json({ pluginsDir, files });
  });

  // --- Express 1-Click Quick-Start Setup ---
  router.post('/servers/:id/quick-start', async (req, res) => {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) return res.status(404).json({ error: 'Server not found.' });

    const engine: ServerEngine = req.body?.engine === 'tmodloader' ? 'tmodloader' : 'tshock';
    const presetId = req.body?.presetId ? String(req.body.presetId) : '';
    const preset = presetId ? getPresetById(presetId) : undefined;
    const worldName = String(req.body?.worldName || '').trim();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const maxPlayers = Number.parseInt(String(req.body?.maxPlayers || '8'), 10) || 8;
    const worldSize = ([1, 2, 3].includes(Number(req.body?.worldSize)) ? Number(req.body.worldSize) : preset?.worldSize ?? 2) as 1 | 2 | 3;
    const difficulty = ([0, 1, 2, 3].includes(Number(req.body?.difficulty)) ? Number(req.body.difficulty) : preset?.difficulty ?? 1) as 0 | 1 | 2 | 3;
    const autoLaunch = req.body?.autoLaunch !== false;

    if (preset) server.applyPreset(preset);
    server.engine = engine;
    if (worldName) server.world.name = worldName;
    server.settings.ServerPassword = password;
    server.settings.MaxSlots = Math.min(255, Math.max(1, maxPlayers));
    server.install.maxPlayers = server.settings.MaxSlots;
    server.install.autoCreate = worldSize;
    server.install.difficulty = difficulty;
    server.world.difficulty = difficulty;
    const dims = worldSize === 1 ? [4200, 1200] : worldSize === 2 ? [6400, 1800] : [8400, 2400];
    server.world.maxTilesX = dims[0];
    server.world.maxTilesY = dims[1];
    appStore.saveNow();

    const installed = Boolean(processManager.getEngineExecutable(engine));
    if (installed) {
      if (autoLaunch && !processManager.isRunning(server.id)) {
        const startRes = processManager.start(server);
        if (!startRes.ok) {
          return res.status(409).json({ error: startRes.error, server: server.toDetail() });
        }
      }
      return res.json({ status: 'launched', server: server.toDetail() });
    }

    // Engine missing — kick off install job and watch until finished to auto-launch!
    try {
      const { jobId, release } = await startServerEngineInstallOrUpdateJob(engine, appStore.listServers());
      if (autoLaunch) {
        const onUpdate = (jobsList: any[]) => {
          const j = jobsList.find((x) => x.id === jobId);
          if (!j || j.status === 'running') return;
          jobManager.off('update', onUpdate);
          if (j.status === 'done' && !processManager.isRunning(server.id)) {
            processManager.start(server);
          }
        };
        jobManager.on('update', onUpdate);
      }
      return res.status(202).json({ status: 'installing', jobId, release, server: server.toDetail() });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // --- Built-in playit.gg Public Tunnel Agent ---
  router.get('/playit/status', (_req, res) => {
    res.json(playitManager.getStatus());
  });

  router.get('/playit/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(': connected\n\n');

    const send = (status: unknown) => res.write(`data: ${JSON.stringify(status)}\n\n`);
    send(playitManager.getStatus());
    const handler = (status: unknown) => send(status);
    playitManager.on('update', handler);
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);

    req.on('close', () => {
      clearInterval(ping);
      playitManager.off('update', handler);
    });
  });

  router.post('/playit/install', async (_req, res) => {
    try {
      const result = await playitManager.installAgent();
      res.status(202).json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/playit/claim/start', (req, res) => {
    const agentName = String(req.body?.agentName || 'TShocker').trim();
    const result = playitManager.startClaimFlow(agentName);
    if (!result.ok) return res.status(400).json(result);
    res.json({ ...result, status: playitManager.getStatus() });
  });

  router.post('/playit/claim/cancel', (_req, res) => {
    playitManager.cancelClaimFlow();
    res.json({ ok: true, status: playitManager.getStatus() });
  });

  router.post('/playit/secret', (req, res) => {
    const key = String(req.body?.secretKey || '').trim();
    const result = playitManager.saveSecretKey(key);
    if (!result.ok) return res.status(400).json(result);
    res.json({ ok: true, status: playitManager.getStatus() });
  });

  router.post('/playit/unlink', async (_req, res) => {
    await playitManager.unlink();
    res.json({ ok: true, status: playitManager.getStatus() });
  });

  router.put('/playit/config', (req, res) => {
    const patch: Record<string, unknown> = {};
    if (typeof req.body?.autoStartWithServer === 'boolean') patch.autoStartWithServer = req.body.autoStartWithServer;
    if (typeof req.body?.promptDismissed === 'boolean') patch.promptDismissed = req.body.promptDismissed;
    if (typeof req.body?.agentName === 'string' && req.body.agentName.trim()) patch.agentName = req.body.agentName.trim();
    const config = playitManager.updateConfig(patch);
    res.json({ ok: true, config, status: playitManager.getStatus() });
  });

  router.post('/playit/power', async (req, res) => {
    const action = String(req.body?.action || '');
    if (action === 'start') {
      const r = playitManager.start();
      if (!r.ok) return res.status(409).json({ error: r.error, status: playitManager.getStatus() });
      return res.json({ ok: true, pid: r.pid, status: playitManager.getStatus() });
    }
    if (action === 'stop') {
      await playitManager.stop();
      return res.json({ ok: true, status: playitManager.getStatus() });
    }
    if (action === 'restart') {
      const r = await playitManager.restart();
      if (!r.ok) return res.status(409).json({ error: r.error, status: playitManager.getStatus() });
      return res.json({ ok: true, pid: r.pid, status: playitManager.getStatus() });
    }
    return res.status(400).json({ error: 'Invalid playit action.' });
  });

  router.get('/servers/:id/quick-join-mod', (req, res) => {
    const server = appStore.getServer(req.params.id);
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    res.json({
      ...getQuickJoinModStatus(server),
      logoPreviewUrl: readQuickJoinAssetDataUrl(server, 'logo'),
      menuBgPreviewUrl: readQuickJoinAssetDataUrl(server, 'menu-bg'),
    });
  });

  router.put('/servers/:id/quick-join-mod', async (req, res) => {
    const server = appStore.getServer(req.params.id);
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const body = req.body || {};
    const patch: Record<string, unknown> = {};
    if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
    if (typeof body.label === 'string') patch.label = body.label;
    if (typeof body.logoText === 'string') patch.logoText = body.logoText;
    if (typeof body.host === 'string') patch.host = body.host;
    if (body.port !== undefined) patch.port = Number(body.port);
    if (typeof body.password === 'string') patch.password = body.password;
    if (typeof body.includePassword === 'boolean') patch.includePassword = body.includePassword;
    if (typeof body.showAddress === 'boolean') patch.showAddress = body.showAddress;
    if (typeof body.autoSelectFirstPlayer === 'boolean') patch.autoSelectFirstPlayer = body.autoSelectFirstPlayer;
    if (typeof body.showChangeCharacterButton === 'boolean') patch.showChangeCharacterButton = body.showChangeCharacterButton;
    if (typeof body.buttonPosition === 'string') patch.buttonPosition = body.buttonPosition;
    if (typeof body.fontStyle === 'string') patch.fontStyle = body.fontStyle;
    if (typeof body.menuTint === 'string') patch.menuTint = body.menuTint;
    const result = await saveAndBuildQuickJoinMod(server, patch, { forceRebuild: Boolean(body.forceRebuild) });
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  });

  router.post('/servers/:id/quick-join-mod/asset/:kind', (req, res) => {
    const server = appStore.getServer(req.params.id);
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const kind = req.params.kind === 'menu-bg' ? 'menu-bg' : req.params.kind === 'logo' ? 'logo' : null;
    if (!kind) return res.status(400).json({ error: 'Invalid asset kind.' });
    const dataUrl = String(req.body?.dataUrl || '');
    const animMeta = req.body?.animMeta && typeof req.body.animMeta === 'object' ? req.body.animMeta : null;
    const previewGifDataUrl = typeof req.body?.previewGifDataUrl === 'string' ? req.body.previewGifDataUrl : null;
    const previewVideoDataUrl = typeof req.body?.previewVideoDataUrl === 'string' ? req.body.previewVideoDataUrl : null;
    const previewPosterDataUrl = typeof req.body?.previewPosterDataUrl === 'string' ? req.body.previewPosterDataUrl : null;
    const saved = saveQuickJoinAsset(server, kind, dataUrl, animMeta, previewGifDataUrl, previewVideoDataUrl, previewPosterDataUrl);
    if (!saved.ok) return res.status(400).json(saved);
    res.json({
      ok: true,
      status: getQuickJoinModStatus(server),
      logoPreviewUrl: readQuickJoinAssetDataUrl(server, 'logo'),
      menuBgPreviewUrl: readQuickJoinAssetDataUrl(server, 'menu-bg'),
    });
  });

  router.delete('/servers/:id/quick-join-mod/asset/:kind', (req, res) => {
    const server = appStore.getServer(req.params.id);
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const kind = req.params.kind === 'menu-bg' ? 'menu-bg' : req.params.kind === 'logo' ? 'logo' : null;
    if (!kind) return res.status(400).json({ error: 'Invalid asset kind.' });
    removeQuickJoinAsset(server, kind);
    res.json({
      ok: true,
      status: getQuickJoinModStatus(server),
      logoPreviewUrl: readQuickJoinAssetDataUrl(server, 'logo'),
      menuBgPreviewUrl: readQuickJoinAssetDataUrl(server, 'menu-bg'),
    });
  });

  router.post('/servers/:id/quick-join-mod/build', async (req, res) => {
    const server = appStore.getServer(req.params.id);
    if (!server) return res.status(404).json({ error: 'Server not found.' });
    const result = await saveAndBuildQuickJoinMod(server, req.body || {}, { forceRebuild: true });
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  });

  return router;
}
