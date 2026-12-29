// 새 기기 로그인 요청을 로그인된 기기에서 보고 승인·거절하는 흐름(Mac 과 폰이 같이 씀).
//   · 화면에 보인 요청과 정확히 같은 요청만 승인해요(번호·기기 이름·끝나는 시각·새 열쇠). 화면이 떠 있는 사이 다른 요청으로 바뀌었으면 승인하지 않아요.
//   · 승인하기 전에 내 메모·봇 기억·지난 글의 열쇠를 새 기기로 옮길 것을 먼저 맡겨요(keyCarry.mjs). 맡기지 못하면 승인도 하지 않아요.
//   · 이 기기가 채널 열쇠를 다 읽지 못했으면 승인하지 않아요. 옮길 수 없는 채널이 있으면 몇 곳인지 먼저 알리고, 그래도 승인할지 사람이 정해요.
//   · 승인한 뒤 새 기기가 마치기 전에 메모 등을 고치면 서버가 알려 줘요(carry_stale). 같은 요청에만 다시 만들어 맡겨요.
//   · 로그인한 채 비밀번호를 새로 정할 때(renew)는 이 기기가 부탁하고 스스로 승인해요. 이메일 인증번호가 맞아야 하고, 다른 기기에는 보이지 않아요.
// Electron·Node 전용 API 를 쓰지 않아요(방 핵심의 규칙).
import { accountDeletionProof as loginKeyOf, createDeviceRecovery, keyReplacementProof } from './account.mjs';
import { E2eeError } from './e2ee.mjs';
import { sendCarry } from './keyCarry.mjs';
import { koT } from './i18n/index.mjs';

const shown = (code, key, params) => new E2eeError(code, koT(key, params), key, params);
// 이보다 먼 만료에는 서명하지 않아요. 오래 쓸 수 있는 승인을 서버가 받아 두지 못하게요. 서버의 만료는 10분이고, 이 기기의 시계가 조금 느려도 되게 넉넉히 둬요.
const EXPIRES_MAX_MS = 30 * 60e3;
const CARRY_TRIES = 3; // 다른 기기와 같은 때에 승인해 맡긴 것이 서로 지워졌을 때, 다시 해 보는 것까지 모두

const DEVICE_NAME_MAX = 30;
/** 새 기기가 알려 준 이름을 한 줄로 짧게. 이름 자리에 "안심하고 승인하세요" 같은 문장을 넣지 못하게 해요 */
export function shortDevice(name) {
  const all = [...String(name || '').replace(/\s+/g, ' ').trim()];
  return all.length > DEVICE_NAME_MAX ? `${all.slice(0, DEVICE_NAME_MAX - 1).join('')}…` : all.join('');
}

export class DeviceApproval {
  /**
   * @param {object} o
   * @param {(method:string, path:string, body?:object) => Promise<any>} o.api 로그인한 연결의 요청 함수
   * @param {import('./keys.mjs').KeyVault} o.vault
   * @param {() => (string|Promise<string>)} o.serverId 지금 서버의 번호(승인 서명에 묶임)
   * @param {() => Promise<void>} [o.flush] 올리지 못한 봇 기억·내 방식을 먼저 올려 봐요(실패해도 이어 감)
   * @param {(kind:string, error?:Error) => void} [o.log]
   * @param {(ms:number) => Promise<void>} [o.wait]
   * @param {{ minN?: number }} [o.kdf] 시험용
   */
  constructor({ api, vault, serverId, flush = async () => {}, log = () => {}, wait = (ms) => new Promise((done) => setTimeout(done, ms)), kdf = {} }) {
    this.api = api;
    this.vault = vault;
    this.serverId = serverId;
    this.flush = flush;
    this.log = log;
    this.wait = wait;
    this.kdf = kdf;
    this.seen = new Map(); // 화면에 보인 요청: 번호 → 서버가 그때 준 값
    this.approved = null; // 방금 승인한 요청(다시 만들어 맡길 때 씀)
    this.busy = false;
  }

  reset() {
    this.seen.clear();
    this.approved = null;
    this.busy = false;
  }

  async #read() {
    const out = await this.api('GET', '/api/me/key-replacement-requests');
    return { serverCarries: out?.carry === 1, requests: Array.isArray(out?.requests) ? out.requests : [], approved: Array.isArray(out?.approved) ? out.approved : [] };
  }

  /**
   * 화면에 보일 요청들.
   * device: 새 기기가 스스로 알려 준 이름(한 줄, 30자까지) · askedAt: 요청한 때(이 기기의 시계로 셈. 옛 서버면 0)
   * carry: 'all'(메모·봇 기억·지난 글을 함께 옮김) · 'some'(새 기기의 앱이 옛것이라 지난 글은 동료가 다시 건네야 함) · 'none'(서버가 옛것이라 못 옮김)
   */
  async list() {
    return (await this.view()).requests;
  }

  /** list 와, 승인했지만 새 기기가 아직 마치지 않은 요청(approved: 거둘 수 있음. 옛 서버면 비어 있음) */
  async view() {
    const { serverCarries, requests, approved } = await this.#read();
    // 같은 번호의 값이 나중에 달라지면(서버가 새 열쇠를 바꿔 말함) 처음 보인 값을 지켜, 승인할 때 어긋나게 둬요.
    this.seen = new Map(requests.map((r) => [r.requestId, this.seen.get(r.requestId) || { ...r, serverCarries }]));
    return {
      requests: requests.map(({ requestId, device, expiresAt, carry, waited }) => ({ requestId, device: shortDevice(device), expiresAt, askedAt: Number.isFinite(waited) ? Date.now() - waited : 0, carry: !serverCarries ? 'none' : carry ? 'all' : 'some' })),
      approved: approved.map(({ requestId, device, expiresAt }) => ({ requestId, device: shortDevice(device), expiresAt })),
    };
  }

  /**
   * 승인. id 는 화면에 보인 요청의 번호이고, 다시 읽은 요청이 보였던 것과 하나라도 다르면 recovery_device_expired 로 끝나요.
   * 요청은 그대로인데 만료가 이 기기의 시각과 맞지 않으면 recovery_device_clock(이 기기의 시각을 확인해 달라고 함).
   * 옮길 수 없는 채널이 있으면 승인하지 않고 recovery_carry_partial(lost: { rooms, alone })로 끝나요. 사람이 알고도 승인하기로 했으면 partial: true 로 다시 불러요.
   * @param {string} id @param {{ confirm?: (view:object) => Promise<boolean>, check?: () => void, partial?: boolean }} [o] check: 그사이 계정이 바뀌었으면 던지는 확인
   * @returns {Promise<{ approved: boolean, skipped?: number }>}
   */
  async approve(id, { confirm = null, check = () => {}, partial = false } = {}) {
    if (this.busy) throw shown('recovery_device_busy', 'core.account.deviceBusy');
    this.busy = true;
    try {
      const me = this.vault.me;
      const before = this.seen.get(id);
      const { serverCarries, requests } = await this.#read();
      const serverId = await this.serverId();
      const now = requests.find((r) => r.requestId === id);
      let fresh = true; // 방금 서버에서 읽은 요청인지. 그때부터 만료가 맞지 않으면 요청이 끝난 것이 아니라 이 기기의 시계가 어긋난 것이에요
      const same = () => {
        check();
        const ok = !!before && !!now && !!serverId && this.vault.me === me && !!me?.signKey && now.userId === me.userId && now.serverId === serverId &&
          ['publicKey', 'signPublicKey', 'device', 'expiresAt', 'carry'].every((k) => now[k] === before[k]) && serverCarries === before.serverCarries;
        const left = ok ? Date.parse(now.expiresAt) - Date.now() : NaN;
        if (left > 0 && left <= EXPIRES_MAX_MS) return;
        throw ok && fresh ? shown('recovery_device_clock', 'core.account.deviceClock') : shown('recovery_device_expired', 'core.account.requestGone');
      };
      same();
      fresh = false;
      const carry = !serverCarries ? 'none' : now.carry ? 'all' : 'some';
      if (confirm && !(await confirm({ requestId: id, device: now.device, expiresAt: now.expiresAt, carry }))) return { approved: false };
      same();
      let skipped = 0, rooms = 0;
      if (serverCarries) {
        await this.flush().catch((e) => this.log('flush', e));
        await this.#settle();
        same();
        for (let n = 1; ; n += 1) {
          try {
            ({ skipped } = await sendCarry(this.api, { vault: this.vault, request: now, serverId, check: same, lost: (lost) => {
              rooms = lost.rooms;
              if (!partial) throw Object.assign(shown('recovery_carry_partial', lost.alone ? 'core.account.carryPartialAlone' : 'core.account.carryPartial', { n: lost.rooms, alone: lost.alone }), { lost });
            } }));
            break;
          } catch (e) {
            // 서버는 요청 하나에 맡긴 것 하나만 둬서, 내 다른 기기가 같은 요청을 함께 승인하면 서로의 것이 지워져요. 기기마다 다르게 쉬고 다시 해요.
            if (e?.code !== 'bad_carry' || n >= CARRY_TRIES) throw e;
            await this.wait(n * (300 + Math.random() * 2700));
            same();
            if (await this.#approvedBy(id)) return { approved: true };
          }
        }
      }
      try { await keyReplacementProof(this.api, { ...now, signKey: me.signKey }); } catch (e) {
        if (e?.status === 409 && (await this.#approvedBy(id).catch(() => false))) return { approved: true };
        throw e;
      }
      this.approved = { request: now, serverId, me, rooms };
      return { approved: true, skipped };
    } finally {
      this.busy = false;
    }
  }

  /**
   * 로그인한 채 비밀번호를 새로 정하기([본인 확인하기]). 예전 열쇠를 이 기기가 가지고 있으니 내 메모·봇 기억·채널 열쇠를 새 열쇠로 옮긴 뒤에 바꿔요.
   * 옮기지 못하면 아무것도 바꾸지 않고 던져요. 이 기기가 지금도 열지 못하는 채널은 옮기지 않고, 마친 뒤 구성원의 앱이 다시 열어요.
   * @param {Function} api 로그인 없이 묻는 요청 함수(마칠 때 서버가 지금 로그인을 끊어도 답을 받게)
   * @param {{ email: string, code: string, newPassword: string }} input @param {object} [options] account.mjs createDeviceRecovery 의 것 + check: 그사이 계정이 바뀌었으면 던지는 확인
   * @returns {Promise<object>} 새 로그인(account.mjs 의 재설정과 같은 모양)
   */
  async renew(api, input, { check = () => {}, ...options } = {}) {
    if (this.busy) throw shown('recovery_device_busy', 'core.account.deviceBusy');
    this.busy = true;
    let recovery = null;
    try {
      const me = this.vault.me, serverId = await this.serverId();
      const same = () => {
        check();
        if (!me?.signKey || !serverId || this.vault.me !== me) throw shown('recovery_device_expired', 'core.account.requestEnded');
      };
      const settle = async () => {
        await this.flush().catch((e) => this.log('flush', e));
        await this.#settle();
        same();
      };
      let request = null;
      const carry = () => sendCarry(this.api, { vault: this.vault, request, serverId, check: same });
      await settle();
      recovery = await createDeviceRecovery(api, input, {
        ...options,
        // 새 열쇠는 방금 이 기기가 만든 것이에요. 서버가 돌려준 값이 아니라 보낸 값으로 옮기고 서명해요.
        ask: async ({ code, ...keys }) => {
          const ticket = await this.api('POST', '/api/me/key-replacement-self', { code, ...keys });
          request = { requestId: ticket?.requestId, expiresAt: ticket?.expiresAt, publicKey: keys.publicKey, signPublicKey: keys.signPublicKey };
          return ticket;
        },
        recarry: async () => { await settle(); await carry(); },
        mustCarry: true,
        remembered: async () => ({ trust: {}, publicKey: me.publicKey, signPublicKey: me.signPublicKey }), // 옮길 것을 맡긴 기기가 바로 이 기기예요(keyCarry.mjs takeCarry)
      });
      if (Date.parse(request.expiresAt) - Date.now() > EXPIRES_MAX_MS) throw shown('recovery_device_clock', 'core.account.deviceClock');
      await carry();
      await keyReplacementProof(this.api, { ...request, serverId, userId: me.userId, signKey: me.signKey });
      same();
      return await recovery.finish();
    } catch (e) {
      recovery?.cancel();
      throw e;
    } finally {
      this.busy = false;
    }
  }

  // 내 다른 기기가 그사이 이 요청을 승인했는지
  async #approvedBy(id) { return (await this.#read()).approved.some((r) => r.requestId === id); }

  // 채널 열쇠를 지금 것까지 맞춰요. 다 읽지 못한 채 승인하면 읽지 못한 채널이 옮겨지지 않으니, 되지 않으면 승인하지 않아요.
  async #settle() {
    try { await this.vault.sync(); } catch (e) {
      this.log('sync', e);
      throw shown('recovery_carry_unready', 'core.account.carryUnready');
    }
    // [나중에]를 눌러 둔 구성원 목록 물음이 남아 있으면 지금 다시 물어요. 답하기 전에는 몇 번을 눌러도 옮길 수 없어요
    if (this.vault.trustBroken) this.vault.emit?.('trust-broken', this.vault.trustProblem);
    if (this.vault.trustBroken || this.vault.syncHeld) throw shown('recovery_carry_unready', 'core.account.carryUnready');
  }

  /**
   * 거절. 이미 승인했지만 새 기기가 마치기 전이면 승인도 거둬요.
   * 최근에 거절한 적이 있으면 서버가 지금 비밀번호를 달라고 해요(password_required). 훔친 기기로 주인을 계속 막지 못하게요.
   * 비밀번호는 서버로 보내지 않고 로그인용 값만 만들어 보내요.
   */
  async reject(id, login = null) {
    const currentLoginKey = login?.password ? await loginKeyOf(this.api, { email: login.email, currentPassword: login.password }, this.kdf) : undefined;
    const out = await this.api('POST', '/api/me/key-replacement-reject', { requestId: id, ...(currentLoginKey ? { currentLoginKey } : {}) });
    if (this.approved?.request.requestId === id) this.approved = null;
    return out;
  }

  /** 서버의 실시간 소식. 내가 승인한 요청의 옮길 것이 그사이 바뀌었으면 다시 만들어 맡겨요. 다른 요청이면 아무것도 하지 않아요. */
  async onServerMessage(msg) {
    const a = this.approved;
    if (msg?.type !== 'key.replacement' || msg.state !== 'carry_stale' || !a || a.request.requestId !== msg.requestId || a.running) return false;
    const check = () => {
      if (this.approved !== a || this.vault.me !== a.me || Date.parse(a.request.expiresAt) <= Date.now()) throw shown('recovery_device_expired', 'core.account.requestGone');
    };
    a.running = true;
    try {
      check();
      await this.#settle();
      check();
      // 승인할 때 알린 것보다 더 많이 빠지면 보내지 않아요(그대로 두면 새 기기가 마치지 못하고, 다시 요청할 수 있어요).
      await sendCarry(this.api, { vault: this.vault, request: a.request, serverId: a.serverId, check, lost: ({ rooms }) => {
        if (rooms > a.rooms) throw shown('recovery_carry_unready', 'core.account.carryUnready');
      } });
      return true;
    } catch (e) {
      this.log('carry', e);
      return false;
    } finally {
      a.running = false;
    }
  }
}
