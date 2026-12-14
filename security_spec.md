# Security Specification — MINATO AI STUDIO 3.1

## 1. Trust Boundaries & Server Hardening
1. **Localhost Binding & External Exposure Guard**:
   - The Express server binds to `127.0.0.1` by default (`MINATO_HOST` defaults to loopback).
   - External exposure (`0.0.0.0`) requires explicit `MINATO_ALLOW_EXTERNAL=true` together with strong administrative secret enforcement (`MINATO_ADMIN_SECRET`).
2. **Session Authentication, CSRF & Origin Validation**:
   - `/api/auth/session` mints HMAC-signed, time-expiring session tokens only when request `Origin`/`Referer` and `Host` match the strict allowlist (never trusting spoofed `X-Forwarded-*` headers when external exposure is disabled).
   - Every `/api/*` endpoint (outside `/api/health`, `/api/auth/session`, and token-scoped `/preview/*`) enforces `X-Minato-Session` token validation with TTL expiration and revocation support (`/api/auth/logout`).
   - Sensitive write/administrative routes (`/api/workspace/*`, `/api/agent/*`, `/api/providers/*`, `/api/settings`) enforce same-origin validation (`Origin`/`Host`) and single-use payload-bound HMAC approval tokens (`previewToken` / `proposalToken` + `approvalToken`).
   - Admin routes additionally verify `X-Minato-Admin` when `MINATO_ADMIN_SECRET` is configured.
3. **Live Studio Isolated Preview Architecture**:
   - Preview artifacts are served on `/preview/:token/*` (or an isolated `MINATO_PREVIEW_ORIGIN`) with strict `Content-Security-Policy` headers (`default-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data:; connect-src 'none'; frame-ancestors ...`), `Referrer-Policy: no-referrer`, and `X-Frame-Options` alignment.
   - Temporary preview tokens (`createPreviewToken`) bind strictly to the authorized `projectRoot` and expire automatically, blocking directory traversal, sensitive dotfiles (`.env*`, `.git`, `providers.json`, `*.pem`, `*.key`), and cross-origin access to `localStorage` or API credentials.
4. **Providers, Credential Vault & SSRF / DNS-Rebinding Protection**:
   - Stored provider credentials are encrypted at rest with **AES-256-GCM** (`server/cryptoVault.ts`) using `MINATO_VAULT_SECRET` / machine-bound key material and are never returned to the frontend or logged.
   - Changing a provider's hostname/domain wipes stored primary and backup API keys (`shouldClearKeysOnHostChange`) and requires re-entering credentials, preventing credential leakage across domains.
   - All outbound HTTP/HTTPS calls (`server/netGuard.ts` -> `safeFetch`) enforce TLS verification, block non-loopback `http://`, resolve DNS prior to connection and connect safely while rejecting private/loopback/link-local/carrier-grade NAT ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `100.64.0.0/10`, `::1`, `fc00::/7`, `fe80::/10`), and re-validate every HTTP redirect target.
5. **Git, Controlled Terminal & Auditability**:
   - `AgentTools` uses `execFile` without shell interpolation (`shell: false`), strict command allowlist (`python3`, `pytest`, `git` read-only subcommands, `ls`, `wc`, `ruff`, `flake8`, `mypy`), and flag allowlists (blocking `-c`, `-e`, `--upload-pack`, `-c` config overrides, `git push`/`reset`/`clean`, and shell metacharacters).
   - Child environments are scrubbed (`buildSafeChildEnv`) so server secrets and API keys never leak into subprocesses.
   - Every file path argument is canonicalized with `fs.realpathSync` and constrained within the authorized workspace root (`WorkspaceManager`), rejecting symlinks pointing outside the project.
   - Every terminal/git execution writes an immutable structured record to the Agent Audit log (`GET /api/agent/audit`), and optional Docker sandbox isolation is supported via `MINATO_DOCKER_SANDBOX=true`.
6. **Backups & Integrity**:
   - Every atomic backup computes and verifies a **SHA-256** checksum inside `.sha256.json` manifests; tampered or mismatched backup manifests are rejected prior to restore.
   - Storage falls back to `/tmp` only when `~/.minato` is unavailable and emits explicit runtime security warnings.
7. **Global Chat Safe Default**:
   - `allowWorkspaceWrite` defaults strictly to `false`; explicit user opt-in is required before multi-agent orchestrations can write workspace files.

## 2. Firestore Data Invariants
1. Every document in `/users/{userId}`, `/users/{userId}/conversations/{conversationId}`, `/users/{userId}/conversations/{conversationId}/messages/{messageId}`, `/users/{userId}/providers/{providerId}`, and `/users/{userId}/studioSync/{docId}` belongs strictly to `userId` (`ownerId == request.auth.uid == userId`).
2. Only authenticated users with a verified email (`request.auth.token.email_verified == true`) can read or write their own documents.
3. No cross-user reads or list queries are permitted anywhere (zero blanket `isSignedIn()` reads).
4. All document IDs (`userId`, `conversationId`, `messageId`, `providerId`, `docId`) must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
5. `createdAt` and `ownerId` are immutable once created; all `createdAt`/`updatedAt` timestamps must equal `request.time`.
6. Messages can only be created when their parent conversation exists (or is atomically created in the same batch via `existsAfter`).
7. All strings and arrays have strict `.size()` bounds; `attachments` on messages is bounded to `<= 10` compact metadata maps; `providers` documents enforce strict URL/type/priority validation and forbid `key`/`backupKeys` secret uploads when local-only protection applies.

## 3. The "Dirty Dozen" Adversarial Payloads (All MUST fail with PERMISSION_DENIED)
1. **Unauthenticated read/write**: `auth = null` reading `/users/u1/conversations/c1` -> DENIED.
2. **Unverified email spoofing**: `auth = { uid: 'u1', token: { email: 'u1@example.com', email_verified: false } }` writing `/users/u1` -> DENIED.
3. **Cross-user profile/PII access**: `auth.uid = 'u2'` reading `/users/u1` -> DENIED.
4. **Cross-user list scraping**: `auth.uid = 'u2'` listing `/users/u1/conversations` -> DENIED.
5. **Identity spoofing on create**: `auth.uid = 'u1'` writing `/users/u1/conversations/c1` with `{ ownerId: 'u2', ... }` -> DENIED.
6. **Shadow field injection**: Writing `/users/u1/conversations/c1` with extra field `isAdmin: true` -> DENIED (`keys().hasOnly(...)`).
7. **Oversized path ID poisoning**: Creating doc with `conversationId` of 200+ characters or invalid characters (`../etc`) -> DENIED (`isValidId`).
8. **Timestamp forgery**: Creating `/users/u1/conversations/c1` with client-supplied `createdAt != request.time` -> DENIED.
9. **Immutable field tampering on update**: Updating `createdAt` or `ownerId` on `/users/u1/conversations/c1` -> DENIED.
10. **Orphaned message write**: Creating `/users/u1/conversations/nonexistent/messages/m1` when parent conversation does not exist -> DENIED (`existsAfter`).
11. **Oversized attachment array**: Creating message with 15 attachments or invalid non-map attachment element -> DENIED.
12. **Provider priority / type poisoning**: Creating `/users/u1/providers/p1` with `type: 'arbitrary'` or `priority: -50` or `url` over 500 chars -> DENIED.
