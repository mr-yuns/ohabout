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
  assert.match(privacy, /Mac에서 보낸 의견에는 앱과 macOS 버전이 함께 전송될 수 있어요/);
  assert.match(privacy, /공개 서비스에 GitHub 또는 GitLab이 연결되어 있으면 의견의 종류와 번호/);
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
  assert.match(ko, /다이렉트 메시지는 하나씩 따로 허용해요/);
  assert.match(ko, /봇을 처음 부를 때 동의하면, 그곳에서 내가 쓴 글과 내 봇의 답\(지난 것 포함\)/);
  assert.match(ko, /동의하지 않은 사람의 글은 보내지 않아요/);
  assert.match(ko, /Mac은 설정 › 에이전트에 보내는 자료, iPhone은 설정 › 에이전트 › 에이전트에 보내는 자료에서/);
  assert.match(en, /current and future channels/);
  assert.match(en, /Direct messages are allowed one conversation at a time/);
  assert.match(en, /relevant messages you wrote there and your bot’s replies, including past ones/);
  assert.match(en, /Messages from people who have not agreed are not sent/);
  assert.match(en, /Settings › Data shared with agents on Mac, or Settings › Agents › Data shared with agents on iPhone/);
  // What is sent without a question, that iPhone asks once, and that turning off one channel leaves new ones on.
  assert.match(ko, /Mac에서 직접 시킨 일\(에이전트 작업, 작업 공간, 문장 다듬기\)과 거기에 붙인 이미지와 파일은 따로 묻지 않고 보내요\. iPhone에서는 처음 시킬 때 한 번 물어요/);
  assert.match(ko, /서비스 봇의 자동 실행은 처음 켤 때 한 번 묻고, 허용을 철회하면 꺼져요/); // D-52
  assert.match(ko, /봇에 보내는 요청과 첨부한 파일/);
  assert.match(ko, /작업 공간은 처음부터 켜져 있어서, 한 채널에서 꺼도 새로 참여하는 채널에서는 켜져 있어요/);
  assert.match(en, /are sent without a separate prompt\. The iPhone app asks once, the first time/);
  assert.match(en, /automatic runs of service bots, you are asked once when you first turn one on, and they turn off if you revoke/);
  assert.doesNotMatch(ko + en, /예약 실행|scheduled runs/);
  assert.match(en, /bot requests and the files attached to them/);
  assert.match(en, /after you turn one off in a channel, they are still on in channels you join later/);
});

test('public notices distinguish APNs metadata, login history, game state and mobile feedback', async (t) => {
  const base = await web(t, { supportEmail: 'help@example.com' });
  const ko = await (await fetch(base + '/ko/privacy')).text();
  const en = await (await fetch(base + '/privacy')).text();
  for (const value of ['APNs', '발신자·채널', '알림 세션', 'iPhone에서 메시지 본문을 열어', '로그인 IP', '마지막 로그인 기록부터 90일', '게임 진행', 'iOS 버전']) {
    assert.ok(ko.includes(value), value);
  }
  for (const value of ['APNs', 'name of a sender', 'notification session', 'prepares the preview on your device', 'IP address', '90-day period', 'game state', 'iOS version']) {
    assert.ok(en.includes(value), value);
  }
});

test('iPhone support shows how to reach account deletion from the profile card', async (t) => {
  const base = await web(t, { accountDeletionEnabled: true, supportEmail: 'help@example.com' });
  const ko = await (await fetch(base + '/ko/support')).text();
  const en = await (await fetch(base + '/support')).text();
  assert.match(ko, /설정 상단의 프로필 카드를 누른 뒤 계정 삭제/);
  assert.match(en, /profile card at the top of Settings, then tap Delete account/);
  assert.match(ko, /Mac은 설정 › 계정의 맨 아래에서/);
  assert.match(en, /On Mac, open Settings › Account and choose Delete account at the bottom/);
});

test('서버에 남는 투표·초대 링크·동의·관리 기록·기기·봇·외부 연결 정보를 두 언어로 알린다', async (t) => {
  const base = await web(t, { supportEmail: 'help@example.com', backupKeep: 9 });
  const ko = await (await fetch(base + '/ko/privacy')).text();
  const en = await (await fetch(base + '/privacy')).text();
  for (const value of ['누가 몇 번째 선택지를', '링크는 7일 동안', '철회한 기록은 다시 허용할 때까지', '회사 관리자와 서브 관리자는 자기 회사의 관리 기록', '로그아웃된 기기', '최대 1년', '에이전트 작업 제목', '잠그지 않고 보관해요', 'Google 로그인 정보는 Mac에만', '최대 8일', '사용 한도의 마지막 값', '아무도 남지 않은 회사와 워크스페이스', '정기 백업은 9일 동안', '정해진 기한 없이 남을 수']) assert.ok(ko.includes(value), value);
  for (const value of ['who picked which option', 'A link works for 7 days', 'until you allow it again', 'sub-admins can see the admin records of their own company', 'Signed-out devices', 'up to one year', 'title of an agent task', 'stored without being locked', 'Google sign-in stays on your Mac', 'up to 8 days', 'latest usage limit values', 'companies and workspaces with no one left', 'Scheduled backups are kept for 9 days', 'may remain with no set deadline']) assert.ok(en.includes(value), value);
});

test('Mac에 남는 기록: 고치기 전 파일의 사본과 보관하는 수, 지우는 방법을 두 언어로 알린다', async (t) => {
  const base = await web(t, {});
  const ko = await (await fetch(base + '/ko/privacy')).text();
  const en = await (await fetch(base + '/privacy')).text();
  for (const value of ['에이전트가 파일을 고치기 전의 사본', '최근 30번 고친 것까지만', '설정 › 앱 정보에서 내 자료를 삭제하거나 계정을 삭제하면 앱 로그를 뺀', '누구의 것인지 알 수 없으면 바로 지우지 않고']) assert.ok(ko.includes(value), value);
  for (const value of ['copies of files as they were before an agent changed them', 'the last 30 times an agent changed files', 'in Settings › About on your Mac or delete your account, all of these except the app logs', 'if it is unclear whose they are']) assert.ok(en.includes(value), value);
});
