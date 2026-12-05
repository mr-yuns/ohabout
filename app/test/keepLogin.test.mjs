import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('로그인 유지: 화면 → preload → main 으로 keep 이 전달되고, 끄면 앱을 끌 때 이 Mac 의 로그인(토큰·열쇠 파일·계정 목록)을 지움', () => {
  assert.match(read('electron/preload.cjs'), /login: \(email, password, keep = true\) => call\('auth:login', \{ email, password, keep \}\)/);
  const main = read('electron/main.mjs');
  assert.match(main, /handle\('auth:login', async \(\{ email, password, keep \} = \{\}\) =>/);
  assert.match(main, /store\.set\('keepLogin', keep !== false\)/);
  const quit = main.slice(main.indexOf('function finishQuit()'), main.indexOf('function finishQuit()') + 900);
  assert.match(quit, /store\.get\('keepLogin'\) === false && store\.get\('token'\)/);
  assert.match(quit, /keyStore\.clear\(\)/);
  assert.match(quit, /dropAccount\(id\)/);
  assert.match(quit, /store\.set\('token', ''\)/);
  const auth = read('src/components/Auth.jsx');
  assert.match(auth, /window\.room\.login\(form\.email, form\.password, keep\)/);
  assert.match(auth, /const \[keep, setKeep\] = useState\(true\)/);
});
