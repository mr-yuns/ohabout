// 여러 폰이 같은 설정을 고치는 흉내: 실제 useSharedSettings 를 실제 규칙을 쓰는 작은 서버에 붙여요(settings-two-devices·settings-many-devices 가 함께 씀).
import React from 'react';
import { mount, server } from './stage.mjs';

const { useSharedSettings } = await server.ssrLoadModule('/src/ui/sharedSettings.js');
const { cleanSetting, isAhead, mergeLists, pickedLater, readPick } = await server.ssrLoadModule('@core/settings.mjs');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const err = (status, code) => Object.assign(new Error(code), { status, code });
export const settle = (ms = 30) => React.act(async () => { await new Promise((r) => setTimeout(r, ms)); });

const late = (ms) => (ms === Infinity ? new Promise(() => {}) : ms && new Promise((r) => setTimeout(r, ms))); // Infinity: 답이 영영 오지 않음

/** skew: 서버 시계가 이 컴퓨터(두 기기)보다 얼마나 빠른지(ms). old: 고른 때를 모르는 예전 서버 · agoOnly: 고른 때를 서버 시계로 받지 않고(chosenAt 을 보지 않음) 올린 답에 시각을 싣지도 않던 앞 서버 */
export async function world(t, { skew = 0, old = false, agoOnly = false, more = [], wait = settle } = {}) {
  const s = { db: {}, puts: [], devs: {}, refuse: null, last: 0, skew };
  // more: A·B 말고 더 붙일 폰 이름들 · wait: 기다리는 법(흉내 시계로 돌릴 때 바꿈)
  const dev = (name) => {
    // slowGet·slowPut: 읽은 답이 늦게 옴·올린 것이 늦게 닿음(ms) · loseReply: 저장은 됐는데 답을 잃음(한 번. 함수면 잃을 때 부름: 그때 인터넷이 끊김) · slowReply: 저장한 답이 늦게 옴(ms)
    const d = { name, down: false, noPut: false, deaf: false, cut: false, late: 0, slowGet: 0, slowPut: 0, loseReply: false, slowReply: 0, full: false, box: new Map(), ears: new Set(), told: [], runs: 0 };
    // cut: 서버에 닿지 못함(닿았는지 모르는 실패) · late: 읽기 요청이 늦게 닿음(ms) · full: 폰 저장소가 가득 참(앱의 저장소처럼 던지지 않고 적지 않음)
    const call = async (method, path, body) => {
        if (d.down) throw err(503, 'busy');
        if (d.cut) throw err(0, 'offline');
        if (method !== 'PUT') await late(d.late);
        if (method !== 'PUT') { const r = { settings: structuredClone(s.db), ...(old ? {} : { now: new Date(Date.now() + s.skew).toISOString() }) }; for (const x of Object.values(r.settings)) delete x.sure; await late(d.slowGet); return r; }
        await late(d.slowPut);
        const now = Date.now() + s.skew; const clock = old || agoOnly ? {} : { now: new Date(now).toISOString() };
        if (d.noPut) throw err(503, 'busy');
        const key = path.split('/').at(-1);
        const c = cleanSetting(key, body.value);
        s.puts.push(`${name}:${key}`);
        if (!c.ok || s.refuse?.(key, c.value)) throw err(400, 'bad_setting');
        const cur = s.db[key]; // 실제 서버와 같은 규칙(readPick·pickedLater 는 서버가 쓰는 것 그대로): 늦게 올라온 것이 지금 값보다 먼저 고른 것이면 쓰지 않고 지금 값을 돌려줌
        const pick = readPick(old ? {} : agoOnly ? { chosenAgo: body.chosenAgo } : body, now);
        if (cur && body.baseUpdatedAt !== cur.updatedAt && pickedLater({ at: cur.chosenAt || cur.updatedAt, sure: cur.sure }, pick, now)) return { key, value: structuredClone(cur.value), updatedAt: cur.updatedAt, stale: true, ...(agoOnly ? {} : { kept: true }), ...clock };
        if (!old && cur && Array.isArray(body.was)) { // 목록: 이 기기가 더하고 뺀 것만 지금 값에 얹음
          const merged = mergeLists(key, body.was, cur.value, c.value);
          if (merged === null) throw err(400, 'bad_setting');
          if (same(merged, cur.value)) return { key, value: merged, updatedAt: cur.updatedAt, stale: false, ...clock };
          c.value = merged;
        }
        s.last = Math.max(now, s.last + 1);
        const chosen = pick.ago > 0 || pick.trip !== null ? { chosenAt: new Date((isAhead(s.last, now) ? now : s.last) - pick.ago - (pick.trip || 0)).toISOString(), ...(pick.trip !== null ? { sure: true } : {}) } : {};
        s.db[key] = { value: c.value, updatedAt: new Date(s.last).toISOString(), ...chosen };
        const { sure, ...told } = s.db[key]; const msg = { type: 'settings.changed', key, ...told };
        for (const o of Object.values(s.devs)) if (!o.down && !o.deaf) for (const f of o.ears) queueMicrotask(() => f(structuredClone(msg)));
        const reply = { key, value: c.value, updatedAt: s.db[key].updatedAt, stale: false, ...clock };
        if (d.loseReply) { const lost = d.loseReply; d.loseReply = false; await late(5); if (typeof lost === 'function') lost(); throw err(0, 'offline'); }
        await late(d.slowReply);
        return reply;
      };
    // 켤 때마다 새 방: 앞 실행이 기다리던 답은 영영 오지 않고 사본도 더 쓰지 못해요(앱을 끈 것)
    d.plug = () => {
      const run = d.runs; const alive = () => (run === d.runs ? null : new Promise(() => {}));
      d.ears.clear();
      d.room = {
        api: async (...a) => { try { const x = await call(...a); await alive(); return x; } catch (e) { await alive(); throw e; } },
        on: (k, f) => { if (k === 'event' && run === d.runs) d.ears.add(f); }, off: (k, f) => d.ears.delete(f),
        prefs: { get: (k) => d.box.get(k), set: (k, v) => { if (run === d.runs && !d.full) d.box.set(k, v); } },
      };
    };
    d.plug();
    d.hello = async () => { for (const f of [...d.ears]) f({ type: 'hello' }); await wait(60); };
    d.back = async () => { d.down = false; d.cut = false; await d.hello(); };
    d.set = async (k, v) => { await React.act(async () => { d.now.set(k, v); }); await settle(); };
    d.dirty = () => JSON.parse(d.box.get('shared.1')).dirty;
    s.devs[name] = d;
    return d;
  };
  const A = dev('A');
  const B = dev('B');
  for (const name of more) dev(name);
  const One = ({ d }) => { d.now = useSharedSettings({ room: d.room, enabled: true, userId: 1, onRefused: (e) => d.told.push(e.key || e.message) }); return null; };
  // 폰마다 따로 다시 그려요(d.again: 앱을 다시 켬)
  const Phone = ({ d }) => { const [run, again] = React.useState(0); d.again = () => again(d.runs); return React.createElement(One, { d, key: run }); };
  await mount(t, () => React.createElement(React.Fragment, null, ...Object.values(s.devs).map((d) => React.createElement(Phone, { d, key: d.name }))));
  await wait(30);
  return { s, A, B, restart: async (d) => { d.runs += 1; d.plug(); await React.act(async () => d.again()); await settle(60); } };
}
