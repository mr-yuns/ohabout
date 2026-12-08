// 메인 프로세스가 띄우는 확인 창의 글(순수 함수. 시험: test/polish.test.mjs).
// 확인 창은 "~할까요?" 질문 한 줄만 둡니다(단추는 취소·확인).
// 이름·메일·방 이름은 방 서버가 알려 준 값이라 안내용입니다(글자 방향을 뒤집는 문자는 지우고 길이를 자릅니다).
import { stripBidi } from './ipcGuard.mjs';
import { isSolo } from './soloScope.mjs';
import { roomKind, roomWord, thisRoom } from '../core/roomTerms.mjs';
import { t } from '../core/i18n/index.mjs';
import { whenText } from '../src/lib/format.js';

export const shown = (value, max = 80) => stripBidi(String(value || '')).replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * 열쇠 확인 창의 글(확인 = 건네주기·받아들이기, 취소). title 은 질문 한 줄(설정의 목록에도 씀), message 는 창에 띄우는 글입니다.
 * 방 열쇠를 건네는 창에는 흐린 보조 한 줄을 붙입니다: 서버가 대화를 계속 보관하므로, 건네면 그 방의 지난 대화 전체가 그 사람에게 열립니다.
 * @param {object} ask 열쇠 보관소의 확인 요청(keys.mjs 의 'ask')
 */
export function keyAskText(ask) {
  const anon = !shown(ask.name);
  const name = shown(ask.name) || t('desktop.dialog.keyAsk.unknownName');
  if (ask.reason === 'seen' || ask.reason === 'changed') {
    return { title: t('desktop.dialog.keyAsk.reloginTitle', { name }), message: t('desktop.dialog.keyAsk.reloginMessage', { name, anon }) };
  }
  const fallback = !shown(ask.targetName);
  const target = shown(ask.targetName) || t(ask.kind === 'space' ? 'desktop.dialog.keyAsk.defaultSpace' : 'desktop.dialog.keyAsk.defaultChannel');
  const title = t('desktop.dialog.keyAsk.title', { name, target, anon, fallback });
  return { title, message: ask.kind === 'room' ? t('desktop.dialog.keyAsk.roomMessage', { title }) : title };
}

/** 확인 요청 목록에서 보여 주는 안내용 메일입니다. 암호화 키 자료는 승인 창 내부에서만 처리합니다. */
export function keyAskDetail(ask) {
  const email = shown(ask.email, 120);
  return email ? `${email}.` : '';
}

/** 기억과 다른 열쇠를 방 서버가 준 사람이 있을 때 화면에 띄우는 알림: 첫 줄에 무슨 일인지, 다음 줄에 어떻게 되는지(앱에서 승인하는 길은 없고, 그 사람의 확인된 기기에서 복구를 마쳐야 함). */
export const keyChangedNotice = (name) => t('desktop.dialog.keyChanged.notice', { who: shown(name) || t('desktop.dialog.keyChanged.unknownName'), anon: !shown(name) });

/**
 * 서버가 가진 "대화 구성원 정보"가 없거나 되돌려졌거나 읽을 수 없을 때 묻는 창의 글(info.local: 이 Mac 에 사본이 있음).
 * 사본이 있으면 이 Mac 의 기록으로 이어 가는 것이 기본 선택이고(서버 값으로 덮지 않음), 없으면 새로 시작하는 것뿐입니다.
 * 새로 시작하면 다른 구성원의 기기를 처음 보는 기기처럼 다시 믿습니다(지난 메시지가 사라지지는 않음). 취소하면 멈춘 채로 둡니다.
 */
export function trustBrokenText(info = {}) {
  return info.local
    ? { message: t('desktop.dialog.trustBroken.local'), approve: t('desktop.dialog.trustBroken.localApprove') }
    : { message: t('desktop.dialog.trustBroken.fresh'), approve: t('desktop.dialog.trustBroken.freshApprove'), danger: true };
}

/**
 * 폴더 연결 확인 창의 글. 질문에는 마지막 폴더 이름만 씁니다(전체 경로는 고르기 창에서 이미 봤습니다).
 * 폰의 폴더 선택 시트와 같은 글(core/workspaceText.mjs WS_ROOM_TEXT.folderAsk·folderOut).
 * @param {string} folder 고른 폴더
 * @param {{ level: string, reason?: string }} risk ipcGuard 의 folderRisk 결과
 * @param {object|boolean|null} room 폴더를 연결할 방(방 상태 또는 room.dm, 모르면 null → 종류 없는 말)
 */
export function folderConfirmText(folder, risk = {}, room = null) {
  const name = String(folder || '').replace(/\/+$/, '').split('/').pop() || String(folder || '');
  const shortName = name.length > 40 ? `${name.slice(0, 38)}…` : name;
  const kind = roomKind(room);
  const ask = t('desktop.dialog.folder.ask', { name: shortName, where: thisRoom(room, '의', t), kind }); // hangul-ok: Korean-only josa argument of a dictionary sentence
  return { message: `${ask} ${risk.level === 'warn' ? folderWarnText(risk) : t('desktop.dialog.folder.out', { where: roomWord(room, '에', t), kind })}` }; // hangul-ok: Korean-only josa argument of a dictionary sentence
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
// 화면이 알려 준 수(ui:dirty: 보내지 않은 첨부 files, 올리는 중인 파일 uploads, 쓰다 만 대화상자 글 dialogs)와 메인이 센 실행 중인 터미널(terminals).
const leftoverNo = (n) => (Number.isSafeInteger(n) && n > 0 ? Math.min(n, 999) : 0);
/** 화면이 보낸 값을 정해진 수만 남겨 받습니다. */
export const cleanLeftovers = (raw) => ({ files: leftoverNo(raw?.files), uploads: leftoverNo(raw?.uploads), dialogs: leftoverNo(raw?.dialogs) });
/** 여러 창의 남은 것을 더합니다. */
export function addLeftovers(list = [], terminals = 0) {
  const sum = { files: 0, uploads: 0, dialogs: 0, terminals: leftoverNo(terminals) };
  for (const x of list) for (const k of ['files', 'uploads', 'dialogs']) sum[k] += leftoverNo(x?.[k]);
  return sum;
}
export const hasLeftovers = (left = {}) => ['files', 'uploads', 'dialogs', 'terminals'].some((k) => leftoverNo(left[k]) > 0);
/** 확인 창에 보일 줄(• 로 시작). */
export function leftoverLines(left = {}) {
  return [
    left.files ? t('desktop.dialog.leftover.files', { n: left.files }) : '',
    left.uploads ? t('desktop.dialog.leftover.uploads', { n: left.uploads }) : '',
    left.dialogs ? (left.dialogs > 1 ? t('desktop.dialog.leftover.dialogsMany', { n: left.dialogs }) : t('desktop.dialog.leftover.dialogsOne')) : '',
    left.terminals ? t('desktop.dialog.leftover.terminals', { n: left.terminals }) : '',
  ].filter(Boolean);
}
/** 내 AI 는 쉬는데 사라질 것만 있을 때 끄기·업데이트 전 확인 창의 글(단추: 끄기·업데이트, 취소). */
export function leftoverQuitText(left, action) {
  const update = action === 'update';
  return {
    message: t(update ? 'desktop.dialog.leftover.quitUpdate' : 'desktop.dialog.leftover.quitQuit'),
    detail: leftoverLines(left).join('\n'),
    buttons: [t(update ? 'desktop.dialog.leftover.updateButton' : 'desktop.dialog.leftover.quitButton'), t('common.cancel')],
  };
}
/** 창을 닫기 전 확인 창의 글(⌘⇧W·빨간 닫기 단추·⌘W). 그 창의 터미널이 끝나고 입력칸의 첨부·대화상자 글이 사라집니다. */
export function closeWindowText(left) {
  return { message: t('desktop.dialog.leftover.closeWindow'), detail: leftoverLines(left).join('\n'), buttons: [t('desktop.dialog.leftover.closeWindowButton'), t('common.cancel')] };
}

// 내 AI 가 일하는 줄 하나의 "무엇을 하는 중" 구절: 하는 일 · 고친 파일 · 대기 중인 요청 · 백그라운드 실행
const busyWhat = (b) => [b.running, b.edits ? t('desktop.dialog.busy.fileCount', { n: b.edits }) : '', b.queued ? t('desktop.dialog.busy.queuedCount', { n: b.queued }) : '', b.tasks ? t('desktop.dialog.busy.taskCount', { n: b.tasks }) : ''].filter(Boolean).join(' · ');

/**
 * 앱을 끄거나 업데이트하려는데 내 AI 가 일하는 중(또는 홈의 세션 일괄 보관·삭제 중)일 때의 확인 창 글.
 * @param {Array<{ title: string, running: string, edits: number, queued: number, manage?: { action, done, total } }>} busy 조정부의 busyRooms()
 * @param {'quit'|'update'} action
 * @param {object} left 함께 사라지는 화면의 남은 것(leftoverLines). 있으면 내 AI 의 일 아래에 덧붙입니다.
 */
export function busyQuitText(busy, action, left = {}) {
  const update = action === 'update';
  const sfx = update ? 'Update' : 'Quit';
  const MAX = 6;
  // 홈의 세션 일괄 보관·삭제(manage)는 내 AI 의 일과 따로 한 줄로 보입니다.
  const job = busy.find((b) => b.manage)?.manage;
  const ai = busy.filter((b) => !b.manage);
  const jobName = job ? manageJob(job.action) : '';
  const lines = ai.slice(0, MAX).map((b) => `• ${b.title.length > 30 ? `${b.title.slice(0, 29)}…` : b.title}: ${busyWhat(b)}`);
  // 홈의 세션이 섞여 있으면 '채널' 대신 '곳'으로 셉니다.
  const solo = ai.some((b) => isSolo(b.roomId));
  if (ai.length > MAX) lines.push(t('desktop.dialog.busy.more', { n: ai.length - MAX }));
  if (job) lines.push(t('desktop.dialog.busy.job', { job: jobName, done: job.done, total: job.total }));
  const gone = leftoverLines(left);
  if (gone.length) lines.push('', t(`desktop.dialog.busy.gone${sfx}`), ...gone);
  const ask = t(`desktop.dialog.busy.ask${sfx}`);
  return {
    message: ai.length ? t(solo ? 'desktop.dialog.busy.messageSolo' : 'desktop.dialog.busy.messageBot', { n: ai.length, ask }) : t('desktop.dialog.busy.messageJob', { job: jobName, ask }),
    detail: [
      ...lines,
      '',
      t(`desktop.dialog.busy.wait${sfx}`),
      t(`desktop.dialog.busy.stop${sfx}${job ? 'Job' : 'Queue'}`),
      ...(ai.some((b) => b.tasks) ? [t(`desktop.dialog.busy.tasks${sfx}`)] : []),
    ].join('\n'),
    buttons: [t(`desktop.dialog.busy.waitButton${sfx}`), t(`desktop.dialog.busy.stopButton${sfx}`), t('common.cancel')],
    waiting: t(`desktop.dialog.busy.waiting${ai.length ? 'Ai' : 'Job'}${sfx}`),
  };
}

/**
 * ⌘Q 로 끄려는데 내 AI 가 일하는 중일 때 한 번만 묻는 창의 글(단추: 끝내기 · 취소). 끝내면 하던 일은 멈추고 기록에 남깁니다.
 * @param {Array<{ roomId, title: string, running: string, edits: number, queued: number, tasks?: number }>} busy 내 AI 의 일(quitPlan.aiBusy)
 * @param {object} left 함께 사라지는 화면의 남은 것(leftoverLines). 묻는 김에 덧붙여 보이고 따로 묻지 않습니다.
 */
export function quitAskText(busy = [], left = {}) {
  const MAX = 6;
  const lines = busy.slice(0, MAX).map((b) => {
    const what = busyWhat(b);
    const title = shown(b.title, 200) || t('desktop.dialog.quitAsk.defaultTitle');
    return `• ${title.length > 30 ? `${title.slice(0, 29)}…` : title}${what ? `: ${what}` : ''}`;
  });
  if (busy.length > MAX) lines.push(t('desktop.dialog.busy.more', { n: busy.length - MAX }));
  const gone = leftoverLines(left);
  if (gone.length) lines.push('', t('desktop.dialog.quitAsk.gone'), ...gone);
  return {
    message: t('desktop.dialog.quitAsk.message'),
    detail: [...lines, '', t('desktop.dialog.quitAsk.tail')].join('\n'),
    buttons: [t('desktop.dialog.quitAsk.end'), t('common.cancel')],
  };
}

/**
 * 받은 파일을 저장하지 못한 까닭을 짧은 안내로(영어 시스템 오류와 전체 경로를 화면에 보이지 않게). update.mjs friendlyUpdateError 와 같은 방식입니다.
 * 이미 우리말인 안내는 그대로 둡니다.
 */
export function saveErrorText(e) {
  const raw = `${e?.code || ''} ${e?.message || ''}`;
  if (/ENOSPC|No space left/i.test(raw)) return t('desktop.dialog.saveError.noSpace');
  if (/EROFS|read-only file system/i.test(raw)) return t('desktop.dialog.saveError.readOnly');
  if (/EACCES|EPERM|Permission denied|Operation not permitted/i.test(raw)) return t('desktop.dialog.saveError.denied');
  if (e?.local === true || /[가-힣]/.test(String(e?.message || ''))) return String(e.message); // hangul-ok: legacy fallback (older Korean message; the local flag is checked first)
  return t('desktop.dialog.saveError.other');
}

/**
 * [작업 공간 닫기] 확인 창(docs/features.md "작업 공간"): 무엇이 지워지고 무엇이 남는지. 단추는 [작업 공간 닫기]·[취소].
 * check: workspace.mjs closeCheck 결과 { mode, folder, dirty, files, ignored, ignoredNames, ahead, branch, unknown, linkChanged, missing }.
 * 이름(파일·브랜치·폴더) 뒤에는 조사를 붙이지 않아요(받침을 알 수 없어서).
 * leftover: 남은 작업 폴더를 지우는 창이면 true(제목과 단추만 다름).
 */
export function workspaceCloseText(check = {}, { leftover = false } = {}) {
  const cut = (x, max) => { const s = shown(x, 400); return s.length > max ? `${s.slice(0, max - 1)}…` : s; }; // 잘린 이름은 줄임표로
  const list = (names, n) => ({ list: names.slice(0, 5).map((x) => cut(x, 60)).join(', '), more: n > 5 });
  const w = (key, params) => t(`desktop.dialog.wsClose.${key}`, params);
  const lines = [];
  if (check.mode === 'worktree') {
    lines.push(w('worktreeGone'));
    if (check.missing) lines.push(w('missing'));
    if (check.dirty > 0) lines.push(w('dirty', { n: check.dirty, ...list(check.files || [], check.dirty) }));
    if (check.ignored > 0) lines.push(w('ignored', list(check.ignoredNames || [], check.ignored)));
    if (check.submodules?.length) lines.push(w('submodules', list(check.submodules, check.submodules.length)));
    if (check.linkChanged) lines.push(w('linkChanged'));
    else if (check.unknown) lines.push(w('unknown'));
    lines.push(check.ahead > 0 ? w('keepAhead', { n: check.ahead, branch: cut(check.branch, 80) }) : w('keepPlain'));
  } else {
    lines.push(w('directGone'));
    const name = String(check.folder || '').replace(/\/+$/, '').split('/').pop();
    lines.push(name ? w('keepFolderNamed', { name: cut(name, 60) }) : w('keepFolder'));
  }
  lines.push(w('irreversible'));
  const approve = leftover ? w('discard') : w('approve');
  return { message: `${w(leftover ? 'leftTitle' : 'title')}\n${lines.join('\n')}`, approve, danger: true, buttons: [approve, t('common.cancel')] };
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
  const lines = [];
  if (other.name) lines.push(`• ${t('desktop.dialog.takeover.where', { name: shown(other.name, 60) })}`);
  const when = other.at && !Number.isNaN(Date.parse(other.at)) ? whenText(other.at) : '';
  if (when) lines.push(`• ${t('desktop.dialog.takeover.when', { when })}`);
  lines.push(`• ${t('desktop.dialog.takeover.note')}`);
  const button = t('desktop.dialog.takeover.button');
  return { message: `${t('desktop.dialog.takeover.ask')}\n${lines.join('\n')}`, approve: button, danger: false, buttons: [button, t('common.cancel')] };
}

/** 남은 작업 폴더 모두 지우기 확인 창(재검토 N2). */
export function leftoversDiscardAllText(n) {
  const button = t('desktop.dialog.leftoversDiscardAll.button');
  return { message: t('desktop.dialog.leftoversDiscardAll.message', { n }), approve: button, danger: true, buttons: [button, t('common.cancel')] };
}

/**
 * 변경 사항 창의 되돌리기 확인 창(gitReview.mjs reviewAct 의 confirm). info: { kind: 'file'|'hunk'|'all', name(폴더 안 경로), n, fresh(새 파일이 있음) }.
 * 질문 한 줄 + "되돌릴 수 없어요."(새 파일이 있으면 휴지통으로 옮긴다는 한 줄 더). 파일 이름은 위 폴더 한 단계까지, 길면 줄여요.
 */
export function reviewRevertText(info = {}) {
  const file = String(info.name || '').split('/').filter(Boolean).slice(-2).join('/'); // 위 폴더 한 단계까지(test/index.js): 같은 이름 파일을 헷갈리지 않게
  const name = shown(file, 60) || shown(info.name, 60);
  const ask = info.kind === 'all' ? t('desktop.dialog.review.all', { n: Number(info.n) || 0 }) : t(info.kind === 'hunk' ? 'desktop.dialog.review.hunk' : 'desktop.dialog.review.file', { name });
  const lines = [ask, t('desktop.dialog.review.cant'), ...(info.fresh ? [t('desktop.dialog.review.trash')] : [])];
  const button = t('desktop.dialog.review.approve');
  return { message: lines.join('\n'), approve: button, danger: true, buttons: [button, t('common.cancel')] };
}
