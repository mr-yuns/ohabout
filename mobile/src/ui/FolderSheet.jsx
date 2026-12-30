// 폰에서 작업 공간의 폴더 고르기(3b 검토 F9): 작업 공간에 폴더가 없어 막히는 길
// (넘기기 카드의 [넘기기]·[작업 공간 열기], 작업 공간 화면의 [작업 공간 열기], 시작 줄의 [시작]·[지시 더하기])에서 안내 대신 이 시트를 띄워요.
// 고를 것은 새 대화 시트와 같은 목록(Mac 이 알려 준 기본 작업 폴더 + 최근 쓴 폴더 + 내 작업이 있던 폴더, aiState.folderOptions)이고, 검사는 Mac 이 같은 remoteFolder() 로 다시 해요.
// 개인 파일이 많은 폴더(Mac 이 알려 준 위험 수준 warn, 3b 검토 G1)는 "Mac에서 연결해 주세요"로 고를 수 없게 보이고 Mac 도 다시 거절해요.
// 고른 뒤는 Mac 의 3a-1 규칙 그대로예요(git 저장소면 worktree, 옛 대화 이어 가기 고르기 등). 고를 폴더가 없거나 옛 Mac 이면 Mac 에서 고르라는 안내만 보여요.
import React, { useCallback, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Busy, Icon, Sheet, haptic } from './parts.jsx';
import { folderOptions, folderPick } from './aiState.js';
import { folderServersText, wsRoomText, wsText } from '@core/workspaceText.mjs';

/** 집 폴더 아래는 ~ 로 짧게: /Users/me/work/shop → ~/work/shop */
const shortPath = (p) => String(p || '').replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');

/**
 * const pick = useFolderPick(remote, place); … const r = await pick.ask(); → { folder }(folderPick 의 folder) | { none: 'old'|'silent'|'empty' } | null(취소)
 * place: 폴더를 연결할 방(방 줄 또는 room.dm, 안내 글의 "이 채널"/"이 다이렉트 메시지"). 모르면 종류 없는 말.
 * none 의 안내 글은 pickNoneText(r, 고를 폴더가 없을 때의 글)로 골라요.
 * pick.sheet 를 화면에 함께 두세요.
 */
export function useFolderPick(remote, place = null) {
  const { t } = useT();
  const [state, setState] = useState(null); // { opts, value, home: 기본 작업 폴더 경로, info }
  const picked = state ? folderPick(state.info, state.value) : null;
  const done = useRef(null);
  const finish = (r) => { const fn = done.current; done.current = null; setState(null); fn?.(r); };
  const ask = useCallback(async () => {
    let info = null;
    try { info = await remote?.info?.(); } catch { return { none: 'silent' }; } // 답을 못 받은 것과 옛 Mac 은 달라요(PA4-17)
    if (!info?.roomFolder) return { none: 'old' };
    const opts = folderOptions(info);
    const first = opts.find((o) => o.level === 'ok');
    if (!first) return { none: 'empty' }; // 고를 수 있는 폴더가 하나도 없으면(모두 Mac 에서만 연결할 폴더여도) 기존 안내
    return new Promise((resolve) => { done.current = resolve; setState({ opts, value: first.value, home: info.defaultFolder, info }); });
  }, [remote]);
  const sheet = (
    <Sheet open={!!state} onClose={() => finish(null)} title={wsText(t).pickSheetTitle}>
      {state ? (
        <>
          <p className="sheet-note folder-help">{wsRoomText(t).pickSheetHelp(place)}{picked.servers.length ? ` ${folderServersText(picked.servers, t)}` : ''}</p>
          {/* 폴더는 줄로 늘어놓아 무엇이 있는지 바로 보여요(이름이 같아도 경로로 구분). Mac 에서만 고를 폴더는 맨 아래 흐리게(DP-78) */}
          <ul className="folder-rows" role="radiogroup" aria-label={wsText(t).pickField}>
            {[...state.opts].sort((a, b) => (a.level !== 'ok') - (b.level !== 'ok')).map((o) => {
              const on = o.value === state.value;
              return (
                <li key={o.value}>
                  <button type="button" role="radio" aria-checked={on} className="folder-row" disabled={o.level !== 'ok'} onClick={() => { if (!on) { haptic('select'); setState({ ...state, value: o.value }); } }}>
                    <Icon.Folder size={20} />
                    <span className="folder-row-text"><b>{o.label}</b><small>{o.level === 'ok' ? shortPath(o.value || state.home) : wsText(t).pickMacOnly}</small></span>
                    {on ? <Icon.Check size={18} sw={2.2} /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
          {state.opts.some((o) => o.level !== 'ok') ? <p className="sheet-note folder-help">{wsText(t).pickMacOnlyWhy}</p> : null}
          <div className="sheet-actions">
            <button type="button" className="btn text lg" onClick={() => { haptic('tap'); finish(null); }}>{wsText(t).pickSheetCancel}</button>
            <Busy className="btn primary lg" disabled={state.opts.find((o) => o.value === state.value)?.level !== 'ok'} onClick={() => finish({ folder: picked.folder })}>{wsText(t).pickSheetGo}</Busy>
          </div>
        </>
      ) : null}
    </Sheet>
  );
  return { ask, sheet };
}

/** 고를 수 없을 때의 안내: 답을 못 받았으면 다시 해 보라는 글, 옛 Mac 이면 업데이트 안내, 고를 폴더가 없으면 empty(넘기기 카드는 HANDOFF_TEXT.phoneFolder). */
export const pickNoneText = (r, empty, t) => (r?.none === 'silent' ? t('mobile.wsScreen.macNoAnswer') : r?.none === 'old' ? t('mobile.mac.needsUpdate') : empty ?? wsText(t).pickNone);
