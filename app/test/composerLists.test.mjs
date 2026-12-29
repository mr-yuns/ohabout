// 에이전트 입력칸의 / · @ 목록: 찾는 중에 앞 결과가 들어가지 않고(MA5a-12), 새 작업 화면에서도 맨 윗줄이 가리지 않고(MA5a-15), 새 작업 입력칸의 남는 높이가 글 자리로(MA5a-23)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LIST_MAX, SLASH_MAX, fileMatches, listFit } from '../src/lib/composerLists.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const chat = read('src/components/AiChat.jsx');

test('@파일: 결과가 아직이면 앞서 찾은 것 가운데 지금 글과 맞는 것만', () => {
  const found = { query: 'a', items: [{ path: 'src/App.jsx' }, { path: 'data/b.json' }] };
  assert.deepEqual(fileMatches(found, 'a'), { fresh: true, items: found.items });
  assert.deepEqual(fileMatches(found, 'app'), { fresh: false, items: [found.items[0]] });
  assert.deepEqual(fileMatches(found, 'zzz'), { fresh: false, items: [] }, '맞는 것이 없으면 앞 결과를 보이지 않음');
  assert.deepEqual(fileMatches(found, ''), { fresh: false, items: [] });
  assert.deepEqual(fileMatches(null, 'a'), { fresh: false, items: [] });
});

test('@파일을 찾는 중의 Enter: 보내거나 앞 결과를 넣지 않고, 결과가 오면 맨 위 것을 고름. 글을 더 치면 없던 일로', () => {
  assert.match(chat, /if \(mentionOpen && !mentionFresh && \(e\.key === 'Enter' \|\| e\.key === 'Tab'\)\) \{ e\.preventDefault\(\); mentionPick\.current = true; return; \}/);
  assert.match(chat, /if \(!mentionPick\.current \|\| !mentionFresh\) return;\n    mentionPick\.current = false;\n    if \(mentionShown\.length\) chooseMention\(mentionShown\[0\]\);/);
  assert.match(chat, /setPick\(0\);\n    mentionPick\.current = false;/);
});

test('목록을 여는 쪽: 위가 넉넉하면 위로, 모자라면 넓은 쪽으로 열고 그 높이 안에서 굴림', () => {
  const area = { top: 100, bottom: 900 };
  assert.deepEqual(listFit({ top: 700, bottom: 800 }, area, 1000), { below: false, maxHeight: LIST_MAX }, '대화 아래의 입력칸');
  assert.deepEqual(listFit({ top: 250, bottom: 370 }, area, 1000), { below: true, maxHeight: LIST_MAX }, '새 작업 화면: 위가 136 뿐');
  assert.deepEqual(listFit({ top: 250, bottom: 370 }, area, 560), { below: true, maxHeight: 176 }, '창이 낮으면 창 끝까지만');
  assert.deepEqual(listFit({ top: 300, bottom: 420 }, area, 500), { below: false, maxHeight: 186 }, '아래가 더 좁으면 위로, 위의 높이만큼');
  assert.equal(listFit({ top: 120, bottom: 240 }, area, 260).maxHeight, 96, '아무리 좁아도 두세 줄');
  assert.match(read('src/components/AgentSlash.jsx'), /const \{ below, maxHeight \} = listFit\(box, area, window\.innerHeight, el\.classList\.contains\('ai-slash'\) \? SLASH_MAX : undefined\);/);
  assert.deepEqual(listFit({ top: 700, bottom: 800 }, area, 1000, SLASH_MAX), { below: false, maxHeight: SLASH_MAX }, '명령 목록은 조금 더 높게');
  assert.match(read('src/styles.css'), /\.mention-list\.below|\.slash-list\.below/);
});

test('새 작업 입력칸: 남는 높이는 글 적는 자리로, 단추 줄은 맨 아래로', () => {
  const css = read('src/home.css');
  assert.match(css, /\.solo-chat\.is-start \.ai-composer-wrap \.composer \{ min-height: 118px; \}/);
  assert.match(css, /\.solo-chat\.is-start \.ai-composer-wrap \.composer textarea \{ min-height: 64px !important; \}/);
});
