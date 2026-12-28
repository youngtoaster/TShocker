import { mapPlayers } from './mapPlayers.ts';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type { ServerInstance } from './store.ts';
import { getDotnetDir, getEngineDir, getServerDir } from './paths.ts';
import { jobManager } from './jobs.ts';

function killProcessTree(child: ChildProcessWithoutNullStreams) {
  const pid = child.pid;
  if (process.platform === 'win32' && pid) {
    try {
      spawn('taskkill', ['/F', '/T', '/PID', String(pid)], {
        windowsHide: true,
        stdio: 'ignore',
      });
      return;
    } catch {}
  }
  try {
    child.kill('SIGKILL');
  } catch {}
}

export function checkTcpPortOpen(port: number, host = '127.0.0.1', timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (ok) {
        try { sock.end(); } catch {}
      }
      setTimeout(() => { try { sock.destroy(); } catch {} }, 25);
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false));
    sock.connect(port, host);
  });
}

export type ServerEngine = 'tshock' | 'tmodloader' | 'vanilla';
export type RuntimeStatus = 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed';

interface PowerJobHandle {
  id: string;
  update: (patch: { phase?: string; percent?: number; currentItem?: string }) => void;
  done: (phase?: string) => void;
  fail: (err: unknown) => void;
}

interface ManagedProcess {
  serverId: string;
  engine: ServerEngine;
  child: ChildProcessWithoutNullStreams;
  status: RuntimeStatus;
  startedAt: number;
  pid: number | undefined;
  port: number;
  stdoutBuf: string;
  stderrBuf: string;
  startJob: PowerJobHandle | null;
  stopJob: PowerJobHandle | null;
  portPollTimer: NodeJS.Timeout | null;
  restPollTimer: NodeJS.Timeout | null;
  sawShutdownOutput: boolean;
  mapTeleportReady: boolean;
  bridgeReady: boolean;
  cmdDir: string | null;
  cmdSeq: number;
}

class ProcessManager extends EventEmitter {
  private procs = new Map<string, ManagedProcess>();
  private lastStatus = new Map<string, RuntimeStatus>();

  getStatus(serverId: string): {
    runtimeStatus: RuntimeStatus;
    pid: number | null;
    engine: ServerEngine | null;
    startedAt: number | null;
  } {
    const p = this.procs.get(serverId);
    if (!p) {
      return { runtimeStatus: this.lastStatus.get(serverId) || 'stopped', pid: null, engine: null, startedAt: null };
    }
    return {
      runtimeStatus: p.status,
      pid: p.pid ?? null,
      engine: p.engine,
      startedAt: p.startedAt,
    };
  }

  isRunning(serverId: string): boolean {
    const p = this.procs.get(serverId);
    return Boolean(p && (p.status === 'running' || p.status === 'starting' || p.status === 'stopping'));
  }

  isBridgeReady(serverId: string): boolean {
    return Boolean(this.procs.get(serverId)?.bridgeReady);
  }

  listRunningIds(): string[] {
    return Array.from(this.procs.values())
      .filter((p) => p.status === 'running' || p.status === 'starting')
      .map((p) => p.serverId);
  }

  private hasDotnetMajor(dotnetRoot: string, major: number): boolean {
    try {
      const sharedDir = path.join(dotnetRoot, 'shared', 'Microsoft.NETCore.App');
      if (!fs.existsSync(sharedDir)) return false;
      return fs.readdirSync(sharedDir).some((entry) => entry.startsWith(`${major}.`));
    } catch {
      return false;
    }
  }

  findDotnetExecutable(requiredMajor?: number): string | null {
    const exeName = process.platform === 'win32' ? 'dotnet.exe' : 'dotnet';
    const candidates: string[] = [
      getDotnetDir(),
      path.join(getEngineDir('tmodloader'), 'dotnet'),
    ];
    if (process.platform === 'win32') {
      candidates.push(
        'C:\\Program Files (x86)\\Steam\\steamapps\\common\\tModLoader\\dotnet',
        'C:\\Program Files\\Steam\\steamapps\\common\\tModLoader\\dotnet',
        'D:\\SteamLibrary\\steamapps\\common\\tModLoader\\dotnet',
        'E:\\SteamLibrary\\steamapps\\common\\tModLoader\\dotnet',
        'C:\\Program Files\\dotnet'
      );
    }

    if (requiredMajor) {
      for (const root of candidates) {
        const exe = path.join(root, exeName);
        if (fs.existsSync(exe) && this.hasDotnetMajor(root, requiredMajor)) {
          return exe;
        }
      }
      return null;
    }

    for (const root of candidates) {
      const exe = path.join(root, exeName);
      if (fs.existsSync(exe)) return exe;
    }
    return null;
  }

  getEngineExecutable(engine: ServerEngine): { cmd: string; args: string[]; cwd: string } | null {
    if (engine === 'vanilla') {
      const dir = getEngineDir('vanilla');
      const exe = path.join(dir, process.platform === 'win32' ? 'TerrariaServer.exe' : 'TerrariaServer');
      if (fs.existsSync(exe)) return { cmd: exe, args: [], cwd: dir };
      // Check Steam install fallback directly so it works immediately
      const steamServer = 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Terraria\\TerrariaServer.exe';
      if (process.platform === 'win32' && fs.existsSync(steamServer)) {
        return { cmd: steamServer, args: [], cwd: path.dirname(steamServer) };
      }
      return null;
    }

    if (engine === 'tshock') {
      const dir = getEngineDir('tshock');
      const exe = path.join(dir, process.platform === 'win32' ? 'TShock.Server.exe' : 'TShock.Server');
      if (fs.existsSync(exe)) return { cmd: exe, args: [], cwd: dir };
      const dll = path.join(dir, 'TShock.Server.dll');
      const dotnet = this.findDotnetExecutable(9) || this.findDotnetExecutable(8) || this.findDotnetExecutable() || 'dotnet';
      if (fs.existsSync(dll)) return { cmd: dotnet, args: [dll], cwd: dir };
      return null;
    }

    const dir = getEngineDir('tmodloader');
    const dll = path.join(dir, 'tModLoader.dll');
    if (!fs.existsSync(dll)) return null;
    // tModLoader 1.4.4.9 requires Microsoft.NETCore.App 8.0.x
    const dotnet8 = this.findDotnetExecutable(8);
    if (dotnet8) return { cmd: dotnet8, args: [dll, '-server'], cwd: dir };
    const fallback = this.findDotnetExecutable() || 'dotnet';
    return { cmd: fallback, args: [dll, '-server'], cwd: dir };
  }

  private writeServerConfigFiles(server: ServerInstance, serverDir: string) {
    const tshockDir = path.join(serverDir, 'tshock');
    fs.mkdirSync(tshockDir, { recursive: true });
    fs.writeFileSync(path.join(tshockDir, 'config.json'), JSON.stringify({ Settings: server.settings }, null, 2));
    fs.writeFileSync(path.join(tshockDir, 'sscconfig.json'), JSON.stringify({ Settings: server.ssc }, null, 2));
    fs.writeFileSync(path.join(tshockDir, 'motd.txt'), server.motd.join('\n'), 'utf8');
    fs.writeFileSync(path.join(tshockDir, 'rules.txt'), server.rules.join('\n'), 'utf8');
    fs.writeFileSync(path.join(tshockDir, 'whitelist.txt'), server.whitelist.join('\n'), 'utf8');

    // Write tModLoader serverconfig.txt for tModLoader engine
    const worldFile =
      server.install.worldFile && fs.existsSync(server.install.worldFile)
        ? server.install.worldFile
        : path.join(serverDir, 'worlds', `${server.world.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.wld`);
    const worldPath = path.join(serverDir, 'worlds');
    const modPath = path.join(serverDir, 'Mods');
    const asciiMotd = (server.motd[0] || server.name)
      .replace(/\[c\/[0-9a-fA-F]{6}:([^\]]*)\]/g, '$1')
      .replace(/[\u2013\u2014]/g, '-')
      .replace(/[^\x20-\x7E]/g, '');
    const tmlCfg = [
      `world=${worldFile}`,
      `autocreate=${server.install.autoCreate || 2}`,
      `worldname=${server.world.name}`,
      `difficulty=${server.install.difficulty}`,
      `maxplayers=${server.settings.MaxSlots || 8}`,
      `port=${server.settings.ServerPort || 7777}`,
      `password=${server.settings.ServerPassword || ''}`,
      `motd=${asciiMotd}`,
      `worldpath=${worldPath}`,
      `modpath=${modPath}`,
      `banlist=${path.join(serverDir, 'banlist.txt')}`,
      `secure=${server.install.secure ? 1 : 0}`,
      `language=en-US`,
      `npcstream=60`,
      `priority=1`,
    ].join('\n');
    fs.writeFileSync(path.join(serverDir, 'serverconfig.txt'), tmlCfg, 'utf8');
  }

  start(server: ServerInstance): { ok: boolean; error?: string; pid?: number } {
    if (this.isRunning(server.id)) {
      return { ok: false, error: 'Server process is already running.' };
    }

    const engine: ServerEngine =
      server.engine === 'tmodloader' ? 'tmodloader' : server.engine === 'vanilla' ? 'vanilla' : 'tshock';
    const spec = this.getEngineExecutable(engine);
    if (!spec) {
      return {
        ok: false,
        error:
          engine === 'vanilla'
            ? 'Official Terraria Dedicated Server is not installed yet. Click "Install latest Terraria" in Updates & runtime.'
            : engine === 'tshock'
            ? 'TShock dedicated server is not installed yet. Click "Install / Update Server" first.'
            : 'tModLoader dedicated server is not installed yet. Click "Install / Update Server" first.',
      };
    }

    const serverDir = getServerDir(server.id);
    this.writeServerConfigFiles(server, serverDir);

    const worldFile =
      server.install.worldFile && fs.existsSync(server.install.worldFile)
        ? server.install.worldFile
        : path.join(serverDir, 'worlds', `${server.world.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.wld`);

    // Pre-flight .wld format compatibility check: fail immediately instead of hanging after 22s of mod loading!
    if (engine === 'tmodloader' && fs.existsSync(worldFile)) {
      try {
        const fd = fs.openSync(worldFile, 'r');
        const header = Buffer.alloc(4);
        fs.readSync(fd, header, 0, 4, 0);
        fs.closeSync(fd);
        const wldVersion = header.readInt32LE(0);
        if (wldVersion > 279) {
          return {
            ok: false,
            error: `"${path.basename(worldFile)}" is a newer Terraria 1.4.5/1.4.6 world (format v${wldVersion}). tModLoader (Terraria 1.4.4.9) only supports up to v279. Import a 1.4.4 world in World & map or create a separate tModLoader realm.`,
          };
        }
      } catch {}
    }

    const launchArgs: string[] = [...spec.args];

    if (engine === 'vanilla') {
      launchArgs.push('-config', path.join(serverDir, 'serverconfig.txt'));
    } else if (engine === 'tshock') {
      launchArgs.push(
        '-port',
        String(server.settings.ServerPort || 7777),
        '-maxplayers',
        String(server.settings.MaxSlots || 8),
        '-world',
        worldFile,
        '-configpath',
        path.join(serverDir, 'tshock'),
        '-logpath',
        path.join(serverDir, 'tshock', 'logs'),
        '-crashdir',
        path.join(serverDir, 'tshock', 'crashes'),
        '-additionalplugins',
        path.join(serverDir, 'plugins')
      );
      if (server.install.autoCreate > 0 && !fs.existsSync(worldFile)) {
        launchArgs.push(
          '-autocreate',
          String(server.install.autoCreate),
          '-difficulty',
          String(server.install.difficulty),
          '-worldevil',
          server.install.worldEvil || 'random'
        );
      }
      if (server.settings.ServerPassword) {
        launchArgs.push('-pass', server.settings.ServerPassword);
      }
      if (server.install.secure) launchArgs.push('-secure');
      if (server.install.ignoreVersion) launchArgs.push('-ignoreversion');
      if (server.install.tileProvider === 'heaptile') launchArgs.push('-heaptile');
      if (server.install.tileProvider === 'constileation') launchArgs.push('-constileation');
    } else {
      launchArgs.push(
        '-config',
        path.join(serverDir, 'serverconfig.txt'),
        '-modpath',
        path.join(serverDir, 'Mods'),
        '-tmlsavedirectory',
        serverDir
      );
      if (fs.existsSync(worldFile)) {
        launchArgs.push('-world', worldFile);
      }
    }

    const env: NodeJS.ProcessEnv = { ...process.env };
    // Always point DOTNET_ROOT to the exact runtime directory selected for this server
    // so dotnet never gets redirected to a folder containing only a different major version (e.g. .NET 9 vs .NET 8).
    const cmdIsDotnet = /^dotnet(\.exe)?$/i.test(path.basename(spec.cmd));
    const dotnetRoot = cmdIsDotnet && path.isAbsolute(spec.cmd) ? path.dirname(spec.cmd) : getDotnetDir();
    if (fs.existsSync(path.join(dotnetRoot, process.platform === 'win32' ? 'dotnet.exe' : 'dotnet'))) {
      env.DOTNET_ROOT = dotnetRoot;
      env.PATH = `${dotnetRoot}${path.delimiter}${env.PATH || ''}`;
    }
    env.DOTNET_NOLOGO = '1';
    env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';

    let cmdDir: string | null = null;
    if (engine === 'tmodloader') {
      // Apply any staged QuickJoinServer.tmod built while the previous server instance was running
      try {
        const modsDir = path.join(serverDir, 'Mods');
        const pendingQjm = path.join(modsDir, 'QuickJoinServer.tmod.pending');
        const liveQjm = path.join(modsDir, 'QuickJoinServer.tmod');
        if (fs.existsSync(pendingQjm)) {
          fs.copyFileSync(pendingQjm, liveQjm);
          fs.unlinkSync(pendingQjm);
          server.addLog('info', 'QuickJoin', 'Applied staged QuickJoinServer.tmod update.');
        }
      } catch (err: any) {
        server.addLog('warn', 'QuickJoin', `Could not apply staged QuickJoinServer update: ${err?.message || err}`);
      }
      cmdDir = path.join(serverDir, '.tshocker-cmd');
      try {
        fs.rmSync(cmdDir, { recursive: true, force: true });
        fs.mkdirSync(cmdDir, { recursive: true });
      } catch {}
      env.TSHOCKER_CMD_DIR = cmdDir;
      this.ensureWorldgenPacketGuard(serverDir, spec, env, server);
    }

    const sourceLabel = engine === 'tshock' ? 'TShock' : engine === 'vanilla' ? 'Terraria' : 'tModLoader';
    server.addLog('info', sourceLabel, `Launching headless server on port ${server.settings.ServerPort}...`);

    const child = spawn(spec.cmd, launchArgs, {
      cwd: spec.cwd,
      env,
      windowsHide: true,
      detached: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const port = Number(server.settings.ServerPort || 7777);
    const startJob = jobManager.create('server-start', `Starting ${server.name}`, {
      serverId: server.id,
      engine,
      port,
    });
    startJob.update({ phase: `Launching ${sourceLabel} (port ${port})...`, percent: 10 });

    const proc: ManagedProcess = {
      serverId: server.id,
      engine,
      child,
      status: 'starting',
      startedAt: Date.now(),
      pid: child.pid,
      port,
      stdoutBuf: '',
      stderrBuf: '',
      startJob,
      stopJob: null,
      portPollTimer: null,
      restPollTimer: null,
      sawShutdownOutput: false,
      mapTeleportReady: false,
      bridgeReady: false,
      cmdDir,
      cmdSeq: 0,
    };

    const markReady = (reason: string) => {
      if (proc.portPollTimer) {
        clearInterval(proc.portPollTimer);
        proc.portPollTimer = null;
      }
      if (proc.status === 'starting') {
        proc.status = 'running';
        this.lastStatus.set(server.id, 'running');
        server.status = 'running';
        proc.startJob?.done(reason);
        proc.startJob = null;
        // Start lightweight local REST telemetry poller for TShock live player coordinates
        if (engine === 'tshock' && server.settings.RestApiEnabled && !proc.restPollTimer) {
          let restBusy = false;
          proc.restPollTimer = setInterval(async () => {
            if (proc.status !== 'running' || restBusy) return;
            restBusy = true;
            try {
              const restPort = Number(server.settings.RestApiPort || 7878);
              const qs = server.remoteToken ? `?token=${encodeURIComponent(server.remoteToken)}` : '';
              const ctrl = new AbortController();
              const t = setTimeout(() => ctrl.abort(), 900);
              const resp = await fetch(`http://127.0.0.1:${restPort}/v2/players/list${qs}`, { signal: ctrl.signal });
              clearTimeout(t);
              if (resp.ok) {
                const json: any = await resp.json();
                if (Array.isArray(json.players)) {
                  const deadline = AbortSignal.timeout(1100);
                  const mapped = await mapPlayers(json.players, async name => {
                    if (deadline.aborted) return null;
                    const url = new URL(`http://127.0.0.1:${restPort}/v4/players/read${qs}`);
                    url.searchParams.set('player', name);
                    const result = await fetch(url, { signal: deadline });
                    return result.ok ? result.json() : null;
                  });
                  if (this.procs.get(server.id) !== proc || proc.status !== 'running') return;
                  server.players = mapped;
                  this.emit('players', { serverId: server.id, players: server.players });
                }
              }
            } catch {
              // Silent fallback to stdout join/leave tracking when REST is disabled/auth-gated
            } finally {
              restBusy = false;
            }
          }, 1200);
        }
        this.emit('status', { serverId: server.id, status: 'running', pid: child.pid, engine });
      }
    };

    // Fast background TCP readiness probe (every 250ms) so UI flips to Online instantly
    let probing = false;
    proc.portPollTimer = setInterval(async () => {
      if (proc.status !== 'starting' || probing) return;
      probing = true;
      try {
        const open = await checkTcpPortOpen(port, '127.0.0.1', 250);
        if (open) markReady(`Online on port ${port}`);
      } finally {
        probing = false;
      }
    }, 250);

    this.procs.set(server.id, proc);
    this.lastStatus.set(server.id, 'starting');
    server.status = 'running';
    server.startedAt = Date.now();
    this.emit('status', { serverId: server.id, status: 'starting', pid: child.pid, engine });

    const consumeLines = (chunk: Buffer, isErr: boolean) => {
      const key = isErr ? 'stderrBuf' : 'stdoutBuf';
      proc[key] += chunk.toString('utf8');
      const lines = proc[key].split(/\r?\n/);
      proc[key] = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;

        // Intercept WorldgenPacketGuard readiness & real-time teleport results
        if (/\[WorldgenPacketGuard\]\s+ACTIVE\s+v(1\.[2-9]|[2-9]\.)/i.test(line) || line.startsWith('[TSHOCKER_TP_READY]')) {
          proc.mapTeleportReady = true;
        }
        if (/\[WorldgenPacketGuard\]\s+ACTIVE\s+v(1\.[3-9]|[2-9]\.)/i.test(line) || line.startsWith('[TSHOCKER_BRIDGE_READY]')) {
          proc.bridgeReady = true;
          proc.mapTeleportReady = true;
        }
        if (line.startsWith('[TSHOCKER_TP] ')) {
          try {
            const payload = JSON.parse(line.slice('[TSHOCKER_TP] '.length));
            this.emit('teleport-result', { serverId: server.id, ...payload });
          } catch {}
          continue;
        }

        // Intercept real-time telemetry emitted by server-only WorldgenPacketGuard mod (never spams console!)
        if (line.startsWith('[TSHOCKER_LIVE] ')) {
          try {
            const payload = JSON.parse(line.slice('[TSHOCKER_LIVE] '.length));
            if (Array.isArray(payload.players)) {
              server.players = payload.players.map((p: any) => ({
                id: Number(p.id ?? 0),
                name: String(p.name || 'Player'),
                ip: '',
                uuid: '',
                group: 'default',
                accountName: String(p.name || ''),
                active: true,
                state: 10,
                team: Number(p.team || 0),
                mute: false,
                tileX: Math.round(Number(p.x || 0)),
                tileY: Math.round(Number(p.y || 0)),
                registered: new Date().toISOString(),
                hp: typeof p.hp === 'number' ? p.hp : undefined,
                maxHp: typeof p.maxHp === 'number' ? p.maxHp : undefined,
                mp: typeof p.mp === 'number' ? p.mp : undefined,
                maxMp: typeof p.maxMp === 'number' ? p.maxMp : undefined,
                dead: Boolean(p.dead),
                hasCoords: Number(p.x) > 0 && Number(p.y) > 0,
                facing: p.facing === -1 ? -1 : 1,
                appearance: Array.isArray(p.colors) && p.colors.length === 4 && p.colors.every((c: unknown) =>
                  typeof c === 'string' && /^#[0-9A-F]{6}$/i.test(c)) ? p.colors : undefined,
                heldItem: p.item ? String(p.item) : undefined,
              }));
              this.emit('players', { serverId: server.id, players: server.players });
            }
            let worldDirty = false;
            if (Array.isArray(payload.npcs)) {
              server.world.npcs = payload.npcs.map((n: any) => ({
                id: Number(n.id ?? 0),
                name: String(n.name || 'NPC'),
                friendly: Boolean(n.town),
                boss: Boolean(n.boss),
                x: typeof n.x === 'number' ? Math.round(n.x) : undefined,
                y: typeof n.y === 'number' ? Math.round(n.y) : undefined,
                hp: typeof n.hp === 'number' ? n.hp : undefined,
                maxHp: typeof n.maxHp === 'number' ? n.maxHp : undefined,
              }));
              worldDirty = true;
            }
            if (payload.world && typeof payload.world === 'object') {
              const w = payload.world;
              if (typeof w.time === 'number') server.world.time = Math.round(w.time);
              if (typeof w.dayTime === 'boolean') server.world.dayTime = w.dayTime;
              if (typeof w.bloodMoon === 'boolean') server.world.bloodMoon = w.bloodMoon;
              if (typeof w.eclipse === 'boolean') server.world.eclipse = w.eclipse;
              if (typeof w.rain === 'boolean') server.world.rain = w.rain;
              if (typeof w.hardmode === 'boolean') server.world.hardmode = w.hardmode;
              worldDirty = true;
            }
            if (worldDirty) {
              this.emit('world-live', { serverId: server.id, world: server.world });
            }
          } catch {}
          continue;
        }

        // Track real startup progress from stdout
        if (proc.status === 'starting' && proc.startJob) {
          const pctMatch = line.match(/(\d+(?:\.\d+)?)%/);
          if (/finding mods|reading properties|discovering/i.test(line)) {
            proc.startJob.update({ phase: line.slice(0, 72), percent: 22 });
          } else if (/loading mods|adding content|setting up/i.test(line)) {
            proc.startJob.update({ phase: line.slice(0, 72), percent: 34 });
          } else if (/resetting game objects/i.test(line)) {
            proc.startJob.update({
              phase: 'Resetting game objects...',
              percent: pctMatch ? Math.min(52, 35 + Number(pctMatch[1]) * 0.17) : 42,
            });
          } else if (/loading world data/i.test(line)) {
            const pct = pctMatch ? Number(pctMatch[1]) : 0;
            proc.startJob.update({
              phase: `Loading world data (${Math.round(pct)}%)...`,
              percent: Math.min(82, 48 + pct * 0.34),
            });
          } else if (/^\d+\.\d+%\s*-\s*.+-\s*\d+\.\d+%$/.test(line)) {
            const pct = pctMatch ? Number(pctMatch[1]) : 0;
            proc.startJob.update({
              phase: `Generating world: ${line}`,
              percent: Math.min(85, 35 + pct * 0.5),
            });
          } else if (/settling liquids/i.test(line)) {
            proc.startJob.update({ phase: 'Settling liquids...', percent: 86 });
          } else if (/validating world|loading modded world|initializing/i.test(line)) {
            proc.startJob.update({ phase: line.slice(0, 72), percent: 90 });
          } else if (/starting server|opening port|running server/i.test(line)) {
            proc.startJob.update({ phase: `Binding port ${port}...`, percent: 95 });
          }
        }

        // Track real shutdown / save progress from stdout
        if (proc.status === 'stopping' && proc.stopJob) {
          const pctMatch = line.match(/(\d+(?:\.\d+)?)%/);
          if (/saving world data/i.test(line)) {
            proc.sawShutdownOutput = true;
            const pct = pctMatch ? Number(pctMatch[1]) : 0;
            proc.stopJob.update({
              phase: `Saving world (${Math.round(pct)}%)...`,
              percent: Math.min(82, 25 + pct * 0.57),
            });
          } else if (/backing up|compressing/i.test(line)) {
            proc.sawShutdownOutput = true;
            proc.stopJob.update({ phase: 'Finalizing backup...', percent: 86 });
          } else if (/saved|shutting down|closing/i.test(line)) {
            proc.sawShutdownOutput = true;
            proc.stopJob.update({ phase: 'Closing server process...', percent: 92 });
          }
        }

        // Detect ready state
        if (
          /listening on port/i.test(line) ||
          /server started/i.test(line) ||
          /tshock.*initialized/i.test(line) ||
          /type 'help' for a list of commands/i.test(line)
        ) {
          markReady(`Online on port ${port}`);
        }
        // Detect interactive world selection menu (means world= failed to load & server is stuck waiting for input!)
        if (
          proc.status === 'starting' &&
          (/^\s*n\s+new world\s*$/i.test(line) ||
            /^\s*d\s+<number>\s+delete world\s*$/i.test(line) ||
            /^\s*m\s+mods list\s*$/i.test(line))
        ) {
          const msg =
            engine === 'tmodloader'
              ? 'tModLoader fell back to the interactive world menu because the configured world could not be loaded (check that it is a Terraria 1.4.4 / v279 world, not a 1.4.6+ world). Import a 1.4.4 world in World & map or create a separate tModLoader realm.'
              : 'Dedicated server fell back to the interactive world selection menu. Select or import a valid world in World & map.';
          if (proc.portPollTimer) {
            clearInterval(proc.portPollTimer);
            proc.portPollTimer = null;
          }
          proc.status = 'crashed';
          server.status = 'stopped';
          proc.startJob?.fail(msg);
          proc.startJob = null;
          server.addLog('error', engine === 'tshock' ? 'TShock' : engine === 'vanilla' ? 'Terraria' : 'tModLoader', msg);
          this.emit('status', { serverId: server.id, status: 'crashed', pid: child.pid, engine });
          setTimeout(() => killProcessTree(child), 500);
          continue;
        }

        // Detect fatal crash / console hang (e.g. tModLoader ReadKey crash after mod error)
        if (
          /main engine crash/i.test(line) ||
          /press any key to exit/i.test(line) ||
          /cannot read keys when either application/i.test(line) ||
          /fatal error/i.test(line)
        ) {
          if (proc.status !== 'stopping' && proc.status !== 'crashed') {
            if (proc.portPollTimer) {
              clearInterval(proc.portPollTimer);
              proc.portPollTimer = null;
            }
            if (proc.restPollTimer) {
              clearInterval(proc.restPollTimer);
              proc.restPollTimer = null;
            }
            proc.status = 'crashed';
            server.status = 'stopped';
            proc.startJob?.fail(line.slice(0, 140));
            proc.startJob = null;
            this.emit('status', { serverId: server.id, status: 'crashed', pid: child.pid, engine });
            // Ensure hung headless process exits cleanly instead of occupying memory
            setTimeout(() => killProcessTree(child), 600);
          }
        }
        const sourceLabel = engine === 'tshock' ? 'TShock' : engine === 'vanilla' ? 'Terraria' : 'tModLoader';
        // Parse REAL live player join/leave & world events across ALL 3 engines
        const joinMatch = line.match(/^(?:.+?:\s*)?([^:<>]{1,24}?)\s+has joined\.?$/i);
        if (joinMatch) {
          const pName = joinMatch[1].trim();
          if (pName && !/^server$/i.test(pName) && !server.players.some((p) => p.name.toLowerCase() === pName.toLowerCase())) {
            const nextId = server.players.reduce((m, p) => Math.max(m, p.id), 0) + 1;
            server.players.push({
              id: nextId,
              name: pName,
              ip: '',
              uuid: '',
              group: 'default',
              accountName: pName,
              active: true,
              state: 10,
              team: 0,
              mute: false,
              tileX: 0,
              tileY: 0,
              registered: new Date().toISOString(),
              hasCoords: false,
            });
            this.emit('players', { serverId: server.id, players: server.players });
          }
        }
        const leaveMatch = line.match(/^(?:.+?:\s*)?([^:<>]{1,24}?)\s+has left\.?$/i);
        if (leaveMatch) {
          const pName = leaveMatch[1].trim().toLowerCase();
          const before = server.players.length;
          server.players = server.players.filter((p) => p.name.toLowerCase() !== pName);
          if (server.players.length !== before) {
            this.emit('players', { serverId: server.id, players: server.players });
          }
        }
        if (/world saved|saved world|save complete/i.test(line)) {
          server.world.lastSavedAt = new Date().toISOString();
          this.emit('world-saved', { serverId: server.id, ts: server.world.lastSavedAt });
        }
        if (/blood moon is rising/i.test(line)) {
          server.world.bloodMoon = true;
          server.world.dayTime = false;
        }
        if (/solar eclipse is happening/i.test(line)) {
          server.world.eclipse = true;
          server.world.dayTime = true;
        }
        if (/ancient spirits of light and dark/i.test(line)) {
          server.world.hardmode = true;
        }
        if (/meteorite has landed/i.test(line)) {
          server.world.meteorsDropped += 1;
        }

        const level = isErr || /error|exception|fatal|crash/i.test(line) ? 'error' : /warn/i.test(line) ? 'warn' : 'info';
        const isProgressLine = /^\d+\.\d+%\s*-\s*.+-\s*\d+\.\d+%$/.test(line);
        if (isProgressLine && server.logs.length > 0) {
          const prev = server.logs[server.logs.length - 1];
          const prevTask = prev.message.match(/^\d+\.\d+%\s*-\s*(.+?)\s*-\s*\d+\.\d+%$/)?.[1];
          const curTask = line.match(/^\d+\.\d+%\s*-\s*(.+?)\s*-\s*\d+\.\d+%$/)?.[1];
          if (prevTask && curTask && prevTask === curTask) {
            // Update worldgen progress line in-place instead of flooding 1000+ entries
            prev.message = line;
            prev.timestamp = new Date().toISOString();
            this.emit('log', { serverId: server.id, level, line, ts: prev.timestamp, replace: true });
            continue;
          }
        }
        server.addLog(level, sourceLabel, line);
        this.emit('log', { serverId: server.id, level, line, ts: new Date().toISOString() });
      }
    };

    child.stdout.on('data', (chunk: Buffer) => consumeLines(chunk, false));
    child.stderr.on('data', (chunk: Buffer) => consumeLines(chunk, true));

    child.on('error', (err) => {
      if (proc.portPollTimer) {
        clearInterval(proc.portPollTimer);
        proc.portPollTimer = null;
      }
      if (proc.restPollTimer) {
        clearInterval(proc.restPollTimer);
        proc.restPollTimer = null;
      }
      proc.status = 'crashed';
      this.lastStatus.set(server.id, 'crashed');
      server.status = 'stopped';
      server.players = [];
      proc.startJob?.fail(err.message);
      proc.stopJob?.fail(err.message);
      proc.startJob = null;
      proc.stopJob = null;
      server.addLog('error', 'Process', `Failed to start server process: ${err.message}`);
      this.procs.delete(server.id);
      this.emit('players', { serverId: server.id, players: [] });
      this.emit('status', { serverId: server.id, status: 'crashed', pid: null, engine });
    });

    child.on('exit', (code, signal) => {
      if (proc.portPollTimer) {
        clearInterval(proc.portPollTimer);
        proc.portPollTimer = null;
      }
      if (proc.restPollTimer) {
        clearInterval(proc.restPollTimer);
        proc.restPollTimer = null;
      }
      const wasStopping = proc.status === 'stopping';
      const wasCrashed = proc.status === 'crashed';
      const nextStatus: RuntimeStatus = wasCrashed ? 'crashed' : wasStopping || code === 0 ? 'stopped' : 'crashed';
      this.lastStatus.set(server.id, nextStatus);
      server.status = 'stopped';
      server.players = [];
      if (wasStopping) {
        proc.startJob?.fail('Cancelled — server stopped while starting.');
        proc.stopJob?.done('Server saved and stopped.');
      } else if (nextStatus === 'crashed') {
        proc.startJob?.fail(`Server exited unexpectedly (code ${code ?? 'null'}).`);
        proc.stopJob?.fail(`Server exited unexpectedly (code ${code ?? 'null'}).`);
      } else {
        proc.startJob?.done('Server stopped.');
        proc.stopJob?.done('Server stopped.');
      }
      proc.startJob = null;
      proc.stopJob = null;
      this.emit('players', { serverId: server.id, players: [] });
      server.addLog(
        nextStatus === 'crashed' ? 'error' : 'warn',
        'Process',
        wasStopping
          ? 'Server saved and stopped cleanly.'
          : `Server process exited (code ${code ?? 'null'}, signal ${signal ?? 'none'}).`
      );
      this.procs.delete(server.id);
      this.emit('status', { serverId: server.id, status: nextStatus, pid: null, engine });
    });

      return { ok: true, pid: child.pid };
  }

  /**
   * Auto-builds and enables a tiny server-only tModLoader mod (`side = Server`) when Remnants/StructureHelper
   * is enabled so oversized TileSquare (id 20) broadcasts don't exceed Terraria's 65KB limit during worldgen.
   * Clients do NOT need to install this mod.
   */
  private ensureWorldgenPacketGuard(
    serverDir: string,
    spec: { cmd: string; args: string[]; cwd: string },
    env: NodeJS.ProcessEnv,
    server: ServerInstance
  ) {
    try {
      const modsDir = path.join(serverDir, 'Mods');
      const enabledPath = path.join(modsDir, 'enabled.json');
      fs.mkdirSync(modsDir, { recursive: true });
      let enabled: string[] = [];
      if (fs.existsSync(enabledPath)) {
        try {
          const enabledRaw = JSON.parse(fs.readFileSync(enabledPath, 'utf8'));
          if (Array.isArray(enabledRaw)) enabled = enabledRaw.map(String);
        } catch {}
      }

      const guardTmod = path.join(modsDir, 'WorldgenPacketGuard.tmod');
      const guardVerFile = path.join(modsDir, '.worldgen-packet-guard.ver');
      const GUARD_VERSION = '1.4.0';
      const installedVer = fs.existsSync(guardVerFile) ? fs.readFileSync(guardVerFile, 'utf8').trim() : '';
      if (!fs.existsSync(guardTmod) || installedVer !== GUARD_VERSION) {
        const tmpRoot = path.join(serverDir, '.wpg-build');
        const modSrc = path.join(tmpRoot, 'WorldgenPacketGuard');
        fs.mkdirSync(modSrc, { recursive: true });
        fs.writeFileSync(
          path.join(modSrc, 'build.txt'),
          [
            'displayName = Worldgen Packet Guard',
            'author = TShocker',
            `version = ${GUARD_VERSION}`,
            'side = Server',
            'sortAfter = BulkExtractinator, StructureHelper, Remnants',
          ].join('\n'),
          'ascii'
        );
        fs.writeFileSync(
          path.join(modSrc, 'WorldgenPacketGuard.cs'),
          `using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Text;
using Terraria;
using Terraria.ID;
using Terraria.Localization;
using Terraria.ModLoader;

namespace WorldgenPacketGuard
{
    public class WorldgenPacketGuard : Mod
    {
        private static int _suppressedCount = 0;

        private delegate void OrigSendData(
            int msgType, int remoteClient, int ignoreClient,
            NetworkText text, int number, float number2, float number3,
            float number4, int number5, int number6, int number7);

        private delegate void HookSendData(
            OrigSendData orig,
            int msgType, int remoteClient, int ignoreClient,
            NetworkText text, int number, float number2, float number3,
            float number4, int number5, int number6, int number7);

        public override void Load()
        {
            var method = typeof(NetMessage).GetMethod(
                nameof(NetMessage.SendData),
                BindingFlags.Public | BindingFlags.Static,
                null,
                new[]
                {
                    typeof(int), typeof(int), typeof(int), typeof(NetworkText),
                    typeof(int), typeof(float), typeof(float), typeof(float),
                    typeof(int), typeof(int), typeof(int)
                },
                null);

            if (method != null)
            {
                MonoModHooks.Add(method, (HookSendData)GuardSendData);
                Console.WriteLine("[WorldgenPacketGuard] ACTIVE v${GUARD_VERSION}: worldgen packet guard + live telemetry + IPC command queue + map teleport.");
                Console.WriteLine("[TSHOCKER_TP_READY] ${GUARD_VERSION}");
                Console.WriteLine("[TSHOCKER_BRIDGE_READY] ${GUARD_VERSION}");
            }
        }

        private static bool HasAnyActivePlayer()
        {
            if (Main.player == null) return false;
            for (int i = 0; i < Main.player.Length; i++)
            {
                if (Main.player[i] != null && Main.player[i].active)
                    return true;
            }
            return false;
        }

        private static void GuardSendData(
            OrigSendData orig,
            int msgType, int remoteClient, int ignoreClient,
            NetworkText text, int number, float number2, float number3,
            float number4, int number5, int number6, int number7)
        {
            if (msgType == MessageID.TileSquare && (WorldGen.generatingWorld || !HasAnyActivePlayer()))
            {
                _suppressedCount++;
                if (_suppressedCount == 1)
                    Console.WriteLine("[WorldgenPacketGuard] Suppressed TileSquare (id 20) broadcast while no players are connected.");
                return;
            }
            orig(msgType, remoteClient, ignoreClient, text, number, number2, number3, number4, number5, number6, number7);
        }
    }

    internal static class XnaReflect
    {
        private static bool _init;
        public static Type Vec2T;
        public static Type ColorT;
        public static ConstructorInfo Vec2Ctor;
        public static ConstructorInfo ColorCtor;
        public static FieldInfo Vec2X;
        public static FieldInfo Vec2Y;
        public static object Vec2Zero;
        public static FieldInfo PosField;
        public static FieldInfo VelField;
        public static MethodInfo QueueMain;
        public static MethodInfo BroadcastChat;
        public static MethodInfo LavaCol;
        public static MethodInfo SolidCol;
        public static MethodInfo CheckSection;
        public static MethodInfo PlayerTeleport;
        public static MethodInfo StartSandstorm;
        public static MethodInfo StopSandstorm;
        public static FieldInfo SandstormHappening;
        public static MethodInfo StartInvasion;
        public static Type ConsoleCallerType;
        public static MethodInfo ExecCommand;

        public static void Ensure()
        {
            if (_init) return;
            _init = true;
            try
            {
                Assembly fna = null;
                foreach (var a in AppDomain.CurrentDomain.GetAssemblies())
                {
                    if (a.GetName().Name == "FNA") { fna = a; break; }
                }
                if (fna != null)
                {
                    Vec2T = fna.GetType("Microsoft.Xna.Framework.Vector2");
                    ColorT = fna.GetType("Microsoft.Xna.Framework.Color");
                }
                if (Vec2T != null)
                {
                    Vec2Ctor = Vec2T.GetConstructor(new[] { typeof(float), typeof(float) });
                    Vec2X = Vec2T.GetField("X", BindingFlags.Public | BindingFlags.Instance);
                    Vec2Y = Vec2T.GetField("Y", BindingFlags.Public | BindingFlags.Instance);
                    Vec2Zero = Vec2T.GetProperty("Zero", BindingFlags.Public | BindingFlags.Static)?.GetValue(null);
                    LavaCol = typeof(Collision).GetMethod("LavaCollision", BindingFlags.Public | BindingFlags.Static, null, new[] { Vec2T, typeof(int), typeof(int) }, null);
                    SolidCol = typeof(Collision).GetMethod("SolidCollision", BindingFlags.Public | BindingFlags.Static, null, new[] { Vec2T, typeof(int), typeof(int) }, null);
                    CheckSection = typeof(RemoteClient).GetMethod("CheckSection", BindingFlags.Public | BindingFlags.Static, null, new[] { typeof(int), Vec2T, typeof(int) }, null);
                    PlayerTeleport = typeof(Player).GetMethod("Teleport", BindingFlags.Public | BindingFlags.Instance, null, new[] { Vec2T, typeof(int), typeof(int) }, null);
                }
                if (ColorT != null)
                {
                    ColorCtor = ColorT.GetConstructor(new[] { typeof(int), typeof(int), typeof(int) });
                    BroadcastChat = typeof(Terraria.Chat.ChatHelper).GetMethod("BroadcastChatMessage", BindingFlags.Public | BindingFlags.Static, null, new[] { typeof(NetworkText), ColorT, typeof(int) }, null);
                }
                PosField = typeof(Entity).GetField("position", BindingFlags.Public | BindingFlags.Instance);
                VelField = typeof(Entity).GetField("velocity", BindingFlags.Public | BindingFlags.Instance);
                QueueMain = typeof(Main).GetMethod("QueueMainThreadAction", BindingFlags.Public | BindingFlags.Static, null, new[] { typeof(Action) }, null);

                Type ss = typeof(Main).Assembly.GetType("Terraria.GameContent.Events.Sandstorm");
                if (ss != null)
                {
                    SandstormHappening = ss.GetField("Happening", BindingFlags.Public | BindingFlags.Static);
                    StartSandstorm = ss.GetMethod("StartSandstorm", BindingFlags.Public | BindingFlags.Static);
                    StopSandstorm = ss.GetMethod("StopSandstorm", BindingFlags.Public | BindingFlags.Static);
                }
                StartInvasion = typeof(Main).GetMethod("StartInvasion", BindingFlags.Public | BindingFlags.Static, null, new[] { typeof(int) }, null);
                ConsoleCallerType = typeof(ModLoader).Assembly.GetType("Terraria.ModLoader.ConsoleCommandCaller");
                ExecCommand = typeof(Main).GetMethod("ExecuteCommand", BindingFlags.Public | BindingFlags.Static, null, new[] { typeof(string), typeof(CommandCaller) }, null);
            }
            catch { }
        }

        public static void ExecRaw(string cmd)
        {
            Ensure();
            try
            {
                if (ConsoleCallerType != null && ExecCommand != null)
                {
                    object caller = Activator.CreateInstance(ConsoleCallerType, true);
                    ExecCommand.Invoke(null, new object[] { cmd, caller });
                }
            }
            catch { }
        }

        public static void Queue(Action action)
        {
            Ensure();
            try
            {
                if (QueueMain != null) { QueueMain.Invoke(null, new object[] { action }); return; }
            }
            catch { }
            action();
        }

        public static void SayAll(string text, int r, int g, int b)
        {
            Ensure();
            try
            {
                if (BroadcastChat != null && ColorCtor != null)
                {
                    object col = ColorCtor.Invoke(new object[] { r, g, b });
                    BroadcastChat.Invoke(null, new object[] { NetworkText.FromLiteral(text), col, -1 });
                }
            }
            catch { }
        }

        public static void ReadEntityTile(Entity e, out int tx, out int ty)
        {
            Ensure();
            tx = 0;
            ty = 0;
            try
            {
                if (PosField == null || Vec2X == null || Vec2Y == null) return;
                object pos = PosField.GetValue(e);
                if (pos == null) return;
                float px = (float)Vec2X.GetValue(pos);
                float py = (float)Vec2Y.GetValue(pos);
                tx = (int)((px + e.width * 0.5f) / 16f);
                ty = (int)((py + e.height * 0.5f) / 16f);
            }
            catch { }
        }
    }

    internal static class BridgeActions
    {
        public static bool ForceTelemetryRefresh;

        public static string Esc(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            return s.Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"").Replace("\\r", "").Replace("\\n", "");
        }

        public static string DecodeB64(string b64)
        {
            if (string.IsNullOrEmpty(b64)) return "";
            try { return Encoding.UTF8.GetString(Convert.FromBase64String(b64)); }
            catch { return ""; }
        }

        public static void ReplyTp(bool ok, string msg, int x = 0, int y = 0, string name = "")
        {
            if (ok)
            {
                Console.WriteLine("[TSHOCKER_TP] {\\"ok\\":true,\\"x\\":" + x + ",\\"y\\":" + y + ",\\"name\\":\\"" + Esc(name) + "\\"}");
                Console.WriteLine("[Map] Teleported " + name + " to (" + x + ", " + y + ").");
            }
            else
            {
                Console.WriteLine("[TSHOCKER_TP] {\\"ok\\":false,\\"error\\":\\"" + Esc(msg) + "\\"}");
                Console.WriteLine("[Map] Teleport failed: " + msg);
            }
        }

        public static void Teleport(int slot, string nameB64, int world, int x, int y)
        {
            try
            {
                XnaReflect.Ensure();
                if (XnaReflect.Vec2Ctor == null || XnaReflect.PlayerTeleport == null)
                {
                    ReplyTp(false, "Teleport helpers unavailable.");
                    return;
                }
                if (world != Main.worldID)
                {
                    ReplyTp(false, "Active world changed. Refresh the map and try again.");
                    return;
                }
                if (!WorldGen.InWorld(x, y, 10) || slot < 0 || slot >= Main.maxPlayers)
                {
                    ReplyTp(false, "Coordinates or player slot out of range.");
                    return;
                }
                var p = Main.player[slot];
                if (p == null || !p.active)
                {
                    ReplyTp(false, "Player is no longer online.");
                    return;
                }
                if (p.dead)
                {
                    ReplyTp(false, "Cannot teleport a dead player. Wait for respawn.");
                    return;
                }
                string expectedName = DecodeB64(nameB64);
                if (!string.Equals(p.name, expectedName, StringComparison.Ordinal))
                {
                    ReplyTp(false, "Player identity changed. Refresh and try again.");
                    return;
                }

                int destX = x;
                int destY = -1;
                bool hitLava = false;
                int[] offsets = new[] { 0, -1, -2, -3, -4, -5, -6, -7, -8, -9, -10, -12, -14, -16, 1, 2, 3, 4 };
                foreach (int dy in offsets)
                {
                    int cy = y + dy;
                    if (!WorldGen.InWorld(destX, cy, 10)) continue;
                    object candidate = XnaReflect.Vec2Ctor.Invoke(new object[] { destX * 16 + 8 - p.width / 2f, cy * 16 + 8 - p.height / 2f });
                    bool inLava = XnaReflect.LavaCol != null && (bool)XnaReflect.LavaCol.Invoke(null, new object[] { candidate, p.width, p.height });
                    if (inLava) { hitLava = true; continue; }
                    bool inSolid = XnaReflect.SolidCol != null && (bool)XnaReflect.SolidCol.Invoke(null, new object[] { candidate, p.width, p.height });
                    if (!inSolid)
                    {
                        destY = cy;
                        break;
                    }
                }

                if (destY < 0)
                {
                    ReplyTp(false, hitLava ? "Destination is in lava." : "Destination is buried inside solid blocks. Click open air or closer to the surface.");
                    return;
                }

                float px = destX * 16 + 8 - p.width / 2f;
                float py = destY * 16 + 8 - p.height / 2f;
                object point = XnaReflect.Vec2Ctor.Invoke(new object[] { px, py });
                if (XnaReflect.VelField != null && XnaReflect.Vec2Zero != null)
                    XnaReflect.VelField.SetValue(p, XnaReflect.Vec2Zero);
                p.fallStart = destY;
                if (XnaReflect.CheckSection != null)
                    XnaReflect.CheckSection.Invoke(null, new object[] { slot, point, 1 });
                XnaReflect.PlayerTeleport.Invoke(p, new object[] { point, 1, 0 });
                NetMessage.SendData(MessageID.TeleportEntity, -1, -1, null, 0, slot, px, py, 1);
                ForceTelemetryRefresh = true;
                ReplyTp(true, "", destX, destY, p.name);
            }
            catch (Exception ex)
            {
                ReplyTp(false, ex.Message);
            }
        }

        public static void ExecuteAction(string action, string val)
        {
            try
            {
                action = (action ?? "").Trim().ToLowerInvariant();
                string v = val ?? "";
                string vl = v.Trim().ToLowerInvariant();
                XnaReflect.Ensure();

                if (action == "broadcast" || action == "say")
                {
                    if (string.IsNullOrWhiteSpace(v)) return;
                    XnaReflect.SayAll("[Server] " + v, 255, 215, 90);
                    Console.WriteLine("[Broadcast] " + v);
                }
                else if (action == "time")
                {
                    if (vl == "day" || vl == "dawn") { Main.dayTime = true; Main.time = 0; }
                    else if (vl == "noon") { Main.dayTime = true; Main.time = 27000; }
                    else if (vl == "night" || vl == "dusk") { Main.dayTime = false; Main.time = 0; }
                    else if (vl == "midnight") { Main.dayTime = false; Main.time = 16200; }
                    else if (double.TryParse(vl, out double ticks)) { Main.time = Math.Max(0, ticks); }
                    NetMessage.SendData(MessageID.WorldData);
                    ForceTelemetryRefresh = true;
                    Console.WriteLine("[World] Time set to " + (Main.dayTime ? "Day" : "Night") + " (" + (int)Main.time + ").");
                }
                else if (action == "bloodmoon")
                {
                    bool next = vl == "on" || vl == "true" ? true : vl == "off" || vl == "false" ? false : !Main.bloodMoon;
                    Main.bloodMoon = next;
                    if (next && Main.dayTime) { Main.dayTime = false; Main.time = 0; }
                    NetMessage.SendData(MessageID.WorldData);
                    XnaReflect.SayAll(next ? "The Blood Moon is rising..." : "The Blood Moon has faded.", 255, 90, 90);
                    ForceTelemetryRefresh = true;
                    Console.WriteLine("[World] Blood Moon " + (next ? "enabled." : "disabled."));
                }
                else if (action == "eclipse")
                {
                    bool next = vl == "on" || vl == "true" ? true : vl == "off" || vl == "false" ? false : !Main.eclipse;
                    Main.eclipse = next;
                    if (next && !Main.dayTime) { Main.dayTime = true; Main.time = 0; }
                    NetMessage.SendData(MessageID.WorldData);
                    XnaReflect.SayAll(next ? "A solar eclipse is happening!" : "The solar eclipse has ended.", 255, 190, 80);
                    ForceTelemetryRefresh = true;
                    Console.WriteLine("[World] Solar Eclipse " + (next ? "enabled." : "disabled."));
                }
                else if (action == "rain")
                {
                    bool next = vl == "on" || vl == "true" ? true : vl == "off" || vl == "false" ? false : !Main.raining;
                    if (next) { Main.raining = true; Main.rainTime = 24000; Main.maxRaining = 0.65f; }
                    else { Main.raining = false; Main.rainTime = 0; Main.maxRaining = 0f; }
                    NetMessage.SendData(MessageID.WorldData);
                    ForceTelemetryRefresh = true;
                    Console.WriteLine("[World] Rain " + (next ? "started." : "stopped."));
                }
                else if (action == "sandstorm")
                {
                    bool cur = XnaReflect.SandstormHappening != null && (bool)XnaReflect.SandstormHappening.GetValue(null);
                    bool next = vl == "on" || vl == "true" ? true : vl == "off" || vl == "false" ? false : !cur;
                    if (next) XnaReflect.StartSandstorm?.Invoke(null, null);
                    else XnaReflect.StopSandstorm?.Invoke(null, null);
                    NetMessage.SendData(MessageID.WorldData);
                    ForceTelemetryRefresh = true;
                    Console.WriteLine("[World] Sandstorm " + (next ? "started." : "stopped."));
                }
                else if (action == "invasion")
                {
                    if (Main.invasionSize > 0 || vl == "off" || vl == "stop")
                    {
                        Main.invasionSize = 0;
                        Main.invasionType = 0;
                        Console.WriteLine("[World] Ended invasion.");
                    }
                    else
                    {
                        int invType = vl == "frost" ? 2 : vl == "pirate" ? 3 : vl == "martian" ? 4 : 1;
                        if (XnaReflect.StartInvasion != null) XnaReflect.StartInvasion.Invoke(null, new object[] { invType });
                        Console.WriteLine("[World] Started invasion (type " + invType + ").");
                    }
                    NetMessage.SendData(MessageID.WorldData);
                    ForceTelemetryRefresh = true;
                }
                else if (action == "hardmode")
                {
                    bool next = vl == "on" || vl == "true" ? true : vl == "off" || vl == "false" ? false : !Main.hardMode;
                    if (next && !Main.hardMode) WorldGen.StartHardmode();
                    else Main.hardMode = next;
                    NetMessage.SendData(MessageID.WorldData);
                    ForceTelemetryRefresh = true;
                    Console.WriteLine("[World] Hardmode " + (Main.hardMode ? "enabled." : "disabled."));
                }
                else if (action == "meteor")
                {
                    WorldGen.dropMeteor();
                    Console.WriteLine("[World] Dropped a meteor!");
                }
                else if (action == "butcher")
                {
                    bool killFriendly = vl == "friendly" || vl == "all" || vl == "true";
                    int killed = 0;
                    for (int i = 0; i < Main.maxNPCs; i++)
                    {
                        var n = Main.npc[i];
                        if (n == null || !n.active) continue;
                        if (!killFriendly && (n.friendly || n.townNPC)) continue;
                        n.active = false;
                        NetMessage.SendData(MessageID.SyncNPC, -1, -1, null, i);
                        killed++;
                    }
                    XnaReflect.SayAll("Cleared " + killed + " NPC(s).", 120, 235, 190);
                    ForceTelemetryRefresh = true;
                    Console.WriteLine("[World] Butchered " + killed + " NPC(s).");
                }
                else if (action == "heal")
                {
                    int count = 0;
                    for (int i = 0; i < Main.maxPlayers; i++)
                    {
                        var p = Main.player[i];
                        if (p == null || !p.active || p.dead) continue;
                        p.statLife = p.statLifeMax2;
                        p.statMana = p.statManaMax2;
                        NetMessage.SendData(MessageID.PlayerLifeMana, -1, -1, null, i);
                        count++;
                    }
                    XnaReflect.SayAll("Server healed all online players.", 110, 245, 155);
                    ForceTelemetryRefresh = true;
                    Console.WriteLine("[Players] Healed " + count + " player(s).");
                }
                else if (action == "save")
                {
                    Terraria.IO.WorldFile.SaveWorld();
                    Console.WriteLine("[World] Saved world.");
                }
                else if (action == "settle")
                {
                    Liquid.StartPanic();
                    Console.WriteLine("[World] Settling liquids...");
                }
                else if (action == "who")
                {
                    int count = 0;
                    for (int i = 0; i < Main.maxPlayers; i++)
                    {
                        var p = Main.player[i];
                        if (p == null || !p.active) continue;
                        count++;
                        XnaReflect.ReadEntityTile(p, out int px, out int py);
                        Console.WriteLine(" - " + p.name + " (" + px + ", " + py + ") HP " + p.statLife + "/" + p.statLifeMax2);
                    }
                    if (count == 0) Console.WriteLine("No players currently online.");
                    else Console.WriteLine(count + " player(s) online.");
                }
                else if (action == "status")
                {
                    int pCount = 0;
                    for (int i = 0; i < Main.maxPlayers; i++) if (Main.player[i] != null && Main.player[i].active) pCount++;
                    int bCount = 0;
                    for (int i = 0; i < Main.maxNPCs; i++) if (Main.npc[i] != null && Main.npc[i].active && Main.npc[i].boss) bCount++;
                    Console.WriteLine("[World] " + Main.worldName + " (" + Main.maxTilesX + "x" + Main.maxTilesY + ") | " + (Main.dayTime ? "Day" : "Night") + " | Players: " + pCount + " | Bosses: " + bCount + " | Hardmode: " + Main.hardMode + " | BloodMoon: " + Main.bloodMoon + " | Rain: " + Main.raining);
                }
                else if (action == "kick")
                {
                    for (int i = 0; i < Main.maxPlayers; i++)
                    {
                        var p = Main.player[i];
                        if (p != null && p.active && string.Equals(p.name, v, StringComparison.OrdinalIgnoreCase))
                        {
                            NetMessage.BootPlayer(i, NetworkText.FromLiteral("Kicked by server admin."));
                            Console.WriteLine("[Players] Kicked " + p.name + ".");
                            ForceTelemetryRefresh = true;
                            return;
                        }
                    }
                    Console.WriteLine("[Players] Player not found: " + v);
                }
                else if (action == "ban")
                {
                    for (int i = 0; i < Main.maxPlayers; i++)
                    {
                        var p = Main.player[i];
                        if (p != null && p.active && string.Equals(p.name, v, StringComparison.OrdinalIgnoreCase))
                        {
                            Netplay.AddBan(i);
                            NetMessage.BootPlayer(i, NetworkText.FromLiteral("Banned by server admin."));
                            Console.WriteLine("[Players] Banned " + p.name + ".");
                            ForceTelemetryRefresh = true;
                            return;
                        }
                    }
                    Console.WriteLine("[Players] Player not found: " + v);
                }
                else if (action == "exit")
                {
                    Terraria.IO.WorldFile.SaveWorld();
                    Console.WriteLine("[World] Saved world. Shutting down...");
                    Netplay.Disconnect = true;
                }
                else if (action == "raw")
                {
                    if (!string.IsNullOrWhiteSpace(v))
                        XnaReflect.ExecRaw(v);
                }
                else
                {
                    Console.WriteLine("[TShocker] Unknown action: " + action);
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine("[TShocker] Command error: " + ex.Message);
            }
        }
    }

    public class MapTeleport : ModCommand
    {
        public override string Command => "tshockermapmove";
        public override CommandType Type => CommandType.Console;
        // CRITICAL: Base64 player names are CASE-SENSITIVE! CommandLoader lowercases args when false!
        public override bool IsCaseSensitive => true;

        public override void Action(CommandCaller caller, string input, string[] args)
        {
            if (caller.CommandType != CommandType.Console)
            {
                BridgeActions.ReplyTp(false, "Map teleport can only run from the server console.");
                return;
            }
            if (args.Length != 5 ||
                !int.TryParse(args[0], out int slot) ||
                !int.TryParse(args[2], out int world) ||
                !int.TryParse(args[3], out int x) ||
                !int.TryParse(args[4], out int y))
            {
                BridgeActions.ReplyTp(false, "Invalid teleport command arguments.");
                return;
            }
            string nameB64 = args[1];
            XnaReflect.Queue(() => BridgeActions.Teleport(slot, nameB64, world, x, y));
        }
    }

    public class TShockerControlCommand : ModCommand
    {
        public override string Command => "tshockerctl";
        public override CommandType Type => CommandType.Console;
        // Preserve original casing for broadcast messages and player names!
        public override bool IsCaseSensitive => true;

        public override void Action(CommandCaller caller, string input, string[] args)
        {
            if (caller.CommandType != CommandType.Console) return;
            if (args.Length == 0)
            {
                Console.WriteLine("[TShocker] tshockerctl actions: broadcast, time, bloodmoon, eclipse, rain, sandstorm, invasion, butcher, heal, meteor, hardmode, settle, save, who, status, kick, ban");
                return;
            }
            string action = args[0];
            string rest = args.Length > 1 ? string.Join(" ", args, 1, args.Length - 1) : "";
            XnaReflect.Queue(() => BridgeActions.ExecuteAction(action, rest));
        }
    }

    public class TShockerLiveTelemetry : ModSystem
    {
        private int _tick = 0;
        private int _cmdTick = 0;
        private int _lastPlayerCount = -1;
        private bool _loggedErr = false;
        private static readonly string CmdDir = Environment.GetEnvironmentVariable("TSHOCKER_CMD_DIR") ?? "";

        public override void OnWorldLoad()
        {
            if (Main.netMode == NetmodeID.Server)
            {
                Console.WriteLine("[TSHOCKER_BRIDGE_READY] ${GUARD_VERSION}");
                Console.WriteLine("[TSHOCKER_TP_READY] ${GUARD_VERSION}");
            }
        }

        private void PollCommandQueue()
        {
            if (string.IsNullOrEmpty(CmdDir)) return;
            try
            {
                if (!Directory.Exists(CmdDir)) return;
                string[] files = Directory.GetFiles(CmdDir, "*.cmd");
                if (files.Length == 0) return;
                Array.Sort(files, StringComparer.Ordinal);
                foreach (string file in files)
                {
                    string[] lines;
                    try
                    {
                        lines = File.ReadAllLines(file, Encoding.UTF8);
                        File.Delete(file);
                    }
                    catch { continue; }

                    var kv = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                    foreach (string raw in lines)
                    {
                        int eq = raw.IndexOf('=');
                        if (eq <= 0) continue;
                        kv[raw.Substring(0, eq).Trim()] = raw.Substring(eq + 1);
                    }

                    if (!kv.TryGetValue("action", out string action)) continue;
                    string al = action.Trim().ToLowerInvariant();
                    if (al == "teleport")
                    {
                        if (kv.TryGetValue("slot", out string sStr) && int.TryParse(sStr, out int slot) &&
                            kv.TryGetValue("name", out string nameB64) &&
                            kv.TryGetValue("worldId", out string wStr) && int.TryParse(wStr, out int worldId) &&
                            kv.TryGetValue("x", out string xStr) && int.TryParse(xStr, out int x) &&
                            kv.TryGetValue("y", out string yStr) && int.TryParse(yStr, out int y))
                        {
                            BridgeActions.Teleport(slot, nameB64.Trim(), worldId, x, y);
                        }
                        else
                        {
                            BridgeActions.ReplyTp(false, "Invalid IPC teleport payload.");
                        }
                    }
                    else
                    {
                        string val = kv.TryGetValue("valueB64", out string b64)
                            ? BridgeActions.DecodeB64(b64.Trim())
                            : (kv.TryGetValue("value", out string v) ? v : "");
                        BridgeActions.ExecuteAction(al, val);
                    }
                }
            }
            catch { }
        }

        private static string ColorOf(Player player, string field)
        {
            try
            {
                var value = typeof(Player).GetField(field)?.GetValue(player);
                if (value == null) return "";
                var type = value.GetType();
                var rProp = type.GetProperty("R");
                var gProp = type.GetProperty("G");
                var bProp = type.GetProperty("B");
                if (rProp == null || gProp == null || bProp == null) return "";
                return string.Format("#{0:X2}{1:X2}{2:X2}", rProp.GetValue(value), gProp.GetValue(value), bProp.GetValue(value));
            }
            catch { return ""; }
        }

        public override void PostUpdateEverything()
        {
            if (Main.netMode != NetmodeID.Server || WorldGen.generatingWorld) return;
            try
            {
                // Poll IPC command queue every ~3 ticks (~50ms latency) directly on the main server thread!
                _cmdTick++;
                if (_cmdTick >= 3)
                {
                    _cmdTick = 0;
                    PollCommandQueue();
                }

                _tick++;
                int activeCount = 0;
                for (int i = 0; i < Main.maxPlayers; i++)
                {
                    if (Main.player[i] != null && Main.player[i].active) activeCount++;
                }
                if (!BridgeActions.ForceTelemetryRefresh && _tick < 30 && activeCount == _lastPlayerCount) return;
                BridgeActions.ForceTelemetryRefresh = false;
                _tick = 0;
                _lastPlayerCount = activeCount;

                var sb = new StringBuilder(512);
                sb.Append("[TSHOCKER_LIVE] {\\"players\\":[");
                bool first = true;
                for (int i = 0; i < Main.maxPlayers; i++)
                {
                    var p = Main.player[i];
                    if (p == null || !p.active) continue;
                    if (!first) sb.Append(',');
                    first = false;
                    XnaReflect.ReadEntityTile(p, out int tx, out int ty);
                    string held = "";
                    try { held = p.HeldItem != null && !p.HeldItem.IsAir ? BridgeActions.Esc(p.HeldItem.Name) : ""; } catch { }
                    sb.Append("{\\"id\\":").Append(i)
                      .Append(",\\"name\\":\\"").Append(BridgeActions.Esc(p.name)).Append("\\"")
                      .Append(",\\"x\\":").Append(tx)
                      .Append(",\\"y\\":").Append(ty)
                      .Append(",\\"hp\\":").Append(p.statLife)
                      .Append(",\\"maxHp\\":").Append(p.statLifeMax2)
                      .Append(",\\"mp\\":").Append(p.statMana)
                      .Append(",\\"maxMp\\":").Append(p.statManaMax2)
                      .Append(",\\"team\\":").Append(p.team)
                      .Append(",\\"facing\\":").Append(p.direction)
                      .Append(",\\"colors\\":[\\"").Append(ColorOf(p, "hairColor"))
                      .Append("\\",\\"").Append(ColorOf(p, "skinColor"))
                      .Append("\\",\\"").Append(ColorOf(p, "shirtColor"))
                      .Append("\\",\\"").Append(ColorOf(p, "pantsColor")).Append("\\"]")
                      .Append(",\\"dead\\":").Append(p.dead ? "true" : "false")
                      .Append(",\\"item\\":\\"").Append(held).Append("\\"}");
                }
                sb.Append("],\\"npcs\\":[");
                bool firstNpc = true;
                int npcSent = 0;
                for (int i = 0; i < Main.maxNPCs && npcSent < 80; i++)
                {
                    var n = Main.npc[i];
                    if (n == null || !n.active || (!n.boss && !n.townNPC)) continue;
                    if (!firstNpc) sb.Append(',');
                    firstNpc = false;
                    npcSent++;
                    XnaReflect.ReadEntityTile(n, out int nx, out int ny);
                    string nName = "";
                    try { nName = BridgeActions.Esc(n.GivenOrTypeName); } catch { }
                    sb.Append("{\\"id\\":").Append(i)
                      .Append(",\\"name\\":\\"").Append(nName).Append("\\"")
                      .Append(",\\"x\\":").Append(nx)
                      .Append(",\\"y\\":").Append(ny)
                      .Append(",\\"hp\\":").Append(n.life)
                      .Append(",\\"maxHp\\":").Append(n.lifeMax)
                      .Append(",\\"boss\\":").Append(n.boss ? "true" : "false")
                      .Append(",\\"town\\":").Append(n.townNPC ? "true" : "false")
                      .Append('}');
                }
                sb.Append("],\\"world\\":{")
                  .Append("\\"time\\":").Append((int)Main.time)
                  .Append(",\\"dayTime\\":").Append(Main.dayTime ? "true" : "false")
                  .Append(",\\"bloodMoon\\":").Append(Main.bloodMoon ? "true" : "false")
                  .Append(",\\"eclipse\\":").Append(Main.eclipse ? "true" : "false")
                  .Append(",\\"rain\\":").Append(Main.raining ? "true" : "false")
                  .Append(",\\"hardmode\\":").Append(Main.hardMode ? "true" : "false")
                  .Append("}}");
                Console.WriteLine(sb.ToString());
            }
            catch (Exception ex)
            {
                if (!_loggedErr)
                {
                    _loggedErr = true;
                    Console.WriteLine("[WorldgenPacketGuard] Telemetry error: " + ex.Message);
                }
            }
        }
    }
}
`,
          'ascii'
        );
        const tmlDll = spec.args[0];
        if (tmlDll && fs.existsSync(tmlDll)) {
          server.addLog('info', 'Runtime', `Building headless WorldgenPacketGuard v${GUARD_VERSION} helper mod...`);
          const res = spawnSync(spec.cmd, [tmlDll, '-build', modSrc, '-tmlsavedirectory', serverDir], {
            cwd: spec.cwd,
            env,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
            timeout: 60000,
          });
          if (res.status === 0 && fs.existsSync(guardTmod)) {
            fs.writeFileSync(guardVerFile, GUARD_VERSION, 'utf8');
            server.addLog('info', 'Runtime', `WorldgenPacketGuard v${GUARD_VERSION} ready.`);
          } else {
            const errText = `${res.stderr || ''}\n${res.stdout || ''}`.trim().split(/\r?\n/).slice(-12).join(' | ');
            if (errText) server.addLog('warn', 'Runtime', `WorldgenPacketGuard build: ${errText}`);
          }
        }
        try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
      }

      if (fs.existsSync(guardTmod) && !enabled.includes('WorldgenPacketGuard')) {
        enabled.push('WorldgenPacketGuard');
        fs.writeFileSync(enabledPath, JSON.stringify(enabled, null, 2), 'utf8');
      }
    } catch {}
  }

  async waitForPortReady(serverId: string, port: number, timeoutMs = 480000): Promise<{
    ready: boolean;
    status: RuntimeStatus;
    error?: string;
  }> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const proc = this.procs.get(serverId);
      if (!proc) {
        return { ready: false, status: 'crashed', error: 'Server stopped or crashed before opening its port. Check the Console tab for details.' };
      }
      if (proc.status === 'crashed') {
        return { ready: false, status: 'crashed', error: 'Server crashed while loading. Check the Console tab for the exact error.' };
      }
      if (proc.status === 'running') {
        return { ready: true, status: 'running' };
      }
      const open = await checkTcpPortOpen(port, '127.0.0.1', 250);
      if (open) {
        proc.status = 'running';
        this.lastStatus.set(serverId, 'running');
        proc.startJob?.done(`Online on port ${port}`);
        proc.startJob = null;
        this.emit('status', { serverId, status: 'running', pid: proc.pid ?? null, engine: proc.engine });
        return { ready: true, status: 'running' };
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    return { ready: false, status: this.getStatus(serverId).runtimeStatus, error: `Timed out waiting for port ${port} to open.` };
  }

  isMapTeleportReady(serverId: string): boolean {
    const proc = this.procs.get(serverId);
    return Boolean(proc && proc.status === 'running' && (proc.engine === 'tshock' || proc.mapTeleportReady));
  }

  waitForTeleportResult(serverId: string, timeoutMs = 2500): Promise<{ ok: boolean; error?: string; x?: number; y?: number; name?: string } | null> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (val: { ok: boolean; error?: string; x?: number; y?: number; name?: string } | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.off('teleport-result', onRes);
        resolve(val);
      };
      const onRes = (evt: any) => {
        if (evt?.serverId !== serverId) return;
        done({ ok: Boolean(evt.ok), error: evt.error, x: evt.x, y: evt.y, name: evt.name });
      };
      const timer = setTimeout(() => done(null), timeoutMs);
      this.on('teleport-result', onRes);
    });
  }

  sendBridgeAction(
    server: ServerInstance,
    action: string,
    payload: { value?: string; slot?: number; name?: string; worldId?: number; x?: number; y?: number } = {}
  ): boolean {
    const proc = this.procs.get(server.id);
    if (!proc || proc.engine !== 'tmodloader' || !proc.cmdDir || !proc.bridgeReady) return false;
    try {
      fs.mkdirSync(proc.cmdDir, { recursive: true });
      const lines: string[] = [`action=${action}`];
      if (action === 'teleport') {
        lines.push(`slot=${payload.slot ?? 0}`);
        lines.push(`name=${Buffer.from(String(payload.name || ''), 'utf8').toString('base64')}`);
        lines.push(`worldId=${payload.worldId ?? 0}`);
        lines.push(`x=${payload.x ?? 0}`);
        lines.push(`y=${payload.y ?? 0}`);
      } else if (payload.value !== undefined) {
        lines.push(`valueB64=${Buffer.from(String(payload.value), 'utf8').toString('base64')}`);
      }
      proc.cmdSeq += 1;
      const base = `${String(proc.cmdSeq).padStart(6, '0')}-${Date.now()}`;
      const tmpFile = path.join(proc.cmdDir, `${base}.tmp`);
      const finalFile = path.join(proc.cmdDir, `${base}.cmd`);
      fs.writeFileSync(tmpFile, lines.join('\n'), 'utf8');
      fs.renameSync(tmpFile, finalFile);
      const label = action === 'teleport' ? `teleport ${payload.name} -> (${payload.x}, ${payload.y})` : `${action}${payload.value ? ` ${payload.value}` : ''}`;
      server.addLog('cmd', 'Bridge', label);
      this.emit('log', { serverId: server.id, level: 'cmd', line: label, ts: new Date().toISOString() });
      return true;
    } catch {
      return false;
    }
  }

  sendCommand(server: ServerInstance, cmd: string): boolean {
    const proc = this.procs.get(server.id);
    if (!proc) return false;
    const clean = cmd.trim();
    if (!clean) return false;
    if (proc.engine === 'tmodloader' && proc.bridgeReady && proc.cmdDir) {
      return this.sendBridgeAction(server, 'raw', { value: clean });
    }
    if (!proc.child.stdin.writable) return false;
    server.addLog('cmd', 'Console', clean);
    proc.child.stdin.write(`${clean}\r\n`);
    this.emit('log', { serverId: server.id, level: 'cmd', line: clean, ts: new Date().toISOString() });
    return true;
  }

  async stop(server: ServerInstance, timeoutMs = 8000, force = false): Promise<void> {
    const proc = this.procs.get(server.id);
    if (!proc) {
      server.status = 'stopped';
      return;
    }

    const wasStarting = proc.status === 'starting';
    if (proc.portPollTimer) {
      clearInterval(proc.portPollTimer);
      proc.portPollTimer = null;
    }
    if (proc.restPollTimer) {
      clearInterval(proc.restPollTimer);
      proc.restPollTimer = null;
    }
    if (proc.startJob) {
      proc.startJob.fail('Cancelled — stopping server.');
      proc.startJob = null;
    }
    if (!proc.stopJob) {
      proc.stopJob = jobManager.create('server-stop', `Stopping ${server.name}`, {
        serverId: server.id,
        engine: proc.engine,
        force,
      });
    }
    proc.status = 'stopping';
    this.lastStatus.set(server.id, 'stopping');
    this.emit('status', { serverId: server.id, status: 'stopping', pid: proc.pid ?? null, engine: proc.engine });

    await new Promise<void>((resolve) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resolve();
      };

      const effectiveTimeout = force ? 600 : wasStarting ? 800 : timeoutMs;
      const timer = setTimeout(() => {
        proc.stopJob?.update({ phase: 'Force closing process...', percent: 94 });
        killProcessTree(proc.child);
        setTimeout(done, 1000);
      }, effectiveTimeout);

      // Fast-path for headless engines (e.g. vanilla TerrariaServer.exe 1.4.6.2) that ignore redirected stdin:
      // Wait 2.2s for any shutdown/save output; if a real save starts we wait the full timeout, otherwise terminate promptly.
      const responsiveTimer =
        !force && !wasStarting
          ? setTimeout(() => {
              if (!proc.sawShutdownOutput && !finished) {
                proc.stopJob?.update({ phase: 'No console exit response — closing server...', percent: 90 });
                killProcessTree(proc.child);
                setTimeout(done, 900);
              }
            }, 2200)
          : null;

      const origDone = done;
      const cleanupDone = () => {
        if (responsiveTimer) clearTimeout(responsiveTimer);
        origDone();
      };
      proc.child.once('exit', cleanupDone);

      try {
        if (force || wasStarting) {
          proc.stopJob?.update({
            phase: force ? 'Force stopping server...' : 'Interrupting startup...',
            percent: 65,
          });
          killProcessTree(proc.child);
        } else if (proc.engine === 'tmodloader' && proc.bridgeReady && proc.cmdDir) {
          proc.stopJob?.update({ phase: 'Saving world & shutting down...', percent: 25 });
          this.sendBridgeAction(server, 'exit');
          if (proc.child.stdin.writable) { try { proc.child.stdin.write('exit\r\n'); } catch {} }
        } else if (proc.child.stdin.writable) {
          // Terraria, TShock & tModLoader all save automatically on `exit` — sending `save\nexit\n` doubled shutdown time!
          proc.stopJob?.update({ phase: 'Saving world & shutting down...', percent: 25 });
          proc.child.stdin.write('exit\r\n');
        } else {
          proc.stopJob?.update({ phase: 'Closing process...', percent: 75 });
          killProcessTree(proc.child);
        }
      } catch {
        killProcessTree(proc.child);
        cleanupDone();
      }
    });
  }

  async stopAll(): Promise<void> {
    const list = Array.from(this.procs.values());
    await Promise.all(
      list.map(
        (proc) =>
          new Promise<void>((resolve) => {
            if (proc.portPollTimer) {
              clearInterval(proc.portPollTimer);
              proc.portPollTimer = null;
            }
            if (proc.restPollTimer) {
              clearInterval(proc.restPollTimer);
              proc.restPollTimer = null;
            }
            const wasStarting = proc.status === 'starting';
            proc.status = 'stopping';
            const timer = setTimeout(() => {
              killProcessTree(proc.child);
              resolve();
            }, 5000);
            proc.child.once('exit', () => {
              clearTimeout(timer);
              resolve();
            });
            try {
              if (!wasStarting && proc.child.stdin.writable) proc.child.stdin.write('exit\n');
              else killProcessTree(proc.child);
            } catch {
              killProcessTree(proc.child);
              clearTimeout(timer);
              resolve();
            }
          })
      )
    );
    this.procs.clear();
  }
}

export const processManager = new ProcessManager();
