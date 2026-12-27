import React, { useEffect, useState } from 'react';
import { Trash2, Plus, Save } from 'lucide-react';
import type { ServerDetail } from '../types';
import { apiFetch } from '../lib/api';

interface ModerationViewProps {
  server: ServerDetail;
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export default function ModerationView({ server, onRefresh, onNotify }: ModerationViewProps) {
  const [subTab, setSubTab] = useState<'players' | 'bans' | 'content' | 'whitelist'>('players');
  const [search, setSearch] = useState('');

  // Ban creation form
  const [banPrefix, setBanPrefix] = useState<'ip:' | 'name:' | 'acc:' | 'uuid:'>('name:');
  const [banTarget, setBanTarget] = useState('');
  const [banReason, setBanReason] = useState('');
  const [banExpires, setBanExpires] = useState('');

  // Content bans
  const [contentKind, setContentKind] = useState<'items' | 'projectiles' | 'tiles'>('items');
  const [contentId, setContentId] = useState('');
  const [contentGroups, setContentGroups] = useState('owner,superadmin');

  // Whitelist
  const [whitelistText, setWhitelistText] = useState(server.whitelist.join('\n'));
  const [whitelistDirty, setWhitelistDirty] = useState(false);

  useEffect(() => {
    setWhitelistText(server.whitelist.join('\n'));
    setWhitelistDirty(false);
  }, [server.id]);

  useEffect(() => {
    if (!whitelistDirty) {
      setWhitelistText(server.whitelist.join('\n'));
    }
  }, [server.whitelist, whitelistDirty]);

  const handlePlayerAction = async (playerId: number, action: string) => {
    try {
      await apiFetch(`/api/servers/${server.id}/players/${playerId}/action`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      onNotify(`Executed ${action}.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleCreateBan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!banTarget.trim()) return;
    try {
      const identifier = banTarget.includes(':') ? banTarget.trim() : `${banPrefix}${banTarget.trim()}`;
      await apiFetch(`/api/servers/${server.id}/bans`, {
        method: 'POST',
        body: JSON.stringify({
          identifier,
          reason: banReason.trim() || 'Banned',
          expiresAt: banExpires || null,
        }),
      });
      setBanTarget('');
      setBanReason('');
      setBanExpires('');
      onNotify(`Ban added for ${identifier}.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleRemoveBan = async (ticket: number) => {
    try {
      await apiFetch(`/api/servers/${server.id}/bans/${ticket}`, { method: 'DELETE' });
      onNotify(`Removed ban #${ticket}.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleAddContentBan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contentId.trim()) return;
    try {
      await apiFetch(`/api/servers/${server.id}/content-bans/${contentKind}`, {
        method: 'POST',
        body: JSON.stringify({ id: contentId.trim(), allowedGroups: contentGroups }),
      });
      setContentId('');
      onNotify(`Added ${contentKind.slice(0, -1)} ban.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleRemoveContentBan = async (kind: 'items' | 'projectiles' | 'tiles', id: string) => {
    try {
      await apiFetch(`/api/servers/${server.id}/content-bans/${kind}/${encodeURIComponent(id)}`, { method: 'DELETE' });
      onNotify(`Removed ${kind.slice(0, -1)} ban.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleSaveWhitelist = async () => {
    try {
      await apiFetch(`/api/servers/${server.id}/text-files`, {
        method: 'PUT',
        body: JSON.stringify({ whitelist: whitelistText }),
      });
      setWhitelistDirty(false);
      onNotify('Whitelist saved to disk.');
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const activeContentList =
    contentKind === 'items'
      ? server.itemBans
      : contentKind === 'projectiles'
      ? server.projectileBans
      : server.tileBans;

  const filteredBans = server.bans.filter(
    (b) =>
      b.identifier.toLowerCase().includes(search.toLowerCase()) ||
      b.reason.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-[#d5cebd] dark:border-[#253344]">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#1c241d] dark:text-[#e6edf3]">
            Players &amp; Moderation
          </h1>
          <p className="mt-1 text-sm text-[#586153] dark:text-[#8ea0b5]">
            Manage connected players, bans, banned items/projectiles/tiles, and IP whitelist.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#ebe6da] dark:bg-[#0c1218] border border-[#d5cebd] dark:border-[#253344]">
          {[
            { id: 'players', label: `Players (${server.players.length})` },
            { id: 'bans', label: `Bans (${server.bans.length})` },
            { id: 'content', label: 'Item / Tile Bans' },
            { id: 'whitelist', label: 'Whitelist' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as any)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === t.id
                  ? 'bg-emerald-700 text-white dark:bg-emerald-600'
                  : 'text-[#586153] dark:text-[#8ea0b5] hover:text-[#1c241d] dark:hover:text-[#e6edf3]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'players' && (
        <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] overflow-hidden terraria-panel">
          {server.players.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <p className="text-sm font-semibold text-[#1c241d] dark:text-[#e6edf3]">
                No players currently connected
              </p>
              <p className="text-xs text-[#586153] dark:text-[#8ea0b5] max-w-md mx-auto">
                Link a live Terraria/TShock server in Install &amp; Setup Studio to see and moderate connected players in real time.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="border-b border-[#d5cebd] dark:border-[#253344] text-xs text-[#586153] dark:text-[#8ea0b5]">
                  <tr>
                    <th className="px-5 py-3 font-medium">Name</th>
                    <th className="px-5 py-3 font-medium">Account</th>
                    <th className="px-5 py-3 font-medium">Group</th>
                    <th className="px-5 py-3 font-medium">IP</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ebe6da] dark:divide-[#1e2a38]">
                  {server.players.map((p) => (
                    <tr key={p.id} className="hover:bg-[#ebe6da]/40 dark:hover:bg-[#1a2634]">
                      <td className="px-5 py-3 font-medium text-[#1c241d] dark:text-[#e6edf3]">{p.name}</td>
                      <td className="px-5 py-3 text-[#586153] dark:text-[#8ea0b5]">{p.accountName || '—'}</td>
                      <td className="px-5 py-3 text-[#586153] dark:text-[#8ea0b5]">{p.group}</td>
                      <td className="px-5 py-3 font-mono text-xs text-[#586153] dark:text-[#8ea0b5]">{p.ip}</td>
                      <td className="px-5 py-3 text-xs text-[#586153] dark:text-[#8ea0b5]">{p.mute ? 'Muted' : 'Active'}</td>
                      <td className="px-5 py-3 text-right space-x-2">
                        <button onClick={() => handlePlayerAction(p.id, p.mute ? 'unmute' : 'mute')} className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer">
                          {p.mute ? 'Unmute' : 'Mute'}
                        </button>
                        <button onClick={() => handlePlayerAction(p.id, 'kill')} className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer">
                          Kill
                        </button>
                        <button onClick={() => handlePlayerAction(p.id, 'kick')} className="text-xs font-medium text-[#1c241d] dark:text-[#d5e0ec] hover:underline cursor-pointer">
                          Kick
                        </button>
                        <button onClick={() => handlePlayerAction(p.id, 'ban')} className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer">
                          Ban
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {subTab === 'bans' && (
        <div className="space-y-6">
          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] p-5 space-y-3 terraria-panel">
            <h2 className="text-sm font-semibold text-[#1c241d] dark:text-[#e6edf3]">Add ban entry</h2>
            <form onSubmit={handleCreateBan} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
              <select
                value={banPrefix}
                onChange={(e) => setBanPrefix(e.target.value as any)}
                className="md:col-span-2 px-3 py-2 text-sm font-mono rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
              >
                <option value="name:">name:</option>
                <option value="ip:">ip:</option>
                <option value="acc:">acc:</option>
                <option value="uuid:">uuid:</option>
              </select>
              <input
                type="text"
                value={banTarget}
                onChange={(e) => setBanTarget(e.target.value)}
                placeholder="Player name, IP, account, or UUID"
                className="md:col-span-3 px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
              />
              <input
                type="text"
                value={banReason}
                onChange={(e) => setBanReason(e.target.value)}
                placeholder="Reason"
                className="md:col-span-3 px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
              />
              <input
                type="date"
                value={banExpires}
                onChange={(e) => setBanExpires(e.target.value)}
                className="md:col-span-2 px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
              />
              <button
                type="submit"
                className="md:col-span-2 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add Ban
              </button>
            </form>
          </section>

          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] overflow-hidden terraria-panel">
            <div className="px-5 py-3 border-b border-[#d5cebd] dark:border-[#253344] flex items-center justify-between gap-3">
              <span className="text-sm font-semibold text-[#1c241d] dark:text-[#e6edf3]">Active bans</span>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter bans..."
                className="px-3 py-1.5 text-xs rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
              />
            </div>
            {filteredBans.length === 0 ? (
              <div className="p-10 text-center text-sm text-[#586153] dark:text-[#8ea0b5]">No active bans recorded.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="border-b border-[#d5cebd] dark:border-[#253344] text-xs text-[#586153] dark:text-[#8ea0b5]">
                    <tr>
                      <th className="px-5 py-3 font-medium">Ticket</th>
                      <th className="px-5 py-3 font-medium">Identifier</th>
                      <th className="px-5 py-3 font-medium">Reason</th>
                      <th className="px-5 py-3 font-medium">Banned by</th>
                      <th className="px-5 py-3 font-medium">Expires</th>
                      <th className="px-5 py-3 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ebe6da] dark:divide-[#1e2a38]">
                    {filteredBans.map((b) => (
                      <tr key={b.ticketNumber} className="hover:bg-[#ebe6da]/40 dark:hover:bg-[#1a2634]">
                        <td className="px-5 py-3 font-mono text-xs tabular-nums text-[#586153] dark:text-[#8ea0b5]">#{b.ticketNumber}</td>
                        <td className="px-5 py-3 font-mono text-xs text-[#1c241d] dark:text-[#e6edf3]">{b.identifier}</td>
                        <td className="px-5 py-3 text-[#586153] dark:text-[#d5e0ec]">{b.reason}</td>
                        <td className="px-5 py-3 text-[#586153] dark:text-[#8ea0b5]">{b.banningUser}</td>
                        <td className="px-5 py-3 text-xs text-[#586153] dark:text-[#8ea0b5] tabular-nums">
                          {b.expiresAt ? new Date(b.expiresAt).toLocaleDateString() : 'Permanent'}
                        </td>
                        <td className="px-5 py-3 text-right">
                          <button
                            onClick={() => handleRemoveBan(b.ticketNumber)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {subTab === 'content' && (
        <div className="space-y-6">
          <div className="flex items-center gap-1 p-1 w-fit rounded-lg bg-[#ebe6da] dark:bg-[#0c1218] border border-[#d5cebd] dark:border-[#253344]">
            {(['items', 'projectiles', 'tiles'] as const).map((k) => (
              <button
                key={k}
                onClick={() => setContentKind(k)}
                className={`px-3 py-1.5 text-xs font-medium capitalize rounded-md cursor-pointer ${
                  contentKind === k ? 'bg-emerald-700 text-white dark:bg-emerald-600' : 'text-[#586153] dark:text-[#8ea0b5]'
                }`}
              >
                {k}
              </button>
            ))}
          </div>

          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] p-5 space-y-3 terraria-panel">
            <h2 className="text-sm font-semibold text-[#1c241d] dark:text-[#e6edf3] capitalize">
              Ban {contentKind.slice(0, -1)}
            </h2>
            <form onSubmit={handleAddContentBan} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={contentId}
                onChange={(e) => setContentId(e.target.value)}
                placeholder={contentKind === 'items' ? 'Item name or ID (e.g. Dynamite)' : `${contentKind.slice(0, -1)} ID`}
                className="md:col-span-5 px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
              />
              <input
                type="text"
                value={contentGroups}
                onChange={(e) => setContentGroups(e.target.value)}
                placeholder="Allowed groups (comma-separated)"
                className="md:col-span-5 px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
              />
              <button
                type="submit"
                className="md:col-span-2 px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer"
              >
                Add
              </button>
            </form>
          </section>

          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] overflow-hidden terraria-panel">
            {activeContentList.length === 0 ? (
              <div className="p-10 text-center text-sm text-[#586153] dark:text-[#8ea0b5]">No banned {contentKind} configured.</div>
            ) : (
              <div className="divide-y divide-[#ebe6da] dark:divide-[#1e2a38]">
                {activeContentList.map((entry) => (
                  <div key={entry.id} className="px-5 py-3 flex items-center justify-between text-sm">
                    <div>
                      <span className="font-mono font-medium text-[#1c241d] dark:text-[#e6edf3]">{entry.id}</span>
                      <span className="ml-3 text-xs text-[#586153] dark:text-[#8ea0b5]">
                        Allowed: {entry.allowedGroups.length ? entry.allowedGroups.join(', ') : 'none'}
                      </span>
                    </div>
                    <button
                      onClick={() => handleRemoveContentBan(contentKind, entry.id)}
                      className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {subTab === 'whitelist' && (
        <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] p-5 space-y-4 terraria-panel">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[#1c241d] dark:text-[#e6edf3]">whitelist.txt</h2>
              <p className="text-xs text-[#586153] dark:text-[#8ea0b5]">One IP address per line.</p>
            </div>
            <button
              onClick={handleSaveWhitelist}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer"
            >
              <Save className="w-4 h-4" />
              Save Whitelist
            </button>
          </div>
          <textarea
            value={whitelistText}
            onChange={(e) => { setWhitelistDirty(true); setWhitelistText(e.target.value); }}
            rows={10}
            placeholder="127.0.0.1"
            className="w-full p-3 text-sm font-mono rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
          />
        </section>
      )}
    </div>
  );
}
