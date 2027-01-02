import React from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { stopsLine } from '@app/lib/roomExit.js';
import { thisRoom } from '@core/roomTerms.mjs';
import { ConfirmSheet } from './parts.jsx';
import { useAsked } from './RepeatsPrompt.jsx';

const serversText = (t, q) => (q.n > 0 ? t('desktop.dialog.folder.servers', { names: q.servers, n: q.n, more: q.more ?? Math.max(0, q.n - 3) }) : '');
// 주의 폴더의 까닭(Mac dialogText folderWarnText 와 같은 글): disk·home·other
const warnText = (t, q) => (!q.warn ? '' : q.warn === 'disk' ? t('desktop.dialog.folder.warnVolume') : q.warn === 'home' ? t('desktop.dialog.folder.warnHome', { dir: q.dir || '' }) : t('desktop.dialog.folder.warnOther'));

/** Mac 이 처음 쓰는 폴더·홈 폴더 전체·Claude Code 에서도 열린 작업·에이전트 작업 가져오기를 물을 때의 글(q: Mac 의 confirm_needed 값, soloRunner.mjs askPhone·main.mjs remoteAdopt). Mac 확인 창과 같은 문장이에요. */
export function askText(t, q) {
  if (q.ask === 'home') return t('notes.local.solo.homeAsk');
  if (q.ask === 'elsewhere') return t('notes.local.solo.continueHere');
  if (q.ask === 'adopt') { // Mac ai:adoptSession 의 한 번에 묻는 창: 옮길지(또는 작업 폴더 바꿈)·주의 폴더·MCP 서버·끊기는 것
    const where = thisRoom({ kind: q.kind }, '의', t); // hangul-ok: josa arg of the core helper
    const warn = warnText(t, q);
    const ask = q.how === 'folder' ? t('desktop.dialog.confirm.adoptFolder', { where, kind: q.kind, folder: q.folder || '', reason: warn || t('desktop.dialog.confirm.adoptOut') })
      : [t('workspace.panel.askContinue', { name: q.name || t('workspace.panel.unnamedTask'), of: where }), warn].filter(Boolean).join(' ');
    return [ask, serversText(t, q), stopsLine({ jobs: q.jobs || 0, repeats: q.repeats || 0, unsure: !!q.unsure })].filter(Boolean).join(' ');
  }
  return [t('notes.local.solo.folderAsk', { name: q.name, terminal: false, warn: q.warn || '', dir: q.dir || '' }), serversText(t, q)].filter(Boolean).join(' ');
}

// 폰에서 보내던 요청이 Mac 의 확인을 기다릴 때 이 폰에서 물어요(bridge/remote.js #orAgree 가 부름). 승인하면 그 요청이 이어서 가요.
export default function UsePrompt({ room }) {
  const { t } = useT();
  const asked = useAsked(room, 'askUse');
  if (!asked) return null;
  const adopt = asked.q.ask === 'adopt'; // 가져오기는 Mac 창과 같은 단추(옮기기·확인 / 취소)
  return <ConfirmSheet open title={askText(t, asked.q)} cancel={adopt ? t('common.cancel') : t('ui.reject')} confirm={adopt ? (asked.q.how === 'folder' ? t('common.ok') : t('workspace.panel.move')) : t('ui.approve')} danger={false} onClose={() => asked.answer(false)} onConfirm={() => asked.answer(true)} />;
}
