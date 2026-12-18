import ChatArea from '../components/ChatArea/ChatArea.jsx';
import MessageComposer from '../components/Composer/MessageComposer.jsx';
import Sidebar from '../components/Sidebar/Sidebar.jsx';
import TopBar from '../components/TopBar/TopBar.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useChatWorkspace } from '../hooks/useChatWorkspace.js';
import ChatLayout from '../layouts/ChatLayout.jsx';

function getInitials(user) {
  if (!user) {
    return 'U';
  }
  const full = `${user.first_name || ''} ${user.last_name || ''}`.trim();
  if (full) {
    return full
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0].toUpperCase())
      .join('');
  }
  return (user.username || 'U').slice(0, 2).toUpperCase();
}

export default function ChatPage() {
  const { user, theme, toggleTheme, logout } = useAuth();
  const {
    conversations,
    activeConversation,
    activeConversationId,
    isLoadingConversations,
    isLoadingMessages,
    isSending,
    errorMessage,
    isSidebarCollapsed,
    isMobileSidebarOpen,
    clearError,
    startNewChat,
    selectConversation,
    renameConversation,
    deleteConversation,
    sendMessage,
    toggleDesktopSidebar,
    openMobileSidebar,
    closeMobileSidebar,
  } = useChatWorkspace();

  const greetingName = user?.first_name?.trim() || user?.username || '';
  const userInitials = getInitials(user);

  return (
    <ChatLayout
      sidebar={
        <Sidebar
          user={user}
          conversations={conversations}
          activeConversationId={activeConversationId}
          isLoadingConversations={isLoadingConversations}
          isCollapsed={isSidebarCollapsed}
          isMobileOpen={isMobileSidebarOpen}
          theme={theme}
          onNewChat={startNewChat}
          onSelectConversation={selectConversation}
          onRenameConversation={renameConversation}
          onDeleteConversation={deleteConversation}
          onToggleCollapse={toggleDesktopSidebar}
          onCloseMobile={closeMobileSidebar}
          onToggleTheme={toggleTheme}
          onLogout={logout}
        />
      }
      topBar={
        <TopBar
          conversationTitle={activeConversation ? activeConversation.title : null}
          isSidebarCollapsed={isSidebarCollapsed}
          onExpandSidebar={toggleDesktopSidebar}
          onOpenMobileSidebar={openMobileSidebar}
        />
      }
      mainContent={
        <ChatArea
          conversation={activeConversation}
          userName={greetingName}
          userInitials={userInitials}
          isLoadingMessages={isLoadingMessages}
          isSending={isSending}
          errorMessage={errorMessage}
          onClearError={clearError}
          onSelectPrompt={sendMessage}
        />
      }
      composer={
        <MessageComposer
          onSend={sendMessage}
          disabled={isSending || isLoadingMessages}
        />
      }
    />
  );
}
