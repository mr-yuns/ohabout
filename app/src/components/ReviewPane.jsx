// 변경 사항 창: Codex 앱의 검토 창·Claude 앱의 Changes 창처럼 바뀐 파일과 diff 를 보고, 스테이지·되돌리기·줄 의견을 하는 오른쪽 칸.
// 홈의 작업은 작업 정보 칸(SessionInfo, ⌘I)과 같은 자리에 둘 중 하나만 열리고(dock·좁으면 overlay), 채널 작업 공간은 창 위에 넓게 덮는 시트(sheet)로 엽니다.
// git 은 메인 프로세스가 그 범위의 폴더에서만 돌리고(electron/gitReview.mjs, api.reviewList·reviewDiff·reviewAct), 이 창은 폴더 번호·경로·묶음 번호·지문만 보냅니다.
// 머리 한 줄: 바뀐 파일 수 · 몇째 파일(‹ ›) · 무엇과 견주는지(⌄, 폴더도 여기) · ⋯(모두 담기·펼치기·되돌리기) · 닫기. J/K 로 앞뒤 파일로 넘어가면 펼쳐서 맨 위에 맞춰요.
// 되돌리기는 메인의 확인 창을 거칩니다. 줄 의견은 범위마다 기억했다가(lib/review.js) 한 번에 평범한 글로 보냅니다(일하는 중이면 줄을 섬).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BusyButton, Confirm, Empty, FailRow, Icon, IconButton, LoadFail, LoadingText, Menu, MenuItem, SplitHandle, useEscape, useLeave, usePaneReturn } from '../ui.jsx';
import FilePreview from './FilePreview.jsx';
import { DiffCount, DiffText } from './AiParts.jsx';
import { copyText } from '../lib/copy.js';
import { sendLine } from '../lib/sendLine.js';
import { useT } from '../lib/i18n.jsx';
import { isThenable } from '../lib/busy.js';
import { num } from '../lib/format.js';
import { diffRows, fileKind } from '../lib/aiParts.js';
import { REVIEW_CAN, REVIEW_SHORTCUT, REVIEW_W, ROWS_FIRST, ROWS_STEP, addReviewComment, clampReviewWidth, closeReviewDraft, diffHasLine, fileActions, fileBadges, glideTo, hunkText, inertFile, keepReview, openReviewDraft, readReviewWidth,
  filesToOpen, removeReviewComment, reviewComments, reviewDrafts, reviewLineKey, reviewRequestText, rowsToShow, seenMark, setReviewComments, splitPath, splitRows, stepsFiles, turnFiles, turnInFolder, useReviewComments, useReviewDrafts, writeReviewDraft, writeReviewWidth } from '../lib/review.js';
import PullRefresh from './PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import { growSplit, useGrow } from '../lib/useGrow.js';
import { farFrom, readQueue } from '../lib/readQueue.js';
import './review.css';

const AUTO_OPEN = 6; // 파일이 이만큼 이하면 처음에 모두 펼쳐 diff 를 보여 주고, 많으면 첫 파일만 펼쳐요
const MOVE_MS = 200; // 앞뒤 파일로 넘어가는 시간
const FOCUS_GAP = 1500; // 창으로 돌아올 때 다시 읽는 최소 간격

const fileKey = (folder, path) => `${folder}:${path}`;
// 범위마다 마지막으로 본 모습(목록·펼침·diff): 창을 다시 열거나 다른 작업에 다녀오면 빈 화면 대신 이것부터 보이고 곧 다시 읽어요.
const lastView = new Map();
const seenBy = new Map(); // 범위 이름 → 다 봤다고 표시한 파일(키 → 그때의 모습). 그 뒤로 내용이 바뀌면 표시가 풀려요
const lineKey = (folder, path, side, line) => reviewLineKey({ folder, path, side, line });
const sideOf = (r) => (r.kind === 'del' ? 'old' : 'new');
const lineOf = (r) => (r.kind === 'del' ? r.old : r.new || r.old);
// "\ No newline at end of file" 줄은 보이지 않아요(지문에는 들어감)
const shownLines = (h) => ({ ...h, lines: (h.lines || []).filter((l) => !l.startsWith('\\')) });

/**
 * api: 그 범위의 통로(lib/aiBackend.js) · scopeKey: 범위 이름(줄 의견을 범위마다 기억) · request: 연 요청({ scope, files }, lib/review.js)
 * entries·live: 이번 차례 파일(바뀐 파일 카드와 같은 계산) · working: 일하는 중(끝나면 다시 읽음) · ready: 의견을 보낼 수 있는지
 * mode: 'dock'(나란히) | 'overlay'(좁은 창에서 겹침) | 'sheet'(채널 작업 공간 위를 넓게 덮음)
 * storeKey: 줄 의견과 쓰는 중인 글을 남겨 둘 자리(없으면 이 실행 동안만).
 * initial: 처음 보일 모습({ scope, folder, base, data, open: [키], diffs: [[키, diff]] }). 없으면 이 범위에서 마지막으로 본 모습.
 */
export default function ReviewPane({ api, scopeKey, storeKey = '', request = null, entries, live, working = false, ready = true, offText = '', mode = 'dock', escActive = true, initial = null, onClose, onToast }) {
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
  const diffsRef = useRef(diffs);
  diffsRef.current = diffs;
  const [viewing, setViewing] = useState(null);
  const [askClear, setAskClear] = useState(false); // [모두 지우기] 확인(C-007): 여러 줄 의견이 한 번에 사라져 되돌릴 수 없어요
  const [width, setWidth] = useState(() => readReviewWidth(globalThis.localStorage));
  useMemo(() => keepReview(scopeKey, storeKey), [scopeKey, storeKey]); // 아래에서 읽기 전에
  const comments = useReviewComments(scopeKey);
  const drafts = useReviewDrafts(scopeKey); // 쓰는 중인 줄 의견(줄마다 하나): 다시 읽거나 닫거나 다른 줄을 눌러도 남아요
  const typing = useRef(''); // 지금 글을 치는 칸(diff 가 바뀌어 다시 그려져도 이어서 치게)
  const sigs = useRef(new Map()); // 파일 키 → diff 를 읽었을 때의 표식(목록의 sig)
  const loadSeq = useRef(0);
  const staleDiffs = useRef(new Set()); // 목록과 어긋나 목록을 한 번 다시 읽은 파일 키
  const loadRef = useRef(null);
  const diffSeq = useRef(new Map()); // 파일 키 → 마지막으로 시작한 diff 읽기(범위를 바꾸면 새 지도)
  // at: 지금 펼침(open)이 어느 범위의 것인지, openOf: 범위 → 떠날 때 펼쳐 둔 파일(없으면 아직 열지 않은 범위)
  const opened = useRef(null);
  if (!opened.current) {
    const at = seed?.data && !seed.data.error ? `${seed.scope || 'uncommitted'}:${seed.folder || 0}:${seed.base || ''}` : '';
    opened.current = { at, openOf: new Map(at ? [[at, new Set(seed.open || [])]] : []) };
  }
  const openRef = useRef(open);
  openRef.current = open;
  useEscape(() => onClose?.(), !!onClose && escActive, 0);

  // 새로 연 요청(다른 차례의 [검토] 등)이면 그 범위로
  useEffect(() => { if (request?.scope) setScope(request.scope); }, [request?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const turn = useMemo(() => request?.files || turnFiles(entries, live), [request?.files, entries, live]);
  const turnPaths = useMemo(() => turn.flatMap((f) => [f.path, f.from]).filter(Boolean).slice(0, 200), [turn]);
  const turnId = turnPaths.join('\n');
  const reqOf = useCallback((idx) => ({ folder: idx, scope, ...(scope === 'turn' ? { paths: turnPaths } : {}), ...(scope === 'branch' && base ? { base } : {}) }), [scope, base, turnId]); // eslint-disable-line react-hooks/exhaustive-deps

  const failText = (e) => (e?.local && e.message ? e.message : t('review.failed')); // 메인이 쓴 까닭만 그대로, 시스템이 낸 글은 보이지 않게
  const readDiff = useCallback(async (g, path) => {
    const key = fileKey(g, path);
    // 같은 파일을 겹쳐 읽거나 그 사이 범위를 바꿨으면 늦게 온 옛 답은 버려요
    const seqs = diffSeq.current;
    const n = (seqs.get(key) || 0) + 1;
    seqs.set(key, n);
    setDiffs((cur) => new Map(cur).set(key, { loading: true, ...(cur.get(key)?.parts ? { parts: cur.get(key).parts } : cur.get(key)?.error ? { error: cur.get(key).error } : {}) }));
    let out;
    try { out = await api.reviewDiff({ ...reqOf(g), path }); staleDiffs.current.delete(key); } catch (e) {
      out = { error: failText(e) };
      // 목록을 읽은 뒤 그 파일이 커밋되거나 되돌아갔어요: 목록을 조용히 한 번 다시 읽어요(없어진 줄은 빠지고, 남아 있으면 새로 읽음). 또 그러면 까닭만 보여요
      if (e?.code === 'review_changed' && !staleDiffs.current.has(key)) { staleDiffs.current.add(key); await loadRef.current?.({ quiet: true }); }
    }
    if (diffSeq.current === seqs && seqs.get(key) === n) setDiffs((cur) => new Map(cur).set(key, out));
  }, [api, reqOf, t]);

  // 여러 파일은 줄을 세워 화면에 보이는 것부터 몇 개씩(파일 하나를 직접 펼치면 바로)
  const readRef = useRef(readDiff);
  readRef.current = readDiff;
  const reads = useMemo(() => readQueue((k) => { const i = k.indexOf(':'); return readRef.current(Number(k.slice(0, i)), k.slice(i + 1)); }, { near: () => {
    const el = scrollRef.current;
    const view = { top: el?.scrollTop || 0, bottom: (el?.scrollTop || 0) + (el?.clientHeight || 0) };
    const boxes = new Map([...(el?.querySelectorAll('[data-file]') || [])].map((r) => { const top = r.offsetTop - el.offsetTop; return [r.dataset.file, { top, bottom: top + r.offsetHeight }]; }));
    return (k) => farFrom(boxes.get(k), view);
  } }), []);
  useEffect(() => () => reads.clear(), [reads]);

  // pull: 당기기·⌘R 이 부른 읽기(U-041). 실패하면 보이는 목록을 그대로 두고 throw 해 짧은 알림 줄로 알려요.
  // quiet: 창에 돌아옴·차례 끝처럼 저절로 읽는 것. 표식이 그대로인 파일은 diff 를 다시 읽지 않고, 실패해도 보이던 것을 그대로 둬요.
  const load = useCallback(async ({ pull = false, quiet = false } = {}) => {
    const n = ++loadSeq.current;
    let next;
    try {
      const first = await api.reviewList(reqOf(scope === 'turn' ? 0 : folder));
      const folders = first?.folders || [];
      if (scope === 'turn') {
        const rest = await Promise.all(folders.slice(1).map((_, i) => api.reviewList(reqOf(i + 1)).catch((e) => ({ git: false, error: failText(e) }))));
        next = { folders, groups: [first, ...rest].map((res, i) => ({ folder: i, name: folders[i]?.name || '', path: folders[i]?.path || '', res })) };
      } else {
        next = { folders, groups: [{ folder, name: folders[folder]?.name || '', path: folders[folder]?.path || '', res: first }] };
      }
    } catch (e) {
      if (pull && dataRef.current && !dataRef.current.error) throw e;
      if (quiet && n === loadSeq.current && dataRef.current && !dataRef.current.error) return;
      next = { error: failText(e) };
    }
    if (n !== loadSeq.current) return;
    setData(next);
    if (next.error) return;
    // 펼친 파일: 처음 연 범위는 파일이 적으면 모두, 그 뒤로는 사람이 고른 그대로(목록에서 사라진 것은 뺌)
    const all = next.groups.flatMap((g) => (g.res?.git ? g.res.files.filter((f) => !inertFile(f)).map((f) => fileKey(g.folder, f.path)) : []));
    const id = `${scope}:${folder}:${base}`;
    const { openOf } = opened.current;
    const entered = opened.current.at !== id;
    if (entered && opened.current.at) openOf.set(opened.current.at, openRef.current);
    const want = filesToOpen({ all, open: openRef.current, before: openOf.get(id), entered, first: !openOf.has(id), drafts: reviewDrafts(scopeKey).map((d) => fileKey(d.folder, d.path)), few: AUTO_OPEN });
    opened.current.at = id;
    openOf.set(id, want);
    setOpen(want);
    // 보이던 내용은 새 내용이 올 때까지 그대로 두고(비웠다 채우면 튀고 쓰던 칸이 사라짐), 접힌 파일의 옛 내용만 버려요(펼칠 때 다시 읽음).
    const was = diffsRef.current;
    setDiffs((cur) => new Map([...cur].filter(([k]) => want.has(k))));
    const now = new Map(next.groups.flatMap((g) => (g.res?.git ? g.res.files.map((f) => [fileKey(g.folder, f.path), f.sig || '']) : [])));
    const stale = [];
    for (const k of want) {
      const same = quiet && was.get(k)?.parts && !was.get(k).loading && now.get(k) && sigs.current.get(k) === now.get(k);
      sigs.current.set(k, now.get(k));
      if (!same) stale.push(k);
    }
    reads.clear();
    reads.add(stale);
  }, [api, reqOf, scope, folder, base, reads, scopeKey, t]);
  loadRef.current = load;

  // 범위·폴더·기준을 바꾸면 비우고 읽고, 이번 차례의 파일이 늘기만 하면(일하는 중) 보이던 것을 둔 채 읽어요.
  const shown = useRef(null);
  useEffect(() => {
    const id = `${scope}:${folder}:${base}`;
    const same = shown.current?.id === id && shown.current.api === api;
    if (shown.current && !same) { reads.clear(); setData(null); setDiffs(new Map()); diffSeq.current = new Map(); staleDiffs.current.clear(); }
    shown.current = { id, api };
    if (!initial) load({ quiet: same });
  }, [scope, folder, base, turnId, api]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (data && !data.error) lastView.set(scopeKey, { scope, folder, base, data, open: [...open], diffs: [...diffs].filter(([, d]) => d?.parts) }); }, [data, open, diffs]); // eslint-disable-line react-hooks/exhaustive-deps
  // 차례가 끝나면 다시 읽어요(진행 → 기록)
  const wasWorking = useRef(working);
  useEffect(() => { if (wasWorking.current && !working) load({ quiet: true }); wasWorking.current = working; }, [working]); // eslint-disable-line react-hooks/exhaustive-deps
  // 창으로 돌아오면(다른 앱에서 파일을 고쳤을 수 있음) 다시 읽어요
  useEffect(() => {
    let last = Date.now();
    const onFocus = () => { if (Date.now() - last > FOCUS_GAP) { last = Date.now(); load({ quiet: true }); } };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  const toggleFile = (g, path) => {
    const key = fileKey(g, path);
    setOpen((cur) => { const next = new Set(cur); if (next.has(key)) next.delete(key); else next.add(key); return next; });
    reads.drop(key);
    if (!open.has(key) && !diffs.get(key)?.parts) readDiff(g, path);
  };

  async function act(g, body) {
    try {
      const r = await api.reviewAct({ ...reqOf(g), ...body });
      if (r?.cancelled) return;
      if (r?.notice) onToast?.(r.notice);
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
  const startNote = (line) => { typing.current = reviewLineKey(line); openReviewDraft(scopeKey, line); };
  const noteEditor = (d, away = false) => {
    const at = reviewLineKey(d);
    return <NoteEditor key={at} label={t('review.comment.label', { path: d.folderName ? `${d.folderName}/${d.path}` : d.path, line: d.line })} away={away} initial={d.text} typing={typing} at={at}
      onType={(text) => writeReviewDraft(scopeKey, at, text)} onCancel={() => closeReviewDraft(scopeKey, at)}
      onSave={({ text }) => { const { folder: g, folderName, path, line, side } = d; addReviewComment(scopeKey, { folder: g, folderName, path, line, side, text }); closeReviewDraft(scopeKey, at); }} />;
  };
  const commentFor = (g, folderName, path) => ({
    label: (r) => t('review.comment.add'),
    any: comments.some((c) => c.folder === g && c.path === path) || drafts.some((d) => d.folder === g && d.path === path),
    has: (r) => { const k = lineKey(g, path, sideOf(r), lineOf(r)); return byLine.has(k) || drafts.some((d) => reviewLineKey(d) === k); },
    add: (r) => startNote({ folder: g, folderName, path, line: lineOf(r), side: sideOf(r) }),
    below: (r) => {
      const k = lineKey(g, path, sideOf(r), lineOf(r));
      const list = byLine.get(k);
      const editing = drafts.find((d) => reviewLineKey(d) === k);
      if (!list && !editing) return null;
      return (
        <div className="review-notes">
          {list?.map((c) => (
            <div key={c.id} className="review-note">
              <Icon.Chat size={13} /><span className="review-note-text selectable">{c.text}</span>
              <IconButton label={t('review.comment.remove')} onClick={() => removeReviewComment(scopeKey, c.id)}><Icon.Close size={12} /></IconButton>
            </div>
          ))}
          {editing && noteEditor(editing)}
        </div>
      );
    },
  });

  async function sendComments() {
    const sent = new Set(comments.map((c) => c.id)); // 보내는 사이 새로 단 의견은 남겨요
    const text = reviewRequestText(comments, t, { folders: data?.folders?.length || 1 });
    const place = sendLine.join(api.key); // 대화에서 먼저 누른 글이 아직 넘어가지 않았으면 그 뒤에(그동안 의견은 이 칸에 그대로 보여요)
    try {
      await place.before;
      await sendLine.open();
      if (!place.still()) return; // 기다리는 사이 계정을 바꿈
      await api.chat(text, [], undefined);
      setReviewComments(scopeKey, reviewComments(scopeKey).filter((c) => !sent.has(c.id)));
      if (mode !== 'dock') onClose?.(); // 칸이 대화를 덮고 있으면 닫아, 방금 보낸 의견이 대화에 보이게(폰과 같음)
    } catch (e) {
      if (e?.code !== 'cancelled') onToast?.(e?.message || t('review.failed'), null, 'error');
    } finally { place.done(); }
  }

  const groups = data?.groups || [];
  const gitGroups = groups.filter((g) => g.res?.git);
  const files = gitGroups.flatMap((g) => g.res.files);
  // 목록은 폴더마다 200개까지라, 제목의 수는 덜어 낸 것까지 셈(작업 정보의 "바뀐 파일"·맨 아래 "N개가 더 있어요"와 맞게)
  const sum = (k) => gitGroups.reduce((s, g) => s + (g.res[k] ?? g.res.files.reduce((n, f) => n + f[k], 0)), 0);
  // 이번 차례의 파일 가운데 고를 수 있는 폴더 밖의 것(저장소 밖의 시킨 파일): git 이 모르니 그 차례의 기록으로 보여, 답 카드의 수와 같게 해요
  const outside = useMemo(() => { const at = new Set(data?.groups?.[0]?.res?.outside || []); return scope === 'turn' ? turn.filter((f) => at.has(f.path) || (!f.path && at.has(f.from))) : []; }, [data, scope, turn]);
  const outSum = (k) => (gitGroups.length ? outside.reduce((n, f) => n + (f[k] || 0), 0) : 0);
  const total = { n: files.length + gitGroups.reduce((s, g) => s + (g.res.more || 0), 0) + (gitGroups.length ? outside.length : 0), added: sum('added') + outSum('added'), removed: sum('removed') + outSum('removed') };
  const drawn = growSplit(groups.map((g) => g.res?.files?.length || 0), useGrow(files.length, `${scope}:${folder}:${base}`)); // 파일이 많으면 나눠 그려요
  const turnHere = useMemo(() => turnInFolder(turn, data?.folders, folder), [turn, data?.folders, folder]);
  const notGit = !!data && !data.error && groups.length > 0 && !gitGroups.length && !groups.some((g) => g.res?.none);
  // 쓰던 의견의 줄이 지금 화면에 없으면(범위를 바꿈·그 줄이 바뀌거나 커밋됨) 맨 위에 따로 보여요. 접어 둔 파일은 펼치면 보여 넣지 않아요.
  const away = !data || data.error ? [] : drafts.filter((d) => {
    if (d.folder < 0) return !(notGit ? turnHere : outside).some((f) => f.file === d.path && diffRows(f.diff).rows.some((r) => sideOf(r) === d.side && lineOf(r) === d.line));
    const g = gitGroups.find((x) => x.folder === d.folder);
    if (!g?.res.files.some((f) => f.path === d.path)) return true;
    const k = fileKey(d.folder, d.path);
    const diff = diffs.get(k);
    return open.has(k) && !!diff && !(diff.loading && !diff.parts) && !diffHasLine(diff, d.side, d.line);
  });
  const noFolder = !!data && !data.error && (!groups.length || groups.every((g) => g.res?.none));
  const one = gitGroups.length === 1 ? gitGroups[0] : null; // "모두 …" 단추는 폴더 하나일 때만(폴더마다 따로 묻지 않게)
  const branchRes = scope === 'branch' ? groups[0]?.res : null;
  // 바뀐 파일이 하나도 없으면 가운데 한 번만. 커밋하지 않은 변경은 다른 범위에 있는지 그때만 읽어, 있으면 그리로 가는 단추를 둬요
  const nothing = !outside.length && !!gitGroups.length && gitGroups.length === groups.length && gitGroups.every((g) => !g.res.files.length);
  const spot = `${scope}:${folder}`;
  const [elsewhere, setElsewhere] = useState(null); // { spot, folder, n }. 보던 곳(spot)이 바뀌기 전에는 다시 읽는 동안 그대로 둬요(단추가 깜빡이지 않게)
  useEffect(() => {
    if (!nothing || scope === 'uncommitted' || !api.reviewList) { setElsewhere(null); return undefined; }
    let alive = true;
    (async () => {
      for (const { folder: at } of groups) {
        const r = await api.reviewList({ folder: at, scope: 'uncommitted' }).catch(() => null); // 못 읽으면 단추만 없어요
        if (!alive) return;
        if (r?.git && r.files.length) { setElsewhere({ spot, folder: at, n: r.files.length + (r.more || 0) }); return; }
      }
      setElsewhere(null);
    })();
    return () => { alive = false; };
  }, [data, nothing, spot]); // eslint-disable-line react-hooks/exhaustive-deps
  // 앞뒤 파일로 넘어가기: 펼치고(닫혀 있었으면) 그 파일을 맨 위로. 손으로 굴리면 지금 맨 위에 있는 파일이 "몇째"가 돼요.
  const keys = gitGroups.flatMap((g) => g.res.files.map((f) => fileKey(g.folder, f.path)));
  // 지금 파일은 번호가 아니라 이름으로 기억해요: 일하는 동안 앞에 새 파일이 끼어들어도 "몇째"가 보던 파일을 따라감. 그 파일이 없어지면 그 자리에 온 것
  const [atKey, setAtKey] = useState('');
  const lastAt = useRef(0);
  const found = atKey ? keys.indexOf(atKey) : -1;
  const here = found >= 0 ? found : Math.min(lastAt.current, Math.max(0, keys.length - 1));
  if (keys.length) lastAt.current = here;
  const rowOf = (key) => [...(scrollRef.current?.querySelectorAll('[data-file]') || [])].find((el) => el.dataset.file === key);
  // aim: 넘어간 파일. 그 diff 가 늦게 읽혀도(맨 끝의 닫힌 파일) 머리가 맨 위에 오게 다시 맞추고, 손으로 굴리면 놓아요.
  const aim = useRef('');
  const stopGlide = useRef(null);
  const letGo = () => { aim.current = ''; stopGlide.current?.(); gliding.current = 0; };
  const glide = (key) => {
    const el = scrollRef.current;
    const row = rowOf(key);
    if (!el || !row) return;
    stopGlide.current?.();
    gliding.current = Infinity;
    stopGlide.current = glideTo(el, () => (row.isConnected ? row.offsetTop - el.offsetTop : el.scrollTop), { ms: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : MOVE_MS, onEnd: () => { gliding.current = performance.now() + 80; } });
  };
  const go = (d, byKey = false) => {
    const next = Math.max(0, Math.min(keys.length - 1, here + d));
    const key = keys[next];
    if (!key) return;
    setAtKey(key);
    const i = key.indexOf(':');
    const f = gitGroups.find((g) => g.folder === Number(key.slice(0, i)))?.res.files.find((x) => x.path === key.slice(i + 1));
    if (f && !inertFile(f) && !open.has(key)) toggleFile(Number(key.slice(0, i)), f.path);
    // J·K 는 그 파일의 줄로 초점도 옮겨요: 눌렀던 단추에 테두리가 남지 않고, 지금 파일이 보이며 Space 로 바로 접고 펼쳐요
    // 창을 막 열어 아래쪽 파일이 아직 그려지지 않았으면 그려질 때까지 기다려요(번호만 바뀌고 화면이 그대로이지 않게)
    aim.current = key;
    const step = (left) => requestAnimationFrame(() => {
      if (aim.current !== key) return; // 그 사이 또 넘기거나 손으로 굴림
      const row = rowOf(key);
      if (!row) { if (left > 0) step(left - 1); return; }
      if (byKey) row.querySelector('.review-file-btn')?.focus({ preventScroll: true });
      if (!f || inertFile(f) || diffsRef.current.get(key)?.parts) aim.current = '';
      glide(key);
    });
    step(60);
  };
  const following = useRef(0);
  const gliding = useRef(0); // [다음 파일]로 미끄러지는 동안은 고른 번호를 그대로 둬요
  const follow = () => { if (following.current) return; following.current = requestAnimationFrame(() => {
    following.current = 0;
    const el = scrollRef.current;
    if (!el || performance.now() < gliding.current) return;
    const rows = [...el.querySelectorAll('[data-file]')];
    const i = rows.findLastIndex((r) => r.offsetTop - el.offsetTop <= el.scrollTop + 8);
    if (i >= 0) setAtKey(rows[i].dataset.file);
  }); };
  useEffect(() => { // 넘어간 파일의 diff 가 이제 왔으면 한 번 더 맞춤
    const key = aim.current;
    const d = key && diffs.get(key);
    if (!d || d.loading) return;
    aim.current = '';
    glide(key);
  }, [diffs]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => stopGlide.current?.(), []);
  const box = useRef(null);
  useLeave(box, 'side');
  usePaneReturn(box);
  const goRef = useRef(go);
  goRef.current = escActive ? go : null; // 나눈 칸에서는 지금 쓰는 칸의 창만
  useEffect(() => {
    const onKey = (e) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey || !['KeyJ', 'KeyK'].includes(e.code)) return;
      if (!goRef.current || !stepsFiles(e.target, box.current)) return;
      e.preventDefault();
      goRef.current(e.code === 'KeyJ' ? 1 : -1, true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // 다 본 표시: 접고 ✓. 그 뒤로 파일이 바뀌면 다시 안 본 것으로
  const [seen, setSeenState] = useState(() => seenBy.get(scopeKey) || {});
  const toggleSeen = (g, f) => {
    const key = fileKey(g, f.path);
    const next = { ...seen };
    if (next[key] === seenMark(f)) delete next[key]; else { next[key] = seenMark(f); setOpen((cur) => { const o = new Set(cur); o.delete(key); return o; }); }
    seenBy.set(scopeKey, next);
    setSeenState(next);
  };
  const openAll = () => {
    const all = gitGroups.flatMap((g) => g.res.files.filter((f) => !inertFile(f)).map((f) => fileKey(g.folder, f.path)));
    setOpen(new Set(all));
    reads.add(all.filter((k) => !diffs.get(k)?.parts));
  };
  // 파일 묶음(FileBlock)은 자기 것이 바뀔 때만 다시 그려요: 하는 일은 늘 지금 것을 가리키는 ev 로, 의견은 그 파일의 것만 모은 표식(notes)으로 견줘요
  const ev = useRef(null);
  ev.current = {
    copy: async (text) => { const ok = await copyText(text); onToast?.(t(ok ? 'ai.task.copied' : 'ai.task.copyFailed'), null, ok ? undefined : 'error'); },
    reread: (g, f) => readDiff(g.folder, f.path),
    seen: toggleSeen,
    toggle: (g, f) => { setAtKey(fileKey(g.folder, f.path)); toggleFile(g.folder, f.path); },
    act: (g, body) => act(g.folder, body),
    view: (g, f) => setViewing({ id: `${g.path.replace(/\/$/, '')}/${f.path}`, name: splitPath(f.path).name }),
  };
  const notesOf = useMemo(() => {
    const m = new Map();
    const put = (d, what) => { const k = fileKey(d.folder, d.path); m.set(k, `${m.get(k) || ''}|${what}`); };
    for (const c of comments) put(c, c.id);
    for (const d of drafts) put(d, reviewLineKey(d));
    return m;
  }, [comments, drafts]);
  const [menu, setMenu] = useState(null); // { what: 'scope' | 'more', el }
  const pick = (fn) => { setMenu(null); fn(); };
  const [busyAll, runAll] = useMenuAct();
  const pickAll = (action) => pick(() => runAll(() => act(one.folder, { action })));
  const canAll = one && one.res.files.length > 0;
  const folderName = multi && scope !== 'turn' ? data.folders[folder]?.name : '';
  const scopeText = scope === 'branch' && branchRes?.base ? t('review.withBase', { base: branchRes.base }) : t(`review.scope.${scope}`);

  // 파일 목록: 칸 폭만 바뀔 때(목록 여닫기·경계 끌기, 장면마다)는 파일 200개를 다시 견주지 않게 통째로 기억해요. 안에서 쓰는 값이 바뀌면 다시 만들어요
  // (줄 의견을 여닫는 것은 comments·drafts, 하는 일은 늘 지금 것을 가리키는 ev).
  const fileList = useMemo(() => groups.map((g, gi) => (
    <section key={g.folder} className="review-group" aria-label={g.name}>
      {scope === 'turn' && multi && <h3 className="review-folder"><Icon.Folder size={13} />{g.name}</h3>}
      {!g.res?.git ? (scope === 'turn' && multi ? (g.res?.error ? <FailRow local text={g.res.error} onRetry={() => loadRef.current?.()} /> : <p className="review-hint">{t('review.notGit')}</p>) : null)
        : !g.res.files.length ? <p className="review-hint">{t(`review.empty.${scope}`)}</p>
        : g.res.files.slice(0, drawn[gi]).map((f) => (
          <FileBlock key={f.path} f={f} g={g} source={api.folder} can={can} open={open.has(fileKey(g.folder, f.path))} diff={diffs.get(fileKey(g.folder, f.path))}
            id={fileKey(g.folder, f.path)} seen={seen[fileKey(g.folder, f.path)] === seenMark(f)} ev={ev} notes={notesOf.get(fileKey(g.folder, f.path)) || ''} comment={commentFor(g.folder, multi ? g.name : '', f.path)} />
        ))}
      {g.res?.more > 0 && <p className="review-hint">{t('review.more', { n: num(g.res.more) })}</p>}
    </section>
  )), [data, drawn.join(), scope, multi, open, diffs, seen, comments, drafts, api.folder, scopeKey, t]); // eslint-disable-line react-hooks/exhaustive-deps

  // git 이 모르는 파일은 그 차례의 기록에 있는 변경으로 그려요
  const turnFile = (f) => <TurnFile key={f.key || f.path || f.file} f={f} comment={commentFor(-1, '', f.file)} source={api.folder} onOpenFile={(x) => setViewing({ id: x.path, name: splitPath(x.path).name })} />;

  const resize = (w) => { const c = clampReviewWidth(w); setWidth(c); return c; };
  const style = mode === 'sheet' ? undefined : { width };

  return (
    <aside ref={box} className={`review review-${mode}`} aria-label={t('review.title')} style={style}>
      {mode !== 'sheet' && <SplitHandle width={width} from={() => box.current?.offsetWidth} min={REVIEW_W.min} max={REVIEW_W.max} side="right" label={t('review.title')} onResize={resize} onCommit={(w) => writeReviewWidth(globalThis.localStorage, w)} onReset={() => { setWidth(REVIEW_W.def); writeReviewWidth(globalThis.localStorage, REVIEW_W.def); }} />}
      <div className="review-head drag">
        <h2>{total.n > 0 ? t('review.count', { n: total.n }) : t('review.title')}</h2>
        {total.n > 0 && <span className="review-total"><DiffCount added={total.added} removed={total.removed} /></span>}
        <span className="grow" />
        <div className="review-head-tools no-drag">
          {keys.length > 1 && (
            <span className="review-nav" role="group" aria-label={t('review.nav')}>
              <span className="review-at">{here + 1}/{num(keys.length)}</span>
              <IconButton size="sm" label={t('review.prev')} shortcut="K" disabled={here === 0} onClick={() => go(-1)}><Icon.Right size={14} className="flip" /></IconButton>
              <IconButton size="sm" label={t('review.next')} shortcut="J" disabled={here >= keys.length - 1} onClick={() => go(1)}><Icon.Right size={14} /></IconButton>
            </span>
          )}
          <button type="button" className="review-scope" aria-haspopup="menu" aria-expanded={menu?.what === 'scope'} aria-label={`${t('review.scope.label')}: ${[folderName, scopeText].filter(Boolean).join(' · ')}`} onClick={(e) => setMenu(menu ? null : { what: 'scope', el: e.currentTarget })}><span>{[folderName, scopeText].filter(Boolean).join(' · ')}</span><Icon.Chevron open size={12} /></button>
          {files.length > 0 && <IconButton label={t('review.moreActions')} aria-haspopup="menu" aria-expanded={menu?.what === 'more'} busy={busyAll} onClick={(e) => setMenu(menu ? null : { what: 'more', el: e.currentTarget })}><Icon.More size={16} /></IconButton>}
          <IconButton label={t('review.close')} shortcut={REVIEW_SHORTCUT} onClick={onClose}><Icon.Close size={16} /></IconButton>
        </div>
      </div>
      {menu?.what === 'scope' && (
        <Menu anchor={menu.el} align="right" width={240} label={t('review.scope.label')} onClose={() => setMenu(null)}>
          {['turn', 'uncommitted', 'staged', 'branch'].map((x) => <MenuItem key={x} radio checked={scope === x} onClick={() => pick(() => setScope(x))}>{t(`review.scope.${x}`)}</MenuItem>)}
          {branchRes?.git && branchRes.bases?.length > 0 && <><div className="menu-sep" role="separator" /><div className="menu-label">{t('review.base')}</div>{branchRes.bases.map((b) => <MenuItem key={b} radio icon={<Icon.Branch size={14} />} checked={b === branchRes.base} onClick={() => pick(() => setBase(b))}>{b}</MenuItem>)}</>}
          {multi && scope !== 'turn' && <><div className="menu-sep" role="separator" /><div className="menu-label">{t('review.folder')}</div>{data.folders.map((f, i) => <MenuItem key={f.path || i} radio icon={<Icon.Folder size={14} />} checked={i === folder} onClick={() => pick(() => setFolder(i))}>{f.name}</MenuItem>)}</>}
        </Menu>
      )}
      {menu?.what === 'more' && (
        <Menu anchor={menu.el} align="right" width={200} label={t('review.moreActions')} onClose={() => setMenu(null)}>
          {canAll && can.stage && <MenuItem disabled={!one.res.files.some((f) => f.unstaged)} onClick={() => pickAll('stageAll')}>{t('review.stageAll')}</MenuItem>}
          {canAll && scope === 'staged' && <MenuItem onClick={() => pickAll('unstageAll')}>{t('review.unstageAll')}</MenuItem>}
          <MenuItem onClick={() => pick(openAll)}>{t('review.openAll')}</MenuItem>
          <MenuItem disabled={!open.size} onClick={() => pick(() => { reads.clear(); setOpen(new Set()); })}>{t('review.closeAll')}</MenuItem>
          {canAll && can.revert && <><div className="menu-sep" role="separator" /><MenuItem danger onClick={() => pickAll('revertAll')}>{t('review.revertAll')}</MenuItem></>}
        </Menu>
      )}
      {/* 새로고침은 단추 대신 이 칸 맨 위에서 더 당기기·⌘R(U-041) */}
      <div className="review-scroll" ref={scrollRef} onScroll={follow} onWheel={letGo} onPointerDown={letGo}>
        <PullRefresh pull={pull} />
        {away.length > 0 && <div className="review-notes review-away">{away.map((d) => noteEditor(d, true))}</div>}
        {!data ? <p className="review-hint"><LoadingText text={t('review.loading')} /></p>
          : data.error ? <LoadFail local text={data.error} onRetry={() => load()} />
          : noFolder ? <Empty className="review-empty" title={groups[0]?.res?.note || t('review.noFolder')} />
          : notGit && !turnHere.length ? <Empty className="review-empty" title={t('review.notGit')} />
          : notGit ? (
            <>
              <p className="review-hint review-notgit"><Icon.Info size={14} /><span>{t('review.notGitTurn')}</span></p>
              {turnHere.map(turnFile)}
            </>
          ) : nothing ? (
            <Empty className="review-empty" title={t(scope === 'branch' && !branchRes?.bases?.length ? 'review.noBase' : `review.empty.${scope}`)}
              secondary={elsewhere?.spot === spot && { label: t('review.goUncommitted', { n: elsewhere.n }), onClick: () => { setFolder(elsewhere.folder); setScope('uncommitted'); } }} />
          ) : (
            <>
              {scope === 'branch' && branchRes?.git && !branchRes.bases?.length && <p className="review-hint">{t('review.noBase')}</p>}
              {(files.length > 0 || !outside.length) && fileList}
              {outside.map(turnFile)}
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
        onConfirm={() => { setReviewComments(scopeKey, []); setAskClear(false); }} />}
      {viewing && <FilePreview file={viewing} source={api.folder} onClose={() => setViewing(null)} onToast={onToast} />}
    </aside>
  );
}

// 메뉴에서 고른 동작이 끝날 때까지 메뉴를 연 단추를 처리 중으로 → [처리 중, run(동작)]. 메뉴 항목은 누르면 사라져 스스로 보일 수 없어요
function useMenuAct() {
  const [busy, setBusy] = useState(false);
  return [busy, async (fn) => {
    const r = fn();
    if (!isThenable(r)) return; // 열기처럼 바로 끝나는 것
    setBusy(true);
    try { await r; } finally { setBusy(false); }
  }];
}

// 파일 이름 먼저, 폴더는 옆에 흐리게(좁으면 폴더부터 줄어요)
function FileName({ path }) {
  const { dir, name } = splitPath(path);
  return <span className="review-path"><b>{name}</b>{dir && <small>{dir.replace(/\/$/, '')}</small>}</span>;
}

// 파일 하나: 머리 줄(펼치기 · 이름 · 상태 · 가리키면 동작 · 오른쪽 끝 +/−)과 펼치면 묶음마다 diff
// comment 는 그릴 때마다 새로 오지만 이 파일의 의견(notes)이 그대로면 같은 것이라, 200개를 펼쳐 두고 하나가 읽혀도 그 하나만 다시 그려요
const sameBlock = (a, b) => ['f', 'g', 'id', 'seen', 'can', 'open', 'diff', 'source', 'notes'].every((k) => a[k] === b[k]);
const FileBlock = React.memo(function FileBlock({ f, g, id, seen, can, open, diff, ev, comment, source }) {
  const { t } = useT();
  const onToggle = () => ev.current.toggle(g, f);
  const onAct = (body) => ev.current.act(g, body);
  const onSeen = () => ev.current.seen(g.folder, f);
  const onOpenFile = g.path ? () => ev.current.view(g, f) : null;
  const clip = useClip(open ? diff?.parts : null, comment);
  const image = g.path && f.status !== 'deleted' && fileKind(f.path) === 'image' ? `${g.path.replace(/\/$/, '')}/${f.path}` : '';
  const badges = fileBadges(f);
  // 줄을 가리키면 첫 동작([담기]·[빼기])과 ⋯ 만 보여요. 되돌리기·열기·경로 복사·다 본 표시는 ⋯ 안에(위험한 것은 맨 아래).
  const actions = fileActions(f, can, !!onOpenFile);
  const first = ['stage', 'unstage'].find((a) => actions.includes(a));
  const rest = ['stage', 'unstage', 'open'].filter((a) => a !== first && actions.includes(a));
  const [more, setMore] = useState(null);
  const label = { stage: t('review.stage'), unstage: t('review.unstage'), open: t('review.openFile') };
  const act = { stage: () => onAct({ action: 'stage', path: f.path }), unstage: () => onAct({ action: 'unstage', path: f.path }), open: () => onOpenFile() };
  const pick = (fn) => { setMore(null); fn(); };
  const [busy, runAct] = useMenuAct();
  const inert = inertFile(f); // 하위 저장소·묶인 폴더·이름을 읽을 수 없는 파일: 보여 주기만(펼치기·동작 없음)
  return (
    <div className={`review-file${open ? ' open' : ''}${seen ? ' seen' : ''}`} data-file={id} style={open && clip.rows ? { '--rows': clip.rows, '--hunks': clip.hunks } : undefined}>
      <div className="review-file-head">
        <button type="button" className="review-file-btn" aria-expanded={inert ? undefined : open} disabled={inert} onClick={onToggle} title={f.old ? t('review.renamedFrom', { old: f.old }) : f.path}>
          <Icon.Chevron open={open} size={12} />
          <FileName path={f.path} />
          {badges.filter((b) => b !== 'binary').map((b) => <span key={b} className={`review-badge ${b}`}>{t(`review.state.${b}`)}</span>)}
          {f.staged && can.stage && <span className="review-badge staged">{t('review.state.staged')}</span>}
          {seen && <span className="review-badge seen"><Icon.Check size={12} />{t('review.seen')}</span>}
          <span className="review-count"><DiffCount added={f.added} removed={f.removed} /></span>
        </button>
        {!inert && <div className="review-file-tools">
          {first && <BusyButton className="btn sm" onClick={act[first]}>{label[first]}</BusyButton>}
          <IconButton size="sm" label={t('review.moreOf', { name: splitPath(f.path).name })} aria-haspopup="menu" aria-expanded={!!more} busy={busy} onClick={(e) => setMore(more ? null : e.currentTarget)}><Icon.More size={14} /></IconButton>
        </div>}
      </div>
      {more && (
        <Menu anchor={more} align="right" width={200} label={t('review.moreActions')} onClose={() => setMore(null)}>
          {rest.map((a) => <MenuItem key={a} onClick={() => pick(() => runAct(act[a]))}>{label[a]}</MenuItem>)}
          <MenuItem onClick={() => pick(() => { ev.current.copy(f.path); })}>{t('review.copyPath')}</MenuItem>
          <MenuItem onClick={() => pick(onSeen)}>{t(seen ? 'review.unsee' : 'review.see')}</MenuItem>
          {actions.includes('revert') && <><div className="menu-sep" role="separator" /><MenuItem danger onClick={() => pick(() => runAct(() => onAct({ action: 'revert', path: f.path })))}>{t('review.revert')}</MenuItem></>}
        </Menu>
      )}
      {open && !inert && (
        <div className="review-file-body">
          {!diff || (diff.loading && !diff.parts && !diff.error) ? <p className="review-hint"><LoadingText text={t('review.loading')} /></p>
            : diff.error ? <FailRow local text={diff.error} onRetry={() => ev.current.reread(g, f)} />
            : (diff.tooLarge || diff.binary) && !diff.parts?.some((p) => p.hunks.length) ? <FileImage path={image} name={splitPath(f.path).name} stamp={diff} source={source} onOpen={onOpenFile}>{t(diff.tooLarge ? 'review.tooLarge' : 'review.binaryNote')}</FileImage>
            : diff.tooLarge ? <p className="review-hint">{t('review.tooLarge')}</p>
            : !diff.parts?.some((p) => p.hunks.length) ? <p className="review-hint">{t('review.noLines')}</p>
            : <>{diff.parts.map((p, pi) => (
              <div key={p.part} className={`review-part ${p.part}`}>
                {diff.parts.length > 1 && <div className="review-part-label">{t(`review.part.${p.part}`)}</div>}
                {p.hunks.map((h, i) => (clip.at(pi, i) > 0 &&
                  <div key={h.hash} className="review-hunk">
                    <div className="review-hunk-head">
                      <span className="review-hunk-range">{t('review.fromLine', { n: Number(/\+(\d+)/.exec(h.header)?.[1]) || 1 })}</span>
                      <span className="review-hunk-ctx mono">{h.header.replace(/^@@[^@]*@@\s?/, '')}</span>
                      <span className="grow" />
                      <span className="review-hunk-tools">
                        {p.part === 'unstaged' && !diff.whole && can.revert && <BusyButton className="link-btn review-danger" onClick={() => onAct({ action: 'revertHunk', path: f.path, hunk: i, hash: h.hash })}>{t('review.revert')}</BusyButton>}
                        {p.part === 'unstaged' && !diff.whole && can.stage && <BusyButton className="link-btn" onClick={() => onAct({ action: 'stageHunk', path: f.path, hunk: i, hash: h.hash })}>{t('review.stage')}</BusyButton>}
                        {p.part === 'staged' && !diff.whole && can.unstage && <BusyButton className="link-btn" onClick={() => onAct({ action: 'unstageHunk', path: f.path, hunk: i, hash: h.hash })}>{t('review.unstage')}</BusyButton>}
                      </span>
                    </div>
                    <DiffText text={hunkText(shownLines(h))} headless comment={comment} max={clip.at(pi, i)} />
                  </div>
                ))}
              </div>
            ))}<MoreRows clip={clip} /></>}
        </div>
      )}
    </div>
  );
}, sameBlock);

// 긴 파일을 어디까지 그릴지: 처음에는 앞부분만, [더 보기]로 이어서. at(묶음 자리)는 그 묶음에서 그릴 줄 수
function useClip(parts, comment) {
  const [asked, setAsked] = useState(ROWS_FIRST);
  const hunks = (parts || []).flatMap((p) => p.hunks.map((h) => h.rows || shownLines(h).lines));
  const total = hunks.reduce((s, h) => s + h.length, 0);
  let need = 0;
  if (total > asked && comment.any) {
    const rows = (parts || []).flatMap((p) => p.hunks.flatMap((h) => h.rows || diffRows(hunkText(shownLines(h))).rows.slice(1)));
    need = rows.findLastIndex((r) => r.kind !== 'hunk' && r.kind !== 'meta' && comment.has(r)) + 1;
  }
  const limit = rowsToShow(total, asked, need);
  const show = splitRows(hunks.map((h) => h.length), limit);
  const first = (parts || []).map((_, i) => parts.slice(0, i).reduce((s, p) => s + p.hunks.length, 0));
  // rows·hunks: 그리는 줄 수와 묶음 수(화면 밖 파일을 건너뛸 때의 짐작 높이, review.css .review-file)
  return { at: (part, hunk) => show[first[part] + hunk] || 0, rows: Math.min(total, limit), hunks: show.filter((n) => n > 0).length, rest: total - limit, more: () => setAsked(limit + ROWS_STEP) };
}
function MoreRows({ clip }) {
  const { t } = useT();
  return clip.rest > 0 ? <button type="button" className="link-btn review-rest" onClick={clip.more}>{t('review.moreRows', { n: num(clip.rest) })}</button> : null;
}

// 새로 만들거나 바뀐 그림: 지금 파일을 그대로 보여요(누르면 크게). 그림이 아니거나(path 없음) 읽을 수 없으면 글(children)로.
// stamp: 목록을 다시 읽을 때마다 바뀌는 값(에이전트가 그림을 또 고치면 새 그림으로)
function FileImage({ path, name, stamp, source, onOpen, children }) {
  const { t } = useT();
  const [src, setSrc] = useState('');
  const [bad, setBad] = useState(false);
  const can = !!path && !!source?.preview;
  useEffect(() => {
    if (!can) return undefined;
    let alive = true;
    source.preview({ id: path, name }).then((p) => { if (!alive) return; if (p?.kind === 'image' && p.src) { setSrc(p.src); setBad(false); } else setBad(true); }, () => alive && setBad(true));
    return () => { alive = false; };
  }, [can, path, stamp]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!can || bad) return <p className="review-hint">{children}</p>;
  return <button type="button" className="review-image" aria-label={t('review.openFile') + ' · ' + name} onClick={onOpen || undefined}>{src ? <img src={src} alt={name} draggable={false} onError={() => setBad(true)} /> : <LoadingText text={t('review.loading')} />}</button>;
}

// git 저장소가 아닐 때: 이번 차례에 바뀐 파일(답의 고친 조각)을 보기만
function TurnFile({ f, comment, source, onOpenFile }) {
  const { t } = useT();
  const [open, setOpen] = useState(true);
  const parts = useMemo(() => [{ hunks: [{ rows: diffRows(f.diff || '').rows }] }], [f.diff]);
  const clip = useClip(parts, comment);
  const image = !f.diff && f.path && fileKind(f.path) === 'image' ? f.path : '';
  return (
    <div className={`review-file${open ? ' open' : ''}`}>
      <div className="review-file-head">
        <button type="button" className="review-file-btn" aria-expanded={open} onClick={() => setOpen(!open)} title={f.path || f.file}>
          <Icon.Chevron open={open} size={12} />
          <FileName path={f.file} />
          {f.created && <span className="review-badge added">{t('review.state.added')}</span>}
          <span className="review-count"><DiffCount added={f.added} removed={f.removed} /></span>
        </button>
      </div>
      {open && <div className="review-file-body">{f.diff ? <><DiffText text={f.diff} comment={comment} max={clip.at(0, 0)} /><MoreRows clip={clip} /></> : <FileImage path={image} name={splitPath(f.path || f.file).name} stamp={f} source={source} onOpen={() => onOpenFile(f)}>{t('review.noLines')}</FileImage>}</div>}
    </div>
  );
}

// 줄 의견 쓰는 칸: ⌘Enter 로 달고 Esc·[취소]로 그만둬요(Esc 가 창을 닫지 않게 여기서 멈춤). 쓴 글이 있으면 버리기 전에 물어요.
// typing: 지금 치는 칸. 새로 연 칸이거나, 치던 중에 다시 그려진 칸이면 글 끝에 커서를 둬요(그냥 남아 있던 칸은 커서를 가져가지 않음).
function NoteEditor({ label, initial = '', at, typing, away = false, onType, onSave, onCancel }) {
  const { t } = useT();
  const [text, setText] = useState(initial);
  const [asking, setAsking] = useState(false);
  const ref = useRef(null);
  const focus = () => { const el = ref.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } };
  useEffect(() => { if (typing.current === at) focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = () => { if (text.trim()) onSave({ text: text.trim() }); };
  const cancel = () => { if (text.trim()) setAsking(true); else onCancel(); };
  return (
    <div className="review-note-edit">
      {away && <span className="review-away-line mono">{label}</span>}
      <textarea ref={ref} rows={2} value={text} aria-label={label} placeholder={t('review.comment.placeholder')} onChange={(e) => { setText(e.target.value); onType(e.target.value); }}
        onFocus={() => { typing.current = at; }} onBlur={() => { if (ref.current?.isConnected && document.hasFocus() && typing.current === at) typing.current = ''; }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); }
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
        }} />
      <div className="review-note-actions">
        <button type="button" className="btn sm text" onClick={cancel}>{t('review.comment.cancel')}</button>
        <button type="button" className="btn sm primary" disabled={!text.trim()} onClick={save}>{t('review.comment.save')}</button>
      </div>
      {asking && <Confirm title={t('review.comment.discardAsk')} cancelLabel={t('ui.keepWriting')} confirmLabel={t('ai.card.drop')} danger onClose={() => { setAsking(false); setTimeout(focus); }} onConfirm={() => { setAsking(false); onCancel(); }} />}
    </div>
  );
}
