import React, { useEffect, useRef, useState } from 'react';
import { Save, Download, Upload, X, ExternalLink } from 'lucide-react';
import type { QuickJoinModStatus, ServerDetail } from '../types';
import { apiFetch, downloadTextFile, openExternalUrl, parseTerrariaColoredLine } from '../lib/api';

interface ConfigViewProps {
  server: ServerDetail;
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const CONFIG_SECTIONS = [
  {
    title: 'Server & networking',
    fields: [
      { key: 'ServerName', label: 'ServerName', type: 'text' },
      { key: 'UseServerName', label: 'UseServerName', type: 'bool' },
      { key: 'ServerPort', label: 'ServerPort', type: 'number' },
      { key: 'MaxSlots', label: 'MaxSlots', type: 'number' },
      { key: 'ReservedSlots', label: 'ReservedSlots', type: 'number' },
      { key: 'ServerPassword', label: 'ServerPassword', type: 'text' },
      { key: 'WorldTileProvider', label: 'WorldTileProvider', type: 'select', options: ['constileation', 'heaptile', 'default'] },
      { key: 'DebugLogs', label: 'DebugLogs', type: 'bool' },
    ],
  },
  {
    title: 'Backup & save',
    fields: [
      { key: 'AutoSave', label: 'AutoSave', type: 'bool' },
      { key: 'AnnounceSave', label: 'AnnounceSave', type: 'bool' },
      { key: 'BackupInterval', label: 'BackupInterval (min)', type: 'number' },
      { key: 'BackupKeepFor', label: 'BackupKeepFor (min)', type: 'number' },
      { key: 'SaveWorldOnCrash', label: 'SaveWorldOnCrash', type: 'bool' },
      { key: 'SaveWorldOnLastPlayerExit', label: 'SaveWorldOnLastPlayerExit', type: 'bool' },
    ],
  },
  {
    title: 'World & gameplay',
    fields: [
      { key: 'PvPMode', label: 'PvPMode', type: 'select', options: ['normal', 'always', 'pvpwithnoteam', 'disabled'] },
      { key: 'ForceTime', label: 'ForceTime', type: 'select', options: ['normal', 'day', 'night'] },
      { key: 'SpawnProtection', label: 'SpawnProtection', type: 'bool' },
      { key: 'SpawnProtectionRadius', label: 'SpawnProtectionRadius', type: 'number' },
      { key: 'DisableBuild', label: 'DisableBuild', type: 'bool' },
      { key: 'DisableHardmode', label: 'DisableHardmode', type: 'bool' },
      { key: 'DisableTombstones', label: 'DisableTombstones', type: 'bool' },
      { key: 'AllowCrimsonCreep', label: 'AllowCrimsonCreep', type: 'bool' },
      { key: 'AllowCorruptionCreep', label: 'AllowCorruptionCreep', type: 'bool' },
      { key: 'AllowHallowCreep', label: 'AllowHallowCreep', type: 'bool' },
      { key: 'MaxHP', label: 'MaxHP', type: 'number' },
      { key: 'MaxMP', label: 'MaxMP', type: 'number' },
    ],
  },
  {
    title: 'Security & anti-cheat',
    fields: [
      { key: 'RequireLogin', label: 'RequireLogin', type: 'bool' },
      { key: 'EnableWhitelist', label: 'EnableWhitelist', type: 'bool' },
      { key: 'MaximumLoginAttempts', label: 'MaximumLoginAttempts', type: 'number' },
      { key: 'MinimumPasswordLength', label: 'MinimumPasswordLength', type: 'number' },
      { key: 'BCryptWorkFactor', label: 'BCryptWorkFactor', type: 'number' },
      { key: 'RangeChecks', label: 'RangeChecks', type: 'bool' },
      { key: 'TileKillThreshold', label: 'TileKillThreshold', type: 'number' },
      { key: 'TilePlaceThreshold', label: 'TilePlaceThreshold', type: 'number' },
      { key: 'ProjectileThreshold', label: 'ProjectileThreshold', type: 'number' },
      { key: 'MaxDamage', label: 'MaxDamage', type: 'number' },
    ],
  },
  {
    title: 'REST API & storage',
    fields: [
      { key: 'RestApiEnabled', label: 'RestApiEnabled', type: 'bool' },
      { key: 'RestApiPort', label: 'RestApiPort', type: 'number' },
      { key: 'EnableTokenEndpointAuthentication', label: 'EnableTokenEndpointAuthentication', type: 'bool' },
      { key: 'LogRest', label: 'LogRest', type: 'bool' },
      { key: 'StorageType', label: 'StorageType', type: 'select', options: ['sqlite', 'mysql', 'postgres'] },
      { key: 'SqliteDBPath', label: 'SqliteDBPath', type: 'text' },
    ],
  },
] as const;

export default function ConfigView({ server, onRefresh, onNotify }: ConfigViewProps) {
  const [subTab, setSubTab] = useState<'config' | 'ssc' | 'motd' | 'rules'>('config');
  const [settings, setSettings] = useState<Record<string, any>>(server.settings);
  const [ssc, setSsc] = useState<Record<string, any>>(server.ssc);
  const [motdText, setMotdText] = useState(server.motd.join('\n'));
  const [rulesText, setRulesText] = useState(server.rules.join('\n'));
  const [saving, setSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const prevServerIdRef = useRef(server.id);
  const [qjmStatus, setQjmStatus] = useState<QuickJoinModStatus | null>(null);
  const [qjmBusy, setQjmBusy] = useState(false);

  useEffect(() => {
    if (subTab !== 'ssc' || server.engine !== 'tmodloader') return;
    let active = true;
    apiFetch<QuickJoinModStatus>(`/api/servers/${server.id}/quick-join-mod`)
      .then((res) => { if (active) setQjmStatus(res); })
      .catch(() => {});
    return () => { active = false; };
  }, [subTab, server.id, server.engine]);

  const updateClientLoginOption = async (patch: { autoSelectFirstPlayer?: boolean; showChangeCharacterButton?: boolean }) => {
    setQjmBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; status: QuickJoinModStatus }>(
        `/api/servers/${server.id}/quick-join-mod`,
        {
          method: 'PUT',
          body: JSON.stringify({
            ...patch,
            forceRebuild: Boolean(qjmStatus?.config.enabled),
          }),
        }
      );
      setQjmStatus(res.status);
      onNotify(
        res.status.config.enabled
          ? `Updated & rebuilt QuickJoinServer v${res.status.config.version}.${res.status.serverRunning ? ' Restart server to push to players.' : ''}`
          : 'Saved character option. Enable Quick-Join mod under Internet (playit) to push it to clients.'
      );
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setQjmBusy(false);
    }
  };

  // Import modal
  const [showImport, setShowImport] = useState(false);
  const [importType, setImportType] = useState<'config.json' | 'sscconfig.json' | 'motd.txt' | 'rules.txt' | 'whitelist.txt' | 'packages.json'>('config.json');
  const [importText, setImportText] = useState('');
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const serverChanged = prevServerIdRef.current !== server.id;
    if (serverChanged || !isDirty) {
      setSettings(server.settings);
      setSsc(server.ssc);
      setMotdText(server.motd.join('\n'));
      setRulesText(server.rules.join('\n'));
      if (serverChanged) {
        setIsDirty(false);
        prevServerIdRef.current = server.id;
      }
    }
  }, [server.id, server.settings, server.ssc, server.motd, server.rules, isDirty]);

  const handleSave = async () => {
    setSaving(true);
    try {
      if (subTab === 'config') {
        await apiFetch(`/api/servers/${server.id}/config`, { method: 'PUT', body: JSON.stringify({ settings }) });
        onNotify('Saved config.json to disk.');
      } else if (subTab === 'ssc') {
        await apiFetch(`/api/servers/${server.id}/ssc`, { method: 'PUT', body: JSON.stringify({ ssc }) });
        onNotify('Saved sscconfig.json to disk.');
      } else if (subTab === 'motd') {
        await apiFetch(`/api/servers/${server.id}/text-files`, { method: 'PUT', body: JSON.stringify({ motd: motdText }) });
        onNotify('Saved motd.txt to disk.');
      } else {
        await apiFetch(`/api/servers/${server.id}/text-files`, { method: 'PUT', body: JSON.stringify({ rules: rulesText }) });
        onNotify('Saved rules.txt to disk.');
      }
      setIsDirty(false);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (lower.includes('sscconfig')) setImportType('sscconfig.json');
    else if (lower.includes('config')) setImportType('config.json');
    else if (lower.includes('motd')) setImportType('motd.txt');
    else if (lower.includes('rules')) setImportType('rules.txt');
    else if (lower.includes('whitelist')) setImportType('whitelist.txt');
    else if (lower.includes('packages')) setImportType('packages.json');
    const reader = new FileReader();
    reader.onload = () => setImportText(String(reader.result || ''));
    reader.readAsText(file);
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importText.trim()) return;
    setImporting(true);
    try {
      await apiFetch(`/api/servers/${server.id}/import`, {
        method: 'POST',
        body: JSON.stringify({ type: importType, content: importText }),
      });
      setShowImport(false);
      setImportText('');
      setIsDirty(false);
      onNotify(`Imported ${importType} successfully.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadCurrent = () => {
    if (subTab === 'config') downloadTextFile('config.json', JSON.stringify({ Settings: settings }, null, 2), 'application/json');
    if (subTab === 'ssc') downloadTextFile('sscconfig.json', JSON.stringify({ Settings: ssc }, null, 2), 'application/json');
    if (subTab === 'motd') downloadTextFile('motd.txt', motdText);
    if (subTab === 'rules') downloadTextFile('rules.txt', rulesText);
  };

  const motdReplacements = {
    '%map%': server.worldName,
    '%onlineplayers%': String(server.playerCount),
    '%serverslots%': String(server.maxPlayers),
    '%players%': server.players.map((p) => p.name).join(', ') || 'None',
    '%specifier%': settings.CommandSpecifier || '/',
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-6 border-b border-[#d6d0c4] dark:border-white/10">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#151b17] dark:text-[#e8edf3]">
            Configuration &amp; Files
          </h1>
          <p className="mt-1 text-sm text-[#586058] dark:text-[#8b98a9]">
            Edit or import existing <code className="font-mono">config.json</code>, <code className="font-mono">sscconfig.json</code>, <code className="font-mono">motd.txt</code>, and <code className="font-mono">rules.txt</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#eae6dd] dark:bg-[#0d1117] border border-[#d6d0c4] dark:border-white/10">
            {[
              { id: 'config', label: 'config.json' },
              { id: 'ssc', label: 'sscconfig.json' },
              { id: 'motd', label: 'motd.txt' },
              { id: 'rules', label: 'rules.txt' },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id as any)}
                className={`px-3 py-1.5 text-xs font-mono rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                  subTab === t.id
                    ? 'bg-emerald-700 text-white dark:bg-emerald-600'
                    : 'text-[#586058] dark:text-[#8b98a9]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button
            onClick={() => setShowImport(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/20 cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Import File
          </button>
          <button
            onClick={handleDownloadCurrent}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] text-[#151b17] dark:text-[#e8edf3] hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Download
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white terraria-btn-primary cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </div>

      {subTab === 'config' && (
        <div className="space-y-6">
          {CONFIG_SECTIONS.map((sec) => (
            <section key={sec.title} className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-4 terraria-panel">
              <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">{sec.title}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {sec.fields.map((f) => {
                  const val = settings[f.key];
                  if (f.type === 'bool') {
                    return (
                      <label key={f.key} className="flex items-center justify-between px-3 py-2.5 rounded-lg border border-[#d6d0c4] dark:border-white/10 cursor-pointer">
                        <span className="font-mono text-xs text-[#151b17] dark:text-[#d5e0ec]">{f.label}</span>
                        <input
                          type="checkbox"
                          checked={Boolean(val)}
                          onChange={(e) => {
                            setIsDirty(true);
                            setSettings((prev) => ({ ...prev, [f.key]: e.target.checked }));
                          }}
                          className="rounded border-[#d6d0c4] text-emerald-600 focus:ring-emerald-500"
                        />
                      </label>
                    );
                  }
                  if (f.type === 'select') {
                    return (
                      <label key={f.key} className="block">
                        <span className="font-mono text-xs text-[#586058] dark:text-[#8b98a9]">{f.label}</span>
                        <select
                          value={String(val ?? '')}
                          onChange={(e) => {
                            setIsDirty(true);
                            setSettings((prev) => ({ ...prev, [f.key]: e.target.value }));
                          }}
                          className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                        >
                          {f.options?.map((o) => (
                            <option key={o} value={o}>{o}</option>
                          ))}
                        </select>
                      </label>
                    );
                  }
                  return (
                    <label key={f.key} className="block">
                      <span className="font-mono text-xs text-[#586058] dark:text-[#8b98a9]">{f.label}</span>
                      <input
                        type={f.type === 'number' ? 'number' : 'text'}
                        value={val ?? ''}
                        onChange={(e) => {
                          setIsDirty(true);
                          setSettings((prev) => ({
                            ...prev,
                            [f.key]: f.type === 'number' ? Number(e.target.value) : e.target.value,
                          }));
                        }}
                        className="mt-1 w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                      />
                    </label>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {subTab === 'ssc' && (
        <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-5 terraria-panel">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#d6d0c4] dark:border-white/10">
            <div className="space-y-1 max-w-xl">
              <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">
                Server-side characters (SSC)
              </h2>
              <p className="text-xs text-[#586058] dark:text-[#8b98a9]">
                {server.engine === 'tshock' ? (
                  <>Stores player inventories, health, mana, and stats inside TShock&apos;s server database instead of on each player&apos;s PC. Writes to <code className="font-mono">sscconfig.json</code>.</>
                ) : server.engine === 'tmodloader' ? (
                  <>Uses the Steam Workshop mod <code className="font-mono">SSC - Server Side Character</code> (#2961902830). Enabling SSC toggles it in <code className="font-mono">Mods/enabled.json</code> and installs it automatically if missing.</>
                ) : (
                  <>Official Vanilla <code className="font-mono">TerrariaServer.exe</code> has no built-in SSC protocol enforcement. Your preference is saved, but switch to TShock (native) or tModLoader (mod #2961902830) for real server-side characters.</>
                )}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  openExternalUrl(
                    server.engine === 'tmodloader'
                      ? 'https://steamcommunity.com/sharedfiles/filedetails/?id=2961902830'
                      : 'https://tshock.readme.io/docs/server-side-character-config'
                  )
                }
                className="inline-flex items-center gap-1 text-xs text-[#586058] dark:text-[#8b98a9] hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {server.engine === 'tmodloader' ? 'Workshop mod' : 'Docs'}
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(ssc.Enabled)}
                disabled={saving}
                onClick={async () => {
                  const next = !Boolean(ssc.Enabled);
                  setSaving(true);
                  try {
                    const res = await apiFetch<{ mode: string; note?: string; modName?: string }>(
                      `/api/servers/${server.id}/ssc/toggle`,
                      {
                        method: 'POST',
                        body: JSON.stringify({ enabled: next }),
                      }
                    );
                    setSsc((prev) => ({ ...prev, Enabled: next }));
                    setIsDirty(false);
                    if (res.mode === 'tml-mod-installing') {
                      onNotify('Installing "SSC - Server Side Character" mod (#2961902830) — watch progress below.');
                    } else if (res.mode === 'vanilla-unsupported' && res.note) {
                      onNotify(res.note, 'error');
                    } else {
                      onNotify(
                        `Server-Side Characters ${next ? 'enabled' : 'disabled'}${res.modName ? ` (${res.modName})` : ''}.`
                      );
                    }
                    onRefresh();
                  } catch (err: any) {
                    onNotify(err.message, 'error');
                  } finally {
                    setSaving(false);
                  }
                }}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors disabled:opacity-50 ${
                  ssc.Enabled
                    ? 'border-emerald-500/50 bg-emerald-600 text-white'
                    : 'border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#586058] dark:text-[#8b98a9]'
                }`}
              >
                {ssc.Enabled ? 'SSC Enabled' : 'SSC Disabled'}
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <label className="flex items-center justify-between px-3 py-2.5 rounded-lg border border-[#d6d0c4] dark:border-white/10 cursor-pointer">
              <span className="font-mono text-xs text-[#151b17] dark:text-[#d5e0ec]">Enabled</span>
              <input
                type="checkbox"
                checked={Boolean(ssc.Enabled)}
                onChange={(e) => { setIsDirty(true); setSsc((prev) => ({ ...prev, Enabled: e.target.checked })); }}
                className="rounded text-emerald-600 focus:ring-emerald-500"
              />
            </label>
            <label className="flex items-center justify-between px-3 py-2.5 rounded-lg border border-[#d6d0c4] dark:border-white/10 cursor-pointer">
              <span className="font-mono text-xs text-[#151b17] dark:text-[#d5e0ec]">WarnPlayersAboutBypassPermission</span>
              <input
                type="checkbox"
                checked={Boolean(ssc.WarnPlayersAboutBypassPermission)}
                onChange={(e) => { setIsDirty(true); setSsc((prev) => ({ ...prev, WarnPlayersAboutBypassPermission: e.target.checked })); }}
                className="rounded text-emerald-600 focus:ring-emerald-500"
              />
            </label>
            <label className="flex items-center justify-between px-3 py-2.5 rounded-lg border border-[#d6d0c4] dark:border-white/10 cursor-pointer">
              <span className="font-mono text-xs text-[#151b17] dark:text-[#d5e0ec]">KeepPlayerAppearance</span>
              <input
                type="checkbox"
                checked={Boolean(ssc.KeepPlayerAppearance)}
                onChange={(e) => { setIsDirty(true); setSsc((prev) => ({ ...prev, KeepPlayerAppearance: e.target.checked })); }}
                className="rounded text-emerald-600 focus:ring-emerald-500"
              />
            </label>
            <label className="block">
              <span className="font-mono text-xs text-[#586058] dark:text-[#8b98a9]">ServerSideCharacterSave (min)</span>
              <input
                type="number"
                value={ssc.ServerSideCharacterSave ?? 5}
                onChange={(e) => { setIsDirty(true); setSsc((prev) => ({ ...prev, ServerSideCharacterSave: Number(e.target.value) })); }}
                className="mt-1 w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
              />
            </label>
            <label className="block">
              <span className="font-mono text-xs text-[#586058] dark:text-[#8b98a9]">LogonDiscardThreshold (ms)</span>
              <input
                type="number"
                value={ssc.LogonDiscardThreshold ?? 250}
                onChange={(e) => { setIsDirty(true); setSsc((prev) => ({ ...prev, LogonDiscardThreshold: Number(e.target.value) })); }}
                className="mt-1 w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
              />
            </label>
            <label className="block">
              <span className="font-mono text-xs text-[#586058] dark:text-[#8b98a9]">StartingHealth</span>
              <input
                type="number"
                value={ssc.StartingHealth ?? 100}
                onChange={(e) => { setIsDirty(true); setSsc((prev) => ({ ...prev, StartingHealth: Number(e.target.value) })); }}
                className="mt-1 w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
              />
            </label>
            <label className="block">
              <span className="font-mono text-xs text-[#586058] dark:text-[#8b98a9]">StartingMana</span>
              <input
                type="number"
                value={ssc.StartingMana ?? 20}
                onChange={(e) => { setIsDirty(true); setSsc((prev) => ({ ...prev, StartingMana: Number(e.target.value) })); }}
                className="mt-1 w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
              />
            </label>
          </div>

          {/* Client Login & In-Game Character Switching (tModLoader) */}
          {server.engine === 'tmodloader' && (
            <div className="pt-4 border-t border-[#d6d0c4] dark:border-white/10 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-[#151b17] dark:text-[#e8edf3]">
                    Client login &amp; character switching (QuickJoinServer)
                  </h3>
                  <p className="text-[11px] text-[#586058] dark:text-[#8b98a9]">
                    Automatically skips Player Select for returning players who already created a character, and optionally adds a <strong>Change Character</strong> button inside the in-game Settings Menu so players can switch mains anytime.
                  </p>
                </div>
                {qjmStatus?.tmodExists && (
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                    v{qjmStatus.config.version}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="flex items-start justify-between gap-3 px-3.5 py-3 rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec]/60 dark:bg-[#0d1117]/60 cursor-pointer">
                  <span className="space-y-0.5">
                    <span className="block text-xs font-medium text-[#151b17] dark:text-[#e8edf3]">
                      Auto-select character on login
                    </span>
                    <span className="block text-[11px] text-[#586058] dark:text-[#8b98a9]">
                      If the player already made a character, pick their last-used main automatically on multiplayer login. New players still see character creation.
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    disabled={qjmBusy || !qjmStatus}
                    checked={Boolean(qjmStatus?.config.autoSelectFirstPlayer)}
                    onChange={(e) => void updateClientLoginOption({ autoSelectFirstPlayer: e.target.checked })}
                    className="accent-emerald-600 w-4 h-4 mt-0.5 shrink-0"
                  />
                </label>

                <label className="flex items-start justify-between gap-3 px-3.5 py-3 rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec]/60 dark:bg-[#0d1117]/60 cursor-pointer">
                  <span className="space-y-0.5">
                    <span className="block text-xs font-medium text-[#151b17] dark:text-[#e8edf3]">
                      Show &quot;Change Character&quot; in Settings Menu
                    </span>
                    <span className="block text-[11px] text-[#586058] dark:text-[#8b98a9]">
                      Adds a clean <strong>Change Character</strong> button in the in-game Settings Menu so players can save, switch their main character, and rejoin smoothly.
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    disabled={qjmBusy || !qjmStatus}
                    checked={qjmStatus ? qjmStatus.config.showChangeCharacterButton !== false : true}
                    onChange={(e) => void updateClientLoginOption({ showChangeCharacterButton: e.target.checked })}
                    className="accent-emerald-600 w-4 h-4 mt-0.5 shrink-0"
                  />
                </label>
              </div>
              {qjmStatus && !qjmStatus.config.enabled && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  Tip: enable and build <strong>QuickJoinServer</strong> under <strong>Internet (playit)</strong> so players receive these login options when joining.
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {subTab === 'motd' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-3 terraria-panel">
            <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">Edit motd.txt</h2>
            <p className="text-xs text-[#586058] dark:text-[#8b98a9]">
              Supports Terraria color tags like <code className="font-mono">[c/7ddff8:text]</code> and variables <code className="font-mono">%map%</code>, <code className="font-mono">%onlineplayers%</code>, <code className="font-mono">%serverslots%</code>, <code className="font-mono">%specifier%</code>.
            </p>
            <textarea
              value={motdText}
              onChange={(e) => { setIsDirty(true); setMotdText(e.target.value); }}
              rows={8}
              className="w-full p-3 text-xs font-mono leading-relaxed rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
            />
          </section>
          <section className="border border-white/10 rounded-xl bg-[#0d1117] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-emerald-300">In-game chat preview</h2>
            <div className="space-y-1.5 text-sm leading-relaxed text-slate-100">
              {motdText.split('\n').map((line, i) => (
                <div key={i}>
                  {parseTerrariaColoredLine(line, motdReplacements).map((seg, j) => (
                    <span key={j} style={seg.color ? { color: seg.color } : undefined}>
                      {seg.text}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {subTab === 'rules' && (
        <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-3 terraria-panel">
          <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">Edit rules.txt</h2>
          <textarea
            value={rulesText}
            onChange={(e) => { setIsDirty(true); setRulesText(e.target.value); }}
            rows={10}
            className="w-full p-3 text-sm font-mono leading-relaxed rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
          />
        </section>
      )}

      {/* Import Modal */}
      {showImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs">
          <div className="w-full max-w-xl rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden shadow-2xl">
            <div className="px-6 py-4 border-b border-[#d6d0c4] dark:border-white/10 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3]">
                Import existing TShock file
              </h2>
              <button onClick={() => setShowImport(false)} className="text-[#586058] hover:text-[#151b17] dark:hover:text-[#e8edf3] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleImportSubmit} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">File type</span>
                  <select
                    value={importType}
                    onChange={(e) => setImportType(e.target.value as any)}
                    className="mt-1 w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                  >
                    <option value="config.json">config.json</option>
                    <option value="sscconfig.json">sscconfig.json</option>
                    <option value="motd.txt">motd.txt</option>
                    <option value="rules.txt">rules.txt</option>
                    <option value="whitelist.txt">whitelist.txt</option>
                    <option value="packages.json">packages.json</option>
                  </select>
                </label>
                <div className="flex items-end">
                  <input ref={fileRef} type="file" accept=".json,.txt" onChange={handleFilePick} className="hidden" />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 text-[#151b17] dark:text-[#e8edf3] hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    Choose File from Disk
                  </button>
                </div>
              </div>

              <label className="block">
                <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">Or paste file contents</span>
                <textarea
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  rows={10}
                  placeholder={`Paste contents of ${importType} here...`}
                  className="mt-1 w-full p-3 text-xs font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                />
              </label>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowImport(false)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 text-[#151b17] dark:text-[#e8edf3] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={importing || !importText.trim()}
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
                >
                  {importing ? 'Importing...' : `Import ${importType}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
