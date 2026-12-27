import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { appStore } from './store.ts';

export interface StudioSession {
  token: string;
  username: string;
  role: 'owner' | 'admin';
  createdAt: number;
  expiresAt: number;
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 24; // 24 hours
const activeSessions = new Map<string, StudioSession>();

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

export function createStudioSession(username: string, role: 'owner' | 'admin'): StudioSession {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const session: StudioSession = {
    token,
    username,
    role,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  activeSessions.set(token, session);
  return session;
}

export function revokeStudioSession(token: string) {
  activeSessions.delete(token);
}

export function getSessionFromRequest(req: Request): StudioSession | null {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  if (!token) return null;
  const session = activeSessions.get(token);
  if (!session) return null;
  if (session.expiresAt < Date.now()) {
    activeSessions.delete(token);
    return null;
  }
  return session;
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
