import React from 'react';
import { useT } from '../lib/i18n.jsx';

// 봇이 다시 쓴 글을 보여 주는 확인 카드(흐름 결과·막힘 질문·받은 질문 답)에 에이전트 원문을 접어 붙여요(올린 뒤의 Message.jsx 와 같은 문구).
// 빠짐 검사는 전달 항목 표시만 보니, 올리기 전에 사람이 원문과 견줘 볼 수 있어야 해요. 봇이 다시 쓰지 않은 카드(원문 그대로)에는 없어요.
export default function RelayOriginalFold({ entry }) {
  const { t } = useT();
  if (entry?.relayBy !== 'bot' || typeof entry.original !== 'string' || !entry.original.trim()) return null;
  return (
    <details className="relay-original">
      <summary title={t('chat.msg.relayOriginalHint')}>{t('chat.msg.relayOriginal')}</summary>
      <p className="selectable relay-original-text">{entry.original}</p>
    </details>
  );
}
