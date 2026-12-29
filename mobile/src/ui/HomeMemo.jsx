// "내 메모" 화면(D3: 홈 맨 아래 "내 메모 ›" 줄로 열어요. Mac 홈 대시보드의 내 메모와 같은 메모): 메신저에 "나에게 쓰기"가 없어 그 대신 쓰는 나만 보는 글 메모.
// 쓰기 칸(채널 입력칸 모양, 칸 안 오른쪽 둥근 [저장]. 폰 자판의 줄바꿈 키는 줄을 바꾸고 저장은 단추로), 아래 고정한 것 먼저·새것부터 모두.
// 줄을 누르면 바로 고치고(정하실 것 31), 길게 누르면 시트: 고정·고정 풀기 · 링크 열기 · 복사 · 고치기 · 지우기(한 번 더 묻기). 글의 http·https 주소를 누르면 브라우저로 열려요.
// 글은 이 폰 열쇠로 잠가 서버에 두고(bridge/session.js memo*, core/memos.mjs) Mac 과 함께 써요. 다른 기기에서 바뀌면 memo.changed 로 다시 읽어요.
import React, { useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { AutoTextarea, Busy, ConfirmSheet, FailRow, Header, Icon, Sheet, SheetAction, SheetFooter, Spinner, errorText, haptic, useLongPress } from './parts.jsx';
import { copyText } from '@app/lib/copy.js';
import { shortWhen } from '@app/lib/format.js';
import { splitLocked } from '@app/lib/memoRows.js';
import { linkParts } from '@app/lib/externalLink.js';
import MemoConflict, { DeletedMemoDraft } from '@app/components/MemoConflict.jsx';
import { useMemoList } from '@app/lib/useMemoList.js';
import { MEMO_MAX } from '@core/memos.mjs';
import { memoDraft } from './memoDraft.js';

// 목록 줄은 통째로 단추라 그 안에 링크(<a>)를 두지 않아요(단추 안 링크는 읽기 순서가 엉킴). 누른 자리가 링크면 줄이 대신 열고(data-href), 화면 읽기에는 시트의 [링크 열기]가 있어요.
function MemoText({ text }) {
  return <>{linkParts(text).map((p, i) => (p.href
    ? <span key={i} className="memo-link" data-href={p.href}>{p.text}</span>
    : <React.Fragment key={i}>{p.text}</React.Fragment>))}</>;
}
const memoLinks = (text) => [...new Set(linkParts(text).filter((p) => p.href).map((p) => p.href))].slice(0, 5);
const linkLabel = (href) => { try { const u = new URL(href); return `${u.host}${u.pathname === '/' ? '' : u.pathname}`; } catch { return href; } };

// 메모 한 줄: 누르면 고치기(잠긴 메모는 고칠 수 없어 시트), 길게 누르면 시트
function MemoRow({ m, onEdit, onMenu }) {
  const { t } = useT();
  const press = useLongPress(() => onMenu(m), { onTap: (e) => {
    haptic('tap');
    const href = e.target.closest?.('.memo-link')?.dataset.href;
    if (href) window.room.openExternal?.(href);
    else if (m.locked) onMenu(m);
    else onEdit(m);
  } });
  return (
    <li>
      <button type="button" className={`memo-row${m.pinned ? ' pinned' : ''}`} {...press}>
        <span className="memo-text">{m.locked ? t('home.memo.lockedOne') : <MemoText text={m.text} />}</span>
        <small className="memo-meta">{m.pinned ? <><Icon.Pin size={12} /> {t('home.memo.pinned')} · </> : null}{shortWhen(m.updatedAt || m.createdAt)}</small>
      </button>
      <button type="button" className="sr-only" onClick={() => onMenu(m)}>{t('mobile.rows.more', { title: t('mobile.memo.title') })}</button>
    </li>
  );
}

function subscribe(room, onEvent, later) {
  room.on?.('event', onEvent);
  room.on?.('foreground', later);
  return () => { room.off?.('event', onEvent); room.off?.('foreground', later); };
}

function MemoList({ room, toast }) {
  const { t } = useT();
  const { list, error, reload, active } = useMemoList(room, subscribe);
  const [text, setText] = useState(() => memoDraft(room).text); // 쓰던 글은 화면을 떠나도 남아요
  const write = (v) => { setText(v); memoDraft(room).set(v); };
  const [sheet, setSheet] = useState(null); // 고른 메모
  const [edit, setEdit] = useState(null); // { m, text }
  const [ask, setAsk] = useState(null); // 지울 메모
  const run = async (fn) => {
    try {
      const result = await fn();
      if (active()) haptic('ok');
      return result;
    } catch (e) {
      if (active() && e?.code !== 'stale' && e?.code !== 'no_memo') toast?.(errorText(e), 'bad');
      throw e;
    } finally { reload(); }
  };
  // 다른 기기에서 먼저 고쳤으면(stale) 그 글을 보여 주고, [내 글로 저장]은 그 글(m) 위에 다시 저장해요(DM-54).
  const saveEdit = async ({ m, text: submitted } = edit) => {
    setEdit((current) => current && { ...current, m, stale: false });
    try {
      const saved = await run(() => room.memoEdit(m, submitted));
      setEdit((current) => {
        if (current?.m !== m) return current;
        if (current.text === submitted) return null;
        return { ...current, m: saved };
      });
    } catch (e) {
      if (e.code === 'stale') setEdit((current) => current?.m === m ? { ...current, stale: true } : current);
    }
  };
  const startEdit = (m) => setEdit({ m: { ...m }, text: m.text });
  const memos = list || [];
  const { open, locked } = splitLocked(memos); // 열 수 없는 메모는 끝에 한 줄로(Mac 과 같음)
  const [showLocked, setShowLocked] = useState(false);
  const latest = edit && memos.find((m) => m.id === edit.m.id);
  return (
    <section className="task-group home-group">
      <div className="home-card">
        {/* 쓰기 칸은 채널 입력칸과 같은 모양(알약 칸 · 한 줄에서 늘어남 · 칸 안 오른쪽 둥근 단추). 단추는 [저장](✓): 글이 있으면 색이 들고 없으면 흐려요.
            폰 자판의 줄바꿈 키는 줄을 바꾸고 저장은 이 단추로 해요. */}
        <div className="memo-new">
          <div className="composer-field memo-field">
            <AutoTextarea className="memo-input" rows={1} value={text} maxLength={MEMO_MAX} placeholder={t('mobile.memo.placeholder')} aria-label={t('home.memo.new')} onChange={(e) => write(e.target.value)} />
            <Busy className={`composer-send memo-save${text.trim() ? ' ready' : ''}`} disabled={!text.trim()} aria-label={t('common.save')} onMouseDown={(e) => e.preventDefault()}
              onClick={() => run(() => room.memoAdd(text)).then(() => { memoDraft(room).saved(text); setText((current) => current === text ? '' : current); }, () => {})}><Icon.Check size={17} sw={2.4} /></Busy>
          </div>
        </div>
        {list === null ? <p className="sec-empty"><Spinner small /> {t('mobile.memo.loading')}</p>
          : error && !memos.length ? <FailRow onRetry={reload} />
            : !memos.length ? <p className="sec-empty">{t('home.memo.empty')}</p>
            : (
              <ul className="memo-list">
                {open.map((m) => <MemoRow key={m.id} m={m} onEdit={startEdit} onMenu={setSheet} />)}
                {locked.length ? <li><button type="button" className="memo-lockline" aria-expanded={showLocked} onClick={() => { haptic('tap'); setShowLocked(!showLocked); }}><Icon.Lock size={16} /><span>{t('home.memo.locked', { n: locked.length })}</span><Icon.Chevron size={14} open={showLocked} /></button></li> : null}
                {showLocked ? locked.map((m) => <MemoRow key={m.id} m={m} onEdit={startEdit} onMenu={setSheet} />) : null}
              </ul>
            )}
        <Sheet open={!!sheet} onClose={() => setSheet(null)} title={t('mobile.memo.title')}>
          {sheet ? (
            <>
              <SheetAction icon="Pin" onClick={() => { const m = sheet; setSheet(null); run(() => room.memoPin(m.id, !m.pinned)).catch(() => {}); }}>{sheet.pinned ? t('home.memo.unpin') : t('home.memo.pin')}</SheetAction>
              {!sheet.locked ? memoLinks(sheet.text).map((href) => <SheetAction key={href} icon="Out" sub={linkLabel(href)} onClick={() => { setSheet(null); window.room.openExternal?.(href); }}>{t('mobile.memo.openLink')}</SheetAction>) : null}
              {!sheet.locked ? <SheetAction icon="Copy" onClick={async () => { const m = sheet; setSheet(null); const ok = await copyText(m.text); toast?.(ok ? t('ai.task.copied') : t('chat.msg.copyFailed'), ok ? '' : 'bad'); }}>{t('ai.task.copy')}</SheetAction> : null}
              {!sheet.locked ? <SheetAction icon="Edit" onClick={() => { const m = sheet; setSheet(null); startEdit(m); }}>{t('mobile.memo.editAction')}</SheetAction> : null}
              <SheetAction icon="Trash" danger onClick={() => { const m = sheet; setSheet(null); setAsk(m); }}>{t('home.memo.remove')}</SheetAction>
            </>
          ) : null}
        </Sheet>
        <Sheet open={!!edit} onClose={() => setEdit(null)} title={t('mobile.memo.editTitle')}>
          {edit ? (
            <div className="memo-edit">
              <AutoTextarea className="memo-input" rows={6} value={edit.text} maxLength={MEMO_MAX} aria-label={t('mobile.memo.editTitle')} onChange={(e) => setEdit({ ...edit, text: e.target.value })} />
              {!latest && <DeletedMemoDraft text={edit.text} />}
              {latest && edit.stale && <MemoConflict base={edit.m} latest={latest} onReload={reload} onMine={(m) => saveEdit({ ...edit, m })} onOther={() => setEdit(null)} />}
              {latest && !edit.stale && <SheetFooter><div className="memo-edit-foot"><Busy className="btn primary lg wide" disabled={!edit.text.trim()} onClick={() => saveEdit(edit)}>{t('common.save')}</Busy></div></SheetFooter>}
            </div>
          ) : null}
        </Sheet>
        <ConfirmSheet open={!!ask} onClose={() => setAsk(null)} title={t('home.memo.askRemove')} note={t('mobile.memo.removeNote')}
          confirm={t('home.memo.remove')} onConfirm={() => { const m = ask; setAsk(null); return run(() => room.memoRemove(m.id)).catch(() => {}); }} />
      </div>
    </section>
  );
}

export default function MemoScreen({ c }) {
  const { t } = useT();
  return (
    <div className="screen home-screen memo-screen">
      <Header title={t('home.memo.title')} onBack={c.back} />
      <div className="scroll list-scroll">
        <MemoList key={c.room.epoch} room={c.room} toast={c.toast} />
      </div>
    </div>
  );
}
