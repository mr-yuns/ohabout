// 변경 사항 시트(폰): 에이전트가 바꾼 파일을 보기만 하고 줄 의견을 보냅니다(Mac 의 ReviewPane 에서 스테이지·되돌리기만 뺀 것).
// git 은 Mac 이 그 범위의 폴더에서만 읽고(remote.review.list·diff, docs/remote-ai.md), 폰은 요청한 결과만 그려요. 파일 하나의 diff 는 120KB 까지, 넘으면 Mac 에서 보라고 안내해요.
// 줄 의견은 Mac 과 같은 글(@app/lib/review.js reviewRequestText)로 한 번에 보내요: 폰의 보통 보내기 길(AiChat send)이라 일하는 중이면 Mac 이 줄을 세워요.
//   ReviewContext(useReviewOpen)  바뀐 파일 줄·⋯ 메뉴의 [검토] 단추가 여는 함수
//   ChangedRow                    답 끝의 "파일 N개 바뀜" 줄 + [검토]
//   ReviewSheet                   시트(파일 목록 ↔ 파일 diff, 의견 쓰기, 아래 의견 칸)
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { diffRows } from '@app/lib/aiParts.js';
import { useT } from '@app/lib/i18n.jsx';
import { num } from '@app/lib/format.js';
import { splitConfirmTitle } from '@app/lib/confirmText.js';
import { REVIEW_SCOPES, addReviewComment, fileBadges, hunkText, inertFile, removeReviewComment, reviewRequestText, setReviewComments, splitPath, useReviewComments } from '@app/lib/review.js';
import { Busy, ConfirmSheet, ErrorState, Icon, LoadingLine, Sheet, SheetFooter, errorText } from './parts.jsx';

export const ReviewContext = createContext(null);
/** 변경 사항 시트를 여는 함수({ scope?, turn? }, turn: 그 차례 기록 줄 번호). 시트가 없는 자리(시험·미리보기)에서는 null. */
export const useReviewOpen = () => useContext(ReviewContext);

const sideOf = (r) => (r.kind === 'del' ? 'old' : 'new');
const lineOf = (r) => (r.kind === 'del' ? r.old : r.new || r.old);
const lineKey = (path, side, line) => `${path}:${side}:${line}`;

/** 답 끝의 "파일 N개 바뀜" 줄: 누르면 그 차례의 변경 사항(조각이 없으면 커밋하지 않은 변경)을 열어요. */
export function ChangedRow({ e, between = 0, more = null }) {
  const { t } = useT();
  const open = useReviewOpen();
  const [shown, setShown] = useState(false);
  // 차례 사이에 바뀐 파일(설계 agent-activity D2)을 이 답의 수에 더해요. 그 파일은 차례 범위에 없어서 섞이면 커밋하지 않은 변경 전체로 열어요.
  const label = t('mobile.aiParts.changedFiles', { n: (Number(e.changed) || 0) + between });
  const go = open ? <button type="button" className="link-btn ai-changed-go" aria-label={t('review.open')} onClick={() => open(e.id && !between ? { scope: 'turn', turn: e.id } : { scope: 'uncommitted' })}>{t('review.review')}</button> : null;
  if (!more) return <p className="ai-tag-line ai-changed"><span>{label}</span>{go}</p>;
  return (
    <div className="ai-changed-box">
      <p className="ai-tag-line ai-changed">
        <button type="button" className="ai-changed-more" aria-expanded={shown} onClick={() => setShown(!shown)}><span>{label}</span><Icon.Chevron open={shown} size={12} /></button>
        {go}
      </p>
      {shown ? <div className="ai-changed-between"><p className="ai-changed-between-head">{t('ai.tasks.between')}</p>{more}</div> : null}
    </div>
  );
}

// 폰이 볼 수 있는 까닭: Mac 이 이 요청을 모르면(옛 Mac) 업데이트 안내, 그 밖에는 Mac 이 준 오류 글
// 못 불러온 까닭 한 줄: 화면에는 중립 빈 화면(ErrorState), 이 글과 ↻ 는 앱 맨 위 안내 띠에 올라가요.
export const problemText = (e, t) => (e?.code === 'bad_op' ? t('mobile.review.macOld') : errorText(e, t('review.failed')));

/**
 * 시트. req: 열림 요청({ scope, turn?, n })이고 닫히면 null. scope: { kind:'solo', key } | { kind:'room', roomId }
 * send(text): 폰의 보통 보내기 · ready: 보낼 수 있는지(Mac 이 꺼져 있지 않음) · toast(text, tone)
 */
export function ReviewSheet({ req, onClose, remote, scope, send, ready = true, toast }) {
  const { t } = useT();
  const last = useRef(req);
  if (req) last.current = req; // 닫히는 움직임 동안은 마지막 내용을 그대로 둠
  const shown = req || last.current;
  return (
    <Sheet open={!!req} onClose={onClose} title={t('review.title')}>
      {shown ? <ReviewBody key={shown.n} req={shown} remote={remote} scope={scope} send={send} ready={ready} toast={toast} onClose={onClose} /> : null}
    </Sheet>
  );
}

function ReviewBody({ req, remote, scope, send, ready, toast, onClose }) {
  const { t } = useT();
  const commentKey = scope.kind === 'solo' ? `solo:${scope.key}` : `room:${scope.roomId}`;
  const comments = useReviewComments(commentKey);
  const [sc, setSc] = useState(REVIEW_SCOPES.includes(req.scope) ? req.scope : 'uncommitted');
  const [folder, setFolder] = useState(0);
  const [base, setBase] = useState('');
  const [list, setList] = useState({ loading: true }); // { loading } | { error } | { res }
  const [folders, setFolders] = useState([]);
  const [file, setFile] = useState(null); // 보고 있는 파일(목록 줄)
  const [diff, setDiff] = useState(null); // { loading } | { error } | { res }
  const [draft, setDraft] = useState(null); // 쓰는 중인 줄 의견 { path, line, side }
  const [askClear, setAskClear] = useState(false); // [모두 지우기] 확인(C-007, Mac 리뷰 칸과 같은 글): 여러 줄 의견이 한 번에 사라져 되돌릴 수 없어요
  const seq = useRef(0);
  // 이번 차례는 파일 이름이 아니라 그 차례의 기록 번호로 물어요(Mac 이 자기 기록에서 실제 경로를 찾음). 열 때 차례가 없으면 이번 차례 범위는 빈 목록.
  const reqOf = useCallback((extra = {}) => ({ folder, scope: sc, ...(sc === 'turn' && req.turn ? { turn: req.turn } : {}), ...(sc === 'branch' && base ? { base } : {}), ...extra }), [folder, sc, base, req.turn]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(async () => {
    const n = ++seq.current;
    setList({ loading: true });
    try {
      const res = await remote.review.list(scope, reqOf());
      if (n !== seq.current) return;
      if (res?.folders?.length) setFolders(res.folders);
      setList({ res });
    } catch (e) {
      if (n === seq.current) setList({ error: e });
    }
  }, [remote, scope, reqOf]);
  useEffect(() => { setFile(null); setDiff(null); setDraft(null); load(); }, [sc, folder, base, req.turn]); // eslint-disable-line react-hooks/exhaustive-deps

  const openFile = async (f) => {
    setFile(f);
    setDraft(null);
    setDiff({ loading: true });
    try { setDiff({ res: await remote.review.diff(scope, reqOf({ path: f.path })) }); } catch (e) { setDiff({ error: e }); }
  };

  const folderName = folders[folder]?.name || '';
  const multi = folders.length > 1;
  const res = list.res;
  const branchBases = sc === 'branch' && res?.git ? res.bases || [] : [];
  const sendAll = async () => {
    await send(reviewRequestText(comments, t, { folders: folders.length || 1 }));
    setReviewComments(commentKey, []);
    toast?.(t('review.sent'));
    onClose();
  };

  const clearText = splitConfirmTitle(t('review.tray.askClear', { n: comments.length })); // 질문(제목)과 '되돌릴 수 없어요'(안내)를 나눠요(RoomDetails 의 확인 시트와 같음)
  return (
    <div className="rv">
      {file ? (
        <div className="rv-filehead">
          <button type="button" className="rv-back" onClick={() => { setFile(null); setDraft(null); }}><Icon.Left size={16} />{t('mobile.review.back')}</button>
          <span className="rv-filename mono" title={file.path}>{file.path}</span>
        </div>
      ) : (
        <ScopeBar sc={sc} onScope={setSc} folders={folders} folder={folder} onFolder={setFolder} bases={branchBases} base={res?.base || ''} onBase={setBase} />
      )}
      <div className="rv-scroll">
        {file ? <FileDiff file={file} state={diff} path={file.path} folderName={multi ? folderName : ''} folder={folder} comments={comments} draft={draft} setDraft={setDraft} commentKey={commentKey} onRetry={() => openFile(file)} />
          : <ListView list={list} sc={sc} onOpen={openFile} onRetry={load} />}
      </div>
      <ConfirmSheet open={askClear && comments.length > 0} onClose={() => setAskClear(false)} title={clearText.q} note={clearText.sub} danger
        onConfirm={() => { setReviewComments(commentKey, []); setDraft(null); setAskClear(false); }} />
      {comments.length ? <SheetFooter><Tray comments={comments} ready={ready} onSend={sendAll} onClear={() => setAskClear(true)} onRemove={(id) => removeReviewComment(commentKey, id)} toast={toast} /></SheetFooter> : null}
    </div>
  );
}

/** 파일 목록 칸: 불러오는 중·오류·폴더 없음·저장소 아님·빈 목록·파일 줄 */
export function ListView({ list, sc, onOpen, onRetry }) {
  const { t } = useT();
  const res = list.res;
  const files = res?.git ? res.files || [] : [];
  const bases = sc === 'branch' && res?.git ? res.bases || [] : [];
  if (list.loading) return <p className="rv-hint" role="status" aria-busy="true"><LoadingLine active text={t('review.loading')} /></p>;
  if (list.error) return <ErrorState text={problemText(list.error, t)} onRetry={onRetry} />;
  if (res?.none) return <p className="rv-hint">{res.why === 'unconfirmed' ? t('mobile.review.unconfirmed') : t('review.noFolder')}</p>;
  if (!res?.git) return <p className="rv-hint rv-notgit"><Icon.Info size={15} /><span>{t('review.notGit')}</span></p>;
  return (
    <>
      {sc === 'branch' && !bases.length ? <p className="rv-hint">{t('review.noBase')}</p> : null}
      {res.reason === 'turn_unknown' ? <p className="rv-hint">{t('mobile.review.turnGone')}</p> : files.length ? (
        <>
          <p className="rv-total">{t('review.files', { n: files.length })}<span className="ai-diff-n"><span className="add">+{num(res.added)}</span> <span className="del">−{num(res.removed)}</span></span>{res.branch ? <span className="rv-branch mono"><Icon.Branch size={12} />{res.branch}</span> : null}</p>
          <ul className="rv-files">{files.map((f) => <li key={f.path}><FileRow f={f} staged={f.staged && sc === 'uncommitted'} onOpen={() => onOpen(f)} /></li>)}</ul>
        </>
      ) : (sc === 'branch' && !bases.length) ? null : <p className="rv-hint">{t(`review.empty.${sc}`)}</p>}
      {res.more > 0 ? <p className="rv-hint">{t('review.more', { n: num(res.more) })}</p> : null}
    </>
  );
}

/** 범위 · 폴더(여럿일 때) · 기준 브랜치를 고르개 한 줄로(B7: 칸 나눔이 화면 밖으로 잘리던 것 → 고르개 ⌄) */
export function ScopeBar({ sc, onScope, folders, folder, onFolder, bases, base, onBase }) {
  const { t } = useT();
  return (
    <div className="rv-bar rv-pick">
      <label className="rv-select"><Icon.Layers size={15} /><select value={sc} aria-label={t('review.scope.label')} onChange={(e) => onScope(e.target.value)}>{REVIEW_SCOPES.map((s) => <option key={s} value={s}>{t(`review.scope.${s}`)}</option>)}</select></label>
      {folders.length > 1 ? <label className="rv-select"><Icon.Folder size={15} /><select value={folder} aria-label={t('review.folder')} onChange={(e) => onFolder(Number(e.target.value))}>{folders.map((f, i) => <option key={i} value={i}>{f.name}</option>)}</select></label> : null}
      {bases.length ? <label className="rv-select"><Icon.Branch size={15} /><select value={base} aria-label={t('review.base')} onChange={(e) => onBase(e.target.value)}>{bases.map((b) => <option key={b} value={b}>{b}</option>)}</select></label> : null}
    </div>
  );
}

export function FileRow({ f, staged, onOpen }) {
  const { t } = useT();
  const { dir, name } = splitPath(f.path);
  const inert = inertFile(f);
  const badges = [...fileBadges(f), ...(staged ? ['staged'] : [])];
  return (
    <button type="button" className="rv-file" disabled={inert} onClick={onOpen} title={f.old ? t('review.renamedFrom', { old: f.old }) : f.path}>
      <span className="rv-path"><b>{name}</b>{dir ? <span className="rv-dir">{dir}</span> : null}</span>
      {badges.map((b) => <span key={b} className={`rv-badge ${b}`}>{t(`review.state.${b}`)}</span>)}
      {inert ? null : <span className="ai-diff-n"><span className="add">+{f.added}</span> <span className="del">−{f.removed}</span></span>}
      {inert ? null : <Icon.Chevron size={14} className="rv-go" />}
    </button>
  );
}

// 파일 하나의 diff: 줄 번호(옛·새)·+/−·글. 줄을 누르면 그 아래에 의견 쓰는 칸이 열려요(지운 줄은 옛 줄 번호로).
export function FileDiff({ file, state, path, folderName, folder, comments, draft, setDraft, commentKey, onRetry }) {
  const { t } = useT();
  const byLine = useMemo(() => {
    const m = new Map();
    for (const c of comments) if (c.path === path && c.folder === folder) { const k = lineKey(c.path, c.side, c.line); m.set(k, [...(m.get(k) || []), c]); }
    return m;
  }, [comments, path, folder]);
  if (!state || state.loading) return <p className="rv-hint" role="status" aria-busy="true"><LoadingLine active text={t('review.loading')} /></p>;
  if (state.error) return <ErrorState text={problemText(state.error, t)} onRetry={onRetry} />;
  const d = state.res;
  const parts = (d.parts || []).filter((p) => p.hunks.length);
  if (d.tooLarge) return <p className="rv-hint">{t('mobile.review.tooLargePhone')}</p>;
  if (d.nested || d.dir || d.unreadable) return <p className="rv-hint">{t(`review.state.${d.nested ? 'nested' : d.dir ? 'dir' : 'unreadable'}`)}</p>;
  if (d.binary && !parts.length) return <p className="rv-hint">{t('review.binaryNote')}</p>;
  if (!parts.length) return <p className="rv-hint">{t('review.noLines')}</p>;
  const pick = (r) => { if (r.kind === 'meta' || r.kind === 'hunk' || !(r.new || r.old)) return; setDraft({ path, line: lineOf(r), side: sideOf(r) }); };
  return (
    <div className="rv-diff">
      {parts.map((p) => (
        <section key={p.part} className={`rv-part ${p.part}`}>
          {d.parts.length > 1 ? <h3 className="rv-part-label">{t(`review.part.${p.part}`)}</h3> : null}
          {p.hunks.map((h, hi) => {
            const { rows, numbered } = diffRows(hunkText(h));
            return (
              <div key={hi} className={`rv-code selectable${numbered ? ' numbered' : ''}`} role="table" aria-label={t('ai.parts.diffLabel')} data-hscroll>
                {rows.map((r, i) => {
                  if (r.kind === 'hunk') return i === 0 && !r.text ? null : <div key={i} className="rv-row hunk" role="row"><span className="rv-gut" aria-hidden="true">⋯</span><span className="rv-text">{r.text}</span></div>;
                  const k = lineKey(path, sideOf(r), lineOf(r));
                  const here = byLine.get(k);
                  const editing = draft && lineKey(draft.path, draft.side, draft.line) === k;
                  return (
                    <React.Fragment key={i}>
                      <div className={`rv-row ${r.kind}${editing ? ' picked' : ''}`} role="row">
                        <button type="button" className="rv-line" disabled={r.kind === 'meta'} aria-label={t('review.comment.label', { path, line: lineOf(r) })} onClick={() => pick(r)}>
                          {numbered ? <span className="rv-gut" aria-hidden="true">{r.old || ''}</span> : null}
                          {numbered ? <span className="rv-gut" aria-hidden="true">{r.new || ''}</span> : null}
                          <span className="rv-mark" aria-hidden="true">{r.kind === 'add' ? '+' : r.kind === 'del' ? '−' : ''}</span>
                          <span className="rv-text">{r.text || '​'}</span>
                        </button>
                      </div>
                      {here || editing ? (
                        <div className="rv-notes">
                          {here?.map((c) => (
                            <div key={c.id} className="rv-note">
                              <Icon.Chat size={14} /><span className="rv-note-text selectable">{c.text}</span>
                              <button type="button" className="rv-x" aria-label={t('review.comment.remove')} onClick={() => removeReviewComment(commentKey, c.id)}><Icon.Close size={14} /></button>
                            </div>
                          ))}
                          {editing ? <NoteEditor label={t('review.comment.label', { path, line: draft.line })} onCancel={() => setDraft(null)} onSave={(text) => { addReviewComment(commentKey, { folder, folderName, path, line: draft.line, side: draft.side, text }); setDraft(null); }} /> : null}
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

function NoteEditor({ label, onSave, onCancel }) {
  const { t } = useT();
  const [text, setText] = useState('');
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); ref.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  return (
    <div className="rv-edit">
      <textarea ref={ref} rows={2} value={text} aria-label={label} placeholder={t('review.comment.placeholder')} onChange={(e) => setText(e.target.value)} />
      <div className="rv-edit-actions">
        <button type="button" className="btn sm" onClick={onCancel}>{t('review.comment.cancel')}</button>
        <button type="button" className="btn sm primary" disabled={!text.trim()} onClick={() => onSave(text.trim())}>{t('review.comment.save')}</button>
      </div>
    </div>
  );
}

// 아래 의견 칸: "의견 2개"(누르면 목록) · 모두 지우기 · 보내기
export function Tray({ comments, ready, onSend, onClear, onRemove, toast }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="rv-tray" role="region" aria-label={t('review.tray.label')}>
      {open ? (
        <ul className="rv-tray-list">
          {comments.map((c) => (
            <li key={c.id}>
              <span className="rv-tray-where mono">{`${c.folderName ? `${c.folderName}/` : ''}${c.path}:${c.line}`}</span>
              <span className="rv-tray-text">{c.text}</span>
              <button type="button" className="rv-x" aria-label={t('review.comment.remove')} onClick={() => onRemove(c.id)}><Icon.Close size={14} /></button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="rv-tray-bar">
        <button type="button" className="rv-tray-count" aria-expanded={open} onClick={() => setOpen(!open)}><Icon.Chat size={15} />{t('review.tray.count', { n: comments.length })}<Icon.ChevronUp size={14} className={open ? 'open' : ''} /></button>
        <button type="button" className="link-btn" onClick={onClear}>{t('review.tray.clear')}</button>
        <Busy className="btn sm primary" disabled={!ready} onClick={onSend} onError={(e) => toast?.(errorText(e, t('review.failed')), 'bad')}>{t('review.tray.send')}</Busy>
      </div>
      {/* [보내기]가 꺼진 까닭(ready = Mac 이 켜져 있음, AiParts.jsx): 쓴 의견은 남아 있고 Mac 이 켜지면 보낼 수 있어요(C-007) */}
      {!ready ? <p className="rv-tray-off" role="status">{t('mobile.aiHome.whenMacOn')}</p> : null}
    </div>
  );
}
