/**
 * Express application factory for ZIVORA Node.js backend (MongoDB + JWT + Gemini).
 *
 * Accepts optional dependency overrides (`database`, `aiService`, `checkHealth`)
 * so unit and contract tests can run deterministically against an in-memory mock
 * or isolated test database without mutating production data.
 */

import express from 'express';
import helmet from 'helmet';
import { checkDatabaseHealth, createMongoDatabase } from './config/database.js';
import { createAccountController } from './controllers/accountController.js';
import { createAiController } from './controllers/aiController.js';
import { createConversationController } from './controllers/conversationController.js';
import { createHealthController } from './controllers/healthController.js';
import { createRequireAuth } from './middleware/auth.js';
import { createCorsMiddleware } from './middleware/corsConfig.js';
import {
  errorHandlerMiddleware,
  notFoundMiddleware,
} from './middleware/errorHandler.js';
import { createRateLimiters } from './middleware/rateLimiter.js';
import { createApiRouter } from './routes/index.js';
import { createAccountService } from './services/accountService.js';
import { AIService } from './services/ai/index.js';
import { createConversationService } from './services/conversationService.js';
import { createJwtService } from './services/jwtService.js';

export function createApp({
  config,
  database = null,
  aiService = null,
  checkHealth = null,
}) {
  const dbHandle = database || createMongoDatabase(config.database);
  const resolvedAiService = aiService || new AIService({ aiConfig: config.ai });
  const resolvedCheckHealth =
    checkHealth || (() => checkDatabaseHealth(dbHandle));

  const jwtService = createJwtService({ config, database: dbHandle });
  const accountService = createAccountService({ database: dbHandle, jwtService });
  const conversationService = createConversationService({
    database: dbHandle,
    aiService: resolvedAiService,
  });

  const requireAuth = createRequireAuth({ jwtService, accountService });
  const rateLimiters = createRateLimiters(config.throttles);

  const healthController = createHealthController({
    checkHealth: resolvedCheckHealth,
    timeZone: config.timeZone,
  });
  const accountController = createAccountController({
    accountService,
    jwtService,
  });
  const conversationController = createConversationController({
    conversationService,
  });
  const aiController = createAiController({ aiService: resolvedAiService });

  const app = express();
  app.disable('x-powered-by');
  if (config.isProduction) {
    app.set('trust proxy', 1);
  }

  app.use(
    helmet({
      hsts: config.isProduction ? { maxAge: 31536000, includeSubDomains: true } : false,
      frameguard: { action: 'deny' },
    })
  );
  app.use(createCorsMiddleware(config.cors.allowedOrigins));
  app.use(express.json({ limit: '1mb' }));

  app.use(
    '/api',
    createApiRouter({
      healthController,
      accountController,
      conversationController,
      aiController,
      requireAuth,
      rateLimiters,
    })
  );

  app.use(notFoundMiddleware);
  app.use(errorHandlerMiddleware);

  return { app, database: dbHandle };
}
