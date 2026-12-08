import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';

const settings = readKoSource(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8');
const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');

test('Mac 설정에 기존 신뢰 기기 복구 승인 흐름을 제공한다', () => {
  assert.match(settings, /새 기기 로그인 요청/);
  assert.match(settings, /keyReplacementRequests/);
  assert.match(settings, /keyReplacementApprove/);
  assert.match(settings, /keyReplacementReject/);
  assert.match(settings, /본인이 직접 시작한 경우에만 승인/);
  assert.doesNotMatch(settings, /fingerprint/);
});

test('복구 승인 IPC는 메인 프로세스의 현재 서명 키를 사용한다', () => {
  assert.match(preload, /keyReplacementRequests/);
  assert.match(preload, /keyReplacementApprove/);
  assert.match(preload, /keyReplacementReject/);
  assert.match(main, /account\.keyReplacementProof\(conn\.api\.bind\(conn\)/);
  assert.match(main, /signKey: me\.signKey/);
  assert.match(main, /dialog\.showMessageBox\(parent, options\)/);
});
