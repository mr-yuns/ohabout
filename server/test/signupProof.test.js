import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signupProofKey, signupProof, matchesSignupProof } from '../src/signupProof.js';

test('기본 공간 가입 증명은 재시작 후에도 같은 DB·승인 단계·계정·최초 열쇠일 때만 일치한다', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-signup-proof-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'rooms.db');
  const user = { id: 7, email: 'member@example.test', public_key: 'first-public', sign_public_key: 'first-sign' };
  const key = signupProofKey(path);
  const proof = signupProof(key, 'active', 1, user);
  assert.equal(statSync(path + '.signup-grant.key').mode & 0o777, 0o600);
  const reopened = signupProofKey(path);
  assert.ok(matchesSignupProof(proof, signupProof(reopened, 'active', 1, user)));
  for (const args of [
    [reopened, 'pending', 1, user],
    [reopened, 'active', 2, user],
    [reopened, 'active', 1, { ...user, public_key: 'replacement' }],
    [reopened, 'active', 1, { ...user, sign_public_key: 'replacement' }],
    [reopened, 'active', 1, { ...user, id: 8 }],
    [signupProofKey(join(dir, 'other.db')), 'active', 1, user],
  ]) assert.equal(matchesSignupProof(proof, signupProof(...args)), false);
  writeFileSync(path + '.signup-grant.key', 'invalid');
  assert.equal(signupProofKey(path), null);
});
