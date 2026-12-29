// 봇끼리 부르기에서 Mac·폰·주인 Mac 의 봇 실행이 같이 쓰는 순수 규칙.
//   · chainActive: 대화에 지금 봇끼리 주고받는 호출이 있는지, activeChains: 그 줄기들(화면의 "봇끼리 대화 중 · [멈추기]" 줄, 줄기마다)
//   · heldCalls: 이어 부르기 상한을 넘어 걸어 둔 글("이어서 진행할까요? [이어 하기]")
//   · nearDuplicate: 같은 내용의 되풀이인지(주인 Mac 이 알아보고 스스로 멈춤). 서버는 본문을 읽지 못해 앱이 봐요.
// 서버가 정하는 값(meta.botHop·aiMentionStates·botHeld)만 읽어요. 앱이 hop 을 셈하지 않아요.

export const BOT_HOP_MAX = 3; // 서버 server.js BOT_HOP_MAX 와 같음(화면 안내에만 씀)
const LIVE = new Set(['pending', 'working', 'review', 'waiting']);

/** 봇 글이 부른 호출 가운데 아직 끝나지 않은 것이 있는 글인지 */
// [이어 하기]로 이은 글은 hop 을 0으로 다시 세지만(botContinued) 여전히 봇끼리 부르기예요.
export const liveBotCall = (m) => !!m && !m.deleted && (Number(m.meta?.botHop) > 0 || Number(m.meta?.botContinued) > 0)
  && Object.values(m.meta?.aiMentionStates || {}).some((s) => LIVE.has(s));

/** 걸어 둔(상한을 넘은) 봇 호출 글인지 */
export const heldBotCall = (m) => !!m && !m.deleted && m.meta?.botHeld === true;

/** 대화의 글(본문·스레드)에서 지금 봇끼리 주고받는 중인지: 끝나지 않은 봇 호출이나 걸어 둔 호출이 있으면 true */
export function chainActive(messages) {
  return (messages || []).some((m) => liveBotCall(m) || heldBotCall(m));
}

/**
 * 지금 봇끼리 주고받는 줄기들(서버가 적은 meta.botChain.root, 새 것부터). 화면의 [멈추기]는 이 줄기 하나에 묶여요.
 * 줄기 번호가 없는 글(옛 서버)은 멈출 줄기를 몰라 넣지 않아요.
 */
export function activeChains(messages) {
  const roots = [];
  for (const m of [...(messages || [])].sort((a, b) => b.id - a.id)) {
    if (!liveBotCall(m) && !heldBotCall(m)) continue;
    const root = m.meta?.botChain?.root;
    if (Number.isSafeInteger(root) && root > 0 && !roots.includes(root)) roots.push(root);
  }
  return roots;
}

/** 걸어 둔 호출 글 목록(새 것부터) */
export const heldCalls = (messages) => (messages || []).filter(heldBotCall).sort((a, b) => b.id - a.id);

// 되풀이 견주기용 정리: 봇 호출 표기(@…)·꾸밈 글자·공백을 빼고 소문자로
const norm = (t) => String(t || '').replace(/@\S+/g, ' ').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
function bigrams(s) {
  const out = new Map();
  for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); out.set(g, (out.get(g) || 0) + 1); }
  return out;
}

/** 두 글이 얼마나 같은지(0~1, 글자 두 개씩 묶은 Dice 계수). 짧은 글은 그대로 견줘요. */
export function similarity(a, b) {
  const x = norm(a), y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.length < 4 || y.length < 4) return 0;
  const A = bigrams(x), B = bigrams(y);
  let both = 0;
  for (const [g, n] of A) both += Math.min(n, B.get(g) || 0);
  return (2 * both) / (x.length - 1 + y.length - 1);
}

export const REPEAT_AT = 0.9;
/** 새 글이 앞의 글 가운데 하나와 거의 같은지(되풀이) */
export const nearDuplicate = (text, earlier = [], at = REPEAT_AT) => (earlier || []).some((t) => similarity(text, t) >= at);
