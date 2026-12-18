import { Router } from 'express';

export function createAccountRouter({ accountController, requireAuth, rateLimiters }) {
  const router = Router();

  // Public rate-limited auth endpoints
  router.post('/register', rateLimiters.auth, accountController.register);
  router.post('/login', rateLimiters.auth, accountController.login);
  router.post('/token', rateLimiters.auth, accountController.login);
  router.post('/token/refresh', rateLimiters.auth, accountController.refreshToken);
  router.post('/token/verify', rateLimiters.auth, accountController.verifyToken);

  // Protected user session & profile endpoints
  router.post('/logout', requireAuth, rateLimiters.user, accountController.logout);
  router.get('/me', requireAuth, rateLimiters.user, accountController.getMe);
  router.patch('/me', requireAuth, rateLimiters.user, accountController.updateMe);

  return router;
}
