// 변경 사항 창: Codex 앱의 검토 창·Claude 앱의 Changes 창처럼 바뀐 파일과 diff 를 보고, 스테이지·되돌리기·줄 의견을 하는 오른쪽 칸.
// 홈의 작업은 작업 정보 칸(SessionInfo, ⌘I)과 같은 자리에 둘 중 하나만 열리고(dock·좁으면 overlay), 채널 작업 공간은 창 위에 넓게 덮는 시트(sheet)로 엽니다.
// git 은 메인 프로세스가 그 범위의 폴더에서만 돌리고(electron/gitReview.mjs, api.reviewList·reviewDiff·reviewAct), 이 창은 폴더 번호·경로·묶음 번호·지문만 보냅니다.
// 되돌리기는 메인의 확인 창을 거칩니다. 줄 의견은 범위마다 기억했다가(lib/review.js) 한 번에 평범한 글로 보냅니다(일하는 중이면 줄을 섬).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BusyButton, Confirm, Icon, IconButton, LoadingText, Menu, MenuItem, Select, SplitHandle, useEscape } from '../ui.jsx';
import { MiniSeg } from './MiniSeg.jsx';
import FilePreview from './FilePreview.jsx';
import { DiffCount, DiffText } from './AiParts.jsx';
import { useT } from '../lib/i18n.jsx';
import { num } from '../lib/format.js';
import { REVIEW_CAN, REVIEW_SCOPES, REVIEW_SHORTCUT, REVIEW_W, addReviewComment, clampReviewWidth, fileActions, fileBadges, hunkText, inertFile, readReviewWidth, removeReviewComment, reviewRequestText, setReviewComments, splitPath, turnFiles, useReviewComments, writeReviewWidth } from '../lib/review.js';
import PullRefresh from './PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import './review.css';

const AUTO_OPEN = 6; // 파일이 이만큼 이하면 처음에 모두 펼쳐 diff 를 보여 줘요
const FOCUS_GAP = 1500; // 창으로 돌아올 때 다시 읽는 최소 간격

const fileKey = (folder, path) => `${folder}:${path}`;
// 범위마다 마지막으로 본 모습(목록·펼침·diff): 창을 다시 열거나 다른 작업에 다녀오면 빈 화면 대신 이것부터 보이고 곧 다시 읽어요.
const lastView = new Map();
const lineKey = (folder, path, side, line) => `${folder}:${path}:${side}:${line}`;
const sideOf = (r) => (r.kind === 'del' ? 'old' : 'new');
const lineOf = (r) => (r.kind === 'del' ? r.old : r.new || r.old);
// "\ No newline at end of file" 줄은 보이지 않아요(지문에는 들어감)
const shownLines = (h) => ({ ...h, lines: (h.lines || []).filter((l) => !l.startsWith('\\')) });

/**
 * api: 그 범위의 통로(lib/aiBackend.js) · scopeKey: 범위 이름(줄 의견을 범위마다 기억) · request: 연 요청({ scope, files }, lib/review.js)
 * entries·live: 이번 차례 파일(바뀐 파일 카드와 같은 계산) · working: 일하는 중(끝나면 다시 읽음) · ready: 의견을 보낼 수 있는지
 * mode: 'dock'(나란히) | 'overlay'(좁은 창에서 겹침) | 'sheet'(채널 작업 공간 위를 넓게 덮음)
 * initial: 처음 보일 모습({ scope, folder, base, data, open: [키], diffs: [[키, diff]] }). 없으면 이 범위에서 마지막으로 본 모습.
 */
export default function ReviewPane({ api, scopeKey, request = null, entries, live, working = false, ready = true, offText = '', mode = 'dock', escActive = true, initial = null, onClose, onToast }) {
  const { t } = useT();
  const seed = useMemo(() => initial || lastView.get(scopeKey) || null, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [scope, setScope] = useState(request?.scope || seed?.scope || 'uncommitted');
  const [folder, setFolder] = useState(seed?.folder || 0);
  const [base, setBase] = useState(seed?.base || '');
  const [data, setData] = useState(seed && (seed.scope || 'uncommitted') === (request?.scope || seed.scope || 'uncommitted') ? seed.data || null : null); // { folders, groups: [{ folder, name, path, res }] } | { error }
  const dataRef = useRef(data);
  dataRef.current = data;
  const scrollRef = useRef(null);
  // 창으로 돌아올 때 다시 읽기는 아래 onFocus 가 맡아 다시 보일 때 읽기(staleMs)는 끄고, 당기기·⌘R 만 이 훅이 받아요.
  const pull = usePullRefresh(() => load({ pull: true }), { scrollRef, staleMs: 0 });
  const [open, setOpen] = useState(() => new Set(seed?.open || []));
  const [diffs, setDiffs] = useState(() => new Map(seed?.diffs || []));
  const [draft, setDraft] = useState(null); // 쓰는 중인 줄 의견 { folder, folderName, path, line, side }
  const [viewing, setViewing] = useState(null);
  const [askClear, setAskClear] = useState(false); // [모두 지우기] 확인(C-007): 여러 줄 의견이 한 번에 사라져 되돌릴 수 없어요
  const [width, setWidth] = useState(() => readReviewWidth(globalThis.localStorage));
  const comments = useReviewComments(scopeKey);
  const loadSeq = useRef(0);
  const opened = useRef(new Set()); // 처음 펼침을 한 범위(다시 읽을 때는 사람이 고른 펼침을 그대로 둠)
  const openRef = useRef(open);
  openRef.current = open;
  useEscape(() => onClose?.(), mode !== 'dock' && !!onClose && escActive, 0);

  // 새로 연 요청(다른 차례의 [검토] 등)이면 그 범위로
  useEffect(() => { if (request?.scope) setScope(request.scope); }, [request?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const turn = useMemo(() => request?.files || turnFiles(entries, live), [request?.files, entries, live]);
  const turnPaths = useMemo(() => turn.map((f) => f.path).filter(Boolean).slice(0, 200), [turn]);
  const turnId = turnPaths.join('\n');
  const reqOf = useCallback((idx) => ({ folder: idx, scope, ...(scope === 'turn' ? { paths: turnPaths } : {}), ...(scope === 'branch' && base ? { base } : {}) }), [scope, base, turnId]); // eslint-disable-line react-hooks/exhaustive-deps

  const readDiff = useCallback(async (g, path) => {
    const key = fileKey(g, path);
    setDiffs((cur) => new Map(cur).set(key, { loading: true, ...(cur.get(key)?.parts ? { parts: cur.get(key).parts } : {}) }));
    let out;
    try { out = await api.reviewDiff({ ...reqOf(g), path }); } catch (e) { out = { error: e?.message || t('review.failed') }; }
    setDiffs((cur) => new Map(cur).set(key, out));
  }, [api, reqOf, t]);

  // pull: 당기기·⌘R 이 부른 읽기(U-041). 실패하면 보이는 목록을 그대로 두고 throw 해 앱 맨 위 안내 띠(↻)로 알려요.
  const load = useCallback(async ({ pull = false } = {}) => {
    const n = ++loadSeq.current;
    let next;
    try {
      const first = await api.reviewList(reqOf(scope === 'turn' ? 0 : folder));
      const folders = first?.folders || [];
      if (scope === 'turn') {
        const rest = await Promise.all(folders.slice(1).map((_, i) => api.reviewList(reqOf(i + 1)).catch((e) => ({ git: false, error: e?.message }))));
        next = { folders, groups: [first, ...rest].map((res, i) => ({ folder: i, name: folders[i]?.name || '', path: folders[i]?.path || '', res })) };
      } else {
        next = { folders, groups: [{ folder, name: folders[folder]?.name || '', path: folders[folder]?.path || '', res: first }] };
      }
    } catch (e) {
      if (pull && dataRef.current && !dataRef.current.error) throw e;
      next = { error: e?.message || t('review.failed') };
    }
    if (n !== loadSeq.current) return;
    setData(next);
    if (next.error) return;
    // 펼친 파일: 처음 연 범위는 파일이 적으면 모두, 그 뒤로는 사람이 고른 그대로(목록에서 사라진 것은 뺌)
    const all = next.groups.flatMap((g) => (g.res?.git ? g.res.files.filter((f) => !inertFile(f)).map((f) => fileKey(g.folder, f.path)) : []));
    const id = `${scope}:${folder}:${base}`;
    let want = new Set([...openRef.current].filter((k) => all.includes(k)));
    if (!opened.current.has(id)) { opened.current.add(id); if (all.length <= AUTO_OPEN) want = new Set(all); }
    setOpen(want);
    setDiffs(new Map());
    for (const k of want) { const i = k.indexOf(':'); readDiff(Number(k.slice(0, i)), k.slice(i + 1)); }
  }, [api, reqOf, scope, folder, base, readDiff, t]);

  const first = useRef(true);
  useEffect(() => { if (!first.current) setData(null); first.current = false; if (!initial) load(); }, [scope, folder, base, turnId, api]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (data && !data.error) lastView.set(scopeKey, { scope, folder, base, data, open: [...open], diffs: [...diffs].filter(([, d]) => d?.parts) }); }, [data, open, diffs]); // eslint-disable-line react-hooks/exhaustive-deps
  // 차례가 끝나면 다시 읽어요(진행 → 기록)
  const wasWorking = useRef(working);
  useEffect(() => { if (wasWorking.current && !working) load(); wasWorking.current = working; }, [working]); // eslint-disable-line react-hooks/exhaustive-deps
  // 창으로 돌아오면(다른 앱에서 파일을 고쳤을 수 있음) 다시 읽어요
  useEffect(() => {
    let last = Date.now();
    const onFocus = () => { if (Date.now() - last > FOCUS_GAP) { last = Date.now(); load(); } };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  const toggleFile = (g, path) => {
    const key = fileKey(g, path);
    setOpen((cur) => { const next = new Set(cur); if (next.has(key)) next.delete(key); else { next.add(key); if (!diffs.get(key)?.parts) readDiff(g, path); } return next; });
  };

  async function act(g, body) {
    try {
      const r = await api.reviewAct({ ...reqOf(g), ...body });
      if (r?.cancelled) return;
    } catch (e) {
      if (e?.code !== 'cancelled') onToast?.(e?.message || t('review.failed'), null, 'error');
    }
    await load();
  }

  // 줄 의견
  const can = REVIEW_CAN[scope];
  const multi = (data?.folders?.length || 0) > 1;
  const byLine = useMemo(() => {
    const m = new Map();
    for (const c of comments) { const k = lineKey(c.folder, c.path, c.side, c.line); m.set(k, [...(m.get(k) || []), c]); }
    return m;
  }, [comments]);
  const commentFor = (g, folderName, path) => ({
    label: (r) => t('review.comment.add'),
    add: (r) => setDraft({ folder: g, folderName, path, line: lineOf(r), side: sideOf(r) }),
    below: (r) => {
      const k = lineKey(g, path, sideOf(r), lineOf(r));
      const list = byLine.get(k);
      const editing = draft && lineKey(draft.folder, draft.path, draft.side, draft.line) === k;
      if (!list && !editing) return null;
      return (
        <div className="review-notes">
          {list?.map((c) => (
            <div key={c.id} className="review-note">
              <Icon.Chat size={13} /><span className="review-note-text selectable">{c.text}</span>
              <IconButton label={t('review.comment.remove')} onClick={() => removeReviewComment(scopeKey, c.id)}><Icon.Close size={12} /></IconButton>
            </div>
          ))}
          {editing && <NoteEditor label={t('review.comment.label', { path, line: draft.line })} onCancel={() => setDraft(null)} onSave={(text) => { addReviewComment(scopeKey, { ...draft, text }); setDraft(null); }} />}
        </div>
      );
    },
  });

  async function sendComments() {
    const text = reviewRequestText(comments, t, { folders: data?.folders?.length || 1 });
    try {
      await api.chat(text, [], undefined);
      setReviewComments(scopeKey, []);
      onToast?.(t('review.sent'));
    } catch (e) {
      if (e?.code !== 'cancelled') onToast?.(e?.message || t('review.failed'), null, 'error');
    }
  }

  const groups = data?.groups || [];
  const gitGroups = groups.filter((g) => g.res?.git);
  const files = gitGroups.flatMap((g) => g.res.files);
  const total = { n: files.length, added: files.reduce((s, f) => s + f.added, 0), removed: files.reduce((s, f) => s + f.removed, 0) };
  const notGit = !!data && !data.error && groups.length > 0 && !gitGroups.length && !groups.some((g) => g.res?.none);
  const noFolder = !!data && !data.error && (!groups.length || groups.every((g) => g.res?.none));
  const one = gitGroups.length === 1 ? gitGroups[0] : null; // "모두 …" 단추는 폴더 하나일 때만(폴더마다 따로 묻지 않게)
  const branchRes = scope === 'branch' ? groups[0]?.res : null;
  // 이번 차례 파일 가운데 지금 바뀐 내용이 없는 것(커밋했거나 되돌림)
  const turnClean = useMemo(() => {
    if (scope !== 'turn' || !gitGroups.length) return 0;
    const shown = new Set(gitGroups.flatMap((g) => g.res.files.map((f) => `${g.path.replace(/\/$/, '')}/${f.path}`)));
    return turn.filter((f) => f.path && !shown.has(f.path)).length;
  }, [scope, data, turn]); // eslint-disable-line react-hooks/exhaustive-deps

  const resize = (w) => { const c = clampReviewWidth(w); setWidth(c); return c; };
  const style = mode === 'sheet' ? undefined : { width };

  return (
    <aside className={`review review-${mode}`} aria-label={t('review.title')} style={style}>
      {mode !== 'sheet' && <SplitHandle width={width} min={REVIEW_W.min} max={REVIEW_W.max} side="right" label={t('review.title')} onResize={resize} onCommit={(w) => writeReviewWidth(globalThis.localStorage, w)} onReset={() => { setWidth(REVIEW_W.def); writeReviewWidth(globalThis.localStorage, REVIEW_W.def); }} />}
      <div className="review-head drag">
        <h2>{t('review.title')}</h2>
        {total.n > 0 && <span className="review-total">{t('review.files', { n: total.n })}<DiffCount added={total.added} removed={total.removed} /></span>}
        <span className="grow" />
        <div className="review-head-tools no-drag">
          <IconButton label={t('review.close')} shortcut={REVIEW_SHORTCUT} onClick={onClose}><Icon.Close size={16} /></IconButton>
        </div>
      </div>
      <div className="review-bar">
        <MiniSeg className="review-scopes" value={scope} onChange={setScope} label={t('review.scope.label')} options={REVIEW_SCOPES.map((s) => ({ value: s, label: t(`review.scope.${s}`), title: t(`review.scope.${s}`) }))} />
        {(multi && scope !== 'turn') || (branchRes?.git && branchRes.bases?.length) || (one && (can.stage || can.unstage || can.revert) && one.res.files.length) ? (
          <div className="review-tools">
            {multi && scope !== 'turn' && <Select size="sm" value={String(folder)} onChange={(v) => setFolder(Number(v))} aria-label={t('review.folder')} icon={<Icon.Folder size={14} />} options={data.folders.map((f, i) => ({ value: String(i), label: f.name }))} />}
            {branchRes?.git && branchRes.bases?.length > 0 && <Select size="sm" value={branchRes.base} onChange={setBase} aria-label={t('review.base')} icon={<Icon.Branch size={14} />} options={branchRes.bases.map((b) => ({ value: b, label: b }))} />}
            <span className="grow" />
            {one && can.stage && one.res.files.some((f) => f.unstaged) && <BusyButton className="btn sm text" onClick={() => act(one.folder, { action: 'stageAll' })}>{t('review.stageAll')}</BusyButton>}
            {one && scope === 'staged' && one.res.files.length > 0 && <BusyButton className="btn sm text" onClick={() => act(one.folder, { action: 'unstageAll' })}>{t('review.unstageAll')}</BusyButton>}
            {one && can.revert && one.res.files.length > 0 && <BusyButton className="btn sm text review-danger" onClick={() => act(one.folder, { action: 'revertAll' })}>{t('review.revertAll')}</BusyButton>}
          </div>
        ) : null}
      </div>
      {/* 새로고침은 단추 대신 이 칸 맨 위에서 더 당기기·⌘R(U-041) */}
      <div className="review-scroll" ref={scrollRef}>
        <PullRefresh pull={pull} />
        {!data ? <p className="review-hint"><LoadingText text={t('review.loading')} /></p>
          : data.error ? <p className="review-hint">{data.error}</p>
          : noFolder ? <p className="review-hint">{t('review.noFolder')}</p>
          : notGit ? (
            <>
              <p className="review-hint review-notgit"><Icon.Info size={14} /><span>{t('review.notGit')}</span></p>
              {turn.length > 0 && <p className="review-hint">{t('review.notGitTurn')}</p>}
              {turn.map((f) => <TurnFile key={f.key || f.path || f.file} f={f} comment={commentFor(-1, '', f.file)} />)}
            </>
          ) : (
            <>
              {scope === 'branch' && branchRes?.git && !branchRes.bases?.length && <p className="review-hint">{t('review.noBase')}</p>}
              {scope === 'branch' && branchRes?.git && branchRes.bases?.length > 0 && <p className="review-hint review-quiet">{t('review.readOnly')}</p>}
              {groups.map((g) => (
                <section key={g.folder} className="review-group" aria-label={g.name}>
                  {scope === 'turn' && multi && <h3 className="review-folder"><Icon.Folder size={13} />{g.name}</h3>}
                  {!g.res?.git ? (scope === 'turn' && multi ? <p className="review-hint">{g.res?.error || t('review.notGit')}</p> : null)
                    : !g.res.files.length ? <p className="review-hint">{t(`review.empty.${scope}`)}</p>
                    : g.res.files.map((f) => (
                      <FileBlock key={f.path} f={f} g={g} can={can} open={open.has(fileKey(g.folder, f.path))} diff={diffs.get(fileKey(g.folder, f.path))}
                        onToggle={() => toggleFile(g.folder, f.path)} onAct={(body) => act(g.folder, body)} onOpenFile={g.path ? () => setViewing({ id: `${g.path.replace(/\/$/, '')}/${f.path}`, name: splitPath(f.path).name }) : null}
                        comment={commentFor(g.folder, multi ? g.name : '', f.path)} />
                    ))}
                  {g.res?.more > 0 && <p className="review-hint">{t('review.more', { n: num(g.res.more) })}</p>}
                </section>
              ))}
              {turnClean > 0 && <p className="review-hint review-quiet">{t('review.turnClean', { n: turnClean })}</p>}
            </>
          )}
      </div>
      {comments.length > 0 && (
        <div className="review-tray" role="region" aria-label={t('review.tray.label')}>
          <Icon.Chat size={14} />
          <span className="review-tray-count">{t('review.tray.count', { n: comments.length })}</span>
          <span className="grow" />
          <button type="button" className="btn sm text" onClick={() => setAskClear(true)}>{t('review.tray.clear')}</button>
          <BusyButton className="btn sm primary" disabled={!ready} onClick={sendComments}>{t('review.tray.send')}</BusyButton>
        </div>
      )}
      {/* [보내기]가 꺼진 까닭 한 줄(입력칸이 꺼질 때 보이는 것과 같은 글, 폰 리뷰의 '맥이 켜지면'과 같은 자리). 쓴 의견은 그대로 남아요 */}
      {comments.length > 0 && !ready && <p className="review-tray-off" role="status">{offText || t('ai.chat.off')}</p>}
      {askClear && comments.length > 0 && <Confirm title={t('review.tray.askClear', { n: comments.length })} danger onClose={() => setAskClear(false)}
        onConfirm={() => { setReviewComments(scopeKey, []); setDraft(null); setAskClear(false); }} />}
      {viewing && <FilePreview file={viewing} source={api.folder} onClose={() => setViewing(null)} onToast={onToast} />}
    </aside>
  );
}

// 파일 하나: 머리 줄(펼치기 · 경로 · 상태 · +/− · 동작)과 펼치면 묶음마다 diff
function FileBlock({ f, g, can, open, diff, onToggle, onAct, onOpenFile, comment }) {
  const { t } = useT();
  const { dir, name } = splitPath(f.path);
  const badges = fileBadges(f);
  // 동작이 둘 이상이면 넓은 칸에서는 모두 줄에, 좁은 칸에서는 첫 동작만 보이고 나머지는 ⋯ 메뉴(review.css 의 container query)
  const actions = fileActions(f, can, !!onOpenFile);
  const [more, setMore] = useState(null);
  const label = { stage: t('review.stage'), unstage: t('review.unstage'), revert: t('review.revert'), open: t('review.openFile') };
  const act = {
    stage: () => onAct({ action: 'stage', path: f.path }), unstage: () => onAct({ action: 'unstage', path: f.path }),
    revert: () => onAct({ action: 'revert', path: f.path }), open: () => onOpenFile(),
  };
  const run = {
    stage: <BusyButton key="stage" className="link-btn" onClick={act.stage}>{label.stage}</BusyButton>,
    unstage: <BusyButton key="unstage" className="link-btn" onClick={act.unstage}>{label.unstage}</BusyButton>,
    revert: <BusyButton key="revert" className="link-btn review-danger" onClick={act.revert}>{label.revert}</BusyButton>,
    open: <button key="open" type="button" className="link-btn" onClick={onOpenFile}>{label.open}</button>,
  };
  const inert = inertFile(f); // 하위 저장소·묶인 폴더·이름을 읽을 수 없는 파일: 보여 주기만(펼치기·동작 없음)
  return (
    <div className={`review-file${open ? ' open' : ''}`}>
      <div className="review-file-head">
        <button type="button" className="review-file-btn" aria-expanded={inert ? undefined : open} disabled={inert} onClick={onToggle} title={f.old ? t('review.renamedFrom', { old: f.old }) : f.path}>
          <Icon.Chevron open={open} size={12} />
          <span className="review-path mono"><span className="review-dir">{dir}</span><b>{name}</b></span>
          {badges.map((b) => <span key={b} className={`review-badge ${b}`}>{t(`review.state.${b}`)}</span>)}
          {f.staged && can.stage && <span className="review-badge staged">{t('review.state.staged')}</span>}
          <DiffCount added={f.added} removed={f.removed} />
        </button>
        {!inert && <div className="review-file-tools">
          {actions.map((a) => run[a])}
          {actions.length > 1 && (
            <IconButton className="review-file-more" label={t('review.moreActions')} aria-haspopup="menu" aria-expanded={!!more} onClick={(e) => setMore(more ? null : e.currentTarget)}><Icon.More size={14} /></IconButton>
          )}
        </div>}
      </div>
      {more && (
        <Menu anchor={more} align="right" width={180} label={t('review.moreActions')} onClose={() => setMore(null)}>
          {actions.slice(1).map((a) => <MenuItem key={a} danger={a === 'revert'} onClick={() => { setMore(null); act[a](); }}>{label[a]}</MenuItem>)}
        </Menu>
      )}
      {open && !inert && (
        <div className="review-file-body">
          {!diff || (diff.loading && !diff.parts) ? <p className="review-hint"><LoadingText text={t('review.loading')} /></p>
            : diff.error ? <p className="review-hint">{diff.error}</p>
            : diff.tooLarge ? <p className="review-hint">{t('review.tooLarge')}</p>
            : diff.binary && !diff.parts?.some((p) => p.hunks.length) ? <p className="review-hint">{t('review.binaryNote')}</p>
            : !diff.parts?.some((p) => p.hunks.length) ? <p className="review-hint">{t('review.noLines')}</p>
            : diff.parts.map((p) => (
              <div key={p.part} className={`review-part ${p.part}`}>
                {diff.parts.length > 1 && <div className="review-part-label">{t(`review.part.${p.part}`)}</div>}
                {p.hunks.map((h, i) => (
                  <div key={h.hash} className="review-hunk">
                    <div className="review-hunk-head">
                      <span className="review-hunk-range mono">{h.header.replace(/^(@@[^@]*@@).*$/, '$1')}</span>
                      <span className="review-hunk-ctx mono">{h.header.replace(/^@@[^@]*@@\s?/, '')}</span>
                      <span className="grow" />
                      {p.part === 'unstaged' && can.stage && <BusyButton className="link-btn" onClick={() => onAct({ action: 'stageHunk', path: f.path, hunk: i, hash: h.hash })}>{t('review.stage')}</BusyButton>}
                      {p.part === 'staged' && can.unstage && <BusyButton className="link-btn" onClick={() => onAct({ action: 'unstageHunk', path: f.path, hunk: i, hash: h.hash })}>{t('review.unstage')}</BusyButton>}
                      {p.part === 'unstaged' && can.revert && <BusyButton className="link-btn review-danger" onClick={() => onAct({ action: 'revertHunk', path: f.path, hunk: i, hash: h.hash })}>{t('review.revert')}</BusyButton>}
                    </div>
                    <DiffText text={hunkText(shownLines(h))} headless comment={comment} />
                  </div>
                ))}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

// git 저장소가 아닐 때: 이번 차례에 바뀐 파일(답의 고친 조각)을 보기만
function TurnFile({ f, comment }) {
  const { t } = useT();
  const [open, setOpen] = useState(true);
  const { dir, name } = splitPath(f.file);
  return (
    <div className={`review-file${open ? ' open' : ''}`}>
      <div className="review-file-head">
        <button type="button" className="review-file-btn" aria-expanded={open} onClick={() => setOpen(!open)} title={f.path || f.file}>
          <Icon.Chevron open={open} size={12} />
          <span className="review-path mono"><span className="review-dir">{dir}</span><b>{name}</b></span>
          {f.created && <span className="review-badge added">{t('review.state.added')}</span>}
          <DiffCount added={f.added} removed={f.removed} />
        </button>
      </div>
      {open && <div className="review-file-body">{f.diff ? <DiffText text={f.diff} comment={comment} /> : <p className="review-hint">{t('review.noLines')}</p>}</div>}
    </div>
  );
}

// 줄 의견 쓰는 칸: ⌘Enter 로 달고 Esc 로 그만둬요(Esc 가 창을 닫지 않게 여기서 멈춤)
function NoteEditor({ label, onSave, onCancel }) {
  const { t } = useT();
  const [text, setText] = useState('');
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const save = () => { if (text.trim()) onSave(text.trim()); };
  return (
    <div className="review-note-edit">
      <textarea ref={ref} rows={2} value={text} aria-label={label} placeholder={t('review.comment.placeholder')} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
        }} />
      <div className="review-note-actions">
        <button type="button" className="btn sm text" onClick={onCancel}>{t('review.comment.cancel')}</button>
        <button type="button" className="btn sm primary" disabled={!text.trim()} onClick={save}>{t('review.comment.save')}</button>
      </div>
    </div>
  );
}
