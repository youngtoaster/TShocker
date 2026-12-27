import React, { useEffect, useRef, useState } from 'react';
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
} from 'lucide-react';
import type { ParsedWorldMeta, PlayerEntry, RegionEntry, WarpEntry, WorldState } from '../types';

interface WorldMapCanvasProps {
  serverId: string;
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

export default function WorldMapCanvas({
  serverId,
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
  const [cursorTile, setCursorTile] = useState<{ x: number; y: number } | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragEnd, setDragEnd] = useState<{ x: number; y: number } | null>(null);
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);

  const [zoom, setZoom] = useState(1);
  const [showWarps, setShowWarps] = useState(true);
  const [showRegions, setShowRegions] = useState(true);
  const [showPlayers, setShowPlayers] = useState(true);
  const [showLandmarks, setShowLandmarks] = useState(true);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgError, setImgError] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const maxX = parsedMeta?.maxTilesX || world.maxTilesX || 8400;
  const maxY = parsedMeta?.maxTilesY || world.maxTilesY || 2400;
  const surfY = parsedMeta?.worldSurface || maxY * 0.28;
  const rockY = parsedMeta?.rockLayer || maxY * 0.42;

  const baseW = 960;
  const aspect = Math.max(0.24, Math.min(0.45, maxY / Math.max(1, maxX)));
  const baseH = Math.round(baseW * aspect);

  const mapUrl = parsedMeta
    ? `/api/servers/${serverId}/world/map-image?w=1120&h=${Math.round(1120 * aspect)}${
        selectedFileName ? `&file=${encodeURIComponent(selectedFileName)}` : ''
      }&v=${mapRefreshNonce}-${parsedMeta.modifiedAt}`
    : '';

  useEffect(() => {
    setImgLoaded(false);
    setImgError(false);
  }, [mapUrl]);

  const toPctX = (tx: number) => Math.max(0, Math.min(100, (tx / maxX) * 100));
  const toPctY = (ty: number) => Math.max(0, Math.min(100, (ty / maxY) * 100));

  const eventToTile = (evt: React.MouseEvent<HTMLDivElement>) => {
    const rect = evt.currentTarget.getBoundingClientRect();
    const rx = Math.max(0, Math.min(1, (evt.clientX - rect.left) / rect.width));
    const ry = Math.max(0, Math.min(1, (evt.clientY - rect.top) / rect.height));
    return {
      x: Math.round(rx * maxX),
      y: Math.round(ry * maxY),
    };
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
    const side = Math.abs(distCenter) < 60 ? 'Center' : distCenter < 0 ? `${Math.abs(distCenter)}′ West` : `${distCenter}′ East`;
    const elev = depthFeet <= 0 ? `${Math.abs(depthFeet)}′ Above` : `${depthFeet}′ Below`;
    return `${side} · ${elev} · ${layer}`;
  };

  const handleMouseMove = (evt: React.MouseEvent<HTMLDivElement>) => {
    const tile = eventToTile(evt);
    setCursorTile(tile);
    if (dragStart && mode === 'draw-region') {
      setDragEnd(tile);
    }
    const nearWarp = showWarps
      ? warps.find((w) => Math.abs(w.x - tile.x) < maxX * 0.015 && Math.abs(w.y - tile.y) < maxY * 0.03)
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

  const handleMouseDown = (evt: React.MouseEvent<HTMLDivElement>) => {
    if (evt.button !== 0) return;
    const tile = eventToTile(evt);
    if (mode === 'draw-region') {
      setDragStart(tile);
      setDragEnd(tile);
    } else if (mode === 'place-warp') {
      onSelectWarpPoint(tile);
    } else {
      const hitWarp = warps.find((w) => Math.abs(w.x - tile.x) < maxX * 0.015 && Math.abs(w.y - tile.y) < maxY * 0.03);
      if (hitWarp && onClickWarp) {
        onClickWarp(hitWarp);
        return;
      }
      const hitRegion = regions.find((r) => tile.x >= r.x1 && tile.x <= r.x2 && tile.y >= r.y1 && tile.y <= r.y2);
      if (hitRegion && onClickRegion) {
        onClickRegion(hitRegion);
      }
    }
  };

  const handleMouseUp = () => {
    if (mode === 'draw-region' && dragStart && dragEnd) {
      const x1 = Math.min(dragStart.x, dragEnd.x);
      const y1 = Math.min(dragStart.y, dragEnd.y);
      const x2 = Math.max(dragStart.x, dragEnd.x);
      const y2 = Math.max(dragStart.y, dragEnd.y);
      if (x2 - x1 > 10 && y2 - y1 > 10) {
        onSelectRegionBounds({ x1, y1, x2, y2 });
      }
    }
    setDragStart(null);
    setDragEnd(null);
  };

  return (
    <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden">
      {/* Toolbar */}
      <div className="px-4 py-3 border-b border-[#d6d0c4] dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => onModeChange('inspect')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
              mode === 'inspect'
                ? 'bg-emerald-700 dark:bg-emerald-600 text-white'
                : 'text-[#586058] dark:text-[#8b98a9] hover:bg-[#eae6dd] dark:hover:bg-white/5'
            }`}
          >
            <MousePointer2 className="w-3.5 h-3.5" />
            Inspect
          </button>
          <button
            onClick={() => onModeChange('draw-region')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
              mode === 'draw-region'
                ? 'bg-sky-700 dark:bg-sky-600 text-white'
                : 'text-[#586058] dark:text-[#8b98a9] hover:bg-[#eae6dd] dark:hover:bg-white/5'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            Draw region
          </button>
          <button
            onClick={() => onModeChange('place-warp')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
              mode === 'place-warp'
                ? 'bg-amber-600 text-white'
                : 'text-[#586058] dark:text-[#8b98a9] hover:bg-[#eae6dd] dark:hover:bg-white/5'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
            Place warp
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Layer toggles */}
          <div className="flex items-center gap-1 text-[11px]">
            {[
              { active: showLandmarks, set: setShowLandmarks, label: 'Landmarks' },
              { active: showWarps, set: setShowWarps, label: 'Warps' },
              { active: showRegions, set: setShowRegions, label: 'Regions' },
              { active: showPlayers, set: setShowPlayers, label: 'Players' },
            ].map((l) => (
              <button
                key={l.label}
                onClick={() => l.set((v) => !v)}
                className={`px-2 py-1 rounded-md border cursor-pointer transition-colors ${
                  l.active
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-[#d6d0c4] dark:border-white/10 text-[#586058] dark:text-[#6f7e91]'
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 border-l border-[#d6d0c4] dark:border-white/10 pl-2">
            <button
              onClick={() => setZoom((z) => Math.max(1, Math.round((z - 0.5) * 10) / 10))}
              className="p-1.5 rounded-md border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-[11px] w-10 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
            <button
              onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.5) * 10) / 10))}
              className="p-1.5 rounded-md border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setZoom(1)}
              className="p-1.5 rounded-md border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              aria-label="Reset zoom"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            {onForceRefreshMap && (
              <button
                onClick={onForceRefreshMap}
                className="p-1.5 rounded-md border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
                aria-label="Reload live map"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Real Binary World Map Viewport */}
      {!parsedMeta ? (
        <div className="px-6 py-16 text-center bg-[#0d1117] text-[#8b98a9] space-y-3">
          <Compass className="w-9 h-9 mx-auto text-[#4ba3e3]/70" />
          <div className="space-y-1 max-w-md mx-auto">
            <p className="text-sm font-medium text-[#e8edf3]">No real .wld world file found yet</p>
            <p className="text-xs leading-relaxed">
              Start your server once to generate the Terraria world file, or import an existing <code className="font-mono">.wld</code> file to render its exact terrain, biomes, liquids, dungeon, spawn point, and boss progression.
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
        <div ref={scrollRef} className="overflow-auto bg-[#090d12] select-none">
          <div
            className={`relative mx-auto ${
              mode === 'draw-region'
                ? 'cursor-crosshair'
                : mode === 'place-warp'
                ? 'cursor-cell'
                : 'cursor-default'
            }`}
            style={{
              width: zoom === 1 ? '100%' : `${zoom * 100}%`,
              minWidth: `${baseW}px`,
              aspectRatio: `${maxX} / ${maxY}`,
            }}
            onMouseMove={handleMouseMove}
            onMouseDown={handleMouseDown}
            onMouseUp={handleMouseUp}
            onMouseLeave={() => {
              setCursorTile(null);
              setHoveredLabel(null);
            }}
          >
            {!imgLoaded && !imgError && (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-[#8b98a9] bg-[#090d12]">
                Rendering real world map from {parsedMeta.fileName}...
              </div>
            )}
            {imgError ? (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-rose-300 bg-[#090d12]">
                Failed to render .wld tile map. Try reloading after the world finishes saving.
              </div>
            ) : (
              <img
                src={mapUrl}
                alt={`Real map of ${parsedMeta.name}`}
                draggable={false}
                onLoad={() => setImgLoaded(true)}
                onError={() => setImgError(true)}
                className="w-full h-full block"
                style={{ imageRendering: zoom >= 2 ? 'pixelated' : 'auto' }}
              />
            )}

            {/* Spawn & Dungeon real landmarks */}
            {showLandmarks && (
              <>
                <div
                  className="absolute -translate-x-1/2 -translate-y-full pointer-events-none flex flex-col items-center"
                  style={{ left: `${toPctX(parsedMeta.spawnTileX)}%`, top: `${toPctY(parsedMeta.spawnTileY)}%` }}
                >
                  <span className="px-1.5 py-0.5 text-[10px] font-mono bg-black/80 text-emerald-300 rounded border border-emerald-400/50 mb-0.5 inline-flex items-center gap-1 whitespace-nowrap">
                    <Home className="w-2.5 h-2.5" /> Spawn
                  </span>
                  <span className="w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-black" />
                </div>
                {parsedMeta.dungeonX > 0 && (
                  <div
                    className="absolute -translate-x-1/2 -translate-y-full pointer-events-none flex flex-col items-center"
                    style={{ left: `${toPctX(parsedMeta.dungeonX)}%`, top: `${toPctY(parsedMeta.dungeonY)}%` }}
                  >
                    <span className="px-1.5 py-0.5 text-[10px] font-mono bg-black/80 text-sky-300 rounded border border-sky-400/50 mb-0.5 inline-flex items-center gap-1 whitespace-nowrap">
                      <Skull className="w-2.5 h-2.5" /> Dungeon
                    </span>
                    <span className="w-2 h-2 rounded-full bg-sky-400 ring-2 ring-black" />
                  </div>
                )}
              </>
            )}

            {/* Regions */}
            {showRegions &&
              regions.map((r) => (
                <div
                  key={r.name}
                  className="absolute pointer-events-none border border-sky-400 bg-sky-500/20"
                  style={{
                    left: `${toPctX(r.x1)}%`,
                    top: `${toPctY(r.y1)}%`,
                    width: `${Math.max(0.5, toPctX(r.x2) - toPctX(r.x1))}%`,
                    height: `${Math.max(0.5, toPctY(r.y2) - toPctY(r.y1))}%`,
                  }}
                >
                  <span className="absolute -top-4 left-0 text-[10px] font-mono px-1 rounded bg-sky-950/90 text-sky-200 whitespace-nowrap">
                    {r.name}
                  </span>
                </div>
              ))}

            {/* Active drag region box */}
            {dragStart && dragEnd && mode === 'draw-region' && (
              <div
                className="absolute pointer-events-none border-2 border-dashed border-amber-400 bg-amber-400/15"
                style={{
                  left: `${toPctX(Math.min(dragStart.x, dragEnd.x))}%`,
                  top: `${toPctY(Math.min(dragStart.y, dragEnd.y))}%`,
                  width: `${Math.abs(toPctX(dragEnd.x) - toPctX(dragStart.x))}%`,
                  height: `${Math.abs(toPctY(dragEnd.y) - toPctY(dragStart.y))}%`,
                }}
              />
            )}

            {/* Warps */}
            {showWarps &&
              warps.map((w) => (
                <div
                  key={w.name}
                  className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none flex flex-col items-center"
                  style={{ left: `${toPctX(w.x)}%`, top: `${toPctY(w.y)}%` }}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-black" />
                  <span className="mt-0.5 text-[10px] font-mono px-1 rounded bg-black/80 text-amber-300 whitespace-nowrap">
                    {w.name}
                  </span>
                </div>
              ))}

            {/* Live Players */}
            {showPlayers &&
              players
                .filter((p) => p.active && p.tileX > 0 && p.tileY > 0)
                .map((p) => (
                  <div
                    key={p.id}
                    className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none flex flex-col items-center"
                    style={{ left: `${toPctX(p.tileX)}%`, top: `${toPctY(p.tileY)}%` }}
                  >
                    <span className="w-2.5 h-2.5 rounded-full bg-white ring-2 ring-emerald-500" />
                    <span className="mt-0.5 text-[10px] font-mono px-1 rounded bg-black/85 text-white whitespace-nowrap">
                      {p.name}
                    </span>
                  </div>
                ))}
          </div>
        </div>
      )}

      {/* Status bar */}
      <div className="px-4 py-2.5 border-t border-[#d6d0c4] dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-[#586058] dark:text-[#8b98a9] tabular-nums">
        <div className="flex flex-wrap items-center gap-3">
          {cursorTile ? (
            <>
              <span className="text-[#151b17] dark:text-[#e8edf3]">
                Tile ({cursorTile.x}, {cursorTile.y})
              </span>
              <span>{describeLocation(cursorTile.x, cursorTile.y)}</span>
            </>
          ) : (
            <span>
              {parsedMeta
                ? `Real .wld map: ${parsedMeta.name} (${parsedMeta.maxTilesX}×${parsedMeta.maxTilesY})`
                : `Dimensions: ${world.maxTilesX}×${world.maxTilesY}`}
            </span>
          )}
        </div>
        <div className="truncate max-w-sm">
          {hoveredLabel ? (
            <span className="text-emerald-600 dark:text-emerald-400">{hoveredLabel}</span>
          ) : parsedMeta ? (
            <span>{parsedMeta.tileCountSampled.toLocaleString()} tile runs rendered</span>
          ) : (
            <span>Height {baseH}px</span>
          )}
        </div>
      </div>
    </section>
  );
}
