// DB 사본만으로는 새 가입 증명을 만들 수 없도록 HMAC 키를 DB와 분리합니다.
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { linkSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';

export function signupProofKey(dbPath, { create = true } = {}) {
  if (dbPath === ':memory:') return randomBytes(32);
  const path = dbPath + '.signup-grant.key';
  const read = () => {
    const key = readFileSync(path);
    return key.length === 32 ? key : null;
  };
  try { return read(); } catch (err) {
    if (!create || err.code !== 'ENOENT') return null;
  }
  // 완성된 파일만 공개하며, 함께 시작한 다른 서버가 만든 키를 덮어쓰지 않습니다.
  const tmp = path + '.' + randomUUID();
  try {
    writeFileSync(tmp, randomBytes(32), { flag: 'wx', mode: 0o600 });
    try { linkSync(tmp, path); } catch (err) { if (err.code !== 'EEXIST') throw err; }
    return read();
  } catch {
    return null;
  } finally {
    try { unlinkSync(tmp); } catch (err) { if (err.code !== 'ENOENT') console.warn('가입 증명 임시 파일 정리가 필요합니다.'); } // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  }
}

export function signupProof(key, phase, spaceId, user) {
  const tuple = ['ohabout/default-space/signup/v1', phase, spaceId, user.id, user.email, user.public_key, user.sign_public_key];
  return createHmac('sha256', key).update(JSON.stringify(tuple)).digest('hex');
}

export function matchesSignupProof(stored, expected) {
  return typeof stored === 'string' && /^[a-f0-9]{64}$/.test(stored) &&
    timingSafeEqual(Buffer.from(stored, 'hex'), Buffer.from(expected, 'hex'));
}
