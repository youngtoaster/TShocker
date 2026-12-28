import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { downloadFileWithProgress, extractZipWithProgress, jobManager } from './jobs.ts';
import { getModpacksDir, getServerDir, getSteamCmdDir, getUpdatesDir } from './paths.ts';
import type { ServerInstance } from './store.ts';

const TMODLOADER_APP_ID = '1281930';

export interface OnlineModpack {
  id: string;
  title: string;
  summary: string;
  description: string;
  previewUrl: string;
  creatorId: string;
  tags: string[];
  views: number;
  favorited: number;
  modCount: number;
  timeUpdated: string;
  sourceUrl: string;
  source: 'steam-workshop';
  curated?: boolean;
}

export interface ModpackModItem {
  id: string;
  title: string;
  description: string;
  previewUrl: string;
  fileSize: number;
  timeUpdated: string;
  tags: string[];
  favorited: number;
  subscriptions: number;
}

export interface InstalledModpackRecord {
  id: string;
  title: string;
  previewUrl: string;
  sourceUrl: string;
  installedAt: string;
  updatedAt: string;
  remoteTimeUpdated: string;
  modCount: number;
  installedModFiles: string[];
  missingMods: string[];
  mods: Array<{ id: string; title: string; timeUpdated: string; fileSize: number }>;
  active: boolean;
  updateAvailable?: boolean;
  latestTimeUpdated?: string;
  latestModCount?: number;
}

// Well-known, high-favorite real tModLoader Steam Workshop modpacks used as fallback/featured seeds
const CURATED_COLLECTION_IDS = [
  '3456508757', // Infernal Eclipse of Ragnarok
  '3434363746', // VAETHYR MP 100+ MOD PACK
  '3385966443',
  '3652076867',
  '2901686823',
];

function stripBBCode(text: string): string {
  return String(text || '')
    .replace(/\[\/?(?:h1|h2|h3|b|i|u|strike|spoiler|noparse|code|quote|list|table|tr|th|td|hr|\*)\]/gi, ' ')
    .replace(/\[url=([^\]]+)\](.*?)\[\/url\]/gi, '$2')
    .replace(/\[img\].*?\[\/img\]/gi, '')
    .replace(/\[[^\]]+\]/g, '')
    .replace(/\r?\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function unixToIso(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return new Date(0).toISOString();
  return new Date(sec * 1000).toISOString();
}

async function postSteamForm(url: string, params: Record<string, string | number>): Promise<any> {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) body.set(k, String(v));
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'TShocker-Desktop/7.0.0',
    },
    body: body.toString(),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`Steam API returned HTTP ${res.status}`);
  return res.json();
}

async function fetchPublishedFileDetails(ids: string[]): Promise<any[]> {
  if (ids.length === 0) return [];
  const results: any[] = [];
  // Batch in chunks of 40
  for (let i = 0; i < ids.length; i += 40) {
    const chunk = ids.slice(i, i + 40);
    const params: Record<string, string | number> = { itemcount: chunk.length };
    chunk.forEach((id, idx) => {
      params[`publishedfileids[${idx}]`] = id;
    });
    const data = await postSteamForm(
      'https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/',
      params
    );
    const list = data?.response?.publishedfiledetails;
    if (Array.isArray(list)) results.push(...list);
  }
  return results;
}

async function fetchCollectionChildren(collectionIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (collectionIds.length === 0) return map;
  const params: Record<string, string | number> = { collectioncount: collectionIds.length };
  collectionIds.forEach((id, idx) => {
    params[`publishedfileids[${idx}]`] = id;
  });
  const data = await postSteamForm(
    'https://api.steampowered.com/ISteamRemoteStorage/GetCollectionDetails/v1/',
    params
  );
  const details = data?.response?.collectiondetails;
  if (Array.isArray(details)) {
    for (const d of details) {
      const children = Array.isArray(d.children)
        ? d.children.map((c: any) => String(c.publishedfileid)).filter(Boolean)
        : [];
      map.set(String(d.publishedfileid), children);
    }
  }
  return map;
}

const catalogCache = new Map<string, { at: number; items: OnlineModpack[] }>();
const CATALOG_TTL_MS = 1000 * 60 * 8;

export const TML_SSC_MOD_ID = '2961902830'; // "SSC - Server Side Character" on Steam Workshop

export async function installSingleWorkshopModJob(
  server: ServerInstance,
  workshopId: string,
  title: string
): Promise<{ jobId: string }> {
  const job = jobManager.create('modpack-install', `Install mod: ${title}`, {
    modId: workshopId,
    serverId: server.id,
  });

  (async () => {
    try {
      const modsDir = path.join(getServerDir(server.id), 'Mods');
      fs.mkdirSync(modsDir, { recursive: true });
      const wsDirs = [
        ...findLocalSteamWorkshopModDirs(),
        path.join(getSteamCmdDir(), 'steamapps', 'workshop', 'content', TMODLOADER_APP_ID),
      ];

      let found: string | null = null;
      for (const ws of wsDirs) {
        const cand = findNewestTmodInDir(path.join(ws, workshopId));
        if (cand) {
          found = cand;
          break;
        }
      }

      if (!found) {
        const steamCmdExe = await ensureSteamCmd(job.log, job.update, job.signal);
        job.update({ phase: `Downloading ${title} via SteamCMD...`, percent: 35, currentItem: title });
        await runSteamCmdSilent(
          steamCmdExe,
          ['+login', 'anonymous', '+workshop_download_item', TMODLOADER_APP_ID, workshopId, '+quit'],
          (l) => {
            if (/downloading|success|error|failed/i.test(l)) job.log(`[SteamCMD] ${l}`);
          },
          job.signal
        );
        const steamCmdWs = path.join(getSteamCmdDir(), 'steamapps', 'workshop', 'content', TMODLOADER_APP_ID);
        found = findNewestTmodInDir(path.join(steamCmdWs, workshopId));
      }

      if (!found) {
        throw new Error(`Could not download Workshop mod #${workshopId} (${title}).`);
      }

      const fileName = path.basename(found);
      fs.copyFileSync(found, path.join(modsDir, fileName));
      const modName = fileName.replace(/\.tmod$/i, '');

      const enabledPath = path.join(modsDir, 'enabled.json');
      let enabled: string[] = [];
      try {
        if (fs.existsSync(enabledPath)) {
          const parsed = JSON.parse(fs.readFileSync(enabledPath, 'utf8'));
          if (Array.isArray(parsed)) enabled = parsed.map(String);
        }
      } catch {}
      if (!enabled.includes(modName)) enabled.push(modName);
      fs.writeFileSync(enabledPath, JSON.stringify(enabled, null, 2), 'utf8');

      server.ssc.Enabled = true;
      server.addLog('info', 'SSC', `Installed & enabled tModLoader SSC mod (${fileName}). Restart server to apply.`);
      job.done(`Installed & enabled ${title} (${fileName}).`, { fileName, modName });
    } catch (err) {
      job.fail(err);
    }
  })();

  return { jobId: job.id };
}

export function toggleInstalledTmlSscMod(serverId: string, enable: boolean): { found: boolean; modName: string | null } {
  const modsDir = path.join(getServerDir(serverId), 'Mods');
  fs.mkdirSync(modsDir, { recursive: true });
  let files: string[] = [];
  try { files = fs.readdirSync(modsDir).filter((f) => f.toLowerCase().endsWith('.tmod')); } catch {}
  const sscFile = files.find((f) => /^(ssc|serversidechar(acter)?|server_?side_?char)/i.test(f.replace(/\.tmod$/i, '')));
  if (!sscFile) return { found: false, modName: null };

  const modName = sscFile.replace(/\.tmod$/i, '');
  const enabledPath = path.join(modsDir, 'enabled.json');
  let enabled: string[] = [];
  try {
    if (fs.existsSync(enabledPath)) {
      const parsed = JSON.parse(fs.readFileSync(enabledPath, 'utf8'));
      if (Array.isArray(parsed)) enabled = parsed.map(String);
    }
  } catch {}
  if (enable) {
    if (!enabled.includes(modName)) enabled.push(modName);
  } else {
    enabled = enabled.filter((m) => m !== modName);
  }
  fs.writeFileSync(enabledPath, JSON.stringify(enabled, null, 2), 'utf8');
  return { found: true, modName };
}

export async function searchOnlineModpacks(opts: {
  query?: string;
  sort?: 'toprated' | 'trend' | 'mostrecent';
  page?: number;
  force?: boolean;
}): Promise<{ modpacks: OnlineModpack[]; total: number; page: number; sort: string; source: string }> {
  const query = (opts.query || '').trim();
  const sort = opts.sort || 'toprated';
  const page = Math.max(1, opts.page || 1);
  const cacheKey = `${sort}|${page}|${query.toLowerCase()}`;

  const cached = catalogCache.get(cacheKey);
  if (!opts.force && cached && Date.now() - cached.at < CATALOG_TTL_MS) {
    return { modpacks: cached.items, total: cached.items.length, page, sort, source: 'cache' };
  }

  let ids: string[] = [];
  const searchWord = query || (sort === 'toprated' ? 'modpack' : '');
  const browseUrl = `https://steamcommunity.com/workshop/browse/?appid=${TMODLOADER_APP_ID}&searchtext=${encodeURIComponent(
    searchWord
  )}&browsesort=${sort}&section=collections&actualsort=${sort}&p=${page}&numperpage=18`;

  try {
    const res = await fetch(browseUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(12000),
    });
    if (res.ok) {
      const html = await res.text();
      const matches = Array.from(html.matchAll(/sharedfiles\/filedetails\/\?id=(\d+)/g)).map((m) => m[1]);
      ids = Array.from(new Set(matches)).slice(0, 18);
    }
  } catch {}

  if (!query && page === 1) {
    ids = Array.from(new Set([...CURATED_COLLECTION_IDS, ...ids])).slice(0, 18);
  }
  if (ids.length === 0 && !query) {
    ids = [...CURATED_COLLECTION_IDS];
  }

  if (ids.length === 0) {
    return { modpacks: [], total: 0, page, sort, source: 'steam-workshop' };
  }

  const [details, childrenMap] = await Promise.all([
    fetchPublishedFileDetails(ids),
    fetchCollectionChildren(ids),
  ]);

  const modpacks: OnlineModpack[] = details
    .filter((d) => d && d.result === 1 && d.title)
    .map((d) => {
      const id = String(d.publishedfileid);
      const cleanDesc = stripBBCode(d.description || '');
      const childIds = childrenMap.get(id) || [];
      return {
        id,
        title: String(d.title),
        summary: cleanDesc.slice(0, 180) + (cleanDesc.length > 180 ? '...' : ''),
        description: cleanDesc,
        previewUrl: String(d.preview_url || ''),
        creatorId: String(d.creator || ''),
        tags: Array.isArray(d.tags) ? d.tags.map((t: any) => String(t.tag)).filter(Boolean) : [],
        views: Number(d.views || 0),
        favorited: Number(d.favorited || 0),
        modCount: childIds.length,
        timeUpdated: unixToIso(Number(d.time_updated || 0)),
        sourceUrl: `https://steamcommunity.com/sharedfiles/filedetails/?id=${id}`,
        source: 'steam-workshop',
        curated: CURATED_COLLECTION_IDS.includes(id),
      };
    });

  catalogCache.set(cacheKey, { at: Date.now(), items: modpacks });
  return { modpacks, total: modpacks.length, page, sort, source: 'steam-workshop' };
}

export async function getModpackDetails(collectionId: string): Promise<{
  modpack: OnlineModpack;
  mods: ModpackModItem[];
}> {
  const cleanId = extractWorkshopId(collectionId);
  if (!cleanId) throw new Error('Invalid Steam Workshop collection ID or URL.');

  const [metaList, childrenMap] = await Promise.all([
    fetchPublishedFileDetails([cleanId]),
    fetchCollectionChildren([cleanId]),
  ]);

  const meta = metaList[0];
  if (!meta || meta.result !== 1 || !meta.title) {
    throw new Error(`Steam Workshop modpack #${cleanId} was not found or is private.`);
  }

  const childIds = childrenMap.get(cleanId) || [];
  const childDetails = await fetchPublishedFileDetails(childIds);

  const mods: ModpackModItem[] = childDetails
    .filter((d) => d && d.result === 1 && d.title)
    .map((d) => ({
      id: String(d.publishedfileid),
      title: String(d.title),
      description: stripBBCode(d.description || '').slice(0, 260),
      previewUrl: String(d.preview_url || ''),
      fileSize: Number(d.file_size || 0),
      timeUpdated: unixToIso(Number(d.time_updated || 0)),
      tags: Array.isArray(d.tags) ? d.tags.map((t: any) => String(t.tag)).filter(Boolean) : [],
      favorited: Number(d.favorited || 0),
      subscriptions: Number(d.subscriptions || 0),
    }));

  const cleanDesc = stripBBCode(meta.description || '');
  return {
    modpack: {
      id: cleanId,
      title: String(meta.title),
      summary: cleanDesc.slice(0, 180) + (cleanDesc.length > 180 ? '...' : ''),
      description: cleanDesc,
      previewUrl: String(meta.preview_url || ''),
      creatorId: String(meta.creator || ''),
      tags: Array.isArray(meta.tags) ? meta.tags.map((t: any) => String(t.tag)).filter(Boolean) : [],
      views: Number(meta.views || 0),
      favorited: Number(meta.favorited || 0),
      modCount: mods.length || childIds.length,
      timeUpdated: unixToIso(Number(meta.time_updated || 0)),
      sourceUrl: `https://steamcommunity.com/sharedfiles/filedetails/?id=${cleanId}`,
      source: 'steam-workshop',
      curated: CURATED_COLLECTION_IDS.includes(cleanId),
    },
    mods,
  };
}

export function extractWorkshopId(input: string): string {
  const s = String(input || '').trim();
  if (/^\d{5,15}$/.test(s)) return s;
  const match = s.match(/[?&]id=(\d{5,15})/);
  return match ? match[1] : '';
}

function getManifestPath(serverId: string): string {
  return path.join(getModpacksDir(), `${serverId.replace(/[^a-zA-Z0-9_-]/g, '_')}-installed.json`);
}

export function readInstalledModpacks(serverId: string): InstalledModpackRecord[] {
  try {
    const file = getManifestPath(serverId);
    if (!fs.existsSync(file)) return [];
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export function writeInstalledModpacks(serverId: string, list: InstalledModpackRecord[]) {
  fs.mkdirSync(getModpacksDir(), { recursive: true });
  fs.writeFileSync(getManifestPath(serverId), JSON.stringify(list, null, 2), 'utf8');
}

export async function checkInstalledModpackUpdates(serverId: string): Promise<InstalledModpackRecord[]> {
  const list = readInstalledModpacks(serverId);
  if (list.length === 0) return list;

  const ids = list.map((p) => p.id);
  const [details, childrenMap] = await Promise.all([
    fetchPublishedFileDetails(ids),
    fetchCollectionChildren(ids),
  ]);

  const byId = new Map(details.map((d) => [String(d.publishedfileid), d]));
  const updated = list.map((rec) => {
    const remote = byId.get(rec.id);
    if (!remote || remote.result !== 1) return rec;
    const latestTime = unixToIso(Number(remote.time_updated || 0));
    const latestCount = (childrenMap.get(rec.id) || []).length;
    const newerTime = new Date(latestTime).getTime() > new Date(rec.remoteTimeUpdated).getTime() + 1000;
    const countChanged = latestCount > 0 && latestCount !== rec.modCount;
    return {
      ...rec,
      latestTimeUpdated: latestTime,
      latestModCount: latestCount || rec.modCount,
      updateAvailable: newerTime || countChanged,
    };
  });

  writeInstalledModpacks(serverId, updated);
  return updated;
}

export function findLocalSteamWorkshopModDirs(): string[] {
  const candidates = new Set<string>();
  const steamRoots = new Set<string>([
    'C:\\Program Files (x86)\\Steam',
    'C:\\Program Files\\Steam',
    'D:\\Steam',
    'D:\\SteamLibrary',
    'E:\\SteamLibrary',
  ]);

  // Parse libraryfolders.vdf if present to discover all Steam drives
  for (const root of Array.from(steamRoots)) {
    const vdf = path.join(root, 'steamapps', 'libraryfolders.vdf');
    if (fs.existsSync(vdf)) {
      try {
        const text = fs.readFileSync(vdf, 'utf8');
        for (const m of text.matchAll(/"path"\s+"([^"]+)"/g)) {
          steamRoots.add(m[1].replace(/\\\\/g, '\\'));
        }
      } catch {}
    }
  }

  for (const root of steamRoots) {
    const contentDir = path.join(root, 'steamapps', 'workshop', 'content', TMODLOADER_APP_ID);
    if (fs.existsSync(contentDir)) candidates.add(contentDir);
  }
  return Array.from(candidates);
}

function parseTmlVersionFolder(name: string): { year: number; month: number; rank: number } | null {
  const m = name.trim().match(/^(\d{4})\.(\d{1,2})(?:\.(\d+))?$/);
  if (!m) return null;
  const year = Number.parseInt(m[1], 10);
  const month = Number.parseInt(m[2], 10);
  // Prefer Terraria 1.4.4 stable releases (2023..2099), deprioritize 9999.0 sentinel & legacy 2022 (1.4.3)
  let rank = 1;
  if (year >= 2023 && year < 9000) rank = 3;
  else if (year >= 9000) rank = 2;
  else rank = 1;
  return { year, month, rank };
}

function findNewestTmodInDir(dir: string): string | null {
  if (!fs.existsSync(dir)) return null;

  // 1. Check immediate version subfolders (e.g. 2022.9, 2024.5, 2025.12, 2026.7)
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }

  const versioned: Array<{ file: string; rank: number; year: number; month: number; mtime: number }> = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const ver = parseTmlVersionFolder(e.name);
    if (!ver) continue;
    const sub = path.join(dir, e.name);
    let subEntries: fs.Dirent[] = [];
    try { subEntries = fs.readdirSync(sub, { withFileTypes: true }); } catch { continue; }
    for (const se of subEntries) {
      if (se.isFile() && se.name.toLowerCase().endsWith('.tmod')) {
        const full = path.join(sub, se.name);
        try {
          const stat = fs.statSync(full);
          versioned.push({ file: full, rank: ver.rank, year: ver.year, month: ver.month, mtime: stat.mtimeMs });
        } catch {}
      }
    }
  }

  if (versioned.length > 0) {
    // Highest rank (1.4.4 stable > 9999.0 > 1.4.3), then newest year, then newest month
    versioned.sort((a, b) => {
      if (b.rank !== a.rank) return b.rank - a.rank;
      if (b.year !== a.year) return b.year - a.year;
      if (b.month !== a.month) return b.month - a.month;
      return b.mtime - a.mtime;
    });
    return versioned[0].file;
  }

  // 2. Fallback: walk recursively by mtime
  let best: { file: string; mtime: number } | null = null;
  const walk = (cur: string, depth: number) => {
    if (depth > 3) return;
    let list: fs.Dirent[] = [];
    try { list = fs.readdirSync(cur, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (e.isFile() && e.name.toLowerCase().endsWith('.tmod')) {
        try {
          const stat = fs.statSync(full);
          if (!best || stat.mtimeMs > best.mtime) best = { file: full, mtime: stat.mtimeMs };
        } catch {}
      }
    }
  };
  walk(dir, 0);
  return best ? best.file : null;
}

export function repairServerModsFromCache(serverId: string): {
  replaced: number;
  kept: number;
  modsDir: string;
} {
  const serverDir = getServerDir(serverId);
  const modsDir = path.join(serverDir, 'Mods');
  fs.mkdirSync(modsDir, { recursive: true });
  const list = readInstalledModpacks(serverId);
  const wsDirs = [
    ...findLocalSteamWorkshopModDirs(),
    path.join(getSteamCmdDir(), 'steamapps', 'workshop', 'content', TMODLOADER_APP_ID),
  ];

  let replaced = 0;
  let kept = 0;
  const enabledNames = new Set<string>();

  for (const pack of list) {
    if (!pack.active) continue;
    const files: string[] = [];
    for (const mod of pack.mods) {
      let cand: string | null = null;
      for (const ws of wsDirs) {
        const found = findNewestTmodInDir(path.join(ws, mod.id));
        if (found) {
          cand = found;
          break;
        }
      }
      if (cand) {
        const filename = path.basename(cand);
        const dest = path.join(modsDir, filename);
        const srcStat = fs.statSync(cand);
        const needsCopy = !fs.existsSync(dest) || fs.statSync(dest).size !== srcStat.size;
        if (needsCopy) {
          fs.copyFileSync(cand, dest);
          replaced += 1;
        } else {
          kept += 1;
        }
        files.push(filename);
        enabledNames.add(filename.replace(/\.tmod$/i, ''));
      }
    }
    pack.installedModFiles = files;
    pack.updatedAt = new Date().toISOString();
  }

  writeInstalledModpacks(serverId, list);
  return { replaced, kept, modsDir };
}

export function getSteamCmdExe(): string | null {
  const exe = path.join(getSteamCmdDir(), 'steamcmd.exe');
  return fs.existsSync(exe) ? exe : null;
}

async function ensureSteamCmd(
  log: (msg: string) => void,
  update: (patch: any) => void,
  signal: AbortSignal
): Promise<string> {
  const existing = getSteamCmdExe();
  if (existing) return existing;

  const dir = getSteamCmdDir();
  const zipPath = path.join(getUpdatesDir(), 'steamcmd.zip');
  log('Installing portable SteamCMD silently inside app data...');
  update({ phase: 'Downloading portable SteamCMD...', percent: 4 });
  await downloadFileWithProgress('https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip', zipPath, {
    signal,
    onProgress: (p) => {
      update({
        phase: 'Downloading portable SteamCMD...',
        percent: 4 + p.percent * 0.08,
        bytesDone: p.bytesDone,
        bytesTotal: p.bytesTotal,
        speedBps: p.speedBps,
        etaSeconds: p.etaSeconds,
        currentItem: 'steamcmd.zip',
      });
    },
  });
  await extractZipWithProgress(zipPath, dir, { signal });
  try { fs.unlinkSync(zipPath); } catch {}
  return path.join(dir, 'steamcmd.exe');
}

function runSteamCmdSilent(
  steamCmdExe: string,
  args: string[],
  onLine: (line: string) => void,
  signal: AbortSignal
): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(steamCmdExe, args, {
      cwd: path.dirname(steamCmdExe),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const onAbort = () => {
      try { child.kill(); } catch {}
      reject(new Error('Aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });

    let buf = '';
    const consume = (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const l of lines) {
        const t = l.trim();
        if (t) onLine(t);
      }
    };
    child.stdout.on('data', consume);
    child.stderr.on('data', consume);
    child.on('error', (err) => {
      signal.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.on('exit', (code) => {
      signal.removeEventListener('abort', onAbort);
      resolve(code ?? 0);
    });
  });
}

export async function startInstallOrUpdateModpackJob(
  server: ServerInstance,
  collectionId: string,
  options: {
    isUpdate?: boolean;
    useSteamCmd?: boolean;
    steamUser?: string;
    steamPass?: string;
    steamGuard?: string;
  } = {}
): Promise<{ jobId: string; modpack: OnlineModpack }> {
  const details = await getModpackDetails(collectionId);
  const { modpack, mods } = details;
  const label = options.isUpdate ? `Update modpack: ${modpack.title}` : `Install modpack: ${modpack.title}`;

  const job = jobManager.create(options.isUpdate ? 'modpack-update' : 'modpack-install', label, {
    modpackId: modpack.id,
    title: modpack.title,
    serverId: server.id,
    modCount: mods.length,
  });

  (async () => {
    try {
      const serverDir = getServerDir(server.id);
      const modsDir = path.join(serverDir, 'Mods');
      fs.mkdirSync(modsDir, { recursive: true });

      const localWorkshopDirs = findLocalSteamWorkshopModDirs();
      job.log(`Scanning ${localWorkshopDirs.length} local Steam Workshop library folder(s)...`);

      const installedFiles: string[] = [];
      const missingIds: string[] = [];

      // Step 1: Copy any mods already present in local Steam Workshop folders
      let scanned = 0;
      for (const mod of mods) {
        if (job.signal.aborted) throw new Error('Cancelled');
        let foundTmod: string | null = null;
        for (const wsDir of localWorkshopDirs) {
          const cand = findNewestTmodInDir(path.join(wsDir, mod.id));
          if (cand) {
            foundTmod = cand;
            break;
          }
        }
        if (foundTmod) {
          const filename = path.basename(foundTmod);
          fs.copyFileSync(foundTmod, path.join(modsDir, filename));
          installedFiles.push(filename);
        } else {
          missingIds.push(mod.id);
        }
        scanned += 1;
        job.update({
          phase: `Syncing local mods (${scanned}/${mods.length})...`,
          percent: (scanned / Math.max(1, mods.length)) * 35,
          currentItem: mod.title,
        });
      }

      job.log(`Found ${installedFiles.length} mod(s) locally; ${missingIds.length} remaining to fetch.`);

      // Step 2: Fetch missing mods via silent portable SteamCMD if requested (default true)
      if (missingIds.length > 0 && options.useSteamCmd !== false) {
        const steamCmdExe = await ensureSteamCmd(job.log, job.update, job.signal);
        const loginArgs = options.steamUser && options.steamPass
          ? ['+login', options.steamUser, options.steamPass, ...(options.steamGuard ? [options.steamGuard] : [])]
          : ['+login', 'anonymous'];

        const dlBatchSize = 10;
        const stillMissing: string[] = [];
        for (let i = 0; i < missingIds.length; i += dlBatchSize) {
          if (job.signal.aborted) throw new Error('Cancelled');
          const batch = missingIds.slice(i, i + dlBatchSize);
          const args = [...loginArgs];
          for (const mid of batch) {
            args.push('+workshop_download_item', TMODLOADER_APP_ID, mid);
          }
          args.push('+quit');

          job.update({
            phase: `Downloading mods via SteamCMD (${Math.min(i + batch.length, missingIds.length)}/${missingIds.length})...`,
            percent: 35 + ((i / missingIds.length) * 55),
            currentItem: `Batch ${Math.floor(i / dlBatchSize) + 1} (${batch.length} mods)`,
          });

          const code = await runSteamCmdSilent(
            steamCmdExe,
            args,
            (line) => {
              if (/downloading|success|error|failed|denied|rate limit/i.test(line)) {
                job.log(`[SteamCMD] ${line}`);
              }
            },
            job.signal
          );

          const steamCmdWs = path.join(getSteamCmdDir(), 'steamapps', 'workshop', 'content', TMODLOADER_APP_ID);
          for (const mid of batch) {
            const cand = findNewestTmodInDir(path.join(steamCmdWs, mid));
            if (cand) {
              const filename = path.basename(cand);
              fs.copyFileSync(cand, path.join(modsDir, filename));
              if (!installedFiles.includes(filename)) installedFiles.push(filename);
            } else {
              stillMissing.push(mid);
            }
          }
          if (code !== 0 && stillMissing.length === missingIds.length && i === 0) {
            job.log('SteamCMD returned non-zero status — Valve may require Steam login for these workshop items.');
            break;
          }
        }
        missingIds.length = 0;
        missingIds.push(...stillMissing);
      }

      // Step 3: Write tModLoader install.txt only — NEVER overwrite enabled.json so existing mod on/off choices are preserved!
      const modInternalNames = installedFiles.map((f) => f.replace(/\.tmod$/i, ''));
      fs.writeFileSync(path.join(modsDir, 'install.txt'), mods.map((m) => m.id).join('\n'), 'utf8');
      const enabledPath = path.join(modsDir, 'enabled.json');
      let existingEnabledLower = new Set<string>();
      try {
        if (fs.existsSync(enabledPath)) {
          const parsed = JSON.parse(fs.readFileSync(enabledPath, 'utf8'));
          if (Array.isArray(parsed)) {
            existingEnabledLower = new Set(parsed.map((n) => String(n).toLowerCase()));
          }
        }
      } catch {}
      const alreadyActive =
        modInternalNames.length > 0 && modInternalNames.some((n) => existingEnabledLower.has(n.toLowerCase()));

      // Step 4: Save installed modpack manifest
      const current = readInstalledModpacks(server.id).filter((r) => r.id !== modpack.id);
      const record: InstalledModpackRecord = {
        id: modpack.id,
        title: modpack.title,
        previewUrl: modpack.previewUrl,
        sourceUrl: modpack.sourceUrl,
        installedAt: options.isUpdate
          ? readInstalledModpacks(server.id).find((r) => r.id === modpack.id)?.installedAt || new Date().toISOString()
          : new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        remoteTimeUpdated: modpack.timeUpdated,
        modCount: mods.length,
        installedModFiles: installedFiles,
        missingMods: missingIds,
        mods: mods.map((m) => ({
          id: m.id,
          title: m.title,
          timeUpdated: m.timeUpdated,
          fileSize: m.fileSize,
        })),
        active: alreadyActive,
        updateAvailable: false,
      };
      // Preserve active state on previously installed modpacks (never auto-disable other packs!)
      const updatedList = [record, ...current];
      writeInstalledModpacks(server.id, updatedList);

      // Record on server log
      server.addLog(
        missingIds.length > 0 ? 'warn' : 'info',
        'Modpacks',
        `${options.isUpdate ? 'Updated' : 'Installed'} modpack "${modpack.title}" (${installedFiles.length}/${mods.length} .tmod files ready${
          missingIds.length > 0 ? `, ${missingIds.length} listed in install.txt awaiting Steam login/subscription` : ''
        }).`
      );

      job.done(
        missingIds.length === 0
          ? `Modpack "${modpack.title}" ready (${installedFiles.length} mods synced).`
          : `Synced ${installedFiles.length}/${mods.length} mods. ${missingIds.length} saved to install.txt (subscribe in Steam or sign in with SteamCMD).`,
        {
          installedCount: installedFiles.length,
          missingCount: missingIds.length,
          modpackId: modpack.id,
        }
      );
    } catch (err) {
      job.fail(err);
    }
  })();

  return { jobId: job.id, modpack };
}
