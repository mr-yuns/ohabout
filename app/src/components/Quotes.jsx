import React, { useEffect, useState } from 'react';
import { Icon, IconButton } from '../ui.jsx';
import { whenText } from '../lib/format.js';
import { quoteCheck, quoteOf, quoteWho, stampOf } from '../../electron/quotes.mjs';

import { readQuoteOriginals } from '../../electron/quoteOriginals.mjs';
// 고른 글에 든 투표·사다리 블록은 JSON 대신 "[투표 제안]"으로 보입니다(비교는 원문 그대로).
import { activityPlainText } from '../../core/activityRequest.mjs';

// 확인 결과 표시(질문 카드에서만): 고른 글의 글쓴이·시각·본문은 질문한 사람이 적어 보낸 값이라, 이 Mac 의 원래 글과 견줘 보입니다.
const CHECK_TEXT = {
  ok: '원본 메시지와 같아요',
  diff: '원본 메시지와 달라요',
  unknown: '이 Mac에서 확인할 수 없는 메시지(질문한 사람이 옮겨 적음)',
};

// 고른 글 목록: 글마다 글쓴이·시각과 본문(글자 그대로, 링크·마크다운으로 해석하지 않음).
// getMsg 가 있으면(방의 질문 카드) 이 Mac 의 원래 글과 견준 결과를 붙이고, 다르면 글쓴이는 원래 글의 값으로 보입니다.
// onJump 가 있으면 원래 글이 있을 때 "원래 글"로 갑니다. onRemove 가 있으면 글마다 빼기 단추를 둡니다(보내기 전의 칩).
export function QuoteList({ quotes, getMsg, onJump, onRemove }) {
  return (
    <ol className="quote-list">
      {quotes.map((q) => {
        const orig = getMsg ? getMsg(q.id) : undefined;
        const check = getMsg ? quoteCheck(q, orig) : null;
        const real = check && check.state !== 'unknown' ? quoteOf(orig) : null;
        const who = quoteWho(real || q);
        const status = orig?.deleted ? '삭제된 원본 메시지' : CHECK_TEXT[check?.state];
        return (
          <li key={q.id} className={`quote-item${check ? ` check-${check.state}` : ''}`}>
            <div className="quote-item-head">
              <b>{who}</b>
              <span className="quote-item-time">{stampOf(real?.at || q.at) && whenText(real?.at || q.at)}</span>
              {check && <span className={`quote-item-note ${check.state}`}>{check.state === 'ok' && <Icon.Check size={12} />}{status}</span>}
              <span className="grow" />
              {check && check.state !== 'unknown' && onJump && <button type="button" className="link-btn" onClick={() => onJump(q.id, orig.threadId || null)}>원본 메시지</button>}
              {onRemove && <IconButton className="quote-x" label={`${quoteWho(q)} 메시지 빼기`} title="빼기" onClick={() => onRemove(q.id)}><Icon.Close size={12} /></IconButton>}
            </div>
            <div className="quote-item-text selectable">{activityPlainText(q.text)}</div>
            {real && real.text !== q.text && <details className="quote-current"><summary>현재 원문과 비교</summary>
              <div className="quote-item-text selectable">{activityPlainText(real.text)}</div>
            </details>}
          </li>
        );
      })}
    </ol>
  );
}

// 접힌 인용: "고른 글 N개"를 누르면 펼쳐 봅니다. onClear 가 있으면 모두 빼는 단추(보내기 전의 칩).
// getMsg 가 있으면 확인하지 못했거나 다른 글이 있을 때 접힌 줄에도 그 수를 보입니다.
export function QuoteFold({ quotes, roomId, getMsg, onJump, onRemove, onClear, open: startOpen = false, label }) {
  const [open, setOpen] = useState(startOpen);
  const [remote, setRemote] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const ids = roomId ? quotes?.map(q => q.id).join(',') : '';
  const key = roomId && ids ? `${roomId}:${ids}` : null;
  useEffect(() => {
    if (!open || !key) return;
    const controller = new AbortController();
    const { signal } = controller;
    const wanted = new Set(ids.split(',').map(Number));
    const updates = new Map();
    const off = window.room.onEvent(msg => {
      if (signal.aborted) return;
      const m = msg.data;
      if (msg.type !== 'event' || msg.roomId !== roomId || msg.event !== 'message.updated' || !wanted.has(m?.id)) return;
      updates.set(m.id, m);
      setRemote(last => {
        if (signal.aborted || last?.key !== key || last.denied) return last;
        return { ...last, messages: new Map(last.messages).set(m.id,m) };
      });
    });
    // 화면에 없는 과거 메시지도 같은 채널에서 읽을 수 있는 원문으로 검증합니다.
    setRemote({ key, loading: true, messages: new Map() });
    readQuoteOriginals(window.room.api, roomId, [...wanted], signal).then(messages => {
      if (!signal.aborted) setRemote({ key, messages: new Map([...messages,...updates]) });
    }).catch(e => {
      if (!signal.aborted) setRemote({ key, error: e.message || '원본 메시지를 확인하지 못했어요.',
        denied: ['unauthorized','forbidden','no_room','not_member','session_changed'].includes(e.code), messages: updates });
    });
    const retry = () => setAttempt(n => n + 1);
    const offKeys = window.room.onKeysChanged(retry);
    const offStatus = window.room.onConnStatus(state => { if (state === 'connected') retry(); });
    return () => { controller.abort(); off(); offKeys(); offStatus(); };
  }, [key, ids, roomId, open, attempt]);
  if (!quotes?.length) return null;
  const result = open && key && remote?.key === key ? remote : null;
  const original = getMsg && (id => result?.denied ? null : result?.messages.has(id) ? result.messages.get(id) : getMsg(id));
  const odd = original ? quotes.filter(q => quoteCheck(q, original(q.id)).state === 'diff').length : 0;
  return (
    <div className={`quote-fold${open ? ' open' : ''}`}>
      <div className="quote-fold-head">
        <button type="button" className="quote-fold-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {<Icon.Chevron open={open} size={12} />}
          <Icon.Reply size={13} />
          <span>{label || `선택한 메시지 ${quotes.length}개`}</span>
          {odd > 0 && <span className="quote-item-note diff">원본과 다른 메시지 {odd}개</span>}
        </button>
        {onClear && <IconButton className="quote-x" label="선택한 메시지 모두 빼기" onClick={onClear}><Icon.Close size={12} /></IconButton>}
      </div>
      {open && result?.loading && <p className="hint" role="status">원본 메시지를 확인하고 있어요.</p>}
      {open && result?.error && <p className="hint" role="status">{result.error} <button type="button" className="link-btn" onClick={() => setAttempt(n => n + 1)}>다시 시도</button></p>}
      {open && <QuoteList quotes={quotes} getMsg={original} onJump={onJump} onRemove={onRemove} />}
    </div>
  );
}
