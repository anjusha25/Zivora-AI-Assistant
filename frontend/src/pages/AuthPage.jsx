import { useState } from 'react';
import { MoonIcon, SunIcon, ZivoraLogo } from '../components/Icons/Icons.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import './AuthPage.css';

const INITIAL_REGISTER_STATE = {
  username: '',
  email: '',
  firstName: '',
  lastName: '',
  password: '',
  passwordConfirm: '',
};

export default function AuthPage() {
  const { login, register, authNotice, clearAuthNotice, theme, toggleTheme } = useAuth();

  const [mode, setMode] = useState('login');
  const [loginForm, setLoginForm] = useState({ username: '', password: '' });
  const [registerForm, setRegisterForm] = useState(INITIAL_REGISTER_STATE);
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setErrorMessage('');
    clearAuthNotice();
  };

  const handleLoginSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    if (!loginForm.username.trim() || !loginForm.password) {
      setErrorMessage('Please enter both username and password.');
      return;
    }

    setErrorMessage('');
    clearAuthNotice();
    setIsSubmitting(true);
    try {
      await login({
        username: loginForm.username,
        password: loginForm.password,
      });
    } catch (err) {
      setErrorMessage(err?.message || 'Unable to sign in. Please check your credentials.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRegisterSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    if (
      !registerForm.username.trim() ||
      !registerForm.email.trim() ||
      !registerForm.password ||
      !registerForm.passwordConfirm
    ) {
      setErrorMessage('Please complete all required fields.');
      return;
    }

    if (registerForm.password !== registerForm.passwordConfirm) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    setErrorMessage('');
    clearAuthNotice();
    setIsSubmitting(true);
    try {
      await register(registerForm);
    } catch (err) {
      setErrorMessage(err?.message || 'Unable to create your account. Please review your details.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-page__top-actions">
        <button
          type="button"
          className="auth-page__theme-btn"
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
        >
          {theme === 'dark' ? <SunIcon size={17} /> : <MoonIcon size={17} />}
        </button>
      </div>

      <main className="auth-card" aria-labelledby="auth-heading">
        <div className="auth-card__header">
          <div className="auth-card__logo">
            <ZivoraLogo size={42} />
          </div>
          <h1 id="auth-heading" className="auth-card__title">
            ZIVORA
          </h1>
          <p className="auth-card__subtitle">
            {mode === 'login'
              ? 'Sign in to access your AI workspace and saved conversations.'
              : 'Create your ZIVORA account to start chatting with Google Gemini.'}
          </p>
        </div>

        <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={`auth-tabs__btn ${mode === 'login' ? 'auth-tabs__btn--active' : ''}`}
            onClick={() => switchMode('login')}
            disabled={isSubmitting}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            className={`auth-tabs__btn ${mode === 'register' ? 'auth-tabs__btn--active' : ''}`}
            onClick={() => switchMode('register')}
            disabled={isSubmitting}
          >
            Create Account
          </button>
        </div>

        {authNotice && (
          <div className="auth-alert auth-alert--notice" role="status">
            {authNotice}
          </div>
        )}

        {errorMessage && (
          <div className="auth-alert auth-alert--error" role="alert">
            {errorMessage}
          </div>
        )}

        {mode === 'login' ? (
          <form className="auth-form" onSubmit={handleLoginSubmit} noValidate>
            <div className="auth-field">
              <label htmlFor="login-username" className="auth-label">
                Username
              </label>
              <input
                id="login-username"
                type="text"
                className="auth-input"
                autoComplete="username"
                value={loginForm.username}
                onChange={(e) =>
                  setLoginForm((prev) => ({ ...prev, username: e.target.value }))
                }
                placeholder="Enter your username"
                disabled={isSubmitting}
                required
              />
            </div>

            <div className="auth-field">
              <label htmlFor="login-password" className="auth-label">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                className="auth-input"
                autoComplete="current-password"
                value={loginForm.password}
                onChange={(e) =>
                  setLoginForm((prev) => ({ ...prev, password: e.target.value }))
                }
                placeholder="Enter your password"
                disabled={isSubmitting}
                required
              />
            </div>

            <button
              type="submit"
              className="auth-submit-btn"
              disabled={isSubmitting}
            >
              {isSubmitting ? 'Signing in…' : 'Sign In'}
            </button>
          </form>
        ) : (
          <form className="auth-form" onSubmit={handleRegisterSubmit} noValidate>
            <div className="auth-field-row">
              <div className="auth-field">
                <label htmlFor="reg-first-name" className="auth-label">
                  First name
                </label>
                <input
                  id="reg-first-name"
                  type="text"
                  className="auth-input"
                  autoComplete="given-name"
                  value={registerForm.firstName}
                  onChange={(e) =>
                    setRegisterForm((prev) => ({ ...prev, firstName: e.target.value }))
                  }
                  placeholder="Optional"
                  disabled={isSubmitting}
                />
              </div>

              <div className="auth-field">
                <label htmlFor="reg-last-name" className="auth-label">
                  Last name
                </label>
                <input
                  id="reg-last-name"
                  type="text"
                  className="auth-input"
                  autoComplete="family-name"
                  value={registerForm.lastName}
                  onChange={(e) =>
                    setRegisterForm((prev) => ({ ...prev, lastName: e.target.value }))
                  }
                  placeholder="Optional"
                  disabled={isSubmitting}
                />
              </div>
            </div>

            <div className="auth-field">
              <label htmlFor="reg-username" className="auth-label">
                Username <span aria-hidden="true">*</span>
              </label>
              <input
                id="reg-username"
                type="text"
                className="auth-input"
                autoComplete="username"
                value={registerForm.username}
                onChange={(e) =>
                  setRegisterForm((prev) => ({ ...prev, username: e.target.value }))
                }
                placeholder="Choose a username"
                disabled={isSubmitting}
                required
              />
            </div>

            <div className="auth-field">
              <label htmlFor="reg-email" className="auth-label">
                Email <span aria-hidden="true">*</span>
              </label>
              <input
                id="reg-email"
                type="email"
                className="auth-input"
                autoComplete="email"
                value={registerForm.email}
                onChange={(e) =>
                  setRegisterForm((prev) => ({ ...prev, email: e.target.value }))
                }
                placeholder="you@example.com"
                disabled={isSubmitting}
                required
              />
            </div>

            <div className="auth-field">
              <label htmlFor="reg-password" className="auth-label">
                Password <span aria-hidden="true">*</span>
              </label>
              <input
                id="reg-password"
                type="password"
                className="auth-input"
                autoComplete="new-password"
                value={registerForm.password}
                onChange={(e) =>
                  setRegisterForm((prev) => ({ ...prev, password: e.target.value }))
                }
                placeholder="At least 8 characters"
                disabled={isSubmitting}
                required
              />
            </div>

            <div className="auth-field">
              <label htmlFor="reg-password-confirm" className="auth-label">
                Confirm password <span aria-hidden="true">*</span>
              </label>
              <input
                id="reg-password-confirm"
                type="password"
                className="auth-input"
                autoComplete="new-password"
                value={registerForm.passwordConfirm}
                onChange={(e) =>
                  setRegisterForm((prev) => ({
                    ...prev,
                    passwordConfirm: e.target.value,
                  }))
                }
                placeholder="Re-enter your password"
                disabled={isSubmitting}
                required
              />
            </div>

            <button
              type="submit"
              className="auth-submit-btn"
              disabled={isSubmitting}
            >
              {isSubmitting ? 'Creating account…' : 'Create Account'}
            </button>
          </form>
        )}

        <p className="auth-card__footer">
          Secured with JWT authentication · Powered by Django REST Framework &amp; Google Gemini
        </p>
      </main>
    </div>
  );
}
