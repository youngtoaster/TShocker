export interface InstallConfig {
  platform: 'linux' | 'windows' | 'osx';
  arch: 'x64' | 'arm64';
  deployMode: 'native' | 'docker' | 'source';
  dotnetVersion: string;
  tshockVersion: string;
  installDir: string;
  worldFile: string;
  worldSelectPath: string;
  autoCreate: 0 | 1 | 2 | 3; // 0=none, 1=small, 2=medium, 3=large
  difficulty: 0 | 1 | 2 | 3; // 0=normal, 1=expert, 2=master, 3=journey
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

export function getDotnetRuntimeUrl(platform: InstallConfig['platform'], arch: InstallConfig['arch'], version: string): string {
  const ext = platform === 'windows' ? 'zip' : 'tar.gz';
  const osSlug = platform === 'windows' ? 'win' : platform;
  return `https://dotnetcli.azureedge.net/dotnet/Runtime/${version}/dotnet-runtime-${version}-${osSlug}-${arch}.${ext}`;
}

export function buildCliFlags(cfg: InstallConfig): string[] {
  const flags: string[] = [];
  if (cfg.ip && cfg.ip !== '0.0.0.0') flags.push('-ip', cfg.ip);
  flags.push('-port', String(cfg.port || 7777));
  flags.push('-maxplayers', String(cfg.maxPlayers || 8));
  if (cfg.worldFile) {
    flags.push('-world', cfg.worldFile);
  } else if (cfg.worldSelectPath) {
    flags.push('-worldselectpath', cfg.worldSelectPath);
  }
  if (cfg.autoCreate > 0) flags.push('-autocreate', String(cfg.autoCreate));
  if (cfg.autoCreate > 0) {
    flags.push('-difficulty', String(cfg.difficulty));
    flags.push('-worldevil', cfg.worldEvil);
  }
  if (cfg.tileProvider === 'heaptile') flags.push('-heaptile');
  if (cfg.tileProvider === 'constileation') flags.push('-constileation');
  if (cfg.password) flags.push('-pass', `"${cfg.password.replace(/"/g, '')}"`);
  if (cfg.configPath) flags.push('-configpath', cfg.configPath);
  if (cfg.logPath) flags.push('-logpath', cfg.logPath);
  if (cfg.crashDir) flags.push('-crashdir', cfg.crashDir);
  if (cfg.additionalPlugins) flags.push('-additionalplugins', cfg.additionalPlugins);
  if (cfg.ignoreVersion) flags.push('-ignoreversion');
  if (cfg.forceUpdate) flags.push('-forceupdate');
  if (cfg.secure) flags.push('-secure');
  if (cfg.autoShutdown) flags.push('-autoshutdown');
  if (cfg.logClear) flags.push('-logclear');
  return flags;
}

export function generateInstallArtifacts(
  serverName: string,
  cfg: InstallConfig,
  configJson: Record<string, unknown>,
  sscJson: Record<string, unknown>,
  motdLines: string[],
  rulesLines: string[],
  whitelistLines: string[],
  packagesMap: Record<string, string>
) {
  const safeName = serverName.toLowerCase().replace(/[^a-z0-9-_]+/g, '-') || 'tshock-server';
  const dotnetUrl = getDotnetRuntimeUrl(cfg.platform, cfg.arch, cfg.dotnetVersion);
  const dotnetArchive = dotnetUrl.split('/').pop() || 'dotnet-runtime.tar.gz';
  const flagsStr = buildCliFlags(cfg).join(' ');
  const tshockArch = `${cfg.platform}-${cfg.arch}`;
  const tshockReleaseUrl = `https://github.com/Pryaxis/TShock/releases/download/v${cfg.tshockVersion}/TShock-${cfg.tshockVersion}-for-Terraria-1.4.4.9-${tshockArch}-Release.zip`;

  const installSh = `#!/usr/bin/env bash
set -euo pipefail

# Automated TShock ${cfg.tshockVersion} installer for ${cfg.platform}-${cfg.arch}
INSTALL_DIR="${cfg.installDir || './tshock-server'}"
mkdir -p "$INSTALL_DIR/dotnet" "$INSTALL_DIR/tshock/logs" "$INSTALL_DIR/tshock/crashes" "$INSTALL_DIR/worlds" "$INSTALL_DIR/plugins"
cd "$INSTALL_DIR"

echo "Downloading .NET ${cfg.dotnetVersion} runtime..."
curl -fL "${dotnetUrl}" -o "${dotnetArchive}"
tar -xzf "${dotnetArchive}" -C dotnet
chmod +x dotnet/dotnet
rm -f "${dotnetArchive}"

echo "Downloading TShock ${cfg.tshockVersion} (${tshockArch})..."
curl -fL "${tshockReleaseUrl}" -o tshock-release.zip
unzip -o tshock-release.zip
rm -f tshock-release.zip
chmod +x ./TShock.Server || true

echo "Launching TShock server..."
export DOTNET_ROOT="$(pwd)/dotnet"
export PATH="$DOTNET_ROOT:$PATH"
exec ./TShock.Server ${flagsStr}
`;

  const installPs1 = `# Automated TShock ${cfg.tshockVersion} installer for Windows (${cfg.arch})
$ErrorActionPreference = "Stop"
$InstallDir = "${cfg.installDir || '.\\tshock-server'}"
New-Item -ItemType Directory -Force -Path "$InstallDir\\dotnet", "$InstallDir\\tshock\\logs", "$InstallDir\\tshock\\crashes", "$InstallDir\\worlds", "$InstallDir\\plugins" | Out-Null
Set-Location $InstallDir

Write-Host "Downloading .NET ${cfg.dotnetVersion} runtime..."
Invoke-WebRequest -Uri "${getDotnetRuntimeUrl('windows', cfg.arch, cfg.dotnetVersion)}" -OutFile "dotnet-runtime.zip"
Expand-Archive -Path "dotnet-runtime.zip" -DestinationPath "dotnet" -Force
Remove-Item "dotnet-runtime.zip"

Write-Host "Downloading TShock ${cfg.tshockVersion}..."
Invoke-WebRequest -Uri "https://github.com/Pryaxis/TShock/releases/download/v${cfg.tshockVersion}/TShock-${cfg.tshockVersion}-for-Terraria-1.4.4.9-win-${cfg.arch}-Release.zip" -OutFile "tshock-release.zip"
Expand-Archive -Path "tshock-release.zip" -DestinationPath "." -Force
Remove-Item "tshock-release.zip"

$env:DOTNET_ROOT = (Resolve-Path ".\\dotnet").Path
Write-Host "Starting TShock Server..."
& .\\TShock.Server.exe ${flagsStr}
`;

  const startSh = `#!/usr/bin/env bash
set -euo pipefail
export DOTNET_ROOT="$(pwd)/dotnet"
export PATH="$DOTNET_ROOT:$PATH"
exec ./TShock.Server ${flagsStr}
`;

  const startBat = `@echo off
set DOTNET_ROOT=%cd%\\dotnet
set PATH=%DOTNET_ROOT%;%PATH%
TShock.Server.exe ${flagsStr}
pause
`;

  const dockerCompose = `services:
  ${safeName}:
    image: ghcr.io/pryaxis/tshock:v${cfg.tshockVersion}
    container_name: ${safeName}
    restart: unless-stopped
    stdin_open: true
    tty: true
    ports:
      - "${cfg.port}:7777"
      - "${cfg.restPort}:7878"
    volumes:
      - ./tshock:/tshock
      - ./worlds:/worlds
      - ./plugins:/plugins
    command:
      - "-configpath"
      - "/tshock"
      - "-logpath"
      - "/tshock/logs"
      - "-crashdir"
      - "/tshock/crashes"
      - "-worldselectpath"
      - "/worlds"
      - "-additionalplugins"
      - "/plugins"
      - "-port"
      - "7777"
      - "-maxplayers"
      - "${cfg.maxPlayers}"${cfg.autoCreate > 0 ? `\n      - "-autocreate"\n      - "${cfg.autoCreate}"\n      - "-difficulty"\n      - "${cfg.difficulty}"\n      - "-worldevil"\n      - "${cfg.worldEvil}"` : ''}${cfg.tileProvider === 'heaptile' ? `\n      - "-heaptile"` : cfg.tileProvider === 'constileation' ? `\n      - "-constileation"` : ''}${cfg.forceUpdate ? `\n      - "-forceupdate"` : ''}${cfg.ignoreVersion ? `\n      - "-ignoreversion"` : ''}${cfg.secure ? `\n      - "-secure"` : ''}
`;

  return {
    cliCommand: `${cfg.platform === 'windows' ? 'TShock.Server.exe' : './TShock.Server'} ${flagsStr}`,
    dotnetRuntimeUrl: dotnetUrl,
    tshockReleaseUrl,
    files: {
      'install.sh': installSh,
      'install.ps1': installPs1,
      'start.sh': startSh,
      'start.bat': startBat,
      'docker-compose.yml': dockerCompose,
      'config.json': JSON.stringify({ Settings: configJson }, null, 2),
      'sscconfig.json': JSON.stringify({ Settings: sscJson }, null, 2),
      'motd.txt': motdLines.join('\n'),
      'rules.txt': rulesLines.join('\n'),
      'whitelist.txt': whitelistLines.join('\n'),
      'packages.json': JSON.stringify({ packages: packagesMap }, null, 2),
    },
  };
}
