// 알림 판의 '모두 읽음': 새 답글 스레드(방 서버 읽음 API)와 에이전트 새 답변(이 Mac 의 읽음 기록)을 읽음으로 표시하는 순수 계산.
// 내 차례·서비스 봇 확인 줄은 읽음 표시가 아니라 처리해야 빠지는 일이라 건드리지 않아요. 시험: test/readAlerts.test.mjs
import { t } from '../../core/i18n/index.mjs';

export const READ_ALL_MAX = 50; // 한 번에 표시하는 줄 수(요청이 한꺼번에 몰리지 않게)

/** 읽음으로 표시할 수 있는 줄 수(스레드·에이전트 새 답변). */
export const readableCount = ({ threads, agents } = {}) => (threads?.items || []).filter((t) => t.lastId).length + (agents || []).filter((r) => r.unreadReply).length;

/** 새 점이 있는 줄 수: 서비스 봇 확인·외부 요청·스레드·에이전트(알림 판의 '안 읽은 것만'에서 머리 숫자). */
export const freshCount = ({ svcAsks = [], svcExtAsks = [], threads, agents = [] } = {}) => (svcAsks?.length || 0) + (svcExtAsks || []).filter((a) => a.state === 'pending').length + (threads?.items?.length || 0) + (agents?.length || 0);

/**
 * 모두 읽음. readThread(t)·readAgent(row) 는 각각 읽음 요청(스레드는 실패하면 throw, 에이전트는 false 면 못 한 것으로 셈).
 * alive(): 요청 도중 계정·세션이 바뀌지 않았는지(바뀌었으면 stale 로 돌려 알리지 않음). max 개를 넘는 줄은 건드리지 않고 skipped 로 세요.
 * → { total, done, failed, skipped, stale }
 */
export async function readAllAlerts({ threads, agents, readThread, readAgent, alive = () => true, max = READ_ALL_MAX }) {
  const jobs = [
    ...(threads?.items || []).filter((t) => t.lastId).map((t) => () => readThread(t)),
    ...(agents || []).filter((r) => r.unreadReply).map((r) => async () => { if (!(await readAgent(r))) throw new Error('not read'); }),
  ];
  const picked = jobs.slice(0, max);
  const done = await Promise.allSettled(picked.map((run) => run()));
  const failed = done.filter((d) => d.status === 'rejected').length;
  return { total: jobs.length, done: done.length - failed, failed, skipped: jobs.length - picked.length, stale: !alive() };
}

/** 결과를 사용자에게 알릴 글 → { text, tone } | null(알리지 않음). */
export function readAllNotice({ done, failed, skipped, stale }, max = READ_ALL_MAX) {
  if (stale) return null;
  if (skipped > 0) return { text: t('alerts.read.some', { done, max, left: skipped + failed }), tone: 'info' };
  if (failed > 0) return done > 0 ? { text: t('alerts.read.partial', { done, failed }), tone: 'error' } : { text: t('alerts.read.failed'), tone: 'error' };
  return { text: t('alerts.read.done'), tone: 'info' };
}
