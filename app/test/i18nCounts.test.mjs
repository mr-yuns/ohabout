// 천이 넘는 수에 쉼표가 빠지지 않게(정함 128): 세는 수(사람·글·줄의 개수)는 "1,234", 가리키는 번호(몇 번째 줄·쪽)는 "1234".
//  1) 함수로 쓴 사전: 자리마다 1234 를 넣어 보고, 세는 자리인데 쉼표 없는 1234 가 나오면 떨어져요(고치는 법: ${p.n} → ${h.number(p.n)}).
//  2) 화면이 사전을 거치지 않고 바로 그리는 수({list.length}·{count}·{total}): lib/format.js 의 num() 을 거치지 않으면 떨어져요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { COUNTED, createI18n } from '../core/i18n/index.mjs';
import ko from '../core/i18n/ko/index.mjs';
import en from '../core/i18n/en/index.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const { parse } = createRequire(import.meta.url)('@babel/parser');
const N = 1234;
const bare = (s) => /(^|[^\d,.])1234(?!\d)/.test(s);
// 함수로 쓴 사전에만 있는 세는 자리 이름
const COUNTS = new Set([...COUNTED, 'stopped', 'steps', 'omitted', 'jobs', 'repeats', 'shown', 'bots', 'open', 'floor', 'rounds', 'stay', 'wins', 'votes', 'abstain', 'score', 'pts', 'items', 'held',
  'members', 'pending', 'minPlayers', 'maxPlayers', 'signupLimit', 'tasksPerPost', 'tasksPerStage', 'filesPerMessage', 'maxTargets', 'maxAiHops', 'uploadsPerMinute', 'pendingFiles', 'feedbackPerDay',
  'botAliasMax', 'sealedBodyMax', 'activeInviteLinkLimit', 'maxPins', 'roomsPerMinute', 'gamesPerRoom', 'svcNameMax', 'svcAskListMax', 'mentionsMax', 'extAskListMax', 'triggersPerBot']);
// 한국어에서 세는 말이 바로 붙은 수(이름이 새로워도 잡아요). "1234번째"·"1234줄부터"는 가리키는 번호예요
const UNIT = /(^|[^\d,.])1234(개|명|건|곳|표|장|자(까지| 이상| 이하)|번(?!째)|줄(?!부터)|일 (지남|남음|전|동안))/;
// 가리키는 번호이거나 수가 아니라 글이 들어오는 자리: 쉼표가 없어야 해요
const NOT_COUNT = [
  /^agents\.look\.fromLine n$/, /^ai\.permit\.hiddenLine n$/, /^ai\.parts\.openLine n$/, /^review\.fromLine n$/, /^mobile\.review\.line n$/, // 줄 번호
  /^chat\.filePreview\.page n$/, /^mobile\.viewer\.nth n$/, /^core\.link\.\w+Nth n$/, /^notes\.local\.status\.retryingN n$/, // 몇 쪽·몇 번째
  /^games\.(record\.day|raceUi\.rankLabel|wordUi\.quizMine|secretUi\.nightPanelNote) n$/, /^games\.wheel\.result rounds$/, // 몇째 날·몇 등·고른 번호·몇 회차
  /^games\.wordUi\.answered(Mine|Count) b$/, // 게임에 든 사람 수(천이 될 수 없음)
  /^errors\.sched_cron_range (min|max)$/, // cron 칸에 쓰는 값
  /^desktop\.dialog\.confirm\.(switch|add)Ask more$/, /^desktop\.dialog\.busy\.message\w+ ask$/, /^notes\.svc\.(card\.needsOwner|wait) wait$/, /^notes\.local\.svc\.\w+ files$/, /^main\.worktree\.note\.\w+ files$/, /^main\.worktree\.note\.commitDeclined left$/, /^notes\.local\.flowRun\.planSummary lines$/, /^misc\.schedule\.lateRooms rooms$/, // 문장·이름 목록
];
const used = new Set();
const allowed = (key, name) => { const r = NOT_COUNT.find((x) => x.test(`${key} ${name}`)); if (r) used.add(r); return !!r; };

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}
/** 사전 함수가 읽는 자리 이름들: p.n · p?.n · ({ n }) */
const slotsOf = (fn) => {
  const src = String(fn);
  return [...new Set([...[...src.matchAll(/\bp\??\.(\w+)/g)].map((m) => m[1]), ...[...(/^\(?\{([^}]*)\}/.exec(src)?.[1] || '').matchAll(/\w+/g)].map((m) => m[0])])];
};
/** 그 자리에 1234 를 넣었을 때 쉼표 없이 나온 글('' 이면 없음). 갈래마다 그려지게 다른 자리는 여러 값으로 바꿔 봐요. */
function leak(t, key, fn, name) {
  const slots = slotsOf(fn);
  for (const other of [2, 'X', 0, 1, '', true, undefined, 1500]) {
    let text = '';
    try { text = t(key, Object.fromEntries(slots.map((s) => [s, s === name ? N : other]))); } catch { continue; }
    if (bare(text)) return text;
  }
  return '';
}

for (const [loc, dict] of [['ko', ko], ['en', en]]) {
  test(`함수로 쓴 사전의 세는 수에는 천 단위 쉼표가 있다(${loc})`, () => {
    const { t } = createI18n(loc);
    const bad = [];
    let seen = 0;
    for (const [key, v] of Object.entries(flatten(dict))) {
      if (typeof v !== 'function') continue;
      for (const name of slotsOf(v)) {
        if (allowed(key, name)) continue;
        const text = leak(t, key, v, name);
        seen += 1;
        if (text && (COUNTS.has(name) || UNIT.test(text))) bad.push(`${key} {${name}}: ${text.slice(0, 80)}`);
      }
    }
    assert.ok(seen > 1000, `본 자리 ${seen}`);
    assert.deepEqual(bad, [], '\n세는 수면 ${h.number(p.이름)} 으로, 가리키는 번호나 글이면 NOT_COUNT 에 더해 주세요');
  });
}

test('글자로 쓴 한국어 사전도 세는 말이 붙은 수에는 쉼표가 있다(COUNTED 에 없는 이름)', () => {
  const { t } = createI18n('ko');
  const bad = [];
  for (const [key, v] of Object.entries(flatten(ko))) {
    if (typeof v !== 'string') continue;
    for (const name of new Set([...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))) if (UNIT.test(t(key, { [name]: N })) && !allowed(key, name)) bad.push(`${key} {${name}}: ${v.slice(0, 80)}`);
  }
  assert.deepEqual(bad, [], '\n함수로 바꿔 ${h.number(p.이름)} 으로 써 주세요');
});

test('쉼표를 넣지 않는 자리 목록에 쓰지 않는 줄이 없다', () => {
  assert.deepEqual(NOT_COUNT.filter((r) => !used.has(r)).map(String), []);
});

test('가리키는 번호에는 쉼표가 없고, 같은 문구의 세는 수에는 있다', () => {
  const k = createI18n('ko').t;
  const e = createI18n('en').t;
  const say = (key, p) => [k(key, p), e(key, p)];
  assert.deepEqual(say('agents.look.fromLine', { n: N }), ['(1234줄부터)', '(from line 1234)']);
  assert.deepEqual(say('ai.parts.openLine', { n: N }), ['1234번째 줄을 열어 봐요.', 'Open line 1234.']);
  assert.deepEqual(say('ai.permit.hiddenLine', { n: N }), ['1234번째 줄', 'Line 1234']);
  assert.deepEqual(say('review.fromLine', { n: N }), ['1234번째 줄부터', 'From line 1234']);
  assert.deepEqual(say('mobile.review.line', { n: N }), ['1234번째 줄', 'Line 1234']);
  assert.deepEqual(say('mobile.review.lines', { from: N, to: 2345 }), ['1234~2345번째 줄', 'Lines 1234–2345']);
  assert.deepEqual(say('chat.filePreview.page', { name: 'a.pdf', n: N }), ['a.pdf 1234쪽', 'a.pdf page 1234']);
  assert.deepEqual(say('mobile.viewer.nth', { n: N, total: 2345 }), ['2,345개 중 1234번째', '1234 of 2,345']);
  // 세는 줄은 쉼표
  assert.deepEqual(say('ai.parts.lines', { n: N }), ['1,234줄', '1,234 lines']);
  // 카드 메모의 줄은 안쪽 함수가 그려 위의 자리 찾기에 걸리지 않아요
  assert.deepEqual(say('notes.svc.note', { noteCode: 'ownLeft', nBranch: 'b', nOwn: N, nOver: 'merged', nOverPr: N, nOverBranch: 'a', nOverLeft: N }), [
    '앞 PR(#1234)이 병합돼 새 브랜치에서 했어요. 올리지 않은 커밋 1,234개는 브랜치 a에 그대로 있어요.\n주인이 브랜치 b에 더한 커밋 1,234개는 올리지 않았어요.',
    "The earlier PR (#1234) was merged, so this is on a new branch. 1,234 unpushed commits are still on branch a.\nDidn't push the 1,234 commits the owner added to branch b.",
  ]);
  // 글로 만든 값("99+")과 빈 값은 그대로("NaN" 이 보이지 않게)
  const { number } = createI18n('ko');
  assert.deepEqual([number('99+'), number('1,234'), number(''), number(undefined), number('1234'), number(0)], ['99+', '1,234', '', '', '1,234', '0']);
  for (const planted of ['다시 로그인하세요', '010-1234-5678', '3/5']) assert.equal(number(planted), 'NaN', `수 칸에 심은 것은 보이지 않아요(l10n.mjs): ${planted}`);
  // 큰 단위로 줄인 수도 천이 넘으면 쉼표
  assert.equal(createI18n('ko').t('bots.tokens', { n: 12345678 }), '1,234.6만');
  assert.equal(createI18n('en').t('bots.tokens', { n: 1234567890 }), '1,234.6M');
});

// ---------- 화면이 바로 그리는 수
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? (d.name === 'node_modules' ? [] : files(path.join(dir, d.name))) : d.name.endsWith('.jsx') ? [path.join(dir, d.name)] : []));
const COUNT_NAME = /(\.length|(^|\.)(count|total|added|removed)|[a-z](Count|Total))$/;
// 천이 될 수 없는 자리(글자 수 제한 30·60, 정해진 단계 수)와 이미 글인 값
const DRAWN = {
  'app/src/components/Rail.jsx': ['count'], // 99+ 로 줄인 값
  'app/src/components/Game.jsx': ['foot.count'], 'mobile/src/ui/Game.jsx': ['foot.count'], // "3/5명" 글
  'app/src/components/SecretGames.jsx': ['skipCount'], // "바로 투표 1/3" 글
  'app/src/dialogs/Settings.jsx': ['v.length'], 'app/src/components/WorkspaceParts.jsx': ['extras.length'],
  'app/src/components/SvcWiz.jsx': ['total'], 'app/src/components/Onboarding.jsx': ['pills.length'], 'app/src/components/WordGames.jsx': ['st.count'],
  'app/src/components/ServiceBotStart.jsx': ['steps.length'],
};
test('화면이 바로 그리는 세는 수는 num() 을 거친다(Mac·폰)', () => {
  const bad = [];
  let seen = 0;
  for (const file of [...files(path.join(root, 'app/src')), ...files(path.join(root, 'mobile/src'))]) {
    const rel = path.relative(root, file);
    const code = fs.readFileSync(file, 'utf8');
    const src = (n) => code.slice(n.start, n.end).replace(/\?\./g, '.');
    const drawn = (e, capped = false) => {
      if (!e) return;
      if (e.type === 'ConditionalExpression') { const cap = capped || /> ?99\b/.test(src(e.test)); drawn(e.consequent, cap); drawn(e.alternate, cap); }
      else if (e.type === 'LogicalExpression') { if (e.operator !== '&&') drawn(e.left, capped); drawn(e.right, capped); }
      else if (e.type === 'TemplateLiteral') e.expressions.forEach((x) => drawn(x, capped));
      else if (e.type === 'BinaryExpression' && e.operator === '-') { drawn(e.left, capped); }
      else if (['MemberExpression', 'OptionalMemberExpression', 'Identifier'].includes(e.type) && !capped && COUNT_NAME.test(src(e)) && !(DRAWN[rel] || []).includes(src(e))) bad.push(`${rel}:${e.loc.start.line} {${src(e)}}`);
      else if (e.type === 'CallExpression' && src(e.callee) === 'num') seen += 1;
    };
    const walk = (n, parent) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach((x) => walk(x, parent)); return; }
      if (n.type === 'JSXExpressionContainer' && parent?.type !== 'JSXAttribute') drawn(n.expression);
      for (const k in n) if (!['loc', 'start', 'end'].includes(k) && !/Comments$/.test(k)) walk(n[k], n.type ? n : parent);
    };
    walk(parse(code, { sourceType: 'module', plugins: ['jsx'] }).program, null);
  }
  assert.ok(seen > 60, `num 을 쓰는 자리 ${seen}`);
  assert.deepEqual(bad, [], '\n{x.length} 대신 {num(x.length)} 로 그려 주세요(lib/format.js)');
});
