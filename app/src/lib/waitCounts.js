// 기다리는 일 수 세기 하나(U-008, 설계 ACTION-MAP §8). 종·폰 알림 머리·홈 카드·막대 배지·폰 탭 배지가 이 함수 하나로 세요.
// 세는 규칙은 예전 그대로이고, 무엇을 넣고 빼는지를 묶음 이름으로 드러내요(서비스 봇 확인은 svc 로 따로).
// 순수 함수라 화면 없이 시험해요(test/waitCounts.test.mjs). 이름(글)은 misc.turn.*.
//
// 묶음
//   total          내 차례            아래 모두(approvals + agentQuestions + svc + decisions + questions)
//   agentTasks     답을 기다리는 작업  승인 또는 질문이 걸린 에이전트 작업 수(같은 작업의 요청 여러 건은 하나) + 입력을 기다리는 터미널
//   approvals      에이전트 승인       에이전트 승인 요청 건수
//   agentQuestions 에이전트 질문       에이전트가 묻는 것(되묻는 선택지 choice·입력 form) 건수 + 입력을 기다리는 터미널
//   svc            서비스 봇 확인      서비스 봇 외부 요청
//   decisions      판정               나에게 온 판정
//   questions      사람 질문          나에게 온 질문(사람)
// 막대 배지: 에이전트 = agentTasks, 서비스 봇 = svc. 폰 에이전트 탭 배지 = agentTasks + svc. 홈 카드 '나에게 온 질문' = decisions + questions.
import { t as tNow } from '../../core/i18n/index.mjs';

const count = (x) => (Array.isArray(x) ? x.length : Math.max(0, Number(x) || 0));
/** 에이전트 요청이 걸린 작업 열쇠(같은 작업의 요청은 같은 열쇠). roomId(작업 열쇠 'solo:…' 또는 방 번호)가 없으면 요청마다 따로. */
export const waitTaskKey = (r) => (r?.roomId != null ? String(r.roomId) : r?.scope?.key ? String(r.scope.key) : r?.scope?.roomId != null ? String(r.scope.roomId) : `req:${r?.id}`);
/** 에이전트 요청이 질문인지(되묻는 선택지·입력 칸). 폰 요청은 kind 로 와요. */
export const isAgentQuestion = (r) => !!(r?.choice || r?.form || r?.kind === 'choice' || r?.kind === 'form');

/**
 * 기다리는 일 수.
 * agentRequests: 에이전트 요청 목록(승인·질문이 섞인 것, { id, roomId|scope, choice?, form?, kind? }) — 질문/승인으로 나눠 세요
 * agentApprovals · agentQuestions: 이미 나눈 목록이나 수(agentRequests 대신, 둘 다 주면 더해요). 이때 작업 수는 agentTaskKeys 로 알려 주세요.
 * agentTaskKeys: 승인·질문이 걸린 작업 열쇠 목록(나눈 수만 줄 때), waitingTerminals: 입력을 기다리는 터미널 수
 * svcAsks · decisions · questions: 목록이나 수
 * excludeKey: 이 작업 열쇠의 에이전트 요청은 빼고 셈(지금 연 작업을 뺀 '다른 작업')
 * → { total, agentTasks, approvals, agentQuestions, svc, decisions, questions }
 */
export function waitCounts({ agentRequests = [], agentApprovals = 0, agentQuestions = 0, agentTaskKeys = [], waitingTerminals = 0, svcAsks = 0, decisions = 0, questions = 0, excludeKey = null } = {}) {
  const ex = excludeKey == null ? null : String(excludeKey);
  const reqs = (agentRequests || []).filter((r) => r && waitTaskKey(r) !== ex);
  const keys = new Set([...reqs.map(waitTaskKey), ...(agentTaskKeys || []).map(String).filter((k) => k !== ex)]);
  const terminals = count(waitingTerminals);
  const asks = reqs.filter(isAgentQuestion).length + count(agentQuestions) + terminals;
  const approvals = reqs.filter((r) => !isAgentQuestion(r)).length + count(agentApprovals);
  const out = {
    agentTasks: keys.size + terminals,
    approvals,
    agentQuestions: asks,
    svc: count(svcAsks),
    decisions: count(decisions),
    questions: count(questions),
  };
  return { total: out.approvals + out.agentQuestions + out.svc + out.decisions + out.questions, ...out };
}

// 내역 한 줄에 올리는 순서(0 인 묶음은 뺌)
const PARTS = ['approvals', 'agentQuestions', 'svc', 'decisions', 'questions'];

/** '내 차례 {total}' (종·폰 알림 머리) */
export const waitTotalLabel = (c) => tNow('misc.turn.total', { n: c?.total || 0 });

/** 한 줄 내역: '에이전트 승인 2 · 에이전트 질문 1 · 서비스 봇 확인 4 · 판정 2'(0 인 것은 빼요, 모두 0 이면 '') */
export const waitBreakdown = (c, only = PARTS) => tNow('misc.turn.breakdown', { parts: only.filter((k) => c?.[k] > 0).map((k) => tNow(`misc.turn.${k}`, { n: c[k] })) });

/** 홈 카드 '답을 기다리는 작업' 부제: '승인 N · 질문 N'(0 인 것은 빼요) */
export const waitTasksSub = (c) => tNow('misc.turn.breakdown', { parts: [c?.approvals > 0 && tNow('misc.turn.subApprovals', { n: c.approvals }), c?.agentQuestions > 0 && tNow('misc.turn.subQuestions', { n: c.agentQuestions })].filter(Boolean) });

/** 홈 카드 '나에게 온 질문' 수와 부제: '판정 N · 질문 N' */
export const waitAsksCount = (c) => (c?.decisions || 0) + (c?.questions || 0);
export const waitAsksSub = (c) => tNow('misc.turn.breakdown', { parts: [c?.decisions > 0 && tNow('misc.turn.subDecisions', { n: c.decisions }), c?.questions > 0 && tNow('misc.turn.subQuestions', { n: c.questions })].filter(Boolean) });

/** 폰 에이전트 탭 배지 수(= agentTasks + svc)와 화면 읽기 글('답을 기다리는 작업 2 · 서비스 봇 확인 4') */
export const waitAgentTabCount = (c) => (c?.agentTasks || 0) + (c?.svc || 0);
export const waitAgentTabLabel = (c) => tNow('misc.turn.breakdown', { parts: [c?.agentTasks > 0 && tNow('misc.turn.agentTasks', { n: c.agentTasks }), c?.svc > 0 && tNow('misc.turn.svc', { n: c.svc })].filter(Boolean) });
