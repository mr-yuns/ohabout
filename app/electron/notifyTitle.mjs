// 나에게 온 질문·멘션·판정 요청·판정 결과·초대를 macOS 알림으로 알릴 때의 제목(순수 함수 모음, main.mjs 가 notify() 에서 씀).
// 시험: test/i18nDesktop.test.mjs
import { gameName } from '../src/lib/gameNames.js';
import { senderFrom, senderOwner, senderSubject } from '../core/botName.mjs';
import { t } from '../core/i18n/index.mjs';
import { stageLabel } from './stageRoles.mjs';
import { DIRECT, roomKind, roomKindLabel } from '../core/roomTerms.mjs';

// 알림에 보일 방 이름: 서버가 다이렉트 메시지에 붙이는 제목은 한국어 "다이렉트 메시지"라서, 이 Mac 언어의 방 종류 이름으로 그려요(한국어는 서버가 보내던 글과 같음).
export function notifyRoomTitle(m, room, tr = t) {
  if (roomKind(room) !== 'dm' && m.roomTitle !== DIRECT) return m.roomTitle;
  return roomKindLabel(true, tr);
}
// 목적격 조사(화면의 lib/flow.js objectJosa 와 같은 규칙)
export const objectJosa = (word) => { const l = String(word || '').trim().slice(-1); const c = l.charCodeAt(0); if (c >= 0xac00 && c <= 0xd7a3) return (c - 0xac00) % 28 ? '을' : '를'; if (/[a-z]/i.test(l)) return 'lmnr'.includes(l.toLowerCase()) ? '을' : '를'; if (/[0-9]/.test(l)) return '2459'.includes(l) ? '를' : '을'; return '을(를)'; }; // hangul-ok: Korean particle picker for Korean-only text
// 알림 제목. 글은 부를 때 읽어요(언어가 바뀌어도 따라가게). subject·owner 는 한국어 조사까지 붙은 말이라 한국어 문장에서만 쓰고, 영어는 name·bot·svc 로 문장을 지어요(desktop.notify).
const sender = (m) => ({ name: senderFrom(m, t), bot: !!m.fromBot, svc: !!m.fromSvc, subject: senderSubject(m.from, m.fromBot, m.fromSvc), owner: senderOwner(m.from, m.fromBot, m.fromSvc) });
export const NOTIFY_TITLE = {
  question: (m) => t('desktop.notify.question', sender(m)),
  mention: (m) => t('desktop.notify.mention', sender(m)),
  decision_request: () => t('desktop.notify.decisionRequest'),
  decision: (m) => t('desktop.notify.decision', { name: m.from }),
  answer: (m) => t('desktop.notify.answer', sender(m)),
  reply: (m) => t('desktop.notify.reply', sender(m)),
  invited: (m) => t('desktop.notify.invited', { name: m.from }),
  thread: (m) => t('desktop.notify.thread', sender(m)),
  due: (m) => t(m.phase === 'over' ? 'desktop.notify.dueOver' : 'desktop.notify.dueSoon'),
  pending: (m) => t('desktop.notify.pending', { name: m.name }),
  org_pending: (m) => (m.name ? t('desktop.notify.orgPending', { name: m.name }) : t('desktop.notify.orgPendingAnon')),
  device_request: () => t('desktop.notify.deviceRequest'), // 새 기기 로그인 요청(비밀번호 재설정)
  // 키워드 알림이면 어느 키워드가 든 글인지 제목에 보입니다(알림을 끈 채널이어도 온 까닭).
  chat: (m) => (m.keyword ? t('alerts.newMessage.keywordFrom', { ...sender(m), keyword: m.keyword }) : t('alerts.newMessage.from', sender(m))),
  space_added: (m) => t('desktop.notify.spaceAdded', { name: m.from }),
  turn: (m) => t('desktop.notify.turn', { room: m.roomTitle, stage: stageLabel({ label: m.stageLabel }, t) }), // 기본 단계 이름은 앱 언어로
  // 대화방 게임: 게임 이름만(비밀·결과는 싣지 않음). 본문은 카드의 옛 앱용 한 줄이에요.
  game_turn: (m) => t('desktop.notify.gameTurn', { game: gameName(m.gameType) }),
  assign: (m) => (m.taskTitle ? t('desktop.notify.assignTitled', { name: m.from, title: m.taskTitle }) : t('desktop.notify.assign', { name: m.from })),
  // 단계 담당자로 지목받음: 기본 단계 이름은 앱 언어로(turn 과 같음)
  stage_nominated: (m) => t('desktop.notify.stageNominated', { name: m.from, stage: stageLabel({ label: m.stageLabel }, t) }),
  returned: (m) => (m.taskTitle ? t('desktop.notify.returnedTitled', { name: m.from, title: m.taskTitle, obj: objectJosa(m.taskTitle) }) : t('desktop.notify.returned', { name: m.from })),
};
