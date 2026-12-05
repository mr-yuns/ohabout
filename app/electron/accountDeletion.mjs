// Mac 의 계정 삭제 요청: 비밀번호 확인 → 서버 고유 번호에 서명 → 요청 기록을 먼저 남김 → 서버에 보냄 → 결과를 이 Mac 에 적용.
// 응답이 끊기면 같은 요청 번호로 결과만 다시 물어봅니다(비밀번호는 다시 받지 않음). Electron 없이 시험할 수 있게 바깥 동작은 모두 받아서 씁니다.
import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { safeBox } from './keyStore.mjs';
import { authorDeletionText } from './e2ee.mjs';

export const DELETION_PATH = '/api/me/account-deletion';
const STATES = ['server_removed', 'processing', 'not_received'];

const err = (code, message) => Object.assign(new Error(message), { code });

/** 보낸 삭제 요청의 기록(요청 번호·그때의 로그인): 앱이 꺼졌다 켜져도 같은 번호로 결과를 물을 수 있게 이 Mac 에 잠가 둡니다. */
export class DeletionRecord {
  constructor({ file, safeStorage }) {
    this.file = file;
    this.box = safeBox(safeStorage);
  }

  async get() {
    try {
      const r = JSON.parse(await this.box.open(readFileSync(this.file)));
      if (typeof r?.requestId === 'string' && typeof r.token === 'string' && r.token && typeof r.serverUrl === 'string' && Number.isSafeInteger(r.userId) && r.userId > 0 && typeof r.base === 'string') return r;
    } catch { /* 기록이 없거나 읽을 수 없으면 보낸 요청이 없는 것으로 봅니다. */ }
    return null;
  }

  async set(record) {
    try {
      if (!(await this.box.available())) throw new Error('unavailable');
      writeFileSync(this.file, await this.box.seal(JSON.stringify(record)), { mode: 0o600 });
      chmodSync(this.file, 0o600);
    } catch {
      this.clear();
      throw err('deletion_unconfirmed', '이 Mac에 삭제 요청을 안전하게 남기지 못해 요청을 보내지 않았어요.');
    }
  }

  clear() {
    try { rmSync(this.file, { force: true }); } catch { /* 이미 없음 */ }
  }
}

/**
 * @param {object} d
 * @param {{ get(): Promise<object|null>, set(r: object): Promise<void>, clear(): void }} d.record 요청 기록
 * @param {() => ({ user: object, token: string, serverUrl: string, base: string, epoch: number } | null)} d.session 지금 로그인
 * @param {(r: { token: string, serverUrl: string }) => { api: Function }} d.connect 그 로그인으로 서버에 요청하는 연결(지금 연결과 따로)
 * @param {(api: Function, input: { email: string, currentPassword: string }) => Promise<string>} d.proof 비밀번호로 로그인용 값 만들기
 * @param {(text: string) => string} d.sign 이 계정의 서명 열쇠로 서명
 * @param {(record: object, result: object) => Promise<void>} d.endLocal 이 Mac 의 그 계정 자료·세션 정리
 */
export function createAccountDeletion({ record, session, connect, proof, sign, endLocal, uuid = randomUUID }) {
  let busy = false;
  let pending = false; // 보낸 요청의 결과를 아직 모름(화면의 [삭제 결과 확인])
  const exclusive = async (fn) => {
    if (busy) throw err('deletion_busy', '삭제 요청을 처리하는 중이에요.');
    busy = true;
    try { return await fn(); } finally { busy = false; }
  };
  const changed = (s) => { const now = session(); return !now || now.epoch !== s.epoch; };

  async function apply(rec, result) {
    if (result?.requestId !== rec.requestId || !STATES.includes(result.state)) throw err('deletion_unconfirmed', '서버의 삭제 처리 결과를 확인하지 못했어요.');
    if (result.state === 'not_received') {
      await record.clear();
      pending = false;
      return result;
    }
    await endLocal(rec, result);
    if (result.state === 'server_removed') { await record.clear(); pending = false; }
    return result;
  }

  return {
    /** 앱을 켠 뒤 처음 한 번 기록을 읽어 둡니다(이전에 응답을 받지 못한 요청이 있는지). */
    async load() { pending = !!(await record.get()); return pending; },
    pending: () => pending,

    delete: (currentPassword) => exclusive(async () => {
      if (await record.get()) throw err('deletion_pending', '앞서 보낸 삭제 요청의 결과를 먼저 확인해 주세요.');
      const s = session();
      if (!s) throw err('locked', '로그인이 풀렸어요. 다시 로그인해 주세요.');
      const rec = { requestId: uuid(), serverUrl: s.serverUrl, base: s.base, token: s.token, userId: s.user.id };
      const connection = connect(rec);
      const loginKey = await proof((m, p, b) => connection.api(m, p, b), { email: s.user.email, currentPassword });
      const { serverId } = await connection.api('GET', '/api/health');
      if (changed(s)) throw err('session_changed', '계정이 바뀌어 삭제 요청을 보내지 않았어요.');
      if (!serverId) throw err('deletion_unconfirmed', '삭제 요청에 필요한 서버 정보를 확인하지 못했어요.');
      const deletionSig = sign(authorDeletionText(serverId, s.user.id, rec.requestId));
      await record.set(rec);
      pending = true;
      if (changed(s)) {
        await record.clear();
        pending = false;
        throw err('session_changed', '계정이 바뀌어 삭제 요청을 보내지 않았어요.');
      }
      let result;
      try {
        result = await connection.api('POST', DELETION_PATH, { requestId: rec.requestId, currentLoginKey: loginKey, deletionSig });
      } catch (e) {
        // 서버가 거절한 경우(비밀번호 틀림·넘겨야 할 권한)는 처음 화면으로 돌아갑니다. 응답이 끊겼으면 같은 번호를 남깁니다.
        if (e.status >= 400 && e.status < 500 && e.code !== 'not_room_server') { await record.clear(); pending = false; }
        throw e;
      }
      return apply(rec, result);
    }),

    /** 응답이 끊긴 요청의 결과만 같은 요청 번호로 다시 묻습니다. 기록이 없으면 null. */
    check: () => exclusive(async () => {
      const rec = await record.get();
      if (!rec) { pending = false; return null; }
      let result;
      try {
        result = await connect(rec).api('POST', DELETION_PATH, { requestId: rec.requestId });
      } catch (e) {
        if (e.status !== 401 || e.code !== 'unauthorized') throw e;
        // 그 로그인이 이미 끝났으면 서버가 지운 것도 접수 못 한 것도 아닌 상태: 기록을 버리고 로그인으로 돌아갑니다.
        await record.clear();
        pending = false;
        return null;
      }
      return apply(rec, result);
    }),
  };
}
