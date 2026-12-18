/**
 * SimpleJWT-compatible HS256 JWT issuance, verification, atomic refresh rotation,
 * and MongoDB token blacklisting (`outstanding_tokens` & `blacklisted_tokens`).
 */

import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { COLLECTIONS } from '../config/database.js';
import { authError, validationError } from '../utils/validation.js';

function createJti() {
  return crypto.randomUUID().replace(/-/g, '');
}

export function createJwtService({ config, database }) {
  const secret = config.jwt.secret;
  const accessLifetimeSeconds = config.jwt.accessLifetimeMinutes * 60;
  const refreshLifetimeSeconds = config.jwt.refreshLifetimeDays * 86_400;

  function signAccessToken(userId) {
    return jwt.sign(
      {
        token_type: 'access',
        user_id: userId,
        jti: createJti(),
      },
      secret,
      {
        algorithm: 'HS256',
        expiresIn: accessLifetimeSeconds,
      }
    );
  }

  function signRefreshToken(userId) {
    const jti = createJti();
    const token = jwt.sign(
      {
        token_type: 'refresh',
        user_id: userId,
        jti,
      },
      secret,
      {
        algorithm: 'HS256',
        expiresIn: refreshLifetimeSeconds,
      }
    );
    const decoded = jwt.decode(token);
    return {
      token,
      jti,
      expiresAt: new Date(decoded.exp * 1000),
      createdAt: new Date(decoded.iat * 1000),
    };
  }

  async function recordOutstandingToken({ userId, jti, token, createdAt, expiresAt }) {
    const outstanding = await database.getCollection(COLLECTIONS.outstandingTokens);
    await outstanding.updateOne(
      { jti },
      {
        $set: {
          jti,
          user_id: userId ?? null,
          token,
          created_at: createdAt,
          expires_at: expiresAt,
        },
      },
      { upsert: true }
    );
  }

  async function isBlacklisted(jti) {
    const blacklisted = await database.getCollection(COLLECTIONS.blacklistedTokens);
    const found = await blacklisted.findOne({ jti }, { projection: { _id: 1 } });
    return Boolean(found);
  }

  /**
   * Atomically claim a refresh token `jti` in `blacklisted_tokens`.
   * Returns false if the `jti` was already blacklisted (duplicate key 11000).
   */
  async function claimBlacklistAtomic({ userId, jti, token, createdAt, expiresAt }) {
    await recordOutstandingToken({ userId, jti, token, createdAt, expiresAt });
    const blacklisted = await database.getCollection(COLLECTIONS.blacklistedTokens);
    try {
      await blacklisted.insertOne({
        jti,
        user_id: userId ?? null,
        blacklisted_at: new Date(),
        expires_at: expiresAt,
      });
      return true;
    } catch (err) {
      if (err?.code === 11000) {
        return false;
      }
      throw err;
    }
  }

  function verifyRawJwt(token) {
    try {
      return jwt.verify(token, secret, { algorithms: ['HS256'] });
    } catch {
      throw authError('Token is invalid or expired.');
    }
  }

  function verifyAccessToken(token) {
    const payload = verifyRawJwt(token);
    if (payload.token_type !== 'access' || !payload.user_id) {
      throw authError('Given token not valid for any token type.');
    }
    return payload;
  }

  async function verifyAnyToken(token) {
    const payload = verifyRawJwt(token);
    if (payload.token_type === 'refresh' && payload.jti) {
      if (await isBlacklisted(payload.jti)) {
        throw authError('Token is blacklisted.');
      }
    }
    return payload;
  }

  async function issueTokenPair(userId) {
    const access = signAccessToken(userId);
    const refreshObj = signRefreshToken(userId);
    await recordOutstandingToken({
      userId,
      jti: refreshObj.jti,
      token: refreshObj.token,
      createdAt: refreshObj.createdAt,
      expiresAt: refreshObj.expiresAt,
    });
    return {
      access,
      refresh: refreshObj.token,
    };
  }

  async function rotateRefreshToken(refreshToken, accountService) {
    const payload = verifyRawJwt(refreshToken);
    if (payload.token_type !== 'refresh' || !payload.user_id || !payload.jti) {
      throw authError('Token has wrong type.');
    }

    const user = await accountService.getActiveUserById(payload.user_id);
    if (!user) {
      throw authError('User not found or inactive.');
    }

    const claimed = await claimBlacklistAtomic({
      userId: payload.user_id,
      jti: payload.jti,
      token: refreshToken,
      createdAt: payload.iat ? new Date(payload.iat * 1000) : new Date(),
      expiresAt: new Date(payload.exp * 1000),
    });

    if (!claimed) {
      throw authError('Token is blacklisted.');
    }

    return issueTokenPair(user.id);
  }

  async function blacklistRefreshToken(refreshToken) {
    let payload;
    try {
      payload = jwt.verify(refreshToken, secret, { algorithms: ['HS256'] });
    } catch {
      throw validationError({ refresh: ['Invalid or expired refresh token.'] });
    }

    if (payload.token_type !== 'refresh' || !payload.jti) {
      throw validationError({ refresh: ['Invalid or expired refresh token.'] });
    }

    const claimed = await claimBlacklistAtomic({
      userId: payload.user_id || null,
      jti: payload.jti,
      token: refreshToken,
      createdAt: payload.iat ? new Date(payload.iat * 1000) : new Date(),
      expiresAt: new Date(payload.exp * 1000),
    });

    if (!claimed) {
      throw validationError({ refresh: ['Invalid or expired refresh token.'] });
    }
  }

  return {
    issueTokenPair,
    verifyAccessToken,
    verifyAnyToken,
    rotateRefreshToken,
    blacklistRefreshToken,
  };
}
