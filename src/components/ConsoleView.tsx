import { studioStream } from '../lib/studioStream';
import React, { useEffect, useRef, useState } from 'react';
import { Send, Trash2, Terminal, Download, Search, Pause, Play, Link2, Loader2 } from 'lucide-react';
import type { JobState, ServerDetail } from '../types';
import { apiFetch, downloadTextFile } from '../lib/api';

interface ConsoleViewProps {
  server: ServerDetail;
  jobs: JobState[];
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const TSHOCK_QUICK_COMMANDS = [
  '/help',
  '/worldinfo',
  '/who',
  '/save',
  '/backup',
  '/time day',
  '/time night',
  '/bloodmoon',
  '/meteor',
  '/butcher',
  '/group list',
  '/ban list',
  '/warp list',
  '/region list',
];

const TML_QUICK_COMMANDS = [
  'playing',
  'worldinfo',
  'save',
  'heal',
  'dawn',
  'noon',
  'dusk',
  'midnight',
  'bloodmoon',
  'eclipse',
  'rain',
  'meteor',
  'butcher',
  'settle',
  'help',
];

export default function ConsoleView({ server, jobs, onRefresh, onNotify }: ConsoleViewProps) {
  const [command, setCommand] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [broadcast, setBroadcast] = useState('');
  const [search, setSearch] = useState('');
  const [levelFilter, setLevelFilter] = useState<'all' | 'info' | 'warn' | 'error' | 'cmd'>('all');
  const [autoScroll, setAutoScroll] = useState(true);
  const [running, setRunning] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (autoScroll) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [server.logs.length, autoScroll]);

  // Real-time SSE stream from headless dedicated server (throttled to avoid flooding UI)
  useEffect(() => {
    if (server.mode === 'remote') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        onRefresh();
      }, 400);
    };
    const es = studioStream(`/api/servers/${server.id}/logs/stream`);
    es.addEventListener('log', scheduleRefresh);
    es.addEventListener('status', scheduleRefresh);
    return () => {
      if (timer) clearTimeout(timer);
      es.close();
    };
  }, [server.id, server.mode]);

  const execute = async (cmdText: string) => {
    const trimmed = cmdText.trim();
    if (!trimmed) return;
    setRunning(true);
    setHistory((prev) => [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 40));
    setHistoryIdx(-1);
    try {
      await apiFetch(`/api/servers/${server.id}/command`, {
        method: 'POST',
        body: JSON.stringify({ cmd: trimmed, sender: 'Console' }),
      });
      setCommand('');
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setRunning(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' && history.length > 0) {
      e.preventDefault();
      const next = Math.min(history.length - 1, historyIdx + 1);
      setHistoryIdx(next);
      setCommand(history[next]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = historyIdx - 1;
      setHistoryIdx(next);
      setCommand(next >= 0 ? history[next] : '');
    }
  };

  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!broadcast.trim()) return;
    try {
      await apiFetch(`/api/servers/${server.id}/broadcast`, {
        method: 'POST',
        body: JSON.stringify({ message: broadcast.trim(), sender: 'Admin' }),
      });
      setBroadcast('');
      onNotify('Broadcast delivered.');
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleClear = async () => {
    try {
      await apiFetch(`/api/servers/${server.id}/logs/clear`, { method: 'POST' });
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleDownloadLog = () => {
    const text = server.logs
      .map((l) => `[${new Date(l.timestamp).toISOString()}] [${l.level.toUpperCase()}] [${l.source}] ${l.message}`)
      .join('\n');
    downloadTextFile(`${server.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-console.log`, text);
    onNotify('Downloaded console log.');
  };

  const q = search.trim().toLowerCase();
  const filteredLogs = server.logs.filter((l) => {
    if (levelFilter !== 'all' && l.level !== levelFilter) return false;
    if (q && !l.message.toLowerCase().includes(q) && !l.source.toLowerCase().includes(q)) return false;
    return true;
  });

  const quickCommands = server.engine === 'tmodloader' ? TML_QUICK_COMMANDS : TSHOCK_QUICK_COMMANDS;

  const levelColor = (lvl: string) => {
    if (lvl === 'cmd') return 'text-emerald-400';
    if (lvl === 'warn') return 'text-amber-400';
    if (lvl === 'error') return 'text-rose-400';
    return 'text-slate-300';
  };

  const activePowerJob = jobs.find(
    (j) =>
      (j.kind === 'server-start' || j.kind === 'server-stop') &&
      j.status === 'running' &&
      j.meta?.serverId === server.id
  );
  const showPowerBar =
    Boolean(activePowerJob) || server.runtimeStatus === 'starting' || server.runtimeStatus === 'stopping';
  const isStopping = activePowerJob?.kind === 'server-stop' || server.runtimeStatus === 'stopping';

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 pb-5 border-b border-[#d6d0c4] dark:border-white/10">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#151b17] dark:text-[#e8edf3]">
            Live console
          </h1>
          <p className="mt-1 text-sm text-[#586058] dark:text-[#8b98a9] flex flex-wrap items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${server.status === 'running' ? 'bg-emerald-500' : 'bg-slate-400'}`} />
            <span>
              {server.engine === 'vanilla' ? 'Official Terraria' : server.engine === 'tmodloader' ? 'tModLoader' : 'TShock'} ·{' '}
              {server.status === 'running' ? 'Streaming live headless output' : 'Server stopped (command simulator ready)'}
            </span>
            {server.mode === 'remote' && (
              <span className="inline-flex items-center gap-1 font-mono text-xs text-sky-600 dark:text-sky-400">
                <Link2 className="w-3 h-3" /> {server.remoteUrl}
              </span>
            )}
            <span className="font-mono text-xs text-[#586058] dark:text-[#6f7e91]">
              {server.mode === 'remote' ? '· Remote sync' : '· Real-time stream'}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#586058] dark:text-[#8b98a9] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter logs"
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] w-40"
            />
          </div>
          <div className="flex items-center gap-0.5 p-1 rounded-lg bg-[#eae6dd] dark:bg-[#131922] border border-[#d6d0c4] dark:border-white/10">
            {(['all', 'info', 'cmd', 'warn', 'error'] as const).map((lvl) => (
              <button
                key={lvl}
                onClick={() => setLevelFilter(lvl)}
                className={`px-2 py-1 text-xs font-medium capitalize rounded-md cursor-pointer ${
                  levelFilter === lvl
                    ? 'bg-[#fbfaf7] dark:bg-[#1e2736] text-[#151b17] dark:text-white'
                    : 'text-[#586058] dark:text-[#8b98a9]'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>
          <button
            onClick={() => setAutoScroll((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] cursor-pointer"
            title="Toggle auto-scroll"
          >
            {autoScroll ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {autoScroll ? 'Pause scroll' : 'Resume'}
          </button>
          <button
            onClick={handleDownloadLog}
            className="p-2 rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] cursor-pointer"
            title="Download log"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleClear}
            className="p-2 rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] hover:text-rose-500 cursor-pointer"
            title="Clear console"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {showPowerBar && (
        <div className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] px-4 py-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-2 font-medium text-[#151b17] dark:text-[#e8edf3] min-w-0">
              <Loader2 className={`w-3.5 h-3.5 animate-spin shrink-0 ${isStopping ? 'text-amber-500' : 'text-emerald-500'}`} />
              <span className="truncate">
                {activePowerJob ? activePowerJob.phase : isStopping ? 'Saving world & shutting down...' : 'Starting server...'}
              </span>
            </span>
            <div className="flex items-center gap-3 shrink-0">
              <span className="font-mono text-[11px] text-[#586058] dark:text-[#8b98a9] tabular-nums">
                {Math.round(activePowerJob ? activePowerJob.percent : isStopping ? 35 : 15)}%
              </span>
              <button
                type="button"
                onClick={() =>
                  apiFetch(`/api/servers/${server.id}/power`, {
                    method: 'POST',
                    body: JSON.stringify({ action: 'force-stop' }),
                  }).catch((err: any) => onNotify(err.message, 'error'))
                }
                className="px-2 py-0.5 rounded border border-rose-500/40 bg-rose-500/12 hover:bg-rose-500/25 text-[11px] font-medium text-rose-700 dark:text-rose-300 cursor-pointer"
              >
                Force stop
              </button>
            </div>
          </div>
          <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
            <div
              className={`h-full rounded-full transition-[width] duration-200 ${
                isStopping ? 'bg-amber-500' : 'bg-emerald-500'
              }`}
              style={{ width: `${Math.max(4, Math.min(100, activePowerJob ? activePowerJob.percent : isStopping ? 35 : 15))}%` }}
            />
          </div>
        </div>
      )}

      {/* Terminal viewport */}
      <section className="border border-white/10 rounded-xl overflow-hidden bg-[#090d12]">
        <div className="p-4 font-mono text-xs leading-relaxed h-[460px] overflow-y-auto space-y-1">
          {filteredLogs.length === 0 ? (
            <div className="h-full flex items-center justify-center text-slate-500">
              No console output matching the current filter.
            </div>
          ) : (
            filteredLogs.map((log) => (
              <div key={log.id} className="flex items-start gap-3">
                <span className="text-slate-500 tabular-nums shrink-0">
                  {new Date(log.timestamp).toLocaleTimeString()}
                </span>
                <span className="text-amber-400/90 w-24 shrink-0 truncate">[{log.source}]</span>
                <span className={`${levelColor(log.level)} break-words min-w-0`}>{log.message}</span>
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            execute(command);
          }}
          className="border-t border-white/10 p-3 flex items-center gap-2 bg-[#0f141c]"
        >
          <Terminal className="w-4 h-4 text-emerald-400 shrink-0 ml-1" />
          <input
            type="text"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Enter command (Up/Down for history)"
            className="flex-1 px-2 py-1.5 text-sm font-mono bg-transparent text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={running || !command.trim()}
            className="px-4 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
          >
            {running ? 'Sending...' : 'Run'}
          </button>
        </form>
      </section>

      {/* Quick commands */}
      <div className="flex flex-wrap gap-1.5">
        {quickCommands.map((cmd) => (
          <button
            key={cmd}
            onClick={() => execute(cmd)}
            disabled={running}
            className="px-2.5 py-1.5 text-xs font-mono rounded-md border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer"
          >
            {cmd}
          </button>
        ))}
      </div>

      {/* Broadcast composer */}
      <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] p-4">
        <form onSubmit={handleBroadcast} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={broadcast}
            onChange={(e) => setBroadcast(e.target.value)}
            placeholder="Broadcast a server-wide message"
            className="flex-1 px-3.5 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
          />
          <button
            type="submit"
            disabled={!broadcast.trim()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            Broadcast
          </button>
        </form>
      </section>
    </div>
  );
}
