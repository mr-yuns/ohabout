import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export const RECOVERY_SECONDS = 600;
const DAY_MS = 864e5;
const HOUR_MS = 3600e3;
const MAX_TRACKED = 20_000;
const MAX_TRIES = 5;

// 확인 번호는 이 서버 프로세스의 메모리에서만 유효합니다. 백업이나 이전 빌드를 불러오면 번호를 다시 받아야 합니다.
export function createPasswordRecovery(clock) {
  const secret = randomBytes(32);
  const addresses = new Map();
  const starts = new Map();
  const checks = new Map();
  const deviceRequests = new Map();
  const digest = (values) => createHmac('sha256', secret).update(JSON.stringify(values)).digest();
  const emailKey = (email) => digest(['email', email]).toString('hex');
  const stamp = (user) => [user?.id, user?.login_hash, user?.sign_public_key, user?.is_admin, user?.org_admin];

  const liveDeviceRequest = (request, user) => {
    if (!request) return false;
    const challenge = addresses.get(emailKey(request.email))?.challenge;
    return challenge === request.challenge && challenge.expires > clock() && challenge.tries < MAX_TRIES &&
      (!user || (user.status === 'active' && stamp(user).every((value, i) => value === challenge.stamp[i])));
  };

  function windowEntry(map, key, now, window) {
    const current = map.get(key);
    if (current && current.until > now) return current;
    if (!current && map.size >= MAX_TRACKED) return null;
    const fresh = { until: now + window, count: 0 };
    map.set(key, fresh);
    return fresh;
  }

  return {
    start(email, ip, user) {
      const now = clock();
      const limit = windowEntry(starts, ip, now, HOUR_MS);
      if (!limit || limit.count >= 30) return { limited: true };
      limit.count += 1;

      const key = emailKey(email);
      const entry = windowEntry(addresses, key, now, DAY_MS);
      if (!entry || entry.count >= 5 || (entry.sentAt !== undefined && now - entry.sentAt < 60e3)) return {};
      entry.count += 1;
      entry.sentAt = now;
      if (!user) return {};

      const code = String(randomInt(0, 1e8)).padStart(8, '0');
      entry.challenge = { hash: digest(['code', key, code]), expires: now + RECOVERY_SECONDS * 1000, tries: 0, stamp: stamp(user) };
      return { code };
    },
    check(email, ip, user, code) {
      const now = clock();
      const limit = windowEntry(checks, ip, now, RECOVERY_SECONDS * 1000);
      if (!limit || limit.count >= 50) return { limited: true };
      limit.count += 1;

      const key = emailKey(email);
      const challenge = addresses.get(key)?.challenge;
      const input = typeof code === 'string' && /^\d{8}$/.test(code.trim()) ? code.trim() : '';
      const match = timingSafeEqual(digest(['code', key, input]), challenge?.hash || digest(['unused']));
      if (!user || !challenge || challenge.expires <= now || challenge.tries >= MAX_TRIES ||
          !stamp(user).every((value, index) => value === challenge.stamp[index])) return { valid: false };
      if (match) return { valid: true };
      challenge.tries += 1;
      return { valid: false };
    },
    deviceRequest(email, ip, user, code, keys, device = '') {
      const checked = this.check(email, ip, user, code);
      if (checked.limited) return checked;
      if (!checked.valid) return { valid: false };
      const entry = addresses.get(emailKey(email));
      if (entry.challenge.deviceId) deviceRequests.delete(entry.challenge.deviceId);
      if (deviceRequests.size >= MAX_TRACKED) return { limited: true };
      const requestId = randomBytes(32).toString('base64url');
      const request = {
        requestId, email, userId: user.id, publicKey: keys.publicKey, signPublicKey: keys.signPublicKey,
        device: String(device || '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 120),
        expiresAt: new Date(entry.challenge.expires).toISOString(), challenge: entry.challenge, status: 'waiting', proof: null,
      };
      entry.challenge.deviceId = requestId;
      deviceRequests.set(requestId, request);
      return { valid: true, request: { requestId, userId: request.userId, publicKey: request.publicKey, signPublicKey: request.signPublicKey, device: request.device, expiresAt: request.expiresAt } };
    },
    deviceRequestsFor(user) {
      const request = deviceRequests.get(addresses.get(emailKey(user.email))?.challenge?.deviceId);
      if (request?.status !== 'waiting' || request.userId !== user.id || !liveDeviceRequest(request, user)) return [];
      const { requestId, userId, publicKey, signPublicKey, device, expiresAt } = request;
      return [{ requestId, userId, publicKey, signPublicKey, device, expiresAt }];
    },
    deviceStatus(requestId) {
      const request = deviceRequests.get(requestId);
      if (!liveDeviceRequest(request)) return { state: 'expired' };
      return { state: request.status, ...(request.status === 'approved' ? { proof: request.proof } : {}) };
    },
    cancelDeviceRequest(requestId) {
      deviceRequests.delete(requestId);
    },
    approveDeviceRequest(requestId, user, proof) {
      const request = deviceRequests.get(requestId);
      if (!liveDeviceRequest(request, user) || request.userId !== user.id || request.status !== 'waiting') return false;
      if (request.publicKey !== proof.publicKey || request.signPublicKey !== proof.signPublicKey || request.expiresAt !== proof.expiresAt) return false;
      request.status = 'approved';
      request.proof = proof;
      return true;
    },
    approvedDeviceRequest(requestId, user, proof) {
      const request = deviceRequests.get(requestId);
      return liveDeviceRequest(request, user) && request.userId === user.id && request.status === 'approved' &&
        request.proof.signature === proof.signature;
    },
    rejectDeviceRequest(requestId, user) {
      const request = deviceRequests.get(requestId);
      if (!liveDeviceRequest(request, user) || request.userId !== user.id || request.status !== 'waiting') return false;
      request.status = 'rejected';
      return true;
    },
    consume(email) {
      const entry = addresses.get(emailKey(email));
      if (entry?.challenge) {
        deviceRequests.delete(entry.challenge.deviceId);
        delete entry.challenge;
      }
    },
    purge() {
      const now = clock();
      for (const [key, entry] of addresses) {
        if (entry.until <= now) addresses.delete(key);
        else if (entry.challenge?.expires <= now) delete entry.challenge;
      }
      for (const map of [starts, checks]) {
        for (const [key, entry] of map) if (entry.until <= now) map.delete(key);
      }
      for (const [id, request] of deviceRequests) {
        if (!liveDeviceRequest(request)) deviceRequests.delete(id);
      }
    },
  };
}
