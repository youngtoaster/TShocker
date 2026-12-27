export type NavTab =
  | 'overview'
  | 'install'
  | 'console'
  | 'moderation'
  | 'access'
  | 'world'
  | 'config'
  | 'plugins';

export interface PermissionNode {
  node: string;
  category: string;
  description: string;
}

export interface RestRouteMeta {
  method: string;
  path: string;
  auth: boolean;
  permission: string | null;
  params: string[];
  description: string;
}

export interface ServerPresetMeta {
  id: string;
  name: string;
  tagline: string;
  difficulty: 0 | 1 | 2 | 3;
  worldSize: 1 | 2 | 3;
  worldEvil: 'random' | 'corrupt' | 'crimson';
  maxPlayers: number;
}

export interface StudioAuthStatus {
  mode: 'setup' | 'passcode' | 'accounts';
  setupRequired: boolean;
  hasPasscodeOverride: boolean;
  adminCount: number;
  authenticated: boolean;
  user: { username: string; role: 'owner' | 'admin' } | null;
}

export interface StudioAdminSummary {
  id: string;
  username: string;
  role: 'owner' | 'admin';
  createdAt: string;
  lastLoginAt: string | null;
}

export interface AppMeta {
  tshockVersion: string;
  terrariaVersion: string;
  permissionCategories: string[];
  permissions: PermissionNode[];
  restRoutes: RestRouteMeta[];
  presets: ServerPresetMeta[];
  persistence: {
    engine: string;
    file: string;
    lastSavedAt: string | null;
  };
}

export interface ServerSummary {
  id: string;
  name: string;
  mode: 'managed' | 'remote';
  remoteUrl: string;
  hasRemoteToken: boolean;
  remoteLastSyncAt: string | null;
  remoteLastError: string;
  status: 'running' | 'stopped';
  port: number;
  restPort: number;
  worldName: string;
  worldSize: string;
  playerCount: number;
  maxPlayers: number;
  userCount: number;
  banCount: number;
  pluginCount: number;
  uptime: string;
  createdAt: string;
  tshockVersion: string;
}

export interface InstallConfig {
  platform: 'linux' | 'windows' | 'osx';
  arch: 'x64' | 'arm64';
  deployMode: 'native' | 'docker' | 'source';
  dotnetVersion: string;
  tshockVersion: string;
  installDir: string;
  worldFile: string;
  worldSelectPath: string;
  autoCreate: 0 | 1 | 2 | 3;
  difficulty: 0 | 1 | 2 | 3;
  worldEvil: 'random' | 'corrupt' | 'crimson';
  tileProvider: 'default' | 'heaptile' | 'constileation';
  ip: string;
  port: number;
  restPort: number;
  maxPlayers: number;
  password: string;
  configPath: string;
  logPath: string;
  crashDir: string;
  additionalPlugins: string;
  forceUpdate: boolean;
  ignoreVersion: boolean;
  secure: boolean;
  autoShutdown: boolean;
  logClear: boolean;
}

export interface GroupDetail {
  name: string;
  parent: string;
  chatcolor: string;
  chatcolorPadded: string;
  prefix: string;
  suffix: string;
  permissions: string[];
  negatedpermissions: string[];
  totalpermissions: string[];
  protected: boolean;
}

export interface UserSummary {
  id: number;
  name: string;
  group: string;
  registered: string;
  lastAccessed: string;
}

export interface TokenSummary {
  preview: string;
  username: string;
  userGroupName: string;
  createdAt: string;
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

export interface NamedBanEntry {
  id: string;
  allowedGroups: string[];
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

export interface WorldState {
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
}

export interface ServerDetail extends ServerSummary {
  hasSetupShareToken: boolean;
  settings: Record<string, any>;
  ssc: Record<string, any>;
  install: InstallConfig;
  motd: string[];
  rules: string[];
  whitelist: string[];
  world: WorldState;
  groups: GroupDetail[];
  users: UserSummary[];
  tokens: TokenSummary[];
  bans: BanEntry[];
  itemBans: NamedBanEntry[];
  projectileBans: NamedBanEntry[];
  tileBans: NamedBanEntry[];
  warps: WarpEntry[];
  regions: RegionEntry[];
  backups: BackupEntry[];
  plugins: PluginEntry[];
  players: PlayerEntry[];
  logs: LogEntry[];
  broadcasts: BroadcastEntry[];
}

export interface InstallBundle {
  cliCommand: string;
  dotnetRuntimeUrl: string;
  tshockReleaseUrl: string;
  files: Record<string, string>;
}

export interface SetupLinkInfo {
  token: string;
  bashCommand: string;
  powershellCommand: string;
  bootstrapShUrl: string;
  bootstrapPs1Url: string;
}
