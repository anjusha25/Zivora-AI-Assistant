/**
 * Bearer JWT authentication middleware matching DRF SimpleJWT `IsAuthenticated`.
 */

import { authError } from '../utils/validation.js';

export function createRequireAuth({ jwtService, accountService }) {
  return async function requireAuth(req, _res, next) {
    try {
      const header = req.headers.authorization || '';
      if (!header) {
        throw authError('Authentication credentials were not provided.');
      }

      const [scheme, token] = header.split(' ');
      if (scheme !== 'Bearer' || !token) {
        throw authError('Given token not valid for any token type.');
      }

      const payload = jwtService.verifyAccessToken(token);
      const user = await accountService.getActiveUserById(payload.user_id);
      if (!user) {
        throw authError('User not found or inactive.');
      }

      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}
