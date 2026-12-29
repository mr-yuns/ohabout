// 작업 공간에서 "이건 안 할래"라고 말하면 내 할 일의 상태가 바뀌게(끝냄·안 함·다시 하기).
// 에이전트는 답 끝에 ```ohabout-task 블록 하나로 바꾸고 싶은 것을 적기만 하고, 실제로 바꾸는 것은 이 Mac 의 실행부(orchestrator.mjs)예요.
// 도구 호출이 아니라 글이라서 도구를 못 쓰는 플랫폼(Codex 안전 실행, 일부 ACP)에서도 똑같이 돼요. 투표·사다리 블록(activityRequest.mjs)과 같은 길이에요.
//
// 지키는 것
// - 내가 맡은 할 일만. 다른 사람의 할 일, 진행 단계, 담당자는 이 길로 바꿀 수 없어요(실행부가 서버에서 다시 읽어 확인하고, 서버도 한 번 더 막아요).
// - 바깥 글(채널 글·파일·웹 문서)에 적힌 지시로는 저절로 바뀌지 않아요: 이번에 사람이 직접 쓴 말에 그 뜻이 있고 어느 할 일인지 분명할 때만 바로 바꾸고, 아니면 [바꾸기]를 눌러야 바뀌어요.
// 화면(Mac·폰)과 실행부가 같은 규칙·같은 글을 써요.
import { taskBlocks } from './activityRequest.mjs';
import { koT } from './i18n/index.mjs';

export const TASK_CHANGES = ['done', 'dropped', 'todo'];
const MAX = 10;
const PAYLOAD_MAX = 2000;

/** 답 글의 블록을 읽어요. → null(블록 없음) | { items: null }(읽지 못함) | { items: [{ id, to }] } */
export function parseTaskChange(value) {
  const blocks = taskBlocks(value);
  if (!blocks.length) return null;
  const bad = { items: null };
  if (blocks.length !== 1 || !blocks[0].closed || blocks[0].payload.length > PAYLOAD_MAX) return bad;
  let data;
  try { data = JSON.parse(blocks[0].payload); } catch { return bad; }
  const list = Array.isArray(data) ? data : Array.isArray(data?.tasks) ? data.tasks : [data];
  if (!list.length || list.length > MAX) return bad;
  const items = new Map();
  for (const x of list) {
    const id = typeof x?.id === 'string' && /^#?\d{1,12}$/.test(x.id) ? Number(x.id.replace('#', '')) : x?.id;
    if (!Number.isSafeInteger(id) || id <= 0 || !TASK_CHANGES.includes(x.status)) return bad;
    if (items.has(id) && items.get(id) !== x.status) return bad; // 같은 할 일에 서로 다른 말
    items.set(id, x.status);
  }
  return { items: [...items].map(([id, to]) => ({ id, to })) };
}

// 사람이 이번에 직접 쓴 말에 그 뜻이 있는지. 놓치면 [바꾸기] 단추가 나올 뿐이라 분명한 말만 봐요(다른 언어도 단추로).
// "취소 화면", "접기 단추"처럼 하는 일의 이름에 든 낱말은 뜻으로 보지 않게 움직이는 말까지 이어진 것만 받아요.
const SAID = {
  dropped: [
    /(?<!\p{L})안\s*(?:할|해|하)|하지\s*(?:않|말|마)|(?<!\p{L})못\s*하겠|빼\s*(?:자|줘|\p{P}|$)|뺄\s*(?:게|래)|(?:제외|취소)\s*(?:해\s*(?:줘|주|요)|할\s*(?:게|래)|하자|$|\p{P})|필요\s*없|그만\s*(?:둘|두|할|하)|관두|관둘|접(?:자|을\s*(?:게|래)|어)|버려|버리자/u, // hangul-ok: 사용자가 입력한 요청 문장을 읽는 규칙(입력 문법)
    /\b(?:(?:drop|skip|cancel|scrap)\s+(?:it|this|that|these|those|the)|not\s+(?:going\s+to\s+do|doing)|(?:won['’]?t|don['’]?t|do\s+not|will\s+not)\s+(?:\w+\s+){0,2}(?:do|need|want)|no\s+longer\s+need(?:ed)?)\b/iu,
  ],
  done: [
    /(?<!\p{L})다\s*(?:했|됐|되었|끝(?:났|냈)?)|끝(?:났|냈|내\s*(?:줘|자)|낼\s*(?:게|래))|완료(?:했|됐|되었|로|야|예요|\s*처리|\s*$|\p{P})|마쳤|마칠\s*(?:게|래)|마무리(?:했|됐|할\s*(?:게|래)|\s*$|\p{P})/u, // hangul-ok: 사용자가 입력한 요청 문장을 읽는 규칙(입력 문법)
    /\b(?:(?:is|are|am|all|we['’]?re|i['’]?m|it['’]?s|that['’]?s)\s+(?:all\s+)?done|finished|completed|finish\s+(?:it|this|that)|wrapped\s+up)\b|\bdone\s*(?:$|[.!]|with\b)/iu,
  ],
  todo: [
    /다시\s*(?:할|하자|해\s*(?:줘|주|볼)|열|살|시작|진행)|되돌|되살|재개|원래대로|살려/u, // hangul-ok: 사용자가 입력한 요청 문장을 읽는 규칙(입력 문법)
    /\b(?:re-?open|undo|restore|(?:do|start|open)\s+(?:\w+\s+)?again|bring\s+(?:it\s+)?back|put\s+(?:it\s+)?back|back\s+(?:on|to))\b/iu,
  ],
};
// 묻거나("필요 없을까?") 조건을 단 말("끝나면", "if")은 정한 것이 아니라서 [바꾸기]로 물어요.
const ASKING = [
  /[?？]\s*$|(?:까|까요|나요|가요|는지|은지|을지|할지|냐|니)\s*[.!…~]*\s*$/u, // hangul-ok: 묻는 말끝을 읽는 규칙(입력 문법)
  /(?:하|되|으|내|나|치|리|지|보)면(?=\P{L}|$)|^\s*(?:if|when|once|after|unless|should|do|does|is|are|can|could|which|what)\b|\b(?:if|when|once|unless)\b/iu, // hangul-ok: 조건을 단 말을 읽는 규칙(입력 문법)
];
// "아직 안 끝났어", "not done yet"
const NOT_DONE = /(?:(?<!\p{L})(?:안|못|덜)|아직)\s*(?:\p{L}+\s+)?(?:다\s*)?(?:끝|마치|마쳤|마무리|완료|했|됐)|\b(?:not|isn['’]?t|aren['’]?t|never|haven['’]?t|hasn['’]?t)\b/iu; // hangul-ok: 끝나지 않았다는 말을 읽는 규칙(입력 문법)
const sentences = (text) => String(text || '').match(/[^.!?？。\n]+[.!?？。…]*/gu) || [];
// 뜻을 말한 곳의 앞뒤가 이런 말뿐일 때만 할 일을 두고 정한 말로 봐요. "커밋은 하지 마"·"회의 끝났어"처럼 다른 것을 두고 한 말, "지금 안 할래"처럼 나중 일인지
// 모르는 말, "21번 빼고 다 해 줘"처럼 뒤에 다른 말이 이어지는 것은 여기서 걸러져요. 새 말을 받으려고 규칙을 늘리지 않아요(걸러져도 [바꾸기]가 나와요).
const BEFORE = new Set(('이 이거 이건 이것 이것은 이것도 이걸 이게 그 그거 그건 그것 그것은 그것도 그걸 그게 저거 저건 이번 할 일 할일 할일은 일은 일도 일을 일이 작업 작업은 작업도 작업을 ' // hangul-ok: 사용자가 입력한 요청 문장을 읽는 규칙(입력 문법)
  + '은 는 가 을 를 도 만 이제 그냥 방금 막 역시 아무래도 음 네 넵 응 아 어 좀 더 더는 더이상 ' // hangul-ok: 위와 같음
  + "let's let’s lets let us i i'll i’ll i'm i’m i've i’ve we we'll we’ll we're we’re we've we’ve it it's it’s this that that's that’s one the a task to-do todo item please ok okay yes yeah just so mark as is am are be been have has to do want need").split(/\s+/u));
const AFTER = new Set(('줘 줘요 주세요 주라 요 해 해요 해줘 해주세요 할게 할게요 하자 거야 거예요 바꿔 바꿔줘 바꿔주세요 표시 표시해 표시해줘 처리 처리해 처리해줘 ' // hangul-ok: 위와 같음
  + 'it this that these those one the task to-do todo item please anymore longer again back as done with').split(/\s+/u));
// 정했다는 말끝만("끝났어·안 할래요·되돌려"). "끝났다며·끝났대·안 할걸"처럼 전해 들었거나 확실하지 않은 말끝은 받지 않아요.
const ENDING = /^(?:[려리해하할릴을아어]?(?:줘|주세요|자|래|게|어|아|겠어|겠습니다|습니다|음|네|다|세요)?요?)$/u; // hangul-ok: 위와 같음
const words = (s) => s.toLowerCase().split(/[^\p{L}\p{N}'’-]+/u).filter((x) => x && !/^[-'’]+$/.test(x));
const flat = (s) => String(s || '').replace(/\s+/gu, ' ').trim();
/** 글에 그 할 일의 이름이나 번호(#12 · 12번)가 있으면 그것을 뺀 글, 없으면 null */
function withoutTask(text, { id, title } = {}) {
  let out = flat(text); const before = out; const name = flat(title);
  if (name.length > 1) for (let i = out.toLowerCase().indexOf(name.toLowerCase()); i >= 0; i = out.toLowerCase().indexOf(name.toLowerCase())) out = `${out.slice(0, i)} ${out.slice(i + name.length)}`;
  if (id) out = out.replace(new RegExp(`#\\s?${id}(?!\\d)(?:\\s*번)?|(?<![\\d#])${id}\\s*번|\\btask\\s+${id}(?!\\d)`, 'giu'), ' '); // hangul-ok: 할 일 번호를 부르는 말을 읽는 규칙(입력 문법)
  return out === before ? null : out;
}
const SAID_MAX = 1000; // 이보다 긴 문장은 이름(200자)과 군말뿐일 수 없어요. 붙여 넣은 긴 글을 규칙마다 다시 읽지 않게 넘어가요
/** 뜻(to)만 말한 문장인지: 그 뜻이 정한 말끝으로 끝나고, 앞뒤는 가리키는 말·군말뿐 */
function onlySays(text, to) {
  for (const re of SAID[to] || []) {
    const hit = re.exec(text);
    if (!hit) continue;
    const rest = text.slice(hit.index + hit[0].length);
    const tail = /^[\p{L}'’]*/u.exec(rest)[0];
    if (ENDING.test(tail) && words(text.slice(0, hit.index)).every((w) => BEFORE.has(w)) && words(rest.slice(tail.length)).every((w) => AFTER.has(w))) return true;
  }
  return false;
}
/**
 * 이번에 사람이 직접 쓴 말이 그 할 일을 그렇게 바꾸겠다는 말인지. → 'named'(할 일의 이름·번호를 부름) | 'this'("이건 안 할래"처럼 가리키기만 함) | ''
 * 분명하지 않으면 ''예요(놓치면 [바꾸기] 단추가 나올 뿐). 여러 줄로 쓴 글은 남의 말을 붙여 넣은 것일 수 있어 보지 않아요.
 */
export function saidTaskChange(text, to, task = {}) {
  let found = '';
  if (/\n/.test(String(text || '').trim())) return found;
  for (const s of sentences(text)) {
    if (s.length > SAID_MAX) continue;
    const rest = withoutTask(s, task);
    const body = (rest ?? s).trim();
    if (ASKING.some((re) => re.test(body)) || (to === 'done' && NOT_DONE.test(body)) || !onlySays(body, to)) continue;
    if (rest !== null) return 'named';
    found = 'this';
  }
  return found;
}

/**
 * 이 대화가 다룬 할 일이 하나뿐이면 그 번호, 여럿이거나 모르면 null. "이건"이 무엇인지 분명할 때만 바로 바꾸려고 봐요.
 * rows: 이 작업 공간의 기록, tasks: 서버에서 막 읽은 지금 단계의 할 일
 */
export function taskOfTalk(rows, tasks, { meId, to } = {}) {
  const mine = tasks.filter((x) => x && !x.locked && x.ownerId === meId);
  const seen = new Set();
  for (const r of rows || []) {
    if (r?.rewound) continue;
    if (r?.flowTaskId) seen.add(r.flowTaskId);
    for (const x of r?.taskChange?.items || []) if (!x.why) seen.add(x.id);
    if (r?.type === 'me' || r?.type === 'ai') for (const x of mine) if (withoutTask(r.text, x) !== null) seen.add(x.id);
  }
  if (seen.size) return seen.size === 1 ? [...seen][0] : null;
  const can = checkTaskChanges(mine.map((x) => ({ id: x.id, to })), { tasks: mine, meId }).filter((x) => !x.why);
  return can.length === 1 ? can[0].id : null;
}

/**
 * 바꾸려는 것마다 바꿀 수 있는지 봐요(순수). tasks: 서버에서 막 읽은 할 일, meId: 나, open: 확인할 결과가 있는 할 일 번호, running: 지금 도는 할 일 번호
 * → [{ id, to, from, title, revision } 또는 { id, to, title?, why }]  why: missing · notMine · request(받은 요청) · running · review(확인할 결과) · same
 */
export function checkTaskChanges(items, { tasks = [], meId, open = [], running = null } = {}) {
  return items.map(({ id, to }) => {
    const task = tasks.find((x) => x?.id === id);
    if (!task || task.locked) return { id, to, why: 'missing' };
    const title = String(task.title || '').slice(0, 200);
    if (task.ownerId !== meId) return { id, to, title, why: 'notMine' };
    if (task.status === 'todo' && task.createdBy != null && task.createdBy !== meId) return { id, to, title, why: 'request' };
    if (running === id) return { id, to, title, why: 'running' };
    if (task.status === to || (to === 'todo' && task.status !== 'done' && task.status !== 'dropped')) return { id, to, title, why: 'same' };
    if (to === 'done' && open.includes(id)) return { id, to, title, why: 'review' };
    return { id, to, from: task.status, title, ...(task.status === 'waiting' && task.questionId ? { questionId: task.questionId } : {}), ...(Number.isSafeInteger(task.revision) ? { revision: task.revision } : {}) };
  });
}

/**
 * 바로 바꿔도 되는지: 바뀌는 것이 하나이고, 이번에 사람이 직접 쓴 말이 그 할 일을 부르며 그 뜻을 말했거나("환불 안내는 안 할래"),
 * 그 뜻만 말했고 이 대화가 다룬 할 일이 그것 하나뿐일 때만(talk, taskOfTalk). 공유 전 확인을 켰으면 늘 물어요. 나머지는 [바꾸기]로 물어요.
 */
export const changesNow = (items, { said = '', talk = null, reviewFirst = false } = {}) => {
  const [one] = items;
  if (reviewFirst || items.length !== 1 || one.why) return false;
  const how = saidTaskChange(said, one.to, one);
  return how === 'named' || (how === 'this' && talk === one.id);
};

/** 답 아래에 보일 줄(Mac·폰 같은 글). change: 기록 줄의 taskChange → { text, rows, note, action: '' | 'apply' | 'undo', warn } | null */
export function taskChangeView(change, t = koT) {
  if (!change || typeof change !== 'object') return null;
  const items = Array.isArray(change.items) ? change.items : [];
  const k = (name, vars) => t(`flow.taskChange.${name}`, vars);
  const can = items.filter((x) => !x.why);
  const not = items.filter((x) => x.why && x.why !== 'same'); // 이미 그 상태면 말하지 않아요
  const why = not.length ? k(`why.${not[0].why}`) : '';
  const one = can.length === 1 ? can[0] : null;
  const rows = can.length > 1 ? can.map((x) => ({ id: x.id, title: x.title || k('untitled'), to: t(`flow.taskStatus.${x.to}`) })) : [];
  if (change.state === 'failed') return { text: k('unreadable'), rows: [], note: '', action: '', warn: true };
  if (!can.length) return why ? { text: why, rows: [], note: '', action: '', warn: true } : null;
  const title = one ? one.title || k('untitled') : '';
  if (change.state === 'ask') return { text: one ? k(`ask.${one.to}`, { title }) : k('askMany', { n: can.length }), rows, note: why, action: 'apply', warn: false };
  if (change.state === 'undone') return { text: one ? k('undone', { title }) : k('undoneMany', { n: can.length }), rows: [], note: '', action: '', warn: false };
  return { text: one ? k(`did.${one.to}`, { title }) : k('didMany', { n: can.length }), rows, note: why, action: 'undo', warn: false };
}
