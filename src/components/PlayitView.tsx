import React, { useEffect, useState } from 'react';
import {
  Radio,
  Download,
  Play,
  Square,
  RotateCcw,
  ExternalLink,
  Copy,
  Check,
  KeyRound,
  Unlink,
  Loader2,
  FolderOpen,
  ShieldCheck,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Zap,
  Hammer,
} from 'lucide-react';
import type { JobState, PlayitStatus, QuickJoinModStatus, ServerDetail } from '../types';
import { apiFetch, copyToClipboard, openExternalUrl } from '../lib/api';

interface PlayitViewProps {
  server: ServerDetail;
  playit: PlayitStatus | null;
  jobs: JobState[];
  onRefreshPlayit: () => Promise<void>;
  onRefreshServer: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

function parseTunnelPort(localTarget: string): number | null {
  const m = String(localTarget || '').match(/:(\d{1,5})\s*$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

export default function PlayitView({
  server,
  playit,
  jobs,
  onRefreshPlayit,
  onRefreshServer,
  onNotify,
}: PlayitViewProps) {
  const [busy, setBusy] = useState(false);
  const [portBusy, setPortBusy] = useState(false);
  const [agentName, setAgentName] = useState(playit?.config.agentName || 'TShocker');
  const [showManualKey, setShowManualKey] = useState(false);
  const [manualKey, setManualKey] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Quick-Join Main Menu Mod state
  const [qjmStatus, setQjmStatus] = useState<QuickJoinModStatus | null>(null);
  const [qjmBusy, setQjmBusy] = useState(false);
  const [qjmLabel, setQjmLabel] = useState('');
  const [qjmHost, setQjmHost] = useState('');
  const [qjmPort, setQjmPort] = useState(String(server.port || 7777));
  const [qjmShowAddr, setQjmShowAddr] = useState(true);
  const [qjmIncludePw, setQjmIncludePw] = useState(false);
  const [qjmPassword, setQjmPassword] = useState('');
  const [qjmError, setQjmError] = useState('');
  const [qjmLoadedFor, setQjmLoadedFor] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch<QuickJoinModStatus>(`/api/servers/${server.id}/quick-join-mod`);
        if (cancelled) return;
        setQjmStatus(res);
        setQjmError(res.lastBuildError || '');
        if (qjmLoadedFor !== server.id) {
          setQjmLabel(res.config.label || `JOIN ${(server.name || 'SERVER').toUpperCase()}`);
          setQjmHost(res.config.host || '');
          setQjmPort(String(res.config.port || server.port || 7777));
          setQjmShowAddr(res.config.showAddress !== false);
          setQjmIncludePw(Boolean(res.config.includePassword));
          setQjmPassword(res.config.password || '');
          setQjmLoadedFor(server.id);
        }
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [server.id, server.name, server.port, qjmLoadedFor]);

  const applyPlayitAddress = () => {
    const first = playit?.tunnels?.[0]?.address || playit?.publicAddresses?.[0] || '';
    if (!first) return;
    const m = first.match(/^(.+):(\d{1,5})$/);
    if (m) {
      setQjmHost(m[1]);
      setQjmPort(m[2]);
    } else {
      setQjmHost(first);
      setQjmPort(String(server.port || 7777));
    }
    onNotify(`Filled address from playit.gg (${first}).`);
  };

  const handleQjmSave = async (nextEnabled: boolean, forceRebuild = false) => {
    setQjmBusy(true);
    setQjmError('');
    try {
      const res = await apiFetch<{ ok: boolean; status: QuickJoinModStatus; error?: string }>(
        `/api/servers/${server.id}/quick-join-mod`,
        {
          method: 'PUT',
          body: JSON.stringify({
            enabled: nextEnabled,
            label: qjmLabel.trim() || `JOIN ${(server.name || 'SERVER').toUpperCase()}`,
            host: qjmHost.trim(),
            port: Number(qjmPort) || server.port || 7777,
            showAddress: qjmShowAddr,
            includePassword: qjmIncludePw,
            password: qjmPassword,
            forceRebuild,
          }),
        }
      );
      setQjmStatus(res.status);
      if (nextEnabled) {
        onNotify(
          `Built QuickJoinServer v${res.status.config.version} and enabled it on ${server.name}.` +
            (res.status.serverRunning ? ' Restart server to push to players.' : '')
        );
      } else {
        onNotify(`Disabled Quick-Join menu button mod on ${server.name}.`);
      }
      await onRefreshServer();
    } catch (err: any) {
      setQjmError(err.message);
      onNotify(err.message, 'error');
    } finally {
      setQjmBusy(false);
    }
  };

  const installJob = jobs.find((j) => j.kind === 'playit-install' && j.status === 'running');
  const isRunning = playit?.runtimeStatus === 'running' || playit?.runtimeStatus === 'starting';

  const tunnelsWithPorts = (playit?.tunnels || []).map((t) => ({
    ...t,
    localPort: parseTunnelPort(t.localTarget),
  }));
  const primaryTunnel = tunnelsWithPorts.find((t) => t.localPort !== null) || null;
  const matchingTunnel = tunnelsWithPorts.find((t) => t.localPort === server.port) || null;
  const mismatchedTunnel =
    !matchingTunnel && primaryTunnel && primaryTunnel.localPort !== null && primaryTunnel.localPort !== server.port
      ? primaryTunnel
      : null;

  const handleAlignPort = async (targetPort: number) => {
    setPortBusy(true);
    try {
      await apiFetch(`/api/servers/${server.id}/install`, {
        method: 'PUT',
        body: JSON.stringify({ port: targetPort }),
      });
      await onRefreshServer();
      onNotify(
        server.runtimeStatus === 'running'
          ? `Changed ${server.name} to port ${targetPort}. Restart the server to apply.`
          : `Changed ${server.name} to port ${targetPort} to match your playit.gg tunnel.`
      );
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setPortBusy(false);
    }
  };

  const copy = async (text: string, key: string) => {
    await copyToClipboard(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
    onNotify(`Copied ${text}`);
  };

  const handleInstall = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/playit/install', { method: 'POST' });
      onNotify('Downloading official signed playit.gg agent. Watch progress below.');
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleClaim = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ claimUrl: string }>('/api/playit/claim/start', {
        method: 'POST',
        body: JSON.stringify({ agentName: agentName.trim() || 'TShocker' }),
      });
      await onRefreshPlayit();
      if (res.claimUrl) {
        openExternalUrl(res.claimUrl);
        onNotify('Opened playit.gg login & claim page in your browser.');
      }
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelClaim = async () => {
    try {
      await apiFetch('/api/playit/claim/cancel', { method: 'POST' });
      await onRefreshPlayit();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleSaveManualKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualKey.trim()) return;
    setBusy(true);
    try {
      await apiFetch('/api/playit/secret', {
        method: 'POST',
        body: JSON.stringify({ secretKey: manualKey.trim() }),
      });
      setManualKey('');
      setShowManualKey(false);
      await onRefreshPlayit();
      onNotify('Saved playit.gg agent secret key.');
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePower = async (action: 'start' | 'stop' | 'restart') => {
    setBusy(true);
    try {
      await apiFetch('/api/playit/power', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      await onRefreshPlayit();
      onNotify(
        action === 'start'
          ? 'playit.gg tunnel agent started.'
          : action === 'stop'
          ? 'playit.gg tunnel agent stopped.'
          : 'playit.gg tunnel agent restarted.'
      );
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleAutoStart = async () => {
    if (!playit) return;
    try {
      await apiFetch('/api/playit/config', {
        method: 'PUT',
        body: JSON.stringify({ autoStartWithServer: !playit.config.autoStartWithServer }),
      });
      await onRefreshPlayit();
      onNotify(
        !playit.config.autoStartWithServer
          ? 'playit.gg will auto-start whenever you start a server.'
          : 'playit.gg auto-start disabled.'
      );
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleUnlink = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/playit/unlink', { method: 'POST' });
      await onRefreshPlayit();
      onNotify('Unlinked playit.gg account.');
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const statusLabel = !playit?.installed
    ? 'Not installed'
    : !playit.linked
    ? 'Not linked'
    : playit.runtimeStatus === 'running'
    ? 'Connected'
    : playit.runtimeStatus === 'starting'
    ? 'Connecting'
    : playit.runtimeStatus === 'error'
    ? 'Error'
    : 'Stopped';

  const statusDot =
    playit?.runtimeStatus === 'running'
      ? 'bg-emerald-500'
      : playit?.runtimeStatus === 'starting'
      ? 'bg-amber-500'
      : playit?.runtimeStatus === 'error'
      ? 'bg-rose-500'
      : 'bg-slate-400 dark:bg-slate-600';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-5 border-b border-[#d6d0c4] dark:border-white/10">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#151b17] dark:text-[#e8edf3]">
            Internet tunnel (playit.gg)
          </h1>
          <p className="mt-1 text-sm text-[#586058] dark:text-[#8b98a9]">
            Open your Terraria, tModLoader, or TShock server to friends online with no router port forwarding and nothing for friends to install.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] text-xs font-mono">
            <span className={`w-2 h-2 rounded-full ${statusDot}`} />
            {statusLabel}
            {playit?.pid ? <span className="text-[#586058] dark:text-[#6f7e91]">PID {playit.pid}</span> : null}
          </span>
          {playit?.installDir && window.tshockerDesktop?.openFolder && (
            <button
              onClick={() => window.tshockerDesktop?.openFolder(playit.installDir)}
              className="p-2 rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              title="Open playit folder"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Step 1: Install Agent */}
      {!playit?.installed && (
        <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1 max-w-xl">
              <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3]">
                Step 1 — Install playit.gg agent
              </h2>
              <p className="text-xs text-[#586058] dark:text-[#8b98a9] leading-relaxed">
                Downloads the official signed Windows x64 binaries (<code className="font-mono">playit.exe</code> &amp; <code className="font-mono">playitd.exe</code>, ~15 MB) straight from <code className="font-mono">playit-cloud/playit-agent</code>. Zero popup terminals.
              </p>
            </div>
            <button
              onClick={handleInstall}
              disabled={busy || Boolean(installJob)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
            >
              {installJob ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              {installJob ? `Installing ${Math.round(installJob.percent)}%` : 'Install playit.gg'}
            </button>
          </div>
          {installJob && (
            <div className="space-y-1.5">
              <div className="h-2 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                <div className="h-full bg-emerald-500 rounded-full transition-[width] duration-150" style={{ width: `${installJob.percent}%` }} />
              </div>
              <p className="text-xs font-mono text-[#586058] dark:text-[#8b98a9]">{installJob.phase}</p>
            </div>
          )}
        </section>
      )}

      {/* Step 2: Login & Claim Agent */}
      {playit?.installed && !playit.linked && (
        <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-6 space-y-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3]">
              Step 2 — Log in &amp; link your playit.gg account
            </h2>
            <p className="text-xs text-[#586058] dark:text-[#8b98a9]">
              Generates a secure one-time claim link, opens playit.gg in your browser to sign in and approve this PC, and saves the agent key locally.
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <label className="block w-full sm:w-60">
              <span className="text-xs text-[#586058] dark:text-[#8b98a9]">Agent name</span>
              <input
                type="text"
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                placeholder="TShocker"
                disabled={playit.claimInProgress}
                className="mt-1 w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
              />
            </label>
            {!playit.claimInProgress ? (
              <button
                onClick={handleClaim}
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Login &amp; link with playit.gg
              </button>
            ) : (
              <button
                onClick={handleCancelClaim}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-300 cursor-pointer"
              >
                Cancel claim
              </button>
            )}
            <button
              onClick={() => setShowManualKey((v) => !v)}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 text-[#586058] dark:text-[#8b98a9] hover:text-[#151b17] dark:hover:text-white cursor-pointer"
            >
              Paste secret key
            </button>
          </div>

          {playit.claimInProgress && playit.claimUrl && (
            <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-4 space-y-2.5 text-xs">
              <div className="flex items-center gap-2 font-medium text-emerald-800 dark:text-emerald-200">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                Waiting for you to approve this agent in your browser...
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="flex-1 min-w-0 truncate px-2.5 py-1.5 rounded bg-black/20 font-mono text-[11px] text-[#151b17] dark:text-[#e8edf3]">
                  {playit.claimUrl}
                </code>
                <button
                  onClick={() => openExternalUrl(playit.claimUrl)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-emerald-700 hover:bg-emerald-600 text-white cursor-pointer"
                >
                  <ExternalLink className="w-3 h-3" /> Open browser
                </button>
                <button
                  onClick={() => copy(playit.claimUrl, 'claim-url')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-emerald-500/40 cursor-pointer"
                >
                  {copiedKey === 'claim-url' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                </button>
              </div>
            </div>
          )}

          {playit.claimError && (
            <p className="text-xs text-rose-600 dark:text-rose-300 inline-flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5" /> {playit.claimError}
            </p>
          )}

          {showManualKey && (
            <form onSubmit={handleSaveManualKey} className="pt-2 border-t border-[#d6d0c4] dark:border-white/10 flex flex-col sm:flex-row gap-2">
              <input
                type="password"
                value={manualKey}
                onChange={(e) => setManualKey(e.target.value)}
                placeholder="Paste playit.gg agent secret key"
                className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
              />
              <button
                type="submit"
                disabled={busy || !manualKey.trim()}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white cursor-pointer disabled:opacity-50"
              >
                Save key
              </button>
            </form>
          )}
        </section>
      )}

      {/* Step 3: Controls & Live Tunnels (installed & linked) */}
      {playit?.installed && playit.linked && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Agent Controls */}
            <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-4 lg:col-span-2">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-500" />
                    <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3]">
                      Agent connected · {playit.config.agentName || 'TShocker'}
                    </h2>
                  </div>
                  <p className="text-xs font-mono text-[#586058] dark:text-[#8b98a9]">
                    playit-agent {playit.version || 'installed'} · {playit.secretPath}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!isRunning ? (
                    <button
                      onClick={() => handlePower('start')}
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5" /> Start tunnel
                    </button>
                  ) : (
                    <button
                      onClick={() => handlePower('stop')}
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-rose-700 hover:bg-rose-600 text-white cursor-pointer disabled:opacity-50"
                    >
                      <Square className="w-3.5 h-3.5" /> Stop tunnel
                    </button>
                  )}
                  <button
                    onClick={() => handlePower('restart')}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Restart
                  </button>
                </div>
              </div>

              {playit.lastError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200">
                  {playit.lastError}
                </div>
              )}

              {/* Port Mismatch Auto-Fix Banner */}
              {mismatchedTunnel && mismatchedTunnel.localPort !== null && (
                <div className="rounded-lg border border-amber-500/45 bg-amber-500/10 p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-1 min-w-0">
                      <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                        Port mismatch — players will time out
                      </p>
                      <p className="text-xs text-amber-900/80 dark:text-amber-100/80 leading-relaxed">
                        Your tunnel <code className="font-mono font-medium">{mismatchedTunnel.address}</code> forwards to{' '}
                        <code className="font-mono font-medium tabular-nums">127.0.0.1:{mismatchedTunnel.localPort}</code>, but{' '}
                        <span className="font-medium">{server.name}</span> is configured on port{' '}
                        <code className="font-mono font-medium tabular-nums">{server.port}</code>. Want to switch{' '}
                        <span className="font-medium">{server.name}</span> to port{' '}
                        <code className="font-mono font-medium tabular-nums">{mismatchedTunnel.localPort}</code> so it matches?
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pl-6">
                    <button
                      onClick={() => handleAlignPort(mismatchedTunnel.localPort!)}
                      disabled={portBusy}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-amber-600 hover:bg-amber-500 text-white cursor-pointer disabled:opacity-50"
                    >
                      {portBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ArrowRight className="w-3.5 h-3.5" />
                      )}
                      Change {server.name} to port {mismatchedTunnel.localPort}
                    </button>
                    <button
                      onClick={() => openExternalUrl('https://playit.gg/account/tunnels')}
                      className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg border border-amber-500/40 text-amber-900 dark:text-amber-200 hover:bg-amber-500/15 cursor-pointer"
                    >
                      Update tunnel to {server.port} on playit.gg <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              )}

              {matchingTunnel && server.runtimeStatus !== 'running' && (
                <div className="rounded-lg border border-slate-500/30 bg-slate-500/10 px-3.5 py-2.5 text-xs text-[#151b17] dark:text-slate-200 flex items-center gap-2">
                  <AlertCircle className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                  <span>
                    Port <code className="font-mono tabular-nums">{server.port}</code> matches your tunnel — start{' '}
                    <span className="font-medium">{server.name}</span> so players can connect.
                  </span>
                </div>
              )}

              {/* Tunnel Addresses */}
              <div className="space-y-2 pt-2 border-t border-[#d6d0c4] dark:border-white/10">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#151b17] dark:text-[#e8edf3]">
                    Public tunnel addresses
                  </span>
                  <button
                    onClick={() => openExternalUrl('https://playit.gg/account/tunnels')}
                    className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    Manage tunnels on playit.gg <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
                {playit.tunnels.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#d6d0c4] dark:border-white/10 p-4 text-xs text-[#586058] dark:text-[#8b98a9] space-y-1.5">
                    <p>
                      {isRunning
                        ? 'Agent is running. Create a custom TCP tunnel in playit.gg pointing to your server port below — its public address will appear here automatically.'
                        : 'Start the tunnel agent, then create a TCP tunnel in your playit.gg dashboard pointing to your local server port.'}
                    </p>
                    <p className="font-mono text-[#151b17] dark:text-[#e8edf3]">
                      Local target: 127.0.0.1:{server.port} (TCP · Terraria / tModLoader / TShock)
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {playit.tunnels.map((t) => (
                      <div
                        key={t.address}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10"
                      >
                        <div className="min-w-0">
                          <p className="font-mono text-sm font-medium text-[#151b17] dark:text-white truncate">
                            {t.address}
                          </p>
                          <p className="text-[11px] font-mono text-[#586058] dark:text-[#8b98a9]">
                            {t.proto.toUpperCase()} {t.localTarget ? `→ ${t.localTarget}` : ''}
                          </p>
                        </div>
                        <button
                          onClick={() => copy(t.address, t.address)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-md border border-emerald-500/40 cursor-pointer shrink-0"
                        >
                          {copiedKey === t.address ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                          Copy
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Preferences & Account */}
            <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-4">
              <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">Settings</h2>
              <div className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#151b17] dark:text-[#e8edf3]">Auto-start with server</p>
                  <p className="text-[11px] text-[#586058] dark:text-[#8b98a9]">
                    Launches playit.gg automatically when you start a realm.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={playit.config.autoStartWithServer}
                  onClick={handleToggleAutoStart}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    playit.config.autoStartWithServer ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-white/15'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${
                      playit.config.autoStartWithServer ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="space-y-2 pt-1">
                <button
                  onClick={handleInstall}
                  disabled={busy || Boolean(installJob)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  {installJob ? `Updating ${Math.round(installJob.percent)}%` : 'Update playit.gg agent'}
                </button>
                <button
                  onClick={handleUnlink}
                  disabled={busy}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-rose-500/35 text-rose-600 dark:text-rose-300 hover:bg-rose-500/10 cursor-pointer disabled:opacity-50"
                >
                  <Unlink className="w-3.5 h-3.5" />
                  Unlink account
                </button>
              </div>
            </section>
          </div>

          {/* Live Agent Output */}
          <section className="rounded-xl border border-white/10 bg-[#090d12] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between text-xs text-slate-300">
              <span className="inline-flex items-center gap-2 font-medium">
                <Radio className={`w-3.5 h-3.5 ${isRunning ? 'text-emerald-400' : 'text-slate-500'}`} />
                playitd agent log
              </span>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                {playit.logs.length} lines
              </span>
            </div>
            <div className="p-4 font-mono text-xs leading-relaxed max-h-64 overflow-y-auto space-y-1">
              {playit.logs.length === 0 ? (
                <p className="text-slate-500">No agent logs yet. Click Start tunnel to connect.</p>
              ) : (
                playit.logs.map((entry, idx) => (
                  <div key={`${entry.ts}-${idx}`} className="flex items-start gap-3">
                    <span className="text-slate-500 tabular-nums shrink-0">
                      {new Date(entry.ts).toLocaleTimeString()}
                    </span>
                    <span
                      className={
                        entry.level === 'error'
                          ? 'text-rose-400 break-words min-w-0'
                          : entry.level === 'warn'
                          ? 'text-amber-300 break-words min-w-0'
                          : 'text-slate-200 break-words min-w-0'
                      }
                    >
                      {entry.line}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </>
      )}

      {/* Quick-Join Main Menu Button Mod (tModLoader) */}
      <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2 flex-wrap">
              <Zap className="w-4 h-4 text-amber-500" />
              <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3]">
                Quick-Join menu button mod
              </h2>
              {qjmStatus?.tmodExists && (
                <span className="px-2 py-0.5 rounded text-[11px] font-mono tabular-nums bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                  v{qjmStatus.config.version}
                </span>
              )}
            </div>
            <p className="text-xs text-[#586058] dark:text-[#8b98a9] leading-relaxed">
              Automatically builds a lightweight <code className="font-mono">side = Both</code> mod (<code className="font-mono">QuickJoinServer.tmod</code>) that players download the first time they join. It adds a glowing auto-connect button right on their tModLoader main menu — and rebuilding bumps the version so rejoining players auto-update.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">
              {qjmStatus?.config.enabled ? 'Enabled' : 'Disabled'}
            </span>
            <button
              type="button"
              role="switch"
              disabled={qjmBusy || !qjmStatus?.supported}
              aria-checked={Boolean(qjmStatus?.config.enabled)}
              onClick={() => {
                const wantEnable = !qjmStatus?.config.enabled;
                if (wantEnable && !qjmHost.trim() && (playit?.tunnels?.[0]?.address || playit?.publicAddresses?.[0])) {
                  const first = playit?.tunnels?.[0]?.address || playit?.publicAddresses?.[0] || '';
                  const m = first.match(/^(.+):(\d{1,5})$/);
                  if (m) {
                    setQjmHost(m[1]);
                    setQjmPort(m[2]);
                  } else {
                    setQjmHost(first);
                  }
                  setQjmBusy(true);
                  setQjmError('');
                  void apiFetch<{ ok: boolean; status: QuickJoinModStatus }>(
                    `/api/servers/${server.id}/quick-join-mod`,
                    {
                      method: 'PUT',
                      body: JSON.stringify({
                        enabled: true,
                        label: qjmLabel.trim() || `JOIN ${(server.name || 'SERVER').toUpperCase()}`,
                        host: m ? m[1] : first,
                        port: m ? Number(m[2]) : Number(qjmPort) || server.port || 7777,
                        showAddress: qjmShowAddr,
                        includePassword: qjmIncludePw,
                        password: qjmPassword,
                      }),
                    }
                  )
                    .then((res) => {
                      setQjmStatus(res.status);
                      onNotify(`Built QuickJoinServer v${res.status.config.version} using ${first}.`);
                      void onRefreshServer();
                    })
                    .catch((err: any) => {
                      setQjmError(err.message);
                      onNotify(err.message, 'error');
                    })
                    .finally(() => setQjmBusy(false));
                  return;
                }
                void handleQjmSave(wantEnable, false);
              }}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-40 ${
                qjmStatus?.config.enabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-white/15'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${
                  qjmStatus?.config.enabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>

        {!qjmStatus?.supported && qjmStatus && (
          <div className="rounded-lg border border-slate-500/30 bg-slate-500/10 px-3.5 py-2.5 text-xs text-[#151b17] dark:text-slate-300 flex items-center gap-2">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            {qjmStatus.unsupportedReason}
          </div>
        )}

        {qjmStatus?.supported && (
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
            {/* Form */}
            <div className="lg:col-span-3 space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs text-[#586058] dark:text-[#8b98a9]">Button label</span>
                  <input
                    type="text"
                    maxLength={32}
                    value={qjmLabel}
                    onChange={(e) => setQjmLabel(e.target.value)}
                    placeholder="JOIN GOATOPIA"
                    className="mt-1 w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
                  />
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <label className="block col-span-2">
                    <span className="text-xs text-[#586058] dark:text-[#8b98a9]">Host / IP</span>
                    <input
                      type="text"
                      value={qjmHost}
                      onChange={(e) => setQjmHost(e.target.value)}
                      placeholder="example.tun.ply.gg"
                      className="mt-1 w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs text-[#586058] dark:text-[#8b98a9]">Port</span>
                    <input
                      type="number"
                      min={1}
                      max={65535}
                      value={qjmPort}
                      onChange={(e) => setQjmPort(e.target.value)}
                      className="mt-1 w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
                    />
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                {(playit?.tunnels?.[0]?.address || playit?.publicAddresses?.[0]) && (
                  <button
                    type="button"
                    onClick={applyPlayitAddress}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15 cursor-pointer"
                  >
                    <Radio className="w-3 h-3" />
                    Use playit address
                  </button>
                )}
                <label className="inline-flex items-center gap-2 cursor-pointer text-[#586058] dark:text-[#8b98a9]">
                  <input
                    type="checkbox"
                    checked={qjmShowAddr}
                    onChange={(e) => setQjmShowAddr(e.target.checked)}
                    className="rounded"
                  />
                  Show address under button
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer text-[#586058] dark:text-[#8b98a9]">
                  <input
                    type="checkbox"
                    checked={qjmIncludePw}
                    onChange={(e) => setQjmIncludePw(e.target.checked)}
                    className="rounded"
                  />
                  Auto-fill server password
                </label>
              </div>

              {qjmIncludePw && (
                <label className="block max-w-xs">
                  <span className="text-xs text-[#586058] dark:text-[#8b98a9]">Embedded password</span>
                  <input
                    type="password"
                    value={qjmPassword}
                    onChange={(e) => setQjmPassword(e.target.value)}
                    placeholder="Server password"
                    className="mt-1 w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
                  />
                </label>
              )}

              {qjmError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200 break-words">
                  {qjmError}
                </div>
              )}

              {qjmStatus.needsRestart && qjmStatus.tmodExists && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  Restart <strong>{server.name}</strong> to load v{qjmStatus.config.version} and push it to players on rejoin.
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={qjmBusy || !qjmHost.trim()}
                  onClick={() => handleQjmSave(true, true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
                >
                  {qjmBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Hammer className="w-3.5 h-3.5" />}
                  {qjmStatus.tmodExists ? 'Rebuild & bump version' : 'Build & enable mod'}
                </button>
                {qjmStatus.tmodExists && (
                  <span className="text-[11px] font-mono text-[#586058] dark:text-[#8b98a9]">
                    {qjmStatus.enabledInJson ? 'Active in enabled.json' : 'Disabled in enabled.json'} · v{qjmStatus.config.version}
                  </span>
                )}
              </div>
            </div>

            {/* Live Button Preview */}
            <div className="lg:col-span-2 flex flex-col items-center justify-center rounded-xl border border-white/10 bg-[#0b1019] p-6 space-y-3">
              <span className="text-[11px] font-mono text-slate-400">Main menu preview</span>
              <div
                className="relative w-full max-w-[300px] px-6 py-4 text-center select-none transition-transform duration-150 hover:scale-[1.03]"
                style={{
                  background: 'linear-gradient(180deg, rgba(16,48,42,0.96) 0%, rgba(7,16,24,0.98) 100%)',
                  border: '3px solid #ffd048',
                  boxShadow:
                    '0 0 0 2px rgba(36,232,152,0.35), 0 0 22px rgba(255,208,72,0.28), 0 0 38px rgba(64,224,255,0.18)',
                }}
              >
                <span className="absolute -top-1 -left-1 w-2 h-2 bg-amber-300" />
                <span className="absolute -top-1 -right-1 w-2 h-2 bg-amber-300" />
                <span className="absolute -bottom-1 -left-1 w-2 h-2 bg-amber-300" />
                <span className="absolute -bottom-1 -right-1 w-2 h-2 bg-amber-300" />
                <div className="font-display text-lg font-bold tracking-wide text-amber-200 drop-shadow">
                  {qjmLabel.trim() || `JOIN ${(server.name || 'SERVER').toUpperCase()}`}
                </div>
                <div className="mt-0.5 text-[11px] font-mono text-emerald-300 truncate">
                  {qjmShowAddr
                    ? `${qjmHost.trim() || 'your-server.ply.gg'}:${qjmPort || server.port || 7777}`
                    : 'Click to auto-connect'}
                </div>
              </div>
              <p className="text-[11px] text-slate-500 text-center max-w-[260px]">
                In-game adds an animated gold/emerald/cyan halo, diagonal shimmer sweep, hover zoom, and Terraria menu sounds.
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
