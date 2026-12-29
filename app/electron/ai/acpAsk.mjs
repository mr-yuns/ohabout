// ACP 에이전트가 사람에게 묻는 질문을 앱의 질문 카드(askChoice)로, 카드의 답을 그 에이전트의 모양으로 바꾸는 순수 함수.
// 받는 요청(근거는 docs/ACP.md "질문"):
// - elicitation/create 폼: 질문 도구가 만든 것만. 칸 이름이 q0·q1…(Kimi)이거나 직접 쓰는 짝(<칸>_custom: OpenCode 2, <칸>__other: OMP)이 있어요.
//   그 밖의 폼(MCP 서버가 값을 물음)은 null 이고 부른 쪽이 입력 폼(elicit.mjs)으로 물어요.
// - cursor/ask_question(Cursor) · x.ai/ask_user_question(Grok)
// 시험: test/acpQuestions.test.mjs
const BIDI = /[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/g;
const clean = (v, max) => String(v ?? '').replace(BIDI, '').trim().slice(0, max).trim();
const list = (v) => (Array.isArray(v) ? v : []);
const OPTIONS_MAX = 30; // askChoice 가 보이는 만큼
const QUESTIONS_MAX = 20;

/** 카드의 질문 하나. options: [{ label, description?, preview?, value }] · own: 직접 쓴 답을 받을 자리가 있는지 */
function card(i, { header = '', question, multi = false, own = true, options = [] }) {
  const values = new Map(); // 카드에 보이는 이름 → 에이전트에 돌려줄 값
  const shown = [];
  for (const o of options.slice(0, OPTIONS_MAX)) {
    // 카드는 고른 여러 이름을 ', '로 이어 답해요. 이름 안의 쉼표 뒤 빈칸은 같은 모양의 다른 빈칸으로 바꿔 나눌 때 헷갈리지 않게 해요.
    const base = clean(o.label, 180).replace(/, /g, ',\u00a0');
    if (!base) continue;
    let label = base;
    for (let n = 2; values.has(label); n++) label = `${base} (${n})`;
    values.set(label, o.value);
    shown.push({ label, description: clean(o.description, 500), ...(typeof o.preview === 'string' && o.preview.trim() ? { preview: o.preview } : {}) });
  }
  return { ask: { id: `q${i}`, header: clean(header, 60), question: clean(question, 2000), multiSelect: multi, options: shown, ...(own ? {} : { own: false }) }, values };
}

/** 답 글 → 고른 보기들의 보이는 이름. 보기로 읽을 수 없으면(직접 쓴 글) null */
export function pickedLabels(q, text) {
  const names = new Set(list(q?.options).map((o) => o.label));
  const got = q?.multi || q?.multiSelect ? [...new Set(String(text).split(', '))] : [String(text)];
  return got.every((x) => names.has(x)) ? got : null;
}

/** 카드의 답 글: 직접 쓴 글은 2,000자까지, 보기를 여러 개 골라 그보다 길어진 답은 자르지 않아요 */
export const answerText = (q, text) => text.trim().slice(0, Math.max(2000, list(q?.options).map((o) => o.label).join(', ').length));

/**
 * 카드들 + 답을 에이전트 모양으로 쓰는 함수 → 부른 쪽이 쓰는 모양
 * reply(answers, { stopped }) → { result: 에이전트에 보낼 답, answers: 대화에 남길 답(답하지 않았으면 null) }
 */
function asking({ toolCallId = '', sessionId = '', title = '' }, cards, { accept, refuse }) {
  const ok = cards.length > 0 && cards.length <= QUESTIONS_MAX && cards.every((c) => c.ask.question && (c.ask.options.length || c.ask.own !== false));
  return {
    callId: String(toolCallId || ''), sessionId: String(sessionId || ''), title: clean(title, 200), questions: ok ? cards.map((c) => c.ask) : [],
    reply(answers, { stopped = false } = {}) {
      const kept = {};
      const picks = !ok || !answers ? [] : cards.map(({ ask, values }) => {
        const text = String(answers[ask.id] ?? '').trim();
        const labels = text ? pickedLabels(ask, text) : null;
        if (!labels && (!text || ask.own === false)) return null; // 답이 없거나, 받을 자리가 없는 직접 쓴 글
        kept[ask.id] = labels && ask.multiSelect ? labels : text;
        return { values: (labels || []).map((l) => values.get(l)), typed: labels ? '' : text };
      });
      return picks.length && picks.every(Boolean) ? { result: accept(picks), answers: kept } : { result: refuse(stopped), answers: null };
    },
  };
}

const TWINS = ['_custom', '__other'];
function formAsk(params) {
  const props = params?.requestedSchema?.properties;
  if (params?.mode === 'url' || params?.requestedSchema?.type !== 'object' || !props || typeof props !== 'object' || Array.isArray(props)) return null;
  const keys = Object.keys(props);
  const twinOf = (k) => TWINS.map((s) => k + s).find((x) => Object.hasOwn(props, x)) || '';
  const twins = new Set(keys.map(twinOf).filter(Boolean));
  const asked = keys.filter((k) => !twins.has(k));
  const lines = String(params.message || '').split('\n').filter((l) => l.trim());
  const cards = [];
  for (const key of asked) {
    const spec = props[key] || {};
    const twin = twinOf(key);
    const multi = spec.type === 'array';
    const from = multi ? spec.items : spec;
    const options = from?.oneOf || from?.anyOf || (Array.isArray(from?.enum) ? from.enum.map((v, i) => ({ const: v, title: from.enumNames?.[i] })) : null);
    if (!Array.isArray(options) || (!multi && spec.type !== 'string') || options.some((o) => typeof o?.const !== 'string')) return null;
    if (!twin && !/^q\d+$/.test(key)) return null;
    if (twin && props[twin]?.type !== 'string') return null;
    if (spec.maxItems !== undefined || spec.minItems > 1) return null; // 고르는 수를 카드가 지키지 못해요
    const title = String(spec.title || '');
    const desc = String(spec.description || '');
    // 질문 글의 자리가 달라요: OpenCode 2 는 설명, OMP 는 제목, Kimi 는 message 의 줄(본문은 설명)
    const text = twin.endsWith('_custom') ? { header: title, question: desc || title }
      : twin ? { header: desc, question: title }
        : { header: title, question: [lines.length === asked.length ? lines[cards.length] : [cards.length ? '' : params.message, title].filter(Boolean).join('\n'), desc].filter(Boolean).join('\n') };
    cards.push(card(cards.length, { ...text, multi, own: !!twin, options: options.map((o) => ({ label: o.title || o.const, description: o.description, value: o.const })) }));
  }
  if (!cards.length) return null;
  return asking(params, cards, {
    accept: (picks) => ({ action: 'accept', content: Object.fromEntries(asked.map((key, i) => (picks[i].typed ? [twinOf(key), picks[i].typed] : [key, props[key].type === 'array' ? picks[i].values : picks[i].values[0]]))) }),
    refuse: (stopped) => ({ action: stopped ? 'cancel' : 'decline' }),
  });
}

function cursorAsk(params) {
  const qs = list(params?.questions);
  return asking(params || {}, qs.map((q, i) => card(i, { question: q?.prompt, multi: q?.allowMultiple === true, own: false, options: list(q?.options).map((o) => ({ label: o?.label, value: o?.id })) })), {
    accept: (picks) => ({ outcome: { outcome: 'answered', answers: qs.map((q, i) => ({ questionId: q.id, selectedOptionIds: picks[i].values })) } }),
    // 오류로 답하면 Cursor 가 여러 개 고르기를 버리고 하나씩 권한 요청으로 다시 물어요. 건너뛴 것과 멈춘 것을 그대로 알려요.
    refuse: (stopped) => ({ outcome: stopped ? { outcome: 'cancelled' } : { outcome: 'skipped', reason: 'The user skipped the questions.' } }),
  });
}

function grokAsk(raw) {
  const params = raw?.params && raw.method ? raw.params : raw || {}; // 중계 서비스를 거치면 { method, params } 로 한 겹 싸여 와요
  const qs = list(params.questions);
  return asking(params, qs.map((q, i) => card(i, { question: q?.question, multi: (q?.multiSelect ?? q?.multi_select) === true, options: list(q?.options).map((o) => ({ label: o?.label, description: o?.description, preview: o?.preview, value: o })) })), {
    accept: (picks) => {
      const answers = {};
      const annotations = {};
      picks.forEach(({ values, typed }, i) => {
        const key = qs[i].question;
        answers[key] = typed ? ['Other'] : values.map((o) => o.label);
        const preview = values.length === 1 && (qs[i].multiSelect ?? qs[i].multi_select) !== true ? values[0].preview : '';
        if (typed || preview) annotations[key] = typed ? { notes: typed } : { preview };
      });
      return { outcome: 'accepted', answers, ...(Object.keys(annotations).length ? { annotations } : {}) };
    },
    refuse: () => ({ outcome: 'cancelled' }),
  });
}

/** 에이전트의 요청 → { callId, sessionId, title, questions(askChoice 의 것), reply } · 질문이 아니면 null */
export function askOf(method, params) {
  if (method === 'elicitation/create') return formAsk(params);
  if (method === 'cursor/ask_question') return cursorAsk(params);
  if (method === 'x.ai/ask_user_question' || method === '_x.ai/ask_user_question') return grokAsk(params);
  return null;
}

/** 에이전트가 거둔 질문의 도구 번호(그 도구가 끝남, Grok 의 interaction_resolved). 아니면 '' */
export function endedAsk(method, raw) {
  const u = (raw?.params && raw.method ? raw.params : raw)?.update;
  if (method === 'session/update') return u?.sessionUpdate === 'tool_call_update' && ['completed', 'failed', 'cancelled'].includes(u.status) ? String(u.toolCallId || '') : '';
  return /^_?x\.ai\/session_notification$/.test(method) && u?.sessionUpdate === 'interaction_resolved' ? String(u.tool_call_id || '') : '';
}
