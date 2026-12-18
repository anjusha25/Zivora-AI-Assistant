import { Router } from 'express';

export function createHealthRouter({ healthController, rateLimiters }) {
  const router = Router();
  router.get('/', rateLimiters.anon, healthController.getHealth);
  return router;
}
