import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const SIGNING_KEY =
  process.env.MINATO_API_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const APPROVAL_TTL_MS = 10 * 60 * 1000;
const BOOT_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const PREVIEW_TTL_MS = 15 * 60 * 1000;

export const SESSION_COOKIE_NAME = 'minato_session';
export const CSRF_COOKIE_NAME = 'minato_csrf';
export const BOOT_COOKIE_NAME = 'minato_boot';

export type SessionRole = 'workspace' | 'admin';

export type ApprovalScope =
  | 'agent_preview'
  | 'agent_apply'
  | 'agent_propose_batch'
  | 'agent_apply_all'
  | 'agent_autonomous'
  | 'agent_command'
  | 'agent_tests'
  | 'workspace_file_create'
  | 'workspace_file_save'
  | 'workspace_folder_create'
  | 'workspace_rename'
  | 'workspace_delete'
  | 'live_studio_exec'
  | 'backup_restore'
  | 'media_save_to_project'
  | 'repo_import';

interface SignedTokenPayload {
  kind: 'session' | 'approval' | 'boot' | 'preview';
  sid?: string;
  role?: SessionRole;
  csrf?: string;
  scope?: ApprovalScope;
  digest?: string;
  projectHash?: string;
  bridgeNonce?: string;
  bid?: string;
  nonce: string;
  exp: number;
}

export interface SessionRecord {
  sid: string;
  role: SessionRole;
  csrfToken: string;
  exp: number;
  createdAt: number;
}

export interface IssuedSession {
  token: string;
  csrfToken: string;
  expiresAt: number;
  sid: string;
  role: SessionRole;
}

export interface IssuedPreviewToken {
  previewToken: string;
  bridgeNonce: string;
  expiresAt: number;
  projectHash: string;
}

const activeSessions = new Map<string, SessionRecord>();
const revokedSessions = new Map<string, number>();
const consumedApprovals = new Map<string, number>();
const issuedBootChallenges = new Map<string, { exp: number; consumed: boolean }>();

function cleanupCaches(now = Date.now()) {
  if (consumedApprovals.size >= 200) {
    for (const [nonce, exp] of consumedApprovals.entries()) {
      if (exp < now) consumedApprovals.delete(nonce);
    }
  }
  if (issuedBootChallenges.size >= 200) {
    for (const [bid, rec] of issuedBootChallenges.entries()) {
      if (rec.exp < now || rec.consumed) issuedBootChallenges.delete(bid);
    }
  }
  if (revokedSessions.size >= 200) {
    for (const [sid, exp] of revokedSessions.entries()) {
      if (exp < now) revokedSessions.delete(sid);
    }
  }
  if (activeSessions.size >= 500) {
    for (const [sid, rec] of activeSessions.entries()) {
      if (rec.exp < now) activeSessions.delete(sid);
    }
  }
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signPayload(payload: SignedTokenPayload): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SIGNING_KEY)
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

function verifySignedToken(token: string): SignedTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!body || !sig) return null;

  const expected = crypto
    .createHmac('sha256', SIGNING_KEY)
    .update(body)
    .digest('base64url');

  if (!timingSafeEqualStr(sig, expected)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf-8')
    ) as SignedTokenPayload;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function hashPayload(value: unknown): string {
  return crypto
    .createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(value))
    .digest('hex');
}

export function parseCookies(req: Request): Record<string, string> {
  const header = String(req.headers.cookie || '');
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

export function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return proto === 'https';
}

export function formatSessionCookieHeader(
  name: string,
  value: string,
  req: Request,
  options: { httpOnly: boolean; maxAgeSec: number }
): string {
  const https = isHttpsRequest(req);
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSec))}`,
  ];
  if (options.httpOnly) parts.push('HttpOnly');
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function issueBootChallenge(): {
  challengeToken: string;
  bootCookieToken: string;
  expiresAt: number;
} {
  cleanupCaches();
  const bid = crypto.randomUUID();
  const expiresAt = Date.now() + BOOT_CHALLENGE_TTL_MS;
  issuedBootChallenges.set(bid, { exp: expiresAt, consumed: false });

  const challengeToken = signPayload({
    kind: 'boot',
    bid,
    scope: undefined,
    nonce: crypto.randomBytes(12).toString('hex'),
    exp: expiresAt,
  });
  const bootCookieToken = signPayload({
    kind: 'boot',
    bid,
    digest: hashPayload(challengeToken),
    nonce: crypto.randomBytes(12).toString('hex'),
    exp: expiresAt,
  });
  return { challengeToken, bootCookieToken, expiresAt };
}

export function verifyAndConsumeBootChallenge(
  challengeToken: string,
  bootCookieToken: string
): boolean {
  const parsedChallenge = verifySignedToken(challengeToken);
  const parsedCookie = verifySignedToken(bootCookieToken);
  if (!parsedChallenge || parsedChallenge.kind !== 'boot' || !parsedChallenge.bid) {
    return false;
  }
  if (!parsedCookie || parsedCookie.kind !== 'boot' || !parsedCookie.bid) {
    return false;
  }
  if (!timingSafeEqualStr(parsedChallenge.bid, parsedCookie.bid)) {
    return false;
  }
  if (
    !parsedCookie.digest ||
    !timingSafeEqualStr(parsedCookie.digest, hashPayload(challengeToken))
  ) {
    return false;
  }
  const record = issuedBootChallenges.get(parsedChallenge.bid);
  if (!record || record.consumed || record.exp < Date.now()) {
    return false;
  }
  record.consumed = true;
  return true;
}

export function issueSessionToken(role: SessionRole = 'workspace'): IssuedSession {
  cleanupCaches();
  const sid = crypto.randomUUID();
  const csrfToken = crypto.randomBytes(24).toString('base64url');
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const record: SessionRecord = {
    sid,
    role,
    csrfToken,
    exp: expiresAt,
    createdAt: Date.now(),
  };
  activeSessions.set(sid, record);

  const token = signPayload({
    kind: 'session',
    sid,
    role,
    csrf: csrfToken,
    nonce: crypto.randomBytes(12).toString('hex'),
    exp: expiresAt,
  });

  return { token, csrfToken, expiresAt, sid, role };
}

export function inspectSessionToken(token: string): SessionRecord | null {
  const staticSecret = process.env.MINATO_API_TOKEN?.trim();
  if (staticSecret && staticSecret.length >= 16 && token) {
    if (timingSafeEqualStr(token, staticSecret)) {
      return {
        sid: 'static-api-token',
        role: 'admin',
        csrfToken: hashPayload(`csrf:${staticSecret}`).slice(0, 32),
        exp: Date.now() + SESSION_TTL_MS,
        createdAt: Date.now(),
      };
    }
  }
  const parsed = verifySignedToken(token);
  if (!parsed || parsed.kind !== 'session' || !parsed.sid) return null;
  if (revokedSessions.has(parsed.sid)) return null;

  const existing = activeSessions.get(parsed.sid);
  if (existing) {
    if (existing.exp < Date.now()) {
      activeSessions.delete(parsed.sid);
      return null;
    }
    return existing;
  }
  return {
    sid: parsed.sid,
    role: parsed.role || 'workspace',
    csrfToken: parsed.csrf || '',
    exp: parsed.exp,
    createdAt: parsed.exp - SESSION_TTL_MS,
  };
}

export function verifySessionToken(token: string): boolean {
  return Boolean(inspectSessionToken(token));
}

export function revokeSessionToken(token: string): void {
  const parsed = verifySignedToken(token);
  if (parsed && parsed.kind === 'session' && parsed.sid) {
    activeSessions.delete(parsed.sid);
    revokedSessions.set(parsed.sid, parsed.exp);
  }
}

export function verifyAdminCredential(secret: string): boolean {
  const clean = String(secret || '').trim();
  if (!clean) return false;
  const configuredAdmin = process.env.MINATO_ADMIN_SECRET?.trim();
  const configuredToken = process.env.MINATO_API_TOKEN?.trim();
  if (configuredAdmin && configuredAdmin.length >= 12) {
    if (timingSafeEqualStr(clean, configuredAdmin)) return true;
  }
  if (configuredToken && configuredToken.length >= 16) {
    if (timingSafeEqualStr(clean, configuredToken)) return true;
  }
  return false;
}

export function issuePreviewToken(
  projectPath: string,
  sid = 'session',
  ttlMs = PREVIEW_TTL_MS
): IssuedPreviewToken {
  const projectHash = hashPayload(projectPath);
  const bridgeNonce = crypto.randomBytes(16).toString('base64url');
  const expiresAt = Date.now() + ttlMs;
  const previewToken = signPayload({
    kind: 'preview',
    projectHash,
    bridgeNonce,
    sid,
    nonce: crypto.randomBytes(12).toString('hex'),
    exp: expiresAt,
  });
  return { previewToken, bridgeNonce, expiresAt, projectHash };
}

export function verifyPreviewToken(
  token: string,
  expectedProjectPath?: string
): { valid: boolean; projectHash?: string; bridgeNonce?: string; sid?: string } {
  const parsed = verifySignedToken(token);
  if (
    !parsed ||
    parsed.kind !== 'preview' ||
    !parsed.projectHash ||
    !parsed.bridgeNonce
  ) {
    return { valid: false };
  }
  if (expectedProjectPath) {
    const expectedHash = hashPayload(expectedProjectPath);
    if (!timingSafeEqualStr(parsed.projectHash, expectedHash)) {
      return { valid: false };
    }
  }
  return {
    valid: true,
    projectHash: parsed.projectHash,
    bridgeNonce: parsed.bridgeNonce,
    sid: parsed.sid,
  };
}

export function issueApprovalToken(
  scope: ApprovalScope,
  digest: string,
  ttlMs = APPROVAL_TTL_MS
): string {
  return signPayload({
    kind: 'approval',
    scope,
    digest,
    nonce: crypto.randomBytes(16).toString('hex'),
    exp: Date.now() + ttlMs,
  });
}

export function verifyApprovalToken(
  token: string,
  expectedScope: ApprovalScope,
  expectedDigest: string,
  options?: { consume?: boolean }
): boolean {
  const parsed = verifySignedToken(token);
  if (!parsed || parsed.kind !== 'approval') return false;
  if (parsed.scope !== expectedScope) return false;
  if (parsed.digest !== expectedDigest) return false;
  if (consumedApprovals.has(parsed.nonce)) return false;

  if (options?.consume !== false) {
    cleanupCaches();
    consumedApprovals.set(parsed.nonce, parsed.exp);
  }
  return true;
}

export function extractValidatedHost(rawHeader: string | string[] | undefined): string | null {
  if (!rawHeader || Array.isArray(rawHeader)) {
    return null;
  }
  const clean = rawHeader.split(',')[0].trim().toLowerCase();
  if (!clean || clean.length > 255) return null;
  if (/\s|@|\\|\/|\r|\n/.test(clean)) return null;
  // Valid host[:port] syntax (hostname, IPv4, or bracketed IPv6)
  if (!/^(\[[a-f0-9:]+\]|[a-z0-9.-]+)(:\d{1,5})?$/.test(clean)) {
    return null;
  }
  return clean;
}

function getHostnameWithoutPort(hostWithPort: string): string {
  if (hostWithPort.startsWith('[')) {
    const end = hostWithPort.indexOf(']');
    return end > 0 ? hostWithPort.slice(0, end + 1) : hostWithPort;
  }
  const colon = hostWithPort.lastIndexOf(':');
  return colon > 0 ? hostWithPort.slice(0, colon) : hostWithPort;
}

export function isAllowedHostHeader(hostHeader: string | string[] | undefined): boolean {
  const host = extractValidatedHost(hostHeader);
  if (!host) return false;
  const hostname = getHostnameWithoutPort(host);

  const explicitList = String(process.env.MINATO_ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  if (explicitList.length > 0) {
    return explicitList.some((allowed) => host === allowed || hostname === allowed);
  }

  if (hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]') {
    return true;
  }

  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    try {
      const appHost = new URL(appUrl).host.toLowerCase();
      const appHostname = new URL(appUrl).hostname.toLowerCase();
      if (host === appHost || hostname === appHostname) return true;
    } catch {
      // ignore invalid APP_URL
    }
  }

  if (process.env.MINATO_STRICT_LOCAL_HOST === 'true') {
    return false;
  }

  // Allow managed preview proxy domains (AI Studio / Cloud Run / Firebase)
  if (
    hostname.endsWith('.run.app') ||
    hostname.endsWith('.usercontent.goog') ||
    hostname.endsWith('.web.app') ||
    hostname.endsWith('.firebaseapp.com')
  ) {
    return true;
  }

  return false;
}

export function createHostAllowlistGuard() {
  return (req: Request, res: Response, next: NextFunction): void => {
    const targetHost = req.headers['x-forwarded-host'] || req.headers.host;
    if (!isAllowedHostHeader(targetHost)) {
      res.status(403).json({
        error: 'Encabezado Host no autorizado.',
      });
      return;
    }
    next();
  };
}

export function isSameOriginBrowserRequest(req: Request): boolean {
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (secFetchSite === 'cross-site') {
    return false;
  }

  const requestHost = extractValidatedHost(
    req.headers['x-forwarded-host'] || req.headers.host
  );
  if (!requestHost) return false;

  const origin = String(req.headers.origin || '').trim();
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      return originHost === requestHost;
    } catch {
      return false;
    }
  }

  const referer = String(req.headers.referer || '').trim();
  if (referer) {
    try {
      const refHost = new URL(referer).host.toLowerCase();
      return refHost === requestHost;
    } catch {
      return false;
    }
  }

  return secFetchSite === 'same-origin';
}

export interface AuthenticatedRequest extends Request {
  minatoSession?: SessionRecord;
}

export function requireApiSession(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (
    req.path === '/health' ||
    req.path === '/auth/session' ||
    req.path === '/auth/logout'
  ) {
    next();
    return;
  }

  const headerToken = String(req.headers['x-minato-session'] || '').trim();
  const authHeader = String(req.headers.authorization || '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const cookies = parseCookies(req);
  const cookieToken = cookies[SESSION_COOKIE_NAME] || '';

  const token = headerToken || bearerToken || cookieToken;
  const session = inspectSessionToken(token);
  if (!session) {
    res.status(401).json({
      error:
        'Sesión de API inválida o expirada. Recarga la página o autentica la petición.',
    });
    return;
  }

  const isMutating =
    req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';

  if (isMutating) {
    const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (secFetchSite === 'cross-site') {
      res.status(403).json({ error: 'Petición cross-site bloqueada.' });
      return;
    }

    const origin = String(req.headers.origin || '').trim();
    const requestHost = extractValidatedHost(
      req.headers['x-forwarded-host'] || req.headers.host
    );
    if (origin) {
      try {
        if (!requestHost || new URL(origin).host.toLowerCase() !== requestHost) {
          res.status(403).json({ error: 'Origen no autorizado.' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Origen inválido.' });
        return;
      }
    }

    const usedCookieAuth = !headerToken && !bearerToken && Boolean(cookieToken);
    const csrfHeader = String(req.headers['x-minato-csrf'] || '').trim();
    if (usedCookieAuth) {
      if (!csrfHeader || !session.csrfToken || !timingSafeEqualStr(csrfHeader, session.csrfToken)) {
        res.status(403).json({ error: 'Token CSRF inválido o faltante.' });
        return;
      }
    } else if (csrfHeader && session.csrfToken && !timingSafeEqualStr(csrfHeader, session.csrfToken)) {
      res.status(403).json({ error: 'Token CSRF no coincide con la sesión.' });
      return;
    }
  }

  (req as AuthenticatedRequest).minatoSession = session;
  next();
}

export function requireAdminAccess(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const session = (req as AuthenticatedRequest).minatoSession;
  if (!session) {
    res.status(401).json({ error: 'Sesión requerida.' });
    return;
  }
  const hasConfiguredAdminSecret = Boolean(
    process.env.MINATO_ADMIN_SECRET?.trim() || process.env.MINATO_API_TOKEN?.trim()
  );
  if (hasConfiguredAdminSecret && session.role !== 'admin') {
    const providedAdminHeader = String(req.headers['x-minato-admin-secret'] || '').trim();
    if (!verifyAdminCredential(providedAdminHeader)) {
      res.status(403).json({
        error: 'Esta operación administrativa requiere credenciales de administrador.',
      });
      return;
    }
  }
  next();
}
