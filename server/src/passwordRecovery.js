import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export const RECOVERY_SECONDS = 600;
const DAY_MS = 864e5;
const HOUR_MS = 3600e3;
const MAX_TRACKED = 20_000;
const MAX_TRIES = 5;
const MAX_CODES = 5; // 메일 하나에 하루에 보내는 번호 수
const NOTICES_MAX = 3; // 인증번호 하나로 만든 요청을 알리는 횟수(폰 푸시와 Mac 알림이 같이 씀)

// 인증번호는 이 서버 프로세스의 메모리에서만 유효합니다. 백업이나 이전 빌드를 불러오면 번호를 다시 받아야 합니다.
// onDrop: 새 기기 요청이 사라질 때 부름(그 요청에 맡아 둔 옮길 것을 함께 비움, keyCarry.js).
// onChange(request, state, quiet): 새 기기 요청이 생기거나(waiting) 승인·거절되거나(approved·rejected) 사라질 때(gone) 부름. 로그인된 기기에 바로 알려요.
//   quiet: 화면만 다시 읽고 알림은 띄우지 않아요(같은 번호로 요청을 되풀이해 만들어 알림을 쏟는 것을 막음, NOTICES_MAX).
// self 인 요청: 로그인해 있는 기기가 인증번호까지 확인하고 스스로 승인하는 것(로그인한 채 하는 [본인 확인하기]). 승인할 다른 사람이 없어서
//   목록에도 넣지 않고 소식도 내지 않아요. 요청 번호는 그 기기만 알아요.
// 이메일만 아는 남이 기다리던 요청을 끊지 못하게: 요청이 있는 번호는 새 번호를 보내도 held 로 남겨 두고, 새 번호가 맞았을 때 끝내요. 틀린 번호를 다섯 번 넣어도
//   그 번호로 새 일을 못 할 뿐, 이미 만든 요청은 승인받아 마칠 수 있어요(요청 번호는 만든 기기만 알아요). 그 요청으로 마칠 때 틀린 것은 요청마다 따로 다섯 번까지 세요.
export function createPasswordRecovery(clock, { maxTracked = MAX_TRACKED, onDrop = () => {}, onChange = () => {} } = {}) {
  const secret = randomBytes(32);
  const addresses = new Map();
  const starts = new Map();
  const checks = new Map();
  const deviceRequests = new Map();
  const tell = (request, state, quiet) => { if (!request.self) onChange(request, state, quiet); };
  const digest = (values) => createHmac('sha256', secret).update(JSON.stringify(values)).digest();
  const emailKey = (email) => digest(['email', email]).toString('hex');
  const dropRequest = (id) => {
    const request = deviceRequests.get(id);
    if (!request) return;
    deviceRequests.delete(id);
    onDrop(request);
    if (request.status !== 'rejected') tell(request, 'gone');
  };
  const stamp = (user) => [user?.id, user?.login_hash, user?.sign_public_key, user?.is_admin, user?.org_admin];
  const sameUser = (challenge, user) => stamp(user).every((value, i) => value === challenge.stamp[i]);
  /** 이메일 칸에 아직 쓸 수 있는 번호가 있는지(하루 칸이 끝나도 번호와 그 요청은 10분을 채워요) */
  const holding = (entry, now) => [entry.challenge, entry.held].some((challenge) => challenge?.expires > now);
  /** 이 이메일의 살아 있을 수 있는 번호: 마지막에 보낸 것과, 요청이 걸려 있어 남겨 둔 앞 번호 */
  const challengesOf = (email) => { const entry = addresses.get(emailKey(email)); return [entry?.challenge, entry?.held].filter(Boolean); };

  const liveDeviceRequest = (request, user) => {
    if (!request) return false;
    const { challenge } = request;
    return challengesOf(request.email).includes(challenge) && challenge.expires > clock() && (!user || (user.status === 'active' && sameUser(challenge, user)));
  };

  // 표가 가득 차면 새 칸을 거절하지 않고(그러면 모두의 복구가 막혀요) 끝난 칸을 먼저 비우고, 그래도 차 있으면 가장 오래된 칸을 밀어내요.
  // 인증번호가 살아 있는 메일 칸은 되도록 남겨요. 끝난 칸 훑기는 표마다 1초에 한 번만 해요(몰려 오는 요청마다 다 훑지 않게).
  const swept = new Map();
  function makeRoom(map, now) {
    if (now - (swept.get(map) || 0) >= 1000) {
      swept.set(map, now);
      for (const [key, entry] of map) if (entry.until <= now && !holding(entry, now)) map.delete(key);
      if (map.size < maxTracked) return;
    }
    let scanned = 0;
    for (const [key, entry] of map) {
      if (!entry.challenge || entry.challenge.expires <= now || ++scanned > 100) { map.delete(key); return; }
    }
  }
  function windowEntry(map, key, now, window) {
    const current = map.get(key);
    if (current && current.until > now) return current;
    if (!current && map.size >= maxTracked) makeRoom(map, now);
    const fresh = { ...current, until: now + window, count: 0 }; // 세는 것만 처음부터
    map.delete(key);
    map.set(key, fresh);
    return fresh;
  }

  // 지금 막을 수 있는 번호들(살아 있고, 아직 거절하지 않았고, 그 뒤 비밀번호가 바뀌지 않음)
  const rejectable = (user) => challengesOf(user.email).filter((challenge) => !challenge.rejected && challenge.expires > clock() && sameUser(challenge, user));

  /** 번호를 확인하고, 맞으면 어느 번호인지(challenge)도 돌려줘요 */
  function verify(email, ip, user, code, requestId = '') {
    const now = clock();
    const limit = windowEntry(checks, ip, now, RECOVERY_SECONDS * 1000);
    if (!limit || limit.count >= 50) return { limited: true };
    limit.count += 1;

    const key = emailKey(email);
    const entry = addresses.get(key);
    const input = typeof code === 'string' && /^\d{8}$/.test(code.trim()) ? code.trim() : '';
    const hash = digest(['code', key, input]);
    const request = deviceRequests.get(requestId);
    const finishing = request?.status === 'approved' ? request : null; // 승인된 그 요청으로 마치는 중
    const usable = (challenge) => !!user && !!challenge && !challenge.rejected && challenge.expires > now && sameUser(challenge, user) &&
      (challenge.tries < MAX_TRIES || challenge === finishing?.challenge);
    const open = [entry?.challenge, entry?.held].map((challenge) => ({ challenge, match: timingSafeEqual(hash, challenge?.hash || digest(['unused'])) })).filter((x) => usable(x.challenge));
    const right = open.find((x) => x.match)?.challenge;
    if (!right) {
      for (const { challenge } of open) challenge.tries += 1;
      if (finishing && open.some((x) => x.challenge === finishing.challenge) && (finishing.tries += 1) >= MAX_TRIES) dropRequest(requestId);
      return { valid: false };
    }
    // 새로 받은 번호가 맞았으면 앞 번호와 그 요청은 여기서 끝나요. 맡아 둔 옮길 것도 함께 비우고, 보고 있던 화면이 다시 읽게 알려요.
    if (entry.held && right === entry.challenge) {
      const { deviceId } = entry.held;
      delete entry.held;
      dropRequest(deviceId);
    }
    return { valid: true, challenge: right };
  }

  return {
    canReject: (user) => rejectable(user).length > 0,
    /** spent: 이 이메일로 하루에 보낼 수 있는 번호를 다 씀. 계정이 있는지와 상관없이 세므로 그대로 알려도 돼요. */
    start(email, ip, user) {
      const now = clock();
      const limit = windowEntry(starts, ip, now, HOUR_MS);
      if (!limit || limit.count >= 30) return { limited: true };
      limit.count += 1;

      const key = emailKey(email);
      const entry = windowEntry(addresses, key, now, DAY_MS);
      if (entry.count >= MAX_CODES) return { spent: true };
      if (entry.sentAt !== undefined && now - entry.sentAt < 60e3) return {};
      entry.count += 1;
      entry.sentAt = now;
      if (!user) return {};

      // 앞 번호는 승인을 기다리거나 승인받은 요청이 걸려 있을 때만 남겨요
      const before = challengesOf(email);
      const kept = before.find(({ deviceId }) => { const request = deviceRequests.get(deviceId); return request?.status !== 'rejected' && liveDeviceRequest(request, user); });
      for (const challenge of before) if (challenge !== kept) dropRequest(challenge.deviceId);
      entry.held = kept;
      const code = String(randomInt(0, 1e8)).padStart(8, '0');
      entry.challenge = { hash: digest(['code', key, code]), expires: now + RECOVERY_SECONDS * 1000, tries: 0, stamp: stamp(user) };
      return { code };
    },
    /** 관리자가 임시 비밀번호를 만든 때: 이미 여러 번 받은 날이어도 한 번은 더 받을 수 있게 해요(번호 없이는 들어올 수 없으므로). 앞 번호는 비밀번호가 바뀌어 끝나 있어요. */
    allowOne(email) {
      const entry = addresses.get(emailKey(email));
      if (!entry) return;
      entry.count = Math.min(entry.count, MAX_CODES - 1);
      delete entry.sentAt;
    },
    /** requestId: 승인된 요청으로 마치는 중이면 그 번호. 틀린 횟수를 다 쓴 번호여도 그 요청만은 마칠 수 있어요. */
    check(...args) {
      const { limited, valid } = verify(...args);
      return limited ? { limited } : { valid };
    },
    deviceRequest(email, ip, user, code, keys, device = '', { carries = false, self = false } = {}) {
      const checked = verify(email, ip, user, code);
      if (checked.limited) return checked;
      if (!checked.valid) return { valid: false };
      const { challenge } = checked;
      if (challenge.deviceId) dropRequest(challenge.deviceId);
      if (deviceRequests.size >= maxTracked) return { limited: true };
      const requestId = randomBytes(32).toString('base64url');
      const request = {
        requestId, email, userId: user.id, publicKey: keys.publicKey, signPublicKey: keys.signPublicKey,
        device: String(device || '').slice(0, 60), // 부르는 쪽(server.js cleanDevice)이 로그인 기기 이름과 같게 정리해 넘겨요
        expiresAt: new Date(challenge.expires).toISOString(), challenge, status: 'waiting', proof: null, askedAt: clock(), tries: 0,
        carries, // 새 기기의 앱이 옮기기(keyCarry.js)를 아는지
        self,
      };
      challenge.deviceId = requestId;
      deviceRequests.set(requestId, request);
      // notify: 알림을 띄울지. 같은 인증번호로 되풀이해 알림을 쏟지 못하게 세 번까지만이고, 그 뒤로는 열어 둔 화면만 다시 읽어요.
      if (!self) challenge.notices = (challenge.notices || 0) + 1;
      const notify = !self && challenge.notices <= NOTICES_MAX;
      tell(request, 'waiting', !notify);
      return { valid: true, notify, request: { requestId, userId: request.userId, publicKey: request.publicKey, signPublicKey: request.signPublicKey, device: request.device, expiresAt: request.expiresAt } };
    },
    /** status: 'waiting'(답을 기다림) · 'approved'(승인했지만 새 기기가 아직 마치지 않음. 거둘 수 있어요) */
    deviceRequestsFor(user, status = 'waiting') {
      const request = challengesOf(user.email).map(({ deviceId }) => deviceRequests.get(deviceId))
        .find((r) => r?.status === status && !r.self && r.userId === user.id && liveDeviceRequest(r, user));
      if (!request) return [];
      const { requestId, userId, publicKey, signPublicKey, device, expiresAt, carries } = request;
      const waited = Math.max(0, clock() - request.askedAt); // 요청한 지 얼마나 됐는지(ms). 기기의 시계가 어긋나도 맞게 보이도록 때가 아니라 길이로 줘요
      return [{ requestId, userId, publicKey, signPublicKey, device, expiresAt, carry: carries, waited }];
    },
    /** 로그인한 기기가 옮길 것을 맡길 수 있는 요청(기다리는 중이거나 승인한 뒤). 아니면 null. */
    openRequest(requestId, user) {
      const request = deviceRequests.get(requestId);
      return request && liveDeviceRequest(request, user) && request.userId === user.id && request.status !== 'rejected' ? request : null;
    },
    /**
     * 새 기기가 옮길 것을 받는 요청(승인된 것만). 요청 번호는 그 기기와 이 계정만 아는 임의 값이에요.
     * userOf(번호): 지금 계정. 승인한 뒤 비밀번호를 바꿨거나 계정이 멈췄으면 옮길 것도 내주지 않아요.
     */
    approvedRequest(requestId, userOf) {
      const request = deviceRequests.get(requestId);
      return request?.status === 'approved' && liveDeviceRequest(request, userOf(request.userId) || {}) ? request : null;
    },
    deviceStatus(requestId, userOf) {
      const request = deviceRequests.get(requestId);
      if (!request || !liveDeviceRequest(request, userOf(request.userId) || {})) return { state: 'expired' };
      return { state: request.status, ...(request.status === 'approved' ? { proof: request.proof } : {}) };
    },
    cancelDeviceRequest(requestId) {
      dropRequest(requestId);
    },
    approveDeviceRequest(requestId, user, proof) {
      const request = deviceRequests.get(requestId);
      if (!liveDeviceRequest(request, user) || request.userId !== user.id || request.status !== 'waiting') return false;
      if (request.publicKey !== proof.publicKey || request.signPublicKey !== proof.signPublicKey || request.expiresAt !== proof.expiresAt) return false;
      request.status = 'approved';
      request.proof = proof;
      tell(request, 'approved');
      return true;
    },
    approvedDeviceRequest(requestId, user, proof) {
      const request = deviceRequests.get(requestId);
      return liveDeviceRequest(request, user) && request.userId === user.id && request.status === 'approved' &&
        request.proof.signature === proof.signature;
    },
    /**
     * 거절. 화면에 보인 요청이 아니라 이 계정의 지금 번호에 걸어요: 보는 사이 같은 번호로 요청을 다시 만들었거나 새 번호를 받았어도 모두 막혀요.
     * 승인한 뒤 새 기기가 마치기 전이면 승인도 거둬요. 막을 번호가 없으면(이미 끝남) false.
     */
    rejectDeviceRequest(user) {
      const challenges = rejectable(user);
      for (const challenge of challenges) {
        challenge.rejected = true; // 이 인증번호로는 기기 없는 재설정도 못 해요. 진짜 주인이면 새 번호를 받아요(QA PA7-04).
        const request = deviceRequests.get(challenge.deviceId);
        if (request && request.status !== 'rejected') {
          request.status = 'rejected';
          onDrop(request); // 옮길 것을 맡겨 둔 채 거뒀으면 바로 비워요
          tell(request, 'rejected');
        }
      }
      return challenges.length > 0;
    },
    consume(email) {
      const entry = addresses.get(emailKey(email));
      for (const { deviceId } of challengesOf(email)) dropRequest(deviceId);
      if (entry) { delete entry.challenge; delete entry.held; }
    },
    purge() {
      const now = clock();
      for (const [key, entry] of addresses) {
        if (entry.until <= now && !holding(entry, now)) addresses.delete(key);
        else for (const k of ['challenge', 'held']) if (entry[k]?.expires <= now) delete entry[k];
      }
      for (const map of [starts, checks]) {
        for (const [key, entry] of map) if (entry.until <= now) map.delete(key);
      }
      for (const [id, request] of deviceRequests) {
        if (!liveDeviceRequest(request)) dropRequest(id);
      }
    },
  };
}
