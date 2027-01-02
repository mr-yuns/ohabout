// 작업 공간 채널 기록의 작업 카드 줄(맡긴 일·할 일 제안·결과·기준 문서·조사·판정·질문 답)을 폰용으로 줄여요(순수 함수).
// Mac 작업 공간 패널(WorkspacePanel.jsx channelEntry·AiTaskCard.jsx)이 그리는 칸만 싣고, 이 Mac 에만 두는 것(자료 원문 sourceTexts, 작업 폴더 경로)은 싣지 않아요.
// 답에 넘긴 방의 글(contextText)은 Mac 처럼 접어 보이므로 짧으면 함께, 길면 contextMore 로 알리고 폰이 펼칠 때 turn.entry(full)로 받아요.
// 줄이 바뀌면(상태·까닭) 폰은 같은 번호의 줄을 덮어쓰므로, 빈 값도 칸을 둬요(지난 값이 남지 않게).
// 옛 폰은 모르는 종류라 그리지 않아요(aiState.js okEntry).

export const WORK_KINDS = new Set(['aitask', 'plan', 'result', 'brief', 'task', 'decision', 'answer']);

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v) => (Number.isSafeInteger(v) ? v : null);
const strs = (list, n, max) => (Array.isArray(list) ? list : []).filter((x) => typeof x === 'string').slice(0, n).map((x) => x.slice(0, max));
const asks = (list) => (Array.isArray(list) ? list : []).slice(0, 20).map((q) => ({ toName: str(q?.toName, 120), text: str(q?.text, 2000) }));
const MEMO = 8000;
/**
 * 확인 대기인 답의 지금 글(Mac 에서 고치던 글이 있으면 그것)의 짧은 표(FNV-1a). 폰은 받은 표를 올리기·고치기에 함께 보내고,
 * 그사이 Mac(또는 다른 폰)이 고쳤으면 Mac 이 changed 로 거절해요(새 글을 덮어쓰지 않게)
 */
export function reviewBase(e) {
  const s = `${e?.reviewDraft?.share ?? e?.share ?? ''}\u0000${e?.reviewDraft?.sources ?? e?.sources ?? ''}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
const CONTEXT_INLINE = 4000; // 쪽에 함께 싣는 넘긴 방의 글(글자). 넘으면 펼칠 때 받아요
/** Mac 에서 고치던 답(ReviewDraftMemory, main.mjs 가 roomLog 에 reviewDraft 로 붙임): 고친 칸만 */
const reviewDraft = (d) => (d && typeof d === 'object' && (typeof d.share === 'string' || typeof d.sources === 'string')
  ? { ...(typeof d.share === 'string' ? { share: d.share.slice(0, 20000) } : {}), ...(typeof d.sources === 'string' ? { sources: d.sources.slice(0, 2000) } : {}) } : null);

/** 줄의 긴 글(쪽 나누기가 자리를 셀 때 씀): 답·결과는 공유 글, 맡긴 일은 결과 글, 그 밖은 기록 글 */
export function workBody(e) {
  if (e?.type === 'answer' || e?.type === 'result') return String(e.share ?? '');
  if (e?.type === 'aitask') return String(e.edited?.body ?? e.result?.body ?? '');
  return String(e?.text ?? '');
}

// 잘린 긴 글: 쪽의 자리(cap)만큼, 넘치면 cut 표시
const body = (v, cap) => { const s = String(v ?? ''); return s.length > cap ? { text: s.slice(0, cap), cut: true } : { text: s, cut: false }; };

function summaryOf(s) {
  if (!s || typeof s !== 'object') return null;
  const rows = (list) => (Array.isArray(list) ? list : []).slice(0, 20).map((r) => ({ text: str(r?.text, 1000), src: strs(r?.src, 10, 20) }));
  return { goal: str(s.goal, 1000), scope: rows(s.scope), decided: rows(s.decided), open: rows(s.open) };
}

function aitask(e, cap) {
  const o = e.origin || {};
  const r = e.result || null;
  const b = body(r?.body, cap);
  const files = (Array.isArray(e.rounds) ? e.rounds : []).flatMap((x) => (x?.batch ? (x.files || []).map((f) => ({ ref: `${x.batch}/${f?.file}`, name: str(f?.name, 200), ...(Number.isSafeInteger(f?.size) ? { size: f.size } : {}) })) : [])).slice(0, 20);
  const c = e.contextRange;
  return {
    title: str(e.title, 200), status: str(e.status, 20), since: str(e.since, 40), carried: !!e.carried, reason: str(e.reason, 2000), dest: str(e.dest, 20),
    origin: { composer: !!o.composer, id: num(o.id), threadId: num(o.threadId), text: str(o.text, 300), kind: str(o.kind, 30), authorId: num(o.authorId), authorName: str(o.authorName, 120), authorIsAi: !!o.authorIsAi, decisionKind: o.decisionKind === 'review' ? 'review' : 'tech' },
    notes: (Array.isArray(e.rounds) ? e.rounds : []).map((x) => str(x?.note, 2000)).filter(Boolean).slice(0, 10), files,
    result: r ? {
      body: b.text, ...(b.cut ? { cut: true } : {}), outcome: str(r.outcome, 20), decisionNote: str(r.decisionNote, 4000), basis: str(r.basis, 2000), memo: str(r.memo, MEMO), examined: strs(r.examined, 20, 300),
      refs: (Array.isArray(r.refs) ? r.refs : []).slice(0, 30).map((x) => ({ id: num(x?.id), threadId: num(x?.threadId), snippet: str(x?.snippet, 300), authorId: num(x?.authorId), authorName: str(x?.authorName, 120), authorIsAi: !!x?.authorIsAi, createdAt: str(x?.createdAt, 40) })).filter((x) => x.id),
    } : null,
    edited: e.edited && typeof e.edited === 'object' ? { ...(typeof e.edited.body === 'string' ? { body: e.edited.body.slice(0, cap) } : {}), ...(typeof e.edited.outcome === 'string' ? { outcome: str(e.edited.outcome, 20) } : {}), ...(typeof e.edited.decisionNote === 'string' ? { decisionNote: str(e.edited.decisionNote, 4000) } : {}) } : null,
    contextRange: c && typeof c === 'object' ? { scope: str(c.scope, 10), count: Number(c.count) || 0, from: str(c.from, 40), to: str(c.to, 40), steps: Number(c.steps) || 0, omitted: Number(c.omitted) || 0,
      range: c.range ? { from: str(c.range.from, 40), to: str(c.range.to, 40) } : null, asked: strs(c.asked, 10, 200) } : null,
    sent: e.sent && num(e.sent.messageId) ? { messageId: num(e.sent.messageId), threadId: num(e.sent.threadId), activityId: num(e.sent.activityId), activityKind: str(e.sent.activityKind, 20) } : null,
    cut: b.cut || (typeof e.edited?.body === 'string' && e.edited.body.length > cap), // 결과 글을 줄였음: 폰은 [전체 보기]·복사 전에 turn.entry 로 받아요
  };
}

/**
 * 작업 카드 줄 하나(슬림). cap: 긴 글의 글자 상한(쪽 나누기가 줌). full: 한 줄 전체(turn.entry). 모르는 종류면 null.
 */
export function slimWork(e, cap = 20000, { full = false } = {}) {
  if (!e || typeof e !== 'object' || !WORK_KINDS.has(e.type)) return null;
  const base = { id: String(e.id ?? ''), type: e.type, ...(e.at ? { at: e.at } : {}) };
  const text = body(e.text, cap);
  switch (e.type) {
    case 'aitask': return { ...base, ...aitask(e, cap) };
    case 'plan': return {
      ...base, status: str(e.status, 20), stageLabel: str(e.stageLabel, 200), text: text.text, reason: str(e.reason, 2000), why: str(e.why, 2000), memo: str(e.memo, MEMO),
      receipt: e.receipt && typeof e.receipt === 'object' ? { tasks: Number(e.receipt.tasks) || 0, questions: Number(e.receipt.questions) || 0, reused: Number(e.receipt.reused) || 0 } : null,
      items: (Array.isArray(e.items) ? e.items : []).slice(0, 50).map((it) => ({ title: str(it?.title, 300), ownerName: str(it?.ownerName, 120) })), questions: asks(e.questions), held: strs(e.held, 20, 1000),
    };
    case 'result': {
      const share = body(e.share, cap);
      return { ...base, status: str(e.status, 20), outcome: str(e.outcome, 20), title: str(e.title, 300), share: share.text, cut: share.cut, postedBody: str(e.postedBody, cap), reason: str(e.reason, 2000), questions: asks(e.questions), answer: str(e.answer, 4000), memo: str(e.memo, MEMO) };
    }
    case 'brief': return {
      ...base, stageLabel: str(e.stageLabel, 200), text: text.text, cut: text.cut, unread: str(e.unread, 2000), corrections: strs(e.corrections, 5, 1000), summary: summaryOf(e.summary),
      sources: (Array.isArray(e.sources) ? e.sources : []).slice(0, 30).map((s) => ({ id: str(s?.id, 20), kind: str(s?.kind, 20), status: str(s?.status, 20), title: str(s?.title, 300), url: str(s?.url, 2000), ...(s?.locked ? { locked: true } : {}) })),
    };
    case 'task': return { ...base, status: str(e.status, 20), flow: str(e.flow, 20), text: str(e.text, 500) };
    case 'decision': return { ...base, text: str(e.text, 2000) };
    case 'answer': {
      const pending = e.status === 'pending';
      const share = body(e.share, pending ? Math.max(cap, 20000) : cap); // 확인 대기인 답은 고쳐 올릴 글이라 쪽 자리와 관계없이 온전히(잘린 글을 올리지 않게)
      const ctx = typeof e.contextText === 'string' ? e.contextText : '';
      return {
        ...base, status: str(e.status, 30), title: str(e.title, 300), share: share.text, cut: share.cut, sources: str(e.sources, 2000), reason: str(e.reason, 2000), memo: str(e.memo, MEMO),
        questionText: str(e.questionText, 2000), currentQuestionText: str(e.currentQuestionText, 2000),
        relayBy: e.relayBy === 'bot' ? 'bot' : '', original: e.relayBy === 'bot' ? str(e.original, cap) : '',
        contextNote: str(e.contextNote, 300), context: full ? ctx.slice(0, cap) : ctx.length <= CONTEXT_INLINE ? ctx : '', contextMore: !full && ctx.length > CONTEXT_INLINE,
        draft: pending ? reviewDraft(e.reviewDraft) : null, base: pending ? reviewBase(e) : '',
      };
    }
    default: return null;
  }
}

// ---------- 진행 단계의 "내가 확인할 것"(Mac FlowPanel FlowChecks 와 같은 카드, ws.flowChecks)
// Mac 흐름 상태(flowRunner.state)에서 확인 카드가 그리는 칸만 실어요: 할 일 제안·결과·질문 답·맡긴 일·보류 제안의 조건, 정할 것 협의의 안.
// 근거의 읽은 자료는 이름·주소만(원문은 이 Mac 에만). 폰은 받은 그대로 고쳐 Mac 의 같은 요청(ws.flowPlan·ws.flowResult·ws.flowAssigned·room.answerReview·ws.flowAnswerPlan)으로 보내요.
const uid = (v) => (Number.isSafeInteger(v) && v > 0 ? v : null);
const evidenceOf = (list) => (Array.isArray(list) ? list : []).slice(0, 12).map((x) => ({ sourceId: str(x?.sourceId, 2000), quote: str(x?.quote, 1000), ...(x?.checked === false ? { checked: false } : {}) }));
const sourcesOf = (list) => (Array.isArray(list) ? list : []).slice(0, 30).map((s) => ({ id: str(s?.id, 2000), kind: str(s?.kind, 20), status: str(s?.status, 20), title: str(s?.title, 300), url: str(s?.url, 2000), ...(s?.locked ? { locked: true } : {}) }));
const asksTo = (list) => (Array.isArray(list) ? list : []).slice(0, 20).map((q) => ({ to: uid(q?.to), toName: str(q?.toName, 120), text: str(q?.text, 2000) }));
const relay = (e) => (e?.relayBy === 'bot' && typeof e.original === 'string' ? { relayBy: 'bot', original: e.original.slice(0, 20000) } : {});

function planCheck(e) {
  return {
    id: str(e.id, 80), stageId: str(e.stageId, 64), stageLabel: str(e.stageLabel, 200), ...(e.at ? { at: e.at } : {}), ...(e.cards === true ? { cards: true } : {}), ...(e.publishPending ? { publishPending: true } : {}),
    reason: str(e.reason, 2000), memo: str(e.memo, MEMO), held: strs(e.held, 20, 1000), notes: strs(e.notes, 20, 1000), sources: sourcesOf(e.sources),
    waits: (Array.isArray(e.waits) ? e.waits : []).slice(0, 20).map((w) => ({ title: str(w?.title, 300), who: str(w?.who, 200), what: str(w?.what, 500) })),
    items: (Array.isArray(e.items) ? e.items : []).slice(0, 20).map((it) => ({
      title: str(it?.title, 300), note: str(it?.note, 2000), why: str(it?.why, 1000), done: str(it?.done, 1000), ownerId: uid(it?.ownerId), ownerName: str(it?.ownerName, 120),
      certainty: ['doc', 'guess', 'missing'].includes(it?.certainty) ? it.certainty : '', ...(it?.reviewStale ? { reviewStale: true } : {}), evidence: evidenceOf(it?.evidence),
      sourceQuote: str(it?.sourceQuote, 1000), sourceUrl: str(it?.sourceUrl, 2000), ...(it?.sourceAnswer ? { sourceAnswer: true } : {}), ...(it?.sourceReported ? { sourceReported: true } : {}), ...(it?.sourceTool ? { sourceTool: true } : {}),
    })),
    questions: asksTo(e.questions),
  };
}

function resultCheck(e) {
  const b = e.basis && typeof e.basis === 'object' ? e.basis : null;
  return {
    id: str(e.id, 80), taskId: uid(e.taskId), stageId: str(e.stageId, 64), title: str(e.title, 300), outcome: str(e.outcome, 20), ...(e.at ? { at: e.at } : {}), ...(e.publishPending ? { publishPending: true } : {}),
    share: str(e.share, 20000), handoff: str(e.handoff, 4000), reason: str(e.reason, 2000), memo: str(e.memo, MEMO), evidence: str(e.evidence, 4000), notes: strs(e.notes, 20, 1000), questions: asksTo(e.questions),
    ...(typeof e.consultId === 'string' && e.consultId ? { consultId: e.consultId.slice(0, 80) } : {}),
    ...(b ? { basis: { lines: strs(b.lines, 20, 1000), questionIds: (Array.isArray(b.questionIds) ? b.questionIds : []).map(uid).filter(Boolean).slice(0, 10), stamp: str(b.stamp, 200) } } : {}),
    ...(e.basisChanged ? { basisChanged: true } : {}), ...relay(e),
  };
}

/**
 * 흐름 상태(Mac flowRunner.state) → 폰의 확인 카드 재료(순수). log: 작업 공간 기록(Mac 에서 고치던 답 reviewDraft 가 붙은 것):
 * 질문 답은 그 줄로(폰이 보내는 표 base 가 room.answerReview 의 판정과 같게), 확인을 기다리는 기준 문서는 그 기록 줄을 작업 카드 모양으로 실어요.
 */
export function slimChecks(f, { log = [] } = {}) {
  const rows = new Map((Array.isArray(log) ? log : []).filter((x) => x && typeof x.id === 'string').map((x) => [x.id, x]));
  const briefEntry = f?.brief?.confirm === 'wait' && typeof f.brief.id === 'string' ? rows.get(f.brief.id) : null;
  const results = (Array.isArray(f?.results) ? f.results : []).slice(0, 20).map(resultCheck);
  const wanted = new Set(results.map((r) => r.consultId).filter(Boolean));
  const dp = f?.deferredPlan;
  return {
    plans: (Array.isArray(f?.plans) ? f.plans : []).slice(0, 10).map(planCheck),
    results,
    answers: (Array.isArray(f?.answers) ? f.answers : []).slice(0, 20).map((x) => rows.get(x?.id) || x).map((e) => ({ id: str(e.id, 80), title: str(e.title, 300), share: str(e.reviewDraft?.share ?? e.share, 20000), reason: str(e.reason, 2000), memo: str(e.memo, MEMO), ...(e.at ? { at: e.at } : {}), ...relay(e), base: reviewBase(e) })),
    assigned: (Array.isArray(f?.assigned) ? f.assigned : []).slice(0, 20).map((a) => ({ id: uid(a?.id), stageId: str(a?.stageId, 64), title: str(a?.title, 300), note: str(a?.note, 2000), fromName: str(a?.fromName, 120), ...(Number.isSafeInteger(a?.revision) ? { revision: a.revision } : {}), ...(a?.at ? { at: a.at } : {}) })).filter((a) => a.id),
    deferredPlan: dp && typeof dp.id === 'string' ? { id: dp.id.slice(0, 80), stageId: str(dp.stageId, 64), held: strs(dp.held, 20, 1000), conditionAnswers: (Array.isArray(dp.conditionAnswers) ? dp.conditionAnswers : []).slice(0, 20).map((c) => ({ condition: str(c?.condition, 1000), answer: str(c?.answer, 4000) })) } : null,
    consults: (Array.isArray(f?.consults) ? f.consults : []).filter((c) => wanted.has(c?.id)).slice(0, 10).map((c) => ({ id: str(c.id, 80), issue: str(c.issue, 300), why: str(c.why, 300), options: (Array.isArray(c.options) ? c.options : []).slice(0, 3).map((o) => ({ label: str(o?.label, 4), text: str(o?.text, 200), impact: str(o?.impact, 200) })) })),
    brief: briefEntry?.type === 'brief' && briefEntry.summary ? slimWork(briefEntry) : null,
    planFailed: str(f?.planFailed, 64), planFailedWhy: str(f?.planFailedWhy, 2000),
  };
}
