import { Router } from 'express';
import type { GlobalOrchestrator } from '../orchestrator.ts';
import type { ProviderRegistry } from '../providers.ts';
import type { StudioStore } from '../studioStore.ts';
import {
  agentProfileUpsertSchema,
  globalChatCancelSchema,
  globalChatLiveNoteSchema,
  globalChatRunSchema,
  globalSessionUpsertSchema,
  parseWithSchema,
} from '../validation.ts';
import { applyClientProviderConfig } from './providers.ts';

export function createGlobalChatRouter(
  studioStore: StudioStore,
  providers: ProviderRegistry,
  orchestrator: GlobalOrchestrator
): Router {
  const router = Router();

  // --- Agents CRUD ---
  router.get('/agents', (_req, res) => {
    res.json({ agents: studioStore.listAgents() });
  });

  router.post('/agents', (req, res) => {
    try {
      const parsed = parseWithSchema(agentProfileUpsertSchema, req.body || {});
      const agent = studioStore.upsertAgent(parsed);
      res.json({ agent, agents: studioStore.listAgents() });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.delete('/agents/:id', (req, res) => {
    const ok = studioStore.deleteAgent(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Agente no encontrado.' });
      return;
    }
    res.json({ ok: true, agents: studioStore.listAgents() });
  });

  // --- Global Sessions CRUD ---
  router.get('/global-sessions', (_req, res) => {
    res.json({ sessions: studioStore.listGlobalSessions() });
  });

  router.post('/global-sessions', (req, res) => {
    try {
      const parsed = parseWithSchema(globalSessionUpsertSchema, req.body || {});
      const session = studioStore.upsertGlobalSession(parsed);
      res.json({ session, sessions: studioStore.listGlobalSessions() });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.delete('/global-sessions/:id', (req, res) => {
    const ok = studioStore.deleteGlobalSession(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Sesión global no encontrada.' });
      return;
    }
    res.json({ ok: true, sessions: studioStore.listGlobalSessions() });
  });

  // --- Global Chat Live Execution ---
  router.post('/global-chat/stream', async (req, res) => {
    let parsed: ReturnType<
      typeof parseWithSchema<
        typeof globalChatRunSchema extends import('zod').ZodType<infer T> ? T : never
      >
    >;
    try {
      parsed = parseWithSchema(globalChatRunSchema, req.body || {});
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    if (Array.isArray(parsed.providerConfigs)) {
      try {
        for (const pCfg of parsed.providerConfigs) {
          applyClientProviderConfig(providers, pCfg);
        }
      } catch (err: unknown) {
        res.status(400).json({
          error: err instanceof Error ? err.message : String(err),
        });
        return;
      }
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const abortController = new AbortController();
    const cancelStream = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    req.on('close', cancelStream);
    req.on('aborted', cancelStream);
    res.on('close', cancelStream);

    const sendEvent = (payload: unknown) => {
      if (res.writableEnded || abortController.signal.aborted) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      for await (const ev of orchestrator.runStream(
        {
          sessionId: parsed.sessionId,
          instruction: parsed.instruction,
          agentIds: parsed.agentIds,
          mode: parsed.mode,
          coordinationMode: parsed.coordinationMode,
          allowWorkspaceWrite: parsed.allowWorkspaceWrite,
          autoSelectAgents: parsed.autoSelectAgents,
          manualOverrides: parsed.manualOverrides,
          maxRounds: parsed.maxRounds,
          orchestratorProvider: parsed.orchestratorProvider,
          orchestratorModel: parsed.orchestratorModel,
          allowPaid: parsed.allowPaid,
          attachmentIds: parsed.attachmentIds,
          documentIds: parsed.documentIds,
          projectPath: parsed.projectPath,
          memoryScopes: parsed.memoryScopes,
        },
        abortController.signal
      )) {
        sendEvent(ev);
      }
    } catch (err: unknown) {
      if (!abortController.signal.aborted) {
        sendEvent({
          event: 'error',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  router.post('/global-chat/routing-preview', (req, res) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      if (Array.isArray(body.providerConfigs)) {
        for (const pCfg of body.providerConfigs) {
          applyClientProviderConfig(providers, pCfg);
        }
      }
      const parsed = parseWithSchema(globalChatRunSchema, {
        ...body,
        instruction:
          typeof body.instruction === 'string' && body.instruction.trim()
            ? body.instruction
            : 'Previsualización de asignación multiagente',
      });
      const allAgents = studioStore.listAgents();
      const selectedAgents = parsed.agentIds
        .map((id) => allAgents.find((a) => a.id === id))
        .filter((a): a is NonNullable<typeof a> => Boolean(a));
      const routerInstance = orchestrator.getSmartRouter();
      const complexity = routerInstance.analyzeRequestComplexity(parsed.instruction);
      const freeModeOnly = studioStore.getSettings().freeModeOnly;
      const assignments = routerInstance.assignModelsForRun({
        agents: selectedAgents,
        instruction: parsed.instruction,
        coordinationMode: parsed.coordinationMode,
        estimatedContextChars: parsed.instruction.length,
        freeModeOnly,
        allowPaid: Boolean(parsed.allowPaid),
        fallbackProvider:
          parsed.orchestratorProvider ||
          providers.availableProviders()[0] ||
          'Pollinations',
        manualOverrides: parsed.manualOverrides,
      });
      res.json({ complexity, assignments });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/global-chat/cancel', (req, res) => {
    try {
      const parsed = parseWithSchema(globalChatCancelSchema, req.body || {});
      const cancelled = orchestrator.cancelRun(parsed.runId, parsed.agentId);
      res.json({ ok: cancelled });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/global-chat/live-note', (req, res) => {
    try {
      const parsed = parseWithSchema(globalChatLiveNoteSchema, req.body || {});
      const note = orchestrator.addLiveNote(parsed.runId, parsed.content);
      if (!note) {
        res.status(404).json({
          error: 'No hay una ejecución activa con ese identificador.',
        });
        return;
      }
      res.json({ ok: true, note });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return router;
}
