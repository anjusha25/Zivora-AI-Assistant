import { Router } from 'express';

export function createConversationRouter({
  conversationController,
  requireAuth,
  rateLimiters,
}) {
  const router = Router();

  // All conversation & message endpoints require JWT authentication
  router.use(requireAuth);

  // Static route `/send` must precede parameterized `/:id`
  router.post('/send', rateLimiters.aiChat, conversationController.sendReply);

  router.get('/', rateLimiters.user, conversationController.list);
  router.post('/', rateLimiters.user, conversationController.create);

  router.get('/:id', rateLimiters.user, conversationController.retrieve);
  router.patch('/:id', rateLimiters.user, conversationController.rename);
  router.put('/:id', rateLimiters.user, conversationController.rename);
  router.delete('/:id', rateLimiters.user, conversationController.remove);

  router.get('/:id/messages', rateLimiters.user, conversationController.listMessages);
  router.post('/:id/messages', rateLimiters.user, conversationController.createMessage);
  router.post('/:id/send', rateLimiters.aiChat, conversationController.sendReply);

  return router;
}
