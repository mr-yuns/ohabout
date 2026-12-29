import { t as tNow } from '../../core/i18n/index.mjs';
// 열쇠를 기다리는 방의 안내 글(순수 함수. 시험: test/polish.test.mjs). 한 줄로 짧게 씁니다.
// wait: 메인 프로세스가 알려 준 { scope, making, review, names, restore, byMail }. names(건네줄 수 있는 다른 구성원)는 화면에 말하지 않습니다: 누가 접속해야 하는지는 보는 사람이 어쩔 수 없는 속사정이에요.
// restore: 비밀번호를 새로 정한 뒤면 { how: 'mail'(접속하면 저절로 열림)·'ask'(본인인지 확인되지 않아 아무에게서도 받지 못함) }(keys.mjs waitingFor).
// byMail: 이메일로 비밀번호를 다시 정할 수 있는 서버인지.
// later: 받은 열쇠를 아직 쓸 수 없음. unopenedAt: 내가 만든 대화를 아직 못 여는 구성원이 생긴 때(없으면 0. 그 사람 쪽 까닭이면 오지 않음).
const UNOPENED_AFTER_MS = 60_000; // 잠깐 못 여는 것과 헷갈리지 않게 이만큼 그대로일 때만 알려요
/** 못 여는 구성원이 있다고 알리기까지 남은 시간(ms). 알릴 것이 없으면 -1 */
export const unopenedIn = (wait, now = Date.now()) => (wait?.unopenedAt > 0 ? Math.max(0, wait.unopenedAt + UNOPENED_AFTER_MS - now) : -1);
export const needsIdentity = (wait) => wait?.restore?.how === 'ask' || wait?.unopenedAt > 0;
/** 안내의 뒷말. 이메일로 확인할 수 없는 서버에서 본인 확인이 필요할 때만 무엇을 해야 하는지 한 문장이고, 나머지는 앞말로 충분해서 비어 있어요. */
export const keyWaitText = (wait) => (needsIdentity(wait) && !wait.byMail ? tNow('misc.auth.wait.confirmAdmin') : '');
/** 안내의 앞말: 다시 들어와 저절로 열리는 중이면 그렇게, 본인 확인이나 승인이 필요하면 그 말로, 아니면 메시지를 기다린다고 알려요. */
export const keyWaitTitle = (wait, dm) => (wait?.unopenedAt > 0 ? tNow('misc.auth.wait.unopenedTitle', { dm: !!dm }) : needsIdentity(wait) ? tNow('misc.auth.wait.confirmTitle')
  : wait?.review ? tNow('misc.auth.wait.approval') : wait?.restore?.how === 'mail' ? tNow('chat.room.openingRoom', { dm: !!dm }) : tNow('chat.room.waitingMsgs'));
