import React, { useEffect, useState } from 'react';
import { Copy, Download, Save, Link2, Check, RefreshCw, Sparkles, Unlink } from 'lucide-react';
import type { AppMeta, InstallBundle, InstallConfig, ServerDetail, SetupLinkInfo } from '../types';
import { apiFetch, copyToClipboard, downloadTextFile } from '../lib/api';
import BrowserAccessPanel from './BrowserAccessPanel';

interface InstallSetupViewProps {
  server: ServerDetail;
  meta: AppMeta;
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const FILE_ORDER = [
  'install.sh',
  'install.ps1',
  'docker-compose.yml',
  'start.sh',
  'start.bat',
  'config.json',
  'sscconfig.json',
  'motd.txt',
  'rules.txt',
  'whitelist.txt',
  'packages.json',
];

export default function InstallSetupView({ server, meta, onRefresh, onNotify }: InstallSetupViewProps) {
  const [form, setForm] = useState<InstallConfig>(server.install);
  const [bundle, setBundle] = useState<InstallBundle | null>(null);
  const [setupLink, setSetupLink] = useState<SetupLinkInfo | null>(null);
  const [activeFile, setActiveFile] = useState<string>(
    server.install.deployMode === 'docker' ? 'docker-compose.yml' : server.install.platform === 'windows' ? 'install.ps1' : 'install.sh'
  );
  const [saving, setSaving] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [applyingPreset, setApplyingPreset] = useState<string | null>(null);

  // Remote server connector
  const [remoteUrl, setRemoteUrl] = useState(server.remoteUrl || '');
  const [remoteToken, setRemoteToken] = useState('');
  const [remoteResult, setRemoteResult] = useState<string | null>(null);
  const [testingRemote, setTestingRemote] = useState(false);

  useEffect(() => {
    setForm(server.install);
    setRemoteUrl(server.remoteUrl || '');
    apiFetch<InstallBundle>(`/api/servers/${server.id}/install/bundle`)
      .then((b) => setBundle(b))
      .catch(() => {});
    apiFetch<SetupLinkInfo>(`/api/servers/${server.id}/setup-link`)
      .then((l) => setSetupLink(l))
      .catch(() => {});
  }, [server.id, server.install, server.remoteUrl]);

  const update = <K extends keyof InstallConfig>(key: K, value: InstallConfig[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await apiFetch<{ install: InstallConfig; bundle: InstallBundle }>(
        `/api/servers/${server.id}/install`,
        { method: 'PUT', body: JSON.stringify(form) }
      );
      setBundle(res.bundle);
      onNotify('Installer configuration saved to disk and scripts regenerated.');
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleApplyPreset = async (presetId: string) => {
    setApplyingPreset(presetId);
    try {
      const res = await apiFetch<{ preset: { name: string } }>(`/api/servers/${server.id}/preset`, {
        method: 'POST',
        body: JSON.stringify({ presetId }),
      });
      onNotify(`Applied "${res.preset.name}" preset.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setApplyingPreset(null);
    }
  };

  const handleRotateSetupLink = async () => {
    try {
      const l = await apiFetch<SetupLinkInfo>(`/api/servers/${server.id}/setup-link/rotate`, { method: 'POST' });
      setSetupLink(l);
      onNotify('Generated a fresh one-click shell fetch link. Old link revoked.');
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleCopy = async (text: string, key: string) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
      onNotify('Copied to clipboard.');
    }
  };

  const handleDownloadAll = () => {
    if (!bundle) return;
    downloadTextFile(`${server.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-install-bundle.json`, JSON.stringify(bundle.files, null, 2), 'application/json');
    onNotify('Downloaded full setup bundle JSON.');
  };

  const handleTestRemote = async (saveConnection: boolean) => {
    if (!remoteUrl.trim()) {
      onNotify('Enter a remote REST API URL first.', 'error');
      return;
    }
    setTestingRemote(true);
    setRemoteResult(null);
    try {
      const res = await apiFetch<{ ok: boolean; status: number; data: unknown }>(
        `/api/servers/${server.id}/remote-test`,
        {
          method: 'POST',
          body: JSON.stringify({ remoteUrl: remoteUrl.trim(), remoteToken: remoteToken.trim(), save: saveConnection }),
        }
      );
      setRemoteResult(JSON.stringify(res.data, null, 2));
      onNotify(saveConnection ? 'Live TShock server linked & synced!' : 'Connection test succeeded.');
      if (saveConnection) onRefresh();
    } catch (err: any) {
      setRemoteResult(err.message);
      onNotify(err.message, 'error');
    } finally {
      setTestingRemote(false);
    }
  };

  const handleDisconnectRemote = async () => {
    try {
      await apiFetch(`/api/servers/${server.id}/remote-disconnect`, { method: 'POST' });
      setRemoteToken('');
      setRemoteResult(null);
      onNotify('Switched back to local studio-managed mode.');
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const currentContent = bundle?.files?.[activeFile] ?? '';

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-6 border-b border-[#d6d0c4] dark:border-white/10">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#151b17] dark:text-[#e8edf3]">
            Install &amp; Setup Studio
          </h1>
          <p className="mt-1 text-sm text-[#586058] dark:text-[#8b98a9]">
            Fetch your entire server bundle with one shell command, apply Terraria presets, or link a live remote TShock server.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleDownloadAll}
            disabled={!bundle}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] text-[#151b17] dark:text-[#e8edf3] hover:bg-[#eae6dd] dark:hover:bg-white/5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            Export JSON
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white terraria-btn-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Saving...' : 'Save & Regenerate'}
          </button>
        </div>
      </div>

      {/* Browser Access (LAN / Phone Control Panel) */}
      <BrowserAccessPanel onNotify={onNotify} />

      {/* ONE-CLICK SHELL FETCH COMMAND (Primary export workflow) */}
      <section className="rounded-xl border border-emerald-600/35 dark:border-emerald-500/35 bg-gradient-to-br from-[#0e1e1a] to-[#0c141d] p-5 text-slate-100 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-emerald-300">
              One-click server fetch command
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Run this on your VPS or PC to create the folder structure and download all synced installer scripts, Docker manifests, and configs automatically.
            </p>
          </div>
          <button
            onClick={handleRotateSetupLink}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-400/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Rotate Link
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
              <span>Linux / macOS (bash)</span>
              <button
                onClick={() => setupLink && handleCopy(setupLink.bashCommand, 'oneclick-sh')}
                className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200 cursor-pointer"
              >
                {copiedKey === 'oneclick-sh' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedKey === 'oneclick-sh' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="p-3 text-xs font-mono leading-relaxed rounded-lg bg-black/55 border border-white/10 text-emerald-200 whitespace-pre-wrap break-all select-all">
              {setupLink?.bashCommand || 'Generating fetch command...'}
            </pre>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
              <span>Windows (PowerShell)</span>
              <button
                onClick={() => setupLink && handleCopy(setupLink.powershellCommand, 'oneclick-ps')}
                className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200 cursor-pointer"
              >
                {copiedKey === 'oneclick-ps' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedKey === 'oneclick-ps' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="p-3 text-xs font-mono leading-relaxed rounded-lg bg-black/55 border border-white/10 text-sky-200 whitespace-pre-wrap break-all select-all">
              {setupLink?.powershellCommand || 'Generating fetch command...'}
            </pre>
          </div>
        </div>
      </section>

      {/* One-Click Server Presets */}
      <section className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#586058] dark:text-[#8b98a9]">
          <Sparkles className="w-3.5 h-3.5 text-amber-500" />
          <span>One-click realm presets</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {meta.presets.map((p) => (
            <button
              key={p.id}
              onClick={() => handleApplyPreset(p.id)}
              disabled={applyingPreset === p.id}
              className="text-left p-4 rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] hover:border-emerald-600/60 dark:hover:border-emerald-500/60 transition-colors cursor-pointer terraria-panel"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">
                  {p.name}
                </span>
                <span className="text-[11px] font-mono text-amber-700 dark:text-amber-400">
                  {['Classic', 'Expert', 'Master', 'Journey'][p.difficulty]}
                </span>
              </div>
              <p className="mt-1 text-xs text-[#586058] dark:text-[#8b98a9] leading-relaxed">{p.tagline}</p>
            </button>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left: Configuration form */}
        <div className="xl:col-span-5 space-y-6">
          {/* Connect an existing live TShock server */}
          <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-3 terraria-panel">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-sky-500" />
                <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">
                  Live TShock server proxy
                </h2>
              </div>
              {server.mode === 'remote' && (
                <button
                  onClick={handleDisconnectRemote}
                  className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                >
                  <Unlink className="w-3 h-3" />
                  Unlink
                </button>
              )}
            </div>
            <p className="text-xs text-[#586058] dark:text-[#8b98a9]">
              Link a running TShock server REST endpoint (e.g. <code className="font-mono">http://your-host:7878</code>). Once saved, Console, Broadcasts, Players, Bans, and World Actions proxy live directly to it.
            </p>
            <input
              type="url"
              value={remoteUrl}
              onChange={(e) => setRemoteUrl(e.target.value)}
              placeholder="http://127.0.0.1:7878"
              className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
            />
            <input
              type="password"
              value={remoteToken}
              onChange={(e) => setRemoteToken(e.target.value)}
              placeholder={server.hasRemoteToken ? 'Token saved (enter new to replace)' : 'TShock REST API token'}
              className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
            />
            <div className="flex gap-2">
              <button
                onClick={() => handleTestRemote(false)}
                disabled={testingRemote}
                className="flex-1 px-3 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 text-[#151b17] dark:text-[#e8edf3] hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              >
                Test Connection
              </button>
              <button
                onClick={() => handleTestRemote(true)}
                disabled={testingRemote}
                className="flex-1 px-3 py-2 text-xs font-semibold rounded-lg bg-sky-700 hover:bg-sky-600 dark:bg-sky-600 dark:hover:bg-sky-500 text-white cursor-pointer"
              >
                Link &amp; Sync Live
              </button>
            </div>
            {remoteResult && (
              <pre className="mt-2 p-3 text-xs font-mono rounded-lg bg-[#0d1117] border border-white/10 text-slate-200 overflow-x-auto max-h-40">
                {remoteResult}
              </pre>
            )}
          </section>

          <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-4 terraria-panel">
            <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">
              1. Target environment
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">Operating system</span>
                <select
                  value={form.platform}
                  onChange={(e) => {
                    const p = e.target.value as InstallConfig['platform'];
                    update('platform', p);
                    if (p === 'windows') setActiveFile('install.ps1');
                    else if (form.deployMode !== 'docker') setActiveFile('install.sh');
                  }}
                  className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                >
                  <option value="linux">Linux</option>
                  <option value="windows">Windows</option>
                  <option value="osx">macOS</option>
                </select>
              </label>

              <label className="block">
                <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">Architecture</span>
                <select
                  value={form.arch}
                  onChange={(e) => update('arch', e.target.value as InstallConfig['arch'])}
                  className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                >
                  <option value="x64">x64 (amd64)</option>
                  <option value="arm64">arm64</option>
                </select>
              </label>

              <label className="block">
                <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">Deployment mode</span>
                <select
                  value={form.deployMode}
                  onChange={(e) => {
                    const m = e.target.value as InstallConfig['deployMode'];
                    update('deployMode', m);
                    if (m === 'docker') setActiveFile('docker-compose.yml');
                    else setActiveFile(form.platform === 'windows' ? 'install.ps1' : 'install.sh');
                  }}
                  className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                >
                  <option value="docker">Docker Compose</option>
                  <option value="native">Native Script Installer</option>
                  <option value="source">Build from Source</option>
                </select>
              </label>

              <label className="block">
                <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">TShock version</span>
                <input
                  type="text"
                  value={form.tshockVersion}
                  onChange={(e) => update('tshockVersion', e.target.value)}
                  className="mt-1 w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                />
              </label>

              <label className="block">
                <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">.NET runtime</span>
                <input
                  type="text"
                  value={form.dotnetVersion}
                  onChange={(e) => update('dotnetVersion', e.target.value)}
                  className="mt-1 w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                />
              </label>

              <label className="block">
                <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">Install folder</span>
                <input
                  type="text"
                  value={form.installDir}
                  onChange={(e) => update('installDir', e.target.value)}
                  className="mt-1 w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                />
              </label>
            </div>
          </section>

          <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-4 terraria-panel">
            <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">
              2. World &amp; network flags
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">Game port</span>
                <input
                  type="number"
                  value={form.port}
                  onChange={(e) => update('port', Number(e.target.value) || 7777)}
                  className="mt-1 w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">REST API port</span>
                <input
                  type="number"
                  value={form.restPort}
                  onChange={(e) => update('restPort', Number(e.target.value) || 7878)}
                  className="mt-1 w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">Max players</span>
                <input
                  type="number"
                  min={1}
                  max={255}
                  value={form.maxPlayers}
                  onChange={(e) => update('maxPlayers', Number(e.target.value) || 8)}
                  className="mt-1 w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">Tile provider</span>
                <select
                  value={form.tileProvider}
                  onChange={(e) => update('tileProvider', e.target.value as InstallConfig['tileProvider'])}
                  className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                >
                  <option value="constileation">Constileation</option>
                  <option value="heaptile">HeapTile</option>
                  <option value="default">Default</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">Auto-create world</span>
                <select
                  value={form.autoCreate}
                  onChange={(e) => update('autoCreate', Number(e.target.value) as 0 | 1 | 2 | 3)}
                  className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                >
                  <option value={0}>Disabled (load existing)</option>
                  <option value={1}>Small (4200×1200)</option>
                  <option value={2}>Medium (6400×1800)</option>
                  <option value={3}>Large (8400×2400)</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">Difficulty</span>
                <select
                  value={form.difficulty}
                  onChange={(e) => update('difficulty', Number(e.target.value) as 0 | 1 | 2 | 3)}
                  className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                >
                  <option value={0}>Classic (0)</option>
                  <option value={1}>Expert (1)</option>
                  <option value={2}>Master (2)</option>
                  <option value={3}>Journey (3)</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">World evil</span>
                <select
                  value={form.worldEvil}
                  onChange={(e) => update('worldEvil', e.target.value as InstallConfig['worldEvil'])}
                  className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                >
                  <option value="random">Random</option>
                  <option value="corrupt">Corruption</option>
                  <option value="crimson">Crimson</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">Server password</span>
                <input
                  type="text"
                  value={form.password}
                  onChange={(e) => update('password', e.target.value)}
                  placeholder="Optional"
                  className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                />
              </label>
            </div>
          </section>
        </div>

        {/* Right: Generated command & file viewer */}
        <div className="xl:col-span-7 space-y-6">
          <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-3 terraria-panel">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">
                Generated startup command
              </h2>
              <button
                onClick={() => bundle && handleCopy(bundle.cliCommand, 'cli')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#d6d0c4] dark:border-white/10 text-[#151b17] dark:text-[#e8edf3] hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer whitespace-nowrap shrink-0"
              >
                {copiedKey === 'cli' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey === 'cli' ? 'Copied' : 'Copy command'}
              </button>
            </div>
            <pre className="p-3.5 text-xs font-mono leading-relaxed rounded-lg bg-[#0d1117] text-emerald-200 border border-white/10 whitespace-pre-wrap break-words select-all">
              {bundle?.cliCommand || 'Loading...'}
            </pre>
            {bundle && (
              <p className="text-xs text-[#586058] dark:text-[#8b98a9] break-all">
                .NET runtime archive: <span className="font-mono">{bundle.dotnetRuntimeUrl}</span>
              </p>
            )}
          </section>

          <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden terraria-panel">
            <div className="px-4 py-3 border-b border-[#d6d0c4] dark:border-white/10 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-1 overflow-x-auto">
                {FILE_ORDER.map((fname) => (
                  <button
                    key={fname}
                    onClick={() => setActiveFile(fname)}
                    className={`px-2.5 py-1.5 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      activeFile === fname
                        ? 'bg-emerald-700 text-white dark:bg-emerald-600'
                        : 'text-[#586058] dark:text-[#8b98a9] hover:bg-[#eae6dd] dark:hover:bg-white/5'
                    }`}
                  >
                    {fname}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => handleCopy(currentContent, activeFile)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#d6d0c4] dark:border-white/10 text-[#151b17] dark:text-[#e8edf3] hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer whitespace-nowrap"
                >
                  {copiedKey === activeFile ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  Copy
                </button>
                <button
                  onClick={() => downloadTextFile(activeFile, currentContent)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </button>
              </div>
            </div>
            <pre className="p-5 text-xs font-mono leading-relaxed bg-[#0d1117] text-slate-100 overflow-auto max-h-[500px]">
              {currentContent}
            </pre>
          </section>
        </div>
      </div>
    </div>
  );
}
