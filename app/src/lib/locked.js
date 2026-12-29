import { tTable } from './tTable.js';
import { t } from '../../core/i18n/index.mjs';
// 풀지 못한 내용에 보여 줄 말. 메인 프로세스가 풀지 못한 글·제목에는 locked 가 붙어 옵니다(내용은 비어 있음).
//   waiting: 이 방의 열쇠를 아직 받지 못함(열쇠를 가진 구성원이 건네주면 저절로 풀림. 본인인지 확인되지 않은 사람은 이메일로 다시 정한 뒤에 받음)
//   failed:  열쇠는 있는데 풀리지 않음(내용이 바뀌었거나 다른 자리에서 옮겨 붙인 값, 또는 비밀번호 재설정으로 열쇠를 잃은 혼자만의 방의 지난 글)
//   gone:    방 서버에 본문이 없고(서버가 대화를 보관하기 전에 내용이 지워진 옛 글), 이 Mac 에 받아 둔 것도 없음.
//            서버가 대화를 보관한 뒤의 글은 어느 기기에서든 서버에서 받아 보이므로 여기에 해당하지 않습니다.
//            이런 글은 화면에 보여 주지 않습니다(다른 메신저처럼 없는 것으로 둠). 그래서 보여 줄 말이 없고, 화면이 isGone 으로 걸러 냅니다
//            (방·스레드의 줄은 lib/roomItems.js, 고정된 글·내 차례·미리보기·답장 인용은 쓰는 곳에서).
export const LOCKED_SHORT = tTable('misc.locked', { waiting: 'shortWaiting', failed: 'shortFailed' });
export const LOCKED_LONG = tTable('misc.locked', { waiting: 'longWaiting', failed: 'longFailed' });
/** 이 Mac 에 없는 글(또는 그런 글을 가리키는 줄: 고정된 글, 내 차례, 미리보기)인지. 지운 글은 따로 다룹니다. */
export const isGone = (x) => !!x && x.locked === 'gone' && !x.deleted;
/** 목록에서 이 Mac 에 없는 글을 가리키는 줄을 뺍니다. */
export const withoutGone = (list) => (list || []).filter((x) => !isGone(x));
/** 미리보기·제목 자리에 쓸 짧은 말. 풀린 내용이면(그리고 이 Mac 에 없는 글이면: 보여 주지 않으므로) 빈 글자를 돌려줍니다. */
export const lockedText = (x) => (x?.locked && x.locked !== 'gone' ? LOCKED_SHORT[x.locked] || LOCKED_SHORT.failed : '');

/**
 * 열리지 않은 글을 모은 줄(roomItems.js lockRuns)의 글. closed: 방이 닫혀 있어 입력칸 위 안내가 까닭을 말하는 중, more: 더 불러올 옛 글이 있어 수가 다가 아님.
 */
export function lockedRunText(run, closed = false, more = false) {
  const n = more ? 0 : run.ids.length;
  if (run.state === 'failed') return t('misc.locked.runFailed', { n });
  return t(closed ? 'misc.locked.runHidden' : 'misc.locked.runWaiting', { n });
}
