import React, { useState } from 'react';
import {
  Play,
  Square,
  RotateCcw,
  Save,
  Download,
  Terminal,
  Send,
  ArrowRight,
  Flame,
  Moon,
  Skull,
  RefreshCw,
  Link2,
  Package,
  ArrowUpCircle,
} from 'lucide-react';
import type { NavTab, ServerDetail, UpdateStatusResponse } from '../types';
import { apiFetch, formatWorldTime } from '../lib/api';
import heroDay from '../assets/images/terraria_hero_day_1798339745746.jpg';
import heroNight from '../assets/images/terraria_hero_night_1798339745834.jpg';

interface OverviewViewProps {
  server: ServerDetail;
  dark: boolean;
  updates: UpdateStatusResponse | null;
  onRefresh: () => void;
  onNavigate: (tab: NavTab) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  onDownloadBundle: () => void;
}

export default function OverviewView({
  server,
  dark,
  updates,
  onRefresh,
  onNavigate,
  onNotify,
  onDownloadBundle,
}: OverviewViewProps) {
  const [broadcastMsg, setBroadcastMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const runPower = async (action: 'start' | 'stop' | 'restart' | 'reload') => {
    setBusy(true);
    try {
      await apiFetch(`/api/servers/${server.id}/power`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      onNotify(`Server ${action} complete.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const runWorldAction = async (action: string, label: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/servers/${server.id}/world/action`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      onNotify(label);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncRemote = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; syncedSections: string[] }>(
        `/api/servers/${server.id}/remote-sync`,
        { method: 'POST' }
      );
      onNotify(`Synced live server (${res.syncedSections.join(', ')}).`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!broadcastMsg.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/servers/${server.id}/broadcast`, {
        method: 'POST',
        body: JSON.stringify({ message: broadcastMsg.trim(), sender: 'Admin' }),
      });
      setBroadcastMsg('');
      onNotify(server.mode === 'remote' ? 'Broadcast sent to live server.' : 'Broadcast sent to server log.');
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const difficultyLabel = ['Classic', 'Expert', 'Master', 'Journey'][server.world.difficulty] || 'Classic';
  const recentLogs = server.logs.slice(-8).reverse();
  const engineState = server.engine === 'tmodloader' ? updates?.engines.tmodloader : updates?.engines.tshock;
  const engineLabel = server.engine === 'tmodloader' ? 'tModLoader' : 'TShock';

  const handleSwitchEngine = async (next: 'tshock' | 'tmodloader') => {
    try {
      await apiFetch(`/api/servers/${server.id}/engine`, {
        method: 'PUT',
        body: JSON.stringify({ engine: next }),
      });
      onNotify(`Switched realm engine to ${next === 'tmodloader' ? 'tModLoader' : 'TShock'}.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleInstallOrUpdateEngine = async () => {
    try {
      await apiFetch('/api/updates/server/install', {
        method: 'POST',
        body: JSON.stringify({ engine: server.engine }),
      });
      onNotify(`Started ${engineLabel} install/update. Watch progress below.`);
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  // Dynamic biome tint overlay for active Terraria events
  const bannerOverlay = server.world.bloodMoon
    ? 'from-[#2a070f]/92 via-[#52101f]/65 to-[#2a070f]/35'
    : server.world.eclipse
    ? 'from-[#181108]/92 via-[#3c270f]/65 to-[#181108]/35'
    : 'from-[#0c141c]/90 via-[#0c141c]/55 to-[#0c141c]/20';

  return (
    <div className="space-y-6">
      {/* Terraria Landscape Hero Banner */}
      <section className="relative rounded-2xl overflow-hidden border border-[#d5cebd] dark:border-[#2a3b4e] shadow-md">
        <img
          src={dark || !server.world.dayTime ? heroNight : heroDay}
          alt="Terraria realm banner"
          className="absolute inset-0 w-full h-full object-cover object-center select-none pointer-events-none"
        />
        <div className={`absolute inset-0 bg-gradient-to-r ${bannerOverlay}`} />

        <div className="relative z-10 px-6 py-7 sm:px-8 sm:py-8 flex flex-col lg:flex-row lg:items-end lg:justify-between gap-5">
          <div>
            <div className="text-xs font-mono text-emerald-300/95 mb-1.5 flex flex-wrap items-center gap-2">
              <span
                className={`inline-block w-2 h-2 rounded-full ${
                  server.status === 'running' ? 'bg-emerald-400' : 'bg-slate-400'
                }`}
              />
              <span>{engineLabel}</span>
              <span aria-hidden="true">/</span>
              <span>{server.mode === 'remote' ? 'Live remote proxy' : 'Self-hosted'}</span>
              <span aria-hidden="true">/</span>
              <span className={server.status === 'running' ? 'text-emerald-300' : 'text-amber-300'}>
                {server.runtimeStatus === 'starting'
                  ? 'Starting'
                  : server.runtimeStatus === 'stopping'
                  ? 'Stopping'
                  : server.status === 'running'
                  ? 'Online'
                  : 'Stopped'}
              </span>
              {server.pid && <span className="text-slate-300">PID {server.pid}</span>}
              {server.world.bloodMoon && <span className="text-rose-300">Blood Moon</span>}
              {server.world.eclipse && <span className="text-amber-300">Solar Eclipse</span>}
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white drop-shadow-xs">
              {server.name}
            </h1>
            <p className="mt-2 text-sm text-slate-200 tabular-nums">
              {server.worldName} · {difficultyLabel} · Port {server.port} · REST {server.restPort} · Uptime {server.uptime}
            </p>
            {server.mode === 'remote' && server.remoteUrl && (
              <p className="mt-1 text-xs font-mono text-sky-200 inline-flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5" />
                {server.remoteUrl}
                {server.remoteLastSyncAt ? ` · synced ${new Date(server.remoteLastSyncAt).toLocaleTimeString()}` : ''}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {server.mode === 'remote' && (
              <button
                onClick={handleSyncRemote}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-sky-600/90 hover:bg-sky-500 text-white border border-sky-400/40 backdrop-blur-sm transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                Sync Live
              </button>
            )}
            {server.status === 'stopped' && server.mode !== 'remote' ? (
              <button
                onClick={() => runPower('start')}
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white terraria-btn-primary transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                Start Server
              </button>
            ) : (
              <button
                onClick={() => runPower('stop')}
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-black/50 hover:bg-rose-700/80 text-white border border-white/25 backdrop-blur-sm transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <Square className="w-3.5 h-3.5" />
                Stop
              </button>
            )}
            <button
              onClick={() => runPower('restart')}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-black/45 hover:bg-black/70 text-white border border-white/25 backdrop-blur-sm transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restart
            </button>
            <button
              onClick={() => runWorldAction('save', 'World saved.')}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-amber-600/90 hover:bg-amber-500 text-white border border-amber-400/40 backdrop-blur-sm transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              Save World
            </button>
          </div>
        </div>
      </section>

      {engineState && !engineState.installedOnDisk && server.mode !== 'remote' && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <span>
            <strong>{engineLabel}</strong> dedicated server binaries are not installed yet. Install it directly inside TShocker with live progress and zero popup terminals.
          </span>
          <button
            onClick={handleInstallOrUpdateEngine}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium bg-emerald-700 hover:bg-emerald-600 text-white cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Install {engineLabel}
          </button>
        </div>
      )}

      {engineState && engineState.updateAvailable && server.mode !== 'remote' && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/10 px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-3">
          <span>
            New <strong>{engineLabel}</strong> release available: <strong>{engineState.latest?.tag}</strong>
            {engineState.latest?.terrariaVersion ? ` (Terraria ${engineState.latest.terrariaVersion})` : ''}. Update safely while preserving worlds and configs.
          </span>
          <button
            onClick={handleInstallOrUpdateEngine}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium bg-emerald-700 hover:bg-emerald-600 text-white cursor-pointer whitespace-nowrap"
          >
            <ArrowUpCircle className="w-3.5 h-3.5" />
            Update server
          </button>
        </div>
      )}

      {server.mode === 'remote' && server.remoteLastError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-50 dark:bg-rose-950/35 px-4 py-3 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-3">
          <span>Live server sync warning: {server.remoteLastError}</span>
          <button onClick={() => onNavigate('install')} className="font-semibold underline shrink-0 cursor-pointer">
            Check connection
          </button>
        </div>
      )}

      {/* Flat 4-column summary strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] divide-y sm:divide-y-0 sm:divide-x divide-[#d5cebd] dark:divide-[#253344] terraria-panel">
        <div className="p-5">
          <p className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">Active world</p>
          <p className="mt-1.5 font-display text-xl font-bold text-[#1c241d] dark:text-[#e6edf3] truncate">
            {server.worldName}
          </p>
          <p className="mt-1 text-xs text-[#586153] dark:text-[#8ea0b5] tabular-nums">
            {server.worldSize} · {difficultyLabel} · {formatWorldTime(server.world.time, server.world.dayTime)}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">Players online</p>
          <p className="mt-1.5 font-display text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {server.playerCount} / {server.maxPlayers}
          </p>
          <p className="mt-1 text-xs text-[#586153] dark:text-[#8ea0b5] tabular-nums">
            {server.userCount} accounts · {server.banCount} bans
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">Access &amp; plugins</p>
          <p className="mt-1.5 font-display text-xl font-bold text-sky-700 dark:text-sky-400 tabular-nums">
            {server.groups.length} groups
          </p>
          <p className="mt-1 text-xs text-[#586153] dark:text-[#8ea0b5] tabular-nums">
            {server.plugins.length} plugins · {server.tokens.length} tokens
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">Deployment target</p>
          <p className="mt-1.5 font-display text-xl font-bold text-amber-700 dark:text-amber-400 capitalize">
            {server.install.deployMode} · {server.install.platform}
          </p>
          <p className="mt-1 text-xs text-[#586153] dark:text-[#8ea0b5] tabular-nums">
            {server.install.arch} · .NET {server.install.dotnetVersion}
          </p>
        </div>
      </div>

      {/* Main 2-column content area */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Broadcast + Recent Activity */}
        <div className="lg:col-span-2 space-y-6">
          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] p-5 terraria-panel">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-[#1c241d] dark:text-[#e6edf3]">
                Server broadcast
              </h2>
              <button
                onClick={() => onNavigate('console')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open console
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <form onSubmit={handleBroadcast} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={broadcastMsg}
                onChange={(e) => setBroadcastMsg(e.target.value)}
                placeholder="Send a message to all connected players..."
                className="flex-1 px-3.5 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3] placeholder:text-[#586153]/70 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <button
                type="submit"
                disabled={busy || !broadcastMsg.trim()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white transition-colors terraria-btn-primary whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                Broadcast
              </button>
            </form>
          </section>

          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] overflow-hidden terraria-panel">
            <div className="px-5 py-4 border-b border-[#d5cebd] dark:border-[#253344] flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#1c241d] dark:text-[#e6edf3]">
                Recent realm log
              </h2>
              <span className="text-xs text-[#586153] dark:text-[#8ea0b5] tabular-nums">
                {server.logs.length} total entries
              </span>
            </div>
            {recentLogs.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#586153] dark:text-[#8ea0b5]">
                No log entries yet. Run a command or save the world to generate output.
              </div>
            ) : (
              <div className="divide-y divide-[#ebe6da] dark:divide-[#1e2a38]">
                {recentLogs.map((log) => (
                  <div key={log.id} className="px-5 py-3 flex items-baseline gap-4 text-xs">
                    <span className="font-mono text-[#586153] dark:text-[#6f839a] tabular-nums shrink-0">
                      {new Date(log.timestamp).toLocaleTimeString()}
                    </span>
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400 w-20 shrink-0 truncate">
                      {log.source}
                    </span>
                    <span className="font-mono text-[#1c241d] dark:text-[#d5e0ec] break-words min-w-0">
                      {log.message}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right: Quick World Actions & Install Shortcut */}
        <div className="space-y-6">
          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] p-5 space-y-4 terraria-panel">
            <h2 className="text-base font-semibold text-[#1c241d] dark:text-[#e6edf3]">
              Quick world events
            </h2>
            <div className="grid grid-cols-1 gap-2">
              <button
                onClick={() => runWorldAction('bloodmoon', server.world.bloodMoon ? 'Blood Moon disabled.' : 'Blood Moon enabled.')}
                disabled={busy}
                className="flex items-center justify-between px-3.5 py-2.5 text-sm rounded-lg border border-[#d5cebd] dark:border-[#253344] hover:bg-[#ebe6da]/60 dark:hover:bg-[#1a2634] transition-colors text-[#1c241d] dark:text-[#e6edf3] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2.5">
                  <Moon className="w-4 h-4 text-rose-500" />
                  Blood Moon
                </span>
                <span className={`text-xs font-semibold ${server.world.bloodMoon ? 'text-rose-600 dark:text-rose-400' : 'text-[#586153] dark:text-[#8ea0b5]'}`}>
                  {server.world.bloodMoon ? 'Active' : 'Off'}
                </span>
              </button>
              <button
                onClick={() => runWorldAction('meteor', 'Meteor spawned.')}
                disabled={busy}
                className="flex items-center justify-between px-3.5 py-2.5 text-sm rounded-lg border border-[#d5cebd] dark:border-[#253344] hover:bg-[#ebe6da]/60 dark:hover:bg-[#1a2634] transition-colors text-[#1c241d] dark:text-[#e6edf3] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2.5">
                  <Flame className="w-4 h-4 text-amber-500" />
                  Drop Meteor
                </span>
                <span className="text-xs text-[#586153] dark:text-[#8ea0b5] tabular-nums">
                  {server.world.meteorsDropped} dropped
                </span>
              </button>
              <button
                onClick={() => runWorldAction('butcher', 'Hostile NPCs cleared.')}
                disabled={busy}
                className="flex items-center justify-between px-3.5 py-2.5 text-sm rounded-lg border border-[#d5cebd] dark:border-[#253344] hover:bg-[#ebe6da]/60 dark:hover:bg-[#1a2634] transition-colors text-[#1c241d] dark:text-[#e6edf3] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2.5">
                  <Skull className="w-4 h-4 text-purple-500" />
                  Butcher NPCs
                </span>
                <span className="text-xs text-[#586153] dark:text-[#8ea0b5]">Run</span>
              </button>
              <button
                onClick={() => runWorldAction('backup', 'Backup created.')}
                disabled={busy}
                className="flex items-center justify-between px-3.5 py-2.5 text-sm rounded-lg border border-[#d5cebd] dark:border-[#253344] hover:bg-[#ebe6da]/60 dark:hover:bg-[#1a2634] transition-colors text-[#1c241d] dark:text-[#e6edf3] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2.5">
                  <Save className="w-4 h-4 text-emerald-500" />
                  Create Backup
                </span>
                <span className="text-xs text-[#586153] dark:text-[#8ea0b5] tabular-nums">
                  {server.backups.length} saved
                </span>
              </button>
            </div>
          </section>

          <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-3 terraria-panel">
            <h2 className="text-base font-semibold text-[#151b17] dark:text-[#e8edf3]">
              Server engine &amp; mods
            </h2>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => handleSwitchEngine('tshock')}
                className={`px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                  server.engine === 'tshock'
                    ? 'border-emerald-600 bg-emerald-600/12 text-emerald-700 dark:text-emerald-300'
                    : 'border-[#d6d0c4] dark:border-white/10 text-[#586058] dark:text-[#8b98a9]'
                }`}
              >
                TShock
              </button>
              <button
                onClick={() => handleSwitchEngine('tmodloader')}
                className={`px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                  server.engine === 'tmodloader'
                    ? 'border-emerald-600 bg-emerald-600/12 text-emerald-700 dark:text-emerald-300'
                    : 'border-[#d6d0c4] dark:border-white/10 text-[#586058] dark:text-[#8b98a9]'
                }`}
              >
                tModLoader
              </button>
            </div>
            <div className="flex flex-col gap-2 pt-1">
              <button
                onClick={() => onNavigate('modpacks')}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white transition-colors terraria-btn-primary cursor-pointer"
              >
                <Package className="w-4 h-4" />
                Browse modpacks
              </button>
              <button
                onClick={() => onNavigate('updates')}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 text-[#151b17] dark:text-[#e8edf3] hover:bg-[#eae6dd]/60 dark:hover:bg-white/5 transition-colors cursor-pointer"
              >
                <ArrowUpCircle className="w-4 h-4" />
                Server &amp; app updates
              </button>
              <button
                onClick={onDownloadBundle}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 text-[#586058] dark:text-[#8b98a9] hover:text-[#151b17] dark:hover:text-white transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export config JSON
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
