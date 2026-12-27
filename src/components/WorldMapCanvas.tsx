import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MapPin,
  Shield,
  MousePointer2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  RefreshCw,
  Upload,
  Compass,
  Skull,
  Home,
  Sparkles,
  Landmark,
  Cloud,
  Maximize2,
  Minimize2,
  Users,
  Crosshair,
  Heart,
  X,
  PanelRightOpen,
  PanelRightClose,
} from 'lucide-react';
import type { ParsedWorldMeta, PlayerEntry, RegionEntry, ServerEngine, WarpEntry, WorldPoi, WorldState } from '../types';
import { apiFetch, formatWorldTime } from '../lib/api';

interface WorldMapCanvasProps {
  serverId: string;
  engine?: ServerEngine;
  serverStatus?: 'running' | 'stopped';
  world: WorldState;
  parsedMeta: ParsedWorldMeta | null;
  selectedFileName?: string;
  regions: RegionEntry[];
  warps: WarpEntry[];
  players: PlayerEntry[];
  mode: 'inspect' | 'draw-region' | 'place-warp';
  onModeChange: (m: 'inspect' | 'draw-region' | 'place-warp') => void;
  onSelectRegionBounds: (b: { x1: number; y1: number; x2: number; y2: number }) => void;
  onSelectWarpPoint: (pt: { x: number; y: number }) => void;
  onImportWorld?: () => void;
  onClickRegion?: (r: RegionEntry) => void;
  onClickWarp?: (w: WarpEntry) => void;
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

const TEAM_COLORS = ['#e2e8f0', '#ef4444', '#22c55e', '#3b82f6', '#eab308', '#ec4899'];

export default function WorldMapCanvas({
  serverId,
  engine,
  serverStatus,
  world,
  parsedMeta,
  selectedFileName,
  regions,
  warps,
  players,
  mode,
  onModeChange,
  onSelectRegionBounds,
  onSelectWarpPoint,
  onImportWorld,
  onClickRegion,
  onClickWarp,
  mapRefreshNonce = 0,
  onForceRefreshMap,
}: WorldMapCanvasProps) {
  const maxX = parsedMeta?.maxTilesX || world.maxTilesX || 8400;
  const maxY = parsedMeta?.maxTilesY || world.maxTilesY || 2400;
  const surfY = parsedMeta?.worldSurface || maxY * 0.28;
  const rockY = parsedMeta?.rockLayer || maxY * 0.42;
  const aspect = maxY / Math.max(1, maxX);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [vpSize, setVpSize] = useState<{ w: number; h: number }>({ w: 960, h: 420 });

  // Camera state: zoom = 1 fits full width inside viewport; pan in viewport pixels
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef<{ startX: number; startY: number; origPanX: number; origPanY: number; moved: boolean } | null>(null);

  // Draw-region drag state (in tile coords)
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragEnd, setDragEnd] = useState<{ x: number; y: number } | null>(null);

  // Layer toggles & UI state
  const [showPois, setShowPois] = useState(true);
  const [showWarps, setShowWarps] = useState(true);
  const [showRegions, setShowRegions] = useState(true);
  const [showPlayers, setShowPlayers] = useState(true);
  const [showGrid, setShowGrid] = useState(false);
  const [showPanel, setShowPanel] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [followPlayerId, setFollowPlayerId] = useState<number | null>(null);

  // Hover inspection state
  const [cursorTile, setCursorTile] = useState<{ x: number; y: number } | null>(null);
  const [hoverTileInfo, setHoverTileInfo] = useState<TileInfo | null>(null);
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);
  const tileTimerRef = useRef<number | null>(null);

  // Base image & crisp high-detail 1:1 slice overlay
  const [baseLoaded, setBaseLoaded] = useState(false);
  const [baseError, setBaseError] = useState(false);
  const [detailSlice, setDetailSlice] = useState<{
    url: string;
    x: number;
    y: number;
    w: number;
    h: number;
    loaded: boolean;
  } | null>(null);
  const sliceTimerRef = useRef<number | null>(null);

  // Real online players ONLY — never invent fake players!
  const activePlayers = useMemo(() => players.filter((p) => p && p.active), [players]);
  const locatedPlayers = useMemo(
    () => activePlayers.filter((p) => p.hasCoords !== false && p.tileX > 0 && p.tileY > 0),
    [activePlayers]
  );

  // Measure viewport dimensions dynamically
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setVpSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fullscreen, showPanel]);

  // Compute displayed world pixel size at zoom = 1 (fit full world inside viewport)
  const fitScale = useMemo(() => {
    const sx = vpSize.w / maxX;
    const sy = vpSize.h / maxY;
    return Math.min(sx, sy);
  }, [vpSize.w, vpSize.h, maxX, maxY]);

  const worldPxW = maxX * fitScale * zoom;
  const worldPxH = maxY * fitScale * zoom;

  // Clamp pan smoothly so user can't lose the map completely off-screen
  const clampPan = useCallback(
    (px: number, py: number, targetZoom = zoom) => {
      const wW = maxX * fitScale * targetZoom;
      const wH = maxY * fitScale * targetZoom;
      const minX = wW <= vpSize.w ? (vpSize.w - wW) / 2 : vpSize.w - wW - 24;
      const maxPanX = wW <= vpSize.w ? (vpSize.w - wW) / 2 : 24;
      const minY = wH <= vpSize.h ? (vpSize.h - wH) / 2 : vpSize.h - wH - 24;
      const maxPanY = wH <= vpSize.h ? (vpSize.h - wH) / 2 : 24;
      return {
        x: Math.max(minX, Math.min(maxPanX, px)),
        y: Math.max(minY, Math.min(maxPanY, py)),
      };
    },
    [maxX, maxY, fitScale, vpSize.w, vpSize.h, zoom]
  );

  // Re-center on initial load, world change, or viewport resize at zoom=1
  const resetView = useCallback(() => {
    const wW = maxX * fitScale;
    const wH = maxY * fitScale;
    setZoom(1);
    setFollowPlayerId(null);
    setPan({ x: (vpSize.w - wW) / 2, y: (vpSize.h - wH) / 2 });
  }, [maxX, maxY, fitScale, vpSize.w, vpSize.h]);

  useEffect(() => {
    if (zoom === 1) {
      setPan(clampPan(0, 0, 1));
    }
  }, [vpSize.w, vpSize.h, maxX, maxY]);

  // Smoothly focus camera on any tile coordinate
  const focusTile = useCallback(
    (tx: number, ty: number, targetZoom?: number) => {
      const nextZ = Math.max(1, Math.min(16, targetZoom ?? Math.max(zoom, 4)));
      const s = fitScale * nextZ;
      const px = vpSize.w / 2 - tx * s;
      const py = vpSize.h / 2 - ty * s;
      setZoom(nextZ);
      setPan(clampPan(px, py, nextZ));
    },
    [fitScale, vpSize.w, vpSize.h, zoom, clampPan]
  );

  // Zoom anchored smoothly at a specific viewport pixel (cursor position or center)
  const zoomAt = useCallback(
    (factor: number, anchorX?: number, anchorY?: number) => {
      const nextZ = Math.max(1, Math.min(16, Math.round(zoom * factor * 100) / 100));
      if (nextZ === zoom) return;
      const ax = anchorX ?? vpSize.w / 2;
      const ay = anchorY ?? vpSize.h / 2;
      const tileX = (ax - pan.x) / (fitScale * zoom);
      const tileY = (ay - pan.y) / (fitScale * zoom);
      const nextPanX = ax - tileX * (fitScale * nextZ);
      const nextPanY = ay - tileY * (fitScale * nextZ);
      setZoom(nextZ);
      setPan(clampPan(nextPanX, nextPanY, nextZ));
    },
    [zoom, pan.x, pan.y, fitScale, vpSize.w, vpSize.h, clampPan]
  );

  // Follow locked live player automatically as coordinates stream in
  useEffect(() => {
    if (followPlayerId === null) return;
    const target = locatedPlayers.find((p) => p.id === followPlayerId);
    if (!target) {
      setFollowPlayerId(null);
      return;
    }
    const s = fitScale * zoom;
    setPan(clampPan(vpSize.w / 2 - target.tileX * s, vpSize.h / 2 - target.tileY * s, zoom));
  }, [followPlayerId, locatedPlayers, fitScale, zoom, vpSize.w, vpSize.h, clampPan]);

  // Base full-world high-resolution PNG
  const baseMapUrl = parsedMeta
    ? `/api/servers/${serverId}/world/map-image?w=2400&h=${Math.round(2400 * aspect)}${
        selectedFileName ? `&file=${encodeURIComponent(selectedFileName)}` : ''
      }&v=${mapRefreshNonce}-${parsedMeta.modifiedAt}`
    : '';

  useEffect(() => {
    setBaseLoaded(false);
    setBaseError(false);
    setDetailSlice(null);
  }, [baseMapUrl]);

  // Automatically fetch razor-sharp 1:1 cropped binary tile slice when zoomed >= 1.8x
  useEffect(() => {
    if (!parsedMeta || zoom < 1.8) {
      setDetailSlice(null);
      return;
    }
    if (sliceTimerRef.current) window.clearTimeout(sliceTimerRef.current);
    sliceTimerRef.current = window.setTimeout(() => {
      const s = fitScale * zoom;
      const vx0 = Math.max(0, Math.floor(-pan.x / s) - 24);
      const vy0 = Math.max(0, Math.floor(-pan.y / s) - 24);
      const vx1 = Math.min(maxX, Math.ceil((vpSize.w - pan.x) / s) + 24);
      const vy1 = Math.min(maxY, Math.ceil((vpSize.h - pan.y) / s) + 24);
      const rw = Math.max(32, vx1 - vx0);
      const rh = Math.max(32, vy1 - vy0);
      const outW = Math.min(1600, Math.max(256, Math.round(Math.min(rw, vpSize.w * 1.25))));
      const outH = Math.min(1000, Math.max(160, Math.round(Math.min(rh, vpSize.h * 1.25))));
      const url = `/api/servers/${serverId}/world/map-region?x=${vx0}&y=${vy0}&w=${rw}&h=${rh}&outW=${outW}&outH=${outH}${
        selectedFileName ? `&file=${encodeURIComponent(selectedFileName)}` : ''
      }&v=${mapRefreshNonce}-${parsedMeta.modifiedAt}`;
      setDetailSlice((prev) => ({
        url,
        x: vx0,
        y: vy0,
        w: rw,
        h: rh,
        loaded: prev?.url === url ? prev.loaded : false,
      }));
    }, 110);
    return () => {
      if (sliceTimerRef.current) window.clearTimeout(sliceTimerRef.current);
    };
  }, [parsedMeta, zoom, pan.x, pan.y, fitScale, vpSize.w, vpSize.h, maxX, maxY, serverId, selectedFileName, mapRefreshNonce]);

  // Keyboard shortcuts (+, -, 0, f, Esc)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        return;
      }
      if (e.key === '+' || e.key === '=') zoomAt(1.35);
      else if (e.key === '-') zoomAt(1 / 1.35);
      else if (e.key === '0') resetView();
      else if (e.key === 'Escape' && fullscreen) setFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomAt, resetView, fullscreen]);

  // Native wheel listener with { passive: false } so page never scrolls while zooming the map!
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !parsedMeta) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const ax = e.clientX - rect.left;
      const ay = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.22 : 1 / 1.22;
      zoomAt(factor, ax, ay);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [parsedMeta, zoomAt]);

  const clientToTile = (clientX: number, clientY: number) => {
    const el = viewportRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const s = fitScale * zoom;
    const tx = Math.max(0, Math.min(maxX - 1, Math.round((clientX - rect.left - pan.x) / s)));
    const ty = Math.max(0, Math.min(maxY - 1, Math.round((clientY - rect.top - pan.y) / s)));
    return { x: tx, y: ty };
  };

  const describeLocation = (tx: number, ty: number) => {
    const depthFeet = Math.round((ty - surfY) * 2);
    const layer =
      ty < surfY * 0.45
        ? 'Space'
        : ty < surfY
        ? 'Surface'
        : ty < rockY
        ? 'Underground'
        : ty < maxY * 0.86
        ? 'Cavern'
        : 'Underworld';
    const distCenter = Math.round((tx - maxX / 2) * 2);
    const side =
      Math.abs(distCenter) < 60
        ? 'Center'
        : distCenter < 0
        ? `${Math.abs(distCenter)}′ West`
        : `${distCenter}′ East`;
    const elev = depthFeet <= 0 ? `${Math.abs(depthFeet)}′ Above` : `${depthFeet}′ Below`;
    return `${side} · ${elev} · ${layer}`;
  };

  // Fetch real tile name/wall/liquid on hover (throttled)
  const requestTileInfo = (tx: number, ty: number) => {
    if (!parsedMeta) return;
    if (tileTimerRef.current) window.clearTimeout(tileTimerRef.current);
    tileTimerRef.current = window.setTimeout(() => {
      apiFetch<TileInfo>(
        `/api/servers/${serverId}/world/tile-at?x=${tx}&y=${ty}${
          selectedFileName ? `&file=${encodeURIComponent(selectedFileName)}` : ''
        }`
      )
        .then(setHoverTileInfo)
        .catch(() => {});
    }, 75);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !parsedMeta) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const tile = clientToTile(e.clientX, e.clientY);
    if (mode === 'draw-region') {
      setDragStart(tile);
      setDragEnd(tile);
      return;
    }
    if (mode === 'place-warp') {
      onSelectWarpPoint(tile);
      return;
    }
    setIsDragging(true);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!parsedMeta) return;
    const tile = clientToTile(e.clientX, e.clientY);
    setCursorTile(tile);

    if (dragStart && mode === 'draw-region') {
      setDragEnd(tile);
      return;
    }
    if (dragRef.current) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        dragRef.current.moved = true;
        setFollowPlayerId(null);
      }
      setPan(clampPan(dragRef.current.origPanX + dx, dragRef.current.origPanY + dy));
      return;
    }

    requestTileInfo(tile.x, tile.y);

    // Hit-test nearby marker label
    const hitRadiusX = Math.max(12, maxX * 0.015 / Math.sqrt(zoom));
    const hitRadiusY = Math.max(12, maxY * 0.03 / Math.sqrt(zoom));
    const nearPlayer = showPlayers
      ? locatedPlayers.find((p) => Math.abs(p.tileX - tile.x) < hitRadiusX && Math.abs(p.tileY - tile.y) < hitRadiusY)
      : undefined;
    if (nearPlayer) {
      setHoveredLabel(
        `${nearPlayer.name}${nearPlayer.dead ? ' (Dead)' : ''}${
          nearPlayer.hp !== undefined && nearPlayer.maxHp ? ` · ${nearPlayer.hp}/${nearPlayer.maxHp} HP` : ''
        }${nearPlayer.heldItem ? ` · ${nearPlayer.heldItem}` : ''}`
      );
      return;
    }
    const nearWarp = showWarps
      ? warps.find((w) => Math.abs(w.x - tile.x) < hitRadiusX && Math.abs(w.y - tile.y) < hitRadiusY)
      : undefined;
    if (nearWarp) {
      setHoveredLabel(`Warp: ${nearWarp.name} (${nearWarp.x}, ${nearWarp.y})`);
      return;
    }
    const inRegion = showRegions
      ? regions.find((r) => tile.x >= r.x1 && tile.x <= r.x2 && tile.y >= r.y1 && tile.y <= r.y2)
      : undefined;
    if (inRegion) {
      setHoveredLabel(`Region: ${inRegion.name}${inRegion.disableBuild ? ' (protected)' : ''}`);
      return;
    }
    setHoveredLabel(null);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mode === 'draw-region' && dragStart && dragEnd) {
      const x1 = Math.min(dragStart.x, dragEnd.x);
      const y1 = Math.min(dragStart.y, dragEnd.y);
      const x2 = Math.max(dragStart.x, dragEnd.x);
      const y2 = Math.max(dragStart.y, dragEnd.y);
      if (x2 - x1 > 10 && y2 - y1 > 10) onSelectRegionBounds({ x1, y1, x2, y2 });
      setDragStart(null);
      setDragEnd(null);
      return;
    }
    if (dragRef.current && !dragRef.current.moved) {
      const tile = clientToTile(e.clientX, e.clientY);
      const hitRadiusX = Math.max(12, maxX * 0.015 / Math.sqrt(zoom));
      const hitRadiusY = Math.max(12, maxY * 0.03 / Math.sqrt(zoom));
      const hitWarp = warps.find((w) => Math.abs(w.x - tile.x) < hitRadiusX && Math.abs(w.y - tile.y) < hitRadiusY);
      if (hitWarp && onClickWarp) onClickWarp(hitWarp);
      else {
        const hitRegion = regions.find((r) => tile.x >= r.x1 && tile.x <= r.x2 && tile.y >= r.y1 && tile.y <= r.y2);
        if (hitRegion && onClickRegion) onClickRegion(hitRegion);
      }
    }
    dragRef.current = null;
    setIsDragging(false);
  };

  // Helper to convert tile coord -> viewport overlay px
  const tileToPx = (tx: number, ty: number) => {
    const s = fitScale * zoom;
    return { left: pan.x + tx * s, top: pan.y + ty * s };
  };

  const poiIcon = (kind: WorldPoi['kind']) => {
    if (kind === 'spawn') return Home;
    if (kind === 'dungeon') return Skull;
    if (kind === 'shimmer') return Sparkles;
    if (kind === 'temple') return Landmark;
    return Cloud;
  };

  const poiColor = (kind: WorldPoi['kind']) => {
    if (kind === 'spawn') return 'text-emerald-300 border-emerald-400/50';
    if (kind === 'dungeon') return 'text-sky-300 border-sky-400/50';
    if (kind === 'shimmer') return 'text-violet-300 border-violet-400/50';
    if (kind === 'temple') return 'text-amber-300 border-amber-400/50';
    return 'text-slate-200 border-white/30';
  };

  const pois: WorldPoi[] = useMemo(() => {
    if (parsedMeta?.pois && parsedMeta.pois.length > 0) return parsedMeta.pois;
    if (!parsedMeta) return [];
    const list: WorldPoi[] = [
      { kind: 'spawn', label: 'Spawn', x: parsedMeta.spawnTileX, y: parsedMeta.spawnTileY },
    ];
    if (parsedMeta.dungeonX > 0) {
      list.push({ kind: 'dungeon', label: 'Dungeon', x: parsedMeta.dungeonX, y: parsedMeta.dungeonY });
    }
    return list;
  }, [parsedMeta]);

  // Minimap viewport rectangle (normalized 0..100%)
  const miniRect = useMemo(() => {
    const s = fitScale * zoom;
    const x0 = Math.max(0, -pan.x / s);
    const y0 = Math.max(0, -pan.y / s);
    const x1 = Math.min(maxX, (vpSize.w - pan.x) / s);
    const y1 = Math.min(maxY, (vpSize.h - pan.y) / s);
    return {
      left: (x0 / maxX) * 100,
      top: (y0 / maxY) * 100,
      width: Math.max(2, ((x1 - x0) / maxX) * 100),
      height: Math.max(4, ((y1 - y0) / maxY) * 100),
    };
  }, [pan.x, pan.y, fitScale, zoom, vpSize.w, vpSize.h, maxX, maxY]);

  const handleMinimapClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    focusTile(rx * maxX, ry * maxY, zoom);
  };

  return (
    <section
      className={
        fullscreen
          ? 'fixed inset-0 z-50 flex flex-col bg-[#090d12] text-[#e8edf3]'
          : 'rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden flex flex-col'
      }
    >
      {/* Top Toolbar */}
      <div
        className={`px-3.5 py-2.5 border-b flex flex-wrap items-center justify-between gap-2.5 ${
          fullscreen ? 'border-white/10 bg-[#10161f]' : 'border-[#d6d0c4] dark:border-white/10'
        }`}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'inspect', label: 'Pan & inspect', icon: MousePointer2, activeCls: 'bg-emerald-700 dark:bg-emerald-600 text-white' },
            { id: 'draw-region', label: 'Draw region', icon: Shield, activeCls: 'bg-sky-700 dark:bg-sky-600 text-white' },
            { id: 'place-warp', label: 'Place warp', icon: MapPin, activeCls: 'bg-amber-600 text-white' },
          ].map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.id}
                onClick={() => onModeChange(tool.id as any)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                  mode === tool.id
                    ? tool.activeCls
                    : 'text-[#586058] dark:text-[#8b98a9] hover:bg-[#eae6dd] dark:hover:bg-white/5'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tool.label}
              </button>
            );
          })}

          {parsedMeta && (
            <span className="hidden xl:inline-flex items-center gap-1.5 ml-2 pl-2 border-l border-[#d6d0c4] dark:border-white/10 text-[11px] font-mono text-[#586058] dark:text-[#8b98a9] tabular-nums">
              {formatWorldTime(world.time ?? parsedMeta.time, world.dayTime ?? parsedMeta.dayTime)}
              {world.bloodMoon && <span className="text-rose-400">· Blood Moon</span>}
              {world.eclipse && <span className="text-amber-400">· Eclipse</span>}
              {world.rain && <span className="text-sky-400">· Rain</span>}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Layer toggles */}
          <div className="hidden md:flex items-center gap-1 text-[11px]">
            {[
              { active: showPois, set: setShowPois, label: 'POIs' },
              { active: showPlayers, set: setShowPlayers, label: `Players (${activePlayers.length})` },
              { active: showWarps, set: setShowWarps, label: 'Warps' },
              { active: showRegions, set: setShowRegions, label: 'Regions' },
              { active: showGrid, set: setShowGrid, label: 'Layers' },
            ].map((l) => (
              <button
                key={l.label}
                onClick={() => l.set((v) => !v)}
                className={`px-2 py-1 rounded-md border cursor-pointer transition-colors ${
                  l.active
                    ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : 'border-[#d6d0c4] dark:border-white/10 text-[#586058] dark:text-[#6f7e91]'
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 border-l border-[#d6d0c4] dark:border-white/10 pl-1.5">
            <button
              onClick={() => zoomAt(1 / 1.4)}
              className="p-1.5 rounded-md border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              title="Zoom out (-)"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-[11px] w-11 text-center tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              onClick={() => zoomAt(1.4)}
              className="p-1.5 rounded-md border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              title="Zoom in (+)"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={resetView}
              className="p-1.5 rounded-md border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              title="Fit whole world (0)"
              aria-label="Reset zoom"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            {onForceRefreshMap && (
              <button
                onClick={onForceRefreshMap}
                className="p-1.5 rounded-md border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
                title="Save running world & refresh map from .wld"
                aria-label="Reload live map"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              onClick={() => setShowPanel((v) => !v)}
              className="p-1.5 rounded-md border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              title="Toggle players & landmarks rail"
              aria-label="Toggle map sidebar"
            >
              {showPanel ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
            </button>
            <button
              onClick={() => setFullscreen((v) => !v)}
              className="p-1.5 rounded-md border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              title={fullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen map'}
              aria-label="Toggle fullscreen"
            >
              {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Main Split: Interactive Canvas + Live Players/POIs Rail */}
      {!parsedMeta ? (
        <div className="px-6 py-20 text-center bg-[#0d1117] text-[#8b98a9] space-y-3 flex-1">
          <Compass className="w-9 h-9 mx-auto text-[#4ba3e3]/70" />
          <div className="space-y-1 max-w-md mx-auto">
            <p className="text-sm font-medium text-[#e8edf3]">No real .wld world file found yet</p>
            <p className="text-xs leading-relaxed">
              Start your server once to generate the Terraria world file, or import an existing <code className="font-mono">.wld</code> file to unlock full-detail interactive zooming, biome stats, POIs, and real-time player tracking.
            </p>
          </div>
          {onImportWorld && (
            <button
              onClick={onImportWorld}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Import .wld world file
            </button>
          )}
        </div>
      ) : (
        <div className={`flex flex-col lg:flex-row min-h-0 ${fullscreen ? 'flex-1' : ''}`}>
          {/* Interactive Pan & Zoom Viewport */}
          <div
            ref={viewportRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onDoubleClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              zoomAt(2, e.clientX - rect.left, e.clientY - rect.top);
            }}
            onPointerLeave={() => {
              setCursorTile(null);
              setHoveredLabel(null);
              setHoverTileInfo(null);
            }}
            className={`relative flex-1 overflow-hidden bg-[#090d12] select-none touch-none ${
              mode === 'draw-region'
                ? 'cursor-crosshair'
                : mode === 'place-warp'
                ? 'cursor-cell'
                : isDragging
                ? 'cursor-grabbing'
                : 'cursor-grab'
            }`}
            style={{ height: fullscreen ? '100%' : '520px' }}
          >
            {/* Base Full-World Map Layer */}
            <div
              className="absolute top-0 left-0 pointer-events-none"
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`,
                width: `${worldPxW}px`,
                height: `${worldPxH}px`,
              }}
            >
              {!baseLoaded && !baseError && (
                <div className="w-full h-full flex items-center justify-center text-xs text-[#8b98a9]">
                  Decoding full {parsedMeta.maxTilesX}×{parsedMeta.maxTilesY} world from {parsedMeta.fileName}...
                </div>
              )}
              {baseError ? (
                <div className="w-full h-full flex items-center justify-center text-xs text-rose-300">
                  Failed to render .wld tile map. Try reloading after the world finishes saving.
                </div>
              ) : (
                <img
                  src={baseMapUrl}
                  alt={`Map of ${parsedMeta.name}`}
                  draggable={false}
                  onLoad={() => setBaseLoaded(true)}
                  onError={() => setBaseError(true)}
                  className="w-full h-full block"
                  style={{ imageRendering: zoom >= 2.2 ? 'pixelated' : 'auto' }}
                />
              )}

              {/* Razor-Sharp 1:1 Cropped Tile Slice Overlay when Zoomed In */}
              {detailSlice && zoom >= 1.8 && (
                <img
                  src={detailSlice.url}
                  alt=""
                  draggable={false}
                  onLoad={() => setDetailSlice((prev) => (prev && prev.url === detailSlice.url ? { ...prev, loaded: true } : prev))}
                  className="absolute pointer-events-none transition-opacity duration-100"
                  style={{
                    left: `${(detailSlice.x / maxX) * 100}%`,
                    top: `${(detailSlice.y / maxY) * 100}%`,
                    width: `${(detailSlice.w / maxX) * 100}%`,
                    height: `${(detailSlice.h / maxY) * 100}%`,
                    imageRendering: zoom >= 3.5 ? 'pixelated' : 'auto',
                    opacity: detailSlice.loaded ? 1 : 0,
                  }}
                />
              )}

              {/* Subtle depth layer guide lines */}
              {showGrid && (
                <>
                  <div
                    className="absolute left-0 right-0 border-t border-dashed border-sky-300/45"
                    style={{ top: `${(surfY / maxY) * 100}%` }}
                  >
                    <span className="ml-2 text-[9px] font-mono text-sky-200/90 bg-black/65 px-1 rounded">Surface</span>
                  </div>
                  <div
                    className="absolute left-0 right-0 border-t border-dashed border-amber-300/45"
                    style={{ top: `${(rockY / maxY) * 100}%` }}
                  >
                    <span className="ml-2 text-[9px] font-mono text-amber-200/90 bg-black/65 px-1 rounded">Caverns</span>
                  </div>
                  <div
                    className="absolute left-0 right-0 border-t border-dashed border-rose-400/45"
                    style={{ top: '86%' }}
                  >
                    <span className="ml-2 text-[9px] font-mono text-rose-200/90 bg-black/65 px-1 rounded">Underworld</span>
                  </div>
                </>
              )}
            </div>

            {/* Crisp Screen-Space Overlays (POIs, Regions, Warps, Live Players) */}
            <div className="absolute inset-0 pointer-events-none overflow-hidden">
              {/* Regions */}
              {showRegions &&
                regions.map((r) => {
                  const p1 = tileToPx(r.x1, r.y1);
                  const p2 = tileToPx(r.x2, r.y2);
                  return (
                    <div
                      key={r.name}
                      className="absolute border border-sky-400 bg-sky-500/18"
                      style={{
                        left: `${p1.left}px`,
                        top: `${p1.top}px`,
                        width: `${Math.max(4, p2.left - p1.left)}px`,
                        height: `${Math.max(4, p2.top - p1.top)}px`,
                      }}
                    >
                      <span className="absolute -top-4 left-0 text-[10px] font-mono px-1 rounded bg-sky-950/90 text-sky-200 whitespace-nowrap">
                        {r.name}
                      </span>
                    </div>
                  );
                })}

              {/* Dragging Region Box */}
              {dragStart && dragEnd && mode === 'draw-region' && (() => {
                const p1 = tileToPx(Math.min(dragStart.x, dragEnd.x), Math.min(dragStart.y, dragEnd.y));
                const p2 = tileToPx(Math.max(dragStart.x, dragEnd.x), Math.max(dragStart.y, dragEnd.y));
                return (
                  <div
                    className="absolute border-2 border-dashed border-amber-400 bg-amber-400/15"
                    style={{ left: p1.left, top: p1.top, width: Math.max(2, p2.left - p1.left), height: Math.max(2, p2.top - p1.top) }}
                  />
                );
              })()}

              {/* Auto-detected Real World POIs */}
              {showPois &&
                pois.map((poi) => {
                  const pos = tileToPx(poi.x, poi.y);
                  if (pos.left < -80 || pos.left > vpSize.w + 80 || pos.top < -80 || pos.top > vpSize.h + 80) return null;
                  const Icon = poiIcon(poi.kind);
                  return (
                    <div
                      key={`${poi.kind}-${poi.label}`}
                      className="absolute -translate-x-1/2 -translate-y-full flex flex-col items-center"
                      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
                    >
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-mono bg-black/82 rounded border mb-0.5 inline-flex items-center gap-1 whitespace-nowrap ${poiColor(
                          poi.kind
                        )}`}
                      >
                        <Icon className="w-2.5 h-2.5" /> {poi.label}
                      </span>
                      <span className="w-2 h-2 rounded-full bg-white ring-2 ring-black" />
                    </div>
                  );
                })}

              {/* Warps */}
              {showWarps &&
                warps.map((w) => {
                  const pos = tileToPx(w.x, w.y);
                  if (pos.left < -80 || pos.left > vpSize.w + 80 || pos.top < -80 || pos.top > vpSize.h + 80) return null;
                  return (
                    <div
                      key={w.name}
                      className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
                      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
                    >
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-black" />
                      <span className="mt-0.5 text-[10px] font-mono px-1 rounded bg-black/82 text-amber-300 whitespace-nowrap">
                        {w.name}
                      </span>
                    </div>
                  );
                })}

              {/* Real Live Players ONLY (strictly zero fake dots when offline or coords unavailable!) */}
              {showPlayers &&
                locatedPlayers.map((p) => {
                  const pos = tileToPx(p.tileX, p.tileY);
                  const teamColor = TEAM_COLORS[p.team % TEAM_COLORS.length] || '#2ec48c';
                  const hpPct =
                    p.hp !== undefined && p.maxHp && p.maxHp > 0
                      ? Math.max(0, Math.min(100, (p.hp / p.maxHp) * 100))
                      : null;
                  return (
                    <div
                      key={p.id}
                      className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
                      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
                    >
                      <div className="mb-0.5 px-1.5 py-0.5 rounded bg-black/90 border border-white/25 text-[10px] font-mono text-white whitespace-nowrap flex flex-col items-center gap-0.5 shadow-md">
                        <span className="inline-flex items-center gap-1">
                          {p.dead && <Skull className="w-2.5 h-2.5 text-rose-400" />}
                          {p.name}
                        </span>
                        {hpPct !== null && !p.dead && (
                          <span className="w-12 h-1 rounded-full bg-white/15 overflow-hidden">
                            <span
                              className="block h-full bg-emerald-400"
                              style={{ width: `${hpPct}%` }}
                            />
                          </span>
                        )}
                      </div>
                      <span
                        className="w-3.5 h-3.5 rounded-full ring-2 ring-black shadow"
                        style={{ backgroundColor: p.dead ? '#f43f5e' : teamColor }}
                      />
                    </div>
                  );
                })}
            </div>

            {/* Follow-cam pill */}
            {followPlayerId !== null && (() => {
              const fp = locatedPlayers.find((p) => p.id === followPlayerId);
              if (!fp) return null;
              return (
                <div className="absolute top-3 left-3 inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-black/80 border border-emerald-400/40 text-[11px] font-mono text-emerald-300 backdrop-blur-sm">
                  <Crosshair className="w-3 h-3" />
                  Following {fp.name}
                  <button
                    onClick={() => setFollowPlayerId(null)}
                    className="text-slate-300 hover:text-white cursor-pointer"
                    aria-label="Stop following"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })()}

            {/* Crisp High-Detail Zoom Hint */}
            {zoom >= 1.8 && detailSlice && !detailSlice.loaded && (
              <div className="absolute top-3 right-3 px-2 py-1 rounded-md bg-black/75 border border-white/15 text-[10px] font-mono text-slate-300">
                Sharpening 1:1 tiles...
              </div>
            )}

            {/* Corner Minimap Navigator when Zoomed In */}
            {zoom > 1.25 && baseMapUrl && (
              <div
                onClick={handleMinimapClick}
                onPointerDown={(e) => e.stopPropagation()}
                className="hidden sm:block absolute bottom-3 right-3 w-44 rounded-lg overflow-hidden border border-white/25 bg-black/85 shadow-lg cursor-pointer"
                style={{ aspectRatio: `${maxX} / ${maxY}` }}
                title="Click anywhere on minimap to jump"
              >
                <img src={baseMapUrl} alt="Minimap" draggable={false} className="w-full h-full block opacity-85" />
                <div
                  className="absolute border-2 border-emerald-400 bg-emerald-400/15 pointer-events-none"
                  style={{
                    left: `${miniRect.left}%`,
                    top: `${miniRect.top}%`,
                    width: `${miniRect.width}%`,
                    height: `${miniRect.height}%`,
                  }}
                />
                {locatedPlayers.map((p) => (
                  <span
                    key={p.id}
                    className="absolute w-1.5 h-1.5 rounded-full bg-white ring-1 ring-emerald-500 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
                    style={{ left: `${(p.tileX / maxX) * 100}%`, top: `${(p.tileY / maxY) * 100}%` }}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Side Rail: Real Live Players + POIs + Real Biome Stats */}
          {showPanel && (
            <aside
              className={`w-full lg:w-64 shrink-0 border-t lg:border-t-0 lg:border-l flex flex-col divide-y overflow-y-auto ${
                fullscreen
                  ? 'border-white/10 bg-[#0d1117] divide-white/10 max-h-60 lg:max-h-full'
                  : 'border-[#d6d0c4] dark:border-white/10 bg-[#f7f5f0] dark:bg-[#0f141c] divide-[#d6d0c4] dark:divide-white/10 lg:max-h-[520px]'
              }`}
            >
              {/* Live Players */}
              <div className="p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#151b17] dark:text-[#e8edf3]">
                    <Users className="w-3.5 h-3.5 text-emerald-500" />
                    Online players
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-[#586058] dark:text-[#8b98a9]">
                    {activePlayers.length}
                  </span>
                </div>

                {activePlayers.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#d6d0c4] dark:border-white/10 px-3 py-3 text-center text-[11px] text-[#586058] dark:text-[#6f7e91]">
                    {serverStatus === 'running'
                      ? 'No players online right now.'
                      : 'Server offline — no players connected.'}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {activePlayers.map((p) => {
                      const canLocate = p.hasCoords !== false && p.tileX > 0 && p.tileY > 0;
                      const isFollowing = followPlayerId === p.id;
                      return (
                        <div
                          key={p.id}
                          className={`rounded-lg border px-2.5 py-2 text-xs space-y-1 ${
                            isFollowing
                              ? 'border-emerald-500/50 bg-emerald-500/10'
                              : 'border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[#151b17] dark:text-[#e8edf3] truncate inline-flex items-center gap-1.5">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: p.dead ? '#f43f5e' : TEAM_COLORS[p.team % TEAM_COLORS.length] || '#2ec48c' }}
                              />
                              {p.name}
                            </span>
                            {canLocate && (
                              <button
                                onClick={() => {
                                  if (isFollowing) setFollowPlayerId(null);
                                  else {
                                    setFollowPlayerId(p.id);
                                    focusTile(p.tileX, p.tileY, Math.max(zoom, 6));
                                  }
                                }}
                                className={`text-[10px] font-mono px-1.5 py-0.5 rounded border cursor-pointer ${
                                  isFollowing
                                    ? 'border-emerald-500/50 text-emerald-500'
                                    : 'border-[#d6d0c4] dark:border-white/15 text-[#586058] dark:text-[#8b98a9] hover:text-emerald-400'
                                }`}
                              >
                                {isFollowing ? 'Locked' : 'Follow'}
                              </button>
                            )}
                          </div>
                          <div className="flex items-center justify-between text-[10px] font-mono text-[#586058] dark:text-[#8b98a9] tabular-nums">
                            {canLocate ? (
                              <span>({p.tileX}, {p.tileY})</span>
                            ) : (
                              <span>No live coords</span>
                            )}
                            {p.hp !== undefined && p.maxHp ? (
                              <span className="inline-flex items-center gap-0.5 text-rose-400">
                                <Heart className="w-2.5 h-2.5" /> {p.dead ? 'Dead' : `${p.hp}/${p.maxHp}`}
                              </span>
                            ) : null}
                          </div>
                          {p.heldItem && (
                            <div className="text-[10px] text-[#586058] dark:text-[#6f7e91] truncate">
                              Holding {p.heldItem}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {engine === 'vanilla' && locatedPlayers.length === 0 && (
                      <p className="text-[10px] leading-snug text-[#586058] dark:text-[#6f7e91]">
                        Official Vanilla <code className="font-mono">TerrariaServer.exe</code> doesn&apos;t expose live tile coordinates. Use tModLoader or TShock for live map pins.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Jump to POIs */}
              <div className="p-3.5 space-y-2">
                <span className="text-xs font-semibold text-[#151b17] dark:text-[#e8edf3] block">
                  Jump to landmark
                </span>
                <div className="grid grid-cols-1 gap-1">
                  {pois.map((poi) => {
                    const Icon = poiIcon(poi.kind);
                    return (
                      <button
                        key={`${poi.kind}-${poi.label}`}
                        onClick={() => focusTile(poi.x, poi.y, poi.kind === 'island' ? 5 : 4)}
                        className="flex items-center justify-between px-2.5 py-1.5 text-xs rounded-md hover:bg-[#eae6dd] dark:hover:bg-white/5 text-left cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-1.5 text-[#151b17] dark:text-[#d5e0ec] truncate">
                          <Icon className="w-3.5 h-3.5 opacity-75 shrink-0" />
                          {poi.label}
                        </span>
                        <span className="font-mono text-[10px] text-[#586058] dark:text-[#6f7e91] tabular-nums">
                          {poi.x},{poi.y}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Real Biome Composition */}
              {parsedMeta.biomes && (
                <div className="p-3.5 space-y-2">
                  <span className="text-xs font-semibold text-[#151b17] dark:text-[#e8edf3] block">
                    World composition
                  </span>
                  <div className="space-y-1.5 text-[11px] font-mono tabular-nums">
                    {[
                      { label: 'Jungle', pct: parsedMeta.biomes.junglePct, color: 'bg-lime-500' },
                      { label: 'Snow / Ice', pct: parsedMeta.biomes.snowPct, color: 'bg-sky-300' },
                      { label: 'Crimson', pct: parsedMeta.biomes.crimsonPct, color: 'bg-rose-500' },
                      { label: 'Corruption', pct: parsedMeta.biomes.corruptPct, color: 'bg-purple-500' },
                      { label: 'Hallow', pct: parsedMeta.biomes.hallowPct, color: 'bg-cyan-400' },
                    ]
                      .filter((b) => b.pct > 0)
                      .map((b) => (
                        <div key={b.label} className="space-y-0.5">
                          <div className="flex justify-between text-[#586058] dark:text-[#8b98a9]">
                            <span>{b.label}</span>
                            <span className="text-[#151b17] dark:text-[#e8edf3]">{b.pct}%</span>
                          </div>
                          <div className="h-1 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                            <div className={`h-full rounded-full ${b.color}`} style={{ width: `${Math.min(100, b.pct * 3)}%` }} />
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </aside>
          )}
        </div>
      )}

      {/* Status Footer */}
      <div
        className={`px-4 py-2 border-t flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums ${
          fullscreen
            ? 'border-white/10 bg-[#10161f] text-[#8b98a9]'
            : 'border-[#d6d0c4] dark:border-white/10 text-[#586058] dark:text-[#8b98a9]'
        }`}
      >
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          {cursorTile ? (
            <>
              <span className={fullscreen ? 'text-white' : 'text-[#151b17] dark:text-[#e8edf3]'}>
                ({cursorTile.x}, {cursorTile.y})
              </span>
              <span>{describeLocation(cursorTile.x, cursorTile.y)}</span>
              {hoverTileInfo && (
                <span className="text-emerald-600 dark:text-emerald-400">
                  {hoverTileInfo.tileName !== 'Air'
                    ? hoverTileInfo.tileName
                    : hoverTileInfo.liquid !== 'None'
                    ? hoverTileInfo.liquid
                    : 'Air'}
                  {hoverTileInfo.wallName !== 'None' ? ` · ${hoverTileInfo.wallName}` : ''}
                </span>
              )}
            </>
          ) : (
            <span>
              {parsedMeta
                ? `${parsedMeta.name} · ${parsedMeta.maxTilesX}×${parsedMeta.maxTilesY} · Scroll to zoom, drag to pan, double-click to inspect`
                : `Dimensions: ${world.maxTilesX}×${world.maxTilesY}`}
            </span>
          )}
        </div>
        <div className="truncate max-w-sm">
          {hoveredLabel ? (
            <span className="text-emerald-600 dark:text-emerald-400">{hoveredLabel}</span>
          ) : parsedMeta ? (
            <span>{zoom >= 1.8 ? '1:1 live tile slice' : `${parsedMeta.tileCountSampled.toLocaleString()} tile runs`}</span>
          ) : null}
        </div>
      </div>
    </section>
  );
}
