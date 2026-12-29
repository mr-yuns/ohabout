// 가벼운 이벤트 도우미: node:events 의 EventEmitter 가운데 방 핵심이 쓰는 부분만 같은 동작으로 둡니다(브라우저에서도 돌게).
// - emit 은 붙인 순서대로 바로(동기로) 부르고, 받는 쪽이 던지면 그대로 위로 던집니다(뒤의 받는 쪽은 부르지 않음).
// - emit 하는 동안 붙이거나 떼어도 이번 emit 은 시작할 때의 목록으로 부릅니다.
// - 'error' 를 받는 쪽이 없을 때 던지는 동작은 두지 않았습니다(방 핵심은 'error' 이벤트를 쓰지 않음).
// 이 파일의 사본이 server/test/support/events.mjs 에 있습니다(방 서버 시험이 keys.mjs 사본과 함께 씀). 고치면 사본도 같게 맞춥니다.
export class Emitter {
  #listeners = new Map();

  on(name, fn) {
    const list = this.#listeners.get(name);
    if (list) list.push(fn);
    else this.#listeners.set(name, [fn]);
    return this;
  }

  addListener(name, fn) {
    return this.on(name, fn);
  }

  once(name, fn) {
    const wrapped = (...args) => {
      this.off(name, wrapped);
      return fn.apply(this, args);
    };
    wrapped.listener = fn;
    return this.on(name, wrapped);
  }

  // 같은 함수를 여러 번 붙였으면 마지막에 붙인 것 하나만 뗍니다(EventEmitter 와 같게).
  off(name, fn) {
    const list = this.#listeners.get(name);
    if (!list) return this;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      if (list[i] === fn || list[i].listener === fn) {
        list.splice(i, 1);
        break;
      }
    }
    if (!list.length) this.#listeners.delete(name);
    return this;
  }

  removeListener(name, fn) {
    return this.off(name, fn);
  }

  removeAllListeners(name) {
    if (name === undefined) this.#listeners.clear();
    else this.#listeners.delete(name);
    return this;
  }

  listenerCount(name) {
    return this.#listeners.get(name)?.length || 0;
  }

  emit(name, ...args) {
    const list = this.#listeners.get(name);
    if (!list) return false;
    for (const fn of [...list]) fn.apply(this, args);
    return true;
  }
}
