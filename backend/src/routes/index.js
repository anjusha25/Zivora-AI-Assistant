import { Router } from 'express';
import { createAccountRouter } from './accountRoutes.js';
import { createAiRouter } from './aiRoutes.js';
import { createConversationRouter } from './conversationRoutes.js';
import { createHealthRouter } from './healthRoutes.js';

export function createApiRouter({
  healthController,
  accountController,
  conversationController,
  aiController,
  requireAuth,
  rateLimiters,
}) {
  const router = Router();

  router.use('/health', createHealthRouter({ healthController, rateLimiters }));
  router.use(
    '/accounts',
    createAccountRouter({ accountController, requireAuth, rateLimiters })
  );
  router.use(
    '/conversations',
    createConversationRouter({ conversationController, requireAuth, rateLimiters })
  );
  router.use('/ai', createAiRouter({ aiController, requireAuth, rateLimiters }));

  return router;
}
