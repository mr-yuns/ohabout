// 앱을 다시 켠 뒤 Mac 대화 화면(S2A-61·63·80): 내 말풍선에는 내가 쓴 글만, 붙인 파일은 보낸 바로 뒤와 같은 자리에 파일 모양으로. [수정해서 보내기]도 내가 쓴 글만. 폰은 mobile/test/ask-words.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMac, mac } from './support/macScreen.mjs';
import { myFilesNote, quotesNote } from '../electron/prompts.mjs';
import { claudeHistory, codexHistory } from '../electron/soloSessions.mjs';

const mods = await loadMac({ AiChat: 'src/components/AiChat.jsx#AiChat' });
if (!globalThis.localStorage) {
  const kept = new Map();
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); }, key: (i) => [...kept.keys()][i] ?? null, get length() { return kept.size; } };
}
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const DIR = '/var/folders/xx/attachments/solo-1/b1';
const FILES = [{ name: 'README.md', file: 'README.md', mime: 'text/markdown', path: `${DIR}/README.md` }];
const SENT = ['마감일이 언제인지만 알려 줘.', myFilesNote(DIR, FILES), quotesNote([{ id: 7, authorId: 2, author: '민지', kind: 'question', at: '2026-12-26T01:00:00Z', text: '초안이에요' }])].filter(Boolean).join('\n\n');
const HISTORY = {
  claude: () => claudeHistory([{ type: 'user', uuid: 'u1', message: { role: 'user', content: SENT } }, { type: 'assistant', uuid: 'a1', message: { role: 'assistant', content: [{ type: 'text', text: '금요일이에요.' }] } }]),
  codex: () => codexHistory([{ id: 't1', status: 'completed', startedAt: 1, items: [{ id: 'i1', type: 'userMessage', content: [{ type: 'text', text: SENT }] }, { id: 'i2', type: 'agentMessage', text: '금요일이에요.' }] }]),
};

async function open(t, ai, entries) {
  const page = await mac(t, mods, { room: { aiInfo: async () => ({ models: [], limits: [], model: '', options: {} }) } });
  const make = page.doc.createElement;
  page.doc.createElement = (tag) => {
    const el = make(tag);
    el.style.setProperty = (k, v) => { el.style[k] = v; };
    if (tag === 'canvas') el.getContext = () => ({ measureText: (text) => ({ width: text.length * 7 }) });
    return el;
  };
  const key = `solo:${ai}:k`, toasts = [];
  const own = { key, folder: '/w', home: false, scope: { kind: 'solo', key }, chat: async () => true, stopTask: async () => {}, files: { key, discard: async () => {}, resend: async () => [] } };
  const api = new Proxy(own, { get: (o, k) => (k in o ? o[k] : async () => null) });
  await page.open(mods.AiChat, { api, scopeKey: key, ai, ready: true, working: false, activity: null, entries, live: { on: false, parts: [], queue: [], extra: {} }, approvals: [], draftKey: `k${Math.random()}`, placeholder: '', onToast: (m) => toasts.push(m) });
  await page.settle();
  return { ...page, toasts };
}

for (const ai of ['claude', 'codex']) {
  test(`${ai}: 다시 켠 뒤에도 내 말풍선은 내가 쓴 글과 파일 이름뿐이고, [수정해서 보내기]도 그 글만`, async (t) => {
    const p = await open(t, ai, HISTORY[ai]());
    const said = p.all('.ai-me-wrap');
    assert.equal(said.length, 1);
    assert.match(said[0].textContent, /^마감일이 언제인지만 알려 줘\./);
    assert.doesNotMatch(p.text(), /담당자|var\/folders|my_files|참고 자료/);
    const files = p.all('.ai-me-files');
    assert.equal(files.length, 1);
    assert.match(files[0].textContent, /README/);
    assert.ok(!files[0].getAttribute('class').includes('imported'), '보낸 바로 뒤와 같은 모양');
    const edit = p.all('button').find((b) => /수정해서 보내기/.test(b.textContent));
    await p.run(() => p.propsOf(edit).onClick({ currentTarget: edit, preventDefault() {}, stopPropagation() {} }));
    await p.settle();
    assert.equal(p.propsOf(p.all('textarea')[0]).value, '마감일이 언제인지만 알려 줘.');
  });
}
