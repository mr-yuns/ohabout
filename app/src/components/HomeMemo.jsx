// 내 메모(홈 대시보드 맨 위, 2026-12-03 사용자 결정): 메신저에 "나에게 쓰기"가 없어 그 대신 쓰는 나만 보는 글 메모.
// 맨 위 입력칸은 늘 쓸 수 있게 열려 있고 Enter 로 저장, Shift+Enter 로 줄바꿈(한글 조합 중 Enter 는 조합만 끝냄). 키 안내는 저장 단추 말풍선에만 있어요.
// 아래는 고정한 것과 최근 3개만 보이고(카드 안 스크롤 없음), 다른 카드처럼 머리의 [모두 보기]로 나머지를 그 자리에서 펼쳐요(DM-45).
// 줄마다 고정·고치기(그 자리에서, Enter 저장·Esc 취소)·지우기(확인 창). 글의 http·https 주소는 누르면 브라우저로 열려요.
// 글은 메인 프로세스가 내 열쇠로 잠가 서버에 두고(core/memos.mjs, window.room.memo*) Mac·폰이 함께 써요.
// 다른 기기에서 바꾸면 서버 이벤트 memo.changed 로 다시 읽어요(주기적으로 읽지 않음). 워크스페이스와 상관없이 늘 같은 메모예요.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Confirm, FailRow, Icon, IconButton, LoadingText, Tip } from '../ui.jsx';
import { BoardSection, HOME_REFRESH_EVENT } from './HomeBoard.jsx';
import { shortWhen } from '../lib/format.js';
import { externalLinkProps, linkParts } from '../lib/externalLink.js';
import MemoConflict, { DeletedMemoDraft } from './MemoConflict.jsx';
import { memoRows, splitLocked } from '../lib/memoRows.js';
import { dropSavedMemo, keepMemoEdit, keepNewMemo, readMemoDrafts } from '../lib/memoDraft.js';
import { useMemoList } from '../lib/useMemoList.js';
import { MEMO_MAX } from '../../core/memos.mjs';
import { useT } from '../lib/i18n.jsx';

export const MEMO_RECENT = 3; // 카드에 먼저 보이는 최근 메모 수(고정한 것 다음)
export const MEMO_SHOWN = 6; // 고정한 것까지 합쳐 먼저 보이는 수의 끝(넘으면 [모두 보기])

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
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 8 * 20 + 16) + el.offsetHeight - el.clientHeight}px`; // scrollHeight 는 테두리를 빼고 재요
  };
  useLayoutEffect(fit, [value]);
  // 창이나 칸의 너비가 바뀌면 줄 수가 달라져요: 다시 재지 않으면 좁은 창에서 적던 글 끝이 칸 안에 숨었어요
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    let width = el.offsetWidth;
    const observer = new ResizeObserver(() => { if (el.offsetWidth !== width) { width = el.offsetWidth; fit(); } });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { if (autoFocus) { ref.current?.focus(); const n = ref.current?.value.length || 0; ref.current?.setSelectionRange(n, n); if (ref.current) ref.current.scrollTop = ref.current.scrollHeight; } }, [autoFocus]); // 긴 글이면 커서가 있는 끝줄이 보이게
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

function MemoRow({ m, base, setBase, kept = '', onDraft, removed, now, onPin, onEdit, onRemove, onReload }) {
  const { t } = useT();
  const [stale, setStale] = useState(false);
  const opened = useRef(false); // 이번에 [고치기]를 눌러 연 것(되살린 글은 홈을 열 때 포커스를 가져가지 않아요)
  const [draft, setDraft] = useState(kept); // kept: 고치다 홈을 떠났던 글
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const long = m.text.length > 140 || m.text.split('\n').length > 2;
  // from: 내가 보고 고친 글. 다른 기기에서 먼저 고쳤으면(stale) 그 글을 보여 주고, [내 글로 저장]은 그 글을 from 으로 다시 저장해요(DM-54).
  const save = async (from = base) => {
    if (busy || removed || !draft.trim()) return;
    if (draft === from.text) { setBase(null); return; }
    setBusy(true);
    try { await onEdit(from, draft); setBase(null); } catch (e) { if (e.code === 'stale') { setBase(from); onDraft(from, draft); setStale(true); } } finally { setBusy(false); }
  };
  return (
    <div className={`memo-row${m.pinned ? ' pinned' : ''}${base ? ' editing' : ''}`} data-memo={m.id}>
      {base ? (
        <div className="memo-edit">
          <MemoInput value={draft} onChange={(v) => { setDraft(v); onDraft(base, v); }} onSave={() => { if (!stale) save(); }} onCancel={() => setBase(null)} label={t('home.memo.edit')} autoFocus={opened.current} busy={busy} />
          {removed && <DeletedMemoDraft text={draft} onClose={() => setBase(null)} />}
          {!removed && stale && <MemoConflict base={base} latest={m} busy={busy} onCancel={() => setBase(null)} onReload={onReload} onMine={save} onOther={() => setBase(null)} />}
          {/* 키 안내(Enter 저장·Shift+Enter 줄바꿈·Esc 취소)는 보이는 글 대신 [저장] 말풍선에 둬요 */}
          {!removed && !stale && (
            <div className="memo-edit-foot">
              <button type="button" className="btn sm text" disabled={busy} onClick={() => setBase(null)}>{t('common.cancel')}</button>
              <Tip text={t('home.memo.hint')}>{(id) => <button type="button" className="btn sm primary" aria-describedby={id} disabled={busy || !draft.trim()} onClick={() => save()}>{t('common.save')}</button>}</Tip>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="memo-body">
            <div className={`memo-text${long && !open ? ' clamp' : ''}`}>{m.locked ? <span className="memo-locked">{t('home.memo.lockedOne')}</span> : <MemoText text={m.text} />}</div>
            {long && <button type="button" className="link-btn memo-more" onClick={() => setOpen(!open)}>{open ? t('home.board.collapse') : t('home.memo.expand')}</button>}
          </div>
          <span className="memo-when">{m.pinned && <span className="memo-pin-mark" title={t('home.memo.pinned')}><Icon.Pin size={12} /><span className="sr-only">{t('home.memo.pinned')}</span></span>}{shortWhen(m.updatedAt || m.createdAt, now)}</span>
          <div className="memo-acts">
            <IconButton label={m.pinned ? t('home.memo.unpin') : t('home.memo.pin')} active={m.pinned} onClick={() => onPin(m)}><Icon.Pin size={14} /></IconButton>
            {!m.locked && <IconButton label={t('common.edit')} onClick={() => { opened.current = true; setDraft(m.text); setBase(m); setStale(false); }}><Icon.Edit size={14} /></IconButton>}
            <IconButton label={t('home.memo.remove')} onClick={() => onRemove(m)}><Icon.Trash size={14} /></IconButton>
          </div>
        </>
      )}
    </div>
  );
}

// quiet: 홈의 다른 카드(안 읽은 메시지)가 이미 '불러오지 못했어요'를 알리는 중. 한 화면에 알리는 곳을 하나로 두고, 그 카드가 풀리면 메모도 스스로 다시 읽어요.
// draftBase: 쓰던 글을 남길 자리(lib/memoDraft.js memoDraftBase). 없으면 이번 화면에서만 기억해요.
export default function HomeMemo({ onToast, switchingAccount = false, offline = false, quiet = false, draftBase = '' }) {
  const { t } = useT();
  const memos = useMemos(onToast);
  const [kept] = useState(() => readMemoDrafts(localStorage, draftBase));
  const [text, setNew] = useState(kept.text);
  const setText = (v) => { setNew(v); keepNewMemo(localStorage, draftBase, v); };
  const [saving, setSaving] = useState(false);
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState(() => new Map([...kept.edits].map(([id, x]) => [id, x.base])));
  const [ask, setAsk] = useState(null); // 지울 메모
  const [, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 60e3); return () => clearInterval(t); }, []);
  const now = Date.now(); // 그릴 때마다 지금 시각으로("3시간 전"이 시계에 맞게)
  const { open: list, locked } = splitLocked(memos.list || [], editing); // 열 수 없는 메모는 끝에 한 줄로 모으고, 누르면 펼쳐요
  const [showLocked, setShowLocked] = useState(false);
  const first = Math.min(MEMO_SHOWN, list.filter((m) => m.pinned).length + MEMO_RECENT); // 고정한 것 모두와 최근 3개
  const shown = memoRows(list, memos.error && !list.length ? new Map() : editing, all ? Infinity : first); // 목록을 받지 못했으면 고치던 메모가 지워진 것처럼 보이지 않게
  const failed = !!memos.error && !shown.length && !locked.length;
  const hushed = useRef(false);
  useEffect(() => {
    if (quiet) hushed.current = failed;
    else if (hushed.current) { hushed.current = false; void memos.reload(); }
  }, [quiet, failed]); // eslint-disable-line react-hooks/exhaustive-deps
  const setBase = (id, base) => {
    if (!base) keepMemoEdit(localStorage, draftBase, id, null);
    setEditing((current) => {
      const next = new Map(current);
      if (base) next.set(id, base);
      else next.delete(id);
      return next;
    });
  };
  const add = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    try { await memos.run(() => window.room.memoAdd(text)); setNew(''); dropSavedMemo(localStorage, draftBase, text); } catch { /* 쓰던 글은 남김 */ } finally { setSaving(false); }
  };
  const row = (m) => (
    <MemoRow key={m.id} m={m} now={now} base={editing.get(m.id)} setBase={(base) => setBase(m.id, base)} removed={m.removed}
      kept={kept.edits.get(m.id)?.text} onDraft={(base, v) => keepMemoEdit(localStorage, draftBase, m.id, base, v)}
      onPin={(x) => memos.run(() => window.room.memoPin(x.id, !x.pinned)).catch(() => {})}
      onEdit={(x, body) => memos.run(() => window.room.memoEdit(x.id, x.rev, body))}
      onRemove={setAsk} onReload={memos.reload} />
  );
  return (
    <BoardSection id="memo" title={t('home.memo.title')} count={list.length + locked.length}
      link={list.length > first && !switchingAccount ? (all ? t('home.board.collapse') : t('home.board.viewAll')) : ''} linkFolds={all} onLink={() => setAll(!all)}>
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
          : failed ? (quiet ? null : <div className="memo-fail"><FailRow onRetry={memos.reload} /></div>)
            : !shown.length && !locked.length ? <div className="memo-empty">{t('home.memo.empty')}</div>
              : (
                <div className={`memo-list${all ? ' all' : ''}`}>
                  {shown.map((m) => row(m))}
                  {locked.length > 0 && <button type="button" className="memo-lockline" aria-expanded={showLocked} onClick={() => setShowLocked(!showLocked)}><Icon.Lock size={14} /><span>{t('home.memo.locked', { n: locked.length })}</span><Icon.Chevron size={12} open={showLocked} /></button>}
                  {showLocked && locked.map((m) => row(m))}
                </div>
              )}
      </div>
      {!switchingAccount && ask && <Confirm title={t('home.memo.askRemove')} confirmLabel={t('home.memo.remove')} danger onClose={() => setAsk(null)}
        onConfirm={async () => { const m = ask; setAsk(null); await memos.run(() => window.room.memoRemove(m.id)).catch(() => {}); }} />}
    </BoardSection>
  );
}
