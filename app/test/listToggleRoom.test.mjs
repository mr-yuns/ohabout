// 둘째 칸을 접으면 접기·펼치기 단추(.list-toggle)가 맨 왼쪽 위 책상의 탭 줄 앞(카드 안 9~37px)에 놓여요. 그 탭 줄은 단추만큼 비워야 해요.
// 스타일 파일을 실제로 읽어 어느 규칙이 이기는지 재요(선택자 하나하나의 생김새가 아니라 결과를 봐요).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 들어가는 순서: 컴포넌트가 부르는 workspace-layout.css 가 먼저, 그다음 main.jsx 의 styles.css·home.css·shell.css
const css = ['workspace-layout.css', 'styles.css', 'home.css', 'shell.css'].map((f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
const classes = (s) => (s.match(/\.[\w-]+/g) || []).map((c) => c.slice(1));
/** 요소 하나(class 묶음)에 맞는지: .a.b · :is(.a, .b) · :not(.a) · [data-x]. 모르는 모양이면 맞지 않음 */
function fits(part, el) {
  let rest = part;
  rest = rest.replace(/:(is|not)\(([^()]*)\)/g, (_, kind, list) => { const any = list.split(',').some((x) => fits(x.trim(), el)); return (kind === 'is') === any ? '' : '§'; });
  rest = rest.replace(/\[([\w-]+)\]/g, (_, a) => (el.split(' ').includes(`[${a}]`) ? '' : '§'));
  return !/[^\w.-]/.test(rest) && classes(rest).every((c) => el.split(' ').includes(c));
}
/** 뿌리부터 이어지는 요소들(path)의 마지막 요소에 맞는지: 빈칸(자손)과 > (바로 아래) */
function matches(selector, path) {
  const parts = selector.replace(/\s*>\s*/g, ' >').match(/>?(?:[^\s(]|\([^)]*\))+/g) || [];
  const go = (i, at) => {
    const child = parts[i].startsWith('>');
    if (!fits(parts[i].replace(/^>/, ''), path[at])) return false;
    if (i === 0) return true;
    if (child) return go(i - 1, at - 1);
    for (let k = at - 1; k >= 0; k--) if (go(i - 1, k)) return true;
    return false;
  };
  const safe = (i, at) => { try { return go(i, at); } catch { return false; } };
  return parts.length > 0 && safe(parts.length - 1, path.length - 1);
}
/** 앞쪽 여백(px): 이기는 규칙의 값. :is 안은 하나만 세요 */
function leftPad(path) {
  const bar = path.at(-1).split(' ')[0];
  let won = { rank: -1, value: 0 };
  for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!sel.includes(bar)) continue;
    const m = /(?:^|;)\s*padding(-left)?\s*:\s*([^;]+)/.exec(body);
    if (!m) continue;
    const v = m[2].trim().split(/\s+/);
    const value = parseFloat(m[1] ? v[0] : v[3] ?? v[1] ?? v[0]);
    for (const one of sel.trim().split(/,(?![^(]*\))/)) {
      const s = one.trim();
      if (!matches(s, path)) continue;
      const rank = (s.replace(/:is\(([^,()]*)[^()]*\)/g, '$1').match(/[.[]/g) || []).length;
      if (rank >= won.rank) won = { rank, value };
    }
  }
  return won.value;
}
const agentBar = (app, body = '') => leftPad([`app ${app}`, 'home-workarea', 'main home solo', `solo-body ${body} slotted`, 'session-desk', 'session-desk-toolbar']);
const chatBar = (app) => leftPad([`app ${app}`, 'main chat-desk', 'chat-desk-body', 'chat-pane [data-corner]', 'chat-tabbar']);

test('목록이 어떻게 접혀도(사람이·저절로, 채널 목록이든 에이전트 목록이든) 맨 왼쪽 위 에이전트 탭 줄은 펼치기 단추만큼 비워요(S2A-17)', () => {
  // 채널 목록을 보던 중 옆 칸을 열어 저절로 접힘: 에이전트 화면은 제 목록이 접힌 줄 몰라요(list-closed·narrow 없음)
  assert.equal(agentBar('side-hidden work-both first-agent'), 42, '나란히, 작업이 왼쪽');
  assert.equal(agentBar('side-hidden work-both first-agent work-rows'), 42, '위아래, 작업이 위');
  assert.equal(agentBar('side-hidden'), 42, '작업만 보임');
  assert.equal(agentBar('side-hidden', 'list-closed narrow'), 42, '에이전트 목록이 접힘');
  assert.equal(agentBar('', 'list-closed'), 42);
});

test('단추가 놓이지 않는 탭 줄은 비우지 않아요: 목록이 열려 있거나 오른쪽·아래에 있는 책상', () => {
  assert.equal(agentBar(''), 8, '목록이 열림');
  assert.equal(agentBar('work-both first-agent'), 8);
  for (const body of ['', 'list-closed', 'list-closed narrow']) assert.equal(agentBar('side-hidden work-both first-chat', body), 8, `작업이 오른쪽(${body || '목록 모름'})`);
  assert.equal(chatBar('side-hidden work-both first-chat'), 42, '왼쪽 채널');
  assert.equal(chatBar('side-hidden work-both first-agent'), 8, '오른쪽 채널');
});
