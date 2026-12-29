// 채널 방향 카드(FlowDirection.jsx)와 요약 확인 카드(BriefCheck)의 방향 줄·다른 점. 순수 그리기 검사(esbuild + renderToStaticMarkup).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createI18n } from '../core/i18n/index.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(here, '.tmp-flow-direction-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };

// 한 묶음으로 만들어 같은 React 문맥(I18nProvider)을 나눠 써요.
const out = path.join(dir, 'bundle.mjs');
await build({
  stdin: { contents: "export { default as FlowDirection } from './src/components/FlowDirection.jsx'; export { BriefCheck } from './src/components/FlowBrief.jsx'; export { I18nProvider } from './src/lib/i18n.jsx';", resolveDir: path.join(here, '..'), loader: 'js' },
  outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty' },
});
const { FlowDirection, BriefCheck, I18nProvider } = await import(pathToFileURL(out).href);
const ko = createI18n('ko').t;
const en = createI18n('en').t;
const D = (k, p) => ko(`flow.direction.${k}`, p);

const stages = [{ id: 's1', label: '기획' }, { id: 's2', label: '개발' }];
const members = [{ userId: 1, name: '가나', role: '기획' }, { userId: 2, name: '다라', role: '개발' }, { userId: 3, name: '마바', role: '기획' }];
const rows = [
  { stageId: 's1', produce: '화면 시안 2안', decider: { role: '기획' }, done: '1안 선택', quotes: [{ src: 'S1', text: '시안 두 개' }], certainty: 'sure', since: 1 },
  { stageId: 's2', produce: '동작하는 빌드', decider: { userId: 2 }, done: '', quotes: [], certainty: 'guess', since: 1 },
];
const room = { id: 1, direction: { rev: 1, rows, ai: false }, directionRev: 1, directionBy: 1 };
const answers = [{ userId: 1, rev: 1, rows: { s1: 'agree', s2: 'agree' } }];
const base = { roomId: 1, room, answers, members, stages, me: { id: 2 }, flow: { direction: {} }, onToast() {}, initialOpen: true };
const render = (props, locale) => renderToStaticMarkup(React.createElement(I18nProvider, { locale: locale || 'ko' }, React.createElement(FlowDirection, { ...base, ...props })));
const buttons = (html) => (html.match(/<button/g) || []).length;

test('card renders above stage list in InfoPanel order', () => {
  const src = fs.readFileSync(path.join(here, '../src/components/InfoPanel.jsx'), 'utf8');
  const at = (s) => src.indexOf(s);
  assert.match(src, /<section id="info-direction" data-sim-pin>/);
  assert.ok(at('id="info-direction"') > 0 && at('id="info-direction"') < at('<FlowChecks') && at('<FlowChecks') < at('<FlowStages'));
});

test('머리 줄: 제목 · 판 · 상태 · 올린 사람, 줄마다 만들 것·정할 사람·끝 기준·근거 칩·추측', () => {
  const html = render({});
  for (const s of [D('title'), D('version', { rev: 1 }), D('proposed'), D('byPerson', { name: '가나' }), D('produce'), '화면 시안 2안', D('decider'), '다라', D('done'), '1안 선택', '시안 두 개', D('guess')]) assert.ok(html.includes(s), s);
  assert.ok(render({ room: { ...room, direction: { ...room.direction, ai: true } } }).includes(D('byAi', { name: '가나' })));
});

test('근거 칩: 확인된 출처(guide·주소·answer)는 출처 미상이 아니라 그 이름으로', () => {
  const url = 'https://example.com/spec';
  const quoted = [{ ...rows[0], quotes: [{ src: 'guide', text: '시안 두 개' }, { src: url, text: '표로 정리' }] }, { ...rows[1], quotes: [{ src: 'answer', text: '답 문장' }] }];
  const html = render({ room: { ...room, direction: { ...room.direction, rows: quoted } }, flow: { direction: {}, brief: { sources: [{ id: 'S1', kind: 'guide' }, { id: 'S2', kind: 'link', url, title: '명세 문서' }] } } });
  assert.ok(!html.includes(ko('flow.brief.unknownSource')), html);
  for (const s of [ko('main.flowBrief.guideTitle'), '명세 문서', ko('flow.panel.src.answerAny')]) assert.ok(html.includes(s), s);
  assert.ok(render({ room: { ...room, direction: { ...room.direction, rows: quoted } } }).includes(ko('main.flowBrief.guideTitle')), 'brief 없이도 지침은 지침으로');
});

test('조건 답변 칩: 모두가 보는 방향에서는 누구에게나 "조건 답변", 나만 보는 초안에서만 "내가 입력한"(MR-04)', () => {
  const said = rows.map((r) => ({ ...r, quotes: [{ src: 'answer', text: '웹만 해요' }] }));
  const mine = ko('flow.panel.src.answer'), any = ko('flow.panel.src.answerAny');
  for (const id of [1, 2]) { // 올린 사람과 다른 구성원
    const html = render({ room: { ...room, direction: { ...room.direction, rows: said } }, me: { id } });
    assert.ok(html.includes(`>${any}<`));
    assert.ok(!html.includes(mine));
  }
  const draft = render({ room: { ...room, direction: null }, me: { id: 1 }, flow: { direction: { draft: { rows: said, at: 1 } } } });
  assert.ok(draft.includes(mine), '올리기 전 내 초안');
});

test('내 줄에만 [동의]·[반대], 표시는 줄마다 하나(동의가 필요해요), 동의할 줄이 여럿이면 맨 아래 [모두 동의]만 주 단추(DM-104)', () => {
  const html = render({});
  assert.ok(html.includes(`>${D('mineNeeded')}<`));
  assert.equal((html.match(/class="chip/g) || []).length, rows.length, '펼친 동안 머리에는 없고 줄마다 하나(영어에서 머리 줄이 넘치지 않게)');
  assert.match(html, new RegExp(`btn sm primary"[^>]*>${D('agree')}<`), '동의할 줄이 하나면 그 줄의 [동의]가 주 단추');
  assert.ok(html.includes(`>${D('agree')}<`) && html.includes(`>${D('fixRow')}<`) && html.includes(`>${D('object')}<`));
  assert.ok(!html.includes(`>${D('agreeAll')}<`), '내 줄이 하나면 [모두 동의] 없음');
  const two = render({ me: { id: 1 }, answers: [], members: [{ userId: 1, name: '가나', role: '기획' }, { userId: 2, name: '다라', role: '개발' }], room: { ...room, direction: { rev: 1, rows: [{ ...rows[0], decider: { userId: 1 } }, { ...rows[1], decider: { userId: 1 } }] } } });
  assert.ok(two.indexOf(`>${D('agreeAll')}<`) > two.lastIndexOf(`>${D('agree')}<`));
  assert.equal((two.match(/primary/g) || []).length, 1, '주 단추는 [모두 동의] 하나');
});

test('waiting member sees no ✓ for others who didn\'t answer', () => {
  const html = render({ answers: [], me: { id: 99 } });
  assert.ok(!html.includes('✓'), '아무도 답하지 않았으면 ✓ 없음');
  assert.ok(html.includes(D('waitingFor', { name: '가나' })) && html.includes(D('waitingFor', { name: '다라' })));
  const some = render({ me: { id: 99 } });
  assert.ok(some.includes('✓ 가나') && !some.includes('✓ 다라') && !some.includes('✓ 마바'));
  assert.ok(some.includes(D('waitingFor', { name: '다라' })));
  assert.ok(!render({}).includes(D('waitingFor', { name: '다라' })), '나를 기다린다고 나에게 말하지 않음(위에 "동의가 필요해요"가 있음)');
});

test('내가 답할 것이 없으면 한 줄로 접히고(누구를 기다리는지·단계 수), 있으면 펼쳐져요. 고치기 이벤트는 접힌 카드도 펼쳐요(DM-104)', async (tt) => {
  const folded = render({ initialOpen: null, me: { id: 1 } });
  assert.match(folded, /aria-expanded="false"/);
  assert.ok(!folded.includes('화면 시안 2안'));
  assert.match(folded, /(다라|마바) 님 외 1명을 기다려요/);
  const settled = render({ initialOpen: null, me: { id: 1 }, answers: [1, 2, 3].map((userId) => ({ userId, rev: 1, rows: { s1: 'agree', s2: 'agree' } })) });
  assert.ok(settled.includes(`>${D('agreed')}<`) && settled.includes(D('stages', { n: 2 })) && !settled.includes('화면 시안 2안'));
  assert.match(render({ initialOpen: null }), /aria-expanded="true"/);

  const { act } = await import('react');
  const { mountMini } = await import('./support/miniDom.mjs');
  const m = await mountMini(tt, act);
  const on = {};
  globalThis.window.addEventListener = (type, fn) => { on[type] = fn; };
  await m.render(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(FlowDirection, { ...base, initialOpen: null, me: { id: 1 } })));
  assert.ok(!m.container.textContent.includes('화면 시안 2안'));
  await act(async () => on['room:direction-revise']({ detail: { roomId: 1, stageId: 's1' } }));
  assert.ok(m.container.querySelector('textarea'), '그 줄의 고치기 칸이 열림');
});

test('늦게 온 사람의 줄: mineNeeded', () => {
  assert.ok(render({}).includes(D('mineNeeded')));
  assert.ok(!render({ me: { id: 1 } }).includes(D('mineNeeded')));
});

test('object disabled until a reason is typed', () => {
  // 처음 그릴 때는 이유 입력이 닫혀 있어요. 닫힌 [반대]는 이유 입력을 여는 단추이고, 입력이 열린 [반대]는 이유가 비면 꺼져 있어요.
  const src = fs.readFileSync(path.join(here, '../src/components/FlowDirection.jsx'), 'utf8');
  assert.match(src, /disabled=\{!!busy \|\| !reason\.trim\(\)\}/);
  assert.ok(render({}).includes(`>${D('object')}<`));
});

test('locked waiting → the same loading line as everywhere else, zero buttons', () => {
  const html = render({ room: { ...room, direction: null, directionLocked: 'waiting' } });
  assert.ok(html.includes('불러오는 중') && buttons(html) === 0);
  const viaFlow = render({ room: { ...room, direction: null }, flow: { direction: { locked: 'waiting' } } });
  assert.ok(viaFlow.includes('불러오는 중') && buttons(viaFlow) === 0);
});

test('draft → one [채널에 올리기], no 동의', () => {
  const html = render({ room: { id: 1, direction: null, directionRev: 0 }, flow: { direction: { draft: { id: 'e1', rows } } } });
  assert.equal(buttons(html.replace(/<button[^>]*evidence-chip[^>]*>/g, '')), 2, '[채널에 올리기]와 [그만두기]뿐');
  assert.equal((html.match(/btn primary/g) || []).length, 1, '주 단추는 하나');
  assert.ok(html.includes(`>${D('post')}<`) && !html.includes(`>${D('agree')}<`) && !html.includes(`>${D('agreeAll')}<`));
});

test('I1: the draft card says posting records the poster\'s agreement, next to [채널에 올리기] (ko and en)', () => {
  for (const [loc, tr] of [['ko', ko], ['en', en]]) {
    const notice = tr('flow.direction.postAgrees');
    assert.ok(notice && notice !== 'flow.direction.postAgrees', loc);
    const html = render({ room: { id: 1, direction: null, directionRev: 0 }, flow: { direction: { draft: { id: 'e1', rows } } } }, loc);
    assert.ok(html.includes(notice), loc);
    assert.ok(html.indexOf(notice) < html.indexOf(`>${tr('flow.direction.post')}<`), 'the notice sits with the post button');
    const revision = render({ room, flow: { direction: { draft: { id: 'd1', rows } } } }, loc);
    assert.ok(revision.includes(notice), 'a revision draft shows it too');
    assert.ok(!render({}, loc).includes(notice), 'no draft: no notice');
  }
  assert.equal(ko('flow.direction.postAgrees'), '올리면 동의로 기록돼요.');
});

test('vacant row is shown as an empty seat, never as agreed', () => {
  const html = render({ room: { ...room, direction: { rev: 1, rows: [{ ...rows[0], decider: { role: '' } }] } }, members: [] , answers: [] });
  assert.ok(html.includes(D('emptySeat')) && !html.includes(`>${D('agreed')}<`));
});

test('solo BriefCheck: one button labeled soloConfirm', () => {
  const brief = { id: 'e1', confirm: 'wait', solo: true, draft: { rows }, summary: { goal: '목표', scope: [], decided: [], open: [] }, sources: [] };
  const html = renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(BriefCheck, { roomId: 1, brief, members, stages, onToast() {} })));
  assert.ok(html.includes(`>${D('soloConfirm')}<`) && !html.includes(ko('flow.briefUi.confirm')));
  assert.ok(html.indexOf('화면 시안 2안') > 0 && html.indexOf('화면 시안 2안') < html.indexOf('목표'), '초안 줄이 요약 위');
  const plain = renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(BriefCheck, { roomId: 1, brief: { ...brief, solo: false, draft: null }, onToast() {} })));
  assert.ok(plain.includes(ko('flow.briefUi.confirm')) && !plain.includes(D('soloConfirm')));
});

test('solo draft rows: a vacant decider shows me (the only member), never an empty seat; a shared draft keeps the empty seat', () => {
  const vacantRows = [{ ...rows[0], decider: { role: '' } }, { ...rows[1], decider: { userId: 99 } }];
  const solo = [{ userId: 1, name: '가나', role: '' }, { userId: 7, name: '나간사람', disabled: true }];
  const brief = { id: 'e1', confirm: 'wait', solo: true, draft: { rows: vacantRows }, summary: { goal: '목표' }, sources: [] };
  for (const [loc, tr] of [['ko', ko], ['en', en]]) {
    const html = renderToStaticMarkup(React.createElement(I18nProvider, { locale: loc }, React.createElement(BriefCheck, { roomId: 1, brief, members: solo, stages, onToast() {} })));
    assert.ok(!html.includes(tr('flow.direction.emptySeat')), `${loc}: no empty seat in a solo draft`);
    assert.equal((html.match(/>가나</g) || []).length, 2, `${loc}: both rows name me`);
    assert.ok(!html.includes('나간사람'));
  }
  const shared = render({ room: { id: 1, direction: null, directionRev: 0 }, flow: { direction: { draft: { id: 'e1', rows: vacantRows } } } });
  assert.equal((shared.match(new RegExp(`>${D('emptySeat')}<`, 'g')) || []).length, 2, 'a shared channel draft still shows the empty seat');
});

test('saved solo direction: a vacant decider shows me, not an empty seat; a shared channel keeps the empty seat', () => {
  const vacantRows = [{ ...rows[0], decider: { role: '' } }, { ...rows[1], decider: { userId: 99 } }];
  const solo = [{ userId: 1, name: '가나', role: '' }];
  const soloRoom = { id: 1, direction: { rev: 1, rows: vacantRows, ai: true, solo: true }, directionRev: 1, directionBy: 1 };
  for (const [loc, tr] of [['ko', ko], ['en', en]]) {
    const html = render({ room: soloRoom, members: solo, answers: [], me: { id: 1 } }, loc);
    assert.ok(html.includes(tr('flow.direction.solo')), `${loc}: decided alone`);
    assert.ok(!html.includes(tr('flow.direction.emptySeat')), `${loc}: no empty seat on a solo direction`);
    assert.ok((html.match(/>가나</g) || []).length >= 2, `${loc}: both rows name me`);
    const closing = render({ room: soloRoom, members: solo, answers: [], me: { id: 1 }, stages: [stages[0]] }, loc); // a row nobody needs to answer (vacant row state)
    assert.ok(!closing.includes(tr('flow.direction.emptySeat')), `${loc}: the vacant row state chip is not an empty seat either`);
  }
  const two = [{ userId: 1, name: '가나', role: '' }, { userId: 2, name: '다라', role: '' }];
  const shared = render({ room: { ...soloRoom, direction: { ...soloRoom.direction, solo: false } }, members: two, answers: [], me: { id: 1 } });
  assert.ok(shared.includes(D('emptySeat')), 'a shared channel still shows the empty seat');
});

test('M5: my own [이 줄 고치기] draft in a solo channel is still shown, with me as the decider of a vacant row', () => {
  const vacantRows = [{ ...rows[0], decider: { role: '' } }];
  const solo = [{ userId: 1, name: '가나', role: '' }];
  const html = render({ room: { id: 1, direction: null, directionRev: 0 }, members: solo, me: { id: 1 }, flow: { direction: { draft: { id: 'o1', rows: vacantRows, own: true, solo: true } } } });
  assert.ok(html.includes(`>${D('post')}<`), 'the own draft card is shown');
  assert.ok(!html.includes(D('emptySeat')) && html.includes('>가나<'));
  assert.equal(render({ room: { id: 1, direction: null, directionRev: 0 }, members: solo, me: { id: 1 }, flow: { direction: { draft: { id: 'e1', rows: vacantRows, solo: true } } } }), '', 'the brief draft in a solo channel stays on the summary card');
});

test('diff shown at top of BriefCheck', () => {
  const brief = { id: 'e1', confirm: 'wait', diff: [{ stageId: 's1', field: 'done', says: '2안 선택', quote: '2안' }], summary: { goal: '목표', scope: [], decided: [], open: [] }, sources: [] };
  const html = renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(BriefCheck, { roomId: 1, brief, stages, onToast() {} })));
  assert.ok(html.includes(D('diffTitle')) && html.includes('2안 선택'));
  assert.ok(html.includes('기획') && !html.includes('>s1<'), '단계 이름(아이디 아님)');
  assert.ok(!html.includes(D('diffAsk')), '고칠 카드가 없으면 링크 숨김');
  const withCard = renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(BriefCheck, { roomId: 1, brief, stages, onRevise() {}, onToast() {} })));
  assert.ok(withCard.includes(`>${D('diffAsk')}<`));
  assert.ok(html.indexOf(D('diffTitle')) < html.indexOf('목표'));
  assert.ok(!renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(BriefCheck, { roomId: 1, brief: { ...brief, diff: [] }, onToast() {} }))).includes(D('diffTitle')));
});

test('요약이 길면 목표와 아직 정하지 않은 것만 먼저 보이고 나머지는 "자세히"에 접어요(DM-104)', () => {
  const line = (text) => ({ text, src: [] });
  const draw = (summary) => renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(BriefCheck, { roomId: 1, brief: { id: 'e1', confirm: 'wait', summary, sources: [] }, stages, onToast() {} })));
  const long = draw({ goal: '환불 화면', scope: [line('범위1'), line('범위2'), line('범위3')], decided: [line('정함1')], open: [line('미정1')] });
  const fold = long.match(/<details class="flow-fold">(.*?)<\/details>/s)?.[1] || '';
  assert.ok(fold.includes('자세히') && fold.includes('범위3') && fold.includes('정함1') && !fold.includes('미정1'));
  assert.ok(long.indexOf('미정1') < long.indexOf('<details'));
  assert.ok(!draw({ goal: '환불 화면', scope: [line('범위1')], decided: [], open: [line('미정1')] }).includes('<details'), '짧으면 접지 않음');
});

test('en locale renders en copy', () => {
  const html = render({}, 'en');
  const E = (k, p) => en(`flow.direction.${k}`, p);
  for (const s of [E('title'), E('agree'), E('object'), E('waitingFor', { name: '마바' })]) assert.ok(html.includes(s), s);
  assert.ok(!html.includes(D('title')));
});

test('no 괄호 조사 or "AI" in copy', () => {
  const html = render({});
  for (const loc of [ko, en]) {
    for (const k of ['title', 'draft', 'proposed', 'agreed', 'split', 'solo', 'byAi', 'byPerson', 'stages', 'waitingMany', 'agree', 'agreeAll', 'fixRow', 'object', 'objectReason', 'post', 'propose', 'waitingFor', 'mine', 'mineNeeded', 'soloConfirm', 'diffTitle', 'diffAsk', 'keyWaiting', 'postAgrees']) {
      const s = loc(`flow.direction.${k}`, { name: '가나', rev: 1, n: 2 });
      assert.doesNotMatch(s, /\((을|를|이|가|은|는|와|과)\)/, s);
      assert.doesNotMatch(s, /\bAI\b/, s);
    }
  }
  assert.doesNotMatch(html, /\bAI\b/);
});

test('fix round 1: [이 줄 고치기] on every row for an active member, agree/object only where I am needed', () => {
  const html = render({ me: { id: 1 }, answers: [{ userId: 1, rev: 1, rows: { s1: 'agree', s2: 'agree' } }] }); // 나는 이미 모두 동의함
  const outsider = render({ me: { id: 4 }, room: { ...room, direction: { rev: 1, rows: [rows[0]] } }, members: [...members, { userId: 4, name: '사아', role: '디자인' }] }); // 이 줄에 이름이 없음
  assert.equal((outsider.match(new RegExp(`>${D('fixRow')}<`, 'g')) || []).length, 1);
  assert.ok(!outsider.includes(`>${D('agree')}<`));
  assert.equal((html.match(new RegExp(`>${D('fixRow')}<`, 'g')) || []).length, 2, '동의한 줄·이름 없는 줄에도 고치기');
  assert.ok(!html.includes(`>${D('agree')}<`) && !html.includes(`>${D('object')}<`));
  assert.ok(!render({ me: { id: 99 } }).includes(`>${D('fixRow')}<`), '구성원이 아니면 없음');
});

test('fix round 1: othersAgreed hint, objection note, discard button, no raw error', () => {
  const two = { room: { ...room, direction: { rev: 1, rows: [rows[0]] } }, members: members.slice(0, 2) };
  const hint = render({ ...two, me: { id: 1 }, members: [{ userId: 1, name: '가나', role: '기획' }, { userId: 3, name: '마바', role: '기획' }], answers: [{ userId: 3, rev: 1, rows: { s1: 'agree' } }] });
  assert.ok(hint.includes(D('onlyYouLeft')));
  const note = render({ ...two, room: { ...room, direction: { rev: 1, rows: [{ ...rows[0], decider: { userId: 2 } }] } }, me: { id: 1 }, answers: [{ userId: 2, rev: 1, rows: { s1: 'object' }, note: '범위가 커요' }] });
  assert.ok(note.includes(D('objectedNotice', { name: '다라', stage: '기획', reason: '범위가 커요' })));
  const draft = render({ room: { id: 1, direction: null, directionRev: 0 }, flow: { direction: { draft: { id: 'e1', rows } } } });
  assert.ok(draft.includes(`>${D('discard')}<`) && draft.includes(`>${D('post')}<`));
  const src = fs.readFileSync(path.join(here, '../src/components/FlowDirection.jsx'), 'utf8');
  assert.ok(!/e\??\.message/.test(src), '원문 오류 글을 그대로 보이지 않음');
  assert.match(src, /if \(!send\) return false/);
  assert.equal((src.match(/objectReason/g) || []).length, 2, '반대 이유는 입력칸의 보이는 글과 읽는 이름으로만(위에 같은 말을 또 적지 않음)');
});

test('fix round 1: revise event opens the card form; decider name shows in the draft rows', async () => {
  const src = fs.readFileSync(path.join(here, '../src/components/FlowDirection.jsx'), 'utf8');
  assert.match(src, /addEventListener\?\.\(DIRECTION_REVISE_EVENT/);
  for (const f of ['FlowPanel.jsx']) assert.match(fs.readFileSync(path.join(here, '../src/components', f), 'utf8'), /DIRECTION_REVISE_EVENT[\s\S]{0,400}stageId/);
  const html = renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(BriefCheck, { roomId: 1, brief: { id: 'e1', confirm: 'wait', solo: true, draft: { rows }, summary: { goal: '목표' }, sources: [] }, members, stages, onToast() {} })));
  assert.ok(html.includes('다라') && !html.includes(D('emptySeat')) && html.includes('기획') && !html.includes('>s2<'));
  assert.doesNotMatch(fs.readFileSync(path.join(here, '../src/components/WorkspacePanel.jsx'), 'utf8').match(/<BriefCheck[^\n]*/)[0], /onRevise/, '작업 공간에는 카드가 없어 링크 없음');
});
