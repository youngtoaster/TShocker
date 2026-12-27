import React, { useEffect, useState } from 'react';
import { Plus, Play, Download, Copy, Check, FolderOpen, HardDrive } from 'lucide-react';
import type { AppMeta, RestRouteMeta, ServerDetail } from '../types';
import { apiFetch, copyToClipboard, downloadTextFile, formatBytes } from '../lib/api';

interface PluginsApiViewProps {
  server: ServerDetail;
  meta: AppMeta;
  savedToken: string;
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export default function PluginsApiView({ server, meta, savedToken, onRefresh, onNotify }: PluginsApiViewProps) {
  const [subTab, setSubTab] = useState<'plugins' | 'rest'>('plugins');
  const [diskDlls, setDiskDlls] = useState<Array<{ fileName: string; sizeBytes: number }>>([]);
  const [pluginsDir, setPluginsDir] = useState('');

  useEffect(() => {
    apiFetch<{ pluginsDir: string; files: Array<{ fileName: string; sizeBytes: number }> }>(
      `/api/servers/${server.id}/plugins/files`
    )
      .then((res) => {
        setPluginsDir(res.pluginsDir);
        setDiskDlls(res.files || []);
      })
      .catch(() => {});
  }, [server.id]);

  // Plugins
  const [pluginName, setPluginName] = useState('');
  const [packageId, setPackageId] = useState('');
  const [version, setVersion] = useState('1.0.0');
  const [author, setAuthor] = useState('');
  const [desc, setDesc] = useState('');

  // REST Explorer
  const [selectedRoute, setSelectedRoute] = useState<RestRouteMeta>(meta.restRoutes[0]);
  const [token, setToken] = useState(savedToken);
  const [paramValues, setParamValues] = useState<Record<string, string>>({});
  const [apiResponse, setApiResponse] = useState<{ status: number; ms: number; body: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);

  const handleAddPlugin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pluginName.trim()) return;
    try {
      await apiFetch(`/api/servers/${server.id}/plugins`, {
        method: 'POST',
        body: JSON.stringify({
          name: pluginName.trim(),
          packageId: packageId.trim() || pluginName.trim(),
          version: version.trim() || '1.0.0',
          author: author.trim() || 'Community',
          description: desc.trim(),
        }),
      });
      setPluginName('');
      setPackageId('');
      setAuthor('');
      setDesc('');
      onNotify('Plugin added to packages.json manifest.');
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleTogglePlugin = async (id: string, enabled: boolean) => {
    try {
      await apiFetch(`/api/servers/${server.id}/plugins/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: !enabled }),
      });
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleDeletePlugin = async (id: string) => {
    try {
      await apiFetch(`/api/servers/${server.id}/plugins/${id}`, { method: 'DELETE' });
      onNotify('Plugin removed.');
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const packagesManifest = JSON.stringify(
    {
      packages: Object.fromEntries(server.plugins.filter((p) => p.enabled).map((p) => [p.packageId, p.version])),
    },
    null,
    2
  );

  const buildRequestUrl = () => {
    let path = selectedRoute.path;
    const qs = new URLSearchParams();
    qs.set('serverId', server.id);
    if (selectedRoute.auth && (token || savedToken)) {
      qs.set('token', token || savedToken);
    }
    for (const p of selectedRoute.params) {
      if (p === 'token') continue;
      const val = paramValues[p];
      if (!val) continue;
      if (path.includes(`:${p}`)) {
        path = path.replace(`:${p}`, encodeURIComponent(val));
      } else {
        qs.set(p, val);
      }
    }
    const queryStr = qs.toString();
    return `${path}${queryStr ? `?${queryStr}` : ''}`;
  };

  const executeRest = async () => {
    setSending(true);
    const url = buildRequestUrl();
    const start = performance.now();
    try {
      const res = await fetch(url, { method: selectedRoute.method === 'POST' ? 'POST' : 'GET' });
      const text = await res.text();
      let formatted = text;
      try {
        formatted = JSON.stringify(JSON.parse(text), null, 2);
      } catch {}
      setApiResponse({ status: res.status, ms: Math.round(performance.now() - start), body: formatted });
      onRefresh();
    } catch (err: any) {
      setApiResponse({ status: 0, ms: Math.round(performance.now() - start), body: err.message });
    } finally {
      setSending(false);
    }
  };

  const curlSnippet = `curl -X ${selectedRoute.method} "${window.location.origin}${buildRequestUrl()}"`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-[#d6d0c4] dark:border-white/10">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#151b17] dark:text-[#e8edf3]">
            Plugins &amp; REST API
          </h1>
          <p className="mt-1 text-sm text-[#586058] dark:text-[#8b98a9]">
            Manage NuGet plugin manifests (<code className="font-mono">packages.json</code>) and execute live TShock REST endpoints.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#eae6dd] dark:bg-[#0d1117] border border-[#d6d0c4] dark:border-white/10">
          <button
            onClick={() => setSubTab('plugins')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              subTab === 'plugins' ? 'bg-emerald-700 text-white dark:bg-emerald-600' : 'text-[#586058] dark:text-[#8b98a9]'
            }`}
          >
            Plugins ({server.plugins.length})
          </button>
          <button
            onClick={() => setSubTab('rest')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              subTab === 'rest' ? 'bg-emerald-700 text-white dark:bg-emerald-600' : 'text-[#586058] dark:text-[#8b98a9]'
            }`}
          >
            REST Explorer
          </button>
        </div>
      </div>

      {subTab === 'plugins' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-6">
            <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-3 terraria-panel">
              <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">Register plugin</h2>
              <form onSubmit={handleAddPlugin} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={pluginName}
                  onChange={(e) => setPluginName(e.target.value)}
                  placeholder="Display name"
                  className="px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                />
                <input
                  type="text"
                  value={packageId}
                  onChange={(e) => setPackageId(e.target.value)}
                  placeholder="NuGet package ID"
                  className="px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                />
                <input
                  type="text"
                  value={version}
                  onChange={(e) => setVersion(e.target.value)}
                  placeholder="Version (e.g. 1.0.0)"
                  className="px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                />
                <input
                  type="text"
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                  placeholder="Author (optional)"
                  className="px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                />
                <input
                  type="text"
                  value={desc}
                  onChange={(e) => setDesc(e.target.value)}
                  placeholder="Description (optional)"
                  className="sm:col-span-2 px-3 py-2 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                />
                <button
                  type="submit"
                  className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Add Plugin to Manifest
                </button>
              </form>
            </section>

            <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden terraria-panel">
              {server.plugins.length === 0 ? (
                <div className="p-10 text-center text-sm text-[#586058] dark:text-[#8b98a9]">
                  No plugins registered yet. Add a NuGet plugin package to build <span className="font-mono">packages.json</span> for TShock Plugin Manager.
                </div>
              ) : (
                <div className="divide-y divide-[#eae6dd] dark:divide-white/8">
                  {server.plugins.map((p) => (
                    <div key={p.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">
                          {p.name} <span className="font-mono text-xs text-[#586058] dark:text-[#8b98a9]">v{p.version}</span>
                        </p>
                        <p className="text-xs text-[#586058] dark:text-[#8b98a9] truncate">
                          {p.packageId} · {p.author} {p.description ? `· ${p.description}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <button
                          onClick={() => handleTogglePlugin(p.id, p.enabled)}
                          className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                          {p.enabled ? 'Disable' : 'Enable'}
                        </button>
                        <button
                          onClick={() => handleDeletePlugin(p.id)}
                          className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <div className="lg:col-span-5 space-y-4">
            <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#d6d0c4] dark:border-white/10 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#151b17] dark:text-[#e8edf3]">
                  <HardDrive className="w-3.5 h-3.5" />
                  Installed .dll files ({diskDlls.length})
                </span>
                {pluginsDir && window.tshockerDesktop?.openFolder && (
                  <button
                    onClick={() => window.tshockerDesktop?.openFolder(pluginsDir)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-[#d6d0c4] dark:border-white/10 cursor-pointer"
                  >
                    <FolderOpen className="w-3 h-3" /> Open
                  </button>
                )}
              </div>
              {diskDlls.length === 0 ? (
                <div className="p-4 text-xs text-[#586058] dark:text-[#8b98a9]">
                  Drop TShock plugin <code className="font-mono">.dll</code> files into the plugins folder to load them on next server start.
                </div>
              ) : (
                <div className="divide-y divide-[#eae6dd] dark:divide-white/8">
                  {diskDlls.map((f) => (
                    <div key={f.fileName} className="px-4 py-2.5 flex items-center justify-between text-xs font-mono">
                      <span className="truncate">{f.fileName}</span>
                      <span className="text-[#586058] dark:text-[#8b98a9] shrink-0">{formatBytes(f.sizeBytes)}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden terraria-panel">
              <div className="px-4 py-3 border-b border-[#d6d0c4] dark:border-white/10 flex items-center justify-between">
                <span className="font-mono text-xs font-semibold text-[#151b17] dark:text-[#e8edf3]">packages.json</span>
                <button
                  onClick={() => downloadTextFile('packages.json', packagesManifest, 'application/json')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </button>
              </div>
              <pre className="p-4 text-xs font-mono bg-[#0d1117] text-slate-100 overflow-auto max-h-96">
                {packagesManifest}
              </pre>
              <div className="p-4 text-xs text-[#586058] dark:text-[#8b98a9] border-t border-[#d6d0c4] dark:border-white/10">
                Place <code className="font-mono">packages.json</code> next to <code className="font-mono">TShock.Server</code> and run <code className="font-mono">TShockPluginManager sync</code>.
              </div>
            </section>
          </div>
        </div>
      )}

      {subTab === 'rest' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] overflow-hidden terraria-panel">
            <div className="px-4 py-3 border-b border-[#d6d0c4] dark:border-white/10 text-xs font-semibold text-[#151b17] dark:text-[#e8edf3]">
              Endpoints ({meta.restRoutes.length})
            </div>
            <div className="max-h-[540px] overflow-y-auto divide-y divide-[#eae6dd] dark:divide-white/8">
              {meta.restRoutes.map((r) => (
                <button
                  key={`${r.method}-${r.path}`}
                  onClick={() => {
                    setSelectedRoute(r);
                    setParamValues({});
                    setApiResponse(null);
                  }}
                  className={`w-full px-4 py-2.5 text-left transition-colors cursor-pointer ${
                    selectedRoute.path === r.path ? 'bg-emerald-50 dark:bg-emerald-950/40' : 'hover:bg-[#eae6dd]/40 dark:hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center gap-2 font-mono text-xs">
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400 w-10 shrink-0">{r.method}</span>
                    <span className="text-[#151b17] dark:text-[#e8edf3] truncate">{r.path}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#586058] dark:text-[#8b98a9] truncate">{r.description}</p>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7 space-y-5">
            <section className="border border-[#d6d0c4] dark:border-white/10 rounded-xl bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-4 terraria-panel">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-mono text-sm font-semibold text-[#151b17] dark:text-[#e8edf3] break-all">
                    {selectedRoute.method} {selectedRoute.path}
                  </p>
                  <p className="mt-0.5 text-xs text-[#586058] dark:text-[#8b98a9]">
                    {selectedRoute.description}
                    {selectedRoute.permission ? ` · Requires ${selectedRoute.permission}` : ''}
                  </p>
                </div>
                <button
                  onClick={executeRest}
                  disabled={sending}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer shrink-0"
                >
                  <Play className="w-3.5 h-3.5" />
                  {sending ? 'Sending...' : 'Send'}
                </button>
              </div>

              {selectedRoute.auth && (
                <label className="block">
                  <span className="text-xs font-mono text-[#586058] dark:text-[#8b98a9]">token</span>
                  <input
                    type="text"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="Issue a token in Accounts & Permissions or via /v2/token/create"
                    className="mt-1 w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                  />
                </label>
              )}

              {selectedRoute.params
                .filter((p) => p !== 'token')
                .map((p) => (
                  <label key={p} className="block">
                    <span className="text-xs font-mono text-[#586058] dark:text-[#8b98a9]">{p}</span>
                    <input
                      type={p === 'password' ? 'password' : 'text'}
                      value={paramValues[p] || ''}
                      onChange={(e) => setParamValues((prev) => ({ ...prev, [p]: e.target.value }))}
                      placeholder={`Value for ${p}`}
                      className="mt-1 w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3]"
                    />
                  </label>
                ))}

              <div className="pt-2 border-t border-[#eae6dd] dark:border-[#1e2a38] flex items-center justify-between gap-2">
                <code className="text-[11px] font-mono text-[#586058] dark:text-[#8b98a9] truncate">{curlSnippet}</code>
                <button
                  onClick={async () => {
                    await copyToClipboard(curlSnippet);
                    setCopiedCurl(true);
                    setTimeout(() => setCopiedCurl(false), 1500);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-[#d6d0c4] dark:border-white/10 text-[#151b17] dark:text-[#e8edf3] cursor-pointer shrink-0"
                >
                  {copiedCurl ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  curl
                </button>
              </div>
            </section>

            <section className="border border-white/10 rounded-xl overflow-hidden bg-[#0d1117]">
              <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between text-xs font-mono">
                <span className="text-slate-400">Response</span>
                {apiResponse && (
                  <span className="text-emerald-300 tabular-nums">
                    HTTP {apiResponse.status} · {apiResponse.ms} ms
                  </span>
                )}
              </div>
              <pre className="p-4 text-xs font-mono text-slate-100 overflow-auto max-h-80 min-h-[160px]">
                {apiResponse ? apiResponse.body : 'Click Send to test this endpoint against the active server.'}
              </pre>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
