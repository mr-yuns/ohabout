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

test('새 기기 로그인 요청의 기기 이름은 새 기기가 알려 준 값이라는 것을 드러내요(감사 P1-1, Mac 설정·Mac 승인 창·폰 같은 글)', () => {
  assert.match(settings, /새 기기가 알려 준 이름: /);
  assert.match(main, /detail: \(request\.device \? t\('settings\.newDevice\.reported', \{ device: request\.device \}\) : t\('desktop\.dialog\.confirm\.deviceUnknown'\)\)/);
  const phone = readFileSync(new URL('../../mobile/src/ui/Me.jsx', import.meta.url), 'utf8');
  assert.match(phone, /selected\.device \? t\('settings\.newDevice\.reported', \{ device: selected\.device \}\) : t\('settings\.newDevice\.unknown'\)/);
  assert.doesNotMatch(phone, /mobile\.me\.requestDevice/);
});

test('이 Mac 이름(바꾼 이름)은 로그아웃·계정 바뀜 때 잊고, 옛 계정의 늦은 답은 버려요(감사 참고7)', () => {
  assert.match(main, /const forgetMacLabel = \(\) => \{ macLabelGen \+= 1; macLabel = ''; \};/);
  assert.match(main, /if \(gen === macLabelGen\) macLabel = /);
  assert.match(main, /remoteAi\.reset\(\);\n\s+forgetMacLabel\(\);/, 'endSession(로그아웃·세워 두기·만료)');
  assert.match(main, /forgetMacLabel\(\); \/\/ 새 계정의 이름은 연결되면 다시 읽어요/, 'startSession(계정 바뀜)');
});

test('로그인·재설정·복구 마침에 이 설치의 번호를 실어요(바꾼 기기 이름 이어받기, 감사 P2-2)', () => {
  // 서버 주소(origin)마다 따로 만든 번호(감사 참고 B): 지금 서버 주소로 account.installTag 를 부르고 installTags 에 둬요
  assert.match(main, /const installTagNow = \(\) => account\.installTag\(.*store\.set\('installTags', \{ \.\.\.installTags\(\), \[origin\]: tag \}\), store\.get\('serverUrl'\)\);/);
  assert.match(main, /install: installTagNow\(\) \}/);
  assert.doesNotMatch(main, /store\.(get|set)\('installTag'[,)]/, '옛 단일 번호는 쓰지 않음');
  assert.match(main, /const INSTALL_PATHS = new Set\(\['\/api\/login', '\/api\/password\/reset-finish', '\/api\/password\/recovery\/finish'\]\);/);
  assert.match(main, /const authApi = \(method, path, body\) => conn\.api\(method, path, withInstall\(path, body\)\);/);
  assert.match(main, /return recovery\.api\(method, path, withInstall\(path, body\)\);/);
});

test('설치 번호는 서버 주소(origin)마다 따로 만들고 같은 서버에는 같은 번호를 돌려줘요(감사 참고 B)', async () => {
  const { installTag, INSTALL_TAG_RE } = await import('../core/account.mjs');
  const saved = new Map();
  const tag = (url) => installTag((o) => saved.get(o), (o, v) => saved.set(o, v), url);
  const a = tag('https://a.example.com/api');
  assert.match(a, INSTALL_TAG_RE);
  assert.equal(tag('https://a.example.com'), a, '같은 origin 은 같은 번호(경로는 보지 않음)');
  const b = tag('https://b.example.com');
  const port = tag('https://a.example.com:8443');
  assert.notEqual(b, a);
  assert.notEqual(port, a, '포트가 다르면 다른 서버');
  assert.deepEqual([...saved.keys()], ['https://a.example.com', 'https://b.example.com', 'https://a.example.com:8443']);
  saved.set('https://c.example.com', 'short');
  assert.match(tag('https://c.example.com'), INSTALL_TAG_RE, '모양이 틀린 값은 새로 만듦');
});
