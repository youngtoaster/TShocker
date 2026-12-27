import React, { useEffect, useState } from 'react';
import { Globe, Copy, Check, RefreshCw, ExternalLink, Lock, RotateCw } from 'lucide-react';
import type { NetworkInfo } from '../types';
import { apiFetch, copyToClipboard, openExternalUrl } from '../lib/api';

interface BrowserAccessPanelProps {
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export default function BrowserAccessPanel({ onNotify }: BrowserAccessPanelProps) {
  const [info, setInfo] = useState<NetworkInfo | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [port, setPort] = useState('47821');
  const [passcode, setPasscode] = useState('');
  const [saving, setSaving] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await apiFetch<NetworkInfo>('/api/network/info');
      setInfo(res);
      setEnabled(res.browserAccessEnabled);
      setPort(String(res.browserAccessPort));
      setPasscode(res.browserAccessPasscode || '');
    } catch {}
  };

  useEffect(() => {
    load();
  }, []);

  const handleSave = async (regen = false) => {
    setSaving(true);
    try {
      await apiFetch('/api/network/browser-access', {
        method: 'PUT',
        body: JSON.stringify({
          enabled,
          port: Number(port) || 47821,
          ...(regen ? { regeneratePasscode: true } : passcode.trim().length >= 4 ? { passcode: passcode.trim() } : {}),
        }),
      });
      await load();
      onNotify(
        regen
          ? 'Generated new browser access passcode.'
          : enabled
          ? 'LAN browser access saved. Restart TShocker to apply port/host binding.'
          : 'Browser access restricted to localhost.'
      );
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const copy = async (val: string, key: string) => {
    await copyToClipboard(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
    onNotify('Copied to clipboard.');
  };

  return (
    <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-sky-500" />
            <h2 className="font-display text-base font-semibold text-[#151b17] dark:text-[#e8edf3]">
              Browser console access
            </h2>
            <span
              className={`text-xs font-mono ${
                info?.browserAccessActive
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-[#586058] dark:text-[#8b98a9]'
              }`}
            >
              {info?.browserAccessActive ? 'LAN enabled' : 'Local only'}
            </span>
          </div>
          <p className="text-xs text-[#586058] dark:text-[#8b98a9]">
            Open the full TShocker console, live map, modpacks, and server controls from any web browser or phone on your network.
          </p>
        </div>

        <button
          onClick={() => {
            if (window.tshockerDesktop?.openBrowser) window.tshockerDesktop.openBrowser();
            else if (info?.localBrowserUrl) openExternalUrl(info.localBrowserUrl);
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Open in browser
        </button>
      </div>

      {/* Live URLs */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="block text-[11px] text-[#586058] dark:text-[#8b98a9]">This PC (browser)</span>
            <span className="font-mono text-xs text-[#151b17] dark:text-[#e8edf3] truncate block">
              {info?.localBrowserUrl || 'http://127.0.0.1:47821'}
            </span>
          </div>
          <button
            onClick={() => copy(info?.localBrowserUrl || 'http://127.0.0.1:47821', 'local')}
            className="p-1.5 text-[#586058] hover:text-emerald-500 cursor-pointer shrink-0"
            aria-label="Copy localhost URL"
          >
            {copiedKey === 'local' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </div>

        <div className="rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="block text-[11px] text-[#586058] dark:text-[#8b98a9]">Network / Phone (LAN)</span>
            <span className="font-mono text-xs text-[#151b17] dark:text-[#e8edf3] truncate block">
              {info?.lanBrowserUrl || 'Enable LAN access below'}
            </span>
          </div>
          {info?.lanBrowserUrl && (
            <button
              onClick={() => copy(info.lanBrowserUrl!, 'lan')}
              className="p-1.5 text-[#586058] hover:text-emerald-500 cursor-pointer shrink-0"
              aria-label="Copy LAN URL"
            >
              {copiedKey === 'lan' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>
      </div>

      {/* Controls */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-1">
        <label className="md:col-span-5 flex items-center gap-2.5 px-3 py-2.5 rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-xs cursor-pointer">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="accent-emerald-600 w-4 h-4"
          />
          <span className="text-[#151b17] dark:text-[#e8edf3]">Allow LAN browsers (0.0.0.0)</span>
        </label>

        <label className="md:col-span-2 block">
          <span className="text-[11px] text-[#586058] dark:text-[#8b98a9]">Web port</span>
          <input
            type="number"
            value={port}
            onChange={(e) => setPort(e.target.value)}
            className="mt-1 w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
          />
        </label>

        <label className="md:col-span-5 block">
          <span className="text-[11px] text-[#586058] dark:text-[#8b98a9] inline-flex items-center gap-1">
            <Lock className="w-3 h-3" /> Remote browser passcode
          </span>
          <div className="mt-1 flex gap-1.5">
            <input
              type="text"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Auto-generated when enabled"
              className="flex-1 min-w-0 px-3 py-2 text-xs font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
            />
            <button
              type="button"
              onClick={() => handleSave(true)}
              className="px-2.5 py-2 rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              title="Generate random passcode"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            {passcode && (
              <button
                type="button"
                onClick={() => copy(passcode, 'pass')}
                className="px-2.5 py-2 rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
                title="Copy passcode"
              >
                {copiedKey === 'pass' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <p className="text-[11px] text-[#586058] dark:text-[#8b98a9]">
          Desktop app window stays zero-login. Remote browsers require the passcode above.
        </p>
        <div className="flex items-center gap-2">
          {info?.restartRequired && window.tshockerDesktop?.relaunchApp && (
            <button
              onClick={() => window.tshockerDesktop?.relaunchApp?.()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-600 hover:bg-amber-500 text-white cursor-pointer"
            >
              <RotateCw className="w-3.5 h-3.5" />
              Restart to apply
            </button>
          )}
          <button
            onClick={() => handleSave(false)}
            disabled={saving}
            className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save browser access'}
          </button>
        </div>
      </div>
    </section>
  );
}
