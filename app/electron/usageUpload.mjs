// 이 Mac 이 아는 에이전트 사용 한도를 계정에 남기기(계정 상태 aiUsage, 값·잠금은 core/accountUsage.mjs). Mac 이 꺼져 있어도 폰이 마지막 값을 보게 해요.
//   무엇을  받아 둔 값(remoteLimits.mjs kept)만 써요. 올리려고 CLI 를 부르지 않아요.
//   언제    값이 바뀌었을 때만, 많아도 5분에 한 번. 경고 기준이나 100% 를 새로 넘었으면(이 Mac 이 마지막으로 올린 값과 견줘) 바로. 앱을 끄거나 잠자기에 들어갈 때(flush)도 바로(짧게만 기다림).
//   두 대   서버가 더 새로 읽은 값을 남겨요(server.js putUsage). 다른 Mac 이 올린 값도 알아 두어, 같은 값이면 다시 올리지 않아요.
//   끄기    설정 "폰에서 쓰기"(remoteAi)가 꺼져 있으면 올리지 않고, 이 Mac 이 올린 값이면 지워요(다른 Mac 이 올린 것은 둠).
//   계정    stop() 이 세대(gen)를 올려요: 그 전에 시작한 일은 다음 요청을 보내지 않고, 그 전에 읽은 값은 다음 계정에 올리지 않아요.
// 시험: app/test/usageUpload.test.mjs
import { openUsage, sealUsage, usageCrossed, usageSignature, USAGE_SETTING } from '../core/accountUsage.mjs';

export const USAGE_UPLOAD_MS = 5 * 60e3;
export const USAGE_SETTLE_MS = 3e3; // 여러 플랫폼을 함께 읽을 때 한 번에 올리게 조금 모아요
export const USAGE_SETTLE_MAX_MS = 15e3; // 느린 조회를 기다리는 최대 시간
export const USAGE_FLUSH_MS = 1500; // 끌 때 기다리는 최대 시간
const PATH = `/api/me/settings/${USAGE_SETTING}`;

export class UsageUpload {
  /**
   * @param {object} o
   * @param {(method: string, path: string, body?: any) => Promise<any>} o.api
   * @param {() => object|null} o.me 내 열쇠(잠금이 풀려 있을 때) @param {() => string} o.device 이 Mac 의 기기 번호
   * @param {(since: number) => { at: number, data: object }|null} o.snapshot since 뒤에 읽어 받아 둔 한도와 읽은 시각
   * @param {() => boolean} o.busy 한도를 읽는 중인지 @param {() => boolean} o.enabled 설정 "폰에서 쓰기"
   * @param {() => boolean} o.online 로그인해 서버에 이어져 있는지
   */
  constructor({ api, me, device, snapshot, busy = () => false, enabled, online, now = Date.now, log = () => {} }) {
    Object.assign(this, { api, me, device, snapshot, busy, enabled, online, now, log });
    this.gen = 0;
    this.since = 0;
    this.#forget();
  }

  #forget() {
    clearTimeout(this.timer);
    this.timer = null;
    this.timerAt = 0;
    this.known = null; // 지금 계정에 있는 값 { sig, data, by, updatedAt }
    this.mine = null; // 이 Mac 이 마지막으로 올린 값: 새로 넘었는지는 이것과 견줘요(다른 Mac 의 값과 견주면 두 Mac 이 번갈아 넘어 5분을 지키지 못함)
    this.learned = false; // known 을 서버에서 확인했는지(이어질 때마다 다시)
    this.dirty = false; // 올려 볼 새 값이 있는지
    this.notedAt = 0;
    this.lastTry = 0;
    this.sent = ''; // 내가 올린 글(되돌아온 알림을 알아봄)
    this.refused = false; // 옛 서버(aiUsage 를 모름): 다시 이어질 때까지 보내지 않아요
    this.cleared = false; // 끈 뒤 지웠는지 확인을 마침
    this.working = 0;
    this.tail = Promise.resolve(); // 한 번에 하나씩
  }

  /** 한도를 새로 읽었거나 함께 올리는 설정(경고 기준·기본 플랫폼)이 바뀜 */
  note() {
    if (!this.enabled()) return;
    if (!this.dirty) this.notedAt = this.now();
    this.dirty = true;
    this.#plan(USAGE_SETTLE_MS);
  }

  /** 설정 "폰에서 쓰기"·경고 기준·기본 플랫폼이 바뀜 */
  settingsChanged() {
    if (this.enabled()) { this.cleared = false; this.note(); } else { this.dirty = false; this.#plan(0); }
  }

  /** 서버에 (다시) 이어짐: 끊긴 사이의 알림을 놓쳤을 수 있어 계정의 값을 다시 확인하고, 못 올린 것·못 지운 것을 마저 해요. */
  connected() {
    this.learned = false;
    this.refused = false;
    if (this.dirty || !this.enabled()) this.#plan(0);
  }

  /** 계정의 값이 바뀌었다는 알림 */
  onMessage(raw) {
    if (raw?.type !== 'settings.changed' || raw.key !== USAGE_SETTING) return;
    if (raw.value?.body && raw.value.body === this.sent) return;
    this.#learnt(raw);
  }

  /** 앱을 끄거나 잠자기에 들어감: 아직 올리지 못한 값을 지금 올려요. ms 가 지나면 기다리지 않아요. */
  flush(ms = USAGE_FLUSH_MS) {
    if (!this.dirty && !this.working) return Promise.resolve();
    let timer;
    const late = new Promise((done) => { timer = setTimeout(done, ms); });
    return Promise.race([this.#go(true), late]).finally(() => clearTimeout(timer));
  }

  /** 로그아웃·만료·계정 바꾸기 */
  stop() {
    this.gen += 1;
    this.since = this.now();
    this.#forget();
  }

  #plan(ms) {
    const at = this.now() + ms;
    if (this.timer && this.timerAt <= at) return;
    clearTimeout(this.timer);
    this.timerAt = at;
    this.timer = setTimeout(() => { this.timer = null; void this.#go(false); }, ms);
    this.timer.unref?.();
  }

  #go(force) {
    const gen = this.gen;
    this.working += 1;
    this.tail = this.tail.then(() => (gen === this.gen ? this.#run(force, gen) : null))
      .catch((e) => { if (gen === this.gen) { this.log(e); this.#plan(USAGE_UPLOAD_MS); } }) // 실패하면 다음 때에 다시
      .finally(() => { if (gen === this.gen) this.working -= 1; });
    return this.tail;
  }

  #learnt(entry) {
    const body = entry?.value?.body;
    const opened = body ? openUsage(body, this.me()) : null;
    this.known = body ? { sig: opened ? usageSignature(opened.data) : '', data: opened?.data || null, by: opened?.by || '', updatedAt: entry.updatedAt } : null;
    if (opened && opened.by === this.device()) this.mine = opened.data;
  }

  async #learn(gen) {
    const r = await this.api('GET', '/api/me/settings');
    if (gen !== this.gen) return false;
    this.#learnt(r?.settings?.[USAGE_SETTING]);
    this.learned = true;
    return true;
  }

  async #run(force, gen) {
    if (this.refused || !this.online() || !this.me()) return; // 이어지면 connected 가 다시 불러요
    if (!this.enabled()) { await this.#clear(gen); return; }
    if (!this.dirty) return;
    if (!force && this.busy() && this.now() - this.notedAt < USAGE_SETTLE_MAX_MS) { this.#plan(1000); return; }
    // 끄는 중에는 먼저 묻지 않고 바로 올려요(더 새로 읽은 값이 있으면 서버가 그것을 남김)
    if (!force && !this.learned && (!await this.#learn(gen) || !this.enabled())) return;
    const snap = this.snapshot(this.since);
    if (!snap) { this.dirty = false; return; }
    const sig = usageSignature(snap.data);
    if (this.known?.sig === sig) { this.dirty = false; this.mine = snap.data; return; }
    const wait = this.lastTry + USAGE_UPLOAD_MS - this.now();
    if (!force && this.lastTry && wait > 0 && !usageCrossed(this.mine, snap.data, this.now())) { this.#plan(wait); return; }
    this.dirty = false; // 올리는 사이에 또 읽으면 다시 켜져요
    this.lastTry = this.now();
    const body = sealUsage(snap.data, this.me(), { by: this.device(), at: snap.at });
    this.sent = body;
    let r;
    try {
      r = await this.api('PUT', PATH, { value: { body }, chosenAgo: Math.max(0, this.now() - snap.at) });
    } catch (e) {
      if (gen !== this.gen) return;
      if (e?.code === 'unknown_setting') { this.refused = true; return; }
      this.dirty = true;
      throw e;
    }
    if (gen !== this.gen) return;
    this.mine = snap.data;
    if (r?.stale) this.#learnt(r);
    else this.known = { sig, data: snap.data, by: this.device(), updatedAt: r?.updatedAt || '' };
  }

  // 꺼짐: 계정에 있는 값이 이 Mac 의 것(또는 이제 아무도 열 수 없는 것)이면 지워요.
  async #clear(gen) {
    this.dirty = false;
    this.mine = null;
    if (this.cleared || !await this.#learn(gen) || this.enabled()) return;
    if (this.known && (!this.known.by || this.known.by === this.device())) {
      const r = await this.api('PUT', PATH, { value: { body: '' }, baseUpdatedAt: this.known.updatedAt });
      if (gen !== this.gen) return;
      this.#learnt(r);
    }
    this.cleared = true;
  }
}
