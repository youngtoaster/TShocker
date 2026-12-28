import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import { appStore } from './store.ts';
import { getDataRoot } from './paths.ts';

export interface StudioSession {
  token: string;
  username: string;
  role: 'owner' | 'admin';
  createdAt: number;
  expiresAt: number;
}

interface StoredSession {
  tokenHash: string;
  username: string;
  role: 'owner' | 'admin';
  createdAt: number;
  expiresAt: number;
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 24; // 24 hours
const REMEMBER_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const activeSessions = new Map<string, StoredSession>();
let sessionsLoaded = false;

function sessionsFilePath(): string {
  return path.join(getDataRoot(), 'studio-sessions.json');
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function loadSessions() {
  if (sessionsLoaded) return;
  sessionsLoaded = true;
  try {
    const file = sessionsFilePath();
    if (!fs.existsSync(file)) return;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(raw)) return;
    const now = Date.now();
    for (const item of raw) {
      if (
        item &&
        typeof item.tokenHash === 'string' &&
        typeof item.username === 'string' &&
        (item.role === 'owner' || item.role === 'admin') &&
        typeof item.expiresAt === 'number' &&
        item.expiresAt > now
      ) {
        activeSessions.set(item.tokenHash, {
          tokenHash: item.tokenHash,
          username: item.username,
          role: item.role,
          createdAt: Number(item.createdAt) || now,
          expiresAt: item.expiresAt,
        });
      }
    }
  } catch {}
}

function saveSessions() {
  try {
    const now = Date.now();
    const list: StoredSession[] = [];
    for (const [k, s] of activeSessions.entries()) {
      if (s.expiresAt <= now) {
        activeSessions.delete(k);
      } else {
        list.push(s);
      }
    }
    fs.mkdirSync(getDataRoot(), { recursive: true });
    fs.writeFileSync(sessionsFilePath(), JSON.stringify(list, null, 2), 'utf8');
  } catch {}
}

function getEnvPasscode(): string {
  return String(process.env.TSHOCK_STUDIO_PASSCODE || '').trim();
}

export function isSetupRequired(): boolean {
  return !getEnvPasscode() && appStore.studioAdmins.size === 0;
}

export function getAuthMode(): 'setup' | 'passcode' | 'accounts' {
  if (getEnvPasscode() && appStore.studioAdmins.size === 0) return 'passcode';
  if (appStore.studioAdmins.size === 0) return 'setup';
  return 'accounts';
}

export function hasEnvPasscode(): boolean {
  return Boolean(getEnvPasscode());
}

export function verifyPasscodeConstantTime(candidate: string): boolean {
  const configured = getEnvPasscode();
  if (!configured || !candidate) return false;
  const a = crypto.createHash('sha256').update(configured).digest();
  const b = crypto.createHash('sha256').update(candidate).digest();
  return crypto.timingSafeEqual(a, b);
}

export function createStudioSession(username: string, role: 'owner' | 'admin', remember = true): StudioSession {
  loadSessions();
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(token);
  const now = Date.now();
  const ttl = remember ? REMEMBER_TTL_MS : SESSION_TTL_MS;
  const stored: StoredSession = {
    tokenHash,
    username,
    role,
    createdAt: now,
    expiresAt: now + ttl,
  };
  activeSessions.set(tokenHash, stored);
  saveSessions();
  return {
    token,
    username,
    role,
    createdAt: stored.createdAt,
    expiresAt: stored.expiresAt,
  };
}

export function revokeStudioSession(token: string) {
  loadSessions();
  const tokenHash = hashToken(token);
  if (activeSessions.delete(tokenHash)) {
    saveSessions();
  }
}

export function getSessionFromRequest(req: Request): StudioSession | null {
  loadSessions();
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  if (!token) return null;
  const tokenHash = hashToken(token);
  const stored = activeSessions.get(tokenHash);
  if (!stored) return null;
  if (stored.expiresAt < Date.now()) {
    activeSessions.delete(tokenHash);
    saveSessions();
    return null;
  }
  return {
    token,
    username: stored.username,
    role: stored.role,
    createdAt: stored.createdAt,
    expiresAt: stored.expiresAt,
  };
}

export interface AuthedStudioRequest extends Request {
  studioUser?: StudioSession;
}

export function isDesktopMode(): boolean {
  return process.env.TSHOCKER_DESKTOP === '1';
}

export function isLoopbackRequest(req: Request): boolean {
  const ip = String(req.socket?.remoteAddress || req.ip || '').toLowerCase();
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

export function requireStudioAuth(req: AuthedStudioRequest, res: Response, next: NextFunction) {
  const session = getSessionFromRequest(req);
  if (session) {
    req.studioUser = session;
    return next();
  }
  // In Windows desktop mode, local loopback requests from the app window are auto-trusted as owner
  if (isDesktopMode() && isLoopbackRequest(req)) {
    req.studioUser = {
      token: 'desktop-local',
      username: 'Desktop Host',
      role: 'owner',
      createdAt: Date.now(),
      expiresAt: Date.now() + SESSION_TTL_MS,
    };
    return next();
  }
  return res.status(401).json({ error: 'Authentication required. Please sign in to TShocker Studio.' });
}
