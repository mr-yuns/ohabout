// app-server 한 개는 한 차례의 승인 처리기를 소유합니다. 개인 대화는 같은 세션의 프로세스를 재사용합니다.
const host = (scope = null) => ({ scope, threadId: '', server: null, chain: Promise.resolve(), jobs: 0, use: 0, retired: false });

export class CodexHosts {
  shared = host();
  personal = new Map();
  pruning = false;

  forThread(id) {
    if (id) for (const entry of this.personal.values()) if (entry.threadId === id) return entry;
    return this.shared;
  }

  /** 떠 있는 app-server 들 */
  servers() { return [...this.personal.values(), this.shared].map((entry) => entry.server).filter((s) => s?.proc); }

  forRun({ scope, foreign, threadId }) {
    const owner = this.forThread(threadId);
    if (owner !== this.shared || !scope || !foreign) return owner;
    if (!this.personal.has(scope)) this.personal.set(scope, host(scope));
    const entry = this.personal.get(scope);
    if (threadId) entry.threadId = threadId;
    return entry;
  }

  close(entry) {
    if (entry.scope) {
      if (this.personal.get(entry.scope) !== entry) return;
      this.personal.delete(entry.scope);
    } else {
      if (this.shared !== entry) return;
      this.shared = host();
    }
    entry.retired = true;
    entry.server?.stop();
    entry.server = null;
  }

  busy(entry) { return !!(entry.jobs || entry.server?.pending.size || entry.server?.exitWaiters.size || entry.server?.late?.size); }

  /** 다른 일(도는 차례·기다리는 요청·남은 보조 에이전트·백그라운드 터미널)이 하나도 없으면 그 프로세스를 내려요 → 내렸는지 */
  async stopIdle(server, hasBackground) {
    const entry = [...this.personal.values(), this.shared].find((x) => x.server === server);
    if (!entry || this.busy(entry)) return false;
    const use = entry.use;
    if (await hasBackground(server) || entry.retired || entry.server !== server || entry.use !== use || this.busy(entry)) return false;
    this.close(entry);
    return true;
  }

  // 최근에 쓰지 않은 프로세스는 정리합니다. 도는 차례·차례 뒤에도 도는 보조 에이전트(late)·곁 질문·셸·백그라운드 터미널은 유지합니다.
  async prune(idleMs, hasBackground, warmLimit = 4) {
    if (this.pruning) return;
    this.pruning = true;
    try {
      const entries = [...this.personal.values(), this.shared].sort((a, b) => (a.server?.lastUsed || 0) - (b.server?.lastUsed || 0));
      let warm = entries.filter(entry => entry.scope && !this.busy(entry)).length;
      for (const entry of entries) {
        if (entry.retired || this.busy(entry)) continue;
        const server = entry.server;
        if (server?.proc) {
          if (Date.now() - server.lastUsed < idleMs && (!entry.scope || warm <= warmLimit)) continue;
          const use = entry.use, lastUsed = server.lastUsed;
          if (await hasBackground(server)) continue;
          if (entry.retired || entry.server !== server || entry.use !== use || server.lastUsed !== lastUsed || this.busy(entry)) continue;
        }
        if (entry.scope) warm--;
        if (server || entry.scope) this.close(entry);
      }
    } finally {
      this.pruning = false;
    }
  }
}
