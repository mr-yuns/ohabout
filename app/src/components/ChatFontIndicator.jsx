import React, { useEffect, useState } from 'react';
import { useT } from '../lib/i18n.jsx';

export default function ChatFontIndicator() {
  const { t } = useT();
  const [percent, setPercent] = useState(null);
  useEffect(() => {
    let timeout;
    const unsubscribe = window.room.onChatFontFeedback(value => {
      setPercent(value);
      clearTimeout(timeout);
      timeout = setTimeout(() => setPercent(null), 2000);
    });
    return () => {
      unsubscribe();
      clearTimeout(timeout);
    };
  }, []);

  return (
    <div className="chat-font-status" role="status" aria-atomic="true">
      {percent !== null && <span className="chat-font-badge">{t('chat.fontSize')} <strong>{percent}%</strong></span>}
    </div>
  );
}
