// 진짜 RemoteAi 에 흉내 낸 Mac 여럿을 붙여요(작업 화면이 어느 Mac 과 이야기하는지 보는 시험들).
import { e2ee, openSigned, sealSigned } from '../../../app/core/index.mjs';

export const ME = { userId: 7, ...e2ee.generateKeyPair(), ...e2ee.generateSignKeyPair() };
export const sidOf = (c) => c.repeat(24);
export const line = (id, text, type = 'ai') => ({ id, type, text, at: new Date(Date.UTC(2026, 11, 24)).toISOString() });
const gone = () => Object.assign(new Error('작업을 찾지 못했어요.'), { code: 'task_gone' });

/** key: 이 Mac 에 있는 작업(없으면 어떤 작업도 모름) · device: 기기 이름 · id: Mac 이 서명하며 알려 주는 기기 번호 · asked: 받은 요청들 [op, args] · tasks(args): 작업 목록의 답을 바꿀 때 · row: 작업 목록의 줄에 더할 값(busy 등) · info: 연결한 에이전트를 바꿀 때 · dead 를 켜면 인사 없이 끊긴 옛 연결(켜진 것으로 보이지만 답하지 않음) */
export const mac = (c, { device = c, id = `dev-${c}`, key = '', log = [], numbered = true } = {}) => ({ c, sid: sidOf(c), device, id, key, log, numbered, on: true, asked: [], waits: [], mode: 'default' });

export const INFO = { ais: [{ id: 'claude', name: 'Claude', connected: true, ok: true, available: true, login: 'ok', choices: { models: [{ id: 'opus', name: 'Opus' }] } }], folders: [], steer: true, approvals: true, attach: { size: 1e6, count: 5 } };
function answer(m, op, a) {
  if (a.key && a.key !== m.key) throw gone();
  switch (op) {
    case 'info': return m.info ? { ...INFO, ...m.info } : INFO;
    case 'consent.preflight': return { provider: 'claude' };
    case 'solo.list': if (m.tasks) return m.tasks(a); return { rows: m.key ? [{ key: m.key, ai: 'claude', name: m.name || '장바구니', at: 1, ...m.row }] : [] }; // row: 그 작업의 지금(busy·held …)
    case 'solo.manage': if (a.action === 'delete' && m.row?.held && a.held !== true) throw Object.assign(new Error('대기 중인 요청이 있어요.'), { code: 'busy' }); return { action: a.action, total: 1, done: 1, ok: 1, failed: 0, skipped: {} };
    case 'solo.watch': case 'room.watch': return { live: null, queued: 0, ...(m.live ? { live: m.live } : {}), ...(m.extra ? { extra: m.extra } : {}), ...(m.numbered ? { asked: m.log.map((e) => e.askId).filter(Boolean) } : {}) };
    case 'solo.history': case 'room.log': return { entries: structuredClone(m.log), cursor: null };
    case 'solo.options': if (a.options?.mode) m.mode = a.options.mode; return { model: 'opus', effort: '', mode: m.mode, setMode: true };
    case 'solo.send': case 'room.ask': m.log.push({ ...line(`${m.c}-${m.log.length}`, a.text, 'me'), at: new Date().toISOString(), ...(m.numbered ? { askId: a.askId } : {}) }); return { queued: true };
    case 'approval.list': return { items: m.waits };
    case 'approval.respond': m.waits = m.waits.filter((x) => x.id !== a.id); return {};
    case 'solo.fork': return { key: 'solo:claude:fork' };
    default: return {};
  }
}

/** 폰의 다리에 Mac 들을 붙여요. status(목록): 서버가 알리는 내 Mac 목록(앞의 켜진 것이 저절로 고르는 Mac) */
export function join(RemoteAi, macs, more = {}) {
  const p = { macs };
  const remote = new RemoteAi({
    me: () => ME, timeoutMs: 1000, authorizeAi: async () => true, confirmRepeats: async () => true, ...more,
    send: (m) => {
      const to = p.macs.find((x) => x.sid === m.toSid); const { op, args } = openSigned(m.body, ME, { id: m.id, dir: 'p2m' }).value;
      if (!to?.on) { setImmediate(() => remote.onMessage({ type: 'remote_error', id: m.id, code: 'offline' })); return true; }
      to.asked.push([op, args]);
      const done = (r) => setImmediate(() => { if (to.on && !to.dead) p.tell(to, { t: 'result', re: m.id, ...r }); });
      const ok = (value) => done({ ok: true, value }), bad = (e) => done({ ok: false, error: { code: e.code, message: e.message } });
      try { const r = answer(to, op, args); if (r?.then) r.then(ok, bad); else ok(r); } catch (e) { bad(e); } // 늦게 주는 답(tasks 가 약속을 돌려줌)도
      return true;
    },
  });
  p.remote = remote;
  p.tell = (from, body) => { const s = sealSigned(body, ME, { dir: 'm2p', from: from.id }); remote.onMessage({ type: 'remote', id: s.id, fromSid: from.sid, body: s.body }); };
  p.event = (from, ev, data) => p.tell(from, { t: 'event', ev, ...data });
  p.status = (list = p.macs) => { p.macs = list; remote.onMessage({ type: 'mac_status', macs: list.map((x, i) => ({ sid: x.sid, device: x.device, online: x.on, lastSeen: new Date(Date.UTC(2026, 11, 23) - i * 1e6).toISOString() })) }); };
  p.power = (x, on) => { x.on = on; p.status(); };
  p.ops = (x) => x.asked.splice(0).map(([op]) => op);
  p.status();
  return p;
}
