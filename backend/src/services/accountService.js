/**
 * Account management service backed by MongoDB (`users` and `counters` collections)
 * with full PBKDF2-SHA256/SHA1 password hash compatibility.
 */

import { COLLECTIONS } from '../config/database.js';
import {
  hashPassword,
  validatePasswordStrength,
  verifyPassword,
} from '../utils/password.js';
import {
  authError,
  formatIsoTimestamp,
  isValidEmail,
  isValidUsername,
  validationError,
} from '../utils/validation.js';

export function serializeUserProfile(doc) {
  return {
    id: doc.id,
    username: doc.username,
    email: doc.email || '',
    first_name: doc.first_name || '',
    last_name: doc.last_name || '',
    date_joined: formatIsoTimestamp(doc.date_joined),
    last_login: formatIsoTimestamp(doc.last_login),
  };
}

function normalizeUserId(userId) {
  const numeric = Number(userId);
  if (!Number.isInteger(numeric) || numeric <= 0) {
    return null;
  }
  return numeric;
}

export function createAccountService({ database, jwtService }) {
  async function getNextUserId() {
    const counters = await database.getCollection(COLLECTIONS.counters);
    const result = await counters.findOneAndUpdate(
      { _id: 'users' },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' }
    );
    const doc = result?.value ?? result;
    return Number(doc.seq);
  }

  async function getActiveUserById(userId) {
    const id = normalizeUserId(userId);
    if (id === null) {
      return null;
    }
    const users = await database.getCollection(COLLECTIONS.users);
    return users.findOne({ id, is_active: true });
  }

  async function register({
    username,
    email,
    first_name = '',
    last_name = '',
    password,
    password_confirm,
  }) {
    const errors = {};
    const cleanedUsername = typeof username === 'string' ? username.trim() : '';
    const cleanedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanedFirst = typeof first_name === 'string' ? first_name.trim() : '';
    const cleanedLast = typeof last_name === 'string' ? last_name.trim() : '';

    if (!cleanedUsername) {
      errors.username = ['This field is required.'];
    } else if (!isValidUsername(cleanedUsername)) {
      errors.username = [
        'Enter a valid username. This value may contain only letters, numbers, and @/./+/-/_ characters.',
      ];
    }

    if (!cleanedEmail) {
      errors.email = ['This field is required.'];
    } else if (!isValidEmail(cleanedEmail)) {
      errors.email = ['Enter a valid email address.'];
    }

    if (cleanedFirst.length > 150) {
      errors.first_name = ['Ensure this field has no more than 150 characters.'];
    }
    if (cleanedLast.length > 150) {
      errors.last_name = ['Ensure this field has no more than 150 characters.'];
    }

    if (typeof password !== 'string' || !password) {
      errors.password = ['This field is required.'];
    }
    if (typeof password_confirm !== 'string' || !password_confirm) {
      errors.password_confirm = ['This field is required.'];
    } else if (password && password !== password_confirm) {
      errors.password_confirm = ['Passwords do not match.'];
    }

    if (password && !errors.password && !errors.password_confirm) {
      const pwErrors = validatePasswordStrength(password, {
        username: cleanedUsername,
        email: cleanedEmail,
        firstName: cleanedFirst,
        lastName: cleanedLast,
      });
      if (pwErrors.length > 0) {
        errors.password = pwErrors;
      }
    }

    if (Object.keys(errors).length > 0) {
      throw validationError(errors);
    }

    const users = await database.getCollection(COLLECTIONS.users);

    const existingUsername = await users.findOne(
      { username: cleanedUsername },
      { projection: { _id: 1 } }
    );
    if (existingUsername) {
      throw validationError({
        username: ['A user with that username already exists.'],
      });
    }

    const existingEmail = await users.findOne(
      { email_lower: cleanedEmail },
      { projection: { _id: 1 } }
    );
    if (existingEmail) {
      throw validationError({
        email: ['A user with this email already exists.'],
      });
    }

    const encodedPassword = await hashPassword(password);
    const now = new Date();
    const id = await getNextUserId();

    const userDoc = {
      _id: id,
      id,
      username: cleanedUsername,
      email: cleanedEmail,
      email_lower: cleanedEmail,
      first_name: cleanedFirst,
      last_name: cleanedLast,
      password: encodedPassword,
      is_active: true,
      is_staff: false,
      is_superuser: false,
      date_joined: now,
      last_login: null,
    };

    try {
      await users.insertOne(userDoc);
    } catch (err) {
      if (err?.code === 11000) {
        const keyPattern = err.keyPattern || {};
        if (keyPattern.username || String(err.message || '').includes('username')) {
          throw validationError({
            username: ['A user with that username already exists.'],
          });
        }
        if (keyPattern.email_lower || String(err.message || '').includes('email')) {
          throw validationError({
            email: ['A user with this email already exists.'],
          });
        }
      }
      throw err;
    }

    return {
      user: serializeUserProfile(userDoc),
    };
  }

  async function login({ username, password }) {
    const errors = {};
    const cleanedUsername = typeof username === 'string' ? username.trim() : '';
    if (!cleanedUsername) {
      errors.username = ['This field is required.'];
    }
    if (typeof password !== 'string' || !password) {
      errors.password = ['This field is required.'];
    }
    if (Object.keys(errors).length > 0) {
      throw validationError(errors);
    }

    const users = await database.getCollection(COLLECTIONS.users);
    const user = await users.findOne({ username: cleanedUsername });

    if (!user || !user.is_active) {
      throw authError('No active account found with the given credentials.');
    }

    const passwordValid = await verifyPassword(password, user.password);
    if (!passwordValid) {
      throw authError('No active account found with the given credentials.');
    }

    const now = new Date();
    await users.updateOne({ id: user.id }, { $set: { last_login: now } });
    user.last_login = now;

    const tokens = await jwtService.issueTokenPair(user.id);
    return {
      access: tokens.access,
      refresh: tokens.refresh,
      user: serializeUserProfile(user),
    };
  }

  async function updateProfile(userId, { first_name, last_name }) {
    const id = normalizeUserId(userId);
    const errors = {};
    const updates = {};

    if (first_name !== undefined) {
      if (typeof first_name !== 'string') {
        errors.first_name = ['Must be a valid string.'];
      } else {
        const trimmed = first_name.trim();
        if (trimmed.length > 150) {
          errors.first_name = ['Ensure this field has no more than 150 characters.'];
        } else {
          updates.first_name = trimmed;
        }
      }
    }

    if (last_name !== undefined) {
      if (typeof last_name !== 'string') {
        errors.last_name = ['Must be a valid string.'];
      } else {
        const trimmed = last_name.trim();
        if (trimmed.length > 150) {
          errors.last_name = ['Ensure this field has no more than 150 characters.'];
        } else {
          updates.last_name = trimmed;
        }
      }
    }

    if (Object.keys(errors).length > 0) {
      throw validationError(errors);
    }

    if (id !== null && Object.keys(updates).length > 0) {
      const users = await database.getCollection(COLLECTIONS.users);
      await users.updateOne({ id }, { $set: updates });
    }

    const freshUser = await getActiveUserById(userId);
    return serializeUserProfile(freshUser);
  }

  return {
    getActiveUserById,
    register,
    login,
    updateProfile,
  };
}
