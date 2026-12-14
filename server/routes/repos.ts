import { Router } from 'express';
import { AgentTools } from '../agent.ts';
import { importGitHubRepository } from '../repos.ts';
import { hashPayload, verifyApprovalToken } from '../security.ts';
import type { StudioStore } from '../studioStore.ts';
import type { RepoSource } from '../types.ts';
import { parseWithSchema, repoImportSchema } from '../validation.ts';
import type { WorkspaceManager } from '../workspace.ts';

export function createReposRouter(
  studioStore: StudioStore,
  workspace: WorkspaceManager
): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const stored = studioStore.listRepos();
    const byPath = new Map(stored.map((r) => [r.localPath, r]));
    const projects = workspace.listProjects();
    const combined: RepoSource[] = [...stored];

    for (const proj of projects) {
      if (!byPath.has(proj.path)) {
        let count = 0;
        try {
          count = workspace.listFiles('', proj.path, 500).length;
        } catch {
          count = 0;
        }
        combined.push({
          id: `local-${Buffer.from(proj.path).toString('base64url').slice(0, 12)}`,
          name: proj.name,
          sourceType: 'local',
          localPath: proj.path,
          lastSyncedAt: new Date().toISOString(),
          fileCount: count,
          summary: 'Proyecto local en sandbox autorizado.',
        });
      }
    }

    res.json({
      repos: combined,
      activeProjectPath: workspace.getActivePath(),
    });
  });

  router.post('/import', async (req, res) => {
    try {
      const parsed = parseWithSchema(repoImportSchema, req.body || {});
      const valid = verifyApprovalToken(
        parsed.approvalToken,
        'repo_import',
        hashPayload({ url: parsed.url, branch: parsed.branch || '' })
      );
      if (!valid) {
        res.status(403).json({
          error: 'Aprobación de servidor inválida o expirada para importar repositorio.',
        });
        return;
      }
      const result = await importGitHubRepository(
        {
          url: parsed.url,
          branch: parsed.branch,
          name: parsed.name,
        },
        studioStore,
        workspace
      );
      res.json({
        ...result,
        projects: workspace.listProjects(),
        activeProject: workspace.getActivePath(),
        files: workspace.listFiles(''),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/activate', (req, res) => {
    try {
      const folderPath = String(req.body?.localPath || '').trim();
      const active = workspace.switchProject(folderPath);
      res.json({
        activeProject: active,
        projects: workspace.listProjects(),
        files: workspace.listFiles(''),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/diagnose', async (req, res) => {
    try {
      const targetPath = String(req.body?.localPath || workspace.getActivePath() || '').trim();
      const validated = workspace.validateProjectDir(targetPath);
      const tools = new AgentTools(validated);
      const report = await tools.analyzeCode(workspace);
      const files = workspace.listFiles('', validated, 300);
      res.json({
        localPath: validated,
        fileCount: files.length,
        report,
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.delete('/:id', (req, res) => {
    const ok = studioStore.deleteRepo(req.params.id);
    res.json({ ok });
  });

  return router;
}
