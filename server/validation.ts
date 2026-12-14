import { z } from 'zod';

const providerTypeSchema = z.enum([
  'auto',
  'openai_compatible',
  'gemini',
  'anthropic',
  'ollama',
]);

const backupKeyEntrySchema = z.object({
  label: z.string().max(60).optional(),
  key: z.string().max(500),
  exhausted: z.boolean().optional(),
});

export const providerUpsertSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es obligatorio.').max(80),
  oldName: z.string().trim().max(80).optional(),
  type: providerTypeSchema.default('auto'),
  url: z.string().trim().min(1, 'El endpoint es obligatorio.').max(500),
  model: z.string().trim().min(1, 'El modelo es obligatorio.').max(160),
  key: z.string().max(500).optional(),
  backupKeys: z.array(backupKeyEntrySchema).max(10).optional(),
  keepExistingKey: z.boolean().optional(),
  enabled: z.boolean().optional(),
  priority: z.coerce.number().min(1).max(999).optional(),
});

export const providerSyncSchema = z.object({
  providers: z.array(z.record(z.string(), z.unknown())).max(50),
});

export const providerRotateKeySchema = z.object({
  name: z.string().trim().min(1).max(80),
  newKey: z.string().max(500).optional(),
  backupIndex: z.number().int().min(0).max(20).optional(),
  label: z.string().max(60).optional(),
  archiveOldKey: z.boolean().optional(),
  markOldExhausted: z.boolean().optional(),
  reactivateBackupIndex: z.number().int().min(0).max(20).optional(),
  deleteBackupIndex: z.number().int().min(0).max(20).optional(),
});

export const providerTestSchema = z.object({
  name: z.string().trim().max(80).optional(),
  type: providerTypeSchema.default('auto'),
  url: z.string().trim().min(1, 'Completa el endpoint.').max(500),
  model: z.string().trim().min(1, 'Completa el modelo.').max(160),
  key: z.string().max(500).optional(),
  useStoredKey: z.boolean().optional(),
});

export const providerModelsSchema = z.object({
  name: z.string().trim().max(80).optional(),
  type: providerTypeSchema.default('auto'),
  url: z.string().trim().min(1, 'Completa el endpoint.').max(500),
  key: z.string().max(500).optional(),
  useStoredKey: z.boolean().optional(),
});

export const chatStreamSchema = z.object({
  clientManaged: z.boolean().optional(),
  conversationId: z.union([z.string(), z.number()]).optional(),
  message: z.string().max(200_000).optional(),
  provider: z.string().trim().max(80).optional(),
  modelOverride: z.string().trim().max(160).optional(),
  systemInstruction: z.string().max(20_000).optional(),
  allowPaid: z.boolean().optional(),
  providerConfig: z.record(z.string(), z.unknown()).optional(),
  attachmentIds: z.array(z.string().max(100)).max(20).optional(),
  documentIds: z.array(z.string().max(100)).max(20).optional(),
  memoryProjectPath: z.string().max(500).optional(),
  history: z.array(z.unknown()).max(100).optional(),
});

export const workspaceAuthorizeSchema = z.object({
  folderPath: z.string().max(500).optional(),
  sandboxName: z.string().max(120).optional(),
});

export const workspaceFileCreateSchema = z.object({
  path: z.string().trim().min(1).max(500),
  content: z.string().max(2_000_000).default(''),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const workspaceFileSaveSchema = z.object({
  path: z.string().trim().min(1).max(500),
  content: z.string().max(2_000_000),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const backupRestoreSchema = z.object({
  backupId: z.string().trim().min(1).max(600),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const workspaceFolderCreateSchema = z.object({
  path: z.string().trim().min(1).max(500),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const workspaceRenameSchema = z.object({
  oldPath: z.string().trim().min(1).max(500),
  newPath: z.string().trim().min(1).max(500),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const workspaceDeleteSchema = z.object({
  path: z.string().trim().min(1).max(500),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const liveStudioExecSchema = z.object({
  action: z.enum(['build', 'tests', 'diagnostics', 'typecheck', 'lint']),
  target: z.string().max(300).optional(),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const approvalConfirmSchema = z.object({
  scope: z.enum([
    'agent_apply',
    'agent_apply_all',
    'agent_autonomous',
    'agent_command',
    'agent_tests',
    'workspace_file_create',
    'workspace_file_save',
    'workspace_folder_create',
    'workspace_rename',
    'workspace_delete',
    'live_studio_exec',
    'backup_restore',
    'media_save_to_project',
    'repo_import',
  ]),
  payload: z.unknown(),
});

export const agentTaskSchema = z.object({
  task: z.string().trim().min(1, 'Ingresa una instrucción para el agente.').max(50_000),
  provider: z.string().trim().max(80).optional(),
  modelOverride: z.string().trim().max(160).optional(),
  allowPaid: z.boolean().optional(),
  providerConfig: z.record(z.string(), z.unknown()).optional(),
});

export const agentDiagnoseSchema = z.object({
  errorOutput: z.string().max(100_000).default(''),
  task: z.string().max(50_000).default(''),
  provider: z.string().trim().max(80).optional(),
  modelOverride: z.string().trim().max(160).optional(),
  allowPaid: z.boolean().optional(),
  providerConfig: z.record(z.string(), z.unknown()).optional(),
});

export const agentAutonomousSchema = z.object({
  task: z.string().max(50_000).default(''),
  provider: z.string().trim().max(80).optional(),
  modelOverride: z.string().trim().max(160).optional(),
  allowPaid: z.boolean().optional(),
  providerConfig: z.record(z.string(), z.unknown()).optional(),
  maxIterations: z.coerce.number().int().min(1).max(4).default(2),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const agentPreviewSchema = z.object({
  path: z.string().trim().min(1).max(500),
  content: z.string().max(2_000_000).default(''),
  action: z.enum(['modify', 'create']).optional(),
});

export const agentApplySchema = z.object({
  change: z.object({
    path: z.string().trim().min(1).max(500),
    action: z.enum(['modify', 'create']),
    original_hash: z.string().nullable(),
    new_content: z.string().max(2_000_000),
  }),
  previewToken: z.string().min(10, 'Token de vista previa requerido.'),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const agentApplyAllSchema = z.object({
  changes: z
    .array(
      z.object({
        path: z.string().trim().min(1).max(500),
        action: z.enum(['modify', 'create']),
        content: z.string().max(2_000_000),
      })
    )
    .min(1),
  proposalToken: z.string().min(10, 'Token de propuesta requerido.'),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const agentCommandSchema = z.object({
  command: z.string().trim().min(1).max(1000),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const agentTestsSchema = z.object({
  target: z.string().trim().max(300).optional(),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

// --- MINATO 3.0 Schemas ---

export const agentRoleSchema = z.enum([
  'architect',
  'developer',
  'designer',
  'analyst',
  'auditor',
  'documenter',
  'creative',
  'researcher',
  'custom',
]);

export const agentToolSchema = z.enum([
  'workspace_read',
  'diff_propose',
  'doc_search',
  'image_gen',
  'memory_rw',
  'code_diagnostics',
]);

export const agentProfileUpsertSchema = z.object({
  id: z.string().trim().max(100).optional(),
  name: z.string().trim().min(1, 'El nombre del agente es obligatorio.').max(80),
  role: agentRoleSchema.default('custom'),
  specialty: z.string().trim().min(1, 'La especialidad es obligatoria.').max(160),
  providerName: z.string().trim().max(80).default(''),
  modelId: z.string().trim().max(160).default(''),
  systemInstructions: z.string().max(12_000).default(''),
  allowedTools: z.array(agentToolSchema).max(10).default(['workspace_read', 'doc_search']),
  canWriteFiles: z.boolean().default(false),
  color: z.string().trim().max(40).default('#6366f1'),
  enabled: z.boolean().default(true),
});

export const globalSessionUpsertSchema = z.object({
  id: z.string().trim().max(100).optional(),
  title: z.string().trim().min(1).max(140).default('Sesión Global'),
  projectPath: z.string().max(500).default(''),
  mode: z.enum(['parallel', 'rounds', 'review']).default('rounds'),
  maxRounds: z.coerce.number().int().min(1).max(5).default(2),
  freeModeOnly: z.boolean().optional(),
  selectedAgentIds: z.array(z.string().max(100)).max(50).default([]),
});

export const manualAgentOverrideSchema = z.object({
  agentId: z.string().trim().min(1).max(100),
  providerName: z.string().trim().max(80).optional(),
  modelId: z.string().trim().max(160).optional(),
  specialty: z.string().trim().max(200).optional(),
  assignedTask: z.string().trim().max(4000).optional(),
  canWriteFiles: z.boolean().optional(),
  allowFallback: z.boolean().optional(),
});

export const globalChatRunSchema = z.object({
  sessionId: z.string().trim().max(100).optional(),
  instruction: z.string().trim().min(1, 'Escribe una instrucción global.').max(100_000),
  agentIds: z.array(z.string().trim().min(1).max(100)).min(1, 'Selecciona al menos un agente.').max(30),
  mode: z.enum(['parallel', 'rounds', 'review']).default('rounds'),
  coordinationMode: z.enum(['auto', 'manual']).default('auto'),
  allowWorkspaceWrite: z.boolean().default(false),
  autoSelectAgents: z.boolean().default(true),
  manualOverrides: z.array(manualAgentOverrideSchema).max(30).optional(),
  maxRounds: z.coerce.number().int().min(1).max(5).default(2),
  orchestratorProvider: z.string().trim().max(80).optional(),
  orchestratorModel: z.string().trim().max(160).optional(),
  allowPaid: z.boolean().optional(),
  attachmentIds: z.array(z.string().max(100)).max(20).optional(),
  documentIds: z.array(z.string().max(100)).max(20).optional(),
  projectPath: z.string().max(500).optional(),
  memoryScopes: z
    .array(
      z.enum([
        'global',
        'project',
        'conversation',
        'agent',
        'task_history',
        'short_term',
        'long_term',
      ])
    )
    .max(7)
    .optional(),
  providerConfigs: z.array(z.record(z.string(), z.unknown())).max(50).optional(),
});

export const globalChatCancelSchema = z.object({
  runId: z.string().trim().min(1).max(100),
  agentId: z.string().trim().max(100).optional(),
});

export const globalChatLiveNoteSchema = z.object({
  runId: z.string().trim().min(1).max(100),
  content: z.string().trim().min(1).max(20_000),
});

export const mediaGenerateSchema = z.object({
  prompt: z.string().trim().min(1, 'Describe la imagen que deseas generar.').max(10_000),
  providerName: z.string().trim().max(80).default('Pollinations'),
  modelId: z.string().trim().max(160).default('flux'),
  aspectRatio: z.string().trim().max(20).default('1:1'),
  width: z.coerce.number().int().min(256).max(2048).default(1024),
  height: z.coerce.number().int().min(256).max(2048).default(1024),
  seed: z.coerce.number().int().optional(),
  referenceAssetId: z.string().trim().max(100).optional(),
  allowPaid: z.boolean().optional(),
  projectPath: z.string().max(500).optional(),
  providerConfig: z.record(z.string(), z.unknown()).optional(),
});

export const mediaSaveToProjectSchema = z.object({
  assetId: z.string().trim().min(1).max(100),
  relativePath: z.string().trim().min(1).max(400),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const memoryCreateSchema = z.object({
  scope: z.enum([
    'global',
    'project',
    'conversation',
    'agent',
    'task_history',
    'short_term',
    'long_term',
  ]),
  scopeId: z.string().max(300).default('global'),
  tier: z.enum(['short_term', 'project', 'long_term']).optional(),
  title: z.string().trim().min(1, 'El título es obligatorio.').max(160),
  content: z.string().trim().min(1, 'El contenido es obligatorio.').max(40_000),
  tags: z.array(z.string().trim().max(40)).max(15).default([]),
  sourceAgentId: z.string().max(100).optional(),
  pinned: z.boolean().default(false),
});

export const memoryUpdateSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  content: z.string().trim().min(1).max(40_000).optional(),
  tags: z.array(z.string().trim().max(40)).max(15).optional(),
  pinned: z.boolean().optional(),
  tier: z.enum(['short_term', 'project', 'long_term']).optional(),
});

export const repoImportSchema = z.object({
  url: z.string().trim().min(10, 'Ingresa una URL HTTPS de repositorio.').max(500),
  branch: z.string().trim().max(120).optional(),
  name: z.string().trim().max(120).optional(),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const studioSettingsUpdateSchema = z.object({
  freeModeOnly: z.boolean().optional(),
  defaultMaxRounds: z.coerce.number().int().min(1).max(5).optional(),
  defaultMaxConcurrentAgents: z.coerce.number().int().min(1).max(16).optional(),
  defaultAgentTimeoutSec: z.coerce.number().int().min(15).max(180).optional(),
  maxCallsPerRun: z.coerce.number().int().min(2).max(100).optional(),
  favoriteModels: z.array(z.string().trim().max(240)).max(100).optional(),
});

export function parseWithSchema<T>(
  schema: z.ZodType<T>,
  data: unknown
): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new Error(first?.message || 'Datos de entrada inválidos.');
  }
  return result.data;
}
