import React, { useState } from 'react';
import { Shield, Sun, Moon, Sparkles, KeyRound } from 'lucide-react';
import type { StudioAuthStatus } from '../types';
import { apiFetch, setStudioAuthToken } from '../lib/api';
import heroDay from '../assets/images/terraria_hero_day_1798339745746.jpg';
import heroNight from '../assets/images/terraria_hero_night_1798339745834.jpg';

interface LoginGateProps {
  authStatus: StudioAuthStatus;
  dark: boolean;
  onToggleTheme: () => void;
  onAuthenticated: (user: { username: string; role: 'owner' | 'admin' }) => void;
}

export default function LoginGate({ authStatus, dark, onToggleTheme, onAuthenticated }: LoginGateProps) {
  const isSetup = authStatus.setupRequired;
  const isPasscodeOnly = authStatus.mode === 'passcode';

  const [username, setUsername] = useState(isSetup ? 'owner' : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (isSetup) {
      if (password.length < 6) {
        setError('Owner password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setBusy(true);
    try {
      const endpoint = isSetup ? '/api/auth/setup' : '/api/auth/login';
      const res = await apiFetch<{ token: string; user: { username: string; role: 'owner' | 'admin' } }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          username: username.trim() || (isPasscodeOnly ? 'owner' : ''),
          password,
          remember: rememberMe,
        }),
      });
      setStudioAuthToken(res.token, rememberMe);
      onAuthenticated(res.user);
    } catch (err: any) {
      setError(err.message || 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen relative flex items-center justify-center p-4 overflow-hidden bg-[#f3f1ec] dark:bg-[#0d1117]">
      {/* Terraria landscape backdrop */}
      <img
        src={dark ? heroNight : heroDay}
        alt="Terraria inspired landscape"
        className="absolute inset-0 w-full h-full object-cover opacity-85 dark:opacity-75 select-none pointer-events-none"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#151b17]/80 via-[#151b17]/40 to-[#151b17]/25 dark:from-[#080d12]/90 dark:via-[#0d1117]/55 dark:to-[#0d1117]/35" />

      {/* Theme switch */}
      <button
        onClick={onToggleTheme}
        className="fixed top-5 right-5 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-white/25 bg-black/40 backdrop-blur-md text-white hover:bg-black/60 cursor-pointer transition-colors"
      >
        {dark ? <Sun className="w-3.5 h-3.5 text-amber-300" /> : <Moon className="w-3.5 h-3.5 text-sky-200" />}
        {dark ? 'Forest Day' : 'Sanctuary Night'}
      </button>

      {/* Main forged sanctuary card */}
      <div className="relative z-10 w-full max-w-md rounded-2xl border border-[#d6d0c4]/90 dark:border-[#32465c] bg-[#fbfaf7]/95 dark:bg-[#131922]/92 backdrop-blur-md shadow-2xl overflow-hidden terraria-panel">
        <div className="px-7 pt-7 pb-5 border-b border-[#d6d0c4]/80 dark:border-white/10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-700 dark:bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center shrink-0">
              {isSetup ? (
                <Sparkles className="w-5 h-5 text-white dark:text-emerald-300" />
              ) : (
                <Shield className="w-5 h-5 text-white dark:text-emerald-300" />
              )}
            </div>
            <div>
              <h1 className="font-display text-2xl font-semibold tracking-tight text-[#151b17] dark:text-[#e8edf3]">
                TShocker Studio
              </h1>
              <p className="text-xs text-[#586058] dark:text-[#8b98a9]">
                {isSetup
                  ? 'First-run setup — claim your Studio Owner account'
                  : isPasscodeOnly
                  ? 'Protected by Studio Passcode'
                  : 'Sign in to manage your Terraria realms'}
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-7 space-y-4">
          {isSetup && (
            <div className="rounded-lg border border-amber-500/35 bg-amber-50/80 dark:bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              This account is hashed with bcrypt and persisted locally in <code className="font-mono">data/tshocker-store.json</code>. Once claimed, you can invite additional admins inside <strong>Accounts &amp; Groups</strong>.
            </div>
          )}

          {!isPasscodeOnly && (
            <label className="block">
              <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">
                {isSetup ? 'Owner username' : 'Username'}
              </span>
              <input
                type="text"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="owner"
                className="mt-1.5 w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3] focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </label>
          )}

          <label className="block">
            <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">
              {isPasscodeOnly ? 'Studio passcode' : 'Password'}
            </span>
            <input
              type="password"
              required
              autoComplete={isSetup ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={isSetup ? 'Min 6 characters' : 'Enter password'}
              className="mt-1.5 w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3] focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </label>

          {isSetup && (
            <label className="block">
              <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">Confirm password</span>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repeat password"
                className="mt-1.5 w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] text-[#151b17] dark:text-[#e8edf3] focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </label>
          )}

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-50 dark:bg-rose-950/50 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-200">
              {error}
            </div>
          )}

          <label className="flex items-center gap-2 text-xs text-[#586058] dark:text-[#8b98a9] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="accent-emerald-600 rounded w-3.5 h-3.5"
            />
            Keep me signed in on this browser (30 days)
          </label>

          <button
            type="submit"
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white transition-colors terraria-btn-primary cursor-pointer disabled:opacity-50"
          >
            <KeyRound className="w-4 h-4" />
            {busy ? 'Unlocking...' : isSetup ? 'Claim Owner & Enter Studio' : 'Enter Studio'}
          </button>

          <p className="text-center text-[11px] text-[#586058] dark:text-[#8b98a9]">
            {rememberMe
              ? 'Session persists across refreshes and app restarts until you sign out.'
              : 'Session clears when you close this browser tab.'}
          </p>
        </form>
      </div>
    </div>
  );
}
