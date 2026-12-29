// 변경 사항 시트(폰): 에이전트가 바꾼 파일을 보기만 하고 줄 의견을 보냅니다(Mac 의 ReviewPane 에서 스테이지·되돌리기만 뺀 것).
// git 은 Mac 이 그 범위의 폴더에서만 읽고(remote.review.list·diff, docs/remote-ai.md), 폰은 요청한 결과만 그려요. 파일 하나의 diff 는 120KB 까지, 넘으면 Mac 에서 보라고 안내해요.
// 줄 의견은 Mac 과 같은 글(@app/lib/review.js reviewRequestText)로 한 번에 보내요: 폰의 보통 보내기 길(AiChat send)이라 일하는 중이면 Mac 이 줄을 세워요.
//   ReviewContext(useReviewOpen)  바뀐 파일 줄·⋯ 메뉴의 [검토] 단추가 여는 함수
//   ChangedCard·FileList          답 끝의 "바뀐 파일 N개" 카드(보조 에이전트 판도 같은 것)
//   ReviewSheet                   시트(파일 목록 ↔ 파일 diff, 의견 쓰기, 아래 의견 칸)
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { FILES_SHOWN, changedFiles, diffRows, fileKind } from '@app/lib/aiParts.js';
import { StepOpen } from './agentOpen.js';
import { useT } from '@app/lib/i18n.jsx';
import { num } from '@app/lib/format.js';
import { splitConfirmTitle } from '@app/lib/confirmText.js';
import { REVIEW_SCOPES, addReviewComment, closeReviewDraft, diffHasLine, fileAt, fileBadges, findChanged, hunkText, inertFile, openReviewDraft, removeReviewComment, reviewDrafts, reviewLineKey, reviewRequestText, setReviewComments, splitPath, useReviewComments, useReviewDrafts, writeReviewDraft } from '@app/lib/review.js';
import { Busy, Choice, ConfirmSheet, ErrorState, Icon, LoadingLine, Section, Sheet, haptic, SheetFooter, errorText } from './parts.jsx';
import { KEYBOARD_EVENT, KEYBOARD_MS, keyboardPx } from './keyboard.js';
import { macWhy } from './macWhy.js';

export const ReviewContext = createContext(null);
/** 변경 사항 시트를 여는 함수({ scope?, turn? }, turn: 그 차례 기록 줄 번호). 시트가 없는 자리(시험·미리보기)에서는 null. */
export const useReviewOpen = () => useContext(ReviewContext);

const sideOf = (r) => (r.kind === 'del' ? 'old' : 'new');
const lineOf = (r) => (r.kind === 'del' ? r.old : r.new || r.old);
const lineKey = (path, side, line) => `${path}:${side}:${line}`;

/** "+6 −2"(0 인 쪽은 뺌, 둘 다 0 이면 없음) */
export const DiffN = ({ added = 0, removed = 0 }) => (added || removed ? <span className="ai-diff-n">{added ? <span className="add">+{num(added)}</span> : null}{added && removed ? ' ' : null}{removed ? <span className="del">−{num(removed)}</span> : null}</span> : null);

const FILE_ICON = { image: Icon.Image, doc: Icon.Doc, code: Icon.Code };
/**
 * "바뀐 파일 3개" 카드(확정 시안 4 "끝난 뒤"): 파일마다 이름과 +/−, 누르면 그 파일의 바뀐 곳을 판에서 봐요. 끝난 답과 보조 에이전트 판이 함께 써요.
 * files: [{ file, added, removed, created }] · total: 모두 몇 개(줄로 보이지 못한 것까지) · onFile(이름)·onAll(): 없으면 누르는 것이 아님 · undo·children: 머리의 [되돌리기]와 카드 아래에 둘 것 · kept: 되돌려도 그대로 남는 줄(Set) · armed: [되돌리기]를 한 번 누른 동안
 */
export function FileList({ files, total, onFile = null, onAll = null, undo = null, kept = null, armed = false, children = null }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  // 이름이 같은 파일이 둘 이상이면 그 줄에만 폴더를 붙여요
  const twins = useMemo(() => { const seen = new Set(), dup = new Set(); for (const f of files) { const { name } = splitPath(f.file); if (seen.has(name)) dup.add(name); seen.add(name); } return dup; }, [files]);
  const more = all || files.length <= FILES_SHOWN + 1 ? 0 : files.length - FILES_SHOWN;
  // 접힌 줄에 그대로 남는 파일이 있으면 [되돌리기]를 한 번 누를 때 펼쳐요(Mac 과 같음)
  const hidden = armed && files.slice(FILES_SHOWN).some((f) => kept?.has(f));
  useEffect(() => { if (hidden) setAll(true); }, [hidden]);
  return (
    <section className="part-files" aria-label={t('review.count', { n: total })}>
      <header className="files-head">
        <b>{t('review.count', { n: total })}</b>
        {onAll ? <button type="button" className="link-btn" onClick={() => { haptic('select'); onAll(); }}>{t('review.review')}</button> : null}
        {undo}
      </header>
      {files.length ? (
        <ul className="file-list" role="list">
          {(more ? files.slice(0, FILES_SHOWN) : files).map((f) => {
            const kind = fileKind(f.file);
            const Mark = FILE_ICON[kind];
            const Row = onFile ? 'button' : 'div';
            return (
              <li key={f.key || f.path || f.file}>
                <Row {...(onFile ? { type: 'button', 'aria-haspopup': 'dialog', onClick: () => { haptic('select'); onFile(fileAt(f)); } } : {})} className="file-line">
                  <span className="file-mark" aria-hidden="true"><Mark size={15} /></span>
                  <span className="file-name">{splitPath(f.file).name}{twins.has(splitPath(f.file).name) && splitPath(f.path).dir ? <small>{splitPath(f.path).dir.slice(0, -1)}</small> : null}</span>
                  <span className="file-end">{kept?.has(f) ? <span>{t('ai.parts.kept')}</span> : f.created ? <span>{t(kind === 'image' ? 'ai.parts.newImage' : 'session.info.newFile')}</span> : null}<DiffN added={f.added} removed={f.removed} /></span>
                </Row>
              </li>
            );
          })}
        </ul>
      ) : null}
      {more ? <button type="button" className="turn-all" onClick={() => { haptic('select'); setAll(true); }}>{t('ai.did.more', { n: more })}</button> : null}
      {children}
    </section>
  );
}

/** 답의 [되돌리기](Mac 화면과 같은 글·같은 두 번 누르기). 값: { busy: 일하는 중, run(기록 줄 번호) → { count }, toast } · 되돌릴 길이 없으면 null */
export const UndoContext = createContext(null);
const ARMED_MS = 8000; // 이 안에 한 번 더 누르지 않으면 처음으로(폰에는 바깥을 눌러 푸는 초점이 없음)

function useUndo(e, left) {
  const { t } = useT();
  const api = useContext(UndoContext);
  const [armed, setArmed] = useState(false);
  const [conflict, setConflict] = useState('');
  const u = e.undo;
  useEffect(() => { if (api?.busy) setArmed(false); }, [api?.busy]); // 다음 답이 시작되면 처음부터(끝난 뒤 한 번에 실행되지 않게)
  useEffect(() => { if (!armed) return undefined; const timer = setTimeout(() => setArmed(false), ARMED_MS); return () => clearTimeout(timer); }, [armed]);
  if (!u) return { button: null, note: null, armed: false };
  if (u.done) return { button: null, note: <p className="files-note" role="status">{t('ai.chat.undoDone', { n: u.n })}</p> };
  const run = async () => {
    try {
      await api.run(e.id); // 되돌린 것은 이 자리의 글(undoDone)이 바로 보여 줘요(Mac 과 같음)
      haptic('light');
    } catch (err) {
      if (err?.code === 'undo_conflict') setConflict(err.message || t('ai.chat.undoConflict')); else api.toast?.(errorText(err), 'bad');
    } finally { setArmed(false); }
  };
  const lines = [conflict, armed && u.legacy ? t('ai.chat.undoLegacy') : ''].filter(Boolean);
  const press = () => {
    // 바뀐 글을 읽기 전에 두 번 눌러 실행되지 않게 0.4초 동안 받지 않는 일은 Busy 단추가 해요(BUSY_MIN_MS, Mac 과 같은 시간)
    haptic('select');
    if (u.unsure && !conflict) return void setConflict(u.unknown ? t('main.undo.conflictUnconfirmed', { basename: u.unknown }) : t('ai.chat.undoConflict')); // 지금은 충돌하는 기록: 한 번 더 묻지 않고 까닭부터(Mac 과 같음)
    if (armed || u.unsure) return run();
    return void setArmed(true);
  };
  // 옛 Mac(kept 없음)은 수가 틀릴 수 있어 말하지 않아요
  const label = !armed ? t('ai.chat.undo') : Array.isArray(u.kept) ? t('ai.chat.undoArmed', { n: u.n }) : t('ai.chat.undoAgain');
  return {
    button: api?.run ? <><Busy className={`link-btn${armed ? ' armed' : ''}`} disabled={api.busy} onClick={press}>{label}</Busy><span className="sr-only" role="status">{armed ? [label, left.length ? `${t('ai.parts.kept')}: ${left.join(', ')}` : ''].filter(Boolean).join('. ') : ''}</span></> : null,
    armed,
    note: lines.length ? <p className="files-note" role={conflict ? 'alert' : 'status'}>{lines.join(' ')}</p> : null,
  };
}

/**
 * 끝난 답의 바뀐 파일 카드. e: 기록 줄(changed: Mac 이 센 수, changedNames: 이름) · between: 차례 사이에 바뀐 파일 수 · more: 그 묶음들의 글
 * 줄의 +/− 는 줄인 조각에서 세고(차례 전체: 끼워 넣은 말로 나눈 차례는 turnParts), 조각에 없는 파일(명령으로 바뀐 것·앞에서 뺀 단계)은 Mac 이 보낸 이름만 보여요.
 */
export function ChangedCard({ e, between = 0, more = null }) {
  const { t } = useT();
  const open = useReviewOpen();
  const openStep = useContext(StepOpen);
  const files = useMemo(() => {
    const own = changedFiles(e.turnParts || e.parts || []).files;
    // 자리(폴더 안 경로)를 알면 자리로, 모르면(옛 Mac) 이름으로 이미 있는지 봐요
    const known = new Set(own.flatMap((f) => [splitPath(f.file).name, ...(f.path ? [`${f.root || 0}/${f.path}`] : [])]));
    const names = (Array.isArray(e.changedNames) ? e.changedNames : []).map((file, i) => ({ file, ...(e.changedAt?.[i] || {}), added: 0, removed: 0 }));
    return [...own, ...names.filter((f) => !known.has(f.path ? `${f.root || 0}/${f.path}` : f.file))];
  }, [e]);
  // 되돌려도 그대로 남는 줄(Mac 이 changedNames 의 몇째인지로 알려 줌): 자리를 알면 자리로, 모르면 이름으로 찾아요(같은 이름이 또 있으면 짚지 않음)
  const kept = useMemo(() => new Set((Array.isArray(e.undo?.kept) ? e.undo.kept : []).flatMap((i) => {
    const at = e.changedAt?.[i], name = e.changedNames?.[i];
    const same = files.filter((f) => (at ? f.path === at.path && (f.root || 0) === (at.root || 0) : splitPath(f.file).name === name));
    return same.length === 1 ? same : [];
  })), [e, files]);
  const undo = useUndo(e, [...kept].map((f) => splitPath(f.file).name));
  // 차례 사이에 바뀐 파일(설계 agent-activity D2)은 차례 범위에 없어서, 섞이면 커밋하지 않은 변경 전체로 열어요.
  const scope = e.id && !between ? { scope: 'turn', turn: e.id } : { scope: 'uncommitted' };
  return (
    <FileList files={files} total={Math.max(Number(e.changed) || 0, files.length) + between} undo={undo.button} kept={undo.armed || e.undo?.done ? kept : null} armed={undo.armed}
      onFile={openStep ? (f) => openStep({ ...f, turn: e.id }) : null} onAll={open ? () => open(scope) : null}>
      {undo.note}
      {more ? <div className="part-between"><p>{t('ai.tasks.between')}</p>{more}</div> : null}
    </FileList>
  );
}

/**
 * 시트. req: 열림 요청({ scope, turn?, n })이고 닫히면 null. scope: { kind:'solo', key } | { kind:'room', roomId }
 * send(text, 의견 번호들): 보내고 간 의견을 지움 · checking: 앞서 보낸 의견이 갔는지 확인하는 중 · ready: 보낼 수 있는지(Mac 이 꺼져 있지 않음) · toast(text, tone)
 */
export function ReviewSheet({ req, onClose, remote, scope, send, checking = false, ready = true, toast }) {
  const { t } = useT();
  const last = useRef(req);
  if (req) last.current = req; // 닫히는 움직임 동안은 마지막 내용을 그대로 둠
  const shown = req || last.current;
  return (
    <Sheet open={!!req} onClose={onClose} title={t('review.title')}>
      {shown ? <ReviewBody key={shown.n} req={shown} remote={remote} scope={scope} send={send} checking={checking} ready={ready} toast={toast} onClose={onClose} /> : null}
    </Sheet>
  );
}

/**
 * 시트의 내용(파일 목록 ↔ 파일 하나). req.only { file, path, root }: 그 파일만(진행 판의 파일 줄, WorkSheet.jsx): 목록에서 찾아 바로 열고 머리 줄은 두지 않아요(판이 제목을 보임).
 * 경로를 모르고(옛 Mac) 이름이 같은 파일이 둘 이상이면 고르게 해요.
 * 그 범위에 없으면 커밋하지 않은 변경에서 한 번 더 찾고, 그래도 없으면 까닭 한 줄과 목록을 보여요.
 */
export function ReviewBody({ req, remote, scope, send, checking = false, ready, toast, onClose }) {
  const { t } = useT();
  const commentKey = scope.kind === 'solo' ? `solo:${scope.key}` : `room:${scope.roomId}`;
  const comments = useReviewComments(commentKey);
  const drafts = useReviewDrafts(commentKey); // 쓰다 만 의견(줄마다): 다른 파일로 가거나 시트를 닫아도 남아요(reviewNotes.js)
  const [sc, setSc] = useState(REVIEW_SCOPES.includes(req.scope) ? req.scope : 'uncommitted');
  const [folder, setFolder] = useState(req.only?.root || 0);
  const [base, setBase] = useState('');
  const [list, setList] = useState({ loading: true }); // { loading } | { error } | { res }
  const [folders, setFolders] = useState([]);
  const [file, setFile] = useState(null); // 보고 있는 파일(목록 줄)
  const [diff, setDiff] = useState(null); // { loading } | { error } | { res }
  const [draft, setDraft] = useState(null); // 고른 줄 { path, line, from, side }
  const [askClear, setAskClear] = useState(false); // [모두 지우기] 확인(C-007, Mac 리뷰 칸과 같은 글): 여러 줄 의견이 한 번에 사라져 되돌릴 수 없어요
  const seq = useRef(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // 이번 차례는 파일 이름이 아니라 그 차례의 기록 번호로 물어요(Mac 이 자기 기록에서 실제 경로를 찾음). 열 때 차례가 없으면 이번 차례 범위는 빈 목록.
  const reqOf = useCallback((extra = {}) => ({ folder, scope: sc, ...(sc === 'turn' && req.turn ? { turn: req.turn } : {}), ...(sc === 'branch' && base ? { base } : {}), ...extra }), [folder, sc, base, req.turn]); // eslint-disable-line react-hooks/exhaustive-deps

  // quiet: 보이던 것을 둔 채 읽어요(조용한 새로 읽기는 실패해도 그대로). again: [다시 시도]라 실패 자리를 둔 채 읽고, 또 실패하면 그 까닭으로 바꿔요
  const load = useCallback(async ({ quiet = false, again = false } = {}) => {
    const n = ++seq.current;
    if (!quiet && !again) setList({ loading: true });
    try {
      const res = await remote.review.list(scope, reqOf());
      if (n !== seq.current) return;
      if (res?.folders?.length) setFolders(res.folders);
      setList({ res });
    } catch (e) {
      if (n === seq.current && !quiet) setList({ error: e });
    }
  }, [remote, scope, reqOf]);
  useEffect(() => { setFile(null); setDiff(null); setDraft(null); load(); }, [sc, folder, base, req.turn]); // eslint-disable-line react-hooks/exhaustive-deps

  // 그 파일만 보기: 목록이 오면 한 번만 찾아 열어요. 못 찾으면 넓은 범위로 한 번 더
  // 목록을 읽지 못했으면 찾기를 끝내지 않아요: 다시 읽으면 이어서 찾아요
  const [hunt, setHunt] = useState(req.only || null);
  const [same, setSame] = useState(null); // 이름이 같은 파일들(고를 때까지)
  useEffect(() => {
    if (!hunt || !list.res) return;
    const found = list.res.git ? findChanged((list.res.files || []).filter((f) => !inertFile(f)), hunt) : {};
    if (found.hit) { setHunt(null); openFile(found.hit); } else if (found.same) { setHunt(null); setSame(found.same); } else if (sc !== 'uncommitted') setSc('uncommitted'); else setHunt(null);
  }, [list]); // eslint-disable-line react-hooks/exhaustive-deps

  const openFile = async (f, { again = false } = {}) => {
    setFile(f);
    setDraft(null);
    if (!again) setDiff({ loading: true });
    try { setDiff({ res: await remote.review.diff(scope, reqOf({ path: f.path })) }); } catch (e) {
      // 목록을 읽은 뒤 커밋했거나 되돌린 파일: 다시 읽어도 같으니 바뀐 곳이 없다고만 하고 목록은 조용히 다시 읽어 둬요
      const gone = e?.code === 'review_changed';
      setDiff(gone ? { gone } : { error: e });
      if (gone) load({ quiet: true });
    }
  };

  // 열기만 하고 아무것도 쓰지 않은 칸은 파일을 떠날 때 닫아요
  useEffect(() => () => { for (const d of reviewDrafts(commentKey)) if (!d.text?.trim()) closeReviewDraft(commentKey, reviewLineKey(d)); }, [file?.path, folder, sc, commentKey]);

  const folderName = folders[folder]?.name || '';
  const multi = folders.length > 1;
  const res = list.res;
  const branchBases = sc === 'branch' && res?.git ? res.bases || [] : [];
  const sendAll = async () => {
    let went;
    try { went = await send(reviewRequestText(comments, t, { folders: folders.length || 1 }), comments.map((c) => c.id)); } catch (e) { // 간 의견만 지워져요(aiDraft.js)
      if (alive.current) throw e;
      if (e?.code !== 'cancelled') toast?.(t('mobile.review.sendFailed'), 'bad'); // 시트를 닫은 뒤 늦게 온 실패: 무엇을 보내지 못했는지 밝혀요
      return;
    }
    if (went !== null && alive.current) onClose(); // 확인하는 사이에 닫았다 다시 연 시트와 의견을 모두 지운 시트(null)는 그대로 둬요
  };

  const around = res?.git ? (res.files || []).filter((f) => !inertFile(f)) : [];
  const at = file ? around.findIndex((f) => f.path === file.path) : -1;
  const clearText = splitConfirmTitle(t('review.tray.askClear', { n: comments.length })); // 질문(제목)과 '되돌릴 수 없어요'(안내)를 나눠요(RoomDetails 의 확인 시트와 같음)
  return (
    <div className="rv">
      {hunt || (same && !file) || (req.only && !same && (file || !list.res?.git)) || (list.res && !list.res.git && !multi) ? null : file ? (
        <div className="rv-filehead">
          <button type="button" className="icon-btn rv-back" aria-label={t('mobile.review.back')} onClick={() => { haptic('tap'); setFile(null); setDraft(null); }}><Icon.Left size={20} /></button>
          <span className="rv-filename" title={file.path}><b>{splitPath(file.path).name}</b><small>{splitPath(file.path).dir || folderName || '/'}</small></span>
          {around.length > 1 && at >= 0 ? <span className="rv-step"><span>{at + 1}/{num(around.length)}</span>
            <button type="button" className="icon-btn" disabled={at <= 0} aria-label={t('mobile.review.prevFile')} onClick={() => { haptic('select'); openFile(around[at - 1]); }}><Icon.Left size={16} /></button>
            <button type="button" className="icon-btn" disabled={at >= around.length - 1} aria-label={t('mobile.review.nextFile')} onClick={() => { haptic('select'); openFile(around[at + 1]); }}><Icon.Right size={16} /></button>
          </span> : null}
        </div>
      ) : (
        <ScopeBar res={res} sc={sc} onScope={setSc} folders={folders} folder={folder} onFolder={setFolder} bases={branchBases} base={res?.base || ''} onBase={setBase} />
      )}
      <div className="rv-scroll">
        {req.only && !file && !hunt && list.res?.git ? <p className="rv-hint">{t(same ? 'mobile.review.sameName' : 'mobile.review.notChanged')}</p> : null}
        {hunt && !list.error ? <Waiting code /> : file ? <FileDiff file={file} state={diff} path={file.path} folderName={multi ? folderName : ''} folder={folder} comments={comments} drafts={drafts} draft={draft} setDraft={setDraft} commentKey={commentKey} onRetry={() => openFile(file, { again: true })} />
          : same ? <ul className="rv-files">{same.map((f) => <li key={f.path}><FileRow f={f} staged={false} onOpen={() => openFile(f)} /></li>)}</ul>
          : <ListView list={list} sc={sc} drafts={drafts.filter((d) => d.folder === folder)} commentKey={commentKey} onOpen={openFile} onRetry={() => load({ again: true })} />}
      </div>
      <ConfirmSheet open={askClear && comments.length > 0} onClose={() => setAskClear(false)} title={clearText.q} note={clearText.sub} danger
        onConfirm={() => { setReviewComments(commentKey, []); setDraft(null); setAskClear(false); }} />
      {comments.length ? <SheetFooter><Tray remote={remote} comments={comments} checking={checking} ready={ready} onSend={sendAll} onClear={() => setAskClear(true)} onRemove={(id) => removeReviewComment(commentKey, id)} toast={toast} /></SheetFooter> : null}
    </div>
  );
}

/** 여는 동안의 회색 줄 여덟 개(파일 목록·코드와 같은 자리라 내용이 와도 밀리지 않아요) */
const WAIT_W = [62, 84, 48, 76, 91, 55, 70, 40];
function Waiting({ code = false }) {
  const { t } = useT();
  return <div className={`rv-wait${code ? ' code' : ''}`} role="status" aria-busy="true"><span className="sr-only">{t('review.loading')}</span>{WAIT_W.map((w, i) => <span key={i} className="sk" style={{ '--sk-i': i, width: `${w}%` }} aria-hidden="true" />)}</div>;
}

/** 파일 목록 칸: 불러오는 중·오류·폴더 없음·저장소 아님·빈 목록·파일 줄 */
export function ListView({ list, sc, drafts = [], commentKey, onOpen, onRetry }) {
  const { t } = useT();
  const res = list.res;
  const files = res?.git ? res.files || [] : [];
  const bases = sc === 'branch' && res?.git ? res.bases || [] : [];
  if (list.loading) return <Waiting />;
  if (list.error) return <ErrorState error={list.error} onRetry={onRetry} />;
  if (res?.none) return <p className="rv-hint">{res.why === 'unconfirmed' ? t('mobile.review.unconfirmed') : t('review.noFolder')}</p>;
  if (!res?.git) return <p className="rv-hint rv-notgit"><Icon.Info size={15} /><span>{t('review.notGit')}</span></p>;
  const away = drafts.filter((d) => d.text?.trim() && !files.some((f) => f.path === d.path)); // 그 파일이 목록에 없으면(커밋함·범위를 바꿈) 여기에서 이어 써요
  return (
    <>
      <AwayNotes drafts={away} commentKey={commentKey} />
      {sc === 'branch' && !bases.length ? <p className="rv-hint">{t('review.noBase')}</p> : null}
      {res.reason === 'turn_unknown' ? <p className="rv-hint">{t('mobile.review.turnGone')}</p> : files.length ? (
        <>
          <ul className="rv-files">{files.map((f) => <li key={f.path}><FileRow f={f} staged={f.staged && sc === 'uncommitted'} writing={drafts.some((d) => d.path === f.path && d.text?.trim())} onOpen={() => onOpen(f)} /></li>)}</ul>
        </>
      ) : (sc === 'branch' && !bases.length) ? null : <p className="rv-hint">{t(`review.empty.${sc}`)}</p>}
      {res.more > 0 ? <p className="rv-hint">{t('review.more', { n: num(res.more) })}</p> : null}
    </>
  );
}

/** "2개 +22 −2"(무엇의 수인지는 시트 제목 "바뀐 파일"이 말해요) 와 오른쪽 "이번 차례 ⌄" 하나. 폴더·기준 브랜치는 누르면 열리는 시트 안에 있어요 */
export function ScopeBar({ res = null, sc, onScope, folders, folder, onFolder, bases, base, onBase }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const files = res?.git ? res.files || [] : [];
  const where = [folders.length > 1 ? folders[folder]?.name : '', sc === 'branch' && base ? base : ''].filter(Boolean).join(' · ');
  // 지금 보는 폴더(여럿일 때)와 브랜치
  const here = [folders.length > 1 ? folders[folder]?.name : '', res?.branch || ''].filter(Boolean).join(' · ');
  return (<>
    <div className="rv-bar">
      <span className="rv-total">{files.length ? t('mobile.review.changed', { n: files.length + (res.more || 0) }) : ''}{files.length ? <DiffN added={res.added} removed={res.removed} /> : null}</span>
      <button type="button" className="rv-scope" aria-haspopup="dialog" aria-expanded={open} aria-label={`${t('review.scope.label')}: ${[t(`review.scope.${sc}`), where].filter(Boolean).join(' · ')}`} onClick={() => { haptic('tap'); setOpen(true); }}><span>{where && sc === 'branch' ? base : t(`review.scope.${sc}`)}</span><Icon.Down size={14} /></button>
      <Sheet open={open} onClose={() => setOpen(false)} title={t('review.scope.label')}>
        <Section>{REVIEW_SCOPES.map((x) => <Choice key={x} name="rv-scope" checked={x === sc} label={t(`review.scope.${x}`)} hint={t(`mobile.review.scopeHint.${x}`)} onChange={() => { onScope(x); if (x !== 'branch') setOpen(false); }} />)}</Section>
        {bases.length ? <Section title={t('review.base')}>{bases.map((b) => <Choice key={b} name="rv-base" checked={b === base} label={b} onChange={() => { onBase(b); setOpen(false); }} />)}</Section> : null}
        {folders.length > 1 ? <Section title={t('review.folder')}>{folders.map((f, n) => <Choice key={n} name="rv-folder" checked={n === folder} label={f.name} onChange={() => { onFolder(n); setOpen(false); }} />)}</Section> : null}
      </Sheet>
    </div>
    {here ? <p className="rv-where"><Icon.Branch size={12} /><span>{here}</span></p> : null}
  </>);
}

export function FileRow({ f, staged, writing = false, onOpen }) {
  const { t } = useT();
  const { dir, name } = splitPath(f.path);
  const inert = inertFile(f);
  const badges = [...fileBadges(f), ...(staged ? ['staged'] : [])];
  return (
    <button type="button" className="rv-file" disabled={inert} onClick={onOpen} title={f.old ? t('review.renamedFrom', { old: f.old }) : f.path}>
      <span className="rv-path"><b>{name}</b>{dir ? <span className="rv-dir">{dir}</span> : null}</span>
      {badges.map((b) => <span key={b} className={`rv-badge ${b}`}>{t(`review.state.${b}`)}</span>)}
      {writing ? <span className="rv-badge">{t('mobile.review.writing')}</span> : null}
      {inert ? null : <DiffN added={f.added} removed={f.removed} />}
      {inert ? null : <Icon.Chevron size={14} className="rv-go" />}
    </button>
  );
}

// 파일 하나의 diff: 줄 번호 한 칸(지운 줄은 옛 번호)·+/−·글. 줄이 낮으므로 누르면 먼저 고르기만 하고, 그 아래 [의견 달기]를 눌러야 쓰는 칸이 열려요.
// 고른 줄은 위아래로 넓힐 수 있어요(from~line).
const HINT_KEY = 'rv.lineHint';
const hintSeen = () => { try { return localStorage.getItem(HINT_KEY) === '1'; } catch { return true; } };
export function FileDiff({ file, state, path, folderName, folder, comments, drafts = [], draft, setDraft, commentKey, onRetry }) {
  const { t } = useT();
  const byLine = useMemo(() => {
    const m = new Map();
    for (const c of comments) if (c.path === path && c.folder === folder) { const k = lineKey(c.path, c.side, c.line); m.set(k, [...(m.get(k) || []), c]); }
    return m;
  }, [comments, path, folder]);
  const [hint, setHint] = useState(() => !hintSeen());
  const fresh = useRef(''); // 방금 연 칸: 그 칸만 커서를 두어요(남아 있던 칸이 키보드를 올리지 않게)
  const written = drafts.filter((d) => d.path === path && d.folder === folder);
  if (!state || state.loading) return <Waiting code />;
  if (state.gone) return <p className="rv-hint">{t('mobile.review.notChanged')}</p>;
  if (state.error) return <ErrorState error={state.error} onRetry={onRetry} />;
  const d = state.res;
  const parts = (d.parts || []).filter((p) => p.hunks.length);
  const none = d.tooLarge ? 'mobile.review.tooLargePhone' : d.nested || d.dir || d.unreadable ? `review.state.${d.nested ? 'nested' : d.dir ? 'dir' : 'unreadable'}`
    : parts.length ? '' : d.binary ? 'review.binaryNote' : 'review.noLines';
  if (none) return <><AwayNotes drafts={written} commentKey={commentKey} /><p className="rv-hint">{t(none)}</p></>;
  const away = written.filter((w) => w.text?.trim() && !diffHasLine(d, w.side, w.line)); // 그사이 줄이 바뀌어 제자리가 없는 것
  const writtenAt = (r) => written.find((w) => w.side === sideOf(r) && w.line === lineOf(r));
  const pick = (r, el) => {
    if (r.kind === 'meta' || r.kind === 'hunk' || !(r.new || r.old)) return;
    haptic('select');
    if (writtenAt(r)) { setDraft(null); el.closest('.rv-row').nextElementSibling?.querySelector('textarea')?.focus(); return; } // 이미 쓰고 있는 줄
    if (hint) { setHint(false); try { localStorage.setItem(HINT_KEY, '1'); } catch { /* 그대로 */ } }
    const same = draft && draft.path === path && draft.side === sideOf(r) && draft.line === lineOf(r) && draft.from === draft.line;
    setDraft(same ? null : { path, line: lineOf(r), from: lineOf(r), side: sideOf(r) });
  };
  const picked = draft?.path === path ? draft : null;
  const spans = [...(picked ? [picked] : []), ...written].map((x) => ({ side: x.side, from: x.from || x.line, line: x.line }));
  const spanOf = (r) => (r.kind === 'meta' ? null : spans.find((x) => x.side === sideOf(r) && lineOf(r) >= x.from && lineOf(r) <= x.line));
  const write = () => {
    const at = { folder, folderName, path, line: draft.line, side: draft.side, ...(draft.from < draft.line ? { from: draft.from } : {}) };
    haptic('tap');
    fresh.current = reviewLineKey(at);
    openReviewDraft(commentKey, at);
    setDraft(null);
  };
  const wherePick = draft ? (draft.from === draft.line ? t('mobile.review.line', { n: draft.line }) : t('mobile.review.lines', { from: draft.from, to: draft.line })) : '';
  return (
    <div className="rv-diff">
      <AwayNotes drafts={away} commentKey={commentKey} />
      {hint ? <p className="rv-hint rv-first">{t('mobile.review.lineHint')}</p> : null}
      {parts.map((p) => (
        <section key={p.part} className={`rv-part ${p.part}`}>
          {d.parts.length > 1 ? <h3 className="rv-part-label">{t(`review.part.${p.part}`)}</h3> : null}
          {p.hunks.map((h, hi) => {
            const { rows, numbered } = diffRows(hunkText(h));
            const lines = draft ? rows.filter((r) => r.kind !== 'hunk' && r.kind !== 'meta' && sideOf(r) === draft.side).map(lineOf) : [];
            const top = Math.min(...lines);
            const bottom = Math.max(...lines);
            return (
              <div key={hi} className={`rv-code selectable${numbered ? ' numbered' : ''}`} role="table" aria-label={t('ai.parts.diffLabel')} data-hscroll>
                {rows.map((r, i) => {
                  if (r.kind === 'hunk') return i === 0 && !r.text ? null : <div key={i} className="rv-row hunk" role="row"><span className="rv-gut" aria-hidden="true">⋯</span><span className="rv-text">{r.text}</span></div>;
                  const k = lineKey(path, sideOf(r), lineOf(r));
                  const here = byLine.get(k);
                  const picking = !!picked && lineKey(picked.path, picked.side, picked.line) === k;
                  const editing = r.kind === 'meta' ? null : writtenAt(r);
                  const span = spanOf(r);
                  return (
                    <React.Fragment key={i}>
                      <div className={`rv-row ${r.kind}${span ? ' rv-sel' : ''}${span && lineOf(r) === span.from ? ' from' : ''}${span && lineOf(r) === span.line ? ' to' : ''}`} role="row">
                        <button type="button" className="rv-line" disabled={r.kind === 'meta'} aria-label={t('review.comment.label', { path, line: lineOf(r) })} onClick={(e) => pick(r, e.currentTarget)}>
                          {numbered ? <span className="rv-gut" aria-hidden="true">{lineOf(r) || ''}</span> : null}
                          <span className="rv-mark" aria-hidden="true">{r.kind === 'add' ? '+' : r.kind === 'del' ? '−' : ''}</span>
                          <span className="rv-text">{r.text || '​'}</span>
                        </button>
                      </div>
                      {here || editing || picking ? (
                        <div className="rv-notes">
                          {here?.map((c) => (
                            <div key={c.id} className="rv-note">
                              <Icon.Chat size={14} /><span className="rv-note-text selectable">{c.text}</span>
                              <button type="button" className="rv-x" aria-label={t('review.comment.remove')} onClick={() => removeReviewComment(commentKey, c.id)}><Icon.Close size={14} /></button>
                            </div>
                          ))}
                          {picking ? (
                            <div className="rv-picked">
                              <span className="rv-picked-n">{wherePick}</span>
                              <button type="button" className="icon-btn" disabled={draft.from <= top} aria-label={t('mobile.review.widenUp')} onClick={() => { haptic('select'); setDraft({ ...draft, from: draft.from - 1 }); }}><Icon.ChevronUp size={16} /></button>
                              <button type="button" className="icon-btn" disabled={draft.line >= bottom} aria-label={t('mobile.review.widenDown')} onClick={() => { haptic('select'); setDraft({ ...draft, line: draft.line + 1 }); }}><Icon.Down size={16} /></button>
                              <span className="grow" />
                              <button type="button" className="btn sm" onClick={() => setDraft(null)}>{t('review.comment.cancel')}</button>
                              <button type="button" className="btn sm primary" onClick={write}>{t('review.comment.save')}</button>
                            </div>
                          ) : null}
                          {editing ? <NoteEditor key={reviewLineKey(editing)} d={editing} commentKey={commentKey} focus={fresh.current === reviewLineKey(editing)} /> : null}
                        </div>
                      ) : null}
                    </React.Fragment>
                  );
                })}
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

/** 제자리를 잃은 쓰다 만 의견: 어느 줄에 쓰던 것인지와 함께 맨 위에. 달거나 그만둘 수 있어요 */
function AwayNotes({ drafts, commentKey }) {
  return drafts.length ? <div className="rv-away">{drafts.map((d) => <NoteEditor key={reviewLineKey(d)} d={d} commentKey={commentKey} away />)}</div> : null;
}

/** 줄 의견을 쓰는 칸. 글자마다 남기고(writeReviewDraft), 쓴 글이 있으면 [취소]가 버릴지 물어요.
 *  묻는 줄은 단추 자리에 바로 나와요: 다른 시트로 물으면 보던 코드가 사라졌다 돌아와요. 누르는 동안 키보드도 그대로예요(onMouseDown) */
function NoteEditor({ d, commentKey, focus = false, away = false }) {
  const { t } = useT();
  const [text, setText] = useState(d.text || '');
  const [asking, setAsking] = useState(false);
  const ref = useRef(null);
  const at = reviewLineKey(d);
  // 글 칸만이 아니라 아래 단추까지 보이게 올려요(키보드가 올라온 뒤·물음이 나온 뒤에도)
  const reveal = () => { const box = ref.current?.closest('.rv-edit'); box?.scrollIntoView?.({ block: 'nearest' }); box?.lastElementChild?.scrollIntoView?.({ block: 'nearest' }); };
  useEffect(() => { if (focus) { ref.current?.focus({ preventScroll: true }); reveal(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (asking) reveal(); }, [asking]);
  useEffect(() => {
    let timer = 0;
    const follow = () => { clearTimeout(timer); if (keyboardPx() && document.activeElement === ref.current) timer = setTimeout(reveal, KEYBOARD_MS + 60); };
    window.addEventListener(KEYBOARD_EVENT, follow);
    return () => { clearTimeout(timer); window.removeEventListener(KEYBOARD_EVENT, follow); };
  }, []);
  const hold = (e) => e.preventDefault();
  const close = () => closeReviewDraft(commentKey, at);
  const save = () => { const { folder, folderName, path, line, from, side } = d; addReviewComment(commentKey, { folder, folderName, path, line, ...(from ? { from } : {}), side, text: text.trim() }); close(); };
  return (
    <div className="rv-edit">
      {away ? <span className="rv-tray-where mono">{`${d.folderName ? `${d.folderName}/` : ''}${d.path}:${d.from ? `${d.from}-` : ''}${d.line}`}</span> : null}
      {/* data-scratch: 시트를 닫아도 남으므로 "닫을까요?"를 묻지 않아요 */}
      <textarea ref={ref} data-scratch rows={2} value={text} aria-label={t('review.comment.label', { path: d.path, line: d.line })} placeholder={t('review.comment.placeholder')} onChange={(e) => { setAsking(false); setText(e.target.value); writeReviewDraft(commentKey, at, e.target.value); }} />
      {asking ? (
        <div className="rv-edit-actions rv-edit-ask" role="alertdialog" aria-label={t('review.comment.discardAsk')}>
          <p>{t('review.comment.discardAsk')}</p>
          <span><button type="button" className="btn sm" onMouseDown={hold} onClick={() => { haptic('tap'); setAsking(false); ref.current?.focus({ preventScroll: true }); }}>{t('mobile.parts.keepWriting')}</button>
          <button type="button" className="btn sm danger" onMouseDown={hold} onClick={() => { haptic('tap'); close(); }}>{t('ai.card.drop')}</button></span>
        </div>
      ) : <div className="rv-edit-actions">
        <button type="button" className="btn sm" onMouseDown={hold} onClick={() => { if (text.trim()) { haptic('press'); setAsking(true); } else close(); }}>{t('review.comment.cancel')}</button>
        <button type="button" className="btn sm primary" disabled={!text.trim()} onClick={save}>{t('review.comment.save')}</button>
      </div>}
    </div>
  );
}

// 아래 의견 칸: "의견 2개"(누르면 목록) · 모두 지우기 · 보내기
export function Tray({ remote = null, comments, checking = false, ready, onSend, onClear, onRemove, toast }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="rv-tray" role="region" aria-label={t('review.tray.label')}>
      {open ? (
        <ul className="rv-tray-list">
          {comments.map((c) => (
            <li key={c.id}>
              <span className="rv-tray-where mono">{`${c.folderName ? `${c.folderName}/` : ''}${c.path}:${c.from ? `${c.from}-` : ''}${c.line}`}</span>
              <span className="rv-tray-text">{c.text}</span>
              <button type="button" className="rv-x" aria-label={t('review.comment.remove')} onClick={() => onRemove(c.id)}><Icon.Close size={14} /></button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="rv-tray-bar">
        <button type="button" className="rv-tray-count" aria-expanded={open} onClick={() => setOpen(!open)}><Icon.Chat size={15} />{t('mobile.review.see')}<Icon.ChevronUp size={14} className={open ? 'open' : ''} /></button>
        <span><button type="button" className="link-btn" onClick={onClear}>{t('review.tray.clear')}</button>
        <Busy className="btn sm primary" pending={checking && ready} disabled={!ready} onClick={onSend} onError={(e) => { if (e?.code !== 'cancelled') toast?.(errorText(e, t('review.failed')), 'bad'); }}>{t('mobile.review.sendN', { n: comments.length })}</Busy></span>
      </div>
      {/* [보내기]가 꺼진 까닭(ready = Mac 이 켜져 있음, AiParts.jsx): 쓴 의견은 남아 있고 Mac 이 켜지면 보낼 수 있어요(C-007) */}
      {!ready ? <p className="rv-tray-off" role="status">{t(macWhy(remote))}</p> : null}
    </div>
  );
}
