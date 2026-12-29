// 봇을 부르며 고른 글이 봇에게 보내지지 않는 글이면 보내기 전에 알려요(S2B-02, lib/heldQuote.js). Mac 입력칸을 실제로 그려 봐요. 폰은 mobile/test/held-quote.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bundle, screen } from './botScreen.mjs';
import { quoteHeld, sharersOf } from '../src/lib/heldQuote.js';

const UI = await bundle({ Composer: ['components/Composer.jsx', 'default'] });
const NOTE = '쓴 사람이 허용하지 않아 봇은 이 메시지를 볼 수 없어요.';
const MINE = '내 메시지를 보내도록 허용하지 않아 봇은 이 메시지를 볼 수 없어요.';
const user = { id: 1, name: '나', features: {} };
const members = [{ userId: 1, name: '나', ai: 'claude', aiMentionStatus: 'online' }, { userId: 2, name: '박밥', ai: 'codex', aiMentionStatus: 'online' }];

async function open(t, authors, props, consents = { grants: [], revoked: [], together: true }) {
  const ui = await screen(t, { api: async (method, path) => {
    const provider = /ai-consents\?provider=(.*)$/.exec(path)?.[1];
    if (provider) return { authors: authors[provider] || [], callers: [] };
    if (path === '/api/me/ai-consents') return consents;
    return {};
  } });
  const base = { onToast: assert.fail, roomId: 7, draftKey: `held-${Math.random()}`, user, members, connected: true, onSend: async () => {}, focusOnOpen: false };
  await ui.show(UI.Composer, { ...base, ...props });
  return ui;
}
const reply = (by) => ({ id: 30, by, authorName: '박밥', body: '내일 두 시에 만나요', kind: 'chat' });

test('[봇에게 묻기]로 고른 글을 쓴 사람이 허용하지 않았으면 입력칸 아래에 알리고, 허용했으면 아무 말도 하지 않아요', async (t) => {
  let ui = await open(t, { claude: [1] }, { botAsk: { nonce: 'a', reply: reply([2]) } });
  assert.ok(ui.text().includes(NOTE), ui.text());
  await ui.hide();
  ui = await open(t, { claude: [1, 2] }, { botAsk: { nonce: 'b', reply: reply([2]) } });
  assert.ok(!ui.text().includes(NOTE));
  assert.deepEqual(ui.calls.filter((c) => /ai-consents/.test(c[2] || '')).map((c) => c[2]), ['/api/rooms/7/ai-consents?provider=claude'], '내 봇의 플랫폼으로 확인');
  await ui.hide();
});

test('답장으로 건 글: 봇을 부를 때만 알리고, 봇 이름을 지우면 사라져요', async (t) => {
  const ui = await open(t, { claude: [] }, { replyTo: { ...reply([2]), nonce: 'c' } });
  assert.ok(!ui.text().includes(NOTE), '봇을 부르지 않는 답장');
  const box = ui.field((n) => n.tagName === 'TEXTAREA');
  await ui.type(box, '@나님의 봇 이거 봐 줘');
  assert.ok(ui.text().includes(NOTE), ui.text());
  await ui.type(box, '이거 봐 줘');
  assert.ok(!ui.text().includes(NOTE));
  await ui.hide();
});

test('내가 쓴 메시지를 골랐을 때: 보낼 때 함께 물으므로 알리지 않고, 내 글을 일부러 껐을 때만 내 메시지라고 말해요', async (t) => {
  const posts = { provider: 'claude', scope: 'context', roomId: 7, version: 1 };
  for (const [consents, note] of [
    [{ grants: [], revoked: [], together: true }, ''], // 보낼 때 한 창에서 물음
    [{ grants: [], revoked: [posts], together: true }, MINE],
    [{ grants: [] }, MINE], // 함께 묻지 못하는 옛 서버
  ]) {
    const ui = await open(t, { claude: [] }, { botAsk: { nonce: 'm', reply: reply([1]) } }, consents);
    assert.equal(ui.text().includes(MINE), !!note, ui.text());
    assert.ok(!ui.text().includes(NOTE));
    await ui.hide();
  }
});

test('스레드: 인용하지 못한 글이면(held) 알리고, 글을 비우면 사라져요', async (t) => {
  const ui = await open(t, {}, { threadMode: true, botAsk: { nonce: 'd', held: 'composer.quoteHeld', quoteText: '' } });
  assert.ok(ui.text().includes(NOTE), ui.text());
  await ui.type(ui.field((n) => n.tagName === 'TEXTAREA'), '');
  assert.ok(!ui.text().includes(NOTE));
  await ui.hide();
});

test('허용이 필요한 사람: 쓴 사람, 봇 글이면 시킨 사람과 봇끼리 대화에 든 사람. 하나라도 허용하지 않았으면 보내지 않는 글', async () => {
  assert.deepEqual(sharersOf({ authorId: 2, meta: { botRequestBy: 3, botChain: { readers: [2, 4] } } }), [2, 3, 4]);
  assert.deepEqual(sharersOf({ authorId: 2 }), [2]);
  const api = (authors) => async () => ({ authors });
  assert.equal(await quoteHeld(api([2]), 7, 'claude', [2, 3], 1), 'composer.quoteHeld');
  assert.equal(await quoteHeld(api([2]), 7, 'claude', [2, 3, 1], 1), 'composer.quoteHeld', '남도 허용하지 않았으면 내 글이 섞여 있어도');
  assert.equal(await quoteHeld(api([2, 3]), 7, 'claude', [2, 3], 1), false);
  assert.equal(await quoteHeld(async (_m, path) => { if (path === '/api/me/ai-consents') throw new Error('끊김'); return { authors: [2] }; }, 7, 'claude', [1, 2], 1), null, '내 허용을 읽지 못함');
  assert.equal(await quoteHeld(async () => { throw new Error('끊김'); }, 7, 'claude', [2]), null, '확인하지 못했으면 단정하지 않음');
});

test('스레드의 [봇에게 묻기]: 허용을 확인하지 못했으면 넣지 않고 알리고, 그사이 다른 스레드로 옮겼으면 그 입력칸에 넣지 않아요', () => {
  const src = readFileSync(new URL('../src/components/ThreadPanel.jsx', import.meta.url), 'utf8');
  assert.match(src, /then\(\(held\) => \{\n *if \(latest\.current\.thread\.rootId !== thread\.rootId\) return;\n *if \(held === null\) \{[^\n]*onToast[^\n]*return; \}\n *setBotAsk\(/);
});
