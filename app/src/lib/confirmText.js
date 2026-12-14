import { t as tNow } from '../../core/i18n/index.mjs';
// 확인 창의 글을 질문(굵게)과 보조 글(작고 옅게)로 나눕니다.
// 첫 "?" 에서 끝나는 문장만 질문이고, 그 뒤는 줄바꿈이 있든 "?" 가 또 있든 모두 보조 글입니다.
// "?" 는 뒤에 공백이나 글 끝이 올 때만 문장 끝으로 봅니다(주소의 "?a=1" 은 문장 끝이 아님). 닫는 따옴표·괄호는 질문에 붙입니다.
// "?" 로 끝나는 문장이 없으면 글 전체가 질문입니다.
export function splitConfirmTitle(title) {
  const t = String(title ?? '').trim();
  const m = t.match(/\?[’”'"」』)\]]*(?=\s|$)/);
  if (!m) return { q: t, sub: '' };
  const end = m.index + m[0].length;
  return { q: t.slice(0, end).trim(), sub: t.slice(end).trim() };
}

// 앱 안의 확인 창([취소] [동작]) 단추: 질문 문장의 동사에서 단추 이름과 위험 표시를 정합니다.
// 빨간 단추는 지우기·내보내기(사람)·빼기·덮어쓰기처럼 없애는 동작만이고(U-007, 용어집 '확인 창'), 나가기·중지·거절·재설정을 포함한 그 밖은 강조색 단추입니다. 알 수 없으면 "확인".
// (AI 권한 요청·메시지 보기 요청처럼 남이 묻는 것을 받아들이는 창은 ConfirmModal 의 [거절] [승인] 을 그대로 씁니다.)
// hangul-ok-start: phase 3 (matches Korean confirm titles; the English titles are matched by EN_ACTIONS)
const ACTIONS = [
  [/삭제할까요\?/, '삭제', true], [/지울까요\?/, '지우기', true], [/나갈까요\?/, '나가기', false],
  [/님을 [^?]*내보낼까요\?/, '내보내기', true], [/내보낼까요\?/, '내보내기', false], [/뺄까요\?/, '빼기', true], [/사용을? 중지할까요\?|중지할까요\?/, '중지', false], [/거절할까요\?/, '거절', false],
  [/보관을 해제할까요\?|해제할까요\?/, '해제', false], [/보관할까요\?/, '보관', false], [/숨길까요\?/, '숨기기', false],
  [/끌까요\?/, '끄기', false], [/켤까요\?/, '켜기', false], [/넘길까요\?/, '넘기기', false], [/넘겨받을까요\?/, '넘겨받기', false],
  [/돌려보낼까요\?/, '돌려보내기', false], [/보낼까요\?/, '보내기', false], [/덮어쓸까요\?/, '덮어쓰기', true], [/재설정할까요\?/, '재설정', false],
  [/거둘까요\?/, '거두기', false], [/이어 갈까요\?/, '이어 가기', false], [/관리자로 정할까요\?/, '관리자로 지정', false], [/공유할까요\?/, '공유', false],
  [/제안받을까요\?/, '제안받기', false], [/되감을까요\?/, '되감기', false], [/시작할까요\?/, '시작', false], [/업데이트할까요\?/, '업데이트', false], [/설치할까요\?/, '설치', false],
  [/연결할까요\?/, '연결', false], [/로그아웃할까요\?/, '로그아웃', false], [/건너뛸까요\?/, '건너뛰기', false],
  [/바꿀까요\?/, '바꾸기', false], [/저장할까요\?/, '저장', false], [/승인할까요\?/, '승인', false], [/되돌릴까요\?/, '되돌리기', false],
];
// hangul-ok-end
// 영어 확인 창: 질문 첫 낱말의 동사로 정합니다. [정규식, 단추 이름 열쇠, 위험 표시]
const EN_ACTIONS = [
  [/^Stop setting up\b/, 'ok', false], // 한국어 "처음 설정을 그만둘까요?" 와 같이 확인(위험 표시 없음)
  [/^Unblock\b/, 'unblock', false], [/^Transfer\b/, 'transfer', false], [/\bAdvance anyway\?/, 'advance', false], [/^Finish .* and advance to\b/, 'advance', false],
  [/^Keep the files and rewind\b/, 'rewind', false], [/\bGet suggestions\b/, 'suggest', false], [/\bRevert\?\s*$/, 'undo', false],
  [/^Delete\b/, 'delete', true], [/^Leave\b/, 'leave', false], [/^Remove\b/, 'remove', true], [/^(Stop|Disable)\b/, 'stop', false], [/^(Decline|Reject)\b/, 'reject', false],
  [/^Unarchive\b/, 'unarchive', false], [/^Archive\b/, 'archive', false], [/^Hide\b/, 'hide', false], [/^Turn off\b/, 'off', false], [/^Turn on\b/, 'on', false],
  [/^Hand off\b/, 'handOff', false], [/^Take over\b/, 'takeOver', false], [/^Send back\b/, 'sendBack', false], [/^(Send|Post)\b/, 'send', false],
  [/^Overwrite\b/, 'overwrite', true], [/^Reset\b/, 'reset', false], [/^Withdraw\b/, 'withdraw', false], [/^Continue\b/, 'resume', false],
  [/^Make .* admin\b/, 'makeAdmin', false], [/^Share\b/, 'share', false], [/^Rewind\b/, 'rewind', false], [/^Start\b/, 'start', false],
  [/^Update\b/, 'update', false], [/^Install\b/, 'install', false], [/^Connect\b/, 'connect', false], [/^Sign out\b/, 'signOut', false],
  [/^Skip\b/, 'skip', false], [/^(Change|Switch)\b/, 'change', false], [/^Save\b/, 'save', false], [/^Approve\b/, 'approve', false], [/^(Undo|Revert)\b/, 'undo', false],
];
const KO_KEY = { 삭제: 'delete', 지우기: 'clear', 나가기: 'leave', 내보내기: 'kick', 빼기: 'remove', 중지: 'stop', 거절: 'reject', 해제: 'unarchive', 보관: 'archive', 숨기기: 'hide', 끄기: 'off', 켜기: 'on', 넘기기: 'handOff', 넘겨받기: 'takeOver', 돌려보내기: 'sendBack', 보내기: 'send', 덮어쓰기: 'overwrite', 재설정: 'reset', 거두기: 'withdraw', '이어 가기': 'resume', '관리자로 지정': 'makeAdmin', 공유: 'share', 제안받기: 'suggest', 되감기: 'rewind', 시작: 'start', 업데이트: 'update', 설치: 'install', 연결: 'connect', 로그아웃: 'signOut', 건너뛰기: 'skip', 바꾸기: 'change', 저장: 'save', 승인: 'approve', 되돌리기: 'undo' }; // hangul-ok: phase 3 (maps the Korean confirm verbs to label keys)
// 제목 전체에서 가장 앞에 나오는 동사를 씁니다(따옴표 안 이름에 "? "가 있어 질문이 일찍 잘려도 맞게, 뒤 보조 글의 동사보다 질문이 먼저).
// 같은 자리에서 시작하면 목록에서 앞에 둔(더 구체적인) 것이 이깁니다.
export function confirmAction(title) {
  const t = String(title ?? '');
  let best = null;
  for (const [re, label, danger] of ACTIONS) {
    const m = re.exec(t);
    if (m && (!best || m.index < best.at)) best = { at: m.index, key: KO_KEY[label], danger };
  }
  // 영어 제목은 한국어 제목에서 아무것도 못 찾았고 제목에 한글이 없을 때만 봅니다(한국어 제목이 영어 이름으로 시작해도 한국어 단추가 바뀌지 않게).
  // 따옴표 안의 이름은 빼고 봐요(영어 화면의 Delete "배포 준비"? 처럼 한글 이름이 든 영어 제목도 영어 동사로, 빨간 단추가 그대로).
  if (!best && !/[가-힣]/.test(t.replace(/["“'‘][^"”'’]*["”'’]/g, ''))) { // hangul-ok: detects Korean titles
    for (const [re, key, danger] of EN_ACTIONS) {
      const m = re.exec(t.trim());
      if (m && (!best || m.index < best.at)) best = { at: m.index, key, danger };
    }
  }
  return best ? { label: tNow(`misc.confirm.${best.key}`), danger: best.danger } : { label: tNow('misc.confirm.ok'), danger: false };
}

// 업데이트 확인 창의 질문. 내 AI 가 일하는 중이면 이 창 대신 메인 프로세스가 하던 일과 고를 길(끝나면·멈추고·취소)을 보여 줍니다(main.mjs 의 askBusy).
export function updateAskText({ version, canInstall, command }) {
  // 이 Mac 에서 앱이 직접 설치하지 못하면 설치 명령을 복사해 줍니다(창의 글은 고를 수 없어 손으로 옮겨 치지 않게).
  if (!canInstall) return tNow('misc.confirm.installCmd', { version, command });
  return tNow('misc.confirm.updateAsk', { version });
}
