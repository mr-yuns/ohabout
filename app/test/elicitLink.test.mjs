// 앱이 그리지 못하던 입력 요청(MA5b-13): 주소를 열어 달라는 요청은 주소를 보이고 묻고, 그릴 수 없는 폼은 거절하면서 대화에 한 줄로 알려요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { AcpPool } from '../electron/ai/acp.mjs';
import { elicitAsk, elicitWith } from '../electron/ai/elicit.mjs';
import { approvalQuestion } from '../src/lib/aiParts.js';
import { setLocale } from '../core/i18n/index.mjs';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const URL_ASK = { serverName: 'github', mode: 'url', url: 'https://login.example.com/start?x=1', message: '로그인해 주세요.' };
const ODD_FORM = { serverName: 'github', mode: 'form', requestedSchema: { type: 'object', properties: { table: { type: 'object' } } } };

// 첫 시험보다 먼저 준비해요: 시험 사이에서 기다리면 앞의 시험이 끝난 것을 파일의 끝으로 볼 때가 있어요
const server = await createServer({ root: path('..'), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());

test('요청의 모양: 폼 · 주소(http/https 만) · 그릴 수 없음', () => {
  assert.deepEqual(elicitAsk(URL_ASK), { kind: 'url', url: 'https://login.example.com/start?x=1', host: 'login.example.com' });
  for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'ohabout://x', '', undefined, 'https://google.com@evil.example/', `https://a.example/${'x'.repeat(5000)}`]) assert.equal(elicitAsk({ mode: 'url', url }), null, String(url).slice(0, 40));
  assert.equal(elicitAsk({ mode: 'url', url: 'https://пример.example/' }).host, 'xn--e1afmkfd.example', '비슷한 글자로 꾸민 주소는 원래 글자가 드러나게');
  assert.deepEqual(elicitAsk({ requestedSchema: { type: 'object', properties: {} } }), { kind: 'form', fields: [] });
  assert.equal(elicitAsk(ODD_FORM), null);
  assert.equal(elicitAsk({ mode: 'device', requestedSchema: { type: 'object', properties: {} } }), null);
});

test('그릴 수 없는 요청: 묻지 않고 거절하되 누구의 요청이었는지 대화에 남김(두 언어)', async () => {
  const lines = [];
  const feed = { notice: (text, tone) => lines.push([text, tone]) };
  const never = async () => { throw new Error('묻지 않아야 함'); };
  try {
    assert.deepEqual(await elicitWith(never, ODD_FORM, {}, feed), { action: 'decline' });
    setLocale('en');
    await elicitWith(never, ODD_FORM, {}, feed);
  } finally { setLocale('ko'); }
  assert.deepEqual(lines, [['여기서 답할 수 없는 입력 요청이라 거절했어요: github', 'warn'], ["Declined an input request that can't be answered here: github", 'warn']]);
  assert.deepEqual(await elicitWith(async (r) => ({ action: 'accept', got: r.url }), URL_ASK, {}, feed), { action: 'accept', got: URL_ASK.url });
  assert.equal(lines.length, 2);
});

test('ACP: 주소 요청은 묻고, 그릴 수 없는 폼은 대화에 알리고 거절. 물을 곳이 없는 실행은 말없이 거절', async () => {
  const pool = new AcpPool({ spawnAgent: (_a, cwd) => spawn(process.execPath, [path('./fixtures/fake-acp-agent.mjs')], { cwd, stdio: ['pipe', 'pipe', 'pipe'] }) });
  const asked = [];
  try {
    const r = await pool.run({ agent: 'kiro', cwd: process.cwd(), prompt: '주소 요청', scope: 'u1', onElicit: async (req) => { asked.push(req); return { action: 'accept', content: {} }; } });
    assert.deepEqual(asked.map((x) => [x.mode, x.url, x.message]), [['url', 'https://login.example.com/start?x=1', '로그인해 주세요.']]);
    assert.match(r.text, /주소 답: \{"action":"accept"\} 폼 답: \{"action":"decline"\}/);
    assert.equal(r.parts.filter((p) => p.kind === 'notice' && /여기서 답할 수 없는 입력 요청/.test(p.text)).length, 1);
    const no = await pool.run({ agent: 'kiro', cwd: process.cwd(), prompt: '주소 요청', scope: 'u2', onElicit: async () => ({ action: 'decline' }) });
    assert.match(no.text, /주소 답: \{"action":"decline"\}/);
    const none = await pool.run({ agent: 'kiro', cwd: process.cwd(), prompt: '주소 요청', scope: 'u3' });
    assert.match(none.text, /주소 답: \{"action":"decline"\} 폼 답: \{"action":"decline"\}/);
    assert.ok(!none.parts.some((p) => p.kind === 'notice' && /입력 요청/.test(p.text)));
  } finally { pool.closeAll(); }
});

test('Codex: 주소 요청은 묻고, 모르는 방식은 대화에 알리고 거절', () => {
  const home = mkdtempSync(join(tmpdir(), 'codex-link-'));
  try {
    const fake = join(home, 'codex');
    const logFile = join(home, 'log');
    writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(path('./support/fake-codex.cjs'))} "$@"\n`);
    chmodSync(fake, 0o755);
    mkdirSync(join(home, 'work'));
    writeFileSync(logFile, '');
    const app = path('../electron/');
    const method = 'mcpServer/elicitation/request';
    const asks = [{ method, params: URL_ASK }, { method, params: { serverName: 'github', mode: 'device', message: 'x' } }, { method, params: { ...ODD_FORM, message: 'x' } }];
    const script = `
      const { setLocation } = await import(${JSON.stringify(`${app}ai/locate.mjs`)});
      setLocation('codex', ${JSON.stringify(fake)});
      const { runCodex, stopCodex } = await import(${JSON.stringify(`${app}ai/codex.mjs`)});
      const asked = [];
      const r = await runCodex({ mode: 'chat', cwd: ${JSON.stringify(join(home, 'work'))}, prompt: 'x', system: '', askApproval: async () => 'deny', onElicit: async (req) => { asked.push([req.mode, req.url]); return { action: 'accept', content: {} }; } });
      stopCodex();
      console.log(JSON.stringify({ asked, notices: r.parts.filter((p) => p.kind === 'notice').map((p) => p.text) }));
      process.exit(0);`;
    const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, HOME: home, FAKE_CWD: join(home, 'work'), FAKE_CODEX_LOG: logFile, FAKE_CODEX_ASKS: JSON.stringify(asks) }, encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout.trim().split('\n').at(-1));
    assert.deepEqual(out.asked, [['url', URL_ASK.url]]);
    assert.equal(out.notices.filter((x) => /여기서 답할 수 없는 입력 요청이라 거절했어요: github/.test(x)).length, 2);
    const answers = readFileSync(logFile, 'utf8').split('\n').filter((l) => l.startsWith('answer:')).map((l) => JSON.parse(l.slice(7)));
    assert.deepEqual(answers, [{ action: 'accept', content: null }, { action: 'decline' }, { action: 'decline' }]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('Claude: 같은 함수로 묻거나 알림', () => {
  assert.match(read('electron/ai/claude.mjs'), /const onElicit = onElicitRaw \? \(req, opts\) => elicitWith\(\(r, o\) => asking\(onElicitRaw\(r, o\)\), req, opts, turn\.feed\) : null;/);
});

test('메인: 사람이 방금 누른 [열기]만 주소를 열고, 열린 뒤에 열었다고 답함. 폰에서는 답할 수 없음', () => {
  const main = read('electron/main.mjs');
  const body = main.slice(main.indexOf("handle('approval:respond'"));
  const form = body.slice(body.indexOf('if (pending.item.form) {'), body.indexOf('if (pending.item.choice) {'));
  const at = ["answer.action !== 'accept'", 'if (!pressed) throw', 'if (pending.item.url) return openAskedUrl(pending);'].map((x) => form.indexOf(x));
  assert.ok(at.every((x) => x >= 0) && at[0] < at[1] && at[1] < at[2], String(at));
  assert.match(main, /await shell\.openExternal\(pending\.item\.url\)\.catch\([^\n]*throw localError[^\n]*\n  pending\.finish\(\{ action: 'accept', content: \{\} \}\);/);
  assert.match(main, /const ask = elicitAsk\(r\);\n  if \(!ask\) return \{ action: 'decline' \};/);
  assert.match(read('electron/remoteAi.mjs'), /if \(item\.form\) return item\.url \? 'link' : 'form';/);
});

test('카드: 어디를 여는지 제목으로 묻고, 주소를 줄이지 않고 다 보이고, 단추는 [거절]·[열기]', async () => {
  const { FormCard } = await server.ssrLoadModule('/src/dialogs/FormDialog.jsx');
  const url = `https://login.example.com/start?next=${'a'.repeat(300)}`;
  const req = { id: 1, form: true, ai: 'codex', roomId: 'solo:codex:a', roomTitle: 'x', server: 'github', message: '로그인해 주세요.', fields: [], url, host: 'login.example.com' };
  assert.equal(approvalQuestion(req), 'login.example.com을 열까요?');
  const html = renderToStaticMarkup(React.createElement(FormCard, { req }));
  for (const x of ['login.example.com을 열까요?', 'github', '로그인해 주세요.', url, '>거절<', '>열기<']) assert.ok(html.includes(x), x);
  assert.doesNotMatch(html, />보내기</);
  const form = renderToStaticMarkup(React.createElement(FormCard, { req: { ...req, url: undefined, host: undefined } }));
  assert.match(form, />보내기</);
});

test('카드의 틀은 질문 카드와 같음: 흰 칸(pm)·머리·글·단추 줄, [거절]은 왼쪽의 보통 단추, 주 단추는 오른쪽 끝. 작은 단추·붉은 단추는 없음', async () => {
  const [{ FormCard }, { ChoiceCard }] = await Promise.all(['/src/dialogs/FormDialog.jsx', '/src/dialogs/ChoiceDialog.jsx'].map((f) => server.ssrLoadModule(f)));
  const base = { id: 1, ai: 'claude', roomId: 'solo:claude:a', roomTitle: 'x' };
  const show = (Card, req) => renderToStaticMarkup(React.createElement(Card, { req: { ...base, ...req } }));
  const field = { key: 't', label: 'Title', type: 'text' };
  const ask = show(ChoiceCard, { choice: true, questions: [{ id: 'q', question: 'DB?', header: '', options: [{ label: 'A' }, { label: 'B' }] }] });
  for (const html of [show(FormCard, { form: true, server: 'github', message: 'Create', fields: [field] }), show(FormCard, { form: true, server: 'github', message: 'Sign in', fields: [], url: 'https://a.example', host: 'a.example' })]) {
    for (const cls of ['pm-head', 'pm-scroll', 'pm-foot']) assert.ok(html.includes(`class="${cls}"`) && ask.includes(`class="${cls}"`), cls);
    assert.match(html, /^<div class="pm [^"]*ai-approval pending"/);
    assert.match(ask, /^<div class="pm [^"]*ai-approval pending"/);
    const foot = html.slice(html.indexOf('class="pm-foot"'));
    assert.match(foot, /class="btn"[^>]*>거절<[\s\S]*class="grow"[\s\S]*class="btn primary"/);
    assert.doesNotMatch(html, /btn sm|danger|ai-approval-foot/);
  }
  assert.match(show(FormCard, { form: true, server: 'github', fields: [field] }), /<h2>Claude Code가 입력을 기다려요<\/h2>[\s\S]*github 입력 요청/);
});
