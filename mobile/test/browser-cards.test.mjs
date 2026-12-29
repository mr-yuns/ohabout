// 브라우저·컴퓨터 사용의 대화 줄(폰): Mac 이 보낸 모양 그대로 "브라우저 클릭"·"컴퓨터 사용 계산기"로 보이고, 실패하면 까닭이 펼치지 않아도 한 번만 보여요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { slimTurnParts } from '../../app/electron/remoteAi.mjs';
import { setLocale } from '../../app/core/i18n/index.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const why = '브라우저 확장이 연결되지 않았어요. 확장이 켜져 있는지, 터미널의 Claude Code와 같은 계정·조직인지 확인해 주세요.';
const ENTRY = { id: 'e1', type: 'ai', text: '끝', parts: [
  { id: 'a', kind: 'tool', tool: 'mcp__claude-in-chrome__computer', label: '브라우저', target: '클릭', group: 'browser', status: 'done', input: '{"coordinate":[412,233],"tabId":812345671}' },
  { id: 'b', kind: 'tool', tool: 'mcp', label: '컴퓨터 사용', target: '계산기', group: 'control', status: 'done' },
  { id: 'c', kind: 'tool', tool: 'mcp__claude-in-chrome__navigate', label: '브라우저', target: 'localhost:7970 열기', group: 'browser', status: 'error', note: why, output: 'Browser extension is not connected. Please ensure' },
] };

test('폰: 하는 일의 이름과 실패한 까닭(한국어·영어)', async () => {
  const { parts } = slimTurnParts(ENTRY);
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { PartList } = await server.ssrLoadModule('/src/ui/AiSteps.jsx');
    const { stepRows } = await server.ssrLoadModule('@app/lib/turnProgress.js');
    const { I18nProvider } = await server.ssrLoadModule('@app/lib/i18n.jsx');
    const i18n = await server.ssrLoadModule('@core/i18n/index.mjs');
    for (const [lang, rows, reason] of [['ko', [['브라우저', '클릭'], ['컴퓨터 사용', '계산기'], ['브라우저', 'localhost:7970 열기']], '브라우저 확장이 연결되지 않았어요.'], ['en', [['Browser', 'Click'], ['Computer use', '계산기'], ['Browser', 'Open localhost:7970']], 'The browser extension isn&#x27;t connected.']]) {
      setLocale(lang); i18n.setLocale(lang);
      const draw = (list, over) => renderToStaticMarkup(React.createElement(I18nProvider, { locale: lang }, React.createElement(PartList, { parts: list, ...over })));
      const html = draw(parts, { grouped: false });
      for (const [label, target] of rows) assert.ok(html.includes(`${label}</span><span class="ai-step-target">${target}</span>`), `${label} ${target}\n${html}`);
      assert.equal(html.split(reason).length, 2, '한 번만');
      assert.match(html, /class="ai-step-why selectable"/);
      assert.doesNotMatch(html, /812345671|Please ensure|mcp__/);
      assert.doesNotMatch(draw(parts.slice(0, 2), { grouped: false }), /ai-step-why/, '실패하지 않으면 안내 없음');
      assert.deepEqual(stepRows(parts).filter((r) => r.why).length, 1, '진행 카드에도 한 줄');
    }
  } finally { setLocale('ko'); await server.close(); }
});

test('폰 카드·승인 화면: 에이전트의 설명은 앱의 경고와 다른 문단에 이름을 붙여 보여요(Mac 과 같은 글, 한국어·영어)', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { ApprovalCard, ApprovalSheet } = await server.ssrLoadModule('/src/ui/Approvals.jsx');
    const { I18nProvider } = await server.ssrLoadModule('@app/lib/i18n.jsx');
    const i18n = await server.ssrLoadModule('@core/i18n/index.mjs');
    const note = '앱이 확인한 안전한 동작이에요.';
    const base = { id: 1, scope: { kind: 'solo', key: 'a' }, kind: 'tool', canRespond: true, context: { kind: 'chat' }, detail: 'x' };
    const tap = { ...base, ai: 'claude', tool: 'mcp__claude-in-chrome__computer', server: 'claude-in-chrome', parts: { ask: 'browse', act: 'click', site: 'localhost:7970', why: note, fields: [] } };
    const app = { ...base, ai: 'codex', tool: 'Calculator 조작', server: 'computer-use', parts: { ask: 'control', risk: 'high', why: note, fields: [['app', 'Calculator'], ['tool_name', 'click', 'tool']] } };
    const paragraphs = (x) => [...x.matchAll(/<p class="(pm-why[^"]*)">(.*?)<\/p>|<dl class="[^"]*(pm-agent-why)">(.*?)<\/dl>/g)].map((r) => [r[1] || r[3], r[2] || r[4]]);
    for (const [lang, name, warn] of [['ko', '에이전트 설명', '이 앱에 보이는 글이 에이전트를 속여'], ['en', 'Agent&#x27;s note', 'Text shown in this app']]) {
      setLocale(lang); i18n.setLocale(lang);
      const draw = (type, props) => renderToStaticMarkup(React.createElement(I18nProvider, { locale: lang }, React.createElement(type, props)));
      for (const show of [(a) => draw(ApprovalCard, { a, onRespond() {}, onOpen() {} }), (a) => draw(ApprovalSheet, { a, list: [], rooms: [], onClose() {}, onRespond() {} })]) {
        const said = ['pm-why pm-agent', `<b>${name}</b> ${note}`];
        assert.deepEqual(paragraphs(show(tap)), [said]);
        const both = paragraphs(show(app));
        assert.deepEqual([both.length, both[0][0], both[1]], [2, 'pm-why', said]);
        assert.ok(both[0][1].startsWith(warn) && !both[0][1].includes(note), both[0][1]);
        // 서비스 봇: 같은 글을 "에이전트가 적은 까닭"으로 이미 보여요. 다른 MCP 도구의 설명도 한 번만, 앱의 경고는 늘
        const bot = { svcBot: { botId: 1 }, agentReason: note };
        const mcp = { ...base, ai: 'claude', tool: 'mcp__linear__create_issue', server: 'linear', parts: { why: note, fields: [['title', 'x']] } };
        for (const [a, count] of [[tap, 1], [app, 2], [mcp, 1]]) {
          const all = paragraphs(show({ ...a, ...bot }));
          assert.deepEqual([all.length, all.filter((x) => x[1].includes(note)).length], [count, 1], JSON.stringify(all));
        }
        assert.ok(paragraphs(show({ ...app, ...bot }))[0][1].startsWith(warn));
        assert.equal(paragraphs(show({ ...tap, ...bot, agentReason: 'other' })).length, 2, '다른 글이면 둘 다');
      }
    }
  } finally { setLocale('ko'); await server.close(); }
});

test('폰: 여러 동작 카드는 첫 동작의 설명까지 온전한 줄로 끝나고, 나머지는 [모두 보기] 뒤에(승인 화면은 끝까지)', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { ApprovalCard, ApprovalSheet } = await server.ssrLoadModule('/src/ui/Approvals.jsx');
    const { I18nProvider } = await server.ssrLoadModule('@app/lib/i18n.jsx');
    const draw = (type, props) => renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(type, props)));
    const steps = ['1. 클릭\n   에이전트 설명: 이름 칸을 눌러요', '2. 글자 입력: 안녕\n      둘째 줄', '3. 스크롤'];
    const item = (n) => ({ id: 1, scope: { kind: 'solo', key: 'a' }, kind: 'tool', canRespond: true, context: { kind: 'chat' }, detail: 'x', ai: 'claude', tool: 'mcp__claude-in-chrome__browser_batch', server: 'claude-in-chrome', parts: { ask: 'browse', act: 'steps', site: 'a.com', fields: [['actions', steps.slice(0, n).join('\n'), 'steps']] } });
    const card = (n) => draw(ApprovalCard, { a: item(n), onRespond() {}, onOpen() {} });
    const shown = (html) => [.../<dd class="selectable pm-steps"><span class="pm-lines">(.*?)<\/span><\/dd>/s.exec(html)[1].matchAll(/<span>([^<]*)(?:<\/span>|$)/g)].map((m) => m[1]).join('\n');
    assert.equal(shown(card(3)), steps[0]);
    assert.match(card(3), /class="pm-fold alone">모두 보기/);
    assert.equal(shown(card(1)), steps[0]);
    assert.doesNotMatch(card(1), /모두 보기/, '동작이 하나면 가린 것이 없어요');
    assert.equal(shown(draw(ApprovalSheet, { a: item(3), list: [], rooms: [], onClose() {}, onRespond() {} })), steps.join('\n'));
    // 설명이 한 번 줄을 넘겨도(영어는 흔해요) 끝까지: 첫 줄 하나와 설명 두 줄
    assert.match(readFileSync(new URL('../src/ui/permit.css', import.meta.url), 'utf8'), /\.pm-fields\.brief dd\.pm-steps \{ -webkit-line-clamp: 3; max-height: 3lh; \}/);
  } finally { await server.close(); }
});

test('폰 승인 화면: 뜬 채 다른 요청으로 바뀌면 처음부터 보여요(앞 요청을 내려 둔 자리로 새 요청을 다 본 것이 되지 않게)', async (t) => {
  const { load, phone } = await import('./support/screen.mjs');
  const { ApprovalSheet } = await load('ui/Approvals.jsx');
  const s = await phone(t);
  // 줄 수로 흉내 낸 자리: 보이는 칸 100px, 내용 300px, 끝 표시 아래 40px
  const flow = { tall: 300, wide: 390 };
  const make = s.doc.createElement, at = new WeakMap(), has = (el, c) => el.className.split(/\s+/).includes(c);
  s.doc.createElement = (tag) => {
    const el = make(tag);
    const box = () => { let n = el; while (n && !has(n, 'sheet-items')) n = n.parentNode; return n; };
    Object.defineProperties(el, {
      clientHeight: { configurable: true, get: () => (has(el, 'sheet-items') ? 100 : 0) },
      clientWidth: { configurable: true, get: () => flow.wide },
      scrollTop: { configurable: true, get: () => at.get(el) || 0, set: (v) => at.set(el, Math.max(0, Math.min(flow.tall - 60, v))) },
    });
    el.getBoundingClientRect = () => { const top = has(el, 'ap-end') ? flow.tall - (box()?.scrollTop || 0) : has(el, 'ap-body') ? -(box()?.scrollTop || 0) : 0; return { left: 0, right: 0, width: 0, height: 0, top, bottom: has(el, 'sheet-items') ? 100 : top }; };
    return el;
  };
  const req = (id) => ({ id, ai: 'claude', scope: { kind: 'solo', key: 'a' }, kind: 'tool', canRespond: true, context: { kind: 'chat' }, tool: 'Bash', detail: `echo ${id}`, parts: { command: `echo ${id}`, fields: [] } });
  const show = async (a) => { await s.open(ApprovalSheet, { a, list: [a], rooms: [], onClose() {}, onRespond() {} }); await s.run(() => new Promise((ok) => { setTimeout(ok, 30); })); };
  const off = () => !!s.propsOf(s.button('이번만 승인')).disabled;
  await show(req('r1'));
  assert.equal(off(), true, '아래에 남음');
  const box = s.all('.sheet-items')[0];
  const to = async (top) => { box.scrollTop = top; await s.run(() => { for (const f of box.listeners.scroll) f({ type: 'scroll' }); }); };
  await to(120);
  Object.assign(flow, { tall: 180, wide: 844 }); // 폰을 돌려 줄이 줄면, 내려 둔 자리가 읽지 않은 줄을 지나쳐 끝이 돼요
  await to(120);
  assert.equal(box.scrollTop, 0, '다시 접히면 맨 위부터');
  assert.equal(off(), true);
  await to(1e4);
  assert.equal(off(), false, '끝까지 내림');
  Object.assign(flow, { tall: 300, wide: 390 });
  await to(100);
  assert.deepEqual([box.scrollTop, off()], [100, false], '다 읽은 뒤에는 옮기지도 잠그지도 않음');
  await show({ ...req('r1'), parts: { command: 'rm -rf build', fields: [] } });
  assert.deepEqual([box.scrollTop, off()], [0, true], '같은 번호의 글이 바뀌면 다시 봐요');
  await to(1e4);
  await show(req('r2'));
  assert.equal(box.scrollTop, 0);
  assert.equal(off(), true, '새 요청은 아직 못 봄');
  await s.run(() => new Promise((ok) => { setTimeout(ok, 1000); })); // 요청이 바뀐 뒤 잠깐 누름을 받지 않는 시간이 화면을 내린 뒤에 끝나지 않게
});

test('폰 큰 글씨: 승인 화면은 제목까지 시트째 굴러가고 단추 줄은 아래에 붙어요(긴 제목이 [거절]을 화면 밖으로 밀지 않게)', () => {
  const css = readFileSync(new URL('../src/ui/permit.css', import.meta.url), 'utf8');
  const rule = (sel) => css.split('\n').find((l) => l.startsWith(`.text-tight .sheet:has(> .sheet-heading > .ap-head)${sel} {`)) || '';
  assert.match(rule(''), /overflow-y: auto/);
  assert.match(rule(' > .sheet-items'), /overflow: visible/);
  assert.match(rule(' > .sheet-footer'), /position: sticky; bottom: 0;.*padding-bottom: calc\(12px \+ var\(--bottom\)\)/, '아래 여백은 단추 줄이 맡아요(그 아래로 글이 비치지 않게)');
  assert.match(rule(''), /padding-bottom: 0/);
});
