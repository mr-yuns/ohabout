// Mac 에서 시작한 일(에이전트 작업·채널 작업·문장 다듬기·붙인 그림과 파일)이 보내기 동의의 철회를 따르게 해요. 묻기(askNotice.mjs)와 같은 방식이에요:
// 계정 기록의 거둔 것(서버 aiConsent.mjs 의 revoked)이면 보내지 않아요. 다시 허용하면 그 기록이 사라져요.
// 기록이 바뀌면 서버가 알려요(consents.changed). 연결된 동안은 마지막으로 읽은 것을 바로 쓰고, 막 연결됐거나 바뀌어 아직 읽지 못했을 때만 기다려요.
// 새로 읽을 때마다 알려(changed), 거둔 것에 걸리는 도는 일을 멈춰요(orchestrator.withdraw). 알리지 않는 옛 서버면 보낼 때마다 읽어요.
// 계정 기록이 없는 것만으로는 철회로 보지 않아요: 이 Mac 에서만 일한 사람은 기록이 원래 없어요(옛 서버도 여기에 듦).
// 확인하지 못하면(끊김·늦음) 이 Mac 이 마지막으로 안 상태(계정별 설정 aiOff)를 따라요. 바뀌었다는 알림이 이어져 끝내 읽지 못했을 때만 보내지 않아요.
import { botOff, hasGrant } from '../core/aiGrant.mjs';
import { CHAT_PLATFORM_IDS } from './agentPlatforms.mjs';

const WAIT_MS = 2500; // 한 번 보낼 때 이 확인을 기다리는 시간(여러 자리에서 기다린 것을 모두 합쳐)
const NEWS_MS = 10e3; // 바뀌었다는 알림이 이어져 처음부터 다시 기다릴 때, 한 번 보낼 때 모두 합쳐 기다리는 시간
const SEND_MS = 10e3; // 화면에서 누르지 않은 보내기(한도 뒤 이어 가기 등): 마지막으로 기다린 지 이만큼 지났으면 다른 보내기로 봐요
const RETRY_MS = 3000; // 알림을 받고 읽지 못했을 때 다시 읽기까지(1분까지 늘려요)
const FRESH_MS = 2000; // 옛 서버: 한 번 보낼 때 여러 자리(누른 때·줄에서 차례가 온 때·보내기 직전)가 같은 답을 함께 써요
const SCOPES = new Set(['private', 'images', 'files', 'rewrite', 'workspace', 'service', 'bot']);
const BOTS = ['bot', 'service'];

/**
 * 서버의 거둔 기록 → 이 앱이 견주는 꼴. 다시 허용한 것은 빼요.
 * everywhere: 봇 홈에서 거뒀거나 모두 철회한 봇. 지금 허용한 채널(except)이 아니면 모두 거둔 것이에요(core/aiGrant.mjs botOff). 끊긴 동안에도 지키게 채널을 함께 적어요
 */
const offRows = (grants, revoked, everywhere) => (Array.isArray(revoked) ? revoked : []).filter((r) => typeof r?.scope === 'string' && typeof r.provider === 'string')
  .map(({ provider, scope, version, ...at }) => ({ provider, scope, version, ...(at.spaceId === undefined ? { roomId: at.roomId ?? null } : { spaceId: at.spaceId, roomIds: at.roomIds }) }))
  .filter((r) => r.spaceId !== undefined || !hasGrant(grants, r))
  .concat((Array.isArray(everywhere) ? everywhere : []).filter((r) => BOTS.includes(r?.scope) && typeof r.provider === 'string').map(({ provider, scope, version }) => ({
    provider, scope, version, everywhere: true,
    except: [...new Set(grants.filter((g) => g?.version === 1 && g.scope === scope && g.provider === provider).flatMap((g) => g.roomIds || [g.roomId]))].filter((id) => Number.isSafeInteger(id)),
  })));

/**
 * [모두 철회]를 누르면 서버가 알려 줄 것(server/src/aiConsent.mjs 의 clear 와 같게, test/consentStops.test.mjs 가 진짜 서버와 견줘요): 허용은 하나도 없고,
 * 거둔 것은 전에 거둔 것 + 지금 있는 허용 + 모든 채널의 작업 공간 + 모든 곳의 봇이에요. 허용한 적이 없는 홈의 작업(private)은 들어가지 않아요. rooms: 볼 채널 번호들
 * everywhere 를 주지 않는 옛 서버는 봇을 모든 곳에서 거둔 것도, 채널 봇(bot)을 거둔 것도 적지 않아요
 */
export function clearedConsents({ grants = [], revoked = [], everywhere }, rooms = []) {
  const bots = Array.isArray(everywhere);
  const mine = grants.filter((g) => SCOPES.has(g?.scope) && (bots || g.scope !== 'bot'));
  const one = (provider, scope, roomId) => ({ provider, scope, version: 1, roomId });
  return { grants: [], off: offRows([], [...revoked, ...mine.flatMap((g) => (g.roomIds || [g.roomId]).map((roomId) => one(g.provider, g.scope, roomId))),
    ...mine.filter((g) => g.scope === 'service').map((g) => one(g.provider, 'service', null)),
    ...rooms.flatMap((roomId) => CHAT_PLATFORM_IDS.map((provider) => one(provider, 'workspace', roomId)))],
  bots ? CHAT_PLATFORM_IDS.flatMap((provider) => BOTS.map((scope) => ({ provider, scope, version: 1 }))) : []) };
}

/** 이 일이 보내는 것의 동의 목록. roomId: 채널 작업(없으면 에이전트 작업) · rewrite: 문장 다듬기 · images·files: 붙인 것 */
export function workGrants(provider, { roomId = null, rewrite = false, images = false, files = false } = {}) {
  const one = (scope, id = null) => ({ provider, scope, roomId: id, version: 1 });
  return [rewrite ? one('rewrite') : roomId === null ? one('private') : one('workspace', roomId), ...(images ? [one('images')] : []), ...(files ? [one('files')] : [])];
}

/**
 * @param {object} o
 * @param {{ scopedPrefs:()=>object, setScopedPrefs:(p:object)=>any }} o.store
 * @param {() => Promise<{ grants?: object[], revoked?: object[], everywhere?: object[], tells?: boolean }>} o.consents 내 계정의 보내기 동의(tells: 바뀌면 알려 주는 서버)
 * @param {() => any} o.who 지금 로그인(askNotice.mjs accountMark, 기다리는 사이 바뀌면 반영하지 않음)
 * @param {() => boolean} o.online 끊겨 있으면 기다리지 않아요
 * @param {(now: { grants: object[], off: object[] }) => void} [o.changed] 알려 주는 서버에서 새로 읽음(off: 거둔 것)
 */
export function createSendConsent({ store, consents, who, online, changed = () => {}, waitMs = WAIT_MS, newsMs = NEWS_MS, freshMs = FRESH_MS, retryMs = RETRY_MS, now = Date.now }) {
  let last = null; // 이 연결에서 마지막으로 읽은 것 { user, at, tells }. 새로 연결되거나 바뀌었다고 하면 비워요
  let reading = null;
  let retry = null;
  const spent = new Map(); // 보내기(채널·대화)마다 이미 기다린 시간과 마지막으로 기다린 때 { ms, at, all: 알림이 와서 다시 기다린 것까지 모두 }
  let news = 0; // 바뀌었다는 알림·새 연결의 수
  const known = () => { const rows = store.scopedPrefs().aiOff; return Array.isArray(rows) ? rows : []; };
  const ready = (user) => last?.user === user && (last.tells || now() - last.at < freshMs);

  function read(user) {
    const mine = reading = { user };
    mine.done = (async () => {
      const { grants, revoked, everywhere, tells } = (await consents()) || {};
      if (who() !== user || reading !== mine || !Array.isArray(grants)) return; // 더 나중에 읽기 시작한 것이 있으면 그 답을 써요
      const off = offRows(grants, revoked, everywhere);
      const mineOff = off.filter((r) => SCOPES.has(r.scope) && r.version === 1);
      if (JSON.stringify(mineOff) !== JSON.stringify(known())) store.setScopedPrefs({ aiOff: mineOff });
      last = { user, at: now(), tells: tells === true };
      if (last.tells) changed({ grants, off });
    })().catch(() => {}).finally(() => { if (reading === mine) reading = null; });
    return mine.done;
  }
  /** → 바뀌었다는 알림이 이어져 newsMs 를 다 기다리고도 새 답을 읽지 못했으면 true(거뒀는지 모름) */
  async function sync(force, key) {
    const user = who();
    if (!online() || (!force && ready(user))) return false;
    const from = now();
    const told = news;
    if (reading?.user !== user) void read(user);
    for (const [k, w] of spent) if (from - w.at >= SEND_MS) spent.delete(k);
    const was = spent.get(key) || { ms: 0, all: 0 };
    const left = Math.min(waitMs - was.ms, newsMs - was.all);
    if (left <= 0) return was.all >= newsMs && !ready(user);
    const settled = async () => { while (reading?.user === user) await reading.done; };
    let timer;
    const late = await Promise.race([settled(), new Promise((r) => { timer = setTimeout(r, left, true); })]);
    clearTimeout(timer);
    const all = was.all + (late ? left : now() - from);
    const again = late && told !== news; // 기다리는 사이 또 바뀜: 옛 상태로 보내지 않게 새 답을 처음부터 기다려요
    spent.set(key, { ms: again ? 0 : late ? waitMs : was.ms + now() - from, at: now(), all });
    return again ? sync(force, key) : late && all >= newsMs;
  }
  function refresh(wait) {
    clearTimeout(retry);
    last = null;
    const user = who();
    if (!online()) return;
    void read(user).then(() => {
      if (ready(user) || reading || who() !== user || !online()) return;
      clearTimeout(retry);
      retry = setTimeout(() => { if (who() === user && !ready(user)) refresh(Math.min(wait * 2, 60e3)); }, wait);
      retry.unref?.();
    });
  }

  return {
    /** 모두 거두면 changed 가 받을 것(미리 세기). 지금 기록을 새로 읽고, 읽지 못하면 던져요. 바뀐 것을 알리지 않는 옛 서버면 도는 일은 멈추지 않으니 거둔 것이 없어요. rooms() → 볼 채널 번호들 */
    async afterClear(rooms) {
      const { grants, revoked, everywhere, tells } = (await consents()) || {};
      if (!Array.isArray(grants)) throw new Error('no consents');
      return tells === true ? clearedConsents({ grants, revoked: Array.isArray(revoked) ? revoked : [], everywhere }, rooms()) : { grants, off: [] };
    },
    /**
     * 이 동의들 가운데 거둔 것(없으면 빈 목록). 거둔 것으로 보이면 방금 다시 허용했을 수 있어 한 번 더 읽어요.
     * 바뀌었다는 알림이 이어져 거뒀는지 끝내 모르면 보내지 않게 모두 돌려줘요.
     * where: 보내는 채널·대화(기다린 시간을 그 보내기끼리만 합쳐 세요).
     * called: 다른 사람도 채널에서 부르는 봇의 일(모든 곳에서 거둔 것도 봐요, core/aiGrant.mjs botOff).
     * pressed: 화면에서 방금 보내기를 누름(기다리는 시간을 처음부터 세요). 뒤이은 줄의 차례·보내기 직전의 확인은 남은 시간만 기다려요.
     */
    async withdrawn(grants, { where = '', called = false, pressed = false } = {}) {
      const key = `${grants[0]?.scope}:${where}`;
      if (pressed) spent.delete(key);
      const off = () => grants.filter((g) => (called ? botOff : hasGrant)(known(), g));
      let unknown = await sync(false, key);
      if (off().length) unknown = await sync(true, key);
      const out = off();
      return unknown && !out.length ? grants : out;
    },
    /** 새로 연결됐거나 서버가 바뀌었다고 알림: 다시 읽어요. 읽지 못하면 연결된 동안 다시 해 봐요. */
    refresh() {
      news += 1;
      for (const w of spent.values()) w.ms = 0;
      refresh(retryMs);
    },
  };
}
