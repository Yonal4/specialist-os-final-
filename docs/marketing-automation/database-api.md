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

## AI image generation

The image engine uses the existing authenticated Marketing API and organization permission checks. Provider configuration exposes only provider IDs, whether a server-side credential is configured, and supported model capabilities. It never returns credentials to the browser.

- `GET /api/v1/marketing/images/providers?organizationId=...` reports provider/model capabilities.
- `POST /api/v1/marketing/images/jobs` accepts a validated prompt, provider/model, operation, reference images, dimensions, output format, and variation count; it returns a queued job.
- `GET /api/v1/marketing/images/jobs/:jobId?organizationId=...` returns the organization-scoped job state.
- `GET /api/v1/marketing/images/assets/:assetId?organizationId=...` returns a saved generated image only to an authorized organization member.
- Generated media can be removed with the existing resource delete endpoint, which removes its stored image file too.

OpenAI uses the Images API generation and edit endpoints. This adapter maps aspect ratio and resolution to supported dimensions and handles PNG, JPEG, and WebP. Gemini uses the Interactions API with image response formatting and reference-image inputs; it supports PNG and JPEG here. Since Gemini does not guarantee a requested number of images from one response, the adapter makes one provider request per requested variation. The adapters validate the returned bytes and MIME signature. A job becomes successful only after an actual provider image is stored.

Provider docs: [OpenAI Image generation](https://developers.openai.com/api/docs/guides/image-generation) and [Gemini image generation](https://ai.google.dev/gemini-api/docs/image-generation).

Set `OPENAI_API_KEY` and/or the existing `GEMINI_API_KEY` on the server. Provider requests time out after `IMAGE_PROVIDER_TIMEOUT_MS` (default 300 seconds). The client receives only capability/configuration status, never the key. Cost is recorded as unavailable when a provider response does not supply a reliable cost; token usage is retained when reported.

Jobs are currently queued in-process with a concurrency limit, and job metadata is persisted to a local snapshot under `.data/`. A process restart marks unfinished work as failed rather than claiming it completed. Use a single application process for image workers until this queue is replaced with a durable shared worker/queue for multi-instance deployments. Generated binary assets are stored under `MARKETING_IMAGE_STORAGE_DIR` or `.data/marketing-images`; production deployments must configure a persistent, access-controlled volume and backups. Reference image uploads are limited to 7 MB total per request.

Build/test note: provider calls require credentials for live integration checks. Unit tests cover request validation and declared provider capabilities; no live provider call is made by those tests.


## AI video generation (Step 09)

The Marketing Video Studio uses a provider adapter and an organization-scoped asynchronous job API. It supports text-to-video and image-to-video, provider-specific ratios, durations and resolutions, private polling, output validation, MP4 storage, retry accounting, and an explicit opt-in provider fallback. The fallback router selects only a configured model that supports the exact requested ratio, duration, resolution and reference image format. It may select a configured compatible alternative before submission when the chosen provider is not configured, or after a definitive request rejection; network timeouts and transient errors are never resubmitted to another provider because the original task may already have been accepted.

### BytePlus Seedance

The Seedance adapter uses BytePlus ModelArk's documented task API. It creates one provider task per Marketing job, polls task status, downloads the result before the temporary provider URL expires, verifies MP4 bytes, and stores the file under the organization media path. The 2.5 and 2.5 Flash models expose different duration and resolution options. The API secret is server-only:

- `BYTEPLUS_ARK_API_KEY` configures the adapter.
- Jobs use `MARKETING_VIDEO_TIMEOUT_MS` (default 20 minutes) and poll with bounded retry/backoff.
- `MARKETING_VIDEO_STORAGE_DIR` may point to a persistent private volume; the default is `.data/marketing-videos`.

See [BytePlus create video task](https://docs.byteplus.com/en/docs/modelark/create-video-generation-task-api), [retrieve task](https://docs.byteplus.com/en/docs/modelark/get-video-generation-task-api), and [Seedance 2.5 capabilities](https://docs.byteplus.com/en/docs/modelark/seedance-2-5).

### Google Cloud Veo

Google's Gemini API Veo 3.1 Preview endpoints have been shut down. This integration uses the separately documented Google Cloud Gemini Platform / Vertex Veo 3.1 API. It requires all of `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_SERVICE_ACCOUNT_JSON`, and `GOOGLE_CLOUD_VIDEO_STORAGE_URI` (a private `gs://` output prefix); `GOOGLE_CLOUD_LOCATION` defaults to `us-central1`. The service account exchanges a short-lived JWT assertion for a server-side OAuth token, submits a long-running `predictLongRunning` operation, polls `fetchPredictOperation`, and streams the resulting Cloud Storage object into organization-owned local video storage. Veo capabilities are restricted to the officially documented model-specific ratios, durations, resolutions and reference image formats.

See [Google Cloud Veo model capabilities](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/veo/3-1-generate), [video generation and polling](https://docs.cloud.google.com/gemini/platform/models/video/generate-videos-from-text), and [video from references](https://docs.cloud.google.com/gemini/platform/models/video/generate-videos-from-references).

All video endpoints are under `/api/v1/marketing/videos`, require the existing authenticated/verified-email session and organization RBAC, and return job metadata without provider credentials:
- `GET /providers?organizationId=...`
- `POST /jobs` (returns HTTP 202 with the queued job)
- `GET /jobs/:jobId?organizationId=...`
- `GET /assets/:assetId?organizationId=...` streams the stored MP4 for download.

A Seedance task currently returns one video, so each variation is a separate job with its own idempotency key; there is no native batch-variation claim in this adapter. Storyboards can be described as sequenced scene beats in the prompt, which are sent to the provider as one generation request.\n\nProvider prices are not inferred from token usage: cost stays `null` and the job reports that the provider did not supply a reliable cost value. A duplicate client request with the same organization, user and idempotency key returns the existing job; reusing a key with different input is rejected. Provider submission is never blindly retried. Polling failures may retry a bounded number of times. Jobs in progress when the process restarts are marked failed; use one application process for video workers until job dispatch and state move to a durable shared queue. Store outputs on a private persistent volume and maintain backups.

Build and live provider tests require a local checkout plus configured BytePlus and/or Google Cloud credentials and a writable GCS bucket. Unit tests cover request validation, capability differences, and duplicate-job handling without contacting providers.
