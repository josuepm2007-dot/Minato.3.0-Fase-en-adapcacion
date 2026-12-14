import type { BackupKeyEntry, ProviderType } from '../types';

export interface SavedProviderRecord {
  name: string;
  type: ProviderType;
  url: string;
  model: string;
  key: string;
  backupKeys: BackupKeyEntry[];
  enabled: boolean;
  priority: number;
}

const STORAGE_KEY = 'minato_saved_providers_v1';
const LOCAL_ONLY_CLOUD_PREF_KEY = 'minato_local_only_cloud_keys_v1';

export function loadLocalOnlyCloudKeysPref(): boolean {
  try {
    const raw = window.localStorage.getItem(LOCAL_ONLY_CLOUD_PREF_KEY);
    if (raw === null) return true;
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function saveLocalOnlyCloudKeysPref(localOnly: boolean): void {
  try {
    window.localStorage.setItem(
      LOCAL_ONLY_CLOUD_PREF_KEY,
      localOnly ? 'true' : 'false'
    );
  } catch {
    // ignore storage quota errors
  }
}

export function sanitizeClientApiKey(raw: string): string {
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

export function maskClientApiKey(raw: string): string {
  const clean = sanitizeClientApiKey(raw);
  if (!clean) return '';
  if (clean.length <= 8) return `••••${clean.slice(-2)}`;
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export function isKeyOptionalProviderUrl(endpointUrl: string): boolean {
  const u = String(endpointUrl || '').trim().toLowerCase();
  return (
    /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(u) ||
    /^https:\/\/gen\.pollinations\.ai(?:\/|$)/i.test(u)
  );
}

export function detectKeyMismatch(
  providerName: string,
  endpointUrl: string,
  rawKey: string
): string | null {
  const clean = sanitizeClientApiKey(rawKey);
  if (!clean) return null;
  const u = endpointUrl.toLowerCase();
  const n = providerName.toLowerCase();

  if (u.includes('groq.com') || n.includes('groq')) {
    if (clean.startsWith('AIza')) {
      return 'Esta clave ("AIza...") parece ser de Google Gemini, no de Groq (las de Groq empiezan por "gsk_").';
    }
    if (clean.startsWith('sk-or-')) {
      return 'Esta clave ("sk-or-...") parece ser de OpenRouter, no de Groq (las de Groq empiezan por "gsk_").';
    }
    if (clean.startsWith('sk-ant-')) {
      return 'Esta clave ("sk-ant-...") parece ser de Anthropic, no de Groq.';
    }
    if (clean.startsWith('nvapi-')) {
      return 'Esta clave ("nvapi-...") parece ser de NVIDIA NIM, no de Groq.';
    }
    if (!clean.startsWith('gsk_')) {
      return 'Las claves oficiales de Groq normalmente empiezan por "gsk_". Verifica que la hayas copiado de console.groq.com/keys.';
    }
  } else if (
    u.includes('generativelanguage.googleapis.com') ||
    n.includes('gemini')
  ) {
    if (clean.startsWith('gsk_')) {
      return 'Esta clave ("gsk_...") es de Groq, no de Google Gemini (las de Gemini empiezan por "AIza").';
    }
    if (clean.startsWith('sk-or-')) {
      return 'Esta clave ("sk-or-...") es de OpenRouter, no de Google Gemini.';
    }
    if (clean.startsWith('nvapi-')) {
      return 'Esta clave ("nvapi-...") es de NVIDIA NIM, no de Google Gemini.';
    }
  } else if (u.includes('openrouter.ai') || n.includes('openrouter')) {
    if (clean.startsWith('gsk_')) {
      return 'Esta clave ("gsk_...") es de Groq, no de OpenRouter (las de OpenRouter empiezan por "sk-or-").';
    }
    if (clean.startsWith('AIza')) {
      return 'Esta clave ("AIza...") es de Google Gemini, no de OpenRouter.';
    }
    if (clean.startsWith('nvapi-')) {
      return 'Esta clave ("nvapi-...") es de NVIDIA NIM, no de OpenRouter.';
    }
  } else if (u.includes('nvidia.com') || n.includes('nvidia')) {
    if (clean.startsWith('AIza')) {
      return 'Esta clave ("AIza...") es de Google Gemini, no de NVIDIA NIM.';
    }
    if (clean.startsWith('gsk_')) {
      return 'Esta clave ("gsk_...") es de Groq, no de NVIDIA NIM.';
    }
    if (!clean.startsWith('nvapi-')) {
      return 'Las claves de NVIDIA NIM normalmente empiezan por "nvapi-".';
    }
  } else if (u.includes('anthropic.com') || n.includes('anthropic')) {
    if (!clean.startsWith('sk-ant-')) {
      return 'Las claves oficiales de Anthropic empiezan por "sk-ant-".';
    }
  } else if (
    u.includes('sambanova.ai') ||
    n.includes('sambanova') ||
    u.includes('siliconflow.') ||
    n.includes('siliconflow') ||
    u.includes('scaleway.ai') ||
    n.includes('scaleway') ||
    u.includes('cohere.ai') ||
    n.includes('cohere') ||
    u.includes('pollinations.ai') ||
    n.includes('pollinations')
  ) {
    if (clean.startsWith('AIza')) {
      return 'Esta clave ("AIza...") parece ser de Google Gemini.';
    }
    if (clean.startsWith('gsk_')) {
      return 'Esta clave ("gsk_...") parece ser de Groq.';
    }
    if (clean.startsWith('sk-or-')) {
      return 'Esta clave ("sk-or-...") parece ser de OpenRouter.';
    }
    if (clean.startsWith('sk-ant-')) {
      return 'Esta clave ("sk-ant-...") parece ser de Anthropic.';
    }
    if (clean.startsWith('nvapi-')) {
      return 'Esta clave ("nvapi-...") parece ser de NVIDIA NIM.';
    }
  } else if (u.includes('huggingface.co') || n.includes('hugging')) {
    if (!clean.startsWith('hf_')) {
      return 'Los tokens de Hugging Face suelen empezar por "hf_".';
    }
  }
  return null;
}

export function isQuotaOrKeyErrorMessage(message: string): boolean {
  const lower = String(message || '').toLowerCase();
  if (!lower) return false;
  if (
    lower.includes('upstream_provider_shared_pool') ||
    lower.includes('temporarily rate-limited upstream') ||
    lower.includes('pool gratuito compartido en openrouter') ||
    (lower.includes(':free') && lower.includes('rate-limited upstream')) ||
    lower.includes('model_terms_required') ||
    lower.includes('model_not_found') ||
    lower.includes('solo soporta la interactions api') ||
    lower.includes('requiere plan de pago') ||
    lower.includes('límite 0 en el plan gratuito')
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
    lower.includes('more than your balance') ||
    lower.includes('saldo de pollinations insuficiente') ||
    lower.includes('saldo insuficiente') ||
    lower.includes('402') ||
    lower.includes('423') ||
    lower.includes('model_locked') ||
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

export function sanitizeBackupKeys(
  raw: BackupKeyEntry[] | undefined,
  activeKey: string
): BackupKeyEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const cleanActive = sanitizeClientApiKey(activeKey);
  if (cleanActive) seen.add(cleanActive);
  const result: BackupKeyEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const k = sanitizeClientApiKey(item.key);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    result.push({
      label: String(item.label || `Respaldo ${result.length + 1}`)
        .trim()
        .slice(0, 60),
      key: k.slice(0, 500),
      exhausted: Boolean(item.exhausted),
    });
    if (result.length >= 10) break;
  }
  return result;
}

export function loadLocalProviders(): SavedProviderRecord[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item === 'object' && item.name && item.url && item.model)
      .map((item) => {
        const key = sanitizeClientApiKey(item.key || '');
        return {
          name: String(item.name).trim().slice(0, 80),
          type: (item.type || 'auto') as ProviderType,
          url: String(item.url).trim().slice(0, 500),
          model: String(item.model).trim().slice(0, 160),
          key: key.slice(0, 500),
          backupKeys: sanitizeBackupKeys(item.backupKeys, key),
          enabled: item.enabled !== false,
          priority: Math.max(1, Math.min(999, Math.round(Number(item.priority) || 100))),
        };
      });
  } catch {
    return [];
  }
}

export function saveLocalProviders(list: SavedProviderRecord[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota/private mode errors
  }
}

export function upsertLocalProvider(
  currentList: SavedProviderRecord[],
  input: {
    name: string;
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
): { list: SavedProviderRecord[]; saved: SavedProviderRecord } {
  const cleanName = input.name.trim().slice(0, 80);
  const prev = currentList.find(
    (p) => p.name === (input.oldName?.trim() || cleanName)
  );
  const getOrigin = (raw: string) => {
    try {
      return new URL(raw.trim()).origin.toLowerCase();
    } catch {
      return '';
    }
  };
  const domainChanged = Boolean(
    prev && getOrigin(prev.url) && getOrigin(input.url) !== getOrigin(prev.url)
  );
  const cleanInputKey = sanitizeClientApiKey(input.key || '');
  const resolvedKey = domainChanged
    ? cleanInputKey
    : input.keepExistingKey && !cleanInputKey
      ? prev?.key || ''
      : cleanInputKey || (input.key === undefined ? prev?.key || '' : '');
  const resolvedBackups = domainChanged
    ? sanitizeBackupKeys(input.backupKeys, resolvedKey)
    : sanitizeBackupKeys(
        input.backupKeys !== undefined ? input.backupKeys : prev?.backupKeys,
        resolvedKey
      );
  const saved: SavedProviderRecord = {
    name: cleanName,
    type: input.type || 'auto',
    url: input.url.trim().slice(0, 500),
    model: input.model.trim().slice(0, 160),
    key: resolvedKey.slice(0, 500),
    backupKeys: resolvedBackups,
    enabled: Boolean(input.enabled),
    priority: Math.max(1, Math.min(999, Math.round(Number(input.priority) || 100))),
  };
  const filtered = currentList.filter(
    (p) => p.name !== cleanName && (!input.oldName || p.name !== input.oldName.trim())
  );
  const next = [...filtered, saved].sort(
    (a, b) => a.priority - b.priority || a.name.localeCompare(b.name)
  );
  saveLocalProviders(next);
  return { list: next, saved };
}

export function rotateLocalProviderKey(
  currentList: SavedProviderRecord[],
  name: string,
  options: {
    newKey?: string;
    backupIndex?: number;
    label?: string;
    archiveOldKey?: boolean;
    markOldExhausted?: boolean;
    reactivateBackupIndex?: number;
    deleteBackupIndex?: number;
  },
  fallbackMeta?: {
    type: ProviderType;
    url: string;
    model: string;
    enabled: boolean;
    priority: number;
  }
): { list: SavedProviderRecord[]; updated: SavedProviderRecord | null } {
  const existing = currentList.find((p) => p.name === name);
  const base: SavedProviderRecord | null = existing
    ? { ...existing, backupKeys: [...(existing.backupKeys || [])] }
    : fallbackMeta
      ? {
          name,
          type: fallbackMeta.type,
          url: fallbackMeta.url,
          model: fallbackMeta.model,
          key: '',
          backupKeys: [],
          enabled: fallbackMeta.enabled,
          priority: fallbackMeta.priority,
        }
      : null;

  if (!base) {
    return { list: currentList, updated: null };
  }

  const backups = [...base.backupKeys];

  if (typeof options.deleteBackupIndex === 'number') {
    if (
      options.deleteBackupIndex >= 0 &&
      options.deleteBackupIndex < backups.length
    ) {
      backups.splice(options.deleteBackupIndex, 1);
    }
    base.backupKeys = backups;
  } else if (typeof options.reactivateBackupIndex === 'number') {
    const target = backups[options.reactivateBackupIndex];
    if (target) {
      backups[options.reactivateBackupIndex] = { ...target, exhausted: false };
    }
    base.backupKeys = backups;
  } else if (typeof options.backupIndex === 'number') {
    const chosen = backups[options.backupIndex];
    if (!chosen) return { list: currentList, updated: null };
    backups.splice(options.backupIndex, 1);
    const oldKey = sanitizeClientApiKey(base.key);
    if (oldKey && options.archiveOldKey !== false) {
      backups.unshift({
        label: options.markOldExhausted ? 'Anterior (agotada)' : 'Anterior',
        key: oldKey,
        exhausted: Boolean(options.markOldExhausted),
      });
    }
    base.key = sanitizeClientApiKey(chosen.key);
    base.backupKeys = sanitizeBackupKeys(backups, base.key);
    base.enabled = true;
  } else if (options.newKey) {
    const cleanNew = sanitizeClientApiKey(options.newKey);
    if (!cleanNew) return { list: currentList, updated: null };
    const oldKey = sanitizeClientApiKey(base.key);
    if (oldKey && oldKey !== cleanNew && options.archiveOldKey !== false) {
      backups.unshift({
        label:
          options.label?.trim() ||
          (options.markOldExhausted ? 'Anterior (agotada)' : 'Respaldo'),
        key: oldKey,
        exhausted: Boolean(options.markOldExhausted),
      });
    }
    base.key = cleanNew;
    base.backupKeys = sanitizeBackupKeys(backups, base.key);
    base.enabled = true;
  }

  const next = currentList.filter((p) => p.name !== name);
  next.push(base);
  next.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
  saveLocalProviders(next);
  return { list: next, updated: base };
}

export function deleteLocalProvider(
  currentList: SavedProviderRecord[],
  name: string
): SavedProviderRecord[] {
  const next = currentList.filter((p) => p.name !== name);
  saveLocalProviders(next);
  return next;
}

export function mergeProviderLists(
  cloudList: SavedProviderRecord[],
  localList: SavedProviderRecord[]
): { merged: SavedProviderRecord[]; toUploadToCloud: SavedProviderRecord[] } {
  const byName = new Map<string, SavedProviderRecord>();
  for (const item of cloudList) {
    byName.set(item.name, item);
  }
  const toUploadToCloud: SavedProviderRecord[] = [];
  for (const localItem of localList) {
    const cloudItem = byName.get(localItem.name);
    if (!cloudItem) {
      const isLocal =
        localItem.type === 'ollama' ||
        isKeyOptionalProviderUrl(localItem.url);
      if (localItem.key || localItem.backupKeys.length > 0 || isLocal) {
        byName.set(localItem.name, localItem);
        toUploadToCloud.push(localItem);
      }
    } else if (!cloudItem.key && localItem.key) {
      const combinedBackups = sanitizeBackupKeys(
        [...(cloudItem.backupKeys || []), ...(localItem.backupKeys || [])],
        localItem.key
      );
      const updated: SavedProviderRecord = {
        ...cloudItem,
        key: localItem.key,
        backupKeys: combinedBackups,
      };
      byName.set(localItem.name, updated);
      toUploadToCloud.push(updated);
    }
  }
  const merged = Array.from(byName.values()).sort(
    (a, b) => a.priority - b.priority || a.name.localeCompare(b.name)
  );
  saveLocalProviders(merged);
  return { merged, toUploadToCloud };
}
