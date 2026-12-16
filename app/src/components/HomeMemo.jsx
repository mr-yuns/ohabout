// 내 메모(홈 대시보드 맨 위, 2026-12-03 사용자 결정): 메신저에 "나에게 쓰기"가 없어 그 대신 쓰는 나만 보는 글 메모.
// 맨 위 입력칸은 늘 쓸 수 있게 열려 있고 Enter 로 저장, Shift+Enter 로 줄바꿈(한글 조합 중 Enter 는 조합만 끝냄). 키 안내는 저장 단추 말풍선에만 있어요.
// 아래는 고정한 것 먼저·새것부터 20개까지 카드에 그대로 보이고(카드 안 스크롤 없음, 페이지가 스크롤), 카드 아래 [모두 보기 n]으로 나머지를 그 자리에서 펼쳐요.
// 줄마다 고정·고치기(그 자리에서, Enter 저장·Esc 취소)·지우기(확인 창). 글의 http·https 주소는 누르면 브라우저로 열려요.
// 글은 메인 프로세스가 내 열쇠로 잠가 서버에 두고(core/memos.mjs, window.room.memo*) Mac·폰이 함께 써요.
// 다른 기기에서 바꾸면 서버 이벤트 memo.changed 로 다시 읽어요(주기적으로 읽지 않음). 워크스페이스와 상관없이 늘 같은 메모예요.
import React, { useEffect, useRef, useState } from 'react';
import { Confirm, Icon, IconButton, LoadingText, Tip } from '../ui.jsx';
import { BoardSection, HOME_REFRESH_EVENT } from './HomeBoard.jsx';
import { memoWhen } from '../lib/homeBoard.js';
import { externalLinkProps, linkParts } from '../lib/externalLink.js';
import MemoConflict, { DeletedMemoDraft } from './MemoConflict.jsx';
import { memoRows } from '../lib/memoRows.js';
import { useMemoList } from '../lib/useMemoList.js';
import { useScreenFail } from '../lib/appNotice.js';
import { MEMO_MAX } from '../../core/memos.mjs';
import { useT } from '../lib/i18n.jsx';

export const MEMO_SHOWN = 20; // 카드에 먼저 보이는 수(넘으면 [모두 보기])

// 홈을 당겨 새로고침하면(HOME_REFRESH_EVENT, U-013) 메모도 함께 다시 읽어요.
function subscribe(room, onEvent, later) {
  window.addEventListener('focus', later);
  window.addEventListener(HOME_REFRESH_EVENT, later);
  const off = room.onEvent?.(onEvent);
  return () => { window.removeEventListener('focus', later); window.removeEventListener(HOME_REFRESH_EVENT, later); off?.(); };
}

function useMemos(onToast) {
  const memos = useMemoList(window.room, subscribe);
  const run = async (fn) => {
    try {
      const result = await fn();
      memos.reload();
      return result;
    } catch (e) {
      if (memos.active()) {
        if (e.code === 'stale' || e.code === 'no_memo') memos.reload();
        else onToast(e.message, null, 'error');
      }
      throw e;
    }
  };
  return { ...memos, run };
}

/** 글을 줄바꿈·링크를 살려 그려요 */
function MemoText({ text }) {
  return <>{linkParts(text).map((p, i) => (p.href ? <a key={i} className="memo-link" {...externalLinkProps(p.href, (u) => window.room.openExternal(u))}>{p.text}</a> : <React.Fragment key={i}>{p.text}</React.Fragment>))}</>;
}

/** 쓰기 칸(새 메모·고치기 같이 씀): Enter 저장, Shift+Enter 줄바꿈, Esc(고치기만) 취소. 글에 맞춰 늘어나요(8줄까지). */
function MemoInput({ value, onChange, onSave, onCancel = null, placeholder, label, autoFocus = false, busy = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 8 * 20 + 16)}px`;
  }, [value]);
  useEffect(() => { if (autoFocus) { ref.current?.focus(); const n = ref.current?.value.length || 0; ref.current?.setSelectionRange(n, n); } }, [autoFocus]);
  return (
    // 저장하는 동안은 읽기만(readOnly·aria-busy): disabled 로 두면 포커스가 빠져 저장 뒤 이어 쓰거나 Esc 를 누를 수 없어요
    <textarea ref={ref} className="memo-input" rows={1} value={value} placeholder={placeholder} aria-label={label} maxLength={MEMO_MAX} readOnly={busy} aria-busy={busy || undefined}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) { e.preventDefault(); if (!busy) onSave(); }
        else if (e.key === 'Escape' && onCancel) { e.preventDefault(); e.stopPropagation(); onCancel(); }
      }} />
  );
}

function MemoRow({ m, base, setBase, removed, now, onPin, onEdit, onRemove, onReload }) {
  const { t } = useT();
  const [stale, setStale] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const long = m.text.length > 280 || m.text.split('\n').length > 4;
  const save = async () => {
    if (busy || stale || removed || !draft.trim()) return;
    if (draft === base.text) { setBase(null); return; }
    setBusy(true);
    try { await onEdit(base, draft); setBase(null); } catch (e) { if (e.code === 'stale') setStale(true); } finally { setBusy(false); }
  };
  return (
    <div className={`memo-row${m.pinned ? ' pinned' : ''}${base ? ' editing' : ''}`} data-memo={m.id}>
      {base ? (
        <div className="memo-edit">
          <MemoInput value={draft} onChange={setDraft} onSave={save} onCancel={() => setBase(null)} label={t('home.memo.edit')} autoFocus busy={busy} />
          {removed && <DeletedMemoDraft text={draft} />}
          {!removed && stale && <MemoConflict base={base} latest={m} onReload={onReload} onRebase={(next) => { setBase(next); setStale(false); }} />}
          {/* 키 안내(Enter 저장·Shift+Enter 줄바꿈·Esc 취소)는 보이는 글 대신 [저장] 말풍선에 둬요 */}
          <div className="memo-edit-foot">
            <button type="button" className="btn sm text" disabled={busy} onClick={() => setBase(null)}>{t('common.cancel')}</button>
            {!removed && <Tip text={t('home.memo.hint')}>{(id) => <button type="button" className="btn sm primary" aria-describedby={id} disabled={busy || stale || !draft.trim()} onClick={save}>{t('common.save')}</button>}</Tip>}
          </div>
        </div>
      ) : (
        <>
          <div className="memo-body">
            <div className={`memo-text${long && !open ? ' clamp' : ''}`}>{m.locked ? <span className="memo-locked">{t('home.memo.locked')}</span> : <MemoText text={m.text} />}</div>
            <div className="memo-meta">
              {m.pinned && <span className="memo-pin-mark"><Icon.Pin size={11} />{t('home.memo.pinned')}</span>}
              <span>{memoWhen(m.updatedAt || m.createdAt, now)}</span>
              {long && <button type="button" className="link-btn memo-more" onClick={() => setOpen(!open)}>{open ? t('home.board.collapse') : t('home.memo.expand')}</button>}
            </div>
          </div>
          <div className="memo-acts">
            <IconButton label={m.pinned ? t('home.memo.unpin') : t('home.memo.pin')} active={m.pinned} onClick={() => onPin(m)}><Icon.Pin size={14} /></IconButton>
            <IconButton label={t('common.edit')} disabled={m.locked} onClick={() => { setDraft(m.text); setBase(m); setStale(false); }}><Icon.Edit size={14} /></IconButton>
            <IconButton label={t('home.memo.remove')} onClick={() => onRemove(m)}><Icon.Trash size={14} /></IconButton>
          </div>
        </>
      )}
    </div>
  );
}

export default function HomeMemo({ onToast, switchingAccount = false, offline = false }) {
  const { t } = useT();
  const memos = useMemos(onToast);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState(() => new Map());
  const [ask, setAsk] = useState(null); // 지울 메모
  const [, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 60e3); return () => clearInterval(t); }, []);
  const now = Date.now(); // 그릴 때마다 지금 시각으로("3시간 전"이 시계에 맞게)
  const list = memos.list || [];
  const shown = memoRows(list, editing, all ? Infinity : MEMO_SHOWN);
  useScreenFail(memos.error && !shown.length ? memos.error : '', memos.reload); // 메모를 못 받으면 앱 맨 위 안내 띠에 까닭 + ↻
  const setBase = (id, base) => setEditing((current) => {
    const next = new Map(current);
    if (base) next.set(id, base);
    else next.delete(id);
    return next;
  });
  const add = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    try { await memos.run(() => window.room.memoAdd(text)); setText(''); } catch { /* 쓰던 글은 남김 */ } finally { setSaving(false); }
  };
  return (
    <BoardSection id="memo" title={t('home.memo.title')} count={list.length}
      foot={list.length > MEMO_SHOWN && !switchingAccount ? <div className="memo-foot"><button type="button" className="link-btn" onClick={() => setAll(!all)}>{all ? t('home.board.collapse') : t('home.memo.viewAll', { n: list.length })}</button></div> : null}>
      <div className="board-card memo-card" inert={switchingAccount} style={switchingAccount ? { display: 'none' } : undefined}>
        {/* 쓰기 칸: 카드 너비를 다 쓰는 입력칸(양식 입력칸과 같은 테두리·초점 고리) + 오른쪽 아래 둥근 저장 단추(채널 입력칸의 보내기와 같은 모양).
            키 안내는 칸 안 글 대신 저장 단추 말풍선에 둬요. 글이 없으면 단추는 흐리게 남아 자리가 흔들리지 않아요. */}
        <div className="memo-new">
          <div className={`memo-field${saving ? ' busy' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); e.currentTarget.querySelector('textarea')?.focus(); } }}>
            <MemoInput value={text} onChange={setText} onSave={add} placeholder={t('home.memo.placeholder')} label={t('home.memo.new')} busy={saving} />
            <Tip text={offline ? t('misc.conn.needed') : t('home.memo.saveTip')} className="memo-save-tip">
              {(id) => <button type="button" className={`send memo-save${text.trim() && !offline ? ' ready' : ''}`} aria-label={t('common.save')} aria-describedby={id}
                disabled={!text.trim() || saving} aria-disabled={offline || undefined} aria-busy={saving || undefined} onClick={offline ? undefined : add}>
                {saving ? <i className="spin sm" aria-hidden="true" /> : <Icon.Up size={16} />}
              </button>}
            </Tip>
          </div>
        </div>
        {memos.list === null ? <div className="memo-empty" role="status"><LoadingText /></div>
          : memos.error && !shown.length ? <div className="memo-empty">{t('misc.notice.notLoaded')}</div>
            : !shown.length ? <div className="memo-empty">{t('home.memo.empty')}</div>
              : (
                <div className={`memo-list${all ? ' all' : ''}`}>
                  {shown.map((m) => (
                    <MemoRow key={m.id} m={m} now={now} base={editing.get(m.id)} setBase={(base) => setBase(m.id, base)} removed={m.removed}
                      onPin={(x) => memos.run(() => window.room.memoPin(x.id, !x.pinned)).catch(() => {})}
                      onEdit={(x, body) => memos.run(() => window.room.memoEdit(x.id, x.rev, body))}
                      onRemove={setAsk} onReload={memos.reload} />
                  ))}
                </div>
              )}
      </div>
      {!switchingAccount && ask && <Confirm title={t('home.memo.askRemove')} confirmLabel={t('home.memo.remove')} danger onClose={() => setAsk(null)}
        onConfirm={async () => { const m = ask; setAsk(null); await memos.run(() => window.room.memoRemove(m.id)).then(() => { if (memos.active()) onToast(t('home.memo.removed')); }, () => {}); }} />}
    </BoardSection>
  );
}
