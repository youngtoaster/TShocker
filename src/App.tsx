import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Download,
  Terminal,
  Shield,
  Users,
  Globe,
  SlidersHorizontal,
  Plug,
  Plus,
  Sun,
  Moon,
  Menu,
  X,
  Trash2,
  LogOut,
  RefreshCw,
} from 'lucide-react';
import type { AppMeta, InstallBundle, NavTab, ServerDetail, ServerSummary, StudioAuthStatus } from './types';
import { apiFetch, downloadTextFile, setStudioAuthToken, setUnauthorizedHandler } from './lib/api';
import LoginGate from './components/LoginGate';
import OverviewView from './components/OverviewView';
import InstallSetupView from './components/InstallSetupView';
import ConsoleView from './components/ConsoleView';
import ModerationView from './components/ModerationView';
import AccessView from './components/AccessView';
import WorldView from './components/WorldView';
import ConfigView from './components/ConfigView';
import PluginsApiView from './components/PluginsApiView';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'install', label: 'Install & Setup', icon: Download },
  { id: 'console', label: 'Console', icon: Terminal },
  { id: 'moderation', label: 'Players & Bans', icon: Shield },
  { id: 'access', label: 'Accounts & Groups', icon: Users },
  { id: 'world', label: 'World & Map', icon: Globe },
  { id: 'config', label: 'Configuration', icon: SlidersHorizontal },
  { id: 'plugins', label: 'Plugins & API', icon: Plug },
];

export default function App() {
  // Default to Terraria Underground Sanctuary (dark), toggleable to Forest Day (light)
  const [dark, setDark] = useState<boolean>(() => {
    const saved = localStorage.getItem('tshocker_theme');
    return saved ? saved === 'dark' : true;
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [pollIntervalMs, setPollIntervalMs] = useState<number>(() => {
    const saved = Number(localStorage.getItem('tshocker_poll_ms') || '5000');
    return [0, 3000, 5000, 10000].includes(saved) ? saved : 5000;
  });

  // Auth gate state
  const [authStatus, setAuthStatus] = useState<StudioAuthStatus | null>(null);
  const [studioUser, setStudioUser] = useState<{ username: string; role: 'owner' | 'admin' } | null>(null);

  const [meta, setMeta] = useState<AppMeta | null>(null);
  const [servers, setServers] = useState<ServerSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string>('default');
  const [activeServer, setActiveServer] = useState<ServerDetail | null>(null);
  const [savedToken, setSavedToken] = useState('');
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  // New Server Setup Modal
  const [showNewModal, setShowNewModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newWorld, setNewWorld] = useState('');
  const [newPresetId, setNewPresetId] = useState('expert-coop');
  const [newPort, setNewPort] = useState('7778');
  const [newRestPort, setNewRestPort] = useState('7879');
  const [newMaxPlayers, setNewMaxPlayers] = useState('8');
  const [newDifficulty, setNewDifficulty] = useState<'0' | '1' | '2' | '3'>('1');
  const [newAutoCreate, setNewAutoCreate] = useState<'0' | '1' | '2' | '3'>('3');
  const [newEvil, setNewEvil] = useState<'random' | 'corrupt' | 'crimson'>('random');
  const [newAdminUser, setNewAdminUser] = useState('');
  const [newAdminPass, setNewAdminPass] = useState('');
  const [creatingServer, setCreatingServer] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('tshocker_theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    localStorage.setItem('tshocker_poll_ms', String(pollIntervalMs));
  }, [pollIntervalMs]);

  const notify = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast((cur) => (cur?.msg === msg ? null : cur)), 3200);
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
        const idToLoad = targetId || selectedId;
        const exists = listRes.servers.some((s) => s.id === idToLoad);
        const finalId = exists ? idToLoad : listRes.servers[0]?.id;
        if (finalId) {
          setSelectedId(finalId);
          const detailRes = await apiFetch<{ server: ServerDetail }>(`/api/servers/${finalId}`);
          setActiveServer(detailRes.server);
        }
      } catch (err: any) {
        if (!silent) notify(err.message || 'Failed to load server state.', 'error');
      } finally {
        setLoading(false);
      }
    },
    [studioUser, meta, selectedId, notify]
  );

  useEffect(() => {
    if (studioUser) {
      setLoading(true);
      refreshAll();
    }
  }, [studioUser]);

  // Live auto-refreshing console & status polling (+ remote live sync!)
  useEffect(() => {
    if (!studioUser || !pollIntervalMs || !selectedId) return;
    const timer = setInterval(async () => {
      try {
        if (activeServer?.mode === 'remote' && activeServer.remoteUrl) {
          const syncRes = await apiFetch<{ server: ServerDetail }>(`/api/servers/${selectedId}/remote-sync`, {
            method: 'POST',
          });
          setActiveServer(syncRes.server);
        } else {
          await refreshAll(selectedId, true);
        }
      } catch {
        // Silent during background polling
      }
    }, pollIntervalMs);
    return () => clearInterval(timer);
  }, [studioUser, pollIntervalMs, selectedId, activeServer?.mode, activeServer?.remoteUrl, refreshAll]);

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
      notify('Downloaded full config & installer bundle JSON.');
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
          worldName: newWorld.trim() || undefined,
          presetId: newPresetId || undefined,
          port: Number(newPort) || 7778,
          restPort: Number(newRestPort) || 7879,
          maxPlayers: Number(newMaxPlayers) || 8,
          difficulty: Number(newDifficulty),
          autoCreate: Number(newAutoCreate),
          worldEvil: newEvil,
          adminUsername: newAdminUser.trim() || undefined,
          adminPassword: newAdminPass || undefined,
        }),
      });
      setShowNewModal(false);
      setNewName('');
      setNewWorld('');
      setNewAdminUser('');
      setNewAdminPass('');
      await refreshAll(res.server.id);
      setActiveTab('install');
      notify(`Created realm "${res.server.name}". Fetch command ready.`);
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
      notify(`Removed server "${activeServer.name}".`);
      await refreshAll(next);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  // Show login / first-run owner claim screen if unauthenticated
  if (!studioUser) {
    if (!authStatus) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#f4f1ea] dark:bg-[#0c1218] text-sm text-[#586153] dark:text-[#8ea0b5]">
          Loading TShocker Studio...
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
    <div className="h-full flex flex-col bg-[#fffdf8] dark:bg-[#101821] border-r border-[#d5cebd] dark:border-[#253344]">
      <div className="px-5 h-16 flex items-center justify-between border-b border-[#d5cebd] dark:border-[#253344]">
        <div className="flex items-center gap-2.5">
          <span className="w-7 h-7 rounded-lg bg-emerald-700 dark:bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center font-display font-bold text-sm text-white dark:text-emerald-300">
            T
          </span>
          <span className="font-display text-lg font-bold tracking-tight text-[#1c241d] dark:text-[#e6edf3] whitespace-nowrap">
            TShocker
          </span>
        </div>
        <button
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 rounded-md text-[#586153] hover:text-[#1c241d] dark:hover:text-[#e6edf3] cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Server Switcher */}
      <div className="px-4 py-4 border-b border-[#d5cebd] dark:border-[#253344] space-y-2">
        <div className="flex items-center justify-between">
          <label htmlFor="server-select" className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">
            Active realm
          </label>
          {servers.length > 1 && (
            <button
              onClick={handleDeleteServer}
              className="text-xs text-[#586153] hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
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
          className="w-full px-3 py-2 text-sm font-medium rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
        >
          {servers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.mode === 'remote' ? 'live' : s.port})
            </option>
          ))}
        </select>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Primary navigation">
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
              className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-emerald-700/12 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300'
                  : 'text-[#586153] dark:text-[#8ea0b5] hover:bg-[#ebe6da]/70 dark:hover:bg-[#182433] hover:text-[#1c241d] dark:hover:text-[#e6edf3]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Bottom Theme Toggle, User & Persistence Info */}
      <div className="p-4 border-t border-[#d5cebd] dark:border-[#253344] space-y-3">
        <div className="flex items-center justify-between text-xs text-[#586153] dark:text-[#8ea0b5]">
          <span className="truncate font-medium text-[#1c241d] dark:text-[#e6edf3]">{studioUser.username}</span>
          <span className="font-mono uppercase text-[10px] text-amber-700 dark:text-amber-400">{studioUser.role}</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <button
            onClick={() => setDark((d) => !d)}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#d5cebd] dark:border-[#2a3b4e] text-[#1c241d] dark:text-[#e6edf3] hover:bg-[#ebe6da] dark:hover:bg-[#182433] cursor-pointer whitespace-nowrap"
          >
            {dark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-sky-600" />}
            {dark ? 'Day' : 'Night'}
          </button>
          <button
            onClick={handleLogout}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#d5cebd] dark:border-[#2a3b4e] text-[#586153] dark:text-[#8ea0b5] hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-400/50 cursor-pointer whitespace-nowrap"
            title="Sign out"
          >
            <LogOut className="w-3.5 h-3.5" />
            Out
          </button>
        </div>
        <p className="text-[11px] font-mono text-[#586153] dark:text-[#6f839a] truncate">
          Saved: {meta?.persistence?.file || 'tshocker-store.json'}
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3] terraria-sky-bg">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-[248px] shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="fixed inset-0 bg-black/60" onClick={() => setMobileOpen(false)} />
          <div className="relative w-[260px] max-w-[85vw] h-full z-50">{sidebarContent}</div>
        </div>
      )}

      {/* Main area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar */}
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-8 flex items-center justify-between gap-4 border-b border-[#d5cebd] dark:border-[#253344] bg-[#fffdf8]/90 dark:bg-[#101821]/90 backdrop-blur-md">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-md text-[#586153] dark:text-[#8ea0b5] hover:bg-[#ebe6da] dark:hover:bg-[#182433] cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-[#586153] dark:text-[#8ea0b5] truncate">
              <span>{activeServer?.name || 'Realms'}</span>
              <span className="mx-2">/</span>
              <span className="font-semibold text-[#1c241d] dark:text-[#e6edf3]">{activeNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Live auto-polling selector */}
            <label className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-xs text-[#586153] dark:text-[#8ea0b5]">
              <RefreshCw className={`w-3.5 h-3.5 ${pollIntervalMs > 0 ? 'text-emerald-600 dark:text-emerald-400' : ''}`} />
              <select
                value={pollIntervalMs}
                onChange={(e) => setPollIntervalMs(Number(e.target.value))}
                className="bg-transparent text-[#1c241d] dark:text-[#e6edf3] font-mono text-xs focus:outline-none cursor-pointer"
                aria-label="Auto-refresh interval"
              >
                <option value={0}>Poll Off</option>
                <option value={3000}>Live 3s</option>
                <option value={5000}>Live 5s</option>
                <option value={10000}>Live 10s</option>
              </select>
            </label>
            <button
              onClick={() => setShowNewModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white terraria-btn-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Realm
            </button>
          </div>
        </header>

        {/* Main viewport */}
        <main className="flex-1 px-4 sm:px-8 py-6 max-w-[1260px] w-full mx-auto">
          {loading || !activeServer || !meta ? (
            <div className="space-y-4">
              <div className="h-44 rounded-2xl bg-[#ebe6da] dark:bg-[#131c26] animate-pulse" />
              <div className="h-24 rounded-xl bg-[#ebe6da] dark:bg-[#131c26] animate-pulse" />
              <div className="h-64 rounded-xl bg-[#ebe6da] dark:bg-[#131c26] animate-pulse" />
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewView
                  server={activeServer}
                  dark={dark}
                  onRefresh={() => refreshAll()}
                  onNavigate={setActiveTab}
                  onNotify={notify}
                  onDownloadBundle={handleDownloadBundle}
                />
              )}
              {activeTab === 'install' && (
                <InstallSetupView server={activeServer} meta={meta} onRefresh={() => refreshAll()} onNotify={notify} />
              )}
              {activeTab === 'console' && (
                <ConsoleView
                  server={activeServer}
                  pollIntervalMs={pollIntervalMs}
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
                <WorldView server={activeServer} onRefresh={() => refreshAll()} onNotify={notify} />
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
      </div>

      {/* New Server Setup Modal (with one-click preset selector) */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs">
          <div className="w-full max-w-lg border border-[#d5cebd] dark:border-[#2a3b4e] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] overflow-hidden shadow-2xl">
            <div className="px-6 py-4 border-b border-[#d5cebd] dark:border-[#253344] flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#1c241d] dark:text-[#e6edf3]">
                Create new Terraria realm
              </h2>
              <button
                onClick={() => setShowNewModal(false)}
                className="p-1 text-[#586153] hover:text-[#1c241d] dark:hover:text-[#e6edf3] cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateServer} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block sm:col-span-2">
                  <span className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">Realm name</span>
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="e.g. Master Mode Co-op"
                    className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                  />
                </label>
                {meta?.presets && (
                  <label className="block sm:col-span-2">
                    <span className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">Preset</span>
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
                      className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                    >
                      <option value="">Custom (default settings)</option>
                      {meta.presets.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} — {p.tagline}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="block">
                  <span className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">World name</span>
                  <input
                    type="text"
                    value={newWorld}
                    onChange={(e) => setNewWorld(e.target.value)}
                    placeholder="Optional"
                    className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">Max players</span>
                  <input
                    type="number"
                    min={1}
                    max={255}
                    value={newMaxPlayers}
                    onChange={(e) => setNewMaxPlayers(e.target.value)}
                    className="mt-1 w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">Game port</span>
                  <input
                    type="number"
                    value={newPort}
                    onChange={(e) => setNewPort(e.target.value)}
                    className="mt-1 w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">REST API port</span>
                  <input
                    type="number"
                    value={newRestPort}
                    onChange={(e) => setNewRestPort(e.target.value)}
                    className="mt-1 w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">World size</span>
                  <select
                    value={newAutoCreate}
                    onChange={(e) => setNewAutoCreate(e.target.value as any)}
                    className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                  >
                    <option value="1">Small</option>
                    <option value="2">Medium</option>
                    <option value="3">Large</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">Difficulty</span>
                  <select
                    value={newDifficulty}
                    onChange={(e) => setNewDifficulty(e.target.value as any)}
                    className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                  >
                    <option value="0">Classic</option>
                    <option value="1">Expert</option>
                    <option value="2">Master</option>
                    <option value="3">Journey</option>
                  </select>
                </label>
                <label className="block sm:col-span-2">
                  <span className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">World evil</span>
                  <select
                    value={newEvil}
                    onChange={(e) => setNewEvil(e.target.value as any)}
                    className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                  >
                    <option value="random">Random</option>
                    <option value="corrupt">Corruption</option>
                    <option value="crimson">Crimson</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">Initial TShock admin (optional)</span>
                  <input
                    type="text"
                    value={newAdminUser}
                    onChange={(e) => setNewAdminUser(e.target.value)}
                    placeholder="admin"
                    className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-[#586153] dark:text-[#8ea0b5]">Admin password (optional)</span>
                  <input
                    type="password"
                    value={newAdminPass}
                    onChange={(e) => setNewAdminPass(e.target.value)}
                    placeholder="Min 4 chars"
                    className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                  />
                </label>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] text-[#1c241d] dark:text-[#e6edf3] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingServer}
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
                >
                  {creatingServer ? 'Creating...' : 'Create Realm'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Toast notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 text-sm font-medium rounded-lg shadow-xl border ${
            toast.type === 'error'
              ? 'bg-rose-950 text-rose-100 border-rose-700'
              : 'bg-[#131c26] text-emerald-200 border-emerald-500/40'
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
