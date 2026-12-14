# MINATO AI STUDIO 3.1 — Engineering & Security Walkthrough

# Security Summary

During the MINATO AI STUDIO 3.1 audit and hardening pass, critical trust boundaries across HTTP session issuance, isolated preview rendering, credential storage, outbound network requests, subprocess execution, workspace containment, backup integrity, and Firestore data access were systematically hardened and verified:

1. **Loopback Binding, Session Tokens & Origin/Host Validation (`server.ts`, `server/security.ts`)**:
   - Server binds strictly to `127.0.0.1` by default; external binding requires explicit `MINATO_ALLOW_EXTERNAL=true` together with configured administrative credentials (`MINATO_ADMIN_SECRET`).
   - Session minting (`POST /api/auth/session`) validates `Host` and `Origin`/`Referer` without trusting spoofed client headers, issues HMAC-signed tokens with TTL expiration, and supports explicit revocation (`POST /api/auth/logout`).
   - Administrative and destructive operations validate single-use payload-bound HMAC approval tokens (`previewToken`/`proposalToken` + `approvalToken`).

2. **Live Studio Preview Isolation (`server/routes/liveStudio.ts`, `server.ts`)**:
   - Preview requests use scoped, expiring preview tokens (`/preview/:token/*`, optional dedicated `MINATO_PREVIEW_ORIGIN`) bound to the project root.
   - Strict response headers (`Content-Security-Policy` with `connect-src 'none'`, `Referrer-Policy: no-referrer`) isolate executed project scripts from host `localStorage`, API secrets, backend routes, and sensitive files (`.env*`, `.git`, `providers.json`, `*.pem`, `*.key`).

3. **Provider Domain-Change Credential Wipe, Encryption & SSRF Guard (`server/providers.ts`, `server/cryptoVault.ts`, `server/netGuard.ts`)**:
   - Modifying a provider's hostname wipes existing primary and backup API keys (`shouldClearKeysOnHostChange`) so credentials cannot be redirected to a different endpoint.
   - Stored credentials are encrypted at rest with **AES-256-GCM** (`server/cryptoVault.ts`), stripped from public responses, and scrubbed from logs.
   - `safeFetch` (`server/netGuard.ts`) enforces HTTPS for remote targets, blocks private/reserved/loopback/link-local IPs across DNS resolution and HTTP redirects, and keeps TLS verification intact.

4. **Controlled Terminal, Git Hardening & Audit Trail (`server/agent.ts`, `server/routes/agent.ts`, `server/workspace.ts`)**:
   - Subprocesses run via `execFile` without shell interpolation, clean child environments (`buildSafeChildEnv`), strict command and flag allowlists (blocking arbitrary `git` flags/mutations, `python -c`, and path escapes), symlink resolution via `fs.realpathSync`, and structured audit logging (`GET /api/agent/audit`).
   - Global Chat defaults `allowWorkspaceWrite` to `false`.

5. **Backups Integrity & Firestore Access Control (`server/workspace.ts`, `firestore.rules`, `firebase-blueprint.json`)**:
   - Workspace backups record and verify **SHA-256** integrity manifests (`.sha256.json`) before restore and log explicit warnings if storage falls back to `/tmp`.
   - Firestore rules enforce verified email, strict `ownerId == request.auth.uid == userId` isolation, immutable ownership/timestamps, parent existence checks, and bounded schema validation.

## PoC Verification

All checks below were executed directly against the MINATO AI STUDIO 3.1 codebase:

- **Adversarial & Security Unit/Integration Suites (`tests/security.test.ts`, `tests/security31.test.ts`, `tests/firestore.rules.test.ts`)**:
  - Verified host/origin enforcement and rejection of spoofed `X-Forwarded-*` headers on `/api/auth/session`, TTL expiry, and token revocation.
  - Verified wiping of stored primary and backup keys when changing provider URL hostname (`shouldClearKeysOnHostChange`), AES-256-GCM encrypt/decrypt round-trip and tamper rejection, and blocking of private/link-local SSRF targets and unsafe redirects in `safeFetch`.
  - Verified rejection of dangerous `git` flags/commands (`git push`, `--upload-pack`, `-c ...`), blocked paths/symlinks escaping workspace root, and SHA-256 checksum mismatch rejection on backup restore.
  - Verified Live Studio scoped preview token isolation and sensitive dotfile rejection.
  - Verified Firestore rules structural invariants and "Dirty Dozen" adversarial rejections (`tests/firestore.rules.test.ts`).
- **Evolution & Regression Suites (`tests/evolution31.test.ts`, `tests/minato3.test.ts`)**:
  - Verified 3-tier memory (`short_term`, `project`, `long_term`) and BM25 semantic search ranking.
  - Verified multi-agent message bus, DAG topological execution ordering, and technical contradiction detection.
  - Verified Coding Agent 2.0 import dependency graph (`getDependencyGraph`).
  - Verified model cost/latency/availability/role benchmark aggregation (`UsageTracker`) and multi-provider auto-recovery without infinite loops.
- **Static & Dependency Checks**:
  - `npm run typecheck` (`tsc --noEmit`): passed with 0 errors.
  - `npm run lint:eslint`: validates TypeScript, React, and `eslint-plugin-security-rules` on `firestore.rules`.
  - `npm run build`: clean Vite production bundle with lazy route chunks.
  - `npm audit --omit=dev`: 0 production runtime vulnerabilities after dependency updates and lockfile regeneration.

## Known Container / Environment Limitations

- **Remote Firestore Rule Deployment**: Executing `DeployRules` / `deploy_firebase` inside this sandbox returned `GraphQL errors: The caller does not have permission`. Local `firestore.rules`, `firebase-blueprint.json`, ESLint rules verification, and `tests/firestore.rules.test.ts` all passed, while remote deployment requires project owner IAM credentials outside this container.
- **Docker Sandbox Binary**: `docker` is not installed in the container environment; `detectDockerSandboxAvailable()` safely detects this and keeps `MINATO_DOCKER_SANDBOX` disabled unless running on a Docker-enabled host.
