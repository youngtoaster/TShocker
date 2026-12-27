import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Save,
  Plus,
  Trash2,
  Sun,
  Moon,
  CloudRain,
  Wind,
  Flame,
  Skull,
  Upload,
  FolderOpen,
  Copy,
  Check,
  CheckCircle2,
  Circle,
} from 'lucide-react';
import type { ParsedWorldMeta, ServerDetail, WorldFileEntry } from '../types';
import { apiFetch, copyToClipboard, formatBytes, formatShortDate, formatWorldTime } from '../lib/api';
import WorldMapCanvas from './WorldMapCanvas';

interface WorldViewProps {
  server: ServerDetail;
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export default function WorldView({ server, onRefresh, onNotify }: WorldViewProps) {
  const [subTab, setSubTab] = useState<'controls' | 'bosses' | 'warps' | 'regions' | 'backups'>('controls');
  const [mapMode, setMapMode] = useState<'inspect' | 'draw-region' | 'place-warp' | 'pin' | 'probe'>('inspect');
  const [worldNameInput, setWorldNameInput] = useState(server.world.name);

  // Real .wld state
  const [worldFiles, setWorldFiles] = useState<WorldFileEntry[]>([]);
  const [worldsDir, setWorldsDir] = useState('');
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [parsedMeta, setParsedMeta] = useState<ParsedWorldMeta | null>(null);
  const [mapNonce, setMapNonce] = useState(0);
  const [copiedSeed, setCopiedSeed] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Warps
  const [warpName, setWarpName] = useState('');
  const [warpX, setWarpX] = useState(String(Math.round(server.world.maxTilesX / 2)));
  const [warpY, setWarpY] = useState(String(Math.round(server.world.maxTilesY * 0.27)));
  const [warpHidden, setWarpHidden] = useState(false);

  // Regions
  const [regName, setRegName] = useState('');
  const [regX1, setRegX1] = useState('4100');
  const [regY1, setRegY1] = useState('280');
  const [regX2, setRegX2] = useState('4300');
  const [regY2, setRegY2] = useState('380');
  const [regGroups, setRegGroups] = useState('admin,owner');
  const [regDisableBuild, setRegDisableBuild] = useState(true);

  const [mapError, setMapError] = useState('');
  const [reading, setReading] = useState(true);
  const [saving, setSaving] = useState(false);
  const mapRequest = useRef(0);
  const forms = useRef<HTMLDivElement>(null);
  const showForm = (tab: 'warps' | 'regions') => {
    setSubTab(tab);
    setMapMode('inspect');
    requestAnimationFrame(() => forms.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };

  const loadWorldData = useCallback(async (fileOverride?: string) => {
    const id = ++mapRequest.current;
    setReading(true);
    try {
      const root = `/api/servers/${server.id}/world`;
      const files = await apiFetch<{ worldsDir: string; files: WorldFileEntry[]; activeFile?: string }>(root + '/files');
      if (id !== mapRequest.current) return;
      setWorldsDir(files.worldsDir);
      setWorldFiles(files.files);
      const file = fileOverride || files.activeFile || files.files[0]?.fileName || '';
      setSelectedFile(file);
      setParsedMeta(old => old?.fileName === file ? old : null);
      const data = file ? await apiFetch<{ meta: ParsedWorldMeta | null }>(root + '/parsed?file=' + encodeURIComponent(file)) : null;
      if (id !== mapRequest.current) return;
      setParsedMeta(data?.meta ?? null);
      setMapError('');
      return !!data?.meta;
    } catch (error: any) {
      if (id === mapRequest.current) setMapError(error.message);
    } finally {
      if (id === mapRequest.current) setReading(false);
    }
  }, [server.id]);

  // App already subscribes to players, world time and save events.
  useEffect(() => {
    void loadWorldData();
    return () => { mapRequest.current++; };
  }, [loadWorldData, server.world.lastSavedAt, server.status, server.install.worldFile]);

  useEffect(() => { setWorldNameInput(server.world.name); }, [server.world.name]);

  const act = async (action: string, value?: unknown, msg?: string) => {
    try {
      await apiFetch(`/api/servers/${server.id}/world/action`, {
        method: 'POST',
        body: JSON.stringify({ action, value }),
      });
      if (msg) onNotify(msg);
      onRefresh();
      setMapNonce((n) => n + 1);
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleImportWorld = async () => {
    if (window.tshockerDesktop?.pickFiles) {
      const paths = await window.tshockerDesktop.pickFiles({
        title: 'Select Terraria .wld world file',
        filters: [{ name: 'Terraria World', extensions: ['wld'] }],
      });
      if (!paths.length) return;
      try {
        const res = await apiFetch<{ meta: ParsedWorldMeta }>(`/api/servers/${server.id}/world/import-wld`, {
          method: 'POST',
          body: JSON.stringify({ filePath: paths[0] }),
        });
        onNotify(`Imported real world "${res.meta.name}"`);
        setSelectedFile(res.meta.fileName);
        await loadWorldData(res.meta.fileName);
        setMapNonce((n) => n + 1);
        onRefresh();
      } catch (err: any) {
        onNotify(err.message, 'error');
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handleBrowserFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const base64 = btoa(binary);
      const res = await apiFetch<{ meta: ParsedWorldMeta }>(`/api/servers/${server.id}/world/import-wld`, {
        method: 'POST',
        body: JSON.stringify({ fileName: file.name, base64 }),
      });
      onNotify(`Uploaded and parsed "${res.meta.name}"`);
      setSelectedFile(res.meta.fileName);
      await loadWorldData(res.meta.fileName);
      setMapNonce((n) => n + 1);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleSelectWorldFile = async (fileName: string) => {
    try {
      await apiFetch(`/api/servers/${server.id}/world/select-wld`, {
        method: 'POST',
        body: JSON.stringify({ fileName }),
      });
      setSelectedFile(fileName);
      await loadWorldData(fileName);
      setMapNonce((n) => n + 1);
      onNotify(`Switched active world to ${fileName}`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleAddWarp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!warpName.trim()) return;
    try {
      await apiFetch(`/api/servers/${server.id}/warps`, {
        method: 'POST',
        body: JSON.stringify({ name: warpName.trim(), x: Number(warpX), y: Number(warpY), hidden: warpHidden }),
      });
      setWarpName('');
      onNotify('Warp created.');
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleDeleteWarp = async (name: string) => {
    try {
      await apiFetch(`/api/servers/${server.id}/warps/${encodeURIComponent(name)}`, { method: 'DELETE' });
      onNotify(`Removed warp '${name}'.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleAddRegion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regName.trim()) return;
    try {
      await apiFetch(`/api/servers/${server.id}/regions`, {
        method: 'POST',
        body: JSON.stringify({
          name: regName.trim(),
          x1: Number(regX1),
          y1: Number(regY1),
          x2: Number(regX2),
          y2: Number(regY2),
          allowedGroups: regGroups,
          disableBuild: regDisableBuild,
        }),
      });
      setRegName('');
      onNotify('Region created.');
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleDeleteRegion = async (name: string) => {
    try {
      await apiFetch(`/api/servers/${server.id}/regions/${encodeURIComponent(name)}`, { method: 'DELETE' });
      onNotify(`Removed region '${name}'.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleDeleteBackup = async (id: string) => {
    try {
      await apiFetch(`/api/servers/${server.id}/backups/${id}`, { method: 'DELETE' });
      onNotify('Backup deleted.');
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const defeatedCount = parsedMeta ? parsedMeta.bosses.filter((b) => b.defeated).length : 0;

  return (
    <div className="space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        accept=".wld"
        className="hidden"
        onChange={handleBrowserFileUpload}
      />

      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 pb-5 border-b border-[#d6d0c4] dark:border-white/10">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#151b17] dark:text-[#e8edf3]">
            World &amp; live map
          </h1>
          <p className="mt-1 text-sm text-[#586058] dark:text-[#8b98a9] tabular-nums">
            {parsedMeta ? parsedMeta.name : server.world.name} ·{' '}
            {parsedMeta ? `${parsedMeta.maxTilesX}×${parsedMeta.maxTilesY}` : `${server.world.maxTilesX}×${server.world.maxTilesY}`} ·{' '}
            {formatWorldTime(server.status === 'running' ? server.world.time : parsedMeta?.time ?? server.world.time, server.status === 'running' ? server.world.dayTime : parsedMeta?.dayTime ?? server.world.dayTime)}
            {parsedMeta && ` · ${parsedMeta.crimson ? 'Crimson' : 'Corruption'} · ${parsedMeta.hardmode ? 'Hardmode' : 'Pre-Hardmode'}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {worldFiles.length > 0 && (
            <select
              value={selectedFile}
              onChange={(e) => handleSelectWorldFile(e.target.value)}
              className="px-3 py-1.5 text-xs font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922]"
              aria-label="Select world file"
            >
              {worldFiles.map((wf) => (
                <option key={wf.fileName} value={wf.fileName}>
                  {wf.fileName} ({formatBytes(wf.sizeBytes)})
                </option>
              ))}
            </select>
          )}
          <button
            onClick={handleImportWorld}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Import .wld
          </button>
          {worldsDir && window.tshockerDesktop?.openFolder && (
            <button
              onClick={() => window.tshockerDesktop?.openFolder(worldsDir)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Folder
            </button>
          )}
        </div>
      </div>

      {/* Real Binary World Map Canvas */}
      <WorldMapCanvas
        key={JSON.stringify([server.id, selectedFile, parsedMeta?.worldId])}
        loading={reading}
        saving={saving}
        error={mapError}
        serverId={server.id}
        engine={server.engine}
        managed={server.mode !== "remote"}
        serverStatus={server.status}
        world={server.world}
        parsedMeta={parsedMeta}
        selectedFileName={selectedFile}
        regions={server.regions}
        warps={server.warps}
        players={server.players}
        mode={mapMode}
        onModeChange={setMapMode}
        onImportWorld={handleImportWorld}
        mapRefreshNonce={mapNonce}
        onForceRefreshMap={async () => {
          setSaving(true);
          try {
            await apiFetch(`/api/servers/${server.id}/world/save-and-refresh`, { method: 'POST' });
            if (await loadWorldData()) {
              setMapNonce(n => n + 1);
              onNotify('Updated map from the saved world.');
            }
          } catch (error: any) {
            onNotify(error.message, 'error');
          } finally {
            setSaving(false);
          }
        }}
        onSelectRegionBounds={({ x1, y1, x2, y2 }) => {
          setRegX1(String(x1));
          setRegY1(String(y1));
          setRegX2(String(x2));
          setRegY2(String(y2));
          showForm('regions');
          onNotify(`Captured region bounds [${x1}, ${y1} → ${x2}, ${y2}].`);
        }}
        onSelectWarpPoint={({ x, y }) => {
          setWarpX(String(x));
          setWarpY(String(y));
          showForm('warps');
          onNotify(`Selected warp point (${x}, ${y}).`);
        }}
      />

      {/* Real parsed world summary strip */}
      {parsedMeta && (
        <div className="grid grid-cols-2 lg:grid-cols-4 rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] divide-y lg:divide-y-0 lg:divide-x divide-[#d6d0c4] dark:divide-white/10">
          <div className="p-4 space-y-1">
            <span className="text-xs text-[#586058] dark:text-[#8b98a9]">World seed</span>
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm font-medium text-[#151b17] dark:text-[#e8edf3] truncate">
                {parsedMeta.seed || 'N/A'}
              </span>
              {parsedMeta.seed && (
                <button
                  onClick={async () => {
                    await copyToClipboard(parsedMeta.seed);
                    setCopiedSeed(true);
                    setTimeout(() => setCopiedSeed(false), 1500);
                  }}
                  className="text-[#586058] hover:text-emerald-500 cursor-pointer shrink-0"
                  aria-label="Copy seed"
                >
                  {copiedSeed ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              )}
            </div>
          </div>
          <div className="p-4 space-y-1">
            <span className="text-xs text-[#586058] dark:text-[#8b98a9]">Difficulty &amp; evil</span>
            <p className="font-display text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">
              {parsedMeta.difficultyLabel} · {parsedMeta.crimson ? 'Crimson' : 'Corruption'}
            </p>
          </div>
          <div className="p-4 space-y-1">
            <span className="text-xs text-[#586058] dark:text-[#8b98a9]">Boss progression</span>
            <p className="font-mono text-sm font-medium text-emerald-600 dark:text-emerald-400 tabular-nums">
              {defeatedCount} / {parsedMeta.bosses.length} defeated
            </p>
          </div>
          <div className="p-4 space-y-1">
            <span className="text-xs text-[#586058] dark:text-[#8b98a9]">World file</span>
            <p className="font-mono text-xs text-[#151b17] dark:text-[#e8edf3] truncate tabular-nums">
              {formatBytes(parsedMeta.fileSize)} · {formatShortDate(parsedMeta.modifiedAt)}
            </p>
          </div>
        </div>
      )}

      <div ref={forms} className="scroll-mt-20" />
      <div className="flex items-center gap-1 p-1 rounded-lg bg-[#eae6dd] dark:bg-[#131922] border border-[#d6d0c4] dark:border-white/10 w-fit overflow-x-auto max-w-full">
        {[
          { id: 'controls', label: 'Controls' },
          { id: 'bosses', label: `Bosses${parsedMeta ? ` (${defeatedCount}/${parsedMeta.bosses.length})` : ''}` },
          { id: 'warps', label: `Warps (${server.warps.length})` },
          { id: 'regions', label: `Regions (${server.regions.length})` },
          { id: 'backups', label: `Backups (${server.backups.length})` },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => {
              setSubTab(t.id as any);
              setMapMode(t.id === 'warps' ? 'place-warp' : t.id === 'regions' ? 'draw-region' : 'inspect');
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors ${
              subTab === t.id
                ? 'bg-[#fbfaf7] dark:bg-[#1e2736] text-[#151b17] dark:text-white shadow-xs'
                : 'text-[#586058] dark:text-[#8b98a9] hover:text-[#151b17] dark:hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Controls */}
      {subTab === 'controls' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">Time &amp; weather</h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { label: 'Dawn', val: 'day', icon: Sun },
                { label: 'Noon', val: 'noon', icon: Sun },
                { label: 'Dusk', val: 'night', icon: Moon },
                { label: 'Midnight', val: 'midnight', icon: Moon },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.val}
                    onClick={() => act('time', item.val, `Time set to ${item.label}.`)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {item.label}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => act('rain', undefined, 'Toggled rain.')}
                className="flex items-center justify-between px-3 py-2 text-xs rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2"><CloudRain className="w-3.5 h-3.5" /> Rain</span>
                <span className="font-mono text-[#586058] dark:text-[#8b98a9]">{server.world.rain ? 'On' : 'Off'}</span>
              </button>
              <button
                onClick={() => act('sandstorm', undefined, 'Toggled sandstorm.')}
                className="flex items-center justify-between px-3 py-2 text-xs rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2"><Wind className="w-3.5 h-3.5" /> Sandstorm</span>
                <span className="font-mono text-[#586058] dark:text-[#8b98a9]">{server.world.sandstorm ? 'On' : 'Off'}</span>
              </button>
              <button
                onClick={() => act('bloodmoon', undefined, 'Toggled Blood Moon.')}
                className="flex items-center justify-between px-3 py-2 text-xs rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2"><Moon className="w-3.5 h-3.5 text-rose-500" /> Blood Moon</span>
                <span className="font-mono text-[#586058] dark:text-[#8b98a9]">{server.world.bloodMoon ? 'Active' : 'Off'}</span>
              </button>
              <button
                onClick={() => act('eclipse', undefined, 'Toggled Solar Eclipse.')}
                className="flex items-center justify-between px-3 py-2 text-xs rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2"><Sun className="w-3.5 h-3.5 text-amber-500" /> Eclipse</span>
                <span className="font-mono text-[#586058] dark:text-[#8b98a9]">{server.world.eclipse ? 'Active' : 'Off'}</span>
              </button>
            </div>
          </section>

          <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">World actions</h2>
            <div className="flex gap-2">
              <input
                type="text"
                value={worldNameInput}
                onChange={(e) => setWorldNameInput(e.target.value)}
                className="flex-1 px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
              />
              <button
                onClick={() => act('rename', worldNameInput, 'World renamed.')}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              >
                Rename
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => act('save', undefined, 'World saved.')}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Save world
              </button>
              <button
                onClick={() => act('backup', undefined, 'Backup created.')}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Create backup
              </button>
              <button
                onClick={() => act('meteor', undefined, 'Meteor dropped.')}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              >
                <Flame className="w-3.5 h-3.5 text-amber-500" />
                Drop meteor
              </button>
              <button
                onClick={() => act('butcher', false, 'Butchered hostile NPCs.')}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              >
                <Skull className="w-3.5 h-3.5 text-rose-500" />
                Butcher NPCs
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Bosses progression from real .wld */}
      {subTab === 'bosses' && (
        <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5">
          {!parsedMeta ? (
            <p className="text-sm text-[#586058] dark:text-[#8b98a9]">
              Import or generate a real <code className="font-mono">.wld</code> file to inspect live boss progression flags.
            </p>
          ) : (
            <div className="space-y-4">
              {parsedMeta.specialSeeds.length > 0 && (
                <div className="flex flex-wrap gap-2 text-xs">
                  <span className="text-[#586058] dark:text-[#8b98a9]">Special seeds:</span>
                  {parsedMeta.specialSeeds.map((s) => (
                    <span key={s} className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium">
                      {s}
                    </span>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {parsedMeta.bosses.map((b) => (
                  <div
                    key={b.name}
                    className={`px-3.5 py-2.5 rounded-lg border flex items-center justify-between text-xs ${
                      b.defeated
                        ? 'border-emerald-500/35 bg-emerald-500/8 text-[#151b17] dark:text-[#e8edf3]'
                        : 'border-[#d6d0c4] dark:border-white/10 text-[#586058] dark:text-[#8b98a9]'
                    }`}
                  >
                    <span className="font-medium">{b.name}</span>
                    {b.defeated ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Defeated
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <Circle className="w-3 h-3" /> Pending
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Warps */}
      {subTab === 'warps' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form
            onSubmit={handleAddWarp}
            className="lg:col-span-5 rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-3 h-fit"
          >
            <h2 className="text-sm font-semibold">Add warp (or click map)</h2>
            <input
              type="text"
              required
              value={warpName}
              onChange={(e) => setWarpName(e.target.value)}
              placeholder="Warp name (e.g. arena)"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                value={warpX}
                onChange={(e) => setWarpX(e.target.value)}
                placeholder="Tile X"
                className="px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
              />
              <input
                type="number"
                value={warpY}
                onChange={(e) => setWarpY(e.target.value)}
                placeholder="Tile Y"
                className="px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-[#586058] dark:text-[#8b98a9]">
              <input type="checkbox" checked={warpHidden} onChange={(e) => setWarpHidden(e.target.checked)} className="accent-emerald-600" />
              Hidden warp
            </label>
            <button type="submit" className="w-full py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer">
              Add warp
            </button>
          </form>
          <div className="lg:col-span-7 rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden">
            {server.warps.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#586058] dark:text-[#8b98a9]">No warps configured yet.</div>
            ) : (
              <div className="divide-y divide-[#eae6dd] dark:divide-white/8">
                {server.warps.map((w) => (
                  <div key={w.name} className="px-4 py-3 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-semibold text-[#151b17] dark:text-[#e8edf3]">{w.name}</span>
                      <span className="ml-2 font-mono text-[#586058] dark:text-[#8b98a9]">({w.x}, {w.y})</span>
                    </div>
                    <button onClick={() => handleDeleteWarp(w.name)} className="text-[#586058] hover:text-rose-500 cursor-pointer">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Regions */}
      {subTab === 'regions' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form
            onSubmit={handleAddRegion}
            className="lg:col-span-5 rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-3 h-fit"
          >
            <h2 className="text-sm font-semibold">Add protected region (or drag map)</h2>
            <input
              type="text"
              required
              value={regName}
              onChange={(e) => setRegName(e.target.value)}
              placeholder="Region name (e.g. spawn-town)"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
            />
            <div className="grid grid-cols-2 gap-2">
              <input type="number" value={regX1} onChange={(e) => setRegX1(e.target.value)} placeholder="X1" className="px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]" />
              <input type="number" value={regY1} onChange={(e) => setRegY1(e.target.value)} placeholder="Y1" className="px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]" />
              <input type="number" value={regX2} onChange={(e) => setRegX2(e.target.value)} placeholder="X2" className="px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]" />
              <input type="number" value={regY2} onChange={(e) => setRegY2(e.target.value)} placeholder="Y2" className="px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]" />
            </div>
            <input type="text" value={regGroups} onChange={(e) => setRegGroups(e.target.value)} placeholder="Allowed groups (comma-separated)" className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]" />
            <label className="flex items-center gap-2 text-xs text-[#586058] dark:text-[#8b98a9]">
              <input type="checkbox" checked={regDisableBuild} onChange={(e) => setRegDisableBuild(e.target.checked)} className="accent-emerald-600" />
              Protect against building &amp; breaking
            </label>
            <button type="submit" className="w-full py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer">
              Add region
            </button>
          </form>
          <div className="lg:col-span-7 rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden">
            {server.regions.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#586058] dark:text-[#8b98a9]">No protected regions yet.</div>
            ) : (
              <div className="divide-y divide-[#eae6dd] dark:divide-white/8">
                {server.regions.map((r) => (
                  <div key={r.name} className="px-4 py-3 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-semibold text-[#151b17] dark:text-[#e8edf3]">{r.name}</span>
                      <span className="ml-2 font-mono text-[#586058] dark:text-[#8b98a9]">[{r.x1},{r.y1} → {r.x2},{r.y2}]</span>
                    </div>
                    <button onClick={() => handleDeleteRegion(r.name)} className="text-[#586058] hover:text-rose-500 cursor-pointer">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Backups */}
      {subTab === 'backups' && (
        <div className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden">
          {server.backups.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#586058] dark:text-[#8b98a9]">
              No world backups yet. Click Create backup under Controls to save a snapshot.
            </div>
          ) : (
            <div className="divide-y divide-[#eae6dd] dark:divide-white/8">
              {server.backups.map((b) => (
                <div key={b.id} className="px-4 py-3 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-mono text-[#151b17] dark:text-[#e8edf3]">{b.filename}</p>
                    <p className="text-[#586058] dark:text-[#8b98a9]">{formatBytes(b.sizeBytes)} · {formatShortDate(b.createdAt)}</p>
                  </div>
                  <button onClick={() => handleDeleteBackup(b.id)} className="text-[#586058] hover:text-rose-500 cursor-pointer">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
