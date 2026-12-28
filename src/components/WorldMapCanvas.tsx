import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Hand, MapPin, Shield, Search, Users, Layers3, Pickaxe, ScanSearch, Plus, Minus,
  Maximize2, Minimize2, RefreshCw, Scan, Crosshair, Compass, X, Trash2, Upload,
  Home, Skull, Cloud, Sparkles, Landmark, Sun, Moon, Flag, Copy, ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import type { ParsedWorldMeta, PlayerEntry, RegionEntry, ServerEngine, WarpEntry, WorldState } from '../types';
import { apiFetch, copyToClipboard, formatWorldTime } from '../lib/api';
import { mapCamera, type Point } from '../lib/mapCamera';
import { useMapImage } from '../lib/useMapImage';
import MapTerrain from './MapTerrain';
import { Character, MovePlayer, PlayerList, playerKey, position, teamColor } from './MapPlayers';
import './worldMap.css';

type Tool = 'inspect' | 'probe' | 'draw-region' | 'place-warp' | 'pin';
type Pin = Point & { name: string };
type Panel = 'Explore' | 'Resources' | 'Players' | 'Layers' | '';
interface WorldMapCanvasProps {
  loading: boolean; saving: boolean; error: string; managed: boolean;
  serverId: string;
  engine?: ServerEngine;
  serverStatus?: 'running' | 'stopped';
  world: WorldState;
  parsedMeta: ParsedWorldMeta | null;
  selectedFileName?: string;
  regions: RegionEntry[];
  warps: WarpEntry[];
  players: PlayerEntry[];
  mode: Tool;
  onModeChange: (m: Tool) => void;
  onSelectRegionBounds: (b: { x1: number; y1: number; x2: number; y2: number }) => void;
  onSelectWarpPoint: (pt: { x: number; y: number }) => void;
  onImportWorld?: () => void;
  mapRefreshNonce?: number;
  onForceRefreshMap?: () => void;
}

interface TileInfo {
  x: number;
  y: number;
  tileId: number | null;
  tileName: string;
  wallId: number;
  wallName: string;
  liquid: string;
}

const tools = [
  ['inspect', 'Pan', Hand], ['probe', 'Inspect tile', ScanSearch], ['pin', 'Add pin', Flag],
  ['place-warp', 'Place warp', MapPin], ['draw-region', 'Draw region', Shield],
] as const;
const panels = [['Explore', Search], ['Resources', Pickaxe], ['Players', Users], ['Layers', Layers3]] as const;
const defaults = { Landmarks: true, Players: true, Trails: true, Pins: true, Warps: true,
  Regions: true, 'Depth guides': false, 'Pixel art': true, Minimap: true };
const icons = { spawn: Home, dungeon: Skull, temple: Landmark, shimmer: Sparkles, island: Cloud };
const keyOf = (pt: Point) => pt.x + ', ' + pt.y;

function readPins(key: string): Pin[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]');
    return saved.filter((p: Pin) => typeof p.name === 'string' && Number.isInteger(p.x) && Number.isInteger(p.y));
  } catch { return []; }
}

export default function WorldMapCanvas(props: WorldMapCanvasProps) {
  const { parsedMeta: meta, error, loading, onImportWorld, onForceRefreshMap } = props;
  if (!meta) return <section className="atlas atlas-empty">
    <Compass size={42}/>
    <h3>{loading ? 'Reading terrain…' : error ? 'Unable to read world' : 'No saved world yet'}</h3>
    <p>{error || (!loading && 'Start this server to generate a world or import a .wld file.')}</p>
    {!loading && <div className="flex gap-2">
      <button onClick={onImportWorld}><Upload/>Import world</button>
      <button onClick={onForceRefreshMap} disabled={props.saving}><RefreshCw/>Refresh</button>
    </div>}
  </section>;
  return <Atlas {...props} meta={meta}/>;
}

function Atlas({ serverId, serverStatus, engine, managed, world, meta, players, warps, regions, mode,
  onModeChange, onSelectRegionBounds, onSelectWarpPoint, mapRefreshNonce, saving, error, loading,
  onForceRefreshMap }: WorldMapCanvasProps & { meta: ParsedWorldMeta }) {
  const { maxTilesX: cols, maxTilesY: rows, worldSurface: surface, rockLayer: rock } = meta;
  const running = serverStatus === 'running';
  const clock = running ? world : meta;
  const root = `/api/servers/${serverId}/world`;
  const query = `file=${encodeURIComponent(meta.fileName)}&v=${meta.modifiedAt}-${mapRefreshNonce}`;
  const base = useMapImage(`${root}/map-image?${query}&w=2400&h=${Math.round(2400 * rows / cols)}`);
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 960, h: 480 });
  const [fullscreen, setFullscreen] = useState(false);
  const [panel, setPanel] = useState<Panel>('');
  const [layers, setLayers] = useState(defaults);
  const [search, setSearch] = useState('');
  const [resource, setResource] = useState('');
  const [site, setSite] = useState(0);
  const [hover, setHover] = useState<Point | null>(null);
  const [selection, setSelection] = useState<Point | null>(null);
  const [info, setInfo] = useState<TileInfo | null>(null);
  const [copied, setCopied] = useState(false);
  const [pinName, setPinName] = useState('');
  const pinKey = JSON.stringify(['atlas', serverId, meta.fileName, meta.worldId]);
  const [pins, setPins] = useState(() => readPins(pinKey));
  const [note, setNote] = useState('');
  const [move, setMove] = useState<PlayerEntry | null>(null);
  const [destination, setDestination] = useState<Point | null>(null);
  const [bounds, setBounds] = useState<{ a: Point; b: Point } | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const drag = useRef<{ start: Point; center: Point; tile: Point | null; moved: boolean } | null>(null);
  const [follow, setFollow] = useState('');
  const home = { x: cols / 2, y: rows / 2, zoom: 1 };
  const [camera, setCamera] = useState(home);
  const online = useMemo(() => running ? players.filter(p => p.active) : [], [running, players]);
  const located = useMemo(() => online.filter(p => p.hasCoords !== false &&
    p.tileX > 0 && p.tileX < cols && p.tileY > 0 && p.tileY < rows), [online, cols, rows]);
  const tracked = located.find(p => playerKey(p) === follow);
  const view = mapCamera(size.w, size.h, cols, rows, camera);
  const { scale, fit, project, start, end } = view;
  const [trails, setTrails] = useState<Record<string, Point[]>>({});
  const group = meta.resources?.find(g => g.name === resource);
  const target = group?.sites[site];
  useEffect(() => { if (group && site >= group.sites.length) setSite(0); }, [group,site]);
  const probe = selection ?? hover;
  const choosing = move && engine === 'tmodloader' && !destination;
  const modal = move && !choosing;
  const here = probe && (probe.y < surface * .45 ? 'Space' : probe.y < surface ? 'Surface' :
    probe.y < rock ? 'Underground' : probe.y >= rows * .86 ? 'Underworld' : 'Cavern');

  useEffect(() => {
    const el = viewport.current!;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth && el.clientHeight) setSize({ w: el.clientWidth, h: el.clientHeight });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!fullscreen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [fullscreen]);
  useEffect(() => {
    if (!tracked) { setFollow(''); return; }
    setCamera(c => ({ ...c, x: tracked.tileX + .5, y: tracked.tileY + .5 }));
  }, [tracked?.tileX, tracked?.tileY, follow]);
  useEffect(() => {
    setTrails(prev => {
      const next: Record<string, Point[]> = {};
      for (const p of located) {
        const key = playerKey(p), pt = position(p);
        const line = prev[key] || [], last = line.at(-1);
        if (!last || p.dead || Math.hypot(pt.x-last.x, pt.y-last.y) > 90) next[key] = [pt];
        else next[key] = keyOf(pt) === keyOf(last) ? line : [...line.slice(-23), pt];
      }
      return next;
    });
  }, [located]);
  useEffect(() => {
    setInfo(null);
    if (!probe || drag.current) return;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      apiFetch<TileInfo>(`${root}/tile-at?${query}&x=${probe.x}&y=${probe.y}`, { signal: ctrl.signal })
        .then(data => { if (!ctrl.signal.aborted) setInfo(data); }).catch(() => {});
    }, 90);
    return () => { ctrl.abort(); window.clearTimeout(timer); };
  }, [probe?.x, probe?.y, query, root, selection]);
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(''), 4000);
    return () => clearTimeout(timer);
  }, [note]);

  function changeTool(next: Tool, keepFollow = false) {
    setMove(null); setDestination(null); setSelection(null); setBounds(null);
    setPanel(''); if (!keepFollow) setFollow(''); setPinName(''); setCopied(false); onModeChange(next);
  }
  function jump(pt: Point, pixels = 13) {
    setFollow(''); setPanel(''); setHover(null); setSelection(null);
    if (!move) onModeChange('inspect');
    setCamera({ x: pt.x + .5, y: pt.y + .5, zoom: Math.max(1, pixels / fit) });
  }
  function reset() { setFollow(''); setResource(''); setCamera(home); setHover(null); }
  function zoom(factor: number, anchor?: Point, next?: Point) {
    setHover(null);
    if (anchor) setFollow('');
    setCamera(c => {
      const result = mapCamera(size.w, size.h, cols, rows, c).zoomAt(factor, anchor, next);
      return !anchor && tracked ? { ...result, x: tracked.tileX + .5, y: tracked.tileY + .5 } : result;
    });
  }
  function local(e: { clientX: number; clientY: number }) {
    const rect = viewport.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  useEffect(() => {
    const el = viewport.current!;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey && !e.deltaY) return;
      e.preventDefault();
      zoom(Math.exp(-Math.sign(e.deltaY) * .25), local(e));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [size, cols, rows]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') {
        if (move || selection || mode !== 'inspect') changeTool('inspect');
        else if (panel) setPanel('');
        else if (fullscreen) setFullscreen(false);
        else setFollow('');
        return;
      }
      if ((e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable=true]') || modal) return;
      if (e.key === '+' || e.key === '=') zoom(1.5);
      if (e.key === '-') zoom(1 / 1.5);
      if (e.key === '0') reset();
      if (e.key === 'f') setFullscreen(f => !f);
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  function down(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const point = local(e);
    pointers.current.set(e.pointerId, point);
    if (pointers.current.size > 1) { drag.current = null; setBounds(null); return; }
    const tile = view.tile(point);
    drag.current = { start: point, center: view.center, tile, moved: false };
    if (mode === 'draw-region' && tile) setBounds({ a: tile, b: tile });
  }
  function motion(e: React.PointerEvent<HTMLDivElement>) {
    const point = local(e), contacts = pointers.current;
    if (contacts.has(e.pointerId)) {
      const prev = contacts.get(e.pointerId)!;
      contacts.set(e.pointerId, point);
      if (contacts.size > 1) {
        const other = [...contacts].find(([id]) => id !== e.pointerId)![1];
        const distance = (p: Point) => Math.max(1, Math.hypot(p.x-other.x, p.y-other.y));
        const mid = (p: Point) => ({ x: (p.x+other.x)/2, y: (p.y+other.y)/2 });
        zoom(distance(point)/distance(prev), mid(prev), mid(point));
        return;
      }
    }
    const d = drag.current;
    if (!d) { setHover(view.tile(point)); return; }
    const dx = point.x-d.start.x, dy = point.y-d.start.y;
    if (Math.hypot(dx,dy) > 3) d.moved = true;
    if (mode === 'draw-region' && d.tile) {
      setBounds({ a: d.tile, b: view.tile(point, true)! }); return;
    }
    if (d.moved) {
      setFollow(''); setHover(null);
      setCamera({ zoom: camera.zoom, x: d.center.x-dx/scale, y: d.center.y-dy/scale });
    }
  }
  function up(e: React.PointerEvent<HTMLDivElement>) {
    pointers.current.delete(e.pointerId);
    const d = drag.current;
    drag.current = null; setBounds(null);
    if (!d?.tile || e.type === 'pointercancel') return;
    const pt = view.tile(local(e), mode === 'draw-region');
    if (!pt) return;
    if (mode === 'draw-region') {
      if (pt.x === d.tile.x || pt.y === d.tile.y) { setNote('Drag across at least two rows and columns.'); return; }
      setFullscreen(false);
      onSelectRegionBounds({ x1: Math.min(d.tile.x,pt.x), x2: Math.max(d.tile.x,pt.x),
        y1: Math.min(d.tile.y,pt.y), y2: Math.max(d.tile.y,pt.y) });
    } else if (!d.moved) {
      if (choosing) setDestination(pt);
      else if (mode === 'place-warp') { setFullscreen(false); onSelectWarpPoint(pt); }
      else if (mode === 'pin' || mode === 'probe') { setSelection(pt); setCopied(false); }
    }
  }

  function savePins(next: Pin[]) {
    try {
      localStorage.setItem(pinKey, JSON.stringify(next));
      setPins(next); setLayers(l => ({ ...l, Pins: true }));
      changeTool('inspect');
    } catch { setNote('Unable to save pins in local storage.'); }
  }
  function pickSite(name: string, index: number) {
    const sites = meta.resources?.find(r => r.name === name)?.sites;
    if (!sites?.length) return;
    const i = (index + sites.length) % sites.length;
    setSite(i); setResource(name);
    jump({ x: sites[i][0], y: sites[i][1] });
  }
  function rectangle(a: Point, b: Point) {
    const p = project(a), q = project(b);
    return { left: Math.min(p.x,q.x) - scale/2, top: Math.min(p.y,q.y) - scale/2,
      width: Math.abs(p.x-q.x)+scale, height: Math.abs(p.y-q.y)+scale };
  }
  const places = [
    ...(meta.pois || []).map(p => ({ ...p, Icon: icons[p.kind], color: ({ spawn: '#68f0ad', dungeon: '#aad5ff',
      shimmer: '#dfadff', temple: '#ffc46e', island: '#e6f2ff' })[p.kind], visible: layers.Landmarks })),
    ...pins.map(p => ({ ...p, label: p.name, Icon: Flag, color: '#ffe078', visible: layers.Pins })),
    ...warps.filter(w => !w.worldName || w.worldName === meta.name).map(w =>
      ({ ...w, label: w.name, Icon: MapPin, color: '#ffb461', visible: layers.Warps })),
  ];
  const match = (name: string) => name.toLowerCase().includes(search.trim().toLowerCase());
  const coords = search.trim().match(/^(\d+)[,\s]+(\d+)$/);
  const valid = coords && +coords[1] < cols && +coords[2] < rows;
  const description = info && info.x === probe?.x && info.y === probe?.y ? [info.tileName, info.wallName, info.liquid].filter(n => n !== 'None').join(' · ') : '';
  const instruction = choosing ? 'Select a destination for ' + move.name :
    mode === 'draw-region' ? 'Drag to outline a region' : mode === 'place-warp' ? 'Select a warp point' :
    mode === 'pin' ? 'Choose a pin location' : mode === 'probe' ? 'Select a tile to inspect' : '';

  return <section className={'atlas' + (fullscreen ? ' atlas-full' : '')} aria-label="Interactive world map">
    <div className="atlas-bar">
      <div className="flex items-center gap-1">
        {panels.map(([label, Icon]) => <button key={label} title={label} aria-label={label}
          aria-expanded={panel === label} aria-pressed={panel === label}
          onClick={() => { changeTool('inspect', true); setPanel(panel === label ? '' : label); setSearch(''); }}>
          <Icon/><span>{label}</span>{label === 'Players' && <b>{online.length}</b>}
        </button>)}
      </div>
      <div className="flex items-center gap-1">
        <small>{clock.dayTime ? <Sun/> : <Moon/>}{formatWorldTime(clock.time, clock.dayTime)}
          {clock.bloodMoon ? ' · Blood Moon' : clock.eclipse ? ' · Eclipse' : running && world.rain ? ' · Rain' : ''}</small>
        <button title={running && managed ? 'Save world and refresh map' : 'Refresh saved terrain'} aria-label="Reload live map"
          disabled={saving || loading} onClick={onForceRefreshMap}><RefreshCw className={saving || loading ? 'animate-spin' : ''}/></button>
        <button title="Fullscreen (F)" aria-label="Toggle fullscreen" onClick={() => setFullscreen(!fullscreen)}>
          {fullscreen ? <Minimize2/> : <Maximize2/>}</button>
      </div>
    </div>
    <div className="atlas-stage">
      <div ref={viewport} className="atlas-viewport" data-tool={choosing ? 'move' : mode}
        onPointerDown={down} onPointerMove={motion} onPointerUp={up} onPointerCancel={up}
        onPointerLeave={() => setHover(null)}>
        {base.src && <MapTerrain base={base.src} root={root} query={query} cols={cols} rows={rows} view={view}
          surface={surface} rock={rock} sky={clock.bloodMoon ? 'blood' : clock.dayTime ? 'day' : 'night'} textured={layers['Pixel art']}/>}
        {layers['Depth guides'] && [['Surface',surface],['Cavern',rock],['Underworld',rows*.86]].map(([label,y]) =>
          <div key={label} className="atlas-depth" style={{ top: view.top + Number(y) * scale }}>{label}</div>)}
        {layers.Regions && regions.map(r => <div key={r.name} className="atlas-region"
          style={rectangle({ x: r.x1,y: r.y1 },{ x: r.x2,y: r.y2 })}><span>{r.name}</span></div>)}
        {bounds && <div className="atlas-region drawing" style={rectangle(bounds.a,bounds.b)}>
          {Math.abs(bounds.b.x-bounds.a.x)+1} × {Math.abs(bounds.b.y-bounds.a.y)+1}
        </div>}
        {layers.Players && layers.Trails && <svg className="absolute inset-0 w-full h-full">
          {located.map(p => <polyline key={playerKey(p)} fill="none" stroke={teamColor(p)} strokeWidth={2} opacity={.72}
            strokeDasharray="3 4" points={(trails[playerKey(p)] || []).map(pt => keyOf(project(pt))).join(' ')}/>)}
        </svg>}
        {group?.sites.map(([x,y]) => x >= start.x && x <= end.x && y >= start.y && y <= end.y &&
          <i className="atlas-site" key={x + '-' + y} style={{ left: project({x,y}).x, top: project({x,y}).y, color: group.color }}/>)}
        {places.filter(p => p.visible).map(({ Icon, color, label, ...pt },i) => {
          const pos = project(pt);
          return <div key={label+i} className="atlas-marker" style={{ left: pos.x, top: pos.y, color }}>
            <Icon/>{(scale > 1 || Icon === Home || Icon === Skull || Icon === Flag) && <b>{label}</b>}
          </div>;
        })}
        {layers.Players && running && (world.npcs || []).filter(n => typeof n.x === 'number' && typeof n.y === 'number' && n.x > 0 && n.x < cols && n.y > 0 && n.y < rows).map((n, i) => {
          const pos = project({ x: n.x!, y: n.y! });
          return n.boss ? (
            <div key={`boss-${n.id}-${i}`} className="atlas-marker" style={{ left: pos.x, top: pos.y, color: '#ff5d6c' }}>
              <Skull /><b>{n.name}{n.hp != null && n.maxHp ? ` · ${n.hp}/${n.maxHp}` : ''}</b>
            </div>
          ) : (
            <div key={`npc-${n.id}-${i}`} className="atlas-marker" style={{ left: pos.x, top: pos.y, color: '#64d8a3', opacity: 0.9 }}>
              <i style={{ width: 6, height: 6, borderRadius: 99, background: '#64d8a3', display: 'inline-block', border: '1px solid #091318' }} />
              {scale > 0.65 && <b>{n.name}</b>}
            </div>
          );
        })}
        {layers.Players && located.map(p => {
          const pos = project(position(p));
          return <div className="atlas-avatar" key={playerKey(p)} style={{ left: pos.x, top: pos.y }}>
            <Character player={p} scale={scale}/></div>;
        })}
        {[selection, target && { x: target[0],y: target[1] }, destination].map((pt,i) => pt &&
          <Crosshair key={i} className="atlas-reticle" style={{ left: project(pt).x, top: project(pt).y }}/>)}
      </div>
      {(error || base.error || note || !base.src || instruction || tracked) &&
        <div className="atlas-toast">
          {error || base.error || note || (!base.src ? 'Drawing terrain…' : instruction || 'Following ' + tracked?.name)}
          {(instruction || tracked) && <button title="Cancel" onClick={() => changeTool('inspect')}><X/></button>}
        </div>}
      <div className="atlas-tools atlas-glass">
        {tools.map(([tool,label,Icon]) => <button key={tool} title={label} aria-label={label} aria-pressed={mode === tool && !choosing}
          onClick={() => changeTool(tool)}><Icon/></button>)}
      </div>
      <div className="atlas-zoom atlas-glass">
        <button aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoom(1.65)}><Plus/></button>
        <button aria-label="Zoom out" title="Zoom out (-)" onClick={() => zoom(1/1.65)}><Minus/></button>
        <button aria-label="Reset zoom" title="Fit world (0)" onClick={reset}><Scan/></button>
      </div>
      {!panel && <div className="atlas-dock atlas-glass">
        {group ? <>
          <button aria-label="Previous site" onClick={() => pickSite(resource,site-1)}><ChevronLeft/></button>
          <span>{group.name} · {site+1}/{group.sites.length}</span>
          <button aria-label="Next site" onClick={() => pickSite(resource,site+1)}><ChevronRight/></button>
          <button aria-label="Clear resource" onClick={() => setResource('')}><X/></button>
        </> : <>
          <button aria-pressed={camera.zoom === 1} onClick={reset}>World</button>
          <button onClick={() => jump({ x: meta.spawnTileX, y: meta.spawnTileY })}><Home/>Spawn</button>
          <button aria-label="Close-up" aria-pressed={scale >= 4}
            onClick={() => jump({ x: Math.floor(view.center.x), y: Math.floor(view.center.y) },16)}><Crosshair/>Close-up</button>
        </>}
      </div>}
      {layers.Minimap && base.src && camera.zoom > 1.2 && !panel &&
        <button className="atlas-mini" aria-label="Navigate minimap" onClick={e => {
          const rect = e.currentTarget.getBoundingClientRect();
          setFollow(''); setCamera({ zoom: camera.zoom, x: (e.clientX-rect.left)/rect.width*cols, y: (e.clientY-rect.top)/rect.height*rows });
        }}>
          <img src={base.src} alt=""/>
          <i style={{ left: start.x/cols*100+'%', top: start.y/rows*100+'%', width: (end.x-start.x+1)/cols*100+'%', height: (end.y-start.y+1)/rows*100+'%' }}/>
        </button>}
      {panel && <aside className="atlas-panel atlas-glass">
        <div className="flex items-center justify-between"><h3>{panel}</h3>
          <button aria-label="Close panel" onClick={() => setPanel('')}><X/></button></div>
        {(panel === 'Explore' || panel === 'Resources') && <input type="search" autoFocus value={search}
          placeholder={panel === 'Explore' ? 'Name or X, Y' : 'Search ores, gems, objects'} onChange={e => setSearch(e.target.value)}/>}
        {panel === 'Explore' && <>
          {coords && <button disabled={!valid} onClick={() => jump({ x: +coords[1],y: +coords[2] })}><ArrowRight/>{valid ? 'Go to ' + search : 'Outside world'}</button>}
          {places.filter(p => match(p.label)).map((p,i) => <div className="flex items-center gap-1" key={p.label+i}>
            <button className="atlas-row" onClick={() => jump(p)}><p.Icon style={{ color: p.color }}/>{p.label}<small>{keyOf(p)}</small></button>
            {p.Icon === Flag && <button title="Remove local pin" onClick={() => savePins(pins.filter(pin => keyOf(pin) !== keyOf(p)))}><Trash2/></button>}
          </div>)}
          {regions.filter(r => match(r.name)).map(r => <button className="atlas-row" key={r.name} onClick={() => jump(
            { x: (r.x1+r.x2)/2, y: (r.y1+r.y2)/2 }, Math.min(size.w/(r.x2-r.x1+1),size.h/(r.y2-r.y1+1))*.7)}>
            <Shield/>{r.name}<small>Region</small></button>)}
          <p>Use the flag tool to save personal pins on this device.</p>
        </>}
        {panel === 'Resources' && <>
          <p>Jump between saved objects or mineral samples. Each mineral has one sample per 32 × 32 tile area.</p>
          {(meta.resources || []).filter(g => match(g.name)).map(g =>
            <button className="atlas-row" key={g.name} onClick={() => {
              let best = 0, distance = Infinity;
              g.sites.forEach(([x,y],i) => {
                const d = Math.hypot(x-view.center.x,y-view.center.y);
                if (d < distance) { distance = d; best = i; }
              });
              pickSite(g.name, best);
            }}><i style={{ background: g.color }}/>{g.name}<small>{g.sites.length}{g.truncated && '+'}</small></button>)}
          {!meta.resources?.some(g => match(g.name)) && <p>No matching resources in this save.</p>}
        </>}
        {panel === 'Players' && <PlayerList players={online} located={located} engine={engine} managed={managed}
          follow={follow} onJump={pt => jump(pt,16)} onFollow={p => {
            if (p) { jump(position(p),16); setLayers(l => ({ ...l, Players: true })); }
            setFollow(p ? playerKey(p) : '');
          }} onMove={p => { changeTool('inspect'); setMove(p); }}/>}
        {panel === 'Layers' && <>
          {Object.entries(layers).map(([label,active]) => <button key={label} className="atlas-row" role="switch" aria-checked={active}
            onClick={() => setLayers(l => ({ ...l, [label]: !active }))}>{label}<small>{active ? 'On' : 'Off'}</small></button>)}
          {meta.biomes && <><h3>World composition</h3>
            {Object.entries(meta.biomes).filter(([k]) => k.endsWith('Pct')).map(([k,v]) =>
              <div className="flex justify-between capitalize" key={k}>{k.slice(0,-3)}<span>{v}%</span></div>)}</>}
        </>}
      </aside>}
      {selection && <div className="atlas-card atlas-glass">
        <div className="flex justify-between items-center"><b>{keyOf(selection)} · {here}</b>
          <button title="Close selection" onClick={() => changeTool('inspect')}><X/></button></div>
        {mode === 'pin' ? <form className="flex gap-1" onSubmit={e => {
          e.preventDefault();
          if (pinName.trim()) savePins([...pins.filter(pin => keyOf(pin) !== keyOf(selection)), { ...selection, name: pinName.trim() }]);
        }}><input autoFocus required maxLength={40} placeholder="Pin name" value={pinName} onChange={e => setPinName(e.target.value)}/>
          <button className="atlas-action">Save</button></form> :
          <><p>{description || 'Reading tile…'}</p>
            <div className="flex gap-1 flex-wrap">
              <button onClick={async () => setCopied(await copyToClipboard(keyOf(selection)))}><Copy/>{copied ? 'Copied' : 'Copy'}</button>
              <button onClick={() => onModeChange('pin')}><Flag/>Pin</button>
              <button onClick={() => { setFullscreen(false); setSelection(null); onSelectWarpPoint(selection); }}><MapPin/>Warp</button>
            </div></>}
      </div>}
      {modal && <MovePlayer root={root} player={move} players={online} tile={destination} worldId={meta.worldId} close={() => changeTool('inspect')}/>}
    </div>
    <footer>
      <span>{probe ? keyOf(probe) + ' · ' + here + ' · ' + Math.round(Math.abs(probe.y-surface)*2) + ' ft ' +
        (probe.y < surface ? 'above' : 'below') + (description ? ' · ' + description : '') :
        meta.name + ' · ' + cols + ' × ' + rows + ' · Scroll or pinch to zoom'}</span>
      <span>{scale >= 4 && layers['Pixel art'] ? 'Pixel art' : 'Terrain'} · {scale.toFixed(1)} px/tile</span>
    </footer>
  </section>;
}
