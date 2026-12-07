import React, { useEffect, useState } from 'react';

export default function ChatFontIndicator() {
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
      {percent !== null && <span className="chat-font-badge">메시지 글자 크기 <strong>{percent}%</strong></span>}
    </div>
  );
}
