import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getServerDir } from './paths.ts';
import { appStore, APP_VERSION, TSHOCK_VERSION, TERRARIA_VERSION } from './store.ts';
import type { ServerInstance } from './store.ts';
import { executeCommand } from './commands.ts';
import { PERMISSION_CATALOG, PERMISSION_CATEGORIES } from './permissions.ts';
import { generateInstallArtifacts } from './installer.ts';
import { REST_ROUTE_CATALOG } from './restRouter.ts';
import { SERVER_PRESETS, getPresetById } from './presets.ts';
import { proxyTShockRequest, syncRemoteServerState, validateRemoteUrl } from './remoteProxy.ts';
import { processManager } from './processManager.ts';
import { playitManager } from './playitManager.ts';
import { ensureDotnetMajorInstalled } from './updater.ts';
import { createDesktopRoutes } from './desktopRoutes.ts';
import {
  createStudioSession,
  getAuthMode,
  getSessionFromRequest,
  hasEnvPasscode,
  isDesktopMode,
  isLoopbackRequest,
  isSetupRequired,
  requireStudioAuth,
  revokeStudioSession,
  verifyPasscodeConstantTime,
  type AuthedStudioRequest,
} from './auth.ts';

const ALLOWED_SETUP_FILES = new Set([
  'install.sh',
  'install.ps1',
  'docker-compose.yml',
  'start.sh',
  'start.bat',
  'config.json',
  'sscconfig.json',
  'motd.txt',
  'rules.txt',
  'whitelist.txt',
  'packages.json',
]);

function getRequestOrigin(req: express.Request): string {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000').split(',')[0].trim();
  return `${proto}://${host}`;
}

export function createAdminApiRouter() {
  const router = express.Router();

  // =========================================================================
  // 1. PUBLIC AUTH ROUTES (Studio Login Gate & First-Run Claim)
  // =========================================================================
  router.get('/auth/status', (req, res) => {
    const session = getSessionFromRequest(req);
    if (!session && isDesktopMode() && isLoopbackRequest(req)) {
      return res.json({
        mode: 'desktop',
        setupRequired: false,
        hasPasscodeOverride: false,
        adminCount: appStore.studioAdmins.size,
        authenticated: true,
        user: { username: 'Desktop Host', role: 'owner' },
      });
    }
    res.json({
      mode: getAuthMode(),
      setupRequired: isSetupRequired(),
      hasPasscodeOverride: hasEnvPasscode(),
      adminCount: appStore.studioAdmins.size,
      authenticated: Boolean(session),
      user: session ? { username: session.username, role: session.role } : null,
    });
  });

  router.post('/auth/setup', (req, res) => {
    if (!isSetupRequired()) {
      return res.status(409).json({ error: 'Studio owner account has already been claimed or passcode override is active.' });
    }
    try {
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');
      const owner = appStore.createStudioAdmin(username, password, 'owner');
      const remember = req.body?.remember !== false;
      const session = createStudioSession(owner.username, owner.role, remember);
      return res.status(201).json({
        token: session.token,
        user: { username: owner.username, role: owner.role },
      });
    } catch (err: any) {
      return res.status(400).json({ error: err.message });
    }
  });

  router.post('/auth/login', (req, res) => {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    if (!password) return res.status(400).json({ error: 'Password is required.' });

    const remember = req.body?.remember !== false;

    // Environment passcode override always works as owner
    if (hasEnvPasscode() && verifyPasscodeConstantTime(password)) {
      const session = createStudioSession(username || 'owner', 'owner', remember);
      return res.json({
        token: session.token,
        user: { username: session.username, role: session.role },
      });
    }

    if (appStore.studioAdmins.size === 0) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    const acct = appStore.verifyStudioAdmin(username, password);
    if (!acct) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }
    const session = createStudioSession(acct.username, acct.role, remember);
    return res.json({
      token: session.token,
      user: { username: acct.username, role: acct.role },
    });
  });

  router.post('/auth/logout', (req, res) => {
    const auth = req.headers.authorization || '';
    if (auth.startsWith('Bearer ')) revokeStudioSession(auth.slice(7).trim());
    res.json({ ok: true });
  });

  // =========================================================================
  // 2. PUBLIC ONE-CLICK SETUP FETCH ROUTES (Share-token gated, allowlisted)
  // =========================================================================
  router.get('/public/setup/:token/file/:filename', (req, res) => {
    const server = appStore.findServerBySetupToken(String(req.params.token));
    if (!server) return res.status(404).type('text/plain').send('Invalid or expired setup token.\n');
    const filename = pathSafeFilename(String(req.params.filename));
    if (!filename || !ALLOWED_SETUP_FILES.has(filename)) {
      return res.status(404).type('text/plain').send('Requested setup file is not allowed.\n');
    }
    const bundle = generateInstallArtifacts(
      server.name,
      server.install,
      server.settings,
      server.ssc,
      server.motd,
      server.rules,
      server.whitelist,
      server.getPackagesMap()
    );
    const content = bundle.files[filename];
    if (content === undefined) return res.status(404).type('text/plain').send('File not found.\n');
    res.type(filename.endsWith('.json') ? 'application/json' : 'text/plain').send(content);
  });

  router.get('/public/setup/:token/bootstrap.sh', (req, res) => {
    const token = String(req.params.token);
    const server = appStore.findServerBySetupToken(token);
    if (!server) return res.status(404).type('text/plain').send('#!/usr/bin/env bash\necho "Invalid or revoked setup token."\nexit 1\n');
    const origin = getRequestOrigin(req);
    const base = `${origin}/api/public/setup/${encodeURIComponent(token)}/file`;
    const targetDir = server.install.installDir?.replace(/[^a-zA-Z0-9._/-]/g, '') || './tshock-server';
    const lines = [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      `# TShocker One-Click Setup Bootstrap for "${server.name.replace(/[\r\n]/g, ' ')}"`,
      `TARGET_DIR="${targetDir}"`,
      'mkdir -p "$TARGET_DIR/tshock" "$TARGET_DIR/worlds" "$TARGET_DIR/ServerPlugins"',
      'cd "$TARGET_DIR"',
      'echo "Fetching TShocker setup bundle..."',
      `curl -fsSL "${base}/install.sh" -o install.sh`,
      `curl -fsSL "${base}/start.sh" -o start.sh`,
      `curl -fsSL "${base}/docker-compose.yml" -o docker-compose.yml`,
      `curl -fsSL "${base}/packages.json" -o packages.json`,
      `curl -fsSL "${base}/config.json" -o tshock/config.json`,
      `curl -fsSL "${base}/sscconfig.json" -o tshock/sscconfig.json`,
      `curl -fsSL "${base}/motd.txt" -o tshock/motd.txt`,
      `curl -fsSL "${base}/rules.txt" -o tshock/rules.txt`,
      `curl -fsSL "${base}/whitelist.txt" -o tshock/whitelist.txt`,
      'chmod +x install.sh start.sh',
      'echo "All TShocker files downloaded to $(pwd)!"',
      server.install.deployMode === 'docker'
        ? 'echo "Next: docker compose up -d"'
        : 'echo "Next: ./install.sh && ./start.sh"',
    ];
    res.type('text/x-shellscript').send(lines.join('\n') + '\n');
  });

  router.get('/public/setup/:token/bootstrap.ps1', (req, res) => {
    const token = String(req.params.token);
    const server = appStore.findServerBySetupToken(token);
    if (!server) return res.status(404).type('text/plain').send('Write-Error "Invalid or revoked setup token."; exit 1\n');
    const origin = getRequestOrigin(req);
    const base = `${origin}/api/public/setup/${encodeURIComponent(token)}/file`;
    const targetDir = (server.install.installDir || './tshock-server').replace(/[^a-zA-Z0-9._/\\:-]/g, '');
    const lines = [
      '$ErrorActionPreference = "Stop"',
      `# TShocker One-Click Setup Bootstrap for "${server.name.replace(/[\r\n]/g, ' ')}"`,
      `$TargetDir = "${targetDir}"`,
      'New-Item -ItemType Directory -Force -Path "$TargetDir\\tshock", "$TargetDir\\worlds", "$TargetDir\\ServerPlugins" | Out-Null',
      'Set-Location $TargetDir',
      'Write-Host "Fetching TShocker setup bundle..."',
      `Invoke-WebRequest -Uri "${base}/install.ps1" -OutFile "install.ps1"`,
      `Invoke-WebRequest -Uri "${base}/start.bat" -OutFile "start.bat"`,
      `Invoke-WebRequest -Uri "${base}/docker-compose.yml" -OutFile "docker-compose.yml"`,
      `Invoke-WebRequest -Uri "${base}/packages.json" -OutFile "packages.json"`,
      `Invoke-WebRequest -Uri "${base}/config.json" -OutFile "tshock\\config.json"`,
      `Invoke-WebRequest -Uri "${base}/sscconfig.json" -OutFile "tshock\\sscconfig.json"`,
      `Invoke-WebRequest -Uri "${base}/motd.txt" -OutFile "tshock\\motd.txt"`,
      `Invoke-WebRequest -Uri "${base}/rules.txt" -OutFile "tshock\\rules.txt"`,
      `Invoke-WebRequest -Uri "${base}/whitelist.txt" -OutFile "tshock\\whitelist.txt"`,
      'Write-Host "All TShocker files downloaded to $(Get-Location)!"',
      server.install.deployMode === 'docker'
        ? 'Write-Host "Next: docker compose up -d"'
        : 'Write-Host "Next: .\\install.ps1; .\\start.bat"',
    ];
    res.type('text/plain').send(lines.join('\n') + '\n');
  });

  // =========================================================================
  // 3. AUTHENTICATED STUDIO MANAGEMENT API
  // =========================================================================
  router.use(requireStudioAuth);
  router.use(createDesktopRoutes());

  router.get('/meta', (_req, res) => {
    res.json({
      appVersion: APP_VERSION,
      tshockVersion: TSHOCK_VERSION,
      terrariaVersion: TERRARIA_VERSION,
      permissionCategories: PERMISSION_CATEGORIES,
      permissions: PERMISSION_CATALOG,
      restRoutes: REST_ROUTE_CATALOG,
      presets: SERVER_PRESETS,
      persistence: {
        engine: 'local-json',
        file: appStore.dataFilePath.split(/[\\/]/).pop(),
        lastSavedAt: appStore.lastSavedAt,
      },
    });
  });

  // --- Studio Multi-Admin Accounts ---
  router.get('/studio-admins', (_req, res) => {
    res.json({ admins: appStore.listStudioAdmins() });
  });

  router.post('/studio-admins', (req: AuthedStudioRequest, res) => {
    if (req.studioUser?.role !== 'owner') {
      return res.status(403).json({ error: 'Only Studio Owners can add admin accounts.' });
    }
    try {
      const acct = appStore.createStudioAdmin(
        String(req.body?.username || ''),
        String(req.body?.password || ''),
        req.body?.role === 'owner' ? 'owner' : 'admin'
      );
      return res.status(201).json({
        admin: { id: acct.id, username: acct.username, role: acct.role, createdAt: acct.createdAt, lastLoginAt: acct.lastLoginAt },
      });
    } catch (err: any) {
      return res.status(400).json({ error: err.message });
    }
  });

  router.delete('/studio-admins/:adminId', (req: AuthedStudioRequest, res) => {
    if (req.studioUser?.role !== 'owner') {
      return res.status(403).json({ error: 'Only Studio Owners can remove admin accounts.' });
    }
    if (!appStore.deleteStudioAdmin(String(req.params.adminId))) {
      return res.status(400).json({ error: 'Cannot remove the last remaining Studio Admin account.' });
    }
    return res.json({ ok: true });
  });

  // --- Multi-Server CRUD ---
  router.get('/servers', (_req, res) => {
    res.json({
      servers: appStore.listServers().map((s) => s.toSummary()),
      lastSavedAt: appStore.lastSavedAt,
    });
  });

  router.post('/servers', (req, res) => {
    try {
      const body = req.body || {};
      const name = String(body.name || '').trim();
      if (!name) return res.status(400).json({ error: 'Server name is required.' });
      const preset = body.presetId ? getPresetById(String(body.presetId)) : undefined;
      const server = appStore.createServer({
        name,
        engine: body.engine === 'tmodloader' ? 'tmodloader' : body.engine === 'vanilla' ? 'vanilla' : 'tshock',
        worldName: body.worldName ? String(body.worldName).trim() : undefined,
        port: Number.parseInt(body.port, 10) || 7777,
        restPort: Number.parseInt(body.restPort, 10) || 7878,
        maxPlayers: Number.parseInt(body.maxPlayers, 10) || preset?.maxPlayers || 8,
        autoCreate: ([0, 1, 2, 3].includes(Number(body.autoCreate)) ? Number(body.autoCreate) : preset?.worldSize ?? 3) as 0 | 1 | 2 | 3,
        difficulty: ([0, 1, 2, 3].includes(Number(body.difficulty)) ? Number(body.difficulty) : preset?.difficulty ?? 1) as 0 | 1 | 2 | 3,
        worldEvil: ['random', 'corrupt', 'crimson'].includes(body.worldEvil) ? body.worldEvil : preset?.worldEvil ?? 'random',
        mode: body.mode === 'remote' ? 'remote' : 'managed',
        remoteUrl: body.remoteUrl ? String(body.remoteUrl).trim() : '',
        remoteToken: body.remoteToken ? String(body.remoteToken).trim() : '',
        install: body.install || {},
      });
      if (preset) server.applyPreset(preset);
      if (body.adminUsername && body.adminPassword) {
        server.createUser(String(body.adminUsername), String(body.adminPassword), 'superadmin');
      }
      appStore.saveNow();
      return res.status(201).json({ server: server.toDetail() });
    } catch (err: any) {
      return res.status(400).json({ error: err.message });
    }
  });

  function resolveServer(req: express.Request, res: express.Response): ServerInstance | null {
    const server = appStore.servers.get(String(req.params.id));
    if (!server) {
      res.status(404).json({ error: 'Server not found.' });
      return null;
    }
    return server;
  }

  router.get('/servers/:id', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    res.json({ server: server.toDetail() });
  });

  router.delete('/servers/:id', (req, res) => {
    if (!appStore.deleteServer(String(req.params.id))) {
      return res.status(400).json({ error: 'Cannot delete the last remaining server.' });
    }
    res.json({ ok: true });
  });

  router.post('/servers/:id/preset', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const preset = getPresetById(String(req.body?.presetId || ''));
    if (!preset) return res.status(404).json({ error: 'Preset not found.' });
    server.applyPreset(preset);
    appStore.saveNow();
    res.json({ server: server.toDetail(), preset });
  });

  router.post('/servers/:id/power', async (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const action = req.body?.action;
    if (server.mode === 'remote' && server.remoteUrl) {
      if (action === 'stop') {
        const pr = await proxyTShockRequest(server.remoteUrl, server.remoteToken, '/v2/server/off', { confirm: true, message: 'Server shutting down via TShocker Studio.' });
        server.addLog(pr.ok ? 'warn' : 'error', 'Remote', pr.ok ? 'Sent shutdown command to live server.' : pr.error || 'Failed to stop remote server.');
        if (pr.ok) server.status = 'stopped';
        appStore.saveNow();
        return res.json({ server: server.toDetail(), proxied: true, ok: pr.ok });
      }
      if (action === 'restart') {
        const pr = await proxyTShockRequest(server.remoteUrl, server.remoteToken, '/v2/server/off', { confirm: true, nosave: false, message: 'Server restarting via TShocker Studio.' });
        server.addLog(pr.ok ? 'info' : 'error', 'Remote', pr.ok ? 'Sent restart/stop signal to live server.' : pr.error || 'Failed to signal remote server.');
        appStore.saveNow();
        return res.json({ server: server.toDetail(), proxied: true, ok: pr.ok });
      }
      if (action === 'reload') {
        const pr = await proxyTShockRequest(server.remoteUrl, server.remoteToken, '/v3/server/reload');
        server.addLog(pr.ok ? 'info' : 'error', 'Remote', pr.ok ? 'Reloaded live TShock server configs.' : pr.error || 'Failed to reload remote server.');
        appStore.saveNow();
        return res.json({ server: server.toDetail(), proxied: true, ok: pr.ok });
      }
    }
    if (action === 'start') {
      if (server.engine === 'tmodloader' && !processManager.findDotnetExecutable(8)) {
        server.addLog('info', 'Runtime', 'Installing missing .NET 8.0 runtime automatically...');
        const installedDotnet = await ensureDotnetMajorInstalled(8);
        if (!installedDotnet) {
          const msg = 'Could not automatically install the required .NET 8.0 runtime for tModLoader.';
          server.addLog('error', 'Runtime', msg);
          appStore.scheduleSave();
          return res.status(500).json({ error: msg, server: server.toDetail() });
        }
        server.addLog('info', 'Runtime', `.NET 8.0 runtime ready at ${installedDotnet}.`);
      }
      const result = processManager.start(server);
      if (!result.ok) {
        server.addLog('error', 'Power', result.error || 'Could not start server.');
        appStore.scheduleSave();
        return res.status(409).json({ error: result.error, server: server.toDetail() });
      }
      const label = server.engine === 'tmodloader' ? 'tModLoader' : server.engine === 'vanilla' ? 'Official Terraria' : 'TShock';
      server.addLog('info', 'Power', `Started ${label} server (PID ${result.pid}).`);
      // Auto-start playit.gg public tunnel if configured & enabled
      if (playitManager.isInstalled() && playitManager.isLinked() && playitManager.readConfig().autoStartWithServer) {
        if (!playitManager.isRunning()) {
          const pRes = playitManager.start();
          if (pRes.ok) server.addLog('info', 'playit.gg', `Auto-started playit.gg tunnel agent (PID ${pRes.pid ?? '?'}).`);
        }
      }
    } else if (action === 'stop' || action === 'force-stop') {
      const force = action === 'force-stop';
      if (processManager.isRunning(server.id)) {
        void processManager.stop(server, force ? 2500 : 8000, force).then(() => {
          server.world.lastSavedAt = new Date().toISOString();
          appStore.scheduleSave();
        });
        return res.status(202).json({ status: force ? 'force-stopping' : 'stopping', server: server.toDetail() });
      } else {
        server.status = 'stopped';
        server.world.lastSavedAt = new Date().toISOString();
      }
    } else if (action === 'restart') {
      if (processManager.isRunning(server.id)) {
        void processManager.stop(server, 8000, false).then(async () => {
          if (server.engine === 'tmodloader' && !processManager.findDotnetExecutable(8)) {
            server.addLog('info', 'Runtime', 'Installing missing .NET 8.0 runtime automatically...');
            await ensureDotnetMajorInstalled(8);
          }
          const result = processManager.start(server);
          if (result.ok) {
            server.addLog('info', 'Power', `Restarted server (PID ${result.pid}).`);
          } else {
            server.addLog('error', 'Power', result.error || 'Could not restart server.');
          }
          appStore.scheduleSave();
        });
        return res.status(202).json({ status: 'restarting', server: server.toDetail() });
      }
      if (server.engine === 'tmodloader' && !processManager.findDotnetExecutable(8)) {
        server.addLog('info', 'Runtime', 'Installing missing .NET 8.0 runtime automatically...');
        await ensureDotnetMajorInstalled(8);
      }
      const result = processManager.start(server);
      if (!result.ok) {
        return res.status(409).json({ error: result.error, server: server.toDetail() });
      }
      server.addLog('info', 'Power', `Restarted server (PID ${result.pid}).`);
    } else if (action === 'reload') {
      if (processManager.isRunning(server.id)) {
        processManager.sendCommand(server, server.engine === 'tshock' ? 'reload' : 'help');
      } else {
        server.addLog('info', 'Server', 'Configuration, permissions, and regions reloaded.');
      }
    } else {
      return res.status(400).json({ error: 'Invalid power action.' });
    }
    appStore.scheduleSave();
    res.json({ server: server.toDetail() });
  });

  // --- Remote Connection Test, Full Sync, Disconnect ---
  router.post('/servers/:id/remote-test', async (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const urlStr = String(req.body?.remoteUrl || server.remoteUrl || '').trim();
    const token = String(req.body?.remoteToken || server.remoteToken || '').trim();
    const parsed = validateRemoteUrl(urlStr);
    if (!parsed) return res.status(400).json({ error: 'Provide a valid http:// or https:// REST URL (cloud metadata hosts are blocked).' });

    const pr = await proxyTShockRequest(parsed.origin, token, '/v2/server/status', { players: true, rules: true });
    if (!pr.ok) {
      return res.status(502).json({ error: pr.error || 'Failed to reach remote server.' });
    }
    if (req.body?.save) {
      server.mode = 'remote';
      server.remoteUrl = parsed.origin;
      if (token) server.remoteToken = token;
      server.addLog('info', 'Remote', `Linked live TShock server at ${parsed.origin}.`);
      await syncRemoteServerState(server);
      appStore.saveNow();
    }
    return res.json({ ok: true, status: pr.status, data: pr.data, server: req.body?.save ? server.toDetail() : undefined });
  });

  router.post('/servers/:id/remote-sync', async (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const result = await syncRemoteServerState(server);
    appStore.scheduleSave();
    return res.status(result.ok ? 200 : 502).json({ ...result, server: server.toDetail() });
  });

  router.post('/servers/:id/remote-disconnect', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    server.mode = 'managed';
    server.remoteUrl = '';
    server.remoteToken = '';
    server.remoteLastError = '';
    server.remoteLastSyncAt = null;
    server.addLog('info', 'Remote', 'Switched server back to local studio-managed mode.');
    appStore.saveNow();
    return res.json({ server: server.toDetail() });
  });

  // --- One-Click Setup Share Link ---
  router.get('/servers/:id/setup-link', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const token = server.ensureSetupShareToken();
    appStore.saveNow();
    const origin = getRequestOrigin(req);
    res.json({
      token,
      bashCommand: `curl -fsSL "${origin}/api/public/setup/${token}/bootstrap.sh" | bash`,
      powershellCommand: `irm "${origin}/api/public/setup/${token}/bootstrap.ps1" | iex`,
      bootstrapShUrl: `${origin}/api/public/setup/${token}/bootstrap.sh`,
      bootstrapPs1Url: `${origin}/api/public/setup/${token}/bootstrap.ps1`,
    });
  });

  router.post('/servers/:id/setup-link/rotate', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const token = server.rotateSetupShareToken();
    server.addLog('info', 'Setup', 'Rotated one-click installer fetch token.');
    appStore.saveNow();
    const origin = getRequestOrigin(req);
    res.json({
      token,
      bashCommand: `curl -fsSL "${origin}/api/public/setup/${token}/bootstrap.sh" | bash`,
      powershellCommand: `irm "${origin}/api/public/setup/${token}/bootstrap.ps1" | iex`,
      bootstrapShUrl: `${origin}/api/public/setup/${token}/bootstrap.sh`,
      bootstrapPs1Url: `${origin}/api/public/setup/${token}/bootstrap.ps1`,
    });
  });

  // --- Install & Setup Bundle ---
  router.put('/servers/:id/install', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const next = req.body || {};
    server.install = { ...server.install, ...next };
    if (next.port) server.settings.ServerPort = Number(next.port);
    if (next.restPort) server.settings.RestApiPort = Number(next.restPort);
    if (next.maxPlayers) server.settings.MaxSlots = Number(next.maxPlayers);
    if (typeof next.password === 'string') server.settings.ServerPassword = next.password;
    if (next.tileProvider) server.settings.WorldTileProvider = next.tileProvider;
    server.addLog('info', 'Setup', `Updated installer configuration (${server.install.platform}-${server.install.arch}, ${server.install.deployMode}).`);
    appStore.saveNow();
    res.json({
      install: server.install,
      bundle: generateInstallArtifacts(
        server.name,
        server.install,
        server.settings,
        server.ssc,
        server.motd,
        server.rules,
        server.whitelist,
        server.getPackagesMap()
      ),
    });
  });

  router.get('/servers/:id/install/bundle', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    res.json(
      generateInstallArtifacts(
        server.name,
        server.install,
        server.settings,
        server.ssc,
        server.motd,
        server.rules,
        server.whitelist,
        server.getPackagesMap()
      )
    );
  });

  // --- Config Import (config.json, sscconfig.json, motd.txt, rules.txt, whitelist.txt, bans.json) ---
  router.post('/servers/:id/import', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const fileType = String(req.body?.type || '').toLowerCase();
    const raw = String(req.body?.content || '');
    if (!raw.trim()) return res.status(400).json({ error: 'Import content is empty.' });

    try {
      if (fileType === 'config.json' || fileType === 'config') {
        const parsed = JSON.parse(raw);
        const settingsObj = parsed?.Settings && typeof parsed.Settings === 'object' ? parsed.Settings : parsed;
        if (!settingsObj || typeof settingsObj !== 'object' || Array.isArray(settingsObj)) {
          return res.status(400).json({ error: 'Invalid config.json format.' });
        }
        server.settings = { ...server.settings, ...settingsObj };
        if (settingsObj.ServerPort) server.install.port = Number(settingsObj.ServerPort);
        if (settingsObj.RestApiPort) server.install.restPort = Number(settingsObj.RestApiPort);
        if (settingsObj.MaxSlots) server.install.maxPlayers = Number(settingsObj.MaxSlots);
        server.addLog('info', 'Import', `Imported ${Object.keys(settingsObj).length} keys into config.json.`);
      } else if (fileType === 'sscconfig.json' || fileType === 'ssc') {
        const parsed = JSON.parse(raw);
        const sscObj = parsed?.Settings && typeof parsed.Settings === 'object' ? parsed.Settings : parsed;
        if (!sscObj || typeof sscObj !== 'object' || Array.isArray(sscObj)) {
          return res.status(400).json({ error: 'Invalid sscconfig.json format.' });
        }
        server.ssc = { ...server.ssc, ...sscObj };
        server.addLog('info', 'Import', 'Imported sscconfig.json.');
      } else if (fileType === 'motd.txt' || fileType === 'motd') {
        server.motd = raw.replace(/\r\n/g, '\n').split('\n');
        server.addLog('info', 'Import', `Imported motd.txt (${server.motd.length} lines).`);
      } else if (fileType === 'rules.txt' || fileType === 'rules') {
        server.rules = raw.replace(/\r\n/g, '\n').split('\n');
        server.addLog('info', 'Import', `Imported rules.txt (${server.rules.length} lines).`);
      } else if (fileType === 'whitelist.txt' || fileType === 'whitelist') {
        server.whitelist = raw.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
        server.addLog('info', 'Import', `Imported whitelist.txt (${server.whitelist.length} IPs).`);
      } else if (fileType === 'packages.json' || fileType === 'packages') {
        const parsed = JSON.parse(raw);
        const pkgs = parsed?.packages && typeof parsed.packages === 'object' ? parsed.packages : parsed;
        let count = 0;
        for (const [pkgId, ver] of Object.entries(pkgs)) {
          if (!pkgId || typeof ver !== 'string') continue;
          if (!server.plugins.some((p) => p.packageId === pkgId)) {
            server.plugins.push({
              id: crypto.randomUUID(),
              name: pkgId,
              packageId: pkgId,
              version: ver,
              author: 'Imported',
              description: 'Imported from packages.json',
              enabled: true,
            });
            count += 1;
          }
        }
        server.addLog('info', 'Import', `Imported ${count} plugins from packages.json.`);
      } else {
        return res.status(400).json({ error: 'Unsupported import file type.' });
      }
      appStore.saveNow();
      return res.json({ ok: true, server: server.toDetail() });
    } catch (err: any) {
      return res.status(400).json({ error: `Failed to parse ${fileType}: ${err.message}` });
    }
  });

  // --- Config, SSC, MOTD, Rules, Whitelist ---
  router.put('/servers/:id/config', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const incoming = req.body?.settings;
    if (!incoming || typeof incoming !== 'object') return res.status(400).json({ error: 'Invalid settings object.' });
    server.settings = { ...server.settings, ...incoming };
    server.addLog('info', 'Config', 'Updated config.json settings.');
    appStore.saveNow();
    res.json({ settings: server.settings });
  });

  router.put('/servers/:id/ssc', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const incoming = req.body?.ssc;
    if (!incoming || typeof incoming !== 'object') return res.status(400).json({ error: 'Invalid SSC object.' });
    server.ssc = { ...server.ssc, ...incoming };
    // Write sscconfig.json straight to disk immediately
    try {
      const tshockDir = path.join(getServerDir(server.id), 'tshock');
      fs.mkdirSync(tshockDir, { recursive: true });
      fs.writeFileSync(path.join(tshockDir, 'sscconfig.json'), JSON.stringify({ Settings: server.ssc }, null, 2), 'utf8');
    } catch {}
    if (server.engine === 'tshock' && processManager.isRunning(server.id)) {
      processManager.sendCommand(server, 'reload');
    }
    server.addLog('info', 'SSC', `Server-Side Characters ${server.ssc.Enabled ? 'enabled' : 'disabled'} (saved sscconfig.json).`);
    appStore.saveNow();
    res.json({ ssc: server.ssc });
  });

  router.put('/servers/:id/text-files', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    if (typeof req.body?.motd === 'string') {
      server.motd = req.body.motd.replace(/\r\n/g, '\n').split('\n');
    }
    if (typeof req.body?.rules === 'string') {
      server.rules = req.body.rules.replace(/\r\n/g, '\n').split('\n');
    }
    if (typeof req.body?.whitelist === 'string') {
      server.whitelist = req.body.whitelist
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((l: string) => l.trim())
        .filter(Boolean);
    }
    server.addLog('info', 'Files', 'Saved server text files.');
    appStore.saveNow();
    res.json({ motd: server.motd, rules: server.rules, whitelist: server.whitelist });
  });

  // --- Console & Broadcast (live proxy aware) ---
  router.post('/servers/:id/command', async (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const cmd = String(req.body?.cmd || '').trim();
    if (!cmd) return res.status(400).json({ error: 'Command is required.' });

    if (server.mode === 'remote' && server.remoteUrl) {
      server.addLog('cmd', 'Remote', `> ${cmd}`);
      const pr = await proxyTShockRequest(server.remoteUrl, server.remoteToken, '/v3/server/rawcmd', { cmd });
      if (pr.ok && Array.isArray(pr.data?.response)) {
        for (const line of pr.data.response) server.addLog('info', 'Remote', String(line));
        appStore.scheduleSave();
        return res.json({ output: pr.data.response, server: server.toDetail(), proxied: true });
      }
      server.addLog('error', 'Remote', pr.error || 'Command failed on remote server.');
      appStore.scheduleSave();
      return res.status(502).json({ error: pr.error || 'Command failed on remote server.', server: server.toDetail() });
    }

    if (server.mode !== 'remote' && processManager.isRunning(server.id)) {
      const normalized = cmd.startsWith('/') ? cmd.slice(1).trim() : cmd;
      if (server.engine === 'tmodloader' && processManager.isBridgeReady(server.id)) {
        const lower = normalized.toLowerCase();
        const [head, ...restParts] = normalized.split(/\s+/);
        const rest = restParts.join(' ');
        const h = head.toLowerCase();
        let sent = false;
        if (h === 'broadcast' || h === 'bc' || h === 'say') sent = processManager.sendBridgeAction(server, 'broadcast', { value: rest });
        else if (h === 'who' || h === 'online' || h === 'playing') sent = processManager.sendBridgeAction(server, 'who');
        else if (h === 'worldinfo' || h === 'status') sent = processManager.sendBridgeAction(server, 'status');
        else if (lower === 'time day' || lower === 'time dawn' || lower === 'dawn') sent = processManager.sendBridgeAction(server, 'time', { value: 'day' });
        else if (lower === 'time noon' || lower === 'noon') sent = processManager.sendBridgeAction(server, 'time', { value: 'noon' });
        else if (lower === 'time night' || lower === 'time dusk' || lower === 'dusk') sent = processManager.sendBridgeAction(server, 'time', { value: 'night' });
        else if (lower === 'time midnight' || lower === 'midnight') sent = processManager.sendBridgeAction(server, 'time', { value: 'midnight' });
        else if (h === 'bloodmoon') sent = processManager.sendBridgeAction(server, 'bloodmoon', { value: rest || 'toggle' });
        else if (h === 'eclipse') sent = processManager.sendBridgeAction(server, 'eclipse', { value: rest || 'toggle' });
        else if (h === 'rain') sent = processManager.sendBridgeAction(server, 'rain', { value: rest || 'toggle' });
        else if (h === 'sandstorm') sent = processManager.sendBridgeAction(server, 'sandstorm', { value: rest || 'toggle' });
        else if (h === 'invasion') sent = processManager.sendBridgeAction(server, 'invasion', { value: rest || 'toggle' });
        else if (h === 'butcher') sent = processManager.sendBridgeAction(server, 'butcher', { value: rest });
        else if (h === 'heal') sent = processManager.sendBridgeAction(server, 'heal');
        else if (h === 'meteor' || h === 'dropmeteor') sent = processManager.sendBridgeAction(server, 'meteor');
        else if (h === 'hardmode') sent = processManager.sendBridgeAction(server, 'hardmode', { value: rest || 'toggle' });
        else if (h === 'settle') sent = processManager.sendBridgeAction(server, 'settle');
        else if (h === 'save') sent = processManager.sendBridgeAction(server, 'save');
        else if (h === 'kick') sent = processManager.sendBridgeAction(server, 'kick', { value: rest });
        else if (h === 'ban') sent = processManager.sendBridgeAction(server, 'ban', { value: rest });
        else if (h === 'tshockerctl' && restParts.length > 0) {
          sent = processManager.sendBridgeAction(server, restParts[0], { value: restParts.slice(1).join(' ') });
        } else {
          sent = processManager.sendBridgeAction(server, 'raw', { value: normalized });
        }
        appStore.scheduleSave();
        if (!sent) {
          return res.status(409).json({ error: 'Failed to queue command to live tModLoader bridge.', server: server.toDetail() });
        }
        return res.json({ output: [`Sent via live bridge: ${normalized}`], server: server.toDetail(), live: true });
      }

      let toSend = normalized;
      if (server.engine === 'tmodloader' || server.engine === 'vanilla') {
        const lower = normalized.toLowerCase();
        const [head, ...restParts] = normalized.split(/\s+/);
        const h = head.toLowerCase();
        const rest = restParts.join(' ');
        if (h === 'broadcast' || h === 'bc') toSend = `say ${rest}`;
        else if (h === 'who' || h === 'online') toSend = 'playing';
        else if (lower === 'time day' || lower === 'time dawn') toSend = 'dawn';
        else if (lower === 'time noon') toSend = 'noon';
        else if (lower === 'time night' || lower === 'time dusk') toSend = 'dusk';
        else if (lower === 'time midnight') toSend = 'midnight';
      }
      const ok = processManager.sendCommand(server, toSend);
      appStore.scheduleSave();
      if (!ok) {
        return res.status(409).json({ error: 'Live server console stdin is not writable right now.', server: server.toDetail() });
      }
      return res.json({ output: [`Sent to live process: ${toSend}`], server: server.toDetail(), live: true });
    }

    const output = executeCommand(server, cmd, req.body?.sender || 'Console');
    appStore.scheduleSave();
    res.json({ output, server: server.toDetail() });
  });

  router.post('/servers/:id/broadcast', async (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const message = String(req.body?.message || '').trim();
    if (!message) return res.status(400).json({ error: 'Message is required.' });
    if (server.mode === 'remote' && server.remoteUrl) {
      const pr = await proxyTShockRequest(server.remoteUrl, server.remoteToken, '/v2/server/broadcast', { msg: message });
      if (!pr.ok) {
        server.addLog('error', 'Remote', `Broadcast failed: ${pr.error}`);
        appStore.scheduleSave();
        return res.status(502).json({ error: pr.error || 'Remote broadcast failed.' });
      }
    } else if (processManager.isRunning(server.id)) {
      let ok = false;
      if (server.engine === 'tmodloader' && processManager.isBridgeReady(server.id)) {
        ok = processManager.sendBridgeAction(server, 'broadcast', { value: message });
      } else {
        const liveCmd = server.engine === 'tshock' ? `broadcast ${message}` : `say ${message}`;
        ok = processManager.sendCommand(server, liveCmd);
      }
      if (!ok) {
        server.addLog('error', 'Broadcast', 'Failed to deliver broadcast to running server.');
        appStore.scheduleSave();
        return res.status(409).json({ error: 'Server console is not accepting input right now. Restart once to activate WorldgenPacketGuard v1.4.0.' });
      }
    }
    const entry = server.addBroadcast(message, req.body?.sender || 'Admin');
    appStore.scheduleSave();
    res.json({ broadcast: entry, broadcasts: server.broadcasts, logs: server.logs, live: processManager.isRunning(server.id) });
  });

  router.post('/servers/:id/logs/clear', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    server.logs = [];
    appStore.scheduleSave();
    res.json({ logs: [] });
  });

  // --- World Actions (live proxy aware) ---
  router.post('/servers/:id/world/action', async (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const { action, value } = req.body || {};

    if (server.mode === 'remote' && server.remoteUrl) {
      const remoteMap: Record<string, { path: string; params?: Record<string, string | number | boolean> }> = {
        save: { path: '/v2/world/save' },
        bloodmoon: { path: '/v2/world/bloodmoon', params: { bloodmoon: typeof value === 'boolean' ? value : !server.world.bloodMoon } },
        meteor: { path: '/v2/world/dropmeteor' },
        butcher: { path: '/v2/world/butcher', params: { killfriendly: Boolean(value) } },
        autosave: { path: '/v2/world/autosave/state', params: { state: typeof value === 'boolean' ? value : !server.settings.AutoSave } },
      };
      if (remoteMap[action]) {
        const pr = await proxyTShockRequest(server.remoteUrl, server.remoteToken, remoteMap[action].path, remoteMap[action].params);
        if (!pr.ok) {
          server.addLog('error', 'Remote', `World action '${action}' failed: ${pr.error}`);
          appStore.scheduleSave();
          return res.status(502).json({ error: pr.error || `Remote world action '${action}' failed.` });
        }
      }
    }

    const isLocalLive = server.mode !== 'remote' && processManager.isRunning(server.id);
    const tmlLiveBridge = isLocalLive && server.engine === 'tmodloader' && processManager.isBridgeReady(server.id);
    const requireTmlBridge = (feature: string) => {
      if (isLocalLive && server.engine === 'tmodloader' && !tmlLiveBridge) {
        res.status(409).json({
          error: `Restart this server once to load WorldgenPacketGuard v1.4.0 for live ${feature}.`,
        });
        return true;
      }
      return false;
    };

    switch (action) {
      case 'save':
        server.world.lastSavedAt = new Date().toISOString();
        if (isLocalLive) {
          if (tmlLiveBridge) processManager.sendBridgeAction(server, 'save');
          else processManager.sendCommand(server, 'save');
        }
        server.addLog('info', 'World', 'World saved.');
        break;
      case 'backup':
        server.createBackup();
        break;
      case 'time':
        if (value === 'day') { server.world.dayTime = true; server.world.time = 0; }
        if (value === 'noon') { server.world.dayTime = true; server.world.time = 27000; }
        if (value === 'night') { server.world.dayTime = false; server.world.time = 0; }
        if (value === 'midnight') { server.world.dayTime = false; server.world.time = 16200; }
        if (isLocalLive) {
          if (tmlLiveBridge) processManager.sendBridgeAction(server, 'time', { value: String(value) });
          else if (server.engine === 'tshock') processManager.sendCommand(server, `time ${value}`);
          else processManager.sendCommand(server, value === 'day' ? 'dawn' : value === 'night' ? 'dusk' : String(value));
        }
        server.addLog('info', 'World', `Time changed to ${value}.`);
        break;
      case 'bloodmoon':
        if (requireTmlBridge('Blood Moon')) return;
        server.world.bloodMoon = typeof value === 'boolean' ? value : !server.world.bloodMoon;
        if (isLocalLive) {
          if (tmlLiveBridge) processManager.sendBridgeAction(server, 'bloodmoon', { value: server.world.bloodMoon ? 'on' : 'off' });
          else if (server.engine === 'tshock') processManager.sendCommand(server, 'bloodmoon');
        }
        server.addLog('info', 'World', `Blood Moon ${server.world.bloodMoon ? 'enabled' : 'disabled'}.`);
        break;
      case 'eclipse':
        if (requireTmlBridge('Solar Eclipse')) return;
        server.world.eclipse = typeof value === 'boolean' ? value : !server.world.eclipse;
        if (isLocalLive) {
          if (tmlLiveBridge) processManager.sendBridgeAction(server, 'eclipse', { value: server.world.eclipse ? 'on' : 'off' });
          else if (server.engine === 'tshock') processManager.sendCommand(server, 'eclipse');
        }
        server.addLog('info', 'World', `Solar Eclipse ${server.world.eclipse ? 'enabled' : 'disabled'}.`);
        break;
      case 'rain':
        if (requireTmlBridge('Rain')) return;
        server.world.rain = typeof value === 'boolean' ? value : !server.world.rain;
        if (isLocalLive) {
          if (tmlLiveBridge) processManager.sendBridgeAction(server, 'rain', { value: server.world.rain ? 'on' : 'off' });
          else if (server.engine === 'tshock') processManager.sendCommand(server, 'rain');
        }
        server.addLog('info', 'World', `Rain ${server.world.rain ? 'enabled' : 'disabled'}.`);
        break;
      case 'sandstorm':
        if (requireTmlBridge('Sandstorm')) return;
        server.world.sandstorm = typeof value === 'boolean' ? value : !server.world.sandstorm;
        if (isLocalLive) {
          if (tmlLiveBridge) processManager.sendBridgeAction(server, 'sandstorm', { value: server.world.sandstorm ? 'on' : 'off' });
          else if (server.engine === 'tshock') processManager.sendCommand(server, 'sandstorm');
        }
        server.addLog('info', 'World', `Sandstorm ${server.world.sandstorm ? 'enabled' : 'disabled'}.`);
        break;
      case 'hardmode':
        if (requireTmlBridge('Hardmode')) return;
        server.world.hardmode = typeof value === 'boolean' ? value : !server.world.hardmode;
        if (isLocalLive) {
          if (tmlLiveBridge) processManager.sendBridgeAction(server, 'hardmode', { value: server.world.hardmode ? 'on' : 'off' });
          else if (server.engine === 'tshock') processManager.sendCommand(server, 'hardmode');
        }
        server.addLog('info', 'World', `Hardmode ${server.world.hardmode ? 'enabled' : 'disabled'}.`);
        break;
      case 'autosave':
        server.settings.AutoSave = typeof value === 'boolean' ? value : !server.settings.AutoSave;
        server.addLog('info', 'World', `AutoSave ${server.settings.AutoSave ? 'enabled' : 'disabled'}.`);
        break;
      case 'meteor':
        if (requireTmlBridge('Drop meteor')) return;
        server.world.meteorsDropped += 1;
        if (isLocalLive) {
          if (tmlLiveBridge) processManager.sendBridgeAction(server, 'meteor');
          else if (server.engine === 'tshock') processManager.sendCommand(server, 'dropmeteor');
        }
        server.addLog('info', 'World', 'Dropped a meteor.');
        break;
      case 'invasion':
        if (requireTmlBridge('Invasion')) return;
        server.world.invasionSize = server.world.invasionSize > 0 ? 0 : Number(value) || 120;
        if (isLocalLive && tmlLiveBridge) {
          processManager.sendBridgeAction(server, 'invasion', { value: server.world.invasionSize > 0 ? 'goblin' : 'off' });
        }
        server.addLog('info', 'World', server.world.invasionSize > 0 ? `Started invasion (${server.world.invasionSize}).` : 'Ended invasion.');
        break;
      case 'butcher': {
        if (requireTmlBridge('Butcher NPCs')) return;
        const killFriendly = Boolean(value);
        if (isLocalLive) {
          if (tmlLiveBridge) processManager.sendBridgeAction(server, 'butcher', { value: killFriendly ? 'friendly' : '' });
          else if (server.engine === 'tshock') processManager.sendCommand(server, killFriendly ? 'butcher -f' : 'butcher');
        }
        const before = server.world.npcs.length;
        server.world.npcs = killFriendly ? [] : server.world.npcs.filter((n) => n.friendly);
        server.addLog('info', 'World', `Butchered ${before - server.world.npcs.length} NPCs.`);
        break;
      }
      case 'rename':
        if (typeof value === 'string' && value.trim()) {
          server.world.name = value.trim();
          server.addLog('info', 'World', `World renamed to '${server.world.name}'.`);
        }
        break;
      default:
        return res.status(400).json({ error: 'Unknown world action.' });
    }
    appStore.scheduleSave();
    res.json({ world: server.world, settings: server.settings, backups: server.backups, logs: server.logs });
  });

  // --- Users & Tokens ---
  router.post('/servers/:id/users', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    try {
      const u = server.createUser(req.body?.username, req.body?.password, req.body?.group);
      appStore.saveNow();
      res.status(201).json({ user: { id: u.id, name: u.name, group: u.group, registered: u.registered, lastAccessed: u.lastAccessed } });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.put('/servers/:id/users/:userId', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const u = server.usersById.get(Number.parseInt(req.params.userId, 10));
    if (!u) return res.status(404).json({ error: 'User not found.' });
    try {
      if (req.body?.password) server.updateUserPassword(u, req.body.password);
      if (req.body?.group) server.updateUserGroup(u, req.body.group);
      appStore.saveNow();
      res.json({ user: { id: u.id, name: u.name, group: u.group, registered: u.registered, lastAccessed: u.lastAccessed } });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/servers/:id/users/:userId', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const u = server.usersById.get(Number.parseInt(req.params.userId, 10));
    if (!u) return res.status(404).json({ error: 'User not found.' });
    server.removeUser(u);
    appStore.saveNow();
    res.json({ ok: true });
  });

  router.post('/servers/:id/tokens', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const username = String(req.body?.username || '').trim();
    const u = server.users.get(username);
    if (!u) return res.status(404).json({ error: 'User account not found. Create an account first.' });
    const group = server.groups.getGroupByName(u.group);
    if (!group || (!group.hasPermission('tshock.rest.useapi') && u.group !== 'superadmin')) {
      return res.status(403).json({ error: `Group '${u.group}' does not have tshock.rest.useapi permission.` });
    }
    const token = server.issueToken(u.name, u.group);
    appStore.saveNow();
    res.status(201).json({ token, username: u.name, group: u.group });
  });

  router.delete('/servers/:id/tokens', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    server.tokens.clear();
    server.addLog('warn', 'REST', 'Revoked all active REST tokens.');
    appStore.saveNow();
    res.json({ ok: true });
  });

  // --- Groups ---
  router.post('/servers/:id/groups', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    try {
      const g = server.groups.addGroup(
        req.body?.name,
        req.body?.parent || '',
        req.body?.permissions || '',
        req.body?.chatcolor || '255,255,255'
      );
      if (req.body?.prefix) g.prefix = String(req.body.prefix);
      if (req.body?.suffix) g.suffix = String(req.body.suffix);
      server.addLog('info', 'Groups', `Created group '${g.name}'.`);
      appStore.saveNow();
      res.status(201).json({ group: g.toJSON() });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.put('/servers/:id/groups/:name', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    try {
      const g = server.groups.updateGroup(
        req.params.name,
        req.body?.parent,
        req.body?.permissions,
        req.body?.chatcolor,
        req.body?.suffix,
        req.body?.prefix
      );
      server.addLog('info', 'Groups', `Updated group '${g.name}'.`);
      appStore.saveNow();
      res.json({ group: g.toJSON() });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/servers/:id/groups/:name', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    try {
      server.groups.deleteGroup(req.params.name);
      server.addLog('info', 'Groups', `Deleted group '${req.params.name}'.`);
      appStore.saveNow();
      res.json({ ok: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // --- Bans (live proxy aware) ---
  router.post('/servers/:id/bans', async (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    if (server.mode === 'remote' && server.remoteUrl) {
      const pr = await proxyTShockRequest(server.remoteUrl, server.remoteToken, '/v3/bans/create', {
        identifier: req.body?.identifier,
        reason: req.body?.reason || 'Banned',
      });
      if (!pr.ok) return res.status(502).json({ error: pr.error || 'Failed to create ban on remote server.' });
    }
    const endDate = req.body?.expiresAt ? new Date(req.body.expiresAt) : null;
    const result = server.insertBan(
      req.body?.identifier,
      req.body?.reason || 'Banned',
      req.body?.banningUser || 'Admin',
      new Date(),
      endDate
    );
    if (!result.ban) return res.status(400).json({ error: result.message });
    appStore.saveNow();
    res.status(201).json({ ban: result.ban });
  });

  router.delete('/servers/:id/bans/:ticket', async (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const num = Number.parseInt(req.params.ticket, 10);
    if (server.mode === 'remote' && server.remoteUrl) {
      await proxyTShockRequest(server.remoteUrl, server.remoteToken, '/v3/bans/destroy', {
        ban: num,
        type: 'ticket',
      });
    }
    if (!server.bans.delete(num)) return res.status(404).json({ error: 'Ban ticket not found.' });
    server.addLog('info', 'Bans', `Removed ban #${num}.`);
    appStore.saveNow();
    res.json({ ok: true });
  });

  // --- Players (live proxy aware) ---
  router.post('/servers/:id/players/:playerId/action', async (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const pid = Number.parseInt(req.params.playerId, 10);
    const player = server.players.find((p) => p.id === pid);
    if (!player) return res.status(404).json({ error: 'Player not found.' });
    const action = req.body?.action;

    if (server.mode === 'remote' && server.remoteUrl) {
      const pathMap: Record<string, string> = {
        mute: '/v2/players/mute',
        unmute: '/v2/players/unmute',
        kick: '/v2/players/kick',
        kill: '/v2/players/kill',
        ban: '/v3/bans/create',
      };
      if (pathMap[action]) {
        const pr = await proxyTShockRequest(server.remoteUrl, server.remoteToken, pathMap[action], {
          player: player.name,
          identifier: `name:${player.name}`,
          reason: req.body?.reason || 'Action from TShocker Studio',
        });
        if (!pr.ok) return res.status(502).json({ error: pr.error || 'Remote player action failed.' });
      }
    }

    const localLive = server.mode !== 'remote' && processManager.isRunning(server.id);
    if (action === 'mute') {
      player.mute = true;
      if (localLive && server.engine === 'tshock') processManager.sendCommand(server, `mute "${player.name}"`);
      server.addLog('info', 'Players', `Muted ${player.name}.`);
    } else if (action === 'unmute') {
      player.mute = false;
      if (localLive && server.engine === 'tshock') processManager.sendCommand(server, `mute "${player.name}"`);
      server.addLog('info', 'Players', `Unmuted ${player.name}.`);
    } else if (action === 'kick') {
      if (localLive) {
        if (server.engine === 'tmodloader' && processManager.isBridgeReady(server.id)) processManager.sendBridgeAction(server, 'kick', { value: player.name });
        else if (server.engine === 'tshock') processManager.sendCommand(server, `kick "${player.name}" "${req.body?.reason || 'Kicked by admin'}"`);
        else processManager.sendCommand(server, `kick ${player.name}`);
      }
      server.players = server.players.filter((p) => p !== player);
      server.addLog('warn', 'Players', `Kicked ${player.name}: ${req.body?.reason || 'Kicked by admin'}`);
    } else if (action === 'kill') {
      if (localLive && server.engine === 'tshock') processManager.sendCommand(server, `kill "${player.name}"`);
      server.addLog('info', 'Players', `Killed ${player.name}.`);
    } else if (action === 'ban') {
      if (localLive) {
        if (server.engine === 'tmodloader' && processManager.isBridgeReady(server.id)) processManager.sendBridgeAction(server, 'ban', { value: player.name });
        else if (server.engine === 'tshock') processManager.sendCommand(server, `ban add "name:${player.name}" "${req.body?.reason || 'Banned from console'}"`);
        else processManager.sendCommand(server, `ban ${player.name}`);
      }
      server.insertBan(`name:${player.name}`, req.body?.reason || 'Banned from console', 'Admin');
    } else {
      return res.status(400).json({ error: 'Invalid player action.' });
    }
    appStore.scheduleSave();
    res.json({ players: server.players, bans: Array.from(server.bans.values()), logs: server.logs });
  });

  // --- Item / Projectile / Tile Bans ---
  router.post('/servers/:id/content-bans/:kind', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const kind = req.params.kind;
    const id = String(req.body?.id || '').trim();
    if (!id) return res.status(400).json({ error: 'ID or name is required.' });
    const allowedGroups = Array.isArray(req.body?.allowedGroups)
      ? req.body.allowedGroups
      : String(req.body?.allowedGroups || '').split(',').map((s: string) => s.trim()).filter(Boolean);
    const list = kind === 'items' ? server.itemBans : kind === 'projectiles' ? server.projectileBans : kind === 'tiles' ? server.tileBans : null;
    if (!list) return res.status(400).json({ error: 'Invalid ban category.' });
    if (list.some((x) => x.id === id)) return res.status(400).json({ error: `'${id}' is already banned.` });
    list.push({ id, allowedGroups });
    server.addLog('info', 'ContentBans', `Banned ${kind.slice(0, -1)} '${id}'.`);
    appStore.saveNow();
    res.status(201).json({ list });
  });

  router.delete('/servers/:id/content-bans/:kind/:entryId', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const kind = req.params.kind;
    const target = decodeURIComponent(req.params.entryId);
    if (kind === 'items') server.itemBans = server.itemBans.filter((x) => x.id !== target);
    else if (kind === 'projectiles') server.projectileBans = server.projectileBans.filter((x) => x.id !== target);
    else if (kind === 'tiles') server.tileBans = server.tileBans.filter((x) => x.id !== target);
    else return res.status(400).json({ error: 'Invalid ban category.' });
    server.addLog('info', 'ContentBans', `Unbanned ${kind.slice(0, -1)} '${target}'.`);
    appStore.saveNow();
    res.json({ ok: true });
  });

  // --- Warps ---
  router.post('/servers/:id/warps', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Warp name is required.' });
    if (server.warps.some((w) => w.name.toLowerCase() === name.toLowerCase())) {
      return res.status(400).json({ error: `Warp '${name}' already exists.` });
    }
    const warp = {
      name,
      x: Number.parseInt(req.body?.x, 10) || Math.round(server.world.maxTilesX / 2),
      y: Number.parseInt(req.body?.y, 10) || Math.round(server.world.maxTilesY * 0.28),
      hidden: Boolean(req.body?.hidden),
      worldName: server.world.name,
    };
    server.warps.push(warp);
    server.addLog('info', 'Warps', `Added warp '${warp.name}' at (${warp.x}, ${warp.y}).`);
    appStore.saveNow();
    res.status(201).json({ warp, warps: server.warps });
  });

  router.delete('/servers/:id/warps/:name', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const name = decodeURIComponent(req.params.name);
    server.warps = server.warps.filter((w) => w.name !== name);
    server.addLog('info', 'Warps', `Deleted warp '${name}'.`);
    appStore.saveNow();
    res.json({ ok: true });
  });

  // --- Regions ---
  router.post('/servers/:id/regions', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Region name is required.' });
    if (server.regions.some((r) => r.name.toLowerCase() === name.toLowerCase())) {
      return res.status(400).json({ error: `Region '${name}' already exists.` });
    }
    const x1 = Number.parseInt(req.body?.x1, 10) || 0;
    const y1 = Number.parseInt(req.body?.y1, 10) || 0;
    const x2 = Number.parseInt(req.body?.x2, 10) || 100;
    const y2 = Number.parseInt(req.body?.y2, 10) || 100;
    const region = {
      name,
      x1: Math.min(x1, x2),
      y1: Math.min(y1, y2),
      x2: Math.max(x1, x2),
      y2: Math.max(y1, y2),
      owner: String(req.body?.owner || '').trim(),
      allowedUsers: String(req.body?.allowedUsers || '').split(',').map((s: string) => s.trim()).filter(Boolean),
      allowedGroups: String(req.body?.allowedGroups || '').split(',').map((s: string) => s.trim()).filter(Boolean),
      disableBuild: req.body?.disableBuild !== false,
      z: Number.parseInt(req.body?.z, 10) || 0,
    };
    server.regions.push(region);
    server.addLog('info', 'Regions', `Created region '${region.name}' [${region.x1},${region.y1} → ${region.x2},${region.y2}].`);
    appStore.saveNow();
    res.status(201).json({ region, regions: server.regions });
  });

  router.delete('/servers/:id/regions/:name', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const name = decodeURIComponent(req.params.name);
    server.regions = server.regions.filter((r) => r.name !== name);
    server.addLog('info', 'Regions', `Deleted region '${name}'.`);
    appStore.saveNow();
    res.json({ ok: true });
  });

  // --- Backups ---
  router.delete('/servers/:id/backups/:backupId', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    server.backups = server.backups.filter((b) => b.id !== req.params.backupId);
    appStore.saveNow();
    res.json({ ok: true });
  });

  // --- Plugins ---
  router.post('/servers/:id/plugins', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const name = String(req.body?.name || '').trim();
    const packageId = String(req.body?.packageId || name).trim();
    if (!name) return res.status(400).json({ error: 'Plugin name is required.' });
    const plugin = {
      id: crypto.randomUUID(),
      name,
      packageId,
      version: String(req.body?.version || '1.0.0').trim(),
      author: String(req.body?.author || 'Community').trim(),
      description: String(req.body?.description || '').trim(),
      enabled: req.body?.enabled !== false,
    };
    server.plugins.push(plugin);
    server.addLog('info', 'Plugins', `Registered plugin '${plugin.name}' v${plugin.version}.`);
    appStore.saveNow();
    res.status(201).json({ plugin, plugins: server.plugins });
  });

  router.put('/servers/:id/plugins/:pluginId', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    const p = server.plugins.find((x) => x.id === req.params.pluginId);
    if (!p) return res.status(404).json({ error: 'Plugin not found.' });
    if (typeof req.body?.enabled === 'boolean') p.enabled = req.body.enabled;
    if (typeof req.body?.version === 'string') p.version = req.body.version;
    server.addLog('info', 'Plugins', `${p.enabled ? 'Enabled' : 'Disabled'} plugin '${p.name}'.`);
    appStore.saveNow();
    res.json({ plugin: p });
  });

  router.delete('/servers/:id/plugins/:pluginId', (req, res) => {
    const server = resolveServer(req, res);
    if (!server) return;
    server.plugins = server.plugins.filter((x) => x.id !== req.params.pluginId);
    appStore.saveNow();
    res.json({ ok: true });
  });

  return router;
}

function pathSafeFilename(raw: string): string {
  const cleaned = raw.trim();
  if (!cleaned || cleaned.includes('..') || cleaned.includes('/') || cleaned.includes('\\')) return '';
  return cleaned;
}
