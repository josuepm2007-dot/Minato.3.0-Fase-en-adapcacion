import { Router } from 'express';
import { hashPayload, verifyApprovalToken } from '../security.ts';
import {
  backupRestoreSchema,
  parseWithSchema,
  workspaceAuthorizeSchema,
  workspaceFileCreateSchema,
  workspaceFileSaveSchema,
} from '../validation.ts';
import type { WorkspaceManager } from '../workspace.ts';

export function createWorkspaceRouter(workspace: WorkspaceManager): Router {
  const router = Router();

  router.get('/workspace', (_req, res) => {
    const active = workspace.getActivePath();
    const files = active ? workspace.listFiles('', active) : [];
    res.json({
      activePath: active,
      projects: workspace.listProjects(),
      files,
      operations: workspace.listOperations(50),
    });
  });

  router.get('/workspace/files', (req, res) => {
    try {
      const q = String(req.query.q || '');
      const files = workspace.getActivePath() ? workspace.listFiles(q) : [];
      res.json({ files });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.get('/workspace/file', (req, res) => {
    try {
      const rel = String(req.query.path || '');
      const content = workspace.readFile(rel);
      res.json({ path: rel, content });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/workspace/projects/authorize', (req, res) => {
    try {
      const { folderPath, sandboxName } = parseWithSchema(
        workspaceAuthorizeSchema,
        req.body || {}
      );
      const active = sandboxName
        ? workspace.createSandboxProject(sandboxName)
        : workspace.authorizeProject(folderPath || '');
      res.json({
        activePath: active,
        projects: workspace.listProjects(),
        files: workspace.listFiles('', active),
        operations: workspace.listOperations(50),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/workspace/projects/remove', (req, res) => {
    const active = workspace.removeProject(String(req.body?.folderPath || ''));
    res.json({
      activePath: active,
      projects: workspace.listProjects(),
      files: active ? workspace.listFiles('', active) : [],
      operations: workspace.listOperations(50),
    });
  });

  router.post('/workspace/file/create', (req, res) => {
    try {
      const parsed = parseWithSchema(workspaceFileCreateSchema, req.body || {});
      const expectedDigest = hashPayload({
        path: parsed.path,
        content: parsed.content,
      });
      if (
        !verifyApprovalToken(
          parsed.approvalToken,
          'workspace_file_create',
          expectedDigest
        )
      ) {
        res.status(403).json({
          error: 'Aprobación de servidor inválida o expirada para crear archivo.',
        });
        return;
      }
      workspace.createFile(parsed.path, parsed.content, true);
      res.json({
        ok: true,
        files: workspace.listFiles(''),
        operations: workspace.listOperations(50),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/workspace/file/save', (req, res) => {
    try {
      const parsed = parseWithSchema(workspaceFileSaveSchema, req.body || {});
      const expectedDigest = hashPayload({
        path: parsed.path,
        content: parsed.content,
      });
      if (
        !verifyApprovalToken(
          parsed.approvalToken,
          'workspace_file_save',
          expectedDigest
        )
      ) {
        res.status(403).json({
          error: 'Aprobación de servidor inválida o expirada para guardar archivo.',
        });
        return;
      }
      const result = workspace.saveFile(parsed.path, parsed.content, true);
      res.json({
        ...result,
        files: workspace.listFiles(''),
        operations: workspace.listOperations(50),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.get('/backups', (_req, res) => {
    try {
      res.json({ backups: workspace.listBackups() });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/backups/restore', (req, res) => {
    try {
      const parsed = parseWithSchema(backupRestoreSchema, req.body || {});
      const expectedDigest = hashPayload({ backupId: parsed.backupId });
      if (
        !verifyApprovalToken(
          parsed.approvalToken,
          'backup_restore',
          expectedDigest
        )
      ) {
        res.status(403).json({
          error: 'Aprobación de servidor inválida o expirada para restaurar backup.',
        });
        return;
      }
      const result = workspace.restoreBackup(parsed.backupId, true);
      res.json({
        ...result,
        backups: workspace.listBackups(),
        files: workspace.listFiles(''),
        operations: workspace.listOperations(50),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return router;
}
