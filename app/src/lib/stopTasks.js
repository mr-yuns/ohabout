// 백그라운드 작업·보조 에이전트를 멈추고, 안 된 것은 몇 개든 한 번만 알려요(Mac·폰 공용). 시험: test/stopTasks.test.mjs
import { t } from '../../core/i18n/index.mjs';

/**
 * ids: 멈출 작업 번호들 · stopOne(id): 하나 멈추기(던지거나 false·{ stopped: false } 면 못 멈춘 것) · notify(글, 종류): 알림(종류는 늘 'error') · text(e): 오류를 화면 글로
 * → 멈추지 못한 수
 */
export async function stopTasks(ids, stopOne, notify, text = (e) => e?.message || '') {
  const bad = [];
  await Promise.all((ids || []).map(async (id) => {
    try {
      const r = await stopOne(id);
      if (r === false || r?.stopped === false) bad.push(null);
    } catch (e) { bad.push(e); }
  }));
  if (!bad.length) return 0;
  const first = bad.find(Boolean);
  const why = first ? text(first) : '';
  notify?.(ids.length === 1 ? why || t('ai.tasks.stopFailed') : [t('ai.tasks.stopFailedN', { n: bad.length }), why].filter(Boolean).join(' '), 'error');
  return bad.length;
}
