// 글 동작(아이콘 줄 + ⋯ 더보기 + 오른쪽 클릭 메뉴)과, 아이콘 단추가 브라우저 title 대신 앱 말풍선(Tip)을 쓰는지 봅니다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { MSG_PHONE_LEFT_OUT, messageActions, selectedTextIn } from '../src/lib/msgActions.js';
import { readKoSource } from './koSource.mjs';

const ids = (list) => list.map((a) => a.id);

test('메시지 동작 목록 하나(U-004): 오른쪽 클릭 = 폰 길게 누르기, ACTION-MAP §1 순서와 구분선, 호버 줄은 지름길 넷 + ⋯ 는 나머지', () => {
  const full = messageActions({ canPost: true, pinned: false, bookmarks: true, bookmarked: false, reminders: true, pickable: true, canEdit: true, canReport: false, askBot: true });
  assert.deepEqual(ids(full.list), ['react', 'thread', 'reply', 'askBot', 'copy', 'pin', 'bookmark', 'remind', 'pick', 'edit', 'delete']);
  assert.deepEqual(full.list.filter((a) => a.sep).map((a) => a.id), ['pin', 'edit'], '묶음 첫 항목 앞에 구분선');
  // 호버 줄 ⋯ 는 호버 줄에 이미 있는 넷을 빼요(P2). 오른쪽 클릭·Shift+F10 은 list 전체
  assert.deepEqual(ids(full.more), ['copy', 'pin', 'bookmark', 'remind', 'pick', 'edit', 'delete']);
  assert.deepEqual(full.more.filter((a) => a.sep).map((a) => a.id), ['pin', 'edit']);
  assert.equal(full.all, undefined);
  const noCopy = messageActions({ canPost: true, canCopy: false, canEdit: true });
  assert.equal(noCopy.more[0].id, 'pin');
  assert.equal(noCopy.more[0].sep, undefined, '첫 항목 앞에는 구분선 없음');
  // 호버 줄: 반응 · 스레드에 답글 · 인용 답장 · 봇에게 묻기(선택·복사는 메뉴에만)
  assert.deepEqual(ids(full.bar), ['react', 'thread', 'reply', 'askBot']);
  assert.ok(full.bar.every((a) => !a.sep));
  assert.equal(full.bar[3].label, '봇에게 묻기');
  // 이름·아이콘(같은 이름: 채널·DM 모두 '인용 답장', 신고는 깃발)
  assert.deepEqual(full.list.slice(0, 5).map((a) => a.label), ['반응 추가', '스레드에 답글', '인용 답장', '봇에게 묻기', '복사']);
  assert.equal(messageActions({ canPost: true, dm: true }).list.find((a) => a.id === 'reply').label, '인용 답장');
  const other = messageActions({ canPost: true, canReport: true });
  assert.deepEqual([other.list.at(-1).id, other.list.at(-1).icon, other.list.at(-1).danger], ['report', 'Flag', true]);
  assert.equal(full.list.find((a) => a.id === 'pin').icon, 'Megaphone');
  assert.equal(full.list.at(-1).danger, true);
  assert.equal(full.list.filter((a) => a.danger).length, 1);
  assert.equal(full.list.find((a) => a.id === 'pin').label, '공지로 올리기');
  assert.equal(messageActions({ canPost: true, pinned: true }).list.find((a) => a.id === 'pin').label, '공지 내리기');
  assert.equal(messageActions({ bookmarks: true, bookmarked: true }).list.find((a) => a.id === 'bookmark').label, '북마크 해제');
  assert.match(full.list.find((a) => a.id === 'pick').tip, /선택해/);
  // 3b: 작업 맡기기는 없앴어요(옛 값을 넘겨도 어느 메뉴에도 없음). 스레드 안에서도 봇에게 묻기는 보여요(인용 블록으로 채움)
  assert.ok(!messageActions({ canPost: true, aiTask: true }).list.some((a) => a.id === 'aiTask'));
  assert.ok(messageActions({ canPost: true, inThread: true, askBot: true }).bar.some((a) => a.id === 'askBot'));
  for (const a of full.list) assert.ok(a.icon, a.id);
});

test('수정: 5분이 지나면 메뉴에서 숨겨요(D8, 규칙 그대로), 폰은 다시 알림을 빼요(이 Mac 에만 저장)', () => {
  const late = messageActions({ canPost: true, canEdit: false, editExpired: true, canDelete: true });
  assert.ok(!late.list.some((a) => a.id === 'edit'), '옛 editExpired 를 넘겨도 흐린 줄 없이 숨김');
  assert.ok(late.list.some((a) => a.id === 'delete'), '삭제는 그대로');
  assert.ok(late.list.every((a) => !a.disabled && !a.hint));
  assert.ok(!messageActions({ canPost: true }).list.some((a) => a.id === 'edit'), '남의 글·고칠 수 없는 종류는 없음');
  const phone = messageActions({ canPost: true, bookmarks: true, reminders: true, platform: 'phone' });
  assert.ok(!phone.list.some((a) => a.id === 'remind'));
  assert.deepEqual(MSG_PHONE_LEFT_OUT, ['remind']);
  assert.deepEqual(ids(phone.list), ['react', 'thread', 'reply', 'copy', 'pin', 'bookmark']);
  assert.equal(messageActions({ canCopy: false }).list.length, 0, '본문 없는 글은 복사도 없음');
});

test('조건: 보관된 방·구성원이 아님(복사만), 남의 글(수정·삭제 없음), 스레드 안(스레드에 답글·인용 답장·공지·선택 없음)', () => {
  const read = messageActions({ canPost: false, pickable: false });
  assert.deepEqual(ids(read.list), ['copy']);
  assert.deepEqual(read.bar, []);
  const others = messageActions({ canPost: true, pickable: true, canEdit: false });
  assert.deepEqual(ids(others.list), ['react', 'thread', 'reply', 'copy', 'pin', 'pick']);
  const thread = messageActions({ canPost: true, inThread: true, pickable: true, bookmarks: true, canEdit: true });
  assert.deepEqual(ids(thread.bar), ['react']);
  assert.deepEqual(ids(thread.list), ['react', 'copy', 'bookmark', 'edit', 'delete']);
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
  assert.match(src, /\.\.\.\(actMenu\.full \? acts\.list : acts\.more\)\]/); // 오른쪽 클릭·메뉴 키(full)는 목록 전체, 호버 ⋯ 는 나머지
  assert.match(src, /setActMenu\(\{ full: true, anchor: moreBtn\(\), sel: '', focusOnOpen: true \}\)/); // Shift+F10: 키보드로도 모든 동작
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
