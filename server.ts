import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { createServer as createViteServer } from 'vite';
import { ConversationStore } from './server/conversations.ts';
import { redactSecrets } from './server/cryptoVault.ts';
import { UploadAnalyzerStore } from './server/fileAnalyzer.ts';
import { GlobalOrchestrator } from './server/orchestrator.ts';
import { ProviderRegistry } from './server/providers.ts';
import { createAgentRouter } from './server/routes/agent.ts';
import { createChatAndFilesRouter } from './server/routes/chat.ts';
import { createGlobalChatRouter } from './server/routes/globalChat.ts';
import {
  createLivePreviewMiddleware,
  createLiveStudioRouter,
} from './server/routes/liveStudio.ts';
import { createMediaRouter } from './server/routes/media.ts';
import { createProvidersRouter } from './server/routes/providers.ts';
import { createReposRouter } from './server/routes/repos.ts';
import { createStudioRouter } from './server/routes/studio.ts';
import { createWorkspaceRouter } from './server/routes/workspace.ts';
import {
  BOOT_COOKIE_NAME,
  CSRF_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  createHostAllowlistGuard,
  formatSessionCookieHeader,
  hashPayload,
  inspectSessionToken,
  isSameOriginBrowserRequest,
  issueApprovalToken,
  issueBootChallenge,
  issueSessionToken,
  parseCookies,
  requireApiSession,
  revokeSessionToken,
  verifyAdminCredential,
  verifyAndConsumeBootChallenge,
} from './server/security.ts';
import { StudioStore } from './server/studioStore.ts';
import { UsageTracker } from './server/usageTracker.ts';
import { approvalConfirmSchema, parseWithSchema } from './server/validation.ts';
import { BACKUPS_ROOT, SANDBOX_ROOT, WorkspaceManager } from './server/workspace.ts';

const IS_MANAGED_CLOUD_PREVIEW = Boolean(
  process.env.K_SERVICE?.trim() && process.env.APP_URL?.trim()
);
const PORT = Number(
  process.env.MINATO_PORT ||
    (IS_MANAGED_CLOUD_PREVIEW &&
    process.env.NODE_ENV !== 'production' &&
    process.env.PORT === '8080'
      ? 3000
      : process.env.PORT) ||
    3000
);
const REQUESTED_HOST = process.env.HOST?.trim() || (IS_MANAGED_CLOUD_PREVIEW ? '' : '127.0.0.1');
const IS_LOOPBACK_BIND =
  REQUESTED_HOST === '127.0.0.1' ||
  REQUESTED_HOST === 'localhost' ||
  REQUESTED_HOST === '::1';

if (
  !IS_LOOPBACK_BIND &&
  !IS_MANAGED_CLOUD_PREVIEW &&
  process.env.MINATO_ALLOW_EXTERNAL !== 'true'
) {
  throw new Error(
    `HOST=${REQUESTED_HOST} bloqueado por defecto. Usa HOST=127.0.0.1 o configura MINATO_ALLOW_EXTERNAL=true junto con MINATO_API_TOKEN / MINATO_ADMIN_SECRET.`
  );
}
if (
  !IS_LOOPBACK_BIND &&
  !IS_MANAGED_CLOUD_PREVIEW &&
  !process.env.MINATO_API_TOKEN?.trim() &&
  !process.env.MINATO_ADMIN_SECRET?.trim()
) {
  throw new Error(
    'La exposición externa (HOST != 127.0.0.1) requiere definir MINATO_API_TOKEN o MINATO_ADMIN_SECRET.'
  );
}

const HOST = REQUESTED_HOST;
const isProduction = process.env.NODE_ENV === 'production';
const previewOriginEnv = process.env.MINATO_PREVIEW_ORIGIN?.trim() || '';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Reject unrecognized / malformed Host headers early
app.use(createHostAllowlistGuard());

const frameSrcList = ["'self'", 'https://*.firebaseapp.com'];
if (previewOriginEnv) {
  frameSrcList.push(previewOriginEnv);
}

// Strict Helmet configuration tuned for Vite SPA + Firebase Auth popups + sandboxed preview iframe
app.use((req, res, next) => {
  if (req.path.startsWith('/live-preview')) {
    next();
    return;
  }
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          "'unsafe-eval'",
          'https://apis.google.com',
        ],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: [
          "'self'",
          'https://*.googleapis.com',
          'https://*.firebaseio.com',
          'https://identitytoolkit.googleapis.com',
          'https://securetoken.googleapis.com',
        ],
        frameSrc: frameSrcList,
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false,
    originAgentCluster: false,
    xFrameOptions: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  })(req, res, next);
});

// Block cross-origin CORS API calls cleanly
app.use('/api', (req, res, next) => {
  const origin = String(req.headers.origin || '').trim();
  if (origin && !isSameOriginBrowserRequest(req)) {
    res.status(403).json({ error: 'CORS bloqueado para origen externo.' });
    return;
  }
  next();
});

app.use(express.json({ limit: '5mb' }));

// Normalize malformed JSON payload errors cleanly to HTTP 400
app.use(
  (
    err: unknown,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (
      err instanceof SyntaxError &&
      typeof (err as { status?: number }).status === 'number' &&
      (err as { status?: number }).status === 400 &&
      'body' in err
    ) {
      if (req.path.startsWith('/api')) {
        res.status(400).json({ error: 'JSON inválido en la solicitud.' });
        return;
      }
      res.status(400).send('Solicitud inválida.');
      return;
    }
    next(err);
  }
);

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 240,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiadas peticiones. Espera unos segundos.' },
});

const aiAndAgentLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 45,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Límite temporal de peticiones de IA/Agente alcanzado. Reintenta en un momento.',
  },
});

const globalChatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 90,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Límite temporal de Chat Global alcanzado. Reintenta en unos segundos.',
  },
});

const conversations = new ConversationStore();
const usageTracker = new UsageTracker();
const providers = new ProviderRegistry(usageTracker);
const workspace = new WorkspaceManager();
const uploadStore = new UploadAnalyzerStore();
const studioStore = new StudioStore();
const orchestrator = new GlobalOrchestrator(
  providers,
  studioStore,
  workspace,
  uploadStore,
  usageTracker
);

app.use('/live-preview', createLivePreviewMiddleware(workspace));
app.use('/api', apiLimiter);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, version: '3.1.0' });
});

app.get('/api/auth/session', (req, res) => {
  const cookies = parseCookies(req);
  const token =
    String(req.headers['x-minato-session'] || '').trim() ||
    (String(req.headers.authorization || '').toLowerCase().startsWith('bearer ')
      ? String(req.headers.authorization || '').slice(7).trim()
      : '') ||
    cookies[SESSION_COOKIE_NAME] ||
    '';
  const session = inspectSessionToken(token);
  if (!session) {
    res.status(401).json({
      authenticated: false,
      error: 'No hay sesión activa. Inicia mediante desafío de página o credencial.',
    });
    return;
  }
  res.json({
    authenticated: true,
    role: session.role,
    expiresAt: session.exp,
    csrfToken: session.csrfToken,
  });
});

app.post('/api/auth/session', (req, res) => {
  const authHeader = String(req.headers.authorization || '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const bodyObj = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    challenge?: unknown;
    adminSecret?: unknown;
  };
  const adminSecret =
    typeof bodyObj.adminSecret === 'string' ? bodyObj.adminSecret.trim() : '';

  let grantedRole: 'workspace' | 'admin' | null = null;

  if (verifyAdminCredential(bearerToken || adminSecret)) {
    grantedRole = 'admin';
  } else if (
    (IS_LOOPBACK_BIND || IS_MANAGED_CLOUD_PREVIEW) &&
    process.env.MINATO_REQUIRE_ADMIN_BOOTSTRAP !== 'true'
  ) {
    const customHeader = String(req.headers['x-requested-with'] || '').trim();
    const challenge =
      typeof bodyObj.challenge === 'string' ? bodyObj.challenge.trim() : '';
    const cookies = parseCookies(req);
    const bootCookie = cookies[BOOT_COOKIE_NAME] || '';
    if (
      customHeader === 'MinatoStudio' &&
      isSameOriginBrowserRequest(req) &&
      verifyAndConsumeBootChallenge(challenge, bootCookie)
    ) {
      grantedRole = 'workspace';
    }
  }

  if (!grantedRole) {
    res.status(403).json({
      error:
        'Solicitud de sesión rechazada: desafío de arranque o credencial inválida.',
    });
    return;
  }

  const session = issueSessionToken(grantedRole);
  const ttlSec = Math.floor((session.expiresAt - Date.now()) / 1000);
  res.setHeader('Set-Cookie', [
    formatSessionCookieHeader(SESSION_COOKIE_NAME, session.token, req, {
      httpOnly: true,
      maxAgeSec: ttlSec,
    }),
    formatSessionCookieHeader(CSRF_COOKIE_NAME, session.csrfToken, req, {
      httpOnly: false,
      maxAgeSec: ttlSec,
    }),
    formatSessionCookieHeader(BOOT_COOKIE_NAME, '', req, {
      httpOnly: true,
      maxAgeSec: 0,
    }),
  ]);
  res.json({
    token: session.token,
    csrfToken: session.csrfToken,
    expiresAt: session.expiresAt,
    role: session.role,
  });
});

app.post('/api/auth/logout', (req, res) => {
  const cookies = parseCookies(req);
  const headerToken = String(req.headers['x-minato-session'] || '').trim();
  const token = headerToken || cookies[SESSION_COOKIE_NAME] || '';
  if (token) {
    revokeSessionToken(token);
  }
  res.setHeader('Set-Cookie', [
    formatSessionCookieHeader(SESSION_COOKIE_NAME, '', req, {
      httpOnly: true,
      maxAgeSec: 0,
    }),
    formatSessionCookieHeader(CSRF_COOKIE_NAME, '', req, {
      httpOnly: false,
      maxAgeSec: 0,
    }),
  ]);
  res.json({ ok: true });
});

// Require valid session token + CSRF + Origin checks on all remaining /api/* routes
app.use('/api', requireApiSession);

app.post('/api/approvals/confirm', (req, res) => {
  try {
    if (!isSameOriginBrowserRequest(req)) {
      res.status(403).json({ error: 'Origen no autorizado para aprobar acciones.' });
      return;
    }
    const parsed = parseWithSchema(approvalConfirmSchema, req.body || {});
    const approvalToken = issueApprovalToken(
      parsed.scope,
      hashPayload(parsed.payload ?? {})
    );
    res.json({ approvalToken });
  } catch (err: unknown) {
    res.status(400).json({
      error: redactSecrets(err instanceof Error ? err.message : String(err)),
    });
  }
});

app.get('/api/status', (_req, res) => {
  const available = providers.availableProviders();
  const active = workspace.getActivePath();
  const isHomeBacked = !SANDBOX_ROOT.startsWith('/tmp');
  const settings = studioStore.getSettings();
  res.json({
    version: '3.1.0',
    availableProviders: available,
    freeModeOnly: settings.freeModeOnly,
    settings,
    activeProject: active
      ? { name: path.basename(active), path: active }
      : null,
    paths: {
      sandboxRoot: SANDBOX_ROOT,
      backupsRoot: BACKUPS_ROOT,
      ephemeralTmp: !isHomeBacked,
      bindHost: HOST || 'managed-cloud-preview',
      storageMode: isHomeBacked
        ? 'Directorio local persistente (~/.minato) + bóveda cifrada'
        : 'Advertencia: Sandbox efímero (/tmp) sin almacenamiento persistente en HOME',
    },
  });
});

app.use('/api/providers', createProvidersRouter(providers, studioStore));
app.use('/api', createWorkspaceRouter(workspace));
app.use('/api/chat/stream', aiAndAgentLimiter);
app.use(
  '/api/agent',
  aiAndAgentLimiter,
  createAgentRouter(workspace, providers, studioStore)
);
app.use('/api/global-chat', globalChatLimiter);
app.use('/api', createGlobalChatRouter(studioStore, providers, orchestrator));
app.use('/api/media', createMediaRouter(studioStore, providers, workspace));
app.use('/api/repos', createReposRouter(studioStore, workspace));
app.use('/api/live-studio', createLiveStudioRouter(workspace, studioStore));
app.use('/api', createStudioRouter(studioStore, orchestrator, providers));
app.use(
  '/api',
  createChatAndFilesRouter(
    conversations,
    providers,
    workspace,
    uploadStore,
    studioStore
  )
);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Endpoint de API no encontrado.' });
});

app.use(
  (
    err: unknown,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (req.path.startsWith('/api')) {
      const safeDetail = redactSecrets(err instanceof Error ? err.message : String(err));
      console.error('[API Error]', req.method, req.path, safeDetail);
      res.status(500).json({
        error: 'Error interno del servidor. Consulta los registros del sistema.',
      });
      return;
    }
    next(err);
  }
);

function injectBootChallengeIntoHtml(html: string, req: express.Request, res: express.Response): string {
  const { challengeToken, bootCookieToken } = issueBootChallenge();
  res.setHeader(
    'Set-Cookie',
    formatSessionCookieHeader(BOOT_COOKIE_NAME, bootCookieToken, req, {
      httpOnly: true,
      maxAgeSec: 300,
    })
  );
  res.setHeader('Cache-Control', 'no-store');
  const metaTag = `<meta name="minato-boot-challenge" content="${challengeToken}" />`;
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `  ${metaTag}\n</head>`);
  }
  return `${metaTag}\n${html}`;
}

async function startServer() {
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
let lastInsertedStyle;
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) { return url; }
export class ErrorOverlay {}
`);
    });

    app.get(['/', '/index.html'], async (req, res, next) => {
      try {
        const rawTemplate = fs.readFileSync(
          path.resolve(process.cwd(), 'index.html'),
          'utf-8'
        );
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawTemplate);
        const finalHtml = injectBootChallengeIntoHtml(transformed, req, res);
        res.status(200).type('text/html; charset=utf-8').send(finalHtml);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);

    app.use(async (req, res, next) => {
      if (
        req.method !== 'GET' ||
        req.path.startsWith('/api') ||
        req.path.startsWith('/live-preview') ||
        req.path.includes('.')
      ) {
        next();
        return;
      }
      try {
        const rawTemplate = fs.readFileSync(
          path.resolve(process.cwd(), 'index.html'),
          'utf-8'
        );
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawTemplate);
        const finalHtml = injectBootChallengeIntoHtml(transformed, req, res);
        res.status(200).type('text/html; charset=utf-8').send(finalHtml);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req, res) => {
      const distHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf-8');
      const finalHtml = injectBootChallengeIntoHtml(distHtml, req, res);
      res.status(200).type('text/html; charset=utf-8').send(finalHtml);
    });
  }

  const listenCallback = () => {
    console.log(
      `MINATO AI STUDIO 3.1 server running on http://${HOST || '127.0.0.1'}:${PORT}`
    );
  };
  const server = HOST
    ? app.listen(PORT, HOST, listenCallback)
    : app.listen(PORT, listenCallback);
  server.on('error', (err) => {
    console.error('[MINATO Server Listen Error]', err);
    process.exit(1);
  });
}

startServer();
