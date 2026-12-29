// 서버에 두는 사용자 설정(즐겨찾는 사람·채널 그룹·테마 등, core/settings.mjs)을 이 Mac 과 맞춥니다. 서버가 기준이고 이 Mac 의 prefs 는 오프라인 때 쓰는 사본입니다.
// 바꾸면 올리고(못 올렸으면 스스로 다시), 다른 기기가 바꾸면 실시간(settings.changed)으로 받습니다. 합치는 규칙은 core/settingsSync.mjs(폰과 같음).
// 시험: test/settingsTwoMacs.test.mjs · settingsManyMacs.test.mjs(여러 Mac·별도 창을 흉내 냄)
//
// 기억하는 것(이것뿐이에요)
//   기기에 남김(localStorage, 이름 뒤에 서버:사람:설정). 앱이 꺼져도 남고 창들이 함께 봐요
//     sharedEdit   고침 쪽지. 고칠 때마다 새 번호로 하나씩 { seen: 고치기 직전에 그 창이 보이던 목록, v: 고친 값, at: 고른 때 }.
//                  어느 창이든 사본을 적기 전에 남기고, 맡은 창이 표시로 옮긴 뒤 지워요
//     sharedDirty  못 올린 설정의 표시. 맡은 창만 쓰고, 서버와 맞으면 지워요. 있는 동안은 사본이 아니라 이것이 내 값이에요
//                  { v: 지금 내 값, was: 서버와 마지막으로 맞춘 목록, base: 그때의 서버 updatedAt, at: 고른 때(앱이 스스로 올리는 것이면 0), sent: 보냈지만 결과를 모르는 것(rememberSent),
//                    tried: 보낸 적이 있음(답을 못 받았으면 먼저 읽고 합친 뒤 다시 올림), over: 합치니 한도를 넘어 이 Mac 에만 있음 }
//     sharedRefused 서버가 받지 않는다고 알린 설정(refusedValues)
//   이 창이 기억함(계정·서버가 바뀌면 새로 시작)
//     meta 설정마다 아는 서버 updatedAt · busy 올리는 중인 설정 · heard 올리는 중이라 미뤄 둔 알림 · clock 재 둔 서버 시계(core/settingsSync.mjs learnClock) · by 설정마다 마지막으로 고친 창
//     spare 기기가 가득 차 적지 못한 쪽지·표시. 맡지 않은 창의 쪽지는 저장소로 보이지 않으니 맡은 창에 바로 건네요(handOver) · warned 그것마저 올리지 못했다고 알린 설정(warn)
// was 는 맡은 창만 정해요: 첫 고침의 seen, 저장된 값, 합친 서버 목록. prefs:changed 로 돌아온 내 고침으로는 정하지 않아요(고친 것이 없는 것으로 보여 서버가 되돌렸음).
import { LIST_KEYS, SETTING_KEYS, cleanSetting } from '../../core/settings.mjs';
import { changedSince, editOf, heardClock, learnClock, planSync, putBody, readAgain, readClock, relearn, rememberSent, sameSetting, takeChange } from '../../core/settingsSync.mjs';
import { canRestore, createRetry, notStored, refusedValues, valueRefused } from '../../core/settingsWriter.mjs';
import { isChatPlatform } from '../../electron/agentPlatforms.mjs';

const EDIT = 'sharedEdit';
const HAND_MS = 500; // 다른 창이 건넨 것을 받을 수 있는 시간
const AHEAD_MS = 5e3; // 별도 창의 고침이 맡은 창의 앞 고침을 기다리는 시간
/** 다른 창이 고침 쪽지를 남겼다는 storage 사건인지 */
export const isEditNote = (name) => typeof name === 'string' && name.startsWith(`${EDIT}:`);

/**
 * @param {{ api: Function, room: { getPrefs: Function, setPrefs: Function }, server: () => string, user: () => any, prefs: () => object, show: (fn: (cur: object) => object) => void,
 *           lead: () => boolean, tell: (error: { message?: string, key?: string }) => void, onLoaded?: (settings: object, local: object) => void, storage?: Storage, wire?: BroadcastChannel }} o
 *   prefs: 이 창이 보이는 설정 · show: 화면에 반영 · lead: 서버와 맞추는 일을 맡은 창인지(lib/leadWindow.js) · tell: 서버가 받지 않거나 저장하지 못한 것을 이 창에 알림 · onLoaded: 서버 설정을 받음 · wire: 이 앱의 창끼리 말하는 길
 */
export function createSharedPrefs({ api, room, server, user, prefs, show, lead, tell, onLoaded = () => {}, storage = globalThis.localStorage, wire = null }) {
  const me = Math.random().toString(36).slice(2, 10); // 이 창
  let last = 0;
  let held = false; // 계정을 바꾸는 중(hold)
  /** 서버와 맞춰도 되는지. 기다린 뒤에는 늘 다시 봐요: 그 사이 주 창이 열려 맡았으면 내 기억은 옛것이에요 */
  const mayWork = () => !held && lead();
  // 기기에 적지 못한 것(가득 참)은 이 창에만 있어요. 맡은 창이면 그대로 올리고, 아니면 passOn 이 바로 올려요
  const spare = new Map();
  /** 올린 답도 한 박자 뒤에 봐요(아래 soon 과 같은 까닭): 멈췄다 깨어난 창이 mayWork 를 옛 답으로 넘지 않게. 읽는 쪽에는 쓰지 않아요: 읽은 것과 표시가 어긋나 고친 것이 사라졌어요(settingsManyMacs) */
  const late = async (reply) => { try { return await reply; } finally { await new Promise((r) => { setTimeout(r, 0); }); } };
  const box = {
    get: (name) => { if (spare.has(name)) return spare.get(name); try { return storage.getItem(name); } catch { return null; } },
    set: (name, text) => { try { storage.setItem(name, text); spare.delete(name); } catch { spare.set(name, text); } },
    delete: (name) => { spare.delete(name); try { storage.removeItem(name); } catch {} },
    names: () => { const out = [...spare.keys()]; try { for (let i = 0; i < storage.length; i += 1) out.push(storage.key(i)); } catch {} return out; },
  };
  const at = (kind, key) => `${kind}:${server()}:${user()}:${key}`;
  const parse = (text) => { try { const x = JSON.parse(text); return x && typeof x === 'object' ? x : {}; } catch { return {}; } };

  const refused = refusedValues({ get: (key) => box.get(at('sharedRefused', key)), set: (key, text) => box.set(at('sharedRefused', key), text), delete: (key) => box.delete(at('sharedRefused', key)) });
  let run = {};
  const start = (who) => { run = { who, meta: {}, busy: new Set(), heard: {}, clock: null, warned: new Set(), by: {} }; refused.restart(); return run; };
  /** 지금 계정의 기억. 답을 기다리는 사이 바뀌었으면(run !== here()) 그 답은 버려요 */
  const here = () => { const who = at('', ''); return run.who === who ? run : start(who); };

  /** 못 올린 설정의 표시(없으면 null). v 가 없으면 예전 앱이 남긴 것: 값은 사본에 있고, 올리다 만 것으로 봐요 */
  function markOf(key) {
    const text = box.get(at('sharedDirty', key));
    if (text == null) return null;
    const m = parse(text);
    return { ...('v' in m ? { v: m.v } : {}), ...(Array.isArray(m.was) ? { was: m.was } : {}), base: m.base || '', at: Number(m.at) || 0, sent: Array.isArray(m.sent) ? m.sent : [], tried: m.tried !== false, over: m.over === true };
  }
  const keep = (key, mark) => box.set(at('sharedDirty', key), JSON.stringify(mark));
  const settle = (key) => { box.delete(at('sharedDirty', key)); refused.drop(key); here().warned.delete(key); delete here().by[key]; };
  const FAILED = { key: 'nav.app.saveFailed' };
  /** 사람이 고친 것을 올리지도 기기에 적지도 못했으면(가득 참) 알려요: 앱을 끄면 사라져요. 스스로 이어 올리니 서버와 맞을 때까지 설정마다 한 번만. 앱이 스스로 올리려던 것(사본에 있어 사라지지 않음)과 서버가 받지 않는다고 이미 알린 것은 빼요 */
  function warn() {
    const { warned } = here();
    const lost = SETTING_KEYS.filter((key) => spare.has(at('sharedDirty', key)) && markOf(key).at && !warned.has(key) && !refused.told(key));
    lost.forEach((key) => warned.add(key));
    tellEditor(lost, FAILED);
  }
  /** 고친 창마다 한 번 알려요. 그 창이 닫혔거나 멈췄으면 이 창에 */
  function tellEditor(keys, { key, message }) {
    for (const to of new Set(keys.map((k) => here().by[k] || me))) if (to === me) tell({ key, message }); else void ask({ to, error: { key, message } }).then((ok) => { if (!ok) tell({ key, message }); });
  }

  /** 아직 표시로 옮기지 않은 고침 쪽지(고친 차례) */
  function editsOf(key) {
    const head = `${at(EDIT, key)}:`;
    return [...new Set(box.names().filter((name) => name?.startsWith(head)))].map((name) => { const [n, by] = name.slice(head.length).split('.'); return { name, n: Number(n), by }; }).sort((a, b) => a.n - b.n);
  }
  /** 쪽지를 표시로 옮기고 표시를 돌려줌. 고친 차이만 지금 값에 얹어요 */
  function gather(key) {
    let mark = markOf(key);
    const edits = editsOf(key);
    if (!edits.length) return mark;
    let odd = false; // 사본과 다를 수 있음: 다른 창이 고쳤거나, 화면이 옛것이었음
    for (const e of edits) {
      const { seen, v, at: picked } = parse(box.get(e.name));
      const next = mark ? editOf(key, seen, mark.v, v) : v;
      odd ||= e.by !== me || !sameSetting(next, v);
      mark = { ...(mark || { base: here().meta[key] || '', sent: [], tried: false, over: false, ...(LIST_KEYS.includes(key) ? { was: Array.isArray(seen) ? seen : [] } : {}) }), v: next, at: picked };
      here().by[key] = e.by;
    }
    keep(key, mark);
    for (const e of edits) box.delete(e.name);
    if (odd) apply({ [key]: mark.v });
    return mark;
  }

  /** 화면과 사본에 적음(서버로 되올리지 않음) */
  function apply(patch) {
    // 봇 기본 플랫폼(bot.platform, docs/features.md "봇")은 이 Mac 의 기본 플랫폼(defaultAi)과 같은 값이에요: 다른 기기에서 바꾸면 여기도 맞춰요.
    // 사용 안 함('none')도 따라요(예전: 폰에서 사용 안 함으로 바꿔도 Mac 설정에는 옛 플랫폼이 남았음, 2026-12-18).
    const platform = patch.bot?.platform;
    const local = isChatPlatform(platform) || platform === 'none' ? { ...patch, defaultAi: platform } : patch;
    show((cur) => ({ ...cur, ...local }));
    Promise.resolve(room.setPrefs(local)).catch(() => {});
  }

  /** 사람이 고침: 어느 창에서든 이 길로 저장해요. 저장하지 못하면 던져요 */
  async function save(patch) {
    const names = [];
    if (user() != null) for (const key of SETTING_KEYS) {
      if (!(key in patch)) continue;
      const c = cleanSetting(key, patch[key]);
      last = Math.max(Date.now(), last + 1);
      const name = `${at(EDIT, key)}:${last}.${me}`;
      box.set(name, JSON.stringify({ v: c.ok ? c.value : patch[key], at: Date.now(), ...(LIST_KEYS.includes(key) ? { seen: prefs()[key] || [] } : {}) }));
      names.push(name);
    }
    try {
      const loose = lead() ? [] : names.filter((name) => spare.has(name));
      const sent = loose.length ? await passOn(loose) : {};
      const theirs = sent ? [] : loose.map(keyOf); // 맡은 창이 받은 것은 사본에도 그 창이 합쳐 적어요(이 창의 옛 목록으로 덮지 않게)
      const saved = await room.setPrefs({ ...Object.fromEntries(Object.entries(patch).filter(([key]) => !theirs.includes(key))), ...sent });
      work();
      return saved;
    } catch (e) { names.forEach(box.delete); throw e; }
  }
  const onDisk = (name) => { try { return storage.getItem(name); } catch { return null; } };
  /** 맡은 창이 아직 못 올린 목록인지(기기에 적힌 표시·쪽지). 이 창의 것이 먼저 닿으면 뒤늦게 닿은 앞 고침이 방금 끈 것을 되살려요. 한 값은 고른 때로 가려 괜찮아요 */
  function ahead(key) {
    if (!LIST_KEYS.includes(key)) return false;
    const mark = onDisk(at('sharedDirty', key));
    return (mark != null && parse(mark).over !== true && onDisk(at('sharedRefused', key)) == null) || editsOf(key).some((e) => !spare.has(e.name));
  }
  const keyOf = (name) => SETTING_KEYS.find((k) => name === at('sharedDirty', k) || name.startsWith(`${at(EDIT, k)}:`));
  /** 이 창에만 있는 것(한 설정의 names, 고친 차례대로)을 한 번에 올림. 고친 차이만 보내 서버가 합치고, 켰다 끈 것도 하나씩 보낸 것처럼 끈 것으로 남아요(sent). 앞서 이 창이 올린 것의 updatedAt 을 바탕으로 이어 써, 그것이 늦게 닿았어도 이어 고른 것이 이겨요 */
  function sendSpare(names, by) {
    const key = keyOf(names[0]);
    const [first, ...rest] = names.map((name) => parse(spare.get(name)));
    let { v, seen, was = seen, ...mark } = first;
    for (const e of rest) {
      mark = { ...mark, at: e.at, sent: rememberSent(key, mark.sent, v, e.at, was) };
      v = editOf(key, e.seen, v, e.v);
    }
    names.forEach((name) => spare.delete(name));
    const mine = here();
    const asked = Date.now(); const began = performance.now();
    return api('PUT', `/api/me/settings/${key}`, putBody(key, v, { ...mark, was, base: mark.base || mine.meta[key], clock: mine.clock }), by)
      .then((r) => { mine.clock = relearn(mine.clock, asked, began, r.now); if (!r.kept) mine.meta[key] = r.updatedAt; return [key, r.value]; });
  }
  const spareNames = () => SETTING_KEYS.flatMap((key) => [at('sharedDirty', key), ...editsOf(key).map((e) => e.name)]).filter((name) => spare.has(name));
  /**
   * 기기에 적지 못한 쪽지를 맡은 창에 건네요. 받았다고 하면(참) 적은 것과 같아요: 고친 차례대로 한 창이 올려, 앞서 켠 것이 뒤늦게 닿아 끈 것을 되살리지 않아요.
   * 맡은 창이 멈췄거나 없으면 답이 없어요(거짓). 늦게 깨어나 받는 일이 없게 받을 수 있는 때(until)를 함께 보내요
   */
  async function handOver(names) {
    if (!names.every((name) => name.startsWith(`${EDIT}:`))) return false;
    const ok = await ask({ notes: names.map((name) => [name, spare.get(name)]) });
    if (ok) names.forEach((name) => spare.delete(name));
    return ok;
  }
  const handed = new Map(); // 건네고 답을 기다리는 것
  let asks = 0;
  /** 다른 창에 건네고, 받았다고 하면 참 */
  function ask(what) {
    if (!wire) return Promise.resolve(false);
    return new Promise((done) => {
      const id = `${me}.${asks += 1}`;
      const end = (ok) => { clearTimeout(timer); handed.delete(id); done(ok); };
      let timer = setTimeout(() => { timer = setTimeout(end, HAND_MS, false); }, HAND_MS); // 둘로 나눠 기다려요: 이 창이 멈췄다 깨면 때가 지난 것이 먼저 불려, 이미 와 있는 답을 못 보고 또 알렸어요
      handed.set(id, end);
      wire.postMessage({ id, until: Date.now() + HAND_MS, ...what });
    });
  }
  function onWire({ got, id, until, to, error, notes = [] } = {}) {
    if (got) { handed.get(got)?.(true); return; }
    if (user() == null || Date.now() > until) return;
    if (to) { if (to === me) { tell(error); wire.postMessage({ got: id }); } return; }
    if (!mayWork() || !notes.every(([name]) => keyOf(name))) return;
    for (const [name, text] of notes) box.set(name, text);
    work(); // 사본에 적은 뒤에 답해요: 건넨 창이 이어 읽는 사본에 이 고침이 들어 있게
    wire.postMessage({ got: id });
  }
  wire?.addEventListener('message', (e) => onWire(e.data));
  let passing = Promise.resolve();
  /** 맡지 않은 창에만 있는 것은 맡은 창에 건네고, 받지 않으면 이 창이 고친 차례대로 바로 올려요. 맡은 창이 받았으면 null, 바로 올렸으면 서버가 돌려준 값을 주고, 못 올리면 던져요 */
  function passOn(names = spareNames()) {
    const by = { serverUrl: server(), userId: user() };
    passing = passing.catch(() => {}).then(async () => {
      const out = {};
      if (names.length && names.every((name) => spare.has(name)) && !lead() && await handOver(names)) return null;
      for (const name of names) {
        const until = Date.now() + AHEAD_MS;
        while (spare.has(name) && !lead() && ahead(keyOf(name))) {
          if (Date.now() > until) { spare.delete(name); throw new Error(); } // 맡은 창도 못 올리고 있어요: 어긋나게 두지 않고 저장 실패로 알려요
          await new Promise((r) => { setTimeout(r, 50); });
        }
        if (!spare.has(name) || lead()) continue; // 창이 닫히며 보냈거나, 기다리는 사이 이 창이 맡음(load 가 이어 올려요)
        const [key, value] = await sendSpare([name], by);
        out[key] = value;
      }
      return out;
    });
    return passing;
  }
  /** 창이 닫힘: 이 창에만 있는 것(앞의 답을 기다리던 것)을 남기지 않고 보내요. 요청은 메인이 이어 가요. 닿는 차례를 알 수 없어 이어진 고침은 한 번에 보내고, 사이에 다른 기기의 고침이 끼었으면 거기서 나눠요(한데 합치면 그것을 끈 것이 빠져요) */
  function leave() {
    const by = { serverUrl: server(), userId: user() };
    if (held || user() == null) return;
    const names = spareNames();
    for (const key of SETTING_KEYS) {
      const runs = [];
      let known = []; // 앞 고침이 본 것과 고친 것(잇달아 누르면 화면이 아직 앞의 것일 수 있음)
      for (const name of names.filter((x) => keyOf(x) === key)) {
        const { v, seen } = parse(spare.get(name));
        if (runs.length && (seen === undefined || known.some((x) => sameSetting(x, seen)))) runs.at(-1).push(name); else runs.push([name]);
        known = [seen, v];
      }
      for (const run of runs) void sendSpare(run, by).catch(() => {});
    }
  }
  /** 남은 쪽지를 올려요(이 창이나 다른 창이 고친 뒤) */
  function work() {
    if (!mayWork() || user() == null) return;
    for (const key of SETTING_KEYS) if (editsOf(key).length) { gather(key); void push(key); }
  }

  /** 한 설정을 서버에 올림: 한 번에 하나만, 그동안 더 고친 것은 이어서. merged: 방금 읽어 합친 값임(아니면 올리다 만 것은 먼저 읽어요) */
  async function push(key, merged = false) {
    const mine = here();
    if (mine.busy.has(key)) return;
    mine.busy.add(key);
    for (;;) {
      const mark = gather(key);
      if (!mark) break;
      if (mark.tried && !merged) { void load(); break; }
      const { v } = mark;
      const offline = globalThis.navigator?.onLine === false; // 보내기 앞에 잼: 보낸 뒤 끊긴 것은 저장됐을 수도 있어요
      keep(key, { ...mark, tried: true, sent: rememberSent(key, mark.sent, v, Date.now(), mark.was) });
      let reply; let error; const asked = Date.now(); const began = performance.now();
      try { reply = await late(api('PUT', `/api/me/settings/${key}`, putBody(key, v, { ...mark, clock: mine.clock }))); } catch (e) { error = e || new Error(); }
      if (reply) mine.clock = relearn(mine.clock, asked, began, reply.now);
      if (mine !== here()) return; // 계정이 바뀜: 표시는 그 계정에 남아 다시 로그인하면 이어 올려요
      if (!mayWork()) { mine.busy.delete(key); delete mine.heard[key]; void load(); return; } // 표시는 새로 맡은 창의 것. 읽고 합쳐 이어 올려요
      const now = gather(key);
      const more = !!now && !sameSetting(now.v, v); // 보낸 뒤 더 고침
      if (!error) {
        mine.meta[key] = reply.updatedAt;
        if (more) { // 방금 담긴 것에서 더 고친 것. kept(다른 기기가 나중에 고른 것이 남아 있음)면 이어 고른 것도 그것과 견주게 바탕을 그대로 둬요
          keep(key, { ...now, base: reply.kept ? mark.base : reply.updatedAt, tried: false, ...(LIST_KEYS.includes(key) ? { was: v, sent: [] } : {}) });
          continue;
        }
        retry.done();
        settle(key);
        apply({ [key]: reply.value }); // 서버가 정리해 돌려준 값
        break;
      }
      if (!now) break;
      const stop = !more && valueRefused(error); // 다시 올려도 받지 않아요: 멈추고 한 번 알려요(폰과 같음)
      const undo = stop && canRestore({ waiting: mark.tried, base: mark.base });
      if (stop) { refused.add(key, v); if (undo || refused.first(key)) tellEditor([key], error); }
      if (undo) box.delete(at('sharedDirty', key));
      else keep(key, { ...now, sent: !LIST_KEYS.includes(key) ? rememberSent(key, now.sent, v) : notStored(error, offline) ? mark.sent : now.sent.map((x) => ({ ...x, by: Date.now() })) });
      if (undo || (stop ? mine.heard[key] : valueRefused(error))) void load(); // 되돌림 · 그 사이 다른 기기가 바꾼 것 · 더 고친 값
      else if (!stop) { retry.failed(error); warn(); }
      break;
    }
    mine.busy.delete(key);
    const msg = mine.heard[key];
    delete mine.heard[key];
    if (msg && !markOf(key)) hear(msg); // 올리지 못했으면 다시 할 때 함께 맞춰요(곧바로 또 올리는 되풀이가 없게)
  }

  /** 서버 값을 읽어 맞춤: 시작·다시 연결할 때, 못 올린 것이 있을 때 */
  async function load() {
    if (held || user() == null) return;
    if (!lead()) {
      const names = spareNames(); // 이 창에만 있는 것. 맡고 있을 때 이미 알린 것(warn)은 못 건네도 또 알리지 않아요
      const edited = new Set(names.filter((name) => parse(spare.get(name)).at > 0).map(keyOf));
      if (names.length) await passOn().catch(() => { const { warned } = here(); if ([...edited].filter((key) => !warned.delete(key)).length) tell(FAILED); });
      return;
    }
    const mine = here();
    const idle = (key) => !mine.busy.has(key); // 올리는 중인 것은 그 답을 기다려요
    try {
      const file = await room.getPrefs();
      if (mine !== here()) return;
      if (!mayWork()) return void load();
      for (const key of SETTING_KEYS.filter(idle)) { // 사본을 적기 전에 꺼졌거나 예전 앱이 남긴 표시
        const mark = gather(key);
        if (mark && !('v' in mark)) keep(key, { ...mark, v: file[key] });
        else if (mark && !sameSetting(mark.v, file[key])) apply({ [key]: mark.v });
      }
      let asked; let began; let before; let reply; let got; let marks;
      let tries = 0;
      do {
        tries += 1;
        asked = Date.now(); began = performance.now();
        before = { ...mine.meta };
        reply = await api('GET', '/api/me/settings');
        got = Date.now();
        if (mine !== here()) return;
        mine.clock = learnClock(mine.clock, readClock(asked, reply.now, got), performance.now(), began);
        if (!mayWork()) return void load();
        marks = {};
        for (const key of SETTING_KEYS.filter(idle)) { const mark = gather(key); if (mark) marks[key] = mark; }
      } while (readAgain(tries, asked, Object.values(marks).map((mark) => mark.sent), got));
      // 여기부터 올리기까지는 기다리지 않고 한 번에: 합친 값과 그 바탕이 늘 짝이 맞아요
      const { settings, now: serverNow } = reply;
      const each = (name) => Object.fromEntries(Object.entries(marks).map(([key, mark]) => [key, mark[name]]));
      const local = { ...file, ...each('v') };
      const plan = planSync({ server: settings, local, dirty: each('base'), picked: each('at'), sent: each('sent'), was: each('was'), known: changedSince(before, mine.meta), clock: readClock(asked, serverNow, got) });
      const patch = {};
      const ready = [];
      for (const key of SETTING_KEYS) {
        if (!idle(key)) { if (settings?.[key]) hear({ type: 'settings.changed', key, ...settings[key] }); continue; }
        if (plan.meta[key]) mine.meta[key] = plan.meta[key];
        if (key in plan.apply) patch[key] = plan.apply[key];
        if (plan.settled.includes(key)) settle(key); // 다른 기기에서 나중에 고른 값을 따름
        else if (key in plan.over) { if (marks[key]) keep(key, { ...marks[key], tried: true, over: true }); if (refused.first(key)) tellEditor([key], plan.over[key]); } else if (key in plan.upload) {
          const v = plan.upload[key]; // 서버에 없던 값(처음 한 번)·올리지 못했던 값(합친 값)
          const again = !refused.has(key, v);
          if (again || marks[key]) keep(key, { at: 0, sent: [], tried: false, ...marks[key], v, base: settings?.[key]?.updatedAt || '', over: false, ...(LIST_KEYS.includes(key) ? { was: plan.was[key], sent: plan.sent[key] } : {}) });
          if (again) ready.push(key);
        }
      }
      if (Object.keys(patch).length) apply(patch);
      onLoaded(settings, local);
      for (const key of ready) void push(key, true);
    } catch (e) {
      if (mine === here() && SETTING_KEYS.some((key) => markOf(key) || editsOf(key).length)) { retry.failed(e); warn(); } // 못 올린 것이 없으면 연결이 돌아올 때 다시 맞춥니다
    }
  }
  const retry = createRetry(load); // 연결은 됐는데 올리지 못했으면 잠시 뒤 스스로 다시 맞춤

  /** 다른 기기가 바꿈(settings.changed). 올리는 중이면 내 쓰기가 되돌아온 것이거나 그 사이 다른 기기가 바꾼 것이라, 다 올린 뒤에 가려요 */
  function hear(msg) {
    if (user() == null || !SETTING_KEYS.includes(msg?.key)) return;
    const mine = here();
    mine.clock = heardClock(mine.clock, Date.parse(msg.chosenAt || msg.updatedAt));
    if (!mayWork()) return;
    const { meta, busy, heard, clock } = mine;
    if (busy.has(msg.key)) { if (!(heard[msg.key]?.updatedAt >= msg.updatedAt)) heard[msg.key] = msg; return; }
    const mark = gather(msg.key);
    const ch = takeChange(meta, msg, { waiting: !!mark, at: mark?.at, sent: mark?.sent, clock });
    if (!ch) return;
    if (ch.merge) { void load(); return; } // 이 Mac 에만 있는 변경이 있으면 덮지 않고 합쳐요
    meta[ch.key] = ch.updatedAt;
    if (mark) settle(ch.key); // 다른 기기에서 나중에 고른 값을 따라요
    apply({ [ch.key]: ch.value });
  }

  /** 계정이 바뀜(새로 시작). forget: 로그아웃한 것이라 이 창에만 있는 그 계정의 것도 잊어요(기기에 남긴 것은 lib/draftKey.js sessionKeys 가 지움) */
  function restart(forget = false) {
    if (forget) for (const name of [...spare.keys()]) if (name.includes(at('', ''))) spare.delete(name);
    held = false;
    start(at('', ''));
    retry.stop();
  }
  // 계정 바꾸기: 메인은 화면보다 먼저 새 계정이 돼요. 그 틈에 앞 계정의 것을 보내지 않게 맡기기 전에 멈추고(hold), 바꾸지 못했으면 이어서 맞춰요(release)
  const hold = () => { held = true; };
  const release = () => { held = false; return load(); };

  // 알림과 다른 창의 쪽지는 한 박자 뒤에 봐요. 멈췄다 깨어난 창은 밀린 사건을 하나씩 받는데, 주 창이 맡은 일을 가져간 것까지 듣기 전에 움직이면 옛 쪽지를 다시 올려요
  const soon = (fn) => (x) => { const mine = here(); setTimeout(() => { if (mine === here()) fn(x); }, 0); };

  return { save, load, hear: soon(hear), work: soon(work), restart, hold, release, leave };
}
