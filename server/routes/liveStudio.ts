import fs from 'node:fs';
import path from 'node:path';
import { createTwoFilesPatch } from 'diff';
import express, { Router } from 'express';
import { AgentTools } from '../agent.ts';
import {
  type AuthenticatedRequest,
  hashPayload,
  issuePreviewToken,
  verifyApprovalToken,
  verifyPreviewToken,
} from '../security.ts';
import type { StudioStore } from '../studioStore.ts';
import type { LiveStudioProjectType, WorkspaceFileEntry } from '../types.ts';
import {
  liveStudioExecSchema,
  parseWithSchema,
  workspaceAuthorizeSchema,
  workspaceDeleteSchema,
  workspaceFolderCreateSchema,
  workspaceRenameSchema,
} from '../validation.ts';
import type { WorkspaceManager } from '../workspace.ts';

function detectProjectRuntime(
  activeRoot: string,
  files: WorkspaceFileEntry[]
): {
  projectType: LiveStudioProjectType;
  hasIndexHtml: boolean;
  hasDistIndex: boolean;
  previewEntry: string;
  htmlEntries: string[];
} {
  if (!activeRoot) {
    return {
      projectType: 'empty',
      hasIndexHtml: false,
      hasDistIndex: false,
      previewEntry: '',
      htmlEntries: [],
    };
  }
  const hasDistIndex = fs.existsSync(path.join(activeRoot, 'dist', 'index.html'));
  const hasRootIndex = fs.existsSync(path.join(activeRoot, 'index.html'));
  const hasPublicIndex = fs.existsSync(path.join(activeRoot, 'public', 'index.html'));

  const htmlEntries = files
    .map((f) => f.path)
    .filter((p) => /\.html?$/i.test(p))
    .sort((a, b) => {
      const aIdx = /(?:^|\/)index\.html?$/i.test(a) ? 0 : 1;
      const bIdx = /(?:^|\/)index\.html?$/i.test(b) ? 0 : 1;
      if (aIdx !== bIdx) return aIdx - bIdx;
      const aDepth = a.split('/').length;
      const bDepth = b.split('/').length;
      if (aDepth !== bDepth) return aDepth - bDepth;
      try {
        const aMtime = fs.statSync(path.join(activeRoot, a)).mtimeMs;
        const bMtime = fs.statSync(path.join(activeRoot, b)).mtimeMs;
        if (bMtime !== aMtime) return bMtime - aMtime;
      } catch {
        // ignore stat errors
      }
      return a.localeCompare(b);
    });

  let previewEntry = hasDistIndex
    ? 'dist/index.html'
    : hasRootIndex
      ? 'index.html'
      : hasPublicIndex
        ? 'public/index.html'
        : '';

  if (!previewEntry && htmlEntries.length > 0) {
    const indexCandidates = htmlEntries.filter((p) =>
      /(?:^|\/)index\.html?$/i.test(p)
    );
    const pool = indexCandidates.length > 0 ? indexCandidates : htmlEntries;
    let best = pool[0];
    let bestMtime = 0;
    for (const candidate of pool) {
      try {
        const mtime = fs.statSync(path.join(activeRoot, candidate)).mtimeMs;
        if (mtime > bestMtime) {
          bestMtime = mtime;
          best = candidate;
        }
      } catch {
        // ignore
      }
    }
    previewEntry = best;
  }

  const hasIndexHtml = Boolean(previewEntry);

  if (hasDistIndex) {
    return {
      projectType: 'web-dist',
      hasIndexHtml,
      hasDistIndex,
      previewEntry,
      htmlEntries,
    };
  }

  const hasPkgJson = files.some((f) => f.path === 'package.json');
  const hasTsOrJsx = files.some((f) => /\.(tsx|jsx|ts)$/i.test(f.path));
  if (hasRootIndex && (hasPkgJson || hasTsOrJsx)) {
    return {
      projectType: 'web-vite-ts',
      hasIndexHtml,
      hasDistIndex,
      previewEntry,
      htmlEntries,
    };
  }
  if (hasIndexHtml) {
    return {
      projectType: 'web-static',
      hasIndexHtml,
      hasDistIndex,
      previewEntry,
      htmlEntries,
    };
  }
  if (files.some((f) => f.path.endsWith('.py'))) {
    return {
      projectType: 'python',
      hasIndexHtml: false,
      hasDistIndex: false,
      previewEntry: '',
      htmlEntries: [],
    };
  }
  if (hasPkgJson || files.some((f) => /\.(ts|tsx|js|mjs|cjs)$/i.test(f.path))) {
    return {
      projectType: 'node',
      hasIndexHtml: false,
      hasDistIndex: false,
      previewEntry: '',
      htmlEntries: [],
    };
  }
  return {
    projectType: 'empty',
    hasIndexHtml: false,
    hasDistIndex: false,
    previewEntry: '',
    htmlEntries: [],
  };
}

function buildStateSnapshot(workspace: WorkspaceManager) {
  const activePath = workspace.getActivePath();
  const files = activePath ? workspace.listFiles('', activePath) : [];
  const runtime = detectProjectRuntime(activePath, files);
  return {
    activePath,
    projectName: activePath ? path.basename(activePath) : '',
    ...runtime,
    projects: workspace.listProjects(),
    files,
    attributions: workspace.listAttributions(activePath),
    backups: workspace.listBackups(activePath),
    operations: workspace.listOperations(60),
    activityLog: workspace.listActivity(80),
  };
}

function buildPreviewBridgeScript(bridgeNonce: string): string {
  const safeNonceJson = JSON.stringify(String(bridgeNonce || ''));
  return `
<script>
(function () {
  if (window.__minatoPreviewBridgeLoaded) return;
  window.__minatoPreviewBridgeLoaded = true;
  var MINATO_BRIDGE_NONCE = ${safeNonceJson};
  function send(kind, message, detail) {
    try {
      window.parent.postMessage({
        type: 'minato-preview-event',
        nonce: MINATO_BRIDGE_NONCE,
        kind: kind,
        message: String(message || ''),
        detail: detail ? String(detail) : '',
        timestamp: new Date().toISOString()
      }, '*');
    } catch (_e) {}
  }
  window.addEventListener('error', function (ev) {
    send('error', ev.message || 'Error en tiempo de ejecución', (ev.filename || '') + (ev.lineno ? ':' + ev.lineno : ''));
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var reason = ev.reason && ev.reason.message ? ev.reason.message : String(ev.reason || 'Promise rechazada');
    send('error', 'Unhandled Rejection: ' + reason, '');
  });
  var origErr = console.error;
  console.error = function () {
    try {
      var args = Array.prototype.slice.call(arguments).map(function (a) {
        return typeof a === 'object' ? JSON.stringify(a) : String(a);
      }).join(' ');
      send('error', args, 'console.error');
    } catch (_e) {}
    return origErr.apply(console, arguments);
  };
  var origWarn = console.warn;
  console.warn = function () {
    try {
      var args = Array.prototype.slice.call(arguments).map(function (a) {
        return typeof a === 'object' ? JSON.stringify(a) : String(a);
      }).join(' ');
      send('warn', args, 'console.warn');
    } catch (_e) {}
    return origWarn.apply(console, arguments);
  };
})();
</script>
`;
}

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.ts': 'application/javascript; charset=utf-8',
  '.tsx': 'application/javascript; charset=utf-8',
  '.jsx': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

export function createLiveStudioRouter(
  workspace: WorkspaceManager,
  _studioStore?: StudioStore
): Router {
  const router = Router();

  router.get('/state', (_req, res) => {
    try {
      res.json(buildStateSnapshot(workspace));
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.get('/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const sendEvent = (payload: unknown) => {
      if (res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    sendEvent({ event: 'ready', activePath: workspace.getActivePath() });

    const unsubscribe = workspace.subscribeActivity((ev) => {
      sendEvent({ event: 'activity', activity: ev });
    });

    const keepalive = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 25_000);

    const cleanup = () => {
      clearInterval(keepalive);
      unsubscribe();
      if (!res.writableEnded) {
        res.end();
      }
    };

    req.on('close', cleanup);
    req.on('aborted', cleanup);
  });

  router.get('/search', (req, res) => {
    try {
      const q = String(req.query.q || '');
      const matches = workspace.searchInProject(q);
      res.json({ query: q, matches });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.get('/diff', (req, res) => {
    try {
      const relPath = String(req.query.path || '').trim();
      const backupId = String(req.query.backupId || '').trim();
      if (!relPath || !backupId) {
        res.status(400).json({ error: 'Se requieren los parámetros path y backupId.' });
        return;
      }
      const backup = workspace.readBackupContent(backupId);
      let currentContent = '';
      try {
        currentContent = workspace.readFile(relPath);
      } catch {
        currentContent = '';
      }
      const patch = createTwoFilesPatch(
        `backup:${backup.timestamp}/${backup.relative_path}`,
        `actual:${relPath}`,
        backup.content,
        currentContent
      );
      res.json({
        path: relPath,
        backupId,
        backupTimestamp: backup.timestamp,
        backupContent: backup.content,
        currentContent,
        patch,
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/folder/create', (req, res) => {
    try {
      const parsed = parseWithSchema(workspaceFolderCreateSchema, req.body || {});
      const expectedDigest = hashPayload({ path: parsed.path });
      if (
        !verifyApprovalToken(
          parsed.approvalToken,
          'workspace_folder_create',
          expectedDigest
        )
      ) {
        res.status(403).json({
          error: 'Aprobación de servidor inválida o expirada para crear carpeta.',
        });
        return;
      }
      const created = workspace.createFolder(parsed.path, true);
      res.json({ ok: true, created, ...buildStateSnapshot(workspace) });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/rename', (req, res) => {
    try {
      const parsed = parseWithSchema(workspaceRenameSchema, req.body || {});
      const expectedDigest = hashPayload({
        oldPath: parsed.oldPath,
        newPath: parsed.newPath,
      });
      if (
        !verifyApprovalToken(
          parsed.approvalToken,
          'workspace_rename',
          expectedDigest
        )
      ) {
        res.status(403).json({
          error: 'Aprobación de servidor inválida o expirada para renombrar.',
        });
        return;
      }
      const renamed = workspace.renameEntry(parsed.oldPath, parsed.newPath, true);
      res.json({ ok: true, ...renamed, ...buildStateSnapshot(workspace) });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/delete', (req, res) => {
    try {
      const parsed = parseWithSchema(workspaceDeleteSchema, req.body || {});
      const expectedDigest = hashPayload({ path: parsed.path });
      if (
        !verifyApprovalToken(
          parsed.approvalToken,
          'workspace_delete',
          expectedDigest
        )
      ) {
        res.status(403).json({
          error: 'Aprobación de servidor inválida o expirada para eliminar.',
        });
        return;
      }
      const deleted = workspace.deleteEntry(parsed.path, true);
      res.json({ ok: true, ...deleted, ...buildStateSnapshot(workspace) });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/exec', async (req, res) => {
    try {
      const parsed = parseWithSchema(liveStudioExecSchema, req.body || {});
      const expectedDigest = hashPayload({
        action: parsed.action,
        target: parsed.target || '',
      });
      if (
        !verifyApprovalToken(
          parsed.approvalToken,
          'live_studio_exec',
          expectedDigest
        )
      ) {
        res.status(403).json({
          error: 'Aprobación de servidor inválida o expirada para ejecutar en Live Studio.',
        });
        return;
      }

      const activeRoot = workspace.activeRoot();
      const tools = new AgentTools(activeRoot);
      const result = await tools.runControlledAction(
        parsed.action,
        true,
        parsed.target
      );
      const diag =
        parsed.action === 'diagnostics' ? await tools.analyzeCode(workspace) : null;

      workspace.emitActivity({
        type:
          parsed.action === 'build' || parsed.action === 'typecheck'
            ? 'build'
            : parsed.action === 'tests'
              ? 'tests'
              : 'diagnostics',
        agentName: 'Live Studio',
        status: result.ok ? 'ok' : 'error',
        message: `${parsed.action.toUpperCase()} (${result.ok ? 'OK' : `exit ${result.returncode}`}): ${(result.stderr || result.stdout || '').slice(0, 140)}`,
      });

      res.json({
        ...result,
        issues: diag?.issues || [],
        snapshot: buildStateSnapshot(workspace),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/template/web', (req, res) => {
    try {
      const parsed = parseWithSchema(workspaceAuthorizeSchema, req.body || {});
      const name =
        (parsed.sandboxName || '').trim() ||
        `minato-web-${Date.now().toString().slice(-4)}`;
      const projectRoot = workspace.createSandboxProject(name);
      const htmlPath = path.join(projectRoot, 'index.html');
      if (!fs.existsSync(htmlPath)) {
        workspace.createFile(
          'index.html',
          `<!DOCTYPE html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${name} · MINATO Live Studio</title>
    <link rel="stylesheet" href="./styles.css" />
  </head>
  <body>
    <main class="shell">
      <header class="hero">
        <span class="badge">MINATO LIVE STUDIO · SANDBOX WEB</span>
        <h1>${name}</h1>
        <p>Aplicación web interactiva lista para editar y previsualizar en tiempo real.</p>
      </header>

      <section class="grid">
        <article class="card">
          <h2>Estado interactivo</h2>
          <p class="metric" id="counterValue">0</p>
          <div class="actions">
            <button id="decrementBtn" type="button">-1</button>
            <button id="incrementBtn" type="button" class="primary">+1 Incrementar</button>
          </div>
        </article>

        <article class="card">
          <h2>Registro rápido</h2>
          <form id="noteForm" class="form">
            <input id="noteInput" type="text" placeholder="Escribe una tarea o nota..." required />
            <button type="submit" class="primary">Agregar</button>
          </form>
          <ul id="noteList" class="notes"></ul>
        </article>
      </section>
    </main>
    <script src="./app.js"></script>
  </body>
</html>
`,
          true,
          projectRoot,
          { agentId: 'live-studio', agentName: 'Live Studio', summary: 'Plantilla web inicial' }
        );
        workspace.createFile(
          'styles.css',
          `:root {
  color-scheme: dark;
  --bg: #080b14;
  --surface: #111827;
  --border: rgba(148, 163, 184, 0.18);
  --accent: #38bdf8;
  --text: #f1f5f9;
  --muted: #94a3b8;
}

* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  font-family: system-ui, -apple-system, sans-serif;
  background: radial-gradient(circle at top, #131b31, var(--bg) 55%);
  color: var(--text);
  padding: 2rem 1.25rem;
}
.shell { max-width: 920px; margin: 0 auto; }
.hero { margin-bottom: 1.5rem; }
.badge {
  display: inline-block;
  padding: 0.25rem 0.6rem;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  background: rgba(56, 189, 248, 0.12);
  color: var(--accent);
  border: 1px solid rgba(56, 189, 248, 0.3);
}
h1 { margin: 0.65rem 0 0.35rem; font-size: 1.8rem; }
p { color: var(--muted); line-height: 1.5; }
.grid { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); }
.card {
  background: rgba(17, 24, 39, 0.88);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 1.25rem;
}
.metric { font-size: 2.5rem; font-weight: 700; color: var(--accent); margin: 0.5rem 0 1rem; }
.actions { display: flex; gap: 0.5rem; }
button {
  cursor: pointer;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: #1e293b;
  color: var(--text);
  padding: 0.5rem 0.9rem;
  font-weight: 600;
}
button.primary {
  background: linear-gradient(135deg, #0284c7, #6366f1);
  border-color: transparent;
}
.form { display: flex; gap: 0.5rem; margin-bottom: 0.85rem; }
input {
  flex: 1;
  min-width: 0;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: #090d18;
  color: var(--text);
  padding: 0.5rem 0.7rem;
}
.notes { list-style: none; padding: 0; margin: 0; display: grid; gap: 0.45rem; }
.notes li {
  background: #0c1222;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 0.45rem 0.7rem;
  font-size: 0.9rem;
}
`,
          true,
          projectRoot,
          { agentId: 'live-studio', agentName: 'Live Studio', summary: 'Estilos base' }
        );
        workspace.createFile(
          'app.js',
          `let count = 0;
const counterEl = document.getElementById('counterValue');
document.getElementById('incrementBtn')?.addEventListener('click', () => {
  count += 1;
  if (counterEl) counterEl.textContent = String(count);
});
document.getElementById('decrementBtn')?.addEventListener('click', () => {
  count -= 1;
  if (counterEl) counterEl.textContent = String(count);
});

const noteForm = document.getElementById('noteForm');
const noteInput = document.getElementById('noteInput');
const noteList = document.getElementById('noteList');
noteForm?.addEventListener('submit', (ev) => {
  ev.preventDefault();
  if (!noteInput || !noteList) return;
  const text = noteInput.value.trim();
  if (!text) return;
  const li = document.createElement('li');
  li.textContent = text;
  noteList.prepend(li);
  noteInput.value = '';
});
`,
          true,
          projectRoot,
          { agentId: 'live-studio', agentName: 'Live Studio', summary: 'Lógica cliente' }
        );
      }
      res.json(buildStateSnapshot(workspace));
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/preview-token', (req, res) => {
    try {
      const activeRoot = workspace.getActivePath();
      if (!activeRoot) {
        res.status(404).json({ error: 'No hay proyecto activo para previsualizar.' });
        return;
      }
      const reqEntry =
        typeof req.body?.entry === 'string'
          ? req.body.entry.trim().replace(/^\/+/, '')
          : '';
      const sid = (req as AuthenticatedRequest).minatoSession?.sid || 'session';
      const issued = issuePreviewToken(activeRoot, sid);
      const files = workspace.listFiles('', activeRoot);
      const runtime = detectProjectRuntime(activeRoot, files);
      const entry = reqEntry || runtime.previewEntry || '';
      const encodedEntry = entry
        ? entry
            .split('/')
            .map((seg: string) => encodeURIComponent(seg))
            .join('/')
        : '';
      const previewOrigin = process.env.MINATO_PREVIEW_ORIGIN?.trim().replace(/\/+$/, '') || '';
      const previewPath = `/live-preview/p/${encodeURIComponent(issued.previewToken)}/${encodedEntry}`;
      const previewUrl = previewOrigin ? `${previewOrigin}${previewPath}` : previewPath;
      res.json({
        previewToken: issued.previewToken,
        bridgeNonce: issued.bridgeNonce,
        expiresAt: issued.expiresAt,
        previewUrl,
        isolatedOrigin: previewOrigin || 'opaque-sandbox',
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return router;
}

export function createLivePreviewMiddleware(
  workspace: WorkspaceManager
): express.RequestHandler {
  return async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).send('Método no permitido en vista previa.');
      return;
    }

    const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (secFetchSite === 'cross-site') {
      res.status(403).send('Acceso cross-site bloqueado.');
      return;
    }

    const activeRoot = workspace.getActivePath();
    if (!activeRoot) {
      res.status(404).send('No hay proyecto activo para previsualizar.');
      return;
    }

    const tokenMatch = String(req.path || '').match(/^\/p\/([^/]+)(\/.*)?$/);
    if (!tokenMatch) {
      res
        .status(401)
        .type('text/plain')
        .send('Se requiere un token de vista previa autenticado.');
      return;
    }

    let rawToken = '';
    try {
      rawToken = decodeURIComponent(tokenMatch[1]);
    } catch {
      res.status(403).type('text/plain').send('Token de vista previa malformado.');
      return;
    }
    const tokenCheck = verifyPreviewToken(rawToken, activeRoot);
    if (!tokenCheck.valid || !tokenCheck.bridgeNonce) {
      res
        .status(403)
        .type('text/plain')
        .send('Token de vista previa inválido, expirado o perteneciente a otro proyecto.');
      return;
    }

    const previewSubPath = tokenMatch[2] || '/';
    const files = workspace.listFiles('', activeRoot);
    const runtime = detectProjectRuntime(activeRoot, files);
    const entryOverride =
      typeof req.query.entry === 'string' ? req.query.entry.trim().replace(/^\/+/, '') : '';
    let reqPath = String(previewSubPath || '/').replace(/^\/+/, '');
    if (entryOverride && (!reqPath || reqPath === 'index.html')) {
      reqPath = entryOverride;
    } else if (!reqPath || reqPath === 'index.html') {
      if (runtime.previewEntry) {
        reqPath = runtime.previewEntry;
      } else {
        res.status(404).type('text/plain').send('El proyecto activo no tiene index.html.');
        return;
      }
    }

    const tryPaths = [reqPath];
    if (runtime.previewEntry && runtime.previewEntry.includes('/')) {
      const entryDir = path.posix.dirname(runtime.previewEntry);
      if (entryDir && entryDir !== '.' && !reqPath.startsWith(`${entryDir}/`)) {
        tryPaths.push(`${entryDir}/${reqPath}`);
      }
    }
    if (
      fs.existsSync(path.join(activeRoot, 'dist', 'index.html')) &&
      !reqPath.startsWith('dist/')
    ) {
      tryPaths.unshift(`dist/${reqPath}`);
    }
    if (/\.(ts|tsx|jsx|js)$/i.test(reqPath) === false && !path.extname(reqPath)) {
      tryPaths.push(`${reqPath}.tsx`, `${reqPath}.ts`, `${reqPath}.jsx`, `${reqPath}.js`);
    }

    let resolvedTarget: string | null = null;
    let resolvedRelPath = reqPath;
    for (const candidate of tryPaths) {
      try {
        const candidatePath = workspace.safePath(candidate, activeRoot, false);
        if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()) {
          resolvedTarget = candidatePath;
          resolvedRelPath = candidate;
          break;
        }
      } catch {
        continue;
      }
    }

    if (!resolvedTarget) {
      res.status(404).type('text/plain').send(`Archivo no encontrado en vista previa: ${reqPath}`);
      return;
    }

    const ext = path.extname(resolvedTarget).toLowerCase();
    const mime = MIME_MAP[ext] || 'application/octet-stream';
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const frameAncestorsList = ["'self'"];
    if (process.env.K_SERVICE || process.env.APP_URL?.includes('.run.app')) {
      frameAncestorsList.push(
        'https://aistudio.google.com',
        'https://makersuite.google.com',
        'https://*.corp.google.com'
      );
    }
    const extraAncestors = process.env.MINATO_FRAME_ANCESTORS?.trim();
    if (extraAncestors) {
      frameAncestorsList.push(extraAncestors);
    }

    res.setHeader(
      'Content-Security-Policy',
      `default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: https://cdn.tailwindcss.com https://unpkg.com https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https:; img-src * data: blob:; font-src 'self' data: https:; connect-src 'none'; frame-ancestors ${frameAncestorsList.join(' ')}; object-src 'none'; base-uri 'self'`
    );

    const previewOriginEnv = process.env.MINATO_PREVIEW_ORIGIN?.trim();
    if (previewOriginEnv) {
      res.setHeader('Access-Control-Allow-Origin', previewOriginEnv);
    }

    if (ext === '.html' || ext === '.htm') {
      let html = fs.readFileSync(resolvedTarget, 'utf-8');
      const relDir = path.posix.dirname(resolvedRelPath.split(path.sep).join('/'));
      const encodedDir =
        relDir && relDir !== '.'
          ? `${relDir
              .split('/')
              .map((seg) => encodeURIComponent(seg))
              .join('/')}/`
          : '';
      const baseTag = `<base href="/live-preview/p/${encodeURIComponent(rawToken)}/${encodedDir}" />`;
      const bridgeScript = buildPreviewBridgeScript(tokenCheck.bridgeNonce);
      if (/<head[^>]*>/i.test(html)) {
        html = html.replace(/<head([^>]*)>/i, `<head$1>\n${baseTag}\n${bridgeScript}`);
      } else {
        html = `${baseTag}\n${bridgeScript}\n${html}`;
      }
      res.type('text/html; charset=utf-8').send(html);
      return;
    }

    if (ext === '.ts' || ext === '.tsx' || ext === '.jsx') {
      try {
        const tsModule = await import('typescript');
        const ts = tsModule.default || tsModule;
        const raw = fs.readFileSync(resolvedTarget, 'utf-8');
        const transpiled = ts.transpileModule(raw, {
          compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.ESNext,
            jsx: ts.JsxEmit.ReactJSX,
            sourceMap: false,
          },
          fileName: path.basename(resolvedTarget),
        });
        res.type('application/javascript; charset=utf-8').send(transpiled.outputText);
        return;
      } catch (err: unknown) {
        res
          .status(500)
          .type('application/javascript; charset=utf-8')
          .send(`console.error(${JSON.stringify(err instanceof Error ? err.message : String(err))});`);
        return;
      }
    }

    res.type(mime);
    res.sendFile(resolvedTarget);
  };
}
