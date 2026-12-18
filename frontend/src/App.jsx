import { ZivoraLogo } from './components/Icons/Icons.jsx';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import AuthPage from './pages/AuthPage.jsx';
import ChatPage from './pages/ChatPage.jsx';

function AppShell() {
  const { isAuthenticated, isInitializing } = useAuth();

  if (isInitializing) {
    return (
      <div
        className="auth-page"
        role="status"
        aria-label="Restoring ZIVORA session"
      >
        <ZivoraLogo size={42} />
        <p style={{ marginTop: '14px', color: 'var(--text-secondary)', fontSize: '14px' }}>
          Loading ZIVORA…
        </p>
      </div>
    );
  }

  return isAuthenticated ? <ChatPage /> : <AuthPage />;
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}
