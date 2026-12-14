import { Router } from 'express';
import multer from 'multer';
import type { ConversationStore } from '../conversations.ts';
import {
  formatAttachmentsForPrompt,
  getFormatRegistrySnapshot,
  type UploadAnalyzerStore,
  VALIDATION_RULES,
} from '../fileAnalyzer.ts';
import {
  isQuotaOrKeyError,
  type ProviderRegistry,
} from '../providers.ts';
import type { StudioStore } from '../studioStore.ts';
import type { ChatMessageInput } from '../types.ts';
import { chatStreamSchema, parseWithSchema } from '../validation.ts';
import type { WorkspaceManager } from '../workspace.ts';
import { applyClientProviderConfig } from './providers.ts';

function resolveAtMentions(
  workspace: WorkspaceManager,
  text: string
): Array<{ path: string; content: string }> {
  const active = workspace.getActivePath();
  if (!active) return [];
  const refs: Array<{ path: string; content: string }> = [];
  const seen = new Set<string>();
  const regex = /@([A-Za-z0-9_./\\-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const rel = match[1].trim();
    if (!rel || seen.has(rel)) continue;
    seen.add(rel);
    try {
      let content = workspace.readFile(rel, active);
      if (content.length > 40_000) {
        content = content.slice(0, 40_000) + '\n... [truncado]';
      }
      refs.push({ path: rel, content });
    } catch {
      continue;
    }
  }
  return refs;
}

export function createChatAndFilesRouter(
  conversations: ConversationStore,
  providers: ProviderRegistry,
  workspace: WorkspaceManager,
  uploadStore: UploadAnalyzerStore,
  studioStore?: StudioStore
): Router {
  const router = Router();

  const uploadMiddleware = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: VALIDATION_RULES.maxFileSizeBytes,
      files: VALIDATION_RULES.maxFilesPerUpload,
    },
  });

  router.get('/conversations', (_req, res) => {
    res.json({ conversations: conversations.listConversations() });
  });

  router.post('/conversations', (req, res) => {
    try {
      const conv = conversations.createConversation(req.body?.title);
      res.json({ conversation: conv });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.patch('/conversations/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      conversations.renameConversation(id, req.body?.title);
      res.json({ conversation: conversations.getConversation(id) });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.delete('/conversations/:id', (req, res) => {
    try {
      const id = Number(req.params.id);
      const nextId = conversations.deleteConversation(id);
      res.json({
        nextId,
        conversations: conversations.listConversations(),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.get('/conversations/:id/messages', (req, res) => {
    const id = Number(req.params.id);
    const conv = conversations.getConversation(id);
    if (!conv) {
      res.status(404).json({ error: 'Conversación no encontrada.' });
      return;
    }
    res.json({
      conversation: conv,
      messages: conversations.getMessages(id),
    });
  });

  router.get('/formats', (_req, res) => {
    res.json(getFormatRegistrySnapshot());
  });

  router.post('/files/analyze', (req, res) => {
    uploadMiddleware.array('files', VALIDATION_RULES.maxFilesPerUpload)(
      req,
      res,
      async (uploadErr: unknown) => {
        if (uploadErr) {
          const msg =
            uploadErr instanceof Error ? uploadErr.message : String(uploadErr);
          res.status(400).json({ error: `Error al subir archivo(s): ${msg}` });
          return;
        }
        const files = (req.files as Express.Multer.File[]) || [];
        if (files.length === 0) {
          res.status(400).json({ error: 'No se recibieron archivos.' });
          return;
        }
        try {
          const analyzed = await Promise.all(
            files.map((f) =>
              uploadStore.analyzeFile(f.originalname, f.mimetype, f.buffer)
            )
          );
          if (studioStore) {
            const activeProject = workspace.getActivePath() || undefined;
            for (const rec of analyzed) {
              studioStore.saveDocument({
                ...uploadStore.toPublicSummary(rec),
                createdAt: new Date(rec.createdAt).toISOString(),
                projectPath: activeProject,
                extractedText: rec.extractedText,
                truncated: rec.truncated,
              });
            }
          }
          res.json({
            files: analyzed.map((rec) => uploadStore.toPublicSummary(rec)),
          });
        } catch (err: unknown) {
          res.status(400).json({
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    );
  });

  router.get('/files/:id', (req, res) => {
    const rec = uploadStore.get(req.params.id);
    if (!rec) {
      res
        .status(404)
        .json({ error: 'Archivo analizado no encontrado o expirado.' });
      return;
    }
    res.json({
      file: uploadStore.toPublicSummary(rec),
      extractedText: rec.extractedText,
      truncated: rec.truncated,
    });
  });

  router.post('/chat/stream', async (req, res) => {
    let parsed: ReturnType<typeof parseWithSchema<typeof chatStreamSchema extends import('zod').ZodType<infer T> ? T : never>>;
    try {
      parsed = parseWithSchema(chatStreamSchema, req.body || {});
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    const clientManaged = Boolean(parsed.clientManaged);
    const rawConvId = Number(parsed.conversationId);
    const rawText = String(parsed.message || '').trim();
    const preferred = parsed.provider ? parsed.provider.trim() : undefined;
    const attachmentIds = (parsed.attachmentIds || [])
      .map(String)
      .filter(Boolean);

    try {
      applyClientProviderConfig(providers, parsed.providerConfig);
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    const uploadedRecords = uploadStore.getMany(attachmentIds);
    const documentIds = (parsed.documentIds || []).map(String).filter(Boolean);
    const storedDocs = studioStore ? studioStore.getDocumentsByIds(documentIds) : [];
    const text =
      rawText ||
      (uploadedRecords.length > 0 || storedDocs.length > 0
        ? 'Reconoce, valida y analiza el contenido de los archivos y documentos adjuntos.'
        : '');

    if (!text) {
      res.status(400).json({ error: 'El mensaje está vacío.' });
      return;
    }

    let convId = rawConvId;
    if (!clientManaged) {
      const existing = Number.isFinite(convId)
        ? conversations.getConversation(convId)
        : null;
      if (!existing) {
        const fallbackConv = conversations.createConversation();
        convId = fallbackConv.id;
      }
    }

    const available = providers.availableProviders();
    if (available.length === 0) {
      res.status(400).json({
        error:
          'No hay proveedores disponibles. Configura una API Key y activa al menos un proveedor.',
      });
      return;
    }
    if (preferred && !available.includes(preferred)) {
      const cfg = providers.get(preferred);
      const reason = !cfg
        ? `El proveedor seleccionado "${preferred}" no está registrado en el servidor.`
        : !cfg.enabled
          ? `El proveedor "${preferred}" está desactivado.`
          : `El proveedor "${preferred}" no tiene una API Key activa o le falta el modelo.`;
      res.status(400).json({ error: reason });
      return;
    }

    const rawHistory = Array.isArray(parsed.history) ? parsed.history : [];
    const clientHistory: Array<{ role: 'user' | 'assistant'; content: string }> =
      rawHistory
        .slice(-30)
        .filter(
          (m: unknown): m is { role: 'user' | 'assistant'; content: string } =>
            Boolean(
              m &&
                typeof m === 'object' &&
                ((m as { role?: unknown }).role === 'user' ||
                  (m as { role?: unknown }).role === 'assistant') &&
                typeof (m as { content?: unknown }).content === 'string'
            )
        )
        .map((m: { role: 'user' | 'assistant'; content: string }) => ({
          role: m.role,
          content: m.content.slice(0, 40_000),
        }));

    const serverContext = !clientManaged
      ? conversations.getContextMessages(convId, 30)
      : [];

    let previousContext =
      clientManaged || clientHistory.length > serverContext.length
        ? clientHistory
        : serverContext;

    if (previousContext.length > 0) {
      const lastTurn = previousContext[previousContext.length - 1];
      if (
        lastTurn.role === 'user' &&
        lastTurn.content.trim() === text.trim()
      ) {
        previousContext = previousContext.slice(0, -1);
      }
    }

    const attachedFiles = resolveAtMentions(workspace, text);
    const attachmentSummaries = uploadedRecords.map((r) =>
      uploadStore.toPublicSummary(r)
    );
    const { contextText: uploadsContext, images: uploadImages } =
      formatAttachmentsForPrompt(uploadedRecords);

    const chosenName = preferred || available[0];
    const chosenModel =
      parsed.modelOverride?.trim() || providers.get(chosenName)?.model || '';

    if (!clientManaged) {
      const currentMsgs = conversations.getMessages(convId);
      const lastStored = currentMsgs[currentMsgs.length - 1];
      const isDuplicateUserTurn =
        lastStored &&
        lastStored.role === 'user' &&
        lastStored.content.trim() === text.trim();
      if (!isDuplicateUserTurn) {
        conversations.addMessage(
          convId,
          'user',
          text,
          chosenName,
          chosenModel,
          attachmentSummaries
        );
      }
    }

    const promptSections = [text];
    if (attachedFiles.length > 0) {
      const sections = attachedFiles.map(
        (f) => `--- ARCHIVO ADJUNTO DEL WORKSPACE: ${f.path} ---\n${f.content}`
      );
      promptSections.push(
        `ARCHIVOS DE CONTEXTO DEL PROYECTO:\n${sections.join('\n\n')}`
      );
    }
    if (uploadsContext) {
      promptSections.push(
        `ARCHIVOS SUBIDOS Y VALIDADOS POR MINATO STUDIO:\n${uploadsContext}`
      );
    }
    if (storedDocs.length > 0) {
      const docSections = storedDocs.map(
        (d) =>
          `--- DOCUMENTO DE BIBLIOTECA: ${d.filename} (${d.formatName}) ---\n${d.extractedText.slice(0, 20_000)}`
      );
      promptSections.push(
        `DOCUMENTOS DE REFERENCIA ADJUNTOS:\n${docSections.join('\n\n')}`
      );
    }

    const memoryProjectPath =
      parsed.memoryProjectPath?.trim() || workspace.getActivePath() || '';
    const memoryContext = studioStore
      ? studioStore.buildScopedMemoryContext({
          scopes: parsed.memoryProjectPath ? ['global', 'project'] : ['global'],
          projectPath: memoryProjectPath,
          conversationId: Number.isFinite(convId) ? String(convId) : undefined,
        })
      : '';

    const systemParts = [
      'Eres MINATO AI STUDIO, un asistente experto en programación, Linux, análisis universal de archivos y arquitectura de software. ' +
        'REGLA DE CONTINUIDAD ENTRE PROVEEDORES: Todo el historial de mensajes previos (incluidas respuestas anteriores del asistente y archivos adjuntos) pertenece a esta misma conversación activa contigo. Si el usuario cambió de proveedor o modelo entre mensajes, debes continuar exactamente en el mismo punto y tema donde quedó la conversación usando el contexto previo, sin pedirle que repita qué están haciendo ni mencionar cambios internos de proveedor salvo que te lo pregunte. ' +
        'Cuando el usuario adjunte archivos analizados por el sistema, interpreta el formato detectado, el estado de validación, los metadatos y el contenido extraído con precisión. Si un archivo es binario sin capa de texto, corrupto o cifrado, explica claramente qué se pudo leer y sus limitaciones sin inventar contenido.',
    ];
    if (parsed.systemInstruction?.trim()) {
      systemParts.push(
        `INSTRUCCIONES PERSONALIZADAS DEL USUARIO PARA ESTA CONVERSACIÓN:\n${parsed.systemInstruction.trim()}`
      );
    }
    if (memoryContext) {
      systemParts.push(`MEMORIA COMPARTIDA RELEVANTE:\n${memoryContext}`);
    }

    const messages: ChatMessageInput[] = [
      {
        role: 'system',
        content: systemParts.join('\n\n'),
      },
      ...previousContext,
      {
        role: 'user',
        content: promptSections.join('\n\n'),
        ...(uploadImages.length > 0 ? { images: uploadImages } : {}),
      },
    ];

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

    const freeModeOnly = studioStore?.getSettings().freeModeOnly ?? true;

    try {
      for await (const ev of providers.askStream(
        messages,
        preferred,
        abortController.signal,
        {
          modelOverride: parsed.modelOverride,
          freeModeOnly,
          allowPaid: parsed.allowPaid,
        }
      )) {
        if (abortController.signal.aborted) break;
        if (ev.event === 'done') {
          if (clientManaged) {
            sendEvent({
              ...ev,
              attachmentSummaries,
            });
          } else {
            const stored = conversations.addMessage(
              convId,
              'assistant',
              ev.response,
              ev.provider,
              ev.model
            );
            sendEvent({
              ...ev,
              message: stored,
              conversation: conversations.getConversation(convId),
            });
          }
        } else {
          sendEvent(ev);
        }
      }
    } catch (err: unknown) {
      if (!abortController.signal.aborted) {
        const msg = err instanceof Error ? err.message : String(err);
        sendEvent({
          event: 'error',
          error: msg,
          keyError: isQuotaOrKeyError(msg),
          provider: chosenName,
        });
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  return router;
}
