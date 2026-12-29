// 메시지 보기 요청을 사람마다 한 번만 물어요(시안 35, 시험: test/viewAsks.test.mjs). 메인 프로세스의 main.mjs 가 열쇠 보관소·확인 창과 이어 줘요.
//  · 한 사람의 요청이 이어서 오면 잠깐 모았다가 창 하나로 물어요. 창은 한 번에 하나만 떠요. 다른 사람의 요청은 목록과 배지로 알려요.
//  · 승인은 그 창에 보여 준 곳에만 돼요. 창이 뜬 뒤에 온 것은 그 창을 닫은 뒤 이어서 물어요.
//  · 사람이 뺀 곳은 승인도 거절도 하지 않고 설정의 목록에 남겨 둬요.
import { askPeople, askPlace } from '../core/viewAsks.mjs';
import { shown, viewAskText } from './dialogText.mjs';

export class ViewAsks {
  constructor({ pending, answer, confirm, update, promote, push, roomOf = () => null, waitMs = 1200 }) {
    Object.assign(this, { pending, answer, confirm, update, promote, push, roomOf, waitMs });
    this.fresh = new Set(); // 새로 와서 아직 창으로 묻지 않은 요청 번호
    this.open = null; // 떠 있는 창 { userId, offered: Set<번호>, controller }
    this.timer = 0;
  }

  /** 화면에 줄 목록. 이름은 방 서버가 알려 준 값이라 다듬고, 열쇠에 관한 값은 넘기지 않아요. */
  list() {
    return this.pending().map((a) => {
      const { target, kind } = askPlace(a, a.kind === 'room' ? this.roomOf(a.targetId) : null);
      return { id: a.id, userId: a.userId, name: shown(a.name), email: shown(a.email, 120), target: shown(target), kind };
    });
  }

  add(ask) {
    this.push(this.list());
    if (ask.isDefault) return; // 기본 워크스페이스는 창을 띄우지 않고 목록에만 둬요
    this.fresh.add(ask.id);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.#next(), this.waitMs);
  }

  /** 요청이 거둬졌거나 다른 자리에서 답했어요: 떠 있는 창의 줄을 맞추고, 남은 것이 없으면 창을 닫아요. */
  settle() {
    const rows = this.list();
    if (this.open) {
      const left = rows.filter((r) => this.open.offered.has(r.id));
      if (!left.length) this.open.controller.abort();
      else if (left.length < this.open.offered.size) {
        this.open.offered = new Set(left.map((r) => r.id));
        this.update(this.open.controller.signal, askPeople(left)[0]);
      }
    }
    this.push(rows);
  }

  /** 설정의 줄에서 [확인]을 누름: 그 사람의 창을 다른 창 위에 바로 띄워요. 이미 떠 있으면(설정이 닫히기를 기다리는 중) 앞으로 가져와요.
   *  다른 사람의 창이 기다리고 있었으면 그 창은 거두고(목록에는 남음) 누른 사람부터 물어요. */
  show(userId) {
    if (this.open?.userId === userId) return this.promote(this.open.controller.signal);
    const person = askPeople(this.list()).find((p) => p.userId === userId);
    if (!person) return false;
    this.open?.controller.abort();
    this.#ask(person, true).catch(() => {});
    return true;
  }

  /** 로그아웃: 창과 기다리던 것을 거둬요. */
  clear() {
    clearTimeout(this.timer);
    this.fresh.clear();
    this.open?.controller.abort();
    this.push([]);
  }

  // 새로 온 요청이 있는 사람 하나를 물어요. 그 사람이 전에 미뤄 둔 것도 같은 창에 함께 보여요. userId 를 주면 그 사람만 이어서 물어요.
  #next(userId = null) {
    if (this.open) return;
    const rows = this.list();
    const first = rows.find((r) => this.fresh.has(r.id) && (userId === null || r.userId === userId));
    if (userId === null) for (const id of [...this.fresh]) if (!rows.some((r) => r.id === id && r.userId === first?.userId)) this.fresh.delete(id);
    if (first) this.#ask(askPeople(rows.filter((r) => r.userId === first.userId))[0]).catch(() => {});
  }

  async #ask(person, force = false) {
    const mine = { userId: person.userId, offered: new Set(person.places.map((p) => p.id)), controller: new AbortController() };
    for (const id of mine.offered) this.fresh.delete(id);
    this.open = mine;
    try {
      const { signal } = mine.controller;
      const r = await this.confirm({ message: viewAskText(person), person, signal, force });
      if (!signal.aborted && !r.dismissed) {
        const ids = r.ok ? (r.picked || []).filter((id) => mine.offered.has(id)) : [...mine.offered];
        const waiting = new Set(this.pending().map((a) => a.id));
        for (const id of ids) if (waiting.has(id)) this.answer(id, r.ok ? 'grant' : 'deny');
      }
    } finally {
      if (this.open === mine) this.open = null;
      this.push(this.list());
      this.#next(person.userId);
    }
  }
}
