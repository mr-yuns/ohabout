// 글 동작(아이콘 줄 + ⋯ 더보기 + 오른쪽 클릭 메뉴)과, 아이콘 단추가 브라우저 title 대신 앱 말풍선(Tip)을 쓰는지 봅니다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { messageActions, selectedTextIn } from '../src/lib/msgActions.js';
import { readKoSource } from './koSource.mjs';

const ids = (list) => list.map((a) => a.id);

test('아이콘 줄은 반응·맡기기·선택·답장·답글·복사(있는 것만), 나머지는 ⋯ 메뉴(지우기는 위험·맨 뒤), 오른쪽 클릭은 모두', () => {
  const full = messageActions({ canPost: true, pinned: false, bookmarks: true, bookmarked: false, pickable: true, canEdit: true });
  assert.deepEqual(ids(full.bar), ['react', 'pick', 'reply', 'thread', 'copy']);
  assert.deepEqual(ids(full.more), ['pin', 'bookmark', 'edit', 'delete']);
  assert.deepEqual(ids(full.all), ['react', 'pick', 'reply', 'thread', 'copy', 'pin', 'bookmark', 'edit', 'delete']);
  // 봇에게 묻기를 쓸 수 있으면 아이콘 줄 두 번째: 반응 › 봇에게 묻기 › 선택 › 답장 › 답글 › 복사
  assert.deepEqual(ids(messageActions({ canPost: true, pickable: true, askBot: true, aiTask: true }).bar), ['react', 'askBot', 'pick', 'reply', 'thread', 'copy']);
  assert.equal(messageActions({ canPost: true, askBot: true }).bar[1].label, '봇에게 묻기');
  // 3b: 작업 맡기기는 없앴어요(옛 값을 넘겨도 어느 메뉴에도 없음)
  assert.ok(!messageActions({ canPost: true, aiTask: true }).all.some((a) => a.id === 'aiTask'));
  // 스레드 안에서도 봇에게 묻기는 보여요(인용 블록으로 채움)
  assert.ok(messageActions({ canPost: true, inThread: true, askBot: true }).bar.some((a) => a.id === 'askBot'));
  assert.equal(full.more.at(-1).danger, true);
  assert.equal(full.more.filter((a) => a.danger).length, 1);
  assert.equal(full.more[0].label, '공지로 올리기');
  assert.equal(messageActions({ canPost: true, pinned: true }).more[0].label, '공지 내리기');
  assert.equal(messageActions({ bookmarks: true, bookmarked: true }).more[0].label, '북마크 해제');
  assert.match(full.bar.find((a) => a.id === 'pick').tip, /선택해/);
});

test('조건: 보관된 방·구성원이 아님(복사만, ⋯ 없음), 남의 글(고치기·지우기 없음), 스레드 안(댓글·공지·선택 없음)', () => {
  const read = messageActions({ canPost: false, pickable: false });
  assert.deepEqual(ids(read.bar), ['copy']);
  assert.deepEqual(read.more, []); // 메뉴에 항목이 없으면 ⋯ 를 숨김
  const others = messageActions({ canPost: true, pickable: true, canEdit: false });
  assert.deepEqual(ids(others.more), ['pin']);
  const thread = messageActions({ canPost: true, inThread: true, pickable: true, bookmarks: true, canEdit: true });
  assert.deepEqual(ids(thread.bar), ['react', 'copy']);
  assert.deepEqual(ids(thread.more), ['bookmark', 'edit', 'delete']);
});

test('오른쪽 클릭의 고른 글자: 그 글 안에서 고른 글자만(비었거나 다른 글에 걸치면 빈 글자)', () => {
  const inside = { id: 'in' };
  const outside = { id: 'out' };
  const root = { contains: (n) => n === inside };
  const sel = (text, a = inside, f = inside) => ({ isCollapsed: !text, toString: () => text, anchorNode: a, focusNode: f });
  assert.equal(selectedTextIn(sel('재시도 3번'), root), '재시도 3번');
  assert.equal(selectedTextIn(sel(''), root), '');
  assert.equal(selectedTextIn(sel('   '), root), '');
  assert.equal(selectedTextIn(sel('걸침', inside, outside), root), '');
  assert.equal(selectedTextIn(null, root), '');
});

// 화면 부품을 묶어 서버 쪽에서 그려 봄(react 를 앱의 node_modules 에서 찾게 앱 폴더 안에 둡니다).
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-act-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const bundle = async (rel, name) => {
  const out = path.join(dir, name);
  await build({ entryPoints: [new URL(rel, import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text' } });
  return import(pathToFileURL(out).href);
};

test('IconButton: 브라우저 title 대신 말풍선(Tip)으로 감싸고, 이름(aria-label)은 그대로, 긴 설명은 설명 글로 걸림', async () => {
  const { IconButton } = await bundle('../src/ui.jsx', 'ui.mjs');
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const h = React.createElement;
  const plain = renderToStaticMarkup(h(IconButton, { label: '댓글 달기' }, 'x'));
  assert.match(plain, /^<span class="tip-wrap icon-tip"><button type="button" class="icon-btn" aria-label="댓글 달기">x<\/button><span id="[^"]+" hidden="">댓글 달기<\/span><\/span>$/);
  assert.doesNotMatch(plain, /title=/);
  const long = renderToStaticMarkup(h(IconButton, { label: '선택', title: '이 글을 골라요.', active: true }, 'x'));
  const desc = /aria-describedby="([^"]+)"/.exec(long);
  assert.ok(desc, long);
  assert.match(long, new RegExp(`<span id="${desc[1]}" hidden="">이 글을 골라요\\.</span>`));
  assert.match(long, /class="icon-btn on" aria-label="선택"/);
  assert.doesNotMatch(long, /title=/);
});

test('글의 동작 줄(구조): 아이콘은 messageActions 의 bar 로만 그리고, ⋯ 는 more 가 있을 때만, 오른쪽 클릭·메뉴 키는 모든 동작 메뉴', () => {
  const src = readKoSource(new URL('../src/components/Message.jsx', import.meta.url), 'utf8'); // 번역 키를 한국어 원문으로 풀어 읽음
  const bar = src.slice(src.indexOf('<div className="msg-actions"'), src.indexOf('</div>', src.indexOf('<div className="msg-actions"')));
  assert.match(bar, /acts\.bar\.map\(/);
  assert.match(bar, /acts\.more\.length > 0 && \(\s*<IconButton data-act="more" label="더 보기" aria-haspopup="menu"/);
  assert.doesNotMatch(bar, /label="(공지로 올리기|공지 내리기|북마크|고치기|지우기)"/); // 줄에는 없음
  assert.match(src, /onContextMenu=\{onContextMenu\}/);
  assert.match(src, /e\.key === 'ContextMenu' \|\| \(e\.shiftKey && e\.key === 'F10'\)/);
  assert.match(src, /actMenu\.full \? acts\.all : acts\.more/);
  assert.match(src, /className=\{`msg[^`]*\$\{anyMenu \? ' menu-open' : ''\}/); // 메뉴가 열린 동안 단추 줄을 남김
});

test('할 일 제안 검토에서 발췌와 원문 주소가 키보드로 열 수 있는 링크로 함께 나온다', async () => {
  const { FlowChecks } = await bundle('../src/components/FlowPanel.jsx','checks.mjs');
  const {createElement} = await import('react');
  const {renderToStaticMarkup} = await import('react-dom/server');
  const url = 'https://docs.example.test/rules.md#notice';
  const room = {id:1,stage:'s',stages:[{id:'s',label:'검토',roles:['정책']}]};
  const snap = {room,me:{ai:'llm'},members:[{userId:1,role:'정책',name:'담당자'}],tasks:[]};
  const plan = {id:'p',stageId:'s',stageLabel:'검토',items:[{title:'안내문',note:'',sourceUrl:url,sourceQuote:'금요일에 고지한다.'}],questions:[]};
  const html = renderToStaticMarkup(createElement(FlowChecks,{snap,user:{id:1},flow:{plans:[plan]}}));
  assert.ok(html.includes('href="'+url+'"'));
  assert.match(html,/금요일에 고지한다/);
});
