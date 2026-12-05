// 개발용: --remote-debugging-port 로 띄운 앱 화면을 조작하고 캡처합니다.
//   node scripts/cdp.mjs <port> eval "<js>"
//   node scripts/cdp.mjs <port> shot <png>
//   node scripts/cdp.mjs <port> media dark|light
//   node scripts/cdp.mjs <port> call <CDP 메서드> '<JSON 인자>'
import { writeFileSync } from 'node:fs';

const [port, cmd, arg] = process.argv.slice(2);
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
});
const send = (method, params = {}) => new Promise((resolve) => {
  const i = ++id;
  pending.set(i, resolve);
  ws.send(JSON.stringify({ id: i, method, params }));
});

if (cmd === 'eval') {
  const r = await send('Runtime.evaluate', { expression: arg, awaitPromise: true, returnByValue: true });
  console.log(JSON.stringify(r.result?.result?.value ?? r.result?.exceptionDetails?.text ?? r.result));
} else if (cmd === 'media') {
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: arg }] });
  console.log('media', arg);
} else if (cmd === 'shotdark') {
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await new Promise((r) => setTimeout(r, 400));
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(arg, Buffer.from(r.result.data, 'base64'));
  await send('Emulation.setEmulatedMedia', { features: [] });
  console.log('saved', arg);
} else if (cmd === 'call') {
  // node scripts/cdp.mjs <port> call <CDP 메서드> '<JSON 인자>'
  const r = await send(arg, JSON.parse(process.argv[5] || '{}'));
  console.log(JSON.stringify(r.result ?? r.error));
} else if (cmd === 'shot') {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(arg, Buffer.from(r.result.data, 'base64'));
  console.log('saved', arg);
}
ws.close();
