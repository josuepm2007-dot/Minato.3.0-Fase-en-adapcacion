# MINATO AI STUDIO 3.1

Entorno web multi-proveedor y multi-agente en **TypeScript, React, Vite y Express** para orquestar equipos de agentes de IA en paralelo, editar proyectos en tiempo real desde **Live Studio**, generar y analizar archivos multimodales y trabajar con garantías estrictas de seguridad local y en la nube.

## Novedades clave en 3.1

- **Seguridad reforzada:** servidor vinculado a `127.0.0.1` por defecto, tokens de sesión HMAC con expiración y revocación, validación estricta de `Origin`/`Host`, aislamiento de vistas previas de Live Studio con tokens temporales y CSP dedicada, cifrado AES-256-GCM para claves de proveedores, borrado automático de credenciales al cambiar el dominio del proveedor, protección SSRF/DNS-rebinding con verificación de redirecciones (`server/netGuard.ts`), lista blanca de subcomandos/flags en terminal controlada y git, auditoría estructurada (`/api/agent/audit`), verificación SHA-256 en backups y `allowWorkspaceWrite: false` por defecto en Chat Global.
- **Adaptadores formales y Scorecards:** capa unificada en `server/providers/adapters.ts`, catálogo con modelos favoritos (`★`) persistidos (`/api/studio/favorites`) y scorecards de disponibilidad/latencia (`/api/studio/scorecards`).
- **Orquestación Multi-Agente 3.1 & Coding Agent 2.0:** bus estructurado de mensajes (`MultiAgentMessageBus`), ordenamiento topológico por dependencias (DAG), detector de contradicciones entre agentes (stack tecnológico y errores críticos) y grafo de dependencias de imports (`server/codeGraph.ts`) para mejorar la selección de contexto del Coding Agent.
- **Memoria en 3 niveles + Recuperación semántica BM25:** niveles `short_term`, `project` y `long_term` con búsqueda BM25 ponderada por etiquetas, fijado y frescura (`/api/memory/search`).
- **Observabilidad visual y carga diferida:** gráficos SVG integrados de disponibilidad, latencia, volumen de tokens (reales vs. estimados), coste USD estimado y benchmarks por rol; pestañas secundarias cargadas con `React.lazy` + `Suspense` y componentes modulares.

## Arquitectura del proyecto

```text
├── server.ts                         # Entrada Express (127.0.0.1 por defecto, helmet, CSP, /preview)
├── server/
│   ├── routes/
│   │   ├── chat.ts                   # Conversaciones, archivos y /api/chat/stream (SSE)
│   │   ├── globalChat.ts             # Orquestación multiagente en Chat Global
│   │   ├── liveStudio.ts             # Estado Live Studio, tokens de preview aislado y diff backups
│   │   ├── providers.ts              # Alta, prueba, listado de modelos, rotación y limpieza por dominio
│   │   ├── studio.ts                 # Settings, memoria 3 niveles, BM25 search, favoritos y scorecards
│   │   ├── workspace.ts              # Explorador, lectura/escritura atómica y restauración SHA-256
│   │   └── agent.ts                  # Coding Agent 2.0, terminal controlada y /api/agent/audit
│   ├── providers/
│   │   └── adapters.ts               # Adaptadores formales por proveedor + scorecards
│   ├── orchestrator/
│   │   ├── messageBus.ts             # Bus inter-agente y ordenación DAG
│   │   └── contradictions.ts         # Detección de contradicciones técnicas entre agentes
│   ├── providers.ts                  # Registro multi-proveedor, catálogo y cifrado en reposo
│   ├── cryptoVault.ts                # Cifrado AES-256-GCM para secretos almacenados
│   ├── netGuard.ts                   # Guardia SSRF, DNS rebinding, TLS y validación de redirecciones
│   ├── security.ts                   # Sesiones HMAC con TTL, validación Origin/Host y aprobaciones
│   ├── memoryEngine.ts               # Motor de 3 niveles y ranking BM25
│   ├── codeGraph.ts                  # Grafo de dependencias de código (imports 1-hop)
│   ├── usageTracker.ts               # Tokens, latencia, disponibilidad %, coste USD y benchmarks por rol
│   ├── orchestrator.ts               # Supervisor multi-agente paralelo y síntesis central
│   ├── agent.ts                      # Coding Agent y AgentTools con auditoría estructurada
│   ├── workspace.ts                  # WorkspaceManager con aislamiento, symlinks y backups SHA-256
│   ├── media.ts & repos.ts           # Generación multimedia e importación segura de repositorios
│   └── validation.ts                 # Esquemas Zod para validación estricta HTTP
├── src/
│   ├── App.tsx                       # Shell principal, Firebase Auth, React.lazy + Suspense
│   ├── components/
│   │   ├── DashboardTab.tsx          # Panel principal 3.1 con observabilidad y scorecards en vivo
│   │   ├── LiveStudioTab.tsx         # Editor + vista previa aislada (+ live-studio/codeUtils.tsx)
│   │   ├── GlobalChatTab.tsx         # Orquestación multiagente (+ global-chat/AgentExecutionCard.tsx)
│   │   ├── ProvidersTab.tsx          # Gestión de proveedores (+ providers/BackupKeysSection.tsx)
│   │   ├── UsageResourcesPanel.tsx   # Gráficos SVG de disponibilidad, latencia, tokens y roles
│   │   ├── MemoryManagerModal.tsx    # Gestor de memoria 3 niveles + búsqueda semántica BM25
│   │   └── ModelsTab.tsx             # Catálogo unificado con favoritos (★) y filtros por tier
│   └── services/firestoreStore.ts    # Persistencia Firestore aislada por UID con reglas estrictas
├── tests/                            # security.test.ts, security31.test.ts, evolution31.test.ts, etc.
├── firestore.rules                   # Reglas Firestore validadas por UID, email verificado y schema
├── firebase-blueprint.json           # Esquema declarativo Firestore
└── security_spec.md                  # Especificación de seguridad, fronteras de confianza y Dirty Dozen
```

## Variables de entorno relevantes (`.env.example`)

- `MINATO_ALLOW_EXTERNAL=false`: mantiene el servidor escuchando únicamente en `127.0.0.1` salvo activación explícita.
- `MINATO_ADMIN_SECRET`: secreto administrativo requerido para rutas sensibles cuando se habilita acceso externo o protección administrativa adicional.
- `MINATO_VAULT_SECRET`: clave maestra opcional para cifrado AES-256-GCM de credenciales locales.
- `MINATO_PREVIEW_ORIGIN`: origen dedicado opcional para aislar las vistas previas de Live Studio.
- `MINATO_DOCKER_SANDBOX=false`: habilita ejecución aislada en contenedor Docker cuando está disponible en el host.
- `MINATO_DATA_DIR`: ruta personalizada para almacenamiento local persistente (por defecto `~/.minato`).

## Requisitos y ejecución

```bash
npm install
cp .env.example .env   # opcional
npm run dev            # Inicia Express + Vite en http://127.0.0.1:3000
```

## Verificación, linting y pruebas

```bash
npm test               # Suite completa (seguridad, reglas Firestore, evolución 3.1 y router)
npm run typecheck      # Verificación TypeScript estricta (tsc --noEmit)
npm run lint:eslint    # ESLint + plugin eslint-plugin-security-rules para firestore.rules
npm run build          # Compilación de producción con chunks lazy (Vite)
```
