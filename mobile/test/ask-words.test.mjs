// 앱을 다시 켠 뒤 폰의 내 말풍선(S2A-61·63·80): 앱이 AI 에게 덧붙인 글은 보이지 않고, 붙인 파일·고른 글은 칩으로. Mac 은 app/test/askWordsScreen.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, phone } from './support/screen.mjs';
import { ko, en } from './support/dict.mjs';
import { myFilesNote, quotesNote } from '../../app/electron/prompts.mjs';
import { claudeHistory } from '../../app/electron/soloSessions.mjs';
import { slimEntry } from '../../app/electron/remoteAi.mjs';

const { AiEntry } = await load('ui/AiParts.jsx');
const DIR = '/var/folders/xx/attachments/b1';
const note = (names) => myFilesNote(DIR, names.map((name) => ({ name, file: name, path: `${DIR}/${name}`, mime: 'text/markdown' })));
const QUOTE = quotesNote([{ id: 7, authorId: 2, author: '민지', kind: 'question', at: '2026-12-26T01:00:00Z', text: '초안이에요' }]);
const rows = (content) => claudeHistory([{ type: 'user', uuid: 'u1', message: { role: 'user', content } }]).map((e) => slimEntry(e));

for (const [locale, dict] of [['ko', ko], ['en', en]]) {
  test(`내가 쓴 글과 파일 이름·고른 글 수만(${locale})`, async (t) => {
    const [e] = rows(['언제까지야?', note(['README.md']), QUOTE].join('\n\n'));
    const s = await phone(t, locale);
    await s.open(AiEntry, { e, ai: 'claude', me: null, where: 'solo:claude:k1' });
    assert.equal(s.all('.ai-bubble-text')[0].textContent, '언제까지야?');
    assert.deepEqual(s.all('.ai-file').map((x) => x.textContent), ['README.md']);
    assert.equal(s.all('.ai-quotes-head')[0].textContent, dict('misc.quote.selected', { n: 1 }), '고른 글은 Mac QuoteFold 처럼 접힌 줄(누르면 글쓴이·글)');
    assert.doesNotMatch(s.doc.body.textContent, /담당자|var\/folders|my_files|참고 자료/);
  });
}

test('사진과 고른 글만 보낸 말: 고른 글 칩과 사진이 모두 보임', async (t) => {
  const s = await phone(t);
  await s.open(AiEntry, { e: { id: 'm1', type: 'me', text: '', quotes: 2, files: [{ name: 'a.png', image: true, blob: new Blob(['x']) }] }, ai: 'claude', me: null, where: 'solo:claude:k1' });
  assert.equal(s.all('.ai-file')[0].textContent, ko('misc.quote.selected', { n: 2 }));
  assert.equal(s.all('.ai-sent').length, 1);
});
