import React, { useEffect, useRef, useState } from 'react';
import { detailChunks, type mapCamera } from '../lib/mapCamera';
import { apiFetch } from '../lib/api';
import { paintScene, type Scene } from '../lib/mapScene';
import { useMapImage } from '../lib/useMapImage';

type Sky = 'day' | 'night' | 'blood';
type Landscape = { surface: number; rock: number; rows: number; sky: Sky };
function SceneChunk({ url, x, y, surface, rock, rows, sky, density }: Landscape & {
  url: string; x: number; y: number; density: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scene, setScene] = useState<Scene | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      apiFetch<Scene>(url, { signal: controller.signal }).then(setScene).catch(() => {});
    }, 80);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [url]);
  useEffect(() => {
    if (scene && canvas.current) paintScene(canvas.current, scene, x, y, surface, rock, rows, sky, density);
  }, [scene, x, y, surface, rock, rows, sky, density]);
  return scene ? <canvas ref={canvas} style={{ left: x, top: y, width: scene.side, height: scene.side }} /> : null;
}

function Detail({ url, style }: { url: string; style: React.CSSProperties }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 95);
    return () => window.clearTimeout(timer);
  }, []);
  const { src } = useMapImage(ready ? url : '');
  return src ? <img alt="" src={src} style={style} /> : null;
}

export default function MapTerrain({ base, root, query, cols, rows, view, surface, rock, sky, textured }: Landscape & {
  base: string; root: string; query: string; cols: number; view: ReturnType<typeof mapCamera>; textured: boolean;
}) {
  const { left, top, start, end, scale } = view;
  const chunks = scale >= .65 ? detailChunks(start, end, cols, rows) : [];
  const scenes = textured && scale >= 4 ? detailChunks(start, end, cols, rows, 96) : [];
  return <div className="atlas-terrain" style={{ width: cols, height: rows,
    transform: `translate(${left}px, ${top}px) scale(${scale})`,
    imageRendering: scale >= 1 ? 'pixelated' : 'auto' }}>
    <img alt="Saved world terrain" src={base} width={cols} height={rows} />
    {chunks.length <= 28 && chunks.map(({ x, y, w, h }) =>
      <Detail key={query + '/' + x + '/' + y}
        url={`${root}/map-region?${query}&x=${x}&y=${y}&w=${w}&h=${h}&outW=${w}&outH=${h}`}
        style={{ left: x, top: y, width: w, height: h }} />
    )}
    {scenes.length <= 72 && scenes.map(({x,y}) =>
      <SceneChunk key={query + '/scene/' + x + '/' + y} x={x} y={y}
        url={`${root}/scene?${query}&x=${x}&y=${y}`} surface={surface} rock={rock} rows={rows} sky={sky}
        density={scale >= 10 && scenes.length <= 12 ? 16 : 8} />
    )}
  </div>;
}
