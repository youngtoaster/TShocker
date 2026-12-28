import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import unzipper from 'unzipper';

export type JobKind =
  | 'server-install'
  | 'server-update'
  | 'dotnet-install'
  | 'modpack-install'
  | 'modpack-update'
  | 'steamcmd-install'
  | 'app-update'
  | 'backup'
  | 'server-start'
  | 'server-stop'
  | 'playit-install';

export type JobStatus = 'running' | 'done' | 'error' | 'cancelled';

export interface JobState {
  id: string;
  kind: JobKind;
  title: string;
  phase: string;
  percent: number;
  bytesDone: number;
  bytesTotal: number;
  speedBps: number;
  etaSeconds: number | null;
  currentItem: string;
  status: JobStatus;
  error: string | null;
  meta: Record<string, any>;
  logs: Array<{ ts: string; msg: string }>;
  startedAt: string;
  finishedAt: string | null;
}

interface InternalJob {
  state: JobState;
  abort: AbortController;
}

class JobManager extends EventEmitter {
  private jobs = new Map<string, InternalJob>();

  create(kind: JobKind, title: string, meta: Record<string, any> = {}): {
    id: string;
    signal: AbortSignal;
    update: (patch: Partial<JobState>) => void;
    log: (msg: string) => void;
    done: (phase?: string, metaPatch?: Record<string, any>) => void;
    fail: (err: unknown) => void;
    isCancelled: () => boolean;
  } {
    const id = crypto.randomUUID();
    const abort = new AbortController();
    const state: JobState = {
      id,
      kind,
      title,
      phase: 'Starting...',
      percent: 0,
      bytesDone: 0,
      bytesTotal: 0,
      speedBps: 0,
      etaSeconds: null,
      currentItem: '',
      status: 'running',
      error: null,
      meta,
      logs: [{ ts: new Date().toISOString(), msg: `Started: ${title}` }],
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };

    this.jobs.set(id, { state, abort });
    this.pruneOld();
    this.emit('update', this.snapshot());

    const update = (patch: Partial<JobState>) => {
      if (state.status !== 'running') return;
      Object.assign(state, patch);
      if (typeof state.percent === 'number') {
        state.percent = Math.max(0, Math.min(100, Math.round(state.percent * 10) / 10));
      }
      this.emit('update', this.snapshot());
    };

    const log = (msg: string) => {
      state.logs.push({ ts: new Date().toISOString(), msg });
      if (state.logs.length > 150) state.logs.splice(0, state.logs.length - 150);
      this.emit('update', this.snapshot());
    };

    const done = (phase = 'Complete', metaPatch?: Record<string, any>) => {
      if (state.status !== 'running') return;
      state.status = 'done';
      state.phase = phase;
      state.percent = 100;
      state.speedBps = 0;
      state.etaSeconds = 0;
      state.finishedAt = new Date().toISOString();
      if (metaPatch) state.meta = { ...state.meta, ...metaPatch };
      log(phase);
      this.emit('update', this.snapshot());
    };

    const fail = (err: unknown) => {
      if (state.status === 'cancelled') return;
      const message = err instanceof Error ? err.message : String(err || 'Operation failed');
      if (abort.signal.aborted || message.toLowerCase().includes('abort')) {
        state.status = 'cancelled';
        state.phase = 'Cancelled';
        state.speedBps = 0;
        state.etaSeconds = null;
        state.finishedAt = new Date().toISOString();
        log('Cancelled by user.');
      } else {
        state.status = 'error';
        state.phase = 'Failed';
        state.error = message;
        state.speedBps = 0;
        state.etaSeconds = null;
        state.finishedAt = new Date().toISOString();
        log(`Error: ${message}`);
      }
      this.emit('update', this.snapshot());
    };

    return {
      id,
      signal: abort.signal,
      update,
      log,
      done,
      fail,
      isCancelled: () => abort.signal.aborted,
    };
  }

  cancel(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job || job.state.status !== 'running') return false;
    job.state.status = 'cancelled';
    job.state.phase = 'Cancelled';
    job.state.speedBps = 0;
    job.state.etaSeconds = null;
    job.state.finishedAt = new Date().toISOString();
    job.state.logs.push({ ts: new Date().toISOString(), msg: 'Cancelled by user.' });
    job.abort.abort();
    this.emit('update', this.snapshot());
    return true;
  }

  clearFinished() {
    for (const [id, job] of this.jobs.entries()) {
      if (job.state.status !== 'running') this.jobs.delete(id);
    }
    this.emit('update', this.snapshot());
  }

  get(id: string): JobState | null {
    return this.jobs.get(id)?.state ?? null;
  }

  snapshot(): JobState[] {
    return Array.from(this.jobs.values())
      .map((j) => ({ ...j.state, logs: j.state.logs.slice(-40) }))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  private pruneOld() {
    const entries = Array.from(this.jobs.entries());
    if (entries.length <= 25) return;
    entries
      .filter(([, j]) => j.state.status !== 'running')
      .sort((a, b) => a[1].state.startedAt.localeCompare(b[1].state.startedAt))
      .slice(0, Math.max(0, entries.length - 25))
      .forEach(([id]) => this.jobs.delete(id));
  }
}

export const jobManager = new JobManager();

export interface DownloadProgress {
  bytesDone: number;
  bytesTotal: number;
  percent: number;
  speedBps: number;
  etaSeconds: number | null;
}

export async function downloadFileWithProgress(
  url: string,
  destPath: string,
  opts: {
    signal?: AbortSignal;
    onProgress?: (p: DownloadProgress) => void;
    headers?: Record<string, string>;
  } = {}
): Promise<number> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmpPath = `${destPath}.part`;
  if (fs.existsSync(tmpPath)) {
    try { fs.unlinkSync(tmpPath); } catch {}
  }

  const res = await fetch(url, {
    redirect: 'follow',
    signal: opts.signal,
    headers: {
      'User-Agent': 'TShocker-Desktop/7.0.0',
      ...(opts.headers || {}),
    },
  });

  if (!res.ok || !res.body) {
    throw new Error(`Download failed (HTTP ${res.status} ${res.statusText}) from ${url}`);
  }

  const bytesTotal = Number.parseInt(res.headers.get('content-length') || '0', 10) || 0;
  let bytesDone = 0;
  const startedAt = Date.now();
  let lastEmit = 0;

  const out = fs.createWriteStream(tmpPath);
  const reader = res.body.getReader();

  try {
    while (true) {
      if (opts.signal?.aborted) {
        throw new Error('Download aborted');
      }
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        bytesDone += value.byteLength;
        if (!out.write(Buffer.from(value))) {
          await new Promise<void>((resolve) => out.once('drain', resolve));
        }
        const now = Date.now();
        if (now - lastEmit >= 120) {
          lastEmit = now;
          const elapsed = Math.max(0.05, (now - startedAt) / 1000);
          const speedBps = bytesDone / elapsed;
          const percent = bytesTotal > 0 ? Math.min(100, (bytesDone / bytesTotal) * 100) : 0;
          const etaSeconds = bytesTotal > 0 && speedBps > 0 ? Math.max(0, (bytesTotal - bytesDone) / speedBps) : null;
          opts.onProgress?.({ bytesDone, bytesTotal, percent, speedBps, etaSeconds });
        }
      }
    }
    await new Promise<void>((resolve, reject) => {
      out.end((err?: Error | null) => (err ? reject(err) : resolve()));
    });

    const elapsed = Math.max(0.05, (Date.now() - startedAt) / 1000);
    opts.onProgress?.({
      bytesDone,
      bytesTotal: bytesTotal || bytesDone,
      percent: 100,
      speedBps: bytesDone / elapsed,
      etaSeconds: 0,
    });

    if (fs.existsSync(destPath)) {
      try { fs.unlinkSync(destPath); } catch {}
    }
    fs.renameSync(tmpPath, destPath);
    return bytesDone;
  } catch (err) {
    try { out.destroy(); } catch {}
    if (fs.existsSync(tmpPath)) {
      try { fs.unlinkSync(tmpPath); } catch {}
    }
    throw err;
  }
}

export async function extractZipWithProgress(
  zipPath: string,
  destDir: string,
  opts: {
    signal?: AbortSignal;
    skipPaths?: string[];
    onProgress?: (info: { done: number; total: number; percent: number; current: string }) => void;
  } = {}
): Promise<number> {
  fs.mkdirSync(destDir, { recursive: true });
  const normalizedDest = path.resolve(destDir);
  const directory = await unzipper.Open.file(zipPath);
  const files = directory.files;
  const total = files.length || 1;
  let done = 0;
  let lastEmit = 0;

  const shouldSkip = (relPath: string) => {
    if (!opts.skipPaths || opts.skipPaths.length === 0) return false;
    const norm = relPath.replace(/\\/g, '/').toLowerCase();
    return opts.skipPaths.some((skip) => {
      const s = skip.replace(/\\/g, '/').toLowerCase();
      return norm === s || norm.startsWith(`${s}/`);
    });
  };

  for (const entry of files) {
    if (opts.signal?.aborted) throw new Error('Extraction aborted');

    const rawPath = entry.path.replace(/\\/g, '/');
    const safeTarget = path.resolve(normalizedDest, rawPath);
    // Prevent Zip Slip traversal
    if (!safeTarget.startsWith(normalizedDest + path.sep) && safeTarget !== normalizedDest) {
      done += 1;
      continue;
    }

    if (shouldSkip(rawPath)) {
      done += 1;
      continue;
    }

    if (entry.type === 'Directory') {
      fs.mkdirSync(safeTarget, { recursive: true });
    } else {
      fs.mkdirSync(path.dirname(safeTarget), { recursive: true });
      await new Promise<void>((resolve, reject) => {
        const rs = entry.stream();
        const ws = fs.createWriteStream(safeTarget);
        rs.on('error', reject);
        ws.on('error', reject);
        ws.on('finish', resolve);
        rs.pipe(ws);
      });
    }

    done += 1;
    const now = Date.now();
    if (now - lastEmit >= 80 || done === total) {
      lastEmit = now;
      opts.onProgress?.({
        done,
        total,
        percent: Math.round((done / total) * 100),
        current: rawPath,
      });
    }
  }

  return done;
}
