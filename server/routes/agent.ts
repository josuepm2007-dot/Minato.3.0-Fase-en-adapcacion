import { Router } from 'express';
import {
  AgentTools,
  CodingAgent,
  detectDockerSandboxAvailable,
  getCommandAuditLog,
} from '../agent.ts';
import type { ProviderRegistry } from '../providers.ts';
import type { StudioStore } from '../studioStore.ts';
import {
  hashPayload,
  issueApprovalToken,
  verifyApprovalToken,
} from '../security.ts';
import {
  agentApplyAllSchema,
  agentApplySchema,
  agentAutonomousSchema,
  agentCommandSchema,
  agentDiagnoseSchema,
  agentPreviewSchema,
  agentTaskSchema,
  agentTestsSchema,
  parseWithSchema,
} from '../validation.ts';
import type { WorkspaceManager } from '../workspace.ts';
import { applyClientProviderConfig } from './providers.ts';

export function createAgentRouter(
  workspace: WorkspaceManager,
  providers: ProviderRegistry,
  studioStore?: StudioStore
): Router {
  const router = Router();

  const resolveAskOpts = (parsed: {
    modelOverride?: string;
    allowPaid?: boolean;
  }) => ({
    modelOverride: parsed.modelOverride,
    freeModeOnly: studioStore?.getSettings().freeModeOnly ?? true,
    allowPaid: parsed.allowPaid,
  });

  router.post('/analyze', async (req, res) => {
    try {
      const parsed = parseWithSchema(agentTaskSchema, req.body || {});
      applyClientProviderConfig(providers, parsed.providerConfig);
      const agent = new CodingAgent(workspace, providers);
      const result = await agent.analyze(
        parsed.task,
        parsed.provider,
        resolveAskOpts(parsed)
      );
      res.json(result);
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/propose', async (req, res) => {
    try {
      const parsed = parseWithSchema(agentTaskSchema, req.body || {});
      applyClientProviderConfig(providers, parsed.providerConfig);
      const agent = new CodingAgent(workspace, providers);
      const result = await agent.proposeChanges(
        parsed.task,
        parsed.provider,
        resolveAskOpts(parsed)
      );
      const normalized = result.changes.map((c) => ({
        path: c.path,
        action: c.action,
        content: c.content,
      }));
      const proposalToken =
        normalized.length > 0
          ? issueApprovalToken('agent_propose_batch', hashPayload(normalized))
          : '';
      res.json({ ...result, proposalToken });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/diagnose', async (req, res) => {
    try {
      const parsed = parseWithSchema(agentDiagnoseSchema, req.body || {});
      applyClientProviderConfig(providers, parsed.providerConfig);
      const agent = new CodingAgent(workspace, providers);
      const result = await agent.diagnoseAndFix(
        parsed.errorOutput,
        parsed.task,
        parsed.provider,
        resolveAskOpts(parsed)
      );
      const normalized = result.changes.map((c) => ({
        path: c.path,
        action: c.action,
        content: c.content,
      }));
      const proposalToken =
        normalized.length > 0
          ? issueApprovalToken('agent_propose_batch', hashPayload(normalized))
          : '';
      res.json({ ...result, proposalToken });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/autonomous', async (req, res) => {
    try {
      const parsed = parseWithSchema(agentAutonomousSchema, req.body || {});
      const expectedDigest = hashPayload({
        task: parsed.task,
        maxIterations: parsed.maxIterations,
      });
      if (
        !verifyApprovalToken(
          parsed.approvalToken,
          'agent_autonomous',
          expectedDigest
        )
      ) {
        res.status(403).json({
          error:
            'Aprobación de servidor inválida o expirada para el ciclo autónomo.',
        });
        return;
      }
      applyClientProviderConfig(providers, parsed.providerConfig);
      const agent = new CodingAgent(workspace, providers);
      const result = await agent.runAutonomousCycle(
        parsed.task,
        parsed.provider,
        parsed.maxIterations,
        true,
        true,
        resolveAskOpts(parsed)
      );
      res.json(result);
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/preview', (req, res) => {
    try {
      const parsed = parseWithSchema(agentPreviewSchema, req.body || {});
      const agent = new CodingAgent(workspace, providers);
      workspace.safePath(parsed.path);
      const fsExists =
        parsed.action === 'create'
          ? false
          : (() => {
              try {
                workspace.readFile(parsed.path);
                return true;
              } catch {
                return false;
              }
            })();

      const change =
        parsed.action === 'create' || !fsExists
          ? agent.prepareCreation(parsed.path, parsed.content)
          : agent.prepareChange(parsed.path, parsed.content);
      const diff = agent.previewChange(change);
      const previewToken = diff
        ? issueApprovalToken('agent_preview', hashPayload(change))
        : '';
      res.json({ change, diff, previewToken });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/apply', (req, res) => {
    try {
      const parsed = parseWithSchema(agentApplySchema, req.body || {});
      const previewValid = verifyApprovalToken(
        parsed.previewToken,
        'agent_preview',
        hashPayload(parsed.change)
      );
      const confirmValid = verifyApprovalToken(
        parsed.approvalToken,
        'agent_apply',
        hashPayload({ previewToken: parsed.previewToken })
      );
      if (!previewValid || !confirmValid) {
        res.status(403).json({
          error:
            'Token de vista previa o aprobación de servidor inválido/expirado.',
        });
        return;
      }
      const agent = new CodingAgent(workspace, providers);
      const result = agent.applyChange(parsed.change, true);
      res.json({
        ...result,
        files: workspace.listFiles(''),
        backups: workspace.listBackups(),
        operations: workspace.listOperations(50),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/apply-all', (req, res) => {
    try {
      const parsed = parseWithSchema(agentApplyAllSchema, req.body || {});
      const normalized = parsed.changes.map((c) => ({
        path: c.path,
        action: c.action,
        content: c.content,
      }));
      const proposalValid = verifyApprovalToken(
        parsed.proposalToken,
        'agent_propose_batch',
        hashPayload(normalized)
      );
      const confirmValid = verifyApprovalToken(
        parsed.approvalToken,
        'agent_apply_all',
        hashPayload({ proposalToken: parsed.proposalToken })
      );
      if (!proposalValid || !confirmValid) {
        res.status(403).json({
          error:
            'Token de propuesta o aprobación multi-archivo inválido/expirado.',
        });
        return;
      }
      const agent = new CodingAgent(workspace, providers);
      const results = agent.applyAllChanges(normalized, true);
      res.json({
        results,
        files: workspace.listFiles(''),
        backups: workspace.listBackups(),
        operations: workspace.listOperations(50),
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/command', async (req, res) => {
    try {
      const parsed = parseWithSchema(agentCommandSchema, req.body || {});
      const expectedDigest = hashPayload({ command: parsed.command });
      if (
        !verifyApprovalToken(
          parsed.approvalToken,
          'agent_command',
          expectedDigest
        )
      ) {
        res.status(403).json({
          error: 'Aprobación de servidor inválida o expirada para ejecutar comando.',
        });
        return;
      }
      const tools = new AgentTools(workspace.activeRoot());
      const result = await tools.runCommand(parsed.command, true);
      res.json(result);
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/tests', async (req, res) => {
    try {
      const parsed = parseWithSchema(agentTestsSchema, req.body || {});
      const expectedDigest = hashPayload({ target: parsed.target || '' });
      if (
        !verifyApprovalToken(parsed.approvalToken, 'agent_tests', expectedDigest)
      ) {
        res.status(403).json({
          error: 'Aprobación de servidor inválida o expirada para ejecutar tests.',
        });
        return;
      }
      const tools = new AgentTools(workspace.activeRoot());
      const result = await tools.runTests(true, parsed.target);
      res.json(result);
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/analyze-syntax', async (_req, res) => {
    try {
      const tools = new AgentTools(workspace.activeRoot());
      const report = await tools.analyzeCode(workspace);
      res.json(report);
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.get('/audit', async (_req, res) => {
    const dockerAvailable = await detectDockerSandboxAvailable();
    res.json({
      dockerSandboxEnabled: process.env.MINATO_DOCKER_SANDBOX === 'true',
      dockerAvailable,
      entries: getCommandAuditLog(100),
    });
  });

  return router;
}
