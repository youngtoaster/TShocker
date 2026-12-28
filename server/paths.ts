import fs from 'node:fs';
import path from 'node:path';

export function getDataRoot(): string {
  const envDir = process.env.TSHOCKER_DATA_DIR?.trim();
  const root = envDir ? path.resolve(envDir) : path.resolve(process.cwd(), 'data');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

export function getRuntimesDir(): string {
  const dir = path.join(getDataRoot(), 'runtimes');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getEngineDir(engine: 'tshock' | 'tmodloader' | 'vanilla'): string {
  const dir = path.join(getRuntimesDir(), engine);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getDotnetDir(): string {
  const dir = path.join(getRuntimesDir(), 'dotnet');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getServersDir(): string {
  const dir = path.join(getDataRoot(), 'servers');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getServerDir(serverId: string): string {
  const safe = serverId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(getServersDir(), safe);
  fs.mkdirSync(path.join(dir, 'worlds'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tshock', 'logs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tshock', 'crashes'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'plugins'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'Mods'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
  return dir;
}

export function getToolsDir(): string {
  const dir = path.join(getDataRoot(), 'tools');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getSteamCmdDir(): string {
  const dir = path.join(getToolsDir(), 'steamcmd');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getPlayitDir(): string {
  const dir = path.join(getToolsDir(), 'playit');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getModpacksDir(): string {
  const dir = path.join(getDataRoot(), 'modpacks');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getModpackCacheDir(): string {
  const dir = path.join(getModpacksDir(), 'cache');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getUpdatesDir(): string {
  const dir = path.join(getDataRoot(), 'updates');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getInstalledVersionsFile(): string {
  return path.join(getRuntimesDir(), 'installed-versions.json');
}

export function getDesktopSettingsFile(): string {
  return path.join(getDataRoot(), 'desktop-settings.json');
}
