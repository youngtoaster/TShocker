export type Point = { x: number; y: number };
export type Camera = Point & { zoom: number };
export const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export function mapCamera(width: number, height: number, cols: number, rows: number, camera: Camera) {
  const fit = Math.min(width / cols, height / rows);
  const maxZoom = Math.max(16, 24 / fit);
  const scale = fit * clamp(camera.zoom, 1, maxZoom);
  function offset(center: number, size: number, count: number) {
    if (count * scale <= size) return (size - count * scale) / 2;
    return Math.max(size - count * scale, Math.min(0, size / 2 - center * scale));
  }
  const left = offset(camera.x, width, cols);
  const top = offset(camera.y, height, rows);
  const project = (p: Point) => ({ x: left + (p.x + .5) * scale, y: top + (p.y + .5) * scale });
  const unproject = (p: Point) => ({ x: (p.x - left) / scale, y: (p.y - top) / scale });
  const center = unproject({ x: width / 2, y: height / 2 });
  function tile(p: Point, clip = false) {
    const { x, y } = unproject(p);
    if (!clip && (x < 0 || y < 0 || x >= cols || y >= rows)) return null;
    return { x: clamp(Math.floor(x), 0, cols - 1), y: clamp(Math.floor(y), 0, rows - 1) };
  }
  function zoomAt(factor: number, anchor = { x: width / 2, y: height / 2 }, next = anchor): Camera {
    const zoom = clamp(camera.zoom * factor, 1, maxZoom);
    const target = unproject(anchor);
    return { zoom, x: target.x + (width / 2 - next.x) / (fit * zoom),
      y: target.y + (height / 2 - next.y) / (fit * zoom) };
  }
  const start = tile({ x: 0, y: 0 }, true)!;
  const end = tile({ x: width, y: height }, true)!;
  return { left, top, fit, scale, maxZoom, project, center, tile, zoomAt, start, end };
}

export function detailChunks(start: Point, end: Point, cols: number, rows: number, side = 512) {
  const chunks: Array<Point & { w: number; h: number }> = [];
  for (let x = Math.floor(start.x / side) * side; x <= end.x; x += side) {
    for (let y = Math.floor(start.y / side) * side; y <= end.y; y += side) {
      chunks.push({ x, y, w: Math.min(cols - x, side), h: Math.min(rows - y, side) });
    }
  }
  return chunks;
}
