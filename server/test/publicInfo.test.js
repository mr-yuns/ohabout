import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configFromEnv, createRoomServer } from '../src/server.js';

async function web(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-public-info-'));
  const ohabout = createRoomServer({ dbPath: join(dir, 'test.db'), officialSite: 'on', ...options });
  await new Promise((resolve) => ohabout.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await ohabout.close(); ohabout.db.close(); rmSync(dir, { recursive: true, force: true }); });
  return `http://127.0.0.1:${ohabout.server.address().port}`;
}

test('로그인 없이 설치 안내에서 지원, 개인정보, 이용약관을 연다', async (t) => {
  const base = await web(t, { supportEmail: 'help+trial@example.com', backupKeep: 9 });
  const home = await (await fetch(base + '/ko')).text();
  for (const [path, title] of [['support', '고객 지원'], ['privacy', '개인정보처리방침'], ['terms', '이용약관']]) {
    assert.ok(home.includes(`href="/ko/${path}"`));
    const response = await fetch(`${base}/ko/${path}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/html/);
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.match(response.headers.get('content-security-policy'), /default-src 'none'.*frame-ancestors 'none'/);
    assert.match(await response.text(), new RegExp(`<h1>${title}</h1>`));
    const header = await fetch(`${base}/ko/${path}`, { method: 'HEAD' });
    assert.equal(header.status, 200);
    assert.equal(await header.text(), '');
  }
  const support = await (await fetch(base + '/ko/support')).text();
  assert.match(support, /href="mailto:help\+trial@example\.com"/);
  assert.match(support, /비밀번호/);
  const privacy = await (await fetch(base + '/ko/privacy')).text();
  assert.match(privacy, /9일/);
  assert.match(privacy, /발췌/);
  // 개인정보 안내의 AI 제공자: Claude Code·Codex 와 Mac 에서 연결한 에이전트 CLI(ACP) 모두를 적습니다. API 키로 연결한 공급자는 없앴습니다.
  assert.match(privacy, /Claude Code와 Codex, 그리고 Mac에서 연결한 에이전트 CLI/);
  assert.doesNotMatch(privacy, /사용자가 연결한 공급자|API 키/);
  assert.match(privacy, /메일 발송 서비스가 받는 사람의 이메일 주소와 발송 내용을 처리해요/);
  assert.match(privacy, /개선 요청에는 앱과 macOS 버전이 함께 전송될 수 있어요/);
  assert.match(privacy, /공개 서비스에 GitHub 또는 GitLab이 연결되어 있으면 개선 요청의 종류와 번호/);
  assert.match(privacy, /help\+trial@example\.com/);
});

test('지원 주소를 설정하지 않은 서버는 초대한 관리자에게 안내한다', async (t) => {
  const base = await web(t, { backupDir: '' });
  const support = await (await fetch(base + '/ko/support')).text();
  assert.match(support, /초대를 보낸 관리자/);
  assert.doesNotMatch(support, /mailto:/);
  const privacy = await (await fetch(base + '/ko/privacy')).text();
  assert.doesNotMatch(privacy, /최대 14일/);
});

test('지원 주소는 운영자가 지정한 단일 메일 주소만 받는다', () => {
  assert.equal(configFromEnv({ ROOM_SUPPORT_EMAIL: 'help@example.com' }).options.supportEmail, 'help@example.com');
  for (const value of ['help@example.com?bcc=other@example.com', 'ohabout <help@example.com>', 'help@example.com\r\nother@example.com']) {
    assert.throws(() => configFromEnv({ ROOM_SUPPORT_EMAIL: value }), /ROOM_SUPPORT_EMAIL/);
  }
  assert.throws(() => createRoomServer({ supportEmail: 'x@example.com"><script>' }), /ROOM_SUPPORT_EMAIL/);
});

test('AI sharing scope, exceptions and revocation are public in both languages', async (t) => {
  const base = await web(t, { supportEmail: 'help@example.com' });
  const ko = await (await fetch(base + '/ko/privacy')).text();
  const en = await (await fetch(base + '/privacy')).text();
  assert.match(ko, /앞으로 참여할 채널/);
  assert.match(ko, /다이렉트 메시지와 다른 사람이 내 글/);
  assert.match(ko, /iPhone에서 설정 › 에이전트 › 에이전트 전송 동의/);
  assert.match(en, /current and future channels/);
  assert.match(en, /Direct messages and permission/);
  assert.match(en, /Settings › Agents › AI sharing permissions on Mac and iPhone/);
});

test('public notices distinguish APNs metadata, login history, game state and mobile feedback', async (t) => {
  const base = await web(t, { supportEmail: 'help@example.com' });
  const ko = await (await fetch(base + '/ko/privacy')).text();
  const en = await (await fetch(base + '/privacy')).text();
  for (const value of ['APNs', '발신자 이름', '알림 세션', 'iPhone에서 메시지 본문을 열어', '로그인 IP', '마지막 로그인 기록부터 90일', '게임 진행', 'iOS 버전']) {
    assert.ok(ko.includes(value), value);
  }
  for (const value of ['APNs', 'sender name', 'notification session', 'prepares the preview on your device', 'IP address', '90-day period', 'game state', 'iOS version']) {
    assert.ok(en.includes(value), value);
  }
});

test('iPhone support shows how to reach account deletion from the profile card', async (t) => {
  const base = await web(t, { accountDeletionEnabled: true, supportEmail: 'help@example.com' });
  const ko = await (await fetch(base + '/ko/support')).text();
  const en = await (await fetch(base + '/support')).text();
  assert.match(ko, /설정 상단의 프로필 카드를 누른 뒤 계정 삭제/);
  assert.match(en, /profile card at the top of Settings, then tap Delete account/);
});
