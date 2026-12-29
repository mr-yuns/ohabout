// 접기·펼치기(2026-12-22 QA MO-20), Mac 쪽. 폰과 같이 쓰는 부품의 움직임은 mobile/test/leave.test.mjs 가 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = new URL('../src/', import.meta.url);
const read = (p) => readFileSync(new URL(p, src), 'utf8');

test('단추로 접는 곳은 같은 접기 부품을 씀: 대화 목록 묶음(즐겨찾기·채널·워크스페이스·보관·다이렉트 메시지), 채널 정보, 고른 메시지, 자료 줄', () => {
  const side = read('components/Sidebar.jsx');
  for (const at of ["key={list} open={secOpen('fav')}", "key={list} open={secOpen('ch')}", 'open={!folded}', 'open={showArchived}', "key={list} open={secOpen('dm')}"]) assert.ok(side.includes(`<Fold ${at}>`), at);
  // 접힌 묶음의 줄은 만들지 않고, 목록(채널·다이렉트 메시지)을 바꿀 때는 움직이지 않음(key)
  assert.match(side, /<Fold key=\{list\} open=\{secOpen\('dm'\)\}>\{secOpen\('dm'\) && plain\.map\(row\)\}<\/Fold>/);
  const info = read('components/InfoPanel.jsx');
  assert.equal(info.match(/<Fold open=/g).length, 7);
  // 펼치거나 접을 때 함께 생기고 없어지는 줄도 접기 안에: 밖에 있으면 그 높이(얼굴 줄 40px, 지침의 첫 안내 30px)만큼 첫 장면에 튐
  assert.match(info, /<Fold open=\{!dm && !membersOpen\}>\{!dm && !membersOpen && <MemberFaces /);
  assert.match(info, /<Fold open=\{open\.guide\}>(?:(?!<\/Fold>)[^])*guide-empty/);
  assert.match(read('flow.css'), /\.info-panel section\.fold > \.foldaway > \[id\$='-body'\]/);
  assert.match(read('components/Quotes.jsx'), /<Fold open=\{open\}>/);
  assert.match(read('components/FlowBrief.jsx'), /<Fold open=\{open\}>/);
});

test('접는 묶음 안의 줄 간격은 목록과 같고, 다 접힌 뒤 간격만큼 튀지 않음', () => {
  const css = read('styles.css');
  const gap = (rule) => css.match(new RegExp(`${rule} \\{[^}]*?gap: (\\d+px)`))?.[1];
  assert.equal(gap('\\n\\.room-list'), '1px');
  assert.equal(gap('\\.room-list \\.foldaway'), '1px');
  assert.match(read('lib/fold.jsx'), /marginTop: `\$\{h \? 0 : -gap\}px`/);
});

test('접히는 묶음에 밀리는 것도 함께: 고른 줄 표시가 따라오고, 끝난 자리를 다시 적어 다음 차례 바뀜이 옛 자리에서 미끄러지지 않음', () => {
  const thumb = read('lib/slideThumb.js');
  assert.match(thumb, /const FOLDING = '\.foldaway\[data-run\]';/);
  assert.match(thumb, /if \(box\.querySelector\?\.\(FOLDING\)\) return true;/);
  assert.match(thumb, /Math\.min\(r\.bottom, fold\.bottom\) - r\.top/);
  assert.match(read('lib/listMotion.js'), /addEventListener\('foldend', folded\)/);
  assert.match(read('lib/fold.jsx'), /new Event\('foldend', \{ bubbles: true \}\)/);
});

test('<details>: 높이가 이어서 바뀌고 움직이는 동안만 자름. 펼친 뒤 스크롤하는 설정 묶음은 빼고, 움직임 줄이기·모르는 웹 화면은 바로', () => {
  const css = read('ui/slide.css');
  assert.match(css, /@supports \(interpolate-size: allow-keywords\) \{\s*@media \(prefers-reduced-motion: no-preference\)/);
  assert.match(css, /details:not\(\.set-fold\)\[open\]::details-content \{ height: auto; overflow: visible;/);
  for (const p of ['components/MyStyleSettings.jsx', 'dialogs/Settings.jsx']) {
    for (const [tag] of read(p).matchAll(/<details[^>]*revealFold[^>]*>/g)) assert.match(tag, /set-fold/, p);
  }
});
