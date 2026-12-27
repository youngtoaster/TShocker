import type { getSceneTiles } from '../../server/worldParser';

export type Scene = ReturnType<typeof getSceneTiles>;
const air = 65535;
const wood = new Set([5, 323, 634]);
const plants = new Set([3, 24, 61, 71, 73, 74, 82, 83, 84, 110, 113, 201]);
const grass = new Set([2, 23, 60, 70, 109, 199, 633]);
const ore = new Set([6, 7, 8, 9, 22, 37, 58, 63, 64, 65, 66, 67, 68, 107, 108, 111, 166, 167, 168, 169, 204, 211, 221, 222, 223]);
const liquid = ['', '#237cf5', '#ff5423', '#fca81f', '#c094ff'];

// Original material patterns seeded by world position, independent of the camera.
export function paintScene(canvas: HTMLCanvasElement, scene: Scene, ox: number, oy: number,
  surface: number, rock: number, rows: number, sky: 'day' | 'night' | 'blood', density: number) {
  const { side, pad, colors, backgrounds } = scene;
  const stride = side + 2 * pad;
  const bytes = Uint8Array.from(atob(scene.data), c => c.charCodeAt(0));
  const word = (k: number) => bytes[k] | (bytes[k + 1] << 8);
  canvas.width = canvas.height = side * density;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.scale(density / 16, density / 16);
  const box = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  const light = '#ffffff32', dark = '#120c2355';
  const treeTops: number[][] = [], lights: number[][] = [];
  const skyColors = { day: ['#1952ae','#97d9ff'], night: ['#050b26','#394578'], blood: ['#210d26','#99323a'] };
  const gradient = ctx.createLinearGradient(0, -oy * 16, 0, (surface - oy) * 16);
  gradient.addColorStop(0, skyColors[sky][0]);
  gradient.addColorStop(1, skyColors[sky][1]);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, side * 16, side * 16);
  // Layered silhouettes behind open sky. Anchor the skyline to world
  // coordinates to keep it continuous between adjacent scene canvases.
  for (let u = 0; u < side * 16; u += 4) {
    const wx = ox + u / 16;
    const horizon = (surface - oy) * 16;
    const ridge = Math.floor(4 * (15 + 5 * Math.sin(wx / 13) + 2 * Math.cos(wx / 8) +
      Math.sin(wx / 3) + .3 * Math.sin(wx * 2))) * 4;
    box(u, horizon - ridge, 4, ridge, sky === 'day' ? '#6aaade' : '#283353');
    const slope = 4 * Math.floor(37 + 11 * Math.cos(wx / 19) + 6 * Math.sin(wx / 6));
    box(u, horizon - slope, 4, slope, sky === 'day' ? '#569abd' : '#212945');
    const px = Math.floor(wx / 2);
    const pine = (px * 31 % 11) * 3 + 10 - Math.floor(Math.abs(wx % 2 - 1) * 8) * 4;
    const forest = Math.max(0, slope - 44 + pine);
    box(u, horizon - forest, 4, forest, sky === 'day' ? '#42859b' : '#19233b');
  }
  for (let j = -pad + 1; j < side + pad - 1; j++) {
    const ty = oy + j, y = 16 * j;
    if (ty >= surface) box(0, y, side * 16, 16, ty > rows * .86 ? '#35171e' : ty >= rock ? '#202131' : '#3b2b2e');
    for (let i = -pad + 1; i < side + pad - 1; i++) {
      const tx = ox + i, x = 16 * i;
      const k = ((j + pad) * stride + i + pad) * 7;
      const t = word(k), w = word(k + 2), above = word(k - stride * 7);
      const fluid = bytes[k + 4], shape = bytes[k + 6];
      let seed = (Math.imul(tx, 31337) ^ Math.imul(ty, 73129)) >>> 0;
      const rand = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
      if (wood.has(t) && !wood.has(above) && wood.has(word(k + stride * 7))) treeTops.push([x, y, seed]);
      if (t === 4 || fluid === 2 && !bytes[k + 4 - stride * 7] && tx % 4 === 0) lights.push([x,y]);
      if (i < 0 || j < 0 || i >= side || j >= side) continue;
      if (w) {
        box(x, y, 16, 16, backgrounds[w]);
        box(x, y, 16, 16, '#140c2266');
        box(x, y, 16, 2, dark);
        box(x + (ty & 1) * 8, y, 2, 16, dark);
        box(x + 2, y + 2, 12, 2, '#ffffff12');
      } else if (t === air && sky !== 'day' && ty < surface && rand(35) === 1) {
        box(x + rand(15), y + rand(15), 2, 2, '#ffffffbb');
      }
      if (fluid) {
        const h = Math.ceil(bytes[k + 5] * 16 / 255);
        box(x, y + 16 - h, 16, h, liquid[fluid] + 'd9');
        if (!bytes[k + 4 - stride * 7]) box(x, y + 16 - h, 16, 2, '#ffffff8c');
        box(x + rand(10), y + 16 - h + rand(h), 5, 1, light);
      }
      if (t === air) continue;
      const color = colors[t];
      if (wood.has(t)) {
        box(x + 1, y, 14, 16, '#46243a');
        box(x + 3, y, 10, 16, '#915233');
        box(x + 3, y, 3, 16, '#ba7943');
        if (ty % 4 === 0 && wood.has(above)) {
          box(x + 1, y + 3, 12, 3, '#6b392d');
          box(x + 4, y + 4, 4, 2, '#e39d5c');
        }
        box(x + 5 + rand(5), y + rand(6), 2, 9, '#603232');
      } else if (plants.has(t) || t === 62) {
        const base = t === 62 ? 0 : 4 + rand(6);
        box(x + 7, y + base, 2, 16 - base, '#388642');
        box(x + 3, y + base + 2, 5, 3, color);
        box(x + 9, y + base, 5, 3, color);
        if (t !== 62 && rand(4) === 0) box(x + 6, y + base - 3, 5, 4, '#ffbf63');
      } else if (t === 4) {
        box(x + 6, y + 5, 4, 11, '#935632');
        box(x + 5, y + 1, 6, 7, '#ffab20');
        box(x + 7, y, 3, 6, '#fff9b0');
      } else if (t === 19 || t === 314) {
        box(x, y, 16, 6, color);
        box(x, y, 16, 2, light);
        box(x + 2, y + 6, 4, 3, dark);
      } else if (t === 21 || t === 467) {
        const right = word(k - 7) === t, bottom = above === t;
        box(x, y, 16, 16, '#783923');
        box(x + (right ? 11 : 0), y, 5, 16, color);
        box(x, y + (bottom ? 12 : 0), 16, 4, color);
        box(x, y + (bottom ? 0 : 12), 16, 4, '#411e26');
        box(x + (right ? 0 : 11), y + (bottom ? 0 : 10), 5, 6, '#ffdb71');
      } else {
        if (shape) {
          ctx.save();
          ctx.beginPath();
          if (shape === 1) ctx.rect(x, y + 8, 16, 8);
          else {
            const right = shape === 3 || shape === 5, up = shape >= 4;
            ctx.moveTo(x + (right ? 16 : 0), y + (up ? 16 : 0));
            ctx.lineTo(x, y + (up ? 0 : 16));
            ctx.lineTo(x + 16, y + (up ? 0 : 16));
          }
          ctx.clip();
        }
        box(x, y, 16, 16, grass.has(t) ? '#945f42' : ore.has(t) ? '#555361' : color);
        for (let n = 0; n < 5; n++) {
          const u = x + rand(12), v = y + rand(12);
          const speck = 2 + rand(3);
          box(u, v, speck, speck, n % 2 ? '#150d2636' : '#ffffff19');
          if (ore.has(t)) {
            box(u, v, 4, 3, color);
            box(u, v, 2, 1, '#ffffffa0');
          }
        }
        if (t === 1 || t === 0) {
          if (rand(5) === 0) {
            const px = x+rand(8), py = y+rand(10);
            box(px, py, 6, 4, '#150d262b');
            box(px+2, py+4, 5, 2, '#ffffff1e');
          }
          if (above !== t && !grass.has(above)) box(x, y, 16, 4, '#1e0f2240');
        }
        if (grass.has(t)) {
          box(x, y, 16, 10, '#4f5831');
          box(x, y, 16, 6, t === 2 ? '#65c83b' : color);
          box(x, y, 16, 2, '#e1ff705e');
          for (let n = 0; n < 4; n++) box(x + 4 * n, y + 4, 4, rand(7), t === 2 ? '#47a83b' : color);
        }
        if (t === 30 || (t >= 38 && t <= 47) || t === 226) {
          box(x, y + 7, 16, 2, dark);
          box(x + 7, y + 8, 2, 8, dark);
          box(x, y, 2, 8, dark);
          box(x, y + 15, 16, 1, dark);
        }
        if (above !== t) box(x, y, 16, 2, light);
        if (word(k + stride * 7) !== t) box(x, y + 13, 16, 3, dark);
        if (word(k - 7) !== t) box(x, y, 2, 16, dark);
        if (shape) ctx.restore();
      }
    }
  }
  for (const [x,y,seed] of treeTops) {
    for (let j = -8; j <= 5; j++) {
      for (let i = -8; i <= 8; i++) {
        const n = ((i * 73 ^ j * 101 ^ seed) >>> 0) % 17;
        const r = i*i + (j+1)*(j+1) * 1.3;
        if (r > 37 + n + ((seed + i * 7) % 13)) continue;
        const shade = Math.min(3, Math.max(0, Math.floor((j + 5 + n % 9 + Math.sin(i * 1.5) * 3) / 4)));
        box(x + 6 + i * 6, y + j * 6, 6, 6, ['#9dd84f','#58af49','#287a42','#1d4a38'][shade]);
        if (n % 3 === 0) box(x + 6 + i * 6, y + j * 6, 4, 2, '#e9ff7e5e');
      }
    }
  }
  for (const [x,y] of lights) {
    const glow = ctx.createRadialGradient(x+8, y+6, 0, x+8, y+6, 69);
    glow.addColorStop(0, '#ffcd5577');
    glow.addColorStop(1, '#ff891000');
    ctx.fillStyle = glow;
    ctx.fillRect(x-64, y-64, 144, 144);
  }
}
