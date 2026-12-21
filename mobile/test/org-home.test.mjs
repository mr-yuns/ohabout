// 폰 회사 화면의 가입 정책: 회사 기본 워크스페이스 필수 화면(OrgHomeGate)·바꾸기 시트 내용(OrgHomeForm),
// 설정 › 회사의 기본 워크스페이스·회사 전용·계정별 열기 묶음. en 은 한글 없음, ko 는 원래 글(i18n-screens2.test.mjs 와 같은 방식).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const noop = () => {};
const hangul = /[가-힣]/;
const textOf = (html) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
const attrs = (html) => (html.match(/(?:aria-label|placeholder|title)="[^"]*"/g) || []).join(' ');
const all = (html) => `${textOf(html)} ${attrs(html)}`.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');

async function withScreens(run) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { I18nProvider } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/i18n.jsx', import.meta.url).pathname);
    const { setLocale } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
    const draw = (locale, element) => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, element)); } finally { setLocale('ko'); } };
    await run(server, draw);
  } finally { await server.close(); }
}
const room = { on: noop, off: noop, api: async () => ({}), serverUrl: 'https://room.example.com' };

test('회사 기본 워크스페이스 필수 화면·바꾸기 시트: en 은 한글 없음, ko 는 한국어, 고를 곳이 있으면 고르기 + 새로 만들기', async () => {
  await withScreens(async (server, draw) => {
    const ui = await server.ssrLoadModule('/src/ui/OrgHome.jsx');
    const org = { domain: 'acme.example', homeSpace: null, homeChoices: [] };
    const en = draw('en', React.createElement(ui.OrgHomeGate, { room, org, toast: noop, onDone: noop }));
    assert.match(en, /data-org-home-gate/);
    assert.ok(all(en).includes('@acme.example'));
    assert.doesNotMatch(all(en), hangul);
    assert.doesNotMatch(en, /aria-label="Back"|m-backb/, '닫거나 뒤로 가는 길이 없음');
    const ko = draw('ko', React.createElement(ui.OrgHomeGate, { room, org, toast: noop, onDone: noop }));
    assert.match(all(ko), hangul);

    const picks = { ...org, homeSpace: { id: 3, name: 'Acme' }, homeChoices: [{ id: 7, name: 'Design' }] };
    const form = draw('en', React.createElement(ui.OrgHomeForm, { room, org: picks, toast: noop, onDone: noop }));
    assert.ok(all(form).includes('Design'));
    assert.doesNotMatch(all(form).replace(/Design|Acme/g, ''), hangul);
    assert.match(all(draw('ko', React.createElement(ui.OrgHomeForm, { room, org: picks, toast: noop, onDone: noop }))), hangul);
  });
});

test('앱: 대표 회사 관리자가 아직 정하지 않았으면 필수 화면을 덮고, 1:1 대화 공간은 dmSpaceOf 로 맞춤', () => {
  const app = fs.readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  assert.match(app, /!setupOpen && org\?\.me\?\.orgRole === 'main' && org\.isPublic !== true && 'homeSpace' in org && !org\.homeSpace/);
  assert.match(app, /<OrgHomeGate room=\{room\} org=\{org\}/);
  assert.match(app, /row\.dm \? dmSpaceOf\(row, list\)/); // 받은 줄이든 ids= 로 물은 줄이든 같은 fit(row)(설계 H4c)
  const me = fs.readFileSync(new URL('../src/ui/Me.jsx', import.meta.url), 'utf8');
  assert.match(me, /room\.api\('PATCH', '\/api\/org\/settings', \{ companyOnly: on \}\)/);
  // 계정마다 회사 전용으로 바꾸기는 사람 일이라 사용자 관리(OrgPeople)로 옮겼어요(D9)
  assert.match(fs.readFileSync(new URL('../src/ui/OrgAdmin.jsx', import.meta.url), 'utf8'), /room\.api\('PATCH', `\/api\/org\/users\/\$\{member\.id\}\/scope`, \{ companyOnly: on \}\)/);
  assert.match(me, /<Switch checked=\{onlyOn\} disabled=\{!home && !onlyOn\}/);
});
