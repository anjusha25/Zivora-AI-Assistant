import { useState } from 'react';
import {
  CheckIcon,
  CloseIcon,
  EditIcon,
  LogOutIcon,
  MessageSquareIcon,
  MoonIcon,
  PlusIcon,
  SidebarToggleIcon,
  SunIcon,
  TrashIcon,
  ZivoraLogo,
} from '../Icons/Icons.jsx';
import { formatConversationDate } from '../../utils/time.js';
import './Sidebar.css';

function getUserInitials(user) {
  if (!user) {
    return 'U';
  }
  const full = `${user.first_name || ''} ${user.last_name || ''}`.trim();
  if (full) {
    const parts = full.split(/\s+/);
    return parts
      .slice(0, 2)
      .map((p) => p[0].toUpperCase())
      .join('');
  }
  return (user.username || 'U').slice(0, 2).toUpperCase();
}

function getUserDisplayName(user) {
  if (!user) {
    return 'User';
  }
  const full = `${user.first_name || ''} ${user.last_name || ''}`.trim();
  return full || user.username || 'User';
}

export default function Sidebar({
  user,
  conversations,
  activeConversationId,
  isLoadingConversations,
  isCollapsed,
  isMobileOpen,
  theme,
  onNewChat,
  onSelectConversation,
  onRenameConversation,
  onDeleteConversation,
  onToggleCollapse,
  onCloseMobile,
  onToggleTheme,
  onLogout,
}) {
  const [editingId, setEditingId] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const sidebarClasses = [
    'sidebar',
    isCollapsed ? 'sidebar--collapsed' : '',
    isMobileOpen ? 'sidebar--mobile-open' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const beginRename = (conv) => {
    setEditingId(conv.id);
    setEditTitle(conv.title || '');
  };

  const cancelRename = () => {
    setEditingId(null);
    setEditTitle('');
  };

  const commitRename = async (convId) => {
    const cleaned = editTitle.trim();
    setEditingId(null);
    setEditTitle('');
    if (cleaned) {
      await onRenameConversation(convId, cleaned);
    }
  };

  const handleLogoutClick = async () => {
    if (isLoggingOut) {
      return;
    }
    setIsLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setIsLoggingOut(false);
    }
  };

  return (
    <>
      {isMobileOpen && (
        <div
          className="sidebar-backdrop"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside className={sidebarClasses} aria-label="Conversation navigation">
        <div className="sidebar__header">
          <div className="sidebar__brand">
            <ZivoraLogo size={30} />
            <div className="sidebar__brand-text">
              <span className="sidebar__brand-name">ZIVORA</span>
              <span className="sidebar__brand-tag">AI Workspace</span>
            </div>
          </div>

          <button
            type="button"
            className="sidebar__icon-btn sidebar__collapse-btn"
            onClick={onToggleCollapse}
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
          >
            <SidebarToggleIcon size={18} />
          </button>

          <button
            type="button"
            className="sidebar__icon-btn sidebar__mobile-close-btn"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            title="Close menu"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <div className="sidebar__action">
          <button
            type="button"
            className="sidebar__new-chat-btn"
            onClick={onNewChat}
          >
            <PlusIcon size={17} />
            <span>New Chat</span>
          </button>
        </div>

        <div className="sidebar__history" role="region" aria-label="Conversation history">
          <div className="sidebar__section-header">
            <span className="sidebar__section-title">Conversations</span>
            <span className="sidebar__section-count">{conversations.length}</span>
          </div>

          {isLoadingConversations ? (
            <div className="sidebar__loading" role="status">
              Loading conversations…
            </div>
          ) : conversations.length === 0 ? (
            <p className="sidebar__empty">
              No saved conversations yet. Start a new chat or choose a suggested prompt.
            </p>
          ) : (
            <ul className="sidebar__list">
              {conversations.map((conv) => {
                const isActive = conv.id === activeConversationId;
                const isEditing = editingId === conv.id;

                return (
                  <li key={conv.id} className="sidebar__list-item">
                    <div
                      className={`sidebar__conv-row ${
                        isActive ? 'sidebar__conv-row--active' : ''
                      }`}
                    >
                      {isEditing ? (
                        <form
                          className="sidebar__rename-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            commitRename(conv.id);
                          }}
                        >
                          <input
                            type="text"
                            className="sidebar__rename-input"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                cancelRename();
                              }
                            }}
                            aria-label="Rename conversation"
                            maxLength={255}
                            autoFocus
                          />
                          <button
                            type="submit"
                            className="sidebar__action-mini-btn"
                            aria-label="Save conversation name"
                            title="Save"
                          >
                            <CheckIcon size={14} />
                          </button>
                          <button
                            type="button"
                            className="sidebar__action-mini-btn"
                            onClick={cancelRename}
                            aria-label="Cancel rename"
                            title="Cancel"
                          >
                            <CloseIcon size={14} />
                          </button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="sidebar__conv-btn"
                            onClick={() => onSelectConversation(conv.id)}
                            aria-current={isActive ? 'page' : undefined}
                          >
                            <span className="sidebar__conv-icon">
                              <MessageSquareIcon size={15} />
                            </span>
                            <span className="sidebar__conv-meta">
                              <span className="sidebar__conv-title">{conv.title}</span>
                              <span className="sidebar__conv-sub">
                                {formatConversationDate(conv.updated_at || conv.created_at)}
                                {typeof conv.message_count === 'number'
                                  ? ` · ${conv.message_count} msg${conv.message_count === 1 ? '' : 's'}`
                                  : ''}
                              </span>
                            </span>
                          </button>

                          <div className="sidebar__row-actions">
                            <button
                              type="button"
                              className="sidebar__action-mini-btn"
                              onClick={() => beginRename(conv)}
                              aria-label={`Rename conversation ${conv.title}`}
                              title="Rename conversation"
                            >
                              <EditIcon size={13} />
                            </button>
                            <button
                              type="button"
                              className="sidebar__action-mini-btn sidebar__delete-btn"
                              onClick={() => onDeleteConversation(conv.id)}
                              aria-label={`Delete conversation ${conv.title}`}
                              title="Delete conversation"
                            >
                              <TrashIcon size={13} />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="sidebar__footer">
          <div className="sidebar__profile">
            <div className="sidebar__avatar" aria-hidden="true">
              {getUserInitials(user)}
            </div>
            <div className="sidebar__profile-info">
              <span className="sidebar__profile-name">
                {getUserDisplayName(user)}
              </span>
              <span className="sidebar__profile-status">
                {user?.email || user?.username || 'Authenticated'}
              </span>
            </div>
          </div>

          <div className="sidebar__footer-actions">
            <button
              type="button"
              className="sidebar__icon-btn"
              onClick={onToggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            >
              {theme === 'dark' ? <SunIcon size={16} /> : <MoonIcon size={16} />}
            </button>

            <button
              type="button"
              className="sidebar__icon-btn sidebar__logout-btn"
              onClick={handleLogoutClick}
              disabled={isLoggingOut}
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOutIcon size={16} />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
