// Mac 의 계정 삭제 요청: 비밀번호 확인 → 서버 고유 번호에 서명 → 요청 기록을 먼저 남김 → 서버에 보냄 → 결과를 이 Mac 에 적용.
// 응답이 끊기면 같은 요청 번호로 결과만 다시 물어봅니다(비밀번호는 다시 받지 않음). Electron 없이 시험할 수 있게 바깥 동작은 모두 받아서 씁니다.
import { chmodSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { safeBox } from './keyStore.mjs';
import { authorDeletionText } from './e2ee.mjs';
import { t } from '../core/i18n/index.mjs';

export const DELETION_PATH = '/api/me/account-deletion';
const STATES = ['server_removed', 'processing', 'not_received'];

const err = (code, message) => Object.assign(new Error(message), { code });

/** 삭제 요청 기록이 가리키는 계정의 이름(계정 목록의 id 와 같은 모양) */
export const accountKey = (rec) => `${rec.base}\n${rec.userId}`;

/**
 * 앱을 켤 때 남은 삭제 요청의 결과를 먼저 확인할지: 저장된 로그인이 없거나 그 요청을 보낸 로그인일 때만.
 * 다른 계정의 저장된 로그인이 있으면 그 계정을 평소처럼 되살립니다(이 기록이 다른 계정의 자동 로그인을 막지 않게).
 */
export const shouldCheckOnStart = (rec, storedToken) => !!rec && (!storedToken || storedToken === rec.token);

/** 삭제를 보내는 중인 계정에 서버가 먼저 보내는 "계정 삭제됨" 로그인 끝남 알림은 응답을 받은 뒤 한 번에 처리하도록 미룹니다. */
export const deferUnauthorized = (reason, sendingKey, activeKey) => reason === 'account_deleted' && !!sendingKey && sendingKey === activeKey;

/**
 * 보낸 삭제 요청의 기록(요청 번호·그때의 로그인): 앱이 꺼졌다 켜져도 같은 번호로 결과를 물을 수 있게 이 Mac 의 앱 데이터 폴더에 둡니다.
 * 계정마다 파일 하나(0600). 값은 safeStorage 와 같은 모양의 잠금 도우미로 쓰며, Mac 에서는 파일 권한으로만 지킵니다.
 */
export class DeletionRecord {
  constructor({ dir, safeStorage }) {
    this.dir = dir;
    this.box = safeBox(safeStorage);
  }

  fileOf(key) { return join(this.dir, `${createHash('sha256').update(String(key)).digest('hex').slice(0, 24)}.bin`); }

  async #read(file) {
    try {
      const r = JSON.parse(await this.box.open(readFileSync(file)));
      if (typeof r?.requestId === 'string' && typeof r.token === 'string' && r.token && typeof r.serverUrl === 'string' && Number.isSafeInteger(r.userId) && r.userId > 0 && typeof r.base === 'string') return r;
    } catch { /* 기록이 없거나 읽을 수 없으면 보낸 요청이 없는 것으로 봅니다. */ }
    return null;
  }

  get(key) { return this.#read(this.fileOf(key)); }

  async list() {
    let names = [];
    try { names = readdirSync(this.dir).filter((n) => n.endsWith('.bin')); } catch { return []; }
    return (await Promise.all(names.map((n) => this.#read(join(this.dir, n))))).filter(Boolean);
  }

  async set(record) {
    const file = this.fileOf(accountKey(record));
    try {
      if (!(await this.box.available())) throw new Error('unavailable');
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      writeFileSync(file, await this.box.seal(JSON.stringify(record)), { mode: 0o600 });
      chmodSync(file, 0o600);
    } catch {
      this.clear(accountKey(record));
      throw err('deletion_unconfirmed', t('main.accountDeletion.couldntSafelySaveDeletion'));
    }
  }

  clear(key) {
    try { rmSync(this.fileOf(key), { force: true }); } catch { /* 이미 없음 */ }
  }
}

/**
 * @param {object} d
 * @param {{ get(key: string): Promise<object|null>, list(): Promise<object[]>, set(r: object): Promise<void>, clear(key: string): void }} d.record 요청 기록(계정별)
 * @param {() => ({ user: object, token: string, serverUrl: string, base: string, epoch: number|string } | null)} d.session 지금 로그인
 * @param {(r: { token: string, serverUrl: string }) => { api: Function }} d.connect 그 로그인으로 서버에 요청하는 연결(지금 연결과 따로)
 * @param {(api: Function, input: { email: string, currentPassword: string }) => Promise<string>} d.proof 비밀번호로 로그인용 값 만들기
 * @param {(text: string) => string} d.sign 이 계정의 서명 열쇠로 서명
 * @param {(record: object, result: object) => Promise<void>} d.endLocal 이 Mac 의 그 계정 자료·세션 정리(실패하면 던짐: 기록이 남아 다시 확인할 수 있음)
 * @param {(record: object) => void} [d.sending] 서버에 보내기 직전(그 계정의 "삭제 진행 중" 표시)
 * @param {(record: object) => void} [d.settled] 서버 답을 받았거나 보내기가 끝난 뒤
 * @param {(record: object, error: Error) => Promise<void>} [d.expired] 확인이 401 이었을 때: 저장된 로그인이 그 요청을 보낸 로그인이면 로그인만 끝냄(자료는 지우지 않음)
 */
export function createAccountDeletion({ record, session, connect, proof, sign, endLocal, sending = () => {}, settled = () => {}, expired = async () => {}, uuid = randomUUID }) {
  let busy = false;
  let last = null; // 마지막에 안 결과 { state }: 뒤에서 먼저 확인해 기록이 없어져도 로그인 화면이 물으면 그대로 말해요
  const pending = new Set(); // 응답을 아직 모르는 요청이 있는 계정들
  const exclusive = async (fn) => {
    if (busy) throw err('deletion_busy', t('main.accountDeletion.deletionRequestBeingProcessed'));
    busy = true;
    try { return await fn(); } finally { busy = false; }
  };
  const changed = (s) => { const now = session(); return !now || now.epoch !== s.epoch; };
  const currentKey = () => { const s = session(); return s ? accountKey({ base: s.base, userId: s.user.id }) : null; };

  async function apply(rec, result) {
    if (result?.requestId !== rec.requestId || !STATES.includes(result.state)) throw err('deletion_unconfirmed', t('main.accountDeletion.couldntConfirmResultDeletion'));
    const key = accountKey(rec);
    last = { state: result.state };
    if (result.state === 'not_received') {
      record.clear(key);
      pending.delete(key);
      return result;
    }
    await endLocal(rec, result);
    if (result.state === 'server_removed') { record.clear(key); pending.delete(key); }
    return result;
  }

  return {
    /** 앱을 켠 뒤 기록을 읽어 둡니다(이전에 응답을 받지 못한 요청이 있는지). */
    async load() {
      pending.clear();
      for (const rec of await record.list()) pending.add(accountKey(rec));
      return pending.size > 0;
    },
    /** key 를 주면 그 계정, 없으면 지금 로그인한 계정(로그인이 없으면 어느 계정이든) */
    pending: (key) => (key ? pending.has(key) : currentKey() ? pending.has(currentKey()) : pending.size > 0),
    /** 남아 있는 요청 기록들 */
    peek: () => record.list(),
    /** 이 앱을 켠 뒤 마지막에 안 결과(없으면 null) */
    last: () => last,

    delete: (currentPassword) => exclusive(async () => {
      const s = session();
      if (!s) throw err('locked', t('main.app.youveBeenSignedOut'));
      const key = accountKey({ base: s.base, userId: s.user.id });
      if (await record.get(key)) throw err('deletion_pending', t('main.accountDeletion.checkResultDeletionRequest'));
      const rec = { requestId: uuid(), serverUrl: s.serverUrl, base: s.base, token: s.token, userId: s.user.id };
      const connection = connect(rec);
      const loginKey = await proof((m, p, b) => connection.api(m, p, b), { email: s.user.email, currentPassword });
      const { serverId } = await connection.api('GET', '/api/health');
      if (changed(s)) throw err('session_changed', t('main.accountDeletion.accountChangedSoDeletion'));
      if (!serverId) throw err('deletion_unconfirmed', t('main.accountDeletion.couldntConfirmServerInformation'));
      const deletionSig = sign(authorDeletionText(serverId, s.user.id, rec.requestId));
      await record.set(rec);
      pending.add(key);
      if (changed(s)) {
        record.clear(key);
        pending.delete(key);
        throw err('session_changed', t('main.accountDeletion.accountChangedSoDeletion'));
      }
      sending(rec);
      try {
        let result;
        try {
          result = await connection.api('POST', DELETION_PATH, { requestId: rec.requestId, currentLoginKey: loginKey, deletionSig });
        } catch (e) {
          // 서버가 거절한 경우(비밀번호 틀림·넘겨야 할 권한)는 처음 화면으로 돌아갑니다. 응답이 끊겼으면 같은 번호를 남깁니다.
          if (e.status >= 400 && e.status < 500 && e.code !== 'not_room_server') { record.clear(key); pending.delete(key); }
          throw e;
        }
        return await apply(rec, result);
      } finally {
        settled(rec);
      }
    }),

    /** 남은 요청 기록 전부의 결과를 차례로 확인합니다(다른 계정이 로그인해 있어도). 못 한 것은 다음에 다시 합니다. 처리한 계정 수를 돌려줍니다. */
    async checkAll() {
      let done = 0;
      for (const rec of await record.list()) {
        try { if (await this.check(accountKey(rec))) done += 1; } catch { /* 지금 확인하지 못한 요청은 기록이 남아 다음에 다시 합니다. */ }
      }
      return done;
    },

    /** 응답이 끊긴 요청의 결과만 같은 요청 번호로 다시 묻습니다. key 를 주면 그 계정, 없으면 지금 계정(로그인이 없으면 남은 첫 기록). 기록이 없으면 null. */
    check: (key) => exclusive(async () => {
      const rec = key ? await record.get(key) : currentKey() ? await record.get(currentKey()) : (await record.list())[0];
      if (!rec) return null;
      let result;
      try {
        result = await connect(rec).api('POST', DELETION_PATH, { requestId: rec.requestId });
      } catch (e) {
        if (e.status !== 401 || e.code !== 'unauthorized') throw e;
        // 그 로그인이 이미 끝났어요. 서버는 요청을 받았다면 로그인이 끝나도 결과를 알려 주므로 대개 "요청이 닿지 않았고 로그인이 끝남"입니다.
        // 계정이 살아 있을 수 있어 자료는 지우지 않고 기록만 버립니다(저장된 로그인이 그 로그인이면 로그인만 끝냄). 실제로 삭제된 계정은 서버가 알려 줄 때 정상 경로로 정리됩니다.
        await expired(rec, e);
        last = { state: 'not_received' };
        record.clear(accountKey(rec));
        pending.delete(accountKey(rec));
        return null;
      }
      return apply(rec, result);
    }),
  };
}
