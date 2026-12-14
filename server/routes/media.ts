import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { generateMediaImage } from '../media.ts';
import type { ProviderRegistry } from '../providers.ts';
import { hashPayload, verifyApprovalToken } from '../security.ts';
import { MEDIA_ASSETS_DIR, type StudioStore } from '../studioStore.ts';
import {
  mediaGenerateSchema,
  mediaSaveToProjectSchema,
  parseWithSchema,
} from '../validation.ts';
import type { WorkspaceManager } from '../workspace.ts';
import { applyClientProviderConfig } from './providers.ts';

export function createMediaRouter(
  studioStore: StudioStore,
  providers: ProviderRegistry,
  workspace: WorkspaceManager
): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({ assets: studioStore.listMediaAssets() });
  });

  router.get('/file/:id', (req, res) => {
    const asset = studioStore.getMediaAsset(req.params.id);
    if (!asset) {
      res.status(404).json({ error: 'Imagen no encontrada.' });
      return;
    }
    const target = path.join(MEDIA_ASSETS_DIR, path.basename(asset.filename));
    if (!fs.existsSync(target)) {
      res.status(404).json({ error: 'Archivo multimedia no encontrado en disco.' });
      return;
    }
    res.setHeader('Content-Type', asset.mimeType || 'image/png');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(target);
  });

  router.post('/generate', async (req, res) => {
    try {
      const parsed = parseWithSchema(mediaGenerateSchema, req.body || {});
      if (parsed.providerConfig) {
        applyClientProviderConfig(providers, parsed.providerConfig);
      }
      const result = await generateMediaImage(
        {
          prompt: parsed.prompt,
          providerName: parsed.providerName,
          modelId: parsed.modelId,
          aspectRatio: parsed.aspectRatio,
          width: parsed.width,
          height: parsed.height,
          seed: parsed.seed,
          referenceAssetId: parsed.referenceAssetId,
          allowPaid: parsed.allowPaid,
          projectPath: parsed.projectPath || workspace.getActivePath() || undefined,
        },
        providers,
        studioStore
      );
      res.json({
        ...result,
        assets: studioStore.listMediaAssets(),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/save-to-project', (req, res) => {
    try {
      const parsed = parseWithSchema(mediaSaveToProjectSchema, req.body || {});
      const validToken = verifyApprovalToken(
        parsed.approvalToken,
        'media_save_to_project',
        hashPayload({
          assetId: parsed.assetId,
          relativePath: parsed.relativePath,
        })
      );
      if (!validToken) {
        res.status(403).json({
          error:
            'Aprobación de servidor inválida o expirada para guardar imagen en el proyecto.',
        });
        return;
      }

      const asset = studioStore.getMediaAsset(parsed.assetId);
      if (!asset) {
        res.status(404).json({ error: 'Imagen no encontrada.' });
        return;
      }
      const srcFile = path.join(MEDIA_ASSETS_DIR, path.basename(asset.filename));
      if (!fs.existsSync(srcFile)) {
        res.status(404).json({ error: 'Archivo fuente de imagen no encontrado.' });
        return;
      }

      const root = workspace.activeRoot();
      const target = workspace.safePath(parsed.relativePath, root, false);
      if (fs.existsSync(target)) {
        workspace.createBackupRecord(parsed.relativePath, target, root);
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const tmp = `${target}.minato-media-tmp`;
      fs.copyFileSync(srcFile, tmp);
      fs.renameSync(tmp, target);

      workspace.recordOperation(
        'save_media',
        parsed.relativePath,
        `Imagen ${asset.id} guardada en proyecto`,
        'ok',
        root
      );
      const updatedAsset = studioStore.updateMediaAsset(asset.id, {
        projectPath: root,
        savedToWorkspacePath: parsed.relativePath,
      });

      res.json({
        ok: true,
        savedPath: parsed.relativePath,
        asset: updatedAsset,
        files: workspace.listFiles(''),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.delete('/:id', (req, res) => {
    const ok = studioStore.deleteMediaAsset(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Imagen no encontrada.' });
      return;
    }
    res.json({ ok: true, assets: studioStore.listMediaAssets() });
  });

  return router;
}
