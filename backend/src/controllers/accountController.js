/**
 * Accounts and JWT authentication controllers.
 */

import { serializeUserProfile } from '../services/accountService.js';
import { validationError } from '../utils/validation.js';

export function createAccountController({ accountService, jwtService }) {
  return {
    async register(req, res, next) {
      try {
        const result = await accountService.register(req.body || {});
        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    },

    async login(req, res, next) {
      try {
        const result = await accountService.login(req.body || {});
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },

    async refreshToken(req, res, next) {
      try {
        const refresh = req.body?.refresh;
        if (typeof refresh !== 'string' || !refresh.trim()) {
          throw validationError({ refresh: ['This field is required.'] });
        }
        const pair = await jwtService.rotateRefreshToken(refresh.trim(), accountService);
        res.status(200).json(pair);
      } catch (err) {
        next(err);
      }
    },

    async verifyToken(req, res, next) {
      try {
        const token = req.body?.token;
        if (typeof token !== 'string' || !token.trim()) {
          throw validationError({ token: ['This field is required.'] });
        }
        await jwtService.verifyAnyToken(token.trim());
        res.status(200).json({});
      } catch (err) {
        next(err);
      }
    },

    async logout(req, res, next) {
      try {
        const refresh = req.body?.refresh;
        if (typeof refresh !== 'string' || !refresh.trim()) {
          throw validationError({ refresh: ['This field is required.'] });
        }
        await jwtService.blacklistRefreshToken(refresh.trim());
        res.status(200).json({ detail: 'Successfully logged out.' });
      } catch (err) {
        next(err);
      }
    },

    async getMe(req, res, next) {
      try {
        res.status(200).json(serializeUserProfile(req.user));
      } catch (err) {
        next(err);
      }
    },

    async updateMe(req, res, next) {
      try {
        const updated = await accountService.updateProfile(req.user.id, req.body || {});
        res.status(200).json(updated);
      } catch (err) {
        next(err);
      }
    },
  };
}
