import { ZivoraLogo } from '../Icons/Icons.jsx';
import { formatMessageTime } from '../../utils/time.js';
import './MessageBubble.css';

export default function MessageBubble({ message, userInitials = 'U' }) {
  const isUser = message.role === 'user';
  const rawTimestamp = message.created_at || message.timestamp;
  const timeLabel = formatMessageTime(rawTimestamp);

  return (
    <article
      className={`message-row ${isUser ? 'message-row--user' : 'message-row--assistant'}`}
      aria-label={`${isUser ? 'Your' : 'ZIVORA assistant'} message`}
    >
      {!isUser && (
        <div className="message-avatar message-avatar--assistant" aria-hidden="true">
          <ZivoraLogo size={28} />
        </div>
      )}

      <div className={`message-bubble ${isUser ? 'message-bubble--user' : 'message-bubble--assistant'}`}>
        <div className="message-meta">
          <span className="message-author">{isUser ? 'You' : 'ZIVORA'}</span>
          {!isUser && message.model_name && (
            <span className="message-model-badge">{message.model_name}</span>
          )}
          {timeLabel && (
            <time className="message-time" dateTime={rawTimestamp}>
              {timeLabel}
            </time>
          )}
        </div>

        <div className="message-content">{message.content}</div>
      </div>

      {isUser && (
        <div className="message-avatar message-avatar--user" aria-hidden="true">
          {userInitials}
        </div>
      )}
    </article>
  );
}
