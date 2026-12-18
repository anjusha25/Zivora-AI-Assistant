import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { setAuthExpiredHandler } from '../services/apiClient.js';
import {
  fetchCurrentUser,
  loginUser,
  logoutUser,
  registerUser,
} from '../services/authService.js';
import { clearTokens, hasStoredSession } from '../services/tokenStorage.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const [authNotice, setAuthNotice] = useState('');
  const [theme, setTheme] = useState('dark');

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    setAuthExpiredHandler(() => {
      setUser(null);
      setAuthNotice('Your session has expired. Please sign in again.');
    });

    return () => {
      setAuthExpiredHandler(null);
    };
  }, []);

  useEffect(() => {
    let active = true;

    async function restoreSession() {
      if (!hasStoredSession()) {
        if (active) {
          setIsInitializing(false);
        }
        return;
      }

      try {
        const profile = await fetchCurrentUser();
        if (active) {
          setUser(profile);
        }
      } catch {
        clearTokens();
        if (active) {
          setUser(null);
        }
      } finally {
        if (active) {
          setIsInitializing(false);
        }
      }
    }

    restoreSession();
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async ({ username, password }) => {
    setAuthNotice('');
    const data = await loginUser({ username, password });
    const profile = data.user || (await fetchCurrentUser());
    setUser(profile);
    return profile;
  }, []);

  const register = useCallback(
    async ({ username, email, firstName, lastName, password, passwordConfirm }) => {
      setAuthNotice('');
      await registerUser({
        username,
        email,
        firstName,
        lastName,
        password,
        passwordConfirm,
      });
      return login({ username, password });
    },
    [login]
  );

  const logout = useCallback(async () => {
    await logoutUser();
    setUser(null);
    setAuthNotice('');
  }, []);

  const clearAuthNotice = useCallback(() => {
    setAuthNotice('');
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const value = useMemo(
    () => ({
      user,
      isAuthenticated: Boolean(user),
      isInitializing,
      authNotice,
      theme,
      login,
      register,
      logout,
      clearAuthNotice,
      toggleTheme,
    }),
    [
      user,
      isInitializing,
      authNotice,
      theme,
      login,
      register,
      logout,
      clearAuthNotice,
      toggleTheme,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider.');
  }
  return ctx;
}
