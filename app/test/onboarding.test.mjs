// 처음 설정이 필요한가(core/onboarding.mjs): 새 계정 · 같은 기기 재로그인 · 새 기기 · 중간에 그만둠 · 키 없는 기존 계정 · 별도 창 · 승인 대기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAC_FLOWS, ONBOARDING_ENABLED, PHONE_FLOWS, accountAfter, accountUsed, cleanSetupMac, cleanSetupPhone, decideSetup, resumeProgress } from '../core/onboarding.mjs';

const done = { v: 1, profile: true, look: true, done: true, at: '2026-12-06T00:00:00.000Z' };
const now = new Date('2026-12-06T09:00:00.000Z');

test('기능 표지는 켜져 있어요', () => assert.equal(ONBOARDING_ENABLED, true));

test('Mac: 새 계정 → 전체(아무것도 적지 않고 기다림)', () => {
  const r = decideSetup({ where: 'mac', account: null, device: null, used: false, now });
  assert.deepEqual(r, { kind: 'full', flow: 'full', saveAccount: null, saveDevice: null });
  // 키는 있지만 아직 끝내지 않은 계정도 같아요
  assert.equal(decideSetup({ account: { v: 1, done: false }, device: null }).kind, 'full');
});

test('Mac: 같은 Mac 에서 다시 로그인 → 띄우지 않음', () => {
  const r = decideSetup({ account: done, device: { done: true, agents: true, notify: true } });
  assert.equal(r.kind, null);
  assert.equal(r.saveAccount, null);
});

test('Mac: 새 Mac 에서 끝낸 계정 → 이 Mac 에서 할 것만(device)', () => {
  const r = decideSetup({ account: done, device: null });
  assert.equal(r.kind, 'device');
  assert.equal(r.flow, 'device');
  assert.deepEqual(MAC_FLOWS.device, ['agents', 'notify', 'done']);
});

test('Mac: 중간에 그만둠 → 이어 하기(그 흐름 그대로), 계정이 그 사이 끝났으면 이 Mac 할 것만', () => {
  assert.deepEqual(decideSetup({ account: { v: 1, profile: true }, device: { flow: 'full', step: 'agents', quit: true } }).kind, 'resume');
  assert.equal(decideSetup({ account: { v: 1, profile: true }, device: { flow: 'full', step: 'agents', quit: true } }).flow, 'full');
  assert.equal(decideSetup({ account: done, device: { flow: 'full', step: 'agents', quit: true } }).flow, 'device');
  assert.equal(decideSetup({ account: done, device: { flow: 'device', step: 'notify', quit: true } }).flow, 'device');
});

test('Mac: 키 없는 기존 계정(방 있음) → 계정·이 Mac 모두 조용히 끝남으로 저장하고 띄우지 않음', () => {
  const r = decideSetup({ account: null, device: null, used: accountUsed({ rooms: 2 }), now });
  assert.equal(r.kind, null);
  assert.deepEqual(r.saveAccount, { v: 1, profile: true, look: true, done: true, at: '2026-12-06T09:00:00.000Z' });
  assert.equal(r.saveDevice.done, true);
});

test('기존 계정을 알아보는 기준: 방 · 테마 · 사진 · 직함 중 하나', () => {
  assert.equal(accountUsed({}), false);
  assert.equal(accountUsed({ rooms: 0, theme: { mode: 'system', accent: 'blue' }, photo: false, title: '  ' }), false);
  assert.equal(accountUsed({ rooms: 1 }), true);
  assert.equal(accountUsed({ theme: { mode: 'dark', accent: 'blue' } }), true);
  assert.equal(accountUsed({ theme: { mode: 'system', accent: 'green' } }), true);
  assert.equal(accountUsed({ photo: true }), true);
  assert.equal(accountUsed({ title: '백엔드' }), true);
});

test('Mac: 서버 설정을 받기 전 · 별도 창 · 초대 수락·승인 창·승인 대기 중에는 띄우지 않고 미룸', () => {
  assert.equal(decideSetup({ account: null, loaded: false }).kind, null);
  for (const busy of ['popout', 'invite', 'approval', 'overlay', 'device-approval']) assert.equal(decideSetup({ account: null, device: null, busy }).kind, null, busy);
  // 미루는 동안에도 기존 계정 표시는 적어 둬요(그래야 다음에 잘못 뜨지 않음)
  const r = decideSetup({ account: null, device: null, used: true, busy: 'invite', now });
  assert.equal(r.kind, null);
  assert.equal(r.saveAccount.done, true);
  // 미룬 것은 사라지지 않음: 막는 것이 없어지면 뜸
  assert.equal(decideSetup({ account: null, device: null, busy: false }).kind, 'full');
});

test('폰: 새 계정 → 전체, 끝낸 계정은 알림 안내만, 이미 정한 권한은 묻지 않음', () => {
  assert.equal(decideSetup({ where: 'phone', account: null, device: null, permission: 'prompt' }).kind, 'full');
  assert.equal(decideSetup({ where: 'phone', account: done, device: null, permission: 'prompt' }).kind, 'device');
  assert.deepEqual(PHONE_FLOWS.device, ['push']);
  for (const permission of ['granted', 'denied']) {
    const r = decideSetup({ where: 'phone', account: done, device: null, permission });
    assert.equal(r.kind, null);
    assert.equal(r.saveDevice.done, true);
    assert.equal(r.saveDevice.push, permission === 'granted');
  }
  assert.equal(decideSetup({ where: 'phone', account: done, device: { done: true }, permission: 'prompt' }).kind, null);
  // 권한을 아직 모르면(로그인 직후 확인 전) 기다림
  assert.equal(decideSetup({ where: 'phone', account: done, device: null, permission: '' }).kind, null);
  assert.equal(decideSetup({ where: 'phone', account: null, device: null, permission: '' }).kind, null);
  // 키 없는 기존 계정: 계정은 끝남으로 적고, 이 폰이 권한을 아직 묻지 않았다면 알림 안내만
  const r = decideSetup({ where: 'phone', account: null, device: null, used: true, permission: 'prompt', now });
  assert.equal(r.kind, 'device');
  assert.equal(r.saveAccount.done, true);
  const g = decideSetup({ where: 'phone', account: null, device: null, used: true, permission: 'granted', now });
  assert.equal(g.kind, null);
  assert.equal(g.saveAccount.done, true);
});

test('계정 전환: 계정마다 따로 판단해요(입력이 그 계정의 것이므로 결과도 따로)', () => {
  const a = decideSetup({ account: done, device: { done: true } });
  const b = decideSetup({ account: null, device: null });
  assert.equal(a.kind, null);
  assert.equal(b.kind, 'full');
});

test('이 기기 기록 정리와 이어 하기 진행', () => {
  assert.deepEqual(cleanSetupMac({ flow: 'x', step: 'nope', quit: 1, list: { done: [0, 0, 9, 'a', 2], closed: true } }), { v: 1, flow: 'full', step: '', quit: false, agents: false, notify: false, done: false, list: { done: [0, 2], closed: true, folded: false } });
  assert.deepEqual(cleanSetupPhone({ flow: 'device', step: 'push', quit: true, push: true }), { v: 1, flow: 'device', step: 'push', quit: true, push: true, done: false });
  assert.deepEqual(resumeProgress('full', 'agents'), { total: 5, done: 2, next: 'agents' });
  assert.deepEqual(resumeProgress('device', 'notify'), { total: 2, done: 1, next: 'notify' });
  assert.deepEqual(accountAfter(done, { done: false }, now), { v: 1, profile: true, look: true, done: false, at: '2026-12-06T09:00:00.000Z' });
});
