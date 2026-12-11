import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { isValidSpecialistAgentId } from '../lib/agents/registry.ts';
import type { SpecialistAgentId } from '../lib/agents/types.ts';
import { NotFoundError, ValidationError } from '../lib/errors.ts';
import { CONTROLLED_TOOL_IDS, type ControlledToolId } from '../lib/orchestrator/types.ts';
import {
  getWorkspaceAccessToken,
  requireAuth,
  requireVerifiedEmail,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import {
  executeSpecialistAgent,
  executeSpecialistAgentSchema,
} from '../services/agentExecutor.ts';
import { agentStore } from '../services/agentStore.ts';

export const agentsRouter = Router();

const agentsRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 40,
  keyPrefix: 'specialist-agents',
});

const updateConfigSchema = z
  .object({
    organizationId: z.string().trim().min(1).max(128),
    status: z.enum(['active', 'paused']).optional(),
    confidenceThreshold: z.number().int().min(0).max(100).optional(),
    requireHumanApproval: z.boolean().optional(),
    allowedTools: z.array(z.enum(CONTROLLED_TOOL_IDS)).max(20).optional(),
  })
  .refine(
    (d) =>
      d.status !== undefined ||
      d.confidenceThreshold !== undefined ||
      d.requireHumanApproval !== undefined ||
      d.allowedTools !== undefined,
    'Provide at least one configuration field to update.'
  );

const createVersionSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  systemInstruction: z.string().trim().min(10).max(8000),
  changeNote: z.string().trim().max(300).optional(),
  activate: z.boolean().optional(),
});

const activateVersionSchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
});

function asyncHandler(
  fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };
}

function parseAgentIdParam(raw: string | string[] | undefined): SpecialistAgentId {
  const val = Array.isArray(raw) ? raw[0] : raw || '';
  if (!isValidSpecialistAgentId(val)) {
    throw new NotFoundError(`Specialist agent "${val}" does not exist.`);
  }
  return val;
}

agentsRouter.use('/v1/agents', requireAuth, requireVerifiedEmail);

agentsRouter.get('/v1/agents', (req: AuthRequest, res) => {
  const organizationId =
    typeof req.query.organizationId === 'string'
      ? req.query.organizationId
      : undefined;

  const directory = agentStore.listAgentsDirectory({
    userId: req.authUser!.uid,
    organizationId,
  });

  res.status(200).json(directory);
});

agentsRouter.get('/v1/agents/executions', (req: AuthRequest, res) => {
  const organizationId =
    typeof req.query.organizationId === 'string'
      ? req.query.organizationId
      : undefined;
  const rawAgentId =
    typeof req.query.agentId === 'string' && req.query.agentId.trim()
      ? req.query.agentId.trim()
      : undefined;

  let agentId: SpecialistAgentId | undefined;
  if (rawAgentId) {
    if (!isValidSpecialistAgentId(rawAgentId)) {
      throw new ValidationError(`Invalid specialist agent ID "${rawAgentId}".`);
    }
    agentId = rawAgentId;
  }

  const rawLimit = Number(req.query.limit || 50);
  const limit = Number.isFinite(rawLimit) ? rawLimit : 50;

  const executions = agentStore.listExecutions({
    userId: req.authUser!.uid,
    organizationId,
    agentId,
    limit,
  });

  res.status(200).json({ executions });
});

agentsRouter.get('/v1/agents/:agentId', (req: AuthRequest, res) => {
  const agentId = parseAgentIdParam(req.params.agentId);
  const organizationId =
    typeof req.query.organizationId === 'string'
      ? req.query.organizationId
      : undefined;

  const detail = agentStore.getAgentDetail({
    userId: req.authUser!.uid,
    organizationId,
    agentId,
  });

  res.status(200).json(detail);
});

agentsRouter.patch(
  '/v1/agents/:agentId/config',
  agentsRateLimiter,
  validateBody(updateConfigSchema),
  (req: AuthRequest, res) => {
    const agentId = parseAgentIdParam(req.params.agentId);
    const body = req.body as z.infer<typeof updateConfigSchema>;

    const config = agentStore.updateAgentConfig({
      userId: req.authUser!.uid,
      organizationId: body.organizationId,
      agentId,
      status: body.status,
      confidenceThreshold: body.confidenceThreshold,
      requireHumanApproval: body.requireHumanApproval,
      allowedTools: body.allowedTools as ControlledToolId[] | undefined,
    });

    res.status(200).json({ config });
  }
);

agentsRouter.post(
  '/v1/agents/:agentId/versions',
  agentsRateLimiter,
  validateBody(createVersionSchema),
  (req: AuthRequest, res) => {
    const agentId = parseAgentIdParam(req.params.agentId);
    const body = req.body as z.infer<typeof createVersionSchema>;

    const result = agentStore.createAgentVersion({
      userId: req.authUser!.uid,
      organizationId: body.organizationId,
      agentId,
      systemInstruction: body.systemInstruction,
      changeNote: body.changeNote,
      activate: body.activate,
    });

    res.status(201).json(result);
  }
);

agentsRouter.post(
  '/v1/agents/:agentId/versions/:versionId/activate',
  agentsRateLimiter,
  validateBody(activateVersionSchema),
  (req: AuthRequest, res) => {
    const agentId = parseAgentIdParam(req.params.agentId);
    const versionId = Array.isArray(req.params.versionId)
      ? req.params.versionId[0]
      : req.params.versionId || '';
    const body = req.body as z.infer<typeof activateVersionSchema>;

    const result = agentStore.activateAgentVersion({
      userId: req.authUser!.uid,
      organizationId: body.organizationId,
      agentId,
      versionId,
    });

    res.status(200).json(result);
  }
);

agentsRouter.post(
  '/v1/agents/:agentId/execute',
  agentsRateLimiter,
  validateBody(executeSpecialistAgentSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const agentId = parseAgentIdParam(req.params.agentId);
    const body = req.body as z.infer<typeof executeSpecialistAgentSchema>;
    const googleAccessToken = getWorkspaceAccessToken(req);

    const execution = await executeSpecialistAgent({
      agentIdOrTarget: agentId,
      userId: req.authUser!.uid,
      userEmail: req.authUser!.email,
      organizationId: body.organizationId,
      prompt: body.prompt,
      parameters: body.parameters,
      requestedTools: body.requestedTools as ControlledToolId[] | undefined,
      triggerSource: 'direct_test',
      googleAccessToken,
    });

    res.status(200).json({ execution });
  })
);
