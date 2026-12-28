import { studioStream } from './lib/studioStream';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Package,
  ArrowUpCircle,
  Terminal,
  Shield,
  Users,
  Globe,
  SlidersHorizontal,
  Plug,
  FileCode2,
  Plus,
  Sun,
  Moon,
  Menu,
  X,
  Trash2,
  LogOut,
  RefreshCw,
  Minimize2,
  Gamepad2,
  Radio,
} from 'lucide-react';
import type {
  AppMeta,
  InstallBundle,
  JobState,
  NavTab,
  PlayitStatus,
  ServerDetail,
  ServerEngine,
  ServerSummary,
  StudioAuthStatus,
  UpdateStatusResponse,
} from './types';
import { apiFetch, copyToClipboard, downloadTextFile, openExternalUrl, setStudioAuthToken, setUnauthorizedHandler } from './lib/api';
import LoginGate from './components/LoginGate';
import OverviewView from './components/OverviewView';
import ModpacksView from './components/ModpacksView';
import UpdatesView from './components/UpdatesView';
import PlayitView from './components/PlayitView';
import InstallSetupView from './components/InstallSetupView';
import ConsoleView from './components/ConsoleView';
import ModerationView from './components/ModerationView';
import AccessView from './components/AccessView';
import WorldView from './components/WorldView';
import ConfigView from './components/ConfigView';
import PluginsApiView from './components/PluginsApiView';
import ProgressBarDock from './components/ProgressBarDock';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'console', label: 'Console', icon: Terminal },
  { id: 'modpacks', label: 'Modpacks', icon: Package },
  { id: 'updates', label: 'Updates & runtime', icon: ArrowUpCircle },
  { id: 'playit', label: 'Internet (playit)', icon: Radio },
  { id: 'moderation', label: 'Players & bans', icon: Shield },
  { id: 'access', label: 'Accounts & groups', icon: Users },
  { id: 'world', label: 'World & map', icon: Globe },
  { id: 'config', label: 'Configuration', icon: SlidersHorizontal },
  { id: 'plugins', label: 'Plugins & API', icon: Plug },
  { id: 'install', label: 'Scripts & proxy', icon: FileCode2 },
];

export default function App() {
  const [dark, setDark] = useState<boolean>(() => {
    const saved = localStorage.getItem('tshocker_theme');
    return saved ? saved === 'dark' : true;
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [liveConnected, setLiveConnected] = useState(false);
  const sseRefreshTimerRef = useRef<number | null>(null);

  const [authStatus, setAuthStatus] = useState<StudioAuthStatus | null>(null);
  const [studioUser, setStudioUser] = useState<{ username: string; role: 'owner' | 'admin' } | null>(null);

  const [meta, setMeta] = useState<AppMeta | null>(null);
  const [servers, setServers] = useState<ServerSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string>('default');
  const [activeServer, setActiveServer] = useState<ServerDetail | null>(null);
  const [savedToken, setSavedToken] = useState('');
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  // Live jobs + GitHub/server updates + playit.gg tunnel
  const [jobs, setJobs] = useState<JobState[]>([]);
  const [updates, setUpdates] = useState<UpdateStatusResponse | null>(null);
  const [playitStatus, setPlayitStatus] = useState<PlayitStatus | null>(null);
  const autoInstallJobIdRef = useRef<string | null>(null);
  const autoInstalledTriggeredRef = useRef<string | null>(null);

  // New Server Modal
  const [showNewModal, setShowNewModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEngine, setNewEngine] = useState<ServerEngine>('tshock');
  const [newWorld, setNewWorld] = useState('');
  const [newPresetId, setNewPresetId] = useState('expert-coop');
  const [newPort, setNewPort] = useState('7778');
  const [newRestPort, setNewRestPort] = useState('7879');
  const [newMaxPlayers, setNewMaxPlayers] = useState('8');
  const [newDifficulty, setNewDifficulty] = useState<'0' | '1' | '2' | '3'>('1');
  const [newAutoCreate, setNewAutoCreate] = useState<'0' | '1' | '2' | '3'>('3');
  const [newEvil, setNewEvil] = useState<'random' | 'corrupt' | 'crimson'>('random');
  const [creatingServer, setCreatingServer] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('tshocker_theme', dark ? 'dark' : 'light');
  }, [dark]);

  const notify = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast((cur) => (cur?.msg === msg ? null : cur)), 3400);
  }, []);

  const checkAuthStatus = useCallback(async () => {
    try {
      const status = await apiFetch<StudioAuthStatus>('/api/auth/status');
      setAuthStatus(status);
      if (!status.authenticated) {
        setStudioUser(null);
      } else if (status.user) {
        setStudioUser(status.user);
      }
    } catch {
      setAuthStatus({
        mode: 'setup',
        setupRequired: true,
        hasPasscodeOverride: false,
        adminCount: 0,
        authenticated: false,
        user: null,
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setStudioUser(null);
      checkAuthStatus();
    });
    checkAuthStatus();
    return () => setUnauthorizedHandler(null);
  }, [checkAuthStatus]);

  // Listen to Electron tray "Check for Updates" shortcut
  useEffect(() => {
    if (!window.tshockerDesktop?.onOpenUpdates) return;
    return window.tshockerDesktop.onOpenUpdates(() => setActiveTab('updates'));
  }, []);

  const refreshJobs = useCallback(async () => {
    try {
      const res = await apiFetch<{ jobs: JobState[] }>('/api/jobs');
      setJobs(res.jobs);
    } catch {}
  }, []);

  const refreshUpdates = useCallback(async (force = false) => {
    try {
      const res = await apiFetch<UpdateStatusResponse>(`/api/updates/status${force ? '?force=1' : ''}`);
      setUpdates(res);
    } catch {}
  }, []);

  const refreshPlayit = useCallback(async () => {
    try {
      const res = await apiFetch<PlayitStatus>('/api/playit/status');
      setPlayitStatus(res);
    } catch {}
  }, []);

  const refreshAll = useCallback(
    async (targetId?: string, silent = false) => {
      if (!studioUser) return;
      try {
        const [metaRes, listRes] = await Promise.all([
          meta && silent ? Promise.resolve(meta) : apiFetch<AppMeta>('/api/meta'),
          apiFetch<{ servers: ServerSummary[] }>('/api/servers'),
        ]);
        setMeta(metaRes);
        setServers(listRes.servers);
        const runningCount = listRes.servers.filter((s) => s.status === 'running').length;
        window.tshockerDesktop?.setTrayStatus(
          runningCount > 0 ? `${runningCount} server${runningCount === 1 ? '' : 's'} running` : 'No servers running'
        );
        const idToLoad = targetId || selectedId;
        const exists = listRes.servers.some((s) => s.id === idToLoad);
        const finalId = exists ? idToLoad : listRes.servers[0]?.id;
        if (finalId) {
          setSelectedId(finalId);
          const detailRes = await apiFetch<{ server: ServerDetail }>(`/api/servers/${finalId}`);
          setActiveServer(detailRes.server);
        }
      } catch (err: any) {
        if (!silent) notify(err.message || 'Failed to load server state', 'error');
      } finally {
        setLoading(false);
      }
    },
    [studioUser, meta, selectedId, notify]
  );

  useEffect(() => {
    if (!studioUser) return;
    setLoading(true);
    refreshAll();
    refreshJobs();
    refreshUpdates(false);
    refreshPlayit();

    // Subscribe to live background jobs SSE stream
    const es = studioStream('/api/jobs/stream');
    es.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data);
        if (Array.isArray(data)) setJobs(data);
      } catch {}
    };
    const playitEs = studioStream('/api/playit/stream');
    playitEs.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data);
        if (data && typeof data === 'object' && 'installed' in data) setPlayitStatus(data);
      } catch {}
    };
    return () => {
      es.close();
      playitEs.close();
    };
  }, [studioUser]);

  // Refresh server versions when an install/update job finishes
  const doneServerJobKey = jobs
    .filter((j) => (j.kind === 'server-install' || j.kind === 'server-update' || j.kind === 'dotnet-install') && j.status === 'done')
    .map((j) => j.id)
    .join(',');
  useEffect(() => {
    if (doneServerJobKey) {
      refreshUpdates(false);
      refreshAll(selectedId, true);
    }
  }, [doneServerJobKey]);

  // Periodic background check for updates every 4 hours
  useEffect(() => {
    if (!studioUser) return;
    const timer = setInterval(() => refreshUpdates(true), 1000 * 60 * 60 * 4);
    return () => clearInterval(timer);
  }, [studioUser, refreshUpdates]);

  // Real-time Server-Sent Events (SSE) stream for active server (no polling dropdown needed)
  useEffect(() => {
    if (!studioUser || !selectedId) return;
    const isRemote = activeServer?.mode === 'remote' && Boolean(activeServer.remoteUrl);
    if (isRemote) {
      setLiveConnected(false);
      const timer = setInterval(async () => {
        try {
          const syncRes = await apiFetch<{ server: ServerDetail }>(`/api/servers/${selectedId}/remote-sync`, {
            method: 'POST',
          });
          setActiveServer(syncRes.server);
          setLiveConnected(true);
        } catch {
          setLiveConnected(false);
        }
      }, 5000);
      return () => clearInterval(timer);
    }

    const scheduleRefresh = (delayMs = 500) => {
      if (sseRefreshTimerRef.current !== null) return;
      sseRefreshTimerRef.current = window.setTimeout(() => {
        sseRefreshTimerRef.current = null;
        refreshAll(selectedId, true);
      }, delayMs);
    };

    const es = studioStream(`/api/servers/${selectedId}/logs/stream`);
    es.onopen = () => setLiveConnected(true);
    es.onerror = () => setLiveConnected(false);

    es.addEventListener('status', () => {
      setLiveConnected(true);
      refreshAll(selectedId, true);
    });
    es.addEventListener('players', (e) => {
      setLiveConnected(true);
      try {
        const data = JSON.parse((e as MessageEvent).data);
        if (Array.isArray(data.players)) {
          const activeCount = data.players.filter((p: any) => p?.active).length;
          setActiveServer((prev) =>
            prev && prev.id === selectedId ? { ...prev, players: data.players, playerCount: activeCount } : prev
          );
          setServers((prev) =>
            prev.map((s) => (s.id === selectedId ? { ...s, playerCount: activeCount } : s))
          );
        }
      } catch {}
    });
    es.addEventListener('world-saved', () => {
      setLiveConnected(true);
      scheduleRefresh(250);
    });
    es.addEventListener('world-live', (e) => {
      setLiveConnected(true);
      try {
        const data = JSON.parse((e as MessageEvent).data);
        if (data?.world && typeof data.world === 'object') {
          setActiveServer((prev) =>
            prev && prev.id === selectedId ? { ...prev, world: { ...prev.world, ...data.world } } : prev
          );
        }
      } catch {}
    });
    es.addEventListener('log', () => {
      setLiveConnected(true);
      scheduleRefresh(1200);
    });

    return () => {
      es.close();
      setLiveConnected(false);
      if (sseRefreshTimerRef.current !== null) {
        window.clearTimeout(sseRefreshTimerRef.current);
        sseRefreshTimerRef.current = null;
      }
    };
  }, [studioUser, selectedId, activeServer?.mode, activeServer?.remoteUrl, refreshAll]);

  const handleInstallAppUpdate = useCallback(async (installerPath: string) => {
    if (!window.tshockerDesktop?.installAppUpdate) {
      notify('Run the Windows desktop app to apply automatic updates.', 'error');
      return;
    }
    try {
      notify('Installing update and restarting TShocker...');
      await window.tshockerDesktop.installAppUpdate(installerPath);
    } catch (err: any) {
      notify(err.message || 'Failed to launch installer', 'error');
    }
  }, [notify]);

  const handleStartAppUpdate = useCallback(async () => {
    const readyJob = jobs.find(
      (j) => j.kind === 'app-update' && j.status === 'done' && j.meta?.readyToInstall && j.meta?.installerPath
    );
    if (readyJob) {
      await handleInstallAppUpdate(readyJob.meta.installerPath);
      return;
    }
    const runningJob = jobs.find((j) => j.kind === 'app-update' && j.status === 'running');
    if (runningJob) {
      autoInstallJobIdRef.current = runningJob.id;
      notify(`Downloading update (${Math.round(runningJob.percent)}%) — will install & restart automatically.`);
      return;
    }
    try {
      notify(`Downloading TShocker v${updates?.app.latest?.version || 'latest'} — will auto-install when complete...`);
      const res = await apiFetch<{ jobId: string }>('/api/updates/app/download', { method: 'POST' });
      autoInstallJobIdRef.current = res.jobId;
      refreshJobs();
    } catch (err: any) {
      notify(err.message || 'Failed to start update download', 'error');
    }
  }, [jobs, updates?.app.latest?.version, handleInstallAppUpdate, notify, refreshJobs]);

  // Auto-install and relaunch as soon as the triggered app-update download finishes
  useEffect(() => {
    const targetId = autoInstallJobIdRef.current;
    if (!targetId) return;
    const job = jobs.find((j) => j.id === targetId);
    if (
      job &&
      job.status === 'done' &&
      job.meta?.readyToInstall &&
      job.meta?.installerPath &&
      autoInstalledTriggeredRef.current !== job.id
    ) {
      autoInstalledTriggeredRef.current = job.id;
      autoInstallJobIdRef.current = null;
      handleInstallAppUpdate(job.meta.installerPath);
    } else if (job && (job.status === 'error' || job.status === 'cancelled')) {
      autoInstallJobIdRef.current = null;
    }
  }, [jobs, handleInstallAppUpdate]);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    setStudioAuthToken('');
    setStudioUser(null);
    setActiveServer(null);
    setMeta(null);
    checkAuthStatus();
  };

  const switchServer = async (id: string) => {
    setSelectedId(id);
    setSavedToken('');
    setMobileOpen(false);
    try {
      const detailRes = await apiFetch<{ server: ServerDetail }>(`/api/servers/${id}`);
      setActiveServer(detailRes.server);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleDownloadBundle = async () => {
    if (!activeServer) return;
    try {
      const bundle = await apiFetch<InstallBundle>(`/api/servers/${activeServer.id}/install/bundle`);
      const safe = activeServer.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      downloadTextFile(`${safe}-bundle.json`, JSON.stringify(bundle.files, null, 2), 'application/json');
      notify('Downloaded full config bundle JSON.');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleCreateServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreatingServer(true);
    try {
      const res = await apiFetch<{ server: ServerDetail }>('/api/servers', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          engine: newEngine,
          worldName: newWorld.trim() || undefined,
          presetId: newPresetId || undefined,
          port: Number(newPort) || 7778,
          restPort: Number(newRestPort) || 7879,
          maxPlayers: Number(newMaxPlayers) || 8,
          difficulty: Number(newDifficulty),
          autoCreate: Number(newAutoCreate),
          worldEvil: newEvil,
        }),
      });
      setShowNewModal(false);
      setNewName('');
      setNewWorld('');
      await refreshAll(res.server.id);
      setActiveTab(newEngine === 'tmodloader' ? 'modpacks' : 'overview');
      notify(`Created realm "${res.server.name}".`);
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setCreatingServer(false);
    }
  };

  const handleDeleteServer = async () => {
    if (!activeServer || servers.length <= 1) return;
    try {
      await apiFetch(`/api/servers/${activeServer.id}`, { method: 'DELETE' });
      const next = servers.find((s) => s.id !== activeServer.id)?.id;
      notify(`Removed realm "${activeServer.name}".`);
      await refreshAll(next);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const hasAnyUpdate = Boolean(
    updates?.app.updateAvailable ||
      updates?.engines.tshock.updateAvailable ||
      updates?.engines.tmodloader.updateAvailable
  );

  if (!studioUser) {
    if (!authStatus) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#f3f1ec] dark:bg-[#0d1117] text-sm text-[#586058] dark:text-[#8b98a9]">
          Loading TShocker...
        </div>
      );
    }
    return (
      <LoginGate
        authStatus={authStatus}
        dark={dark}
        onToggleTheme={() => setDark((d) => !d)}
        onAuthenticated={(user) => setStudioUser(user)}
      />
    );
  }

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'Overview';

  const sidebarContent = (
    <div className="h-full flex flex-col bg-[#fbfaf7] dark:bg-[#10161f] border-r border-[#d6d0c4] dark:border-white/10">
      <div className="px-5 h-16 flex items-center justify-between border-b border-[#d6d0c4] dark:border-white/10">
        <div className="flex items-center gap-2.5">
          <span className="w-7 h-7 rounded-md bg-emerald-700 dark:bg-emerald-600/20 border border-emerald-500/35 flex items-center justify-center font-display font-semibold text-sm text-white dark:text-emerald-300">
            T
          </span>
          <div className="leading-none">
            <span className="font-display text-base font-semibold tracking-tight text-[#151b17] dark:text-[#e8edf3] block">
              TShocker
            </span>
            <span className="font-mono text-[10px] text-[#586058] dark:text-[#6f7e91]">
              v{meta?.appVersion || '7.11.0'}
            </span>
          </div>
        </div>
        <button
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 rounded-md text-[#586058] hover:text-[#151b17] dark:hover:text-white cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Realm Switcher */}
      <div className="px-4 py-4 border-b border-[#d6d0c4] dark:border-white/10 space-y-2">
        <div className="flex items-center justify-between">
          <label htmlFor="server-select" className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">
            Active realm
          </label>
          {servers.length > 1 && (
            <button
              onClick={handleDeleteServer}
              className="text-xs text-[#586058] hover:text-rose-500 cursor-pointer"
              title="Delete active realm"
              aria-label="Delete active realm"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <select
          id="server-select"
          value={selectedId}
          onChange={(e) => switchServer(e.target.value)}
          className="w-full px-3 py-2 text-sm font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
        >
          {servers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.engine === 'tmodloader' ? 'modded' : s.engine === 'vanilla' ? 'official' : 'tshock'} :{s.port})
            </option>
          ))}
        </select>
        {activeServer && (
          <div className="flex items-center gap-2 text-[11px] font-mono text-[#586058] dark:text-[#8b98a9]">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                activeServer.status === 'running' ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-600'
              }`}
            />
            <span>{activeServer.status === 'running' ? 'Online' : 'Stopped'}</span>
            <span>·</span>
            <span>{activeServer.engine === 'vanilla' ? 'Official Terraria' : activeServer.engine === 'tmodloader' ? 'tModLoader' : 'TShock'}</span>
          </div>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-3 space-y-0.5 overflow-y-auto" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                setActiveTab(item.id);
                setMobileOpen(false);
              }}
              className={`w-full h-9 flex items-center justify-between gap-2 px-3 text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-[#eae6dd] dark:bg-white/8 text-[#151b17] dark:text-white'
                  : 'text-[#586058] dark:text-[#8b98a9] hover:bg-[#eae6dd]/60 dark:hover:bg-white/5 hover:text-[#151b17] dark:hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'updates' && hasAnyUpdate && (
                <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" title="Update available" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom Controls */}
      <div className="p-4 border-t border-[#d6d0c4] dark:border-white/10 space-y-2.5">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setDark((d) => !d)}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#d6d0c4] dark:border-white/10 text-[#151b17] dark:text-[#e8edf3] hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer whitespace-nowrap"
          >
            {dark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-sky-600" />}
            {dark ? 'Day' : 'Night'}
          </button>
          {window.tshockerDesktop ? (
            <button
              onClick={() => window.tshockerDesktop?.minimizeToTray()}
              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#d6d0c4] dark:border-white/10 text-[#586058] dark:text-[#8b98a9] hover:text-[#151b17] dark:hover:text-white cursor-pointer whitespace-nowrap"
              title="Hide to system tray"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              Tray
            </button>
          ) : (
            <button
              onClick={handleLogout}
              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#d6d0c4] dark:border-white/10 text-[#586058] dark:text-[#8b98a9] hover:text-rose-500 cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Out
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-[240px] shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="fixed inset-0 bg-black/60" onClick={() => setMobileOpen(false)} />
          <div className="relative w-[256px] max-w-[85vw] h-full z-50">{sidebarContent}</div>
        </div>
      )}

      {/* Main area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar */}
        <header className="sticky top-0 z-30 h-14 px-4 sm:px-8 flex items-center justify-between gap-4 border-b border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7]/90 dark:bg-[#10161f]/90 backdrop-blur-md">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-md text-[#586058] dark:text-[#8b98a9] cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-[#586058] dark:text-[#8b98a9] truncate">
              <span>{activeServer?.name || 'Realms'}</span>
              <span className="mx-2">/</span>
              <span className="font-medium text-[#151b17] dark:text-[#e8edf3]">{activeNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeServer && activeServer.mode !== 'remote' && (
              <button
                onClick={async () => {
                  try {
                    notify(`Direct connect: ensuring ${activeServer.name} is live on :${activeServer.port}...`);
                    const res = await apiFetch<{ joinAddress: string; steamUri: string; password: string }>(
                      `/api/servers/${activeServer.id}/direct-connect`,
                      { method: 'POST' }
                    );
                    await copyToClipboard(res.joinAddress);
                    notify(`Live! Copied ${res.joinAddress}${res.password ? ` (pass: ${res.password})` : ''}. Launching game...`);
                    openExternalUrl(res.steamUri);
                    refreshAll(activeServer.id, true);
                  } catch (err: any) {
                    notify(err.message || 'Could not start server', 'error');
                  }
                }}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-500/40 bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600/25 cursor-pointer whitespace-nowrap"
                title="Start server if stopped, wait for port, copy IP, and launch Terraria / tModLoader"
              >
                <Gamepad2 className="w-3.5 h-3.5" />
                Direct connect
              </button>
            )}
            {window.tshockerDesktop?.openBrowser && (
              <button
                onClick={() => window.tshockerDesktop?.openBrowser?.()}
                className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#586058] dark:text-[#8b98a9] hover:text-[#151b17] dark:hover:text-white cursor-pointer"
                title="Open TShocker console in your web browser"
              >
                <Globe className="w-3.5 h-3.5" />
                Browser
              </button>
            )}
            {updates?.app.updateAvailable && (() => {
              const appUpdateJob = jobs.find((j) => j.kind === 'app-update' && j.status === 'running');
              const appReadyJob = jobs.find(
                (j) => j.kind === 'app-update' && j.status === 'done' && j.meta?.readyToInstall && j.meta?.installerPath
              );
              return (
                <button
                  onClick={handleStartAppUpdate}
                  disabled={Boolean(appUpdateJob)}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-500/40 bg-amber-500/12 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 cursor-pointer disabled:opacity-80 whitespace-nowrap"
                  title="Download and automatically install the latest TShocker update"
                >
                  <ArrowUpCircle className="w-3.5 h-3.5" />
                  {appUpdateJob
                    ? `Updating ${Math.round(appUpdateJob.percent)}%`
                    : appReadyJob
                    ? `Install v${updates.app.latest?.version}`
                    : `Update v${updates.app.latest?.version}`}
                </button>
              );
            })()}
            <button
              type="button"
              onClick={() => refreshAll(selectedId, false)}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-xs text-[#151b17] dark:text-[#e8edf3] hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer whitespace-nowrap"
              title={liveConnected ? 'Connected to real-time server stream. Click to sync now.' : 'Reconnecting to live stream... Click to sync now.'}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  liveConnected ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              <span className="font-mono text-[11px]">{liveConnected ? 'Live' : 'Syncing'}</span>
              <RefreshCw className="w-3 h-3 text-[#586058] dark:text-[#8b98a9]" />
            </button>
            <button
              onClick={() => setShowNewModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New realm
            </button>
          </div>
        </header>

        {/* Main viewport */}
        <main className="flex-1 px-4 sm:px-8 py-6 max-w-[1360px] w-full mx-auto">
          {loading || !activeServer || !meta ? (
            <div className="space-y-4">
              <div className="h-44 rounded-2xl bg-[#eae6dd] dark:bg-[#131922]" />
              <div className="h-24 rounded-xl bg-[#eae6dd] dark:bg-[#131922]" />
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewView
                  server={activeServer}
                  dark={dark}
                  updates={updates}
                  jobs={jobs}
                  playit={playitStatus}
                  onRefresh={() => refreshAll()}
                  onNavigate={setActiveTab}
                  onNotify={notify}
                  onDownloadBundle={handleDownloadBundle}
                />
              )}
              {activeTab === 'modpacks' && (
                <ModpacksView
                  server={activeServer}
                  jobs={jobs}
                  onRefresh={() => refreshAll()}
                  onNotify={notify}
                />
              )}
              {activeTab === 'updates' && (
                <UpdatesView
                  updates={updates}
                  jobs={jobs}
                  onRefreshUpdates={refreshUpdates}
                  onStartAppUpdate={handleStartAppUpdate}
                  onInstallAppUpdate={handleInstallAppUpdate}
                  onNotify={notify}
                />
              )}
              {activeTab === 'playit' && (
                <PlayitView
                  server={activeServer}
                  playit={playitStatus}
                  jobs={jobs}
                  onRefreshPlayit={refreshPlayit}
                  onRefreshServer={async () => {
                    await refreshAll();
                  }}
                  onNotify={notify}
                />
              )}
              {activeTab === 'install' && (
                <InstallSetupView server={activeServer} meta={meta} onRefresh={() => refreshAll()} onNotify={notify} />
              )}
              {activeTab === 'console' && (
                <ConsoleView
                  server={activeServer}
                  jobs={jobs}
                  onRefresh={() => refreshAll()}
                  onNotify={notify}
                />
              )}
              {activeTab === 'moderation' && (
                <ModerationView server={activeServer} onRefresh={() => refreshAll()} onNotify={notify} />
              )}
              {activeTab === 'access' && (
                <AccessView
                  server={activeServer}
                  meta={meta}
                  studioRole={studioUser.role}
                  onRefresh={() => refreshAll()}
                  onNotify={notify}
                  onTokenIssued={setSavedToken}
                />
              )}
              {activeTab === 'world' && (
                <WorldView key={activeServer.id} server={activeServer} onRefresh={() => refreshAll()} onNotify={notify} />
              )}
              {activeTab === 'config' && (
                <ConfigView server={activeServer} onRefresh={() => refreshAll()} onNotify={notify} />
              )}
              {activeTab === 'plugins' && (
                <PluginsApiView
                  server={activeServer}
                  meta={meta}
                  savedToken={savedToken}
                  onRefresh={() => refreshAll()}
                  onNotify={notify}
                />
              )}
            </>
          )}
        </main>

        {/* Global in-app download/install/update progress bar */}
        <ProgressBarDock
          jobs={jobs}
          onRefreshJobs={refreshJobs}
          onInstallAppUpdate={handleInstallAppUpdate}
        />
      </div>

      {/* New Realm Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs">
          <div className="w-full max-w-lg border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden shadow-2xl">
            <div className="px-6 py-4 border-b border-[#d6d0c4] dark:border-white/10 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3]">
                Create new realm
              </h2>
              <button
                onClick={() => setShowNewModal(false)}
                className="p-1 text-[#586058] hover:text-[#151b17] dark:hover:text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateServer} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setNewEngine('tshock')}
                  className={`p-3 text-left rounded-lg border cursor-pointer ${
                    newEngine === 'tshock'
                      ? 'border-emerald-600 bg-emerald-600/12'
                      : 'border-[#d6d0c4] dark:border-white/10'
                  }`}
                >
                  <p className="text-sm font-semibold">TShock</p>
                  <p className="text-xs text-[#586058] dark:text-[#8b98a9]">Vanilla+ server &amp; plugins</p>
                </button>
                <button
                  type="button"
                  onClick={() => setNewEngine('tmodloader')}
                  className={`p-3 text-left rounded-lg border cursor-pointer ${
                    newEngine === 'tmodloader'
                      ? 'border-emerald-600 bg-emerald-600/12'
                      : 'border-[#d6d0c4] dark:border-white/10'
                  }`}
                >
                  <p className="text-sm font-semibold">tModLoader</p>
                  <p className="text-xs text-[#586058] dark:text-[#8b98a9]">Modpacks &amp; Workshop mods</p>
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block sm:col-span-2">
                  <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">Realm name</span>
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="e.g. Calamity Co-op"
                    className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
                  />
                </label>
                {meta?.presets && (
                  <label className="block sm:col-span-2">
                    <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">Preset</span>
                    <select
                      value={newPresetId}
                      onChange={(e) => {
                        const id = e.target.value;
                        setNewPresetId(id);
                        const p = meta.presets.find((x) => x.id === id);
                        if (p) {
                          setNewDifficulty(String(p.difficulty) as any);
                          setNewAutoCreate(String(p.worldSize) as any);
                          setNewEvil(p.worldEvil);
                          setNewMaxPlayers(String(p.maxPlayers));
                        }
                      }}
                      className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
                    >
                      <option value="">Custom</option>
                      {meta.presets.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} — {p.tagline}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="block">
                  <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">World name</span>
                  <input
                    type="text"
                    value={newWorld}
                    onChange={(e) => setNewWorld(e.target.value)}
                    placeholder="Optional"
                    className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">Max players</span>
                  <input
                    type="number"
                    min={1}
                    max={255}
                    value={newMaxPlayers}
                    onChange={(e) => setNewMaxPlayers(e.target.value)}
                    className="mt-1 w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">Game port</span>
                  <input
                    type="number"
                    value={newPort}
                    onChange={(e) => setNewPort(e.target.value)}
                    className="mt-1 w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">REST API port</span>
                  <input
                    type="number"
                    value={newRestPort}
                    onChange={(e) => setNewRestPort(e.target.value)}
                    className="mt-1 w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
                  />
                </label>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingServer}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
                >
                  {creatingServer ? 'Creating...' : 'Create realm'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-14 right-5 z-50 px-4 py-2.5 text-sm font-medium rounded-lg shadow-xl border ${
            toast.type === 'error'
              ? 'bg-rose-950 text-rose-100 border-rose-700'
              : 'bg-[#131922] text-emerald-200 border-emerald-500/40'
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
