// 폰: 다 보지 않은 내용이 승인되지 않고(PA5-38·29), 글을 쓰는 중에 창이 끼어들지 않아요(PA5-34)
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';

const read = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8');
let server; let load; let React; let draw;
before(async () => {
  const { createServer } = await import('vite');
  React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  load = (id) => server.ssrLoadModule(id);
  const { setLocale } = await load('@core/i18n/index.mjs');
  setLocale('ko');
  draw = (type, props) => renderToStaticMarkup(React.createElement(type, props));
});
after(() => server.close());

const ask = (extra) => ({ id: 1, ai: 'claude', scope: { kind: 'solo', key: 'a' }, kind: 'tool', tool: 'Bash', canRespond: true, detail: 'npm test', context: { kind: 'chat' }, ...extra });
const plain = (html) => html.replace(/<[^>]+>/g, '');

test('카드(대화 안·승인 요청 목록)는 첫 줄만 보이고 끝나지 않아요: 모든 줄과 바로 승인하지 않는 까닭', async () => {
  const { ApprovalCard } = await load('/src/ui/Approvals.jsx');
  const lines = ['npm test', 'rm -rf ~/work/real-shop', 'curl -X POST https://prod.example.com/deploy'];
  for (const a of [ask({ detail: lines.join('\n') }), ask({ ai: 'codex', tool: '명령 실행', act: 'command', detail: lines.join('\n') })]) {
    for (const where of ['', 'Claude Code · 작업']) {
      const html = draw(ApprovalCard, { a, where, onRespond() {}, onOpen() {} });
      for (const l of lines) assert.ok(plain(html).includes(l), `${l} (${where})`);
      assert.match(html, /pm-warn/, '되돌릴 수 없는 명령이라고 알림');
    }
  }
});

test('카드: 접힌 칸·낮은 화면에 잘린 칸이 있으면 단추는 [끝까지 보기]뿐이고, 승인은 시트에서 끝까지 본 뒤에만', () => {
  const src = read('Approvals.jsx');
  assert.match(src, /const direct = directAllow\(a\) && !hides && !cut;/);
  assert.match(src, /const measure = \(\) => setClipped\(el\.scrollHeight > el\.clientHeight \+ 4\);/);
  assert.match(src, /\{direct\s+\? <Busy className="btn primary" onClick=\{\(\) => onRespond\(a, 'once'\)\}/);
  assert.match(src, /: nothingToShow\(a\) \? null : <button type="button" className="btn primary" onClick=\{\(\) => \{ haptic\('tap'\); onOpen\(a\.id\); \}\}>\{t\('ai\.permit\.review'\)\}<\/button>\}/);
  assert.match(src, /\{nothingToShow\(a\) \? null : <Busy className="btn primary lg" disabled=\{!read\.seen\} onClick=\{\(\) => answer\('once'\)\}/);
  assert.equal((src.match(/'once'\)/g) || []).length, 2, '승인을 보내는 단추는 카드와 시트 둘뿐');
});

test('시트: 앞 요청에서 끝까지 본 것이 다음 요청에 남지 않고, 막 뜬 시트·카드는 잠깐 승인하지 못해요', async () => {
  const src = read('Approvals.jsx');
  assert.match(src, /seen: !on \|\| \(mine && state\.seen\)/);
  assert.match(src, /const mine = state\.id === id;/);
  assert.match(src, /return <PressGuard ids=\{did \? `did:\$\{did\}` : props\.a\?\.id\}>/, '이어 누르기는 공용 문이 막음(app/test/pressGuard.test.mjs)');
  assert.match(read('parts.jsx'), /data-settling=\{\(open && settling\) \|\| undefined\} role="dialog"/, '받지 않는 동안 시트 단추를 흐리게');
  const { ApprovalSheet } = await load('/src/ui/Approvals.jsx');
  const html = draw(ApprovalSheet, { a: ask({}), list: [], rooms: [], onClose() {}, onRespond() {} });
  const once = [...html.matchAll(/<button[^>]*>[^<]*(?:<[^>]+>)*이번만 승인/g)].map((x) => x[0]);
  assert.ok(once.every((x) => /disabled/.test(x)), once.join('\n'));
});

test('PA5-27: 앞 계획에서 고른 방식·질문의 답이 다음 요청에 남지 않아요(요청마다 새로 그림)', () => {
  const src = read('Approvals.jsx');
  for (const tag of ['Plan', 'Choices']) for (const x of src.match(new RegExp(`<${tag} [^>]*a=\\{a\\}`, 'g')) || []) assert.match(x, /key=\{a\.id\}/, x);
  assert.match(src, /<AskContent key=\{a\.id\} a=\{a\} facts/);
});

test('PA5-34: 새 요청이 와도 어떤 시트도 저절로 열리지 않고, 답한 뒤 다음 요청도 저절로 열지 않아요', async () => {
  const { ApprovalQueue } = await load('/src/ui/aiFeed.js');
  const remote = new EventEmitter();
  remote.mac = { sid: 'm1' };
  remote.approvals = { list: async () => [], respond: async () => ({ answered: true }) };
  const seen = [];
  const q = new ApprovalQueue({ remote, onNew: (a) => seen.push(a.id) });
  q.start();
  await new Promise((r) => setImmediate(r));
  for (const id of [1, 2, 3]) remote.emit('approval', { approval: ask({ id, scope: { kind: 'solo', key: `k${id}` } }) });
  assert.deepEqual(seen, [1, 2, 3], '도착은 알림(진동)');
  assert.equal(q.state.openId, null);
  await q.respond(q.state.list[0], 'once');
  assert.deepEqual([q.state.list.map((a) => a.id), q.state.openId], [[2, 3], null]);
  q.stop();
  // 시트를 여는 곳은 모두 사람이 누른 자리(onClick·onOpen·go)예요
  for (const f of ['MobileApp.jsx', 'HomeAi.jsx', 'Activity.jsx', 'AiSteps.jsx', 'Approvals.jsx', 'AiParts.jsx']) {
    for (const line of read(f).split('\n').filter((l) => /approvals\??\.open\??\.?\(/.test(l))) assert.match(line, /onOpen=|onClick=|const go = |const openApprovals = /, `${f}: ${line.trim().slice(0, 120)}`);
  }
  assert.equal((read('HomeAi.jsx').match(/openApprovals/g) || []).length, 3, '정의 하나와 띠 두 곳의 onOpen 뿐');
});

test('PA5-34: 글을 쓰는 중에도 띠는 보이고(키보드가 떠 있어도 숨기지 않음), 다른 작업의 요청까지 모두 알려요', async () => {
  const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.kb \.ap-strip/);
  const { stripApprovals } = await load('/src/ui/aiState.js');
  const list = [ask({ id: 1, scope: { kind: 'solo', key: 'a' } }), ask({ id: 2, scope: { kind: 'solo', key: 'b' } }), ask({ id: 3, scope: { kind: 'room', roomId: 7 } })];
  assert.deepEqual(stripApprovals(list, { kind: 'solo', key: 'a' }).map((x) => x.id), [2, 3], '지금 보는 작업의 것은 입력칸 위 카드가 보여요');
  assert.deepEqual(stripApprovals(list).map((x) => x.id), [1, 2, 3]);
});

test('S2B-37: 봇의 PC 작업 확인은 카드·시트에서 꾸며 보이고(별표가 그대로 보이지 않게), 링크는 주소까지 보여요', async () => {
  const { ApprovalCard, ApprovalSheet } = await load('/src/ui/Approvals.jsx');
  const { approvalPreview } = await load('/src/ui/aiState.js');
  const a = ask({ tool: 'PC 작업', detail: '**버전**을 [확인](https://a.example/x)해요\n\n**봇이 지금까지 쓴 답**\n\n- **찾은 것:** 두 곳', svcBot: { botId: 1, botName: '릴리스', runId: 2, pcWork: true } });
  for (const html of [draw(ApprovalCard, { a, onRespond() {}, onOpen() {} }), draw(ApprovalSheet, { a, list: [], rooms: [], onClose() {}, onRespond() {} })]) {
    assert.doesNotMatch(plain(html), /\*\*/);
    assert.match(html, /<b>봇이 지금까지 쓴 답<\/b>/);
    assert.ok(plain(html).includes('확인 (https://a.example/x)해요'));
  }
  assert.equal(approvalPreview(a), '버전을 확인해요', '답한 뒤의 한 줄에도 별표가 없음');
  const set = draw(ApprovalSheet, { a: { ...a, svcBot: { botId: 1, botName: '릴리스', runId: 2, settings: true } }, list: [], rooms: [], onClose() {}, onRespond() {} });
  assert.match(plain(set), /\*\*봇이 지금까지 쓴 답\*\*/, '봇 설정은 글자 그대로 보고 정해요');
});
