# Marketing Automation — Foundation

## Scope

This document records Stage 01 of the Marketing Automation module. It establishes the module boundary and shared contracts only. Campaigns, content authoring, provider connections, media jobs, analytics, and user interface work belong to later stages.

## Existing platform foundations

The repository already provides the systems Marketing Automation must reuse:

- **Authentication and authorization:** Firebase-backed identity, Express authentication middleware, organization membership, and permission checks.
- **Tenant isolation:** organization-scoped records and helpers in `server/lib/tenant.ts`.
- **AI:** provider interfaces and registry in `server/lib/ai/`, with task planning and governed execution in `server/lib/orchestrator/` and `server/services/orchestratorEngine.ts`.
- **Human approval:** approval records and decisions in `server/services/approvalFactory.ts`, `approvalService.ts`, and the approval store.
- **Workflow automation:** workflow contracts, store, engine, and service under `server/lib/workflows/` and `server/services/workflow*`.
- **External integrations:** provider catalog, organization connections, encrypted credentials, action execution, and approval gates under `server/lib/integrations/` and `server/services/integration*`.
- **Background execution:** no general-purpose job queue is currently present. Long-running media work must add a durable queue in its own stage instead of pretending an in-process request is durable.
- **Persistence:** Firestore blueprint and versioned collection verification under `firebase-blueprint.json` and `server/db/migrations/`.

Marketing will not introduce parallel authentication, an AI provider registry, approval records, a workflow engine, or an integration credential store.

## Module boundary

The initial contracts live in `server/lib/marketing/types.ts` and are re-exported by `server/lib/marketing/index.ts`.

The module depends on ports for:

- AI task execution through the existing orchestrator.
- Event publication to the existing workflow engine.
- Approval requests through the existing approval center.
- External actions through the existing integration execution service.
- Image and video generation through capability-based provider adapters.

The ports carry an organization identifier and actor context so adapters can scope reads and writes to the active tenant. Provider credentials remain server-side and are intentionally absent from request and result contracts. Approval payloads use a server-side reference instead of embedding credentials or unrestricted raw payloads.

## Operation modes

- **Assistant mode** routes a direct user request through the existing orchestrator and returns its task identifier and status.
- **Autonomous mode** is only valid for an explicitly approved organization goal. Its policy must constrain channels, action kinds, and budget. Sensitive external writes still go through the existing approval center and integration execution layer.
- Enforcement belongs in server services, never in client-supplied mode or policy values alone. Each action must re-check the current organization, actor permissions, goal approval, and budget before execution.

## Planned module layout

```text
server/lib/marketing/       Shared domain types and provider contracts
server/services/marketing/  Tenant-scoped application services and adapters
server/routes/marketing.ts  Authenticated, validated API endpoints
server/jobs/marketing/      Durable scheduled and long-running work
server/db/migrations/       Organization-scoped Marketing collections
src/pages/marketing/        Marketing pages using the existing UI system
```

Only the shared domain contracts are introduced in Stage 01. Later stages should add a collection and migration only when persisted marketing data is implemented, and should add routes only when a complete service use case exists.

## Dependency direction

```text
Marketing routes -> Marketing services -> Marketing ports
                                      -> existing orchestrator
                                      -> existing workflow engine
                                      -> existing approval center
                                      -> existing integration execution
                                      -> media provider adapters
Marketing services -> organization-scoped stores
```

Shared contracts do not import route, UI, or storage implementations. Provider adapters implement the media contracts and are registered by server configuration in the media-provider stage. No new package dependency is required for this foundation.

## Credential and data handling

- Keep AI and media provider secrets in server environment configuration or an approved secret store.
- Store customer and campaign records beneath an organization path and validate tenant scope on every access.
- Do not log prompt attachments, customer contact data, provider tokens, or raw external action payloads.
- Return stable internal asset and task identifiers to the browser; keep provider-specific URLs and credentials behind server-side storage/access controls.
- External writes and budget-consuming autonomous actions require server-side policy checks; sensitive writes use the shared approval center.

## Deferred implementation

No marketing collections, migrations, provider credentials, API routes, or UI are added in this foundation. No external provider account or API credential is available or assumed. Image/video provider adapters, durable media jobs, marketing persistence, permissions, and workflows will be added in their respective feature stages.
