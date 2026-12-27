import React, { useEffect, useState } from 'react';
import { Plus, Trash2, KeyRound, Copy, Check, Save, ShieldCheck } from 'lucide-react';
import type { AppMeta, GroupDetail, ServerDetail, StudioAdminSummary } from '../types';
import { apiFetch, copyToClipboard } from '../lib/api';

interface AccessViewProps {
  server: ServerDetail;
  meta: AppMeta;
  studioRole: 'owner' | 'admin';
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  onTokenIssued: (token: string) => void;
}

export default function AccessView({ server, meta, studioRole, onRefresh, onNotify, onTokenIssued }: AccessViewProps) {
  const [subTab, setSubTab] = useState<'groups' | 'accounts' | 'studio'>('groups');

  // Accounts
  const [newUser, setNewUser] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newGroup, setNewGroup] = useState('superadmin');
  const [latestToken, setLatestToken] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  // Studio Admins (Web UI gate)
  const [studioAdmins, setStudioAdmins] = useState<StudioAdminSummary[]>([]);
  const [newAdminUser, setNewAdminUser] = useState('');
  const [newAdminPass, setNewAdminPass] = useState('');
  const [newAdminRole, setNewAdminRole] = useState<'admin' | 'owner'>('admin');

  // Groups
  const [selectedGroupName, setSelectedGroupName] = useState<string>(server.groups[0]?.name || 'default');
  const [createGroupName, setCreateGroupName] = useState('');
  const [createGroupParent, setCreateGroupParent] = useState('default');
  const [permSearch, setPermSearch] = useState('');
  const [permCategory, setPermCategory] = useState('all');

  const selectedGroup: GroupDetail | undefined =
    server.groups.find((g) => g.name === selectedGroupName) || server.groups[0];

  const [editParent, setEditParent] = useState(selectedGroup?.parent || '');
  const [editColor, setEditColor] = useState(selectedGroup?.chatcolor || '255,255,255');
  const [editPrefix, setEditPrefix] = useState(selectedGroup?.prefix || '');
  const [editSuffix, setEditSuffix] = useState(selectedGroup?.suffix || '');
  const [editPerms, setEditPerms] = useState<string[]>(selectedGroup?.permissions || []);

  useEffect(() => {
    if (selectedGroup) {
      setEditParent(selectedGroup.parent || '');
      setEditColor(selectedGroup.chatcolor || '255,255,255');
      setEditPrefix(selectedGroup.prefix || '');
      setEditSuffix(selectedGroup.suffix || '');
      setEditPerms([...selectedGroup.permissions]);
    }
  }, [selectedGroupName, server.id]);

  const loadStudioAdmins = async () => {
    try {
      const res = await apiFetch<{ admins: StudioAdminSummary[] }>('/api/studio-admins');
      setStudioAdmins(res.admins);
    } catch {}
  };

  useEffect(() => {
    if (subTab === 'studio') loadStudioAdmins();
  }, [subTab]);

  const handleCreateStudioAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/studio-admins', {
        method: 'POST',
        body: JSON.stringify({ username: newAdminUser.trim(), password: newAdminPass, role: newAdminRole }),
      });
      setNewAdminUser('');
      setNewAdminPass('');
      onNotify('Studio admin account added.');
      loadStudioAdmins();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleDeleteStudioAdmin = async (id: string, name: string) => {
    try {
      await apiFetch(`/api/studio-admins/${id}`, { method: 'DELETE' });
      onNotify(`Removed studio admin '${name}'.`);
      loadStudioAdmins();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/servers/${server.id}/users`, {
        method: 'POST',
        body: JSON.stringify({ username: newUser.trim(), password: newPass, group: newGroup }),
      });
      setNewUser('');
      setNewPass('');
      onNotify('User account created.');
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleDeleteUser = async (id: number, name: string) => {
    try {
      await apiFetch(`/api/servers/${server.id}/users/${id}`, { method: 'DELETE' });
      onNotify(`Deleted account '${name}'.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleUpdateUserGroup = async (id: number, group: string) => {
    try {
      await apiFetch(`/api/servers/${server.id}/users/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ group }),
      });
      onNotify(`Updated user group to '${group}'.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleIssueToken = async (username: string) => {
    try {
      const res = await apiFetch<{ token: string }>(`/api/servers/${server.id}/tokens`, {
        method: 'POST',
        body: JSON.stringify({ username }),
      });
      setLatestToken(res.token);
      onTokenIssued(res.token);
      onNotify(`Issued REST token for '${username}'.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleRevokeAllTokens = async () => {
    try {
      await apiFetch(`/api/servers/${server.id}/tokens`, { method: 'DELETE' });
      setLatestToken(null);
      onTokenIssued('');
      onNotify('Revoked all active REST tokens.');
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createGroupName.trim()) return;
    try {
      await apiFetch(`/api/servers/${server.id}/groups`, {
        method: 'POST',
        body: JSON.stringify({ name: createGroupName.trim(), parent: createGroupParent }),
      });
      const created = createGroupName.trim();
      setCreateGroupName('');
      setSelectedGroupName(created);
      onNotify(`Created group '${created}'.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleSaveGroup = async () => {
    if (!selectedGroup || selectedGroup.protected) return;
    try {
      await apiFetch(`/api/servers/${server.id}/groups/${encodeURIComponent(selectedGroup.name)}`, {
        method: 'PUT',
        body: JSON.stringify({
          parent: editParent,
          chatcolor: editColor,
          prefix: editPrefix,
          suffix: editSuffix,
          permissions: editPerms,
        }),
      });
      onNotify(`Saved group '${selectedGroup.name}'.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleDeleteGroup = async (name: string) => {
    try {
      await apiFetch(`/api/servers/${server.id}/groups/${encodeURIComponent(name)}`, { method: 'DELETE' });
      setSelectedGroupName('default');
      onNotify(`Deleted group '${name}'.`);
      onRefresh();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const togglePerm = (node: string) => {
    setEditPerms((prev) => (prev.includes(node) ? prev.filter((p) => p !== node) : [...prev, node]));
  };

  const filteredPermissions = meta.permissions.filter((p) => {
    const matchesCat = permCategory === 'all' || p.category === permCategory;
    const q = permSearch.toLowerCase();
    return matchesCat && (!q || p.node.toLowerCase().includes(q) || p.description.toLowerCase().includes(q));
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-[#d5cebd] dark:border-[#253344]">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#1c241d] dark:text-[#e6edf3]">
            Accounts, Groups &amp; Studio Admins
          </h1>
          <p className="mt-1 text-sm text-[#586153] dark:text-[#8ea0b5]">
            Manage in-game TShock permissions, bcrypt player accounts, REST tokens, and Web UI studio access.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#ebe6da] dark:bg-[#0c1218] border border-[#d5cebd] dark:border-[#253344]">
          <button
            onClick={() => setSubTab('groups')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
              subTab === 'groups' ? 'bg-emerald-700 text-white dark:bg-emerald-600' : 'text-[#586153] dark:text-[#8ea0b5]'
            }`}
          >
            Groups ({server.groups.length})
          </button>
          <button
            onClick={() => setSubTab('accounts')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
              subTab === 'accounts' ? 'bg-emerald-700 text-white dark:bg-emerald-600' : 'text-[#586153] dark:text-[#8ea0b5]'
            }`}
          >
            TShock Users ({server.users.length})
          </button>
          <button
            onClick={() => setSubTab('studio')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
              subTab === 'studio' ? 'bg-emerald-700 text-white dark:bg-emerald-600' : 'text-[#586153] dark:text-[#8ea0b5]'
            }`}
          >
            Studio Admins
          </button>
        </div>
      </div>

      {subTab === 'groups' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 space-y-4">
            <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] overflow-hidden terraria-panel">
              <div className="px-4 py-3 border-b border-[#d5cebd] dark:border-[#253344] text-xs font-semibold text-[#1c241d] dark:text-[#e6edf3]">
                Permission groups
              </div>
              <div className="divide-y divide-[#ebe6da] dark:divide-[#1e2a38]">
                {server.groups.map((g) => (
                  <button
                    key={g.name}
                    onClick={() => setSelectedGroupName(g.name)}
                    className={`w-full px-4 py-3 text-left flex items-center justify-between transition-colors cursor-pointer ${
                      selectedGroup?.name === g.name
                        ? 'bg-emerald-50 dark:bg-emerald-950/40'
                        : 'hover:bg-[#ebe6da]/50 dark:hover:bg-[#1a2634]'
                    }`}
                  >
                    <div>
                      <div className="text-sm font-semibold text-[#1c241d] dark:text-[#e6edf3]">{g.name}</div>
                      <div className="text-xs text-[#586153] dark:text-[#8ea0b5] tabular-nums">
                        {g.parent ? `Inherits ${g.parent}` : 'Root group'} · {g.totalpermissions.includes('*') ? 'All permissions' : `${g.totalpermissions.length} effective`}
                      </div>
                    </div>
                    <span
                      className="w-3 h-3 rounded-sm border border-[#d5cebd] dark:border-[#32465c] shrink-0"
                      style={{ backgroundColor: `rgb(${g.chatcolor})` }}
                    />
                  </button>
                ))}
              </div>
            </section>

            <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] p-4 space-y-3 terraria-panel">
              <h3 className="text-xs font-semibold text-[#1c241d] dark:text-[#e6edf3]">Create group</h3>
              <form onSubmit={handleCreateGroup} className="space-y-2.5">
                <input
                  type="text"
                  value={createGroupName}
                  onChange={(e) => setCreateGroupName(e.target.value)}
                  placeholder="Group name (e.g. moderator)"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                />
                <select
                  value={createGroupParent}
                  onChange={(e) => setCreateGroupParent(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                >
                  <option value="">No parent</option>
                  {server.groups.map((g) => (
                    <option key={g.name} value={g.name}>Parent: {g.name}</option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Add Group
                </button>
              </form>
            </section>
          </div>

          {selectedGroup && (
            <div className="lg:col-span-8 space-y-6">
              <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] p-5 space-y-4 terraria-panel">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-[#1c241d] dark:text-[#e6edf3]">{selectedGroup.name}</h2>
                    <p className="text-xs text-[#586153] dark:text-[#8ea0b5]">
                      {selectedGroup.protected ? 'Built-in superadmin group grants all permissions (*).' : 'Edit metadata, inheritance, and assigned permission nodes.'}
                    </p>
                  </div>
                  {!selectedGroup.protected && (
                    <div className="flex items-center gap-2">
                      {selectedGroup.name !== 'guest' && selectedGroup.name !== 'default' && (
                        <button
                          onClick={() => handleDeleteGroup(selectedGroup.name)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      )}
                      <button
                        onClick={handleSaveGroup}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        Save Group
                      </button>
                    </div>
                  )}
                </div>

                {!selectedGroup.protected && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <label className="block">
                      <span className="text-xs text-[#586153] dark:text-[#8ea0b5]">Parent group</span>
                      <select
                        value={editParent}
                        onChange={(e) => setEditParent(e.target.value)}
                        className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                      >
                        <option value="">None</option>
                        {server.groups.filter((g) => g.name !== selectedGroup.name).map((g) => (
                          <option key={g.name} value={g.name}>{g.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="text-xs text-[#586153] dark:text-[#8ea0b5]">Chat color (R,G,B)</span>
                      <input
                        type="text"
                        value={editColor}
                        onChange={(e) => setEditColor(e.target.value)}
                        className="mt-1 w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs text-[#586153] dark:text-[#8ea0b5]">Prefix</span>
                      <input
                        type="text"
                        value={editPrefix}
                        onChange={(e) => setEditPrefix(e.target.value)}
                        placeholder="[VIP] "
                        className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs text-[#586153] dark:text-[#8ea0b5]">Suffix</span>
                      <input
                        type="text"
                        value={editSuffix}
                        onChange={(e) => setEditSuffix(e.target.value)}
                        className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                      />
                    </label>
                  </div>
                )}
              </section>

              {!selectedGroup.protected && (
                <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] overflow-hidden terraria-panel">
                  <div className="px-5 py-3.5 border-b border-[#d5cebd] dark:border-[#253344] flex flex-col sm:flex-row sm:items-center gap-3">
                    <input
                      type="text"
                      value={permSearch}
                      onChange={(e) => setPermSearch(e.target.value)}
                      placeholder="Search permission nodes..."
                      className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                    />
                    <select
                      value={permCategory}
                      onChange={(e) => setPermCategory(e.target.value)}
                      className="px-3 py-1.5 text-xs rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3] capitalize"
                    >
                      <option value="all">All categories</option>
                      {meta.permissionCategories.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div className="max-h-[420px] overflow-y-auto divide-y divide-[#ebe6da] dark:divide-[#1e2a38]">
                    {filteredPermissions.map((p) => {
                      const direct = editPerms.includes(p.node);
                      const inherited = !direct && selectedGroup.totalpermissions.includes(p.node);
                      return (
                        <label
                          key={p.node}
                          className="px-5 py-2.5 flex items-start gap-3 hover:bg-[#ebe6da]/40 dark:hover:bg-[#1a2634] cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={direct}
                            onChange={() => togglePerm(p.node)}
                            className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs text-[#1c241d] dark:text-[#e6edf3]">{p.node}</span>
                              {inherited && (
                                <span className="text-[11px] text-emerald-700 dark:text-emerald-400">inherited</span>
                              )}
                            </div>
                            <p className="text-xs text-[#586153] dark:text-[#8ea0b5]">{p.description}</p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      )}

      {subTab === 'accounts' && (
        <div className="space-y-6">
          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] p-5 space-y-3 terraria-panel">
            <h2 className="text-sm font-semibold text-[#1c241d] dark:text-[#e6edf3]">Create TShock user account</h2>
            <form onSubmit={handleCreateAccount} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={newUser}
                onChange={(e) => setNewUser(e.target.value)}
                placeholder="Username"
                className="md:col-span-4 px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
              />
              <input
                type="password"
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                placeholder="Password (min 4 chars)"
                className="md:col-span-3 px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
              />
              <select
                value={newGroup}
                onChange={(e) => setNewGroup(e.target.value)}
                className="md:col-span-3 px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
              >
                {server.groups.map((g) => (
                  <option key={g.name} value={g.name}>{g.name}</option>
                ))}
              </select>
              <button
                type="submit"
                className="md:col-span-2 px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer"
              >
                Create
              </button>
            </form>
          </section>

          {latestToken && (
            <section className="border border-emerald-500/40 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                  Newly issued REST token (synced into REST Explorer)
                </p>
                <p className="mt-1 font-mono text-xs text-emerald-800 dark:text-emerald-300 break-all">{latestToken}</p>
              </div>
              <button
                onClick={async () => {
                  await copyToClipboard(latestToken);
                  setCopiedToken(true);
                  setTimeout(() => setCopiedToken(false), 1500);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-700 text-white cursor-pointer shrink-0"
              >
                {copiedToken ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedToken ? 'Copied' : 'Copy Token'}
              </button>
            </section>
          )}

          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] overflow-hidden terraria-panel">
            <div className="px-5 py-3.5 border-b border-[#d5cebd] dark:border-[#253344] flex items-center justify-between">
              <span className="text-sm font-semibold text-[#1c241d] dark:text-[#e6edf3]">Registered TShock accounts</span>
              {server.tokens.length > 0 && (
                <button onClick={handleRevokeAllTokens} className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer">
                  Revoke all {server.tokens.length} tokens
                </button>
              )}
            </div>
            {server.users.length === 0 ? (
              <div className="p-10 text-center text-sm text-[#586153] dark:text-[#8ea0b5]">
                No user accounts created yet. Add a <span className="font-mono">superadmin</span> account above to generate REST tokens.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="border-b border-[#d5cebd] dark:border-[#253344] text-xs text-[#586153] dark:text-[#8ea0b5]">
                    <tr>
                      <th className="px-5 py-3 font-medium">ID</th>
                      <th className="px-5 py-3 font-medium">Username</th>
                      <th className="px-5 py-3 font-medium">Group</th>
                      <th className="px-5 py-3 font-medium">Registered</th>
                      <th className="px-5 py-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ebe6da] dark:divide-[#1e2a38]">
                    {server.users.map((u) => (
                      <tr key={u.id}>
                        <td className="px-5 py-3 font-mono text-xs tabular-nums text-[#586153] dark:text-[#8ea0b5]">{u.id}</td>
                        <td className="px-5 py-3 font-medium text-[#1c241d] dark:text-[#e6edf3]">{u.name}</td>
                        <td className="px-5 py-3">
                          <select
                            value={u.group}
                            onChange={(e) => handleUpdateUserGroup(u.id, e.target.value)}
                            className="px-2 py-1 text-xs rounded-md border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                          >
                            {server.groups.map((g) => (
                              <option key={g.name} value={g.name}>{g.name}</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-5 py-3 text-xs text-[#586153] dark:text-[#8ea0b5] tabular-nums">
                          {new Date(u.registered).toLocaleDateString()}
                        </td>
                        <td className="px-5 py-3 text-right space-x-3">
                          <button
                            onClick={() => handleIssueToken(u.name)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            Issue Token
                          </button>
                          <button
                            onClick={() => handleDeleteUser(u.id, u.name)}
                            className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                          >
                            Delete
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

      {subTab === 'studio' && (
        <div className="space-y-6">
          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] p-5 space-y-3 terraria-panel">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-500" />
              <h2 className="text-sm font-semibold text-[#1c241d] dark:text-[#e6edf3]">
                Web UI studio admins (multi-admin login gate)
              </h2>
            </div>
            <p className="text-xs text-[#586153] dark:text-[#8ea0b5]">
              Control who can sign into TShocker Studio. Only Studio Owners can add or remove accounts.
            </p>
            {studioRole === 'owner' && (
              <form onSubmit={handleCreateStudioAdmin} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 pt-2">
                <input
                  type="text"
                  required
                  value={newAdminUser}
                  onChange={(e) => setNewAdminUser(e.target.value)}
                  placeholder="Username"
                  className="md:col-span-4 px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                />
                <input
                  type="password"
                  required
                  value={newAdminPass}
                  onChange={(e) => setNewAdminPass(e.target.value)}
                  placeholder="Password (min 6 chars)"
                  className="md:col-span-4 px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                />
                <select
                  value={newAdminRole}
                  onChange={(e) => setNewAdminRole(e.target.value as any)}
                  className="md:col-span-2 px-3 py-2 text-sm rounded-lg border border-[#d5cebd] dark:border-[#2a3b4e] bg-[#f4f1ea] dark:bg-[#0c1218] text-[#1c241d] dark:text-[#e6edf3]"
                >
                  <option value="admin">Admin</option>
                  <option value="owner">Owner</option>
                </select>
                <button
                  type="submit"
                  className="md:col-span-2 px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer"
                >
                  Add Admin
                </button>
              </form>
            )}
          </section>

          <section className="border border-[#d5cebd] dark:border-[#253344] rounded-xl bg-[#fffdf8] dark:bg-[#131c26] overflow-hidden terraria-panel">
            {studioAdmins.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#586153] dark:text-[#8ea0b5]">
                Currently authenticated via environment passcode override.
              </div>
            ) : (
              <div className="divide-y divide-[#ebe6da] dark:divide-[#1e2a38]">
                {studioAdmins.map((a) => (
                  <div key={a.id} className="px-5 py-3 flex items-center justify-between text-sm">
                    <div>
                      <span className="font-semibold text-[#1c241d] dark:text-[#e6edf3]">{a.username}</span>
                      <span className="ml-2.5 text-xs uppercase font-mono text-amber-700 dark:text-amber-400">{a.role}</span>
                      <p className="text-xs text-[#586153] dark:text-[#8ea0b5] tabular-nums">
                        Created {new Date(a.createdAt).toLocaleDateString()}
                        {a.lastLoginAt ? ` · Last sign-in ${new Date(a.lastLoginAt).toLocaleString()}` : ''}
                      </p>
                    </div>
                    {studioRole === 'owner' && studioAdmins.length > 1 && (
                      <button
                        onClick={() => handleDeleteStudioAdmin(a.id, a.username)}
                        className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
