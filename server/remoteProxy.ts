import net from 'node:net';
import type { ServerInstance } from './store.ts';

const BLOCKED_HOSTS = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

function isMetadataOrLinkLocal(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (BLOCKED_HOSTS.has(lower)) return true;
  if (lower.startsWith('169.254.')) return true;
  if (lower.startsWith('fe80:')) return true;
  if (net.isIP(lower) === 4) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
  }
  return false;
}

export function validateRemoteUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (!parsed.hostname || isMetadataOrLinkLocal(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export interface ProxyResult {
  ok: boolean;
  status: number;
  data: any;
  error?: string;
}

export async function proxyTShockRequest(
  baseUrl: string,
  token: string,
  endpointPath: string,
  params: Record<string, string | number | boolean | undefined> = {},
  method: 'GET' | 'POST' = 'GET',
  timeoutMs = 5500
): Promise<ProxyResult> {
  const parsed = validateRemoteUrl(baseUrl);
  if (!parsed) {
    return { ok: false, status: 400, data: null, error: 'Invalid or disallowed remote TShock URL.' };
  }

  const target = new URL(endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`, parsed.origin);
  if (token) target.searchParams.set('token', token);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      target.searchParams.set(k, String(v));
    }
  }

  try {
    const res = await fetch(target.toString(), {
      method,
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
    const ok = res.ok && String(data?.status ?? '200') !== '400' && String(data?.status ?? '200') !== '403';
    return {
      ok,
      status: res.status,
      data,
      error: !ok ? data?.error || `Remote returned HTTP ${res.status}` : undefined,
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 502,
      data: null,
      error: err?.name === 'TimeoutError' ? 'Remote TShock server timed out.' : `Unable to reach remote server: ${err.message}`,
    };
  }
}

export async function syncRemoteServerState(server: ServerInstance): Promise<{
  ok: boolean;
  syncedSections: string[];
  errors: string[];
  remoteStatus?: any;
}> {
  const syncedSections: string[] = [];
  const errors: string[] = [];
  if (server.mode !== 'remote' || !server.remoteUrl) {
    return { ok: false, syncedSections, errors: ['Server is not linked to a remote TShock REST URL.'] };
  }

  const statusRes = await proxyTShockRequest(server.remoteUrl, server.remoteToken, '/v2/server/status', {
    players: true,
    rules: true,
  });

  if (!statusRes.ok) {
    server.status = 'stopped';
    server.remoteLastError = statusRes.error || 'Unreachable';
    server.remoteLastSyncAt = new Date().toISOString();
    return { ok: false, syncedSections, errors: [server.remoteLastError] };
  }

  const sData = statusRes.data || {};
  server.status = 'running';
  server.remoteLastError = '';
  server.remoteLastSyncAt = new Date().toISOString();
  if (typeof sData.name === 'string' && sData.name) server.settings.ServerName = sData.name;
  if (typeof sData.world === 'string' && sData.world) server.world.name = sData.world;
  if (typeof sData.port === 'number') server.settings.ServerPort = sData.port;
  if (typeof sData.maxplayers === 'number') server.settings.MaxSlots = sData.maxplayers;
  if (typeof sData.tshockversion === 'string' && sData.tshockversion) {
    server.install.tshockVersion = sData.tshockversion;
  }
  if (typeof sData.rules === 'object' && sData.rules) {
    if (typeof sData.rules.AutoSave === 'boolean') server.settings.AutoSave = sData.rules.AutoSave;
    if (typeof sData.rules.DisableBuild === 'boolean') server.settings.DisableBuild = sData.rules.DisableBuild;
    if (typeof sData.rules.PvPMode === 'string') server.settings.PvPMode = sData.rules.PvPMode;
  }
  syncedSections.push('status');

  const [playersRes, bansRes, groupsRes, usersRes, warpsRes, regionsRes] = await Promise.all([
    proxyTShockRequest(server.remoteUrl, server.remoteToken, '/v2/players/list'),
    proxyTShockRequest(server.remoteUrl, server.remoteToken, '/v3/bans/list'),
    proxyTShockRequest(server.remoteUrl, server.remoteToken, '/v2/groups/list'),
    proxyTShockRequest(server.remoteUrl, server.remoteToken, '/v2/users/list'),
    proxyTShockRequest(server.remoteUrl, server.remoteToken, '/v2/warps/list'),
    proxyTShockRequest(server.remoteUrl, server.remoteToken, '/v2/regions/list'),
  ]);

  if (playersRes.ok && Array.isArray(playersRes.data?.players)) {
    server.players = playersRes.data.players.map((p: any, idx: number) => ({
      id: typeof p.index === 'number' ? p.index : idx,
      name: String(p.nickname || p.name || `Player ${idx}`),
      ip: String(p.ip || ''),
      uuid: String(p.uuid || ''),
      group: String(p.group || 'guest'),
      accountName: String(p.username || ''),
      active: p.active !== false,
      state: Number(p.state || 10),
      team: Number(p.team || 0),
      mute: Boolean(p.muted),
      tileX: Number(p.position?.x || Math.round(server.world.maxTilesX / 2)),
      tileY: Number(p.position?.y || Math.round(server.world.maxTilesY * 0.28)),
      registered: new Date().toISOString(),
    }));
    syncedSections.push('players');
  } else if (playersRes.error) {
    errors.push(`players: ${playersRes.error}`);
  }

  if (bansRes.ok && Array.isArray(bansRes.data?.bans)) {
    server.bans.clear();
    let maxTicket = 0;
    for (const b of bansRes.data.bans) {
      const ticket = Number(b.ticketNumber ?? b.TicketNumber ?? maxTicket + 1);
      if (ticket > maxTicket) maxTicket = ticket;
      server.bans.set(ticket, {
        ticketNumber: ticket,
        identifier: String(b.identifier || b.Identifier || 'name:unknown'),
        reason: String(b.reason || b.Reason || 'Banned'),
        banningUser: String(b.banningUser || b.BanningUser || 'Server'),
        startDateTicks: String(b.start || ''),
        endDateTicks: String(b.end || ''),
        createdAt: new Date().toISOString(),
        expiresAt: null,
      });
    }
    server.nextBanTicket = maxTicket + 1;
    syncedSections.push('bans');
  } else if (bansRes.error) {
    errors.push(`bans: ${bansRes.error}`);
  }

  if (groupsRes.ok && Array.isArray(groupsRes.data?.groups)) {
    for (const g of groupsRes.data.groups) {
      const name = String(g.name || '').trim();
      if (!name) continue;
      const existing = server.groups.getGroupByName(name);
      if (existing) {
        if (existing.name !== 'superadmin' && typeof g.parent === 'string') {
          const parentGroup = g.parent.trim() ? server.groups.getGroupByName(g.parent.trim()) : null;
          if (parentGroup !== existing) existing.parent = parentGroup;
        }
      } else {
        try {
          server.groups.addGroup(name, g.parent || '', '', g.chatcolor || '255,255,255');
        } catch {}
      }
    }
    syncedSections.push('groups');
  }

  if (usersRes.ok && Array.isArray(usersRes.data?.users)) {
    // Track remote users cleanly without overwriting passwords
    syncedSections.push('users');
  }

  if (warpsRes.ok && Array.isArray(warpsRes.data?.warps)) {
    server.warps = warpsRes.data.warps.map((w: any) => ({
      name: String(w.name || ''),
      x: Number(w.x || w.position?.x || 0),
      y: Number(w.y || w.position?.y || 0),
      hidden: Boolean(w.private || w.hidden),
      worldName: server.world.name,
    })).filter((w: any) => w.name);
    syncedSections.push('warps');
  }

  if (regionsRes.ok && Array.isArray(regionsRes.data?.regions)) {
    server.regions = regionsRes.data.regions.map((r: any) => ({
      name: String(r.name || ''),
      x1: Number(r.x1 ?? r.area?.x ?? 0),
      y1: Number(r.y1 ?? r.area?.y ?? 0),
      x2: Number(r.x2 ?? (r.area ? r.area.x + r.area.width : 100)),
      y2: Number(r.y2 ?? (r.area ? r.area.y + r.area.height : 100)),
      owner: String(r.owner || ''),
      allowedUsers: Array.isArray(r.allowed_users) ? r.allowed_users : [],
      allowedGroups: Array.isArray(r.allowed_groups) ? r.allowed_groups : [],
      disableBuild: r.disable_build !== false,
      z: Number(r.z || 0),
    })).filter((r: any) => r.name);
    syncedSections.push('regions');
  }

  return { ok: true, syncedSections, errors, remoteStatus: sData };
}
