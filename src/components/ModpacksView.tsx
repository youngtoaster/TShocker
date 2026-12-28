import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  RefreshCw,
  Download,
  ArrowUpCircle,
  ExternalLink,
  FolderOpen,
  Heart,
  Eye,
  Package,
  Trash2,
  CheckCircle2,
  X,
  Plus,
  Loader2,
  Upload,
  Lock,
} from 'lucide-react';
import type {
  InstalledModpackRecord,
  JobState,
  ModpackModItem,
  OnlineModpack,
  ServerDetail,
} from '../types';
import { apiFetch, formatBytes, formatCompactNumber, formatShortDate, openExternalUrl } from '../lib/api';

interface ModpacksViewProps {
  server: ServerDetail;
  jobs: JobState[];
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export default function ModpacksView({ server, jobs, onRefresh, onNotify }: ModpacksViewProps) {
  const [subTab, setSubTab] = useState<'browse' | 'installed' | 'local'>('browse');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'toprated' | 'trend' | 'mostrecent'>('toprated');
  const [page, setPage] = useState(1);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [onlinePacks, setOnlinePacks] = useState<OnlineModpack[]>([]);
  const [catalogError, setCatalogError] = useState('');

  const [installedPacks, setInstalledPacks] = useState<InstalledModpackRecord[]>([]);
  const [localTmods, setLocalTmods] = useState<string[]>([]);
  const [enabledMods, setEnabledMods] = useState<string[]>([]);
  const [localSearch, setLocalSearch] = useState('');
  const [localPackFilter, setLocalPackFilter] = useState<string>('all');
  const [savingEnabled, setSavingEnabled] = useState(false);
  const [modsDir, setModsDir] = useState('');
  const [steamWorkshopDirs, setSteamWorkshopDirs] = useState<string[]>([]);
  const [checkingUpdates, setCheckingUpdates] = useState(false);

  // Direct install by Steam Workshop collection ID or URL
  const [directInput, setDirectInput] = useState('');

  // Inspector drawer
  const [inspectPack, setInspectPack] = useState<OnlineModpack | null>(null);
  const [inspectMods, setInspectMods] = useState<ModpackModItem[]>([]);
  const [loadingInspect, setLoadingInspect] = useState(false);

  // Optional SteamCMD auth dialog (credentials sent in memory only)
  const [authModal, setAuthModal] = useState<{ packId: string; title: string; isUpdate: boolean } | null>(null);
  const [steamUser, setSteamUser] = useState('');
  const [steamPass, setSteamPass] = useState('');
  const [steamGuard, setSteamGuard] = useState('');

  const activeModpackJobs = jobs.filter(
    (j) => (j.kind === 'modpack-install' || j.kind === 'modpack-update') && j.status === 'running'
  );

  const loadInstalled = useCallback(async () => {
    try {
      const res = await apiFetch<{
        modpacks: InstalledModpackRecord[];
        localTmods: string[];
        enabledMods?: string[];
        modsDir: string;
        localSteamWorkshopDirs: string[];
      }>(`/api/servers/${server.id}/modpacks`);
      setInstalledPacks(res.modpacks);
      setLocalTmods(res.localTmods);
      setEnabledMods(res.enabledMods || []);
      setModsDir(res.modsDir);
      setSteamWorkshopDirs(res.localSteamWorkshopDirs || []);
    } catch (err: any) {
      onNotify(err.message || 'Failed to load installed modpacks', 'error');
    }
  }, [server.id, onNotify]);

  const loadOnline = useCallback(
    async (opts?: { q?: string; s?: 'toprated' | 'trend' | 'mostrecent'; p?: number; force?: boolean }) => {
      setLoadingCatalog(true);
      setCatalogError('');
      try {
        const qVal = opts?.q ?? query;
        const sVal = opts?.s ?? sort;
        const pVal = opts?.p ?? page;
        const qs = new URLSearchParams({
          q: qVal,
          sort: sVal,
          page: String(pVal),
          ...(opts?.force ? { force: '1' } : {}),
        });
        const res = await apiFetch<{ modpacks: OnlineModpack[] }>(`/api/modpacks/online?${qs.toString()}`);
        setOnlinePacks(res.modpacks);
      } catch (err: any) {
        setCatalogError(err.message || 'Could not reach Steam Workshop catalog');
      } finally {
        setLoadingCatalog(false);
      }
    },
    [query, sort, page]
  );

  useEffect(() => {
    loadInstalled();
    loadOnline();
  }, [server.id]);

  // Reload installed list whenever a modpack job finishes
  const finishedModpackKey = jobs
    .filter((j) => (j.kind === 'modpack-install' || j.kind === 'modpack-update') && j.status === 'done')
    .map((j) => j.id)
    .join(',');
  useEffect(() => {
    if (finishedModpackKey) loadInstalled();
  }, [finishedModpackKey, loadInstalled]);

  const openInspector = async (pack: OnlineModpack) => {
    setInspectPack(pack);
    setInspectMods([]);
    setLoadingInspect(true);
    try {
      const res = await apiFetch<{ modpack: OnlineModpack; mods: ModpackModItem[] }>(
        `/api/modpacks/online/${encodeURIComponent(pack.id)}`
      );
      setInspectPack(res.modpack);
      setInspectMods(res.mods);
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setLoadingInspect(false);
    }
  };

  const triggerInstall = async (
    collectionId: string,
    title: string,
    isUpdate: boolean,
    auth?: { steamUser?: string; steamPass?: string; steamGuard?: string }
  ) => {
    try {
      await apiFetch(`/api/servers/${server.id}/modpacks/install`, {
        method: 'POST',
        body: JSON.stringify({
          collectionId,
          isUpdate,
          useSteamCmd: true,
          ...(auth || {}),
        }),
      });
      onNotify(`${isUpdate ? 'Updating' : 'Installing'} "${title}". Watch progress below.`);
      setAuthModal(null);
      setSteamPass('');
      setSteamGuard('');
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdates(true);
    try {
      const res = await apiFetch<{ modpacks: InstalledModpackRecord[] }>(
        `/api/servers/${server.id}/modpacks/check-updates`,
        { method: 'POST' }
      );
      setInstalledPacks(res.modpacks);
      const count = res.modpacks.filter((m) => m.updateAvailable).length;
      onNotify(
        count > 0 ? `${count} modpack update(s) available.` : 'All installed modpacks are up to date.'
      );
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleActivate = async (packId: string) => {
    try {
      const res = await apiFetch<{ modpacks: InstalledModpackRecord[]; enabledMods?: string[] }>(
        `/api/servers/${server.id}/modpacks/${packId}/activate`,
        { method: 'POST' }
      );
      setInstalledPacks(res.modpacks);
      if (Array.isArray(res.enabledMods)) setEnabledMods(res.enabledMods);
      onNotify('Activated modpack and updated enabled.json');
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleTogglePack = async (packId: string, nextEnabled: boolean, title: string) => {
    try {
      const res = await apiFetch<{ modpacks: InstalledModpackRecord[]; enabledMods: string[]; active: boolean; count: number }>(
        `/api/servers/${server.id}/modpacks/${packId}/toggle`,
        { method: 'POST', body: JSON.stringify({ enabled: nextEnabled }) }
      );
      setInstalledPacks(res.modpacks);
      setEnabledMods(res.enabledMods);
      onNotify(`${res.active ? 'Enabled' : 'Disabled'} "${title}" (${res.count} mods).`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleRemove = async (packId: string, title: string, fileCount: number) => {
    const confirmed = window.confirm(
      `Delete modpack "${title}" and remove its ${fileCount} .tmod file(s) from this server?\n\nShared mods still used by another installed modpack will be kept.`
    );
    if (!confirmed) return;
    try {
      const res = await apiFetch<{ modpacks: InstalledModpackRecord[]; deletedCount: number; keptSharedCount: number }>(
        `/api/servers/${server.id}/modpacks/${packId}`,
        { method: 'DELETE' }
      );
      setInstalledPacks(res.modpacks);
      loadInstalled();
      onNotify(
        `Deleted "${title}" (${res.deletedCount} .tmod file(s) removed` +
          (res.keptSharedCount ? `, ${res.keptSharedCount} shared kept` : '') +
          ').'
      );
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleImportLocalFiles = async () => {
    if (!window.tshockerDesktop?.pickFiles) {
      onNotify('Open the Mods folder directly to drop in .tmod files.', 'error');
      return;
    }
    const files = await window.tshockerDesktop.pickFiles({
      title: 'Select .tmod files to install',
      filters: [{ name: 'tModLoader Mods', extensions: ['tmod'] }],
    });
    if (!files.length) return;
    try {
      const res = await apiFetch<{ copied: string[] }>(`/api/servers/${server.id}/modpacks/import-tmods`, {
        method: 'POST',
        body: JSON.stringify({ filePaths: files }),
      });
      onNotify(`Imported ${res.copied.length} mod file(s) into Mods/`);
      loadInstalled();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const getInstalled = (id: string) => installedPacks.find((m) => m.id === id);
  const getRunningJobFor = (id: string) => activeModpackJobs.find((j) => j.meta?.modpackId === id);
  const updateCount = installedPacks.filter((p) => p.updateAvailable).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 pb-5 border-b border-[#d6d0c4] dark:border-white/10">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#151b17] dark:text-[#e8edf3]">
            Modpacks
          </h1>
          <p className="mt-1 text-sm text-[#586058] dark:text-[#8b98a9]">
            Browse live tModLoader Steam Workshop modpacks, inspect metadata, install mods into{' '}
            <span className="font-medium text-[#151b17] dark:text-[#e8edf3]">{server.name}</span>, and update packs in place.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#eae6dd] dark:bg-[#131922] self-start lg:self-auto">
          {(
            [
              { id: 'browse', label: 'Browse online' },
              {
                id: 'installed',
                label: `Installed (${installedPacks.length})${updateCount ? ` · ${updateCount} update` : ''}`,
              },
              { id: 'local', label: `Local mods (${localTmods.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setSubTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                subTab === tab.id
                  ? 'bg-[#fbfaf7] dark:bg-[#1e2736] text-[#151b17] dark:text-white shadow-xs'
                  : 'text-[#586058] dark:text-[#8b98a9] hover:text-[#151b17] dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Engine notice if realm is on TShock */}
      {server.engine !== 'tmodloader' && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <span>
            This realm is currently set to <strong>TShock</strong>. Modpacks run on the{' '}
            <strong>tModLoader</strong> engine. Switch this realm to tModLoader whenever you are ready to launch modded.
          </span>
          <button
            onClick={async () => {
              try {
                await apiFetch(`/api/servers/${server.id}/engine`, {
                  method: 'PUT',
                  body: JSON.stringify({ engine: 'tmodloader' }),
                });
                onNotify('Switched realm engine to tModLoader.');
                onRefresh();
              } catch (err: any) {
                onNotify(err.message, 'error');
              }
            }}
            className="px-3 py-1.5 rounded-md font-medium bg-amber-600 hover:bg-amber-500 text-white cursor-pointer whitespace-nowrap"
          >
            Switch to tModLoader
          </button>
        </div>
      )}

      {/* BROWSE ONLINE TAB */}
      {subTab === 'browse' && (
        <div className="space-y-5">
          {/* Search + Sort + Direct Install */}
          <div className="flex flex-col xl:flex-row gap-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setPage(1);
                loadOnline({ q: query, s: sort, p: 1 });
              }}
              className="flex-1 flex gap-2"
            >
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#586058] dark:text-[#8b98a9] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search online modpacks (Calamity, Fargo, Thorium...)"
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] text-[#151b17] dark:text-[#e8edf3] focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
                />
              </div>
              <select
                value={sort}
                onChange={(e) => {
                  const s = e.target.value as 'toprated' | 'trend' | 'mostrecent';
                  setSort(s);
                  setPage(1);
                  loadOnline({ q: query, s, p: 1 });
                }}
                className="px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] text-[#151b17] dark:text-[#e8edf3]"
                aria-label="Sort modpacks"
              >
                <option value="toprated">Most popular</option>
                <option value="trend">Trending</option>
                <option value="mostrecent">Recently updated</option>
              </select>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer whitespace-nowrap"
              >
                Search
              </button>
              <button
                type="button"
                onClick={() => loadOnline({ force: true })}
                className="px-3 py-2 rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] text-[#586058] dark:text-[#8b98a9] hover:text-[#151b17] dark:hover:text-white cursor-pointer"
                aria-label="Refresh online modpacks"
              >
                <RefreshCw className={`w-4 h-4 ${loadingCatalog ? 'animate-spin' : ''}`} />
              </button>
            </form>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!directInput.trim()) return;
                triggerInstall(directInput.trim(), `Workshop #${directInput.trim()}`, false);
                setDirectInput('');
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={directInput}
                onChange={(e) => setDirectInput(e.target.value)}
                placeholder="Paste Workshop ID or URL"
                className="w-56 px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] text-[#151b17] dark:text-[#e8edf3]"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] text-[#151b17] dark:text-[#e8edf3] hover:bg-[#eae6dd] dark:hover:bg-[#1b2431] cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Install ID
              </button>
            </form>
          </div>

          {catalogError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 text-sm text-rose-700 dark:text-rose-200">
              {catalogError}
            </div>
          )}

          {loadingCatalog && onlinePacks.length === 0 ? (
            <div className="py-16 text-center text-sm text-[#586058] dark:text-[#8b98a9] flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading live modpacks from Steam Workshop...
            </div>
          ) : onlinePacks.length === 0 ? (
            <div className="py-16 text-center text-sm text-[#586058] dark:text-[#8b98a9] border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922]">
              No modpacks matched your search. Try another keyword or paste a Steam Workshop collection ID directly.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {onlinePacks.map((pack) => {
                const inst = getInstalled(pack.id);
                const job = getRunningJobFor(pack.id);
                const hasUpdate = inst && new Date(pack.timeUpdated).getTime() > new Date(inst.remoteTimeUpdated).getTime() + 1000;

                return (
                  <article
                    key={pack.id}
                    className="flex flex-col rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => openInspector(pack)}
                      className="relative h-36 w-full bg-[#0f141c] overflow-hidden text-left cursor-pointer"
                    >
                      {pack.previewUrl ? (
                        <img
                          src={pack.previewUrl}
                          alt={pack.title}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[#8b98a9]">
                          <Package className="w-8 h-8" />
                        </div>
                      )}
                      <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/80 to-transparent" />
                      <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-xs font-mono text-white/95 tabular-nums">
                        <span>{pack.modCount} mods</span>
                        <span>{formatShortDate(pack.timeUpdated)}</span>
                      </div>
                    </button>

                    <div className="flex-1 flex flex-col p-4 gap-3">
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => openInspector(pack)}
                            className="font-display text-base font-semibold text-[#151b17] dark:text-[#e8edf3] hover:text-emerald-600 dark:hover:text-emerald-400 text-left line-clamp-1 cursor-pointer"
                          >
                            {pack.title}
                          </button>
                          {inst && (
                            <span
                              className={`text-[11px] font-mono shrink-0 ${
                                hasUpdate ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {hasUpdate ? 'Update' : 'Installed'}
                            </span>
                          )}
                        </div>
                        <p className="text-xs leading-relaxed text-[#586058] dark:text-[#8b98a9] line-clamp-2 min-h-[34px]">
                          {pack.summary || 'tModLoader Workshop collection'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-[#586058] dark:text-[#8b98a9] tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Heart className="w-3.5 h-3.5" />
                          {formatCompactNumber(pack.favorited)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Eye className="w-3.5 h-3.5" />
                          {formatCompactNumber(pack.views)}
                        </span>
                        <span className="font-mono text-[11px]">#{pack.id}</span>
                      </div>

                      {pack.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {pack.tags.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="px-2 py-0.5 text-[11px] rounded-md bg-[#eae6dd] dark:bg-white/6 text-[#586058] dark:text-[#9aa7b8]"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}

                      {job && (
                        <div className="space-y-1 pt-1">
                          <div className="flex items-center justify-between text-[11px] text-[#586058] dark:text-[#8b98a9]">
                            <span className="truncate">{job.phase}</span>
                            <span className="font-mono tabular-nums">{Math.round(job.percent)}%</span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                            <div
                              className="h-full bg-emerald-500 rounded-full transition-[width] duration-150"
                              style={{ width: `${job.percent}%` }}
                            />
                          </div>
                        </div>
                      )}

                      <div className="mt-auto pt-2 flex items-center gap-2">
                        {inst && hasUpdate ? (
                          <button
                            onClick={() => triggerInstall(pack.id, pack.title, true)}
                            disabled={Boolean(job)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-amber-600 hover:bg-amber-500 text-white cursor-pointer disabled:opacity-50"
                          >
                            <ArrowUpCircle className="w-3.5 h-3.5" />
                            Update modpack
                          </button>
                        ) : (
                          <button
                            onClick={() => triggerInstall(pack.id, pack.title, Boolean(inst))}
                            disabled={Boolean(job)}
                            className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg cursor-pointer disabled:opacity-50 ${
                              inst
                                ? 'border border-[#d6d0c4] dark:border-white/15 text-[#151b17] dark:text-[#e8edf3] hover:bg-[#eae6dd] dark:hover:bg-white/5'
                                : 'bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white'
                            }`}
                          >
                            <Download className="w-3.5 h-3.5" />
                            {job ? 'Working...' : inst ? 'Re-sync pack' : 'Install modpack'}
                          </button>
                        )}
                        <button
                          onClick={() => openInspector(pack)}
                          className="px-3 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 text-[#151b17] dark:text-[#e8edf3] hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
                        >
                          Details
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          {onlinePacks.length > 0 && (
            <div className="flex items-center justify-between pt-2">
              <button
                onClick={() => {
                  const prev = Math.max(1, page - 1);
                  setPage(prev);
                  loadOnline({ p: prev });
                }}
                disabled={page <= 1 || loadingCatalog}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] disabled:opacity-40 cursor-pointer"
              >
                Previous page
              </button>
              <span className="font-mono text-xs text-[#586058] dark:text-[#8b98a9] tabular-nums">Page {page}</span>
              <button
                onClick={() => {
                  const next = page + 1;
                  setPage(next);
                  loadOnline({ p: next });
                }}
                disabled={loadingCatalog}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] disabled:opacity-40 cursor-pointer"
              >
                Next page
              </button>
            </div>
          )}
        </div>
      )}

      {/* INSTALLED MODPACKS TAB */}
      {subTab === 'installed' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#586058] dark:text-[#8b98a9]">
              Local Steam libraries detected: <span className="font-mono">{steamWorkshopDirs.length}</span>
              {modsDir && (
                <>
                  {' '}· Target folder: <span className="font-mono">{modsDir}</span>
                </>
              )}
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={async () => {
                  try {
                    const res = await apiFetch<{ replaced: number; kept: number }>(
                      `/api/servers/${server.id}/modpacks/repair`,
                      { method: 'POST' }
                    );
                    onNotify(`Repaired ${res.replaced} mod(s) to latest 1.4.4 build (${res.kept} already current).`);
                    loadInstalled();
                  } catch (err: any) {
                    onNotify(err.message, 'error');
                  }
                }}
                disabled={installedPacks.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Repair 1.4.4 versions
              </button>
              {modsDir && window.tshockerDesktop?.openFolder && (
                <button
                  onClick={() => window.tshockerDesktop?.openFolder(modsDir)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Open folder
                </button>
              )}
              <button
                onClick={handleCheckUpdates}
                disabled={checkingUpdates || installedPacks.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdates ? 'animate-spin' : ''}`} />
                Check for updates
              </button>
            </div>
          </div>

          {installedPacks.length === 0 ? (
            <div className="py-16 text-center rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] space-y-3">
              <Package className="w-8 h-8 text-[#586058] dark:text-[#8b98a9] mx-auto" />
              <p className="text-sm text-[#586058] dark:text-[#8b98a9]">No modpacks installed on this realm yet.</p>
              <button
                onClick={() => setSubTab('browse')}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-700 dark:bg-emerald-600 text-white cursor-pointer"
              >
                Browse online modpacks
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {installedPacks.map((pack) => {
                const job = getRunningJobFor(pack.id);
                return (
                  <div
                    key={pack.id}
                    className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-4 flex flex-col lg:flex-row lg:items-center gap-4"
                  >
                    <div className="w-24 h-16 rounded-lg overflow-hidden bg-[#0f141c] shrink-0">
                      {pack.previewUrl ? (
                        <img src={pack.previewUrl} alt={pack.title} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[#8b98a9]">
                          <Package className="w-5 h-5" />
                        </div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-base font-semibold text-[#151b17] dark:text-[#e8edf3]">
                          {pack.title}
                        </h3>
                        {pack.active && (
                          <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Active
                          </span>
                        )}
                        {pack.updateAvailable && (
                          <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                            Update available
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#586058] dark:text-[#8b98a9] tabular-nums">
                        {pack.installedModFiles.length}/{pack.modCount} .tmod files synced · Updated{' '}
                        {formatShortDate(pack.remoteTimeUpdated)}
                        {pack.missingMods.length > 0 && ` · ${pack.missingMods.length} awaiting Steam login`}
                      </p>
                      {job && (
                        <div className="pt-1 space-y-1 max-w-md">
                          <div className="h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                            <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${job.percent}%` }} />
                          </div>
                          <p className="text-[11px] text-[#586058] dark:text-[#8b98a9]">{job.phase}</p>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={pack.active}
                        onClick={() => handleTogglePack(pack.id, !pack.active, pack.title)}
                        title={pack.active ? 'Disable modpack mods' : 'Enable modpack mods'}
                        className={`inline-flex items-center gap-2 px-2.5 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                          pack.active
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-[#d6d0c4] dark:border-white/10 text-[#586058] dark:text-[#8b98a9] hover:text-[#151b17] dark:hover:text-white'
                        }`}
                      >
                        <span
                          className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                            pack.active ? 'bg-emerald-600' : 'bg-slate-400/50 dark:bg-white/20'
                          }`}
                        >
                          <span
                            className={`inline-block h-3 w-3 rounded-full bg-white transition-transform ${
                              pack.active ? 'translate-x-3.5' : 'translate-x-0.5'
                            }`}
                          />
                        </span>
                        {pack.active ? 'Enabled' : 'Disabled'}
                      </button>
                      <button
                        onClick={() => triggerInstall(pack.id, pack.title, true)}
                        disabled={Boolean(job)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer disabled:opacity-50 ${
                          pack.updateAvailable
                            ? 'bg-amber-600 hover:bg-amber-500 text-white'
                            : 'border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5'
                        }`}
                      >
                        <ArrowUpCircle className="w-3.5 h-3.5" />
                        Update to latest
                      </button>
                      {pack.missingMods.length > 0 && (
                        <button
                          onClick={() => setAuthModal({ packId: pack.id, title: pack.title, isUpdate: true })}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          Steam login sync
                        </button>
                      )}
                      {!pack.active && (
                        <button
                          onClick={() => handleActivate(pack.id)}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 cursor-pointer"
                          title="Enable only this modpack's mods"
                        >
                          Only this
                        </button>
                      )}
                      <button
                        onClick={() => handleRemove(pack.id, pack.title, pack.installedModFiles.length)}
                        className="p-1.5 rounded-lg border border-[#d6d0c4] dark:border-white/10 text-[#586058] hover:text-rose-500 cursor-pointer"
                        aria-label="Remove modpack"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* LOCAL MODS TAB */}
      {subTab === 'local' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">Local .tmod directory</h2>
              <p className="font-mono text-xs text-[#586058] dark:text-[#8b98a9] break-all">{modsDir || 'Server Mods folder'}</p>
            </div>
            <div className="flex items-center gap-2">
              {window.tshockerDesktop?.pickFiles && (
                <button
                  onClick={handleImportLocalFiles}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import .tmod files
                </button>
              )}
              {modsDir && window.tshockerDesktop?.openFolder && (
                <button
                  onClick={() => window.tshockerDesktop?.openFolder(modsDir)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Open folder
                </button>
              )}
            </div>
          </div>

          {/* Enabled Installed Modpacks shown directly inside Mod List */}
          {(() => {
            const enabledPacks = installedPacks.filter((p) => p.active);
            const activePackFilterObj = localPackFilter !== 'all' ? installedPacks.find((p) => p.id === localPackFilter) : null;
            const packFilterSet = activePackFilterObj
              ? new Set(activePackFilterObj.installedModFiles.map((f) => f.toLowerCase()))
              : null;
            const fileToPackNames = new Map<string, string[]>();
            for (const pack of installedPacks) {
              for (const f of pack.installedModFiles) {
                const k = f.toLowerCase();
                const list = fileToPackNames.get(k) || [];
                list.push(pack.title);
                fileToPackNames.set(k, list);
              }
            }
            const enabledLower = new Set(enabledMods.map((m) => m.toLowerCase()));
            const filteredMods = localTmods.filter((f) => {
              if (packFilterSet && !packFilterSet.has(f.toLowerCase())) return false;
              if (localSearch.trim() && !f.toLowerCase().includes(localSearch.trim().toLowerCase())) return false;
              return true;
            });

            return (
              <>
                {enabledPacks.length > 0 && (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-emerald-500/20 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                        <Package className="w-3.5 h-3.5" />
                        Enabled modpacks ({enabledPacks.length})
                      </span>
                      {localPackFilter !== 'all' && (
                        <button
                          type="button"
                          onClick={() => setLocalPackFilter('all')}
                          className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer"
                        >
                          Show all mods
                        </button>
                      )}
                    </div>
                    <div className="divide-y divide-emerald-500/15">
                      {enabledPacks.map((pack) => {
                        const packNames = pack.installedModFiles.map((f) => f.replace(/\.tmod$/i, ''));
                        const enCount = packNames.filter((n) => enabledLower.has(n.toLowerCase())).length;
                        const isFiltered = localPackFilter === pack.id;
                        return (
                          <div
                            key={pack.id}
                            className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              <div className="min-w-0">
                                <p className="font-medium text-[#151b17] dark:text-[#e8edf3] truncate">{pack.title}</p>
                                <p className="font-mono text-[11px] text-[#586058] dark:text-[#8b98a9] tabular-nums">
                                  Modpack · {enCount}/{pack.installedModFiles.length} mods enabled
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => setLocalPackFilter(isFiltered ? 'all' : pack.id)}
                                className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer ${
                                  isFiltered
                                    ? 'border-emerald-500 bg-emerald-600 text-white'
                                    : 'border-[#d6d0c4] dark:border-white/10 text-[#151b17] dark:text-[#e8edf3] hover:bg-black/5 dark:hover:bg-white/5'
                                }`}
                              >
                                {isFiltered ? 'Showing pack mods' : 'Filter mods'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleTogglePack(pack.id, false, pack.title)}
                                className="px-2.5 py-1 rounded-md border border-[#d6d0c4] dark:border-white/10 text-[11px] text-[#586058] dark:text-[#8b98a9] hover:text-rose-500 hover:border-rose-500/40 cursor-pointer"
                              >
                                Disable
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden">
                  {localTmods.length === 0 ? (
                    <div className="p-10 text-center text-sm text-[#586058] dark:text-[#8b98a9]">
                      No .tmod files present yet. Install a modpack from the Browse tab or import local .tmod files.
                    </div>
                  ) : (
                    <>
                      <div className="px-4 py-3 border-b border-[#d6d0c4] dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={localSearch}
                            onChange={(e) => setLocalSearch(e.target.value)}
                            placeholder="Filter mods..."
                            className="px-3 py-1.5 text-xs rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] w-56"
                          />
                          {installedPacks.length > 0 && (
                            <select
                              value={localPackFilter}
                              onChange={(e) => setLocalPackFilter(e.target.value)}
                              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                              aria-label="Filter by modpack"
                            >
                              <option value="all">All installed mods</option>
                              {installedPacks.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.title}{p.active ? ' (enabled)' : ''}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-mono text-[#586058] dark:text-[#8b98a9] tabular-nums">
                            {enabledMods.length} / {localTmods.length} enabled
                          </span>
                          <button
                            onClick={() => setEnabledMods(localTmods.map((f) => f.replace(/\.tmod$/i, '')))}
                            className="px-2.5 py-1 rounded border border-[#d6d0c4] dark:border-white/10 cursor-pointer"
                          >
                            Enable all
                          </button>
                          <button
                            onClick={() => setEnabledMods([])}
                            className="px-2.5 py-1 rounded border border-[#d6d0c4] dark:border-white/10 cursor-pointer"
                          >
                            Disable all
                          </button>
                          <button
                            disabled={savingEnabled}
                            onClick={async () => {
                              setSavingEnabled(true);
                              try {
                                await apiFetch(`/api/servers/${server.id}/modpacks/enabled`, {
                                  method: 'PUT',
                                  body: JSON.stringify({ enabledMods }),
                                });
                                onNotify(`Saved enabled.json (${enabledMods.length} enabled). Restart server to apply.`);
                                loadInstalled();
                              } catch (err: any) {
                                onNotify(err.message, 'error');
                              } finally {
                                setSavingEnabled(false);
                              }
                            }}
                            className="px-3 py-1 rounded font-medium bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 text-white cursor-pointer disabled:opacity-50"
                          >
                            {savingEnabled ? 'Saving...' : 'Save enabled.json'}
                          </button>
                        </div>
                      </div>
                      <div className="divide-y divide-[#eae6dd] dark:divide-white/8 max-h-[520px] overflow-y-auto">
                        {filteredMods.map((file) => {
                          const modName = file.replace(/\.tmod$/i, '');
                          const checked = enabledMods.includes(modName);
                          const ownerPacks = fileToPackNames.get(file.toLowerCase()) || [];
                          return (
                            <label
                              key={file}
                              className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs font-mono cursor-pointer hover:bg-[#eae6dd]/40 dark:hover:bg-white/4"
                            >
                              <span className="flex items-center gap-3 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    setEnabledMods((prev) =>
                                      e.target.checked
                                        ? Array.from(new Set([...prev, modName]))
                                        : prev.filter((x) => x !== modName)
                                    );
                                  }}
                                  className="accent-emerald-600 w-4 h-4 shrink-0"
                                />
                                <span className={`truncate ${checked ? 'text-[#151b17] dark:text-[#e8edf3]' : 'text-[#586058] dark:text-[#6f7e91] line-through'}`}>
                                  {file}
                                </span>
                                {ownerPacks.length > 0 && (
                                  <span className="font-sans text-[10px] px-1.5 py-0.5 rounded bg-[#eae6dd] dark:bg-white/8 text-[#586058] dark:text-[#9aa7b8] truncate max-w-[160px] shrink-0">
                                    {ownerPacks[0]}
                                  </span>
                                )}
                              </span>
                              <span className={`shrink-0 ${checked ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#586058] dark:text-[#6f7e91]'}`}>
                                {checked ? 'Enabled' : 'Disabled'}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              </>
            );
          })()}
        </div>
      )}

      {/* MODPACK INSPECTOR DRAWER */}
      {inspectPack && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-2xl h-full bg-[#fbfaf7] dark:bg-[#10161f] border-l border-[#d6d0c4] dark:border-white/10 flex flex-col">
            <div className="px-6 py-4 border-b border-[#d6d0c4] dark:border-white/10 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3] truncate">
                  {inspectPack.title}
                </h2>
                <p className="text-xs font-mono text-[#586058] dark:text-[#8b98a9] tabular-nums">
                  Workshop #{inspectPack.id} · {inspectPack.modCount} mods · Updated {formatShortDate(inspectPack.timeUpdated)}
                </p>
              </div>
              <button
                onClick={() => setInspectPack(null)}
                className="p-1.5 rounded-lg text-[#586058] hover:text-[#151b17] dark:hover:text-white cursor-pointer"
                aria-label="Close inspector"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {inspectPack.previewUrl && (
                <img
                  src={inspectPack.previewUrl}
                  alt={inspectPack.title}
                  className="w-full h-48 object-cover rounded-xl border border-[#d6d0c4] dark:border-white/10"
                />
              )}

              <div className="flex flex-wrap items-center gap-4 text-xs text-[#586058] dark:text-[#8b98a9] tabular-nums">
                <span className="inline-flex items-center gap-1">
                  <Heart className="w-3.5 h-3.5" /> {inspectPack.favorited.toLocaleString()} favorites
                </span>
                <span className="inline-flex items-center gap-1">
                  <Eye className="w-3.5 h-3.5" /> {inspectPack.views.toLocaleString()} views
                </span>
                <button
                  onClick={() => openExternalUrl(inspectPack.sourceUrl)}
                  className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Open on Steam Workshop
                </button>
              </div>

              {inspectPack.description && (
                <p className="text-xs leading-relaxed text-[#151b17] dark:text-[#c7d1de] whitespace-pre-line">
                  {inspectPack.description.slice(0, 1400)}
                </p>
              )}

              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">
                  Included mods ({inspectMods.length || inspectPack.modCount})
                </h3>
                {loadingInspect ? (
                  <div className="py-8 text-center text-xs text-[#586058] dark:text-[#8b98a9] flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Fetching mod metadata...
                  </div>
                ) : (
                  <div className="rounded-xl border border-[#d6d0c4] dark:border-white/10 divide-y divide-[#eae6dd] dark:divide-white/8 overflow-hidden">
                    {inspectMods.map((mod) => (
                      <div key={mod.id} className="p-3 flex items-center gap-3 bg-[#f3f1ec]/60 dark:bg-[#131922]">
                        {mod.previewUrl ? (
                          <img src={mod.previewUrl} alt="" className="w-10 h-10 rounded-md object-cover shrink-0" />
                        ) : (
                          <div className="w-10 h-10 rounded-md bg-black/10 dark:bg-white/10 shrink-0 flex items-center justify-center">
                            <Package className="w-4 h-4 text-[#8b98a9]" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium text-[#151b17] dark:text-[#e8edf3] truncate">{mod.title}</p>
                          <p className="text-[11px] font-mono text-[#586058] dark:text-[#8b98a9] tabular-nums">
                            {formatBytes(mod.fileSize)} · {formatShortDate(mod.timeUpdated)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="px-6 py-4 border-t border-[#d6d0c4] dark:border-white/10 flex items-center justify-end gap-2">
              <button
                onClick={() => setAuthModal({ packId: inspectPack.id, title: inspectPack.title, isUpdate: Boolean(getInstalled(inspectPack.id)) })}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                Install via Steam login
              </button>
              <button
                onClick={() => {
                  triggerInstall(inspectPack.id, inspectPack.title, Boolean(getInstalled(inspectPack.id)));
                  setInspectPack(null);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {getInstalled(inspectPack.id) ? 'Update modpack' : 'Install modpack'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Optional SteamCMD Login Modal (credentials kept strictly in memory) */}
      {authModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#d6d0c4] dark:border-white/10 flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[#151b17] dark:text-[#e8edf3]">
                SteamCMD login sync
              </h2>
              <button onClick={() => setAuthModal(null)} className="p-1 text-[#586058] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                triggerInstall(authModal.packId, authModal.title, authModal.isUpdate, {
                  steamUser,
                  steamPass,
                  steamGuard: steamGuard || undefined,
                });
              }}
              className="p-5 space-y-3"
            >
              <p className="text-xs leading-relaxed text-[#586058] dark:text-[#8b98a9]">
                Some tModLoader workshop items require Steam ownership to download via SteamCMD. Credentials are passed directly to the hidden SteamCMD process in memory and are never saved to disk.
              </p>
              <input
                type="text"
                required
                value={steamUser}
                onChange={(e) => setSteamUser(e.target.value)}
                placeholder="Steam username"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
              />
              <input
                type="password"
                required
                value={steamPass}
                onChange={(e) => setSteamPass(e.target.value)}
                placeholder="Steam password"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
              />
              <input
                type="text"
                value={steamGuard}
                onChange={(e) => setSteamGuard(e.target.value)}
                placeholder="Steam Guard code (optional)"
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
              />
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAuthModal(null)}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer"
                >
                  Download &amp; sync
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
