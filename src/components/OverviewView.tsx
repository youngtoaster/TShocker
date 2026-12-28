import { useMapImage } from '../lib/useMapImage';
import React, { useEffect, useState } from 'react';
import {
  Play,
  Square,
  RotateCcw,
  Save,
  Send,
  ArrowRight,
  Flame,
  Moon,
  Skull,
  RefreshCw,
  Link2,
  Package,
  ArrowUpCircle,
  Copy,
  Check,
  Globe,
  Zap,
  ExternalLink,
  Gamepad2,
  Download,
  Loader2,
  Radio,
} from 'lucide-react';
import type { JobState, NavTab, NetworkInfo, ParsedWorldMeta, PlayitStatus, ServerDetail, ServerEngine, UpdateStatusResponse } from '../types';
import { apiFetch, copyToClipboard, formatWorldTime, openExternalUrl } from '../lib/api';
import heroDay from '../assets/images/terraria_hero_day_1798339745746.jpg';
import heroNight from '../assets/images/terraria_hero_night_1798339745834.jpg';

interface OverviewViewProps {
  server: ServerDetail;
  dark: boolean;
  updates: UpdateStatusResponse | null;
  jobs: JobState[];
  playit: PlayitStatus | null;
  onRefresh: () => void;
  onNavigate: (tab: NavTab) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  onDownloadBundle: () => void;
}

export default function OverviewView({
  server,
  dark,
  updates,
  jobs,
  playit,
  onRefresh,
  onNavigate,
  onNotify,
  onDownloadBundle,
}: OverviewViewProps) {
  const [broadcastMsg, setBroadcastMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [showPlayitPrompt, setShowPlayitPrompt] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [portListening, setPortListening] = useState<boolean | null>(null);
  const [netInfo, setNetInfo] = useState<NetworkInfo | null>(null);
  const [parsedWorld, setParsedWorld] = useState<ParsedWorldMeta | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Express Quick-Start Setup state
  const [showQuickSetup, setShowQuickSetup] = useState(false);
  const [qsEngine, setQsEngine] = useState<ServerEngine>(server.engine);
  const [qsWorldName, setQsWorldName] = useState(server.world.name);
  const [qsSize, setQsSize] = useState<'1' | '2' | '3'>('2');
  const [qsDiff, setQsDiff] = useState<'0' | '1' | '2' | '3'>('1');
  const [qsMaxPlayers, setQsMaxPlayers] = useState(String(server.settings.MaxSlots || 8));
  const [qsPassword, setQsPassword] = useState(server.settings.ServerPassword || '');
  const [qsBusy, setQsBusy] = useState(false);

  useEffect(() => {
    setQsEngine(server.engine);
    setQsWorldName(server.world.name);
    apiFetch<NetworkInfo>('/api/network/info').then(setNetInfo).catch(() => {});
    const fetchWorld = () => {
      apiFetch<{ available: boolean; meta: ParsedWorldMeta | null }>(`/api/servers/${server.id}/world/parsed`)
        .then((res) => setParsedWorld(res.available ? res.meta : null))
        .catch(() => setParsedWorld(null));
    };
    fetchWorld();
  }, [server.id, server.engine, server.world.name, server.world.lastSavedAt]);

  const preview = useMapImage(parsedWorld
    ? `/api/servers/${server.id}/world/map-image?w=1400&h=400&v=${parsedWorld.modifiedAt}`
    : '');

  // Live TCP port readiness check (only probes while starting/stopped so live servers aren't spammed with TCP connects)
  useEffect(() => {
    if (server.runtimeStatus === 'running') {
      setPortListening(true);
      return;
    }
    let active = true;
    const check = () => {
      apiFetch<{ listening: boolean }>(`/api/servers/${server.id}/port-status`)
        .then((res) => { if (active) setPortListening(res.listening); })
        .catch(() => { if (active) setPortListening(false); });
    };
    check();
    if (server.runtimeStatus !== 'starting') {
      return () => { active = false; };
    }
    const timer = setInterval(check, 2500);
    return () => { active = false; clearInterval(timer); };
  }, [server.id, server.runtimeStatus]);

  const handleDirectConnect = async () => {
    setConnecting(true);
    try {
      if (server.status !== 'running') {
        onNotify(`Starting ${engineLabel} server and waiting for port ${server.port}...`);
      }
      const res = await apiFetch<{
        ready: boolean;
        joinAddress: string;
        password: string;
        steamUri: string;
        error?: string;
      }>(`/api/servers/${server.id}/direct-connect`, { method: 'POST' });

      setPortListening(true);
      await copyToClipboard(res.joinAddress);
      onNotify(
        `Server is live! Copied ${res.joinAddress}${res.password ? ` (pass: ${res.password})` : ''}. Launching ${
          server.engine === 'tmodloader' ? 'tModLoader' : 'Terraria'
        }...`
      );
      openExternalUrl(res.steamUri);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message || 'Could not start or connect to server.', 'error');
      onRefresh();
    } finally {
      setConnecting(false);
    }
  };

  const handleRepairMods = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ replaced: number; kept: number }>(`/api/servers/${server.id}/modpacks/repair`, {
        method: 'POST',
      });
      onNotify(`Repaired ${res.replaced} mod(s) to latest 1.4.4 version (${res.kept} already current).`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const engineState =
    server.engine === 'vanilla'
      ? updates?.engines.vanilla
      : server.engine === 'tmodloader'
      ? updates?.engines.tmodloader
      : updates?.engines.tshock;
  const engineLabel =
    server.engine === 'vanilla'
      ? `Terraria ${updates?.localSteamTerrariaVersion || updates?.engines.vanilla?.installedVersion || ''}`.trim()
      : server.engine === 'tmodloader'
      ? 'tModLoader'
      : 'TShock';
  const difficultyLabel = ['Classic', 'Expert', 'Master', 'Journey'][parsedWorld?.gameMode ?? server.world.difficulty] || 'Classic';
  const recentLogs = server.logs.slice(-8).reverse();
  const defeatedBosses = parsedWorld ? parsedWorld.bosses.filter((b) => b.defeated).length : 0;

  const localJoinAddr = `127.0.0.1:${server.port}`;
  const lanJoinAddr = netInfo?.primaryLanIp ? `${netInfo.primaryLanIp}:${server.port}` : null;

  const copy = async (text: string, key: string) => {
    await copyToClipboard(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
    onNotify(`Copied ${text}`);
  };

  const runPower = async (action: 'start' | 'stop' | 'force-stop' | 'restart' | 'reload', skipPlayitPrompt = false) => {
    if (
      action === 'start' &&
      !skipPlayitPrompt &&
      server.mode !== 'remote' &&
      playit &&
      (!playit.installed || !playit.linked) &&
      !playit.config.promptDismissed
    ) {
      setShowPlayitPrompt(true);
      return;
    }

    setBusy(true);
    try {
      await apiFetch(`/api/servers/${server.id}/power`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      if (action === 'stop') onNotify('Stopping server — saving world...');
      else if (action === 'force-stop') onNotify('Force stopping server...');
      else if (action === 'restart') onNotify('Restarting server...');
      else if (action === 'start') {
        const autoPlayit = playit?.installed && playit?.linked && playit.config.autoStartWithServer;
        onNotify(
          autoPlayit
            ? 'Starting server and playit.gg tunnel...'
            : 'Starting server — watch progress above.'
        );
      } else onNotify(`Server ${action} complete.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const activePowerJob = jobs.find(
    (j) =>
      (j.kind === 'server-start' || j.kind === 'server-stop') &&
      j.status === 'running' &&
      j.meta?.serverId === server.id
  );
  const showPowerProgress =
    Boolean(activePowerJob) || server.runtimeStatus === 'starting' || server.runtimeStatus === 'stopping';
  const isStopping = activePowerJob?.kind === 'server-stop' || server.runtimeStatus === 'stopping';
  const powerPercent = activePowerJob ? activePowerJob.percent : isStopping ? 35 : 15;
  const powerPhase = activePowerJob
    ? activePowerJob.phase
    : isStopping
    ? 'Saving world & shutting down...'
    : `Starting ${engineLabel}...`;

  useEffect(() => {
    if (!showPowerProgress) {
      setElapsedSec(0);
      return;
    }
    const startTs = activePowerJob ? new Date(activePowerJob.startedAt).getTime() : Date.now();
    const tick = () => setElapsedSec(Math.max(0, (Date.now() - startTs) / 1000));
    tick();
    const timer = setInterval(tick, 200);
    return () => clearInterval(timer);
  }, [showPowerProgress, activePowerJob?.id]);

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

  const handleQuickStart = async (e: React.FormEvent) => {
    e.preventDefault();
    setQsBusy(true);
    try {
      const res = await apiFetch<{ status: string }>(`/api/servers/${server.id}/quick-start`, {
        method: 'POST',
        body: JSON.stringify({
          engine: qsEngine,
          worldName: qsWorldName.trim() || server.world.name,
          worldSize: Number(qsSize),
          difficulty: Number(qsDiff),
          maxPlayers: Number(qsMaxPlayers) || 8,
          password: qsPassword,
          autoLaunch: true,
        }),
      });
      setShowQuickSetup(false);
      onNotify(
        res.status === 'launched'
          ? 'Server launched and ready to join.'
          : `Installing ${qsEngine === 'tmodloader' ? 'tModLoader' : 'TShock'} — server will launch automatically when done.`
      );
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setQsBusy(false);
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
      onNotify('Broadcast sent.');
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchEngine = async (next: ServerEngine) => {
    try {
      await apiFetch(`/api/servers/${server.id}/engine`, {
        method: 'PUT',
        body: JSON.stringify({ engine: next }),
      });
      onNotify(
        `Switched engine to ${
          next === 'tmodloader' ? 'tModLoader' : next === 'vanilla' ? 'Official Terraria' : 'TShock'
        }.`
      );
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
      onNotify(`Started ${engineLabel} download. Watch progress below.`);
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const bannerOverlay = server.world.bloodMoon
    ? 'from-[#2a070f]/92 via-[#52101f]/65 to-[#2a070f]/35'
    : server.world.eclipse
    ? 'from-[#181108]/92 via-[#3c270f]/65 to-[#181108]/35'
    : 'from-[#0d1117]/92 via-[#0d1117]/58 to-[#0d1117]/25';

  return (
    <div className="space-y-6">
      {/* Hero Banner */}
      <section className="relative rounded-2xl overflow-hidden border border-[#d6d0c4] dark:border-white/10">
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
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-white">
              {server.name}
            </h1>
            <p className="mt-2 text-sm text-slate-200 tabular-nums">
              {parsedWorld?.name || server.worldName} · {difficultyLabel} · Port {server.port} · Uptime {server.uptime}
            </p>
            {server.mode === 'remote' && server.remoteUrl && (
              <p className="mt-1 text-xs font-mono text-sky-200 inline-flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5" />
                {server.remoteUrl}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {server.mode !== 'remote' && (
              <button
                onClick={handleDirectConnect}
                disabled={connecting || busy}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <Gamepad2 className="w-3.5 h-3.5" />
                {connecting ? `Starting :${server.port}...` : 'Direct connect'}
              </button>
            )}
            {server.status === 'stopped' && server.mode !== 'remote' ? (
              <>
                <button
                  onClick={() => runPower('start')}
                  disabled={busy || connecting}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-black/50 hover:bg-black/75 text-white border border-white/25 backdrop-blur-sm transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  Start server
                </button>
                <button
                  onClick={() => setShowQuickSetup(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-black/50 hover:bg-black/75 text-white border border-white/25 backdrop-blur-sm whitespace-nowrap cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5 text-amber-300" />
                  Express setup
                </button>
              </>
            ) : (
              <button
                onClick={() => runPower('stop')}
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-black/55 hover:bg-rose-700/85 text-white border border-white/25 backdrop-blur-sm transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <Square className="w-3.5 h-3.5" />
                Stop server
              </button>
            )}
            <button
              onClick={() => runPower('restart')}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-black/45 hover:bg-black/70 text-white border border-white/25 backdrop-blur-sm transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restart
            </button>
            <button
              onClick={() => runWorldAction('save', 'World saved.')}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-amber-600/90 hover:bg-amber-500 text-white border border-amber-400/40 backdrop-blur-sm transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              Save world
            </button>
          </div>
        </div>

        {showPowerProgress && (
          <div className="relative z-10 px-6 pb-5 sm:px-8">
            <div className="rounded-xl border border-white/20 bg-black/55 backdrop-blur-md px-4 py-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-2 font-medium text-white min-w-0">
                  <Loader2 className={`w-3.5 h-3.5 animate-spin shrink-0 ${isStopping ? 'text-amber-300' : 'text-emerald-300'}`} />
                  <span className="truncate">{powerPhase}</span>
                </span>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                    {elapsedSec.toFixed(1)}s · {Math.round(powerPercent)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => runPower('force-stop')}
                    className="px-2 py-0.5 rounded border border-rose-400/50 bg-rose-600/35 hover:bg-rose-600/70 text-[11px] font-medium text-white cursor-pointer transition-colors"
                  >
                    Force stop
                  </button>
                </div>
              </div>
              <div className="h-2 w-full rounded-full bg-white/15 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-[width] duration-200 ${
                    isStopping ? 'bg-amber-400' : 'bg-emerald-400'
                  }`}
                  style={{ width: `${Math.max(4, Math.min(100, powerPercent))}%` }}
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {server.engine === 'tshock' && updates?.tshockVersionMismatch && updates.localSteamTerrariaVersion && (
        <div className="rounded-xl border border-amber-500/45 bg-amber-50 dark:bg-amber-500/12 px-5 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950 dark:text-amber-100">
          <div className="max-w-2xl space-y-0.5">
            <p className="font-semibold">
              Version mismatch: Your Steam Terraria is v{updates.localSteamTerrariaVersion}, but TShock latest is v{updates.engines.tshock.latest?.terrariaVersion || '1.4.5.8'}
            </p>
            <p className="opacity-90">
              Pryaxis hasn&apos;t released TShock for Terraria {updates.localSteamTerrariaVersion} yet. Switch to Official Terraria {updates.localSteamTerrariaVersion} to connect and play right now using your existing world.
            </p>
          </div>
          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                if (server.status === 'running') {
                  await apiFetch(`/api/servers/${server.id}/power`, { method: 'POST', body: JSON.stringify({ action: 'stop' }) });
                }
                await apiFetch(`/api/servers/${server.id}/engine`, { method: 'PUT', body: JSON.stringify({ engine: 'vanilla' }) });
                onNotify(`Switched to Official Terraria v${updates.localSteamTerrariaVersion}! Starting server...`);
                await apiFetch(`/api/servers/${server.id}/power`, { method: 'POST', body: JSON.stringify({ action: 'start' }) });
                onRefresh();
              } catch (err: any) {
                onNotify(err.message, 'error');
              } finally {
                setBusy(false);
              }
            }}
            className="px-4 py-2 rounded-lg font-medium bg-emerald-700 hover:bg-emerald-600 text-white cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            Switch to Terraria {updates.localSteamTerrariaVersion} &amp; start
          </button>
        </div>
      )}

      {/* Engine Missing Banner — 1-click Express Setup */}
      {engineState && !engineState.installedOnDisk && server.mode !== 'remote' && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-50 dark:bg-amber-500/10 px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-amber-950 dark:text-amber-200">
              Get your server running in one click
            </p>
            <p className="text-xs text-amber-900/80 dark:text-amber-200/80">
              {engineLabel} is not installed yet. Express setup installs .NET 9 (if needed), grabs the latest {engineLabel} release, configures your world, and launches automatically.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setShowQuickSetup(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5" />
              Express setup &amp; launch
            </button>
            <button
              onClick={handleInstallOrUpdateEngine}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-amber-500/40 text-amber-900 dark:text-amber-200 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Install only
            </button>
          </div>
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

      {server.runtimeStatus === 'crashed' && (() => {
        const packetCrash = server.logs.some((l) => /maximum packet length exceeded/i.test(l.message));
        const hasRemnants = server.logs.some((l) => /Remnants\.Content\.World/i.test(l.message));
        return (
          <div className="rounded-xl border border-rose-500/40 bg-rose-50 dark:bg-rose-950/35 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-900 dark:text-rose-200">
            <span className="max-w-2xl">
              {packetCrash ? (
                <>
                  <strong>Worldgen hit Terraria&apos;s 65KB dedicated-server packet limit</strong>
                  {hasRemnants ? ' inside Remnants (StructureHelper Jungle Pyramid)' : ''}. Either generate the world in tModLoader Singleplayer and click <strong>Import .wld</strong> (auto-imports <code>.twld</code>), or disable Remnants temporarily in <strong>Modpacks → Local mods</strong>.
                </>
              ) : (
                <>
                  <strong>Server crashed while loading.</strong> Open the Console tab to inspect the error
                  {server.engine === 'tmodloader' ? ', or repair outdated mod versions.' : '.'}
                </>
              )}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {packetCrash ? (
                <>
                  <button
                    onClick={() => onNavigate('world')}
                    className="px-3 py-1.5 rounded-md font-medium bg-emerald-700 hover:bg-emerald-600 text-white cursor-pointer"
                  >
                    Import .wld + .twld
                  </button>
                  <button
                    onClick={() => onNavigate('modpacks')}
                    className="px-3 py-1.5 rounded-md font-medium bg-amber-600 hover:bg-amber-500 text-white cursor-pointer"
                  >
                    Manage mods
                  </button>
                  {hasRemnants && (
                    <button
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const mp = await apiFetch<{ enabledMods: string[] }>(`/api/servers/${server.id}/modpacks`);
                          const next = (mp.enabledMods || []).filter((m) => m !== 'Remnants' && m !== 'RemReconfig');
                          await apiFetch(`/api/servers/${server.id}/modpacks/enabled`, {
                            method: 'PUT',
                            body: JSON.stringify({ enabledMods: next }),
                          });
                          onNotify('Disabled Remnants & RemReconfig. Click Direct connect to generate and launch!');
                          onRefresh();
                        } catch (err: any) {
                          onNotify(err.message, 'error');
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="px-3 py-1.5 rounded-md font-medium bg-rose-700 hover:bg-rose-600 text-white cursor-pointer disabled:opacity-50"
                    >
                      Disable Remnants
                    </button>
                  )}
                </>
              ) : (
                server.engine === 'tmodloader' && (
                  <button
                    onClick={handleRepairMods}
                    disabled={busy}
                    className="px-3 py-1.5 rounded-md font-medium bg-amber-600 hover:bg-amber-500 text-white cursor-pointer"
                  >
                    Repair mod versions
                  </button>
                )
              )}
              <button
                onClick={() => onNavigate('console')}
                className="px-3 py-1.5 rounded-md font-medium border border-rose-500/40 cursor-pointer"
              >
                Open console
              </button>
            </div>
          </div>
        );
      })()}

      {/* Join Addresses & Public Tunnel Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] divide-y md:divide-y-0 md:divide-x divide-[#d6d0c4] dark:divide-white/10">
        <div className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-[#586058] dark:text-[#8b98a9] flex items-center gap-1.5">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  portListening ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-600'
                }`}
              />
              Join (this PC) · {portListening ? 'Port listening' : 'Port closed'}
            </p>
            <p className="font-mono text-sm font-medium text-[#151b17] dark:text-[#e8edf3] truncate">{localJoinAddr}</p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => copy(localJoinAddr, 'join-local')}
              className="p-2 rounded-md border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              title="Copy address"
            >
              {copiedKey === 'join-local' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            <button
              onClick={handleDirectConnect}
              disabled={connecting}
              className="p-2 rounded-md border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer disabled:opacity-50"
              title={`Start server & launch ${server.engine === 'tmodloader' ? 'tModLoader' : 'Terraria'}`}
            >
              <Gamepad2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            </button>
          </div>
        </div>

        <div className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-[#586058] dark:text-[#8b98a9]">Join (friends on LAN)</p>
            <p className="font-mono text-sm font-medium text-[#151b17] dark:text-[#e8edf3] truncate">
              {lanJoinAddr || 'Not detected'}
            </p>
          </div>
          {lanJoinAddr && (
            <button
              onClick={() => copy(lanJoinAddr, 'join-lan')}
              className="p-2 rounded-md border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer shrink-0"
              title="Copy LAN address"
            >
              {copiedKey === 'join-lan' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>

        <div className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-[#586058] dark:text-[#8b98a9] flex items-center gap-1.5">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  playit?.runtimeStatus === 'running'
                    ? 'bg-emerald-500'
                    : playit?.runtimeStatus === 'starting'
                    ? 'bg-amber-500'
                    : 'bg-slate-400 dark:bg-slate-600'
                }`}
              />
              <Radio className="w-3 h-3" /> Public (playit.gg)
            </p>
            <p className="font-mono text-sm font-medium text-[#151b17] dark:text-[#e8edf3] truncate">
              {playit?.publicAddresses?.[0]
                ? playit.publicAddresses[0]
                : playit?.runtimeStatus === 'running'
                ? 'Tunnel running'
                : playit?.linked
                ? 'Stopped'
                : 'Not set up'}
            </p>
          </div>
          {playit?.publicAddresses?.[0] ? (
            <button
              onClick={() => copy(playit.publicAddresses[0], 'join-playit')}
              className="p-2 rounded-md border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer shrink-0"
              title="Copy public playit.gg address"
            >
              {copiedKey === 'join-playit' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          ) : (
            <button
              onClick={() => onNavigate('playit')}
              className="px-2.5 py-1.5 text-[11px] font-medium rounded-md border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer shrink-0"
            >
              {playit?.linked ? 'Manage' : 'Set up'}
            </button>
          )}
        </div>

        <div className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-[#586058] dark:text-[#8b98a9] inline-flex items-center gap-1">
              <Globe className="w-3 h-3" /> Browser console
            </p>
            <p className="font-mono text-sm font-medium text-[#151b17] dark:text-[#e8edf3] truncate">
              {netInfo?.browserAccessActive && netInfo.lanBrowserUrl
                ? netInfo.lanBrowserUrl
                : netInfo?.localBrowserUrl || 'http://127.0.0.1:47821'}
            </p>
          </div>
          <button
            onClick={() => {
              if (window.tshockerDesktop?.openBrowser) window.tshockerDesktop.openBrowser();
              else openExternalUrl(netInfo?.localBrowserUrl || 'http://127.0.0.1:47821');
            }}
            className="p-2 rounded-md border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer shrink-0"
            title="Open console in web browser"
          >
            <ExternalLink className="w-3.5 h-3.5 text-sky-500" />
          </button>
        </div>
      </div>

      {/* 4-column telemetry strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] divide-y sm:divide-y-0 sm:divide-x divide-[#d6d0c4] dark:divide-white/10">
        <div className="p-5">
          <p className="text-xs text-[#586058] dark:text-[#8b98a9]">Active world</p>
          <p className="mt-1.5 font-display text-xl font-semibold text-[#151b17] dark:text-[#e8edf3] truncate">
            {parsedWorld?.name || server.worldName}
          </p>
          <p className="mt-1 text-xs text-[#586058] dark:text-[#8b98a9] tabular-nums">
            {parsedWorld ? `${parsedWorld.maxTilesX}×${parsedWorld.maxTilesY}` : server.worldSize} · {formatWorldTime(server.world.time, server.world.dayTime)}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#586058] dark:text-[#8b98a9]">Players online</p>
          <p className="mt-1.5 font-display text-xl font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {server.playerCount} / {server.maxPlayers}
          </p>
          <p className="mt-1 text-xs text-[#586058] dark:text-[#8b98a9] truncate">
            {server.players.filter((p) => p.active).length > 0
              ? server.players.filter((p) => p.active).map((p) => p.name).join(', ')
              : `${server.userCount} accounts · ${server.banCount} bans`}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#586058] dark:text-[#8b98a9]">Boss progression</p>
          <p className="mt-1.5 font-display text-xl font-semibold text-sky-700 dark:text-sky-400 tabular-nums">
            {parsedWorld ? `${defeatedBosses} / ${parsedWorld.bosses.length}` : 'Pending'}
          </p>
          <p className="mt-1 text-xs text-[#586058] dark:text-[#8b98a9]">
            {parsedWorld ? (parsedWorld.hardmode ? 'Hardmode active' : 'Pre-Hardmode') : 'No .wld loaded yet'}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#586058] dark:text-[#8b98a9]">Server engine</p>
          <p className="mt-1.5 font-display text-xl font-semibold text-amber-700 dark:text-amber-400">
            {engineLabel}
          </p>
          <p className="mt-1 text-xs font-mono text-[#586058] dark:text-[#8b98a9] tabular-nums">
            {engineState?.installedOnDisk ? `v${engineState.installedVersion || server.tshockVersion}` : 'Not installed'}
          </p>
        </div>
      </div>

      {/* Main 2-column content area */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {/* Real World Map Preview Card */}
          {parsedWorld && (
            <button
              onClick={() => onNavigate('world')}
              className="w-full text-left rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden cursor-pointer group"
            >
              <div className="px-5 py-3 border-b border-[#d6d0c4] dark:border-white/10 flex items-center justify-between">
                <span className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">
                  Live world map — {parsedWorld.name}
                </span>
                <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
                  Open map <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </div>
              <div className="bg-[#090d12]">
                <img
                  src={preview.src || undefined}
                  alt={`Preview of ${parsedWorld.name}`}
                  className="w-full h-44 object-contain block"
                />
              </div>
            </button>
          )}

          {/* Broadcast */}
          <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">Server broadcast</h2>
              <button
                onClick={() => onNavigate('console')}
                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                Open console <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <form onSubmit={handleBroadcast} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={broadcastMsg}
                onChange={(e) => setBroadcastMsg(e.target.value)}
                placeholder="Send an announcement to all connected players"
                className="flex-1 px-3.5 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
              />
              <button
                type="submit"
                disabled={busy || !broadcastMsg.trim()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                Send
              </button>
            </form>
          </section>

          {/* Recent log */}
          <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#d6d0c4] dark:border-white/10 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">Recent server log</h2>
              <span className="text-xs font-mono text-[#586058] dark:text-[#8b98a9] tabular-nums">{server.logs.length} entries</span>
            </div>
            {recentLogs.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#586058] dark:text-[#8b98a9]">
                No log entries yet. Start the server or run a command to view output.
              </div>
            ) : (
              <div className="divide-y divide-[#eae6dd] dark:divide-white/8">
                {recentLogs.map((log) => (
                  <div key={log.id} className="px-5 py-2.5 flex items-baseline gap-4 text-xs">
                    <span className="font-mono text-[#586058] dark:text-[#6f7e91] tabular-nums shrink-0">
                      {new Date(log.timestamp).toLocaleTimeString()}
                    </span>
                    <span className="font-medium text-emerald-700 dark:text-emerald-400 w-20 shrink-0 truncate">
                      {log.source}
                    </span>
                    <span className="font-mono text-[#151b17] dark:text-[#c7d1de] break-words min-w-0">
                      {log.message}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Column */}
        <div className="space-y-6">
          <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">Quick world events</h2>
            <div className="grid grid-cols-1 gap-2">
              <button
                onClick={() => runWorldAction('bloodmoon', server.world.bloodMoon ? 'Blood Moon disabled.' : 'Blood Moon enabled.')}
                disabled={busy}
                className="flex items-center justify-between px-3.5 py-2 text-xs rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2"><Moon className="w-4 h-4 text-rose-500" /> Blood Moon</span>
                <span className="font-mono text-[#586058] dark:text-[#8b98a9]">{server.world.bloodMoon ? 'Active' : 'Off'}</span>
              </button>
              <button
                onClick={() => runWorldAction('meteor', 'Meteor dropped.')}
                disabled={busy}
                className="flex items-center justify-between px-3.5 py-2 text-xs rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2"><Flame className="w-4 h-4 text-amber-500" /> Drop meteor</span>
                <span className="font-mono text-[#586058] dark:text-[#8b98a9] tabular-nums">{server.world.meteorsDropped}</span>
              </button>
              <button
                onClick={() => runWorldAction('butcher', 'Hostile NPCs cleared.')}
                disabled={busy}
                className="flex items-center justify-between px-3.5 py-2 text-xs rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2"><Skull className="w-4 h-4 text-purple-500" /> Butcher NPCs</span>
                <span className="text-[#586058] dark:text-[#8b98a9]">Run</span>
              </button>
              <button
                onClick={() => runWorldAction('backup', 'Backup created.')}
                disabled={busy}
                className="flex items-center justify-between px-3.5 py-2 text-xs rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2"><Save className="w-4 h-4 text-emerald-500" /> Create backup</span>
                <span className="font-mono text-[#586058] dark:text-[#8b98a9] tabular-nums">{server.backups.length}</span>
              </button>
            </div>
          </section>

          <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">Engine &amp; shortcuts</h2>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                onClick={() => handleSwitchEngine('vanilla')}
                className={`px-2 py-2 text-[11px] font-medium rounded-lg border cursor-pointer ${
                  server.engine === 'vanilla'
                    ? 'border-emerald-600 bg-emerald-600/12 text-emerald-700 dark:text-emerald-300'
                    : 'border-[#d6d0c4] dark:border-white/10 text-[#586058] dark:text-[#8b98a9]'
                }`}
              >
                Official
              </button>
              <button
                onClick={() => handleSwitchEngine('tshock')}
                className={`px-2 py-2 text-[11px] font-medium rounded-lg border cursor-pointer ${
                  server.engine === 'tshock'
                    ? 'border-emerald-600 bg-emerald-600/12 text-emerald-700 dark:text-emerald-300'
                    : 'border-[#d6d0c4] dark:border-white/10 text-[#586058] dark:text-[#8b98a9]'
                }`}
              >
                TShock
              </button>
              <button
                onClick={() => handleSwitchEngine('tmodloader')}
                className={`px-2 py-2 text-[11px] font-medium rounded-lg border cursor-pointer ${
                  server.engine === 'tmodloader'
                    ? 'border-emerald-600 bg-emerald-600/12 text-emerald-700 dark:text-emerald-300'
                    : 'border-[#d6d0c4] dark:border-white/10 text-[#586058] dark:text-[#8b98a9]'
                }`}
              >
                tModLoader
              </button>
            </div>
            <div className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#151b17] dark:text-[#e8edf3]">
                  Server-side characters (SSC)
                </p>
                <p className="text-[11px] text-[#586058] dark:text-[#8b98a9]">
                  {server.engine === 'tshock'
                    ? server.ssc?.Enabled
                      ? 'Enabled — native TShock SSC'
                      : 'Disabled — local characters'
                    : server.engine === 'tmodloader'
                    ? server.ssc?.Enabled
                      ? 'Enabled — Workshop SSC mod (#2961902830)'
                      : 'Disabled — auto-installs SSC mod when enabled'
                    : 'Not enforced by vanilla TerrariaServer.exe'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(server.ssc?.Enabled)}
                disabled={busy}
                onClick={async () => {
                  const next = !Boolean(server.ssc?.Enabled);
                  setBusy(true);
                  try {
                    const res = await apiFetch<{ mode: string; note?: string; modName?: string }>(
                      `/api/servers/${server.id}/ssc/toggle`,
                      {
                        method: 'POST',
                        body: JSON.stringify({ enabled: next }),
                      }
                    );
                    if (res.mode === 'tml-mod-installing') {
                      onNotify('Installing "SSC - Server Side Character" mod (#2961902830) — watch progress below.');
                    } else if (res.mode === 'vanilla-unsupported' && res.note) {
                      onNotify(res.note, 'error');
                    } else {
                      onNotify(
                        `Server-Side Characters ${next ? 'enabled' : 'disabled'}${
                          res.modName ? ` (${res.modName})` : ''
                        }.${server.status === 'running' ? ' Restart server to apply cleanly.' : ''}`
                      );
                    }
                    onRefresh();
                  } catch (err: any) {
                    onNotify(err.message, 'error');
                  } finally {
                    setBusy(false);
                  }
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                  server.ssc?.Enabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-white/15'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${
                    server.ssc?.Enabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
            <div className="flex flex-col gap-2 pt-1">
              <button
                onClick={() => onNavigate('modpacks')}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer"
              >
                <Package className="w-3.5 h-3.5" />
                Browse modpacks
              </button>
              <button
                onClick={() => onNavigate('updates')}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              >
                <ArrowUpCircle className="w-3.5 h-3.5" />
                Updates &amp; browser access
              </button>
              <button
                onClick={onDownloadBundle}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 text-[#586058] dark:text-[#8b98a9] hover:text-[#151b17] dark:hover:text-white cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Export config JSON
              </button>
            </div>
          </section>
        </div>
      </div>

      {/* playit.gg Setup Prompt when Starting Server */}
      {showPlayitPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-[#d6d0c4] dark:border-white/15 bg-[#fbfaf7] dark:bg-[#131922] p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 shrink-0">
                <Radio className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3]">
                  Open server to the internet?
                </h2>
                <p className="text-xs text-[#586058] dark:text-[#8b98a9] leading-relaxed">
                  playit.gg isn&apos;t set up yet. Link it once inside TShocker to let friends join over the internet with no router port forwarding — and auto-start with your server every time.
                </p>
              </div>
            </div>
            <div className="flex flex-col gap-2 pt-1">
              <button
                onClick={() => {
                  setShowPlayitPrompt(false);
                  onNavigate('playit');
                }}
                className="w-full px-4 py-2.5 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer"
              >
                Set up playit.gg now
              </button>
              <button
                onClick={() => {
                  setShowPlayitPrompt(false);
                  runPower('start', true);
                }}
                className="w-full px-4 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              >
                Start server locally only
              </button>
              <button
                onClick={async () => {
                  setShowPlayitPrompt(false);
                  try {
                    await apiFetch('/api/playit/config', {
                      method: 'PUT',
                      body: JSON.stringify({ promptDismissed: true }),
                    });
                  } catch {}
                  runPower('start', true);
                }}
                className="w-full px-4 py-1.5 text-[11px] text-[#586058] dark:text-[#6f7e91] hover:text-[#151b17] dark:hover:text-white cursor-pointer"
              >
                Don&apos;t ask again &amp; start server
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Express Quick-Start Modal */}
      {showQuickSetup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden shadow-2xl">
            <div className="px-6 py-4 border-b border-[#d6d0c4] dark:border-white/10 flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3]">
                  Express server setup
                </h2>
                <p className="text-xs text-[#586058] dark:text-[#8b98a9]">
                  Installs missing runtime/server files, writes config, and launches automatically.
                </p>
              </div>
              <button onClick={() => setShowQuickSetup(false)} className="text-xs text-[#586058] hover:text-white cursor-pointer">
                Close
              </button>
            </div>

            <form onSubmit={handleQuickStart} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setQsEngine('tshock')}
                  className={`p-3 text-left rounded-lg border cursor-pointer ${
                    qsEngine === 'tshock' ? 'border-emerald-600 bg-emerald-600/12' : 'border-[#d6d0c4] dark:border-white/10'
                  }`}
                >
                  <p className="text-sm font-semibold">TShock</p>
                  <p className="text-xs text-[#586058] dark:text-[#8b98a9]">Fast vanilla+ server &amp; plugins</p>
                </button>
                <button
                  type="button"
                  onClick={() => setQsEngine('tmodloader')}
                  className={`p-3 text-left rounded-lg border cursor-pointer ${
                    qsEngine === 'tmodloader' ? 'border-emerald-600 bg-emerald-600/12' : 'border-[#d6d0c4] dark:border-white/10'
                  }`}
                >
                  <p className="text-sm font-semibold">tModLoader</p>
                  <p className="text-xs text-[#586058] dark:text-[#8b98a9]">Modded worlds &amp; modpacks</p>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block sm:col-span-2">
                  <span className="text-xs text-[#586058] dark:text-[#8b98a9]">World name</span>
                  <input
                    type="text"
                    required
                    value={qsWorldName}
                    onChange={(e) => setQsWorldName(e.target.value)}
                    className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
                  />
                </label>
                <label className="block">
                  <span className="text-xs text-[#586058] dark:text-[#8b98a9]">World size</span>
                  <select value={qsSize} onChange={(e) => setQsSize(e.target.value as any)} className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]">
                    <option value="1">Small (4200×1200)</option>
                    <option value="2">Medium (6400×1800)</option>
                    <option value="3">Large (8400×2400)</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs text-[#586058] dark:text-[#8b98a9]">Difficulty</span>
                  <select value={qsDiff} onChange={(e) => setQsDiff(e.target.value as any)} className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]">
                    <option value="0">Classic</option>
                    <option value="1">Expert</option>
                    <option value="2">Master</option>
                    <option value="3">Journey</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs text-[#586058] dark:text-[#8b98a9]">Max players</span>
                  <input type="number" min={1} max={255} value={qsMaxPlayers} onChange={(e) => setQsMaxPlayers(e.target.value)} className="mt-1 w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]" />
                </label>
                <label className="block">
                  <span className="text-xs text-[#586058] dark:text-[#8b98a9]">Server password (optional)</span>
                  <input type="text" value={qsPassword} onChange={(e) => setQsPassword(e.target.value)} placeholder="Leave blank for open" className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]" />
                </label>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setShowQuickSetup(false)} className="px-4 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={qsBusy} className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50">
                  <Zap className="w-3.5 h-3.5" />
                  {qsBusy ? 'Starting...' : 'Install & launch server'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
