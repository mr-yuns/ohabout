// 다른 기기가 먼저 답해 입력칸에 돌려놓은 쓰다 만 답(정함 197). 무엇을 적던 글인지 확실히 알 수 없어 메모리에만 두고, 사람이 그 칸을 고칠 때부터 디스크의 초안에 남겨요.
// 그때까지 디스크에는 원래 적던 글만 있고, 화면을 옮겨 다녀도 여기 있는 글을 앞에 붙여 보여요. 앱을 끄면 없어져요.

/** 글에서 답 하나가 줄 단위로 그대로 있는 자리(없으면 -1) */
function placeOf(said, text) {
  for (let at = text.indexOf(said); at >= 0; at = text.indexOf(said, at + 1)) {
    const end = at + said.length;
    if ((!at || text[at - 1] === '\n') && (end === text.length || text[end] === '\n')) return at;
  }
  return -1;
}
/** 글(text)에서 답들(list)을 하나씩 뺀 것. 글에 없는 답은 건너뛰어요. 짧은 답이 긴 답의 한 줄일 수 있어 긴 것부터 */
export function withoutSaid(list, text) {
  return [...list].sort((a, b) => b.length - a.length).reduce((left, said) => {
    const at = placeOf(said, left);
    if (at < 0) return left;
    const before = left.slice(0, at), after = left.slice(at + said.length);
    return after ? before + after.replace(/^\n{1,2}/, '') : before.replace(/\n{1,2}$/, '');
  }, text);
}

export function createReturned() {
  const kept = new Map(); // 초안 키 → 돌려놓은 답들(나중 것이 앞)
  const put = (key, list) => { if (list.length) kept.set(key, [...list, ...(kept.get(key) || [])]); };
  return {
    has: (key) => kept.has(key),
    /** 돌려놓은 답을 적어 둠. 먼저 돌려놓은 것이 있으면 그 앞에. 하나씩 따로 두어 그중 하나만 입력칸에 있어도 뺄 수 있어요 */
    add: (key, said) => put(key, [said]),
    /** 입력칸의 글에 들어 있는 돌려놓은 답들. 보낼 때 받아 두고, 보내지 못하면 restore 로 되살려요 */
    within: (key, text) => (kept.get(key) || []).filter((said) => placeOf(said, text) >= 0),
    restore: put,
    /** 사람이 고쳤거나 비움: 이제 보통 초안이에요 → 돌려놓았던 글 */
    drop(key) { const list = kept.get(key) || []; kept.delete(key); return list.join('\n\n'); },
    /** 디스크의 글(rest)과 합쳐 입력칸에 보일 글. 셸 명령에는 섞지 않아요 */
    shown(key, rest) {
      if (!kept.has(key) || rest.startsWith('!')) return rest;
      return [...kept.get(key), ...(rest.trim() ? [rest] : [])].join('\n\n');
    },
    /** 입력칸의 글에서 돌려놓은 답을 뺀 것: 디스크에 남겨도 되는 글. 들어 있지 않으면(지난 요청을 불러옴) 글 그대로 */
    rest: (key, text) => withoutSaid(kept.get(key) || [], text),
    move(from, to) { const list = kept.get(from) || []; kept.delete(from); put(to, list); },
    /** 다른 창이 그 초안에 글을 적음(storage 알림): 거기서 고친 답이 이미 초안에 있으니, 이 창이 그 앞에 또 놓지 않아요. 이 창이 스스로 낸 알림(초안 옮기기)은 아니에요 */
    heard(e) { if (e.isTrusted && e.newValue) kept.delete(e.key); },
    clear: () => kept.clear(),
  };
}
