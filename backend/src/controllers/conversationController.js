/**
 * Conversation and Message HTTP controllers.
 */

export function createConversationController({ conversationService }) {
  return {
    async list(req, res, next) {
      try {
        const page = Number.parseInt(req.query.page || '1', 10);
        const baseUrl = `${req.protocol}://${req.get('host')}${req.baseUrl}${req.path}`;
        const result = await conversationService.listConversations(req.user.id, {
          page: Number.isNaN(page) ? 1 : page,
          baseUrl,
        });
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },

    async create(req, res, next) {
      try {
        const created = await conversationService.createConversation(
          req.user.id,
          req.body || {}
        );
        res.status(201).json(created);
      } catch (err) {
        next(err);
      }
    },

    async retrieve(req, res, next) {
      try {
        const detail = await conversationService.getConversationDetail(
          req.user.id,
          req.params.id
        );
        res.status(200).json(detail);
      } catch (err) {
        next(err);
      }
    },

    async rename(req, res, next) {
      try {
        const updated = await conversationService.renameConversation(
          req.user.id,
          req.params.id,
          req.body || {}
        );
        res.status(200).json(updated);
      } catch (err) {
        next(err);
      }
    },

    async remove(req, res, next) {
      try {
        await conversationService.deleteConversation(req.user.id, req.params.id);
        res.status(204).send();
      } catch (err) {
        next(err);
      }
    },

    async listMessages(req, res, next) {
      try {
        const messages = await conversationService.listMessages(
          req.user.id,
          req.params.id
        );
        res.status(200).json(messages);
      } catch (err) {
        next(err);
      }
    },

    async createMessage(req, res, next) {
      try {
        const message = await conversationService.createMessage(
          req.user.id,
          req.params.id,
          req.body || {}
        );
        res.status(201).json(message);
      } catch (err) {
        next(err);
      }
    },

    async sendReply(req, res, next) {
      try {
        const targetConversationId = req.params.id || req.body?.conversation_id || null;
        const result = await conversationService.sendMessageAndGetReply(req.user.id, {
          prompt: req.body?.prompt,
          conversationId: targetConversationId,
          systemInstruction: req.body?.system_instruction ?? null,
        });
        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    },
  };
}
