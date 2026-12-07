// Google 토큰·OAuth 클라이언트·확인 위치를 이 Mac 키체인으로 잠가 두는 곳(서비스 봇 설계안 2.2·4.3 Google, 9절 PR 12).
// 파일 하나(앱 데이터 폴더의 google.bin, 0600)를 Electron safeStorage(macOS 키체인 열쇠)로 잠가요. 서버·로그로 보내지 않아요.
// 키체인을 쓸 수 없으면(basic_text 등) 저장하지 않고 연결을 막아요(code keychain).
// 계정마다(서버 범위 + ohabout 사용자 번호) 칸이 따로라 로그아웃·다른 계정으로 로그인해도 섞이지 않아요.
//   칸: { client: { clientId, clientSecret, testing }, token: { refreshToken, accessToken, accessExp, scopes, email, loginAt }, relogin, error, connId,
//         poll: { gmail: { historyId, lastPollAt, seen }, calendar: { lastPollAt, cals: { [id]: { syncToken, events } }, reminded, invited } } }
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { safeBox } from '../../keyStore.mjs';
import { t } from '../../../core/i18n/index.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code, friendly: true });

export class GoogleStore {
  /** @param {{ file: string, safeStorage: object }} o */
  constructor({ file, safeStorage }) {
    this.file = file;
    this.box = safeBox(safeStorage);
    this.data = null; // 푼 값(메모리)
    this.chain = Promise.resolve();
  }

  available() { return this.box.available(); }

  async #load() {
    if (this.data) return this.data;
    if (!existsSync(this.file)) { this.data = { v: 1, accounts: {} }; return this.data; }
    if (!(await this.box.available())) throw fail('keychain', t('main.store.googleConnectionsCantOpened'));
    try {
      const v = JSON.parse(await this.box.open(readFileSync(this.file)));
      this.data = v && typeof v === 'object' && v.accounts ? v : { v: 1, accounts: {} };
    } catch {
      // 다른 Mac 의 사본이거나 키체인 열쇠가 바뀌었으면 풀지 못해요: 새로 시작해요(다시 로그인)
      this.data = { v: 1, accounts: {} };
    }
    return this.data;
  }

  async #save() {
    if (!(await this.box.available())) throw fail('keychain', t('main.store.googleSignDetailsWerent'));
    const sealed = await this.box.seal(JSON.stringify(this.data));
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, sealed, { mode: 0o600 });
    try { chmodSync(tmp, 0o600); } catch {}
    renameSync(tmp, this.file);
  }

  /** 계정 칸 읽기(없으면 null) */
  async get(key) {
    const d = await this.#load();
    const v = d.accounts[key];
    return v ? structuredClone(v) : null;
  }

  /** 계정 칸 고치기(차례대로). fn(지금 값|null) → 새 값|null(null 이면 지움) */
  update(key, fn) {
    const run = this.chain.then(async () => {
      const d = await this.#load();
      const next = await fn(d.accounts[key] ? structuredClone(d.accounts[key]) : null);
      if (next === null) delete d.accounts[key]; else d.accounts[key] = next;
      await this.#save();
      return next ? structuredClone(next) : null;
    });
    this.chain = run.then(() => {}, () => {});
    return run;
  }

  /** 이 Mac 의 모든 Google 칸 지우기(앱 자료 지우기) */
  wipe() {
    this.data = { v: 1, accounts: {} };
    try { rmSync(this.file, { force: true }); } catch {}
  }
}
