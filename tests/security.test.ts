import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AgentTools, buildSafeChildEnv } from '../server/agent.ts';
import {
  isKeyOptionalRemoteUrl,
  isPrivateOrReservedIp,
  PROVIDER_PRESETS,
  ProviderRegistry,
  validateEndpointUrl,
} from '../server/providers.ts';
import {
  hashPayload,
  issueApprovalToken,
  issueSessionToken,
  verifyApprovalToken,
  verifySessionToken,
} from '../server/security.ts';
import {
  isForbiddenSystemPath,
  isSensitiveFilename,
  WorkspaceManager,
} from '../server/workspace.ts';

describe('WorkspaceManager security boundaries', () => {
  let tempRoot: string;
  let projectDir: string;
  let ws: WorkspaceManager;

  beforeAll(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-sec-test-'));
    projectDir = path.join(tempRoot, 'demo-proj');
    fs.mkdirSync(path.join(projectDir, '.git'), { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'index.ts'), 'export const x = 1;\n');
    fs.writeFileSync(path.join(projectDir, '.env'), 'SECRET=top\n');
    fs.writeFileSync(path.join(projectDir, '.env.production'), 'KEY=prod\n');
    fs.writeFileSync(path.join(projectDir, 'private.pem'), 'PEMDATA\n');
    fs.writeFileSync(path.join(projectDir, '.git', 'config'), '[core]\n');
    ws = new WorkspaceManager();
    ws.authorizeProject(projectDir);
  });

  afterAll(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('blocks traversal, absolute paths, .git, and sensitive files', () => {
    expect(() => ws.safePath('../outside.txt', projectDir)).toThrow();
    expect(() => ws.safePath('../../etc/passwd', projectDir)).toThrow();
    expect(() => ws.safePath('/etc/passwd', projectDir)).toThrow();
    expect(() => ws.safePath('.git/config', projectDir)).toThrow();
    expect(() => ws.safePath('.env', projectDir)).toThrow();
    expect(() => ws.safePath('.env.production', projectDir)).toThrow();
    expect(() => ws.safePath('private.pem', projectDir)).toThrow();
    expect(() => ws.safePath('id_rsa', projectDir)).toThrow();
  });

  it('blocks symlinks escaping or inside the project', () => {
    const linkPath = path.join(projectDir, 'link_to_etc');
    try {
      fs.symlinkSync('/etc/hosts', linkPath);
      expect(() => ws.safePath('link_to_etc', projectDir)).toThrow();
    } finally {
      if (fs.existsSync(linkPath)) fs.unlinkSync(linkPath);
    }
  });

  it('rejects forbidden system paths by prefix including user dotfiles', () => {
    expect(isForbiddenSystemPath('/')).toBe(true);
    expect(isForbiddenSystemPath('/etc')).toBe(true);
    expect(isForbiddenSystemPath('/etc/ssh')).toBe(true);
    expect(isForbiddenSystemPath('/usr/local/bin')).toBe(true);
    expect(isForbiddenSystemPath(path.join(os.homedir(), '.ssh'))).toBe(true);
    expect(isForbiddenSystemPath(path.join(os.homedir(), '.ssh', 'id_rsa'))).toBe(
      true
    );
    expect(isForbiddenSystemPath(path.join(os.homedir(), '.aws'))).toBe(true);
    expect(() => ws.validateProjectDir('/etc/ssh')).toThrow();
  });

  it('identifies sensitive filenames accurately', () => {
    expect(isSensitiveFilename('.env')).toBe(true);
    expect(isSensitiveFilename('.env.local')).toBe(true);
    expect(isSensitiveFilename('providers.json')).toBe(true);
    expect(isSensitiveFilename('cert.pem')).toBe(true);
    expect(isSensitiveFilename('app.key')).toBe(true);
    expect(isSensitiveFilename('server.ts')).toBe(false);
  });

  it('creates, saves with backup, and restores files only with approval', () => {
    expect(() => ws.createFile('notes.txt', 'v1', false, projectDir)).toThrow();
    ws.createFile('notes.txt', 'v1', true, projectDir);
    expect(ws.readFile('notes.txt', projectDir)).toBe('v1');

    const saveRes = ws.saveFile('notes.txt', 'v2', true, projectDir);
    expect(saveRes.backup).toBeTruthy();
    expect(ws.readFile('notes.txt', projectDir)).toBe('v2');

    const backups = ws.listBackups(projectDir);
    expect(backups.length).toBeGreaterThan(0);
    ws.restoreBackup(backups[0].id, true);
    expect(ws.readFile('notes.txt', projectDir)).toBe('v1');
  });
});

describe('AgentTools controlled terminal hardening', () => {
  let tempRoot: string;
  let tools: AgentTools;

  beforeAll(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-agent-test-'));
    tools = new AgentTools(tempRoot);
  });

  afterAll(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('blocks shell metacharacters, arbitrary interpreters, and sensitive file readers', () => {
    expect(() => tools.validateCommand('ls; rm -rf /')).toThrow();
    expect(() => tools.validateCommand('ls && id')).toThrow();
    expect(() => tools.validateCommand('ls | cat')).toThrow();
    expect(() => tools.validateCommand('node -e "process.exit(1)"')).toThrow();
    expect(() => tools.validateCommand('npm run build')).toThrow();
    expect(() => tools.validateCommand('cat .env')).toThrow();
    expect(() => tools.validateCommand('head .env')).toThrow();
    expect(() => tools.validateCommand('python3 -c "print(1)"')).toThrow();
    expect(() => tools.validateCommand('python3 -m http.server')).toThrow();
    expect(() => tools.validateCommand('git push origin main')).toThrow();
    expect(() => tools.validateCommand('ls ../.env')).toThrow();
    expect(() => tools.validateCommand('git show HEAD:.env')).toThrow();
  });

  it('allows safe read/test subcommands inside workspace', () => {
    expect(tools.validateCommand('git status')).toEqual(['git', 'status']);
    expect(tools.validateCommand('ls -la')).toEqual(['ls', '-la']);
    expect(tools.validateCommand('python3 -m unittest discover')).toEqual([
      'python3',
      '-m',
      'unittest',
      'discover',
    ]);
  });

  it('strips API keys and server secrets from child process env', () => {
    const prevGroq = process.env.GROQ_API_KEY;
    const prevGemini = process.env.GEMINI_API_KEY;
    process.env.GROQ_API_KEY = 'gsk_secret_test';
    process.env.GEMINI_API_KEY = 'AIza_secret_test';
    try {
      const childEnv = buildSafeChildEnv();
      expect(childEnv.GROQ_API_KEY).toBeUndefined();
      expect(childEnv.GEMINI_API_KEY).toBeUndefined();
      expect(childEnv.PATH).toBeTruthy();
    } finally {
      if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
      else process.env.GROQ_API_KEY = prevGroq;
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
    }
  });
});

describe('SSRF & provider URL validation', () => {
  it('detects private, loopback, link-local, CGNAT, and IPv6 ULA ranges', () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('172.16.5.4')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.1.10')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('100.64.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('fc00::1')).toBe(true);
    expect(isPrivateOrReservedIp('fe80::1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
  });

  it('enforces HTTPS for remote endpoints and allows HTTP only on loopback for local Ollama', () => {
    expect(() =>
      validateEndpointUrl('http://api.openai.com/v1/chat/completions')
    ).toThrow();
    expect(() =>
      validateEndpointUrl('https://169.254.169.254/latest/meta-data')
    ).toThrow();
    expect(() => validateEndpointUrl('https://192.168.1.1/v1')).toThrow();
    expect(() => validateEndpointUrl('https://10.0.0.5/v1')).toThrow();
    expect(validateEndpointUrl('http://127.0.0.1:11434/api/chat')).toBe(
      'http://127.0.0.1:11434/api/chat'
    );
    expect(validateEndpointUrl('http://127.0.0.1:1234/v1/chat/completions')).toBe(
      'http://127.0.0.1:1234/v1/chat/completions'
    );
    expect(
      validateEndpointUrl('https://api.groq.com/openai/v1/chat/completions')
    ).toBe('https://api.groq.com/openai/v1/chat/completions');
  });

  it('validates all built-in provider presets, tiers, and Firestore field limits', () => {
    const entries = Object.entries(PROVIDER_PRESETS);
    const freeCount = entries.filter(([, p]) => p.tier === 'free').length;
    expect(freeCount).toBeGreaterThanOrEqual(8);
    expect(PROVIDER_PRESETS.SambaNova.tier).toBe('paid');
    expect(PROVIDER_PRESETS.SiliconFlow.tier).toBe('paid');
    expect(PROVIDER_PRESETS.Scaleway.tier).toBe('paid');

    for (const [name, preset] of entries) {
      expect(name.length).toBeGreaterThanOrEqual(1);
      expect(name.length).toBeLessThanOrEqual(80);
      expect(preset.model.length).toBeGreaterThanOrEqual(1);
      expect(preset.model.length).toBeLessThanOrEqual(160);
      expect(preset.url.length).toBeGreaterThanOrEqual(8);
      expect(preset.url.length).toBeLessThanOrEqual(500);
      expect(validateEndpointUrl(preset.url)).toBe(preset.url);
      expect(preset.keyUrl.startsWith('https://')).toBe(true);
      expect(preset.billingNote.trim().length).toBeGreaterThan(0);
    }

    expect(isKeyOptionalRemoteUrl('https://gen.pollinations.ai/v1/chat/completions')).toBe(true);
    expect(isKeyOptionalRemoteUrl('https://api.openai.com/v1/chat/completions')).toBe(false);

    const registry = new ProviderRegistry();
    expect(registry.availableProviders()).toContain('Pollinations');
    expect(registry.availableProviders()).not.toContain('Ollama');
    expect(registry.availableProviders()).not.toContain('LM Studio');
  });
});

describe('API session & single-use signed approval tokens', () => {
  it('validates issued session tokens and rejects forged tokens', () => {
    const { token } = issueSessionToken();
    expect(verifySessionToken(token)).toBe(true);
    expect(verifySessionToken(`${token}tamper`)).toBe(false);
    expect(verifySessionToken('invalid.token')).toBe(false);
  });

  it('enforces payload digest, scope, and single-use replay protection on approval tokens', () => {
    const digest = hashPayload({ path: 'src/app.ts', content: 'hello' });
    const token = issueApprovalToken('workspace_file_save', digest);

    // Wrong scope or wrong payload digest fails without consuming valid token
    expect(verifyApprovalToken(token, 'workspace_file_create', digest)).toBe(
      false
    );
    expect(
      verifyApprovalToken(
        token,
        'workspace_file_save',
        hashPayload({ path: 'src/app.ts', content: 'tampered' })
      )
    ).toBe(false);

    // First valid verification succeeds and consumes the nonce
    expect(verifyApprovalToken(token, 'workspace_file_save', digest)).toBe(
      true
    );
    // Replay is rejected
    expect(verifyApprovalToken(token, 'workspace_file_save', digest)).toBe(
      false
    );
  });
});

describe('Minato 3.0 catalog, free-mode guardrails, memory isolation & repo URL validation', () => {
  it('includes Hugging Face preset with valid HTTPS router endpoint and paid tier', () => {
    const hf = PROVIDER_PRESETS['Hugging Face'];
    expect(hf).toBeDefined();
    expect(hf.url).toBe('https://router.huggingface.co/v1/chat/completions');
    expect(hf.tier).toBe('paid');
    expect(validateEndpointUrl(hf.url)).toBe(hf.url);
  });

  it('enforces free-mode compliance strictly unless paid models are explicitly allowed', async () => {
    const { isModelFreeModeAllowed } = await import('../server/providers.ts');

    // Allowed in Free Mode
    expect(isModelFreeModeAllowed('Groq', 'openai/gpt-oss-120b')).toBe(true);
    expect(isModelFreeModeAllowed('Gemini', 'gemini-3.5-flash-lite')).toBe(true);
    expect(isModelFreeModeAllowed('Pollinations', 'openai-fast')).toBe(true);
    expect(isModelFreeModeAllowed('Ollama', 'qwen3:8b')).toBe(true);
    expect(isModelFreeModeAllowed('OpenRouter', 'openrouter/free')).toBe(true);
    expect(
      isModelFreeModeAllowed('OpenRouter', 'meta-llama/llama-3.3-70b-instruct:free')
    ).toBe(true);

    // Blocked in Free Mode
    expect(isModelFreeModeAllowed('OpenAI', 'gpt-6.2-sol')).toBe(false);
    expect(isModelFreeModeAllowed('Anthropic', 'claude-sonnet-5-5')).toBe(false);
    expect(
      isModelFreeModeAllowed('Hugging Face', 'Qwen/Qwen3-8B:fastest')
    ).toBe(false);
    expect(isModelFreeModeAllowed('Gemini', 'gemini-3-pro')).toBe(false);
    expect(isModelFreeModeAllowed('Gemini', 'gemini-4-neon')).toBe(false);
    expect(
      isModelFreeModeAllowed('OpenRouter', 'anthropic/claude-sonnet-4.5')
    ).toBe(false);

    const registry = new ProviderRegistry();
    expect(() =>
      registry.checkFreeModeCompliance('OpenAI', 'gpt-6.2-sol', true, false)
    ).toThrow();
    expect(() =>
      registry.checkFreeModeCompliance('OpenAI', 'gpt-6.2-sol', true, true)
    ).not.toThrow();
  });

  it('isolates scoped memory cleanly between projects and agents', async () => {
    const prevDataDir = process.env.MINATO_DATA_DIR;
    const tempStudioDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'minato-studio-mem-test-')
    );
    process.env.MINATO_DATA_DIR = tempStudioDir;
    try {
      const { StudioStore } = await import('../server/studioStore.ts');
      const store = new StudioStore(tempStudioDir);
      store.addMemory({
        scope: 'global',
        scopeId: 'global',
        title: 'Regla Global',
        content: 'Usar TypeScript estricto',
        tags: ['ts'],
        pinned: true,
      });
      store.addMemory({
        scope: 'project',
        scopeId: '/tmp/proj-alpha',
        title: 'Secreto Alpha',
        content: 'Contexto exclusivo Alpha',
        tags: [],
        pinned: false,
      });
      store.addMemory({
        scope: 'project',
        scopeId: '/tmp/proj-beta',
        title: 'Secreto Beta',
        content: 'Contexto exclusivo Beta',
        tags: [],
        pinned: false,
      });
      store.addMemory({
        scope: 'agent',
        scopeId: 'agent-architect',
        title: 'Nota Arquitecto',
        content: 'Priorizar modularidad',
        tags: [],
        pinned: false,
      });

      const ctxAlpha = store.buildScopedMemoryContext({
        scopes: ['global', 'project', 'agent'],
        projectPath: '/tmp/proj-alpha',
        agentId: 'agent-developer',
      });
      expect(ctxAlpha).toContain('Regla Global');
      expect(ctxAlpha).toContain('Contexto exclusivo Alpha');
      expect(ctxAlpha).not.toContain('Contexto exclusivo Beta');
      expect(ctxAlpha).not.toContain('Nota Arquitecto');
    } finally {
      if (prevDataDir === undefined) delete process.env.MINATO_DATA_DIR;
      else process.env.MINATO_DATA_DIR = prevDataDir;
      fs.rmSync(tempStudioDir, { recursive: true, force: true });
    }
  });

  it('validates GitHub repository URLs safely and rejects SSRF / non-GitHub hosts', async () => {
    const { parseGitHubRepoUrl } = await import('../server/repos.ts');
    expect(parseGitHubRepoUrl('https://github.com/vercel/next.js.git')).toEqual({
      owner: 'vercel',
      repo: 'next.js',
      canonicalUrl: 'https://github.com/vercel/next.js',
    });
    expect(() =>
      parseGitHubRepoUrl('http://github.com/vercel/next.js')
    ).toThrow();
    expect(() =>
      parseGitHubRepoUrl('https://127.0.0.1/owner/repo')
    ).toThrow();
    expect(() =>
      parseGitHubRepoUrl('https://evil.example.com/owner/repo')
    ).toThrow();
    expect(() => parseGitHubRepoUrl('https://github.com/onlyowner')).toThrow();
  });

  it('classifies HTTP 413 TPM payload errors distinctly and rotates same-provider fallback models', async () => {
    const {
      formatOpenAICompatibleHttpError,
      getSameProviderFallbackModel,
      isQuotaOrKeyError,
    } = await import('../server/providers.ts');

    const msg413 = formatOpenAICompatibleHttpError(
      413,
      '{"error":{"message":"Request too large for model openai/gpt-oss-20b on tokens per minute (TPM): Limit 8000, Requested 10738","type":"tokens","code":"rate_limit_exceeded"}}',
      'https://api.groq.com/openai/v1/chat/completions'
    );
    expect(msg413).toContain('HTTP 413');
    expect(msg413).toContain('TPM');
    expect(msg413).not.toContain('Cambia a otra API Key');
    expect(isQuotaOrKeyError(msg413)).toBe(false);

    const tried = new Set<string>(['openai/gpt-oss-20b']);
    const first = getSameProviderFallbackModel(
      'https://api.groq.com/openai/v1/chat/completions',
      'openai/gpt-oss-20b',
      tried,
      true
    );
    expect(first).toBe('llama-3.3-70b-versatile');
    tried.add(first!);
    const second = getSameProviderFallbackModel(
      'https://api.groq.com/openai/v1/chat/completions',
      first!,
      tried,
      true
    );
    expect(second).toBe('openai/gpt-oss-120b');
    tried.add(second!);
    const third = getSameProviderFallbackModel(
      'https://api.groq.com/openai/v1/chat/completions',
      second!,
      tried,
      true
    );
    expect(third).toBe('llama-3.1-8b-instant');
  });
});


