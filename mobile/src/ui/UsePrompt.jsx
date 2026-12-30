import React from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { ConfirmSheet } from './parts.jsx';
import { useAsked } from './RepeatsPrompt.jsx';

/** Mac 이 처음 쓰는 폴더·홈 폴더 전체·Claude Code 에서도 열린 작업을 물을 때의 글(q: Mac 의 confirm_needed 값, soloRunner.mjs askPhone). Mac 확인 창과 같은 문장이에요. */
export function askText(t, q) {
  if (q.ask === 'home') return t('notes.local.solo.homeAsk');
  if (q.ask === 'elsewhere') return t('notes.local.solo.continueHere');
  const servers = q.n > 0 ? t('desktop.dialog.folder.servers', { names: q.servers, n: q.n, more: q.more || 0 }) : '';
  return [t('notes.local.solo.folderAsk', { name: q.name, terminal: false, warn: q.warn || '', dir: q.dir || '' }), servers].filter(Boolean).join(' ');
}

// 폰에서 보내던 요청이 Mac 의 확인을 기다릴 때 이 폰에서 물어요(bridge/remote.js #orAgree 가 부름). 승인하면 그 요청이 이어서 가요.
export default function UsePrompt({ room }) {
  const { t } = useT();
  const asked = useAsked(room, 'askUse');
  if (!asked) return null;
  return <ConfirmSheet open title={askText(t, asked.q)} cancel={t('ui.reject')} confirm={t('ui.approve')} danger={false} onClose={() => asked.answer(false)} onConfirm={() => asked.answer(true)} />;
}
