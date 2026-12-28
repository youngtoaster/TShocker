import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { getDotnetDir, getEngineDir, getServerDir } from './paths.ts';
import { processManager } from './processManager.ts';
import { ensureDotnetMajorInstalled } from './updater.ts';
import type { ServerInstance } from './store.ts';

export interface QuickJoinModConfig {
  enabled: boolean;
  label: string;
  host: string;
  port: number;
  password: string;
  includePassword: boolean;
  showAddress: boolean;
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
  enabledInJson: boolean;
  serverRunning: boolean;
  needsRestart: boolean;
  lastBuildError: string;
}

const MOD_INTERNAL_NAME = 'QuickJoinServer';

function configFilePath(serverDir: string): string {
  return path.join(serverDir, 'quick-join-mod.json');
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

function configHash(cfg: Pick<QuickJoinModConfig, 'label' | 'host' | 'port' | 'password' | 'includePassword' | 'showAddress'>): string {
  return JSON.stringify({
    label: cfg.label,
    host: cfg.host,
    port: cfg.port,
    password: cfg.includePassword ? cfg.password : '',
    showAddress: cfg.showAddress,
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
      return {
        ...base,
        ...raw,
        port: Number(raw.port) || base.port,
        version: /^\d+\.\d+\.\d+$/.test(String(raw.version || '')) ? String(raw.version) : '1.0.0',
      };
    }
  } catch {}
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
  const cfg = readQuickJoinConfig(server);
  const enabledList = readEnabledJson(modsDir);
  const tmodExists = fs.existsSync(tmodPath);
  const enabledInJson = enabledList.includes(MOD_INTERNAL_NAME);
  const serverRunning = processManager.isRunning(server.id);
  const supported = server.engine === 'tmodloader';
  const currentHash = configHash(cfg);
  const dirty = cfg.enabled && (!tmodExists || currentHash !== cfg.lastBuiltHash);

  return {
    supported,
    unsupportedReason: supported
      ? ''
      : 'Quick-Join menu button mods (.tmod) are supported on tModLoader realms.',
    config: cfg,
    tmodExists,
    tmodPath,
    enabledInJson,
    serverRunning,
    needsRestart: Boolean(serverRunning && (dirty || (cfg.enabled && tmodExists))),
    lastBuildError,
  };
}

function generateQuickJoinSource(cfg: QuickJoinModConfig): { buildTxt: string; sourceCs: string } {
  const safeLabel = (cfg.label || 'JOIN SERVER').replace(/[^\x20-\x7E]/g, '').trim() || 'JOIN SERVER';
  const safeHost = (cfg.host || '127.0.0.1').trim();
  const safePort = Number.isInteger(cfg.port) && cfg.port >= 1 && cfg.port <= 65535 ? cfg.port : 7777;
  const safePassword = cfg.includePassword ? cfg.password || '' : '';

  const buildTxt = [
    `displayName = Quick Join: ${safeLabel}`,
    'author = TShocker',
    `version = ${cfg.version}`,
    'side = Both',
    'hideCode = true',
    'hideResources = true',
  ].join('\n');

  const sourceCs = `using System;
using System.Reflection;
using Terraria;
using Terraria.Audio;
using Terraria.GameContent;
using Terraria.ID;
using Terraria.ModLoader;
using Terraria.UI.Chat;

namespace ${MOD_INTERNAL_NAME}
{
    public class ${MOD_INTERNAL_NAME} : Mod
    {
    }

    public class QuickJoinSystem : ModSystem
    {
        private const string ButtonLabel = ${csStringLiteral(safeLabel)};
        private const string TargetHost = ${csStringLiteral(safeHost)};
        private const int TargetPort = ${safePort};
        private const string TargetPassword = ${csStringLiteral(safePassword)};
        private const bool ShowAddress = ${cfg.showAddress ? 'true' : 'false'};

        private static QuickJoinSystem _instance;

        private bool _pendingJoin;
        private bool _sawCharSelect;
        private bool _wasHovered;
        private bool _prevMouseLeft;
        private float _hoverScale = 1f;
        private bool _initAttempted;
        private bool _initOk;

        // Cinematic liquid-leak transition state
        private int _leakPhase; // 0 = idle, 1 = leaking out over menu, 2 = fading out onto char select
        private float _leakTimer;
        private const float LeakDuration = 0.88f;
        private const float FadeOutDuration = 0.32f;
        private int _originLeft;
        private int _originTop;
        private int _originW;
        private int _originH;
        private float[] _dripOffsets;
        private float[] _dripSpeeds;
        private float[] _topOffsets;
        private float[] _sideOffsets;
        private const int DripColumns = 40;
        private const int SideRows = 24;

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
        private MethodInfo _fontMeasure;
        private MethodInfo _drawTextShadow;
        private MethodInfo _drawCursor;
        private int _drawCursorParamCount;
        private MethodInfo _drawThickCursor;
        private int _drawThickCursorParamCount;
        private MethodInfo _loadPlayers;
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

        public override void Load()
        {
            if (Main.dedServ)
                return;
            _instance = this;

            MethodInfo drawMenu = typeof(Main).GetMethod(
                "DrawMenu",
                BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
            if (drawMenu == null)
                return;

            ParameterInfo[] ps = drawMenu.GetParameters();
            if (ps.Length != 1)
                return;

            Type gameTimeType = ps[0].ParameterType;
            Type origType = typeof(Action<,>).MakeGenericType(typeof(Main), gameTimeType);
            Type hookType = typeof(Action<,,>).MakeGenericType(origType, typeof(Main), gameTimeType);

            MethodInfo genericHook = typeof(QuickJoinSystem)
                .GetMethod(nameof(OnDrawMenuTyped), BindingFlags.Static | BindingFlags.NonPublic)
                .MakeGenericMethod(gameTimeType);

            // Real static delegate (Target == null) required by MonoMod.RuntimeDetour.Hook
            Delegate hook = Delegate.CreateDelegate(hookType, null, genericHook);
            MonoModHooks.Add(drawMenu, hook);
        }

        public override void Unload()
        {
            _instance = null;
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

                // Resolve SpriteBatch.Begin(sort, blend, sampler, depth, rast, effect, matrix)
                if (sortT != null && blendT != null && samplerT != null && depthT != null && rastT != null && effT != null && matrixT != null)
                {
                    _sbBegin = sbT.GetMethod("Begin", new[] { sortT, blendT, samplerT, depthT, rastT, effT, matrixT });
                    _sbEnd = sbT.GetMethod("End", Type.EmptyTypes);
                    _sortDeferred = Enum.Parse(sortT, "Deferred");
                    _blendAlpha = ReadStaticMember(FindStaticMember(blendT, "AlphaBlend"));
                    _samplerPoint = ReadStaticMember(FindStaticMember(samplerT, "PointClamp"));
                }

                _sbDrawRect = sbT.GetMethod("Draw", new[] { texT, rectT, colorT });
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
                _goldColor = _colorCtor.Invoke(new object[] { 255, 208, 72, 255 });
                _emeraldColor = _colorCtor.Invoke(new object[] { 36, 232, 152, 255 });
                _cyanColor = _colorCtor.Invoke(new object[] { 64, 224, 255, 255 });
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

                _initOk = _spriteBatchMember != null && _sbDrawRect != null && _fontMeasure != null && _drawTextShadow != null && _rectCtor != null && _vec2Ctor != null && _colorCtor != null && _colorLerp != null && _colorMul != null;

                // Optional: keep Terraria software cursor drawn ON TOP of our button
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
                }

                // Precompute seeded organic leak offsets so animation is smooth & deterministic
                _dripOffsets = new float[DripColumns];
                _dripSpeeds = new float[DripColumns];
                _topOffsets = new float[DripColumns];
                _sideOffsets = new float[SideRows];
                Random rng = new Random(1337);
                for (int i = 0; i < DripColumns; i++)
                {
                    float distFromCenter = Math.Abs((i + 0.5f) / DripColumns - 0.5f) * 2f;
                    _dripOffsets[i] = (float)(rng.NextDouble() * 0.22) + distFromCenter * 0.14f;
                    _dripSpeeds[i] = 0.85f + (float)(rng.NextDouble() * 0.55);
                    _topOffsets[i] = (float)(rng.NextDouble() * 0.25) + distFromCenter * 0.12f;
                }
                for (int i = 0; i < SideRows; i++)
                {
                    _sideOffsets[i] = (float)(rng.NextDouble() * 0.22);
                }

                return _initOk;
            }
            catch
            {
                return false;
            }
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
                    return;
                }

                // Track character select flow so clicking Back returns cleanly to normal menu
                if (_pendingJoin)
                {
                    if (Main.menuMode == 1)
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
                    }
                    else if (Main.menuMode == 12 || Main.menuMode == 13 || Main.menuMode == 14 || Main.menuMode == 882)
                    {
                        _pendingJoin = false;
                        _sawCharSelect = false;
                        _leakPhase = 0;
                        StartAutoConnect();
                        _prevMouseLeft = Main.mouseLeft;
                        return;
                    }
                }

                // Draw flashy button exclusively on the main title menu (menuMode == 0),
                // or keep running the leak fade-out cleanly on entry to Character Select.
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
                        DrawLeakOutAnimation(sb);
                    }
                    else if (_leakPhase == 2)
                    {
                        DrawLeakFadeOut(sb);
                    }
                    else if (Main.menuMode == 0)
                    {
                        DrawFlashyButton(sb);
                    }

                    // Always redraw Terraria's cursor ON TOP so it never disappears behind the button or overlay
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
            catch
            {
                // Never break the Terraria main menu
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
                try
                {
                    Netplay.StartTcpClient();
                }
                catch
                {
                }
            });
        }

        private void FillRect(object sb, int x, int y, int w, int h, object color)
        {
            if (w <= 0 || h <= 0) return;
            object rect = _rectCtor.Invoke(new object[] { x, y, w, h });
            _sbDrawRect.Invoke(sb, new object[] { _pixelTex, rect, color });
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
            catch
            {
            }
        }

        private void DrawFlashyButton(object sb)
        {
            Measure(_titleFont, ButtonLabel, out float rawTitleW, out float rawTitleH);
            string subText = ShowAddress ? (TargetHost + ":" + TargetPort) : "Click to auto-connect";
            Measure(_subFont, subText, out float rawSubW, out float rawSubH);

            float titleW = rawTitleW * 0.62f;
            float subW = rawSubW * 0.85f;
            float baseW = Math.Max(310f, Math.Max(titleW, subW) + 64f);
            float baseH = 74f;

            float centerX = Main.screenWidth * 0.5f;
            float centerY = Main.screenHeight <= 760
                ? Main.screenHeight - baseH * 0.5f - 22f
                : Math.Min(Main.screenHeight - baseH * 0.5f - 44f, Math.Max(656f, Main.screenHeight * 0.72f));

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

            // Layered animated outer glow halo
            for (int g = 3; g >= 1; g--)
            {
                int pad = g * 5 + (hovered ? 3 : 0);
                float alpha = (hovered ? 0.22f : 0.13f + pulse * 0.08f) / g;
                FillRect(sb, left - pad, top - pad, iw + pad * 2, ih + pad * 2, ColorMul(accent, alpha));
            }

            // Animated border frame
            int border = hovered ? 4 : 3;
            FillRect(sb, left - border, top - border, iw + border * 2, ih + border * 2, accent);

            // Deep obsidian-emerald body
            object bgTop = _colorCtor.Invoke(new object[] { hovered ? 16 : 10, hovered ? 48 : 28, hovered ? 42 : 30, hovered ? 248 : 238 });
            object bgBot = _colorCtor.Invoke(new object[] { hovered ? 10 : 7, hovered ? 26 : 16, hovered ? 38 : 24, hovered ? 250 : 245 });
            int halfH = ih / 2;
            FillRect(sb, left, top, iw, halfH, bgTop);
            FillRect(sb, left, top + halfH, iw, ih - halfH, bgBot);

            // Top glossy accent strip
            FillRect(sb, left, top, iw, 2, ColorMul(_whiteColor, hovered ? 0.45f : 0.28f));

            // Diagonal shimmer sweep every ~3.2s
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

            // Corner spark gems
            int gem = 6;
            object gemColor = ColorLerp(_goldColor, _whiteColor, pulse * 0.6f);
            FillRect(sb, left - 2, top - 2, gem, gem, gemColor);
            FillRect(sb, left + iw - gem + 2, top - 2, gem, gem, gemColor);
            FillRect(sb, left - 2, top + ih - gem + 2, gem, gem, gemColor);
            FillRect(sb, left + iw - gem + 2, top + ih - gem + 2, gem, gem, gemColor);

            // Bold title & sub-line
            float titleScale = 0.62f * _hoverScale;
            Measure(_titleFont, ButtonLabel, out float stw, out float sth);
            float tx = centerX - stw * titleScale * 0.5f;
            float ty = centerY - sth * titleScale * 0.66f - 4f * _hoverScale;
            object titleColor = hovered ? _whiteColor : ColorLerp(_whiteColor, _goldColor, 0.35f + pulse * 0.25f);
            DrawText(sb, _titleFont, ButtonLabel, tx, ty, titleColor, titleScale);

            string activeSub = hovered ? ("CONNECT -> " + TargetHost + ":" + TargetPort) : subText;
            float subScale = 0.82f * _hoverScale;
            Measure(_subFont, activeSub, out float ssw, out float _);
            float sx = centerX - ssw * subScale * 0.5f;
            float sy = centerY + 11f * _hoverScale;
            object subColor = hovered ? _goldColor : ColorLerp(_emeraldColor, _cyanColor, wave);
            DrawText(sb, _subFont, activeSub, sx, sy, subColor, subScale);

            // Edge-triggered click detection (works reliably even after orig(DrawMenu) consumes mouseLeftRelease!)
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
            catch
            {
            }
        }

        private void DrawLeakOutAnimation(object sb)
        {
            _leakTimer += 1f / 60f;
            float p = Math.Clamp(_leakTimer / LeakDuration, 0f, 1f);
            float t = Main.GlobalTimeWrappedHourly;
            int sw = Main.screenWidth;
            int sh = Main.screenHeight;

            // Phase 1 (0..0.16): punchy flash burst + expanding shockwave border from the button
            float impact = Math.Clamp(p / 0.16f, 0f, 1f);
            float flood = Math.Clamp((p - 0.12f) / 0.68f, 0f, 1f);
            float easedFlood = flood * flood * (3f - 2f * flood); // smoothstep

            // Draw darkening veil creeping outward once leak starts
            float veilAlpha = Math.Clamp(easedFlood * 1.15f, 0f, 1f) * 0.45f;
            if (veilAlpha > 0.01f)
                FillRect(sb, 0, 0, sw, sh, _colorCtor.Invoke(new object[] { 4, 8, 14, (int)(veilAlpha * 255) }));

            object voidDeep = _colorCtor.Invoke(new object[] { 6, 12, 18, 255 });
            object voidMid = _colorCtor.Invoke(new object[] { 10, 30, 32, 255 });
            object edgeColor = ColorLerp(_goldColor, ColorLerp(_emeraldColor, _cyanColor, (float)(Math.Sin(t * 9f) * 0.5 + 0.5)), 0.42f);

            // Expanding core rectangle leaking outward from the exact button rect
            float coreGrow = Math.Clamp(flood * 1.08f, 0f, 1f);
            int curLeft = (int)MathHelperLerp(_originLeft, -20, coreGrow * coreGrow);
            int curRight = (int)MathHelperLerp(_originLeft + _originW, sw + 20, coreGrow * coreGrow);
            int curTop = (int)MathHelperLerp(_originTop, -20, Math.Pow(coreGrow, 1.55));
            int curBot = (int)MathHelperLerp(_originTop + _originH, sh + 20, Math.Pow(coreGrow, 1.35));

            // Main expanding body
            FillRect(sb, curLeft, curTop, curRight - curLeft, curBot - curTop, voidDeep);

            // Organic liquid drip columns spilling DOWN from the button
            float colW = (float)sw / DripColumns;
            for (int i = 0; i < DripColumns; i++)
            {
                float local = Math.Clamp((flood - _dripOffsets[i]) / Math.Max(0.18f, 0.72f - _dripOffsets[i]), 0f, 1f);
                float dropProg = local * local * _dripSpeeds[i];
                int cx = (int)(i * colW);
                int cw = (int)Math.Ceiling(colW) + 1;

                // Downward dripping tendril
                int dripStart = _originTop + _originH - 6;
                int dripLen = (int)((sh - dripStart + 40) * Math.Min(1.2f, dropProg));
                if (dripLen > 0)
                {
                    FillRect(sb, cx, dripStart, cw, dripLen, voidDeep);
                    FillRect(sb, cx, dripStart + Math.Max(0, dripLen - 20), cw, 16, voidMid);
                    FillRect(sb, cx, dripStart + Math.Max(0, dripLen - 6), cw, 6, edgeColor);
                }

                // Upward rising surge covering the menu & logo
                float upLocal = Math.Clamp((flood - _topOffsets[i]) / Math.Max(0.2f, 0.74f - _topOffsets[i]), 0f, 1f);
                float upProg = upLocal * upLocal * _dripSpeeds[(i * 7 + 3) % DripColumns];
                int upBottom = _originTop + 8;
                int upLen = (int)((upBottom + 40) * Math.Min(1.2f, upProg));
                if (upLen > 0)
                {
                    int upTop = upBottom - upLen;
                    FillRect(sb, cx, upTop, cw, upLen, voidDeep);
                    FillRect(sb, cx, upTop, cw, 14, voidMid);
                    FillRect(sb, cx, upTop, cw, 5, edgeColor);
                }
            }

            // Sideways oozing rows spilling LEFT & RIGHT
            float rowH = (float)sh / SideRows;
            for (int r = 0; r < SideRows; r++)
            {
                float sLocal = Math.Clamp((flood - _sideOffsets[r]) / Math.Max(0.2f, 0.72f - _sideOffsets[r]), 0f, 1f);
                float sProg = sLocal * sLocal;
                int ry = (int)(r * rowH);
                int rh = (int)Math.Ceiling(rowH) + 1;
                if (sProg > 0.01f)
                {
                    int leftLen = (int)((_originLeft + 40) * Math.Min(1.2f, sProg));
                    int rightLen = (int)((sw - (_originLeft + _originW) + 40) * Math.Min(1.2f, sProg));
                    if (leftLen > 0)
                    {
                        int lx = _originLeft - leftLen;
                        FillRect(sb, lx, ry, leftLen, rh, voidDeep);
                        FillRect(sb, lx, ry, 5, rh, edgeColor);
                    }
                    if (rightLen > 0)
                    {
                        int rx = _originLeft + _originW;
                        FillRect(sb, rx, ry, rightLen, rh, voidDeep);
                        FillRect(sb, rx + rightLen - 5, ry, 5, rh, edgeColor);
                    }
                }
            }

            // Shockwave ring right off the clicked button
            if (p < 0.55f)
            {
                float ringP = p / 0.55f;
                int pad = (int)(ringP * ringP * 260f);
                int ringThick = Math.Max(2, (int)((1f - ringP) * 10f));
                object ringCol = ColorMul(edgeColor, (1f - ringP) * 0.9f);
                FillRect(sb, _originLeft - pad, _originTop - pad, _originW + pad * 2, ringThick, ringCol);
                FillRect(sb, _originLeft - pad, _originTop + _originH + pad - ringThick, _originW + pad * 2, ringThick, ringCol);
                FillRect(sb, _originLeft - pad, _originTop - pad, ringThick, _originH + pad * 2, ringCol);
                FillRect(sb, _originLeft + _originW + pad - ringThick, _originTop - pad, ringThick, _originH + pad * 2, ringCol);
            }

            // Initial bright white-gold impact flash inside the button
            if (impact < 1f)
            {
                FillRect(sb, _originLeft, _originTop, _originW, _originH, ColorMul(_whiteColor, (1f - impact) * 0.85f));
            }

            // Solid full-screen cover near end of animation
            if (p > 0.78f)
            {
                float coverA = Math.Clamp((p - 0.78f) / 0.14f, 0f, 1f);
                FillRect(sb, 0, 0, sw, sh, _colorCtor.Invoke(new object[] { 6, 12, 18, (int)(coverA * 255) }));
            }

            // Center title emerging inside the consumed portal screen
            float textA = Math.Clamp((p - 0.42f) / 0.30f, 0f, 1f);
            if (textA > 0.02f)
            {
                float centerX = sw * 0.5f;
                float centerY = sh * 0.5f;
                Measure(_titleFont, ButtonLabel, out float tw, out float th);
                float ts = 0.92f + (1f - textA) * 0.18f;
                DrawText(sb, _titleFont, ButtonLabel, centerX - tw * ts * 0.5f, centerY - th * ts * 0.75f, ColorMul(_goldColor, textA), ts);

                string status = "OPENING PORTAL  " + TargetHost + ":" + TargetPort;
                Measure(_subFont, status, out float subw, out float _);
                DrawText(sb, _subFont, status, centerX - subw * 0.95f * 0.5f, centerY + 18f, ColorMul(_emeraldColor, textA), 0.95f);

                // Animated thin loading bar
                int barW = 280;
                int barH = 4;
                int bx = (int)(centerX - barW * 0.5f);
                int by = (int)(centerY + 46f);
                FillRect(sb, bx, by, barW, barH, ColorMul(_whiteColor, textA * 0.18f));
                FillRect(sb, bx, by, (int)(barW * p), barH, ColorMul(edgeColor, textA));
            }

            // Transition cleanly into Character Select -> instant auto-connect!
            if (p >= 1f)
            {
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
            FillRect(sb, 0, 0, Main.screenWidth, Main.screenHeight, _colorCtor.Invoke(new object[] { 6, 12, 18, (int)(alpha * 255) }));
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

  const next: QuickJoinModConfig = {
    ...current,
    ...patch,
    label: String(patch.label !== undefined ? patch.label : current.label).replace(/[^\x20-\x7E]/g, '').trim().slice(0, 32) || 'JOIN SERVER',
    host: parsedAddr.host,
    port: parsedAddr.port,
    password: String(patch.password !== undefined ? patch.password : current.password),
    includePassword: patch.includePassword !== undefined ? Boolean(patch.includePassword) : current.includePassword,
    showAddress: patch.showAddress !== undefined ? Boolean(patch.showAddress) : current.showAddress,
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
  const nextHash = configHash(next);
  const needsBuild = Boolean(options.forceRebuild) || !fs.existsSync(tmodPath) || nextHash !== current.lastBuiltHash;

  if (!needsBuild) {
    setQuickJoinModEnabled(server, true);
    return { ok: true, status: getQuickJoinModStatus(server) };
  }

  // Bump patch version whenever rebuilding an existing built mod so clients auto-update on rejoin!
  if (fs.existsSync(tmodPath) && current.lastBuiltAt) {
    next.version = bumpPatchVersion(current.version);
  }

  // Ensure .NET 8 and tModLoader exist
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
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.mkdirSync(modSrc, { recursive: true });
    fs.mkdirSync(modsDir, { recursive: true });

    const { buildTxt, sourceCs } = generateQuickJoinSource(next);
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

    const result = await new Promise<{ code: number | null; out: string }>((resolve) => {
      const child = spawn(spec.cmd, [spec.args[0], '-build', modSrc, '-tmlsavedirectory', serverDir], {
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

    if (result.code !== 0 || !fs.existsSync(tmodPath)) {
      const tail = result.out.trim().split(/\r?\n/).filter(Boolean).slice(-6).join(' | ');
      const errMsg = tail || `tModLoader -build exited with code ${result.code}`;
      server.addLog('error', 'QuickJoin', `Build failed: ${errMsg}`);
      return { ok: false, status: getQuickJoinModStatus(server, errMsg), error: errMsg };
    }

    next.lastBuiltAt = new Date().toISOString();
    next.lastBuiltHash = nextHash;
    writeQuickJoinConfig(serverDir, next);
    setQuickJoinModEnabled(server, true);
    server.addLog('info', 'QuickJoin', `Built ${MOD_INTERNAL_NAME} v${next.version} -> ${next.host}:${next.port} (enabled in enabled.json).`);
    return { ok: true, status: getQuickJoinModStatus(server) };
  } catch (err: any) {
    const errMsg = err?.message || 'Failed to build QuickJoinServer mod.';
    server.addLog('error', 'QuickJoin', `Build failed: ${errMsg}`);
    return { ok: false, status: getQuickJoinModStatus(server, errMsg), error: errMsg };
  } finally {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }
}
