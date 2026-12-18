/**
 * SimpleJWT-compatible JWT issuance, verification, refresh rotation, and
 * MySQL token blacklisting (`token_blacklist_outstandingtoken` &
 * `token_blacklist_blacklistedtoken`).
 */

import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { authError, validationError } from '../utils/validation.js';

function createJti() {
  return crypto.randomUUID().replace(/-/g, '');
}

export function createJwtService({ config, pool }) {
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

  async function recordOutstandingToken({ userId, jti, token, createdAt, expiresAt }, conn = pool) {
    await conn.query(
      `INSERT INTO token_blacklist_outstandingtoken (token, created_at, expires_at, user_id, jti)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE token = VALUES(token)`,
      [token, createdAt, expiresAt, userId, jti]
    );
  }

  async function isBlacklisted(jti, conn = pool) {
    const [rows] = await conn.query(
      `SELECT bt.id
         FROM token_blacklist_blacklistedtoken bt
         INNER JOIN token_blacklist_outstandingtoken ot ON ot.id = bt.token_id
        WHERE ot.jti = ?
        LIMIT 1`,
      [jti]
    );
    return rows.length > 0;
  }

  async function markBlacklisted({ userId, jti, token, createdAt, expiresAt }, conn = pool) {
    await recordOutstandingToken({ userId, jti, token, createdAt, expiresAt }, conn);
    const [rows] = await conn.query(
      'SELECT id FROM token_blacklist_outstandingtoken WHERE jti = ? LIMIT 1',
      [jti]
    );
    if (rows.length === 0) {
      return;
    }
    const outstandingId = rows[0].id;
    await conn.query(
      `INSERT IGNORE INTO token_blacklist_blacklistedtoken (blacklisted_at, token_id)
       VALUES (?, ?)`,
      [new Date(), outstandingId]
    );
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

  async function issueTokenPair(userId, conn = pool) {
    const access = signAccessToken(userId);
    const refreshObj = signRefreshToken(userId);
    await recordOutstandingToken(
      {
        userId,
        jti: refreshObj.jti,
        token: refreshObj.token,
        createdAt: refreshObj.createdAt,
        expiresAt: refreshObj.expiresAt,
      },
      conn
    );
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

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      if (await isBlacklisted(payload.jti, conn)) {
        await conn.rollback();
        throw authError('Token is blacklisted.');
      }

      const user = await accountService.getActiveUserById(payload.user_id, conn);
      if (!user) {
        await conn.rollback();
        throw authError('User not found or inactive.');
      }

      await markBlacklisted(
        {
          userId: payload.user_id,
          jti: payload.jti,
          token: refreshToken,
          createdAt: payload.iat ? new Date(payload.iat * 1000) : new Date(),
          expiresAt: new Date(payload.exp * 1000),
        },
        conn
      );

      const pair = await issueTokenPair(user.id, conn);
      await conn.commit();
      return pair;
    } catch (err) {
      try {
        await conn.rollback();
      } catch {
        // Ignore rollback error if transaction already ended
      }
      throw err;
    } finally {
      conn.release();
    }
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

    if (await isBlacklisted(payload.jti)) {
      throw validationError({ refresh: ['Invalid or expired refresh token.'] });
    }

    await markBlacklisted({
      userId: payload.user_id || null,
      jti: payload.jti,
      token: refreshToken,
      createdAt: payload.iat ? new Date(payload.iat * 1000) : new Date(),
      expiresAt: new Date(payload.exp * 1000),
    });
  }

  return {
    issueTokenPair,
    verifyAccessToken,
    verifyAnyToken,
    rotateRefreshToken,
    blacklistRefreshToken,
  };
}
