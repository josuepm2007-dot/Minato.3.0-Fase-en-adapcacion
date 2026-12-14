import { GoogleGenAI } from '@google/genai';
import { decryptSecret, encryptSecret, redactSecrets } from './cryptoVault.ts';
import {
  assertSafeOutboundUrl,
  isLocalLoopbackUrl,
  isPrivateOrReservedIp,
  normalizeProviderOrigin,
  safeFetch,
  validateEndpointUrl,
} from './netGuard.ts';
import type {
  AgentRole,
  AiErrorCategory,
  BackupKeyEntry,
  ChatMessageInput,
  ModelCapability,
  ModelCatalogEntry,
  ProviderAccessTier,
  ProviderConfig,
  ProviderType,
  PublicProviderConfig,
  TokenUsageBreakdown,
} from './types.ts';
import {
  classifyAiError,
  estimateInputTokens,
  estimateTokensFromText,
  type UsageTracker,
} from './usageTracker.ts';

import {
  getAdapterDescriptor,
  inferAdapterId,
  listProviderAdapters,
} from './providers/adapters.ts';

export {
  assertSafeOutboundUrl,
  getAdapterDescriptor,
  inferAdapterId,
  isLocalLoopbackUrl,
  isPrivateOrReservedIp,
  listProviderAdapters,
  normalizeProviderOrigin,
  validateEndpointUrl,
};

export interface ProviderPresetInfo {
  type: ProviderType;
  url: string;
  model: string;
  envVar?: string;
  tier: 'free' | 'paid';
  accessTier: ProviderAccessTier;
  capabilities: ModelCapability[];
  billingNote: string;
  keyUrl: string;
  keyLabel: string;
}

export const PROVIDER_PRESETS: Record<string, ProviderPresetInfo> = {
  Groq: {
    type: 'openai_compatible',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'openai/gpt-oss-120b',
    envVar: 'GROQ_API_KEY',
    tier: 'free',
    accessTier: 'free',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'Gratis sin tarjeta · límites gratuitos (~10 RPM, 100 req/día y 200K tokens/día)',
    keyUrl: 'https://console.groq.com/keys',
    keyLabel: 'Obtener key gratis en Groq',
  },
  Gemini: {
    type: 'gemini',
    url: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-3.5-flash-lite',
    envVar: 'GEMINI_API_KEY',
    tier: 'free',
    accessTier: 'free',
    capabilities: ['chat', 'code', 'reasoning', 'vision', 'image_generation'],
    billingNote: 'Gratis sin tarjeta en Google AI Studio (soporta gemini-3.5-flash-lite y gemini-4-hydrogen; modelos Pro/Imagen requieren clave de pago)',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyLabel: 'Obtener key gratis en AI Studio',
  },
  OpenRouter: {
    type: 'openai_compatible',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    model: 'openrouter/free',
    envVar: 'OPENROUTER_API_KEY',
    tier: 'free',
    accessTier: 'free',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    billingNote: 'Gratis sin tarjeta usando modelos ":free" o "openrouter/free" (~50 req/día sin saldo)',
    keyUrl: 'https://openrouter.ai/keys',
    keyLabel: 'Obtener key gratis en OpenRouter',
  },
  'NVIDIA NIM': {
    type: 'openai_compatible',
    url: 'https://integrate.api.nvidia.com/v1/chat/completions',
    model: 'meta/llama-3.3-70b-instruct',
    envVar: 'NVIDIA_API_KEY',
    tier: 'free',
    accessTier: 'free',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'Gratis sin tarjeta para prototipado (~40 RPM) en build.nvidia.com',
    keyUrl: 'https://build.nvidia.com/explore/discover',
    keyLabel: 'Obtener key gratis en NVIDIA',
  },
  Cohere: {
    type: 'openai_compatible',
    url: 'https://api.cohere.ai/compatibility/v1/chat/completions',
    model: 'command-a-03-2025',
    envVar: 'COHERE_API_KEY',
    tier: 'free',
    accessTier: 'trial',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'Clave Trial gratis sin tarjeta (~1,000 llamadas/mes) · Command A (256K contexto)',
    keyUrl: 'https://dashboard.cohere.com/api-keys',
    keyLabel: 'Obtener key Trial en Cohere',
  },
  SambaNova: {
    type: 'openai_compatible',
    url: 'https://api.sambanova.ai/v1/chat/completions',
    model: 'GLM-5.3',
    envVar: 'SAMBANOVA_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'De pago · requiere método de pago o créditos activos en cloud.sambanova.ai/plans/billing (cuentas sin saldo devuelven HTTP 402 PAYMENT_METHOD_REQUIRED)',
    keyUrl: 'https://cloud.sambanova.ai/apis',
    keyLabel: 'Ir a SambaNova Cloud',
  },
  SiliconFlow: {
    type: 'openai_compatible',
    url: 'https://api.siliconflow.com/v1/chat/completions',
    model: 'Qwen/Qwen3-8B',
    envVar: 'SILICONFLOW_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'De pago · requiere saldo o créditos activos en cloud.siliconflow.com (cuentas sin saldo devuelven HTTP 402 código 30001)',
    keyUrl: 'https://cloud.siliconflow.com/account/ak',
    keyLabel: 'Ir a SiliconFlow Cloud',
  },
  Scaleway: {
    type: 'openai_compatible',
    url: 'https://api.scaleway.ai/v1/chat/completions',
    model: 'llama-3.3-70b-instruct',
    envVar: 'SCALEWAY_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'De pago · requiere facturación o créditos activos en console.scaleway.com (sin saldo devuelve HTTP 423 model_locked)',
    keyUrl: 'https://console.scaleway.com/iam/api-keys',
    keyLabel: 'Ir a Scaleway Console',
  },
  Pollinations: {
    type: 'openai_compatible',
    url: 'https://gen.pollinations.ai/v1/chat/completions',
    model: 'openai',
    envVar: 'POLLINATIONS_API_KEY',
    tier: 'free',
    accessTier: 'free_keyless',
    capabilities: ['chat', 'code', 'image_generation'],
    billingNote: 'Gratis · funciona incluso sin API Key (límite público en texto e imágenes) o con key gratuita en enter.pollinations.ai',
    keyUrl: 'https://enter.pollinations.ai',
    keyLabel: 'Obtener key gratis en Pollinations',
  },
  Ollama: {
    type: 'ollama',
    url: 'http://127.0.0.1:11434/api/chat',
    model: 'qwen3:8b',
    tier: 'free',
    accessTier: 'free_keyless',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    billingNote: '100% gratis y local en tu PC · sin API Key ni límites de red',
    keyUrl: 'https://ollama.com/download',
    keyLabel: 'Descargar Ollama gratis',
  },
  'LM Studio': {
    type: 'openai_compatible',
    url: 'http://127.0.0.1:1234/v1/chat/completions',
    model: 'local-model',
    tier: 'free',
    accessTier: 'free_keyless',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: '100% gratis y local en tu PC (servidor OpenAI-compatible en puerto 1234) · sin API Key',
    keyUrl: 'https://lmstudio.ai/',
    keyLabel: 'Descargar LM Studio gratis',
  },
  Mistral: {
    type: 'openai_compatible',
    url: 'https://api.mistral.ai/v1/chat/completions',
    model: 'mistral-small-latest',
    envVar: 'MISTRAL_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    billingNote: 'Requiere activar plan o créditos en admin.mistral.ai (modo Free puede devolver HTTP 402 en API)',
    keyUrl: 'https://console.mistral.ai/api-keys',
    keyLabel: 'Ir a Mistral Studio',
  },
  OpenAI: {
    type: 'openai_compatible',
    url: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-6.2-sol',
    envVar: 'OPENAI_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning', 'vision', 'image_generation'],
    billingNote: 'De pago · requiere añadir saldo o tarjeta en OpenAI (familia GPT-6)',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyLabel: 'Ir a OpenAI API Keys',
  },
  DeepSeek: {
    type: 'openai_compatible',
    url: 'https://api.deepseek.com/chat/completions',
    model: 'deepseek-flash',
    envVar: 'DEEPSEEK_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'De pago · requiere recarga de saldo en DeepSeek (V4.1 Flash / V4 Pro)',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    keyLabel: 'Ir a DeepSeek Platform',
  },
  Anthropic: {
    type: 'anthropic',
    url: 'https://api.anthropic.com/v1/messages',
    model: 'claude-sonnet-5-5',
    envVar: 'ANTHROPIC_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    billingNote: 'De pago · requiere créditos prepago en Anthropic (Claude 5.5)',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    keyLabel: 'Ir a Anthropic Console',
  },
  Cerebras: {
    type: 'openai_compatible',
    url: 'https://api.cerebras.ai/v1/chat/completions',
    model: 'gpt-oss-120b',
    envVar: 'CEREBRAS_API_KEY',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'Prueba de $5 por 30 días al verificar método de pago (~3,000 tok/s)',
    keyUrl: 'https://cloud.cerebras.ai/',
    keyLabel: 'Ir a Cerebras Cloud',
  },
  'Hugging Face': {
    type: 'openai_compatible',
    url: 'https://router.huggingface.co/v1/chat/completions',
    model: 'Qwen/Qwen3-8B:fastest',
    envVar: 'HF_TOKEN',
    tier: 'paid',
    accessTier: 'paid',
    capabilities: ['chat', 'code', 'reasoning'],
    billingNote: 'Router oficial de Hugging Face Inference Providers · requiere créditos prepago o plan PRO (o clave BYOK en cuenta HF; cuentas gratuitas sin saldo devuelven HTTP 402)',
    keyUrl: 'https://huggingface.co/settings/tokens',
    keyLabel: 'Token de Hugging Face',
  },
};

export function isKeyOptionalRemoteUrl(url: string): boolean {
  try {
    const parsed = new URL(String(url || '').trim());
    return parsed.hostname.toLowerCase() === 'gen.pollinations.ai';
  } catch {
    return false;
  }
}

export function resolveProviderType(
  name: string,
  config: Pick<ProviderConfig, 'type' | 'url'>
): Exclude<ProviderType, 'auto'> {
  const explicit = String(config.type || '').trim().toLowerCase();
  if (
    explicit === 'openai_compatible' ||
    explicit === 'gemini' ||
    explicit === 'anthropic' ||
    explicit === 'ollama'
  ) {
    return explicit;
  }
  const lowered = String(name || '').trim().toLowerCase();
  const urlLower = String(config.url || '').trim().toLowerCase();
  if (
    lowered.includes('gemini') ||
    urlLower.includes('generativelanguage.googleapis.com')
  ) {
    return 'gemini';
  }
  if (
    lowered.includes('anthropic') ||
    lowered.includes('claude') ||
    urlLower.includes('api.anthropic.com')
  ) {
    return 'anthropic';
  }
  if (
    lowered.includes('ollama') ||
    (urlLower.includes('/api/chat') && isLocalLoopbackUrl(urlLower))
  ) {
    return 'ollama';
  }
  return 'openai_compatible';
}

export function sanitizeApiKey(raw: unknown): string {
  let k = String(raw || '').trim();
  if (
    (k.startsWith('"') && k.endsWith('"')) ||
    (k.startsWith("'") && k.endsWith("'"))
  ) {
    k = k.slice(1, -1).trim();
  }
  if (/^bearer\s+/i.test(k)) {
    k = k.replace(/^bearer\s+/i, '').trim();
  }
  return k.replace(/[\r\n\t\s]+/g, '').trim();
}

export function maskApiKey(raw: unknown): string {
  const clean = sanitizeApiKey(raw);
  if (!clean) return '';
  if (clean.length <= 8) {
    return `••••${clean.slice(-2)}`;
  }
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export function isSharedUpstreamFreePoolError(message: string): boolean {
  const lower = String(message || '').toLowerCase();
  if (!lower) return false;
  return (
    lower.includes('upstream_provider_shared_pool') ||
    lower.includes('temporarily rate-limited upstream') ||
    lower.includes('pool gratuito compartido en openrouter') ||
    (lower.includes(':free') && lower.includes('rate-limited upstream'))
  );
}

export function isQuotaOrKeyError(message: string): boolean {
  const lower = String(message || '').toLowerCase();
  if (!lower) return false;
  if (
    isSharedUpstreamFreePoolError(lower) ||
    lower.includes('model_terms_required') ||
    lower.includes('model_not_found') ||
    lower.includes('solo soporta la interactions api') ||
    lower.includes('requiere plan de pago') ||
    lower.includes('límite 0 en el plan gratuito') ||
    lower.includes('413') ||
    lower.includes('request too large') ||
    lower.includes('payload too large') ||
    lower.includes('context_length_exceeded') ||
    lower.includes('solicitud demasiado extensa')
  ) {
    return false;
  }
  return (
    lower.includes('429') ||
    lower.includes('rate_limit') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('insufficient_quota') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('cuota') ||
    lower.includes('agotad') ||
    lower.includes('tokens per') ||
    lower.includes('requests per') ||
    lower.includes('credits') ||
    lower.includes('billing') ||
    lower.includes('balance is insufficient') ||
    lower.includes('model_locked') ||
    lower.includes('more than your balance') ||
    lower.includes('saldo de pollinations insuficiente') ||
    lower.includes('402') ||
    lower.includes('423') ||
    lower.includes('suscripción') ||
    lower.includes('subscription') ||
    lower.includes('401') ||
    lower.includes('invalid_api_key') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('error de autenticación') ||
    lower.includes('expired') ||
    lower.includes('deactivated') ||
    lower.includes('permission_denied') ||
    lower.includes('permiso denegado')
  );
}

function formatAuthError(
  code: number,
  detail: string,
  providerName?: string,
  url?: string
): string {
  const lowerUrl = (url || '').toLowerCase();
  const lowerName = (providerName || '').toLowerCase();
  let hint = '';
  if (lowerUrl.includes('groq.com') || lowerName.includes('groq')) {
    hint =
      ' En Groq la clave debe empezar por "gsk_" (creada en console.groq.com/keys), sin comillas ni el texto "Bearer".';
  } else if (lowerUrl.includes('openrouter.ai') || lowerName.includes('openrouter')) {
    hint = ' En OpenRouter la clave suele empezar por "sk-or-".';
  } else if (lowerUrl.includes('mistral.ai') || lowerName.includes('mistral')) {
    hint = ' Verifica que hayas copiado una API Key válida de console.mistral.ai.';
  } else if (lowerUrl.includes('nvidia.com') || lowerName.includes('nvidia')) {
    hint = ' En NVIDIA NIM la clave suele empezar por "nvapi-".';
  } else if (lowerUrl.includes('anthropic.com') || lowerName.includes('anthropic')) {
    hint = ' En Anthropic la clave debe empezar por "sk-ant-".';
  } else if (lowerUrl.includes('sambanova.ai') || lowerName.includes('sambanova')) {
    hint = ' Verifica tu API Key y método de pago en cloud.sambanova.ai/plans/billing.';
  } else if (lowerUrl.includes('siliconflow.') || lowerName.includes('siliconflow')) {
    hint = ' Verifica tu API Key y saldo disponible en cloud.siliconflow.com/account/ak.';
  } else if (lowerUrl.includes('scaleway.ai') || lowerName.includes('scaleway')) {
    hint = ' Verifica tu Secret Key IAM y estado de facturación en console.scaleway.com/iam/api-keys.';
  } else if (lowerUrl.includes('cohere.ai') || lowerName.includes('cohere')) {
    hint = ' Verifica tu API Key Trial/Production en dashboard.cohere.com/api-keys.';
  } else if (lowerUrl.includes('pollinations.ai') || lowerName.includes('pollinations')) {
    hint = ' En Pollinations puedes obtener una clave gratis en enter.pollinations.ai o dejar el campo vacío para usar el límite público.';
  } else if (lowerUrl.includes('huggingface.co') || lowerName.includes('hugging')) {
    hint = ' En Hugging Face crea un token con permisos de Inference Providers y saldo/plan PRO en huggingface.co/settings/tokens.';
  }
  return `Error de autenticación (${code}): verifica tu API Key y permisos.${hint} ${detail}`.trim();
}

function isTransientHighDemandError(message: string): boolean {
  const lower = String(message || '').toLowerCase();
  return (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('temporarily') ||
    lower.includes('try again later') ||
    lower.includes('502') ||
    lower.includes('504')
  );
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error('Solicitud cancelada por el usuario.');
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  if (signal.aborted) {
    return Promise.reject(new Error('Solicitud cancelada por el usuario.'));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Solicitud cancelada por el usuario.'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function createLinkedController(
  timeoutMs: number,
  externalSignal?: AbortSignal
): { controller: AbortController; timedOut: () => boolean; cleanup: () => void } {
  const controller = new AbortController();
  let isTimedOut = false;
  const timer = setTimeout(() => {
    isTimedOut = true;
    controller.abort();
  }, timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  return {
    controller,
    timedOut: () => isTimedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

export function formatOpenAICompatibleHttpError(
  status: number,
  detail: string,
  url: string
): string {
  const lowerDetail = detail.toLowerCase();
  const lowerUrl = url.toLowerCase();
  if (isSharedUpstreamFreePoolError(detail)) {
    return `Saturación temporal del pool gratuito compartido en OpenRouter (HTTP ${status}): este modelo gratuito está limitado momentáneamente por el proveedor upstream (tu API Key está bien). Intenta de nuevo en unos segundos, usa "openrouter/free" o cambia a otro proveedor. (${detail})`;
  }
  if (
    status === 413 ||
    lowerDetail.includes('request too large') ||
    lowerDetail.includes('payload too large') ||
    lowerDetail.includes('context_length_exceeded') ||
    lowerDetail.includes('maximum context length') ||
    lowerDetail.includes('tokens per minute (tpm)') ||
    lowerDetail.includes('please reduce your message size')
  ) {
    return `Solicitud demasiado extensa para el límite de tokens por petición/minuto (TPM) del modelo actual (HTTP ${status}). Reduce el tamaño del contexto o cambia a otro modelo/proveedor con mayor límite. (${detail})`;
  }
  if (
    status === 402 ||
    status === 423 ||
    lowerDetail.includes('billing_no_api_budget_configured') ||
    lowerDetail.includes('payment_method_required') ||
    lowerDetail.includes('balance is insufficient') ||
    lowerDetail.includes('model_locked') ||
    lowerDetail.includes('need a subscription')
  ) {
    if (lowerUrl.includes('mistral.ai')) {
      return `Plan o suscripción requerida en Mistral (HTTP ${status}): esta cuenta aún no tiene activado un plan o presupuesto de API. Entra en admin.mistral.ai (Billing / Subscriptions) para activar un plan o añadir presupuesto, o usa otro proveedor como Groq o Gemini. (${detail})`;
    }
    if (lowerUrl.includes('sambanova.ai')) {
      return `Método de pago o créditos requeridos en SambaNova (HTTP ${status}): SambaNova Cloud requiere añadir un método de pago o saldo activo en cloud.sambanova.ai/plans/billing. Si buscas uso gratuito, cambia a Groq, Gemini o Pollinations. (${detail})`;
    }
    if (lowerUrl.includes('siliconflow.')) {
      return `Saldo insuficiente en SiliconFlow (HTTP ${status}): esta cuenta no tiene créditos activos para este modelo. Recarga saldo en cloud.siliconflow.com o usa proveedores gratuitos como Groq, Gemini o Pollinations. (${detail})`;
    }
    if (lowerUrl.includes('scaleway.ai')) {
      return `Modelo bloqueado o saldo requerido en Scaleway (HTTP ${status}): Scaleway Generative APIs deshabilitó este modelo por límite o falta de facturación activa. Revisa console.scaleway.com o cambia a Groq, Gemini, OpenRouter o Cohere. (${detail})`;
    }
    return `Saldo o suscripción requerida (HTTP ${status}): esta cuenta no tiene créditos o plan activo para usar la API. Activa un plan/saldo en el proveedor o cambia a otra API Key. (${detail})`;
  }
  if (
    status === 429 ||
    lowerDetail.includes('rate_limit') ||
    lowerDetail.includes('insufficient_quota') ||
    lowerDetail.includes('quota') ||
    lowerDetail.includes('credit')
  ) {
    return `Cuota o límite agotado (HTTP ${status}): esta API Key alcanzó su límite de uso o créditos. Cambia a otra API Key para continuar. (${detail})`;
  }
  if (status === 503 || status === 502 || status === 504) {
    return `Saturación temporal en los servidores del proveedor (HTTP ${status}). Es un pico momentáneo de demanda; inténtalo de nuevo en unos segundos. (${detail})`;
  }
  if (lowerDetail.includes('model_terms_required')) {
    return `Este modelo requiere aceptar términos adicionales en la consola del proveedor (o no es un modelo de chat estándar).${lowerUrl.includes('groq.com') ? ' Para chat en Groq te recomendamos usar "openai/gpt-oss-120b" o "openai/gpt-oss-20b".' : ''} (${detail})`;
  }
  if (
    lowerDetail.includes('model_not_found') ||
    lowerDetail.includes('invalid_model') ||
    lowerDetail.includes('model does not exist') ||
    lowerDetail.includes('requested model is not available') ||
    lowerDetail.includes('is not compatible with this api') ||
    (status === 404 && lowerDetail.includes('model'))
  ) {
    if (lowerUrl.includes('groq.com')) {
      return `El modelo seleccionado no existe o fue retirado en Groq. Pulsa "Ver modelos" o usa "openai/gpt-oss-120b". (${detail})`;
    }
    if (lowerUrl.includes('mistral.ai')) {
      return `El modelo seleccionado no sirve para chat o no es válido en Mistral (ej. modelos OCR o de audio). Pulsa "Ver modelos" o usa "mistral-small-latest". (${detail})`;
    }
    if (lowerUrl.includes('cohere.ai')) {
      return `El modelo seleccionado no es compatible con chat en Cohere (ej. modelos parse, embed o rerank). Pulsa "Ver modelos" o usa "command-a-03-2025". (${detail})`;
    }
    if (lowerUrl.includes('deepseek.com')) {
      return `El modelo seleccionado no existe o fue retirado en DeepSeek. Usa "deepseek-flash" o "deepseek-v4-pro". (${detail})`;
    }
    if (lowerUrl.includes('cerebras.ai')) {
      return `El modelo seleccionado no existe o fue retirado en Cerebras. Pulsa "Ver modelos" o usa "gpt-oss-120b". (${detail})`;
    }
    if (lowerUrl.includes('siliconflow.')) {
      return `El modelo seleccionado no existe o no está activo en SiliconFlow. Pulsa "Ver modelos" para elegir uno disponible o usa "Qwen/Qwen3-8B". (${detail})`;
    }
    if (lowerUrl.includes('pollinations.ai')) {
      return `El modelo seleccionado no está disponible para chat en Pollinations. Pulsa "Ver modelos" o usa "openai" / "openai-fast". (${detail})`;
    }
    return `Modelo inválido o no compatible con chat (HTTP ${status}). Pulsa "Ver modelos" para elegir uno activo. (${detail})`;
  }
  return `Error HTTP ${status}: ${detail}`;
}

function detectPollinationsBalanceError(url: string, text: string): string | null {
  if (!url.toLowerCase().includes('pollinations.ai')) return null;
  if (
    /(that is more than your balance|enter\.pollinations\.ai\/top-up|this request needs about \$)/i.test(
      text
    )
  ) {
    return 'Saldo de Pollinations insuficiente para este modelo (requiere créditos Pollen en enter.pollinations.ai). Cambia al modelo gratuito "openai" u "openai-fast" o usa otro proveedor como Groq o Gemini.';
  }
  return null;
}

async function readUpstreamJson<T>(res: Response, providerName: string): Promise<T> {
  const raw = await res.text();
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(`${providerName} devolvió una respuesta vacía (HTTP ${res.status}).`);
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    if (trimmed.startsWith('<')) {
      throw new Error(
        `${providerName} devolvió HTML en lugar de JSON (HTTP ${res.status}). Verifica que el Endpoint sea correcto.`
      );
    }
    throw new Error(
      `${providerName} devolvió una respuesta que no es JSON válido: ${trimmed.slice(0, 180)}`
    );
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 28_000,
  externalSignal?: AbortSignal
): Promise<Response> {
  throwIfAborted(externalSignal);
  const { controller, timedOut, cleanup } = createLinkedController(
    timeoutMs,
    externalSignal
  );
  try {
    return await safeFetch(
      url,
      { ...init, signal: controller.signal },
      { allowLocal: isLocalLoopbackUrl(url), allowRedirects: false }
    );
  } catch (err: unknown) {
    if (externalSignal?.aborted) {
      throw new Error('Solicitud cancelada por el usuario.');
    }
    if (timedOut() || (err instanceof Error && err.name === 'AbortError')) {
      throw new Error(
        `Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s). El proveedor tardó demasiado en responder.`
      );
    }
    throw new Error(
      `Error de conexión: ${redactSecrets(err instanceof Error ? err.message : String(err))}`
    );
  } finally {
    cleanup();
  }
}

async function readWithIdleTimeout<T>(
  promise: Promise<T>,
  idleTimeoutMs: number,
  externalSignal?: AbortSignal
): Promise<T> {
  throwIfAborted(externalSignal);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error(
              `El stream del proveedor dejó de responder durante ${Math.round(idleTimeoutMs / 1000)}s.`
            )
          );
        }, idleTimeoutMs);
        if (externalSignal) {
          onAbort = () => {
            if (timer) clearTimeout(timer);
            reject(new Error('Solicitud cancelada por el usuario.'));
          };
          externalSignal.addEventListener('abort', onAbort, { once: true });
        }
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (externalSignal && onAbort) {
      externalSignal.removeEventListener('abort', onAbort);
    }
  }
}

async function* iterateLines(
  body: ReadableStream<Uint8Array> | null,
  idleTimeoutMs = 28_000,
  externalSignal?: AbortSignal
): AsyncGenerator<string> {
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await readWithIdleTimeout(
        reader.read(),
        idleTimeoutMs,
        externalSignal
      );
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        yield line.trim();
      }
    }
    const tail = buffer.trim();
    if (tail) yield tail;
  } finally {
    reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// --- Provider Clients ---

function createGeminiClient(apiKey: string, validatedUrl: string) {
  const cleanUrl = validatedUrl.trim().replace(/\/+$/, '');
  const versionMatch = cleanUrl.match(/\/(v1alpha|v1beta|v1)$/i);
  const apiVersion = versionMatch ? versionMatch[1].toLowerCase() : 'v1beta';
  const baseWithoutVersion = versionMatch
    ? cleanUrl.slice(0, -versionMatch[0].length)
    : cleanUrl;
  const isGoogleDefaultHost =
    !baseWithoutVersion ||
    baseWithoutVersion === 'https://generativelanguage.googleapis.com';

  return new GoogleGenAI({
    apiKey,
    apiVersion,
    httpOptions: {
      ...(isGoogleDefaultHost ? {} : { baseUrl: baseWithoutVersion }),
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeConversationMessages(
  messages: ChatMessageInput[]
): ChatMessageInput[] {
  const systemParts: string[] = [];
  const chatTurns: ChatMessageInput[] = [];

  for (const msg of messages) {
    const content = String(msg.content || '').trim();
    const images = msg.images && msg.images.length > 0 ? msg.images : undefined;
    if (!content && !images) continue;

    if (msg.role === 'system') {
      if (content) systemParts.push(content);
      continue;
    }

    const last = chatTurns[chatTurns.length - 1];
    if (last && last.role === msg.role) {
      last.content = [last.content, content].filter(Boolean).join('\n\n');
      if (images) {
        last.images = [...(last.images || []), ...images];
      }
    } else {
      chatTurns.push({
        role: msg.role,
        content,
        ...(images ? { images: [...images] } : {}),
      });
    }
  }

  if (chatTurns.length > 0 && chatTurns[0].role === 'assistant') {
    chatTurns.unshift({
      role: 'user',
      content: '[Contexto previo de la conversación activa]',
    });
  }

  const normalized: ChatMessageInput[] = [];
  if (systemParts.length > 0) {
    normalized.push({ role: 'system', content: systemParts.join('\n\n') });
  }
  normalized.push(...chatTurns);
  return normalized;
}

function buildGeminiSdkArgs(
  model: string,
  messages: ChatMessageInput[],
  abortSignal?: AbortSignal
) {
  const systemTexts: string[] = [];
  const contents: Array<{
    role: 'user' | 'model';
    parts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
    >;
  }> = [];
  for (const msg of normalizeConversationMessages(messages)) {
    const text = String(msg.content || '');
    const images = msg.images || [];
    if (!text && images.length === 0) continue;
    if (msg.role === 'system') {
      if (text) systemTexts.push(text);
    } else {
      const parts: Array<
        | { text: string }
        | { inlineData: { mimeType: string; data: string } }
      > = [];
      for (const img of images) {
        parts.push({
          inlineData: { mimeType: img.mimeType, data: img.base64 },
        });
      }
      if (text) parts.push({ text });
      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts,
      });
    }
  }
  if (contents.length === 0) {
    contents.push({ role: 'user', parts: [{ text: '' }] });
  }
  const config: { systemInstruction?: string; abortSignal?: AbortSignal } = {};
  if (systemTexts.length > 0) {
    config.systemInstruction = systemTexts.join('\n\n');
  }
  if (abortSignal) {
    config.abortSignal = abortSignal;
  }
  return {
    model: model.replace(/^models\//, ''),
    contents,
    config: Object.keys(config).length > 0 ? config : undefined,
  };
}

function isInteractionsOnlyError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.toLowerCase().includes('interactions api');
}

function isInteractionsModelName(model: string): boolean {
  const clean = model.replace(/^models\//, '').trim().toLowerCase();
  return (
    clean.startsWith('deep-research') ||
    clean.startsWith('antigravity') ||
    clean.includes('gemini-omni')
  );
}

function buildGeminiInteractionPayload(
  model: string,
  messages: ChatMessageInput[]
) {
  const cleanModel = model.replace(/^models\//, '').trim();
  const systemTexts: string[] = [];
  const turns: string[] = [];
  const lastMsg = messages[messages.length - 1];

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    const text = String(msg.content || '').trim();
    if (!text) continue;
    if (msg.role === 'system') {
      systemTexts.push(text);
    } else if (messages.length > 1) {
      const label = msg.role === 'assistant' ? 'Asistente' : 'Usuario';
      turns.push(`${label}: ${text}`);
    } else {
      turns.push(text);
    }
  }

  const promptText = turns.join('\n\n') || String(lastMsg?.content || '');
  const images = lastMsg?.images || [];
  const input =
    images.length > 0
      ? [
          ...images.map((img) => ({
            type: 'image' as const,
            data: img.base64,
            mime_type: img.mimeType,
          })),
          ...(promptText ? [{ type: 'text' as const, text: promptText }] : []),
        ]
      : promptText;

  const lower = cleanModel.toLowerCase();
  const isAgent =
    lower.startsWith('deep-research') || lower.startsWith('antigravity');

  if (isAgent) {
    return {
      agent: cleanModel,
      input,
      ...(lower.startsWith('antigravity') ? { environment: 'remote' } : {}),
      ...(systemTexts.length
        ? { system_instruction: systemTexts.join('\n\n') }
        : {}),
    };
  }

  return {
    model: cleanModel,
    input,
    ...(systemTexts.length
      ? { system_instruction: systemTexts.join('\n\n') }
      : {}),
  };
}

async function callGeminiInteractionsChat(
  ai: GoogleGenAI,
  model: string,
  messages: ChatMessageInput[]
): Promise<string> {
  const payload = buildGeminiInteractionPayload(model, messages);
  const interaction = await ai.interactions.create(
    payload as Parameters<typeof ai.interactions.create>[0]
  );
  let fullOutput = '';
  const steps = (
    interaction as {
      steps?: Array<{
        type?: string;
        content?: Array<{ type?: string; text?: string }>;
      }>;
      output_text?: string | null;
    }
  ).steps;
  if (Array.isArray(steps)) {
    for (const step of steps) {
      if (step.type === 'model_output' && Array.isArray(step.content)) {
        for (const c of step.content) {
          if (c.type === 'text' && c.text) {
            fullOutput += c.text;
          }
        }
      }
    }
  }
  const finalOutput =
    fullOutput ||
    String((interaction as { output_text?: string | null }).output_text || '');
  if (!finalOutput.trim()) {
    throw new Error('Gemini Interactions devolvió una respuesta vacía.');
  }
  return finalOutput;
}

async function* streamGeminiInteractions(
  ai: GoogleGenAI,
  model: string,
  messages: ChatMessageInput[]
): AsyncGenerator<string> {
  const payload = {
    ...buildGeminiInteractionPayload(model, messages),
    stream: true,
  };
  const stream = await ai.interactions.create(
    payload as Parameters<typeof ai.interactions.create>[0]
  );
  let emitted = false;
  for await (const event of stream as AsyncIterable<{
    event_type?: string;
    delta?: { type?: string; text?: string };
  }>) {
    if (
      event.event_type === 'step.delta' &&
      event.delta?.type === 'text' &&
      event.delta.text
    ) {
      emitted = true;
      yield event.delta.text;
    }
  }
  if (!emitted) {
    throw new Error('Gemini Interactions devolvió un stream vacío.');
  }
}

function toAnthropicMessages(messages: ChatMessageInput[]) {
  const systemTexts: string[] = [];
  const filtered: Array<{
    role: 'user' | 'assistant';
    content:
      | string
      | Array<
          | { type: 'text'; text: string }
          | {
              type: 'image';
              source: { type: 'base64'; media_type: string; data: string };
            }
        >;
  }> = [];
  for (const m of normalizeConversationMessages(messages)) {
    if (m.role === 'system') {
      if (m.content.trim()) systemTexts.push(m.content);
    } else if (m.images && m.images.length > 0) {
      const blocks: Array<
        | { type: 'text'; text: string }
        | {
            type: 'image';
            source: { type: 'base64'; media_type: string; data: string };
          }
      > = m.images.map((img) => ({
        type: 'image',
        source: {
          type: 'base64',
          media_type: img.mimeType,
          data: img.base64,
        },
      }));
      if (m.content) blocks.push({ type: 'text', text: m.content });
      filtered.push({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: blocks,
      });
    } else {
      filtered.push({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      });
    }
  }
  return { systemTexts, filtered };
}

function toOpenAIMessages(messages: ChatMessageInput[]) {
  return normalizeConversationMessages(messages).map((m) => {
    if (m.images && m.images.length > 0 && m.role === 'user') {
      return {
        role: m.role,
        content: [
          { type: 'text', text: m.content },
          ...m.images.map((img) => ({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
          })),
        ],
      };
    }
    return { role: m.role, content: m.content };
  });
}

function toOllamaMessages(messages: ChatMessageInput[]) {
  return normalizeConversationMessages(messages).map((m) => ({
    role: m.role,
    content: m.content,
    ...(m.images && m.images.length > 0
      ? { images: m.images.map((img) => img.base64) }
      : {}),
  }));
}

function isZeroLimitFreeTierMessage(msg: string): boolean {
  return (
    /limit:\s*0\b/i.test(msg) &&
    (/free_tier|freetier|free tier/i.test(msg) || msg.includes('429'))
  );
}

function isGeminiModelUnavailableError(msg: string): boolean {
  const lower = String(msg || '').toLowerCase();
  return (
    lower.includes('not_found') ||
    lower.includes('is not found') ||
    lower.includes('no longer available') ||
    lower.includes('is not supported for generatecontent') ||
    (lower.includes('404') && lower.includes('models/'))
  );
}

function extractSuggestedGeminiReplacement(msg: string): string | null {
  const match = String(msg || '').match(
    /use\s+(?:models\/)?(gemini-[a-z0-9.-]+)/i
  );
  return match ? match[1].trim() : null;
}

function buildGeminiFallbackModels(
  cleanModel: string,
  errMsg: string
): string[] {
  const candidates: string[] = [];
  const pushUnique = (candidate: string | null | undefined) => {
    const clean = String(candidate || '').replace(/^models\//, '').trim();
    if (!clean || clean === cleanModel || candidates.includes(clean)) return;
    candidates.push(clean);
  };

  if (cleanModel === 'gemini-4-hydrogen') {
    pushUnique('gemini-3.5-flash-lite');
  } else {
    pushUnique('gemini-3.5-flash-lite');
    pushUnique('gemini-4-hydrogen');
  }

  const suggested = extractSuggestedGeminiReplacement(errMsg);
  if (suggested && !suggested.toLowerCase().includes('nano-banana')) {
    pushUnique(suggested);
  }
  return candidates;
}

function formatGeminiError(err: unknown, modelName?: string): Error {
  const msg = err instanceof Error ? err.message : String(err);
  const cleanModel = (modelName || '').replace(/^models\//, '').trim();
  if (isZeroLimitFreeTierMessage(msg)) {
    return new Error(
      `El modelo "${cleanModel || 'seleccionado'}" tiene límite 0 en el plan gratuito de Gemini (requiere plan de pago / facturación habilitada). Para usar Gemini GRATIS sin pagar, cambia el modelo a "gemini-3.5-flash-lite" o "gemini-4-hydrogen" en Proveedores. (${msg})`
    );
  }
  if (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('429') ||
    msg.toLowerCase().includes('quota')
  ) {
    return new Error(
      `Cuota agotada en Gemini (429): esta API Key alcanzó su límite gratuito por minuto o día. Cambia a otra API Key o espera a que se reinicie el límite. (${msg})`
    );
  }
  if (isTransientHighDemandError(msg)) {
    return new Error(
      `Saturación temporal en Gemini (503): el modelo "${cleanModel || 'seleccionado'}" tiene alta demanda en este momento. Tu API Key está bien; vuelve a intentar en unos segundos o prueba con "gemini-4-hydrogen". (${msg})`
    );
  }
  if (msg.includes('API_KEY_INVALID') || msg.includes('API key not valid')) {
    return new Error(
      'API Key de Gemini inválida o no configurada. Verifica GEMINI_API_KEY en Settings > Secrets o ingresa una clave válida en la pestaña Proveedores.'
    );
  }
  if (msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return new Error(
      `Permiso denegado en Gemini (403). Verifica tu API Key en Settings > Secrets o en Proveedores. ${msg}`
    );
  }
  if (msg.toLowerCase().includes('interactions api')) {
    return new Error(
      `Este modelo solo soporta la Interactions API de Gemini y no chat estándar. Selecciona un modelo de chat como "gemini-3.5-flash-lite" o "gemini-4-hydrogen" en Proveedores. (${msg})`
    );
  }
  if (msg.includes('NOT_FOUND') || msg.includes('is not found') || msg.includes('no longer available')) {
    return new Error(
      `Modelo no disponible en Gemini (404). Pulsa "Ver modelos" o usa un modelo activo como "gemini-3.5-flash-lite" o "gemini-4-hydrogen". (${msg})`
    );
  }
  return err instanceof Error ? err : new Error(msg);
}

export function getSameProviderFallbackModel(
  url: string,
  currentModel: string,
  triedModels: Set<string>,
  freeModeOnly = false
): string | null {
  const lowerUrl = String(url || '').toLowerCase();
  let pool: string[] = [];
  if (lowerUrl.includes('groq.com')) {
    pool = [
      'llama-3.3-70b-versatile',
      'openai/gpt-oss-120b',
      'llama-3.1-8b-instant',
      'openai/gpt-oss-20b',
    ];
  } else if (lowerUrl.includes('openrouter.ai')) {
    pool = ['openrouter/free'];
  } else if (lowerUrl.includes('nvidia.com')) {
    pool = [
      'meta/llama-3.3-70b-instruct',
      'nvidia/llama-3.1-nemotron-70b-instruct',
    ];
  } else if (lowerUrl.includes('sambanova.ai') && !freeModeOnly) {
    pool = ['GLM-5.3', 'Meta-Llama-3.3-70B-Instruct'];
  } else if (
    (lowerUrl.includes('siliconflow.com') || lowerUrl.includes('siliconflow.cn')) &&
    !freeModeOnly
  ) {
    pool = ['Qwen/Qwen3-8B', 'Qwen/Qwen2.5-7B-Instruct'];
  } else if (lowerUrl.includes('mistral.ai') && !freeModeOnly) {
    pool = ['mistral-small-latest', 'mistral-medium-latest'];
  } else if (lowerUrl.includes('cerebras.ai') && !freeModeOnly) {
    pool = ['gpt-oss-120b', 'llama3.1-8b'];
  } else if (lowerUrl.includes('gen.pollinations.ai')) {
    pool = ['openai', 'openai-fast', 'mistral'];
  }

  for (const candidate of pool) {
    if (candidate !== currentModel && !triedModels.has(candidate)) {
      return candidate;
    }
  }
  return null;
}

function isModelCapacityOrRateError(status: number, detail: string): boolean {
  const lower = String(detail || '').toLowerCase();
  return (
    status === 413 ||
    status === 429 ||
    lower.includes('rate_limit') ||
    lower.includes('rate limit') ||
    lower.includes('tokens per minute') ||
    lower.includes('request too large') ||
    lower.includes('payload too large') ||
    lower.includes('context_length_exceeded')
  );
}

interface CallTelemetryCapture {
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
  onHeaders?: (headers: Headers) => void;
}

async function callProviderChat(
  name: string,
  config: ProviderConfig,
  messages: ChatMessageInput[],
  externalSignal?: AbortSignal,
  resolvedModelRef?: { model: string },
  freeModeOnly = false,
  telemetryRef?: CallTelemetryCapture
): Promise<string> {
  if (resolvedModelRef) resolvedModelRef.model = config.model;
  throwIfAborted(externalSignal);
  const ptype = resolveProviderType(name, config);
  const validatedUrl = await assertSafeOutboundUrl(
    config.url,
    ptype === 'ollama'
  );

  const cleanKey = sanitizeApiKey(config.key);

  if (
    ptype !== 'ollama' &&
    !isLocalLoopbackUrl(validatedUrl) &&
    !isKeyOptionalRemoteUrl(validatedUrl) &&
    !cleanKey
  ) {
    throw new Error(`Configuración incompleta: ${name}`);
  }

  if (ptype === 'gemini') {
    const ai = createGeminiClient(cleanKey, validatedUrl);
    if (isInteractionsModelName(config.model)) {
      try {
        return await readWithIdleTimeout(
          callGeminiInteractionsChat(ai, config.model, messages),
          30_000,
          externalSignal
        );
      } catch (err: unknown) {
        throw formatGeminiError(err, config.model);
      }
    }
    const { controller, cleanup } = createLinkedController(28_000, externalSignal);
    try {
      const response = await ai.models.generateContent(
        buildGeminiSdkArgs(config.model, messages, controller.signal)
      );
      if (telemetryRef && response.usageMetadata) {
        telemetryRef.usage = {
          inputTokens: response.usageMetadata.promptTokenCount,
          outputTokens: response.usageMetadata.candidatesTokenCount,
          totalTokens: response.usageMetadata.totalTokenCount,
        };
      }
      const text = response.text || '';
      if (!text.trim()) throw new Error('Gemini devolvió una respuesta vacía.');
      return text;
    } catch (err: unknown) {
      throwIfAborted(externalSignal);
      const errMsg = err instanceof Error ? err.message : String(err);
      const cleanModel = config.model.replace(/^models\//, '');
      const shouldFallback =
        isGeminiModelUnavailableError(errMsg) ||
        isTransientHighDemandError(errMsg) ||
        isZeroLimitFreeTierMessage(errMsg) ||
        errMsg.includes('429') ||
        errMsg.includes('RESOURCE_EXHAUSTED') ||
        cleanModel.toLowerCase().includes('nano-banana');
      if (shouldFallback) {
        const fallbackCandidates = buildGeminiFallbackModels(cleanModel, errMsg);
        let lastFallbackErr: unknown = err;
        let lastFallbackModel = cleanModel;
        for (const fbModel of fallbackCandidates) {
          throwIfAborted(externalSignal);
          if (isTransientHighDemandError(errMsg)) {
            await sleep(500, externalSignal);
          }
          const { controller: fbCtrl, cleanup: fbClean } = createLinkedController(
            24_000,
            externalSignal
          );
          try {
            const fallbackRes = await ai.models.generateContent(
              buildGeminiSdkArgs(fbModel, messages, fbCtrl.signal)
            );
            const fallbackText = fallbackRes.text || '';
            if (fallbackText.trim()) {
              if (resolvedModelRef) resolvedModelRef.model = fbModel;
              if (telemetryRef && fallbackRes.usageMetadata) {
                telemetryRef.usage = {
                  inputTokens: fallbackRes.usageMetadata.promptTokenCount,
                  outputTokens: fallbackRes.usageMetadata.candidatesTokenCount,
                  totalTokens: fallbackRes.usageMetadata.totalTokenCount,
                };
              }
              return fallbackText;
            }
          } catch (fallbackErr: unknown) {
            throwIfAborted(externalSignal);
            lastFallbackErr = fallbackErr;
            lastFallbackModel = fbModel;
            const fbMsg =
              fallbackErr instanceof Error
                ? fallbackErr.message
                : String(fallbackErr);
            if (
              isGeminiModelUnavailableError(fbMsg) ||
              isTransientHighDemandError(fbMsg) ||
              isZeroLimitFreeTierMessage(fbMsg) ||
              fbMsg.includes('429') ||
              fbMsg.includes('RESOURCE_EXHAUSTED')
            ) {
              continue;
            }
            throw formatGeminiError(fallbackErr, fbModel);
          } finally {
            fbClean();
          }
        }
        if (lastFallbackErr !== err) {
          throw formatGeminiError(lastFallbackErr, lastFallbackModel);
        }
      }
      if (isInteractionsOnlyError(err)) {
        try {
          return await readWithIdleTimeout(
            callGeminiInteractionsChat(ai, config.model, messages),
            30_000,
            externalSignal
          );
        } catch (interErr: unknown) {
          throw formatGeminiError(interErr, config.model);
        }
      }
      throw formatGeminiError(err, config.model);
    } finally {
      cleanup();
    }
  }

  if (ptype === 'anthropic') {
    const { systemTexts, filtered } = toAnthropicMessages(messages);
    const payload: Record<string, unknown> = {
      model: config.model,
      max_tokens: 4096,
      messages: filtered.length ? filtered : [{ role: 'user', content: '' }],
    };
    if (systemTexts.length > 0) {
      payload.system = systemTexts.join('\n\n');
    }
    const maxAttempts = 2;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const res = await fetchWithTimeout(
        validatedUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'x-api-key': cleanKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify(payload),
        },
        28_000,
        externalSignal
      );
      telemetryRef?.onHeaders?.(res.headers);
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 500);
        if (res.status === 401 || res.status === 403) {
          throw new Error(formatAuthError(res.status, detail, name, validatedUrl));
        }
        if (
          (res.status === 502 || res.status === 503 || res.status === 504 || res.status === 529) &&
          attempt + 1 < maxAttempts
        ) {
          await sleep(750, externalSignal);
          continue;
        }
        throw new Error(`Error HTTP ${res.status}: ${detail}`);
      }
      const json = await readUpstreamJson<{
        content?: Array<{ type?: string; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      }>(res, name);
      if (telemetryRef && json.usage) {
        const inp = json.usage.input_tokens ?? 0;
        const out = json.usage.output_tokens ?? 0;
        if (inp > 0 || out > 0) {
          telemetryRef.usage = { inputTokens: inp, outputTokens: out, totalTokens: inp + out };
        }
      }
      const text = (json.content || [])
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('');
      if (!text.trim()) throw new Error('Anthropic devolvió una respuesta vacía.');
      return text;
    }
  }

  if (ptype === 'ollama') {
    const res = await fetchWithTimeout(
      validatedUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model: config.model,
          messages: toOllamaMessages(messages),
          stream: false,
        }),
      },
      90_000,
      externalSignal
    );
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 500);
      throw new Error(`Error HTTP ${res.status} en Ollama: ${detail}`);
    }
    const json = await readUpstreamJson<{
      message?: { content?: string };
      prompt_eval_count?: number;
      eval_count?: number;
    }>(
      res,
      name
    );
    if (telemetryRef && (json.prompt_eval_count || json.eval_count)) {
      const inp = json.prompt_eval_count ?? 0;
      const out = json.eval_count ?? 0;
      telemetryRef.usage = { inputTokens: inp, outputTokens: out, totalTokens: inp + out };
    }
    const text = json.message?.content || '';
    if (!text.trim()) throw new Error('Ollama devolvió una respuesta vacía.');
    return text;
  }

  // openai_compatible (with automatic retry/fallback on transient 502/503/504, OpenRouter :free 429, and NVIDIA/reasoning params)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (cleanKey) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }
  const lowerUrl = validatedUrl.toLowerCase();
  const isGroq = lowerUrl.includes('groq.com');
  const isOpenRouter = lowerUrl.includes('openrouter.ai');
  const isMistral = lowerUrl.includes('mistral.ai');
  const isCohere = lowerUrl.includes('cohere.ai');
  const isPollinations = lowerUrl.includes('pollinations.ai');
  const isNvidia = lowerUrl.includes('nvidia.com');
  let activeModel = config.model;
  const triedModels = new Set<string>([activeModel]);
  let omitReasoningBudget = false;
  const maxAttempts = 4;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    throwIfAborted(externalSignal);
    if (resolvedModelRef) resolvedModelRef.model = activeModel;
    const isReasoning = /reasoning|deepseek-r1|qwq|gpt-oss/i.test(activeModel);
    const bodyObj: Record<string, unknown> = {
      model: activeModel,
      messages: toOpenAIMessages(messages),
    };
    if (isNvidia || isReasoning) {
      bodyObj.max_tokens = 16384;
    }
    if (isNvidia && /reasoning/i.test(activeModel)) {
      bodyObj.temperature = 0.6;
      bodyObj.top_p = 0.95;
      if (!omitReasoningBudget) {
        bodyObj.reasoning_budget = 4096;
      }
    }
    const timeoutMs = isNvidia || isReasoning ? 60_000 : 28_000;
    const res = await fetchWithTimeout(
      validatedUrl,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyObj),
      },
      timeoutMs,
      externalSignal
    );
    telemetryRef?.onHeaders?.(res.headers);
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 500);
      if (res.status === 401 || res.status === 403) {
        throw new Error(formatAuthError(res.status, detail, name, validatedUrl));
      }
      const lowerDetail = detail.toLowerCase();
      if (
        res.status === 400 &&
        !omitReasoningBudget &&
        lowerDetail.includes('reasoning_budget') &&
        attempt + 1 < maxAttempts
      ) {
        omitReasoningBudget = true;
        continue;
      }
      const isTransientStatus =
        res.status === 502 || res.status === 503 || res.status === 504;
      const isSharedFree429 =
        isOpenRouter &&
        res.status === 429 &&
        isSharedUpstreamFreePoolError(detail);
      const isMistralInvalidModel =
        isMistral &&
        res.status === 400 &&
        activeModel !== 'mistral-small-latest' &&
        (lowerDetail.includes('invalid_model') ||
          lowerDetail.includes('invalid model'));

      if (isMistralInvalidModel && attempt + 1 < maxAttempts) {
        activeModel = 'mistral-small-latest';
        triedModels.add(activeModel);
        continue;
      }
      const isCohereInvalidModel =
        isCohere &&
        res.status === 400 &&
        activeModel !== 'command-a-03-2025' &&
        (lowerDetail.includes('is not compatible with this api') ||
          lowerDetail.includes('invalid_model') ||
          lowerDetail.includes('invalid model') ||
          lowerDetail.includes('model_not_found'));

      if (isCohereInvalidModel && attempt + 1 < maxAttempts) {
        activeModel = 'command-a-03-2025';
        triedModels.add(activeModel);
        continue;
      }
      const isPollinationsInvalidModel =
        isPollinations &&
        res.status === 400 &&
        activeModel !== 'openai' &&
        (lowerDetail.includes('invalid_model') ||
          lowerDetail.includes('requested model is not available'));

      if (isPollinationsInvalidModel && attempt + 1 < maxAttempts) {
        activeModel = 'openai';
        triedModels.add(activeModel);
        continue;
      }
      const isCapacityOrRate = isModelCapacityOrRateError(res.status, detail);
      if (
        attempt + 1 < maxAttempts &&
        (isTransientStatus || isSharedFree429 || isCapacityOrRate)
      ) {
        const nextModel = getSameProviderFallbackModel(
          validatedUrl,
          activeModel,
          triedModels,
          freeModeOnly
        );
        if (isSharedFree429 && activeModel !== 'openrouter/free') {
          activeModel = 'openrouter/free';
          triedModels.add(activeModel);
        } else if (nextModel) {
          activeModel = nextModel;
          triedModels.add(activeModel);
        } else if (!isTransientStatus && !isSharedFree429) {
          throw new Error(
            formatOpenAICompatibleHttpError(res.status, detail, validatedUrl)
          );
        }
        if (resolvedModelRef) resolvedModelRef.model = activeModel;
        if (res.status !== 413) {
          await sleep(attempt === 0 ? 450 : 900, externalSignal);
        }
        continue;
      }
      throw new Error(formatOpenAICompatibleHttpError(res.status, detail, validatedUrl));
    }
    const json = await readUpstreamJson<{
      choices?: Array<{
        message?: {
          content?: string | null;
          reasoning_content?: string | null;
          reasoning?: string | null;
        };
      }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      };
      error?: { message?: string; code?: number };
    }>(res, name);
    if (json.error) {
      const errDetail = JSON.stringify(json.error).slice(0, 500);
      const errStatus = Number(json.error.code || 502);
      const isSharedFree429 =
        isOpenRouter && isSharedUpstreamFreePoolError(errDetail);
      if (attempt + 1 < maxAttempts && (errStatus >= 500 || isSharedFree429)) {
        if (isSharedFree429 && activeModel !== 'openrouter/free') {
          activeModel = 'openrouter/free';
        }
        await sleep(attempt === 0 ? 750 : 1300, externalSignal);
        continue;
      }
      throw new Error(
        formatOpenAICompatibleHttpError(errStatus, errDetail, validatedUrl)
      );
    }
    if (telemetryRef && json.usage) {
      const inp = json.usage.prompt_tokens ?? 0;
      const out = json.usage.completion_tokens ?? 0;
      const tot = json.usage.total_tokens ?? inp + out;
      if (inp > 0 || out > 0 || tot > 0) {
        telemetryRef.usage = { inputTokens: inp, outputTokens: out, totalTokens: tot };
      }
    }
    const msg = json.choices?.[0]?.message;
    const rawContent =
      typeof msg?.content === 'string' && msg.content.trim()
        ? msg.content
        : typeof msg?.reasoning_content === 'string' && msg.reasoning_content.trim()
          ? msg.reasoning_content
          : typeof msg?.reasoning === 'string' && msg.reasoning.trim()
            ? msg.reasoning
            : '';
    if (!rawContent.trim()) {
      throw new Error('El proveedor devolvió una respuesta vacía.');
    }
    const polliBalanceErr = detectPollinationsBalanceError(validatedUrl, rawContent);
    if (polliBalanceErr) {
      throw new Error(polliBalanceErr);
    }
    if (resolvedModelRef) resolvedModelRef.model = activeModel;
    return rawContent;
  }
  throw new Error('El proveedor no pudo completar la solicitud.');
}

async function* iterateGeminiWithIdleTimeout(
  stream: AsyncIterable<{
    text?: string;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      totalTokenCount?: number;
    };
  }>,
  idleTimeoutMs = 25_000,
  externalSignal?: AbortSignal,
  telemetryRef?: CallTelemetryCapture
): AsyncGenerator<string> {
  const iterator = stream[Symbol.asyncIterator]();
  try {
    while (true) {
      const next = await readWithIdleTimeout(
        iterator.next(),
        idleTimeoutMs,
        externalSignal
      );
      if (next.done) break;
      if (telemetryRef && next.value?.usageMetadata) {
        telemetryRef.usage = {
          inputTokens: next.value.usageMetadata.promptTokenCount,
          outputTokens: next.value.usageMetadata.candidatesTokenCount,
          totalTokens: next.value.usageMetadata.totalTokenCount,
        };
      }
      const text = next.value?.text;
      if (text) yield text;
    }
  } finally {
    await iterator.return?.().catch(() => {});
  }
}

async function* callProviderStream(
  name: string,
  config: ProviderConfig,
  messages: ChatMessageInput[],
  externalSignal?: AbortSignal,
  resolvedModelRef?: { model: string },
  freeModeOnly = false,
  telemetryRef?: CallTelemetryCapture
): AsyncGenerator<string> {
  if (resolvedModelRef) resolvedModelRef.model = config.model;
  throwIfAborted(externalSignal);
  const ptype = resolveProviderType(name, config);
  const validatedUrl = await assertSafeOutboundUrl(
    config.url,
    ptype === 'ollama'
  );
  const cleanKey = sanitizeApiKey(config.key);

  if (
    ptype !== 'ollama' &&
    !isLocalLoopbackUrl(validatedUrl) &&
    !isKeyOptionalRemoteUrl(validatedUrl) &&
    !cleanKey
  ) {
    throw new Error(`Configuración incompleta: ${name}`);
  }

  if (ptype === 'gemini') {
    const ai = createGeminiClient(cleanKey, validatedUrl);
    if (isInteractionsModelName(config.model)) {
      try {
        yield* streamGeminiInteractions(ai, config.model, messages);
        return;
      } catch (err: unknown) {
        throw formatGeminiError(err, config.model);
      }
    }
    let emitted = false;
    const { controller, timedOut, cleanup } = createLinkedController(
      35_000,
      externalSignal
    );
    try {
      const stream = await readWithIdleTimeout(
        ai.models.generateContentStream(
          buildGeminiSdkArgs(config.model, messages, controller.signal)
        ),
        22_000,
        externalSignal
      );
      for await (const text of iterateGeminiWithIdleTimeout(
        stream,
        25_000,
        externalSignal,
        telemetryRef
      )) {
        emitted = true;
        yield text;
      }
      if (!emitted) throw new Error('Gemini devolvió un stream vacío.');
      return;
    } catch (err: unknown) {
      throwIfAborted(externalSignal);
      const errMsg = timedOut()
        ? 'Tiempo de espera agotado en Gemini (25s).'
        : err instanceof Error
          ? err.message
          : String(err);
      const cleanModel = config.model.replace(/^models\//, '');
      const shouldFallback =
        !emitted &&
        (isGeminiModelUnavailableError(errMsg) ||
          isTransientHighDemandError(errMsg) ||
          isZeroLimitFreeTierMessage(errMsg) ||
          errMsg.includes('429') ||
          errMsg.includes('RESOURCE_EXHAUSTED') ||
          cleanModel.toLowerCase().includes('nano-banana'));
      if (shouldFallback) {
        const fallbackCandidates = buildGeminiFallbackModels(cleanModel, errMsg);
        let lastFallbackErr: unknown = err;
        let lastFallbackModel = cleanModel;
        for (const fbModel of fallbackCandidates) {
          throwIfAborted(externalSignal);
          if (isTransientHighDemandError(errMsg)) {
            await sleep(500, externalSignal);
          }
          const { controller: fbCtrl, cleanup: fbClean } = createLinkedController(
            24_000,
            externalSignal
          );
          try {
            const fallbackStream = await readWithIdleTimeout(
              ai.models.generateContentStream(
                buildGeminiSdkArgs(fbModel, messages, fbCtrl.signal)
              ),
              20_000,
              externalSignal
            );
            for await (const text of iterateGeminiWithIdleTimeout(
              fallbackStream,
              24_000,
              externalSignal,
              telemetryRef
            )) {
              if (!emitted && resolvedModelRef) {
                resolvedModelRef.model = fbModel;
              }
              emitted = true;
              yield text;
            }
            if (emitted) return;
          } catch (fallbackErr: unknown) {
            throwIfAborted(externalSignal);
            if (emitted) throw fallbackErr;
            lastFallbackErr = fallbackErr;
            lastFallbackModel = fbModel;
            const fbMsg =
              fallbackErr instanceof Error
                ? fallbackErr.message
                : String(fallbackErr);
            if (
              isGeminiModelUnavailableError(fbMsg) ||
              isTransientHighDemandError(fbMsg) ||
              isZeroLimitFreeTierMessage(fbMsg) ||
              fbMsg.includes('429') ||
              fbMsg.includes('RESOURCE_EXHAUSTED')
            ) {
              continue;
            }
            throw formatGeminiError(fallbackErr, fbModel);
          } finally {
            fbClean();
          }
        }
        if (lastFallbackErr !== err) {
          throw formatGeminiError(lastFallbackErr, lastFallbackModel);
        }
      }
      if (!emitted && isInteractionsOnlyError(err)) {
        try {
          yield* streamGeminiInteractions(ai, config.model, messages);
          return;
        } catch (interErr: unknown) {
          throw formatGeminiError(interErr, config.model);
        }
      }
      if (timedOut()) {
        throw new Error(errMsg);
      }
      throw formatGeminiError(err, config.model);
    } finally {
      cleanup();
    }
  }

  if (ptype === 'anthropic') {
    const { systemTexts, filtered } = toAnthropicMessages(messages);
    const payload: Record<string, unknown> = {
      model: config.model,
      max_tokens: 4096,
      stream: true,
      messages: filtered.length ? filtered : [{ role: 'user', content: '' }],
    };
    if (systemTexts.length > 0) payload.system = systemTexts.join('\n\n');
    const maxAttempts = 2;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const res = await fetchWithTimeout(
        validatedUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'x-api-key': cleanKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify(payload),
        },
        28_000,
        externalSignal
      );
      telemetryRef?.onHeaders?.(res.headers);
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 500);
        if (res.status === 401 || res.status === 403) {
          throw new Error(formatAuthError(res.status, detail, name, validatedUrl));
        }
        if (
          (res.status === 502 || res.status === 503 || res.status === 504 || res.status === 529) &&
          attempt + 1 < maxAttempts
        ) {
          await sleep(750, externalSignal);
          continue;
        }
        throw new Error(`Error HTTP ${res.status}: ${detail}`);
      }
      let emitted = false;
      let anthropicInTokens = 0;
      let anthropicOutTokens = 0;
      for await (const line of iterateLines(res.body, 28_000, externalSignal)) {
        if (!line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;
        try {
          const event = JSON.parse(dataStr) as {
            type?: string;
            delta?: { text?: string };
            message?: { usage?: { input_tokens?: number } };
            usage?: { output_tokens?: number };
            error?: { message?: string };
          };
          if (event.error?.message) {
            throw new Error(event.error.message);
          }
          if (event.type === 'message_start' && event.message?.usage?.input_tokens) {
            anthropicInTokens = event.message.usage.input_tokens;
          }
          if (event.type === 'message_delta' && event.usage?.output_tokens) {
            anthropicOutTokens = event.usage.output_tokens;
          }
          if (event.type === 'content_block_delta') {
            const chunk = event.delta?.text || '';
            if (chunk) {
              emitted = true;
              yield chunk;
            }
          }
        } catch (parseErr) {
          if (parseErr instanceof SyntaxError) continue;
          throw parseErr;
        }
      }
      if (telemetryRef && (anthropicInTokens > 0 || anthropicOutTokens > 0)) {
        telemetryRef.usage = {
          inputTokens: anthropicInTokens,
          outputTokens: anthropicOutTokens,
          totalTokens: anthropicInTokens + anthropicOutTokens,
        };
      }
      if (!emitted) throw new Error('Anthropic devolvió un stream vacío.');
      return;
    }
    return;
  }

  if (ptype === 'ollama') {
    const res = await fetchWithTimeout(
      validatedUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model: config.model,
          messages: toOllamaMessages(messages),
          stream: true,
        }),
      },
      90_000,
      externalSignal
    );
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 500);
      throw new Error(`Error HTTP ${res.status} en Ollama: ${detail}`);
    }
    let emitted = false;
    for await (const line of iterateLines(res.body, 45_000, externalSignal)) {
      if (!line) continue;
      try {
        const event = JSON.parse(line) as {
          message?: { content?: string };
          done?: boolean;
          prompt_eval_count?: number;
          eval_count?: number;
        };
        const chunk = event.message?.content || '';
        if (chunk) {
          emitted = true;
          yield chunk;
        }
        if (event.done) {
          if (telemetryRef && (event.prompt_eval_count || event.eval_count)) {
            const inp = event.prompt_eval_count ?? 0;
            const out = event.eval_count ?? 0;
            telemetryRef.usage = { inputTokens: inp, outputTokens: out, totalTokens: inp + out };
          }
          break;
        }
      } catch {
        continue;
      }
    }
    if (!emitted) throw new Error('Ollama devolvió un stream vacío.');
    return;
  }

  // openai_compatible (with automatic retry/fallback on transient 502/503/504, OpenRouter :free 429, and NVIDIA/reasoning params)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  if (cleanKey) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }
  const lowerUrl = validatedUrl.toLowerCase();
  const isGroq = lowerUrl.includes('groq.com');
  const isOpenRouter = lowerUrl.includes('openrouter.ai');
  const isMistral = lowerUrl.includes('mistral.ai');
  const isCohere = lowerUrl.includes('cohere.ai');
  const isPollinations = lowerUrl.includes('pollinations.ai');
  const isNvidia = lowerUrl.includes('nvidia.com');
  let activeModel = config.model;
  const triedModels = new Set<string>([activeModel]);
  let omitReasoningBudget = false;
  let omitStreamOptions = false;
  const maxAttempts = 4;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    throwIfAborted(externalSignal);
    if (resolvedModelRef) resolvedModelRef.model = activeModel;
    const isReasoning = /reasoning|deepseek-r1|qwq|gpt-oss/i.test(activeModel);
    const bodyObj: Record<string, unknown> = {
      model: activeModel,
      messages: toOpenAIMessages(messages),
      stream: true,
    };
    if (!omitStreamOptions) {
      bodyObj.stream_options = { include_usage: true };
    }
    if (isNvidia || isReasoning) {
      bodyObj.max_tokens = 16384;
    }
    if (isNvidia && /reasoning/i.test(activeModel)) {
      bodyObj.temperature = 0.6;
      bodyObj.top_p = 0.95;
      if (!omitReasoningBudget) {
        bodyObj.reasoning_budget = 4096;
      }
    }
    const timeoutMs = isNvidia || isReasoning ? 60_000 : 28_000;
    const idleTimeoutMs = isNvidia || isReasoning ? 45_000 : 28_000;
    const res = await fetchWithTimeout(
      validatedUrl,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyObj),
      },
      timeoutMs,
      externalSignal
    );
    telemetryRef?.onHeaders?.(res.headers);
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 500);
      if (res.status === 401 || res.status === 403) {
        throw new Error(formatAuthError(res.status, detail, name, validatedUrl));
      }
      const lowerDetail = detail.toLowerCase();
      if (
        res.status === 400 &&
        !omitStreamOptions &&
        lowerDetail.includes('stream_options') &&
        attempt + 1 < maxAttempts
      ) {
        omitStreamOptions = true;
        continue;
      }
      if (
        res.status === 400 &&
        !omitReasoningBudget &&
        lowerDetail.includes('reasoning_budget') &&
        attempt + 1 < maxAttempts
      ) {
        omitReasoningBudget = true;
        continue;
      }
      const isTransientStatus =
        res.status === 502 || res.status === 503 || res.status === 504;
      const isSharedFree429 =
        isOpenRouter &&
        res.status === 429 &&
        isSharedUpstreamFreePoolError(detail);
      const isMistralInvalidModel =
        isMistral &&
        res.status === 400 &&
        activeModel !== 'mistral-small-latest' &&
        (lowerDetail.includes('invalid_model') ||
          lowerDetail.includes('invalid model'));

      if (isMistralInvalidModel && attempt + 1 < maxAttempts) {
        activeModel = 'mistral-small-latest';
        triedModels.add(activeModel);
        continue;
      }
      const isCohereInvalidModel =
        isCohere &&
        res.status === 400 &&
        activeModel !== 'command-a-03-2025' &&
        (lowerDetail.includes('is not compatible with this api') ||
          lowerDetail.includes('invalid_model') ||
          lowerDetail.includes('invalid model') ||
          lowerDetail.includes('model_not_found'));

      if (isCohereInvalidModel && attempt + 1 < maxAttempts) {
        activeModel = 'command-a-03-2025';
        triedModels.add(activeModel);
        continue;
      }
      const isPollinationsInvalidModel =
        isPollinations &&
        res.status === 400 &&
        activeModel !== 'openai' &&
        (lowerDetail.includes('invalid_model') ||
          lowerDetail.includes('requested model is not available'));

      if (isPollinationsInvalidModel && attempt + 1 < maxAttempts) {
        activeModel = 'openai';
        triedModels.add(activeModel);
        continue;
      }
      const isCapacityOrRate = isModelCapacityOrRateError(res.status, detail);
      if (
        attempt + 1 < maxAttempts &&
        (isTransientStatus || isSharedFree429 || isCapacityOrRate)
      ) {
        const nextModel = getSameProviderFallbackModel(
          validatedUrl,
          activeModel,
          triedModels,
          freeModeOnly
        );
        if (isSharedFree429 && activeModel !== 'openrouter/free') {
          activeModel = 'openrouter/free';
          triedModels.add(activeModel);
        } else if (nextModel) {
          activeModel = nextModel;
          triedModels.add(activeModel);
        } else if (!isTransientStatus && !isSharedFree429) {
          throw new Error(
            formatOpenAICompatibleHttpError(res.status, detail, validatedUrl)
          );
        }
        if (resolvedModelRef) resolvedModelRef.model = activeModel;
        if (res.status !== 413) {
          await sleep(attempt === 0 ? 450 : 900, externalSignal);
        }
        continue;
      }
      throw new Error(formatOpenAICompatibleHttpError(res.status, detail, validatedUrl));
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (
      contentType.includes('application/json') &&
      !contentType.includes('text/event-stream')
    ) {
      const json = await readUpstreamJson<{
        choices?: Array<{
          message?: {
            content?: string | null;
            reasoning_content?: string | null;
            reasoning?: string | null;
          };
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
        error?: { message?: string; code?: number };
      }>(res, name);
      if (json.error) {
        const errDetail = JSON.stringify(json.error).slice(0, 500);
        const errStatus = Number(json.error.code || 502);
        const isSharedFree429 =
          isOpenRouter && isSharedUpstreamFreePoolError(errDetail);
        if (attempt + 1 < maxAttempts && (errStatus >= 500 || isSharedFree429)) {
          if (isSharedFree429 && activeModel !== 'openrouter/free') {
            activeModel = 'openrouter/free';
          }
          await sleep(attempt === 0 ? 750 : 1300, externalSignal);
          continue;
        }
        throw new Error(
          formatOpenAICompatibleHttpError(errStatus, errDetail, validatedUrl)
        );
      }
      if (telemetryRef && json.usage) {
        const inp = json.usage.prompt_tokens ?? 0;
        const out = json.usage.completion_tokens ?? 0;
        const tot = json.usage.total_tokens ?? inp + out;
        if (inp > 0 || out > 0 || tot > 0) {
          telemetryRef.usage = { inputTokens: inp, outputTokens: out, totalTokens: tot };
        }
      }
      const msg = json.choices?.[0]?.message;
      const text =
        typeof msg?.content === 'string' && msg.content.trim()
          ? msg.content
          : typeof msg?.reasoning_content === 'string' && msg.reasoning_content.trim()
            ? msg.reasoning_content
            : typeof msg?.reasoning === 'string' && msg.reasoning.trim()
              ? msg.reasoning
              : '';
      if (!text.trim()) {
        throw new Error('El proveedor devolvió una respuesta vacía.');
      }
      const polliBalanceErr = detectPollinationsBalanceError(validatedUrl, text);
      if (polliBalanceErr) {
        throw new Error(polliBalanceErr);
      }
      if (resolvedModelRef) resolvedModelRef.model = activeModel;
      yield text;
      return;
    }

    let emitted = false;
    let reasoningBuffer = '';
    let polliBuffer = '';
    let streamRetryError: Error | null = null;
    for await (const line of iterateLines(res.body, idleTimeoutMs, externalSignal)) {
      if (!line) continue;
      if (line.startsWith('data:')) {
        const dataStr = line.slice(5).trim();
        if (dataStr === '[DONE]') break;
        try {
          const event = JSON.parse(dataStr) as {
            choices?: Array<{
              delta?: {
                content?: string | null;
                reasoning_content?: string | null;
                reasoning?: string | null;
              };
              message?: {
                content?: string | null;
                reasoning_content?: string | null;
                reasoning?: string | null;
              };
            }>;
            usage?: {
              prompt_tokens?: number;
              completion_tokens?: number;
              total_tokens?: number;
            };
            x_groq?: {
              usage?: {
                prompt_tokens?: number;
                completion_tokens?: number;
                total_tokens?: number;
              };
            };
            error?: { message?: string; code?: number };
          };
          if (event.error) {
            const errDetail = JSON.stringify(event.error).slice(0, 500);
            const errStatus = Number(event.error.code || 502);
            const formatted = formatOpenAICompatibleHttpError(
              errStatus,
              errDetail,
              validatedUrl
            );
            const isSharedFree429 =
              isOpenRouter && isSharedUpstreamFreePoolError(errDetail);
            if (
              !emitted &&
              attempt + 1 < maxAttempts &&
              (errStatus === 502 ||
                errStatus === 503 ||
                errStatus === 504 ||
                isSharedFree429)
            ) {
              if (isSharedFree429 && activeModel !== 'openrouter/free') {
                activeModel = 'openrouter/free';
              }
              streamRetryError = new Error(formatted);
              break;
            }
            throw new Error(formatted);
          }
          const evUsage = event.usage || event.x_groq?.usage;
          if (telemetryRef && evUsage) {
            const inp = evUsage.prompt_tokens ?? 0;
            const out = evUsage.completion_tokens ?? 0;
            const tot = evUsage.total_tokens ?? inp + out;
            if (inp > 0 || out > 0 || tot > 0) {
              telemetryRef.usage = { inputTokens: inp, outputTokens: out, totalTokens: tot };
            }
          }
          const choice = event.choices?.[0];
          const chunk = choice?.delta?.content ?? choice?.message?.content;
          if (typeof chunk === 'string' && chunk) {
            if (isPollinations && !emitted) {
              polliBuffer += chunk;
              const polliErr = detectPollinationsBalanceError(validatedUrl, polliBuffer);
              if (polliErr) {
                throw new Error(polliErr);
              }
              if (polliBuffer.length >= 140) {
                if (resolvedModelRef) resolvedModelRef.model = activeModel;
                emitted = true;
                yield polliBuffer;
                polliBuffer = '';
              }
            } else {
              if (!emitted && resolvedModelRef) resolvedModelRef.model = activeModel;
              emitted = true;
              yield chunk;
            }
          } else {
            const rChunk =
              choice?.delta?.reasoning_content ??
              choice?.delta?.reasoning ??
              choice?.message?.reasoning_content ??
              choice?.message?.reasoning;
            if (typeof rChunk === 'string' && rChunk) {
              reasoningBuffer += rChunk;
            }
          }
        } catch (parseErr) {
          if (parseErr instanceof SyntaxError) continue;
          throw parseErr;
        }
      } else if (line.startsWith('{') && !emitted) {
        try {
          const event = JSON.parse(line) as {
            choices?: Array<{
              message?: {
                content?: string | null;
                reasoning_content?: string | null;
                reasoning?: string | null;
              };
            }>;
            error?: { message?: string; code?: number };
          };
          if (event.error) {
            const errDetail = JSON.stringify(event.error).slice(0, 500);
            const errStatus = Number(event.error.code || 502);
            throw new Error(
              formatOpenAICompatibleHttpError(errStatus, errDetail, validatedUrl)
            );
          }
          const msg = event.choices?.[0]?.message;
          const chunk =
            msg?.content || msg?.reasoning_content || msg?.reasoning || '';
          if (chunk) {
            const polliErr = detectPollinationsBalanceError(validatedUrl, chunk);
            if (polliErr) throw new Error(polliErr);
            if (resolvedModelRef) resolvedModelRef.model = activeModel;
            emitted = true;
            yield chunk;
          }
        } catch (parseErr) {
          if (parseErr instanceof SyntaxError) continue;
          throw parseErr;
        }
      }
    }
    if (polliBuffer) {
      const polliErr = detectPollinationsBalanceError(validatedUrl, polliBuffer);
      if (polliErr) throw new Error(polliErr);
      if (resolvedModelRef) resolvedModelRef.model = activeModel;
      emitted = true;
      yield polliBuffer;
      polliBuffer = '';
    }
    if (streamRetryError && !emitted && attempt + 1 < maxAttempts) {
      await sleep(attempt === 0 ? 750 : 1300, externalSignal);
      continue;
    }
    if (!emitted && reasoningBuffer.trim()) {
      const polliReasonErr = detectPollinationsBalanceError(
        validatedUrl,
        reasoningBuffer
      );
      if (polliReasonErr) throw new Error(polliReasonErr);
      if (resolvedModelRef) resolvedModelRef.model = activeModel;
      emitted = true;
      yield reasoningBuffer;
    }
    if (!emitted) throw new Error('El proveedor devolvió un stream vacío.');
    return;
  }
}

// --- MINATO 3.0 Model Catalog & Free-Mode Guard ---

const CURATED_CATALOG_MODELS: Array<{
  id: string;
  providerName: string;
  displayName: string;
  capabilities: ModelCapability[];
  tier: ProviderAccessTier;
  contextWindow?: number;
  description: string;
}> = [
  {
    id: 'openai/gpt-oss-120b',
    providerName: 'Groq',
    displayName: 'GPT-OSS 120B (Groq)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'free',
    contextWindow: 131072,
    description: 'Modelo abierto de alta capacidad y razonamiento veloz gratuito en Groq.',
  },
  {
    id: 'openai/gpt-oss-20b',
    providerName: 'Groq',
    displayName: 'GPT-OSS 20B (Groq)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'free',
    contextWindow: 131072,
    description: 'Modelo ultra rápido gratuito en Groq para tareas ágiles.',
  },
  {
    id: 'llama-3.3-70b-versatile',
    providerName: 'Groq',
    displayName: 'Llama 3.3 70B Versatile (Groq)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'free',
    contextWindow: 131072,
    description: 'Modelo versátil con mayor cuota TPM en Groq; ideal como respaldo automático.',
  },
  {
    id: 'llama-3.1-8b-instant',
    providerName: 'Groq',
    displayName: 'Llama 3.1 8B Instant',
    capabilities: ['chat', 'code'],
    tier: 'free',
    contextWindow: 131072,
    description: 'Respuestas instantáneas y bajo consumo de cuota en Groq.',
  },
  {
    id: 'gemini-3.5-flash-lite',
    providerName: 'Gemini',
    displayName: 'Gemini 3.5 Flash Lite',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    tier: 'free',
    contextWindow: 1000000,
    description: 'Modelo multimodal gratuito y rápido de Google AI Studio.',
  },
  {
    id: 'gemini-4-hydrogen',
    providerName: 'Gemini',
    displayName: 'Gemini 4 Hydrogen',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    tier: 'free',
    contextWindow: 1000000,
    description: 'Modelo ligero de nueva generación apto para nivel gratuito.',
  },
  {
    id: 'gemini-4-carbon',
    providerName: 'Gemini',
    displayName: 'Gemini 4 Carbon (Pro)',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    tier: 'paid',
    contextWindow: 2000000,
    description: 'Modelo avanzado de pago para análisis profundo y código complejo.',
  },
  {
    id: 'gemini-3.1-flash-lite-image',
    providerName: 'Gemini',
    displayName: 'Gemini 3.1 Flash Lite Image',
    capabilities: ['image_generation'],
    tier: 'paid',
    description: 'Generación y edición de imágenes con Gemini (requiere facturación activa).',
  },
  {
    id: 'gemini-nano-banana-3',
    providerName: 'Gemini',
    displayName: 'Gemini Nano Banana 3',
    capabilities: ['image_generation'],
    tier: 'paid',
    description: 'Modelo de generación visual Nano Banana de alta fidelidad (de pago).',
  },
  {
    id: 'openrouter/free',
    providerName: 'OpenRouter',
    displayName: 'OpenRouter Free Router',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'free',
    contextWindow: 128000,
    description: 'Enrutador automático entre modelos :free sin coste.',
  },
  {
    id: 'meta/llama-3.3-70b-instruct',
    providerName: 'NVIDIA NIM',
    displayName: 'Llama 3.3 70B Instruct (NVIDIA)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'free',
    contextWindow: 128000,
    description: 'Inferencia gratuita de prototipado en NVIDIA Build.',
  },
  {
    id: 'command-a-03-2025',
    providerName: 'Cohere',
    displayName: 'Command A (03-2025)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'trial',
    contextWindow: 256000,
    description: 'Modelo empresarial de 256K contexto con clave Trial gratuita.',
  },
  {
    id: 'GLM-5.3',
    providerName: 'SambaNova',
    displayName: 'GLM-5.3 (SambaNova)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    contextWindow: 128000,
    description: 'Modelo rápido en SambaNova Cloud (requiere método de pago o saldo activo).',
  },
  {
    id: 'Qwen/Qwen3-8B',
    providerName: 'SiliconFlow',
    displayName: 'Qwen3 8B (SiliconFlow)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    contextWindow: 128000,
    description: 'Modelo Qwen3 en SiliconFlow (requiere saldo o créditos activos).',
  },
  {
    id: 'llama-3.3-70b-instruct',
    providerName: 'Scaleway',
    displayName: 'Llama 3.3 70B (Scaleway)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    contextWindow: 128000,
    description: 'Inferencia en Europa en Scaleway Generative APIs (requiere facturación o saldo activo).',
  },
  {
    id: 'openai',
    providerName: 'Pollinations',
    displayName: 'Pollinations Chat (Público)',
    capabilities: ['chat', 'code'],
    tier: 'free_keyless',
    description: 'Chat gratuito sin necesidad obligatoria de API Key.',
  },
  {
    id: 'flux',
    providerName: 'Pollinations',
    displayName: 'Pollinations FLUX (Imagen)',
    capabilities: ['image_generation'],
    tier: 'free_keyless',
    description: 'Generación gratuita de imágenes con modelo FLUX.',
  },
  {
    id: 'kontext',
    providerName: 'Pollinations',
    displayName: 'Pollinations Kontext (Edición/Imagen)',
    capabilities: ['image_generation'],
    tier: 'free_keyless',
    description: 'Generación y variación visual gratuita.',
  },
  {
    id: 'qwen3:8b',
    providerName: 'Ollama',
    displayName: 'Qwen 3 8B (Local)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'free_keyless',
    description: 'Ejecución 100% local en tu equipo sin costes ni límites.',
  },
  {
    id: 'local-model',
    providerName: 'LM Studio',
    displayName: 'LM Studio Local Server',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'free_keyless',
    description: 'Servidor local OpenAI-compatible en puerto 1234.',
  },
  {
    id: 'gpt-6.2-sol',
    providerName: 'OpenAI',
    displayName: 'GPT-6.2 Sol',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    tier: 'paid',
    description: 'Modelo insignia de pago en OpenAI.',
  },
  {
    id: 'gpt-image-1',
    providerName: 'OpenAI',
    displayName: 'GPT Image 1',
    capabilities: ['image_generation'],
    tier: 'paid',
    description: 'Generación de imágenes de alta precisión en OpenAI (de pago).',
  },
  {
    id: 'claude-sonnet-5-5',
    providerName: 'Anthropic',
    displayName: 'Claude Sonnet 5.5',
    capabilities: ['chat', 'code', 'reasoning', 'vision'],
    tier: 'paid',
    description: 'Modelo avanzado de programación y revisión en Anthropic (de pago).',
  },
  {
    id: 'deepseek-flash',
    providerName: 'DeepSeek',
    displayName: 'DeepSeek V4.1 Flash',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    description: 'Modelo veloz y económico de razonamiento (requiere saldo).',
  },
  {
    id: 'mistral-small-latest',
    providerName: 'Mistral',
    displayName: 'Mistral Small Latest',
    capabilities: ['chat', 'code', 'vision'],
    tier: 'paid',
    description: 'Modelo compacto europeo en Mistral AI (requiere presupuesto API).',
  },
  {
    id: 'gpt-oss-120b',
    providerName: 'Cerebras',
    displayName: 'GPT-OSS 120B (Cerebras)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    description: 'Inferencia ultrarrápida (~3,000 tok/s, prueba con método de pago).',
  },
  {
    id: 'Qwen/Qwen3-8B:fastest',
    providerName: 'Hugging Face',
    displayName: 'Qwen3 8B (HF Inference Router)',
    capabilities: ['chat', 'code', 'reasoning'],
    tier: 'paid',
    description: 'Router de Hugging Face (requiere créditos o suscripción PRO).',
  },
];

export function isGeminiPaidModel(modelId: string): boolean {
  const lower = String(modelId || '').replace(/^models\//, '').trim().toLowerCase();
  if (!lower) return false;
  if (lower === 'gemini-3.5-flash-lite' || lower === 'gemini-4-hydrogen' || lower.startsWith('gemma-')) {
    return false;
  }
  return (
    lower.includes('-pro') ||
    lower.includes('neon') ||
    lower.includes('carbon') ||
    lower.includes('argon') ||
    lower.includes('nano-banana') ||
    lower.includes('-image') ||
    lower.includes('imagen') ||
    lower.includes('veo') ||
    lower.includes('deep-research') ||
    lower.includes('antigravity') ||
    lower.includes('omni')
  );
}

export function isModelFreeModeAllowed(
  providerName: string,
  modelId: string,
  cfg?: Pick<ProviderConfig, 'type' | 'url'>
): boolean {
  const url = String(cfg?.url || PROVIDER_PRESETS[providerName]?.url || '').trim();
  const ptype = resolveProviderType(providerName, {
    type: cfg?.type || PROVIDER_PRESETS[providerName]?.type || 'auto',
    url,
  });
  if (ptype === 'ollama' || isLocalLoopbackUrl(url)) {
    return true;
  }
  const preset = PROVIDER_PRESETS[providerName];
  if (preset && preset.tier === 'paid') {
    return false;
  }
  const lowerProvider = providerName.toLowerCase();
  const lowerUrl = url.toLowerCase();
  const lowerModel = String(modelId || '').trim().toLowerCase();

  if (lowerProvider.includes('openrouter') || lowerUrl.includes('openrouter.ai')) {
    return lowerModel === 'openrouter/free' || lowerModel.endsWith(':free');
  }
  if (ptype === 'gemini' || lowerProvider.includes('gemini')) {
    return !isGeminiPaidModel(lowerModel);
  }
  if (preset && preset.tier === 'free') {
    return true;
  }
  // Custom providers without preset: allow only if explicitly local or keyless, or treat unknown HTTPS custom as user-configured
  return (
    !lowerUrl.includes('api.openai.com') &&
    !lowerUrl.includes('api.anthropic.com') &&
    !lowerUrl.includes('router.huggingface.co') &&
    !lowerUrl.includes('api.sambanova.ai') &&
    !lowerUrl.includes('api.siliconflow.') &&
    !lowerUrl.includes('api.scaleway.ai')
  );
}

export function inferModelMetadata(
  providerName: string,
  modelId: string,
  cfg?: Pick<ProviderConfig, 'type' | 'url'>,
  source: 'preset' | 'discovered' | 'custom' = 'discovered'
): ModelCatalogEntry {
  const curated = CURATED_CATALOG_MODELS.find(
    (m) => m.providerName === providerName && m.id === modelId
  );
  if (curated) {
    return {
      ...curated,
      freeModeAllowed: isModelFreeModeAllowed(providerName, modelId, cfg),
      source,
    };
  }
  const lower = modelId.toLowerCase();
  const capabilities: ModelCapability[] = [];
  const isImageGen =
    lower.includes('flux') ||
    lower.includes('kontext') ||
    lower.includes('dall-e') ||
    lower.includes('gpt-image') ||
    lower.includes('imagen') ||
    lower.includes('nano-banana') ||
    lower.endsWith('-image');
  const isNonChatUtility =
    /(^|[-_/])(parse|rerank|embed|embedding|whisper|tts|ocr|transcribe|moderation|guard)([-_/.0-9]|$)/i.test(
      lower
    );
  if (isImageGen) {
    capabilities.push('image_generation');
  } else if (!isNonChatUtility) {
    capabilities.push('chat');
    if (/coder|code|devstral|codestral|sonnet|gpt-6|gpt-oss|qwen|llama/i.test(lower)) {
      capabilities.push('code');
    }
    if (/reason|r1|qwq|thinking|gpt-oss|pro|opus|sonnet|command-a/i.test(lower)) {
      capabilities.push('reasoning');
    }
    if (/vision|vl|gemini|gpt-6|claude|mistral/i.test(lower)) {
      capabilities.push('vision');
    }
  }
  const freeAllowed = isModelFreeModeAllowed(providerName, modelId, cfg);
  const preset = PROVIDER_PRESETS[providerName];
  const tier: ProviderAccessTier = freeAllowed
    ? preset?.accessTier || 'free'
    : 'paid';

  return {
    id: modelId,
    providerName,
    displayName: modelId,
    capabilities,
    tier,
    freeModeAllowed: freeAllowed,
    source,
  };
}

export class ProviderRegistry {
  private providers = new Map<string, ProviderConfig>();
  private discoveredModels = new Map<string, string[]>();
  private usageTracker: UsageTracker | null = null;

  constructor(usageTracker?: UsageTracker) {
    this.usageTracker = usageTracker || null;
    this.seedDefaults();
  }

  setUsageTracker(tracker: UsageTracker): void {
    this.usageTracker = tracker;
  }

  getUsageTracker(): UsageTracker | null {
    return this.usageTracker;
  }

  private seedDefaults() {
    const defaults: Array<[string, number]> = [
      ['Groq', 10],
      ['Gemini', 20],
      ['OpenRouter', 30],
      ['NVIDIA NIM', 40],
      ['Cohere', 50],
      ['Pollinations', 60],
      ['Mistral', 70],
      ['OpenAI', 80],
      ['DeepSeek', 90],
      ['Anthropic', 100],
      ['SambaNova', 105],
      ['SiliconFlow', 108],
      ['Scaleway', 110],
      ['Cerebras', 115],
      ['Hugging Face', 120],
    ];
    for (const [name, priority] of defaults) {
      const preset = PROVIDER_PRESETS[name];
      const envKey = preset.envVar ? sanitizeApiKey(process.env[preset.envVar] || '') : '';
      this.providers.set(name, {
        type: preset.type,
        url: preset.url,
        model: preset.model,
        key: envKey ? encryptSecret(envKey) : '',
        enabled: true,
        priority,
        compatible: true,
      });
    }
  }

  private decryptConfig(cfg: ProviderConfig): ProviderConfig {
    const key = cfg.key ? sanitizeApiKey(decryptSecret(cfg.key)) : '';
    const backupKeys = (cfg.backupKeys || []).map((b) => ({
      ...b,
      key: b.key ? sanitizeApiKey(decryptSecret(b.key)) : '',
    }));
    return { ...cfg, key, backupKeys };
  }

  private encryptBackupKeys(raw: BackupKeyEntry[]): BackupKeyEntry[] {
    return raw.map((b) => ({
      ...b,
      key: b.key ? encryptSecret(sanitizeApiKey(b.key)) : '',
    }));
  }

  private sanitizeBackupKeys(
    raw: BackupKeyEntry[] | undefined,
    activeKey: string
  ): BackupKeyEntry[] {
    if (!Array.isArray(raw)) return [];
    const cleanActive = sanitizeApiKey(activeKey ? decryptSecret(activeKey) : '');
    const seen = new Set<string>();
    if (cleanActive) seen.add(cleanActive);
    const cleaned: BackupKeyEntry[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const k = sanitizeApiKey(item.key ? decryptSecret(item.key) : '');
      if (!k || seen.has(k)) continue;
      seen.add(k);
      cleaned.push({
        label: String(item.label || `Respaldo ${cleaned.length + 1}`)
          .trim()
          .slice(0, 60),
        key: k,
        exhausted: Boolean(item.exhausted),
      });
      if (cleaned.length >= 10) break;
    }
    return cleaned;
  }

  listPublic(): PublicProviderConfig[] {
    const items: PublicProviderConfig[] = [];
    for (const [name, rawCfg] of this.providers.entries()) {
      const cfg = this.decryptConfig(rawCfg);
      const preset = PROVIDER_PRESETS[name];
      const envKey = preset?.envVar
        ? sanitizeApiKey(process.env[preset.envVar] || '')
        : '';
      const isLocal = isLocalLoopbackUrl(cfg.url) || resolveProviderType(name, cfg) === 'ollama';
      items.push({
        name,
        type: cfg.type,
        url: cfg.url,
        model: cfg.model,
        hasKey: Boolean(cfg.key),
        keyPreview: maskApiKey(cfg.key),
        backupKeys: (cfg.backupKeys || []).map((b) => ({
          label: b.label,
          keyPreview: maskApiKey(b.key),
          exhausted: Boolean(b.exhausted),
        })),
        enabled: cfg.enabled,
        priority: cfg.priority,
        source: envKey && cfg.key === envKey ? 'env' : 'session',
        tier: isLocal ? 'free' : preset?.tier || 'free',
        accessTier: isLocal ? 'free_keyless' : preset?.accessTier || 'free',
        capabilities: preset?.capabilities || ['chat', 'code'],
      });
    }
    return items.sort(
      (a, b) => a.priority - b.priority || a.name.localeCompare(b.name)
    );
  }

  checkFreeModeCompliance(
    providerName: string,
    modelId: string,
    freeModeOnly: boolean,
    allowPaid = false
  ): void {
    if (!freeModeOnly || allowPaid) return;
    const cfg = this.providers.get(providerName);
    if (!isModelFreeModeAllowed(providerName, modelId, cfg)) {
      const preset = PROVIDER_PRESETS[providerName];
      if (preset?.tier === 'paid') {
        throw new Error(
          `Modo Gratis activo: "${providerName}" requiere saldo o suscripción de pago. Activa "Permitir de pago" o desactiva el Modo Gratis en Configuración/Proveedores para usarlo.`
        );
      }
      throw new Error(
        `Modo Gratis activo: el modelo "${modelId}" en "${providerName}" es de pago o requiere créditos. Elige un modelo gratuito o autoriza modelos de pago.`
      );
    }
  }

  listModelCatalog(freeModeOnly = true): ModelCatalogEntry[] {
    const byKey = new Map<string, ModelCatalogEntry>();

    for (const entry of CURATED_CATALOG_MODELS) {
      const cfg = this.providers.get(entry.providerName);
      const item: ModelCatalogEntry = {
        ...entry,
        freeModeAllowed: isModelFreeModeAllowed(entry.providerName, entry.id, cfg),
        source: 'preset',
      };
      byKey.set(`${item.providerName}::${item.id}`, item);
    }

    for (const [providerName, cfg] of this.providers.entries()) {
      if (cfg.model) {
        const key = `${providerName}::${cfg.model}`;
        if (!byKey.has(key)) {
          byKey.set(key, inferModelMetadata(providerName, cfg.model, cfg, 'custom'));
        }
      }
      const discovered = this.discoveredModels.get(providerName) || [];
      for (const modelId of discovered) {
        const key = `${providerName}::${modelId}`;
        if (!byKey.has(key)) {
          byKey.set(key, inferModelMetadata(providerName, modelId, cfg, 'discovered'));
        }
      }
    }

    const items = Array.from(byKey.values());
    return freeModeOnly ? items.filter((m) => m.freeModeAllowed) : items;
  }

  async discoverModelsForProvider(name: string): Promise<string[]> {
    const cfg = this.get(name);
    if (!cfg) {
      throw new Error(`Proveedor "${name}" no encontrado.`);
    }
    const models = await this.listAvailableModels(name, {
      type: cfg.type,
      url: cfg.url,
      useStoredKey: true,
    });
    this.discoveredModels.set(name, models);
    return models;
  }

  get(name: string): ProviderConfig | undefined {
    const stored = this.providers.get(name);
    return stored ? this.decryptConfig(stored) : undefined;
  }

  getRawStored(name: string): ProviderConfig | undefined {
    return this.providers.get(name);
  }

  upsert(
    name: string,
    input: {
      oldName?: string;
      type: ProviderType;
      url: string;
      model: string;
      key?: string;
      backupKeys?: BackupKeyEntry[];
      keepExistingKey?: boolean;
      enabled: boolean;
      priority: number;
    }
  ) {
    const cleanName = String(name || '').trim();
    const cleanUrl = validateEndpointUrl(input.url);
    const cleanModel = String(input.model || '').trim();
    if (!cleanName || !cleanUrl || !cleanModel) {
      throw new Error('Nombre, endpoint y modelo son obligatorios.');
    }

    const oldName = input.oldName?.trim();
    if (oldName && oldName !== cleanName && this.providers.has(cleanName)) {
      throw new Error('Ya existe un proveedor con ese nombre.');
    }
    if (!oldName && this.providers.has(cleanName) && !input.keepExistingKey && input.key === undefined) {
      throw new Error('Ya existe un proveedor con ese nombre.');
    }

    const prevRaw = oldName ? this.providers.get(oldName) : this.providers.get(cleanName);
    const prev = prevRaw ? this.decryptConfig(prevRaw) : undefined;
    const domainChanged = Boolean(
      prev && normalizeProviderOrigin(cleanUrl) !== normalizeProviderOrigin(prev.url)
    );
    const sanitizedInputKey = sanitizeApiKey(input.key);

    if (domainChanged && input.keepExistingKey && !sanitizedInputKey) {
      throw new Error(
        'El dominio del endpoint cambió. Por seguridad no se reutilizan API Keys entre dominios; ingresa nuevamente la API Key para el nuevo dominio.'
      );
    }

    if (oldName && oldName !== cleanName) {
      this.providers.delete(oldName);
    }

    const nextKey = domainChanged
      ? sanitizedInputKey
      : input.keepExistingKey && !sanitizedInputKey
        ? sanitizeApiKey(prev?.key || '')
        : sanitizedInputKey;

    const rawBackups = domainChanged
      ? input.backupKeys
      : input.backupKeys !== undefined
        ? input.backupKeys
        : prev?.backupKeys;
    const nextBackupKeys = this.sanitizeBackupKeys(rawBackups, nextKey);

    this.providers.set(cleanName, {
      type: input.type || 'auto',
      url: cleanUrl,
      model: cleanModel,
      key: nextKey ? encryptSecret(nextKey) : '',
      backupKeys: this.encryptBackupKeys(nextBackupKeys),
      enabled: Boolean(input.enabled),
      priority: Math.max(1, Math.min(999, Number(input.priority) || 100)),
      compatible: true,
    });
    this.usageTracker?.clearInvalidKey(cleanName);
  }

  rotateKey(
    name: string,
    options: {
      newKey?: string;
      backupIndex?: number;
      label?: string;
      archiveOldKey?: boolean;
      markOldExhausted?: boolean;
      reactivateBackupIndex?: number;
      deleteBackupIndex?: number;
    }
  ): { provider: string; keyPreview: string } {
    const rawCfg = this.providers.get(name);
    if (!rawCfg) {
      throw new Error(`Proveedor "${name}" no encontrado.`);
    }
    const cfg = this.decryptConfig(rawCfg);
    const backups = [...(cfg.backupKeys || [])];

    if (typeof options.deleteBackupIndex === 'number') {
      if (options.deleteBackupIndex >= 0 && options.deleteBackupIndex < backups.length) {
        backups.splice(options.deleteBackupIndex, 1);
      }
      rawCfg.backupKeys = this.encryptBackupKeys(backups);
      return { provider: name, keyPreview: maskApiKey(cfg.key) };
    }

    if (typeof options.reactivateBackupIndex === 'number') {
      const target = backups[options.reactivateBackupIndex];
      if (target) {
        target.exhausted = false;
      }
      rawCfg.backupKeys = this.encryptBackupKeys(backups);
      this.usageTracker?.clearInvalidKey(name);
      return { provider: name, keyPreview: maskApiKey(cfg.key) };
    }

    if (typeof options.backupIndex === 'number') {
      const idx = options.backupIndex;
      const chosen = backups[idx];
      if (!chosen) {
        throw new Error('La clave de respaldo seleccionada no existe.');
      }
      backups.splice(idx, 1);
      const oldKey = sanitizeApiKey(cfg.key);
      if (oldKey && options.archiveOldKey !== false) {
        backups.unshift({
          label: options.markOldExhausted ? 'Anterior (agotada)' : 'Anterior',
          key: oldKey,
          exhausted: Boolean(options.markOldExhausted),
        });
      }
      const nextActiveKey = sanitizeApiKey(chosen.key);
      const nextBackups = this.sanitizeBackupKeys(backups, nextActiveKey);
      rawCfg.key = nextActiveKey ? encryptSecret(nextActiveKey) : '';
      rawCfg.backupKeys = this.encryptBackupKeys(nextBackups);
      rawCfg.enabled = true;
      this.usageTracker?.clearInvalidKey(name);
      return { provider: name, keyPreview: maskApiKey(nextActiveKey) };
    }

    const cleanNewKey = sanitizeApiKey(options.newKey);
    if (!cleanNewKey) {
      throw new Error('Ingresa una nueva API Key válida.');
    }
    const oldKey = sanitizeApiKey(cfg.key);
    if (oldKey && oldKey !== cleanNewKey && options.archiveOldKey !== false) {
      backups.unshift({
        label:
          options.label?.trim() ||
          (options.markOldExhausted ? 'Anterior (agotada)' : 'Respaldo'),
        key: oldKey,
        exhausted: Boolean(options.markOldExhausted),
      });
    }
    const nextBackups = this.sanitizeBackupKeys(backups, cleanNewKey);
    rawCfg.key = encryptSecret(cleanNewKey);
    rawCfg.backupKeys = this.encryptBackupKeys(nextBackups);
    rawCfg.enabled = true;
    this.usageTracker?.clearInvalidKey(name);
    return { provider: name, keyPreview: maskApiKey(cleanNewKey) };
  }

  delete(name: string): boolean {
    return this.providers.delete(name);
  }

  availableProviders(): string[] {
    const list: Array<[string, ProviderConfig]> = [];
    for (const [name, rawCfg] of this.providers.entries()) {
      const cfg = this.decryptConfig(rawCfg);
      if (!cfg.enabled) continue;
      if (!cfg.url || !cfg.model) continue;
      const ptype = resolveProviderType(name, cfg);
      const hasAnyBackup = (cfg.backupKeys || []).some(
        (b) => !b.exhausted && Boolean(b.key)
      );
      if (
        cfg.key ||
        hasAnyBackup ||
        ptype === 'ollama' ||
        isLocalLoopbackUrl(cfg.url) ||
        isKeyOptionalRemoteUrl(cfg.url)
      ) {
        list.push([name, cfg]);
      }
    }
    list.sort((a, b) => (a[1].priority ?? 100) - (b[1].priority ?? 100));
    return list.map(([n]) => n);
  }

  async listAvailableModels(
    name: string,
    config: {
      type: ProviderType;
      url: string;
      key?: string;
      useStoredKey?: boolean;
    }
  ): Promise<string[]> {
    const preliminaryUrl = validateEndpointUrl(config.url);
    const stored = this.get(name);
    const sanitizedInputKey = sanitizeApiKey(config.key);
    if (
      config.useStoredKey &&
      !sanitizedInputKey &&
      stored &&
      normalizeProviderOrigin(preliminaryUrl) !== normalizeProviderOrigin(stored.url)
    ) {
      throw new Error(
        'El dominio del endpoint cambió. Ingresa una nueva API Key para consultar modelos en este dominio.'
      );
    }
    const resolvedKey =
      sanitizedInputKey ||
      (config.useStoredKey ? sanitizeApiKey(stored?.key || '') : '');
    const ptype = resolveProviderType(name || 'custom', {
      type: config.type,
      url: preliminaryUrl,
    });
    const validatedUrl = await assertSafeOutboundUrl(
      preliminaryUrl,
      ptype === 'ollama'
    );
    if (
      ptype !== 'ollama' &&
      !isLocalLoopbackUrl(validatedUrl) &&
      !isKeyOptionalRemoteUrl(validatedUrl) &&
      !resolvedKey
    ) {
      throw new Error('Completa la API Key para consultar los modelos disponibles.');
    }

    const cleanUrl = validatedUrl.trim().replace(/\/+$/, '');
    if (ptype === 'gemini') {
      const modelsUrl = `${cleanUrl}/models`;
      const res = await fetchWithTimeout(
        modelsUrl,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'x-goog-api-key': resolvedKey,
          },
        },
        20_000
      );
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 400);
        if (res.status === 401 || res.status === 403) {
          throw new Error(formatAuthError(res.status, detail, name, validatedUrl));
        }
        throw new Error(`Error HTTP ${res.status}: ${detail}`);
      }
      const json = await readUpstreamJson<{
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      }>(res, name || 'Gemini');
      const excludedPatterns = [
        'embedding',
        'aqa',
        'imagen',
        'veo',
        'lyria',
        '-tts',
        'transcribe',
        '-live',
        'genie',
        'decision',
        'robotics',
        'computer-use',
        'deep-research',
        'antigravity',
        'omni',
        '-image',
        'nano-banana',
        'gemini-1.',
        'gemini-2.0-',
        'gemini-2.5-flash',
        'gemini-2.5-pro',
        'gemini-4-argon',
      ];
      const rankGeminiModel = (id: string): number => {
        const lower = id.toLowerCase();
        if (lower === 'gemini-3.5-flash-lite') return 0;
        if (lower === 'gemini-4-hydrogen') return 1;
        if (lower.includes('flash-lite')) return 2;
        if (lower.includes('flash') && !lower.includes('pro')) return 3;
        if (lower.startsWith('gemini-3.5-')) return 4;
        if (lower.includes('-pro') || lower.includes('neon') || lower.includes('carbon') || lower.includes('argon')) return 18;
        if (lower.startsWith('gemini-')) return 8;
        return 20;
      };
      return (json.models || [])
        .filter(
          (m) =>
            Array.isArray(m.supportedGenerationMethods) &&
            m.supportedGenerationMethods.includes('generateContent')
        )
        .map((m) => String(m.name || '').replace(/^models\//, ''))
        .filter((id) => {
          if (!id) return false;
          const lower = id.toLowerCase();
          return !excludedPatterns.some((pat) => lower.includes(pat));
        })
        .sort(
          (a, b) => rankGeminiModel(a) - rankGeminiModel(b) || a.localeCompare(b)
        );
    }

    if (ptype === 'ollama') {
      const tagsUrl = cleanUrl.replace(/\/api\/chat$/, '/api/tags');
      const res = await fetchWithTimeout(
        tagsUrl,
        { method: 'GET', headers: { Accept: 'application/json' } },
        15_000
      );
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 400);
        throw new Error(`Error HTTP ${res.status} en Ollama: ${detail}`);
      }
      const json = await readUpstreamJson<{ models?: Array<{ name?: string }> }>(
        res,
        'Ollama'
      );
      return (json.models || [])
        .map((m) => String(m.name || ''))
        .filter(Boolean)
        .sort();
    }

    if (ptype === 'anthropic') {
      const modelsUrl = cleanUrl.replace(/\/messages$/, '/models');
      const res = await fetchWithTimeout(
        modelsUrl,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'x-api-key': resolvedKey,
            'anthropic-version': '2023-06-01',
          },
        },
        20_000
      );
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 400);
        if (res.status === 401 || res.status === 403) {
          throw new Error(formatAuthError(res.status, detail, name, validatedUrl));
        }
        throw new Error(`Error HTTP ${res.status}: ${detail}`);
      }
      const json = await readUpstreamJson<{ data?: Array<{ id?: string }> }>(
        res,
        name || 'Anthropic'
      );
      const rankAnthropicModel = (id: string): number => {
        const l = id.toLowerCase();
        if (l === 'claude-sonnet-5-5') return 0;
        if (l === 'claude-haiku-5-5') return 1;
        if (l === 'claude-opus-5-5') return 2;
        if (l === 'claude-fable-5-2') return 3;
        if (l.includes('-5-5') || l.includes('-5-2')) return 4;
        if (l.includes('sonnet')) return 6;
        return 10;
      };
      return (json.data || [])
        .map((m) => String(m.id || ''))
        .filter(Boolean)
        .sort(
          (a, b) =>
            rankAnthropicModel(a) - rankAnthropicModel(b) || a.localeCompare(b)
        );
    }

    // openai_compatible
    const modelsUrl = cleanUrl.replace(/\/chat\/completions$|\/completions$/, '/models');
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (resolvedKey) headers.Authorization = `Bearer ${resolvedKey}`;
    const res = await fetchWithTimeout(
      modelsUrl,
      { method: 'GET', headers },
      20_000
    );
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 400);
      if (res.status === 401 || res.status === 403) {
        throw new Error(formatAuthError(res.status, detail, name, validatedUrl));
      }
      throw new Error(`Error HTTP ${res.status}: ${detail}`);
    }
    const json = await readUpstreamJson<{
      data?: Array<{ id?: string; output_modalities?: string[] }>;
    }>(res, name || 'Proveedor');
    const nonChatPatterns = [
      'whisper',
      'orpheus',
      'playai',
      '-tts',
      'tts-',
      '-ocr',
      'ocr-',
      'voxtral',
      '-realtime',
      'realtime-',
      'embedding',
      'embed-',
      '-embed',
      'moderation',
      'llama-guard',
      'prompt-guard',
      'safeguard',
      'dall-e',
      'sora',
      'transcribe',
      'rerank',
      'parse-',
      '-parse',
    ];
    const lowerUrl = cleanUrl.toLowerCase();
    const rankOpenAICompatModel = (id: string): number => {
      const l = id.toLowerCase();
      if (lowerUrl.includes('groq.com')) {
        if (l === 'openai/gpt-oss-120b') return 0;
        if (l === 'openai/gpt-oss-20b') return 1;
        if (l.startsWith('qwen/')) return 2;
        if (l.startsWith('meta-llama/llama-4-')) return 3;
        if (l === 'llama-3.1-8b-instant') return 4;
        if (l.startsWith('moonshotai/')) return 5;
        if (l.startsWith('groq/compound')) return 6;
        return 10;
      }
      if (lowerUrl.includes('openrouter.ai')) {
        if (l === 'openrouter/free') return 0;
        if (l.endsWith(':free')) return 1;
        return 10;
      }
      if (lowerUrl.includes('openai.com')) {
        if (l === 'gpt-6.2-sol') return 0;
        if (l === 'gpt-6-luna') return 1;
        if (l === 'gpt-6.3-astra') return 2;
        if (l === 'gpt-6.1-terra') return 3;
        if (l.startsWith('gpt-6')) return 4;
        if (l.startsWith('gpt-5')) return 6;
        return 10;
      }
      if (lowerUrl.includes('mistral.ai')) {
        if (l === 'mistral-small-latest') return 0;
        if (l === 'mistral-medium-latest') return 1;
        if (l === 'mistral-large-latest') return 2;
        if (l.startsWith('devstral')) return 3;
        if (l.startsWith('mistral-')) return 4;
        if (l.startsWith('codestral')) return 5;
        return 10;
      }
      if (lowerUrl.includes('nvidia.com')) {
        if (l === 'meta/llama-3.3-70b-instruct') return 0;
        if (l === 'nvidia/llama-3.1-nemotron-70b-instruct') return 1;
        if (l.startsWith('nvidia/nemotron')) return 2;
        if (l.startsWith('qwen/')) return 3;
        if (l.startsWith('deepseek-ai/')) return 4;
        if (l.includes('coder')) return 5;
        return 10;
      }
      if (lowerUrl.includes('cohere.ai')) {
        if (l === 'command-a-03-2025') return 0;
        if (l.startsWith('command-a-')) return 1;
        if (l === 'command-r-08-2024') return 2;
        if (l === 'command-r-plus-08-2024') return 3;
        return 10;
      }
      if (lowerUrl.includes('sambanova.ai')) {
        if (l === 'glm-5.3') return 0;
        if (l === 'gpt-oss-120b') return 1;
        if (l === 'gemma-4-31b-it') return 2;
        if (l === 'minimax-m3.1-flash') return 3;
        return 10;
      }
      if (lowerUrl.includes('siliconflow.')) {
        if (l === 'qwen/qwen3-8b') return 0;
        if (l === 'qwen/qwen2.5-7b-instruct') return 1;
        if (l.startsWith('deepseek-ai/deepseek-r1-distill')) return 2;
        if (l.startsWith('qwen/')) return 3;
        return 10;
      }
      if (lowerUrl.includes('scaleway.ai')) {
        if (l === 'llama-3.3-70b-instruct') return 0;
        if (l.startsWith('qwen3')) return 1;
        if (l.startsWith('gemma-4')) return 2;
        if (l.startsWith('mistral-small')) return 3;
        if (l.includes('deepseek')) return 4;
        return 10;
      }
      if (lowerUrl.includes('pollinations.ai')) {
        if (l === 'openai') return 0;
        if (l === 'openai-fast') return 1;
        if (l === 'mistral') return 2;
        if (l.includes('qwen') || l.includes('deepseek')) return 3;
        return 10;
      }
      if (lowerUrl.includes('deepseek.com')) {
        if (l === 'deepseek-flash') return 0;
        if (l === 'deepseek-v4-pro') return 1;
        return 10;
      }
      if (lowerUrl.includes('cerebras.ai')) {
        if (l === 'gpt-oss-120b') return 0;
        if (l === 'qwen-3.8-27b') return 1;
        if (l === 'inkling-2-small') return 2;
        return 10;
      }
      return 10;
    };
    const pollinationsNonChatPatterns = [
      'flux',
      'kontext',
      'gptimage',
      'seedream',
      'nanobanana',
      'zimage',
      'klein',
      'turbo',
      'imagen',
      'veo',
      'wan',
      'ltx',
      'suno',
      'eleven',
      'music',
      'audio',
      'video',
      'gratisfy',
    ];
    const modelsList = (json.data || [])
      .filter((m) => {
        if (
          lowerUrl.includes('pollinations.ai') &&
          Array.isArray(m.output_modalities) &&
          m.output_modalities.length > 0 &&
          !m.output_modalities.includes('text')
        ) {
          return false;
        }
        return true;
      })
      .map((m) => String(m.id || ''))
      .filter((id) => {
        if (!id) return false;
        const lower = id.toLowerCase();
        if (nonChatPatterns.some((pat) => lower.includes(pat))) return false;
        if (
          lowerUrl.includes('pollinations.ai') &&
          pollinationsNonChatPatterns.some((pat) => lower.includes(pat))
        ) {
          return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          rankOpenAICompatModel(a) - rankOpenAICompatModel(b) ||
          a.localeCompare(b)
      );
    if (name && name !== 'custom') {
      this.discoveredModels.set(name, modelsList);
    }
    return modelsList;
  }

  async testConnection(
    name: string,
    config: {
      type: ProviderType;
      url: string;
      model: string;
      key?: string;
      useStoredKey?: boolean;
    }
  ): Promise<{ response: string; resolvedModel: string }> {
    const preliminaryUrl = validateEndpointUrl(config.url);
    const stored = this.get(name);
    const sanitizedInputKey = sanitizeApiKey(config.key);
    if (
      config.useStoredKey &&
      !sanitizedInputKey &&
      stored &&
      normalizeProviderOrigin(preliminaryUrl) !== normalizeProviderOrigin(stored.url)
    ) {
      throw new Error(
        'El dominio del endpoint cambió. Ingresa nuevamente la API Key para probar la conexión.'
      );
    }
    const resolvedKey =
      sanitizedInputKey ||
      (config.useStoredKey ? sanitizeApiKey(stored?.key || '') : '');
    const ptype = resolveProviderType(name || 'custom', {
      type: config.type,
      url: preliminaryUrl,
    });
    const validatedUrl = await assertSafeOutboundUrl(
      preliminaryUrl,
      ptype === 'ollama'
    );
    if (
      ptype !== 'ollama' &&
      !isLocalLoopbackUrl(validatedUrl) &&
      !isKeyOptionalRemoteUrl(validatedUrl) &&
      !resolvedKey
    ) {
      throw new Error('Completa la API Key para proveedores remotos.');
    }
    const modelRef = { model: config.model.trim() };
    const response = await callProviderChat(
      name || 'custom',
      {
        type: config.type || 'auto',
        url: validatedUrl,
        model: config.model.trim(),
        key: resolvedKey,
        enabled: true,
        priority: 100,
      },
      [{ role: 'user', content: 'Responde solamente: OK' }],
      undefined,
      modelRef
    );
    return { response, resolvedModel: modelRef.model };
  }

  private getKeyCandidates(
    name: string,
    cfg: ProviderConfig
  ): Array<{ key: string; backupIndex: number }> {
    const ptype = resolveProviderType(name, cfg);
    if (
      ptype === 'ollama' ||
      isLocalLoopbackUrl(cfg.url) ||
      (isKeyOptionalRemoteUrl(cfg.url) && !cfg.key)
    ) {
      return [{ key: cfg.key || '', backupIndex: -1 }];
    }
    const candidates: Array<{ key: string; backupIndex: number }> = [];
    if (cfg.key) {
      candidates.push({ key: cfg.key, backupIndex: -1 });
    }
    (cfg.backupKeys || []).forEach((b, idx) => {
      if (!b.exhausted && b.key && b.key !== cfg.key) {
        candidates.push({ key: b.key, backupIndex: idx });
      }
    });
    return candidates;
  }

  private resolveTargetProviders(
    preferred?: string,
    allowProviderFallback = false
  ): string[] {
    const cleanPreferred = preferred ? preferred.trim() : '';
    const available = this.availableProviders();

    if (cleanPreferred) {
      if (!available.includes(cleanPreferred)) {
        const cfg = this.providers.get(cleanPreferred);
        if (!cfg) {
          throw new Error(
            `El proveedor seleccionado "${cleanPreferred}" no está configurado en el servidor. Guarda su configuración en Proveedores o elige otro.`
          );
        }
        if (!cfg.enabled) {
          throw new Error(
            `El proveedor "${cleanPreferred}" está desactivado. Actívalo en la pestaña Proveedores o selecciona otro proveedor.`
          );
        }
        throw new Error(
          `El proveedor "${cleanPreferred}" no tiene una API Key activa o le falta el modelo/endpoint. Verifica su configuración en Proveedores.`
        );
      }
      if (allowProviderFallback) {
        return [
          cleanPreferred,
          ...available.filter((p) => p !== cleanPreferred),
        ];
      }
      return [cleanPreferred];
    }

    if (available.length === 0) {
      throw new Error(
        'No hay proveedores configurados. Configura una API Key en la pestaña PROVEEDORES.'
      );
    }
    return available;
  }

  private buildExecutionTargets(
    preferred: string | undefined,
    modelOverride: string | undefined,
    allowProviderFallback: boolean,
    candidateOrder?: Array<{ providerName: string; modelId?: string }>
  ): Array<{ provider: string; modelOverride?: string }> {
    const baseProviders = this.resolveTargetProviders(preferred, allowProviderFallback);
    const list: Array<{ provider: string; modelOverride?: string }> = [];
    const seen = new Set<string>();

    const primaryProv = baseProviders[0];
    if (primaryProv) {
      const primaryModel = modelOverride?.trim() || undefined;
      list.push({ provider: primaryProv, modelOverride: primaryModel });
      seen.add(`${primaryProv}::${primaryModel || ''}`);
    }

    if (allowProviderFallback && Array.isArray(candidateOrder)) {
      for (const c of candidateOrder) {
        if (!baseProviders.includes(c.providerName)) continue;
        const k = `${c.providerName}::${c.modelId || ''}`;
        if (seen.has(k)) continue;
        seen.add(k);
        list.push({ provider: c.providerName, modelOverride: c.modelId });
      }
    }

    for (const p of baseProviders.slice(1)) {
      if (!list.some((item) => item.provider === p)) {
        list.push({ provider: p });
      }
    }
    return list;
  }

  async ask(
    messages: ChatMessageInput[],
    preferred?: string,
    signal?: AbortSignal,
    options?: {
      modelOverride?: string;
      freeModeOnly?: boolean;
      allowPaid?: boolean;
      allowProviderFallback?: boolean;
      candidateOrder?: Array<{ providerName: string; modelId?: string }>;
      telemetry?: {
        runId?: string;
        agentId?: string;
        agentName?: string;
        taskType?: string;
        role?: AgentRole;
      };
    }
  ): Promise<{
    provider: string;
    model: string;
    response: string;
    usage?: TokenUsageBreakdown;
  }> {
    const executionTargets = this.buildExecutionTargets(
      preferred,
      options?.modelOverride,
      Boolean(options?.allowProviderFallback),
      options?.candidateOrder
    );
    const freeModeOnly = Boolean(options?.freeModeOnly);
    const allowPaid = Boolean(options?.allowPaid);
    const estInput = estimateInputTokens(messages);
    const errors: string[] = [];
    let lastSingleError = '';
    let attemptIndex = 0;

    for (const target of executionTargets) {
      throwIfAborted(signal);
      const provider = target.provider;
      const cfg = this.get(provider);
      if (!cfg) continue;
      const effectiveModel = target.modelOverride?.trim() || cfg.model;

      try {
        this.checkFreeModeCompliance(provider, effectiveModel, freeModeOnly, allowPaid);
      } catch (guardErr: unknown) {
        const gMsg = guardErr instanceof Error ? guardErr.message : String(guardErr);
        lastSingleError = gMsg;
        errors.push(`${provider}: ${gMsg}`);
        if (preferred && !options?.allowProviderFallback) throw new Error(gMsg);
        continue;
      }

      const candidates = this.getKeyCandidates(provider, cfg);
      for (const candidate of candidates) {
        const modelRef = { model: effectiveModel };
        const telemetryRef: CallTelemetryCapture = {
          onHeaders: (hdrs) =>
            this.usageTracker?.recordRateLimitHeaders(provider, hdrs),
        };
        const startedAt = Date.now();
        try {
          if (attemptIndex > 0) {
            await sleep(Math.min(1800, 350 * attemptIndex), signal);
          }
          attemptIndex += 1;
          const response = await callProviderChat(
            provider,
            { ...cfg, model: effectiveModel, key: candidate.key },
            messages,
            signal,
            modelRef,
            freeModeOnly,
            telemetryRef
          );
          const latencyMs = Date.now() - startedAt;
          const estOutput = estimateTokensFromText(response);
          const metric = this.usageTracker?.recordUsage({
            runId: options?.telemetry?.runId,
            agentId: options?.telemetry?.agentId,
            agentName: options?.telemetry?.agentName,
            taskType: options?.telemetry?.taskType || 'chat',
            providerName: provider,
            modelId: modelRef.model,
            reportedUsage: telemetryRef.usage,
            estimatedInputTokens: estInput,
            estimatedOutputTokens: estOutput,
            latencyMs,
            ok: true,
          });
          if (options?.telemetry?.role) {
            this.usageTracker?.recordOperationalOutcome(
              options.telemetry.role,
              provider,
              modelRef.model,
              true,
              latencyMs
            );
          }
          if (candidate.backupIndex >= 0) {
            this.rotateKey(provider, {
              backupIndex: candidate.backupIndex,
              archiveOldKey: true,
              markOldExhausted: true,
            });
          }
          const usage: TokenUsageBreakdown = metric
            ? {
                inputTokens: metric.inputTokens,
                outputTokens: metric.outputTokens,
                totalTokens: metric.totalTokens,
                source: metric.source,
              }
            : {
                inputTokens: estInput,
                outputTokens: estOutput,
                totalTokens: estInput + estOutput,
                source: 'minato_estimated',
              };
          return { provider, model: modelRef.model, response, usage };
        } catch (err: unknown) {
          if (signal?.aborted) throw err;
          const latencyMs = Date.now() - startedAt;
          const msg = err instanceof Error ? err.message : String(err);
          const category = classifyAiError(msg);
          this.usageTracker?.markCooldown(provider, modelRef.model, category, msg);
          this.usageTracker?.recordUsage({
            runId: options?.telemetry?.runId,
            agentId: options?.telemetry?.agentId,
            agentName: options?.telemetry?.agentName,
            taskType: options?.telemetry?.taskType || 'chat',
            providerName: provider,
            modelId: modelRef.model,
            estimatedInputTokens: estInput,
            estimatedOutputTokens: 0,
            latencyMs,
            ok: false,
            errorCategory: category,
            errorMessage: msg,
          });
          if (options?.telemetry?.role) {
            this.usageTracker?.recordOperationalOutcome(
              options.telemetry.role,
              provider,
              modelRef.model,
              false,
              latencyMs,
              category
            );
          }
          lastSingleError = msg;
          errors.push(`${provider} (${category}): ${msg}`);
          if (!isQuotaOrKeyError(msg)) {
            break;
          }
        }
      }
    }
    if (executionTargets.length === 1 && lastSingleError) {
      throw new Error(lastSingleError);
    }
    throw new Error(`Todos los proveedores fallaron:\n${errors.join('\n')}`);
  }

  async *askStream(
    messages: ChatMessageInput[],
    preferred?: string,
    signal?: AbortSignal,
    options?: {
      modelOverride?: string;
      freeModeOnly?: boolean;
      allowPaid?: boolean;
      allowProviderFallback?: boolean;
      candidateOrder?: Array<{ providerName: string; modelId?: string }>;
      telemetry?: {
        runId?: string;
        agentId?: string;
        agentName?: string;
        taskType?: string;
        role?: AgentRole;
      };
    }
  ): AsyncGenerator<
    | { event: 'start'; provider: string; model: string }
    | {
        event: 'key_rotated';
        provider: string;
        model: string;
        backupIndex: number;
        newKeyPreview: string;
      }
    | {
        event: 'provider_fallback';
        fromProvider: string;
        fromModel: string;
        toProvider: string;
        toModel: string;
        errorCategory: AiErrorCategory;
        reason: string;
        attempt: number;
      }
    | { event: 'chunk'; provider: string; model: string; delta: string }
    | {
        event: 'done';
        provider: string;
        model: string;
        response: string;
        usage?: TokenUsageBreakdown;
      }
  > {
    const executionTargets = this.buildExecutionTargets(
      preferred,
      options?.modelOverride,
      Boolean(options?.allowProviderFallback),
      options?.candidateOrder
    );
    const freeModeOnly = Boolean(options?.freeModeOnly);
    const allowPaid = Boolean(options?.allowPaid);
    const estInput = estimateInputTokens(messages);
    const errors: string[] = [];
    let lastSingleError = '';
    let lastFailedInfo: {
      provider: string;
      model: string;
      category: AiErrorCategory;
      reason: string;
    } | null = null;
    let attemptIndex = 0;

    for (const target of executionTargets) {
      throwIfAborted(signal);
      const provider = target.provider;
      const cfg = this.get(provider);
      if (!cfg) continue;
      const effectiveModel = target.modelOverride?.trim() || cfg.model;

      try {
        this.checkFreeModeCompliance(provider, effectiveModel, freeModeOnly, allowPaid);
      } catch (guardErr: unknown) {
        const gMsg = guardErr instanceof Error ? guardErr.message : String(guardErr);
        lastSingleError = gMsg;
        errors.push(`${provider}: ${gMsg}`);
        if (preferred && !options?.allowProviderFallback) throw new Error(gMsg);
        continue;
      }

      const candidates = this.getKeyCandidates(provider, cfg);
      for (const candidate of candidates) {
        const chunks: string[] = [];
        const modelRef = { model: effectiveModel };
        const telemetryRef: CallTelemetryCapture = {
          onHeaders: (hdrs) =>
            this.usageTracker?.recordRateLimitHeaders(provider, hdrs),
        };
        const startedAt = Date.now();
        try {
          if (lastFailedInfo) {
            yield {
              event: 'provider_fallback',
              fromProvider: lastFailedInfo.provider,
              fromModel: lastFailedInfo.model,
              toProvider: provider,
              toModel: modelRef.model,
              errorCategory: lastFailedInfo.category,
              reason: lastFailedInfo.reason,
              attempt: attemptIndex,
            };
            await sleep(Math.min(1800, 350 * attemptIndex), signal);
          }
          attemptIndex += 1;
          yield { event: 'start', provider, model: modelRef.model };
          for await (const delta of callProviderStream(
            provider,
            { ...cfg, model: effectiveModel, key: candidate.key },
            messages,
            signal,
            modelRef,
            freeModeOnly,
            telemetryRef
          )) {
            if (delta) {
              chunks.push(delta);
              yield { event: 'chunk', provider, model: modelRef.model, delta };
            }
          }
          const fullText = chunks.join('');
          if (!fullText.trim()) {
            throw new Error('El proveedor devolvió una respuesta vacía.');
          }
          const latencyMs = Date.now() - startedAt;
          const estOutput = estimateTokensFromText(fullText);
          const metric = this.usageTracker?.recordUsage({
            runId: options?.telemetry?.runId,
            agentId: options?.telemetry?.agentId,
            agentName: options?.telemetry?.agentName,
            taskType: options?.telemetry?.taskType || 'chat',
            providerName: provider,
            modelId: modelRef.model,
            reportedUsage: telemetryRef.usage,
            estimatedInputTokens: estInput,
            estimatedOutputTokens: estOutput,
            latencyMs,
            ok: true,
          });
          if (options?.telemetry?.role) {
            this.usageTracker?.recordOperationalOutcome(
              options.telemetry.role,
              provider,
              modelRef.model,
              true,
              latencyMs
            );
          }
          if (candidate.backupIndex >= 0) {
            const rotated = this.rotateKey(provider, {
              backupIndex: candidate.backupIndex,
              archiveOldKey: true,
              markOldExhausted: true,
            });
            yield {
              event: 'key_rotated',
              provider,
              model: modelRef.model,
              backupIndex: candidate.backupIndex,
              newKeyPreview: rotated.keyPreview,
            };
          }
          const usage: TokenUsageBreakdown = metric
            ? {
                inputTokens: metric.inputTokens,
                outputTokens: metric.outputTokens,
                totalTokens: metric.totalTokens,
                source: metric.source,
              }
            : {
                inputTokens: estInput,
                outputTokens: estOutput,
                totalTokens: estInput + estOutput,
                source: 'minato_estimated',
              };
          yield {
            event: 'done',
            provider,
            model: modelRef.model,
            response: fullText,
            usage,
          };
          return;
        } catch (err: unknown) {
          if (signal?.aborted) throw err;
          const latencyMs = Date.now() - startedAt;
          const msg = err instanceof Error ? err.message : String(err);
          const category = classifyAiError(msg);
          this.usageTracker?.markCooldown(provider, modelRef.model, category, msg);
          this.usageTracker?.recordUsage({
            runId: options?.telemetry?.runId,
            agentId: options?.telemetry?.agentId,
            agentName: options?.telemetry?.agentName,
            taskType: options?.telemetry?.taskType || 'chat',
            providerName: provider,
            modelId: modelRef.model,
            estimatedInputTokens: estInput,
            estimatedOutputTokens: estimateTokensFromText(chunks.join('')),
            latencyMs,
            ok: false,
            errorCategory: category,
            errorMessage: msg,
          });
          if (options?.telemetry?.role) {
            this.usageTracker?.recordOperationalOutcome(
              options.telemetry.role,
              provider,
              modelRef.model,
              false,
              latencyMs,
              category
            );
          }
          lastSingleError = msg;
          lastFailedInfo = {
            provider,
            model: modelRef.model,
            category,
            reason: msg.slice(0, 180),
          };
          errors.push(`${provider} (${category}): ${msg}`);
          if (!isQuotaOrKeyError(msg) || chunks.length > 0) {
            break;
          }
        }
      }
    }
    if (executionTargets.length === 1 && lastSingleError) {
      throw new Error(lastSingleError);
    }
    throw new Error(`Todos los proveedores fallaron:\n${errors.join('\n')}`);
  }
}
