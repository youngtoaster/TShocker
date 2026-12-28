export type ServerEngine = 'tshock' | 'tmodloader' | 'vanilla';
export type RuntimeStatus = 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed';

export type NavTab =
  | 'overview'
  | 'modpacks'
  | 'updates'
  | 'playit'
  | 'console'
  | 'moderation'
  | 'access'
  | 'world'
  | 'config'
  | 'plugins'
  | 'install';

export interface PlayitTunnel {
  address: string;
  localTarget: string;
  proto: string;
}

export interface PlayitConfig {
  autoStartWithServer: boolean;
  promptDismissed: boolean;
  agentName: string;
  installedVersion: string;
  lastClaimUrl: string;
}

export interface PlayitStatus {
  installed: boolean;
  linked: boolean;
  runtimeStatus: 'stopped' | 'starting' | 'running' | 'error';
  pid: number | null;
  startedAt: number | null;
  version: string;
  installDir: string;
  secretPath: string;
  claimInProgress: boolean;
  claimCode: string;
  claimUrl: string;
  claimError: string;
  tunnels: PlayitTunnel[];
  publicAddresses: string[];
  lastError: string;
  config: PlayitConfig;
  logs: Array<{ ts: string; line: string; level: 'info' | 'warn' | 'error' }>;
}

export interface DesktopSettings {
  minimizeToTray: boolean;
  startWithWindows: boolean;
  autoCheckUpdates: boolean;
  browserAccessEnabled?: boolean;
  browserAccessPort?: number;
  browserAccessPasscode?: string;
}

export interface NetworkInfo {
  lanIps: string[];
  primaryLanIp: string | null;
  hostname: string;
  browserAccessEnabled: boolean;
  browserAccessActive: boolean;
  browserAccessPort: number;
  hasPasscode: boolean;
  browserAccessPasscode: string;
  localBrowserUrl: string;
  lanBrowserUrl: string | null;
  restartRequired: boolean;
}

export interface WorldPoi {
  kind: 'spawn' | 'dungeon' | 'shimmer' | 'temple' | 'island';
  label: string;
  x: number;
  y: number;
}

export interface WorldBiomeStats {
  totalSolidTiles: number;
  corruptPct: number;
  crimsonPct: number;
  hallowPct: number;
  junglePct: number;
  snowPct: number;
}

export interface ParsedWorldMeta {
  filePath: string;
  fileName: string;
  fileSize: number;
  modifiedAt: string;
  version: number;
  revision: number;
  name: string;
  seed: string;
  worldId: number;
  maxTilesX: number;
  maxTilesY: number;
  gameMode: number;
  difficultyLabel: string;
  worldSurface: number;
  rockLayer: number;
  spawnTileX: number;
  spawnTileY: number;
  dungeonX: number;
  dungeonY: number;
  crimson: boolean;
  hardmode: boolean;
  time: number;
  dayTime: boolean;
  moonPhase: number;
  bloodMoon: boolean;
  eclipse: boolean;
  specialSeeds: string[];
  altarCount: number;
  shadowOrbSmashed: boolean;
  bosses: Array<{ name: string; defeated: boolean }>;
  tileCountSampled: number;
  pois?: WorldPoi[];
  resources?: import('../server/worldParser').WorldResource[];
  biomes?: WorldBiomeStats;
}

export interface WorldFileEntry {
  fileName: string;
  filePath: string;
  sizeBytes: number;
  modifiedAt: string;
}

export interface DesktopInfo {
  isDesktop: boolean;
  version: string;
  dataRoot: string;
  platform: string;
  settings: DesktopSettings;
}

export interface DesktopBridge {
  isDesktop: boolean;
  getInfo: () => Promise<DesktopInfo>;
  updateSettings: (patch: Partial<DesktopSettings>) => Promise<DesktopSettings>;
  openExternal: (url: string) => Promise<boolean>;
  openBrowser?: () => Promise<boolean>;
  relaunchApp?: () => Promise<boolean>;
  openFolder: (targetPath?: string) => Promise<string>;
  pickFiles: (opts?: { title?: string; filters?: Array<{ name: string; extensions: string[] }> }) => Promise<string[]>;
  setTrayStatus: (text: string) => Promise<boolean>;
  minimizeToTray: () => Promise<boolean>;
  installAppUpdate: (installerPath: string) => Promise<boolean>;
  quitApp: () => Promise<boolean>;
  onOpenUpdates: (cb: () => void) => () => void;
}

declare global {
  interface Window {
    tshockerDesktop?: DesktopBridge;
  }
}

export type JobKind =
  | 'server-install'
  | 'server-update'
  | 'dotnet-install'
  | 'modpack-install'
  | 'modpack-update'
  | 'steamcmd-install'
  | 'app-update'
  | 'backup'
  | 'server-start'
  | 'server-stop'
  | 'playit-install';

export interface JobState {
  id: string;
  kind: JobKind;
  title: string;
  phase: string;
  percent: number;
  bytesDone: number;
  bytesTotal: number;
  speedBps: number;
  etaSeconds: number | null;
  currentItem: string;
  status: 'running' | 'done' | 'error' | 'cancelled';
  error: string | null;
  meta: Record<string, any>;
  logs: Array<{ ts: string; msg: string }>;
  startedAt: string;
  finishedAt: string | null;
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

export interface EngineUpdateStatus {
  installedOnDisk: boolean;
  installedVersion: string | null;
  installedTerrariaVersion: string | null;
  latest: RemoteReleaseInfo | null;
  updateAvailable: boolean;
  error: string | null;
}

export interface UpdateStatusResponse {
  checkedAt: string;
  dotnetReady: boolean;
  localSteamTerrariaVersion?: string | null;
  tshockVersionMismatch?: boolean;
  installed: {
    vanilla?: { version: string | null; terrariaVersion: string | null; installedAt: string | null };
    tshock: { version: string | null; terrariaVersion: string | null; installedAt: string | null };
    tmodloader: { version: string | null; terrariaVersion: string | null; installedAt: string | null };
    dotnet: { version: string | null; installedAt: string | null };
  };
  engines: {
    vanilla?: EngineUpdateStatus;
    tshock: EngineUpdateStatus;
    tmodloader: EngineUpdateStatus;
  };
  app: {
    currentVersion: string;
    updateAvailable: boolean;
    latest: RemoteReleaseInfo | null;
    error?: string;
  };
}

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

export interface SystemInfo {
  appVersion: string;
  platform: string;
  arch: string;
  dataRoot: string;
  tshockDir: string;
  tmodloaderDir: string;
  dotnetDir: string;
  steamCmdInstalled: boolean;
  steamCmdDir: string;
  localSteamWorkshopDirs: string[];
  dotnetDetected: boolean;
  dotnetPath: string | null;
  runningServers: string[];
}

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
  showChangeCharacterButton?: boolean;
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
  pendingBuild?: boolean;
  enabledInJson: boolean;
  serverRunning: boolean;
  needsRestart: boolean;
  lastBuildError: string;
}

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
  mode: 'setup' | 'passcode' | 'accounts' | 'desktop';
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
  appVersion?: string;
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
  engine: ServerEngine;
  runtimeStatus: RuntimeStatus;
  pid: number | null;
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
  npcs?: Array<{ id: number; name: string; friendly: boolean; boss?: boolean; x?: number; y?: number; hp?: number; maxHp?: number }>;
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
