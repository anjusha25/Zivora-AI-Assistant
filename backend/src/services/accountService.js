/**
 * Account management service operating directly against Django's `auth_user` table
 * in MySQL 8.0 CE with full Django PBKDF2 password hash compatibility.
 */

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

export function serializeUserProfile(row) {
  return {
    id: row.id,
    username: row.username,
    email: row.email || '',
    first_name: row.first_name || '',
    last_name: row.last_name || '',
    date_joined: formatIsoTimestamp(row.date_joined),
    last_login: formatIsoTimestamp(row.last_login),
  };
}

export function createAccountService({ pool, jwtService }) {
  async function getActiveUserById(userId, conn = pool) {
    const [rows] = await conn.query(
      `SELECT id, username, email, first_name, last_name, date_joined, last_login, is_active
         FROM auth_user
        WHERE id = ? AND is_active = 1
        LIMIT 1`,
      [userId]
    );
    return rows[0] || null;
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

    // Check uniqueness for username and case-insensitive email
    const [existingUsername] = await pool.query(
      'SELECT id FROM auth_user WHERE username = ? LIMIT 1',
      [cleanedUsername]
    );
    if (existingUsername.length > 0) {
      throw validationError({
        username: ['A user with that username already exists.'],
      });
    }

    const [existingEmail] = await pool.query(
      'SELECT id FROM auth_user WHERE LOWER(email) = ? LIMIT 1',
      [cleanedEmail]
    );
    if (existingEmail.length > 0) {
      throw validationError({
        email: ['A user with this email already exists.'],
      });
    }

    const encodedPassword = await hashPassword(password);
    const now = new Date();

    const [result] = await pool.query(
      `INSERT INTO auth_user
         (password, last_login, is_superuser, username, first_name, last_name, email, is_staff, is_active, date_joined)
       VALUES (?, NULL, 0, ?, ?, ?, ?, 0, 1, ?)`,
      [encodedPassword, cleanedUsername, cleanedFirst, cleanedLast, cleanedEmail, now]
    );

    const createdUser = await getActiveUserById(result.insertId);
    return {
      user: serializeUserProfile(createdUser),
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

    const [rows] = await pool.query(
      `SELECT id, username, email, first_name, last_name, password, date_joined, last_login, is_active
         FROM auth_user
        WHERE username = ?
        LIMIT 1`,
      [cleanedUsername]
    );

    const user = rows[0];
    if (!user || !user.is_active) {
      throw authError('No active account found with the given credentials.');
    }

    const passwordValid = await verifyPassword(password, user.password);
    if (!passwordValid) {
      throw authError('No active account found with the given credentials.');
    }

    const now = new Date();
    await pool.query('UPDATE auth_user SET last_login = ? WHERE id = ?', [
      now,
      user.id,
    ]);
    user.last_login = now;

    const tokens = await jwtService.issueTokenPair(user.id);
    return {
      access: tokens.access,
      refresh: tokens.refresh,
      user: serializeUserProfile(user),
    };
  }

  async function updateProfile(userId, { first_name, last_name }) {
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

    const fields = Object.keys(updates);
    if (fields.length > 0) {
      const setClause = fields.map((f) => `${f} = ?`).join(', ');
      const values = fields.map((f) => updates[f]);
      values.push(userId);
      await pool.query(`UPDATE auth_user SET ${setClause} WHERE id = ?`, values);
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
