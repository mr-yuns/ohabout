// 채널에 공유: 긴 답은 "전체 / 앞부분만" 가운데 골라 올릴 수 있어요. 앞부분은 답에 있는 글을 문단 단위로 자른 것(lib/shareLead.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { shareLead } from '../src/lib/shareLead.js';
import { createI18n } from '../core/i18n/index.mjs';

const para = (word, n) => Array.from({ length: n }, (_, i) => `${word} ${i + 1}번째 문장이에요.`).join(' ');

test('짧은 답이나 앞부분이 전체와 별 차이 없는 답은 고를 것이 없어요', () => {
  assert.equal(shareLead(''), '');
  assert.equal(shareLead(undefined), '');
  assert.equal(shareLead(para('짧은', 10)), '');
  // 제목 없는 한 문단짜리 긴 답: 앞부분이 전체의 70%를 넘으면 나누지 않아요.
  assert.equal(shareLead(para('한 문단', 60)), '');
});

test('제목 없이 시작하면 첫 제목 앞까지, 제목으로 시작하면 그 구역까지', () => {
  const intro = `결론부터 말하면 A안이에요.\n\n${para('이유', 6)}`;
  const rest = `## 근거\n\n${para('근거', 90)}\n\n## 남은 일\n\n- 하나\n- 둘`;
  assert.equal(shareLead(`${intro}\n\n${rest}`), intro);
  const first = `## 결론\n\nA안으로 가요.\n\n${para('요약', 5)}`;
  assert.equal(shareLead(`${first}\n\n${rest}`), first);
  // 제목 바로 아래 제목(본문 없이 이어진 제목)은 같은 구역으로 봐요.
  const nested = `# 검토 결과\n\n## 결론\n\nA안으로 가요.`;
  assert.equal(shareLead(`${nested}\n\n${rest}`), nested);
});

test('제목 바로 아래(빈 줄 없이) 본문이 붙은 답도 첫 구역에서 멈추고, 줄바꿈은 답에 있던 그대로', () => {
  const lines = (word, n) => Array.from({ length: n }, (_, i) => `${word} ${i + 1}번째 줄이에요.`).join('\n');
  // (a) 제목 + 본문 30줄 → 다음 제목(## 세부)에서 멈춤. 예전에는 한 문단으로 묶여 ## 세부까지 넘어가고 1200자에서 글 중간이 잘렸어요.
  const head = `## 요약\n${lines('요약', 30)}`;
  const a = `${head}\n\n## 세부\n${lines('세부', 200)}\n\n## 결론\n${lines('결론', 5)}`;
  assert.equal(shareLead(a), head);
  // (b) 제목 + 결론 한 줄 + 목록 → 예전에는 '' 라서 고르기 상자가 안 보였어요.
  const b = `## 요약\n결론 한 줄.\n- 항목1\n- 항목2`;
  assert.equal(shareLead(`${b}\n\n## 세부\n${lines('세부', 80)}`), b);
  // 제목 아래 본문이 한도보다 길면 그 본문 안의 줄 경계에서 끊고(다음 제목까지 가지 않음) 말줄임표를 붙여요.
  const long = shareLead(`## 요약\n${lines('긴 요약', 120)}\n\n## 세부\n${lines('세부', 200)}`);
  assert.ok(long.endsWith('…') && long.length <= 1201, `${long.length}`);
  assert.ok(!long.includes('## 세부'));
  assert.match(long.slice(0, -1).split('\n').at(-1), /^긴 요약 \d+번째 줄이에요\.$/, '줄 중간에서 자르지 않음');
  // 코드 블록 안의 # 줄은 제목이 아니에요.
  const code = '## 설정\n```sh\n# 주석\nnpm i\n```';
  assert.equal(shareLead(`${code}\n\n## 설명\n${lines('설명', 80)}`), code);
});

test('구역이 길면 한도를 넘기 전 문단까지, 코드 블록 안의 빈 줄에서는 나누지 않아요', () => {
  const blocks = Array.from({ length: 12 }, (_, i) => para(`문단${i}`, 12));
  const lead = shareLead(blocks.join('\n\n'));
  assert.ok(lead.length <= 1200, `${lead.length}`);
  assert.ok(lead.length > 300);
  assert.equal(lead, blocks.slice(0, lead.split('\n\n').length).join('\n\n'), '문단 경계에서 끊김');
  const code = '설정은 이렇게 해요.\n\n```js\nconst a = 1;\n\nconst b = 2;\n```';
  assert.equal(shareLead(`${code}\n\n## 설명\n\n${para('설명', 60)}`), code);
  // 첫 문단 하나가 한도를 넘으면 줄 경계에서 끊고 말줄임표를 붙여요.
  const long = Array.from({ length: 80 }, (_, i) => `- 항목 ${i}: ${para('내용', 2)}`).join('\n');
  const cut = shareLead(`${long}\n\n## 끝\n\n${para('끝', 80)}`);
  assert.ok(cut.endsWith('…') && cut.length <= 1201);
  assert.ok(long.startsWith(cut.slice(0, -1)));
  assert.match(cut.slice(0, -1).split('\n').at(-1), /^- 항목 \d+: .*문장이에요\.$/, '줄 중간에서 자르지 않음');
});

test('공유 상자: 채널에 그대로 공유할 때만 범위를 고르고, 고르면 본문 칸의 글이 바뀌어요', () => {
  const box = fs.readFileSync(new URL('../src/components/ShareBox.jsx', import.meta.url), 'utf8');
  assert.match(box, /const lead = useMemo\(\(\) => \(mode === 'share' && !personal && !attempt\.pending \? shareLead\(initial\) : ''\)/);
  assert.match(box, /const text = drafts\[scope\];/); // 고친 글은 전체·앞부분마다 따로(test/shareBoxEdits.test.mjs)
  assert.match(box, /\{lead && !asking && !replying && <Seg pill scratch value=\{scope\}/); // 제목 줄 오른쪽(DM-128)
  assert.match(box, /<Seg pill scratch value=\{scope\} onChange=\{pickScope\}/);
  for (const [locale, full, part] of [['ko', '전체', '앞부분만'], ['en', 'Everything', 'Opening part only']]) {
    const { t } = createI18n(locale);
    assert.deepEqual([t('chat.shareBox.scopeFull'), t('chat.shareBox.scopeLead')], [full, part]);
  }
});
