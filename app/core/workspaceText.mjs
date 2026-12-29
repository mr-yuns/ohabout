// 작업 공간 화면 문구: Mac 작업 공간 패널(WorkspaceParts.jsx)·메인 프로세스(orchestrator·main)와
// 폰 작업 공간 화면(WorkspaceScreen.jsx)이 같은 말·순서를 쓰게 한곳에 둬요. 채널·다이렉트 메시지 맥락이라 "AI"라는 말을 쓰지 않아요.
// 이름(브랜치·파일) 뒤에는 조사를 붙이지 않게 문장을 지어요(이름의 받침을 알 수 없어서).
// 방 종류로 갈리는 글은 WS_ROOM_TEXT 의 함수로(방 또는 room.dm 을 받음, core/roomTerms.mjs).
import { roomKind, roomPlace, roomWord, thisRoom } from './roomTerms.mjs';
import { koT } from './i18n/index.mjs';
import { koLazy, memoByT } from './i18n/lazy.mjs';

// 글은 사전(workspace.core)에 있고, 이 파일은 그 글을 보는 사람의 t 로 모아 줘요. 화면(Mac·폰)은 wsText(t)·wsRoomText(t)·wsDeskText(t) 를 쓰고,
// 기기를 떠나는 글(메인 프로세스가 폰에 보내는 까닭·일지 줄)은 아래 한국어 판(WS_TEXT·WS_ROOM_TEXT·WS_DESK_TEXT)을 그대로 써요.
const WS_PLAIN = [
  'headLabel', 'folderChip', 'branchChip', 'directHelp', 'sizeChip', 'missing',
  'linkChanged', 'openFirst', 'carryText', 'carryHelp', 'openHelp', 'pickFirst', 'openButton', 'carryButton', 'freshButton',
  'openedDirect', 'carried', 'openFailed', 'unavailable', 'busy', 'takeoverAsk', 'takeoverNote', 'takeoverButton', 'closeMenu', 'closeHere', 'closed',
  'closeFailed', 'pickSheetTitle', 'pickField', 'pickSheetGo', 'pickSheetCancel', 'pickNone',
  'pickMacOnly', 'pickMacOnlyWhy', 'phoneOpenMac', 'leftTitle', 'leftFailed', 'leftHelp', 'leftBroken', 'leftMidway', 'leftUnknown', 'leftReveal',
  'leftDiscard', 'leftDiscardAll', 'leftDiscardFailedWhy', 'sizing',
];
const quoted = (names, t) => names.map((n) => t('workspace.core.quote', { x: n })).join(', ');
const paren = (name) => (name ? `(${name})` : '');
const WS_PARAMS = {
  hidden: (t, names) => ({ names: quoted(names, t) }),
  openedBranch: (t, branch) => ({ branch }),
  otherMac: (t, name) => ({ paren: paren(name) }),
  otherMacPhone: (t, name) => ({ paren: paren(name) }),
  takeoverWhere: (t, name) => ({ name }),
  takeoverWhen: (t, when) => ({ when }),
  closedKept: (t, branch) => ({ branch }),
  leftMore: (t, name) => ({ name }),
  leftBranch: (t, branch) => ({ branch }),
  leftDirty: (t, n) => ({ n }),
  leftIgnored: (t, n) => ({ n }),
  leftLoose: (t, n) => ({ n }),
  leftDiscardedAll: (t, n) => ({ n }),
  leftDiscardFailed: (t, n) => ({ n }),
};

/** 작업 공간 글 모음(보는 사람의 t). 글 이름은 사전 workspace.core.ws.* 와 같아요. */
export const wsText = memoByT((t) => {
  const o = {};
  for (const k of WS_PLAIN) Object.defineProperty(o, k, { enumerable: true, get: () => t(`workspace.core.ws.${k}`) });
  for (const k of Object.keys(WS_PARAMS)) o[k] = (...a) => t(`workspace.core.ws.${k}`, WS_PARAMS[k](t, ...a));
  return Object.freeze(o);
});

export const WS_TEXT = koLazy(() => wsText(koT));

/**
 * 폴더에 적힌 MCP 서버의 이름을 글에 넣을 모양으로: 셋까지, 나머지는 수로. 확인 창의 문장을 바꾸거나 숨지 못하게
 * 글자(붙는 부호까지)·숫자·이모지·. _ - @ / : 와 빈칸만 그대로 두고 나머지(보이지 않는 글자·방향을 바꾸는 글자)는 ? 로 가려요. 원래와 다르게 보이는 이름을 앞에 둬요.
 */
const EMOJI = String.raw`\p{Extended_Pictographic}(?:\ufe0f|\p{Emoji_Modifier})?`;
const SHOWN = new RegExp(String.raw`(?!\p{DI})[\p{L}\p{N}](?:(?!\p{DI})\p{M}){0,4}|${EMOJI}(?:\u200d${EMOJI}){0,3}|\p{RI}{2}|[._@/: -]`, 'gu');
export function serverNames(names) {
  const all = names.map((x) => String(x).normalize('NFC')).map((n) => {
    const marks = n.replace(/ +/g, ' ').trim().match(new RegExp(`${SHOWN.source}|[^]`, 'gu')) || ['?'];
    const shown = marks.map((x) => (x.replace(SHOWN, '') ? '?' : x));
    return [n, shown.length > 30 ? `${shown.slice(0, 29).join('')}…` : shown.join('')];
  });
  const list = [...all.filter(([n, x]) => n !== x), ...all.filter(([n, x]) => n === x)].map(([, x]) => x);
  return { names: list.slice(0, 3).join(', '), n: list.length, more: Math.max(0, list.length - 3) };
}

/** 폴더 확인 창(Mac)·폴더 시트(폰)에 덧붙일 한 문장: 그 폴더의 MCP 서버도 사용한다고. 없으면 '' */
export const folderServersText = (names, t = koT) => { const p = serverNames(names); return p.n ? t('desktop.dialog.folder.servers', p) : ''; };

/**
 * 에이전트 작업(세션)을 쓰고 있는 방의 이름 구절(Mac 에이전트 목록·메인의 막는 까닭이 같이 씀): ‘배포’ 채널의 · ○○ 님과의 다이렉트 메시지의,
 * 이름을 모르면 채널의 · 다이렉트 메시지의, 종류도 모르면 다른 곳의. ch: { title, dm }(dm: true·false, 모르면 null)
 */
export const sessionRoomOf = (ch, t = koT) => { const title = String(ch?.title || '').trim(); return title || roomKind(ch?.dm) ? roomPlace(ch?.dm, title, '의', t) : t('workspace.core.elsewhere'); }; // hangul-ok: 조사 짝(한국어 말투 고르기 전용, 영어는 무시)

/** 열기 단추들(Mac·폰 같은 차례): 옮기지 않은 옛 세션이 있으면 [작업 공간 열기로 이어 가기](주)와 [새 작업 공간 열기](보조), 없으면 [작업 공간 열기]. */
// again: 닫은 작업 공간의 기록이 남아 있을 때(닫힘 줄 아래 입력칸 자리). 닫으면 작업 폴더가 지워져 다음은 새 작업 공간이라 [새 작업 공간 열기]로 불러요.
export const openButtons = (ws, t = koT, { again = false } = {}) => {
  const w = wsText(t);
  return ws?.carry ? [{ carry: true, label: w.carryButton, primary: true }, { carry: false, label: w.freshButton, primary: false }] : [{ carry: false, label: again ? w.freshButton : w.openButton, primary: true }];
};

/** 작업 공간이 있는 곳(채널·다이렉트 메시지)의 종류로 갈리는 글. room: 방 객체 또는 room.dm(boolean). 종류를 모르면 종류 없는 말(core/roomTerms.mjs). */
export const wsRoomText = memoByT((t) => {
  const k = (name, p) => t(`workspace.core.room.${name}`, p);
  const folderOut = (room) => k('folderOut', { room: roomWord(room, '에', t) }); // hangul-ok: 조사 짝(한국어 말투 고르기 전용, 영어는 무시)
  return Object.freeze({
    noneTitle: (room) => k('noneTitle', { where: thisRoom(room, '에는', t) }), // hangul-ok: 조사 짝(한국어 말투 고르기 전용, 영어는 무시)
    alsoOther: (name, room) => k('alsoOther', { where: thisRoom(room, '의', t), paren: paren(name) }), // hangul-ok: 조사 짝(한국어 말투 고르기 전용, 영어는 무시)
    /** 폴더를 연결할 때 알리는 말: 폰 폴더 선택 시트(pickSheetHelp)와 Mac 확인 창(app/electron/dialogText.mjs folderConfirmText)이 같은 글을 써요 */
    folderOut,
    folderAsk: (name, room) => k('folderAsk', { name, where: thisRoom(room, '의', t) }), // hangul-ok: 조사 짝(한국어 말투 고르기 전용, 영어는 무시)
    pickSheetHelp: (room) => k('pickSheetHelp', { where: thisRoom(room, '의', t), out: folderOut(room) }), // hangul-ok: 조사 짝(한국어 말투 고르기 전용, 영어는 무시)
  });
});
export const WS_ROOM_TEXT = koLazy(() => wsRoomText(koT));

/** 작업 공간이 없을 때 열기 줄의 안내 한 줄(Mac·폰 같음). */
export const openHint = (ws, { needFolder = false } = {}, t = koT) => { const w = wsText(t); return needFolder ? w.pickFirst : ws?.carry ? w.carryHelp : w.openHelp; };

/** 머리줄 안내(Mac·폰 같은 차례): 폴더 없음 → git 연결 바뀜 → 다른 Mac 에도 열림 → 숨긴 파일. → [{ text, warn, other? }]. other: 다른 Mac 에도 열림(고장이 아니라 고를 일이라 주황 띠, Mac 은 닫기 단추와 함께)
 *  room: 작업 공간이 있는 방 또는 room.dm("이 채널의"/"이 다이렉트 메시지의"). 모르면 종류 없는 말. */
export const headNotes = (ws, room = null, t = koT) => {
  const w = wsText(t);
  return [
    ...(ws?.missing ? [{ text: w.missing, warn: true }] : ws?.linkChanged ? [{ text: w.linkChanged, warn: true }] : []),
    ...(ws?.elsewhere ? [{ text: wsRoomText(t).alsoOther(typeof ws.elsewhere === 'string' ? ws.elsewhere : '', room), warn: true, other: true }] : []),
    ...(ws?.hidden?.length ? [{ text: w.hidden(ws.hidden), warn: false }] : []),
  ];
};

/**
 * [모두 지우기] 결과 알림(Mac): 지운 개수, 실패가 있으면 실패 개수와 이름·까닭. → { text, error }
 * 이름 뒤에 조사를 붙이지 않게 "이름: 까닭" 꼴로 써요.
 */
export function discardAllText(r, t = koT) {
  const w = wsText(t);
  const closed = Number(r?.closed) || 0;
  const failed = Array.isArray(r?.failed) ? r.failed : [];
  if (!failed.length) return { text: closed ? w.leftDiscardedAll(closed) : '', error: false };
  const lines = failed.slice(0, 3).map((f) => `${t('workspace.core.quote', { x: String(f.name || '').slice(0, 40) })}: ${String(f.why || '').trim() || w.leftDiscardFailedWhy}`);
  const more = failed.length > 3 ? t('workspace.core.more', { n: failed.length - 3 }) : '';
  return { text: [closed ? w.leftDiscardedAll(closed) : '', w.leftDiscardFailed(failed.length), `${lines.join(' · ')}${more}`].filter(Boolean).join(' '), error: true };
}

/** 남은 작업 폴더 줄에 보일 남은 까닭(설정 › 작업 공간): 저장하지 않은 변경 n개 · 저장소에 넣지 않는 파일 n개 · 확인하지 못함(나간 곳의 폴더라는 것은 구획 설명이 말해요). */
export function leftoverReason(x, t = koT) {
  const w = wsText(t);
  if (x?.kind !== 'orphan') return [w.leftBroken];
  const why = x.why || {};
  return [...(why.dirty ? [w.leftDirty(why.dirty)] : []), ...(why.ignored ? [w.leftIgnored(why.ignored)] : []), ...(why.loose ? [w.leftLoose(why.loose)] : []), ...(why.midway ? [w.leftMidway] : []), ...(why.unknown ? [w.leftUnknown] : [])];
}

/**
 * 에이전트 탭에서 이어 가는 작업 공간(서비스 봇 v2 PR 7): 채널 작업 공간 세션을 에이전트 탭으로 열면 같은 작업 공간 범위(채널 번호)로 보내요.
 * ch: { title, dm }(soloRunner.channels 의 줄). 이름(채널 이름·플랫폼 이름) 뒤에는 조사를 붙이지 않게 지어요.
 */
export const wsDeskText = memoByT((t) => {
  const k = (name, p) => t(`workspace.core.desk.${name}`, p);
  const where = (ch) => sessionRoomOf(ch, t);
  return Object.freeze({
    /** 머리 줄 부제: "‘개발’ 채널의 작업 공간" */
    place: (ch) => k('place', { where: where(ch), unknown: !(String(ch?.title || '').trim() || roomKind(ch?.dm)) }),
    /** 잡담은 읽지 않는다는 안내(빈 화면·입력칸 위) */
    readRule: (ch) => k('readRule', { room: roomWord(ch?.dm, '의', t), from: roomWord(ch?.dm, '에서', t) }), // hangul-ok: 조사 짝(한국어 말투 고르기 전용, 영어는 무시)
    get emptyTitle() { return k('emptyTitle'); },
    open: (ch) => k('open', { room: roomWord(ch?.dm, '으로/로', t) }), // hangul-ok: 조사 짝(한국어 말투 고르기 전용, 영어는 무시)
    closed: (ch) => k('closed', { where: where(ch) }),
    /** 클릭한 작업의 플랫폼과 작업 공간 플랫폼이 다를 때 */
    otherPlatform: (now) => k('otherPlatform', { now }),
    switchTo: (row) => k('switchTo', { row }),
    idle: (name) => k('idle', { name }),
    off: (ch) => k('off', { room: roomWord(ch?.dm, '에서', t) }), // hangul-ok: 조사 짝(한국어 말투 고르기 전용, 영어는 무시)
    get termNeedFirst() { return k('termNeedFirst'); },
    get termBusy() { return k('termBusy'); },
  });
});
export const WS_DESK_TEXT = koLazy(() => wsDeskText(koT));
