// AI에게 묻기의 "참고한 곳" 가운데 사용 안내 줄({ kind: 'guide' })을 Mac·폰이 보여 주는 방식을 고정해요.
// Mac: "사용 안내 · 제목", 여는 화면(open)이 있으면 누를 때 그 설정 탭을 열어요. 폰: 누를 수 없는 줄이고, 공유 시트의 "다른 채널 글" 경고에 섞이지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { slimAsk } from '../electron/remoteAi.mjs';
import { askExamples } from '../src/lib/askAvailable.js';
import { koT } from '../core/i18n/index.mjs';

const src = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const msgRef = (id) => ({ id, roomId: 1, threadId: null, roomTitle: '배포 준비', authorName: '가온', createdAt: '2026-12-05T01:00:00Z', preview: '글' });

test('폰으로 보내는 답: 사용 안내 줄을 버리지 않고 이름·제목만(여는 화면 없음), 잘못된 이름은 버리고 모두 5줄까지', () => {
  const out = slimAsk({ id: 'a', state: 'answer', text: '답', refs: [
    { kind: 'guide', id: 'service-bot', title: '서비스 봇 만들기', open: null },
    msgRef(3),
    { kind: 'guide', id: 'Bad Id!', title: 'x' },
    { kind: 'guide', id: 'isolation', title: '안'.repeat(200), open: 'bot' },
  ] });
  assert.deepEqual(out.refs[0], { kind: 'guide', id: 'service-bot', title: '서비스 봇 만들기' });
  assert.equal(out.refs[1].roomId, 1);
  assert.equal(out.refs.length, 3);
  assert.equal(out.refs[2].title.length, 80);
  assert.equal('open' in out.refs[2], false);
  const many = slimAsk({ id: 'a', state: 'answer', text: '', refs: [msgRef(1), msgRef(2), msgRef(3), msgRef(4), msgRef(5), { kind: 'guide', id: 'overview', title: '앱 개요' }] });
  assert.equal(many.refs.length, 5);
});

test('폰으로 보내는 답: 봇 글의 참고한 곳은 봇 글 표시와 서비스 봇 이름·별칭(40자까지)만 더 싣고, 사람 글과 옛 줄은 그대로(정함 174)', () => {
  const { refs } = slimAsk({ id: 'a', state: 'answer', text: '답', refs: [msgRef(1), { ...msgRef(2), authorIsAi: true, authorBotAlias: '도우미' }, { ...msgRef(3), authorIsAi: true, svcName: '배포 알리미'.repeat(20), secret: 'x' }, { ...msgRef(4), svcName: '가짜 봇', authorBotAlias: '가짜 별칭' }, { ...msgRef(5), authorIsAi: true, svcName: { a: 1 } }] });
  assert.deepEqual(refs[0], msgRef(1));
  assert.deepEqual(refs[1], { ...msgRef(2), authorIsAi: true, authorBotAlias: '도우미' });
  assert.deepEqual(refs[2], { ...msgRef(3), authorIsAi: true, svcName: '배포 알리미'.repeat(20).slice(0, 40) });
  assert.deepEqual(refs[3], msgRef(4), '사람 글에는 봇 이름이 붙지 않음');
  assert.equal(refs[4].svcName || '', '');
});

test('찾기 창 예시: 앱 사용법 예시를 하나 더해 3개', () => {
  assert.equal(askExamples().length, 3);
  assert.ok(askExamples().includes('서비스 봇은 어떻게 만들어?'));
});

test('Mac 답 창: 사용 안내 줄은 "사용 안내 · 제목", 여는 화면이 있을 때만 눌러서 설정 탭을 열어요', () => {
  const panel = src('src/dialogs/AskPanel.jsx');
  assert.match(panel, /r\.kind === 'guide'/);
  assert.match(panel, /t\('ai\.ask\.guideRef', \{ title: r\.title \}\)/);
  assert.equal(koT('ai.ask.guideRef', { title: '제목' }), '사용 안내 · 제목');
  assert.match(panel, /r\.open \? \(\s*<button key=\{`g:\$\{r\.id\}`\} type="button" className="ak-src" onClick=\{\(\) => onOpenSource\(r\)\}>/);
  assert.match(panel, /<div key=\{`g:\$\{r\.id\}`\} className="ak-src static">/, '여는 화면이 없으면 누를 수 없는 줄');
  const app = src('src/App.jsx');
  assert.match(app, /r\.kind === 'guide' \? setOverlay\(\{ type: 'settings', tab: guideSettingsTab\(r\.open, /);
  assert.match(app, /refs: \(turn\.refs \|\| \[\]\)\.filter\(\(r\) => r\.kind !== 'guide'\)/, '공유 확인 창의 출처 채널에 안내 줄을 넣지 않아요');
});

test('폰 답 창: 사용 안내 줄은 누를 수 없고, 공유 경고의 다른 채널 목록에서 빠져요', () => {
  const ask = src('../mobile/src/ui/Ask.jsx');
  assert.match(ask, /r\.kind === 'guide' \?/);
  assert.match(ask, /t\('ai\.ask\.guideRef', \{ title: r\.title \}\)/);
  assert.match(ask, /turn\.refs\.filter\(\(r\) => r\.kind !== 'guide' && r\.roomId !== pick\.id\)/);
});

test('사용 안내 줄로 여는 설정 탭: 회사 탭은 회사 정보가 보일 때만, 없거나 모르는 탭이면 계정 탭', async () => {
  const { guideSettingsTab } = await import('../core/appGuide.mjs');
  assert.equal(guideSettingsTab('bot', { hasOrg: false }), 'bot');
  assert.equal(guideSettingsTab('org', { hasOrg: true }), 'org');
  assert.equal(guideSettingsTab('org', { hasOrg: false }), 'account', '회사 정보가 없거나 아직 못 읽었으면 빈 화면 대신 계정 탭');
  assert.equal(guideSettingsTab('nope', { hasOrg: true }), 'account');
  assert.equal(guideSettingsTab(null, { hasOrg: true }), 'account');
  assert.match(src('src/App.jsx'), /tab: guideSettingsTab\(r\.open, \{ hasOrg: hasOrg\(org\) \}\)/);
});
