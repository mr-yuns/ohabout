// 보고 있지 않은 방에 온 일반 새 글을 메인 프로세스(macOS 알림·Dock)에 알릴지 정하는 순수 함수들(시험: test/newMessage.test.mjs).
// 판단 규칙(shouldTellMain)은 주 창을 닫아 둔 동안 메인 프로세스도 같은 코드를 쓰도록 electron/notifyRules.mjs 에 있습니다.
import { notificationToast } from '../../core/notificationPreview.mjs';
import { alertPlace, messageAlert, senderFrom, senderOwner, senderSubject } from '../../core/botName.mjs';
import { t } from '../../core/i18n/index.mjs';

export { shouldTellMain } from '../../electron/notifyRules.mjs';

/** 앱이 앞에 있을 때 안에서 띄우는 알림 줄의 글(macOS 는 앞에 있는 앱의 Dock 을 튀기지 않습니다). */
export function newMessageToast(info) {
  // 이 기기가 푼 내용이 있으면 보낸이와 내용을 보여요(“○○ 님이 새 메시지를 보냈어요” 대신). 없으면 아래 문장.
  const alert = messageAlert({ kind: 'chat', ...info }, t);
  if (alert) return notificationToast(alert.title, { ...info, roomTitle: alertPlace(info) });
  // 키워드 알림이면 어느 키워드가 든 글인지 보입니다(메인의 macOS 알림 제목과 같은 글).
  const head = info.keyword
    ? (info.from ? t('alerts.newMessage.keywordFrom', { owner: senderOwner(info.from, info.fromBot, info.fromSvc), name: senderFrom(info, t), keyword: info.keyword }) : t('alerts.newMessage.keyword', { keyword: info.keyword }))
    : info.from ? t('alerts.newMessage.from', { subject: senderSubject(info.from, info.fromBot, info.fromSvc), name: senderFrom(info, t), bot: !!info.fromBot, svc: !!info.fromSvc }) : t('alerts.newMessage.plain');
  return notificationToast(head, info);
}
