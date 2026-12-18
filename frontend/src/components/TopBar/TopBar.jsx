import { MenuIcon, SidebarToggleIcon, ZivoraLogo } from '../Icons/Icons.jsx';
import './TopBar.css';

export default function TopBar({
  conversationTitle,
  isSidebarCollapsed,
  onExpandSidebar,
  onOpenMobileSidebar,
}) {
  return (
    <header className="topbar">
      <div className="topbar__left">
        <button
          type="button"
          className="topbar__icon-btn topbar__mobile-menu-btn"
          onClick={onOpenMobileSidebar}
          aria-label="Open navigation menu"
          title="Open menu"
        >
          <MenuIcon size={20} />
        </button>

        {isSidebarCollapsed && (
          <button
            type="button"
            className="topbar__icon-btn topbar__expand-btn"
            onClick={onExpandSidebar}
            aria-label="Expand sidebar"
            title="Expand sidebar"
          >
            <SidebarToggleIcon size={18} />
          </button>
        )}

        <div className="topbar__title-group">
          {isSidebarCollapsed && (
            <span className="topbar__mini-logo">
              <ZivoraLogo size={24} />
            </span>
          )}
          <h1 className="topbar__title">
            {conversationTitle || 'ZIVORA'}
          </h1>
        </div>
      </div>

      <div className="topbar__right">
        <span
          className="topbar__status-pill topbar__status-pill--connected"
          title="Connected to Django REST Framework backend with Google Gemini"
        >
          <span className="topbar__status-dot" aria-hidden="true" />
          <span>Google Gemini · Django API</span>
        </span>
      </div>
    </header>
  );
}
