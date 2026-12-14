import crypto from 'node:crypto';

const EPHEMERAL_VAULT_KEY = crypto.randomBytes(32);

function getVaultKey(): Buffer {
  const configured = process.env.MINATO_VAULT_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto.scryptSync(configured, 'minato-ai-studio-vault-v1', 32);
  }
  return EPHEMERAL_VAULT_KEY;
}

const ENC_PREFIX = 'enc:v1:';

export function isEncryptedSecret(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(ENC_PREFIX);
}

export function encryptSecret(plaintext: string): string {
  const clean = String(plaintext || '');
  if (!clean) return '';
  if (isEncryptedSecret(clean)) return clean;

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getVaultKey(), iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(ciphertext: string): string {
  const raw = String(ciphertext || '');
  if (!raw) return '';
  if (!isEncryptedSecret(raw)) return raw;

  const payload = raw.slice(ENC_PREFIX.length);
  const parts = payload.split('.');
  if (parts.length !== 3) {
    throw new Error('Formato de secreto cifrado inválido.');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, 'base64url');
  const tag = Buffer.from(tagB64, 'base64url');
  const data = Buffer.from(dataB64, 'base64url');

  const decipher = crypto.createDecipheriv('aes-256-gcm', getVaultKey(), iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString('utf8');
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

const SECRET_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /\b(Bearer\s+)[A-Za-z0-9._~+/-]{8,}/gi, replacement: '$1[REDACTED]' },
  { pattern: /\b(gsk_|sk-or-v1-|sk-ant-|sk-proj-|sk-|nvapi-|hf_|ghp_|gho_|github_pat_)[A-Za-z0-9_-]{8,}/g, replacement: '$1[REDACTED]' },
  { pattern: /\bAIza[0-9A-Za-z_-]{16,}/g, replacement: 'AIza[REDACTED]' },
  { pattern: /(["']?(?:api[_-]?key|x-api-key|x-goog-api-key|authorization|token|secret)["']?\s*[:=]\s*["']?)([^\s"',}]{8,})(["']?)/gi, replacement: '$1[REDACTED]$3' },
];

export function redactSecrets(input: string): string {
  let text = String(input || '');
  if (!text) return '';
  for (const rule of SECRET_PATTERNS) {
    text = text.replace(rule.pattern, rule.replacement);
  }
  return text;
}
