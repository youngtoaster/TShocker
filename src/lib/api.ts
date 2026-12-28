const TOKEN_STORAGE_KEY = 'tshocker_studio_token';

function readStoredToken(): string {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || sessionStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

let studioAuthToken = readStoredToken();
let onUnauthorizedHandler: (() => void) | null = null;

export function setStudioAuthToken(token: string, remember = true) {
  studioAuthToken = token || '';
  try {
    if (!studioAuthToken) {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    } else if (remember) {
      localStorage.setItem(TOKEN_STORAGE_KEY, studioAuthToken);
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    } else {
      sessionStorage.setItem(TOKEN_STORAGE_KEY, studioAuthToken);
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {}
}

export function getStudioAuthToken(): string {
  return studioAuthToken;
}

export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorizedHandler = fn;
}

export async function apiFetch<T = any>(url: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (studioAuthToken) {
    headers.Authorization = `Bearer ${studioAuthToken}`;
  }
  const res = await fetch(url, {
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    setStudioAuthToken('');
    onUnauthorizedHandler?.();
  }
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  }
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(val >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatSpeed(bps: number): string {
  if (!bps || bps <= 0) return '';
  return `${formatBytes(bps)}/s`;
}

export function formatEta(seconds: number | null): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return `${Math.ceil(seconds)}s left`;
  const m = Math.floor(seconds / 60);
  const s = Math.ceil(seconds % 60);
  return `${m}m ${s}s left`;
}

export function formatShortDate(iso: string): string {
  if (!iso) return 'Unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || d.getFullYear() < 2000) return 'Unknown';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatCompactNumber(n: number): string {
  if (!n) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function openExternalUrl(url: string) {
  if (window.tshockerDesktop?.openExternal) {
    window.tshockerDesktop.openExternal(url);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export function formatWorldTime(time: number, dayTime: boolean): string {
  const totalHours = dayTime ? 4.5 + time / 3600 : 19.5 + time / 3600;
  const wrapped = ((totalHours % 24) + 24) % 24;
  const hours24 = Math.floor(wrapped);
  const mins = Math.floor((wrapped - hours24) * 60);
  const ampm = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(mins).padStart(2, '0')} ${ampm}`;
}

export interface ColoredSegment {
  text: string;
  color?: string;
}

export function parseTerrariaColoredLine(line: string, replacements: Record<string, string>): ColoredSegment[] {
  let replaced = line;
  for (const [key, value] of Object.entries(replacements)) {
    replaced = replaced.replaceAll(key, value);
  }
  const segments: ColoredSegment[] = [];
  const regex = /\[c\/([0-9a-fA-F]{6}):([^\]]*)\]/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(replaced)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: replaced.slice(lastIndex, match.index) });
    }
    segments.push({ text: match[2], color: `#${match[1]}` });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < replaced.length) {
    segments.push({ text: replaced.slice(lastIndex) });
  }
  return segments;
}
