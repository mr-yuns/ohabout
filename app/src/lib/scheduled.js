// 예약 전송: 입력칸이 쓰는 고를 시각·막는 까닭·목록 정리(화면이 씁니다). 저장과 보내기는 메인(electron/scheduled.mjs)이 합니다.
import { remindChoices } from './reminders.js';
import { t as tNow } from '../../core/i18n/index.mjs';

/** 고를 수 있는 시각: 다시 알림의 시각 고르기에서 20분 뒤·내일 오전 9시·다음 주 월요일 오전 9시만 씁니다(직접 고르기는 창이 붙임). */
export const scheduleChoices = (now = new Date()) => remindChoices(now).filter((c) => ['20m', 'tomorrow', 'monday'].includes(c.value));

/** 예약할 수 없는 까닭(예약 단추를 눌렀을 때 입력칸 아래에 보임). 예약할 수 있으면 ''. 스레드 입력칸에는 단추가 없습니다. */
export function scheduleBlock({ asking = false, files = 0, reply = false } = {}) {
  if (asking) return tNow('misc.schedule.asking');
  if (files > 0) return tNow('misc.schedule.files');
  if (reply) return tNow('misc.schedule.reply');
  return '';
}

/** 이 채널의 예약(보낼 시각이 이른 차례). */
export function roomScheduled(items, roomId) {
  return (items || []).filter((x) => x.roomId === roomId).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** 입력칸 위 한 줄: "예약한 메시지 2개", 보내지 못한 것이 있으면 "예약한 메시지 2개 · 보내지 못함 1개". 없으면 ''. */
export function scheduledLine(items) {
  if (!items?.length) return '';
  const failed = items.filter((x) => x.state === 'failed').length;
  return failed ? tNow('misc.schedule.lineFailed', { n: items.length, failed }) : tNow('misc.schedule.line', { n: items.length });
}

/** 늦게 보낸 예약을 알리는 알림 줄의 글(없으면 ''). 앱이 닫혀 있었거나 Mac 이 잠자기였거나 연결이 끊겨 있던 때입니다. */
export function lateLine(late) {
  const n = late?.length || 0;
  if (!n) return '';
  const rooms = [...new Set(late.map((x) => x.roomTitle).filter(Boolean))];
  if (!rooms.length) return tNow('misc.schedule.late', { n });
  const shown = rooms.slice(0, 2).join(', ');
  return tNow('misc.schedule.lateRooms', { n, rooms: rooms.length > 2 ? tNow('misc.schedule.roomsMore', { rooms: shown }) : shown });
}
