import type { NextFunction, Response } from 'express';
import { ValidationError } from '../lib/errors.ts';
import type { PermissionKey } from '../lib/rbac.ts';
import { teamStore, type EffectiveMemberPermissions } from '../services/teamStore.ts';
import type { AuthRequest } from './auth.ts';

export interface AuthorizedRequest extends AuthRequest {
  orgPermissions?: EffectiveMemberPermissions;
}

function resolveRequestOrganizationId(req: AuthRequest): string {
  const fromParams =
    typeof req.params.organizationId === 'string'
      ? req.params.organizationId.trim()
      : '';
  const fromQuery =
    typeof req.query.organizationId === 'string'
      ? req.query.organizationId.trim()
      : '';
  const fromBody =
    req.body &&
    typeof req.body === 'object' &&
    typeof (req.body as { organizationId?: unknown }).organizationId === 'string'
      ? ((req.body as { organizationId: string }).organizationId || '').trim()
      : '';

  return fromParams || fromBody || fromQuery;
}

export function requireOrgPermission(
  permission: PermissionKey,
  options?: { allowPersonalScope?: boolean; customMessage?: string }
) {
  return (req: AuthorizedRequest, _res: Response, next: NextFunction): void => {
    try {
      const userId = req.authUser?.uid;
      if (!userId) {
        next(new ValidationError('Authenticated user is required.'));
        return;
      }

      if (req.authUser) {
        teamStore.recordUserIdentity({
          userId: req.authUser.uid,
          email: req.authUser.email,
          displayName: req.authUser.displayName,
        });
      }

      const organizationId = resolveRequestOrganizationId(req);
      if (!organizationId || organizationId === 'personal') {
        if (options?.allowPersonalScope) {
          next();
          return;
        }
        throw new ValidationError('organizationId is required for this endpoint.');
      }

      req.orgPermissions = teamStore.assertPermission(
        organizationId,
        userId,
        permission,
        options?.customMessage
      );
      next();
    } catch (err) {
      next(err);
    }
  };
}
