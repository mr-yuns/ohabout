// 메인 프로세스가 띄우는 확인 창의 글(순수 함수. 시험: test/polish.test.mjs).
// 확인 창은 "~할까요?" 질문 한 줄만 둡니다(단추는 취소·확인).
// 이름·메일·방 이름은 방 서버가 알려 준 값이라 안내용입니다(글자 방향을 뒤집는 문자는 지우고 길이를 자릅니다).
import { stripBidi } from './ipcGuard.mjs';
import { isSolo } from './soloScope.mjs';
import { localError } from './localError.mjs';
import { roomKind, roomWord, thisRoom } from '../core/roomTerms.mjs';
import { askPlaceText } from '../core/viewAsks.mjs';
import { folderServersText as serversText, serverNames } from '../core/workspaceText.mjs';
import { t } from '../core/i18n/index.mjs';
import { whenText } from '../src/lib/format.js';
import { stopsAsk, stopsLine } from '../src/lib/roomExit.js';

export const shown = (value, max = 80) => stripBidi(String(value || '')).replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * 메시지 보기 요청 창의 질문(사람마다 한 번, viewAsks.mjs).
 * @param {{ name: string, places: Array<{ target: string, kind: string }> }} person
 */
export function viewAskText(person) {
  return t('settings.keyAsks.ask', { name: shown(person.name), ...askPlaceText(person.places) });
}

/**
 * 서버가 가진 "대화 구성원 정보"가 없거나 되돌려졌거나 읽을 수 없을 때 묻는 창의 글(info.local: 이 Mac 에 사본이 있음).
 * 사본이 있으면 이 Mac 의 기록으로 이어 가는 것이 기본 선택이고(서버 값으로 덮지 않음), 없으면 새로 시작하는 것뿐입니다.
 * 새로 시작하면 다른 구성원의 기기를 처음 보는 기기처럼 다시 믿습니다(지난 메시지가 사라지지는 않음). 취소하면 멈춘 채로 둡니다.
 */
export function trustBrokenText(info = {}) {
  const w = (key) => t(`desktop.dialog.trustBroken.${key}`);
  // later: 첫 설정·다른 창 위에 겹쳐 뜨지 않고 그 창이 닫힌 뒤에(그동안은 멈춘 채라 안전, DM-220). reject: 왼쪽 단추 이름
  return { ...(info.local ? { message: w('local'), approve: w('localApprove') } : { message: w('fresh'), approve: w('freshApprove'), danger: true }), reject: w('later'), later: true };
}

/**
 * 폴더 연결 확인 창의 글. 질문에는 마지막 폴더 이름만 씁니다(전체 경로는 고르기 창에서 이미 봤습니다).
 * 폰의 폴더 선택 시트와 같은 글(core/workspaceText.mjs WS_ROOM_TEXT.folderAsk·folderOut).
 * @param {string} folder 고른 폴더
 * @param {{ level: string, reason?: string }} risk ipcGuard 의 folderRisk 결과
 * @param {object|boolean|null} room 폴더를 연결할 방(방 상태 또는 room.dm, 모르면 null → 종류 없는 말)
 * @param {string[]} servers 그 폴더에 적힌 MCP 서버의 이름(folderMcpNames). 승인하면 에이전트가 쓸 수 있어 함께 보여요
 */
export function folderConfirmText(folder, risk = {}, room = null, servers = []) {
  const name = String(folder || '').replace(/\/+$/, '').split('/').pop() || String(folder || '');
  const shortName = name.length > 40 ? `${name.slice(0, 38)}…` : name;
  const kind = roomKind(room);
  const ask = t('desktop.dialog.folder.ask', { name: shortName, where: thisRoom(room, '의', t), kind }); // hangul-ok: Korean-only josa argument of a dictionary sentence
  return { message: `${ask} ${risk.level === 'warn' ? folderWarnText(risk) : t('desktop.dialog.folder.out', { where: roomWord(room, '에', t), kind })}${servers.length ? ` ${folderServersText(servers)}` : ''}` }; // hangul-ok: Korean-only josa argument of a dictionary sentence
}

/** 폴더 확인 창에 덧붙일 한 문장(폰의 폴더 시트와 같은 글) */
export const folderServersText = (names = []) => serversText(names, t);

/** 이미 쓰던 폴더에서 보내기 전에 서버만 묻는 창. ×·Esc 는 보내기 취소, [사용 안 함]은 서버 없이 계속 */
export function folderServersAsk(names) {
  return { message: t('desktop.dialog.folder.serversAsk', serverNames(names)), approve: t('desktop.dialog.folder.use'), reject: t('desktop.dialog.folder.skip'), dismissable: true, force: true };
}

/**
 * 폴더를 고를 때 ipcGuard 의 folderRisk 가 돌려준 경고(코드 volume·homeBroad)를 지금 언어의 글로. 코드가 없으면 일반 안내.
 * 코드 없이 까닭 글만 오는 옛 입력은 한국어 글로 알아봐요.
 */
export function folderWarnText(risk) {
  const r = typeof risk === 'string' ? { reason: risk } : risk || {};
  const text = String(r.reason || '');
  if (r.code === 'volume' || /^디스크 전체예요/.test(text)) return t('desktop.dialog.folder.warnVolume'); // hangul-ok: legacy input pattern (older Korean reason text; the code is checked first)
  const home = r.code === 'homeBroad' ? [null, r.dir] : /^~\/(.+) 전체예요/.exec(text); // hangul-ok: legacy input pattern (older Korean reason text; the code is checked first)
  if (home) return t('desktop.dialog.folder.warnHome', { dir: home[1] });
  return t('desktop.dialog.folder.warnOther');
}

// 홈의 세션 일괄 관리 동작 → 사전의 job 이름(archive·unarchive·delete, 그 밖은 other)
const manageJob = (action) => (['archive', 'unarchive', 'delete'].includes(action) ? action : 'other');

// ---------- 끄기·업데이트·창 닫기로 사라지는 화면의 남은 것
// 화면이 알려 준 수(ui:dirty: 쓰다 만 대화상자 글 dialogs)와 메인이 센 실행 중인 터미널(terminals). 쓰던 글과 붙인 파일은 이 Mac 에 남으니 묻지 않아요.
const leftoverNo = (n) => (Number.isSafeInteger(n) && n > 0 ? Math.min(n, 999) : 0);
/** 화면이 보낸 값을 정해진 수만 남겨 받습니다. */
export const cleanLeftovers = (raw) => ({ dialogs: leftoverNo(raw?.dialogs) });
/** 여러 창의 남은 것을 더합니다. */
export function addLeftovers(list = [], terminals = 0) {
  return { dialogs: list.reduce((n, x) => n + leftoverNo(x?.dialogs), 0), terminals: leftoverNo(terminals) };
}
export const hasLeftovers = (left = {}) => ['dialogs', 'terminals'].some((k) => leftoverNo(left[k]) > 0);
/** 사라지는 것을 한 구절로: "실행 중인 터미널 2개, 열어 둔 창에 쓰던 글"(없으면 ''). */
export function leftoverList(left = {}) {
  return [
    left.terminals ? t('desktop.dialog.leftover.terminals', { n: left.terminals }) : '',
    left.dialogs ? t('desktop.dialog.leftover.dialogs') : '',
  ].filter(Boolean).join(', ');
}
// 끄기·업데이트·창 닫기로 사라지는 것을 말하는 한 문장(없으면 '')
const goneText = (left, how) => { const what = leftoverList(left); return what ? t(`desktop.dialog.leftover.${how}`, { what }) : ''; };
/** 내 AI 는 쉬는데 사라질 것만 있을 때 끄기·업데이트 전 확인 창의 글(단추: 끄기·업데이트, 취소). */
export function leftoverQuitText(left, action) {
  const update = action === 'update';
  return {
    message: goneText(left, update ? 'quitUpdate' : 'quitQuit'),
    detail: '',
    buttons: [t(update ? 'desktop.dialog.leftover.updateButton' : 'desktop.dialog.leftover.quitButton'), t('common.cancel')],
  };
}
/** 창을 닫기 전 확인 창의 글(⌘⇧W·빨간 닫기 단추·⌘W). 그 창의 터미널이 끝나고 대화상자 글이 사라집니다. */
export function closeWindowText(left) {
  return { message: goneText(left, 'closeWindow'), detail: '', buttons: [t('desktop.dialog.leftover.closeWindowButton'), t('common.cancel')] };
}

// 내 AI 가 일하는 줄 하나의 "무엇을 하는 중" 구절: 하는 일 · 고친 파일 · 대기 중인 요청 · 백그라운드 작업 · 되풀이
const busyWhat = (b) => [b.running, b.edits ? t('desktop.dialog.busy.fileCount', { n: b.edits }) : '', b.queued ? t('desktop.dialog.busy.queuedCount', { n: b.queued }) : '', b.tasks ? t('desktop.dialog.busy.taskCount', { n: b.tasks }) : '', b.repeats ? t('desktop.dialog.busy.repeatCount', { n: b.repeats }) : ''].filter(Boolean).join(' · ');

// 멈추면 정말 잃는 것만 한 줄씩(입력칸에 남는 요청은 말하지 않아요. busyRooms 의 kept, queueKeep.mjs)
const lostLines = (busy) => {
  const queued = busy.reduce((n, b) => n + (b.queued || 0) - (b.kept?.n || 0), 0);
  return queued > 0 ? [t('desktop.dialog.busy.lostQueue', { n: queued })] : [];
};
// 남은 백그라운드 작업을 다 읽지 못한 곳이 있으면(busyRooms 의 unsure) 더 있을 수 있다는 한 줄
const unsureLines = (busy) => (busy.some((b) => b.unsure) ? [t(busy.some((b) => b.tasks || b.repeats) ? 'ai.chat.stopsMore' : 'ai.chat.stopsMaybe')] : []);
// 위의 목록과 아래의 잃는 것 사이에 빈 줄
const withLost = (lines, lost) => [...lines, ...(lines.length && lost.length ? [''] : []), ...lost].join('\n');

/**
 * 앱을 끄거나 업데이트하려는데 내 AI 가 일하는 중(또는 홈의 세션 일괄 보관·삭제 중)일 때의 확인 창 글.
 * @param {Array<{ title: string, running: string, edits: number, queued: number, manage?: { action, done, total } }>} busy 조정부의 busyRooms()
 * @param {'quit'|'update'} action
 * @param {object} left 함께 사라지는 화면의 남은 것. 있으면 내 AI 의 일 아래에 한 줄로 덧붙입니다.
 */
export function busyQuitText(busy, action, left = {}) {
  const update = action === 'update';
  const sfx = update ? 'Update' : 'Quit';
  const MAX = 6;
  // 홈의 세션 일괄 보관·삭제(manage)는 내 AI 의 일과 따로 한 줄로 보입니다.
  const job = busy.find((b) => b.manage)?.manage;
  const ai = busy.filter((b) => !b.manage);
  const jobName = job ? manageJob(job.action) : '';
  const lines = ai.slice(0, MAX).map((b) => `• ${b.title.length > 30 ? `${b.title.slice(0, 29)}…` : b.title}${busyWhat(b) && `: ${busyWhat(b)}`}`);
  // 홈의 세션이 섞여 있으면 '채널' 대신 '곳'으로 셉니다.
  const on = ai.filter((b) => !b.maybe); // 남은 일이 있는지 모르는 곳은 수에 넣지 않아요
  const solo = on.some((b) => isSolo(b.roomId));
  if (ai.length > MAX) lines.push(t('desktop.dialog.busy.more', { n: ai.length - MAX }));
  if (job) lines.push(t('desktop.dialog.busy.job', { job: jobName, done: job.done, total: job.total }));
  const ask = t(`desktop.dialog.busy.ask${sfx}`);
  const gone = goneText(left, `quit${sfx}`);
  return {
    message: ai.length && !on.length && !job ? ask : on.length ? t(solo ? 'desktop.dialog.busy.messageSolo' : 'desktop.dialog.busy.messageBot', { n: on.length, ask }) : t('desktop.dialog.busy.messageJob', { job: jobName, ask }),
    detail: withLost(lines, [...unsureLines(ai), ...lostLines(ai), ...(ai.some((b) => b.tasks || b.repeats || b.unsure) ? [t('desktop.dialog.busy.tasks')] : []), ...(gone ? [gone] : [])]),
    buttons: [t(`desktop.dialog.busy.waitButton${sfx}`), t(`desktop.dialog.busy.stopButton${sfx}`), t('common.cancel')],
    waiting: t(`desktop.dialog.busy.waiting${on.length || !job ? 'Ai' : 'Job'}${sfx}`),
  };
}

/**
 * ⌘Q 로 끄려는데 내 AI 가 일하는 중일 때 한 번만 묻는 창의 글(단추: 종료 · 취소). 끄면 하던 일은 멈추고 기록에 남깁니다.
 * @param {Array<{ roomId, title: string, running: string, edits: number, queued: number, tasks?: number }>} busy 내 AI 의 일(quitPlan.aiBusy)
 * @param {object} left 함께 사라지는 화면의 남은 것. 묻는 김에 덧붙여 보이고 따로 묻지 않습니다.
 */
export function quitAskText(busy = [], left = {}) {
  const MAX = 6;
  const lines = busy.slice(0, MAX).map((b) => {
    const what = busyWhat(b);
    const title = shown(b.title, 200) || t('desktop.dialog.quitAsk.defaultTitle');
    return `• ${title.length > 30 ? `${title.slice(0, 29)}…` : title}${what ? `: ${what}` : ''}`;
  });
  if (busy.length > MAX) lines.push(t('desktop.dialog.busy.more', { n: busy.length - MAX }));
  const gone = goneText(left, 'quitQuit'), maybe = busy.length > 0 && busy.every((b) => b.maybe); // 모르는 것만 있으면 제목이 그대로 말해요
  return {
    message: t(maybe ? 'desktop.dialog.quitAsk.messageMaybe' : 'desktop.dialog.quitAsk.message'),
    detail: withLost(lines, [...(maybe ? [] : unsureLines(busy)), ...lostLines(busy), ...(gone ? [gone] : [])]),
    buttons: [t('desktop.dialog.quitAsk.end'), t('common.cancel')],
  };
}

/**
 * 받은 파일을 저장하지 못한 까닭을 짧은 안내로(영어 시스템 오류와 전체 경로를 화면에 보이지 않게). update.mjs friendlyUpdateError 와 같은 방식입니다.
 * 이미 우리말인 안내는 그대로 둡니다.
 */
export function saveErrorText(e) {
  const raw = `${e?.code || ''} ${e?.message || ''}`;
  if (/ENOSPC|EDQUOT|No space left/i.test(raw)) return t('desktop.dialog.saveError.noSpace');
  if (/EROFS|read-only file system/i.test(raw)) return t('desktop.dialog.saveError.readOnly');
  if (/EACCES|EPERM|Permission denied|Operation not permitted/i.test(raw)) return t('desktop.dialog.saveError.denied');
  if (e?.local === true || /[가-힣]/.test(String(e?.message || ''))) return String(e.message); // hangul-ok: legacy fallback (older Korean message; the local flag is checked first)
  return t('desktop.dialog.saveError.other');
}

/** 사람이 고른 자리에 쓰기: 다른 디스크(USB·네트워크)일 수 있어, 실패하면 이 Mac 이 아니라 그 저장의 까닭으로 말해요(saveErrorText). */
export async function writePicked(write) {
  try { return await write(); } catch (e) { throw localError(saveErrorText(e), { code: 'save_failed' }); }
}

/**
 * [작업 공간 끝내기] 확인 창(docs/features.md "작업 공간"): 지워지는 것과 남는 것 한 줄. 저장하지 않아 잃는 것이 있을 때만 그 줄을 더해요. 단추는 [작업 공간 끝내기]·[취소].
 * check: workspace.mjs closeCheck 결과 { mode, folder, dirty, files, ignored, ignoredNames, ahead, branch, loose, looseBranches, midway, unknown, linkChanged, missing }.
 * 이름(파일·브랜치·폴더) 뒤에는 조사를 붙이지 않아요(받침을 알 수 없어서).
 * leftover: 남은 작업 폴더를 지우는 창이면 true(제목과 단추만 다름).
 */
// check.stops: 함께 끊기는 백그라운드 작업과 되풀이의 수(orchestrator.stopsIn).
// adopt: 끝내고 곧바로 다른 작업을 가져오면 { name: 그 작업의 이름, note: 함께 달라지는 것(없으면 '') }. 제목이 두 일을 함께 묻고 단추가 [끝내고 가져오기]가 돼요.
export function workspaceCloseText(check = {}, { leftover = false, adopt = null } = {}) { // adopt.jobs: 가져오는 작업에서 함께 멈추는 명령의 수, unsure: 더 있을 수 있음
  const cut = (x, max) => { const s = shown(x, 400); return s.length > max ? `${s.slice(0, max - 1)}…` : s; }; // 잘린 이름은 줄임표로
  const list = (names, n) => ({ list: names.slice(0, 5).map((x) => cut(x, 60)).join(', '), more: n > 5 });
  const w = (key, params) => t(`desktop.dialog.wsClose.${key}`, params);
  const worktree = check.mode === 'worktree';
  const lines = []; // 저장하지 않아 정말 잃는 것만. 없으면 첫 문장으로 끝나요(D-24)
  if (worktree) {
    if (check.dirty > 0) lines.push(w('dirty', { n: check.dirty, ...list(check.files || [], check.dirty) }));
    if (check.ignored > 0) lines.push(w('ignored', list(check.ignoredNames || [], check.ignored)));
    if (check.submodules?.length) lines.push(w('submodules', list(check.submodules, check.submodules.length)));
    if (check.midway) lines.push(w('midway'));
    if (check.linkChanged || check.unknown) lines.push(w('unknown'));
  }
  if (lines.length) lines.push(w('irreversible'));
  const stops = stopsLine({ ...check.stops, jobs: (check.stops?.jobs || 0) + (adopt?.jobs || 0), ...(adopt?.unsure ? { unsure: true } : {}) });
  if (stops) lines.push(stops); // 다시 켤 수 있어 "되돌릴 수 없어요" 뒤에
  const kept = [...(check.ahead > 0 ? [check.branch] : []), ...(check.loose > 0 ? check.looseBranches || [] : [])].filter(Boolean).map((x) => cut(x, 80)).join(', ');
  const task = !worktree && !leftover && check.kept === true; // 채널에서는 끝나지만 그 작업은 에이전트 화면에서 이어 갈 수 있어요
  const keep = task ? w('keepTask') : !worktree ? w('keepFolder') : kept ? w('keepAhead', { n: (check.ahead || 0) + (check.loose || 0), branch: kept }) : w('keepPlain');
  lines.unshift(`${task ? w('directNotes') : w(worktree && !check.missing ? 'worktreeGone' : 'directGone', { leftover })} ${keep}`);
  if (adopt?.note) lines.push(adopt.note);
  const approve = leftover ? w('discard') : adopt ? w('approveAdopt') : w('approve');
  const title = adopt ? w('titleAdopt', { name: cut(adopt.name, 40) }) : w(!leftover ? 'title' : worktree ? 'leftTitle' : 'leftNotesTitle');
  return { message: `${title}\n${lines.join('\n')}`, approve, danger: true, buttons: [approve, t('common.cancel')] };
}

/** 남은 작업 폴더 하나 지우기 확인 창: 정보를 읽은 폴더(check 있음)는 닫기 창과 같은 목록, 정보를 읽지 못한 폴더(check 없음)는 한 줄 안내. */
export function workspaceDiscardText(check) {
  return check ? workspaceCloseText(check, { leftover: true }) : { message: t('desktop.dialog.wsClose.orphan'), approve: t('desktop.dialog.wsClose.discard'), danger: true };
}

/**
 * 넘겨받기 확인 창(재검토 N1): 이 방의 작업 공간이 다른 Mac 에 열려 있을 때 [작업 공간 열기]를 누르면 띄워요. 단추는 [이 Mac에서 열기]·[취소].
 * other: workspaceSync.owner 결과 { name(그 Mac 이름, 모르면 ''), at(서버 줄을 마지막으로 바꾼 때) }.
 */
export function workspaceTakeoverText(other = {}) {
  if (other.unknown) { const go = t('desktop.dialog.takeover.button'); return { message: t('desktop.dialog.takeover.unknown'), approve: go, danger: false, buttons: [go, t('common.cancel')] }; } // 확인하지 못함(MR-19)
  const lines = [];
  if (other.name) lines.push(`${t('desktop.dialog.takeover.where', { name: shown(other.name, 60) })}`);
  const when = other.at && !Number.isNaN(Date.parse(other.at)) ? whenText(other.at) : '';
  if (when) lines.push(`${t('desktop.dialog.takeover.when', { when })}`);
  lines.push(t('desktop.dialog.takeover.note'));
  const button = t('desktop.dialog.takeover.button');
  return { message: `${t('desktop.dialog.takeover.ask')}\n${lines.join('\n')}`, approve: button, danger: false, buttons: [button, t('common.cancel')] };
}

/** 앞의 확인 창이 이미 말한 수(told: 되풀이 수, 또는 { jobs, repeats }) 안이면 묻지 않고, 그보다 많이 남았을 때만 묻는 함수(한 번에 하나의 물음). */
export const askedRepeats = (told, ask) => async (n, opts) => {
  const { jobs = 0, repeats } = told && typeof told === 'object' ? told : { repeats: told };
  return (Number.isSafeInteger(repeats) && n <= repeats && !(opts?.jobs > (Number.isSafeInteger(jobs) ? jobs : 0))) || ask(n, opts);
};

/** 남은 되풀이(/loop·예약)나 백그라운드 작업(jobs)이 멈추는 일(what, lib/roomExit.js stopsAsk)을 시작하기 전의 확인 창. 단추는 [그 일의 이름]·[취소]. */
export function repeatsStopText(what, { n = 0, jobs = 0, unsure = false, ...p } = {}) {
  const { title, go } = stopsAsk(what, { jobs, repeats: n, unsure }, p);
  return { message: title, approve: go, danger: false, buttons: [go, t('common.cancel')] };
}

/** 남은 작업 폴더 모두 지우기 확인 창(재검토 N2). */
export function leftoversDiscardAllText(n) {
  const button = t('desktop.dialog.leftoversDiscardAll.button');
  return { message: t('desktop.dialog.leftoversDiscardAll.message', { n }), approve: button, danger: true, buttons: [button, t('common.cancel')] };
}

// 파일 이름은 위 폴더 한 단계까지(test/index.js): 같은 이름 파일을 헷갈리지 않게. 길면 줄여요
export const fileShown = (path) => shown(String(path || '').split('/').filter(Boolean).slice(-2).join('/'), 60) || shown(path, 60);
/** 파일 경로들 → 하나면 이름, 여럿이면 첫 이름과 나머지 수 */
export const namesShown = (paths) => (paths.length > 1 ? t('desktop.dialog.review.more', { name: fileShown(paths[0]), n: paths.length - 1 }) : fileShown(paths[0]));

/**
 * 변경 사항 창의 되돌리기 확인 창(gitReview.mjs reviewAct 의 confirm). info: { kind: 'file'|'hunk'|'all', name(폴더 안 경로), n, away(휴지통으로 가는 것) }.
 * 질문 한 줄 + "되돌릴 수 없어요."(휴지통으로 옮기는 것이 있으면 그 이름 한 줄 더).
 */
export function reviewRevertText(info = {}) {
  const name = fileShown(info.name);
  const ask = info.kind === 'all' ? t('desktop.dialog.review.all', { n: Number(info.n) || 0 }) : t(info.kind === 'hunk' ? 'desktop.dialog.review.hunk' : 'desktop.dialog.review.file', { name });
  const lines = [ask, t('desktop.dialog.review.cant'), ...(info.away?.length ? [t('desktop.dialog.review.trash', { name: namesShown(info.away) })] : [])];
  const button = t('desktop.dialog.review.approve');
  return { message: lines.join('\n'), approve: button, danger: true, buttons: [button, t('common.cancel')] };
}
