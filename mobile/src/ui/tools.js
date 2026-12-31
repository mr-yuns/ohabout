// 폰의 도구: 자료는 내 Mac 이 가지고 있어요. Mac 화면과 같은 저장소(@app/lib/tools.js createTools)에 부르는 곳만 원격(tools.*)으로 바꿔 줘요.
import { createTools } from '@app/lib/tools.js';

const LOGO_BATCH = 8; // 한 번에 묻는 로고 수(원격 한 번에 담을 수 있는 크기)
const STAY = new Set(['offline', 'timeout', 'busy', 'rate_limited']); // 일은 Mac 에서 이어지고 있어 조금 쉬었다 다시 물어요
const RETRIES = 6;
const stores = new Map(); // `${로그인 차례}:${Mac}` → 저장소
const quiet = createTools({ catalog: async () => ({ markets: [], items: [] }), logos: async () => ({}), mine: async () => null }); // 이어진 Mac 이 없는 동안

export const toolsApi = (remote, sid) => {
  const ask = (op, args = {}) => remote.request(`tools.${op}`, args, sid);
  /** 오래 걸리는 일: Mac 이 번호(job)로 먼저 답하면 끝날 때까지 이어서 물어요 */
  const long = async (op, args) => {
    let r = await ask(op, args);
    for (let miss = 0; r?.job;) {
      try { r = await ask(op, { job: r.job }); miss = 0; } catch (e) {
        if (!STAY.has(e?.code) || miss >= RETRIES) throw e;
        miss += 1;
        await new Promise((ok) => { setTimeout(ok, 500 * 2 ** miss); });
      }
    }
    return r;
  };
  return {
    logoBatch: LOGO_BATCH,
    // 목록이 한 번에 다 오지 않으면(cursor) 이어서 받아 붙여요. 받는 사이 목록이 바뀌었으면(at) 처음부터 한 번 더
    async catalog({ force = false } = {}) {
      for (let again = 0; ; again += 1) {
        const first = await ask('catalog', { force: force && !again });
        const items = [...first.items];
        let cursor = first.cursor || '', same = true;
        while (cursor && same) {
          const next = await ask('catalog', { cursor });
          same = next.at === first.at;
          if (same) { items.push(...next.items); cursor = next.cursor || ''; }
        }
        if (same || again) return { ...first, items, cursor: '' };
      }
    },
    search: ({ market, q, cursor }) => ask('search', { market, q, cursor }),
    logos: (keys) => ask('logos', { keys }),
    detail: (key) => ask('detail', { key }),
    mine: () => ask('mine'),
    add: ({ key, market }) => long('add', { key, market }),
    setOn: (id, on) => ask('setOn', { id, on }),
    remove: (id) => ask('remove', { id }),
    update: (id) => long('update', { id }),
    retry: (id) => ask('retry', { id }),
    setFields: (id, values) => ask('setFields', { id, values }),
    login: (id) => ask('login', { id }),
    logout: (id) => ask('logout', { id }),
    found: () => ask('found'),
    foundHide: (ids) => ask('foundHide', { ids }),
    importTools: (ids) => long('import', { ids }),
    // 'tools' 소식: 도구가 바뀜({ mine } 이 있으면 그대로, 없으면 다시 물어요)
    onChanged: (fn) => remote.on('tools', (d) => { if (d?.mac && d.mac !== sid) return; if (d?.mine) fn(d.mine); else ask('mine').then(fn, () => {}); }),
  };
};

/** 그 Mac 의 저장소. 같은 Mac 이면 다시 들어와도 받아 둔 것을 그대로 보여요 */
export function toolsOf(room, sid = room?.remote?.mac?.sid || '') {
  if (!sid) return [...stores].findLast(([k]) => k.startsWith(`${room?.epoch ?? 0}:`))?.[1] || quiet;
  const key = `${room.epoch ?? 0}:${sid}`;
  if (!stores.has(key)) stores.set(key, createTools(toolsApi(room.remote, sid)));
  return stores.get(key);
}
/** 로그아웃: 앞 계정의 것을 남기지 않아요 */
export const forgetTools = () => stores.clear();
