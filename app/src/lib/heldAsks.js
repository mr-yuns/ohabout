// 모델·승인 방식이 저장되기를 기다리는 동안 보낸 내 요청(저장이 느린 에이전트는 1분까지 걸려요).
// 누른 요청은 대화 끝에 내 글로 바로 보이고, 글은 정말 보낸 뒤에야 그 대화의 초안에서 지워요: 그사이 앱을 꺼도 다시 켜면 입력칸에 있어요.
// 저장이 안 되면 부르는 쪽(AiChat.jsx)이 글을 입력칸에 되돌려요.
import { restoreUnsent } from './unsent.js';

/** @param {{ store: (key: string, text: string) => void }} o store: 초안을 디스크에 적기 */
export function createHeldAsks({ store }) {
  let list = []; // [{ id, key: 초안 키, type: 'me', text, own: 디스크에 남겨도 되는 글, said: 그 글에 든 돌려놓은 답들, staged: 붙인 파일, quotes, keep }] 화면이 구독하므로 바꿀 때마다 새 배열
  const typed = new Map(); // 초안 키 → 기다리는 동안 입력칸에 새로 쓴 글
  const subs = new Set();
  let seq = 0;
  let login = 0; // 비운 횟수(로그아웃·계정 바꾸기)
  let wiped = 0; // 그중 디스크의 초안까지 지운 횟수(로그아웃)
  const kept = (key) => list.filter((x) => x.key === key && x.keep);
  const save = (key) => store(key, kept(key).reduceRight((text, x) => restoreUnsent(x.own, text), typed.get(key) || ''));
  function change(next, keys) {
    list = next;
    for (const key of keys) {
      save(key);
      if (!kept(key).length) typed.delete(key);
    }
    for (const fn of [...subs]) fn();
  }
  return {
    subscribe: (fn) => { subs.add(fn); return () => { subs.delete(fn); }; },
    all: () => list,
    /** 지금부터 이 요청을 보내도 되는지 보는 함수: 그사이 로그아웃하거나 계정을 바꿨거나(모두 비움) 요청을 거뒀으면 false. ask 가 없으면 로그인만 봅니다. */
    watch(ask = null) {
      const mine = login;
      return () => mine === login && (!ask || list.some((x) => x.id === ask.id));
    },
    /** 지금부터 그 초안 자리에 글을 돌려놓아도 되는지 보는 함수: 그사이 로그아웃해 초안을 지웠으면 false(계정만 바꿨으면 초안은 그 계정의 자리에 남아 있어 true) */
    watchDrafts() {
      const mine = wiped;
      return () => mine === wiped;
    },
    has: (key) => list.some((x) => x.key === key),
    /** 기다리는 요청을 더함. draft: 지금 입력칸의 글(보낸 뒤라 보통 ''), keep: 초안에 남길지(이미 기록에 있는 말을 다시 보내는 것은 아님), quiet: 초안에만 남기고 대화에는 보이지 않음.
     *  own·said: 다른 기기가 먼저 답해 돌려놓은 답(said)이 든 글이면 그것을 뺀 글(own)만 디스크의 초안에 남겨요(정함 197, returnedText.js) */
    add(key, { text, own = text, said = [], files = [], quotes = [] }, { draft = '', keep = true, quiet = false } = {}) {
      const ask = { id: `held-${seq += 1}`, key, type: 'me', text, own, said, staged: files, quotes, keep, quiet };
      if (keep && !typed.has(key)) typed.set(key, draft);
      change([...list, ask], keep ? [key] : []);
      return ask;
    },
    /** 보냈거나 그만둠: 대화 끝에서 빼고 초안에서도 지움. 뺀 요청(지금의 초안 키와 함께)을 돌려주고, 로그아웃해 이미 없으면 null */
    done(ask) {
      const cur = list.find((x) => x.id === ask?.id);
      if (cur) change(list.filter((x) => x !== cur), cur.keep ? [cur.key] : []);
      return cur || null;
    },
    /** 입력칸에 새로 쓴 글을 적음. 기다리는 요청이 없는 자리면 false(부르는 쪽이 그대로 적음) */
    write(key, text) {
      if (!kept(key).length) return false;
      typed.set(key, text);
      save(key);
      return true;
    },
    /** 입력칸에 보일 글: 기다리는 요청은 빼고 새로 쓴 것만. 기다리는 요청이 없으면 null(디스크의 초안을 그대로) */
    read: (key) => (kept(key).length ? typed.get(key) || '' : null),
    /** 기다림이 끝나 이제 메인에 넘김: 여기서부터는 거둘 수 없음 */
    go(ask) { list = list.map((x) => (x.id === ask?.id ? { ...x, going: true } : x)); },
    /**
     * 아직 넘기지 않은 요청을 모두 거둬 그 자리의 쓰던 글로 돌림(새 작업에서 플랫폼·폴더를 바꿈: 고른 곳이 달라졌으니 보내지 않음). 거둔 요청을 돌려줌.
     * 요청의 글은 새로 쓴 글 앞에 둬요(이미 디스크의 초안에 그 순서로 있음). 돌려놓은 답(said)은 디스크에 쓰지 않게 부르는 쪽이 되살려요.
     */
    release(key) {
      const back = list.filter((x) => x.key === key && x.keep && !x.quiet && !x.going);
      if (!back.length) return back;
      typed.set(key, back.reduceRight((text, x) => restoreUnsent(x.own, text), typed.get(key) || ''));
      change(list.filter((x) => !back.includes(x)), [key]);
      return back;
    },
    /** keep: 디스크의 초안은 남김(로그인 만료·계정 바꾸기) */
    clear({ keep = false } = {}) { login += 1; if (!keep) wiped += 1; list = []; typed.clear(); for (const fn of [...subs]) fn(); },
  };
}
