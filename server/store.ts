import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { GroupManager } from './groups.ts';
import type { InstallConfig } from './installer.ts';
import type { ServerPreset } from './presets.ts';
import { getDataRoot } from './paths.ts';
import { processManager, type ServerEngine } from './processManager.ts';

export const APP_VERSION = '7.14.2';
export const TSHOCK_VERSION = '6.2.1';
export const TERRARIA_VERSION = '1.4.5.8';

const DOTNET_EPOCH_OFFSET_MS = 62135596800000n;
const MAX_DATETIME_TICKS = 3155378975999999999n;

export function dateToDotNetTicks(date?: Date | null): string {
  if (!date || Number.isNaN(date.getTime())) return MAX_DATETIME_TICKS.toString();
  const ms = BigInt(date.getTime());
  return ((ms + DOTNET_EPOCH_OFFSET_MS) * 10000n).toString();
}

export interface StudioAdminAccount {
  id: string;
  username: string;
  passwordHash: string;
  role: 'owner' | 'admin';
  createdAt: string;
  lastLoginAt: string | null;
}

export interface UserAccount {
  id: number;
  name: string;
  passwordHash: string;
  group: string;
  registered: string;
  lastAccessed: string;
}

export interface BanEntry {
  ticketNumber: number;
  identifier: string;
  reason: string;
  banningUser: string;
  startDateTicks: string;
  endDateTicks: string;
  createdAt: string;
  expiresAt: string | null;
}

export interface WarpEntry {
  name: string;
  x: number;
  y: number;
  hidden: boolean;
  worldName: string;
}

export interface RegionEntry {
  name: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  owner: string;
  allowedUsers: string[];
  allowedGroups: string[];
  disableBuild: boolean;
  z: number;
}

export interface NamedBanEntry {
  id: string;
  allowedGroups: string[];
}

export interface BackupEntry {
  id: string;
  filename: string;
  worldName: string;
  sizeBytes: number;
  createdAt: string;
}

export interface PluginEntry {
  id: string;
  name: string;
  packageId: string;
  version: string;
  author: string;
  description: string;
  enabled: boolean;
}

export interface PlayerEntry {
  id: number;
  name: string;
  ip: string;
  uuid: string;
  group: string;
  accountName: string;
  active: boolean;
  state: number;
  team: number;
  mute: boolean;
  tileX: number;
  tileY: number;
  registered: string;
  hp?: number;
  maxHp?: number;
  mp?: number;
  maxMp?: number;
  dead?: boolean;
  hasCoords?: boolean;
  heldItem?: string;
  appearance?: string[];
  facing?: number;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'cmd';
  source: string;
  message: string;
}

export interface BroadcastEntry {
  id: string;
  timestamp: string;
  sender: string;
  message: string;
}

export interface TokenData {
  username: string;
  userGroupName: string;
  createdAt: string;
}

export function createDefaultSettings(port = 7777, restPort = 7878, name = 'TShock Survival Server') {
  return {
    ServerPassword: '',
    ServerPort: port,
    MaxSlots: 8,
    ReservedSlots: 20,
    ServerName: name,
    UseServerName: false,
    LogPath: 'tshock/logs',
    DebugLogs: false,
    DisableLoginBeforeJoin: false,
    IgnoreChestStacksOnLoad: false,
    WorldTileProvider: 'constileation',
    AutoSave: true,
    AnnounceSave: false,
    ShowBackupAutosaveMessages: true,
    BackupInterval: 10,
    BackupKeepFor: 240,
    SaveWorldOnCrash: true,
    SaveWorldOnLastPlayerExit: true,
    InvasionMultiplier: 1,
    DefaultMaximumSpawns: 5,
    DefaultSpawnRate: 600,
    InfiniteInvasion: false,
    PvPMode: 'normal',
    SpawnProtection: false,
    SpawnProtectionRadius: 10,
    RangeChecks: false,
    HardcoreOnly: false,
    MediumcoreOnly: false,
    SoftcoreOnly: false,
    DisableBuild: false,
    DisableHardmode: false,
    DisableDungeonGuardian: false,
    DisableClownBombs: false,
    DisableSnowBalls: false,
    DisableTombstones: false,
    DisablePrimeBombs: false,
    ForceTime: 'normal',
    DisableInvisPvP: false,
    MaxRangeForDisabled: 10,
    RegionProtectChests: false,
    RegionProtectGemLocks: true,
    IgnoreProjUpdate: false,
    IgnoreProjKill: false,
    AllowCutTilesAndBreakables: false,
    AllowIce: false,
    AllowCrimsonCreep: true,
    AllowCorruptionCreep: true,
    AllowHallowCreep: true,
    PreventBannedItemSpawn: false,
    PreventDeadModification: true,
    PreventInvalidPlaceStyle: true,
    ForceXmas: false,
    ForceHalloween: false,
    AllowAllowedGroupsToSpawnBannedItems: false,
    RespawnSeconds: 0,
    RespawnBossSeconds: 0,
    AnonymousBossInvasions: true,
    MaxHP: 500,
    MaxMP: 200,
    BombExplosionRadius: 5,
    GiveItemsDirectly: false,
    DefaultRegistrationGroupName: 'default',
    DefaultGuestGroupName: 'guest',
    RememberLeavePos: false,
    MaximumLoginAttempts: 3,
    DisableDefaultIPBan: false,
    EnableWhitelist: false,
    WhitelistKickReason: 'You are not on the whitelist.',
    ServerFullReason: 'Server is full',
    ServerFullNoReservedReason: 'Server is full. No reserved slots open.',
    KickProxyUsers: true,
    RequireLogin: false,
    AllowLoginAnyUsername: true,
    AllowRegisterAnyUsername: false,
    MinimumPasswordLength: 4,
    BCryptWorkFactor: 7,
    DisableUUIDLogin: false,
    DisableSuperAdminUUIDLogin: true,
    KickEmptyUUID: true,
    TilePaintThreshold: 200,
    KickOnTilePaintThresholdBroken: false,
    MaxDamage: 20000,
    MaxProjDamage: 20000,
    KickOnDamageThresholdBroken: false,
    TileKillThreshold: 200,
    KickOnTileKillThresholdBroken: false,
    TilePlaceThreshold: 200,
    KickOnTilePlaceThresholdBroken: false,
    TileLiquidThreshold: 200,
    KickOnTileLiquidThresholdBroken: false,
    ProjIgnoreShrapnel: true,
    ProjectileThreshold: 200,
    KickOnProjectileThresholdBroken: false,
    HealOtherThreshold: 200,
    KickOnHealOtherThresholdBroken: false,
    SuppressPermissionFailureNotices: false,
    DisableModifiedZenith: false,
    DisableCustomDeathMessages: true,
    CommandSpecifier: '/',
    CommandSilentSpecifier: '.',
    MaximumChatMessageLength: 500,
    TruncateExcessiveChatMessages: false,
    DisableSpewLogs: true,
    DisableSecondUpdateLogs: false,
    SuperAdminChatRGB: [255, 255, 255],
    SuperAdminChatPrefix: '(Super Admin) ',
    SuperAdminChatSuffix: '',
    EnableGeoIP: true,
    DisplayIPToAdmins: true,
    ChatFormat: '{1}{2}{3}: {4}',
    ChatAboveHeadsFormat: '{2}',
    EnableChatAboveHeads: true,
    BroadcastRGB: [127, 255, 212],
    StorageType: 'sqlite',
    SqliteDBPath: 'tshock.sqlite',
    MySqlHost: 'localhost:3306',
    MySqlDbName: '',
    MySqlUsername: '',
    PostgresHost: '',
    PostgresDbName: '',
    PostgresUsername: '',
    UseSqlLogs: false,
    RevertToTextLogsOnSqlFailures: 10,
    RestApiEnabled: true,
    RestApiPort: restPort,
    LogRest: false,
    EnableTokenEndpointAuthentication: false,
    RESTMaximumRequestsPerInterval: 5,
    RESTRequestBucketDecreaseIntervalMinutes: 1,
  };
}

export function createDefaultSscSettings() {
  return {
    Enabled: false,
    ServerSideCharacterSave: 5,
    LogonDiscardThreshold: 250,
    StartingHealth: 100,
    StartingMana: 20,
    StartingInventory: [] as Array<{ netId: number; stack: number; prefix: number }>,
    WarnPlayersAboutBypassPermission: true,
    KeepPlayerAppearance: false,
  };
}

export function createDefaultInstallConfig(port = 7777, restPort = 7878, worldName = 'MainWorld'): InstallConfig {
  return {
    platform: 'linux',
    arch: 'x64',
    deployMode: 'docker',
    dotnetVersion: '9.0.0',
    tshockVersion: TSHOCK_VERSION,
    installDir: './tshock-server',
    worldFile: `/worlds/${worldName.replace(/\s+/g, '')}.wld`,
    worldSelectPath: '/worlds',
    autoCreate: 3,
    difficulty: 1,
    worldEvil: 'random',
    tileProvider: 'constileation',
    ip: '0.0.0.0',
    port,
    restPort,
    maxPlayers: 8,
    password: '',
    configPath: '/tshock',
    logPath: '/tshock/logs',
    crashDir: '/tshock/crashes',
    additionalPlugins: '/plugins',
    forceUpdate: false,
    ignoreVersion: false,
    secure: true,
    autoShutdown: false,
    logClear: false,
  };
}

export const DEFAULT_MOTD_LINES = [
  'Welcome to [c/ffff00:%map%] on [c/7ddff8:T][c/81dbf6:S][c/86d7f4:h][c/8ad3f3:o][c/8ecef1:c][c/93caef:k] for [c/55d284:T][c/62d27a:e][c/6fd16f:r][c/7cd165:r][c/89d15a:a][c/95d150:r][c/a4d145:i][c/b1d03b:a].',
  '[c/FFFFFF:Online players (%onlineplayers%/%serverslots%):] [c/FFFF00:%players%]',
  'Type [c/55D284:%specifier%][c/62D27A:h][c/6FD16F:e][c/7CD165:l][c/89D15A:p] for a list of commands.',
];

export const DEFAULT_RULES_LINES = ['Respect the admins!', "Don't use TNT!"];

export class ServerInstance {
  id: string;
  name: string;
  engine: ServerEngine;
  mode: 'managed' | 'remote';
  remoteUrl: string;
  remoteToken: string;
  remoteLastSyncAt: string | null;
  remoteLastError: string;
  setupShareToken: string;
  status: 'running' | 'stopped';
  createdAt: string;
  startedAt: number;
  settings: ReturnType<typeof createDefaultSettings>;
  ssc: ReturnType<typeof createDefaultSscSettings>;
  install: InstallConfig;
  motd: string[];
  rules: string[];
  whitelist: string[];
  world: {
    name: string;
    maxTilesX: number;
    maxTilesY: number;
    time: number;
    dayTime: boolean;
    bloodMoon: boolean;
    eclipse: boolean;
    rain: boolean;
    sandstorm: boolean;
    hardmode: boolean;
    difficulty: number;
    invasionSize: number;
    meteorsDropped: number;
    lastSavedAt: string;
    npcs: Array<{ id: number; name: string; friendly: boolean; boss?: boolean; x?: number; y?: number; hp?: number; maxHp?: number }>;
  };
  groups: GroupManager;
  users: Map<string, UserAccount>;
  usersById: Map<number, UserAccount>;
  nextUserId: number;
  bans: Map<number, BanEntry>;
  nextBanTicket: number;
  itemBans: NamedBanEntry[];
  projectileBans: NamedBanEntry[];
  tileBans: NamedBanEntry[];
  warps: WarpEntry[];
  regions: RegionEntry[];
  backups: BackupEntry[];
  plugins: PluginEntry[];
  players: PlayerEntry[];
  tokens: Map<string, TokenData>;
  tokenBucket: Map<string, number>;
  logs: LogEntry[];
  broadcasts: BroadcastEntry[];

  constructor(opts: {
    id?: string;
    name: string;
    engine?: ServerEngine;
    worldName?: string;
    port?: number;
    restPort?: number;
    maxPlayers?: number;
    difficulty?: 0 | 1 | 2 | 3;
    autoCreate?: 0 | 1 | 2 | 3;
    worldEvil?: 'random' | 'corrupt' | 'crimson';
    mode?: 'managed' | 'remote';
    remoteUrl?: string;
    remoteToken?: string;
    install?: Partial<InstallConfig>;
  }) {
    const port = opts.port || 7777;
    const restPort = opts.restPort || 7878;
    const worldName = opts.worldName || opts.name.replace(/\s+/g, '') || 'MainWorld';
    const autoCreate = opts.autoCreate ?? 3;
    const tileDims =
      autoCreate === 1 ? [4200, 1200] : autoCreate === 2 ? [6400, 1800] : [8400, 2400];

    this.id = opts.id || crypto.randomUUID();
    this.name = opts.name;
    this.engine = opts.engine === 'tmodloader' ? 'tmodloader' : opts.engine === 'vanilla' ? 'vanilla' : 'tshock';
    this.mode = opts.mode || 'managed';
    this.remoteUrl = opts.remoteUrl || '';
    this.remoteToken = opts.remoteToken || '';
    this.remoteLastSyncAt = null;
    this.remoteLastError = '';
    this.setupShareToken = '';
    this.status = 'stopped';
    this.createdAt = new Date().toISOString();
    this.startedAt = Date.now();
    this.settings = createDefaultSettings(port, restPort, opts.name);
    if (opts.maxPlayers) this.settings.MaxSlots = opts.maxPlayers;
    this.ssc = createDefaultSscSettings();
    this.install = {
      ...createDefaultInstallConfig(port, restPort, worldName),
      ...opts.install,
      port,
      restPort,
      maxPlayers: this.settings.MaxSlots,
      autoCreate,
      difficulty: opts.difficulty ?? opts.install?.difficulty ?? 1,
      worldEvil: opts.worldEvil ?? opts.install?.worldEvil ?? 'random',
    };

    this.motd = [...DEFAULT_MOTD_LINES];
    this.rules = [...DEFAULT_RULES_LINES];
    this.whitelist = [];

    this.world = {
      name: worldName,
      maxTilesX: tileDims[0],
      maxTilesY: tileDims[1],
      time: 13500,
      dayTime: true,
      bloodMoon: false,
      eclipse: false,
      rain: false,
      sandstorm: false,
      hardmode: false,
      difficulty: this.install.difficulty,
      invasionSize: 0,
      meteorsDropped: 0,
      lastSavedAt: new Date().toISOString(),
      npcs: [],
    };

    this.groups = new GroupManager(
      this.settings.DefaultGuestGroupName,
      this.settings.DefaultRegistrationGroupName
    );
    this.users = new Map();
    this.usersById = new Map();
    this.nextUserId = 1;
    this.bans = new Map();
    this.nextBanTicket = 1;
    this.itemBans = [];
    this.projectileBans = [];
    this.tileBans = [];
    this.warps = [];
    this.regions = [];
    this.backups = [];
    this.plugins = [];
    this.players = [];
    this.tokens = new Map();
    this.tokenBucket = new Map();
    this.logs = [];
    this.broadcasts = [];

    this.addLog('info', 'Server', `Initialized "${this.name}" (${this.world.name}) on port ${port}, REST port ${restPort}.`);
  }

  ensureSetupShareToken(): string {
    if (!this.setupShareToken) {
      this.setupShareToken = crypto.randomBytes(24).toString('base64url');
    }
    return this.setupShareToken;
  }

  rotateSetupShareToken(): string {
    this.setupShareToken = crypto.randomBytes(24).toString('base64url');
    return this.setupShareToken;
  }

  applyPreset(preset: ServerPreset) {
    this.settings = { ...this.settings, ...preset.settings, MaxSlots: preset.maxPlayers };
    this.ssc = { ...this.ssc, ...preset.ssc };
    this.install.difficulty = preset.difficulty;
    this.install.autoCreate = preset.worldSize;
    this.install.worldEvil = preset.worldEvil;
    this.install.maxPlayers = preset.maxPlayers;
    this.world.difficulty = preset.difficulty;
    const dims = preset.worldSize === 1 ? [4200, 1200] : preset.worldSize === 2 ? [6400, 1800] : [8400, 2400];
    this.world.maxTilesX = dims[0];
    this.world.maxTilesY = dims[1];
    this.motd = [...preset.motd];
    this.rules = [...preset.rules];
    this.addLog('info', 'Preset', `Applied "${preset.name}" preset (${preset.tagline}).`);
  }

  addLog(level: LogEntry['level'], source: string, message: string) {
    this.logs.push({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level,
      source,
      message,
    });
    if (this.logs.length > 300) {
      this.logs.splice(0, this.logs.length - 300);
    }
  }

  addBroadcast(message: string, sender = 'Console') {
    const entry: BroadcastEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      sender,
      message,
    };
    this.broadcasts.unshift(entry);
    if (this.broadcasts.length > 50) this.broadcasts.length = 50;
    this.addLog('info', 'Broadcast', `[${sender}] ${message}`);
    return entry;
  }

  getUptimeString(): string {
    if (this.status !== 'running') return '0.00:00:00';
    const totalSeconds = Math.floor((Date.now() - this.startedAt) / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${days}.${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  }

  getWorldDisplayName(): string {
    return this.settings.UseServerName && this.settings.ServerName
      ? this.settings.ServerName
      : this.world.name;
  }

  createUser(username: string, password: string, group?: string): UserAccount {
    const name = String(username || '').trim();
    if (!name) throw new Error('Username cannot be empty.');
    if (this.users.has(name)) throw new Error(`Account '${name}' already exists.`);
    const minLen = Math.max(4, this.settings.MinimumPasswordLength);
    if (!password || String(password).length < minLen) {
      throw new Error(`Password must be at least ${minLen} characters.`);
    }
    const groupName = group?.trim() || this.settings.DefaultRegistrationGroupName;
    if (!this.groups.getGroupByName(groupName)) {
      throw new Error(`Group '${groupName}' does not exist.`);
    }
    const workFactor = Math.min(12, Math.max(5, this.settings.BCryptWorkFactor));
    const account: UserAccount = {
      id: this.nextUserId++,
      name,
      passwordHash: bcrypt.hashSync(String(password), workFactor),
      group: groupName,
      registered: new Date().toISOString(),
      lastAccessed: new Date().toISOString(),
    };
    this.users.set(name, account);
    this.usersById.set(account.id, account);
    this.addLog('info', 'Accounts', `Created user account '${name}' in group '${groupName}'.`);
    return account;
  }

  verifyUserPassword(account: UserAccount | null, password?: string): boolean {
    if (!account || !password) return false;
    return bcrypt.compareSync(String(password), account.passwordHash);
  }

  updateUserPassword(account: UserAccount, newPassword: string): void {
    const minLen = Math.max(4, this.settings.MinimumPasswordLength);
    if (!newPassword || String(newPassword).length < minLen) {
      throw new Error(`Password must be at least ${minLen} characters.`);
    }
    const workFactor = Math.min(12, Math.max(5, this.settings.BCryptWorkFactor));
    account.passwordHash = bcrypt.hashSync(String(newPassword), workFactor);
    this.addLog('info', 'Accounts', `Updated password for '${account.name}'.`);
  }

  updateUserGroup(account: UserAccount, groupName: string): void {
    if (!this.groups.getGroupByName(groupName)) {
      throw new Error(`Group '${groupName}' does not exist.`);
    }
    account.group = groupName;
    this.addLog('info', 'Accounts', `Moved user '${account.name}' to group '${groupName}'.`);
  }

  removeUser(account: UserAccount): void {
    this.users.delete(account.name);
    this.usersById.delete(account.id);
    for (const [token, data] of this.tokens.entries()) {
      if (data.username === account.name) this.tokens.delete(token);
    }
    this.addLog('info', 'Accounts', `Deleted user account '${account.name}'.`);
  }

  issueToken(username: string, userGroupName: string): string {
    let tokenHash: string;
    do {
      tokenHash = crypto.randomBytes(32).toString('hex').toUpperCase();
    } while (this.tokens.has(tokenHash));
    this.tokens.set(tokenHash, {
      username,
      userGroupName,
      createdAt: new Date().toISOString(),
    });
    this.addLog('info', 'REST', `Issued REST token for '${username}' (${userGroupName}).`);
    return tokenHash;
  }

  insertBan(identifier: string, reason = 'Banned', banningUser = 'Server', startDate?: Date, endDate?: Date | null) {
    const cleanId = String(identifier || '').trim();
    const validPrefixes = ['ip:', 'name:', 'acc:', 'uuid:'];
    if (!validPrefixes.some((p) => cleanId.startsWith(p))) {
      return { ban: null, message: `Identifier must start with one of: ${validPrefixes.join(', ')}` };
    }
    const start = startDate && !Number.isNaN(startDate.getTime()) ? startDate : new Date();
    const hasEnd = Boolean(endDate && !Number.isNaN(endDate.getTime()));
    const ban: BanEntry = {
      ticketNumber: this.nextBanTicket++,
      identifier: cleanId,
      reason: reason || 'Banned',
      banningUser,
      startDateTicks: dateToDotNetTicks(start),
      endDateTicks: hasEnd ? dateToDotNetTicks(endDate!) : MAX_DATETIME_TICKS.toString(),
      createdAt: start.toISOString(),
      expiresAt: hasEnd ? endDate!.toISOString() : null,
    };
    this.bans.set(ban.ticketNumber, ban);
    if (cleanId.startsWith('ip:')) this.players = this.players.filter((p) => p.ip !== cleanId.slice(3));
    if (cleanId.startsWith('name:')) this.players = this.players.filter((p) => p.name !== cleanId.slice(5));
    if (cleanId.startsWith('acc:')) this.players = this.players.filter((p) => p.accountName !== cleanId.slice(4));
    if (cleanId.startsWith('uuid:')) this.players = this.players.filter((p) => p.uuid !== cleanId.slice(5));
    this.addLog('warn', 'Bans', `Added ban #${ban.ticketNumber} for ${cleanId} (${ban.reason}) by ${banningUser}.`);
    return { ban, message: 'OK' };
  }

  createBackup(): BackupEntry {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeWorld = this.world.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
    const entry: BackupEntry = {
      id: crypto.randomUUID(),
      filename: `${safeWorld}.${stamp}.bak`,
      worldName: this.world.name,
      sizeBytes: this.world.maxTilesX * this.world.maxTilesY,
      createdAt: new Date().toISOString(),
    };
    this.backups.unshift(entry);
    if (this.backups.length > 30) this.backups.length = 30;
    this.world.lastSavedAt = entry.createdAt;
    this.addLog('info', 'Backups', `Created backup ${entry.filename}.`);
    return entry;
  }

  getPackagesMap(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const p of this.plugins) {
      if (p.enabled && p.packageId) out[p.packageId] = p.version;
    }
    return out;
  }

  serialize() {
    return {
      id: this.id,
      name: this.name,
      engine: this.engine,
      mode: this.mode,
      remoteUrl: this.remoteUrl,
      remoteToken: this.remoteToken,
      remoteLastSyncAt: this.remoteLastSyncAt,
      remoteLastError: this.remoteLastError,
      setupShareToken: this.setupShareToken,
      status: this.status,
      createdAt: this.createdAt,
      startedAt: this.startedAt,
      settings: this.settings,
      ssc: this.ssc,
      install: this.install,
      motd: this.motd,
      rules: this.rules,
      whitelist: this.whitelist,
      world: this.world,
      groups: this.groups.serialize(),
      users: Array.from(this.users.values()),
      nextUserId: this.nextUserId,
      bans: Array.from(this.bans.values()),
      nextBanTicket: this.nextBanTicket,
      itemBans: this.itemBans,
      projectileBans: this.projectileBans,
      tileBans: this.tileBans,
      warps: this.warps,
      regions: this.regions,
      backups: this.backups,
      plugins: this.plugins,
      players: this.players,
      tokens: Array.from(this.tokens.entries()),
      logs: this.logs.slice(-200),
      broadcasts: this.broadcasts.slice(0, 50),
    };
  }

  static deserialize(data: any): ServerInstance {
    const s = new ServerInstance({
      id: String(data.id),
      name: String(data.name || 'TShock Server'),
      engine: data.engine === 'tmodloader' ? 'tmodloader' : data.engine === 'vanilla' ? 'vanilla' : 'tshock',
      worldName: String(data.world?.name || 'TerrariaWorld'),
      port: Number(data.settings?.ServerPort || data.install?.port || 7777),
      restPort: Number(data.settings?.RestApiPort || data.install?.restPort || 7878),
      maxPlayers: Number(data.settings?.MaxSlots || 8),
      mode: data.mode === 'remote' ? 'remote' : 'managed',
      remoteUrl: String(data.remoteUrl || ''),
      remoteToken: String(data.remoteToken || ''),
      install: data.install || {},
    });
    s.remoteLastSyncAt = data.remoteLastSyncAt || null;
    s.remoteLastError = String(data.remoteLastError || '');
    s.setupShareToken = String(data.setupShareToken || '');
    s.status = data.status === 'stopped' ? 'stopped' : 'running';
    s.createdAt = String(data.createdAt || s.createdAt);
    s.startedAt = Number(data.startedAt || Date.now());
    if (data.settings) s.settings = { ...s.settings, ...data.settings };
    if (data.ssc) s.ssc = { ...s.ssc, ...data.ssc };
    if (Array.isArray(data.motd)) s.motd = data.motd.map(String);
    if (Array.isArray(data.rules)) s.rules = data.rules.map(String);
    if (Array.isArray(data.whitelist)) s.whitelist = data.whitelist.map(String);
    if (data.world) s.world = { ...s.world, ...data.world };
    if (Array.isArray(data.groups)) s.groups.loadFromSnapshot(data.groups);
    s.users.clear();
    s.usersById.clear();
    if (Array.isArray(data.users)) {
      for (const u of data.users) {
        if (u?.name && u?.passwordHash) {
          s.users.set(u.name, u);
          s.usersById.set(u.id, u);
        }
      }
    }
    s.nextUserId = Number(data.nextUserId || s.users.size + 1);
    s.bans.clear();
    if (Array.isArray(data.bans)) {
      for (const b of data.bans) {
        if (typeof b?.ticketNumber === 'number') s.bans.set(b.ticketNumber, b);
      }
    }
    s.nextBanTicket = Number(data.nextBanTicket || s.bans.size + 1);
    s.itemBans = Array.isArray(data.itemBans) ? data.itemBans : [];
    s.projectileBans = Array.isArray(data.projectileBans) ? data.projectileBans : [];
    s.tileBans = Array.isArray(data.tileBans) ? data.tileBans : [];
    s.warps = Array.isArray(data.warps) ? data.warps : [];
    s.regions = Array.isArray(data.regions) ? data.regions : [];
    s.backups = Array.isArray(data.backups) ? data.backups : [];
    s.plugins = Array.isArray(data.plugins) ? data.plugins : [];
    // Never restore stale local players across app restarts — live players come strictly from active server!
    s.players = [];
    s.tokens.clear();
    if (Array.isArray(data.tokens)) {
      for (const pair of data.tokens) {
        if (Array.isArray(pair) && typeof pair[0] === 'string' && pair[1]) {
          s.tokens.set(pair[0], pair[1]);
        }
      }
    }
    s.logs = Array.isArray(data.logs) ? data.logs : [];
    s.broadcasts = Array.isArray(data.broadcasts) ? data.broadcasts : [];
    return s;
  }

  toSummary() {
    const rt = processManager.getStatus(this.id);
    const liveStatus = this.mode === 'remote' ? this.status : rt.runtimeStatus === 'stopped' ? 'stopped' : 'running';
    return {
      id: this.id,
      name: this.name,
      engine: this.engine,
      runtimeStatus: this.mode === 'remote' ? this.status : rt.runtimeStatus,
      pid: rt.pid,
      mode: this.mode,
      remoteUrl: this.remoteUrl,
      hasRemoteToken: Boolean(this.remoteToken),
      remoteLastSyncAt: this.remoteLastSyncAt,
      remoteLastError: this.remoteLastError,
      status: liveStatus,
      port: this.settings.ServerPort,
      restPort: this.settings.RestApiPort,
      worldName: this.getWorldDisplayName(),
      worldSize: `${this.world.maxTilesX}*${this.world.maxTilesY}`,
      playerCount: this.players.filter((p) => p.active).length,
      maxPlayers: this.settings.MaxSlots,
      userCount: this.users.size,
      banCount: this.bans.size,
      pluginCount: this.plugins.length,
      uptime: this.getUptimeString(),
      createdAt: this.createdAt,
      tshockVersion: this.install.tshockVersion,
    };
  }

  toDetail() {
    return {
      ...this.toSummary(),
      hasSetupShareToken: Boolean(this.setupShareToken),
      settings: this.settings,
      ssc: this.ssc,
      install: this.install,
      motd: this.motd,
      rules: this.rules,
      whitelist: this.whitelist,
      world: this.world,
      groups: this.groups.listGroups().map((g) => g.toJSON()),
      users: Array.from(this.users.values()).map((u) => ({
        id: u.id,
        name: u.name,
        group: u.group,
        registered: u.registered,
        lastAccessed: u.lastAccessed,
      })),
      tokens: Array.from(this.tokens.entries()).map(([token, data]) => ({
        preview: `${token.slice(0, 8)}...${token.slice(-6)}`,
        username: data.username,
        userGroupName: data.userGroupName,
        createdAt: data.createdAt,
      })),
      bans: Array.from(this.bans.values()),
      itemBans: this.itemBans,
      projectileBans: this.projectileBans,
      tileBans: this.tileBans,
      warps: this.warps,
      regions: this.regions,
      backups: this.backups,
      plugins: this.plugins,
      players: this.players,
      logs: this.logs,
      broadcasts: this.broadcasts,
    };
  }
}

const BASE_DATA_DIR = getDataRoot();

function resolveDataFilePath(): string {
  const baseDir = getDataRoot();
  const configured = path.basename(process.env.TSHOCK_DATA_FILE || 'tshocker-store.json');
  const safeName = configured.endsWith('.json') ? configured : 'tshocker-store.json';
  const resolved = path.resolve(baseDir, safeName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return path.resolve(baseDir, 'tshocker-store.json');
  }
  return resolved;
}

export class TShockerStore {
  servers: Map<string, ServerInstance>;
  defaultServerId: string;
  studioAdmins: Map<string, StudioAdminAccount>;
  dataFilePath: string;
  lastSavedAt: string | null;
  private saveTimer: ReturnType<typeof setTimeout> | null;

  constructor() {
    this.servers = new Map();
    this.studioAdmins = new Map();
    this.defaultServerId = 'default';
    this.dataFilePath = resolveDataFilePath();
    this.lastSavedAt = null;
    this.saveTimer = null;

    const loaded = this.loadFromDisk();
    if (!loaded || this.servers.size === 0) {
      const initial = new ServerInstance({
        id: 'default',
        name: process.env.TSHOCK_SERVER_NAME || 'Forest Sanctuary',
        worldName: process.env.TSHOCK_WORLD_NAME || 'TerrariaWorld',
        port: Number.parseInt(process.env.TSHOCK_SERVER_PORT || '7777', 10),
        restPort: Number.parseInt(process.env.TSHOCK_REST_PORT || '7878', 10),
        maxPlayers: Number.parseInt(process.env.TSHOCK_MAX_SLOTS || '8', 10),
      });

      const envAdminUser = process.env.TSHOCK_ADMIN_USERNAME?.trim();
      const envAdminPass = process.env.TSHOCK_ADMIN_PASSWORD;
      if (envAdminUser && envAdminPass && envAdminPass.length >= 4) {
        initial.createUser(envAdminUser, envAdminPass, 'superadmin');
      }

      this.servers.set(initial.id, initial);
      this.defaultServerId = initial.id;
      this.saveNow();
    }
  }

  private loadFromDisk(): boolean {
    try {
      if (!fs.existsSync(this.dataFilePath)) return false;
      const raw = fs.readFileSync(this.dataFilePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.servers)) return false;
      this.servers.clear();
      for (const sData of parsed.servers) {
        const instance = ServerInstance.deserialize(sData);
        this.servers.set(instance.id, instance);
      }
      this.defaultServerId =
        parsed.defaultServerId && this.servers.has(parsed.defaultServerId)
          ? parsed.defaultServerId
          : Array.from(this.servers.keys())[0] || 'default';

      this.studioAdmins.clear();
      if (Array.isArray(parsed.studioAdmins)) {
        for (const a of parsed.studioAdmins) {
          if (a?.username && a?.passwordHash) {
            this.studioAdmins.set(String(a.username).toLowerCase(), a);
          }
        }
      }
      this.lastSavedAt = parsed.savedAt || null;
      return true;
    } catch (err) {
      console.error('[TShocker Store] Failed to load JSON store from disk:', err);
      return false;
    }
  }

  scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 150);
  }

  saveNow() {
    try {
      fs.mkdirSync(BASE_DATA_DIR, { recursive: true });
      const now = new Date().toISOString();
      const payload = JSON.stringify(
        {
          version: 2,
          savedAt: now,
          defaultServerId: this.defaultServerId,
          studioAdmins: Array.from(this.studioAdmins.values()),
          servers: Array.from(this.servers.values()).map((s) => s.serialize()),
        },
        null,
        2
      );
      const tmp = `${this.dataFilePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, payload, 'utf8');
      fs.renameSync(tmp, this.dataFilePath);
      this.lastSavedAt = now;
    } catch (err) {
      console.error('[TShocker Store] Failed to persist JSON store:', err);
    }
  }

  getServer(id?: string | null): ServerInstance | null {
    if (id && this.servers.has(id)) return this.servers.get(id)!;
    return this.servers.get(this.defaultServerId) || Array.from(this.servers.values())[0] || null;
  }

  findServerBySetupToken(token: string): ServerInstance | null {
    if (!token || token.length < 16) return null;
    for (const s of this.servers.values()) {
      if (s.setupShareToken && s.setupShareToken.length === token.length) {
        const a = Buffer.from(s.setupShareToken);
        const b = Buffer.from(token);
        if (crypto.timingSafeEqual(a, b)) return s;
      }
    }
    return null;
  }

  listServers(): ServerInstance[] {
    return Array.from(this.servers.values());
  }

  createServer(opts: ConstructorParameters<typeof ServerInstance>[0]): ServerInstance {
    const server = new ServerInstance(opts);
    this.servers.set(server.id, server);
    this.saveNow();
    return server;
  }

  deleteServer(id: string): boolean {
    if (this.servers.size <= 1) return false;
    const deleted = this.servers.delete(id);
    if (deleted && this.defaultServerId === id) {
      this.defaultServerId = Array.from(this.servers.keys())[0];
    }
    if (deleted) this.saveNow();
    return deleted;
  }

  // --- Studio Multi-Admin Auth Helpers ---
  createStudioAdmin(username: string, password: string, role: 'owner' | 'admin' = 'admin'): StudioAdminAccount {
    const clean = String(username || '').trim();
    if (!clean || clean.length < 2) throw new Error('Username must be at least 2 characters.');
    if (!password || String(password).length < 6) throw new Error('Password must be at least 6 characters.');
    const key = clean.toLowerCase();
    if (this.studioAdmins.has(key)) throw new Error(`Studio admin '${clean}' already exists.`);
    const acct: StudioAdminAccount = {
      id: crypto.randomUUID(),
      username: clean,
      passwordHash: bcrypt.hashSync(String(password), 10),
      role,
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
    };
    this.studioAdmins.set(key, acct);
    this.saveNow();
    return acct;
  }

  verifyStudioAdmin(username: string, password: string): StudioAdminAccount | null {
    const key = String(username || '').trim().toLowerCase();
    const acct = this.studioAdmins.get(key);
    if (!acct || !password) return null;
    if (!bcrypt.compareSync(String(password), acct.passwordHash)) return null;
    acct.lastLoginAt = new Date().toISOString();
    this.scheduleSave();
    return acct;
  }

  listStudioAdmins() {
    return Array.from(this.studioAdmins.values()).map((a) => ({
      id: a.id,
      username: a.username,
      role: a.role,
      createdAt: a.createdAt,
      lastLoginAt: a.lastLoginAt,
    }));
  }

  deleteStudioAdmin(id: string): boolean {
    for (const [key, acct] of this.studioAdmins.entries()) {
      if (acct.id === id) {
        if (this.studioAdmins.size <= 1) return false;
        this.studioAdmins.delete(key);
        this.saveNow();
        return true;
      }
    }
    return false;
  }
}

export const appStore = new TShockerStore();
