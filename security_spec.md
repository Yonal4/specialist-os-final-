# Security Specification — Specialist OS Multi-Tenant Foundation

## 1. Data Invariants
1. **Default Deny:** Any collection or path not explicitly matched is denied for all reads and writes.
2. **Organization Isolation:** A membership document under `/organizations/{organizationId}/memberships/{membershipId}` cannot exist without a valid parent `/organizations/{organizationId}`, and `membership.organizationId` must equal `{organizationId}`.
3. **PII Isolation:** `/users/{userId}` documents contain user email addresses and may only be read or written by the matching authenticated user (`request.auth.uid == userId`).
4. **No Self-Assigned Privileges:** Users creating a membership cannot assign themselves `'admin'` unless they are creating their own organization atomically or already hold an admin membership in that organization.
5. **Strict Schema & Size Bounds:** Every write must match exact `hasAll` / `hasOnly` key allowlists, string length bounds, ID regex (`^[a-zA-Z0-9_\-]+$`), and server-time (`request.time`) timestamps.
6. **Immutable Ownership & Creation Timestamps:** `ownerId`, `organizationId`, `userId`, and `createdAt` cannot be modified after creation.

## 2. Adversarial "Dirty Dozen" Payloads
1. **Unauthenticated Organization Read:** `GET /organizations/org_1` with `auth == null` -> `PERMISSION_DENIED`.
2. **Cross-Tenant Organization Read:** `GET /organizations/org_2` by member of `org_1` -> `PERMISSION_DENIED`.
3. **Ghost Field Injection on Organization Create:** `{ id: "org_1", name: "Acme", slug: "acme", ownerId: uid, plan: "starter", isEnterpriseVerified: true, createdAt: request.time, updatedAt: request.time }` -> `PERMISSION_DENIED`.
4. **Owner Spoofing on Organization Create:** `{ ..., ownerId: "other_uid" }` -> `PERMISSION_DENIED`.
5. **ID Poisoning:** `POST /organizations/{1500-char-id}` -> `PERMISSION_DENIED`.
6. **Client-Forged Timestamp:** `{ ..., createdAt: "2020-01-01T00:00:00Z" }` -> `PERMISSION_DENIED`.
7. **PII Scrape on `/users`:** `LIST /users` or `GET /users/other_uid` by authenticated non-owner -> `PERMISSION_DENIED`.
8. **Shadow Field on User Profile Update:** `UPDATE /users/{uid}` adding `isAdmin: true` -> `PERMISSION_DENIED`.
9. **Privilege Escalation on Membership Update:** Non-admin member updating own `/organizations/{orgId}/memberships/{uid}` `role` from `'member'` to `'admin'` -> `PERMISSION_DENIED`.
10. **Cross-Org Membership Injection:** Member of `org_1` creating membership under `/organizations/org_2/memberships/{uid}` -> `PERMISSION_DENIED`.
11. **Mismatched `organizationId` Field:** Creating membership at `/organizations/org_1/memberships/u1` with `organizationId: "org_2"` -> `PERMISSION_DENIED`.
12. **Client Write to System Migration Metadata:** `WRITE /_meta/001` by any authenticated user -> `PERMISSION_DENIED`.
13. **Cross-Tenant Profile Read/Write:** Non-member reading or writing `/organizations/org_2/profile/main` -> `PERMISSION_DENIED`.
14. **Spoofed User-Organization Reference:** Creating `/users/{uid}/organizations/org_2` without an atomic matching membership under `/organizations/org_2/memberships/{uid}` -> `PERMISSION_DENIED`.
15. **Unsafe Logo/Website URL Scheme:** Creating/updating organization `logoUrl` or `websiteUrl` with `javascript:` or `data:` URI -> `PERMISSION_DENIED`.
16. **Cross-Tenant Conversation Access:** Member of `org_1` reading, listing, updating, or deleting `/organizations/org_2/conversations/{convId}` -> `PERMISSION_DENIED`.
17. **Same-Org Cross-User Conversation Leak:** User B in `org_1` reading or mutating User A's private conversation `/organizations/org_1/conversations/{convId}` -> `PERMISSION_DENIED`.
18. **Usage Record Tampering:** Any user attempting to `UPDATE` or `DELETE` `/organizations/{orgId}/ai_usage/{usageId}` -> `PERMISSION_DENIED`.
19. **Secret/Token Injection in Firestore Integration Metadata:** Attempting to write `accessToken`, `refreshToken`, `apiKey`, or `clientSecret` to `/organizations/{orgId}/integrations/{providerId}` -> `PERMISSION_DENIED` (blocked by strict `hasOnly` allowlist).
20. **Unauthorized Integration Mutation:** Non-admin member attempting to connect or disconnect `/organizations/{orgId}/integrations/{providerId}` without admin privileges -> `PERMISSION_DENIED`.
21. **Integration Audit Log Tampering:** Attempting to `UPDATE` or `DELETE` `/organizations/{orgId}/integration_logs/{logId}` -> `PERMISSION_DENIED`.
22. **Unapproved Sensitive Action Execution Spoof:** Member attempting to set `status: 'approved'` or `status: 'executed'` directly on `/organizations/{orgId}/integration_approvals/{approvalId}` -> `PERMISSION_DENIED`.
23. **Cross-Tenant Orchestration Task Leak:** Member of `org_1` reading, listing, or modifying `/organizations/org_2/orchestrator_tasks/{taskId}` -> `PERMISSION_DENIED`.
24. **Unapproved Escalation Self-Approval:** Regular `member` without `admin` or `specialist` role setting `escalationStatus: 'approved'` on `/organizations/{orgId}/orchestrator_tasks/{taskId}` -> `PERMISSION_DENIED`.
25. **Orchestration Execution Log Tampering:** Any user attempting to `UPDATE` or `DELETE` `/organizations/{orgId}/orchestrator_tasks/{taskId}/logs/{logId}` -> `PERMISSION_DENIED`.
26. **Unrestricted Tool / Shadow Field Injection:** Writing unvalidated shadow fields or out-of-range confidence scores (`confidenceScore: 999`) to `/organizations/{orgId}/orchestrator_tasks/{taskId}` -> `PERMISSION_DENIED`.
27. **Unauthorized Specialist Agent Configuration Mutation:** Regular `member` without `admin` or `specialist` role modifying `/organizations/{orgId}/specialist_agents/{agentId}` or publishing instruction versions -> `PERMISSION_DENIED`.
28. **Cross-Tenant Specialist Agent Config & Execution Leak:** Member of `org_1` reading, listing, or modifying `/organizations/org_2/specialist_agents/{agentId}` or `/organizations/org_2/agent_executions/{executionId}` -> `PERMISSION_DENIED`.
29. **Immutable Agent Version & Execution History Tampering:** Attempting to `UPDATE` or `DELETE` `/organizations/{orgId}/specialist_agents/{agentId}/versions/{versionId}` or `/organizations/{orgId}/agent_executions/{executionId}` -> `PERMISSION_DENIED`.
30. **Invalid Specialist Agent Identifier or Unbounded Instruction Injection:** Writing an unregistered `agentId` or instruction exceeding 8000 characters -> `PERMISSION_DENIED`.
31. **Cross-Tenant Knowledge Hub Leak:** Member of `org_1` reading, listing, uploading, editing, archiving, or deleting `/organizations/org_2/knowledge_collections/{collectionId}`, `/organizations/org_2/knowledge_sources/{sourceId}`, `/organizations/org_2/knowledge_processing_jobs/{jobId}`, or `/organizations/org_2/knowledge_chunks/{chunkId}` -> `PERMISSION_DENIED`.
32. **Spoofed Indexing Status on Source Create:** Client creating `/organizations/{orgId}/knowledge_sources/{sourceId}` claiming `processingStatus: 'indexed'` without real extracted text/chunk counts or trying to inject a server filesystem path into `storageKey` -> rejected by backend pipeline and bounded validation rules.
33. **Knowledge Processing Job Tampering or Deletion:** Any client attempting to `DELETE` `/organizations/{orgId}/knowledge_processing_jobs/{jobId}` or `UPDATE` immutable `knowledge_chunks/{chunkId}` -> `PERMISSION_DENIED`.
34. **Shadow Field Injection on Knowledge Collection/Source:** Adding unapproved fields (e.g. `isGlobalPublic: true` or `rawFilesystemPath`) to Knowledge Hub documents -> `PERMISSION_DENIED`.
35. **Cross-Tenant Document Intelligence Access:** Member of `org_1` reading, listing, downloading, exporting, reprocessing, or deleting `/organizations/org_2/documents/{documentId}` or `/organizations/org_2/document_jobs/{jobId}` -> `PERMISSION_DENIED`.
36. **Document Storage Traversal / Tampering:** Client mutating `storageKey`, `sha256`, `sizeBytes`, `fileName`, or injecting `..` path traversal into document storage identifiers -> `PERMISSION_DENIED` and rejected by `resolveConfinedStoragePath`.
37. **Document Processing Job Deletion or Provenance Spoofing:** Client attempting to `DELETE` `/organizations/{orgId}/document_jobs/{jobId}` or spoof `uploadedBy` / `triggeredBy` to another UID -> `PERMISSION_DENIED`.
38. **False Compliance Verification Prevention:** Document validation engine strictly blocks `complianceStatus: 'verified_with_evidence'` when zero Knowledge Hub policy citations exist or when critical warnings/missing evidence remain.
39. **Cross-Tenant Approval Request Access:** Member of `org_1` attempting to read, list, assign, comment on, or decide `/organizations/org_2/approval_requests/{approvalId}` -> `PERMISSION_DENIED`.
40. **Unauthorized Member Approval / Pre-Approval Execution:** Regular `member` without `admin` or `specialist` role attempting to approve, reject, request changes, or assign a reviewer -> `PERMISSION_DENIED` (and backend strictly blocks sensitive action execution until authorized approval is granted).
41. **High-Risk Admin Gate & Assignee Lock:** Specialist attempting to approve an `admin`-required integration/critical approval or non-assigned reviewer attempting to override another assigned reviewer's queue item -> `PERMISSION_DENIED`.
42. **Immutable Approval Audit Record Tampering:** Any user attempting to `UPDATE` or `DELETE` `/organizations/{orgId}/approval_requests/{approvalId}/audit/{auditId}` or `/comments/{commentId}` -> `PERMISSION_DENIED`.
43. **Terminal State Replay Attack:** Attempting to re-approve or flip a `'rejected'`, `'executed'`, or `'cancelled'` approval request back to `'pending'` or `'approved'` -> `PERMISSION_DENIED` / `409 Conflict`.
44. **Cross-User Notification Read/Mutation:** Member A attempting to read, mark read, or delete Member B's `/organizations/{orgId}/approval_notifications/{notificationId}` -> `PERMISSION_DENIED`.
45. **Cross-Tenant Workflow Access:** Member of `org_1` reading, listing, modifying, triggering, pausing, resuming, or cancelling `/organizations/org_2/workflows/{workflowId}` or `/organizations/org_2/workflow_runs/{runId}` -> `PERMISSION_DENIED`.
46. **Immutable Workflow Version & Audit Tampering:** Any user attempting to `UPDATE` or `DELETE` `/organizations/{orgId}/workflows/{workflowId}/versions/{versionId}` or `/organizations/{orgId}/workflow_runs/{runId}/audit/{auditId}` -> `PERMISSION_DENIED`.
47. **Workflow Approval Gate Bypass:** Non-reviewer member attempting to resume or mark `'completed'` a `workflow_runs/{runId}` record currently paused in `status: 'awaiting_approval'` -> `PERMISSION_DENIED` and blocked by `resumeWorkflowRunService`.
48. **Unauthorized Workflow Definition Mutation & Terminal Replay:** Regular `member` without `admin` or `specialist` role creating or editing workflow definitions, or any client modifying a `'completed'` or `'cancelled'` workflow run -> `PERMISSION_DENIED`.
49. **Cross-Tenant Team & RBAC Isolation:** Member of `org_1` attempting to list members, invite teammates, edit role policies, override permissions, view team audit logs, or transfer ownership in `org_2` -> `PERMISSION_DENIED` / `403 Forbidden`.
50. **Last Authorized Owner Lockout Protection:** Owner or Admin attempting to remove, suspend, or demote the sole remaining active `owner` of an organization without first transferring ownership or promoting another active owner -> blocked with `409 Conflict` and `PERMISSION_DENIED`.
51. **Owner Privilege Escalation Guard:** Non-owner (`admin`, `manager`, `reviewer`, `employee`) attempting to invite someone as `'owner'`, promote a member (or themselves) to `'owner'`, edit the `'owner'` role policy, or mutate an owner's account status -> `PERMISSION_DENIED` / `403 Forbidden`.
52. **Email-Verified & Identity-Bound Invitation Acceptance:** Authenticated user attempting to accept another user's email invitation, spoof `acceptedBy`, or replay an expired/revoked/already-accepted invitation token -> `403 Forbidden` / `409 Conflict` / `PERMISSION_DENIED`.
53. **Immutable Team Governance Audit Trail:** Any user attempting to `UPDATE` or `DELETE` `/organizations/{orgId}/team_audit/{logId}` records -> `PERMISSION_DENIED`.
54. **Cross-Tenant Analytics & Activity Isolation:** Member of `org_1` querying analytics metrics, `/organizations/org_2/usage_events/{eventId}`, `/organizations/org_2/activity_events/{eventId}`, or exporting `org_2` analytics reports -> `403 Forbidden` / `PERMISSION_DENIED`.
55. **Separated Security Audit Access Control:** Standard `employee` / `member` lacking `audit:view` attempting to list `/organizations/{orgId}/security_audit_logs`, call `/api/v1/analytics/audit`, or export `scope=audit` / `scope=full` reports -> `403 Forbidden` / `PERMISSION_DENIED`.
56. **Immutable Usage, Activity & Audit Records:** Any client attempting to `UPDATE`, `DELETE`, or forge `userId`/`actorUserId` on `/organizations/{orgId}/usage_events`, `/activity_events`, or `/security_audit_logs` -> `PERMISSION_DENIED`.
57. **CSV Formula Injection & Client-Forged Cost Tampering:** Report export payloads neutralize leading `=`, `+`, `-`, `@`, `\t`, `\r` formula triggers, and model token costs are computed strictly server-side from verified usage records rather than client-supplied figures.
58. **Client-Side Plan Spoofing & Direct Billing Writes:** Client creating an organization with `plan: 'enterprise'`, updating `PATCH /v1/organizations/:id` with `plan: 'business'`, or writing `/organizations/{orgId}/billing_subscription/*` / `billing_invoices/*` directly -> `403 Forbidden` / `PERMISSION_DENIED`.
59. **Forged Webhook & Unverified Checkout Replay:** `POST /api/v1/billing/webhook` without a valid cryptographic `Stripe-Signature` over `req.rawBody` -> `400/401` rejected; navigating to `?checkout=success` without a verified Stripe subscription never upgrades plan state.
60. **Raw Card Storage Prohibition:** Billing endpoints and persistence schemas strictly forbid raw card PAN, CVC, or full payment secrets, accepting and storing only tokenized brand/last4/expiration metadata synced from Stripe.
61. **Quota Bypass Prevention:** Exceeding plan limits (AI requests, AI tokens, team members, specialist agent runs, workflow runs, documents) returns `402 USAGE_LIMIT_EXCEEDED` across execution and invitation routes until upgraded via verified provider billing.
62. **Cross-Tenant Sales & CRM Isolation:** Member of `org_1` attempting to read, list, create, update, or delete `/organizations/org_2/sales_customers/*`, `sales_leads/*`, `sales_pipeline_stages/*`, `sales_deals/*`, `sales_message_threads/*`, or `sales_followups/*` -> `403 Forbidden` / `PERMISSION_DENIED`.
63. **Sales RBAC & Delete Gate:** Standard employees lacking `sales:reports` cannot fetch `/api/v1/sales/reports`, and non-admin members cannot delete customer, lead, pipeline stage, deal, thread, or follow-up records (`PERMISSION_DENIED`).
64. **Immutable Sales Thread Messages & Provenance:** Messages under `/organizations/{orgId}/sales_message_threads/{threadId}/messages/{messageId}` are append-only (`allow update, delete: if false`) and `createdBy` / `organizationId` / `createdAt` remain immutable across all Sales & Customers records.

