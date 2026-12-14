import { Router } from 'express';
import { normalizeProviderOrigin } from '../netGuard.ts';
import { PROVIDER_PRESETS, type ProviderRegistry } from '../providers.ts';
import type { StudioStore } from '../studioStore.ts';
import type { ProviderType } from '../types.ts';
import {
  parseWithSchema,
  providerModelsSchema,
  providerRotateKeySchema,
  providerSyncSchema,
  providerTestSchema,
  providerUpsertSchema,
} from '../validation.ts';

export function applyClientProviderConfig(
  providers: ProviderRegistry,
  raw: unknown
): void {
  if (!raw || typeof raw !== 'object') return;
  const item = raw as Record<string, unknown>;
  const name = String(item.name || '').trim();
  const url = String(item.url || '').trim();
  const model = String(item.model || '').trim();
  if (!name || !url || !model) return;
  const existing = providers.get(name);
  let domainChanged = false;
  if (existing) {
    try {
      domainChanged =
        normalizeProviderOrigin(url) !== normalizeProviderOrigin(existing.url);
    } catch {
      domainChanged = true;
    }
  }
  const suppliedKey = typeof item.key === 'string' ? item.key : '';
  providers.upsert(name, {
    oldName: name,
    type: (typeof item.type === 'string' ? item.type : 'auto') as ProviderType,
    url,
    model,
    key: suppliedKey,
    backupKeys:
      domainChanged && !suppliedKey
        ? []
        : Array.isArray(item.backupKeys)
          ? item.backupKeys
          : undefined,
    keepExistingKey: !domainChanged && (!suppliedKey || typeof item.key !== 'string'),
    enabled: item.enabled !== false,
    priority: Number(item.priority || 100),
  });
}

export function createProvidersRouter(
  providers: ProviderRegistry,
  studioStore?: StudioStore
): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({
      providers: providers.listPublic(),
      available: providers.availableProviders(),
      presets: PROVIDER_PRESETS,
    });
  });

  router.get('/catalog', (req, res) => {
    const queryFree = req.query.freeOnly;
    const freeModeOnly =
      queryFree === 'false'
        ? false
        : queryFree === 'true'
          ? true
          : (studioStore?.getSettings().freeModeOnly ?? true);
    res.json({
      models: providers.listModelCatalog(freeModeOnly),
      freeModeOnly,
    });
  });

  router.post('/discover', async (req, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'Indica el nombre del proveedor.' });
        return;
      }
      const models = await providers.discoverModelsForProvider(name);
      const freeModeOnly = studioStore?.getSettings().freeModeOnly ?? true;
      res.json({
        provider: name,
        models,
        catalog: providers.listModelCatalog(freeModeOnly),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/', (req, res) => {
    try {
      const parsed = parseWithSchema(providerUpsertSchema, req.body || {});
      providers.upsert(parsed.name, {
        oldName: parsed.oldName,
        type: parsed.type,
        url: parsed.url,
        model: parsed.model,
        key: parsed.key,
        backupKeys: parsed.backupKeys?.map((b, i) => ({
          label: b.label || `Respaldo ${i + 1}`,
          key: b.key,
          exhausted: Boolean(b.exhausted),
        })),
        keepExistingKey: Boolean(parsed.keepExistingKey),
        enabled: parsed.enabled !== false,
        priority: Number(parsed.priority || 100),
      });
      res.json({
        providers: providers.listPublic(),
        available: providers.availableProviders(),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/sync', (req, res) => {
    try {
      const parsed = parseWithSchema(providerSyncSchema, req.body || {});
      for (const item of parsed.providers) {
        applyClientProviderConfig(providers, item);
      }
      res.json({
        providers: providers.listPublic(),
        available: providers.availableProviders(),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/rotate-key', (req, res) => {
    try {
      const parsed = parseWithSchema(providerRotateKeySchema, req.body || {});
      const rotated = providers.rotateKey(parsed.name, {
        newKey: parsed.newKey,
        backupIndex: parsed.backupIndex,
        label: parsed.label,
        archiveOldKey: parsed.archiveOldKey !== false,
        markOldExhausted: Boolean(parsed.markOldExhausted),
        reactivateBackupIndex: parsed.reactivateBackupIndex,
        deleteBackupIndex: parsed.deleteBackupIndex,
      });
      res.json({
        ok: true,
        rotated,
        providers: providers.listPublic(),
        available: providers.availableProviders(),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.delete('/:name', (req, res) => {
    const ok = providers.delete(req.params.name);
    if (!ok) {
      res.status(404).json({ error: 'Proveedor no encontrado.' });
      return;
    }
    res.json({
      providers: providers.listPublic(),
      available: providers.availableProviders(),
    });
  });

  router.post('/test', async (req, res) => {
    try {
      const parsed = parseWithSchema(providerTestSchema, req.body || {});
      const { response, resolvedModel } = await providers.testConnection(
        parsed.name || 'custom',
        {
          type: parsed.type,
          url: parsed.url,
          model: parsed.model,
          key: parsed.key,
          useStoredKey: Boolean(parsed.useStoredKey),
        }
      );
      const fallbackNote =
        resolvedModel && resolvedModel !== parsed.model
          ? ` (respaldo automático: "${parsed.model}" no estaba disponible y se usó "${resolvedModel}")`
          : '';
      res.json({
        ok: true,
        resolvedModel,
        message: `Conexión correcta${fallbackNote}.\nRespuesta: ${response}`,
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/models', async (req, res) => {
    try {
      const parsed = parseWithSchema(providerModelsSchema, req.body || {});
      const models = await providers.listAvailableModels(
        parsed.name || 'custom',
        {
          type: parsed.type,
          url: parsed.url,
          key: parsed.key,
          useStoredKey: Boolean(parsed.useStoredKey),
        }
      );
      res.json({ models });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return router;
}
