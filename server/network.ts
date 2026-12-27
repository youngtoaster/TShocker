import os from 'node:os';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { getDesktopSettingsFile } from './paths.ts';

export interface LanNetworkInfo {
  lanIps: string[];
  primaryLanIp: string | null;
  hostname: string;
}

export function getLanNetworkInfo(): LanNetworkInfo {
  const ifaces = os.networkInterfaces();
  const ips: string[] = [];

  for (const [name, list] of Object.entries(ifaces)) {
    if (!list) continue;
    // Skip virtual / loopback interfaces when prioritizing primary LAN IP
    if (/loopback|virtualbox|vmware|wsl|hyper-v|docker|vethernet/i.test(name)) continue;
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }

  // Fallback if all non-loopback were filtered
  if (ips.length === 0) {
    for (const list of Object.values(ifaces)) {
      if (!list) continue;
      for (const info of list) {
        if (info.family === 'IPv4' && !info.internal) {
          ips.push(info.address);
        }
      }
    }
  }

  return {
    lanIps: Array.from(new Set(ips)),
    primaryLanIp: ips[0] || null,
    hostname: os.hostname(),
  };
}

export interface DesktopConfigFile {
  minimizeToTray: boolean;
  startWithWindows: boolean;
  autoCheckUpdates: boolean;
  browserAccessEnabled: boolean;
  browserAccessPort: number;
  browserAccessPasscode: string;
}

const DEFAULT_CFG: DesktopConfigFile = {
  minimizeToTray: true,
  startWithWindows: false,
  autoCheckUpdates: true,
  browserAccessEnabled: false,
  browserAccessPort: 47821,
  browserAccessPasscode: '',
};

export function readDesktopConfig(): DesktopConfigFile {
  try {
    const file = getDesktopSettingsFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      return {
        ...DEFAULT_CFG,
        ...parsed,
        browserAccessPort: Number(parsed.browserAccessPort) || 47821,
      };
    }
  } catch {}
  return { ...DEFAULT_CFG };
}

export function writeDesktopConfig(patch: Partial<DesktopConfigFile>): DesktopConfigFile {
  const current = readDesktopConfig();
  const next: DesktopConfigFile = {
    ...current,
    ...patch,
    browserAccessPort: Math.min(65535, Math.max(1024, Number(patch.browserAccessPort ?? current.browserAccessPort) || 47821)),
  };
  if (next.browserAccessEnabled && !next.browserAccessPasscode) {
    next.browserAccessPasscode = crypto.randomBytes(4).toString('hex').toUpperCase();
  }
  fs.writeFileSync(getDesktopSettingsFile(), JSON.stringify(next, null, 2), 'utf8');
  // Keep runtime passcode env synced so remote browsers are ALWAYS gated
  if (next.browserAccessPasscode) {
    process.env.TSHOCK_STUDIO_PASSCODE = next.browserAccessPasscode;
  }
  return next;
}
