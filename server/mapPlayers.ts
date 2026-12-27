import type { PlayerEntry } from './store.ts';

function coordinates(player: any) {
  const pos = player.position;
  const parts = typeof pos === 'string' ? pos.split(',') : [pos?.x ?? pos?.X ?? player.tileX, pos?.y ?? pos?.Y ?? player.tileY];
  const [tileX, tileY] = parts.map((v: unknown) => Math.round(Number(v)));
  return Number.isFinite(tileX) && Number.isFinite(tileY) && tileX > 0 && tileY > 0
    ? { tileX, tileY, hasCoords: true }
    : { tileX: 0, tileY: 0, hasCoords: false };
}

export async function mapPlayers(list: any[], read: (name: string) => Promise<any>): Promise<PlayerEntry[]> {
  const out: PlayerEntry[] = [];
  let cursor = 0;
  // Keep per-player lookups bounded when the list omits position.
  async function worker() {
    while (cursor < list.length) {
      const idx = cursor++;
      const p = list[idx];
      const name = String(p.nickname || p.name || '');
      let detail = p;
      if (name && p.active !== false && !coordinates(p).hasCoords) {
        const data = await read(name).catch(() => null);
        if (data && (!data.nickname || data.nickname === name)) detail = { ...p, ...data };
      }
      out[idx] = {
        id: typeof p.index === 'number' ? p.index : idx,
        name, ip: String(p.ip || ''), uuid: String(p.uuid || ''),
        group: String(p.group || 'guest'), accountName: String(p.username || ''),
        active: p.active !== false, state: Number(p.state || 10),
        team: Number(p.team || 0), mute: Boolean(p.muted),
        ...coordinates(detail), registered: new Date().toISOString(),
        dead: Boolean(detail.dead), hp: detail.health, maxHp: detail.maxhealth,
        mp: detail.mana, maxMp: detail.maxmana,
      };
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker));
  return out;
}
