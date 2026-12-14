import { Router } from 'express';
import type { GlobalOrchestrator } from '../orchestrator.ts';
import type { ProviderRegistry } from '../providers.ts';
import {
  listProviderAdapters,
  type ProviderScorecardSummary,
} from '../providers/adapters.ts';
import type { StudioStore } from '../studioStore.ts';
import type { MemoryScope, MemoryTier } from '../types.ts';
import {
  memoryCreateSchema,
  memoryUpdateSchema,
  parseWithSchema,
  studioSettingsUpdateSchema,
} from '../validation.ts';

export function createStudioRouter(
  studioStore: StudioStore,
  orchestrator: GlobalOrchestrator,
  providers?: ProviderRegistry
): Router {
  const router = Router();

  // --- Studio Settings ---
  router.get('/settings', (_req, res) => {
    res.json({ settings: studioStore.getSettings() });
  });

  router.patch('/settings', (req, res) => {
    try {
      const parsed = parseWithSchema(studioSettingsUpdateSchema, req.body || {});
      const settings = studioStore.updateSettings(parsed);
      res.json({ settings });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // --- Documents Library ---
  router.get('/documents', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json({ documents: studioStore.listDocuments(q) });
  });

  router.delete('/documents/:id', (req, res) => {
    const ok = studioStore.deleteDocument(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Documento no encontrado.' });
      return;
    }
    res.json({ ok: true, documents: studioStore.listDocuments() });
  });

  // --- Scoped Memory ---
  router.get('/memory', (req, res) => {
    const scope =
      typeof req.query.scope === 'string' && req.query.scope
        ? (req.query.scope as MemoryScope)
        : undefined;
    const tier =
      typeof req.query.tier === 'string' && req.query.tier
        ? (req.query.tier as MemoryTier)
        : undefined;
    const scopeId =
      typeof req.query.scopeId === 'string' ? req.query.scopeId : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    res.json({ items: studioStore.listMemory({ scope, scopeId, tier, q }) });
  });

  router.get('/memory/search', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const scope =
      typeof req.query.scope === 'string' && req.query.scope
        ? (req.query.scope as MemoryScope)
        : undefined;
    const tier =
      typeof req.query.tier === 'string' && req.query.tier
        ? (req.query.tier as MemoryTier)
        : undefined;
    const scopeId =
      typeof req.query.scopeId === 'string' ? req.query.scopeId : undefined;
    const results = studioStore.searchMemory(q, { scope, scopeId, tier, limit: 25 });
    res.json({ results });
  });

  router.post('/memory', (req, res) => {
    try {
      const parsed = parseWithSchema(memoryCreateSchema, req.body || {});
      const item = studioStore.addMemory({
        scope: parsed.scope,
        scopeId: parsed.scopeId || (parsed.scope === 'global' ? 'global' : ''),
        tier: parsed.tier,
        title: parsed.title,
        content: parsed.content,
        tags: parsed.tags,
        sourceAgentId: parsed.sourceAgentId,
        pinned: parsed.pinned,
      });
      res.json({ item });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.patch('/memory/:id', (req, res) => {
    try {
      const parsed = parseWithSchema(memoryUpdateSchema, req.body || {});
      const item = studioStore.updateMemory(req.params.id, parsed);
      if (!item) {
        res.status(404).json({ error: 'Elemento de memoria no encontrado.' });
        return;
      }
      res.json({ item });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.delete('/memory/:id', (req, res) => {
    const ok = studioStore.deleteMemory(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Elemento de memoria no encontrado.' });
      return;
    }
    res.json({ ok: true });
  });

  // --- Tasks Center ---
  router.get('/tasks', (_req, res) => {
    res.json({ tasks: studioStore.listTasks(100) });
  });

  router.post('/tasks/:id/cancel', (req, res) => {
    const task = studioStore.getTask(req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Tarea no encontrada.' });
      return;
    }
    const runId = typeof task.meta?.runId === 'string' ? task.meta.runId : '';
    if (runId) {
      orchestrator.cancelRun(runId);
    }
    const updated = studioStore.upsertTask({
      ...task,
      status: 'cancelled',
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - Date.parse(task.startedAt),
      error: 'Cancelada desde el Centro de Tareas.',
    });
    res.json({ task: updated });
  });

  // --- AI Consumption, Quotas & Operational Telemetry ---
  router.get('/studio/usage', (_req, res) => {
    const publicProviders = providers ? providers.listPublic() : [];
    const summary = orchestrator.getUsageTracker().getSummarySnapshot(publicProviders);
    res.json(summary);
  });

  router.get('/studio/operational-stats', (_req, res) => {
    res.json({
      stats: orchestrator.getUsageTracker().getOperationalStats(),
    });
  });

  router.post('/studio/favorites', (req, res) => {
    const modelKey = typeof req.body?.modelKey === 'string' ? req.body.modelKey.trim() : '';
    if (!modelKey) {
      res.status(400).json({ error: 'modelKey es obligatorio.' });
      return;
    }
    const settings = studioStore.toggleFavoriteModel(modelKey);
    res.json({ favoriteModels: settings.favoriteModels || [], settings });
  });

  router.get('/studio/scorecards', (_req, res) => {
    const publicProviders = providers ? providers.listPublic() : [];
    const summary = orchestrator.getUsageTracker().getSummarySnapshot(publicProviders);
    const byProv = new Map(summary.byProvider.map((p) => [p.providerName, p]));
    const scorecards: ProviderScorecardSummary[] = publicProviders.map((p) => {
      const stat = byProv.get(p.name);
      const requests = stat?.requests || 0;
      const errors = stat?.errors || 0;
      const availabilityPct =
        requests > 0 ? Number((((requests - errors) / requests) * 100).toFixed(1)) : 100;
      const avgLatencyMs = stat?.avgLatencyMs || 0;
      const latencyPenalty = avgLatencyMs > 0 ? Math.min(25, avgLatencyMs / 250) : 0;
      const score = Number(Math.max(0, availabilityPct - latencyPenalty).toFixed(1));
      return {
        providerName: p.name,
        tier: p.accessTier || 'free',
        capabilities: p.capabilities || [],
        availabilityPct,
        avgLatencyMs,
        requests,
        errors,
        score,
      };
    });
    res.json({
      scorecards: scorecards.sort((a, b) => b.score - a.score || b.requests - a.requests),
      adapters: listProviderAdapters(),
    });
  });

  return router;
}
