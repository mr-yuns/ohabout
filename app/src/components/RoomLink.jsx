// 이 방의 참고 링크(이 방의 일에 참고할 주소. 여러 개, 종류는 정하지 않음): 새 방·방 설정의 입력칸과, 방 정보 맨 위의 줄(바로 열기·고치기).
// 값은 AI 지침처럼 방 열쇠로 잠가 올립니다(content.mjs). 검사·보여 줄 모양은 lib/roomLink.js, 입력칸의 카드 로직은 lib/linkChips.js.
import React, { useEffect, useId, useRef, useState } from 'react';
import { BusyButton, Confirm, Icon, Tip } from '../ui.jsx';
import { sentenceLines } from '../lib/lines.js';
import { externalLinkProps } from '../lib/externalLink.js';
import { LINKS_MAX, cleanLinks, linkList, linkView } from '../lib/roomLink.js';
import { linksFull, addLinks, chipsOf, chipsValue, draftProblem, editChip, isChipKey, popChip } from '../lib/linkChips.js';
import { useT } from '../lib/i18n.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';

export const linkHint = () => tNow('chat.roomLink.hint');
// 자리 글은 무엇을 넣는지만(https:// 주소). 띄어쓰기·Enter·쉼표로 카드가 된다는 키 안내는 칸의 말풍선(title)에 둬요.
export const linkPlaceholder = () => tNow('chat.roomLink.placeholder');

/**
 * 링크 입력칸(새 방·방 설정·방 정보). 주소를 넣고 띄어쓰기·Enter·쉼표를 누르면 카드가 되고 이어서 다음 주소를 넣습니다.
 * 값(value)은 지금처럼 한 줄에 주소 하나인 글자로 주고받습니다(쓰던 글자는 마지막 줄로 함께 올려, 저장할 때 같이 검사됨).
 * 틀린 주소는 카드로 만들지 않고 칸 아래에 까닭을 보입니다. 카드를 누르면 다시 글자로 풀어 고칩니다.
 */
export function LinkInput({ id, value, onChange, disabled = false, waiting = false, autoFocus = false, onKeyDown }) {
  const { t } = useT();
  const [state, setState] = useState(() => ({ ...chipsOf(value), note: '' }));
  const sent = useRef(value); // 이 칸이 마지막으로 올린(또는 받은) 값
  const input = useRef(null);
  const noteId = useId();
  // 밖에서 값이 바뀌면(방 설정을 연 사이 다른 사람이 고친 값 등) 카드를 다시 만듭니다. 이 칸이 올린 값이 되돌아온 것은 건너뜁니다.
  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    setState({ ...chipsOf(value), note: '' });
  }, [value]);
  const { chips, draft, note } = state;
  const full = chips.length >= LINKS_MAX;
  const put = (next) => {
    const v = chipsValue(next.chips, next.draft);
    setState(next);
    if (v !== sent.current) { sent.current = v; onChange(v); }
  };
  const commit = (text) => { const r = addLinks(chips, text); put({ chips: r.chips, draft: r.rest, note: r.problem }); };
  const focus = () => input.current?.focus();

  function onKey(e) {
    if (e.nativeEvent.isComposing) return; // 한글 조합 중의 키는 건드리지 않습니다
    onKeyDown?.(e); // ⌘Enter 저장·Esc 취소(방 정보의 줄)
    if (e.defaultPrevented) return;
    if (isChipKey(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (!draft.trim()) { if (e.key !== 'Enter') e.preventDefault(); return; } // 빈 칸의 띄어쓰기·쉼표는 넣지 않음
      e.preventDefault();
      commit(draft);
      return;
    }
    // 빈 칸에서 Backspace: 마지막 카드를 글자로 되돌려 고칩니다.
    if (e.key === 'Backspace' && !draft && chips.length) { e.preventDefault(); put({ ...popChip(chips), note: '' }); }
  }
  function onPaste(e) {
    const text = e.clipboardData?.getData('text') || '';
    if (full || !/\s/.test(text.trim())) return; // 주소 하나는 글자로 붙여 이어서 고칠 수 있게 둡니다
    e.preventDefault(); // 여러 주소(공백·줄바꿈 구분)는 각각 카드로
    const el = e.currentTarget;
    commit(`${draft.slice(0, el.selectionStart ?? draft.length)} ${text} ${draft.slice(el.selectionEnd ?? draft.length)}`);
  }
  function onText(e) {
    const text = e.target.value;
    if (/\s/.test(text)) return commit(text); // 끌어다 놓기 등으로 공백이 든 글자가 들어오면 바로 나눕니다
    return put({ chips, draft: text, note: note ? draftProblem(text) : '' });
  }
  const edit = (i) => {
    const r = editChip(chips, i, draft);
    if (r.problem) setState({ chips, draft, note: r.problem }); else put({ chips: r.chips, draft: r.draft, note: '' });
    focus();
  };
  const remove = (i) => { put({ chips: chips.filter((_, k) => k !== i), draft, note }); focus(); };
  const problem = note || '';
  return (
    <>
      <div className={`link-chips${disabled ? ' disabled' : ''}${problem ? ' invalid' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget && !disabled) { e.preventDefault(); focus(); } }}>
        {chips.length > 0 && (
          <span className="link-chip-list" role="list" aria-label={t('chat.roomLink.added')}>
            {chips.map((url, i) => {
              const view = linkView(url);
              const name = [view.label, view.title].filter(Boolean).join(' ');
              return (
                <span key={url} className="link-chip" role="listitem" title={url}>
                  {disabled
                    ? <span className="link-chip-main">{view.label && <span className="link-chip-kind">{view.label}</span>}<span className="link-chip-title">{view.title}</span></span>
                    : <button type="button" className="link-chip-main" aria-label={t('chat.roomLink.editOf', { name })} onClick={() => edit(i)}>{view.label && <span className="link-chip-kind">{view.label}</span>}<span className="link-chip-title">{view.title}</span></button>}
                  {!disabled && <button type="button" className="link-chip-x" aria-label={t('chat.attachUi.removeOf', { name })} onClick={() => remove(i)}><Icon.Close size={12} /></button>}
                </span>
              );
            })}
          </span>
        )}
        <input ref={input} id={id} className="link-chip-input mono" value={draft} placeholder={chips.length ? '' : waiting ? t('common.loading') : linkPlaceholder()} title={t('chat.roomLink.keysTip')} disabled={disabled} readOnly={full} autoFocus={autoFocus} spellCheck={false} autoComplete="off"
          aria-invalid={!!problem} aria-describedby={problem || full ? noteId : undefined}
          onChange={onText} onKeyDown={onKey} onPaste={onPaste}
          onBlur={(event) => {
            // 버튼을 누르는 중 주소를 카드로 바꾸면 버튼이 움직여 클릭을 놓친다. 저장값에는 입력 중인 주소도 들어 있다.
            if (draft.trim() && !event.relatedTarget?.closest?.('button')) commit(draft);
          }} />
      </div>
      {problem
        ? <span id={noteId} className="hint warn" role="alert">{sentenceLines(problem)}</span>
        : full && !disabled && <span id={noteId} className="hint" role="status">{linksFull()}</span>}
    </>
  );
}

// 링크 하나의 줄: 누르면 바로 열리는 링크(기존 외부 링크 여는 방식)
// http·https 가 아닌 출처(도구로 이어 읽은 문서의 'tool:…' 표시)는 열 수 없으므로 링크 모양 없이 글로만 보입니다.
export function RoomReferenceLink({ url }) {
  if (!/^https?:\/\//i.test(String(url || ''))) {
    const text = String(url || '').replace(/^tool:/, '');
    return <span className="room-link-plain" title={text}><span className="room-link-title">{text}</span></span>;
  }
  const view = linkView(url);
  return (
    <a className="room-link-a" {...externalLinkProps(url, (u) => window.room.openExternal(u))} title={url}>
      {view.label && <span className="room-link-kind">{view.label}</span>}
      <span className="room-link-title">{view.title}</span>
      <Icon.Out size={12} />
    </a>
  );
}

// 방 정보 맨 위의 줄: 링크마다 한 줄씩, 고칠 수 있으면 연필 단추로 그 자리에서 고칩니다(카드 입력칸, ⌘Enter 로 저장).
export function LinkLine({ room, canEdit }) {
  const { t } = useT();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false); // 링크를 삭제할지 묻는 중
  const [error, setError] = useState('');
  // 저장·취소로 편집이 끝나면 포커스를 연필 단추로 돌려줍니다(편집 칸이 사라져 포커스를 잃지 않게).
  const editBtn = useRef(null);
  const refocus = useRef(0); // 이 시각까지 편집을 끝낸 뒤의 포커스를 맞춥니다
  const panel = useRef(null); // 링크를 모두 지워 이 줄이 사라지면 포커스를 둘 곳(채널 정보 칸의 제목)
  // 저장 응답과 채널 변경 알림의 순서는 정해져 있지 않아, 끝낸 뒤 잠깐(3초) 동안 링크가 바뀌어도 한 번 더 맞춥니다.
  useEffect(() => {
    if (editing || Date.now() > refocus.current) return;
    const now = document.activeElement;
    if (now && now !== document.body && now !== editBtn.current) { refocus.current = 0; return; } // 그사이 다른 곳으로 옮겼으면 그대로 두고 그만 맞춤
    if (editBtn.current?.isConnected) {
      editBtn.current.focus();
      if (!clearing.current) refocus.current = 0; // 링크가 남는 저장·취소는 여기서 끝. 모두 지운 저장만 줄이 사라질 때까지 기다립니다.
      return;
    }
    refocus.current = 0;
    const title = panel.current?.isConnected && panel.current.querySelector('.panel-title h2');
    // 옆 칸 위에 탭이 있으면 제목은 숨겨져 있어요(탭이 제목을 대신함): 그때는 고른 탭으로
    const tab = title && !title.getClientRects().length && title.closest('.pane')?.querySelector('.compact-pane-switch [aria-selected="true"]');
    if (tab) tab.focus();
    else if (title) { title.tabIndex = -1; title.addEventListener('blur', () => title.removeAttribute('tabindex'), { once: true }); title.focus(); }
  }, [editing, room.link, room.linkLocked]); // 잠긴 링크를 비울 때는 link 가 '' 그대로이고 linkLocked 만 바뀝니다
  const clearing = useRef(false); // 링크를 모두 지워 저장함(알림이 오면 이 줄이 사라짐)
  const finish = (cleared = false) => {
    clearing.current = cleared === true; // 취소 단추는 이벤트를 넘기므로 참인 값만 봅니다
    // 그사이 다른 곳으로 옮기면 건드리지 않습니다.
    refocus.current = Date.now() + (clearing.current ? 60000 : 3000); // 지운 저장은 알림이 늦어도(재연결 등) 1분까지 기다립니다
    panel.current = document.activeElement?.closest?.('.info-panel') || panel.current;
    setEditing(false);
  };
  if (room.link === undefined) return null; // 링크를 모르는 예전 방 서버
  if (room.linkLocked === 'waiting') return null; // 곧 저절로 채워져요
  if (!room.link && !room.linkLocked && !editing) return null;
  // 열쇠 없음·손상('failed')이면 빈 칸에서 새로 넣거나 지웁니다(AI 지침과 같음). 열쇠를 기다리는 중('waiting')이면 고치지 않습니다.
  const begin = () => { setText(room.linkLocked ? '' : room.link || ''); setError(''); setEditing(true); };
  async function save(next = text) {
    const { value, problem } = cleanLinks(next, t);
    if (problem || busy) { setError(problem); return; }
    setBusy(true);
    setError('');
    try {
      await window.room.api('PATCH', `/api/rooms/${room.id}`, { link: value });
      finish(!value);
    } catch (e) { setError(e.message || t('chat.roomLink.saveFail')); } finally { setBusy(false); }
  }
  if (editing) {
    return (
      <div className="room-link edit">
        <LinkInput id="info-link" value={text} onChange={setText} autoFocus
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(); }
          }} />
        <div className="room-link-foot">
          {/* ⌘Enter 안내는 보이는 글 대신 [저장] 말풍선에 둬요. */}
          {(room.link || room.linkLocked) && <button type="button" className="btn text danger-text sm" disabled={busy} onClick={(e) => { panel.current = e.currentTarget.closest('.info-panel'); setRemoving(true); }}>{t('common.delete')}</button>}
          <button type="button" className="btn text sm" onClick={finish}>{t('common.cancel')}</button>
          <Tip text={t('chat.roomLink.saveHint')}>{(id) => <BusyButton className="btn primary sm" aria-describedby={id} busy={busy} busyText={t('chat.roomLink.saving')} disabled={!!cleanLinks(text, t).problem} onClick={() => save()}>{t('chat.roomLink.save')}</BusyButton>}</Tip>
        </div>
        {error && <span className="hint warn" role="alert">{sentenceLines(error)}</span>}
        {removing && <Confirm title={t('chat.roomLink.deleteAsk')} confirmLabel={t('common.delete')} danger onClose={() => setRemoving(false)} onConfirm={async () => { await save(''); setRemoving(false); }} />}
      </div>
    );
  }
  if (room.linkLocked) {
    return (
      <div className="room-link">
        <Icon.Link size={14} />
        <span className="room-link-locked">{t('chat.roomLink.locked')}</span>
        {canEdit && !room.archived && <button ref={editBtn} type="button" className="room-link-edit" aria-label={t('chat.roomLink.addNew')} title={t('chat.roomLink.addNew')} onClick={begin}><Icon.Edit size={14} /></button>}
      </div>
    );
  }
  const links = linkList(room.link);
  return (
    <div className="room-link">
      <Icon.Link size={14} />
      <div className="room-link-list">{links.map((url) => <RoomReferenceLink key={url} url={url} />)}</div>
      {canEdit && !room.archived && <button ref={editBtn} type="button" className="room-link-edit" aria-label={t('chat.roomLink.edit')} title={t('chat.roomLink.edit')} onClick={begin}><Icon.Edit size={14} /></button>}
    </div>
  );
}
