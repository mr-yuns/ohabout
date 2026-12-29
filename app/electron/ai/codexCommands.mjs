// Codex 대화(스레드)가 띄워 둔 명령(백그라운드 터미널). 차례를 멈추거나 끝내도 명령은 따로 돌아요(0.180.0 unified_exec: 차례의 취소는 명령에 닿지 않음).
// 목록·끝내기는 스레드마다예요(thread/backgroundTerminals/list·terminate). clean 은 접수만 알려 주어 쓰지 않고, 하나씩 끝낸 뒤 목록을 다시 봐요.
// 사람이 입력칸에서 돌린 ! 명령은 이 목록에 들지 않아요(tasks/user_shell.rs 가 따로 돌림).
import { widerThan } from './codexOrigin.mjs';

const MAX = 500;
const GONE = /not found|not loaded|unknown thread/i;
/** 옛 Codex 가 모르거나 열어 주지 않는 요청: JSON-RPC 의 -32601(모르는 방법)이거나, 번호 없이 글로만 알리는 판의 말 */
export const unknownMethod = (e) => e?.rpc === -32601 || /method not found|unknown (method|variant)|invalid request|requires experimentalApi/i.test(String(e?.message || ''));

// 끊긴 명령(항목 번호 → 'ended' 앱이 끝냄 · 'lost' app-server 가 갑자기 죽음): 끊긴 것을 끝났다고도 실패라고도 적지 않게. app-server 가 꺼진 뒤에도 알아야 해서 함께 써요
const cut = new Map();
const cutOff = (id, how) => { cut.set(id, how); if (cut.size > MAX) cut.delete(cut.keys().next().value); };
export const commandCut = (item) => cut.get(item);
// 띄운 명령이 끝났거나 app-server 가 죽어 끊겼다는 알림(항목 번호, 스레드. 어느 쪽인지는 commandCut)을 받을 곳(작업판의 줄을 바로 닫음). app-server 가 여럿이어도 한곳에서 들어요
const ends = new Set();
export const onCommandEnd = (fn) => { ends.add(fn); return () => ends.delete(fn); };
// 명령을 띄웠다는 알림(항목 번호, 스레드)을 받을 곳. 모델에 따라 한 대화에서 같은 항목 번호가 다시 와서, 끝났다고 적어 둔 것을 풀어요
const starts = new Set();
export const onCommandStart = (fn) => { starts.add(fn); return () => starts.delete(fn); };

/** app-server 하나의 것. ask(method, params): 쓴 것으로 세지 않는 조회·끝내기 요청 */
export class CodexCommands {
  turning = new Map(); // 지금 차례가 도는 스레드 → 그 차례
  threads = new Map(); // 스레드 → 그 스레드가 띄운 명령(항목 번호 → { from: 띄운 작업(scope: { scope, account }, 조정부의 codexBy)과 그때의 방식, 모르면 null · turn: 띄운 차례 })
  ending = new Map(); // 차례와 함께 명령까지 끝내는 중인 스레드 → 그 차례(제 차례가 이미 끝났으면 undefined)
  cut = cut;

  constructor(ask) { this.ask = ask; }

  /** app-server 가 꺼짐: 그것이 띄워 아직 돌던 명령도 함께 끊겨요(how: commandCut) */
  clear(how = 'ended') {
    const gone = [...this.threads].flatMap(([threadId, list]) => [...list].filter(([id, it]) => !it.done && !cut.has(id)).map(([id]) => [id, threadId]));
    for (const [id] of gone) cutOff(id, how);
    if (how === 'lost') for (const [id, threadId] of gone) for (const fn of ends) fn(id, threadId); // 다음 읽기까지 도는 것처럼 보이지 않게(도는 차례를 아직 아는 동안)
    this.turning.clear(); this.ending.clear(); this.threads.clear();
  }

  /** app-server 의 알림마다 */
  note(method, { threadId, item, turn } = {}) {
    if (!threadId) return;
    if (method === 'turn/started') this.turning.set(threadId, `${threadId}:${turn?.id || Date.now()}`);
    if (method === 'turn/completed') this.turning.delete(threadId);
    if (method === 'item/completed') { const it = this.threads.get(threadId)?.get(item?.id); if (it && !it.done) { it.done = true; for (const fn of ends) fn(item.id, threadId); } }
    if (method !== 'item/started' || item?.type !== 'commandExecution' || !item.id || item.source === 'userShell') return;
    cut.delete(item.id);
    const list = this.threads.get(threadId) || new Map();
    this.threads.delete(threadId);
    if (list.get(item.id)?.done) list.delete(item.id); // 끝난 명령의 번호를 다시 씀: 새 명령이에요
    this.threads.set(threadId, list.set(item.id, list.get(item.id) || { from: null, turn: this.turning.get(threadId) }));
    if (list.size > MAX) list.delete(list.keys().next().value);
    if (this.threads.size > MAX) this.threads.delete(this.threads.keys().next().value);
    for (const fn of starts) fn(item.id, threadId);
  }
  /** 그 명령을 띄운 차례의 방식(codexOrigin.mjs 의 표시 + own 내 설정 + scope 띄운 작업) */
  from(threadId, itemId, from) { const it = this.threads.get(threadId)?.get(itemId); if (it && !it.from) it.from = from; }
  /** 그 명령을 띄운 작업(모르면 undefined). 그 대화를 나중에 누가 열든 바뀌지 않아요 */
  owner(threadId, itemId) { return this.threads.get(threadId)?.get(itemId)?.from?.scope; }
  owners(threadId) { return [...(this.threads.get(threadId)?.keys() || [])].map((id) => this.owner(threadId, id)); }
  /** 끝났다는 알림이 오지 않은 명령의 항목 번호들(도는 차례가 띄운 것은 그 차례의 일이라 빼고). 목록을 읽지 못할 때 남은 것이 있을 수 있는지 봐요. mine(띄운 작업): 이것만 */
  unfinished(threadId, mine = () => true) {
    const turn = this.turning.get(threadId);
    return [...(this.threads.get(threadId) || [])].filter(([, it]) => !it.done && !(turn && it.turn === turn) && mine(it.from?.scope)).map(([id]) => id);
  }
  /** 대화를 다른 작업이 이어받음: 띄워 둔 명령도 함께 */
  give(threadId, scope) { for (const it of this.threads.get(threadId)?.values() || []) if (it.from) it.from = { ...it.from, scope }; }

  /** 그 스레드에서 도는 명령들(app-server 가 준 그대로). 스레드가 내려갔거나 그런 기능이 없는 Codex 면 없음. 읽지 못하면 던져요 */
  async list(threadId) {
    const known = [...(this.threads.get(threadId) || [])];
    try {
      const data = (await this.ask('thread/backgroundTerminals/list', { threadId }))?.data; // limit 를 주지 않으면 한 번에 모두 와요
      const rows = (Array.isArray(data) ? data : []).filter((x) => x && typeof x.processId === 'string' && x.processId);
      // 도는 차례가 없으면 목록에 없는 것은 끝난 것(묻는 사이 새로 띄운 것은 남겨요)
      if (!this.turning.has(threadId) && rows.every((x) => x.itemId)) {
        const list = this.threads.get(threadId);
        for (const [id, it] of known) if (list?.get(id) === it && !rows.some((x) => x.itemId === id)) list.delete(id);
        if (list && !list.size) this.threads.delete(threadId);
      }
      return rows;
    } catch (e) {
      if (GONE.test(String(e?.message)) || unknownMethod(e)) { this.threads.delete(threadId); return []; }
      throw e;
    }
  }

  /** 명령 하나를 끝냄 → 끝났는지(app-server 가 실제로 끝낸 것을 보고 답함) */
  async end(threadId, row) {
    const before = cut.get(row.itemId);
    if (row.itemId) cutOff(row.itemId, 'ended');
    const ended = (await this.ask('thread/backgroundTerminals/terminate', { threadId, processId: row.processId }))?.terminated === true;
    if (!ended && before !== 'ended') this.cut.delete(row.itemId); // 멈추지 못함: 나중에 저절로 끝나면 끝난 것. 다른 곳이 먼저 끝내고 있었으면 그쪽이 정해요
    return ended;
  }

  /** 그 스레드의 명령을 모두 끝냄 → true 남은 것이 없음 · false 남음 · null 읽지 못해 모름(띄운 것을 본 적이 없으면 없는 것으로 봄). always: 띄우는 것을 못 보았어도 물어봄 · ended: 실제로 끝낸 것을 담을 곳(띄운 작업과 차례를 붙여) · mine(띄운 작업): 이것만 · past: 도는 차례가 띄운 것은 두기 */
  async endAll(threadId, { always = false, ended = [], mine = () => true, past = false } = {}) {
    if (!always && !this.threads.has(threadId)) return true;
    const rows = async () => (await this.list(threadId)).filter((x) => mine(this.owner(threadId, x.itemId)) && !(past && this.inTurn(threadId, x.itemId)));
    try {
      for (const row of await rows()) {
        const it = this.threads.get(threadId)?.get(row.itemId);
        if (await this.end(threadId, row).catch(() => false)) ended.push({ ...row, scope: it?.from?.scope, turn: it?.turn });
      }
      return !(await rows()).length;
    } catch { return this.threads.has(threadId) ? null : true; }
  }

  /** 지금 도는 차례가 띄운 명령인지 */
  inTurn(threadId, itemId) { const turn = this.turning.get(threadId); return !!turn && this.threads.get(threadId)?.get(itemId)?.turn === turn; }
  /** 제 차례의 줄에 이미 보이는 명령인지: 도는 차례가 띄운 것과, 멈추는 중인 차례가 띄운 것(차례가 먼저 멈춰도 명령까지 끝낼 동안). 앞 차례가 띄운 것은 어느 줄에도 없어요 */
  inRow(threadId, itemId) { const turn = this.threads.get(threadId)?.get(itemId)?.turn; return !!turn && (turn === this.turning.get(threadId) || turn === this.ending.get(threadId)); }
  /** 명령을 띄운 스레드(차례가 돌거나 멈추는 중인 것도. own(id): 이 대화의 것인지) */
  used(own) { return [...this.threads.keys()].filter(own); }

  /** 도는 차례가 없는 스레드 가운데 명령을 띄운 것(own(id): 이 대화의 것인지) */
  idle(own) { return [...this.threads.keys()].filter((id) => !this.turning.has(id) && !this.ending.has(id) && own(id)); }

  /** 고른 방식(pick(from) → codexOrigin 의 run)보다 넓게 띄운 명령을 끝냄 → 끝낸 것들 [{ threadId, row }] */
  async narrow(threadIds, pick) {
    const ended = [];
    for (const { threadId, row } of await this.wider(threadIds, pick)) if (await this.end(threadId, row).catch(() => false)) ended.push({ threadId, row });
    return ended;
  }
  /** 고른 방식보다 넓게 띄워 도는 명령들(끝내지 않고 보기만) → [{ threadId, row }]. strict: 넓게 띄운 것이 남았을 때만 읽고, 읽지 못하면 던져요 */
  async wider(threadIds, pick, { strict = false } = {}) {
    const out = [];
    for (const threadId of threadIds) {
      const over = (from) => !!from && widerThan(from, pick(from)), wide = (x) => over(this.threads.get(threadId)?.get(x.itemId)?.from);
      const mayBe = [...(this.threads.get(threadId)?.values() || [])].some((x) => (strict ? !x.done && over(x.from) : x.from));
      const rows = mayBe ? await this.list(threadId).catch((e) => { if (strict) throw e; return []; }) : [];
      for (const row of rows.filter(wide)) out.push({ threadId, row });
    }
    return out;
  }
}
