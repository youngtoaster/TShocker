import React, { useEffect, useState } from 'react';
import {
  RefreshCw,
  Download,
  ArrowUpCircle,
  CheckCircle2,
  FolderOpen,
  ExternalLink,
  HardDrive,
  AppWindow,
  Power,
  Loader2,
} from 'lucide-react';
import type { DesktopSettings, JobState, SystemInfo, UpdateStatusResponse } from '../types';
import { apiFetch, formatBytes, formatShortDate, openExternalUrl } from '../lib/api';
import BrowserAccessPanel from './BrowserAccessPanel';

interface UpdatesViewProps {
  updates: UpdateStatusResponse | null;
  jobs: JobState[];
  onRefreshUpdates: (force?: boolean) => Promise<void>;
  onStartAppUpdate: () => Promise<void>;
  onInstallAppUpdate: (installerPath: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export default function UpdatesView({
  updates,
  jobs,
  onRefreshUpdates,
  onStartAppUpdate,
  onInstallAppUpdate,
  onNotify,
}: UpdatesViewProps) {
  const [checking, setChecking] = useState(false);
  const [sysInfo, setSysInfo] = useState<SystemInfo | null>(null);
  const [desktopSettings, setDesktopSettings] = useState<DesktopSettings>({
    minimizeToTray: true,
    startWithWindows: false,
    autoCheckUpdates: true,
  });

  useEffect(() => {
    apiFetch<SystemInfo>('/api/system/info').then(setSysInfo).catch(() => {});
    window.tshockerDesktop?.getInfo().then((info) => {
      if (info?.settings) setDesktopSettings(info.settings);
    });
  }, []);

  const handleCheck = async () => {
    setChecking(true);
    try {
      await onRefreshUpdates(true);
      onNotify('Checked GitHub for latest app and server releases.');
    } finally {
      setChecking(false);
    }
  };

  const handleInstallEngine = async (engine: 'vanilla' | 'tshock' | 'tmodloader') => {
    try {
      await apiFetch('/api/updates/server/install', {
        method: 'POST',
        body: JSON.stringify({ engine }),
      });
      const label = engine === 'vanilla' ? 'Official Terraria' : engine === 'tshock' ? 'TShock' : 'tModLoader';
      onNotify(`Started ${label} sync/update. Watch progress below.`);
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleInstallDotnet = async () => {
    try {
      await apiFetch('/api/updates/dotnet/install', {
        method: 'POST',
        body: JSON.stringify({ version: '9.0.4' }),
      });
      onNotify('Installing portable .NET 9 runtime silently.');
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleDownloadAppUpdate = async () => {
    await onStartAppUpdate();
  };

  const updatePref = async (patch: Partial<DesktopSettings>) => {
    if (!window.tshockerDesktop) return;
    const next = await window.tshockerDesktop.updateSettings(patch);
    setDesktopSettings(next);
    onNotify('Desktop preferences saved.');
  };

  const appJob = jobs.find((j) => j.kind === 'app-update' && j.status === 'running');
  const appReadyJob = jobs.find(
    (j) => j.kind === 'app-update' && j.status === 'done' && j.meta?.readyToInstall && j.meta?.installerPath
  );
  const vanillaJob = jobs.find(
    (j) => (j.kind === 'server-install' || j.kind === 'server-update') && j.meta?.engine === 'vanilla' && j.status === 'running'
  );
  const tshockJob = jobs.find(
    (j) => (j.kind === 'server-install' || j.kind === 'server-update') && j.meta?.engine === 'tshock' && j.status === 'running'
  );
  const tmlJob = jobs.find(
    (j) => (j.kind === 'server-install' || j.kind === 'server-update') && j.meta?.engine === 'tmodloader' && j.status === 'running'
  );
  const dotnetJob = jobs.find((j) => j.kind === 'dotnet-install' && j.status === 'running');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-5 border-b border-[#d6d0c4] dark:border-white/10">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#151b17] dark:text-[#e8edf3]">
            Updates &amp; runtime
          </h1>
          <p className="mt-1 text-sm text-[#586058] dark:text-[#8b98a9]">
            Keep TShocker, Terraria dedicated servers (TShock &amp; tModLoader), and the portable .NET runtime up to date with zero popup terminals.
          </p>
        </div>
        <button
          onClick={handleCheck}
          disabled={checking}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
          Check all updates
        </button>
      </div>

      {/* App Auto-Updater */}
      <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3]">
                TShocker desktop app
              </h2>
              <span className="font-mono text-xs text-[#586058] dark:text-[#8b98a9]">
                v{updates?.app.currentVersion || '7.16.1'}
              </span>
              {updates?.app.updateAvailable ? (
                <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                  Update v{updates.app.latest?.version} available
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Up to date
                </span>
              )}
            </div>
            <p className="text-xs text-[#586058] dark:text-[#8b98a9]">
              Checks <span className="font-mono">youngtoaster/TShocker</span> GitHub Releases for new Windows EXE installers.
              {updates?.app.latest?.publishedAt && ` Latest release: ${formatShortDate(updates.app.latest.publishedAt)}.`}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {updates?.app.latest?.htmlUrl && (
              <button
                onClick={() => openExternalUrl(updates.app.latest!.htmlUrl)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Release page
              </button>
            )}
            {appReadyJob ? (
              <button
                onClick={() => onInstallAppUpdate(appReadyJob.meta.installerPath)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Install &amp; restart
              </button>
            ) : updates?.app.updateAvailable ? (
              <button
                onClick={handleDownloadAppUpdate}
                disabled={Boolean(appJob)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
              >
                {appJob ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowUpCircle className="w-3.5 h-3.5" />}
                {appJob ? `Downloading ${Math.round(appJob.percent)}%` : 'Download & install update'}
              </button>
            ) : null}
          </div>
        </div>

        {appJob && (
          <div className="space-y-1.5">
            <div className="h-2 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
              <div className="h-full bg-emerald-500 rounded-full transition-[width] duration-150" style={{ width: `${appJob.percent}%` }} />
            </div>
            <p className="text-xs font-mono text-[#586058] dark:text-[#8b98a9] tabular-nums">
              {appJob.phase} ({formatBytes(appJob.bytesDone)} / {formatBytes(appJob.bytesTotal)})
            </p>
          </div>
        )}

        {updates?.app.latest?.notes && (
          <pre className="p-3.5 rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-xs font-mono text-[#151b17] dark:text-[#c7d1de] whitespace-pre-wrap max-h-40 overflow-y-auto">
            {updates.app.latest.notes}
          </pre>
        )}
      </section>

      {/* Terraria Dedicated Server Engines */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Official Vanilla Terraria */}
        <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 flex flex-col gap-4">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3]">
                Official Terraria
              </h2>
              <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400">
                {updates?.engines.vanilla?.installedOnDisk
                  ? `v${updates.engines.vanilla.installedVersion || 'ready'}`
                  : 'Not installed'}
              </span>
            </div>
            <p className="text-xs text-[#586058] dark:text-[#8b98a9]">
              Matches the latest Steam Terraria client from <span className="font-mono">terraria.org</span> (auto-syncs from Steam if installed).
            </p>
          </div>
          {updates?.engines.vanilla?.latest && (
            <div className="rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] p-3 text-xs space-y-1 tabular-nums">
              <div className="flex justify-between">
                <span className="text-[#586058] dark:text-[#8b98a9]">Latest official</span>
                <span className="font-mono text-[#151b17] dark:text-[#e8edf3]">{updates.engines.vanilla.latest.tag}</span>
              </div>
              {updates.localSteamTerrariaVersion && (
                <div className="flex justify-between">
                  <span className="text-[#586058] dark:text-[#8b98a9]">Your Steam client</span>
                  <span className="font-mono text-emerald-600 dark:text-emerald-400">v{updates.localSteamTerrariaVersion}</span>
                </div>
              )}
            </div>
          )}
          <div className="mt-auto">
            <button
              onClick={() => handleInstallEngine('vanilla')}
              disabled={Boolean(vanillaJob)}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
            >
              {vanillaJob ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              {updates?.engines.vanilla?.installedOnDisk ? 'Sync / update latest Terraria' : 'Install latest Terraria'}
            </button>
          </div>
        </section>

        {/* TShock */}
        <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 flex flex-col gap-4">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3]">
                TShock dedicated server
              </h2>
              <span
                className={`text-xs font-mono ${
                  updates?.engines.tshock.updateAvailable
                    ? 'text-amber-600 dark:text-amber-400'
                    : updates?.engines.tshock.installedOnDisk
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-[#586058] dark:text-[#8b98a9]'
                }`}
              >
                {updates?.engines.tshock.installedOnDisk
                  ? `v${updates.engines.tshock.installedVersion || 'installed'}`
                  : 'Not installed'}
              </span>
            </div>
            <p className="text-xs text-[#586058] dark:text-[#8b98a9]">
              Official vanilla+ server from <span className="font-mono">Pryaxis/TShock</span>. Preserves worlds, SQLite DB, and configs on update.
            </p>
          </div>

          {updates?.engines.tshock.latest && (
            <div className="rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] p-3 text-xs space-y-1 tabular-nums">
              <div className="flex justify-between">
                <span className="text-[#586058] dark:text-[#8b98a9]">Latest release</span>
                <span className="font-mono text-[#151b17] dark:text-[#e8edf3]">{updates.engines.tshock.latest.tag}</span>
              </div>
              {updates.engines.tshock.latest.terrariaVersion && (
                <div className="flex justify-between">
                  <span className="text-[#586058] dark:text-[#8b98a9]">Terraria version</span>
                  <span className="font-mono text-[#151b17] dark:text-[#e8edf3]">
                    {updates.engines.tshock.latest.terrariaVersion}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-[#586058] dark:text-[#8b98a9]">Archive size</span>
                <span className="font-mono text-[#151b17] dark:text-[#e8edf3]">
                  {formatBytes(updates.engines.tshock.latest.assetSize)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#586058] dark:text-[#8b98a9]">Published</span>
                <span className="text-[#151b17] dark:text-[#e8edf3]">
                  {formatShortDate(updates.engines.tshock.latest.publishedAt)}
                </span>
              </div>
            </div>
          )}

          {tshockJob && (
            <div className="space-y-1.5">
              <div className="h-2 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                <div className="h-full bg-emerald-500 rounded-full transition-[width] duration-150" style={{ width: `${tshockJob.percent}%` }} />
              </div>
              <p className="text-xs font-mono text-[#586058] dark:text-[#8b98a9]">{tshockJob.phase}</p>
            </div>
          )}

          <div className="mt-auto flex items-center gap-2">
            <button
              onClick={() => handleInstallEngine('tshock')}
              disabled={Boolean(tshockJob)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
            >
              {tshockJob ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              {updates?.engines.tshock.installedOnDisk
                ? updates.engines.tshock.updateAvailable
                  ? 'Update to latest TShock'
                  : 'Reinstall latest TShock'
                : 'Install latest TShock'}
            </button>
          </div>
        </section>

        {/* tModLoader */}
        <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 flex flex-col gap-4">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3]">
                tModLoader dedicated server
              </h2>
              <span
                className={`text-xs font-mono ${
                  updates?.engines.tmodloader.updateAvailable
                    ? 'text-amber-600 dark:text-amber-400'
                    : updates?.engines.tmodloader.installedOnDisk
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-[#586058] dark:text-[#8b98a9]'
                }`}
              >
                {updates?.engines.tmodloader.installedOnDisk
                  ? `v${updates.engines.tmodloader.installedVersion || 'installed'}`
                  : 'Not installed'}
              </span>
            </div>
            <p className="text-xs text-[#586058] dark:text-[#8b98a9]">
              Required for running online modpacks from <span className="font-mono">tModLoader/tModLoader</span>. Preserves Mods/ and worlds/.
            </p>
          </div>

          {updates?.engines.tmodloader.latest && (
            <div className="rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] p-3 text-xs space-y-1 tabular-nums">
              <div className="flex justify-between">
                <span className="text-[#586058] dark:text-[#8b98a9]">Latest release</span>
                <span className="font-mono text-[#151b17] dark:text-[#e8edf3]">{updates.engines.tmodloader.latest.tag}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#586058] dark:text-[#8b98a9]">Terraria base</span>
                <span className="font-mono text-[#151b17] dark:text-[#e8edf3]">
                  {updates.engines.tmodloader.latest.terrariaVersion || '1.4.4.9'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#586058] dark:text-[#8b98a9]">Archive size</span>
                <span className="font-mono text-[#151b17] dark:text-[#e8edf3]">
                  {formatBytes(updates.engines.tmodloader.latest.assetSize)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#586058] dark:text-[#8b98a9]">Published</span>
                <span className="text-[#151b17] dark:text-[#e8edf3]">
                  {formatShortDate(updates.engines.tmodloader.latest.publishedAt)}
                </span>
              </div>
            </div>
          )}

          {tmlJob && (
            <div className="space-y-1.5">
              <div className="h-2 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                <div className="h-full bg-emerald-500 rounded-full transition-[width] duration-150" style={{ width: `${tmlJob.percent}%` }} />
              </div>
              <p className="text-xs font-mono text-[#586058] dark:text-[#8b98a9]">{tmlJob.phase}</p>
            </div>
          )}

          <div className="mt-auto flex items-center gap-2">
            <button
              onClick={() => handleInstallEngine('tmodloader')}
              disabled={Boolean(tmlJob)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
            >
              {tmlJob ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              {updates?.engines.tmodloader.installedOnDisk
                ? updates.engines.tmodloader.updateAvailable
                  ? 'Update to latest tModLoader'
                  : 'Reinstall latest tModLoader'
                : 'Install latest tModLoader'}
            </button>
          </div>
        </section>
      </div>

      {/* Runtime & Desktop Tray Settings */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[#586058] dark:text-[#8b98a9]" />
              <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">Runtime &amp; storage</h2>
            </div>
            <span className={`text-xs font-mono ${updates?.dotnetReady ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
              {updates?.dotnetReady ? '.NET ready' : '.NET missing'}
            </span>
          </div>

          <div className="space-y-2 text-xs text-[#586058] dark:text-[#8b98a9]">
            <div className="flex justify-between gap-4">
              <span>App data folder</span>
              <span className="font-mono text-[#151b17] dark:text-[#e8edf3] truncate">{sysInfo?.dataRoot || 'data'}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span>SteamCMD helper</span>
              <span className="font-mono text-[#151b17] dark:text-[#e8edf3]">
                {sysInfo?.steamCmdInstalled ? 'Installed (silent)' : 'Downloads on demand'}
              </span>
            </div>
            <div className="flex justify-between gap-4">
              <span>Local Steam libraries</span>
              <span className="font-mono text-[#151b17] dark:text-[#e8edf3]">
                {sysInfo?.localSteamWorkshopDirs.length ?? 0} detected
              </span>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              onClick={handleInstallDotnet}
              disabled={Boolean(dotnetJob)}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer disabled:opacity-50"
            >
              {dotnetJob ? `Installing .NET ${Math.round(dotnetJob.percent)}%` : 'Install portable .NET 9'}
            </button>
            {sysInfo?.dataRoot && window.tshockerDesktop?.openFolder && (
              <button
                onClick={() => window.tshockerDesktop?.openFolder(sysInfo.dataRoot)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Open data folder
              </button>
            )}
          </div>
        </section>

        <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <AppWindow className="w-4 h-4 text-[#586058] dark:text-[#8b98a9]" />
            <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">Windows tray &amp; startup</h2>
          </div>

          {!window.tshockerDesktop ? (
            <p className="text-xs text-[#586058] dark:text-[#8b98a9]">
              Tray settings are active when running the installed TShocker Windows EXE app.
            </p>
          ) : (
            <div className="space-y-3">
              <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                <span className="text-[#151b17] dark:text-[#e8edf3]">Minimize to system tray when closing window</span>
                <input
                  type="checkbox"
                  checked={desktopSettings.minimizeToTray}
                  onChange={(e) => updatePref({ minimizeToTray: e.target.checked })}
                  className="accent-emerald-600 w-4 h-4"
                />
              </label>
              <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                <span className="text-[#151b17] dark:text-[#e8edf3]">Start TShocker with Windows</span>
                <input
                  type="checkbox"
                  checked={desktopSettings.startWithWindows}
                  onChange={(e) => updatePref({ startWithWindows: e.target.checked })}
                  className="accent-emerald-600 w-4 h-4"
                />
              </label>
              <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                <span className="text-[#151b17] dark:text-[#e8edf3]">Auto-check GitHub for updates on launch</span>
                <input
                  type="checkbox"
                  checked={desktopSettings.autoCheckUpdates}
                  onChange={(e) => updatePref({ autoCheckUpdates: e.target.checked })}
                  className="accent-emerald-600 w-4 h-4"
                />
              </label>

              <div className="pt-2 flex flex-wrap gap-2">
                <button
                  onClick={() => window.tshockerDesktop?.minimizeToTray()}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
                >
                  Hide to tray now
                </button>
                <button
                  onClick={() => window.tshockerDesktop?.quitApp()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                >
                  <Power className="w-3.5 h-3.5" />
                  Quit &amp; stop servers
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Browser Access (LAN / Phone Control Panel) */}
      <BrowserAccessPanel onNotify={onNotify} />
    </div>
  );
}
