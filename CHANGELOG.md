# Changelog

## [3.1.0] - 2026-12-14

### Seguridad crítica y endurecimiento
- **Sesiones, CSRF y Host/Origin**: El servidor escucha en `127.0.0.1` por defecto (`MINATO_ALLOW_EXTERNAL` explícito para exposición externa junto con `MINATO_ADMIN_SECRET`). Los tokens HMAC de sesión incluyen expiración (TTL), revocación (`/api/auth/logout`), verificación estricta de `Origin`/`Host` sin confiar en cabeceras falsificables del cliente, y protección administrativa.
- **Aislamiento de Live Studio**: Vistas previas servidas mediante tokens temporales vinculados al proyecto (`/preview/:token/*` y soporte `MINATO_PREVIEW_ORIGIN`) con `Content-Security-Policy` restrictiva (`connect-src 'none'`), `Referrer-Policy: no-referrer`, bloqueo de acceso a `localStorage`/API keys y exclusión de dotfiles sensibles.
- **Proveedores, Vault y SSRF**: Al cambiar el dominio/URL de un proveedor se eliminan automáticamente las claves guardadas; todas las credenciales en reposo se cifran con AES-256-GCM (`server/cryptoVault.ts`) sin exponerse al frontend ni a logs; y `server/netGuard.ts` (`safeFetch`) valida DNS contra rangos privados/reservados, redirecciones HTTP y certificados TLS.
- **Git, Terminal controlada y Chat Global**: Lista blanca estricta de flags y subcomandos de solo lectura para `git`, `python3`, `pytest` y utilidades permitidas; verificación de symlinks con `realpathSync`; registro estructurado de auditoría (`/api/agent/audit`); soporte opcional `MINATO_DOCKER_SANDBOX`; y valor seguro por defecto `allowWorkspaceWrite = false` en Chat Global.
- **Backups SHA-256 y Firestore**: Manifiestos `.sha256.json` verificados antes de cada restauración, advertencia explícita ante fallback a `/tmp`, reglas Firestore ampliadas (`studioSync`) validadas con `eslint-plugin-security-rules` y pruebas unitarias en `tests/firestore.rules.test.ts`.
- **Dependencias**: Actualización de paquetes críticos (`express`, `vite`, `@google/genai`, `vitest`) y generación de `package-lock.json` con `npm audit --omit=dev` limpio.

### Evolución arquitectónica e inteligencia 3.1
- **Proveedores, Favoritos y Scorecards**: Adaptadores formales (`server/providers/adapters.ts`), endpoints `/api/studio/favorites` y `/api/studio/scorecards`, y filtros de favoritos (`★`) en `ModelsTab.tsx`.
- **Orquestación Multi-Agente y Coding Agent 2.0**: Bus de mensajes entre agentes (`MultiAgentMessageBus`), orden topológico DAG (`buildAgentExecutionDag`), detector de contradicciones técnicas (`detectRoundContradictions`) y grafo de dependencias de código 1-hop (`server/codeGraph.ts`).
- **Memoria 3 niveles + BM25**: Niveles `short_term`, `project` y `long_term` con búsqueda semántica BM25 (`/api/memory/search`) integrada en `MemoryManagerModal.tsx` y en los flujos de agentes.
- **Observabilidad y Modularización Frontend**: Gráficos SVG en `UsageResourcesPanel.tsx` y `DashboardTab.tsx` (disponibilidad, latencia, tokens reales vs. estimados, coste USD y benchmarks por rol), carga diferida con `React.lazy` + `Suspense` en `App.tsx`, y extracción de subcomponentes (`live-studio/codeUtils.tsx`, `global-chat/AgentExecutionCard.tsx`, `providers/BackupKeysSection.tsx`).

## [2.0.0] - 2026-12-13

### Seguridad de API, aprobaciones y aislamiento
- Autenticación obligatoria en rutas `/api/*` mediante tokens HMAC efímeros (`X-Minato-Session`) en memoria del cliente y verificación de mismo origen.
- Aprobación validada en el servidor con tokens HMAC de un solo uso ligados al digest del payload para escrituras de archivos, restauraciones, ejecución de comandos y aplicación de diffs del agente (`previewToken`, `proposalToken`, `approvalToken`).
- Endurecimiento de `AgentTools`: eliminación de `node`, `npm`, `cat`, `head` y `tail` de la terminal controlada, restricción estricta de `python -m`, validación de rutas en argumentos y saneamiento de variables de entorno hijas (`buildSafeChildEnv`).
- Endurecimiento de `WorkspaceManager`: comparación por prefijo de rutas de sistema prohibidas, protección de directorios sensibles del usuario (`~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config`, `~/.kube`, `~/.docker`), verificación real con `fs.realpathSync` y almacenamiento persistente en `~/.minato` (con respaldo en `/tmp`).
- Guardia SSRF con resolución DNS y bloqueo de rangos privados/reservados IPv4/IPv6 en `server/providers.ts`, manteniendo HTTP loopback únicamente para Ollama local.
- Incorporación de `helmet`, `express-rate-limit`, validación de entradas con `zod` y cancelación inmediata de streams al proveedor cuando el cliente cierra la petición.
- Opción de privacidad *Solo en navegador* para conservar API keys únicamente en `localStorage` sin subirlas a Firestore.

### Arquitectura, proveedores e interfaz
- Modularización de `server.ts` en routers dedicados (`server/routes/chat.ts`, `providers.ts`, `workspace.ts`, `agent.ts`) más `server/security.ts` y `server/validation.ts`.
- Respeto estricto al proveedor y modelo elegidos por el usuario tanto en Chat IA como en Agente, con sincronización directa al guardar o probar conexión y catálogo embebido de respaldo en `server/defaultFileFormats.ts`.
- Actualización visual con tokens CSS, superficies glassmorphism, acentos cyan accesibles, cursor de streaming, soporte `prefers-reduced-motion` y limpieza de `package.json`.
- Incorporación de suite automatizada de seguridad en `tests/security.test.ts` (Vitest).

## [1.0.0] - 2026-12-12

### Base inicial
- Prototipo inicial multi-proveedor, explorador de workspace, backups atómicos y Coding Agent.
