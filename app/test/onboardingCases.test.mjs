// 처음 설정 통합 시험: 서버 설정(settings)·설정 맞추기(settingsSync)·판단(onboarding)을 App.jsx·MobileApp.jsx 와 같은 순서로 이어
// 새 계정 · 기존 계정(키 없음) · 새 Mac 에서 기존 계정 · 폰 처음 로그인 · 계정 전환 · 첫 로그인 전에 방이 생긴 새 계정 · 초대 창으로 미뤄진 채 재시작, 경우가 기대대로 뜨거나 안 뜨는지 고정합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanSetting } from '../core/settings.mjs';
import { planSync } from '../core/settingsSync.mjs';
import { readFileSync } from 'node:fs';
import { MAC_FLOWS, accountAfter, accountChanged, cleanSetupMac, cleanSetupPhone, decideSetup } from '../core/onboarding.mjs';

// 서버: 계정마다 설정 값과 방 수
const world = () => ({ settings: new Map(), rooms: new Map(), users: new Map() });
const serverOf = (w, id) => Object.fromEntries([...(w.settings.get(id) || new Map())].map(([k, v]) => [k, { value: v, updatedAt: '2026-12-06T00:00:00.000Z' }]));
const putServer = (w, id, key, value) => { const m = w.settings.get(id) || new Map(); m.set(key, cleanSetting(key, value).value); w.settings.set(id, m); };
// 서버는 가입할 때 onboarding { done: false } 를 함께 저장해요(legacy: 그 기능 전에 만든 기존 계정 = 키 없음).
const user = (w, id, { legacy = false, ...extra } = {}) => { w.users.set(id, { id, photoV: 0, title: '', ...extra }); if (!legacy) putServer(w, id, 'onboarding', { done: false }); return id; };

// 기기(Mac·폰): 계정별 서버 설정 사본(prefs)과 이 기기 기록
const device = (kind) => ({ kind, prefs: new Map(), rec: new Map(), perm: kind === 'phone' ? 'prompt' : '' });

/** 로그인해서 서버 설정을 받고(lib/sharedPrefs.js load) 처음 설정을 판단한 결과(App.jsx 와 같은 순서) */
function login(w, dev, id, { busy = false } = {}) {
  const local = dev.prefs.get(id) || {};
  const plan = planSync({ server: serverOf(w, id), local });
  const prefs = { ...local, ...plan.apply };
  for (const [k, v] of Object.entries(plan.upload)) putServer(w, id, k, v);
  dev.prefs.set(id, prefs);
  const d = decideSetup({
    where: dev.kind, account: prefs.onboarding ?? null, device: dev.rec.get(id) ?? null, loaded: true, permission: dev.perm,
    busy,
  });
  // 조용히 적는 것(키 없는 기존 계정)과 서버 올리기
  if (d.saveAccount) { prefs.onboarding = d.saveAccount; putServer(w, id, 'onboarding', d.saveAccount); }
  if (d.saveDevice) dev.rec.set(id, d.saveDevice);
  return d;
}
/** 처음 설정을 끝까지 함(Onboarding.jsx·Setup.jsx 가 [끝]에서 적는 것) */
function finish(w, dev, id, flow) {
  const prefs = dev.prefs.get(id) || {};
  if (flow === 'full') { prefs.onboarding = accountAfter(prefs.onboarding, { profile: true, look: true, done: true }); putServer(w, id, 'onboarding', prefs.onboarding); dev.prefs.set(id, prefs); }
  dev.rec.set(id, (dev.kind === 'mac' ? cleanSetupMac : cleanSetupPhone)({ ...(dev.rec.get(id) || {}), flow, done: true }));
}

test('① 새 계정: 처음 설정 전체가 뜨고, 끝낸 뒤 같은 Mac 에서 다시 로그인하면 안 뜸', () => {
  const w = world(); const mac = device('mac'); const a = user(w, 1);
  const first = login(w, mac, a);
  assert.equal(first.kind, 'full');
  assert.deepEqual(MAC_FLOWS[first.flow], ['welcome', 'profile', 'look', 'agents', 'bot', 'notify', 'done']);
  finish(w, mac, a, 'full');
  assert.equal(serverOf(w, a).onboarding.value.done, true); // 서버에 계정 진행이 저장됨
  assert.equal(login(w, mac, a).kind, null);
});

test('② 기존 계정(서버에 키 없음): 방 수·테마·사진·직함과 상관없이 안 뜨고, 계정·이 Mac 이 끝남으로 저장됨', () => {
  const w = world(); const mac = device('mac'); const a = user(w, 2, { legacy: true }); w.rooms.set(a, 3);
  const r = login(w, mac, a);
  assert.equal(r.kind, null);
  assert.equal(serverOf(w, a).onboarding.value.done, true);
  assert.equal(mac.rec.get(a).done, true);
  assert.equal(login(w, mac, a).kind, null);
  // 다이렉트 메시지만 있는 오래된 계정(방 수 0, 직함·사진·테마 없음)도 기존 계정
  const dm = user(w, 3, { legacy: true });
  assert.equal(login(w, device('mac'), dm).kind, null);
  assert.equal(serverOf(w, dm).onboarding.value.done, true);
  // 방이 하나도 없는 오래된 계정
  const empty = user(w, 4, { legacy: true }); w.rooms.set(empty, 0);
  const em = device('mac');
  assert.equal(login(w, em, empty).kind, null);
  assert.equal(em.rec.get(empty).done, true);
});

test('③ 새 Mac 에서 기존 계정: 프로필·화면은 건너뛰고 이 Mac 에서 할 것(에이전트·알림)만', () => {
  const w = world(); const macA = device('mac'); const macB = device('mac'); const a = user(w, 5);
  assert.equal(login(w, macA, a).kind, 'full');
  finish(w, macA, a, 'full');
  const r = login(w, macB, a); // 다른 Mac: 서버에 계정 진행이 있음
  assert.equal(r.kind, 'device');
  assert.deepEqual(MAC_FLOWS[r.flow], ['agents', 'notify', 'done']);
  // 그만두면 이어 하기, 끝내면 안 뜸
  macB.rec.set(a, cleanSetupMac({ flow: 'device', step: 'notify', quit: true }));
  assert.equal(login(w, macB, a).kind, 'resume');
  finish(w, macB, a, 'device');
  assert.equal(login(w, macB, a).kind, null);
  assert.equal(login(w, macA, a).kind, null); // 처음 Mac 은 그대로 안 뜸
});

test('④ 폰 처음 로그인: 새 계정은 알림 안내 뒤 프로필·화면·알림, 끝낸 계정은 알림 안내만, 이미 정한 권한은 묻지 않음', () => {
  const w = world(); const phone = device('phone'); const a = user(w, 6);
  const r = login(w, phone, a);
  assert.equal(r.kind, 'full');
  finish(w, phone, a, 'full');
  // 같은 계정으로 다른 폰: 계정은 끝났으니 알림 안내만
  const other = device('phone');
  const d = login(w, other, a);
  assert.equal(d.kind, 'device');
  // 알림 권한을 이미 정한 폰(허용·거절)은 묻지 않고 이 폰도 끝남으로 적음
  for (const perm of ['granted', 'denied']) {
    const p = device('phone'); p.perm = perm;
    assert.equal(login(w, p, a).kind, null, perm);
    assert.equal(p.rec.get(a).done, true);
  }
  // 로그인 직후 권한 확인 전에는 기다림
  const wait = device('phone'); wait.perm = '';
  assert.equal(login(w, wait, a).kind, null);
  assert.equal(wait.rec.has(a), false);
  // 방이 있는 기존 계정(키 없음): 폰에서도 조용히 끝남 저장, 권한을 아직 묻지 않은 새 폰이면 알림 안내만
  const b = user(w, 7, { legacy: true }); w.rooms.set(b, 1);
  const bp = device('phone');
  assert.equal(login(w, bp, b).kind, 'device');
  assert.equal(serverOf(w, b).onboarding.value.done, true);
});

test('⑤ 계정 전환: 계정마다 따로 판단해요(한 계정이 끝났어도 다른 계정은 새로)', () => {
  const w = world(); const mac = device('mac'); const a = user(w, 8); const b = user(w, 9);
  assert.equal(login(w, mac, a).kind, 'full');
  finish(w, mac, a, 'full');
  assert.equal(login(w, mac, a).kind, null);
  assert.equal(login(w, mac, b).kind, 'full'); // 이 Mac 에 처음 로그인하는 새 계정
  assert.equal(login(w, mac, a).kind, null); // 돌아와도 a 는 그대로
  // 별도 창·초대 수락·승인 창이 열려 있으면 뒤로 미루고, 닫히면 뜸
  assert.equal(login(w, mac, b, { busy: 'invite' }).kind, null);
  assert.equal(login(w, mac, b, { busy: false }).kind, 'full');
});

test('⑥ 첫 로그인 전에 채널에 추가된 새 계정: 방이 이미 있어도 키가 있으므로 처음 설정이 뜸', () => {
  const w = world(); const mac = device('mac'); const a = user(w, 10); w.rooms.set(a, 2); w.users.get(a).title = '백엔드';
  const r = login(w, mac, a);
  assert.equal(r.kind, 'full');
  assert.equal(r.saveAccount, null);
  assert.equal(serverOf(w, a).onboarding.value.done, false);
});

test('⑦ 초대 수락 창으로 미뤄진 채 앱을 다시 켜도 새 계정은 사라지지 않고, 창이 닫히면 뜸', () => {
  const w = world(); const mac = device('mac'); const a = user(w, 11);
  assert.equal(login(w, mac, a, { busy: 'invite' }).kind, null);
  assert.equal(serverOf(w, a).onboarding.value.done, false); // 미루는 동안 아무것도 끝남으로 적지 않음
  assert.equal(login(w, mac, a, { busy: 'invite' }).kind, null); // 앱 재시작(같은 입력으로 다시 판단)
  assert.equal(login(w, mac, a, { busy: false }).kind, 'full');
});

test('⑧ 계정을 바로 바꿀 때(userId 가 null 을 거치지 않음)도 열려 있던 처음 설정·나중에 상태를 비워요', () => {
  assert.equal(accountChanged(5, 6), true); // switchAccount: 5 → 6
  assert.equal(accountChanged(5, null), true); // 로그아웃
  assert.equal(accountChanged(5, undefined), true);
  assert.equal(accountChanged(null, 5), false); // 처음 로그인은 비우지 않음
  assert.equal(accountChanged(5, 5), false);
  // App.jsx 가 이 함수로 setupOpen·setupLater 를 비우고, 이전 userId 를 ref 로 기억
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const setupUserRef = useRef\(null\)/);
  assert.match(app, /if \(accountChanged\(prev, userId\)\) \{ setSetupOpen\(null\); setSetupLater\(false\);/);
});

test('⑨ 그만두기는 이 Mac 기록을 먼저 적고 닫고, 새 소식 창이 열려 있으면 처음 설정을 미룸', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /await writeSetupMac\(\{ flow: setupOpen\?\.flow, step, quit: true \}\);\s*\n\s*setSetupOpen\(null\)/);
  assert.match(app, /whatsNew \? 'whatsNew'/);
});
