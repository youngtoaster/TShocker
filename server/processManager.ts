import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type { ServerInstance } from './store.ts';
import { getDotnetDir, getEngineDir, getServerDir } from './paths.ts';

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

interface ManagedProcess {
  serverId: string;
  engine: ServerEngine;
  child: ChildProcessWithoutNullStreams;
  status: RuntimeStatus;
  startedAt: number;
  pid: number | undefined;
  stdoutBuf: string;
  stderrBuf: string;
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

  listRunningIds(): string[] {
    return Array.from(this.procs.values())
      .filter((p) => p.status === 'running' || p.status === 'starting')
      .map((p) => p.serverId);
  }

  findDotnetExecutable(): string | null {
    const portableExe = path.join(getDotnetDir(), process.platform === 'win32' ? 'dotnet.exe' : 'dotnet');
    if (fs.existsSync(portableExe)) return portableExe;

    const tmlDotnet = path.join(
      getEngineDir('tmodloader'),
      'dotnet',
      process.platform === 'win32' ? 'dotnet.exe' : 'dotnet'
    );
    if (fs.existsSync(tmlDotnet)) return tmlDotnet;

    const winDefault = 'C:\\Program Files\\dotnet\\dotnet.exe';
    if (process.platform === 'win32' && fs.existsSync(winDefault)) return winDefault;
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
      const dotnet = this.findDotnetExecutable() || 'dotnet';
      if (fs.existsSync(dll)) return { cmd: dotnet, args: [dll], cwd: dir };
      return null;
    }

    const dir = getEngineDir('tmodloader');
    const dll = path.join(dir, 'tModLoader.dll');
    if (!fs.existsSync(dll)) return null;
    const bundledDotnet = path.join(dir, 'dotnet', process.platform === 'win32' ? 'dotnet.exe' : 'dotnet');
    const dotnet = fs.existsSync(bundledDotnet) ? bundledDotnet : this.findDotnetExecutable() || 'dotnet';
    return { cmd: dotnet, args: [dll, '-server'], cwd: dir };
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
    const worldFile = path.join(serverDir, 'worlds', `${server.world.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.wld`);
    const worldPath = path.join(serverDir, 'worlds');
    const modPath = path.join(serverDir, 'Mods');
    const tmlCfg = [
      `world=${worldFile}`,
      `autocreate=${server.install.autoCreate || 2}`,
      `worldname=${server.world.name}`,
      `difficulty=${server.install.difficulty}`,
      `maxplayers=${server.settings.MaxSlots || 8}`,
      `port=${server.settings.ServerPort || 7777}`,
      `password=${server.settings.ServerPassword || ''}`,
      `motd=${server.motd[0]?.replace(/\[c\/[0-9a-fA-F]{6}:([^\]]*)\]/g, '$1') || server.name}`,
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

    const worldFile = path.join(serverDir, 'worlds', `${server.world.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.wld`);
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
    }

    const dotnetRoot = getDotnetDir();
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (fs.existsSync(path.join(dotnetRoot, process.platform === 'win32' ? 'dotnet.exe' : 'dotnet'))) {
      env.DOTNET_ROOT = dotnetRoot;
      env.PATH = `${dotnetRoot}${path.delimiter}${env.PATH || ''}`;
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

    const proc: ManagedProcess = {
      serverId: server.id,
      engine,
      child,
      status: 'starting',
      startedAt: Date.now(),
      pid: child.pid,
      stdoutBuf: '',
      stderrBuf: '',
    };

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
        // Detect ready state
        if (
          /listening on port/i.test(line) ||
          /server started/i.test(line) ||
          /tshock.*initialized/i.test(line) ||
          /type 'help' for a list of commands/i.test(line)
        ) {
          if (proc.status === 'starting') {
            proc.status = 'running';
            server.status = 'running';
            this.emit('status', { serverId: server.id, status: 'running', pid: child.pid, engine });
          }
        }
        // Detect fatal crash / console hang (e.g. tModLoader ReadKey crash after mod error)
        if (
          /main engine crash/i.test(line) ||
          /press any key to exit/i.test(line) ||
          /cannot read keys when either application/i.test(line) ||
          /fatal error/i.test(line)
        ) {
          if (proc.status !== 'stopping' && proc.status !== 'crashed') {
            proc.status = 'crashed';
            server.status = 'stopped';
            this.emit('status', { serverId: server.id, status: 'crashed', pid: child.pid, engine });
            // Ensure hung headless process exits cleanly instead of occupying memory
            setTimeout(() => {
              try {
                if (!child.killed) child.kill();
              } catch {}
            }, 800);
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
      proc.status = 'crashed';
      this.lastStatus.set(server.id, 'crashed');
      server.status = 'stopped';
      server.players = [];
      server.addLog('error', 'Process', `Failed to start server process: ${err.message}`);
      this.procs.delete(server.id);
      this.emit('players', { serverId: server.id, players: [] });
      this.emit('status', { serverId: server.id, status: 'crashed', pid: null, engine });
    });

    child.on('exit', (code, signal) => {
      const wasStopping = proc.status === 'stopping';
      const wasCrashed = proc.status === 'crashed';
      const nextStatus: RuntimeStatus = wasCrashed ? 'crashed' : wasStopping || code === 0 ? 'stopped' : 'crashed';
      this.lastStatus.set(server.id, nextStatus);
      server.status = 'stopped';
      server.players = [];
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

  async waitForPortReady(serverId: string, port: number, timeoutMs = 90000): Promise<{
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
      const open = await checkTcpPortOpen(port, '127.0.0.1', 600);
      if (open) {
        proc.status = 'running';
        this.emit('status', { serverId, status: 'running', pid: proc.pid ?? null, engine: proc.engine });
        return { ready: true, status: 'running' };
      }
      await new Promise((r) => setTimeout(r, 900));
    }
    return { ready: false, status: this.getStatus(serverId).runtimeStatus, error: `Timed out waiting for port ${port} to open.` };
  }

  sendCommand(server: ServerInstance, cmd: string): boolean {
    const proc = this.procs.get(server.id);
    if (!proc || !proc.child.stdin.writable) return false;
    const clean = cmd.trim();
    if (!clean) return false;
    server.addLog('cmd', 'Console', clean);
    proc.child.stdin.write(`${clean}\n`);
    this.emit('log', { serverId: server.id, level: 'cmd', line: clean, ts: new Date().toISOString() });
    return true;
  }

  async stop(server: ServerInstance, timeoutMs = 15000): Promise<void> {
    const proc = this.procs.get(server.id);
    if (!proc) {
      server.status = 'stopped';
      return;
    }

    proc.status = 'stopping';
    this.emit('status', { serverId: server.id, status: 'stopping', pid: proc.pid ?? null, engine: proc.engine });

    await new Promise<void>((resolve) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resolve();
      };

      const timer = setTimeout(() => {
        try {
          proc.child.kill('SIGTERM');
          setTimeout(() => {
            try {
              if (!proc.child.killed) proc.child.kill('SIGKILL');
            } catch {}
            done();
          }, 2500);
        } catch {
          done();
        }
      }, timeoutMs);

      proc.child.once('exit', done);

      try {
        if (proc.child.stdin.writable) {
          proc.child.stdin.write('save\nexit\n');
        } else {
          proc.child.kill('SIGTERM');
        }
      } catch {
        done();
      }
    });
  }

  async stopAll(): Promise<void> {
    const list = Array.from(this.procs.values());
    await Promise.all(
      list.map(
        (proc) =>
          new Promise<void>((resolve) => {
            proc.status = 'stopping';
            const timer = setTimeout(() => {
              try {
                proc.child.kill();
              } catch {}
              resolve();
            }, 8000);
            proc.child.once('exit', () => {
              clearTimeout(timer);
              resolve();
            });
            try {
              if (proc.child.stdin.writable) proc.child.stdin.write('save\nexit\n');
              else proc.child.kill();
            } catch {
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
