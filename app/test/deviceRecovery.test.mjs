import assert from 'node:assert/strict';
import test from 'node:test';
import { createDeviceRecovery } from '../core/account.mjs';
import { KDF_MIN_N } from '../core/e2ee.mjs';

const input = { email: 'test@example.invalid', code: '31415926', newPassword: 'recovery-pass-321', device: '새 Mac' };

function fixture() {
  let stage = 'waiting';
  let request;
  const requests = [];
  const expiresAt = new Date(Date.now() + 60000).toISOString();
  const api = async (_method, path, body) => {
    requests.push({ path, body });
    if (path.endsWith('device-request')) {
      request = body;
      return { requestId: 'synthetic-token', expiresAt };
    }
    if (path.endsWith('device-status')) {
      return stage === 'approved' ? { state: stage, proof: {
        publicKey: request.publicKey, signPublicKey: request.signPublicKey, expiresAt, requestId: 'synthetic-token', signature: 'synthetic-signature',
      } } : { state: stage };
    }
    if (path.endsWith('device-cancel')) return { ok: true };
    if (path.endsWith('finish')) return { token: 'synthetic-session', user: { id: 2 } };
    throw new Error('unexpected endpoint');
  };
  return { api, requests, setStage: next => { stage = next; } };
}

test('복구 요청은 공개 정보만 보낸 뒤 승인에 묶인 같은 새 키로 로그인한다', async () => {
  const fake = fixture();
  const ticket = await createDeviceRecovery(fake.api, input, { N: KDF_MIN_N });
  assert.deepEqual(Object.keys(fake.requests[0].body).sort(), ['carry', 'code', 'device', 'email', 'publicKey', 'signPublicKey']);
  assert.equal((await ticket.status()).state, 'waiting');
  await assert.rejects(ticket.finish(), { code: 'recovery_device_waiting' });
  assert.equal(fake.requests.filter(entry => entry.path.endsWith('finish')).length, 0);
  fake.setStage('approved');
  assert.equal((await ticket.status()).state, 'approved');
  const result = await ticket.finish();
  const submitted = fake.requests.at(-1).body;
  assert.equal(result.publicKey, fake.requests[0].body.publicKey);
  assert.equal(submitted.publicKey, submitted.replacementProof.publicKey);
  assert.equal(submitted.signPublicKey, submitted.replacementProof.signPublicKey);
  assert.equal(result.user.id, 2);
  assert.equal(result.privateKey.length, 32);
  assert.equal(result.privateKey.some(byte => byte !== 0), true);
  await assert.rejects(ticket.finish(), { code: 'recovery_device_expired' });
});

test('취소한 복구 요청은 승인 상태여도 완료할 수 없다', async () => {
  const fake = fixture();
  const ticket = await createDeviceRecovery(fake.api, input, { N: KDF_MIN_N });
  ticket.cancel();
  fake.setStage('approved');
  assert.equal((await ticket.status()).state, 'expired');
  await assert.rejects(ticket.finish(), { code: 'recovery_device_expired' });
  assert.equal(fake.requests.some(request => request.path.endsWith('finish')), false);
  assert.equal(fake.requests.some(request => request.path.endsWith('device-cancel')), true);
});
