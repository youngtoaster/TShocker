import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { getDotnetDir, getEngineDir, getServerDir } from './paths.ts';
import { processManager } from './processManager.ts';
import { ensureDotnetMajorInstalled } from './updater.ts';
import type { ServerInstance } from './store.ts';

export type QuickJoinButtonPosition =
  | 'bottom-center'
  | 'top-center'
  | 'top-left'
  | 'top-right'
  | 'center-left'
  | 'center-right'
  | 'bottom-left'
  | 'bottom-right';

export type QuickJoinFontStyle = 'default' | 'bold' | 'classic' | 'compact';

export interface QuickJoinModConfig {
  enabled: boolean;
  label: string;
  host: string;
  port: number;
  password: string;
  includePassword: boolean;
  showAddress: boolean;
  autoSelectFirstPlayer: boolean;
  showChangeCharacterButton: boolean;
  buttonPosition: QuickJoinButtonPosition;
  fontStyle: QuickJoinFontStyle;
  logoText: string;
  hasLogoImage: boolean;
  hasMenuBgImage: boolean;
  menuTint: string;
  version: string;
  lastBuiltAt: string | null;
  lastBuiltHash: string;
}

export interface QuickJoinModStatus {
  supported: boolean;
  unsupportedReason: string;
  config: QuickJoinModConfig;
  tmodExists: boolean;
  tmodPath: string;
  pendingBuild: boolean;
  enabledInJson: boolean;
  serverRunning: boolean;
  needsRestart: boolean;
  lastBuildError: string;
}

const MOD_INTERNAL_NAME = 'QuickJoinServer';
const VALID_POSITIONS = new Set<QuickJoinButtonPosition>([
  'bottom-center',
  'top-center',
  'top-left',
  'top-right',
  'center-left',
  'center-right',
  'bottom-left',
  'bottom-right',
]);
const VALID_FONTS = new Set<QuickJoinFontStyle>(['default', 'bold', 'classic', 'compact']);

function configFilePath(serverDir: string): string {
  return path.join(serverDir, 'quick-join-mod.json');
}

function assetsDirPath(serverDir: string): string {
  return path.join(serverDir, 'quick-join-assets');
}

export interface QuickJoinAnimMeta {
  frameWidth: number;
  frameHeight: number;
  frameCount: number;
  cols?: number;
  rows?: number;
  delaysMs: number[];
}

export function getQuickJoinAssetPath(serverId: string, kind: 'logo' | 'menu-bg'): string {
  return path.join(assetsDirPath(getServerDir(serverId)), kind === 'logo' ? 'logo.png' : 'menu-bg.png');
}

function getQuickJoinAnimMetaPath(serverId: string, kind: 'logo' | 'menu-bg'): string {
  return path.join(assetsDirPath(getServerDir(serverId)), kind === 'logo' ? 'logo-anim.json' : 'menu-bg-anim.json');
}

function getQuickJoinPreviewGifPath(serverId: string, kind: 'logo' | 'menu-bg'): string {
  return path.join(assetsDirPath(getServerDir(serverId)), kind === 'logo' ? 'logo-preview.gif' : 'menu-bg-preview.gif');
}

function getQuickJoinPreviewVideoPath(serverId: string, kind: 'logo' | 'menu-bg', ext: 'mp4' | 'webm'): string {
  return path.join(
    assetsDirPath(getServerDir(serverId)),
    kind === 'logo' ? `logo-preview.${ext}` : `menu-bg-preview.${ext}`
  );
}

function getQuickJoinPreviewPosterPath(serverId: string, kind: 'logo' | 'menu-bg'): string {
  return path.join(assetsDirPath(getServerDir(serverId)), kind === 'logo' ? 'logo-poster.jpg' : 'menu-bg-poster.jpg');
}

function clearPreviewFiles(serverId: string, kind: 'logo' | 'menu-bg') {
  for (const p of [
    getQuickJoinPreviewGifPath(serverId, kind),
    getQuickJoinPreviewVideoPath(serverId, kind, 'mp4'),
    getQuickJoinPreviewVideoPath(serverId, kind, 'webm'),
    getQuickJoinPreviewPosterPath(serverId, kind),
  ]) {
    try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {}
  }
}

function readQuickJoinAnimMeta(serverId: string, kind: 'logo' | 'menu-bg'): QuickJoinAnimMeta | null {
  try {
    const p = getQuickJoinAnimMetaPath(serverId, kind);
    if (!fs.existsSync(p)) return null;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    const fc = Number(raw.frameCount || 0);
    const fw = Number(raw.frameWidth || 0);
    const fh = Number(raw.frameHeight || 0);
    if (!Number.isInteger(fc) || fc < 2 || fw <= 0 || fh <= 0 || !Array.isArray(raw.delaysMs)) return null;
    const cols = Math.max(1, Math.min(fc, Math.round(Number(raw.cols) || 1)));
    const rows = Math.max(1, Math.round(Number(raw.rows) || Math.ceil(fc / cols)));
    return {
      frameWidth: fw,
      frameHeight: fh,
      frameCount: fc,
      cols,
      rows,
      delaysMs: raw.delaysMs.map((d: unknown) => Math.max(20, Math.min(5000, Math.round(Number(d) || 100)))),
    };
  } catch {
    return null;
  }
}

function fileHash(filePath: string): string {
  try {
    if (!fs.existsSync(filePath)) return '';
    return crypto.createHash('sha1').update(fs.readFileSync(filePath)).digest('hex').slice(0, 12);
  } catch {
    return '';
  }
}

export function saveQuickJoinAsset(
  server: ServerInstance,
  kind: 'logo' | 'menu-bg',
  dataUrl: string,
  animMeta?: QuickJoinAnimMeta | null,
  previewGifDataUrl?: string | null,
  previewVideoDataUrl?: string | null,
  previewPosterDataUrl?: string | null
): { ok: boolean; error?: string } {
  const m = String(dataUrl || '').match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) {
    return { ok: false, error: 'Image must be a valid PNG or JPEG data URL.' };
  }
  const mime = m[1];
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 24 || buf.length > 12 * 1024 * 1024) {
    return { ok: false, error: 'Encoded asset size must be under 12 MB.' };
  }
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if ((mime === 'png' && !isPng) || (mime === 'jpeg' && !isJpeg)) {
    return { ok: false, error: 'Uploaded file is not a valid image.' };
  }
  const serverDir = getServerDir(server.id);
  fs.mkdirSync(assetsDirPath(serverDir), { recursive: true });
  fs.writeFileSync(getQuickJoinAssetPath(server.id, kind), buf);

  const animPath = getQuickJoinAnimMetaPath(server.id, kind);
  const previewPath = getQuickJoinPreviewGifPath(server.id, kind);
  if (animMeta && animMeta.frameCount >= 2 && animMeta.frameWidth > 0 && animMeta.frameHeight > 0 && Array.isArray(animMeta.delaysMs)) {
    const fc = Math.round(animMeta.frameCount);
    const cols = Math.max(1, Math.min(fc, Math.round(Number(animMeta.cols) || 1)));
    const rows = Math.max(1, Math.round(Number(animMeta.rows) || Math.ceil(fc / cols)));
    const cleanMeta: QuickJoinAnimMeta = {
      frameWidth: Math.round(animMeta.frameWidth),
      frameHeight: Math.round(animMeta.frameHeight),
      frameCount: fc,
      cols,
      rows,
      delaysMs: animMeta.delaysMs.slice(0, fc).map((d) => Math.max(20, Math.min(5000, Math.round(Number(d) || 100)))),
    };
    while (cleanMeta.delaysMs.length < cleanMeta.frameCount) cleanMeta.delaysMs.push(100);
    fs.writeFileSync(animPath, JSON.stringify(cleanMeta), 'utf8');
  } else {
    try { if (fs.existsSync(animPath)) fs.unlinkSync(animPath); } catch {}
  }

  clearPreviewFiles(server.id, kind);
  if (previewGifDataUrl && /^data:image\/gif;base64,[A-Za-z0-9+/=]+$/.test(previewGifDataUrl)) {
    const gBuf = Buffer.from(previewGifDataUrl.slice('data:image/gif;base64,'.length), 'base64');
    if (gBuf.length <= 6 * 1024 * 1024) {
      fs.writeFileSync(previewPath, gBuf);
    }
  } else if (previewVideoDataUrl) {
    const vm = String(previewVideoDataUrl).match(/^data:video\/(mp4|webm);base64,([A-Za-z0-9+/=]+)$/);
    if (vm) {
      const ext = vm[1] === 'webm' ? 'webm' : 'mp4';
      const vBuf = Buffer.from(vm[2], 'base64');
      if (vBuf.length <= 6 * 1024 * 1024) {
        fs.writeFileSync(getQuickJoinPreviewVideoPath(server.id, kind, ext), vBuf);
      }
    }
  } else if (previewPosterDataUrl) {
    const pm = String(previewPosterDataUrl).match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
    if (pm) {
      const pBuf = Buffer.from(pm[1], 'base64');
      if (pBuf.length > 24 && pBuf.length <= 1024 * 1024) {
        fs.writeFileSync(getQuickJoinPreviewPosterPath(server.id, kind), pBuf);
      }
    }
  }

  const cfg = readQuickJoinConfig(server);
  if (kind === 'logo') cfg.hasLogoImage = true;
  else cfg.hasMenuBgImage = true;
  writeQuickJoinConfig(serverDir, cfg);
  return { ok: true };
}

export function removeQuickJoinAsset(server: ServerInstance, kind: 'logo' | 'menu-bg') {
  for (const p of [
    getQuickJoinAssetPath(server.id, kind),
    getQuickJoinAnimMetaPath(server.id, kind),
  ]) {
    try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {}
  }
  clearPreviewFiles(server.id, kind);
  const serverDir = getServerDir(server.id);
  const cfg = readQuickJoinConfig(server);
  if (kind === 'logo') cfg.hasLogoImage = false;
  else cfg.hasMenuBgImage = false;
  writeQuickJoinConfig(serverDir, cfg);
}

export function readQuickJoinAssetDataUrl(server: ServerInstance, kind: 'logo' | 'menu-bg'): string | null {
  try {
    const mp4Path = getQuickJoinPreviewVideoPath(server.id, kind, 'mp4');
    if (fs.existsSync(mp4Path)) {
      return `data:video/mp4;base64,${fs.readFileSync(mp4Path).toString('base64')}`;
    }
    const webmPath = getQuickJoinPreviewVideoPath(server.id, kind, 'webm');
    if (fs.existsSync(webmPath)) {
      return `data:video/webm;base64,${fs.readFileSync(webmPath).toString('base64')}`;
    }
    const gifPath = getQuickJoinPreviewGifPath(server.id, kind);
    if (fs.existsSync(gifPath)) {
      return `data:image/gif;base64,${fs.readFileSync(gifPath).toString('base64')}`;
    }
    const posterPath = getQuickJoinPreviewPosterPath(server.id, kind);
    if (fs.existsSync(posterPath)) {
      return `data:image/jpeg;base64,${fs.readFileSync(posterPath).toString('base64')}`;
    }
    const p = getQuickJoinAssetPath(server.id, kind);
    if (!fs.existsSync(p)) return null;
    const buf = fs.readFileSync(p);
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    return `data:image/${isJpeg ? 'jpeg' : 'png'};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

function defaultConfig(server: ServerInstance): QuickJoinModConfig {
  const cleanName = (server.name || 'SERVER').replace(/[^\x20-\x7E]/g, '').trim() || 'SERVER';
  return {
    enabled: false,
    label: `JOIN ${cleanName.toUpperCase()}`.slice(0, 32),
    host: '',
    port: Number(server.settings?.ServerPort || 7777),
    password: '',
    includePassword: false,
    showAddress: true,
    autoSelectFirstPlayer: false,
    showChangeCharacterButton: true,
    buttonPosition: 'bottom-center',
    fontStyle: 'default',
    logoText: '',
    hasLogoImage: false,
    hasMenuBgImage: false,
    menuTint: '',
    version: '1.0.0',
    lastBuiltAt: null,
    lastBuiltHash: '',
  };
}

function bumpPatchVersion(ver: string): string {
  const parts = String(ver || '1.0.0').split('.').map((n) => Number.parseInt(n, 10));
  const major = Number.isFinite(parts[0]) ? parts[0] : 1;
  const minor = Number.isFinite(parts[1]) ? parts[1] : 0;
  const patch = Number.isFinite(parts[2]) ? parts[2] : 0;
  return `${major}.${minor}.${patch + 1}`;
}

function normalizeHexColor(val: string): string {
  const clean = String(val || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(clean) ? clean.toLowerCase() : '';
}

function configHash(serverId: string, cfg: QuickJoinModConfig): string {
  return JSON.stringify({
    label: cfg.label,
    host: cfg.host,
    port: cfg.port,
    password: cfg.includePassword ? cfg.password : '',
    showAddress: cfg.showAddress,
    autoSelectFirstPlayer: cfg.autoSelectFirstPlayer,
    showChangeCharacterButton: cfg.showChangeCharacterButton,
    buttonPosition: cfg.buttonPosition,
    fontStyle: cfg.fontStyle,
    logoText: cfg.logoText,
    menuTint: cfg.menuTint,
    logoHash: cfg.hasLogoImage ? fileHash(getQuickJoinAssetPath(serverId, 'logo')) + ':' + fileHash(getQuickJoinAnimMetaPath(serverId, 'logo')) : '',
    bgHash: cfg.hasMenuBgImage ? fileHash(getQuickJoinAssetPath(serverId, 'menu-bg')) + ':' + fileHash(getQuickJoinAnimMetaPath(serverId, 'menu-bg')) : '',
  });
}

function csStringLiteral(value: string): string {
  const escaped = String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '')
    .replace(/\n/g, ' ');
  return `"${escaped}"`;
}

function parseAddressAndPort(rawHost: string, fallbackPort: number): { host: string; port: number } {
  const trimmed = String(rawHost || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  const m = trimmed.match(/^(.+):(\d{1,5})$/);
  if (m) {
    const p = Number(m[2]);
    if (Number.isInteger(p) && p >= 1 && p <= 65535) {
      return { host: m[1].trim(), port: p };
    }
  }
  return { host: trimmed, port: Number.isInteger(fallbackPort) && fallbackPort >= 1 && fallbackPort <= 65535 ? fallbackPort : 7777 };
}

export function readQuickJoinConfig(server: ServerInstance): QuickJoinModConfig {
  const serverDir = getServerDir(server.id);
  const file = configFilePath(serverDir);
  const base = defaultConfig(server);
  try {
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const pos = VALID_POSITIONS.has(raw.buttonPosition) ? raw.buttonPosition : base.buttonPosition;
      const font = VALID_FONTS.has(raw.fontStyle) ? raw.fontStyle : base.fontStyle;
      return {
        ...base,
        ...raw,
        port: Number(raw.port) || base.port,
        buttonPosition: pos,
        fontStyle: font,
        logoText: String(raw.logoText || '').replace(/[^\x20-\x7E]/g, '').trim().slice(0, 32),
        menuTint: normalizeHexColor(raw.menuTint),
        autoSelectFirstPlayer: Boolean(raw.autoSelectFirstPlayer),
        showChangeCharacterButton: raw.showChangeCharacterButton !== false,
        hasLogoImage: fs.existsSync(getQuickJoinAssetPath(server.id, 'logo')),
        hasMenuBgImage: fs.existsSync(getQuickJoinAssetPath(server.id, 'menu-bg')),
        version: /^\d+\.\d+\.\d+$/.test(String(raw.version || '')) ? String(raw.version) : '1.0.0',
      };
    }
  } catch {}
  base.hasLogoImage = fs.existsSync(getQuickJoinAssetPath(server.id, 'logo'));
  base.hasMenuBgImage = fs.existsSync(getQuickJoinAssetPath(server.id, 'menu-bg'));
  return base;
}

function writeQuickJoinConfig(serverDir: string, cfg: QuickJoinModConfig) {
  fs.mkdirSync(serverDir, { recursive: true });
  fs.writeFileSync(configFilePath(serverDir), JSON.stringify(cfg, null, 2), 'utf8');
}

function readEnabledJson(modsDir: string): string[] {
  const enabledPath = path.join(modsDir, 'enabled.json');
  try {
    if (!fs.existsSync(enabledPath)) return [];
    const parsed = JSON.parse(fs.readFileSync(enabledPath, 'utf8'));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function writeEnabledJson(modsDir: string, enabled: string[]) {
  fs.mkdirSync(modsDir, { recursive: true });
  fs.writeFileSync(path.join(modsDir, 'enabled.json'), JSON.stringify(enabled, null, 2), 'utf8');
}

export function setQuickJoinModEnabled(server: ServerInstance, enabled: boolean) {
  const modsDir = path.join(getServerDir(server.id), 'Mods');
  const list = readEnabledJson(modsDir);
  const has = list.includes(MOD_INTERNAL_NAME);
  if (enabled && !has) {
    list.push(MOD_INTERNAL_NAME);
    writeEnabledJson(modsDir, list);
  } else if (!enabled && has) {
    writeEnabledJson(modsDir, list.filter((m) => m !== MOD_INTERNAL_NAME));
  }
}

export function getQuickJoinModStatus(server: ServerInstance, lastBuildError = ''): QuickJoinModStatus {
  const serverDir = getServerDir(server.id);
  const modsDir = path.join(serverDir, 'Mods');
  const tmodPath = path.join(modsDir, `${MOD_INTERNAL_NAME}.tmod`);
  const pendingPath = `${tmodPath}.pending`;
  const cfg = readQuickJoinConfig(server);
  const enabledList = readEnabledJson(modsDir);
  const tmodExists = fs.existsSync(tmodPath) || fs.existsSync(pendingPath);
  const pendingBuild = fs.existsSync(pendingPath);
  const enabledInJson = enabledList.includes(MOD_INTERNAL_NAME);
  const serverRunning = processManager.isRunning(server.id);
  const supported = server.engine === 'tmodloader';
  const currentHash = configHash(server.id, cfg);
  const dirty = cfg.enabled && (!tmodExists || currentHash !== cfg.lastBuiltHash);

  return {
    supported,
    unsupportedReason: supported
      ? ''
      : 'Quick-Join menu button mods (.tmod) are supported on tModLoader realms.',
    config: cfg,
    tmodExists,
    tmodPath,
    pendingBuild,
    enabledInJson,
    serverRunning,
    needsRestart: Boolean(serverRunning && (pendingBuild || dirty || (cfg.enabled && tmodExists))),
    lastBuildError,
  };
}

function hexToRgb(hex: string): [number, number, number] {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return [0, 0, 0];
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function generateQuickJoinSource(
  cfg: QuickJoinModConfig,
  hasLogoFile: boolean,
  hasBgFile: boolean,
  logoAnim: QuickJoinAnimMeta | null,
  bgAnim: QuickJoinAnimMeta | null
): { buildTxt: string; sourceCs: string } {
  const safeLabel = (cfg.label || 'JOIN SERVER').replace(/[^\x20-\x7E]/g, '').trim() || 'JOIN SERVER';
  const safeLogoText = (cfg.logoText || '').replace(/[^\x20-\x7E]/g, '').trim().slice(0, 32);
  const safeHost = (cfg.host || '127.0.0.1').trim();
  const safePort = Number.isInteger(cfg.port) && cfg.port >= 1 && cfg.port <= 65535 ? cfg.port : 7777;
  const safePassword = cfg.includePassword ? cfg.password || '' : '';
  const hasTint = /^#[0-9a-fA-F]{6}$/.test(cfg.menuTint);
  const [tintR, tintG, tintB] = hexToRgb(cfg.menuTint);
  const logoDelaysLit = logoAnim ? logoAnim.delaysMs.join(', ') : '100';
  const bgDelaysLit = bgAnim ? bgAnim.delaysMs.join(', ') : '100';
  const logoCols = logoAnim ? Math.max(1, logoAnim.cols || 1) : 1;
  const logoRows = logoAnim ? Math.max(1, logoAnim.rows || Math.ceil(logoAnim.frameCount / logoCols)) : 1;
  const bgCols = bgAnim ? Math.max(1, bgAnim.cols || 1) : 1;
  const bgRows = bgAnim ? Math.max(1, bgAnim.rows || Math.ceil(bgAnim.frameCount / bgCols)) : 1;

  const buildTxt = [
    `displayName = Quick Join: ${safeLabel}`,
    'author = TShocker',
    `version = ${cfg.version}`,
    'side = Both',
    'hideCode = true',
    'hideResources = true',
  ].join('\n');

  const sourceCs = `using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq.Expressions;
using System.Reflection;
using Terraria;
using Terraria.Audio;
using Terraria.GameContent;
using Terraria.ID;
using Terraria.Localization;
using Terraria.ModLoader;
using Terraria.UI.Chat;

namespace ${MOD_INTERNAL_NAME}
{
    public class ${MOD_INTERNAL_NAME} : Mod
    {
        public static byte[] ReadEmbedded(string name)
        {
            try
            {
                var mod = ModContent.GetInstance<${MOD_INTERNAL_NAME}>();
                if (mod != null && mod.FileExists(name))
                    return mod.GetFileBytes(name);
            }
            catch { }
            return null;
        }
    }

    public class QuickJoinSystem : ModSystem
    {
        private const string ButtonLabel = ${csStringLiteral(safeLabel)};
        private const string LogoText = ${csStringLiteral(safeLogoText)};
        private const string TargetHost = ${csStringLiteral(safeHost)};
        private const int TargetPort = ${safePort};
        private const string TargetPassword = ${csStringLiteral(safePassword)};
        private const string ButtonPos = ${csStringLiteral(cfg.buttonPosition)};
        private const string FontStyle = ${csStringLiteral(cfg.fontStyle)};
        private const bool ShowAddress = ${cfg.showAddress ? 'true' : 'false'};
        private const bool AutoSelectFirst = ${cfg.autoSelectFirstPlayer ? 'true' : 'false'};
        private const bool ShowChangeCharacter = ${cfg.showChangeCharacterButton ? 'true' : 'false'};
        private const bool HasLogoImg = ${hasLogoFile ? 'true' : 'false'};
        private const bool HasMenuBgImg = ${hasBgFile ? 'true' : 'false'};
        private const bool HasMenuTint = ${hasTint ? 'true' : 'false'};
        private const int TintR = ${tintR};
        private const int TintG = ${tintG};
        private const int TintB = ${tintB};
        private const int LogoFrameCount = ${logoAnim ? logoAnim.frameCount : 1};
        private const int LogoFrameW = ${logoAnim ? logoAnim.frameWidth : 0};
        private const int LogoFrameH = ${logoAnim ? logoAnim.frameHeight : 0};
        private const int LogoCols = ${logoCols};
        private const int LogoRows = ${logoRows};
        private static readonly int[] LogoDelaysMs = new[] { ${logoDelaysLit} };
        private const int BgFrameCount = ${bgAnim ? bgAnim.frameCount : 1};
        private const int BgFrameW = ${bgAnim ? bgAnim.frameWidth : 0};
        private const int BgFrameH = ${bgAnim ? bgAnim.frameHeight : 0};
        private const int BgCols = ${bgCols};
        private const int BgRows = ${bgRows};
        private static readonly int[] BgDelaysMs = new[] { ${bgDelaysLit} };

        private static QuickJoinSystem _instance;

        private bool _pendingJoin;
        private bool _sawCharSelect;
        private bool _skipAutoSelectOnce;
        private bool _skipSscAutoSelectOnce;
        private bool _waitingForCharSwitch;
        private bool _sscHookAttached;
        private Mod _sscMod;
        private MethodInfo _sscGetPid;
        private MethodInfo _tagGetString;
        private MethodInfo _tagGetList;
        private bool _wasHovered;
        private bool _wasChangeCharHovered;
        private bool _prevMouseLeft;
        private bool _prevOptsMouseLeft;
        private float _hoverScale = 1f;
        private bool _initAttempted;
        private bool _initOk;
        private bool _texturesAttempted;
        private object _customLogoTex;
        private int _logoW;
        private int _logoH;
        private object _customBgTex;
        private int _bgW;
        private int _bgH;
        private int _logoFrame;
        private float _logoTimerMs;
        private float _logoLastTime = -1f;
        private int _bgFrame;
        private float _bgTimerMs;
        private float _bgLastTime = -1f;
        private object[] _logoSrcRects;
        private object[] _bgSrcRects;
        private object _bgDstRect;
        private int _bgLastSw = -1;
        private int _bgLastSh = -1;
        private Action<object, object, object, object> _fastDrawRect;
        private Action<object, object, object, object, object> _fastDrawSrcRect;
        private readonly object[] _drawRectArgs = new object[3];
        private readonly object[] _drawSrcArgs = new object[4];

        // In-game Settings Menu seamless panel expansion state
        private bool _inIngameOptsDraw;
        private bool _expandedOuterBg;
        private float _optsExtraH;
        private float _optsOuterTop;
        private float _optsInnerTop;
        private LocalizedText _settingsMenuLoc;
        private FieldInfo _locValueField;

        // Corruption Spread + Glitch takeover state
        private int _leakPhase; // 0 = idle, 1 = corruption spreading, 2 = fade out
        private float _leakTimer;
        private const float LeakDuration = 3.40f;
        private const float FadeOutDuration = 0.42f;
        private int _originLeft;
        private int _originTop;
        private int _originW;
        private int _originH;
        private float[] _dripOffsets;
        private float[] _dripSpeeds;
        private float[] _topOffsets;
        private float[] _sideOffsets;
        private const int DripColumns = 56;
        private const int SideRows = 32;
        private Random _glitchRng = new Random(9021);

        // Cached reflection members (zero compile-time FNA/ReLogic/TerrariaHooks refs)
        private object _pixelTex;
        private object _titleFont;
        private object _subFont;
        private object _sbInstance;
        private MemberInfo _spriteBatchMember;
        private MemberInfo _uiScaleMatrixMember;
        private MethodInfo _sbBegin;
        private MethodInfo _sbEnd;
        private MethodInfo _sbDrawRect;
        private MethodInfo _sbDrawCustom;
        private MethodInfo _sbDrawSrcRect;
        private MethodInfo _fontMeasure;
        private MethodInfo _drawTextShadow;
        private MethodInfo _drawCursor;
        private int _drawCursorParamCount;
        private MethodInfo _drawThickCursor;
        private int _drawThickCursorParamCount;
        private MethodInfo _loadPlayers;
        private MethodInfo _selectPlayer;
        private MemberInfo _playerListMember;
        private MethodInfo _texFromStream;
        private PropertyInfo _texWidth;
        private PropertyInfo _texHeight;
        private object _graphicsDevice;
        private object _blendAlpha;
        private object _samplerPoint;
        private object _sortDeferred;
        private ConstructorInfo _rectCtor;
        private ConstructorInfo _vec2Ctor;
        private ConstructorInfo _colorCtor;
        private FieldInfo _vec2X;
        private FieldInfo _vec2Y;
        private object _zeroVec2;
        private object _whiteColor;
        private object _goldColor;
        private object _emeraldColor;
        private object _cyanColor;
        private object _corruptPurple;
        private object _corruptMagenta;
        private object _corruptDeep;
        private object _corruptVoid;
        private MethodInfo _colorLerp;
        private MethodInfo _colorMul;
        private MethodInfo _playSound;
        private int _playSoundParamCount;

        private static MemberInfo FindStaticMember(Type type, string name)
        {
            MemberInfo f = type.GetField(name, BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic);
            if (f != null) return f;
            return type.GetProperty(name, BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic);
        }

        private static object ReadStaticMember(MemberInfo m)
        {
            if (m is FieldInfo fi) return fi.GetValue(null);
            if (m is PropertyInfo pi) return pi.GetValue(null);
            return null;
        }

        private bool _logoHookAttached;
        private bool _hasAnyCustomLogo => HasLogoImg || !string.IsNullOrEmpty(LogoText);

        public override void Load()
        {
            if (Main.dedServ)
                return;
            _instance = this;

            MethodInfo drawMenu = typeof(Main).GetMethod(
                "DrawMenu",
                BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
            if (drawMenu != null)
            {
                ParameterInfo[] ps = drawMenu.GetParameters();
                if (ps.Length == 1)
                {
                    Type gameTimeType = ps[0].ParameterType;
                    Type origType = typeof(Action<,>).MakeGenericType(typeof(Main), gameTimeType);
                    Type hookType = typeof(Action<,,>).MakeGenericType(origType, typeof(Main), gameTimeType);
                    MethodInfo genericHook = typeof(QuickJoinSystem)
                        .GetMethod(nameof(OnDrawMenuTyped), BindingFlags.Static | BindingFlags.NonPublic)
                        .MakeGenericMethod(gameTimeType);
                    Delegate hook = Delegate.CreateDelegate(hookType, null, genericHook);
                    MonoModHooks.Add(drawMenu, hook);
                }
            }

            if (HasMenuBgImg || HasMenuTint)
            {
                MethodInfo drawBg = typeof(Main).GetMethod(
                    "DrawBG",
                    BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                if (drawBg != null && drawBg.GetParameters().Length == 0)
                {
                    MethodInfo bgHookMethod = typeof(QuickJoinSystem)
                        .GetMethod(nameof(OnDrawBGTyped), BindingFlags.Static | BindingFlags.NonPublic);
                    Delegate bgHook = Delegate.CreateDelegate(typeof(Action<Action<Main>, Main>), null, bgHookMethod);
                    MonoModHooks.Add(drawBg, bgHook);
                }
            }

            // Replace vanilla/tModLoader logo cleanly on ALL menu screens (Main Menu, Connecting/Receiving tile data, etc.)
            if (_hasAnyCustomLogo || ShowChangeCharacter)
            {
                try
                {
                    if (_hasAnyCustomLogo)
                    {
                        Type menuLoaderType = typeof(ModLoader).Assembly.GetType("Terraria.ModLoader.MenuLoader");
                        MethodInfo updateLogo = menuLoaderType?.GetMethod(
                            "UpdateAndDrawModMenu",
                            BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic);
                        if (updateLogo != null)
                        {
                            ParameterInfo[] lps = updateLogo.GetParameters();
                            if (lps.Length == 5 && lps[3].ParameterType == typeof(float) && lps[4].ParameterType == typeof(float))
                            {
                                Type t1 = lps[0].ParameterType;
                                Type t2 = lps[1].ParameterType;
                                Type t3 = lps[2].ParameterType;
                                Type origT = typeof(Action<,,,,>).MakeGenericType(t1, t2, t3, typeof(float), typeof(float));
                                Type hookT = typeof(Action<,,,,,>).MakeGenericType(origT, t1, t2, t3, typeof(float), typeof(float));
                                MethodInfo genericLogoHook = typeof(QuickJoinSystem)
                                    .GetMethod(nameof(OnUpdateAndDrawModMenuTyped), BindingFlags.Static | BindingFlags.NonPublic)
                                    .MakeGenericMethod(t1, t2, t3);
                                Delegate logoHook = Delegate.CreateDelegate(hookT, null, genericLogoHook);
                                MonoModHooks.Add(updateLogo, logoHook);
                                _logoHookAttached = true;
                            }
                        }
                    }
                }
                catch { }

                // Expand the vanilla Settings Menu outer blue panel seamlessly & suppress duplicate title / add Change Character button
                try
                {
                    if (_hasAnyCustomLogo || ShowChangeCharacter)
                    {
                        Type ingameOptsType = typeof(Main).Assembly.GetType("Terraria.IngameOptions");
                        MethodInfo drawOpts = ingameOptsType?.GetMethod(
                            "Draw",
                            BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic);
                        if (drawOpts != null)
                        {
                            ParameterInfo[] ops = drawOpts.GetParameters();
                            if (ops.Length == 2 && ops[0].ParameterType == typeof(Main))
                            {
                                Type sbT = ops[1].ParameterType;
                                Type origT = typeof(Action<,>).MakeGenericType(typeof(Main), sbT);
                                Type hookT = typeof(Action<,,>).MakeGenericType(origT, typeof(Main), sbT);
                                MethodInfo genericOptsHook = typeof(QuickJoinSystem)
                                    .GetMethod(nameof(OnIngameOptionsDrawTyped), BindingFlags.Static | BindingFlags.NonPublic)
                                    .MakeGenericMethod(sbT);
                                Delegate optsHook = Delegate.CreateDelegate(hookT, null, genericOptsHook);
                                MonoModHooks.Add(drawOpts, optsHook);
                            }
                        }

                        if (_hasAnyCustomLogo)
                        {
                            Type utilsType = typeof(Main).Assembly.GetType("Terraria.Utils");
                            if (utilsType != null)
                            {
                                foreach (MethodInfo um in utilsType.GetMethods(BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic))
                                {
                                    if (um.Name != "DrawInvBG") continue;
                                    ParameterInfo[] ups = um.GetParameters();
                                    if (ups.Length == 6
                                        && ups[1].ParameterType == typeof(float)
                                        && ups[2].ParameterType == typeof(float)
                                        && ups[3].ParameterType == typeof(float)
                                        && ups[4].ParameterType == typeof(float))
                                    {
                                        Type sbT = ups[0].ParameterType;
                                        Type colorT = ups[5].ParameterType;
                                        Type origT = typeof(Action<,,,,,>).MakeGenericType(sbT, typeof(float), typeof(float), typeof(float), typeof(float), colorT);
                                        Type hookT = typeof(Action<,,,,,,>).MakeGenericType(origT, sbT, typeof(float), typeof(float), typeof(float), typeof(float), colorT);
                                        MethodInfo genericBgHook = typeof(QuickJoinSystem)
                                            .GetMethod(nameof(OnDrawInvBGFloatTyped), BindingFlags.Static | BindingFlags.NonPublic)
                                            .MakeGenericMethod(sbT, colorT);
                                        Delegate invHook = Delegate.CreateDelegate(hookT, null, genericBgHook);
                                        MonoModHooks.Add(um, invHook);
                                        break;
                                    }
                                }
                            }
                            _settingsMenuLoc = Language.GetText("GameUI.SettingsMenu");
                            _locValueField = typeof(LocalizedText).GetField("_value", BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public);
                        }
                    }
                }
                catch { }
            }
        }

        public override void Unload()
        {
            _instance = null;
        }

        public override void PostSetupContent()
        {
            if (Main.dedServ || _sscHookAttached || !AutoSelectFirst)
                return;
            try
            {
                if (!ModLoader.TryGetMod("SSC", out Mod sscMod) || sscMod == null)
                    return;
                _sscMod = sscMod;
                Assembly sscAsm = sscMod.Code;
                if (sscAsm == null)
                    return;
                Type sscType = sscAsm.GetType("SSC.Core.SSC");
                Type viewerType = sscAsm.GetType("SSC.Core.ServerViewer");
                _sscGetPid = sscType?.GetMethod("GetPID", BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic);
                MethodInfo calcMethod = viewerType?.GetMethod("Calc", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                if (_sscGetPid == null || calcMethod == null)
                    return;

                ParameterInfo[] cps = calcMethod.GetParameters();
                if (cps.Length != 1)
                    return;
                Type tagType = cps[0].ParameterType;
                _tagGetString = tagType.GetMethod("GetString", BindingFlags.Instance | BindingFlags.Public, null, new[] { typeof(string) }, null);
                foreach (MethodInfo m in tagType.GetMethods(BindingFlags.Instance | BindingFlags.Public))
                {
                    if (m.Name == "Get" && m.IsGenericMethodDefinition && m.GetParameters().Length == 1 && m.GetParameters()[0].ParameterType == typeof(string))
                    {
                        Type listTagT = typeof(List<>).MakeGenericType(tagType);
                        _tagGetList = m.MakeGenericMethod(listTagT);
                        break;
                    }
                }
                if (_tagGetString == null || _tagGetList == null)
                    return;

                Type origT = typeof(Action<,>).MakeGenericType(viewerType, tagType);
                Type hookT = typeof(Action<,,>).MakeGenericType(origT, viewerType, tagType);
                MethodInfo genericHook = typeof(QuickJoinSystem)
                    .GetMethod(nameof(OnSscCalcTyped), BindingFlags.Static | BindingFlags.NonPublic)
                    .MakeGenericMethod(viewerType, tagType);
                Delegate hook = Delegate.CreateDelegate(hookT, null, genericHook);
                MonoModHooks.Add(calcMethod, hook);
                _sscHookAttached = true;
            }
            catch { }
        }

        private static void OnSscCalcTyped<TSelf, TTag>(Action<TSelf, TTag> orig, TSelf self, TTag tag)
        {
            orig(self, tag);
            try
            {
                QuickJoinSystem inst = _instance;
                if (inst == null || !AutoSelectFirst || Main.netMode != 1 || inst._sscMod == null || tag == null)
                    return;
                if (inst._skipSscAutoSelectOnce)
                {
                    // Player intentionally clicked Change Character in Settings — let them choose a new main!
                    inst._skipSscAutoSelectOnce = false;
                    return;
                }
                string pid = inst._sscGetPid?.Invoke(null, null) as string;
                if (string.IsNullOrEmpty(pid))
                    return;
                object rawList = inst._tagGetList?.Invoke(tag, new object[] { pid });
                IList list = rawList as IList;
                if (list == null || list.Count == 0)
                    return;

                string preferred = LoadLastPlayerName();
                string chosen = null;
                string firstValid = null;
                foreach (object entry in list)
                {
                    if (entry == null) continue;
                    string cName = inst._tagGetString?.Invoke(entry, new object[] { "name" }) as string;
                    if (string.IsNullOrWhiteSpace(cName)) continue;
                    firstValid ??= cName;
                    if (!string.IsNullOrEmpty(preferred) && string.Equals(cName, preferred, StringComparison.OrdinalIgnoreCase))
                    {
                        chosen = cName;
                        break;
                    }
                }
                chosen ??= firstValid;
                if (string.IsNullOrWhiteSpace(chosen))
                    return;

                SaveLastPlayerName(chosen);
                ModPacket pkt = inst._sscMod.GetPacket(256);
                pkt.Write((byte)2); // SSC.Core.MessageID.GoGoSSC
                pkt.Write(pid);
                pkt.Write(chosen);
                pkt.Send(-1, -1);
            }
            catch { }
        }

        private static void OnDrawInvBGFloatTyped<TSb, TColor>(
            Action<TSb, float, float, float, float, TColor> orig,
            TSb sb, float x, float y, float w, float h, TColor c)
        {
            QuickJoinSystem inst = _instance;
            if (inst != null && inst._inIngameOptsDraw && !inst._expandedOuterBg)
            {
                inst._expandedOuterBg = true;
                float extra = inst._optsExtraH;
                float newY = Math.Max(6f, y - extra);
                float applied = y - newY;
                inst._optsOuterTop = newY;
                orig(sb, x, newY, w, h + applied, c);
                return;
            }
            orig(sb, x, y, w, h, c);
        }

        private static void OnUpdateAndDrawModMenuTyped<T1, T2, T3>(
            Action<T1, T2, T3, float, float> orig,
            T1 spriteBatch, T2 gameTime, T3 color, float p4, float p5)
        {
            if (_instance != null && _instance._hasAnyCustomLogo)
            {
                // Pass 0f for float args (logoScale / logoRotation) so the old tModLoader logo is completely hidden!
                orig(spriteBatch, gameTime, color, 0f, 0f);
                _instance.HandleMenuLogoDraw(spriteBatch);
                return;
            }
            orig(spriteBatch, gameTime, color, p4, p5);
        }

        private static void OnIngameOptionsDrawTyped<TSb>(Action<Main, TSb> orig, Main mainInstance, TSb spriteBatch)
        {
            QuickJoinSystem inst = _instance;
            if (inst == null || (!inst._hasAnyCustomLogo && !ShowChangeCharacter) || !Main.ingameOptionsWindow || Main.gameMenu)
            {
                orig(mainInstance, spriteBatch);
                return;
            }

            float innerTop = Main.screenHeight * 0.5f - 240f;
            float outerTop = innerTop - 20f;
            inst._optsInnerTop = innerTop;
            if (inst._hasAnyCustomLogo)
            {
                float targetHeaderH = inst.ComputeSettingsHeaderHeight();
                float extra = Math.Max(0f, targetHeaderH - 36f);
                inst._optsExtraH = extra;
                inst._optsOuterTop = Math.Max(6f, outerTop - extra);
                inst._expandedOuterBg = false;
                inst._inIngameOptsDraw = true;
            }
            else
            {
                inst._optsOuterTop = outerTop;
                inst._inIngameOptsDraw = false;
            }

            // Suppress vanilla "Settings Menu" text cleanly when custom logo owns header
            string savedTitle = null;
            bool suppressedTitle = false;
            try
            {
                if (inst._hasAnyCustomLogo && inst._settingsMenuLoc != null && inst._locValueField != null)
                {
                    savedTitle = inst._locValueField.GetValue(inst._settingsMenuLoc) as string;
                    inst._locValueField.SetValue(inst._settingsMenuLoc, "");
                    suppressedTitle = true;
                }
                orig(mainInstance, spriteBatch);
            }
            finally
            {
                inst._inIngameOptsDraw = false;
                if (suppressedTitle)
                {
                    try { inst._locValueField.SetValue(inst._settingsMenuLoc, savedTitle ?? "Settings Menu"); } catch { }
                }
            }

            inst.HandleInGameSettingsLogoDraw(spriteBatch);
        }

        private static void OnDrawBGTyped(Action<Main> orig, Main self)
        {
            orig(self);
            _instance?.HandleAfterDrawBG();
        }

        private static void OnDrawMenuTyped<TGameTime>(Action<Main, TGameTime> orig, Main self, TGameTime gameTime)
        {
            orig(self, gameTime);
            _instance?.HandleAfterDrawMenu();
        }

        private bool EnsureGraphicsReady()
        {
            if (_initAttempted)
                return _initOk;
            _initAttempted = true;

            try
            {
                Assembly fna = null;
                Assembly relogic = null;
                foreach (Assembly a in AppDomain.CurrentDomain.GetAssemblies())
                {
                    string n = a.GetName().Name;
                    if (n == "FNA") fna = a;
                    else if (n == "ReLogic") relogic = a;
                }
                if (fna == null || relogic == null)
                    return false;

                Type colorT = fna.GetType("Microsoft.Xna.Framework.Color");
                Type rectT = fna.GetType("Microsoft.Xna.Framework.Rectangle");
                Type vec2T = fna.GetType("Microsoft.Xna.Framework.Vector2");
                Type matrixT = fna.GetType("Microsoft.Xna.Framework.Matrix");
                Type sbT = fna.GetType("Microsoft.Xna.Framework.Graphics.SpriteBatch");
                Type texT = fna.GetType("Microsoft.Xna.Framework.Graphics.Texture2D");
                Type gdT = fna.GetType("Microsoft.Xna.Framework.Graphics.GraphicsDevice");
                Type sortT = fna.GetType("Microsoft.Xna.Framework.Graphics.SpriteSortMode");
                Type blendT = fna.GetType("Microsoft.Xna.Framework.Graphics.BlendState");
                Type samplerT = fna.GetType("Microsoft.Xna.Framework.Graphics.SamplerState");
                Type depthT = fna.GetType("Microsoft.Xna.Framework.Graphics.DepthStencilState");
                Type rastT = fna.GetType("Microsoft.Xna.Framework.Graphics.RasterizerState");
                Type effT = fna.GetType("Microsoft.Xna.Framework.Graphics.Effect");
                Type fontT = relogic.GetType("ReLogic.Graphics.DynamicSpriteFont");

                if (colorT == null || rectT == null || vec2T == null || sbT == null || texT == null || fontT == null)
                    return false;

                _spriteBatchMember = FindStaticMember(typeof(Main), "spriteBatch");
                _uiScaleMatrixMember = FindStaticMember(typeof(Main), "UIScaleMatrix");

                if (sortT != null && blendT != null && samplerT != null && depthT != null && rastT != null && effT != null && matrixT != null)
                {
                    _sbBegin = sbT.GetMethod("Begin", new[] { sortT, blendT, samplerT, depthT, rastT, effT, matrixT });
                    _sbEnd = sbT.GetMethod("End", Type.EmptyTypes);
                    _sortDeferred = Enum.Parse(sortT, "Deferred");
                    _blendAlpha = ReadStaticMember(FindStaticMember(blendT, "AlphaBlend"));
                    _samplerPoint = ReadStaticMember(FindStaticMember(samplerT, "PointClamp"));
                }

                _sbDrawRect = sbT.GetMethod("Draw", new[] { texT, rectT, colorT });
                _sbDrawCustom = _sbDrawRect;
                Type nullableRectT = typeof(Nullable<>).MakeGenericType(rectT);
                _sbDrawSrcRect = sbT.GetMethod("Draw", new[] { texT, rectT, nullableRectT, colorT });

                // Compile fast native-speed delegates to eliminate per-frame reflection lag on animated backgrounds!
                try
                {
                    if (_sbDrawRect != null)
                    {
                        var pSb = Expression.Parameter(typeof(object), "sb");
                        var pTex = Expression.Parameter(typeof(object), "tex");
                        var pDst = Expression.Parameter(typeof(object), "dst");
                        var pCol = Expression.Parameter(typeof(object), "col");
                        var call = Expression.Call(
                            Expression.Convert(pSb, sbT),
                            _sbDrawRect,
                            Expression.Convert(pTex, texT),
                            Expression.Convert(pDst, rectT),
                            Expression.Convert(pCol, colorT));
                        _fastDrawRect = Expression.Lambda<Action<object, object, object, object>>(call, pSb, pTex, pDst, pCol).Compile();
                    }
                    if (_sbDrawSrcRect != null)
                    {
                        var pSb = Expression.Parameter(typeof(object), "sb");
                        var pTex = Expression.Parameter(typeof(object), "tex");
                        var pDst = Expression.Parameter(typeof(object), "dst");
                        var pSrc = Expression.Parameter(typeof(object), "src");
                        var pCol = Expression.Parameter(typeof(object), "col");
                        var call = Expression.Call(
                            Expression.Convert(pSb, sbT),
                            _sbDrawSrcRect,
                            Expression.Convert(pTex, texT),
                            Expression.Convert(pDst, rectT),
                            Expression.Convert(pSrc, nullableRectT),
                            Expression.Convert(pCol, colorT));
                        _fastDrawSrcRect = Expression.Lambda<Action<object, object, object, object, object>>(call, pSb, pTex, pDst, pSrc, pCol).Compile();
                    }
                }
                catch { }
                if (gdT != null)
                {
                    _texFromStream = texT.GetMethod("FromStream", new[] { gdT, typeof(Stream) });
                    _texWidth = texT.GetProperty("Width");
                    _texHeight = texT.GetProperty("Height");
                    object gdm = ReadStaticMember(FindStaticMember(typeof(Main), "graphics"));
                    if (gdm != null)
                        _graphicsDevice = gdm.GetType().GetProperty("GraphicsDevice")?.GetValue(gdm);
                }

                _fontMeasure = fontT.GetMethod("MeasureString", new[] { typeof(string) });
                _drawTextShadow = typeof(ChatManager).GetMethod(
                    "DrawColorCodedStringWithShadow",
                    BindingFlags.Static | BindingFlags.Public,
                    null,
                    new[] { sbT, fontT, typeof(string), vec2T, colorT, typeof(float), vec2T, vec2T, typeof(float), typeof(float) },
                    null);

                _rectCtor = rectT.GetConstructor(new[] { typeof(int), typeof(int), typeof(int), typeof(int) });
                _vec2Ctor = vec2T.GetConstructor(new[] { typeof(float), typeof(float) });
                _colorCtor = colorT.GetConstructor(new[] { typeof(int), typeof(int), typeof(int), typeof(int) });
                _vec2X = vec2T.GetField("X", BindingFlags.Instance | BindingFlags.Public);
                _vec2Y = vec2T.GetField("Y", BindingFlags.Instance | BindingFlags.Public);
                _zeroVec2 = ReadStaticMember(FindStaticMember(vec2T, "Zero"));
                _whiteColor = ReadStaticMember(FindStaticMember(colorT, "White"));
                _goldColor = _colorCtor.Invoke(new object[] { 255, 210, 76, 255 });
                _emeraldColor = _colorCtor.Invoke(new object[] { 38, 232, 152, 255 });
                _cyanColor = _colorCtor.Invoke(new object[] { 64, 224, 255, 255 });
                _corruptPurple = _colorCtor.Invoke(new object[] { 138, 56, 255, 255 });
                _corruptMagenta = _colorCtor.Invoke(new object[] { 224, 68, 255, 255 });
                _corruptDeep = _colorCtor.Invoke(new object[] { 42, 14, 68, 255 });
                _corruptVoid = _colorCtor.Invoke(new object[] { 8, 4, 14, 255 });
                _colorLerp = colorT.GetMethod("Lerp", new[] { colorT, colorT, typeof(float) });
                _colorMul = colorT.GetMethod("op_Multiply", new[] { colorT, typeof(float) });

                foreach (MethodInfo m in typeof(SoundEngine).GetMethods(BindingFlags.Static | BindingFlags.Public))
                {
                    if (m.Name != "PlaySound") continue;
                    ParameterInfo[] mps = m.GetParameters();
                    if (mps.Length >= 1 && mps[0].ParameterType.Name.Contains("SoundStyle"))
                    {
                        if (_playSound == null || mps.Length < _playSoundParamCount)
                        {
                            _playSound = m;
                            _playSoundParamCount = mps.Length;
                        }
                    }
                }

                _playerListMember = FindStaticMember(typeof(Main), "PlayerList");
                foreach (MethodInfo m in typeof(Main).GetMethods(BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic))
                {
                    if (m.Name == "DrawCursor")
                    {
                        ParameterInfo[] mps = m.GetParameters();
                        if (mps.Length >= 1 && mps.Length <= 2 && mps[0].ParameterType == vec2T)
                        {
                            if (_drawCursor == null || mps.Length < _drawCursorParamCount)
                            {
                                _drawCursor = m;
                                _drawCursorParamCount = mps.Length;
                            }
                        }
                    }
                    else if (m.Name == "DrawThickCursor")
                    {
                        ParameterInfo[] mps = m.GetParameters();
                        if (mps.Length <= 1 && (mps.Length == 0 || mps[0].ParameterType == typeof(bool)))
                        {
                            if (_drawThickCursor == null || mps.Length < _drawThickCursorParamCount)
                            {
                                _drawThickCursor = m;
                                _drawThickCursorParamCount = mps.Length;
                            }
                        }
                    }
                    else if (m.Name == "LoadPlayers" && m.GetParameters().Length == 0)
                    {
                        _loadPlayers = m;
                    }
                    else if (m.Name == "SelectPlayer" && m.GetParameters().Length == 1)
                    {
                        _selectPlayer = m;
                    }
                }

                _dripOffsets = new float[DripColumns];
                _dripSpeeds = new float[DripColumns];
                _topOffsets = new float[DripColumns];
                _sideOffsets = new float[SideRows];
                Random rng = new Random(1337);
                for (int i = 0; i < DripColumns; i++)
                {
                    float distFromCenter = Math.Abs((i + 0.5f) / DripColumns - 0.5f) * 2f;
                    _dripOffsets[i] = (float)(rng.NextDouble() * 0.24) + distFromCenter * 0.14f;
                    _dripSpeeds[i] = 0.85f + (float)(rng.NextDouble() * 0.65);
                    _topOffsets[i] = (float)(rng.NextDouble() * 0.24) + distFromCenter * 0.12f;
                }
                for (int i = 0; i < SideRows; i++)
                    _sideOffsets[i] = (float)(rng.NextDouble() * 0.22);

                _initOk = _spriteBatchMember != null && _sbDrawRect != null && _fontMeasure != null && _drawTextShadow != null && _rectCtor != null && _vec2Ctor != null && _colorCtor != null && _colorLerp != null && _colorMul != null;
                return _initOk;
            }
            catch
            {
                return false;
            }
        }

        private void EnsureCustomTextures()
        {
            if (_texturesAttempted || !_initOk || _texFromStream == null || _graphicsDevice == null)
                return;
            _texturesAttempted = true;

            try
            {
                if (HasLogoImg)
                {
                    byte[] bytes = ${MOD_INTERNAL_NAME}.ReadEmbedded("custom-logo.bin");
                    if (bytes != null && bytes.Length > 24)
                    {
                        using (var ms = new MemoryStream(bytes))
                        {
                            _customLogoTex = _texFromStream.Invoke(null, new object[] { _graphicsDevice, ms });
                            if (_customLogoTex != null)
                            {
                                _logoW = (int)(_texWidth?.GetValue(_customLogoTex) ?? 1);
                                _logoH = (int)(_texHeight?.GetValue(_customLogoTex) ?? 1);
                                if (LogoFrameCount > 1 && LogoFrameW > 0 && LogoFrameH > 0)
                                    _logoSrcRects = BuildFrameRects(_logoW, LogoFrameW, LogoFrameH, LogoFrameCount, LogoCols);
                            }
                        }
                    }
                }
                if (HasMenuBgImg)
                {
                    byte[] bytes = ${MOD_INTERNAL_NAME}.ReadEmbedded("custom-menu-bg.bin");
                    if (bytes != null && bytes.Length > 24)
                    {
                        using (var ms = new MemoryStream(bytes))
                        {
                            _customBgTex = _texFromStream.Invoke(null, new object[] { _graphicsDevice, ms });
                            if (_customBgTex != null)
                            {
                                _bgW = (int)(_texWidth?.GetValue(_customBgTex) ?? 1);
                                _bgH = (int)(_texHeight?.GetValue(_customBgTex) ?? 1);
                                if (BgFrameCount > 1 && BgFrameW > 0 && BgFrameH > 0)
                                    _bgSrcRects = BuildFrameRects(_bgW, BgFrameW, BgFrameH, BgFrameCount, BgCols);
                            }
                        }
                    }
                }
            }
            catch { }
        }

        private object[] BuildFrameRects(int texW, int frameW, int frameH, int frameCount, int cols)
        {
            int effectiveCols = Math.Max(1, cols);
            if (effectiveCols * frameW > texW + 2)
                effectiveCols = 1;
            var arr = new object[frameCount];
            for (int i = 0; i < frameCount; i++)
            {
                int cx = (i % effectiveCols) * frameW;
                int cy = (i / effectiveCols) * frameH;
                arr[i] = _rectCtor.Invoke(new object[] { cx, cy, frameW, frameH });
            }
            return arr;
        }

        private int AdvanceAnimFrame(ref int frame, ref float timerMs, ref float lastTime, int count, int[] delays)
        {
            if (count <= 1) return 0;
            float now = Main.GlobalTimeWrappedHourly;
            if (lastTime < 0f) { lastTime = now; return frame; }
            float dt = now - lastTime;
            if (dt < 0f) dt += 3600f;
            lastTime = now;
            if (dt > 0.25f) dt = 0.016f;
            timerMs += dt * 1000f;
            int safety = 0;
            while (safety++ < 8)
            {
                int dur = (delays != null && frame < delays.Length && delays[frame] >= 20) ? delays[frame] : 100;
                if (timerMs < dur) break;
                timerMs -= dur;
                frame = (frame + 1) % count;
            }
            return frame;
        }

        private void DrawAnimatedTex(object sb, object tex, object dstRect, int frame, object[] cachedSrcRects, int frameCount)
        {
            if (frameCount > 1 && cachedSrcRects != null && frame >= 0 && frame < cachedSrcRects.Length)
            {
                object srcRect = cachedSrcRects[frame];
                if (_fastDrawSrcRect != null)
                {
                    _fastDrawSrcRect(sb, tex, dstRect, srcRect, _whiteColor);
                    return;
                }
                if (_sbDrawSrcRect != null)
                {
                    _drawSrcArgs[0] = tex;
                    _drawSrcArgs[1] = dstRect;
                    _drawSrcArgs[2] = srcRect;
                    _drawSrcArgs[3] = _whiteColor;
                    _sbDrawSrcRect.Invoke(sb, _drawSrcArgs);
                    return;
                }
            }
            if (_fastDrawRect != null)
            {
                _fastDrawRect(sb, tex, dstRect, _whiteColor);
                return;
            }
            _drawRectArgs[0] = tex;
            _drawRectArgs[1] = dstRect;
            _drawRectArgs[2] = _whiteColor;
            _sbDrawCustom.Invoke(sb, _drawRectArgs);
        }

        private void HandleAfterDrawBG()
        {
            try
            {
                if (!Main.gameMenu || !EnsureGraphicsReady()) return;
                EnsureCustomTextures();
                object sb = ReadStaticMember(_spriteBatchMember);
                if (sb == null) return;
                int sw = Main.screenWidth;
                int sh = Main.screenHeight;

                if (_customBgTex != null && _bgW > 0 && _bgH > 0)
                {
                    int srcW = BgFrameCount > 1 && BgFrameW > 0 ? BgFrameW : _bgW;
                    int srcH = BgFrameCount > 1 && BgFrameH > 0 ? BgFrameH : _bgH;
                    int f = AdvanceAnimFrame(ref _bgFrame, ref _bgTimerMs, ref _bgLastTime, BgFrameCount, BgDelaysMs);
                    if (_bgDstRect == null || sw != _bgLastSw || sh != _bgLastSh)
                    {
                        _bgLastSw = sw;
                        _bgLastSh = sh;
                        float scale = Math.Max((float)sw / srcW, (float)sh / srcH);
                        int dw = (int)Math.Ceiling(srcW * scale);
                        int dh = (int)Math.Ceiling(srcH * scale);
                        int dx = (sw - dw) / 2;
                        int dy = (sh - dh) / 2;
                        _bgDstRect = _rectCtor.Invoke(new object[] { dx, dy, dw, dh });
                    }
                    DrawAnimatedTex(sb, _customBgTex, _bgDstRect, f, _bgSrcRects, BgFrameCount);
                }

                if (HasMenuTint)
                {
                    _pixelTex ??= GetAssetValue(ReadStaticMember(FindStaticMember(typeof(TextureAssets), "MagicPixel")));
                    if (_pixelTex != null)
                        FillRect(sb, 0, 0, sw, sh, _colorCtor.Invoke(new object[] { TintR, TintG, TintB, 115 }));
                }
            }
            catch { }
        }

        private object GetAssetValue(object asset)
        {
            if (asset == null) return null;
            return asset.GetType().GetProperty("Value", BindingFlags.Instance | BindingFlags.Public)?.GetValue(asset);
        }

        private void HandleAfterDrawMenu()
        {
            try
            {
                if (!Main.gameMenu)
                {
                    _pendingJoin = false;
                    _sawCharSelect = false;
                    _leakPhase = 0;
                    return;
                }

                // Also make sure _loadPlayers / _selectPlayer / _playerListMember work even before menuMode == 0 finishes
                bool isCharSelectUi = Main.menuMode == 1
                    || (Main.menuMode == 888 && Main.MenuUI?.CurrentState?.GetType().Name == "UICharacterSelect");

                if (isCharSelectUi && !EnsureGraphicsReady())
                {
                    _prevMouseLeft = Main.mouseLeft;
                    return;
                }

                // Auto-select existing character on Multiplayer login when enabled (never intercepts Singleplayer or Change Character)
                if (AutoSelectFirst && Main.menuMultiplayer && isCharSelectUi && _leakPhase == 0 && !_skipAutoSelectOnce)
                {
                    if (TryAutoSelectFirstPlayer())
                    {
                        bool reconnectQuick = _waitingForCharSwitch || _pendingJoin;
                        _pendingJoin = false;
                        _sawCharSelect = false;
                        _waitingForCharSwitch = false;
                        if (reconnectQuick)
                            StartAutoConnect();
                        _prevMouseLeft = Main.mouseLeft;
                        return;
                    }
                }

                if (_pendingJoin || _waitingForCharSwitch)
                {
                    if (isCharSelectUi)
                    {
                        _sawCharSelect = true;
                        if (_leakPhase == 0)
                        {
                            _prevMouseLeft = Main.mouseLeft;
                            return;
                        }
                    }
                    else if (_sawCharSelect && Main.menuMode == 0)
                    {
                        _pendingJoin = false;
                        _sawCharSelect = false;
                        _waitingForCharSwitch = false;
                        _skipAutoSelectOnce = false;
                    }
                    else if (Main.menuMode == 12 || Main.menuMode == 13 || Main.menuMode == 14 || Main.menuMode == 882)
                    {
                        _pendingJoin = false;
                        _sawCharSelect = false;
                        _waitingForCharSwitch = false;
                        _skipAutoSelectOnce = false;
                        _leakPhase = 0;
                        StartAutoConnect();
                        _prevMouseLeft = Main.mouseLeft;
                        return;
                    }
                }
                else if (_skipAutoSelectOnce && Main.menuMode == 0)
                {
                    _skipAutoSelectOnce = false;
                }

                if (_leakPhase == 0 && Main.menuMode != 0)
                {
                    _wasHovered = false;
                    _prevMouseLeft = Main.mouseLeft;
                    return;
                }

                if (!EnsureGraphicsReady())
                {
                    _prevMouseLeft = Main.mouseLeft;
                    return;
                }
                EnsureCustomTextures();

                _pixelTex ??= GetAssetValue(ReadStaticMember(FindStaticMember(typeof(TextureAssets), "MagicPixel")));
                _titleFont ??= GetAssetValue(ReadStaticMember(FindStaticMember(typeof(FontAssets), "DeathText")));
                _subFont ??= GetAssetValue(ReadStaticMember(FindStaticMember(typeof(FontAssets), "MouseText")));
                _sbInstance = ReadStaticMember(_spriteBatchMember);
                object sb = _sbInstance;
                if (sb == null || _pixelTex == null || _titleFont == null || _subFont == null)
                {
                    _prevMouseLeft = Main.mouseLeft;
                    return;
                }

                bool began = false;
                try
                {
                    if (_sbBegin != null && _sbEnd != null && _uiScaleMatrixMember != null)
                    {
                        object matrix = ReadStaticMember(_uiScaleMatrixMember);
                        _sbBegin.Invoke(sb, new object[] { _sortDeferred, _blendAlpha, _samplerPoint, null, null, null, matrix });
                        began = true;
                    }

                    if (_leakPhase == 1)
                    {
                        DrawCorruptionGlitchAnimation(sb);
                    }
                    else if (_leakPhase == 2)
                    {
                        DrawLeakFadeOut(sb);
                    }
                    else if (Main.menuMode == 0)
                    {
                        if (!_logoHookAttached)
                            DrawCustomLogoOverlay(sb, false);
                        DrawFlashyButton(sb);
                    }

                    RedrawCursorOnTop();
                }
                finally
                {
                    if (began)
                    {
                        try { _sbEnd.Invoke(sb, null); } catch { }
                    }
                }

                _prevMouseLeft = Main.mouseLeft;
            }
            catch { }
        }

        private float ComputeSettingsHeaderHeight()
        {
            try
            {
                if (!EnsureGraphicsReady()) return 110f;
                EnsureCustomTextures();
                float maxAvail = Math.Max(64f, (Main.screenHeight * 0.5f - 240f) - 10f + 20f);
                if (_customLogoTex != null && _logoW > 0 && _logoH > 0)
                {
                    int srcW = LogoFrameCount > 1 && LogoFrameW > 0 ? LogoFrameW : _logoW;
                    int srcH = LogoFrameCount > 1 && LogoFrameH > 0 ? LogoFrameH : _logoH;
                    float maxW = Math.Min(460f, Main.screenWidth * 0.42f);
                    float maxH = Math.Min(138f, maxAvail);
                    float sc = Math.Min(maxW / srcW, maxH / srcH);
                    return Math.Max(48f, srcH * sc + 16f);
                }
                if (!string.IsNullOrEmpty(LogoText))
                    return 64f;
            }
            catch { }
            return 90f;
        }

        private void HandleMenuLogoDraw(object sb)
        {
            try
            {
                if (!Main.gameMenu || !EnsureGraphicsReady()) return;
                EnsureCustomTextures();
                _pixelTex ??= GetAssetValue(ReadStaticMember(FindStaticMember(typeof(TextureAssets), "MagicPixel")));
                _titleFont ??= GetAssetValue(ReadStaticMember(FindStaticMember(typeof(FontAssets), "DeathText")));
                _subFont ??= GetAssetValue(ReadStaticMember(FindStaticMember(typeof(FontAssets), "MouseText")));
                DrawCustomLogoOverlay(sb, false);
            }
            catch { }
        }

        private void HandleInGameSettingsLogoDraw(object sb)
        {
            try
            {
                if (!EnsureGraphicsReady()) return;
                EnsureCustomTextures();
                _pixelTex ??= GetAssetValue(ReadStaticMember(FindStaticMember(typeof(TextureAssets), "MagicPixel")));
                _titleFont ??= GetAssetValue(ReadStaticMember(FindStaticMember(typeof(FontAssets), "DeathText")));
                _subFont ??= GetAssetValue(ReadStaticMember(FindStaticMember(typeof(FontAssets), "MouseText")));
                if (_hasAnyCustomLogo)
                    DrawCustomLogoOverlay(sb, true);
                if (ShowChangeCharacter && Main.netMode == 1)
                    DrawChangeCharacterButton(sb);
                _prevOptsMouseLeft = Main.mouseLeft;
            }
            catch { }
        }

        private void DrawChangeCharacterButton(object sb)
        {
            if (sb == null || _pixelTex == null || _subFont == null) return;
            string label = "Change Character";
            Measure(_subFont, label, out float tw, out float th);
            int bw = Math.Max(148, (int)(tw * 0.85f) + 28);
            int bh = 32;
            // Anchor cleanly inside the top-right corner of the outer Settings panel (zero overlap with Settings rows!)
            float outerRight = Main.screenWidth * 0.5f + 355f;
            int bx = Math.Min(Main.screenWidth - bw - 14, (int)(outerRight - bw - 14));
            int by = (int)(_optsOuterTop + 12f);

            bool hovered = Main.mouseX >= bx && Main.mouseX <= bx + bw && Main.mouseY >= by && Main.mouseY <= by + bh;
            if (hovered && !_wasChangeCharHovered)
                PlayMenuSound(SoundID.MenuTick);
            _wasChangeCharHovered = hovered;

            if (hovered && Main.player != null && Main.myPlayer >= 0 && Main.myPlayer < Main.player.Length && Main.player[Main.myPlayer] != null)
                Main.player[Main.myPlayer].mouseInterface = true;

            object border = hovered ? _goldColor : _emeraldColor;
            object fill = _colorCtor.Invoke(new object[] { hovered ? 26 : 16, hovered ? 52 : 34, hovered ? 64 : 52, hovered ? 245 : 220 });
            FillRect(sb, bx - 2, by - 2, bw + 4, bh + 4, border);
            FillRect(sb, bx, by, bw, bh, fill);
            float tx = bx + (bw - tw * 0.85f) * 0.5f;
            float ty = by + (bh - th * 0.85f) * 0.5f + 3f;
            DrawText(sb, _subFont, label, tx, ty, hovered ? _goldColor : _whiteColor, 0.85f);

            bool justClicked = Main.mouseLeft && !_prevOptsMouseLeft && Main.hasFocus;
            if (hovered && justClicked)
            {
                PlayMenuSound(SoundID.MenuOpen);
                Main.ingameOptionsWindow = false;
                _skipAutoSelectOnce = true;
                _skipSscAutoSelectOnce = true;
                _waitingForCharSwitch = true;
                _sawCharSelect = false;
                try
                {
                    MethodInfo preQuit = typeof(ModLoader).Assembly
                        .GetType("Terraria.ModLoader.SystemLoader")
                        ?.GetMethod("PreSaveAndQuit", BindingFlags.Static | BindingFlags.Public);
                    preQuit?.Invoke(null, null);
                }
                catch { }
                try
                {
                    WorldGen.SaveAndQuit(() =>
                    {
                        Main.menuMultiplayer = true;
                        try { _loadPlayers?.Invoke(null, null); } catch { }
                        Main.menuMode = 1;
                    });
                }
                catch { }
            }
        }

        private void DrawCustomLogoOverlay(object sb, bool inGameSettings)
        {
            if (sb == null) return;
            if (_customLogoTex != null && _logoW > 0 && _logoH > 0)
            {
                int srcW = LogoFrameCount > 1 && LogoFrameW > 0 ? LogoFrameW : _logoW;
                int srcH = LogoFrameCount > 1 && LogoFrameH > 0 ? LogoFrameH : _logoH;
                int f = AdvanceAnimFrame(ref _logoFrame, ref _logoTimerMs, ref _logoLastTime, LogoFrameCount, LogoDelaysMs);

                if (inGameSettings)
                {
                    // Place logo cleanly inside the seamlessly expanded rounded blue Settings panel header!
                    float headingY = _optsInnerTop + 16f;
                    float headerTop = _optsOuterTop + 8f;
                    float availH = Math.Max(38f, (headingY - 6f) - headerTop);
                    float maxW = Math.Min(480f, Main.screenWidth * 0.44f);
                    float scale = Math.Min(maxW / srcW, availH / srcH);
                    int dw = Math.Max(1, (int)(srcW * scale));
                    int dh = Math.Max(1, (int)(srcH * scale));
                    int dx = (Main.screenWidth - dw) / 2;
                    int dy = (int)(headerTop + (availH - dh) * 0.5f);
                    object rect = _rectCtor.Invoke(new object[] { dx, dy, dw, dh });
                    DrawAnimatedTex(sb, _customLogoTex, rect, f, _logoSrcRects, LogoFrameCount);

                    // Draw "Settings Menu" ONCE cleanly between the logo and General / Volume (sub-panels start at _optsInnerTop + 50f)
                    if (_subFont != null)
                    {
                        string heading = "Settings Menu";
                        Measure(_subFont, heading, out float hw, out float _);
                        float hx = Main.screenWidth * 0.5f - hw * 0.96f * 0.5f;
                        DrawText(sb, _subFont, heading, hx, headingY, _whiteColor, 0.96f);
                    }
                    return;
                }

                float menuMaxW = Math.Min(760f, Main.screenWidth * 0.68f);
                float menuMaxH = Math.Min(255f, Main.screenHeight * 0.34f);
                float mScale = Math.Min(menuMaxW / srcW, menuMaxH / srcH);
                int mdw = Math.Max(1, (int)(srcW * mScale));
                int mdh = Math.Max(1, (int)(srcH * mScale));
                int mdx = (Main.screenWidth - mdw) / 2;
                float targetCenterY = Main.screenHeight <= 760 ? 124f : 142f;
                int mdy = Math.Max(8, (int)(targetCenterY - mdh * 0.5f));

                // Pure alpha transparency — NO dark rectangle or border bars behind the logo!
                object menuRect = _rectCtor.Invoke(new object[] { mdx, mdy, mdw, mdh });
                DrawAnimatedTex(sb, _customLogoTex, menuRect, f, _logoSrcRects, LogoFrameCount);
            }
            else if (!string.IsNullOrEmpty(LogoText))
            {
                object font = FontStyle == "compact" ? _subFont : _titleFont;
                if (font == null) return;
                float baseScale = FontStyle == "bold" ? 1.55f : FontStyle == "classic" ? 1.25f : FontStyle == "compact" ? 2.4f : 1.38f;
                float scale = inGameSettings ? baseScale * 0.68f : baseScale;
                Measure(font, LogoText, out float lw, out float lh);
                float dw = lw * scale;
                float dh = lh * scale;
                float dx = Main.screenWidth * 0.5f - dw * 0.5f;
                if (inGameSettings)
                {
                    float headingY = _optsInnerTop + 16f;
                    float headerTop = _optsOuterTop + 8f;
                    float availH = Math.Max(28f, (headingY - 6f) - headerTop);
                    float dy = headerTop + (availH - dh) * 0.5f;
                    DrawText(sb, font, LogoText, dx, dy, _goldColor, scale);
                    if (_subFont != null)
                    {
                        string heading = "Settings Menu";
                        Measure(_subFont, heading, out float hw, out float _);
                        DrawText(sb, _subFont, heading, Main.screenWidth * 0.5f - hw * 0.96f * 0.5f, headingY, _whiteColor, 0.96f);
                    }
                    return;
                }
                float mdy = Math.Max(18f, (Main.screenHeight <= 760 ? 124f : 142f) - dh * 0.5f);
                DrawText(sb, font, LogoText, dx, mdy, _goldColor, scale);
            }
        }

        private static string LastPlayerFilePath => Path.Combine(Main.SavePath ?? "", "tshocker-last-player.txt");

        private static void SaveLastPlayerName(string name)
        {
            try
            {
                if (!string.IsNullOrWhiteSpace(name) && !string.IsNullOrWhiteSpace(Main.SavePath))
                    File.WriteAllText(LastPlayerFilePath, name.Trim());
            }
            catch { }
        }

        private static string LoadLastPlayerName()
        {
            try
            {
                if (File.Exists(LastPlayerFilePath))
                    return (File.ReadAllText(LastPlayerFilePath) ?? "").Trim();
            }
            catch { }
            return "";
        }

        private bool TryAutoSelectFirstPlayer()
        {
            try
            {
                _loadPlayers?.Invoke(null, null);
                object listObj = _playerListMember != null ? ReadStaticMember(_playerListMember) : null;
                IList list = listObj as IList;
                if (list == null || list.Count == 0)
                    return false;

                // Prefer the player's last-chosen main character if they switched via Change Character!
                string preferred = LoadLastPlayerName();
                object chosen = null;
                if (!string.IsNullOrEmpty(preferred))
                {
                    foreach (object item in list)
                    {
                        if (item == null) continue;
                        string pName = item.GetType().GetField("Name", BindingFlags.Instance | BindingFlags.Public)?.GetValue(item) as string;
                        if (string.IsNullOrEmpty(pName))
                        {
                            object pObj = item.GetType().GetProperty("Player", BindingFlags.Instance | BindingFlags.Public)?.GetValue(item);
                            pName = pObj?.GetType().GetField("name", BindingFlags.Instance | BindingFlags.Public)?.GetValue(pObj) as string;
                        }
                        if (string.Equals(pName, preferred, StringComparison.OrdinalIgnoreCase))
                        {
                            chosen = item;
                            break;
                        }
                    }
                }
                chosen ??= list[0];
                if (chosen == null)
                    return false;
                if (_selectPlayer != null)
                {
                    _selectPlayer.Invoke(null, new object[] { chosen });
                    return true;
                }
                MethodInfo setActive = chosen.GetType().GetMethod("SetAsActive", Type.EmptyTypes);
                if (setActive != null)
                {
                    setActive.Invoke(chosen, null);
                    return true;
                }
            }
            catch { }
            return false;
        }

        public class RememberMainPlayer : ModPlayer
        {
            public override void OnEnterWorld()
            {
                if (Main.netMode == 1 && Player != null && Player.whoAmI == Main.myPlayer)
                {
                    QuickJoinSystem.SaveLastPlayerName(Player.name);
                }
            }
        }

        private static void StartAutoConnect()
        {
            Netplay.ListenPort = TargetPort;
            Main.getIP = TargetHost;
            Main.getPort = TargetPort.ToString();

            if (!string.IsNullOrEmpty(TargetPassword))
            {
                Netplay.ServerPassword = TargetPassword;
                Main.autoPass = true;
            }
            else
            {
                Netplay.ServerPassword = "";
                Main.autoPass = false;
            }

            Main.statusText = "Connecting to " + TargetHost + ":" + TargetPort + "...";
            Main.menuMode = 10;
            Netplay.SetRemoteIPAsync(TargetHost, delegate
            {
                try { Netplay.StartTcpClient(); } catch { }
            });
        }

        private void FillRect(object sb, int x, int y, int w, int h, object color)
        {
            if (w <= 0 || h <= 0 || _pixelTex == null) return;
            object rect = _rectCtor.Invoke(new object[] { x, y, w, h });
            if (_fastDrawRect != null)
            {
                _fastDrawRect(sb, _pixelTex, rect, color);
                return;
            }
            _drawRectArgs[0] = _pixelTex;
            _drawRectArgs[1] = rect;
            _drawRectArgs[2] = color;
            _sbDrawRect.Invoke(sb, _drawRectArgs);
        }

        private object ColorLerp(object a, object b, float t) => _colorLerp.Invoke(null, new object[] { a, b, t });
        private object ColorMul(object c, float a) => _colorMul.Invoke(null, new object[] { c, a });

        private void Measure(object font, string text, out float w, out float h)
        {
            object sz = _fontMeasure.Invoke(font, new object[] { text });
            w = (float)_vec2X.GetValue(sz);
            h = (float)_vec2Y.GetValue(sz);
        }

        private void DrawText(object sb, object font, string text, float x, float y, object color, float scale)
        {
            object pos = _vec2Ctor.Invoke(new object[] { x, y });
            object sc = _vec2Ctor.Invoke(new object[] { scale, scale });
            _drawTextShadow.Invoke(null, new object[] { sb, font, text, pos, color, 0f, _zeroVec2, sc, -1f, 2f });
        }

        private void PlayMenuSound(SoundStyle style)
        {
            try
            {
                if (_playSound == null) return;
                object[] args = new object[_playSoundParamCount];
                args[0] = style;
                _playSound.Invoke(null, args);
            }
            catch { }
        }

        private void ComputeButtonCenter(float baseW, float baseH, out float cx, out float cy)
        {
            float sw = Main.screenWidth;
            float sh = Main.screenHeight;
            float marginX = 36f + baseW * 0.5f;
            float marginY = 30f + baseH * 0.5f;

            switch (ButtonPos)
            {
                case "top-left": cx = marginX; cy = marginY; break;
                case "top-right": cx = sw - marginX; cy = marginY; break;
                case "top-center": cx = sw * 0.5f; cy = marginY; break;
                case "center-left": cx = marginX; cy = sh * 0.5f; break;
                case "center-right": cx = sw - marginX; cy = sh * 0.5f; break;
                case "bottom-left": cx = marginX; cy = sh - marginY - 22f; break;
                case "bottom-right": cx = sw - marginX; cy = sh - marginY - 22f; break;
                default: // bottom-center
                    cx = sw * 0.5f;
                    cy = sh <= 760
                        ? sh - baseH * 0.5f - 22f
                        : Math.Min(sh - baseH * 0.5f - 44f, Math.Max(656f, sh * 0.72f));
                    break;
            }
        }

        private void DrawFlashyButton(object sb)
        {
            object activeTitleFont = FontStyle == "compact" ? _subFont : _titleFont;
            float fontMul = FontStyle == "bold" ? 0.70f : FontStyle == "classic" ? 0.56f : FontStyle == "compact" ? 1.25f : 0.62f;

            Measure(activeTitleFont, ButtonLabel, out float rawTitleW, out float _);
            string subText = ShowAddress ? (TargetHost + ":" + TargetPort) : "Click to auto-connect";
            Measure(_subFont, subText, out float rawSubW, out float _);

            float titleW = rawTitleW * fontMul;
            float subW = rawSubW * 0.85f;
            float baseW = Math.Max(310f, Math.Max(titleW, subW) + 64f);
            float baseH = 74f;

            ComputeButtonCenter(baseW, baseH, out float centerX, out float centerY);

            int hitL = (int)(centerX - baseW * 0.5f);
            int hitT = (int)(centerY - baseH * 0.5f);
            bool hovered = Main.mouseX >= hitL && Main.mouseX <= hitL + baseW && Main.mouseY >= hitT && Main.mouseY <= hitT + baseH;

            if (hovered && !_wasHovered)
                PlayMenuSound(SoundID.MenuTick);
            _wasHovered = hovered;

            float targetScale = hovered ? 1.055f : 1.0f;
            _hoverScale += (targetScale - _hoverScale) * 0.2f;

            float drawW = baseW * _hoverScale;
            float drawH = baseH * _hoverScale;
            int left = (int)(centerX - drawW * 0.5f);
            int top = (int)(centerY - drawH * 0.5f);
            int iw = (int)drawW;
            int ih = (int)drawH;

            float t = Main.GlobalTimeWrappedHourly;
            float pulse = (float)(Math.Sin(t * 3.8f) * 0.5 + 0.5);
            float wave = (float)(Math.Sin(t * 2.1f) * 0.5 + 0.5);
            object accent = ColorLerp(_goldColor, ColorLerp(_emeraldColor, _cyanColor, wave), hovered ? 0.25f : 0.55f);

            for (int g = 3; g >= 1; g--)
            {
                int pad = g * 5 + (hovered ? 3 : 0);
                float alpha = (hovered ? 0.22f : 0.13f + pulse * 0.08f) / g;
                FillRect(sb, left - pad, top - pad, iw + pad * 2, ih + pad * 2, ColorMul(accent, alpha));
            }

            int border = hovered ? 4 : 3;
            FillRect(sb, left - border, top - border, iw + border * 2, ih + border * 2, accent);

            object bgTop = _colorCtor.Invoke(new object[] { hovered ? 16 : 10, hovered ? 48 : 28, hovered ? 42 : 30, hovered ? 248 : 238 });
            object bgBot = _colorCtor.Invoke(new object[] { hovered ? 10 : 7, hovered ? 26 : 16, hovered ? 38 : 24, hovered ? 250 : 245 });
            int halfH = ih / 2;
            FillRect(sb, left, top, iw, halfH, bgTop);
            FillRect(sb, left, top + halfH, iw, ih - halfH, bgBot);
            FillRect(sb, left, top, iw, 2, ColorMul(_whiteColor, hovered ? 0.45f : 0.28f));

            float sweepCycle = (t % 3.2f) / 1.4f;
            if (sweepCycle <= 1f)
            {
                int sweepW = 46;
                int sweepX = left - sweepW + (int)((iw + sweepW * 2) * sweepCycle);
                int clipLeft = Math.Max(left, sweepX);
                int clipRight = Math.Min(left + iw, sweepX + sweepW);
                if (clipRight > clipLeft)
                    FillRect(sb, clipLeft, top, clipRight - clipLeft, ih, ColorMul(_whiteColor, hovered ? 0.22f : 0.14f));
            }

            int gem = 6;
            object gemColor = ColorLerp(_goldColor, _whiteColor, pulse * 0.6f);
            FillRect(sb, left - 2, top - 2, gem, gem, gemColor);
            FillRect(sb, left + iw - gem + 2, top - 2, gem, gem, gemColor);
            FillRect(sb, left - 2, top + ih - gem + 2, gem, gem, gemColor);
            FillRect(sb, left + iw - gem + 2, top + ih - gem + 2, gem, gem, gemColor);

            float titleScale = fontMul * _hoverScale;
            Measure(activeTitleFont, ButtonLabel, out float stw, out float sth);
            float tx = centerX - stw * titleScale * 0.5f;
            float ty = centerY - sth * titleScale * 0.66f - 4f * _hoverScale;
            object titleColor = hovered ? _whiteColor : ColorLerp(_whiteColor, _goldColor, 0.35f + pulse * 0.25f);
            DrawText(sb, activeTitleFont, ButtonLabel, tx, ty, titleColor, titleScale);

            // Hide server IP/domain on hover!
            string activeSub = hovered ? "CLICK TO CONNECT" : subText;
            float subScale = 0.82f * _hoverScale;
            Measure(_subFont, activeSub, out float ssw, out float _);
            float sx = centerX - ssw * subScale * 0.5f;
            float sy = centerY + 11f * _hoverScale;
            object subColor = hovered ? _goldColor : ColorLerp(_emeraldColor, _cyanColor, wave);
            DrawText(sb, _subFont, activeSub, sx, sy, subColor, subScale);

            bool justClicked = Main.mouseLeft && !_prevMouseLeft && Main.hasFocus;
            if (hovered && justClicked && _leakPhase == 0)
            {
                PlayMenuSound(SoundID.MenuOpen);
                _originLeft = left;
                _originTop = top;
                _originW = iw;
                _originH = ih;
                _leakPhase = 1;
                _leakTimer = 0f;
            }
        }

        private void RedrawCursorOnTop()
        {
            try
            {
                if (_drawCursor == null) return;
                object bonus = _zeroVec2;
                if (_drawThickCursor != null)
                {
                    object[] tArgs = _drawThickCursorParamCount == 0 ? null : new object[] { false };
                    object res = _drawThickCursor.Invoke(null, tArgs);
                    if (res != null) bonus = res;
                }
                object[] cArgs = new object[_drawCursorParamCount];
                cArgs[0] = bonus;
                if (_drawCursorParamCount >= 2) cArgs[1] = false;
                _drawCursor.Invoke(null, cArgs);
            }
            catch { }
        }

        private void DrawCorruptionGlitchAnimation(object sb)
        {
            _leakTimer += 1f / 60f;
            float p = Math.Clamp(_leakTimer / LeakDuration, 0f, 1f);
            float t = Main.GlobalTimeWrappedHourly;
            int sw = Main.screenWidth;
            int sh = Main.screenHeight;

            // 4-Act Cinematic Sequence (~3.4s):
            //   Act I   (0.00..0.12): Rift ignition burst + shockwaves + RGB shake
            //   Act II  (0.08..0.55): Slow 56-vein Corruption spread + glitch scanlines
            //   Act III (0.48..0.82): Full corruption + drifting embers + dramatic logo/title reveal
            //   Act IV  (0.80..1.00): Expanding emerald-magenta rift slit revealing the world load!
            float impact = Math.Clamp(p / 0.12f, 0f, 1f);
            float flood = Math.Clamp((p - 0.08f) / 0.48f, 0f, 1f);
            float easedFlood = flood * flood * (3f - 2f * flood);

            // Creeping abyssal purple vignette veil
            float veilAlpha = Math.Clamp(easedFlood * 1.1f, 0f, 1f) * 0.65f;
            if (veilAlpha > 0.01f)
                FillRect(sb, 0, 0, sw, sh, _colorCtor.Invoke(new object[] { 12, 4, 22, (int)(veilAlpha * 255) }));

            object edgeGlow = ColorLerp(_corruptMagenta, ColorLerp(_corruptPurple, _emeraldColor, (float)(Math.Sin(t * 10f) * 0.5 + 0.5)), 0.38f);

            // Chromatic RGB glitch jitter on origin button
            int shakeX = p < 0.25f ? _glitchRng.Next(-10, 11) : 0;
            int shakeY = p < 0.25f ? _glitchRng.Next(-5, 6) : 0;

            float coreGrow = Math.Clamp(flood * 1.12f, 0f, 1f);
            int curLeft = (int)MathHelperLerp(_originLeft + shakeX, -24, coreGrow * coreGrow);
            int curRight = (int)MathHelperLerp(_originLeft + _originW + shakeX, sw + 24, coreGrow * coreGrow);
            int curTop = (int)MathHelperLerp(_originTop + shakeY, -24, Math.Pow(coreGrow, 1.5));
            int curBot = (int)MathHelperLerp(_originTop + _originH + shakeY, sh + 24, Math.Pow(coreGrow, 1.32));

            FillRect(sb, curLeft, curTop, curRight - curLeft, curBot - curTop, _corruptVoid);

            // 56 jagged Corruption veins spreading outward across the whole menu
            float colW = (float)sw / DripColumns;
            for (int i = 0; i < DripColumns; i++)
            {
                int cx = (int)(i * colW);
                int cw = (int)Math.Ceiling(colW) + 1;

                float local = Math.Clamp((flood - _dripOffsets[i]) / Math.Max(0.16f, 0.72f - _dripOffsets[i]), 0f, 1f);
                float dropProg = local * local * _dripSpeeds[i];
                int dripStart = _originTop + _originH - 8;
                int dripLen = (int)((sh - dripStart + 50) * Math.Min(1.25f, dropProg));
                if (dripLen > 0)
                {
                    FillRect(sb, cx, dripStart, cw, dripLen, _corruptVoid);
                    FillRect(sb, cx, dripStart + Math.Max(0, dripLen - 34), cw, 26, _corruptDeep);
                    FillRect(sb, cx, dripStart + Math.Max(0, dripLen - 12), cw, 8, _corruptPurple);
                    FillRect(sb, cx, dripStart + Math.Max(0, dripLen - 5), cw, 5, (i % 3 == 0) ? _corruptMagenta : edgeGlow);
                }

                float upLocal = Math.Clamp((flood - _topOffsets[i]) / Math.Max(0.18f, 0.74f - _topOffsets[i]), 0f, 1f);
                float upProg = upLocal * upLocal * _dripSpeeds[(i * 11 + 5) % DripColumns];
                int upBottom = _originTop + 10;
                int upLen = (int)((upBottom + 50) * Math.Min(1.25f, upProg));
                if (upLen > 0)
                {
                    int upTop = upBottom - upLen;
                    FillRect(sb, cx, upTop, cw, upLen, _corruptVoid);
                    FillRect(sb, cx, upTop, cw, 26, _corruptDeep);
                    FillRect(sb, cx, upTop, cw, 9, _corruptPurple);
                    FillRect(sb, cx, upTop, cw, 5, (i % 4 == 0) ? _emeraldColor : _corruptMagenta);
                }
            }

            // Sideways creeping corruption bands
            float rowH = (float)sh / SideRows;
            for (int r = 0; r < SideRows; r++)
            {
                float sLocal = Math.Clamp((flood - _sideOffsets[r]) / Math.Max(0.18f, 0.72f - _sideOffsets[r]), 0f, 1f);
                float sProg = sLocal * sLocal;
                int ry = (int)(r * rowH);
                int rh = (int)Math.Ceiling(rowH) + 1;
                if (sProg > 0.01f)
                {
                    int leftLen = (int)((_originLeft + 50) * Math.Min(1.25f, sProg));
                    int rightLen = (int)((sw - (_originLeft + _originW) + 50) * Math.Min(1.25f, sProg));
                    if (leftLen > 0)
                    {
                        int lx = _originLeft - leftLen;
                        FillRect(sb, lx, ry, leftLen, rh, _corruptVoid);
                        FillRect(sb, lx, ry, 18, rh, _corruptDeep);
                        FillRect(sb, lx, ry, 5, rh, _corruptMagenta);
                    }
                    if (rightLen > 0)
                    {
                        int rx = _originLeft + _originW;
                        FillRect(sb, rx, ry, rightLen, rh, _corruptVoid);
                        FillRect(sb, rx + rightLen - 18, ry, 18, rh, _corruptDeep);
                        FillRect(sb, rx + rightLen - 5, ry, 5, rh, _corruptMagenta);
                    }
                }
            }

            // Solid full-screen abyssal cover once spread completes
            if (p > 0.50f)
            {
                float coverA = Math.Clamp((p - 0.50f) / 0.10f, 0f, 1f);
                FillRect(sb, 0, 0, sw, sh, _colorCtor.Invoke(new object[] { 8, 4, 14, (int)(coverA * 255) }));
            }

            // Drifting glowing corruption embers & rift sparks inside Act III
            if (p > 0.44f && p < 0.96f)
            {
                float emberAlpha = Math.Clamp((p - 0.44f) / 0.15f, 0f, 1f) * Math.Clamp((0.98f - p) / 0.12f, 0f, 1f);
                for (int e = 0; e < 26; e++)
                {
                    float ex = ((e * 173 + t * (40 + (e % 5) * 18)) % (sw + 60)) - 30;
                    float ey = ((e * 97 - t * (55 + (e % 4) * 22)) % (sh + 60));
                    if (ey < 0) ey += sh + 60;
                    int sz = 3 + (e % 4) * 2;
                    object ec = e % 3 == 0 ? _corruptMagenta : e % 3 == 1 ? _emeraldColor : _goldColor;
                    FillRect(sb, (int)ex, (int)ey, sz, sz, ColorMul(ec, emberAlpha * 0.65f));
                }
            }

            // Horizontal RGB glitch scanline tears (heavy during spread, settling during reveal)
            int tearCount = p < 0.62f ? 11 : p < 0.85f ? 4 : 0;
            for (int k = 0; k < tearCount; k++)
            {
                int gy = _glitchRng.Next(0, sh);
                int gh = _glitchRng.Next(2, 11);
                int gx = _glitchRng.Next(-30, sw / 2);
                int gw = _glitchRng.Next(120, Math.Max(160, sw));
                object gCol = k % 3 == 0
                    ? ColorMul(_corruptMagenta, p < 0.62f ? 0.45f : 0.22f)
                    : k % 3 == 1
                    ? ColorMul(_cyanColor, p < 0.62f ? 0.34f : 0.16f)
                    : ColorMul(_corruptPurple, p < 0.62f ? 0.50f : 0.24f);
                FillRect(sb, gx, gy, gw, gh, gCol);
            }

            // Triple expanding shockwave rings at ignition
            if (p < 0.38f)
            {
                for (int ring = 0; ring < 3; ring++)
                {
                    float rp = Math.Clamp((p - ring * 0.05f) / 0.30f, 0f, 1f);
                    if (rp <= 0f || rp >= 1f) continue;
                    int pad = (int)(rp * rp * 420f);
                    int th = Math.Max(2, (int)((1f - rp) * 10f));
                    object rc = ColorMul(ring == 0 ? _corruptMagenta : ring == 1 ? _corruptPurple : _emeraldColor, (1f - rp) * 0.9f);
                    FillRect(sb, _originLeft - pad, _originTop - pad, _originW + pad * 2, th, rc);
                    FillRect(sb, _originLeft - pad, _originTop + _originH + pad - th, _originW + pad * 2, th, rc);
                    FillRect(sb, _originLeft - pad, _originTop - pad, th, _originH + pad * 2, rc);
                    FillRect(sb, _originLeft + _originW + pad - th, _originTop - pad, th, _originH + pad * 2, rc);
                }
            }

            if (impact < 1f)
                FillRect(sb, _originLeft, _originTop, _originW, _originH, ColorMul(_whiteColor, (1f - impact) * 0.92f));

            // Act III: Dramatic center Logo + Portal Title Reveal with settling chromatic aberration
            float revealA = Math.Clamp((p - 0.48f) / 0.18f, 0f, 1f);
            float settle = Math.Clamp((p - 0.52f) / 0.24f, 0f, 1f);
            float centerX = sw * 0.5f;
            float centerY = sh * 0.5f;

            if (revealA > 0.02f)
            {
                float fadeEnd = p > 0.86f ? Math.Clamp((1f - p) / 0.14f, 0f, 1f) : 1f;
                float a = revealA * fadeEnd;

                // Soft glowing rift aura behind center logo/title
                float pulse = (float)(Math.Sin(t * 7f) * 0.5 + 0.5);
                FillRect(sb, (int)(centerX - 240), (int)(centerY - 120), 480, 240, ColorMul(_corruptPurple, a * (0.14f + pulse * 0.08f)));
                FillRect(sb, (int)(centerX - 180), (int)(centerY - 80), 360, 160, ColorMul(_corruptMagenta, a * (0.10f + pulse * 0.06f)));

                float textTopY = centerY - 18f;
                if (_customLogoTex != null && _logoW > 0 && _logoH > 0)
                {
                    int srcW = LogoFrameCount > 1 && LogoFrameW > 0 ? LogoFrameW : _logoW;
                    int srcH = LogoFrameCount > 1 && LogoFrameH > 0 ? LogoFrameH : _logoH;
                    int f = AdvanceAnimFrame(ref _logoFrame, ref _logoTimerMs, ref _logoLastTime, LogoFrameCount, LogoDelaysMs);
                    float maxW = Math.Min(640f, sw * 0.56f);
                    float maxH = 220f;
                    float baseScale = Math.Min(maxW / srcW, maxH / srcH);
                    float popScale = baseScale * (0.76f + 0.24f * (1f - (1f - settle) * (1f - settle)));
                    int dw = Math.Max(1, (int)(srcW * popScale));
                    int dh = Math.Max(1, (int)(srcH * popScale));
                    int dx = (int)(centerX - dw * 0.5f);
                    int dy = (int)(centerY - dh * 0.62f - 18f);
                    object rect = _rectCtor.Invoke(new object[] { dx, dy, dw, dh });
                    DrawAnimatedTex(sb, _customLogoTex, rect, f, _logoSrcRects, LogoFrameCount);
                    textTopY = dy + dh + 14f;
                }
                else
                {
                    Measure(_titleFont, ButtonLabel, out float tw, out float th);
                    float ts = 1.05f + (1f - settle) * 0.35f;
                    float tx = centerX - tw * ts * 0.5f;
                    float ty = centerY - th * ts * 0.78f;
                    int ghostOff = p < 0.76f ? _glitchRng.Next(2, Math.Max(3, (int)((1f - settle) * 14f) + 2)) : 1;
                    DrawText(sb, _titleFont, ButtonLabel, tx - ghostOff, ty, ColorMul(_corruptMagenta, a * 0.7f), ts);
                    DrawText(sb, _titleFont, ButtonLabel, tx + ghostOff, ty, ColorMul(_cyanColor, a * 0.7f), ts);
                    DrawText(sb, _titleFont, ButtonLabel, tx, ty, ColorMul(_whiteColor, a), ts);
                    textTopY = centerY + 18f;
                }

                string status = AutoSelectFirst ? "ENTERING REALM..." : "SELECTING CHARACTER...";
                Measure(_subFont, status, out float subw, out float _);
                DrawText(sb, _subFont, status, centerX - subw * 0.95f * 0.5f, textTopY, ColorMul(edgeGlow, a), 0.95f);

                int barW = 340;
                int barH = 6;
                int bx = (int)(centerX - barW * 0.5f);
                int by = (int)(textTopY + 30f);
                float barProg = Math.Clamp((p - 0.15f) / 0.72f, 0f, 1f);
                FillRect(sb, bx, by, barW, barH, ColorMul(_whiteColor, a * 0.16f));
                FillRect(sb, bx, by, (int)(barW * barProg), barH, ColorMul(ColorLerp(_corruptMagenta, _emeraldColor, barProg), a));
            }

            // Act IV (0.80..1.00): Dramatic horizontal rift slit reveal opening into the world!
            if (p > 0.80f)
            {
                float riftP = Math.Clamp((p - 0.80f) / 0.20f, 0f, 1f);
                int beamH = (int)(riftP * riftP * sh * 0.42f) + 4;
                float flashA = riftP < 0.55f ? riftP / 0.55f : 1f - (riftP - 0.55f) / 0.45f;
                FillRect(sb, 0, (int)(centerY - beamH * 0.5f), sw, beamH, ColorMul(_emeraldColor, flashA * 0.35f));
                FillRect(sb, 0, (int)(centerY - Math.Max(2, beamH * 0.25f)), sw, Math.Max(4, beamH / 2), ColorMul(_whiteColor, flashA * 0.75f));
            }

            if (p >= 1f)
            {
                if (AutoSelectFirst && TryAutoSelectFirstPlayer())
                {
                    _leakPhase = 0;
                    _pendingJoin = false;
                    _sawCharSelect = false;
                    StartAutoConnect();
                    return;
                }
                _leakPhase = 2;
                _leakTimer = 0f;
                _pendingJoin = true;
                _sawCharSelect = false;
                Main.menuMultiplayer = true;
                try { _loadPlayers?.Invoke(null, null); } catch { }
                Main.menuMode = 1;
            }
        }

        private void DrawLeakFadeOut(object sb)
        {
            _leakTimer += 1f / 60f;
            float p = Math.Clamp(_leakTimer / FadeOutDuration, 0f, 1f);
            float alpha = 1f - p;
            FillRect(sb, 0, 0, Main.screenWidth, Main.screenHeight, _colorCtor.Invoke(new object[] { 8, 4, 14, (int)(alpha * 255) }));
            if (p >= 1f)
                _leakPhase = 0;
        }

        private static float MathHelperLerp(float a, float b, double t) => (float)(a + (b - a) * t);
    }
}
`;

  return { buildTxt, sourceCs };
}

export async function saveAndBuildQuickJoinMod(
  server: ServerInstance,
  patch: Partial<QuickJoinModConfig>,
  options: { forceRebuild?: boolean } = {}
): Promise<{ ok: boolean; status: QuickJoinModStatus; error?: string }> {
  const serverDir = getServerDir(server.id);
  const current = readQuickJoinConfig(server);
  const parsedAddr = parseAddressAndPort(
    patch.host !== undefined ? patch.host : current.host,
    patch.port !== undefined ? Number(patch.port) : current.port
  );

  const nextPos = patch.buttonPosition && VALID_POSITIONS.has(patch.buttonPosition)
    ? patch.buttonPosition
    : current.buttonPosition;
  const nextFont = patch.fontStyle && VALID_FONTS.has(patch.fontStyle)
    ? patch.fontStyle
    : current.fontStyle;

  const next: QuickJoinModConfig = {
    ...current,
    ...patch,
    label: String(patch.label !== undefined ? patch.label : current.label).replace(/[^\x20-\x7E]/g, '').trim().slice(0, 32) || 'JOIN SERVER',
    logoText: String(patch.logoText !== undefined ? patch.logoText : current.logoText).replace(/[^\x20-\x7E]/g, '').trim().slice(0, 32),
    host: parsedAddr.host,
    port: parsedAddr.port,
    password: String(patch.password !== undefined ? patch.password : current.password),
    includePassword: patch.includePassword !== undefined ? Boolean(patch.includePassword) : current.includePassword,
    showAddress: patch.showAddress !== undefined ? Boolean(patch.showAddress) : current.showAddress,
    autoSelectFirstPlayer: patch.autoSelectFirstPlayer !== undefined ? Boolean(patch.autoSelectFirstPlayer) : current.autoSelectFirstPlayer,
    showChangeCharacterButton: patch.showChangeCharacterButton !== undefined ? Boolean(patch.showChangeCharacterButton) : current.showChangeCharacterButton,
    buttonPosition: nextPos,
    fontStyle: nextFont,
    menuTint: patch.menuTint !== undefined ? normalizeHexColor(patch.menuTint) : current.menuTint,
    hasLogoImage: fs.existsSync(getQuickJoinAssetPath(server.id, 'logo')),
    hasMenuBgImage: fs.existsSync(getQuickJoinAssetPath(server.id, 'menu-bg')),
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled,
  };

  writeQuickJoinConfig(serverDir, next);

  if (server.engine !== 'tmodloader') {
    const status = getQuickJoinModStatus(server);
    return { ok: false, status, error: status.unsupportedReason };
  }

  if (!next.enabled) {
    setQuickJoinModEnabled(server, false);
    server.addLog('info', 'QuickJoin', 'Disabled Quick-Join menu button mod in enabled.json.');
    return { ok: true, status: getQuickJoinModStatus(server) };
  }

  if (!next.host) {
    return {
      ok: false,
      status: getQuickJoinModStatus(server, 'Enter a server IP or playit.gg address before building.'),
      error: 'Enter a server IP or playit.gg address before building.',
    };
  }

  const modsDir = path.join(serverDir, 'Mods');
  const tmodPath = path.join(modsDir, `${MOD_INTERNAL_NAME}.tmod`);
  const nextHash = configHash(server.id, next);
  const needsBuild = Boolean(options.forceRebuild) || !fs.existsSync(tmodPath) || nextHash !== current.lastBuiltHash;

  if (!needsBuild) {
    setQuickJoinModEnabled(server, true);
    return { ok: true, status: getQuickJoinModStatus(server) };
  }

  if (fs.existsSync(tmodPath) && current.lastBuiltAt) {
    next.version = bumpPatchVersion(current.version);
  }

  if (!processManager.findDotnetExecutable(8)) {
    server.addLog('info', 'QuickJoin', 'Installing missing .NET 8.0 runtime before building Quick-Join mod...');
    await ensureDotnetMajorInstalled(8);
  }
  const spec = processManager.getEngineExecutable('tmodloader');
  if (!spec || !spec.args[0] || !fs.existsSync(spec.args[0])) {
    const msg = 'tModLoader dedicated server is not installed yet. Install tModLoader in Updates & runtime first.';
    return { ok: false, status: getQuickJoinModStatus(server, msg), error: msg };
  }

  const tmpRoot = path.join(serverDir, '.qjm-build');
  const modSrc = path.join(tmpRoot, MOD_INTERNAL_NAME);
  const stageDir = path.join(tmpRoot, 'stage');
  const stagedTmod = path.join(stageDir, 'Mods', `${MOD_INTERNAL_NAME}.tmod`);
  const pendingPath = `${tmodPath}.pending`;
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.mkdirSync(modSrc, { recursive: true });
    fs.mkdirSync(path.join(stageDir, 'Mods'), { recursive: true });
    fs.mkdirSync(modsDir, { recursive: true });

    const logoPath = getQuickJoinAssetPath(server.id, 'logo');
    const bgPath = getQuickJoinAssetPath(server.id, 'menu-bg');
    const hasLogoFile = fs.existsSync(logoPath);
    const hasBgFile = fs.existsSync(bgPath);
    if (hasLogoFile) fs.copyFileSync(logoPath, path.join(modSrc, 'custom-logo.bin'));
    if (hasBgFile) fs.copyFileSync(bgPath, path.join(modSrc, 'custom-menu-bg.bin'));

    const { buildTxt, sourceCs } = generateQuickJoinSource(
      next,
      hasLogoFile,
      hasBgFile,
      hasLogoFile ? readQuickJoinAnimMeta(server.id, 'logo') : null,
      hasBgFile ? readQuickJoinAnimMeta(server.id, 'menu-bg') : null
    );
    fs.writeFileSync(path.join(modSrc, 'build.txt'), buildTxt, 'ascii');
    fs.writeFileSync(path.join(modSrc, `${MOD_INTERNAL_NAME}.cs`), sourceCs, 'ascii');

    const env: NodeJS.ProcessEnv = { ...process.env };
    const cmdIsDotnet = /^dotnet(\.exe)?$/i.test(path.basename(spec.cmd));
    const dotnetRoot = cmdIsDotnet && path.isAbsolute(spec.cmd) ? path.dirname(spec.cmd) : getDotnetDir();
    if (fs.existsSync(path.join(dotnetRoot, process.platform === 'win32' ? 'dotnet.exe' : 'dotnet'))) {
      env.DOTNET_ROOT = dotnetRoot;
      env.PATH = `${dotnetRoot}${path.delimiter}${env.PATH || ''}`;
    }
    env.DOTNET_NOLOGO = '1';
    env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';

    server.addLog('info', 'QuickJoin', `Building ${MOD_INTERNAL_NAME} v${next.version} (${next.label} -> ${next.host}:${next.port})...`);

    // Always compile into an isolated stage directory so a running server holding a lock on Mods/QuickJoinServer.tmod never breaks the build!
    const result = await new Promise<{ code: number | null; out: string }>((resolve) => {
      const child = spawn(spec.cmd, [spec.args[0], '-build', modSrc, '-tmlsavedirectory', stageDir], {
        cwd: spec.cwd || getEngineDir('tmodloader'),
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      const timer = setTimeout(() => {
        try { child.kill(); } catch {}
        resolve({ code: -1, out: `${out}\nBuild timed out after 60s.` });
      }, 60000);
      child.stdout.on('data', (d: Buffer) => { out += d.toString('utf8'); });
      child.stderr.on('data', (d: Buffer) => { out += d.toString('utf8'); });
      child.on('error', (err) => {
        clearTimeout(timer);
        resolve({ code: -1, out: err.message });
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        resolve({ code, out });
      });
    });

    if (result.code !== 0 || !fs.existsSync(stagedTmod)) {
      const tail = result.out.trim().split(/\r?\n/).filter(Boolean).slice(-6).join(' | ');
      const errMsg = tail || `tModLoader -build exited with code ${result.code}`;
      server.addLog('error', 'QuickJoin', `Build failed: ${errMsg}`);
      return { ok: false, status: getQuickJoinModStatus(server, errMsg), error: errMsg };
    }

    let staged = false;
    if (processManager.isRunning(server.id)) {
      fs.copyFileSync(stagedTmod, pendingPath);
      staged = true;
    } else {
      try {
        fs.copyFileSync(stagedTmod, tmodPath);
        try { if (fs.existsSync(pendingPath)) fs.unlinkSync(pendingPath); } catch {}
      } catch (copyErr: any) {
        if (copyErr?.code === 'EBUSY' || copyErr?.code === 'EPERM' || copyErr?.code === 'EACCES') {
          fs.copyFileSync(stagedTmod, pendingPath);
          staged = true;
        } else {
          throw copyErr;
        }
      }
    }

    next.lastBuiltAt = new Date().toISOString();
    next.lastBuiltHash = nextHash;
    writeQuickJoinConfig(serverDir, next);
    setQuickJoinModEnabled(server, true);
    if (staged) {
      server.addLog(
        'info',
        'QuickJoin',
        `Built ${MOD_INTERNAL_NAME} v${next.version} (staged as .pending while server is running). Restart to apply.`
      );
    } else {
      server.addLog('info', 'QuickJoin', `Built ${MOD_INTERNAL_NAME} v${next.version} -> ${next.host}:${next.port} (enabled in enabled.json).`);
    }
    return { ok: true, status: getQuickJoinModStatus(server) };
  } catch (err: any) {
    const errMsg = err?.message || 'Failed to build QuickJoinServer mod.';
    server.addLog('error', 'QuickJoin', `Build failed: ${errMsg}`);
    return { ok: false, status: getQuickJoinModStatus(server, errMsg), error: errMsg };
  } finally {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }
}
