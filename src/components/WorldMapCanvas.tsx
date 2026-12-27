import React, { useEffect, useRef, useState } from 'react';
import { MapPin, Shield, MousePointer2 } from 'lucide-react';
import type { PlayerEntry, RegionEntry, WarpEntry, WorldState } from '../types';

interface WorldMapCanvasProps {
  world: WorldState;
  evil: 'random' | 'corrupt' | 'crimson';
  regions: RegionEntry[];
  warps: WarpEntry[];
  players: PlayerEntry[];
  mode: 'inspect' | 'draw-region' | 'place-warp';
  onModeChange: (m: 'inspect' | 'draw-region' | 'place-warp') => void;
  onSelectRegionBounds: (b: { x1: number; y1: number; x2: number; y2: number }) => void;
  onSelectWarpPoint: (pt: { x: number; y: number }) => void;
  onClickRegion?: (r: RegionEntry) => void;
  onClickWarp?: (w: WarpEntry) => void;
}

export default function WorldMapCanvas({
  world,
  evil,
  regions,
  warps,
  players,
  mode,
  onModeChange,
  onSelectRegionBounds,
  onSelectWarpPoint,
  onClickRegion,
  onClickWarp,
}: WorldMapCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cursorTile, setCursorTile] = useState<{ x: number; y: number } | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragEnd, setDragEnd] = useState<{ x: number; y: number } | null>(null);
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);

  const width = 920;
  const height = 310;

  const toCanvas = (tx: number, ty: number) => ({
    cx: Math.max(0, Math.min(width, (tx / world.maxTilesX) * width)),
    cy: Math.max(0, Math.min(height, (ty / world.maxTilesY) * height)),
  });

  const toTile = (evt: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = evt.currentTarget.getBoundingClientRect();
    const rx = (evt.clientX - rect.left) / rect.width;
    const ry = (evt.clientY - rect.top) / rect.height;
    return {
      x: Math.max(0, Math.min(world.maxTilesX, Math.round(rx * world.maxTilesX))),
      y: Math.max(0, Math.min(world.maxTilesY, Math.round(ry * world.maxTilesY))),
    };
  };

  const getLayerName = (ty: number) => {
    const frac = ty / world.maxTilesY;
    if (frac < 0.14) return 'Space / Floating Islands';
    if (frac < 0.30) return 'Surface';
    if (frac < 0.50) return 'Underground';
    if (frac < 0.84) return 'Cavern';
    return 'Underworld';
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const surfaceY = height * 0.28;
    const undergroundY = height * 0.42;
    const cavernY = height * 0.62;
    const hellY = height * 0.86;

    // Sky gradient reactive to world events
    const sky = ctx.createLinearGradient(0, 0, 0, surfaceY + 12);
    if (world.bloodMoon) {
      sky.addColorStop(0, '#2a0811');
      sky.addColorStop(1, '#7f1d2e');
    } else if (world.eclipse) {
      sky.addColorStop(0, '#120d0a');
      sky.addColorStop(1, '#5a3a18');
    } else if (!world.dayTime) {
      sky.addColorStop(0, '#070b18');
      sky.addColorStop(1, '#1a2744');
    } else if (world.rain) {
      sky.addColorStop(0, '#2b4257');
      sky.addColorStop(1, '#5e7e99');
    } else {
      sky.addColorStop(0, '#0f3959');
      sky.addColorStop(1, '#3b9cc2');
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, surfaceY + 6);

    // Stars at night / eclipse
    if (!world.dayTime || world.eclipse) {
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      for (let i = 0; i < 42; i++) {
        const sx = (i * 197 + 31) % width;
        const sy = (i * 73 + 11) % Math.max(10, surfaceY - 12);
        ctx.fillRect(sx, sy, i % 5 === 0 ? 2 : 1, i % 5 === 0 ? 2 : 1);
      }
    }

    // Moon / Sun
    ctx.beginPath();
    ctx.arc(width * 0.78, height * 0.09, world.eclipse ? 13 : 11, 0, Math.PI * 2);
    ctx.fillStyle = world.bloodMoon ? '#fb7185' : world.eclipse ? '#111111' : world.dayTime ? '#fde047' : '#e2e8f0';
    ctx.fill();
    if (world.eclipse) {
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // Floating islands
    const islands = [
      { x: 0.22, y: 0.12, w: 48 },
      { x: 0.62, y: 0.14, w: 58 },
      { x: 0.84, y: 0.11, w: 38 },
    ];
    for (const isl of islands) {
      const ix = width * isl.x;
      const iy = height * isl.y;
      ctx.fillStyle = '#5c4033';
      ctx.fillRect(ix - isl.w / 2, iy, isl.w, 8);
      ctx.fillRect(ix - isl.w / 3, iy + 8, (isl.w * 2) / 3, 5);
      ctx.fillStyle = '#22c55e';
      ctx.fillRect(ix - isl.w / 2, iy - 3, isl.w, 4);
      ctx.fillStyle = '#bae6fd';
      ctx.fillRect(ix - 6, iy - 1, 12, 3);
    }

    // Surface biome bands
    const drawBiomeBand = (startFrac: number, endFrac: number, grassColor: string, dirtColor: string) => {
      const x1 = width * startFrac;
      const w = width * (endFrac - startFrac);
      ctx.fillStyle = dirtColor;
      ctx.fillRect(x1, surfaceY, w, undergroundY - surfaceY);
      ctx.fillStyle = grassColor;
      ctx.fillRect(x1, surfaceY - 4, w, 6);
    };

    // Ocean left & right
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(0, surfaceY - 2, width * 0.055, 22);
    ctx.fillRect(width * 0.945, surfaceY - 2, width * 0.055, 22);
    // Sand beaches
    drawBiomeBand(0.055, 0.09, '#e9d27c', '#c7ab56');
    drawBiomeBand(0.91, 0.945, '#e9d27c', '#c7ab56');
    // Dungeon (left)
    drawBiomeBand(0.09, 0.17, '#475569', '#334155');
    // Snow (left-mid)
    drawBiomeBand(0.17, 0.29, '#e2e8f0', '#94a3b8');
    // Evil biome (corrupt/crimson)
    const evilGrass = evil === 'crimson' ? '#dc2626' : '#9333ea';
    const evilDirt = evil === 'crimson' ? '#7f1d1d' : '#581c87';
    drawBiomeBand(0.29, 0.40, evilGrass, evilDirt);
    // Forest (center spawn)
    drawBiomeBand(0.40, 0.62, '#22c55e', '#78502e');
    // Desert
    drawBiomeBand(0.62, 0.74, '#eab308', '#a16207');
    // Jungle (right)
    drawBiomeBand(0.74, 0.91, '#65a30d', '#5c4d2e');

    // Underground dirt/stone layer
    const ugGrad = ctx.createLinearGradient(0, undergroundY, 0, cavernY);
    ugGrad.addColorStop(0, '#5a3f28');
    ugGrad.addColorStop(1, '#474c54');
    ctx.fillStyle = ugGrad;
    ctx.fillRect(0, undergroundY, width, cavernY - undergroundY);

    // Cavern layer
    const cavGrad = ctx.createLinearGradient(0, cavernY, 0, hellY);
    cavGrad.addColorStop(0, '#373e48');
    cavGrad.addColorStop(1, '#1e2229');
    ctx.fillStyle = cavGrad;
    ctx.fillRect(0, cavernY, width, hellY - cavernY);

    // Subtle glowing mushroom pocket in cavern
    ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.fillRect(width * 0.64, cavernY + 26, 62, 16);
    ctx.fillStyle = 'rgba(34, 211, 238, 0.75)';
    ctx.fillRect(width * 0.66, cavernY + 23, 6, 4);
    ctx.fillRect(width * 0.68, cavernY + 24, 5, 3);

    // Jungle underground tint
    ctx.fillStyle = 'rgba(101, 163, 13, 0.28)';
    ctx.fillRect(width * 0.74, undergroundY, width * 0.17, hellY - undergroundY);

    // Underworld / Hell layer
    const hellGrad = ctx.createLinearGradient(0, hellY, 0, height);
    hellGrad.addColorStop(0, '#2a1215');
    hellGrad.addColorStop(0.65, '#4c1414');
    hellGrad.addColorStop(1, '#b45309');
    ctx.fillStyle = hellGrad;
    ctx.fillRect(0, hellY, width, height - hellY);

    // Lava pool accents
    ctx.fillStyle = '#f97316';
    for (let x = 20; x < width - 20; x += 110) {
      ctx.fillRect(x, height - 10, 56, 6);
    }

    // Subtle coordinate grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 8; i++) {
      const gx = (width / 8) * i;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
      ctx.stroke();
    }
    [surfaceY, undergroundY, cavernY, hellY].forEach((ly) => {
      ctx.beginPath();
      ctx.moveTo(0, ly);
      ctx.lineTo(width, ly);
      ctx.stroke();
    });

    // Spawn crosshair
    const spawn = toCanvas(world.maxTilesX / 2, world.maxTilesY * 0.27);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(spawn.cx - 6, spawn.cy);
    ctx.lineTo(spawn.cx + 6, spawn.cy);
    ctx.moveTo(spawn.cx, spawn.cy - 6);
    ctx.lineTo(spawn.cx, spawn.cy + 6);
    ctx.stroke();

    // Regions
    for (const r of regions) {
      const p1 = toCanvas(r.x1, r.y1);
      const p2 = toCanvas(r.x2, r.y2);
      const rw = Math.max(8, Math.abs(p2.cx - p1.cx));
      const rh = Math.max(8, Math.abs(p2.cy - p1.cy));
      const rx = Math.min(p1.cx, p2.cx);
      const ry = Math.min(p1.cy, p2.cy);
      ctx.fillStyle = r.disableBuild ? 'rgba(52, 211, 153, 0.28)' : 'rgba(56, 189, 248, 0.25)';
      ctx.strokeStyle = r.disableBuild ? '#34d399' : '#38bdf8';
      ctx.lineWidth = 2;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillText(r.name, rx + 4, Math.max(12, ry - 4));
    }

    // Active region drag preview
    if (mode === 'draw-region' && dragStart && dragEnd) {
      const p1 = toCanvas(dragStart.x, dragStart.y);
      const p2 = toCanvas(dragEnd.x, dragEnd.y);
      const rx = Math.min(p1.cx, p2.cx);
      const ry = Math.min(p1.cy, p2.cy);
      const rw = Math.abs(p2.cx - p1.cx);
      const rh = Math.abs(p2.cy - p1.cy);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.28)';
      ctx.strokeStyle = '#fbbf24';
      ctx.setLineDash([5, 3]);
      ctx.lineWidth = 2;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.setLineDash([]);
    }

    // Warps
    for (const w of warps) {
      const pt = toCanvas(w.x, w.y);
      ctx.beginPath();
      ctx.arc(pt.cx, pt.cy, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = w.hidden ? '#c084fc' : '#fbbf24';
      ctx.fill();
      ctx.strokeStyle = '#0c1218';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#fef3c7';
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.fillText(w.name, pt.cx + 8, pt.cy + 3);
    }

    // Online players
    for (const p of players) {
      const pt = toCanvas(p.tileX || world.maxTilesX / 2, p.tileY || world.maxTilesY * 0.27);
      ctx.beginPath();
      ctx.arc(pt.cx, pt.cy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#38bdf8';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Biome labels strip
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.font = '600 10px "Plus Jakarta Sans", sans-serif';
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 3;
    ctx.fillText('Dungeon', width * 0.10, surfaceY - 14);
    ctx.fillText('Snow', width * 0.21, surfaceY - 14);
    ctx.fillText(evil === 'crimson' ? 'Crimson' : 'Corruption', width * 0.31, surfaceY - 14);
    ctx.fillText('Forest (Spawn)', width * 0.455, surfaceY - 14);
    ctx.fillText('Desert', width * 0.65, surfaceY - 14);
    ctx.fillText('Jungle', width * 0.80, surfaceY - 14);
    ctx.fillText('UNDERWORLD', 10, height - 18);
    ctx.restore();
  }, [world, evil, regions, warps, players, dragStart, dragEnd, mode]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const t = toTile(e);
    setCursorTile(t);
    if (mode === 'draw-region' && dragStart) {
      setDragEnd(t);
    }
    const nearWarp = warps.find((w) => Math.abs(w.x - t.x) < world.maxTilesX * 0.015 && Math.abs(w.y - t.y) < world.maxTilesY * 0.04);
    if (nearWarp) {
      setHoveredLabel(`Warp: ${nearWarp.name} (${nearWarp.x}, ${nearWarp.y})`);
      return;
    }
    const insideRegion = regions.find((r) => t.x >= r.x1 && t.x <= r.x2 && t.y >= r.y1 && t.y <= r.y2);
    if (insideRegion) {
      setHoveredLabel(`Region: ${insideRegion.name} (${insideRegion.disableBuild ? 'Protected' : 'Open'})`);
      return;
    }
    setHoveredLabel(null);
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const t = toTile(e);
    if (mode === 'draw-region') {
      setDragStart(t);
      setDragEnd(t);
    } else if (mode === 'place-warp') {
      onSelectWarpPoint(t);
    } else {
      const hitWarp = warps.find((w) => Math.abs(w.x - t.x) < world.maxTilesX * 0.018 && Math.abs(w.y - t.y) < world.maxTilesY * 0.045);
      if (hitWarp && onClickWarp) {
        onClickWarp(hitWarp);
        return;
      }
      const hitRegion = regions.find((r) => t.x >= r.x1 && t.x <= r.x2 && t.y >= r.y1 && t.y <= r.y2);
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
      setDragStart(null);
      setDragEnd(null);
    }
  };

  return (
    <section className="rounded-xl border border-[#d5cebd] dark:border-[#253344] bg-[#fffdf8] dark:bg-[#131c26] overflow-hidden terraria-panel">
      <div className="px-4 py-3 border-b border-[#d5cebd] dark:border-[#253344] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#1c241d] dark:text-[#e6edf3]">
            Interactive world map
          </h2>
          <p className="text-xs text-[#586153] dark:text-[#8ea0b5] tabular-nums">
            {world.name} ({world.maxTilesX} × {world.maxTilesY} tiles)
            {cursorTile ? ` · Cursor (${cursorTile.x}, ${cursorTile.y}) · ${getLayerName(cursorTile.y)}` : ''}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#ebe6da] dark:bg-[#0c1218] border border-[#d5cebd] dark:border-[#253344]">
          {[
            { id: 'inspect', label: 'Inspect', icon: MousePointer2 },
            { id: 'draw-region', label: 'Draw Region', icon: Shield },
            { id: 'place-warp', label: 'Place Warp', icon: MapPin },
          ].map((tool) => {
            const Icon = tool.icon;
            const active = mode === tool.id;
            return (
              <button
                key={tool.id}
                onClick={() => onModeChange(tool.id as any)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-emerald-700 text-white dark:bg-emerald-600'
                    : 'text-[#586153] dark:text-[#8ea0b5] hover:text-[#1c241d] dark:hover:text-[#e6edf3]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tool.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="relative bg-[#0c1218]">
        <canvas
          ref={canvasRef}
          width={width}
          height={height}
          onMouseMove={handleMouseMove}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          onMouseLeave={() => {
            setCursorTile(null);
            setHoveredLabel(null);
            setDragStart(null);
            setDragEnd(null);
          }}
          className={`w-full h-auto block ${
            mode === 'draw-region' ? 'cursor-crosshair' : mode === 'place-warp' ? 'cursor-cell' : 'cursor-pointer'
          }`}
        />
        {hoveredLabel && (
          <div className="absolute top-3 left-3 px-2.5 py-1 text-xs font-mono rounded-md bg-black/75 text-amber-200 border border-amber-400/40 pointer-events-none">
            {hoveredLabel}
          </div>
        )}
      </div>

      <div className="px-4 py-2.5 border-t border-[#d5cebd] dark:border-[#253344] flex flex-wrap items-center gap-4 text-[11px] text-[#586153] dark:text-[#8ea0b5]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-emerald-400/70 border border-emerald-400" /> Protected region
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-sky-400/60 border border-sky-400" /> Open region
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-400" /> Public warp
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-purple-400" /> Hidden warp
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-sky-400 border border-white" /> Online player
        </span>
        <span className="ml-auto text-[#586153] dark:text-[#8ea0b5]">
          {mode === 'draw-region'
            ? 'Drag anywhere on the map to capture region bounds.'
            : mode === 'place-warp'
            ? 'Click any tile on the map to prefill warp coordinates.'
            : 'Click any warp or region to inspect it.'}
        </span>
      </div>
    </section>
  );
}
