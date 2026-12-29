// 창(모달)이 열려 있을 때 뒤의 것이 창 위로 떠오르거나 창 모양을 바꾸지 않는지 확인합니다.
// - 프로필 창(size="profile")에 사이드바 단추용 .profile 규칙(마우스 올림 바탕 --hover 등)이 걸려, 창 위에 마우스를 올리면 창이 비쳐 뒤의 대화가 겹쳐 보였어요.
// - 구슬 경주 창(z-index 900)이 그 창에서 연 공정성 창·프로필 창을 덮었어요.
// - 말풍선(Tip)·목록 끌기 표시가 창 뒤의 자리에서 창 위로 뜰 수 있었어요(lib/modal.js 의 behindDialog).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { behindDialog } from '../src/lib/modal.js';

const SRC = new URL('../src/', import.meta.url).pathname;
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const files = walk(SRC);
const css = files.filter((f) => f.endsWith('.css')).map((f) => [f, readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')]);
const read = (rel) => readFileSync(join(SRC, rel), 'utf8');
const zOf = (text, selector) => Number(new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')}\\s*\\{[^}]*z-index:\\s*(\\d+)`).exec(text)?.[1]);

// CSS 규칙의 선택자 목록(쉼표로 나눈 것)
function selectors(text) {
  const out = [];
  for (const m of text.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
    const head = m[1].trim();
    if (!head || head.startsWith('@')) continue;
    out.push(...head.split(',').map((s) => s.trim()).filter(Boolean));
  }
  return out;
}

test('창 크기 이름(.modal.<size>)이 창 자체를 꾸미는 다른 화면의 규칙과 겹치지 않는다', () => {
  // Modal 을 쓰는 화면의 size="…" 글자 값(숫자 크기는 size={14} 라 빠짐)
  const sizes = new Set();
  for (const f of files.filter((x) => x.endsWith('.jsx'))) {
    const text = readFileSync(f, 'utf8');
    if (!/<Modal\b/.test(text)) continue;
    for (const m of text.matchAll(/<Modal\b[\s\S]*?\bsize="([a-z][a-z-]*)"/g)) sizes.add(m[1]);
  }
  assert.ok(sizes.has('profile-dialog') && sizes.has('lg'), [...sizes].join(','));
  const hits = [];
  for (const [file, text] of css) {
    for (const sel of selectors(text)) {
      // 맨 끝 부분(꾸밈을 받는 요소)이 .<size> 하나뿐(:hover 등만 붙음)이면, 같은 이름의 창 상자에도 그대로 걸립니다.
      const last = sel.split(/[\s>+~]+/).filter(Boolean).pop() || '';
      const m = /^\.([a-z][a-z-]*)((?::{1,2}[a-z-]+(?:\([^)]*\))?|\[[^\]]*\])*)$/.exec(last);
      if (m && sizes.has(m[1])) hits.push(`${file.slice(SRC.length)}: ${sel}`);
    }
  }
  assert.deepEqual(hits, []);
  assert.match(read('dialogs/ProfileDialog.jsx'), /size="profile-dialog"/);
  assert.match(read('styles.css'), /\.modal\.profile-dialog\s*\{/);
});

test('구슬 경주 창은 창·메뉴·말풍선보다 아래, 칸·전체 화면 페이지보다 위에 뜬다', () => {
  const styles = read('styles.css');
  const marble = zOf(read('components/marble.css'), '.marble-win');
  assert.ok(marble < zOf(styles, '.overlay'), `경주 창 ${marble}`);
  assert.ok(marble < zOf(styles, '.menu') && marble < zOf(styles, '.tip'));
  assert.ok(marble >= zOf(styles, '.page'));
});

test('글쇠로 초점이 간 창 본문(단축키 목록)은 안쪽 테두리로 보인다', () => {
  assert.match(read('styles.css'), /html\[data-input="key"\] \.modal-body:focus-visible \{ box-shadow: inset 0 0 0 2px var\(--focus-line\);/);
});

test('사진을 보는 중에 연 설정은 사진 위에, 확인 창·메뉴 아래에 뜬다', () => {
  const styles = read('styles.css');
  // 창처럼 body 바로 아래에 붙어야 나중에 연 것이 뒤에 와요(앱 안에 그리면 사진 창 뒤에 깔렸어요)
  const ui = read('ui.jsx');
  const page = ui.slice(ui.indexOf('export function FullPage('), ui.indexOf('function ConfirmCard('));
  assert.match(page, /createPortal\(node, document\.body\)/);
  assert.equal(zOf(styles, '.overlay ~ .page'), zOf(styles, '.overlay'), '창 뒤에 붙은 설정은 창과 같은 층(문서 순서로 위)');
  assert.ok(zOf(styles, '.page') < zOf(styles, '.overlay'), '설정에서 연 창은 설정 위');
  assert.ok(zOf(styles, '.overlay') < zOf(styles, '.overlay.confirm'));
  assert.match(read('motion.css'), /\.overlay:not\(\.ghost\) ~ \.ghost-page \{ z-index: 50 !important; \}/, '닫히는 모습도 사진 위에서');
});

// 가짜 문서: 열린 창 목록(맨 뒤가 맨 위)과 요소의 조상 관계만 흉내 냅니다.
const node = (name, parent = null, menu = false) => ({
  name, parent, menu,
  contains(el) { for (let x = el; x; x = x.parent) if (x === this) return true; return false; },
  closest(sel) { for (let x = this; x; x = x.parent) if (x.menu && /menu/.test(sel)) return x; return null; },
});
const docWith = (...open) => ({ querySelectorAll: (sel) => (sel === '[aria-modal="true"]' ? open : []) });

test('behindDialog: 맨 위 창 밖의 요소만 가려진 것으로 본다', () => {
  const body = node('body');
  const list = node('목록 줄', body);
  const modal = node('프로필 창', body);
  const inModal = node('창 안 단추', modal);
  const confirm = node('확인 창', body);
  const menu = node('창에서 연 메뉴', body, true);
  const inMenu = node('메뉴 줄', menu);
  assert.equal(behindDialog(list, docWith()), false, '창이 없으면 가려지지 않음');
  assert.equal(behindDialog(list, docWith(modal)), true);
  assert.equal(behindDialog(inModal, docWith(modal)), false);
  assert.equal(behindDialog(inModal, docWith(modal, confirm)), true, '확인 창이 위에 열리면 아래 창도 가려짐');
  assert.equal(behindDialog(inMenu, docWith(modal)), false, '메뉴는 창 위에 뜸');
  assert.equal(behindDialog(null, docWith(modal)), false);
});

test('말풍선과 목록 끌기는 열린 창 뒤에서 뜨거나 이어지지 않는다', () => {
  const ui = read('ui.jsx');
  assert.match(ui, /setTimeout\(\(\) => \{ if \(!behindDialog\(box\.current\)\) setOpen\(true\); \}/);
  assert.match(ui, /const check = \(\) => \{ if \(behindDialog\(box\.current\)\) hide\(\); \};\s*openDialogs\.subs\.add\(check\)/);
  assert.match(read('lib/useSessionDrag.js'), /if \(behindDialog\(drag\.source\)\) \{ finish\(\); return; \}/);
});
