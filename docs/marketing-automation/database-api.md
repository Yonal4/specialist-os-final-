# Marketing Automation — Database and API Foundation

## Schema and ownership

Migration 016 adds organization-scoped paths for settings, brand profiles, goals, strategies, campaigns and campaign channels, content, media assets, social accounts, email campaigns, contacts, audience segments, leads, and analytics snapshots. Every new path is nested beneath `/organizations/{organizationId}`.

Workflow definitions and runs, AI orchestrator tasks, approval requests, integration configurations, and security audit history remain owned by their existing modules. Marketing records reference those records by organization-scoped IDs instead of duplicating their stores or provider credentials.

The existing migration runner verifies blueprint paths; it does not issue Firestore DDL or move production data. Migration 016 is additive. Rollback means removing only its new blueprint entity/path definitions after confirming that no marketing records have been written. Firestore rules default-deny these paths, so clients must use the authenticated API.

## API

All endpoints are under `/api/v1/marketing`, require existing authentication and verified email, and authorize access with the active organization and team RBAC.

- `GET /settings?organizationId=...` and `PUT /settings`
- `GET /brand-profile?organizationId=...` and `PUT /brand-profile`
- `GET /resources?organizationId=...&kind=...&status=...&q=...&page=1&pageSize=25`
- `POST /resources`, `GET /resources/:resourceId`, `PATCH /resources/:resourceId`, and `DELETE /resources/:resourceId`

Reads require `marketing:view`; writes require `marketing:manage`. Inputs use strict Zod schemas. Lists return `{ data, pagination }`; item responses return `{ data }`. Errors use the shared request-ID error response. Existing request logging and route rate limits are reused.

Settings define autonomy budgets and channel allowlists, with no provider keys. Brand profiles contain brand voice and identity guidance. Resource records are metadata-only; customer PII, content bodies, media binaries, and provider credentials belong to feature-specific implementations.

## Storage and indexes

The existing business modules persist their server-side records in atomic JSON snapshots under `.data/`; Marketing follows that convention. Each list and lookup includes organization ID. Atomic rename protects snapshot writes from partial files, but the current repository convention does not provide cross-process transactions or database composite indexes. Before horizontally scaling, move these records to the declared Firestore paths with transactional writes and composite indexes for organization, kind/status, and update time.

## Deferred work

Campaign execution, contact consent management, provider connections, media generation jobs, analytics aggregation, and durable scheduling remain for later stages. No provider integration is reported as connected.


## Brand and business knowledge

The Marketing brand profile stores company description, products and services overview, target markets, customer profiles, pricing information, unique selling propositions, voice traits, guidelines, restrictions, and brand colors. Product/service and competitor catalog entries use the shared Marketing resource API and organization-scoped records.

Brand and business reference files, including supported image formats, use the existing Knowledge Hub. Marketing users with Knowledge Hub management access can create the organization-scoped “Marketing Reference” collection, upload files, review processing status, and retrieve relevant passages. The existing Knowledge Hub retrieval helper remains the source of indexed document citations; Marketing does not create a second document or search store.

For organization-scoped marketing requests, the AI routes load the saved Marketing profile and catalog only when the requester also has `marketing:view`. The AI orchestrator keeps using the existing tenant-scoped Knowledge Hub citations. Personal-scope conversations do not receive Marketing profile data.


## Strategy plans

Marketing strategy goals and plans are stored as organization-scoped `goal` and `strategy` resources. The API supports an optional validated `details` field (up to 20,000 characters) for the editable plan; summary and status remain on the shared resource record. Strategy generation calls the existing organization AI conversation API in automatic mode, which routes Knowledge Hub requests through the existing orchestrator when the user and provider configuration permit it. No external market research or campaign execution is claimed. Conversion creates a draft campaign that references the approved strategy.


## Campaign management (Step 06)

Campaigns use the organization-scoped Marketing resource store with a structured `campaign` payload. The payload records objective, target audience, supported channel selections, integer minor-unit budget and currency, optional ISO 8601 start/end times, channel activities, and the linked Human Approval request. Each campaign stores a capped activity history.

Campaign lifecycle mutations use `POST /api/v1/marketing/campaigns/:resourceId/transition`; the service validates allowed transitions and rejects status changes through generic resource updates. `POST /api/v1/marketing/campaigns/:resourceId/request-approval` creates a request in the existing Human Approval system and moves a planning campaign into pending approval. Transitioning to approved requires the linked approval record to have an approved decision and to reference the same campaign. Duplication resets status, schedule, approval linkage, and activity progress. Campaign creation, updates, transitions, approval requests, and deletion remain organization-authorized.

Publishing and paid-media spend are intentionally not executed by this module. Provider execution and spend authorization require configured integrations and separate policy enforcement.


## AI content creation (Step 07)

Content Studio uses the existing AI Orchestrator conversation and organization Marketing/Knowledge Hub context. It supports channel-oriented social and ad copy, headlines, product and email copy, blog and SEO content, YouTube metadata, video scripts, repurposing, and variations. The prompt includes the selected language, channel, audience, objective, optional source text, saved brand voice/guidelines/restrictions, and retrieved Knowledge Hub citations where permitted. Generated results are validated for non-empty output and a 12,000-character editor limit, and remain drafts.

Content items are stored as organization-scoped `content_item` resources. Their JSON details envelope records editable text, channel/type/language, campaign and media asset references, an optional planning date, approval linkage, and up to five prior text versions. Requesting review creates a request in the existing Human Approval system. A reviewer decision can be synchronized into the content record; even an approved item remains a draft until an authorized publishing integration executes it. A planning date records intent only and does not schedule external publication.
