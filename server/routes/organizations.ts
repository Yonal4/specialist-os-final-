import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { UnauthorizedError } from '../lib/errors.ts';
import { fetchVerifiedUserOrganizationsFromFirestore } from '../lib/firestoreRest.ts';
import { logger } from '../lib/logger.ts';
import {
  requireAuth,
  requireVerifiedEmail,
  type AuthRequest,
} from '../middleware/auth.ts';
import { requireOrgPermission } from '../middleware/permissions.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import { organizationStore } from '../services/organizationStore.ts';
import { teamStore } from '../services/teamStore.ts';

export const organizationsRouter = Router();

const syncFirestoreRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  keyPrefix: 'org-sync-firestore',
});

const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Color must be a 6-digit hex code such as #7047F5');

const optionalHttpsUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine(
    (val) => val === '' || val.startsWith('https://'),
    'Logo URL must start with https://'
  );

const optionalWebUrlSchema = z
  .string()
  .trim()
  .max(300)
  .refine(
    (val) => val === '' || val.startsWith('https://') || val.startsWith('http://'),
    'Website URL must start with https:// or http://'
  );

const optionalEmailSchema = z
  .string()
  .trim()
  .max(254)
  .refine(
    (val) => val === '' || z.string().email().safeParse(val).success,
    'Please enter a valid email address'
  );

const companySizeSchema = z.enum(['1-10', '11-50', '51-200', '201-500', '500+']);
const planSchema = z.enum(['starter', 'business', 'enterprise']);
const statusSchema = z.enum(['active', 'archived']);

const createOrganizationSchema = z.object({
  name: z.string().trim().min(1, 'Company name is required').max(120),
  slug: z.string().trim().min(2).max(64).optional(),
  plan: planSchema.optional(),
  industry: z.string().trim().min(1, 'Industry is required').max(80),
  companySize: companySizeSchema,
  brandColor: hexColorSchema.optional(),
  brandSecondaryColor: hexColorSchema.optional(),
  logoUrl: optionalHttpsUrlSchema.optional(),
  legalName: z.string().trim().min(1).max(160).optional(),
  tagline: z.string().trim().max(160).optional(),
  description: z.string().trim().max(1000).optional(),
  websiteUrl: optionalWebUrlSchema.optional(),
  businessEmail: optionalEmailSchema.optional(),
  businessPhone: z.string().trim().max(40).optional(),
  country: z.string().trim().max(80).optional(),
  city: z.string().trim().max(80).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  currency: z.string().trim().min(3).max(8).optional(),
});

const updateOrganizationSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  slug: z.string().trim().min(2).max(64).optional(),
  plan: planSchema.optional(),
  industry: z.string().trim().min(1).max(80).optional(),
  companySize: companySizeSchema.optional(),
  brandColor: hexColorSchema.optional(),
  logoUrl: optionalHttpsUrlSchema.optional(),
  status: statusSchema.optional(),
});

const updateProfileSchema = z.object({
  legalName: z.string().trim().min(1, 'Legal name cannot be empty').max(160).optional(),
  tagline: z.string().trim().max(160).optional(),
  description: z.string().trim().max(1000).optional(),
  industry: z.string().trim().min(1, 'Industry cannot be empty').max(80).optional(),
  subIndustry: z.string().trim().max(80).optional(),
  companySize: companySizeSchema.optional(),
  foundedYear: z
    .string()
    .trim()
    .max(4)
    .refine(
      (val) => val === '' || /^\d{4}$/.test(val),
      'Founded year must be a 4-digit year'
    )
    .optional(),
  websiteUrl: optionalWebUrlSchema.optional(),
  taxId: z.string().trim().max(64).optional(),
  registrationNumber: z.string().trim().max(64).optional(),
  logoUrl: optionalHttpsUrlSchema.optional(),
  brandColor: hexColorSchema.optional(),
  brandSecondaryColor: hexColorSchema.optional(),
  addressLine1: z.string().trim().max(160).optional(),
  addressLine2: z.string().trim().max(160).optional(),
  city: z.string().trim().max(80).optional(),
  stateProvince: z.string().trim().max(80).optional(),
  postalCode: z.string().trim().max(24).optional(),
  country: z.string().trim().max(80).optional(),
  businessEmail: optionalEmailSchema.optional(),
  businessPhone: z.string().trim().max(40).optional(),
  supportEmail: optionalEmailSchema.optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  currency: z.string().trim().min(3).max(8).optional(),
  fiscalYearStart: z.string().trim().min(1).max(20).optional(),
  defaultLocale: z.string().trim().min(2).max(16).optional(),
});

const deleteOrganizationSchema = z.object({
  confirmText: z.string().trim().min(1, 'Confirmation text is required').max(120),
  acknowledgeMemberRemoval: z.boolean().optional(),
});

const syncFirestoreSchema = z.object({
  organizationIds: z.array(z.string().trim().min(1).max(128)).max(25).optional(),
  activeOrganizationId: z.string().trim().min(1).max(128).optional(),
});

organizationsRouter.use('/v1/organizations', requireAuth, requireVerifiedEmail);

organizationsRouter.get('/v1/organizations', (req: AuthRequest, res) => {
  teamStore.recordUserIdentity({
    userId: req.authUser!.uid,
    email: req.authUser!.email,
    displayName: req.authUser!.displayName,
  });
  const result = organizationStore.listOrganizationsForUser(req.authUser!.uid);
  res.status(200).json(result);
});

organizationsRouter.post(
  '/v1/organizations/sync-firestore',
  syncFirestoreRateLimiter,
  validateBody(syncFirestoreSchema),
  (req: AuthRequest, res: Response, next: NextFunction) => {
    const headerToken = req.header('x-firebase-id-token')?.trim();
    const authHeader = req.header('authorization');
    const bearerToken = authHeader?.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';
    const idToken = headerToken || bearerToken;

    if (!idToken) {
      next(new UnauthorizedError('Firebase ID token is required to sync workspaces'));
      return;
    }

    const body = req.body as z.infer<typeof syncFirestoreSchema>;
    void fetchVerifiedUserOrganizationsFromFirestore({
      idToken,
      userId: req.authUser!.uid,
      requestedOrgIds: body.organizationIds,
    })
      .then((hydrated) => {
        const preferredActive =
          body.activeOrganizationId || hydrated.activeOrganizationId;
        for (const bundle of hydrated.organizations) {
          organizationStore.upsertVerifiedBundleFromFirestore(
            req.authUser!.uid,
            bundle,
            {
              setActive:
                Boolean(preferredActive) &&
                bundle.organization.id === preferredActive,
            }
          );
        }
        const current = organizationStore.listOrganizationsForUser(req.authUser!.uid);
        logger.info('Synchronized organizations from Firestore', {
          userId: req.authUser!.uid,
          hydratedCount: hydrated.organizations.length,
          activeOrganizationId: current.activeOrganizationId,
        });
        res.status(200).json({
          ...current,
          hydratedCount: hydrated.organizations.length,
        });
      })
      .catch(next);
  }
);

organizationsRouter.post(
  '/v1/organizations',
  validateBody(createOrganizationSchema),
  (req: AuthRequest, res) => {
    const bundle = organizationStore.createOrganization(req.authUser!.uid, req.body);

    logger.info('Organization workspace created', {
      organizationId: bundle.organization.id,
      userId: req.authUser!.uid,
      slug: bundle.organization.slug,
    });

    res.status(201).json(bundle);
  }
);

organizationsRouter.get(
  '/v1/organizations/:organizationId',
  requireOrgPermission('workspace:view'),
  (req: AuthRequest, res) => {
    const bundle = organizationStore.getOrganizationBundle(
      req.params.organizationId,
      req.authUser!.uid
    );
    res.status(200).json(bundle);
  }
);

organizationsRouter.patch(
  '/v1/organizations/:organizationId',
  requireOrgPermission('workspace:manage'),
  validateBody(updateOrganizationSchema),
  (req: AuthRequest, res) => {
    const bundle = organizationStore.updateOrganization(
      req.params.organizationId,
      req.authUser!.uid,
      req.body
    );

    logger.info('Organization settings updated', {
      organizationId: bundle.organization.id,
      userId: req.authUser!.uid,
    });

    res.status(200).json(bundle);
  }
);

organizationsRouter.put(
  '/v1/organizations/:organizationId/profile',
  requireOrgPermission('workspace:manage'),
  validateBody(updateProfileSchema),
  (req: AuthRequest, res) => {
    const bundle = organizationStore.updateOrganizationProfile(
      req.params.organizationId,
      req.authUser!.uid,
      req.body
    );

    logger.info('Organization profile updated', {
      organizationId: bundle.organization.id,
      userId: req.authUser!.uid,
    });

    res.status(200).json(bundle);
  }
);

organizationsRouter.patch(
  '/v1/organizations/:organizationId/profile',
  requireOrgPermission('workspace:manage'),
  validateBody(updateProfileSchema),
  (req: AuthRequest, res) => {
    const bundle = organizationStore.updateOrganizationProfile(
      req.params.organizationId,
      req.authUser!.uid,
      req.body
    );

    logger.info('Organization profile updated', {
      organizationId: bundle.organization.id,
      userId: req.authUser!.uid,
    });

    res.status(200).json(bundle);
  }
);

organizationsRouter.post(
  '/v1/organizations/:organizationId/switch',
  (req: AuthRequest, res) => {
    const bundle = organizationStore.switchActiveWorkspace(
      req.params.organizationId,
      req.authUser!.uid
    );

    logger.info('Active organization workspace switched', {
      organizationId: bundle.organization.id,
      userId: req.authUser!.uid,
    });

    res.status(200).json({
      activeOrganizationId: bundle.organization.id,
      ...bundle,
    });
  }
);

organizationsRouter.get(
  '/v1/organizations/:organizationId/memberships',
  requireOrgPermission('team:view'),
  (req: AuthRequest, res) => {
    const memberships = organizationStore.listMemberships(
      req.params.organizationId,
      req.authUser!.uid
    );
    res.status(200).json({
      organizationId: req.params.organizationId,
      memberships,
    });
  }
);

organizationsRouter.delete(
  '/v1/organizations/:organizationId',
  requireOrgPermission('workspace:delete'),
  validateBody(deleteOrganizationSchema),
  (req: AuthRequest, res) => {
    const result = organizationStore.deleteOrganization(
      req.params.organizationId,
      req.authUser!.uid,
      req.body
    );

    logger.info('Organization workspace deleted', {
      organizationId: result.organizationId,
      userId: req.authUser!.uid,
    });

    res.status(200).json(result);
  }
);
