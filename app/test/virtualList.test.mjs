// 세션 목록의 가상 목록(보이는 줄만 그리기) 계산과 목록 밀도(세션 하나뿐인 폴더는 한 줄, 날짜 구분 줄)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cpuMs } from './support/cpu.mjs';
import { Heights, estimateRow, indexAt, layout, scrollFor, sliceRows, visibleRange } from '../src/lib/virtualList.js';
import { dayBucket, listItems, groupSessions, groupTags, rowTags } from '../src/lib/soloList.js';

test('위치 계산: 잰 높이와 어림값으로 누적 위치·전체 높이, 이분 탐색으로 보이는 범위', () => {
  const items = Array.from({ length: 10 }, (_, i) => ({ id: `r${i}` }));
  const h = (it, i) => (i % 2 ? 40 : 20);
  const { offsets, total } = layout(items, h);
  assert.equal(total, 300);
  assert.deepEqual(offsets.slice(0, 4), [0, 20, 60, 80]);
  assert.equal(offsets[10], 300);
  assert.equal(indexAt(offsets, 0), 0);
  assert.equal(indexAt(offsets, 59), 1);
  assert.equal(indexAt(offsets, 60), 2);
  assert.equal(indexAt(offsets, 9999), 9);
  assert.equal(indexAt([0], 5), -1);
  assert.deepEqual(visibleRange(offsets, { top: 60, height: 60, overscan: 0 }), { start: 2, end: 4 });
  assert.deepEqual(visibleRange(offsets, { top: 60, height: 60, overscan: 30 }), { start: 1, end: 5 });
  assert.deepEqual(visibleRange([0], { top: 0, height: 100 }), { start: 0, end: -1 });
});

test('줄로 스크롤: 다 보이면 그대로, 위로 벗어나면 맨 위, 아래로 벗어나면 맨 아래, 가운데 맞추기', () => {
  const { offsets } = layout(Array.from({ length: 100 }, (_, i) => ({ id: i })), () => 30);
  assert.equal(scrollFor(offsets, 10, { top: 270, height: 300, pad: 0 }), 270, '이미 보임');
  assert.equal(scrollFor(offsets, 5, { top: 270, height: 300, pad: 0 }), 150);
  assert.equal(scrollFor(offsets, 30, { top: 270, height: 300, pad: 0 }), 630);
  assert.equal(scrollFor(offsets, 99, { top: 0, height: 300, pad: 4 }), 2700, '끝은 전체 높이 - 보이는 높이를 넘지 않음');
  assert.equal(scrollFor(offsets, 50, { top: 0, height: 300, align: 'center' }), 1365);
  assert.equal(scrollFor(offsets, 0, { top: 500, height: 300, align: 'center' }), 0);
  assert.equal(scrollFor(offsets, -1, { top: 77, height: 300 }), 77);
});

test('높이 기억: 줄 이름으로 기억해 목록이 바뀌어도 다시 어림하지 않고, 바뀐 차이를 돌려주며, 폭이 바뀌면 비움', () => {
  const hs = new Heights(() => 32);
  const a = { id: 'a' };
  assert.equal(hs.get(a, 0), 32);
  assert.equal(hs.set(a, 51, 0), 19);
  assert.equal(hs.get(a, 7), 51, '자리가 바뀌어도 같은 줄');
  assert.equal(hs.set(a, 51, 0), 0);
  assert.equal(hs.setWidth(288), true);
  assert.equal(hs.get(a, 0), 32);
  assert.equal(hs.setWidth(288.4), false);
  // 어림값: 종류별, 긴 이름·꼬리표·폴더 줄(줄 사이 간격 2px 포함). 홈 폴더는 묶음 머리에 있어 줄의 꼬리표 줄을 만들지 않음
  assert.equal(estimateRow({ type: 'day' }), 33);
  assert.equal(estimateRow({ type: 'group' }), 34);
  assert.equal(estimateRow({ type: 'row', row: { name: '짧음' } }), 48, '이름 한 줄 + 폴더·시각 한 줄');
  assert.equal(estimateRow({ type: 'row', row: { name: '아주 긴 세션 이름이라 두 줄이 되는 경우를 어림합니다' }, compact: true }), 48, '긴 이름도 한 줄이라 같은 높이');
});

test('2만 줄: 위치 계산과 보이는 범위가 가볍고(한 번에 수 밀리초), 그리는 줄은 수십 개', () => {
  const items = Array.from({ length: 20000 }, (_, i) => ({ id: `r${i}`, type: 'row', row: { name: i % 3 ? '짧음' : '아주 긴 세션 이름이라 두 줄이 되는 경우를 어림합니다' } }));
  const hs = new Heights(estimateRow);
  let r;
  const ms = cpuMs(() => {
    const { offsets, total } = layout(items, (it, i) => hs.get(it, i));
    r = visibleRange(offsets, { top: total / 2, height: 800 });
  });
  assert.ok(ms < 50, `${ms}ms`);
  assert.ok(r.end - r.start + 1 < 60, `${r.end - r.start + 1}줄`);
});

test('날짜 구분: 오늘·어제·이번 주(월요일부터)·그 전. 폴더별 보기는 하나뿐인 폴더도 같은 모양의 묶음', () => {
  const now = new Date(2026, 10, 18, 15, 0).getTime(); // 수요일
  const day = 864e5;
  assert.equal(dayBucket(now - 3600e3, now), '오늘');
  assert.equal(dayBucket(now - day, now), '어제');
  assert.equal(dayBucket(now - 2 * day, now), '이번 주'); // 월요일
  assert.equal(dayBucket(now - 3 * day, now), '그 전'); // 지난 일요일
  assert.equal(dayBucket(0, now), '그 전');
  const rows = [
    { key: 'a', ai: 'claude', cwd: '/w/shop', at: now - 60e3 },
    { key: 'b', ai: 'claude', cwd: '/w/shop', at: now - 120e3 },
    { key: 'c', ai: 'claude', cwd: '/tmp/eval-1', at: now - day },
    { key: 'd', ai: 'claude', cwd: '/tmp/eval-2', at: now - 10 * day },
  ];
  assert.deepEqual(listItems(groupSessions(rows)).map((x) => x.type), ['group', 'row', 'row', 'group', 'row', 'group', 'row']);
});

test('화면: 가상 목록은 위치 계산으로 스크롤하고(scrollIntoView 없음), 포커스·메뉴·이름 고치기 중인 줄은 화면 밖이어도 그려 둠', () => {
  const src = readFileSync(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  const list = src.slice(src.indexOf('function SessionList('), src.indexOf('// 목록 줄 → 세션 메뉴의 대상'));
  assert.ok(!/scrollIntoView/.test(list));
  assert.match(list, /scrollFor\(lay\.offsets, i/);
  assert.match(list, /const keep = \[focusId, menu\?\.row\.key, renaming\]/);
  assert.match(list, /visibleRange\(lay\.offsets/);
  const css = readFileSync(new URL('../src/home.css', import.meta.url), 'utf8');
  // 이름은 한 줄(2026-12-23 소유자 확정, DM-114): 줄 높이가 모두 같아 어림한 높이와 그려진 높이가 어긋나지 않음. 말줄임을 쓰는 자리는 soloList 시험이 지킴
  assert.match(css, /\.solo-row-name \{[^}]*text-overflow: ellipsis; white-space: nowrap;/);
  assert.match(css, /\.solo-row \{[^}]*min-height: 46px;/);
  assert.match(src, /className="solo-row-name" title=\{name\}>\{name\}/);
});

test('높이 기억(겹침 방지): 소수점 그대로, 모양(보통·선택)마다 따로, 폭이 바뀌면 비운 뒤 그려진 줄을 곧바로 다시 잼', () => {
  const hs = new Heights((it, i, mode) => (mode === 'pick' ? 40 : 30));
  const a = { id: 'a' };
  const b = { id: 'b' };
  // 반올림하지 않음: 48.39 를 48 로 두면 줄마다 0.39px 씩 겹쳐 보임(Retina)
  assert.equal(+hs.set(a, 48.39, 0).toFixed(2), 18.39);
  assert.equal(hs.get(a, 0), 48.39);
  assert.equal(hs.set(a, 48.395, 0), 0, '0.01px 아래 차이는 바뀌지 않은 것으로');
  // 선택 모드: 체크 상자 때문에 줄 수가 달라지므로 따로 기억(보통 값으로 선택 모드 줄을 놓지 않음)
  assert.equal(hs.mode('pick'), true);
  assert.equal(hs.get(a, 0), 40, '선택 모드에서는 아직 재지 않음 → 선택 모드 어림값');
  hs.set(a, 69.39, 0);
  assert.equal(hs.mode(''), true);
  assert.ok(Math.abs(hs.get(a, 0) - 48.39) < 0.01, '보통으로 돌아오면 보통에서 잰 값 그대로');
  assert.equal(hs.mode(''), false);
  // 폭이 바뀌면 모두 비우고, 그 순간 그려진 줄은 다시 잰 값으로 채움(크기가 그대로인 줄은 ResizeObserver 가 다시 알리지 않음)
  hs.set(b, 52, 1);
  assert.equal(hs.setWidth(300), true);
  assert.equal(hs.get(a, 0), 30);
  assert.equal(hs.remeasure([[a, 0, 48.39], [b, 1, 52], [undefined, 2, 10], [a, 0, 0]]), 2);
  assert.deepEqual([hs.get(a, 0), hs.get(b, 1)], [48.39, 52]);
  hs.mode('pick');
  assert.equal(hs.get(a, 0), 40, '폭이 바뀌면 다른 모양의 기억도 비움');
});

test('그릴 줄: 보이는 범위는 흐름으로 쌓고(첫 줄 자리는 위 여백), 범위 밖에 남겨 둘 줄만 제자리 절대 위치, 순서는 줄 번호 순', () => {
  const { offsets } = layout(Array.from({ length: 50 }, (_, i) => ({ id: i })), () => 40);
  const s = sliceRows(offsets, { start: 10, end: 13 }, [40, 2, 11, 99]);
  assert.equal(s.pad, 400);
  assert.deepEqual(s.rows, [{ i: 2, flow: false }, { i: 10, flow: true }, { i: 11, flow: true }, { i: 12, flow: true }, { i: 13, flow: true }, { i: 40, flow: false }]);
  assert.deepEqual(sliceRows([0], { start: 0, end: -1 }), { pad: 0, rows: [] });
  // 흐름으로 쌓으면 어림값이 틀려도 그려진 줄끼리 겹치지 않음: 그린 줄의 위치 = 위 여백 + 앞 줄들의 실제 높이
  const real = [52, 69.39, 48.39, 34];
  const tops = real.reduce((acc, h, k) => [...acc, acc[k] + h], [s.pad]).slice(0, real.length);
  for (let k = 1; k < tops.length; k += 1) assert.ok(Math.abs(tops[k] - tops[k - 1] - real[k - 1]) < 1e-9);
});

test('꼬리표: 세션마다 다른 사실만 줄에(대화 이름만·다른 앱에서 열림·쓸 수 없는 폴더), 홈 폴더는 묶음 머리에 한 번, 한 줄로 줄인 폴더는 그 줄에 폴더 꼬리표 하나', () => {
  const folder = { name: 'steer', path: '~/work/steer' };
  assert.deepEqual(rowTags({ home: true }), [], '폴더 묶음 안의 홈 폴더 세션 줄에는 홈 폴더를 되풀이하지 않음');
  assert.deepEqual(rowTags({ home: true, elsewhere: true }).map((t) => t.text), ['다른 앱에서 열림']);
  assert.deepEqual(rowTags({ home: true }, { compact: true, folder: { name: 'me', path: '~' } }), [{ kind: 'home', text: '홈 폴더', tip: '~', warn: true }], '한 줄로 줄인 홈 폴더 세션은 홈 폴더 하나(폴더 이름과 겹치지 않게)');
  assert.deepEqual(rowTags({}, { compact: true, folder }), [{ kind: 'folder', text: 'steer', tip: '~/work/steer' }]);
  assert.equal(rowTags({}, { compact: true })[0].text, '폴더를 알 수 없음');
  // 채널: 앞에 '채널' 낱말을 붙이지 않고 이름만(아이콘이 채널임을 보임). 이름이 '채널 10' 이어도 '채널 채널 10' 이 되지 않음
  const ch = rowTags({ channel: { roomId: 10, title: '작업 10' } });
  assert.deepEqual(ch, [{ kind: 'channel', text: '작업 10', label: '‘작업 10’ 작업' }]);
  assert.ok(!/작업\s*작업/.test(ch.map((t) => t.text).join(' ')));
  assert.equal(rowTags({ channel: { title: '  ' } })[0].text, '이름 없는 작업');
  assert.deepEqual(rowTags({ locked: '시스템 폴더예요.' }, { compact: true, folder }).map((t) => t.kind), ['folder', 'locked']);
  // 채널에서 온 작업: 채널 이름이 폴더 자리에(작업 공간 폴더 이름은 모두 저장소 이름이라 "r… · 메모 검…"로 잘렸음), 전체 경로는 말풍선에
  assert.deepEqual(rowTags({ channel: { title: '메모 검색' } }, { compact: true, folder: { name: 'repo', path: '~/ws/12/repo' } }), [{ kind: 'channel', text: '메모 검색', label: '‘메모 검색’ 작업', tip: '메모 검색\n~/ws/12/repo' }]);
  assert.deepEqual(rowTags({ channel: { title: 'a' }, elsewhere: true, locked: 'x' }, { compact: true, folder }).map((t) => t.kind), ['channel', 'elsewhere', 'locked']);
  assert.deepEqual(rowTags({ channel: { title: 'a' }, home: true }, { compact: true, folder }).map((t) => t.kind), ['channel', 'home'], '홈 폴더 전체를 쓰는 것은 그대로 알림');
  assert.deepEqual(groupTags({ rows: [{ home: true }, { home: true }] }), [{ kind: 'home', text: '홈 폴더', warn: true }]);
  assert.deepEqual(groupTags({ rows: [{}] }), []);
  assert.deepEqual(groupTags(null), []);
});

test('화면: 세션 줄은 같은 격자(체크 상자·플랫폼·이름·시각 칸), 폴더 묶음 안의 줄만 접기 화살표만큼 들여 씀, 줄 사이 간격, 흐름 배치', () => {
  const css = readFileSync(new URL('../src/home.css', import.meta.url), 'utf8');
  // 플랫폼 칸은 18px 아이콘 하나(2026-11 디자인 점검: 글자 배지는 폭이 달라 제목 시작이 어긋났음)
  assert.match(css, /\.solo-row \{ display: grid; grid-template-columns: 18px minmax\(0, 1fr\) auto;[^}]*padding: 4px 8px 4px 24px;/);
  assert.match(css, /\.solo-row\.picking \{ grid-template-columns: 16px 18px minmax\(0, 1fr\) auto; \}/);
  // 묶음 머리가 없는 줄(날짜 구분 아래·한 줄로 줄인 폴더)은 구분 글과 같은 선(8), 격자 칸은 같음(그림 03)
  assert.match(css, /\.solo-row\.compact \{ padding-left: 8px; \}/);
  assert.match(css, /\.solo-row > \.solo-row-tags \{ grid-row: 2; grid-column: -3 \/ -1; \}/);
  assert.match(css, /\.vrow \{ padding: 1px 0; \}/);
  assert.match(css, /\.vrow\.vrow-kept \{ position: absolute;/);
  assert.ok(!/\.vrow \{[^}]*position: absolute/.test(css), '보이는 줄은 절대 위치로 두지 않음');
  const src = readFileSync(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  assert.match(src, /paddingTop: slice\.pad/);
  // 막 도착한 줄은 떠오르기 차례(--enter-i)를 함께 실음(lib/arrivals.js): 흐름 줄은 그 표시만, 제자리 줄은 top 과 함께
  assert.match(src, /style=\{flow \? enter\?\.style : \{ top: lay\.offsets\[i\], \.\.\.enter\?\.style \}\}/);
  assert.match(src, /heights\.mode\(picking \? 'pick' : ''\)/);
  assert.match(src, /if \(heights\.setWidth\(el\.clientWidth\)\) \{ remeasure\(\); bump\(\); \}/);
  assert.ok(!/Math\.round\(e\.borderBoxSize/.test(src), '잰 높이를 반올림하지 않음');
  assert.ok(!/대화 \{row\.channel\.title\}/.test(src), "대화 꼬리표 앞에 '대화' 낱말을 붙이지 않음");
  assert.ok(!/row\.home && <span className="solo-tag/.test(src), '홈 폴더 꼬리표를 줄마다 두지 않음');
});
