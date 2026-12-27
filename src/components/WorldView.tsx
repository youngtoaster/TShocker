import React, { useEffect, useState } from 'react';
import { Save, Plus, Trash2, Sun, Moon, CloudRain, Wind, Flame, Skull } from 'lucide-react';
import type { ServerDetail } from '../types';
import { apiFetch, formatBytes, formatWorldTime } from '../lib/api';
import WorldMapCanvas from './WorldMapCanvas';

interface WorldViewProps {
  server: ServerDetail;
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export default function WorldView({ server, onRefresh, onNotify }: WorldViewProps) {
  const [subTab, setSubTab] = useState<'controls' | 'warps' | 'regions' | 'backups'>('controls');
  const [mapMode, setMapMode] = useState<'inspect' | 'draw-region' | 'place-warp'>('inspect');
  const [worldNameInput, setWorldNameInput] = useState(server.world.name);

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

  useEffect(() => {
    setWorldNameInput(server.world.name);
  }, [server.id, server.world.name]);

  const act = async (action: string, value?: unknown, msg?: string) => {
    try {
      await apiFetch(`/api/servers/${server.id}/world/action`, {
        method: 'POST',
        body: JSON.stringify({ action, value }),
      });
      if (msg) onNotify(msg);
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-[#d5cebd] dark:border-[#253344]">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#1c241d] dark:text-[#e6edf3]">
            World Map, Warps &amp; Regions
          </h1>
          <p className="mt-1 text-sm text-[#586153] dark:text-[#8ea0b5] tabular-nums">
            {server.world.name} · {server.world.maxTilesX}×{server.world.maxTilesY} · {formatWorldTime(server.world.time, server.world.dayTime)}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#ebe6da] dark:bg-[#0c1218] border border-[#d5cebd] dark:border-[#253344]">
          {[
            { id: 'controls', label: 'Controls' },
            { id: 'warps', label: `Warps (${server.warps.length})` },
            { id: 'regions', label: `Regions (${server.regions.length})` },
            { id: 'backups', label: `Backups (${server.backups.length})` },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setSubTab(t.id as any);
                if (t.id === 'warps') setMapMode('place-warp');
                if (t.id === 'regions') setMapMode('draw-region');
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                subTab === t.id
                  ? 'bg-emerald-700 text-white dark:bg-emerald-600'
                  : 'text-[#586153] dark:text-[#8ea0b5] hover:text-[#1c241d] dark:hover:text-[#e6edf3]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Interactive Terraria World Cross-Section Map */}
      <WorldMapCanvas
        world={server.world}
        evil={server.install.worldEvil}
        regions={server.regions}
        warps={server.warps}
        players={server.players}
        mode={mapMode}
        onModeChange={setMapMode}
        onSelectRegionBounds={({ x1, y1, x2, y2 }) => {
          setRegX1(String(x1));
          setRegY1(String(y1));
          setRegX2(String(x2));
          setRegY2(String(y2));
          setSubTab('regions');
          onNotify(`Captured region bounds [${x1}, ${y1} → ${x2}, ${y2}]. Name & click Add Region.`);
        }}
        onSelectWarpPoint={({ x, y }) => {
          setWarpX(String(x));
          setWarpY(String(y));
          setSubTab('warps');
          onNotify(`Selected warp point (${x}, ${y}). Name & click Add.`);
        }}
        onClickRegion={(r) => {
          setSubTab('regions');
          onNotify(`Inspecting region '${r.name}' (${r.disableBuild ? 'Protected' : 'Open'}).`);
        }}
        onClickWarp={(w) => {
          setSubTab('warps');
          onNotify(`Warp '${w.name}' at (${w.x}, ${w.y}).`);
        }}
      />

      {subTab === 'controls' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] p-5 space-y-5 terraria-panel">
            <h2 className="text-sm font-semibold text-[#1c241d] dark:text-[#e6edf3]">Time &amp; world identity</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                act('rename', worldNameInput, 'World name updated.');
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={worldNameInput}
                onChange={(e) => setWorldNameInput(e.target.value)}
                className="flex-1 px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
              />
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] text-[#1c241d] dark:text-[#e6edf3] hover:bg-[#ebe6da] dark:hover:bg-[#1a2634] cursor-pointer"
              >
                Rename
              </button>
            </form>

            <div>
              <p className="text-xs text-[#586153] dark:text-[#8ea0b5] mb-2">Set time of day</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(['day', 'noon', 'night', 'midnight'] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => act('time', t, `Time set to ${t}.`)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium capitalize rounded-lg border border-[#d5cebd] dark:border-[#253344] hover:bg-[#ebe6da]/70 dark:hover:bg-[#1a2634] text-[#1c241d] dark:text-[#e6edf3] cursor-pointer"
                  >
                    {t === 'day' || t === 'noon' ? <Sun className="w-3.5 h-3.5 text-amber-500" /> : <Moon className="w-3.5 h-3.5 text-sky-400" />}
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-2 border-t border-[#ebe6da] dark:border-[#1e2a38]">
              <button
                onClick={() => act('save', undefined, 'World saved.')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white terraria-btn-primary cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Save World
              </button>
              <button
                onClick={() => act('autosave', !server.settings.AutoSave, `AutoSave ${!server.settings.AutoSave ? 'enabled' : 'disabled'}.`)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] text-[#1c241d] dark:text-[#e6edf3] hover:bg-[#ebe6da] dark:hover:bg-[#1a2634] cursor-pointer"
              >
                AutoSave: {server.settings.AutoSave ? 'On' : 'Off'}
              </button>
              <button
                onClick={() => act('hardmode', !server.world.hardmode, `Hardmode ${!server.world.hardmode ? 'enabled' : 'disabled'}.`)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] text-[#1c241d] dark:text-[#e6edf3] hover:bg-[#ebe6da] dark:hover:bg-[#1a2634] cursor-pointer"
              >
                Hardmode: {server.world.hardmode ? 'On' : 'Off'}
              </button>
            </div>
          </section>

          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] p-5 space-y-3 terraria-panel">
            <h2 className="text-sm font-semibold text-[#1c241d] dark:text-[#e6edf3]">Events &amp; weather</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                onClick={() => act('bloodmoon', undefined, `Blood Moon ${server.world.bloodMoon ? 'disabled' : 'enabled'}.`)}
                className="flex items-center justify-between px-3.5 py-2.5 text-sm rounded-lg border border-[#d5cebd] dark:border-[#253344] hover:bg-[#ebe6da]/60 dark:hover:bg-[#1a2634] text-[#1c241d] dark:text-[#e6edf3] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2"><Moon className="w-4 h-4 text-rose-500" />Blood Moon</span>
                <span className="text-xs text-[#586153] dark:text-[#8ea0b5]">{server.world.bloodMoon ? 'On' : 'Off'}</span>
              </button>
              <button
                onClick={() => act('eclipse', undefined, `Solar Eclipse ${server.world.eclipse ? 'disabled' : 'enabled'}.`)}
                className="flex items-center justify-between px-3.5 py-2.5 text-sm rounded-lg border border-[#d5cebd] dark:border-[#253344] hover:bg-[#ebe6da]/60 dark:hover:bg-[#1a2634] text-[#1c241d] dark:text-[#e6edf3] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2"><Sun className="w-4 h-4 text-amber-500" />Eclipse</span>
                <span className="text-xs text-[#586153] dark:text-[#8ea0b5]">{server.world.eclipse ? 'On' : 'Off'}</span>
              </button>
              <button
                onClick={() => act('rain', undefined, `Rain ${server.world.rain ? 'stopped' : 'started'}.`)}
                className="flex items-center justify-between px-3.5 py-2.5 text-sm rounded-lg border border-[#d5cebd] dark:border-[#253344] hover:bg-[#ebe6da]/60 dark:hover:bg-[#1a2634] text-[#1c241d] dark:text-[#e6edf3] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2"><CloudRain className="w-4 h-4 text-sky-500" />Rain</span>
                <span className="text-xs text-[#586153] dark:text-[#8ea0b5]">{server.world.rain ? 'On' : 'Off'}</span>
              </button>
              <button
                onClick={() => act('sandstorm', undefined, `Sandstorm ${server.world.sandstorm ? 'stopped' : 'started'}.`)}
                className="flex items-center justify-between px-3.5 py-2.5 text-sm rounded-lg border border-[#d5cebd] dark:border-[#253344] hover:bg-[#ebe6da]/60 dark:hover:bg-[#1a2634] text-[#1c241d] dark:text-[#e6edf3] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2"><Wind className="w-4 h-4 text-yellow-500" />Sandstorm</span>
                <span className="text-xs text-[#586153] dark:text-[#8ea0b5]">{server.world.sandstorm ? 'On' : 'Off'}</span>
              </button>
              <button
                onClick={() => act('meteor', undefined, 'Meteor dropped.')}
                className="flex items-center justify-between px-3.5 py-2.5 text-sm rounded-lg border border-[#d5cebd] dark:border-[#253344] hover:bg-[#ebe6da]/60 dark:hover:bg-[#1a2634] text-[#1c241d] dark:text-[#e6edf3] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2"><Flame className="w-4 h-4 text-orange-500" />Drop Meteor</span>
                <span className="text-xs text-[#586153] dark:text-[#8ea0b5] tabular-nums">{server.world.meteorsDropped}</span>
              </button>
              <button
                onClick={() => act('butcher', false, 'Butchered hostile NPCs.')}
                className="flex items-center justify-between px-3.5 py-2.5 text-sm rounded-lg border border-[#d5cebd] dark:border-[#253344] hover:bg-[#ebe6da]/60 dark:hover:bg-[#1a2634] text-[#1c241d] dark:text-[#e6edf3] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2"><Skull className="w-4 h-4 text-purple-500" />Butcher NPCs</span>
                <span className="text-xs text-[#586153] dark:text-[#8ea0b5]">Run</span>
              </button>
            </div>
            <button
              onClick={() => act('invasion', 120, server.world.invasionSize > 0 ? 'Invasion cleared.' : 'Invasion started.')}
              className="w-full px-4 py-2 text-xs font-medium rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] text-[#1c241d] dark:text-[#e6edf3] hover:bg-[#ebe6da] dark:hover:bg-[#1a2634] cursor-pointer"
            >
              {server.world.invasionSize > 0 ? `Stop Invasion (size ${server.world.invasionSize})` : 'Trigger Invasion'}
            </button>
          </section>
        </div>
      )}

      {subTab === 'warps' && (
        <div className="space-y-6">
          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] p-5 space-y-3 terraria-panel">
            <h2 className="text-sm font-semibold text-[#1c241d] dark:text-[#e6edf3]">Add warp (or click the map above)</h2>
            <form onSubmit={handleAddWarp} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={warpName}
                onChange={(e) => setWarpName(e.target.value)}
                placeholder="Warp name (e.g. spawn)"
                className="md:col-span-4 px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
              />
              <input
                type="number"
                value={warpX}
                onChange={(e) => setWarpX(e.target.value)}
                placeholder="Tile X"
                className="md:col-span-2 px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
              />
              <input
                type="number"
                value={warpY}
                onChange={(e) => setWarpY(e.target.value)}
                placeholder="Tile Y"
                className="md:col-span-2 px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
              />
              <label className="md:col-span-2 inline-flex items-center gap-2 text-xs text-[#1c241d] dark:text-[#e6edf3] px-2 cursor-pointer">
                <input type="checkbox" checked={warpHidden} onChange={(e) => setWarpHidden(e.target.checked)} />
                Hidden
              </label>
              <button type="submit" className="md:col-span-2 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer">
                <Plus className="w-4 h-4" />
                Add
              </button>
            </form>
          </section>

          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] overflow-hidden terraria-panel">
            {server.warps.length === 0 ? (
              <div className="p-10 text-center text-sm text-[#586153] dark:text-[#8ea0b5]">No warps defined yet.</div>
            ) : (
              <div className="divide-y divide-[#ebe6da] dark:divide-[#1e2a38]">
                {server.warps.map((w) => (
                  <div key={w.name} className="px-5 py-3 flex items-center justify-between text-sm">
                    <div>
                      <span className="font-semibold text-[#1c241d] dark:text-[#e6edf3]">{w.name}</span>
                      <span className="ml-3 font-mono text-xs text-[#586153] dark:text-[#8ea0b5] tabular-nums">
                        ({w.x}, {w.y}) {w.hidden ? '· hidden' : ''}
                      </span>
                    </div>
                    <button onClick={() => handleDeleteWarp(w.name)} className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer">
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {subTab === 'regions' && (
        <div className="space-y-6">
          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] p-5 space-y-3 terraria-panel">
            <h2 className="text-sm font-semibold text-[#1c241d] dark:text-[#e6edf3]">Create protected region (or drag on the map above)</h2>
            <form onSubmit={handleAddRegion} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                placeholder="Region name"
                className="md:col-span-3 px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
              />
              <input type="number" value={regX1} onChange={(e) => setRegX1(e.target.value)} placeholder="X1" className="md:col-span-1 px-2 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]" />
              <input type="number" value={regY1} onChange={(e) => setRegY1(e.target.value)} placeholder="Y1" className="md:col-span-1 px-2 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]" />
              <input type="number" value={regX2} onChange={(e) => setRegX2(e.target.value)} placeholder="X2" className="md:col-span-1 px-2 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]" />
              <input type="number" value={regY2} onChange={(e) => setRegY2(e.target.value)} placeholder="Y2" className="md:col-span-1 px-2 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]" />
              <input
                type="text"
                value={regGroups}
                onChange={(e) => setRegGroups(e.target.value)}
                placeholder="Allowed groups"
                className="md:col-span-2 px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
              />
              <label className="md:col-span-1 inline-flex items-center gap-1.5 text-xs text-[#1c241d] dark:text-[#e6edf3] cursor-pointer">
                <input type="checkbox" checked={regDisableBuild} onChange={(e) => setRegDisableBuild(e.target.checked)} />
                Protect
              </label>
              <button type="submit" className="md:col-span-2 px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer">
                Add Region
              </button>
            </form>
          </section>

          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] overflow-hidden terraria-panel">
            {server.regions.length === 0 ? (
              <div className="p-10 text-center text-sm text-[#586153] dark:text-[#8ea0b5]">No regions created yet. Switch map to <strong>Draw Region</strong> and drag a box!</div>
            ) : (
              <div className="divide-y divide-[#ebe6da] dark:divide-[#1e2a38]">
                {server.regions.map((r) => (
                  <div key={r.name} className="px-5 py-3 flex items-center justify-between text-sm">
                    <div>
                      <span className="font-semibold text-[#1c241d] dark:text-[#e6edf3]">{r.name}</span>
                      <span className="ml-3 font-mono text-xs text-[#586153] dark:text-[#8ea0b5] tabular-nums">
                        [{r.x1},{r.y1} → {r.x2},{r.y2}] · {r.disableBuild ? 'Protected' : 'Open'} · Groups: {r.allowedGroups.join(', ') || 'none'}
                      </span>
                    </div>
                    <button onClick={() => handleDeleteRegion(r.name)} className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer">
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {subTab === 'backups' && (
        <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] overflow-hidden terraria-panel">
          <div className="px-5 py-4 border-b border-[#d5cebd] dark:border-[#253344] flex items-center justify-between">
            <span className="text-sm font-semibold text-[#1c241d] dark:text-[#e6edf3]">World backups</span>
            <button
              onClick={() => act('backup', undefined, 'Backup created.')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Backup Now
            </button>
          </div>
          {server.backups.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#586153] dark:text-[#8ea0b5]">
              No backups created yet. Last world save: {new Date(server.world.lastSavedAt).toLocaleString()}.
            </div>
          ) : (
            <div className="divide-y divide-[#ebe6da] dark:divide-[#1e2a38]">
              {server.backups.map((b) => (
                <div key={b.id} className="px-5 py-3 flex items-center justify-between gap-4 text-sm">
                  <div className="min-w-0">
                    <p className="font-mono text-xs text-[#1c241d] dark:text-[#e6edf3] truncate">{b.filename}</p>
                    <p className="text-xs text-[#586153] dark:text-[#8ea0b5] tabular-nums">
                      {formatBytes(b.sizeBytes)} · {new Date(b.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <button
                    onClick={() => handleDeleteBackup(b.id)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
