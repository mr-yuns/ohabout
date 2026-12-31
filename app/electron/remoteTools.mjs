// 폰의 도구 화면이 이 Mac 에 부탁하는 일(remoteAi.mjs 의 tools.*, docs/remote-ai.md 4절). Mac 화면과 같은 창구(tools/ipc.mjs)를 쓰고, 폰에 보일 것만 골라 줄여요.
//   · 보기: 목록(catalog)·찾기(search)·로고(logos)·상세(detail)·내 도구(mine)
//   · 이 Mac 의 다른 앱에서 찾은 것: 보기(found)·가져오기(import)·그만 보기(foundHide)
//   · 하기: 추가(add)·켜고 끄기(setOn)·삭제(remove)·업데이트(update)·다시 연결(retry)·값 넣기(setFields)·로그인(login)·로그아웃(logout)
// 로그인은 이 Mac 의 브라우저에서 열려요. 폰은 기다리지 않고 바로 답을 받고, 끝나면 바뀜 이벤트(tools)로 상태가 와요.
// 폴더 고르기·명령이나 주소로 추가·마켓 추가·다른 앱에서도 사용은 폰에서 하지 않아요.
// 파일 경로·비밀값·명령의 인자는 싣지 않아요. 추가는 마켓에 있는 이름(key)이나 찾은 것의 번호(id)로만 받아요.
// Electron 을 쓰지 않아요(시험: test/toolsRemote.test.mjs).
import { randomUUID } from 'node:crypto';
import { REMOTE_PAGE_BYTES } from '../core/remote.mjs';

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const bytes = (v) => Buffer.byteLength(JSON.stringify(v));
const strs = (v, n, max) => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string').slice(0, n).map((x) => x.slice(0, max));
const ROOM = REMOTE_PAGE_BYTES - 4096;
const LOGO_MAX = 40 * 1024; // 로고 하나(data 주소). 더 크면 줄이고, 줄일 수 없으면 비워요
const LONG_MS = 20e3; // 폰은 답을 30초까지만 기다려요. 이만큼 걸리면 번호(job)로 먼저 답해요
const KEEP_JOB_MS = 5 * 60e3; // 끝난 답을 두는 동안(폰의 연결이 잠깐 끊겼을 때)
const HOME = /(?:\/Users\/|\/home\/|\/private\/|\/var\/|~\/)\S*/g; // 글에 섞인 이 Mac 의 경로

const item = (i, desc = 160) => ({ key: str(i.key, 300), name: str(i.name, 200), title: str(i.title, 120), desc: str(i.desc, desc), kind: str(i.kind, 20), category: str(i.category, 20), markets: strs(i.markets, 12, 60), hasLogo: !!i.hasLogo, addedId: str(i.addedId, 120) });
const market = (m) => ({ id: str(m.id, 60), kind: str(m.kind, 20), name: str(m.name, 120), url: '', count: Number(m.count) || 0, error: str(m.error, 300).replace(HOME, '…'), own: !!m.own });
const need = (n) => ({ key: str(n.key, 200), label: str(n.label, 200), secret: !!n.secret, hint: str(n.hint, 500), value: n.secret || /^[~/]/.test(String(n.value || '')) ? '' : str(n.value, 1000), required: !!n.required, filled: !!n.filled });
/** 내 도구 한 줄. 옛 화면이 모르는 칸은 넣지 않고, 경로일 수 있는 값은 비워요 */
export const slimMine = (x) => ({
  id: str(x.id, 120), key: str(x.key, 300), kind: str(x.kind, 20), title: str(x.title, 120), desc: str(x.desc, 300), hasLogo: !!x.hasLogo, on: !!x.on, state: str(x.state, 20), error: str(x.error, 400).replace(HOME, '…'),
  update: str(x.update, 60), version: str(x.version, 60), skills: x.skills || 0, commands: x.commands || 0, mcps: x.mcps || 0, tools: x.tools || 0, origin: str(x.origin, 120), account: !!x.account, needs: (x.needs || []).slice(0, 40).map(need),
});
/** 한 번에 실을 수 있게: 넘치면 설명을 줄여요 */
export function slimTools(tools) {
  const list = (tools || []).map(slimMine);
  for (const max of [300, 80, 0]) { const out = list.map((x) => ({ ...x, desc: x.desc.slice(0, max) })); if (bytes(out) <= ROOM) return out; }
  return list.map((x) => ({ ...x, desc: '', needs: x.needs.map((n) => ({ ...n, hint: '' })) }));
}
const mineView = (m) => ({ tools: slimTools(m?.tools), share: [] });

/**
 * @param {{ tools: import('./tools/ipc.mjs').Tools, smallLogo?: (dataUrl: string) => string, bad: () => Error, warn?: Function }} d
 *   smallLogo: 큰 로고를 폰에 쓰는 크기로 줄여요
 */
export function createRemoteTools({ tools, smallLogo = (x) => x, bad, warn = () => {}, longMs = LONG_MS }) {
  const jobs = new Map(); // 번호 → { op, work }
  /** 받는 데 오래 걸릴 수 있는 일(큰 저장소, 여러 개): 제때 끝나지 않으면 { job } 으로 답하고, 폰이 그 번호로 끝날 때까지 이어서 물어요 */
  const long = (op, start) => async (a) => {
    const id = a.job === undefined ? randomUUID() : a.job;
    if (a.job !== undefined && jobs.get(id)?.op !== op) throw bad();
    const work = jobs.get(id)?.work || start(a);
    let timer;
    const done = await Promise.race([work.then((r) => ({ r })), new Promise((ok) => { timer = setTimeout(ok, longMs); })]).finally(() => clearTimeout(timer));
    if (done) return done.r;
    if (!jobs.has(id)) {
      jobs.set(id, { op, work });
      work.catch((e) => warn(op, e)).finally(() => { setTimeout(() => jobs.delete(id), KEEP_JOB_MS).unref?.(); });
    }
    return { job: id };
  };
  const need1 = (v, max) => { if (typeof v !== 'string' || !v || v.length > max) throw bad(); return v; };
  const small = new Map(); // 줄인 로고(이 실행 동안만)
  const fit = (url) => {
    if (!url || url.length <= LOGO_MAX) return url || '';
    if (small.has(url)) return small.get(url);
    let out = '';
    try { out = smallLogo(url) || ''; } catch { /* 그릴 수 없는 그림 */ }
    if (out.length > LOGO_MAX) out = '';
    if (small.size > 300) small.clear();
    small.set(url, out);
    return out;
  };
  const ops = {
    /** 목록 한 쪽. cursor: 앞 쪽의 답에 있던 것(같은 목록일 때만 이어지고, 그사이 바뀌었으면 처음부터 다시 받으라고 at 이 달라져요) */
    async catalog({ force, cursor }) {
      const from = cursor === undefined || cursor === null || cursor === '' ? 0 : Number(cursor);
      if (!Number.isSafeInteger(from) || from < 0) throw bad();
      const c = await tools.catalog({ force: force === true && !from, whole: true });
      const head = { at: c.at, markets: c.markets.filter((m) => m.kind !== 'company' || m.url).map(market), items: [], cursor: '' };
      let room = ROOM - bytes(head);
      const all = c.items || [];
      let i = from;
      for (; i < all.length; i++) {
        const row = item(all[i], 120);
        const size = bytes(row) + 1;
        if (size > room && head.items.length) break;
        room -= size;
        head.items.push(row);
      }
      if (i < all.length) head.cursor = String(i);
      return head;
    },
    async search({ market: m, q, cursor }) {
      const r = await tools.search({ market: str(m, 60), q: str(q, 100), cursor: str(cursor, 500) });
      return { items: (r?.items || []).slice(0, 200).map((i) => item(i)), cursor: str(r?.cursor, 500) };
    },
    /** 답에 없는 key 는 자리가 모자라 빠진 것이라 폰이 이어서 물어요. 로고가 없으면 '' */
    async logos({ keys }) {
      const want = [...new Set(strs(keys, 40, 300))];
      const got = await tools.logos(want);
      const out = {};
      let room = ROOM;
      for (const k of want) {
        const url = fit(got[k]);
        const size = Buffer.byteLength(k) + url.length + 16;
        if (size > room && Object.keys(out).length) break;
        room -= size;
        out[k] = url;
      }
      return out;
    },
    async detail({ key }) {
      const d = await tools.detail(need1(key, 300));
      return {
        ...item(d, 1000), long: str(d.long, 8000).replace(HOME, '…'), version: str(d.version, 60), license: str(d.license, 80), website: /^https:/.test(d.website || '') ? str(d.website, 500) : '', author: str(d.author, 120), prompts: strs(d.prompts, 10, 300),
        parts: (d.parts || []).slice(0, 200).map((p) => ({ kind: str(p.kind, 20), name: str(p.name, 200), desc: str(p.desc, 300), host: str(p.host, 200), command: str(String(p.command || '').trim().split(/\s+/)[0].split('/').pop(), 60) })), // 명령은 이름만(인자·경로는 빼요)
        needs: (d.needs || []).slice(0, 40).map(need),
      };
    },
    mine: async () => mineView(await tools.mine()),
    add: long('add', async ({ key, market: m }) => {
      const r = await tools.add({ key: need1(key, 300), market: str(m, 60), wait: 6000 }); // 연결 확인이 남으면 '확인 중'으로 답하고 이벤트로 알려요
      return { tool: slimMine(r.tool), next: str(r.next, 20) };
    }),
    async found() {
      const rows = (await tools.found()).slice(0, 300).map((x) => ({ id: str(x.id, 20), key: str(x.key, 300), kind: str(x.kind, 20), title: str(x.title, 120), desc: '', hasLogo: !!x.hasLogo, from: strs(x.from, 20, 40), ...(x.hidden ? { hidden: true } : {}) }));
      return rows;
    },
    foundHide: async ({ ids }) => tools.foundHide(strs(ids, 300, 20)),
    import: long('import', async ({ ids }) => {
      const list = strs(ids, 300, 20);
      if (!list.length) throw bad();
      const r = await tools.importFound(list, { wait: 6000 });
      return { ...mineView(r), notice: str(r.notice, 500) };
    }),
    setOn: async ({ id, on }) => { if (typeof on !== 'boolean') throw bad(); return mineView(await tools.setOn(need1(id, 120), on)); },
    remove: async ({ id }) => mineView(await tools.remove(need1(id, 120))),
    update: long('update', async ({ id }) => mineView(await tools.update(need1(id, 120), { wait: 6000 }))),
    retry: async ({ id }) => mineView(await tools.retry(need1(id, 120), { wait: 10000 })),
    async setFields({ id, values }) {
      if (!values || typeof values !== 'object' || Array.isArray(values) || Object.values(values).some((v) => typeof v !== 'string')) throw bad();
      return mineView(await tools.setFields(need1(id, 120), values));
    },
    /** 이 Mac 의 브라우저에서 로그인을 열고 바로 답해요. 끝나거나 실패하면 그 도구의 상태가 바뀌어 이벤트로 가요 */
    async login({ id }) {
      const at = need1(id, 120);
      const now = await tools.mine();
      if (!now.tools.some((x) => x.id === at)) throw bad();
      tools.login(at).catch((e) => { warn('login', e); tools.loginFailed(at, e); });
      return mineView(now);
    },
    logout: async ({ id }) => mineView(await tools.logout(need1(id, 120))),
  };
  return { ops, mineView, has: (op) => Object.hasOwn(ops, op), run: (op, a) => ops[op](a && typeof a === 'object' ? a : {}) };
}
export const REMOTE_TOOL_OPS = ['catalog', 'search', 'logos', 'detail', 'mine', 'add', 'found', 'import', 'foundHide', 'setOn', 'remove', 'update', 'retry', 'setFields', 'login', 'logout'].map((x) => `tools.${x}`);
