// 도구의 로그인 토큰과 사람이 넣은 값. 파일 하나(secrets.bin, 0600)를 이 Mac 의 키체인 열쇠로 잠가 두고, 서버·기록·폰으로 보내지 않아요.
// 키체인을 쓸 수 없으면 저장하지 않고 알려요. 풀리지 않는 파일(다른 Mac 의 사본 등)은 지우지 않고 옆에 치워 둬요.
// 칸: { [도구 id]: { fields: { [이름]: 값 }, auth: { [MCP 이름]: { client, tokens, … } } } }
import { renameSync, rmSync } from 'node:fs';
import { t } from '../../core/i18n/index.mjs';
import { writeWhole } from '../aside.mjs';
import { safeBox } from '../keyStore.mjs';
import { localError } from '../localError.mjs';
import { readKept } from '../readKept.mjs';

export class ToolSecrets {
  constructor({ file, safeStorage }) { this.file = file; this.box = safeBox(safeStorage); this.data = null; this.broken = false; this.chain = Promise.resolve(); this.loading = null; }

  #load() { this.loading ??= this.#open().finally(() => { this.loading = null; }); return this.loading; }
  async #open() {
    if (this.data) return this.data;
    const raw = readKept(this.file);
    if (!raw) return (this.data = {});
    if (!(await this.box.available())) throw localError(t('main.tools.keychain'), { key: 'main.tools.keychain' });
    try { const v = JSON.parse(await this.box.open(raw)); if (v && typeof v === 'object') return (this.data = v); } catch { /* 아래 */ }
    this.broken = true;
    return {};
  }
  /** 도구 한 칸(읽지 못하면 빈 칸) */
  async get(id) { try { return structuredClone((await this.#load())[id] || {}); } catch { return {}; } }
  /** 칸 고치기(차례대로). fn(지금 값) → 새 값 | null(지움) */
  update(id, fn) {
    const run = this.chain.then(async () => {
      const d = await this.#load();
      const next = fn(structuredClone(d[id] || {}));
      if (!next && !d[id]) return;
      if (!(await this.box.available())) throw localError(t('main.tools.keychain'), { key: 'main.tools.keychain' });
      const all = { ...d };
      if (next) all[id] = next; else delete all[id];
      const sealed = await this.box.seal(JSON.stringify(all));
      if (this.broken) { try { renameSync(this.file, `${this.file}.broken`); } catch { /* 없음 */ } this.broken = false; }
      writeWhole(this.file, sealed);
      this.data = all;
    });
    this.chain = run.catch(() => {});
    return run;
  }
  wipe() { this.data = {}; rmSync(this.file, { force: true }); rmSync(`${this.file}.broken`, { force: true }); }
}
