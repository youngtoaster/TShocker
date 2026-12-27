import React, { useEffect, useRef, useState } from 'react';
import { Send, Trash2, Terminal, Link2 } from 'lucide-react';
import type { ServerDetail } from '../types';
import { apiFetch } from '../lib/api';

interface ConsoleViewProps {
  server: ServerDetail;
  pollIntervalMs: number;
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const QUICK_COMMANDS = [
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
  '/user list',
  '/ban list',
  '/warp list',
  '/region list',
];

export default function ConsoleView({ server, pollIntervalMs, onRefresh, onNotify }: ConsoleViewProps) {
  const [command, setCommand] = useState('');
  const [broadcast, setBroadcast] = useState('');
  const [levelFilter, setLevelFilter] = useState<'all' | 'info' | 'warn' | 'error' | 'cmd'>('all');
  const [running, setRunning] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [server.logs.length]);

  // Real-time SSE log stream from the headless dedicated server (zero popup terminals)
  useEffect(() => {
    if (server.mode === 'remote') return;
    const es = new EventSource(`/api/servers/${server.id}/logs/stream`);
    es.addEventListener('log', () => {
      onRefresh();
    });
    es.addEventListener('status', () => {
      onRefresh();
    });
    return () => {
      es.close();
    };
  }, [server.id, server.mode]);

  const execute = async (cmdText: string) => {
    const trimmed = cmdText.trim();
    if (!trimmed) return;
    setRunning(true);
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

  const filteredLogs = server.logs.filter((l) => levelFilter === 'all' || l.level === levelFilter);

  const levelColor = (lvl: string) => {
    if (lvl === 'cmd') return 'text-emerald-400';
    if (lvl === 'warn') return 'text-amber-400';
    if (lvl === 'error') return 'text-rose-400';
    return 'text-slate-300';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-[#d5cebd] dark:border-[#253344]">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#1c241d] dark:text-[#e6edf3]">
            Console &amp; Broadcast
          </h1>
          <p className="mt-1 text-sm text-[#586153] dark:text-[#8ea0b5] flex flex-wrap items-center gap-2">
            <span>
              {server.mode === 'remote' ? 'Proxying live commands to' : 'Run TShock commands on'}{' '}
              <strong className="text-[#1c241d] dark:text-[#e6edf3]">{server.name}</strong>
            </span>
            {server.mode === 'remote' && (
              <span className="inline-flex items-center gap-1 font-mono text-xs text-sky-700 dark:text-sky-400">
                <Link2 className="w-3 h-3" /> {server.remoteUrl}
              </span>
            )}
            <span className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
              {pollIntervalMs > 0 ? `· Auto-refresh every ${pollIntervalMs / 1000}s` : '· Auto-refresh off'}
            </span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#ebe6da] dark:bg-[#0c1218] border border-[#d5cebd] dark:border-[#253344]">
            {(['all', 'info', 'cmd', 'warn', 'error'] as const).map((lvl) => (
              <button
                key={lvl}
                onClick={() => setLevelFilter(lvl)}
                className={`px-2.5 py-1 text-xs font-medium capitalize rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  levelFilter === lvl
                    ? 'bg-emerald-700 text-white dark:bg-emerald-600'
                    : 'text-[#586153] dark:text-[#8ea0b5] hover:text-[#1c241d] dark:hover:text-[#e6edf3]'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>
          <button
            onClick={handleClear}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#fffdf8] dark:bg-[#131c26] text-[#1c241d] dark:text-[#e6edf3] hover:bg-[#ebe6da] dark:hover:bg-[#1a2634] cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        </div>
      </div>

      {/* Terminal viewport */}
      <section className="border border-[#253344] rounded-xl overflow-hidden bg-[#0a0f14] shadow-lg">
        <div className="p-4 font-mono text-xs leading-relaxed h-[430px] overflow-y-auto space-y-1">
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
                <span className="text-amber-400/90 w-20 shrink-0 truncate">[{log.source}]</span>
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
          className="border-t border-[#253344] p-3 flex items-center gap-2 bg-[#101821]"
        >
          <Terminal className="w-4 h-4 text-emerald-400 shrink-0 ml-1" />
          <input
            type="text"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder="Enter a TShock command (e.g. /help, /worldinfo, /save)..."
            className="flex-1 px-2 py-1.5 text-sm font-mono bg-transparent text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={running || !command.trim()}
            className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            {running ? 'Running...' : 'Run'}
          </button>
        </form>
      </section>

      {/* Quick commands */}
      <section className="space-y-2.5">
        <p className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">Quick commands</p>
        <div className="flex flex-wrap gap-2">
          {QUICK_COMMANDS.map((cmd) => (
            <button
              key={cmd}
              onClick={() => execute(cmd)}
              disabled={running}
              className="px-2.5 py-1.5 text-xs font-mono rounded-md border border-[#d5cebd] dark:border-[#253344] bg-[#fffdf8] dark:bg-[#131c26] text-[#1c241d] dark:text-[#d5e0ec] hover:border-emerald-600 dark:hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors cursor-pointer whitespace-nowrap"
            >
              {cmd}
            </button>
          ))}
        </div>
      </section>

      {/* Broadcast composer */}
      <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] p-5 space-y-3 terraria-panel">
        <h2 className="text-sm font-semibold text-[#1c241d] dark:text-[#e6edf3]">
          Server-wide broadcast
        </h2>
        <form onSubmit={handleBroadcast} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={broadcast}
            onChange={(e) => setBroadcast(e.target.value)}
            placeholder="Announcement message..."
            className="flex-1 px-3.5 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
          />
          <button
            type="submit"
            disabled={!broadcast.trim()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            Send Broadcast
          </button>
        </form>
      </section>
    </div>
  );
}
