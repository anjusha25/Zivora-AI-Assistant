import { Router } from 'express';

export function createAiRouter({ aiController, requireAuth, rateLimiters }) {
  const router = Router();
  router.post('/generate', requireAuth, rateLimiters.aiChat, aiController.generate);
  return router;
}
