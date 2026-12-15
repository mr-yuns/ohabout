// 플랫폼 칸(입력칸 칩의 왼쪽 칸, AiOptionsPanel.jsx)의 줄: 이 Mac 에서 연결한 대화용 에이전트(Claude·Codex·ACP)와 그 상태.
// 채널 봇과 작업 공간이 같은 줄을 써요. 지금 쓰는 것은 "지금", 아니면 쓸 수 있는지(사용 가능·설치·로그인 안내)를 보이고, 연결을 끊었어도 지금 것은 보여요.
import React from 'react';
import AiLoginButton from './AiLogin.jsx';
import { aiLabelOf, aiCheckLabel, aiChoices } from '../lib/format.js';
import { sentenceLines } from '../lib/lines.js';
import { t } from '../../core/i18n/index.mjs';

/**
 * @param {object} check window.room.checkAi 결과(모르면 null) @param {string} current 지금 플랫폼('none' 이면 쓰지 않음)
 * @param {{ busyReason?: string, blocked?: string, saving?: boolean, following?: boolean }} o
 *   busyReason 지금 바꿀 수 없는 까닭 · blocked 아예 바꿀 수 없는 까닭(보관된 채널) · following 기본 따르기 중이면 지금 플랫폼 줄에 '지금'을 붙이지 않음(쓰이는 줄 하나에만, U-058)
 */
export function platformRows(check, current, { busyReason = '', blocked = '', saving = false, following = false } = {}) {
  const ids = aiChoices(check);
  if (current && current !== 'none' && !ids.includes(current)) ids.push(current);
  return ids.map((k) => {
    const s = aiCheckLabel(check && (check[k] || { available: false }), aiLabelOf(k));
    const now = k === current && !following;
    return {
      id: k, label: aiLabelOf(k), on: now, login: !!s.login,
      note: now ? (s.tone === 'ok' ? t('ai.setup.now') : t('ai.setup.nowWith', { text: s.text })) : s.text,
      disabled: saving || !!blocked || (k !== current && (!!busyReason || !s.ok || !!s.pending)),
    };
  });
}

/** 줄 아래 안내: 바꿀 수 없는 까닭 한 줄, 로그인만 하면 되는 에이전트의 [로그인] 단추(어느 플랫폼이든 그 자리에서). */
export function PlatformNotes({ rows, blocked = '', busyReason = '', onRecheck, onLoginError }) {
  if (blocked) return <div className="menu-label ai-switch-note">{blocked}</div>;
  if (busyReason) return <div className="menu-label ai-switch-note">{sentenceLines(busyReason)}</div>;
  const login = rows.filter((r) => r.login);
  if (!login.length) return null;
  return (
    <div className="ai-setup-row">
      {login.map((r) => <AiLoginButton key={r.id} ai={r.id} label={t('ai.setup.signIn', { name: r.label })} onChecked={onRecheck} onError={onLoginError} />)}
    </div>
  );
}
