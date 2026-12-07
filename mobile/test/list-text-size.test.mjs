// 홈·채널·다이렉트 메시지 목록의 글씨는 에이전트 목록(ui/tasks.css)과 같은 공통 글씨 단계(--fs-*)를 써요.
// 픽셀 값으로 박으면 화면마다 크기가 달라지고, 폰의 기본 글씨 크기(rem)를 따라 함께 움직이지 않아요(사용자 확정: 에이전트 목록 크기가 기준).
// 숫자 카드의 큰 숫자·물음표 같은 장식 글자와 검색·입력칸(16px 안팎, iOS 확대 막기)은 빼요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = (rel) => readFileSync(new URL(`../src/ui/${rel}`, import.meta.url), 'utf8');
// 주석을 지우고 규칙 하나씩(선택자 { … }) 나눠 font-size·font 축약의 px 값을 찾아요(한 줄에 규칙이 여럿이어도).
const pxSizes = (src) => [...src.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)]
  .flatMap(([, sel, body]) => [...body.matchAll(/font(?:-size)?:[^;]*?(\d*\.?\d+)px/g)].map((m) => `${sel.trim()} ${m[1]}px`));
const ALLOWED = [/\.home-stat-c b /, /\.home-q-mark /, /memo-input/, /\.search input/, /\.m-find /, /^\.chats-screen \.search \d/, /\.home-group \.room-row \.avatar\.lg /];

test('홈·채널·다이렉트 메시지 목록 글씨는 픽셀 값이 아니라 공통 글씨 단계를 써요', () => {
  const left = [...pxSizes(css('home.css')), ...pxSizes(css('chatsFidelity.css'))].filter((s) => !ALLOWED.some((re) => re.test(s)));
  assert.deepEqual(left, []);
});

test('목록 줄의 이름·미리보기·시각은 에이전트 목록의 제목·보조 줄·시각과 같은 단계예요', () => {
  const tasks = css('tasks.css');
  const home = css('home.css');
  const step = (src, sel) => {
    const v = new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{[^}]*font-size:\\s*(var\\(--fs-[a-z0-9]+\\))`).exec(src)?.[1];
    assert.ok(v, `${sel} 의 글씨 단계를 찾지 못했어요(선택자가 바뀌었으면 시험도 고쳐 주세요)`);
    return v;
  };
  assert.equal(step(home, '.home-screen .home-group .room-name'), step(tasks, '.task-text strong'));
  assert.equal(step(home, '.home-screen .home-group .room-preview'), step(tasks, '.task-text small'));
  assert.equal(step(home, '.home-screen .home-group .room-when'), step(tasks, '.task-trailing'));
  assert.equal(step(home, '.home-ask-main .task-text strong'), step(tasks, '.task-text strong'));
});
