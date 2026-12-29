// Check the actual Chromium editing buffer against React's draft and its sent
// message. Run after npm run build. All accounts and data belong to the fixture.
import assert from 'node:assert/strict';
import { createHarness, until } from './electronHarness.mjs';
import { buildWorld, makeClock } from './shotWorld.mjs';

const clock = makeClock(), password = 'local-editor-passphrase';
const h = await createHarness({ prefix: 'ohabout-editor-', lang: 'ko', allowedDomain: 'example.com', serverOptions: { rateLimit: false, clock: clock.now } });
let world;
try {
  await h.writeFakes({ sessions: false });
  await h.startServer();
  world = await buildWorld({ base: h.serverUrl, db: h.server.db, clock, password, log() {} });
  const ui = await h.openClient('editor', { fillMode: 'replace', firstLine: true, ownGroup: true, cdpTimeout: 20000,
    extraEnv: { HOME: h.root, CFFIXED_USER_HOME: h.root, ROOM_TEST_SYSTEM_LANG: 'ko' } });
  await h.signin(ui, world.me.email, password);
  await h.onboarding(ui);
  await ui.clickCss('.rail-btn', 1);
  const sel = 'textarea.composer-input';
  const input = 'document.querySelector(' + JSON.stringify(sel) + ')';
  async function room(title, expected) {
    await ui.click(title, '.room-row', true);
    await ui.has(sel);
    await until(async () => await ui.read(input + '.value') === expected, 'restored draft in ' + title);
    await ui.clickCss(sel);
  }
  const value = () => ui.read(input + '.value');
  const insert = text => ui.call('Input.insertText', { text });
  const command = async (key, code, commands, modifiers = 4) => {
    await ui.call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers, commands });
    await ui.call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers });
  };
  const first = '배포 준비', second = '점심방';
  await room(first, '');
  await ui.read(`window.nativeEditorChanges = 0; window.nativeEditorObserver = new MutationObserver(rs => window.nativeEditorChanges += rs.length); window.nativeEditorObserver.observe(${input}, {childList:true, subtree:true, characterData:true}); true`);
  await insert('ABCD');
  await ui.read(input + '.setSelectionRange(1, 3); true');
  await insert('xy');
  assert.equal(await value(), 'AxyD');
  await command('z','KeyZ',['undo']);
  assert.equal(await value(), 'ABCD', 'undo restores the selection replacement');
  await command('a','KeyA',['selectAll']);
  for (const text of ['ㅎ','하','한']) {
    await ui.call('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 });
    assert.equal(await value(), text);
  }
  await ui.call('Input.insertText', { text: '한' });
  await insert('글 초안');
  assert.equal(await value(), '한글 초안');
  assert.equal(await ui.read('window.nativeEditorChanges'), 0, 'ordinary typing and IME never replace the textarea default text node');
  await ui.read('window.nativeEditorObserver.disconnect(); true');
  await room(second, '');
  await insert('다른 채널 초안');
  await room(first, '한글 초안');
  await command('a','KeyA',['selectAll']);
  await insert('@');
  await ui.has('.mention-list [role="option"]');
  await ui.clickCss('.mention-list [role="option"]');
  assert.ok((await value()).startsWith('@') && (await value()).length > 1, 'selecting a mention updates the native buffer');
  await command('a','KeyA',['selectAll']);
  await insert('/');
  await ui.has('.slash-list');
  await command('Escape','Escape',[],0);
  const posted = '입력기 확인 ' + Date.now();
  await ui.fill(sel, posted);
  await ui.clickCss('.composer .send');
  await until(async () => (await value()) === '' && await ui.read(`document.querySelector('.messages')?.innerText.includes(${JSON.stringify(posted)}) || [...document.querySelectorAll('[data-mid]')].some(row => row.innerText.includes(${JSON.stringify(posted)}))`), 'sent message and cleared composer');
  await room(second, '다른 채널 초안');
  await room(first, '');
  console.log('PASS: native selection, undo, IME, mention, slash, draft restoration and send');
} finally {
  world?.close();
  await h.cleanup();
}
