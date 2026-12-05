// 작업 공간 화면 문구: Mac 작업 공간 패널(WorkspaceParts.jsx)·메인 프로세스(orchestrator·main)와
// 폰 작업 공간 화면(WorkspaceScreen.jsx)이 같은 말·순서를 쓰게 한곳에 둬요. 채널·다이렉트 메시지 맥락이라 "AI"라는 말을 쓰지 않아요.
// 이름(브랜치·파일) 뒤에는 조사를 붙이지 않게 문장을 지어요(이름의 받침을 알 수 없어서).
// 방 종류로 갈리는 글은 WS_ROOM_TEXT 의 함수로(방 또는 room.dm 을 받음, core/roomTerms.mjs).
import { roomKind, roomPlace, roomWord, thisRoom } from './roomTerms.mjs';
const code = (names) => names.map((n) => `‘${n}’`).join(', ');

export const WS_TEXT = Object.freeze({
  headLabel: '작업 공간 정보',
  folderChip: '폴더',
  branchChip: '브랜치',
  branchHelp: '원래 체크아웃은 그대로 두고 이 브랜치의 작업 폴더에서 일해요.',
  directChip: '폴더 그대로',
  directHelp: '선택한 폴더에서 바로 일해요(git 저장소가 아니거나 예전 작업을 이어 온 작업 공간).',
  platformChip: '플랫폼',
  sizeChip: '크기',
  sizeHelp: '이 Mac 에 둔 작업 공간 폴더 크기예요. 작업 공간을 닫으면 지워져요.',
  missing: '작업 공간 폴더를 찾지 못했어요. 작업 공간을 닫은 뒤 다시 열어 주세요.',
  linkChanged: '작업 폴더의 git 연결이 바뀌었어요. 작업 기억은 요청에 함께 넣고, 닫을 때 변경을 확인하지 못할 수 있어요.',
  hidden: (names) => `원래 저장소에서 다음 파일을 숨기고 있어요: ${code(names)}. 작업 공간을 닫으면 풀려요.`,
  openFirst: '작업 공간을 먼저 열어 주세요. 작업 공간 화면에서 [작업 공간 열기]를 누르면 요청할 수 있어요.',
  carryText: '이전 작업 기록이에요. 작업 공간을 열면 같은 작업을 이어 가요.',
  carryHelp: '새 브랜치는 만들지 않고 지금 폴더를 그대로 써요. 새로 시작하려면 [새 작업 공간 열기]를 눌러요.',
  openHelp: '작업 공간을 열면 선택한 폴더에서 일해요. git 저장소면 새 브랜치의 작업 폴더를 만들어요. 봇은 작업 공간 없이도 불러 쓸 수 있어요.',
  pickFirst: '먼저 작업할 폴더를 선택해요. git 저장소면 새 브랜치의 작업 폴더를 만들어요.',
  openButton: '작업 공간 열기',
  carryButton: '작업 공간 열기로 이어 가기',
  freshButton: '새 작업 공간 열기',
  opened: '작업 공간을 열었어요.',
  openedDirect: '작업 공간을 열었어요. 선택한 폴더에서 바로 일해요.',
  carried: '작업 공간으로 바꿨어요. 같은 작업을 이어 가요.',
  openedBranch: (branch) => `작업 공간을 열었어요. 이 브랜치에서 일해요: ${branch}`,
  openFailed: '작업 공간을 열지 못했어요.',
  unavailable: '이 앱에서는 작업 공간을 사용할 수 없어요.',
  busy: '작업 공간을 준비하거나 닫는 중이에요. 잠시 뒤 다시 해 주세요.',
  // 작업 공간은 방 × 사람마다 하나: 다른 Mac 에 열려 있으면 이 Mac 에서 열지 않아요(이름을 모르면 이름 없이)
  otherMac: (name) => `작업 공간이 다른 Mac${name ? `(${name})` : ''}에 열려 있어요. 그 Mac에서 닫은 뒤 열어 주세요.`,
  otherMacPhone: (name) => `작업 공간이 다른 Mac${name ? `(${name})` : ''}에 열려 있어요. 실행할 Mac에서 [작업 공간 열기]를 누르면 넘겨받을 수 있어요.`,
  // 넘겨받기 확인 창(Mac 에서만): 제목·내용·단추
  takeoverAsk: '다른 Mac에 열려 있는 작업 공간이에요. 이 Mac에서 열까요?',
  takeoverWhere: (name) => `열려 있는 Mac: ${name}`,
  takeoverWhen: (when) => `마지막으로 쓴 때: ${when}`,
  takeoverNote: '그 Mac의 작업 폴더와 작업 기억은 이 Mac으로 옮겨지지 않아요. 그 Mac에 남은 것은 그 Mac에서 작업 공간을 닫을 때 정리돼요.',
  takeoverButton: '이 Mac에서 열기',
  closeMenu: '작업 공간 닫기',
  closed: '작업 공간을 닫았어요.',
  closedKept: (branch) => `작업 공간을 닫았어요. 커밋이 있어 브랜치는 남겨 뒀어요: ${branch}`,
  closeFailed: '작업 공간을 닫지 못했어요.',
  closeHelp: '작업 폴더·작업 기억·일지를 지워요. 닫기 전에 지워지는 것과 남는 것을 보여 줘요.',
  closeOnMac: '작업 공간 닫기는 Mac 에서 할 수 있어요.',
  pickOnMac: '폴더는 Mac 의 작업 공간 패널에서 선택해 주세요.',
  // 폰에서 작업 폴더 고르기(3b 검토 F9): 새 대화의 폴더 고르기와 같은 목록(Mac 에서 이미 쓴 폴더)·같은 칸 이름
  pickSheetTitle: '작업 폴더 선택',
  pickField: '작업 폴더',
  pickSheetGo: '연결하고 계속',
  pickSheetCancel: '취소',
  pickNone: 'Mac에서 이미 사용한 폴더가 없어요. 폴더는 Mac의 작업 공간 패널에서 선택해 주세요.',
  pickOldMac: 'Mac을 최신 버전으로 업데이트하면 폰에서도 폴더를 선택할 수 있어요. 지금은 Mac의 작업 공간 패널에서 선택해 주세요.',
  // 새 폰이 작업 공간을 모르는 옛 Mac 에 붙었을 때(ws.info 가 bad_op, 5단계 옛 앱 조합 확인에서 찾음): 입력칸은 옛 길(room.ask)로 그대로 써요
  oldMac: 'Mac을 최신 버전으로 업데이트하면 폰에서도 작업 공간 정보를 볼 수 있어요.',
  // 폰에서 고를 수 없는 폴더(3b 검토 G1): Mac 의 폴더 연결 확인 창이 까닭을 보여 주고 "답을 올리기 전에 내가 먼저 확인"도 고르게 하는 폴더(folderRisk warn)
  pickMacOnly: 'Mac에서 연결해 주세요',
  pickMacOnlyWhy: '개인 파일이 많은 폴더(문서·데스크탑·다운로드 전체, 디스크 전체 등)는 Mac에서 까닭을 확인하고 연결해요.',
  phoneOpenMac: '실행은 내 Mac 이 해요. Mac 이 켜져 있어야 열 수 있어요.',
  // 설정(Mac) › 작업 공간 › 남은 작업 폴더(채널·다이렉트 메시지를 나가거나 지웠지만 커밋하지 않은 변경이 남아 지우지 않은 것)
  leftTitle: '남은 작업 폴더',
  leftHelp: '나가거나 삭제한 채널·다이렉트 메시지의 작업 폴더 가운데 지우면 잃을 것(커밋하지 않은 변경, git이 무시하는 파일)이 있거나 확인하지 못해 남긴 것이에요. 필요한 것을 옮긴 뒤 지워 주세요.',
  leftOrphan: '채널·다이렉트 메시지 없음',
  leftBroken: '정보를 읽지 못함',
  leftDirty: (n) => `커밋하지 않은 변경 ${n}개`,
  leftIgnored: (n) => `git이 무시하는 파일 ${n}개`,
  leftUnknown: '확인하지 못함',
  leftReveal: 'Finder에서 보기',
  leftDiscard: '지우기',
  leftDiscarded: '남은 작업 폴더를 지웠어요.',
  leftDiscardAll: '모두 지우기',
  leftDiscardedAll: (n) => `남은 작업 폴더 ${n}개를 지웠어요.`,
  leftDiscardFailed: (n) => `${n}개는 지우지 못했어요.`,
  leftDiscardFailedWhy: '까닭을 알 수 없어요.',
  sizing: '크기 계산 중',
  sizingHelp: '작업 공간 폴더 크기를 세고 있어요. 다 세면 보여요.',
});

/**
 * 에이전트 작업(세션)을 쓰고 있는 방의 이름 구절(Mac 에이전트 목록·메인의 막는 까닭이 같이 씀): ‘배포’ 채널의 · ○○ 님과의 다이렉트 메시지의,
 * 이름을 모르면 채널의 · 다이렉트 메시지의, 종류도 모르면 다른 곳의. ch: { title, dm }(dm: true·false, 모르면 null)
 */
export const sessionRoomOf = (ch) => { const t = String(ch?.title || '').trim(); return t || roomKind(ch?.dm) ? roomPlace(ch?.dm, t, '의') : '다른 곳의'; };

/** 열기 단추들(Mac·폰 같은 차례): 옮기지 않은 옛 세션이 있으면 [작업 공간 열기로 이어 가기](주)와 [새 작업 공간 열기](보조), 없으면 [작업 공간 열기]. */
export const openButtons = (ws) => (ws?.carry
  ? [{ carry: true, label: WS_TEXT.carryButton, primary: true }, { carry: false, label: WS_TEXT.freshButton, primary: false }]
  : [{ carry: false, label: WS_TEXT.openButton, primary: true }]);

/** 작업 공간이 있는 곳(채널·다이렉트 메시지)의 종류로 갈리는 글. room: 방 객체 또는 room.dm(boolean). 종류를 모르면 종류 없는 말(core/roomTerms.mjs). */
export const WS_ROOM_TEXT = Object.freeze({
  noneTitle: (room) => `${thisRoom(room, '에는')} 작업 공간이 없어요`,
  noneText: (room) => `${thisRoom(room, '에는')} 작업 공간이 없어요.`,
  alsoOther: (name, room) => `${thisRoom(room, '의')} 작업 공간이 다른 Mac${name ? `(${name})` : ''}에도 열려 있어요. 한 Mac에서만 쓰도록 한쪽에서 작업 공간을 닫아 주세요.`,
  /** 폴더를 연결할 때 알리는 말: 폰 폴더 선택 시트(pickSheetHelp)와 Mac 확인 창(app/electron/dialogText.mjs folderConfirmText)이 같은 글을 써요 */
  folderOut: (room) => `폴더 내용이 답으로 ${roomWord(room, '에')} 나갈 수 있어요.`,
  folderAsk: (name, room) => `‘${name}’ 폴더를 ${thisRoom(room, '의')} 작업 폴더로 연결할까요?`,
  pickSheetHelp: (room) => `선택한 폴더를 ${thisRoom(room, '의')} 작업 폴더로 연결해요. ${WS_ROOM_TEXT.folderOut(room)} Mac에서 이미 사용한 폴더만 선택할 수 있어요.`,
  /** 작업 공간 화면의 소개 제목·글(폰) */
  introTitle: (room) => `${thisRoom(room, '의')} 작업 공간에 요청해 보세요`,
  introText: (room) => `실행은 내 Mac 이 하고, 묻고 받은 것은 작업 공간 기록에만 남아요. ${roomWord(room, '에는')} 올라가지 않아요.`,
});

/** 작업 공간이 없을 때 열기 줄의 안내 한 줄(Mac·폰 같음). */
export const openHint = (ws, { needFolder = false } = {}) => (needFolder ? WS_TEXT.pickFirst : ws?.carry ? WS_TEXT.carryHelp : WS_TEXT.openHelp);

/** 열고 난 알림 글(Mac·폰 같음): worktree 면 브랜치, 옮겼으면 이어 감, 아니면 폴더 그대로. */
export const openedText = (next) => (next?.mode === 'worktree' ? WS_TEXT.openedBranch(next.branch) : next?.migrated ? WS_TEXT.carried : WS_TEXT.openedDirect);

/** 머리줄 안내(Mac·폰 같은 차례): 폴더 없음 → git 연결 바뀜 → 다른 Mac 에도 열림 → 숨긴 파일. → [{ text, warn }]
 *  room: 작업 공간이 있는 방 또는 room.dm("이 채널의"/"이 다이렉트 메시지의"). 모르면 종류 없는 말. */
export const headNotes = (ws, room = null) => [
  ...(ws?.missing ? [{ text: WS_TEXT.missing, warn: true }] : ws?.linkChanged ? [{ text: WS_TEXT.linkChanged, warn: true }] : []),
  ...(ws?.elsewhere ? [{ text: WS_ROOM_TEXT.alsoOther(typeof ws.elsewhere === 'string' ? ws.elsewhere : '', room), warn: true }] : []),
  ...(ws?.hidden?.length ? [{ text: WS_TEXT.hidden(ws.hidden), warn: false }] : []),
];

/**
 * [모두 지우기] 결과 알림(Mac): 지운 개수, 실패가 있으면 실패 개수와 이름·까닭. → { text, error }
 * 이름 뒤에 조사를 붙이지 않게 "이름: 까닭" 꼴로 써요.
 */
export function discardAllText(r) {
  const closed = Number(r?.closed) || 0;
  const failed = Array.isArray(r?.failed) ? r.failed : [];
  if (!failed.length) return { text: closed ? WS_TEXT.leftDiscardedAll(closed) : '', error: false };
  const lines = failed.slice(0, 3).map((f) => `‘${String(f.name || '').slice(0, 40)}’: ${String(f.why || '').trim() || WS_TEXT.leftDiscardFailedWhy}`);
  const more = failed.length > 3 ? ` 외 ${failed.length - 3}개` : '';
  return { text: [closed ? WS_TEXT.leftDiscardedAll(closed) : '', WS_TEXT.leftDiscardFailed(failed.length), `${lines.join(' · ')}${more}`].filter(Boolean).join(' '), error: true };
}

/** 남은 작업 폴더 줄에 보일 남은 까닭(설정 › 작업 공간): 대화 없음 · 커밋하지 않은 변경 n개 · git이 무시하는 파일 n개 · 확인하지 못함. */
export function leftoverReason(x) {
  if (x?.kind !== 'orphan') return [WS_TEXT.leftBroken];
  const w = x.why || {};
  return [WS_TEXT.leftOrphan, ...(w.dirty ? [WS_TEXT.leftDirty(w.dirty)] : []), ...(w.ignored ? [WS_TEXT.leftIgnored(w.ignored)] : []), ...(w.unknown ? [WS_TEXT.leftUnknown] : [])];
}

/**
 * 에이전트 탭에서 이어 가는 작업 공간(서비스 봇 v2 PR 7): 채널 작업 공간 세션을 에이전트 탭으로 열면 같은 작업 공간 범위(채널 번호)로 보내요.
 * ch: { title, dm }(soloRunner.channels 의 줄). 이름(채널 이름·플랫폼 이름) 뒤에는 조사를 붙이지 않게 지어요.
 */
export const WS_DESK_TEXT = Object.freeze({
  /** 머리 줄 부제: "‘개발’ 채널의 작업 공간" */
  place: (ch) => `${sessionRoomOf(ch)} 작업 공간`,
  /** 잡담은 읽지 않는다는 안내(빈 화면·입력칸 위) */
  readRule: (ch) => `${roomWord(ch?.dm, '의')} 메시지는 자동으로 읽지 않아요. 필요한 메시지는 ${roomWord(ch?.dm, '에서')} 골라 넘겨 주세요.`,
  emptyTitle: '작업 공간에 이어서 요청해 보세요',
  emptyText: (ch) => `${sessionRoomOf(ch)} 작업 공간 패널과 같은 기록이에요. 여기서 보낸 요청도 같은 폴더·브랜치·작업 기억(WORK.md)으로 돌아요.`,
  open: (ch) => `${roomWord(ch?.dm, '으로/로')} 이동`,
  closed: (ch) => `${sessionRoomOf(ch)} 작업 공간이 닫혔어요`,
  closedText: (ch) => `작업 공간을 다시 열면 ${roomWord(ch?.dm, '에서')} 이어 갈 수 있어요.`,
  /** 클릭한 작업의 플랫폼과 작업 공간 플랫폼이 다를 때 */
  otherPlatform: (now, row) => `이 작업 공간은 지금 ${now}로 일해요. 보내면 ${now} 작업이 이어 받아요. ${row} 작업으로 돌아가려면 바꿔 주세요.`,
  switchTo: (row) => `${row}로 바꾸기`,
  switched: (row) => `작업 공간을 ${row}로 바꿨어요. 그사이 한 일을 다음 요청에 넘겨요.`,
  idle: (name) => `${name}에게 작업 공간 요청하기`,
  off: (ch) => `지금은 사용할 수 없어요. ${roomWord(ch?.dm, '에서')} 작업 공간 상태를 확인해 주세요.`,
  termNeedFirst: '한 번 요청한 뒤 터미널로 볼 수 있어요.',
  termBusy: '작업 공간에서 일하는 중이에요. 끝난 뒤 터미널로 열어 주세요.',
});
