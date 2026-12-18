import { useCallback, useEffect, useRef, useState } from 'react';
import {
  deleteConversation as deleteConversationApi,
  getConversation as getConversationApi,
  listConversations as listConversationsApi,
  renameConversation as renameConversationApi,
  sendChatMessage as sendChatMessageApi,
} from '../services/chatService.js';

export function useChatWorkspace() {
  const [conversations, setConversations] = useState([]);
  const [activeConversation, setActiveConversation] = useState(null);
  const [isLoadingConversations, setIsLoadingConversations] = useState(true);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  // Synchronous ref guard prevents rapid double-submits
  const isSendingRef = useRef(false);
  const activeConversationId = activeConversation ? activeConversation.id : null;

  const loadConversations = useCallback(async () => {
    setIsLoadingConversations(true);
    try {
      const items = await listConversationsApi();
      setConversations(items);
    } catch (err) {
      setErrorMessage(
        err?.message || 'Unable to load your saved conversations.'
      );
    } finally {
      setIsLoadingConversations(false);
    }
  }, []);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  // Close mobile sidebar on Escape key
  useEffect(() => {
    if (!isMobileSidebarOpen) {
      return undefined;
    }

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setIsMobileSidebarOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMobileSidebarOpen]);

  const clearError = useCallback(() => {
    setErrorMessage('');
  }, []);

  const startNewChat = useCallback(() => {
    setErrorMessage('');
    setActiveConversation(null);
    setIsMobileSidebarOpen(false);
  }, []);

  const selectConversation = useCallback(async (conversationId) => {
    setIsMobileSidebarOpen(false);
    setErrorMessage('');
    setIsLoadingMessages(true);
    try {
      const detail = await getConversationApi(conversationId);
      setActiveConversation(detail);
    } catch (err) {
      setErrorMessage(
        err?.message || 'Unable to load conversation messages.'
      );
    } finally {
      setIsLoadingMessages(false);
    }
  }, []);

  const renameConversation = useCallback(async (conversationId, newTitle) => {
    const cleaned = (newTitle || '').trim();
    if (!cleaned) {
      return;
    }
    setErrorMessage('');
    try {
      const updated = await renameConversationApi(conversationId, cleaned);
      setConversations((prev) =>
        prev.map((conv) =>
          conv.id === conversationId
            ? { ...conv, title: updated.title, updated_at: updated.updated_at }
            : conv
        )
      );
      setActiveConversation((prev) =>
        prev && prev.id === conversationId
          ? { ...prev, title: updated.title, updated_at: updated.updated_at }
          : prev
      );
    } catch (err) {
      setErrorMessage(err?.message || 'Unable to rename conversation.');
    }
  }, []);

  const deleteConversation = useCallback(
    async (conversationId) => {
      setErrorMessage('');
      try {
        await deleteConversationApi(conversationId);
        setConversations((prev) =>
          prev.filter((conv) => conv.id !== conversationId)
        );
        if (activeConversationId === conversationId) {
          setActiveConversation(null);
        }
      } catch (err) {
        setErrorMessage(err?.message || 'Unable to delete conversation.');
      }
    },
    [activeConversationId]
  );

  const sendMessage = useCallback(
    async (rawText) => {
      const prompt = (rawText || '').trim();
      if (!prompt || isSendingRef.current) {
        return false;
      }

      isSendingRef.current = true;
      setIsSending(true);
      setErrorMessage('');

      const previousConversation = activeConversation;
      const existingId = previousConversation ? previousConversation.id : null;
      const optimisticId = `optimistic-${Date.now()}`;
      const optimisticMessage = {
        id: optimisticId,
        role: 'user',
        content: prompt,
        created_at: new Date().toISOString(),
        isPending: true,
      };

      // Optimistically render user prompt immediately
      setActiveConversation((prev) => {
        if (prev) {
          return {
            ...prev,
            messages: [...(prev.messages || []), optimisticMessage],
          };
        }
        return {
          id: null,
          title: prompt.length > 44 ? `${prompt.slice(0, 44)}…` : prompt,
          messages: [optimisticMessage],
        };
      });

      try {
        const result = await sendChatMessageApi({
          prompt,
          conversationId: existingId,
        });

        const persistedConv = result.conversation;
        const userMessage = result.user_message;
        const assistantMessage = result.assistant_message;

        setActiveConversation((prev) => {
          const priorMessages = (prev?.messages || []).filter(
            (m) => m.id !== optimisticId
          );
          return {
            ...persistedConv,
            messages: [...priorMessages, userMessage, assistantMessage],
          };
        });

        setConversations((prev) => {
          const existing = prev.find((c) => c.id === persistedConv.id);
          const nextCount = (existing?.message_count || 0) + 2;
          const summary = {
            id: persistedConv.id,
            title: persistedConv.title,
            created_at: persistedConv.created_at,
            updated_at: persistedConv.updated_at,
            message_count: nextCount,
          };
          const others = prev.filter((c) => c.id !== persistedConv.id);
          return [summary, ...others];
        });

        return true;
      } catch (err) {
        // Restore prior conversation state if request failed
        setActiveConversation(previousConversation);
        setErrorMessage(
          err?.message || 'Unable to send message to ZIVORA. Please try again.'
        );
        return false;
      } finally {
        isSendingRef.current = false;
        setIsSending(false);
      }
    },
    [activeConversation]
  );

  const toggleDesktopSidebar = useCallback(() => {
    setIsSidebarCollapsed((prev) => !prev);
  }, []);

  const openMobileSidebar = useCallback(() => {
    setIsMobileSidebarOpen(true);
  }, []);

  const closeMobileSidebar = useCallback(() => {
    setIsMobileSidebarOpen(false);
  }, []);

  return {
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
  };
}
