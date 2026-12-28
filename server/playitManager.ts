import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { getPlayitDir } from './paths.ts';
import { downloadFileWithProgress, jobManager } from './jobs.ts';

export type PlayitRuntimeStatus = 'stopped' | 'starting' | 'running' | 'error';

export interface PlayitConfig {
  autoStartWithServer: boolean;
  promptDismissed: boolean;
  agentName: string;
  installedVersion: string;
  lastClaimUrl: string;
}

export interface PlayitTunnel {
  address: string;
  localTarget: string;
  proto: string;
}

export interface PlayitStatus {
  installed: boolean;
  linked: boolean;
  runtimeStatus: PlayitRuntimeStatus;
  pid: number | null;
  startedAt: number | null;
  version: string;
  installDir: string;
  secretPath: string;
  claimInProgress: boolean;
  claimCode: string;
  claimUrl: string;
  claimError: string;
  tunnels: PlayitTunnel[];
  publicAddresses: string[];
  lastError: string;
  config: PlayitConfig;
  logs: Array<{ ts: string; line: string; level: 'info' | 'warn' | 'error' }>;
}

const FALLBACK_VERSION = 'v2.1.1';

function killTree(child: ChildProcessWithoutNullStreams) {
  const pid = child.pid;
  if (process.platform === 'win32' && pid) {
    try {
      spawn('taskkill', ['/F', '/T', '/PID', String(pid)], { windowsHide: true, stdio: 'ignore' });
      return;
    } catch {}
  }
  try {
    child.kill('SIGTERM');
    setTimeout(() => {
      try {
        if (!child.killed) child.kill('SIGKILL');
      } catch {}
    }, 1000);
  } catch {}
}

class PlayitManager extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private status: PlayitRuntimeStatus = 'stopped';
  private startedAt: number | null = null;
  private lastError = '';
  private claimProc: ChildProcessWithoutNullStreams | null = null;
  private claimCode = '';
  private claimUrl = '';
  private claimError = '';
  private claimInProgress = false;
  private stdoutBuf = '';
  private stderrBuf = '';
  private logPollTimer: NodeJS.Timeout | null = null;
  private logReadPos = 0;
  private tunnels = new Map<string, PlayitTunnel>();
  private logs: Array<{ ts: string; line: string; level: 'info' | 'warn' | 'error' }> = [];

  private get dir() {
    return getPlayitDir();
  }
  private get cliExe() {
    return path.join(this.dir, process.platform === 'win32' ? 'playit.exe' : 'playit');
  }
  private get daemonExe() {
    return path.join(this.dir, process.platform === 'win32' ? 'playitd.exe' : 'playitd');
  }
  private get secretPath() {
    return path.join(this.dir, 'playit.toml');
  }
  private get logFilePath() {
    return path.join(this.dir, 'playitd.log');
  }
  private get configPath() {
    return path.join(this.dir, 'tshocker-playit.json');
  }

  readConfig(): PlayitConfig {
    try {
      if (fs.existsSync(this.configPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
        return {
          autoStartWithServer: parsed.autoStartWithServer !== false,
          promptDismissed: Boolean(parsed.promptDismissed),
          agentName: String(parsed.agentName || 'TShocker'),
          installedVersion: String(parsed.installedVersion || ''),
          lastClaimUrl: String(parsed.lastClaimUrl || ''),
        };
      }
    } catch {}
    return {
      autoStartWithServer: true,
      promptDismissed: false,
      agentName: 'TShocker',
      installedVersion: '',
      lastClaimUrl: '',
    };
  }

  updateConfig(patch: Partial<PlayitConfig>): PlayitConfig {
    const next = { ...this.readConfig(), ...patch };
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.configPath, JSON.stringify(next, null, 2), 'utf8');
    this.emitUpdate();
    return next;
  }

  isInstalled(): boolean {
    return fs.existsSync(this.daemonExe) && fs.existsSync(this.cliExe);
  }

  isLinked(): boolean {
    try {
      if (!fs.existsSync(this.secretPath)) return false;
      const content = fs.readFileSync(this.secretPath, 'utf8');
      return /secret_key\s*=\s*["'][A-Za-z0-9_-]{16,}["']/.test(content);
    } catch {
      return false;
    }
  }

  isRunning(): boolean {
    return Boolean(this.proc && (this.status === 'running' || this.status === 'starting'));
  }

  private pushLog(line: string, level: 'info' | 'warn' | 'error' = 'info') {
    const clean = line.trim();
    if (!clean) return;
    this.logs.push({ ts: new Date().toISOString(), line: clean, level });
    if (this.logs.length > 200) this.logs.splice(0, this.logs.length - 200);
    this.parseOutputLine(clean);
    this.emitUpdate();
  }

  private parseOutputLine(line: string) {
    if (/tunnel running|connected|authenticated|session ready|listening|registered/i.test(line)) {
      if (this.status === 'starting') this.status = 'running';
    }
    if (/invalid secret|unauthorized|failed to authenticate|unknown secret/i.test(line)) {
      this.lastError = line;
    }
    // Extract real public playit.gg tunnel addresses (e.g. abc.gl.ply.gg:12345 or abc.gl.at.ply.gg:12345)
    const addrMatches = line.match(/\b([a-z0-9-]+\.(?:[a-z0-9-]+\.)*(?:ply\.gg|joinmc\.link|playit\.gg)(?::\d{2,5})?)\b/gi);
    if (addrMatches) {
      for (const addr of addrMatches) {
        const lower = addr.toLowerCase();
        if (lower === 'playit.gg' || lower.startsWith('api.') || lower.startsWith('control.')) continue;
        if (line.includes('claim/') || line.includes('http://playit.gg') || line.includes('https://playit.gg')) continue;
        const localMatch = line.match(/(127\.0\.0\.1:\d+|localhost:\d+)/i);
        this.tunnels.set(lower, {
          address: addr,
          localTarget: localMatch ? localMatch[1] : '',
          proto: /\budp\b/i.test(line) ? 'udp' : 'tcp',
        });
      }
    }
  }

  getStatus(): PlayitStatus {
    const cfg = this.readConfig();
    const tunnels = Array.from(this.tunnels.values());
    return {
      installed: this.isInstalled(),
      linked: this.isLinked(),
      runtimeStatus: this.status,
      pid: this.proc?.pid ?? null,
      startedAt: this.startedAt,
      version: cfg.installedVersion,
      installDir: this.dir,
      secretPath: this.secretPath,
      claimInProgress: this.claimInProgress,
      claimCode: this.claimCode,
      claimUrl: this.claimUrl || cfg.lastClaimUrl,
      claimError: this.claimError,
      tunnels,
      publicAddresses: tunnels.map((t) => t.address),
      lastError: this.lastError,
      config: cfg,
      logs: this.logs.slice(-120),
    };
  }

  private emitUpdate() {
    this.emit('update', this.getStatus());
  }

  async installAgent(): Promise<{ jobId: string }> {
    if (process.platform !== 'win32') {
      throw new Error('Automatic playit.gg download currently targets Windows x64.');
    }
    const job = jobManager.create('playit-install', 'Install playit.gg agent', { tool: 'playit' });

    (async () => {
      try {
        job.update({ phase: 'Checking latest playit-agent release...', percent: 5 });
        let tag = FALLBACK_VERSION;
        let cliUrl = `https://github.com/playit-cloud/playit-agent/releases/download/${FALLBACK_VERSION}/playit-windows-x86_64-signed.exe`;
        let daemonUrl = `https://github.com/playit-cloud/playit-agent/releases/download/${FALLBACK_VERSION}/playitd-windows-x86_64-signed.exe`;

        try {
          const resp = await fetch('https://api.github.com/repos/playit-cloud/playit-agent/releases/latest', {
            headers: { 'User-Agent': 'TShocker-Desktop' },
            signal: job.signal,
          });
          if (resp.ok) {
            const json: any = await resp.json();
            if (json.tag_name) tag = String(json.tag_name);
            const assets: any[] = Array.isArray(json.assets) ? json.assets : [];
            const foundCli = assets.find((a) => /^playit-windows-x86_64-signed\.exe$/i.test(a.name))
              || assets.find((a) => /^playit-windows-x86_64\.exe$/i.test(a.name));
            const foundDaemon = assets.find((a) => /^playitd-windows-x86_64-signed\.exe$/i.test(a.name))
              || assets.find((a) => /^playitd-windows-x86_64\.exe$/i.test(a.name));
            if (foundCli?.browser_download_url) cliUrl = foundCli.browser_download_url;
            if (foundDaemon?.browser_download_url) daemonUrl = foundDaemon.browser_download_url;
          }
        } catch {}

        // Stop running daemon so files can be overwritten cleanly
        if (this.isRunning()) {
          job.update({ phase: 'Stopping running playitd...', percent: 10 });
          await this.stop();
        }

        fs.mkdirSync(this.dir, { recursive: true });
        job.update({ phase: `Downloading playit.exe (${tag})...`, percent: 15 });
        await downloadFileWithProgress(cliUrl, this.cliExe, {
          signal: job.signal,
          onProgress: (p) => {
            job.update({
              phase: `Downloading playit.exe (${tag})...`,
              percent: 15 + p.percent * 0.4,
              bytesDone: p.bytesDone,
              bytesTotal: p.bytesTotal,
              speedBps: p.speedBps,
              etaSeconds: p.etaSeconds,
            });
          },
        });

        job.update({ phase: `Downloading playitd.exe (${tag})...`, percent: 55 });
        await downloadFileWithProgress(daemonUrl, this.daemonExe, {
          signal: job.signal,
          onProgress: (p) => {
            job.update({
              phase: `Downloading playitd.exe (${tag})...`,
              percent: 55 + p.percent * 0.42,
              bytesDone: p.bytesDone,
              bytesTotal: p.bytesTotal,
              speedBps: p.speedBps,
              etaSeconds: p.etaSeconds,
            });
          },
        });

        this.updateConfig({ installedVersion: tag });
        this.pushLog(`Installed playit.gg agent ${tag}.`);
        job.done(`Installed playit.gg agent ${tag}`);
      } catch (err) {
        job.fail(err);
      }
    })();

    return { jobId: job.id };
  }

  startClaimFlow(agentName = 'TShocker'): { ok: boolean; claimCode?: string; claimUrl?: string; error?: string } {
    if (!this.isInstalled()) {
      return { ok: false, error: 'Install the playit.gg agent first.' };
    }
    this.cancelClaimFlow();
    this.claimError = '';

    const cleanName = agentName.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'TShocker';
    const gen = spawnSync(this.cliExe, ['claim', 'generate'], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 15000,
    });
    const code = (gen.stdout || '').trim().split(/\r?\n/).pop()?.trim() || '';
    if (gen.status !== 0 || !/^[a-zA-Z0-9_-]{6,32}$/.test(code)) {
      const err = (gen.stderr || gen.stdout || 'Failed to generate playit.gg claim code.').trim();
      this.claimError = err;
      this.emitUpdate();
      return { ok: false, error: err };
    }

    const urlRes = spawnSync(this.cliExe, ['claim', 'url', code, '--name', cleanName], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 15000,
    });
    const urlMatch = `${urlRes.stdout || ''}\n${urlRes.stderr || ''}`.match(/https:\/\/playit\.gg\/claim\/[^\s"'<>]+/i);
    const url = urlMatch ? urlMatch[0] : `https://playit.gg/claim/${code}`;

    this.claimCode = code;
    this.claimUrl = url;
    this.claimInProgress = true;
    this.updateConfig({ agentName: cleanName, lastClaimUrl: url });
    this.pushLog(`Generated claim URL for agent "${cleanName}". Waiting for login & approval in browser...`);

    const ex = spawn(this.cliExe, ['claim', 'exchange', code, '--wait', '240'], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.claimProc = ex;
    let out = '';
    let errOut = '';
    ex.stdout.on('data', (d: Buffer) => { out += d.toString('utf8'); });
    ex.stderr.on('data', (d: Buffer) => { errOut += d.toString('utf8'); });

    ex.on('exit', (exitCode) => {
      this.claimProc = null;
      this.claimInProgress = false;
      const combined = `${out}\n${errOut}`.trim();
      if (exitCode === 0) {
        const keyLine = out
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => /^[A-Za-z0-9_-]{32,}$/.test(l))
          .pop();
        if (keyLine) {
          this.saveSecretKey(keyLine);
          this.claimCode = '';
          this.claimUrl = '';
          this.updateConfig({ lastClaimUrl: '' });
          this.pushLog('playit.gg account linked! Agent secret saved.');
          this.emitUpdate();
          return;
        }
      }
      if (exitCode !== null && exitCode !== 0) {
        this.claimError = combined || 'Claim timed out or was cancelled.';
        this.pushLog(`Claim did not complete: ${this.claimError}`, 'warn');
      }
      this.emitUpdate();
    });

    this.emitUpdate();
    return { ok: true, claimCode: code, claimUrl: url };
  }

  cancelClaimFlow() {
    if (this.claimProc) {
      try { killTree(this.claimProc); } catch {}
      this.claimProc = null;
    }
    this.claimInProgress = false;
    this.emitUpdate();
  }

  saveSecretKey(rawKey: string): { ok: boolean; error?: string } {
    const key = rawKey.trim().replace(/^secret_key\s*=\s*/i, '').replace(/^["']|["']$/g, '').trim();
    if (!/^[A-Za-z0-9_-]{16,256}$/.test(key)) {
      return { ok: false, error: 'Invalid playit.gg secret key format.' };
    }
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.secretPath, `secret_key = "${key}"\n`, 'utf8');
    this.lastError = '';
    this.claimError = '';
    this.emitUpdate();
    return { ok: true };
  }

  async unlink() {
    this.cancelClaimFlow();
    await this.stop();
    try {
      if (fs.existsSync(this.secretPath)) fs.unlinkSync(this.secretPath);
    } catch {}
    this.tunnels.clear();
    this.claimCode = '';
    this.claimUrl = '';
    this.updateConfig({ lastClaimUrl: '' });
    this.pushLog('Unlinked playit.gg agent secret.');
    this.emitUpdate();
  }

  start(): { ok: boolean; error?: string; pid?: number } {
    if (!this.isInstalled()) {
      return { ok: false, error: 'playit.gg agent is not installed yet.' };
    }
    if (!this.isLinked()) {
      return { ok: false, error: 'Link your playit.gg account (claim or paste secret key) first.' };
    }
    if (this.isRunning()) {
      return { ok: true, pid: this.proc?.pid };
    }

    this.lastError = '';
    this.tunnels.clear();
    this.status = 'starting';
    this.startedAt = Date.now();
    this.logReadPos = 0;

    try {
      fs.writeFileSync(this.logFilePath, '', 'utf8');
    } catch {}

    const child = spawn(
      this.daemonExe,
      ['--secret-path', this.secretPath, '--ipc', 'socket', '--log-path', this.logFilePath],
      {
        cwd: this.dir,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      }
    );

    this.proc = child;
    this.pushLog(`Starting playitd daemon (PID ${child.pid ?? '?'})...`);

    const readChunk = (chunk: Buffer, isErr: boolean) => {
      const key = isErr ? 'stderrBuf' : 'stdoutBuf';
      this[key] += chunk.toString('utf8');
      const lines = this[key].split(/\r?\n/);
      this[key] = lines.pop() ?? '';
      for (const l of lines) {
        if (l.trim()) this.pushLog(l, isErr ? 'warn' : 'info');
      }
    };

    child.stdout.on('data', (c: Buffer) => readChunk(c, false));
    child.stderr.on('data', (c: Buffer) => readChunk(c, true));

    // Tail playitd.log because playitd writes tunnel status & addresses to its log file
    this.logPollTimer = setInterval(() => {
      try {
        if (!fs.existsSync(this.logFilePath)) return;
        const st = fs.statSync(this.logFilePath);
        if (st.size <= this.logReadPos) return;
        const len = Math.min(65536, st.size - this.logReadPos);
        const buf = Buffer.alloc(len);
        const fd = fs.openSync(this.logFilePath, 'r');
        fs.readSync(fd, buf, 0, len, this.logReadPos);
        fs.closeSync(fd);
        this.logReadPos += len;
        const lines = buf.toString('utf8').split(/\r?\n/);
        for (const l of lines) {
          if (l.trim()) {
            const lvl = /\berror\b/i.test(l) ? 'error' : /\bwarn\b/i.test(l) ? 'warn' : 'info';
            this.pushLog(l, lvl);
          }
        }
      } catch {}
    }, 1000);

    // Promote to running once alive for 1.5s without crashing
    setTimeout(() => {
      if (this.proc === child && this.status === 'starting') {
        this.status = 'running';
        this.emitUpdate();
      }
    }, 1500);

    child.on('error', (err) => {
      this.cleanupTimers();
      this.proc = null;
      this.status = 'error';
      this.lastError = err.message;
      this.startedAt = null;
      this.pushLog(`playitd failed to start: ${err.message}`, 'error');
    });

    child.on('exit', (code, signal) => {
      this.cleanupTimers();
      const wasErr = code !== null && code !== 0 && this.status !== 'stopped';
      this.proc = null;
      this.status = wasErr ? 'error' : 'stopped';
      this.startedAt = null;
      if (wasErr) this.lastError = `playitd exited with code ${code}`;
      this.pushLog(`playitd stopped (code ${code ?? 'null'}, signal ${signal ?? 'none'}).`, wasErr ? 'error' : 'info');
    });

    this.emitUpdate();
    return { ok: true, pid: child.pid };
  }

  private cleanupTimers() {
    if (this.logPollTimer) {
      clearInterval(this.logPollTimer);
      this.logPollTimer = null;
    }
  }

  async stop(): Promise<void> {
    this.cleanupTimers();
    const child = this.proc;
    if (!child) {
      this.status = 'stopped';
      this.startedAt = null;
      this.emitUpdate();
      return;
    }
    this.status = 'stopped';
    this.proc = null;
    this.startedAt = null;
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(t);
        resolve();
      };
      const t = setTimeout(finish, 2500);
      child.once('exit', finish);
      killTree(child);
    });
    this.emitUpdate();
  }

  async restart(): Promise<{ ok: boolean; error?: string; pid?: number }> {
    await this.stop();
    return this.start();
  }
}

export const playitManager = new PlayitManager();

// Ensure playitd daemon never lingers if the backend shuts down
const cleanupPlayit = () => {
  void playitManager.stop();
};
process.once('SIGTERM', cleanupPlayit);
process.once('SIGINT', cleanupPlayit);
