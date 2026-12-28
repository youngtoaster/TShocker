import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getDotnetDir, getEngineDir, getInstalledVersionsFile, getUpdatesDir } from './paths.ts';
import { downloadFileWithProgress, extractZipWithProgress, jobManager } from './jobs.ts';
import { processManager, type ServerEngine } from './processManager.ts';
import type { ServerInstance } from './store.ts';

export interface InstalledVersions {
  vanilla: {
    version: string | null;
    terrariaVersion: string | null;
    installedAt: string | null;
  };
  tshock: {
    version: string | null;
    terrariaVersion: string | null;
    installedAt: string | null;
  };
  tmodloader: {
    version: string | null;
    terrariaVersion: string | null;
    installedAt: string | null;
  };
  dotnet: {
    version: string | null;
    installedAt: string | null;
  };
}

export interface RemoteReleaseInfo {
  engine: ServerEngine | 'app';
  version: string;
  tag: string;
  name: string;
  terrariaVersion: string | null;
  publishedAt: string;
  htmlUrl: string;
  notes: string;
  assetName: string | null;
  assetUrl: string | null;
  assetSize: number;
}

const DEFAULT_INSTALLED: InstalledVersions = {
  vanilla: { version: null, terrariaVersion: null, installedAt: null },
  tshock: { version: null, terrariaVersion: null, installedAt: null },
  tmodloader: { version: null, terrariaVersion: null, installedAt: null },
  dotnet: { version: null, installedAt: null },
};

export function readInstalledVersions(): InstalledVersions {
  try {
    const file = getInstalledVersionsFile();
    if (!fs.existsSync(file)) return structuredClone(DEFAULT_INSTALLED);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      vanilla: { ...DEFAULT_INSTALLED.vanilla, ...(data.vanilla || {}) },
      tshock: { ...DEFAULT_INSTALLED.tshock, ...(data.tshock || {}) },
      tmodloader: { ...DEFAULT_INSTALLED.tmodloader, ...(data.tmodloader || {}) },
      dotnet: { ...DEFAULT_INSTALLED.dotnet, ...(data.dotnet || {}) },
    };
  } catch {
    return structuredClone(DEFAULT_INSTALLED);
  }
}

export function detectLocalSteamTerrariaVersion(): {
  version: string | null;
  installDir: string | null;
  serverExe: string | null;
} {
  if (process.platform !== 'win32') return { version: null, installDir: null, serverExe: null };
  const candidates = [
    'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Terraria',
    'C:\\Program Files\\Steam\\steamapps\\common\\Terraria',
    'D:\\SteamLibrary\\steamapps\\common\\Terraria',
    'E:\\SteamLibrary\\steamapps\\common\\Terraria',
  ];
  for (const dir of candidates) {
    const clientExe = path.join(dir, 'Terraria.exe');
    const serverExe = path.join(dir, 'TerrariaServer.exe');
    if (fs.existsSync(clientExe)) {
      let version: string | null = null;
      try {
        const out = execFileSync(
          'powershell.exe',
          ['-NoProfile', '-Command', `(Get-Item '${clientExe.replace(/'/g, "''")}').VersionInfo.ProductVersion`],
          { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 4000, encoding: 'utf8' }
        ).trim();
        if (/^\d+\.\d+\.\d+/.test(out)) version = out;
      } catch {}
      return { version, installDir: dir, serverExe: fs.existsSync(serverExe) ? serverExe : null };
    }
  }
  return { version: null, installDir: null, serverExe: null };
}

export async function checkVanillaTerrariaRelease(force = false): Promise<RemoteReleaseInfo> {
  const cached = releaseCache.get('vanilla');
  if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.data;

  const res = await fetch('https://terraria.org/api/get/dedicated-servers-names', {
    headers: { 'User-Agent': 'TShocker-Desktop/7.4.0' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`terraria.org returned HTTP ${res.status}`);
  const names: string[] = await res.json();
  const zipName = String(names?.[0] || '').trim();
  if (!zipName) throw new Error('No official Terraria dedicated server archive found.');

  // terraria-server-1462.zip -> 1.4.6.2
  const digits = zipName.match(/(\d)(\d)(\d)(\d)/);
  const version = digits ? `${digits[1]}.${digits[2]}.${digits[3]}.${digits[4]}` : zipName;
  const info: RemoteReleaseInfo = {
    engine: 'vanilla',
    version,
    tag: `v${version}`,
    name: `Official Terraria Dedicated Server ${version}`,
    terrariaVersion: version,
    publishedAt: new Date().toISOString(),
    htmlUrl: 'https://terraria.org/',
    notes: 'Official Re-Logic Windows dedicated server matching the latest Steam Terraria update.',
    assetName: zipName,
    assetUrl: `https://terraria.org/api/download/pc-dedicated-server/${zipName}`,
    assetSize: 0,
  };
  releaseCache.set('vanilla', { at: Date.now(), data: info });
  return info;
}

export function writeInstalledVersions(v: InstalledVersions) {
  fs.mkdirSync(path.dirname(getInstalledVersionsFile()), { recursive: true });
  fs.writeFileSync(getInstalledVersionsFile(), JSON.stringify(v, null, 2), 'utf8');
}

export function compareSemver(a: string, b: string): number {
  const clean = (s: string) =>
    s
      .replace(/^v/i, '')
      .split(/[-+]/)[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = clean(a);
  const pb = clean(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

async function fetchJson(url: string, timeoutMs = 10000): Promise<any> {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'TShocker-Desktop/7.0.0',
      Accept: 'application/vnd.github+json',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 404 && url.includes('/releases/latest')) {
    return null;
  }
  if (!res.ok) throw new Error(`GitHub API returned HTTP ${res.status} for ${url}`);
  return res.json();
}

const releaseCache = new Map<string, { at: number; data: RemoteReleaseInfo }>();
const CACHE_TTL_MS = 1000 * 60 * 5;

export async function checkTShockRelease(force = false): Promise<RemoteReleaseInfo> {
  const cached = releaseCache.get('tshock');
  if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.data;

  const rel = await fetchJson('https://api.github.com/repos/Pryaxis/TShock/releases/latest');
  if (!rel) throw new Error('No TShock releases found on GitHub.');
  const assets: any[] = Array.isArray(rel.assets) ? rel.assets : [];
  const winAsset =
    assets.find((a) => /win-x64.*\.zip$/i.test(a.name)) ||
    assets.find((a) => /windows.*\.zip$/i.test(a.name)) ||
    null;

  const tag = String(rel.tag_name || '');
  const version = tag.replace(/^v/i, '');
  const terrariaMatch = `${rel.name || ''} ${winAsset?.name || ''}`.match(/1\.\d+\.\d+(?:\.\d+)?/);

  const info: RemoteReleaseInfo = {
    engine: 'tshock',
    version,
    tag,
    name: String(rel.name || `TShock ${tag}`),
    terrariaVersion: terrariaMatch ? terrariaMatch[0] : null,
    publishedAt: String(rel.published_at || ''),
    htmlUrl: String(rel.html_url || 'https://github.com/Pryaxis/TShock/releases'),
    notes: String(rel.body || '').slice(0, 4000),
    assetName: winAsset?.name || null,
    assetUrl: winAsset?.browser_download_url || null,
    assetSize: Number(winAsset?.size || 0),
  };
  releaseCache.set('tshock', { at: Date.now(), data: info });
  return info;
}

export async function checkTModLoaderRelease(force = false): Promise<RemoteReleaseInfo> {
  const cached = releaseCache.get('tmodloader');
  if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.data;

  const rel = await fetchJson('https://api.github.com/repos/tModLoader/tModLoader/releases/latest');
  if (!rel) throw new Error('No tModLoader releases found on GitHub.');
  const assets: any[] = Array.isArray(rel.assets) ? rel.assets : [];
  const tmlAsset = assets.find((a) => /^tModLoader\.zip$/i.test(a.name)) || null;
  const tag = String(rel.tag_name || '');
  const terrariaMatch = String(rel.name || '').match(/1\.4\.\d+(?:\.\d+)?/);

  const info: RemoteReleaseInfo = {
    engine: 'tmodloader',
    version: tag.replace(/^v/i, ''),
    tag,
    name: String(rel.name || `tModLoader ${tag}`),
    terrariaVersion: terrariaMatch ? terrariaMatch[0] : '1.4.4.9',
    publishedAt: String(rel.published_at || ''),
    htmlUrl: String(rel.html_url || 'https://github.com/tModLoader/tModLoader/releases'),
    notes: String(rel.body || '').slice(0, 4000),
    assetName: tmlAsset?.name || null,
    assetUrl: tmlAsset?.browser_download_url || null,
    assetSize: Number(tmlAsset?.size || 0),
  };
  releaseCache.set('tmodloader', { at: Date.now(), data: info });
  return info;
}

export async function checkAppRelease(currentVersion: string, force = false): Promise<{
  currentVersion: string;
  updateAvailable: boolean;
  latest: RemoteReleaseInfo | null;
  error?: string;
}> {
  const repo = process.env.TSHOCKER_GITHUB_REPO || 'youngtoaster/TShocker';
  try {
    const cached = releaseCache.get('app');
    let info: RemoteReleaseInfo;
    if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS) {
      info = cached.data;
    } else {
      const rel = await fetchJson(`https://api.github.com/repos/${repo}/releases/latest`);
      if (!rel) {
        return { currentVersion, updateAvailable: false, latest: null };
      }
      const assets: any[] = Array.isArray(rel.assets) ? rel.assets : [];
      const exeAsset =
        assets.find((a) => /setup.*\.exe$/i.test(a.name)) ||
        assets.find((a) => /\.exe$/i.test(a.name)) ||
        null;
      const tag = String(rel.tag_name || '');
      info = {
        engine: 'app',
        version: tag.replace(/^v/i, ''),
        tag,
        name: String(rel.name || `TShocker ${tag}`),
        terrariaVersion: null,
        publishedAt: String(rel.published_at || ''),
        htmlUrl: String(rel.html_url || `https://github.com/${repo}/releases`),
        notes: String(rel.body || '').slice(0, 6000),
        assetName: exeAsset?.name || null,
        assetUrl: exeAsset?.browser_download_url || null,
        assetSize: Number(exeAsset?.size || 0),
      };
      releaseCache.set('app', { at: Date.now(), data: info });
    }
    return {
      currentVersion,
      updateAvailable: compareSemver(info.version, currentVersion) > 0,
      latest: info,
    };
  } catch (err: any) {
    return {
      currentVersion,
      updateAvailable: false,
      latest: null,
      error: err.message,
    };
  }
}

export function findBundledDotnetZip(major = 8): string | null {
  const dirs = [
    typeof (process as any).resourcesPath === 'string' ? path.join((process as any).resourcesPath, 'deps') : '',
    path.join(path.dirname(process.execPath), 'resources', 'deps'),
    path.join(process.cwd(), 'build', 'deps'),
  ].filter(Boolean);
  const re = new RegExp(`^dotnet-runtime-${major}\\.\\d+\\.\\d+-win-x64\\.zip$`, 'i');
  for (const dir of dirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      const match = fs.readdirSync(dir).find((f) => re.test(f));
      if (match) return path.join(dir, match);
    } catch {}
  }
  return null;
}

async function resolveLatestDotnetDownload(major = 8): Promise<{ version: string; url: string }> {
  const fallback =
    major === 8
      ? {
          version: '8.0.34',
          url: 'https://builds.dotnet.microsoft.com/dotnet/Runtime/8.0.34/dotnet-runtime-8.0.34-win-x64.zip',
        }
      : {
          version: '9.0.4',
          url: 'https://dotnetcli.azureedge.net/dotnet/Runtime/9.0.4/dotnet-runtime-9.0.4-win-x64.zip',
        };
  try {
    const res = await fetch(`https://dotnetcli.blob.core.windows.net/dotnet/release-metadata/${major}.0/releases.json`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return fallback;
    const meta: any = await res.json();
    const latest = String(meta?.['latest-runtime'] || '').trim();
    const rel = Array.isArray(meta?.releases) ? meta.releases.find((r: any) => r?.['release-version'] === latest) : null;
    const files: any[] = Array.isArray(rel?.runtime?.files) ? rel.runtime.files : [];
    const winZip = files.find((f) => f?.rid === 'win-x64' && /^dotnet-runtime-.*\.zip$/i.test(String(f?.name || '')));
    if (latest && winZip?.url) return { version: latest, url: String(winZip.url) };
  } catch {}
  return fallback;
}

let activeDotnetEnsure: Promise<string | null> | null = null;

export async function ensureDotnetMajorInstalled(major = 8): Promise<string | null> {
  const existing = processManager.findDotnetExecutable(major);
  if (existing) return existing;
  if (activeDotnetEnsure) return activeDotnetEnsure;

  activeDotnetEnsure = (async () => {
    const dotnetDir = getDotnetDir();
    fs.mkdirSync(dotnetDir, { recursive: true });
    const bundledZip = findBundledDotnetZip(major);
    const verMatch = bundledZip ? path.basename(bundledZip).match(/dotnet-runtime-(\d+\.\d+\.\d+)/i) : null;
    const resolved = bundledZip
      ? { version: verMatch?.[1] || `${major}.0`, url: '' }
      : await resolveLatestDotnetDownload(major);
    const job = jobManager.create('dotnet-install', `Install .NET ${resolved.version} Runtime`, {
      version: resolved.version,
      bundled: Boolean(bundledZip),
    });

    try {
      let zipPath = bundledZip || '';
      let deleteAfter = false;
      if (!zipPath) {
        zipPath = path.join(getUpdatesDir(), `dotnet-${resolved.version}.zip`);
        deleteAfter = true;
        job.update({ phase: `Downloading .NET ${resolved.version} runtime...`, percent: 2 });
        await downloadFileWithProgress(resolved.url, zipPath, {
          signal: job.signal,
          onProgress: (p) => {
            job.update({
              phase: `Downloading .NET ${resolved.version}...`,
              percent: p.percent * 0.72,
              bytesDone: p.bytesDone,
              bytesTotal: p.bytesTotal,
              speedBps: p.speedBps,
              etaSeconds: p.etaSeconds,
              currentItem: `dotnet-runtime-${resolved.version}-win-x64.zip`,
            });
          },
        });
      }

      const startPct = bundledZip ? 5 : 74;
      job.update({
        phase: bundledZip
          ? `Installing bundled .NET ${resolved.version} runtime...`
          : `Extracting .NET ${resolved.version} runtime...`,
        percent: startPct,
        speedBps: 0,
        etaSeconds: null,
      });
      await extractZipWithProgress(zipPath, dotnetDir, {
        signal: job.signal,
        onProgress: (info) => {
          job.update({
            phase: `Extracting .NET ${resolved.version} (${info.done}/${info.total})`,
            percent: startPct + info.percent * (98 - startPct),
            currentItem: info.current,
          });
        },
      });

      if (deleteAfter) {
        try { fs.unlinkSync(zipPath); } catch {}
      }
      const versions = readInstalledVersions();
      versions.dotnet = { version: resolved.version, installedAt: new Date().toISOString() };
      writeInstalledVersions(versions);
      job.done(`.NET ${resolved.version} runtime ready.`);
      return processManager.findDotnetExecutable(major);
    } catch (err) {
      job.fail(err);
      return null;
    } finally {
      activeDotnetEnsure = null;
    }
  })();

  return activeDotnetEnsure;
}

export function startDotnetInstallJob(version = '8.0.34'): Promise<string> {
  const dotnetDir = getDotnetDir();
  const major = Number.parseInt(version.split('.')[0], 10) || 8;
  const bundledZip = findBundledDotnetZip(major);
  const job = jobManager.create('dotnet-install', `Install .NET ${version} Runtime`, { version, bundled: Boolean(bundledZip) });

  (async () => {
    try {
      let zipPath = bundledZip || '';
      let deleteAfter = false;
      if (!zipPath) {
        const resolved = version === '8.0.34' || version.endsWith('.0')
          ? await resolveLatestDotnetDownload(major)
          : {
              version,
              url: `https://builds.dotnet.microsoft.com/dotnet/Runtime/${version}/dotnet-runtime-${version}-win-x64.zip`,
            };
        zipPath = path.join(getUpdatesDir(), `dotnet-${resolved.version}.zip`);
        deleteAfter = true;

        job.update({ phase: `Downloading .NET ${resolved.version} runtime...`, percent: 2 });
        await downloadFileWithProgress(resolved.url, zipPath, {
          signal: job.signal,
          onProgress: (p) => {
            job.update({
              phase: `Downloading .NET ${resolved.version}...`,
              percent: p.percent * 0.75,
              bytesDone: p.bytesDone,
              bytesTotal: p.bytesTotal,
              speedBps: p.speedBps,
              etaSeconds: p.etaSeconds,
              currentItem: `dotnet-runtime-${resolved.version}-win-x64.zip`,
            });
          },
        });
      }

      const startPct = bundledZip ? 5 : 76;
      job.update({
        phase: bundledZip ? `Installing bundled .NET ${version} runtime...` : 'Extracting .NET runtime...',
        percent: startPct,
        speedBps: 0,
        etaSeconds: null,
      });
      await extractZipWithProgress(zipPath, dotnetDir, {
        signal: job.signal,
        onProgress: (info) => {
          job.update({
            phase: `Extracting runtime (${info.done}/${info.total})`,
            percent: startPct + info.percent * (98 - startPct),
            currentItem: info.current,
          });
        },
      });

      if (deleteAfter) {
        try { fs.unlinkSync(zipPath); } catch {}
      }
      const versions = readInstalledVersions();
      versions.dotnet = { version, installedAt: new Date().toISOString() };
      writeInstalledVersions(versions);
      job.done(`.NET ${version} runtime ready.`);
    } catch (err) {
      job.fail(err);
    }
  })();

  return Promise.resolve(job.id);
}

export async function startServerEngineInstallOrUpdateJob(
  engine: ServerEngine,
  servers: ServerInstance[]
): Promise<{ jobId: string; release: RemoteReleaseInfo }> {
  const release =
    engine === 'vanilla'
      ? await checkVanillaTerrariaRelease(true)
      : engine === 'tshock'
      ? await checkTShockRelease(true)
      : await checkTModLoaderRelease(true);
  if (!release.assetUrl) {
    throw new Error(`No downloadable Windows release archive found for ${engine} ${release.tag}.`);
  }

  const installed = readInstalledVersions();
  const engineTitle = engine === 'vanilla' ? 'Official Terraria' : engine === 'tshock' ? 'TShock' : 'tModLoader';
  const isUpdate = Boolean(installed[engine].version);
  const label = isUpdate ? `Update ${engineTitle} to ${release.tag}` : `Install ${engineTitle} ${release.tag}`;

  const job = jobManager.create(isUpdate ? 'server-update' : 'server-install', label, {
    engine,
    version: release.version,
    terrariaVersion: release.terrariaVersion,
  });

  (async () => {
    const affectedServers = servers.filter((s) => s.engine === engine && processManager.isRunning(s.id));

    try {
      // 1. Gracefully stop running servers on this engine
      if (affectedServers.length > 0) {
        job.update({ phase: `Stopping ${affectedServers.length} running server(s) safely...`, percent: 3 });
        for (const s of affectedServers) {
          job.log(`Saving and stopping "${s.name}"...`);
          await processManager.stop(s);
        }
      }

      // 2. For Official Vanilla: if local Steam TerrariaServer.exe already matches exact version, sync instantly!
      const engineDir = getEngineDir(engine);
      if (engine === 'vanilla') {
        const local = detectLocalSteamTerrariaVersion();
        if (local.installDir && local.serverExe && local.version === release.version) {
          job.update({ phase: `Syncing official TerrariaServer ${local.version} from Steam...`, percent: 25 });
          fs.copyFileSync(local.serverExe, path.join(engineDir, 'TerrariaServer.exe'));
          // Copy required runtime DLLs/XML if present alongside TerrariaServer.exe
          const copyEntries = fs.readdirSync(local.installDir);
          let idx = 0;
          for (const name of copyEntries) {
            if (/\.(dll|xml|json)$/i.test(name) || name === 'steam_appid.txt') {
              const src = path.join(local.installDir, name);
              if (fs.statSync(src).isFile()) {
                fs.copyFileSync(src, path.join(engineDir, name));
              }
            }
            idx += 1;
            if (idx % 5 === 0) {
              job.update({
                phase: `Syncing runtime files (${idx}/${copyEntries.length})...`,
                percent: 25 + (idx / Math.max(1, copyEntries.length)) * 65,
                currentItem: name,
              });
            }
          }
          const versions = readInstalledVersions();
          versions.vanilla = {
            version: release.version,
            terrariaVersion: release.version,
            installedAt: new Date().toISOString(),
          };
          writeInstalledVersions(versions);
          if (affectedServers.length > 0) {
            job.update({ phase: 'Restarting servers...', percent: 95 });
            for (const s of affectedServers) processManager.start(s);
          }
          job.done(`Official Terraria Dedicated Server v${release.version} synced from Steam.`);
          return;
        }
      }

      // 3. Ensure portable .NET runtime for TShock if neither system nor portable is present
      if (engine === 'tshock' && !processManager.findDotnetExecutable()) {
        const dotnetVer = '9.0.4';
        const dotnetUrl = `https://dotnetcli.azureedge.net/dotnet/Runtime/${dotnetVer}/dotnet-runtime-${dotnetVer}-win-x64.zip`;
        const dotnetZip = path.join(getUpdatesDir(), `dotnet-${dotnetVer}.zip`);
        job.update({ phase: `Downloading .NET ${dotnetVer} runtime...`, percent: 5 });
        job.log(`Installing portable .NET ${dotnetVer} runtime silently...`);
        await downloadFileWithProgress(dotnetUrl, dotnetZip, {
          signal: job.signal,
          onProgress: (p) => {
            job.update({
              phase: `Downloading .NET ${dotnetVer} runtime...`,
              percent: 5 + p.percent * 0.25,
              bytesDone: p.bytesDone,
              bytesTotal: p.bytesTotal,
              speedBps: p.speedBps,
              etaSeconds: p.etaSeconds,
              currentItem: `dotnet-runtime-${dotnetVer}-win-x64.zip`,
            });
          },
        });
        job.update({ phase: 'Extracting .NET runtime...', percent: 30, speedBps: 0, etaSeconds: null });
        await extractZipWithProgress(dotnetZip, getDotnetDir(), {
          signal: job.signal,
          onProgress: (info) => {
            job.update({
              phase: `Extracting .NET (${info.done}/${info.total})`,
              percent: 30 + info.percent * 0.1,
              currentItem: info.current,
            });
          },
        });
        try { fs.unlinkSync(dotnetZip); } catch {}
        const vNow = readInstalledVersions();
        vNow.dotnet = { version: dotnetVer, installedAt: new Date().toISOString() };
        writeInstalledVersions(vNow);
      }

      // 3. Download latest dedicated server zip
      const zipPath = path.join(getUpdatesDir(), release.assetName || `${engine}-${release.version}.zip`);
      const dlStart = 40;
      const dlSpan = 40;
      job.update({ phase: `Downloading ${release.name}...`, percent: dlStart });
      job.log(`Downloading ${release.assetUrl}`);

      await downloadFileWithProgress(release.assetUrl!, zipPath, {
        signal: job.signal,
        onProgress: (p) => {
          job.update({
            phase: `Downloading ${engine === 'tshock' ? 'TShock' : 'tModLoader'} ${release.tag}...`,
            percent: dlStart + (p.percent / 100) * dlSpan,
            bytesDone: p.bytesDone,
            bytesTotal: p.bytesTotal || release.assetSize,
            speedBps: p.speedBps,
            etaSeconds: p.etaSeconds,
            currentItem: release.assetName || '',
          });
        },
      });

      // 4. Extract over engine directory while preserving user data folders
      const extractRoot = engine === 'vanilla' ? path.join(getUpdatesDir(), 'vanilla-extract') : engineDir;
      if (engine === 'vanilla') {
        fs.rmSync(extractRoot, { recursive: true, force: true });
        fs.mkdirSync(extractRoot, { recursive: true });
      }
      job.update({ phase: `Extracting ${engineTitle}...`, percent: 80, speedBps: 0, etaSeconds: null });
      await extractZipWithProgress(zipPath, extractRoot, {
        signal: job.signal,
        skipPaths: ['worlds', 'tshock/config.json', 'tshock/tshock.sqlite', 'Mods'],
        onProgress: (info) => {
          job.update({
            phase: `Extracting files (${info.done}/${info.total})`,
            percent: 80 + info.percent * 0.17,
            currentItem: info.current,
          });
        },
      });
      if (engine === 'vanilla') {
        // Locate Windows subfolder inside Re-Logic zip and copy into runtimes/vanilla
        const winSub = path.join(extractRoot, release.version.replace(/\./g, ''), 'Windows');
        const findWinDir = (cur: string, depth: number): string | null => {
          if (depth > 3 || !fs.existsSync(cur)) return null;
          if (fs.existsSync(path.join(cur, 'TerrariaServer.exe'))) return cur;
          for (const e of fs.readdirSync(cur, { withFileTypes: true })) {
            if (e.isDirectory()) {
              const found = findWinDir(path.join(cur, e.name), depth + 1);
              if (found) return found;
            }
          }
          return null;
        };
        const sourceDir = fs.existsSync(path.join(winSub, 'TerrariaServer.exe')) ? winSub : findWinDir(extractRoot, 0);
        if (!sourceDir) throw new Error('Could not find TerrariaServer.exe inside the official archive.');
        fs.cpSync(sourceDir, engineDir, { recursive: true, force: true });
        fs.rmSync(extractRoot, { recursive: true, force: true });
      }

      try { fs.unlinkSync(zipPath); } catch {}

      // 5. Record installed version
      const versions = readInstalledVersions();
      versions[engine] = {
        version: release.version,
        terrariaVersion: release.terrariaVersion,
        installedAt: new Date().toISOString(),
      };
      writeInstalledVersions(versions);

      // Update server metadata
      for (const s of servers) {
        const sEngine: ServerEngine = (s as any).engine === 'tmodloader' ? 'tmodloader' : 'tshock';
        if (sEngine === engine) {
          s.install.tshockVersion = release.version;
        }
      }

      // 6. Restart servers that were running before the update
      if (affectedServers.length > 0) {
        job.update({ phase: 'Restarting servers...', percent: 98 });
        for (const s of affectedServers) {
          job.log(`Restarting "${s.name}"...`);
          processManager.start(s);
        }
      }

      job.done(
        `${engine === 'tshock' ? 'TShock' : 'tModLoader'} ${release.tag}${release.terrariaVersion ? ` (Terraria ${release.terrariaVersion})` : ''} installed.`
      );
    } catch (err) {
      job.fail(err);
    }
  })();

  return { jobId: job.id, release };
}

export async function startAppUpdateDownloadJob(currentVersion: string): Promise<{
  jobId: string;
  release: RemoteReleaseInfo;
}> {
  const check = await checkAppRelease(currentVersion, true);
  if (!check.latest || !check.latest.assetUrl) {
    throw new Error('No Windows EXE installer found in the latest GitHub release.');
  }

  const release = check.latest;
  const destPath = path.join(getUpdatesDir(), release.assetName || `TShocker-Setup-${release.version}.exe`);
  const job = jobManager.create('app-update', `Download TShocker ${release.tag}`, {
    version: release.version,
    installerPath: destPath,
  });

  (async () => {
    try {
      job.update({ phase: `Downloading ${release.assetName}...`, percent: 2 });
      const bytes = await downloadFileWithProgress(release.assetUrl!, destPath, {
        signal: job.signal,
        onProgress: (p) => {
          job.update({
            phase: `Downloading TShocker ${release.tag}...`,
            percent: p.percent,
            bytesDone: p.bytesDone,
            bytesTotal: p.bytesTotal || release.assetSize,
            speedBps: p.speedBps,
            etaSeconds: p.etaSeconds,
            currentItem: release.assetName || 'installer.exe',
          });
        },
      });
      if (bytes < 100000) {
        throw new Error('Downloaded installer file appears incomplete.');
      }
      job.done('Ready to install update. Click "Install & Restart" to finish.', {
        installerPath: destPath,
        readyToInstall: true,
        version: release.version,
      });
    } catch (err) {
      job.fail(err);
    }
  })();

  return { jobId: job.id, release };
}
