// 서비스 봇 v2 5단계의 Mac 후속(설계안 7.5·7.7): PC 작업 확인 창의 "봇이 하려는 일"을 글로 그림, 봇 이름 뒤 조사, 방 머리 줄의 서비스 봇 수 칩.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { approvalContext } from '../src/lib/flow.js';
import { setupCard, svcMentionsOf } from '../src/lib/serviceBots.js';
import { josa } from '../core/roomTerms.mjs';
import { readKoSource } from './koSource.mjs';
import { t } from '../core/i18n/index.mjs';

// 승인 창(JSX)은 esbuild 로 묶어 가져와요(agentLinks.test.mjs 와 같은 방식).
const tmp = mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-svcf-'));
writeFileSync(path.join(tmp, 'entry.jsx'), `export { describeApproval } from '${new URL('../src/dialogs/ApprovalDialog.jsx', import.meta.url).pathname}';\nexport { Markdown } from '${new URL('../src/lib/markdown.jsx', import.meta.url).pathname}';\n`);
await build({ entryPoints: [path.join(tmp, 'entry.jsx')], outfile: path.join(tmp, 'out.mjs'), bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', loader: { '.css': 'empty', '.png': 'dataurl' }, logLevel: 'silent' });
const { describeApproval, Markdown } = await import(pathToFileURL(path.join(tmp, 'out.mjs')).href);
rmSync(tmp, { recursive: true, force: true });

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('PC 작업 확인 창: 봇이 쓴 마크다운을 코드 덩이가 아니라 글로 그려요("- **한 일:**" 이 기호째 보이지 않게)', () => {
  const req = { kind: 'svcRun', tool: '서비스 봇 PC 작업', detail: '테스트를 고쳐요\n\n**봇이 지금까지 쓴 답**\n\n- **한 일:** 실패 원인 찾음', svcBot: { botId: 1, botName: 'CI 지킴이' } };
  const d = describeApproval(req);
  assert.equal(d.prose, true);
  assert.equal(d.label, '봇이 하려는 일');
  // 다른 도구 승인은 그대로 코드 덩이
  assert.equal(describeApproval({ kind: 'tool', tool: 'Bash', detail: 'npm test' }).prose, undefined);
  const html = renderToStaticMarkup(React.createElement(Markdown, { conversation: true, text: d.detail, className: 'ai-text chat-prose' }));
  assert.match(html, /<b>한 일:<\/b>/);
  assert.match(html, /<li>/);
  assert.doesNotMatch(html, /\*\*/);
  // 창은 prose 면 계획 승인과 같은 글 상자(ai-plan-body)에 Markdown 으로
  const src = read('src/dialogs/ApprovalDialog.jsx');
  assert.match(src, /prose \? <div className="ai-plan-body selectable"><Markdown conversation exact text=\{detail\}/);
  // 실행기는 구분 줄을 마크다운 굵은 글로 써요(글로 그려도 읽히게). 글은 사전(notes.local.svc.pcWorkDetail)에 있어요.
  assert.match(read('electron/serviceBots/runner.mjs'), /detail: '\{plan\}\\n\\n\*\*봇이 지금까지 쓴 답\*\*/);
  assert.match(t('notes.local.svc.pcWorkDetail', { plan: '테스트를 고쳐요', text: '- **한 일:** 실패 원인 찾음' }), /^테스트를 고쳐요\n\n\*\*봇이 지금까지 쓴 답\*\*\n\n- \*\*한 일:\*\*/);
});

test('조사: 봇 이름 받침에 맞춰 이/가·을/를·은/는(“이(가)” 같은 겹친 조사를 쓰지 않음)', () => {
  const ctx = (name) => approvalContext({ kind: 'svcRun', svcBot: { botName: name } }).sub;
  assert.match(ctx('CI 지킴이'), /‘CI 지킴이’가 실행하는 중이에요/);
  assert.match(ctx('주간 보고 봇'), /‘주간 보고 봇’이 실행하는 중이에요/);
  assert.match(ctx('Release Bot'), /‘Release Bot’이 실행하는/);
  assert.equal(`서비스 봇 ‘CI 지킴이’${josa('CI 지킴이', '을/를')}`, '서비스 봇 ‘CI 지킴이’를');
  assert.equal(`서비스 봇 ‘릴리스 봇’${josa('릴리스 봇', '을/를')}`, '서비스 봇 ‘릴리스 봇’을');
  assert.match(readKoSource(new URL('../src/App.jsx', import.meta.url), 'utf8'), /if \(msg\.kind === 'svc_bot_removed'\) notify\('\{from\} 님이 서비스 봇 ‘\{name\}’\{josa\} 뺐어요\.'\);/);
  assert.equal(setupCard({ type: 'place', room: 1 }, { roomTitle: () => '배포 준비', botName: '릴리스 봇' }).title, '배포 준비에 릴리스 봇을 넣을까요?');
  const blocked = svcMentionsOf('@릴리스 봇 봐 줘', [{ svcBot: true, id: 3, name: '릴리스 봇', canAsk: false, ownerName: '김주인' }]);
  assert.equal(blocked.error, '‘릴리스 봇’은 김주인 님만 부를 수 있어요.');
  assert.equal(josa('코드 도우미', '은/는'), '는');
  // 서비스 봇 화면·실행기·서버의 문구에 겹친 조사가 남지 않게(새로 생기면 여기서 걸림)
  const files = ['src/components/ServiceBots.jsx', 'src/components/ServiceBotDialogs.jsx', 'src/components/ServiceBotHome.jsx', 'src/components/ServiceBotChat.jsx', 'src/components/ServiceBotSettings.jsx', 'src/components/ServiceBotTriggers.jsx', 'src/components/ServiceBotTabs.jsx', 'src/components/ServiceBotParts.jsx',
    'src/lib/serviceBots.js', 'src/lib/navLists.js', 'core/serviceBotText.mjs', 'core/serviceBotSetup.mjs', 'electron/serviceBots/runner.mjs', 'electron/serviceBots/post.mjs', 'electron/serviceBots/ipc.mjs', '../server/src/svcBots.js', '../mobile/src/ui/SvcMessage.jsx'];
  for (const f of files) assert.doesNotMatch(read(f), /이\(가\)|을\(를\)|은\(는\)|과\(와\)|와\(과\)|\(으\)로/, f);
});

test('방 머리 줄: 서비스 봇 칩이 이 채널의 서비스 봇 단 하나의 자리(r3 D6): 둘 수 있는 곳이면 0개여도, 막대와 같은 아이콘', () => {
  const room = read('src/components/Room.jsx');
  assert.match(room, /svcCount != null && <button type="button" className="svc-head-chip"/);
  assert.match(room, /onClick=\{\(\) => onRoomAction\(room\.id, 'svcBots'\)\}/);
  assert.match(room, /svcCount=\{svcOn && !room\.archived \? svcRoom\.bots\.length : null\}/);
  assert.match(room, /<Icon\.ServiceBot size=\{14\} \/>\{svcCount > 0 && <span>\{num\(svcCount\)\}<\/span>\}/);
  assert.doesNotMatch(room, /<Icon\.Plug size=\{14\} \/><span>\{svcCount\}/, '에이전트 연결의 플러그 아이콘은 쓰지 않음');
  assert.match(read('src/components/Rail.jsx'), /list: 'svcbot'.*Glyph: Icon\.ServiceBot/);
  assert.match(read('src/App.jsx'), /if \(type === 'svcBots'\) return setOverlay\(\{ type: 'svcBotsRoom', roomId: id \}\)/);
  assert.match(read('src/styles.css'), /\.svc-head-chip \{/);
});

test('글쓴이 이름: 서비스 봇 글은 봇 이름(목록 미리보기·답장 머리·고른 메시지가 "○○님의 봇"으로 보이지 않게)', async () => {
  const { authorLabelOf } = await import('../core/botName.mjs');
  assert.equal(authorLabelOf({ authorIsAi: true, authorName: '나주인', meta: { svcBot: { id: 1, name: 'CI 지킴이' } } }), 'CI 지킴이');
  assert.equal(authorLabelOf({ authorIsAi: true, authorName: '나주인' }), '나주인님의 봇');
  assert.equal(authorLabelOf({ authorIsAi: false, authorName: '나주인', meta: { svcBot: { id: 1, name: 'CI 지킴이' } } }), '나주인', '사람 글에 붙은 표지는 보지 않음');
  // 폰·Mac 방 정보가 같은 트리거 요약을 써요(lib/serviceBots.js 로 옮김)
  const { triggerSummary } = await import('../src/lib/serviceBots.js');
  assert.equal(triggerSummary([{ kind: 'webhook', preset: 'github', action: 'raw' }, { kind: 'mention' }]), 'GitHub 웹훅(그대로 올리기) · 멘션');
  assert.equal(triggerSummary([]), '자동 실행 없음');
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  assert.equal(triggerSummary([{ kind: 'schedule', schedule: { cron: '0 9 * * 1-5', tz: zone } }]), '되풀이 평일 오전 9:00');
  assert.equal(triggerSummary([{ kind: 'schedule', schedule: { rrule: 'FREQ=DAILY', tz: zone, start: '2026-12-05T09:00' } }]), '되풀이 daily', '이름을 두 번 적지 않아요');
});

test('닫은 생성 창의 늦은 응답은 봇을 목록에 반영하고 현재 화면을 보존해요', () => {
  const source = read('src/components/ServiceBotDialogs.jsx');
  assert.match(source, /<div ref=\{formRef\} className="svc-create svc-new"/);
  assert.match(source, /if \(!svc\.isCurrent\(\)\) return;\s*svc\.addBot\(bot\)/);
  assert.match(source, /if \(!r\.setupError\) at\?\.onCreated\(r\.bot, 'home'\);\s*else if \(at\) at\.left\(r\.bot, r\.setup\);\s*else saveLater\(r\.bot, r\.setup\);/, '창이 닫혔으면 저장하지 못한 것이 있을 때만 알려요');
});

test('서비스 봇이 정해진 때에 다시 하는 일은 어디서나 "되풀이"라고 불러요(한 번 보내는 예약 메시지만 "예약")', async () => {
  const leaves = (o, at = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? leaves(v, `${at}${k}.`) : [[`${at}${k}`, String(v)]]));
  const pack = async (lang, ns) => leaves((await import(`../core/i18n/${lang}/${ns}.mjs`)).default);
  const old = { ko: /예약/, en: /\b(?:schedules|(?:the|this|a|own) schedule)\b(?! or when)/i };
  for (const lang of ['ko', 'en']) {
    const texts = [
      ...(await pack(lang, 'bots')).filter(([k]) => k !== 'autos.time'),
      ...(await pack(lang, 'errors')).filter(([k]) => /^(?:sched_|bad_auto|bad_missed|svc_schedule)/.test(k)),
      ...(await pack(lang, 'push')).filter(([k]) => k.startsWith('svc_')),
      ...(await pack(lang, 'nav')).filter(([k]) => /svc/i.test(k)),
      ...(await pack(lang, 'notes')).filter(([k]) => /svc/i.test(k)),
    ];
    assert.ok(texts.length > 500);
    assert.deepEqual(texts.filter(([, v]) => old[lang].test(v)).map(([k, v]) => `${k}: ${v}`), [], lang);
  }
});
