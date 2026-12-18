import { useEffect, useRef } from 'react';
import { AlertCircleIcon, CloseIcon, ZivoraLogo } from '../Icons/Icons.jsx';
import MessageBubble from './MessageBubble.jsx';
import WelcomeScreen from './WelcomeScreen.jsx';
import './ChatArea.css';

export default function ChatArea({
  conversation,
  userName,
  userInitials,
  isLoadingMessages,
  isSending,
  errorMessage,
  onClearError,
  onSelectPrompt,
}) {
  const scrollEndRef = useRef(null);
  const messages = conversation?.messages || [];

  useEffect(() => {
    if (scrollEndRef.current) {
      scrollEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [conversation?.id, messages.length, isSending]);

  const errorBanner = errorMessage ? (
    <div className="chat-error-banner" role="alert">
      <span className="chat-error-banner__icon" aria-hidden="true">
        <AlertCircleIcon size={16} />
      </span>
      <span className="chat-error-banner__text">{errorMessage}</span>
      <button
        type="button"
        className="chat-error-banner__close"
        onClick={onClearError}
        aria-label="Dismiss error"
      >
        <CloseIcon size={15} />
      </button>
    </div>
  ) : null;

  if (isLoadingMessages) {
    return (
      <div className="chat-area chat-area--welcome">
        {errorBanner}
        <div className="chat-loading-state" role="status">
          Loading conversation history…
        </div>
      </div>
    );
  }

  if (!conversation) {
    return (
      <div className="chat-area chat-area--welcome">
        {errorBanner}
        <WelcomeScreen
          userName={userName}
          onSelectPrompt={onSelectPrompt}
          disabled={isSending}
        />
      </div>
    );
  }

  return (
    <div
      className="chat-area"
      role="log"
      aria-live="polite"
      aria-label="Chat messages"
    >
      <div className="chat-area__stream">
        {errorBanner}

        {messages.map((message) => (
          <MessageBubble
            key={message.id}
            message={message}
            userInitials={userInitials}
          />
        ))}

        {isSending && (
          <div className="typing-indicator" role="status" aria-label="ZIVORA is generating a response">
            <div className="typing-indicator__avatar" aria-hidden="true">
              <ZivoraLogo size={26} />
            </div>
            <div className="typing-indicator__bubble">
              <span className="typing-indicator__label">ZIVORA is thinking</span>
              <span className="typing-indicator__dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
            </div>
          </div>
        )}

        <div ref={scrollEndRef} className="chat-area__anchor" />
      </div>
    </div>
  );
}
