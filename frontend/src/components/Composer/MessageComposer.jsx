import { useEffect, useRef, useState } from 'react';
import { SendIcon } from '../Icons/Icons.jsx';
import './MessageComposer.css';

const MAX_TEXTAREA_HEIGHT = 180;

export default function MessageComposer({ onSend, disabled = false }) {
  const [value, setValue] = useState('');
  const textareaRef = useRef(null);

  const canSend = value.trim().length > 0 && !disabled;

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) {
      return;
    }
    el.style.height = 'auto';
    const nextHeight = Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > MAX_TEXTAREA_HEIGHT ? 'auto' : 'hidden';
  }, [value]);

  const submitMessage = async () => {
    if (!canSend) {
      return;
    }
    const draft = value;
    setValue('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
    const succeeded = await onSend(draft);
    if (succeeded === false) {
      // Restore draft if request failed so the user doesn't lose their message
      setValue(draft);
    }
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    submitMessage();
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submitMessage();
    }
  };

  return (
    <div className="composer-region">
      <form className="composer-form" onSubmit={handleSubmit}>
        <label htmlFor="zivora-message-input" className="sr-only">
          Message ZIVORA
        </label>
        <textarea
          ref={textareaRef}
          id="zivora-message-input"
          className="composer-input"
          rows={1}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Message ZIVORA…"
          disabled={disabled}
          aria-describedby="composer-hint"
        />

        <button
          type="submit"
          className="composer-send-btn"
          disabled={!canSend}
          aria-label="Send message"
          title={canSend ? 'Send message (Enter)' : 'Type a message to send'}
        >
          <SendIcon size={17} />
        </button>
      </form>

      <p id="composer-hint" className="composer-hint">
        Press <kbd>Enter</kbd> to send · <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line · Powered by Google Gemini via Django
      </p>
    </div>
  );
}
