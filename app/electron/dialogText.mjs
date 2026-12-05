// 메인 프로세스가 띄우는 확인 창의 글(순수 함수. 시험: test/polish.test.mjs).
// 확인 창은 "~할까요?" 질문 한 줄만 둡니다(단추는 취소·확인).
// 이름·메일·방 이름은 방 서버가 알려 준 값이라 안내용입니다(글자 방향을 뒤집는 문자는 지우고 길이를 자릅니다).
import { stripBidi } from './ipcGuard.mjs';
import { isSolo } from './soloScope.mjs';
import { WS_ROOM_TEXT, WS_TEXT } from '../core/workspaceText.mjs';
import { whenText } from '../src/lib/format.js';

export const shown = (value, max = 80) => stripBidi(String(value || '')).replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * 열쇠 확인 창의 글(확인 = 건네주기·받아들이기, 취소). title 은 질문 한 줄(설정의 목록에도 씀), message 는 창에 띄우는 글입니다.
 * 방 열쇠를 건네는 창에는 흐린 보조 한 줄을 붙입니다: 서버가 대화를 계속 보관하므로, 건네면 그 방의 지난 대화 전체가 그 사람에게 열립니다.
 * @param {object} ask 열쇠 보관소의 확인 요청(keys.mjs 의 'ask')
 */
export function keyAskText(ask) {
  const name = shown(ask.name) || '이름을 알 수 없는 사람';
  if (ask.reason === 'seen' || ask.reason === 'changed') {
    return { title: `${name} 님이 새 기기에서 다시 로그인했어요.`, message: `${name} 님이 계정 확인을 마치면 자동으로 처리돼요.` };
  }
  const target = shown(ask.targetName) || (ask.kind === 'space' ? '이 워크스페이스' : '이 채널');
  const title = `${name} 님이 ‘${target}’의 메시지를 볼 수 있게 할까요?`;
  return { title, message: ask.kind === 'room' ? `${title} 이전 메시지도 모두 보여요.` : title };
}

/** 확인 요청 목록에서 보여 주는 안내용 메일입니다. 암호화 키 자료는 승인 창 내부에서만 처리합니다. */
export function keyAskDetail(ask) {
  const email = shown(ask.email, 120);
  return email ? `${email}.` : '';
}

/** 거절한 요청 한 줄(설정 › 계정): 무엇을 거절했는지. */
export function keyDeniedText(d) {
  const name = shown(d.name) || '이름을 알 수 없는 사람';
  if (d.type === 'trust') return `새 기기에서 다시 로그인한 ${name} 님을 승인하지 않았어요.`;
  const target = shown(d.targetName) || (d.kind === 'space' ? '워크스페이스' : '채널');
  return `${name} 님이 ‘${target}’의 메시지를 볼 수 있게 하지 않았어요.`;
}

/** 기억과 다른 열쇠를 방 서버가 준 사람이 있을 때 화면에 띄우는 알림: 첫 줄에 무슨 일인지, 다음 줄에 어떻게 되는지(앱에서 승인하는 길은 없고, 그 사람의 확인된 기기에서 복구를 마쳐야 함). */
export const keyChangedNotice = (name) => { const who = shown(name) || '어느 구성원'; return `${who} 님이 새 기기에서 다시 로그인했어요.\n지난 메시지는 ${who} 님이 원래 쓰던 기기에서 확인을 마치면 다시 볼 수 있어요.`; };

/**
 * 서버가 가진 "대화 구성원 정보"가 없거나 되돌려졌거나 읽을 수 없을 때 묻는 창의 글(info.local: 이 Mac 에 사본이 있음).
 * 사본이 있으면 이 Mac 의 기록으로 이어 가는 것이 기본 선택이고(서버 값으로 덮지 않음), 없으면 새로 시작하는 것뿐입니다.
 * 새로 시작하면 다른 구성원의 기기를 처음 보는 기기처럼 다시 믿습니다(지난 메시지가 사라지지는 않음). 취소하면 멈춘 채로 둡니다.
 */
export function trustBrokenText(info = {}) {
  return info.local
    ? { message: '보안 확인이 필요해요\n서버에 있는 채널·다이렉트 메시지 구성원 정보가 이 Mac에 남아 있는 것과 달라요. 이 Mac의 기록으로 이어 갈까요? 취소하면 멈춘 채로 두고, 다음 로그인 때 다시 물어요.', approve: '이 Mac 기록으로 이어 가기' }
    : { message: '보안 확인이 필요해요\n서버에서 내 채널·다이렉트 메시지 구성원 정보를 불러오지 못했어요. 새로 시작하면 다른 구성원의 기기를 처음 보는 기기처럼 다시 믿게 돼요. 취소하면 멈춘 채로 두고, 다음 로그인 때 다시 물어요.', approve: '새로 시작', danger: true };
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
  return { message: `${WS_ROOM_TEXT.folderAsk(shortName, room)} ${risk.level === 'warn' ? risk.reason : WS_ROOM_TEXT.folderOut(room)}` };
}

const MANAGE_NAME = { archive: '보관', unarchive: '보관 해제', delete: '삭제' };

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
    left.files ? `• 보내지 않은 첨부 ${left.files}개` : '',
    left.uploads ? `• 올리는 중인 파일 ${left.uploads}개` : '',
    left.dialogs ? `• 쓰다 만 대화상자 글${left.dialogs > 1 ? ` ${left.dialogs}개` : ''}` : '',
    left.terminals ? `• 실행 중인 터미널 ${left.terminals}개` : '',
  ].filter(Boolean);
}
/** 내 AI 는 쉬는데 사라질 것만 있을 때 끄기·업데이트 전 확인 창의 글(단추: 끄기·업데이트, 취소). */
export function leftoverQuitText(left, action) {
  const update = action === 'update';
  return {
    message: update ? '업데이트하면 앱이 다시 시작되고 아래 내용이 사라져요. 업데이트할까요?' : '앱을 끄면 아래 내용이 사라져요. 앱을 끌까요?',
    detail: leftoverLines(left).join('\n'),
    buttons: [update ? '업데이트' : '종료', '취소'],
  };
}
/** 창을 닫기 전 확인 창의 글(⌘⇧W·빨간 닫기 단추·⌘W). 그 창의 터미널이 끝나고 입력칸의 첨부·대화상자 글이 사라집니다. */
export function closeWindowText(left) {
  return { message: '창을 닫으면 아래 내용이 사라져요. 창을 닫을까요?', detail: leftoverLines(left).join('\n'), buttons: ['창 닫기', '취소'] };
}

/**
 * 앱을 끄거나 업데이트하려는데 내 AI 가 일하는 중(또는 홈의 세션 일괄 보관·삭제 중)일 때의 확인 창 글.
 * @param {Array<{ title: string, running: string, edits: number, queued: number, manage?: { action, done, total } }>} busy 조정부의 busyRooms()
 * @param {'quit'|'update'} action
 * @param {object} left 함께 사라지는 화면의 남은 것(leftoverLines). 있으면 내 AI 의 일 아래에 덧붙입니다.
 */
export function busyQuitText(busy, action, left = {}) {
  const verb = action === 'update' ? '업데이트' : '종료';
  const MAX = 6;
  // 홈의 세션 일괄 보관·삭제(manage)는 내 AI 의 일과 따로 한 줄로 보입니다.
  const job = busy.find((b) => b.manage)?.manage;
  const ai = busy.filter((b) => !b.manage);
  const jobName = job ? MANAGE_NAME[job.action] || '정리' : '';
  const lines = ai.slice(0, MAX).map((b) => {
    const what = [b.running, b.edits ? `고친 파일 ${b.edits}개` : '', b.queued ? `대기 중인 요청 ${b.queued}개` : '', b.tasks ? `백그라운드 실행 ${b.tasks}개` : ''].filter(Boolean).join(' · ');
    return `• ${b.title.length > 30 ? `${b.title.slice(0, 29)}…` : b.title}: ${what}`;
  });
  // 홈의 세션이 섞여 있으면 '채널' 대신 '곳'으로 셉니다.
  const solo = ai.some((b) => isSolo(b.roomId));
  if (ai.length > MAX) lines.push(solo ? `• 그 밖에 ${ai.length - MAX}곳` : `• 그 밖에 ${ai.length - MAX}곳`);
  if (job) lines.push(`• 작업 ${jobName}: ${job.done.toLocaleString('ko-KR')}/${job.total.toLocaleString('ko-KR')}개`);
  const gone = leftoverLines(left);
  if (gone.length) lines.push('', `${action === 'update' ? '업데이트하면' : '끄면'} 함께 사라져요:`, ...gone);
  const ask = action === 'update' ? '업데이트할까요?' : '앱을 끌까요?';
  return {
    message: ai.length ? `${solo ? `에이전트가 ${ai.length}곳` : `봇·작업 공간이 ${ai.length}곳`}에서 일하는 중이에요. ${ask}` : `작업을 ${jobName}하는 중이에요. ${ask}`,
    detail: [
      ...lines,
      '',
      `끝나면 ${verb}: 하던 일이 끝나면 ${action === 'update' ? '업데이트해요' : '꺼요'}.`,
      `멈추고 ${verb}: 지금 멈추고 ${job ? '남은 작업은 그대로 둬요' : '대기 중인 요청은 보내지 않아요'}.`,
      ...(ai.some((b) => b.tasks) ? [`백그라운드 실행은 기다리지 않고 ${action === 'update' ? '업데이트하면' : '끄면'} 함께 멈춰요.`] : []),
    ].join('\n'),
    buttons: [`끝나면 ${verb}`, `멈추고 ${verb}`, '취소'],
    waiting: ai.length ? (action === 'update' ? '하던 일이 끝나면 업데이트해요.' : '하던 일이 끝나면 앱을 꺼요.') : `작업 정리가 끝나면 ${action === 'update' ? '업데이트해요' : '앱을 꺼요'}.`,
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
    const what = [b.running, b.edits ? `고친 파일 ${b.edits}개` : '', b.queued ? `대기 중인 요청 ${b.queued}개` : '', b.tasks ? `백그라운드 실행 ${b.tasks}개` : ''].filter(Boolean).join(' · ');
    const title = shown(b.title, 200) || '작업 공간';
    return `• ${title.length > 30 ? `${title.slice(0, 29)}…` : title}${what ? `: ${what}` : ''}`;
  });
  if (busy.length > MAX) lines.push(`• 그 밖에 ${busy.length - MAX}곳`);
  const gone = leftoverLines(left);
  if (gone.length) lines.push('', '끄면 함께 사라져요:', ...gone);
  return {
    message: '봇·작업 공간이 일하는 중이에요. 그래도 끝낼까요?',
    detail: [...lines, '', '끝내면 하던 일은 멈추고 기록에 남겨요.'].join('\n'),
    buttons: ['끝내기', '취소'],
  };
}

/**
 * 받은 파일을 저장하지 못한 까닭을 짧은 우리말로(영어 시스템 오류와 전체 경로를 화면에 보이지 않게). update.mjs friendlyUpdateError 와 같은 방식입니다.
 * 이미 우리말인 안내는 그대로 둡니다.
 */
export function saveErrorText(e) {
  const raw = `${e?.code || ''} ${e?.message || ''}`;
  if (/ENOSPC|No space left/i.test(raw)) return '디스크 공간이 부족해 파일을 저장하지 못했어요. 공간을 비운 뒤 다시 시도해 주세요.';
  if (/EROFS|read-only file system/i.test(raw)) return '읽기 전용 위치라 파일을 저장하지 못했어요. 다른 폴더를 선택해 주세요.';
  if (/EACCES|EPERM|Permission denied|Operation not permitted/i.test(raw)) return '이 폴더에 저장할 권한이 없어요. 다른 폴더를 선택해 주세요.';
  if (/[가-힣]/.test(String(e?.message || ''))) return String(e.message);
  return '파일을 저장하지 못했어요. 다른 폴더를 선택해 다시 시도해 주세요.';
}

/**
 * [작업 공간 닫기] 확인 창(docs/features.md "작업 공간"): 무엇이 지워지고 무엇이 남는지. 단추는 [작업 공간 닫기]·[취소].
 * check: workspace.mjs closeCheck 결과 { mode, folder, dirty, files, ignored, ignoredNames, ahead, branch, unknown, linkChanged, missing }.
 * 이름(파일·브랜치·폴더) 뒤에는 조사를 붙이지 않아요(받침을 알 수 없어서).
 */
export function workspaceCloseText(check = {}) {
  const cut = (x, max) => { const t = shown(x, 400); return t.length > max ? `${t.slice(0, max - 1)}…` : t; }; // 잘린 이름은 줄임표로
  const list = (names, n) => `${names.slice(0, 5).map((x) => cut(x, 60)).join(', ')}${n > 5 ? ' 외' : ''}`;
  const lines = [];
  if (check.mode === 'worktree') {
    lines.push('• 지워져요: 작업 폴더, 작업 기억(WORK.md), 작업 공간 일지와 이어 가던 작업 정보');
    if (check.missing) lines.push('• 작업 폴더는 이미 없어요.');
    if (check.dirty > 0) lines.push(`• 커밋하지 않은 변경 ${check.dirty}개도 지워져요: ${list(check.files || [], check.dirty)}`);
    if (check.ignored > 0) lines.push(`• git이 무시하는 파일도 함께 지워져요: ${list(check.ignoredNames || [], check.ignored)}`);
    if (check.submodules?.length) lines.push(`• 하위 모듈 안의 변경은 확인하지 않았어요. 작업 폴더와 함께 지워져요: ${list(check.submodules, check.submodules.length)}`);
    if (check.linkChanged) lines.push('• 작업 폴더의 git 연결이 바뀌어 변경을 확인하지 못했어요. 남길 것이 있으면 먼저 옮겨 주세요.');
    else if (check.unknown) lines.push('• 저장소 상태를 확인하지 못했어요. 남길 것이 있으면 먼저 옮겨 주세요.');
    lines.push(check.ahead > 0
      ? `• 남아요: 원래 저장소, 커밋 ${check.ahead}개가 있는 브랜치(${cut(check.branch, 80)}), 패널의 지난 기록`
      : '• 남아요: 원래 저장소, 패널의 지난 기록(새 커밋이 없는 작업 브랜치는 지워져요)');
  } else {
    lines.push('• 지워져요: 작업 기억(WORK.md), 작업 공간 일지와 이어 가던 작업 정보');
    const name = String(check.folder || '').replace(/\/+$/, '').split('/').pop();
    lines.push(`• 남아요: 선택한 폴더와 그 안의 파일${name ? `(${cut(name, 60)})` : ''}, 패널의 지난 기록`);
  }
  lines.push('지운 것은 되돌릴 수 없어요.');
  return { message: `작업 공간을 닫을까요?\n${lines.join('\n')}`, approve: '작업 공간 닫기', danger: true, buttons: ['작업 공간 닫기', '취소'] };
}

/**
 * 넘겨받기 확인 창(재검토 N1): 이 방의 작업 공간이 다른 Mac 에 열려 있을 때 [작업 공간 열기]를 누르면 띄워요. 단추는 [이 Mac에서 열기]·[취소].
 * other: workspaceSync.owner 결과 { name(그 Mac 이름, 모르면 ''), at(서버 줄을 마지막으로 바꾼 때) }.
 */
export function workspaceTakeoverText(other = {}) {
  const lines = [];
  if (other.name) lines.push(`• ${WS_TEXT.takeoverWhere(shown(other.name, 60))}`);
  const when = other.at && !Number.isNaN(Date.parse(other.at)) ? whenText(other.at) : '';
  if (when) lines.push(`• ${WS_TEXT.takeoverWhen(when)}`);
  lines.push(`• ${WS_TEXT.takeoverNote}`);
  return { message: `${WS_TEXT.takeoverAsk}\n${lines.join('\n')}`, approve: WS_TEXT.takeoverButton, danger: false, buttons: [WS_TEXT.takeoverButton, '취소'] };
}

/** 남은 작업 폴더 모두 지우기 확인 창(재검토 N2). */
export function leftoversDiscardAllText(n) {
  return { message: `남은 작업 폴더 ${n}개를 모두 지울까요?\n• 작업 폴더와 그 안의 커밋하지 않은 변경, git이 무시하는 파일이 모두 지워져요.\n• 커밋이 있는 브랜치와 원래 저장소는 남아요.\n지운 것은 되돌릴 수 없어요.`, approve: WS_TEXT.leftDiscardAll, danger: true, buttons: [WS_TEXT.leftDiscardAll, '취소'] };
}
