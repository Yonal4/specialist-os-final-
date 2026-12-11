import { Router, type Response } from 'express';
import { z } from 'zod';
import { ValidationError } from '../lib/errors.ts';
import {
  acceptInvitationSchema,
  createInvitationSchema,
  invitationOrgActionSchema,
  transferOwnershipSchema,
  updateMemberPermissionsSchema,
  updateMemberRoleSchema,
  updateMemberStatusSchema,
  updateRolePolicySchema,
} from '../lib/rbac.ts';
import { isValidPrimaryRole } from '../lib/tenant.ts';
import {
  requireAuth,
  requireVerifiedEmail,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import { approvalStore } from '../services/approvalStore.ts';
import { organizationStore } from '../services/organizationStore.ts';
import { teamStore } from '../services/teamStore.ts';
import { workflowStore } from '../services/workflowStore.ts';

export const teamRouter = Router();

const teamMutationLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 60,
  keyPrefix: 'team-rbac',
});

const acceptTokenSchema = z.object({
  inviteToken: z.string().trim().min(6, 'Invite code is required').max(200),
});

function getOrgIdQuery(req: AuthRequest): string {
  const raw =
    typeof req.query.organizationId === 'string'
      ? req.query.organizationId.trim()
      : '';
  if (!raw) {
    throw new ValidationError('organizationId query parameter is required.');
  }
  return raw;
}

function getParam(val: string | string[]): string {
  return Array.isArray(val) ? val[0] || '' : val || '';
}

function syncCallerIdentity(req: AuthRequest): void {
  if (!req.authUser) return;
  teamStore.recordUserIdentity({
    userId: req.authUser.uid,
    email: req.authUser.email,
    displayName: req.authUser.displayName,
  });
}

teamRouter.use('/v1/team', requireAuth, requireVerifiedEmail);

teamRouter.get('/v1/team/overview', (req: AuthRequest, res: Response) => {
  syncCallerIdentity(req);
  const organizationId = getOrgIdQuery(req);
  const overview = teamStore.getTeamOverview({
    organizationId,
    userId: req.authUser!.uid,
    userEmail: req.authUser!.email,
    userDisplayName: req.authUser!.displayName,
  });
  res.status(200).json(overview);
});

teamRouter.get('/v1/team/my-permissions', (req: AuthRequest, res: Response) => {
  syncCallerIdentity(req);
  const organizationId = getOrgIdQuery(req);
  const resolved = teamStore.resolveMemberPermissions(
    organizationId,
    req.authUser!.uid
  );
  res.status(200).json(resolved);
});

teamRouter.get('/v1/team/invitations/mine', (req: AuthRequest, res: Response) => {
  syncCallerIdentity(req);
  const invitations = teamStore.listPendingInvitationsForEmail(
    req.authUser!.email
  );
  res.status(200).json({ invitations });
});

teamRouter.post(
  '/v1/team/invitations',
  teamMutationLimiter,
  validateBody(createInvitationSchema),
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const body = req.body as z.infer<typeof createInvitationSchema>;
    const result = teamStore.createInvitation({
      organizationId: body.organizationId,
      actorUserId: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      email: body.email,
      displayName: body.displayName,
      role: body.role,
      note: body.note,
      expiresInDays: body.expiresInDays,
    });
    res.status(201).json(result);
  }
);

teamRouter.post(
  '/v1/team/invitations/:invitationId/resend',
  teamMutationLimiter,
  validateBody(invitationOrgActionSchema),
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const invitationId = getParam(req.params.invitationId);
    const body = req.body as z.infer<typeof invitationOrgActionSchema>;
    const result = teamStore.resendInvitation({
      organizationId: body.organizationId,
      invitationId,
      actorUserId: req.authUser!.uid,
      actorEmail: req.authUser!.email,
    });
    res.status(200).json(result);
  }
);

teamRouter.post(
  '/v1/team/invitations/:invitationId/revoke',
  teamMutationLimiter,
  validateBody(invitationOrgActionSchema),
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const invitationId = getParam(req.params.invitationId);
    const body = req.body as z.infer<typeof invitationOrgActionSchema>;
    const result = teamStore.revokeInvitation({
      organizationId: body.organizationId,
      invitationId,
      actorUserId: req.authUser!.uid,
      actorEmail: req.authUser!.email,
    });
    res.status(200).json(result);
  }
);

teamRouter.post(
  '/v1/team/invitations/accept-token',
  teamMutationLimiter,
  validateBody(acceptTokenSchema),
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const body = req.body as z.infer<typeof acceptTokenSchema>;
    const result = teamStore.acceptInvitation({
      inviteToken: body.inviteToken,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email,
      userDisplayName: req.authUser!.displayName,
    });
    res.status(200).json(result);
  }
);

teamRouter.post(
  '/v1/team/invitations/:invitationId/accept',
  teamMutationLimiter,
  validateBody(acceptInvitationSchema),
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const invitationId = getParam(req.params.invitationId);
    const body = req.body as z.infer<typeof acceptInvitationSchema>;
    const result = teamStore.acceptInvitation({
      invitationId,
      inviteToken: body.inviteToken,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email,
      userDisplayName: req.authUser!.displayName,
    });
    res.status(200).json(result);
  }
);

teamRouter.get('/v1/team/members/:userId', (req: AuthRequest, res: Response) => {
  syncCallerIdentity(req);
  const organizationId = getOrgIdQuery(req);
  const targetUserId = getParam(req.params.userId);
  const member = teamStore.getMemberDetail({
    organizationId,
    actorUserId: req.authUser!.uid,
    targetUserId,
  });

  const actorPerms = teamStore.resolveMemberPermissions(
    organizationId,
    req.authUser!.uid
  );

  const recentApprovals = actorPerms.effectivePermissions.includes('approvals:view')
    ? approvalStore
        .listRequests(organizationId)
        .filter(
          (r) =>
            r.requestedBy === targetUserId ||
            r.assignedReviewerId === targetUserId ||
            r.reviewedBy === targetUserId
        )
        .slice(0, 12)
        .map((r) => ({
          id: r.id,
          title: r.title,
          status: r.status,
          riskLevel: r.riskLevel,
          relation:
            r.reviewedBy === targetUserId
              ? 'reviewed'
              : r.assignedReviewerId === targetUserId
                ? 'assigned'
                : 'requested',
          updatedAt: r.updatedAt,
        }))
    : [];

  const recentWorkflowRuns = actorPerms.effectivePermissions.includes('workflows:view')
    ? workflowStore
        .listRuns(organizationId, { limit: 100 })
        .filter((run) => run.triggeredBy === targetUserId)
        .slice(0, 10)
        .map((run) => ({
          id: run.id,
          workflowId: run.workflowId,
          workflowName: run.workflowName,
          status: run.status,
          createdAt: run.createdAt,
        }))
    : [];

  const canViewAudit =
    actorPerms.effectivePermissions.includes('audit:view') ||
    actorPerms.effectivePermissions.includes('team:manage_permissions') ||
    actorPerms.effectivePermissions.includes('team:manage_roles');

  const auditLogs = canViewAudit
    ? teamStore
        .listAuditLogs({
          organizationId,
          actorUserId: req.authUser!.uid,
          limit: 200,
        })
        .filter((l) => l.targetUserId === targetUserId || l.actorUserId === targetUserId)
        .slice(0, 20)
    : [];

  // Also include org summary name
  const org = organizationStore.getOrganizationRaw(organizationId);

  res.status(200).json({
    organizationId,
    organizationName: org?.name || organizationId,
    member,
    recentApprovals,
    recentWorkflowRuns,
    auditLogs,
  });
});

teamRouter.patch(
  '/v1/team/members/:userId/role',
  teamMutationLimiter,
  validateBody(updateMemberRoleSchema),
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const targetUserId = getParam(req.params.userId);
    const body = req.body as z.infer<typeof updateMemberRoleSchema>;
    const result = teamStore.assignMemberRole({
      organizationId: body.organizationId,
      actorUserId: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      targetUserId,
      nextRole: body.role,
      note: body.note,
    });
    res.status(200).json(result);
  }
);

teamRouter.patch(
  '/v1/team/members/:userId/status',
  teamMutationLimiter,
  validateBody(updateMemberStatusSchema),
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const targetUserId = getParam(req.params.userId);
    const body = req.body as z.infer<typeof updateMemberStatusSchema>;
    const result = teamStore.updateMemberStatus({
      organizationId: body.organizationId,
      actorUserId: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      targetUserId,
      nextStatus: body.status,
      reason: body.reason,
    });
    res.status(200).json(result);
  }
);

teamRouter.put(
  '/v1/team/members/:userId/permissions',
  teamMutationLimiter,
  validateBody(updateMemberPermissionsSchema),
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const targetUserId = getParam(req.params.userId);
    const body = req.body as z.infer<typeof updateMemberPermissionsSchema>;
    const result = teamStore.updateMemberPermissions({
      organizationId: body.organizationId,
      actorUserId: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      targetUserId,
      grantedPermissions: body.grantedPermissions,
      revokedPermissions: body.revokedPermissions,
      note: body.note,
    });
    res.status(200).json(result);
  }
);

teamRouter.delete(
  '/v1/team/members/:userId',
  teamMutationLimiter,
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const organizationId = getOrgIdQuery(req);
    const targetUserId = getParam(req.params.userId);
    const result = teamStore.removeMember({
      organizationId,
      actorUserId: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      targetUserId,
    });
    res.status(200).json(result);
  }
);

teamRouter.post(
  '/v1/team/ownership/transfer',
  teamMutationLimiter,
  validateBody(transferOwnershipSchema),
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const body = req.body as z.infer<typeof transferOwnershipSchema>;
    const result = teamStore.transferOwnership({
      organizationId: body.organizationId,
      actorUserId: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      targetUserId: body.targetUserId,
      previousOwnerNewRole: body.previousOwnerNewRole,
    });
    res.status(200).json(result);
  }
);

teamRouter.put(
  '/v1/team/roles/:role/policy',
  teamMutationLimiter,
  validateBody(updateRolePolicySchema),
  (req: AuthRequest, res: Response) => {
    syncCallerIdentity(req);
    const roleParam = getParam(req.params.role);
    if (!isValidPrimaryRole(roleParam)) {
      throw new ValidationError(`Invalid organization role "${roleParam}".`);
    }
    const body = req.body as z.infer<typeof updateRolePolicySchema>;
    const result = teamStore.updateRolePolicy({
      organizationId: body.organizationId,
      actorUserId: req.authUser!.uid,
      actorEmail: req.authUser!.email,
      role: roleParam,
      permissions: body.permissions,
      resetToDefault: body.resetToDefault,
    });
    res.status(200).json(result);
  }
);

teamRouter.get('/v1/team/audit', (req: AuthRequest, res: Response) => {
  syncCallerIdentity(req);
  const organizationId = getOrgIdQuery(req);
  const rawLimit = Number(req.query.limit || 200);
  const limit = Number.isFinite(rawLimit) ? rawLimit : 200;
  const auditLogs = teamStore.listAuditLogs({
    organizationId,
    actorUserId: req.authUser!.uid,
    limit,
  });
  res.status(200).json({ organizationId, auditLogs });
});
