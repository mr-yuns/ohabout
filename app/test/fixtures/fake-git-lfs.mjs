// 규격대로 만든 가짜 git-lfs(clean·smudge·filter-process, lfs.extension 명령 실행). 네트워크를 쓰지 않아요. 부를 때마다 FAKE_LFS_LOG 에 한 줄.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

const cmd = process.argv[2];
if (process.env.FAKE_LFS_LOG) appendFileSync(process.env.FAKE_LFS_LOG, `${cmd}\n`);
const git = (...a) => { try { return execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
const set = git('config', '--get', 'lfs.storage') || 'lfs';
const store = join(isAbsolute(set) ? set : join(resolve(git('rev-parse', '--git-common-dir')), set), 'objects');
const at = (oid) => join(store, oid.slice(0, 2), oid.slice(2, 4), oid);
const extensions = (key) => git('config', '--get-regexp', `^lfs\\.extension\\..*\\.${key}$`).split('\n').filter(Boolean).map((l) => l.replace(/^\S+ /, ''));
const through = (key, body) => extensions(key).reduce((b, c) => execFileSync(c, { shell: true, input: b }), body);
const parse = (b) => (b.length < 1024 ? /^version https:\/\/git-lfs\.github\.com\/spec\/v1\noid sha256:([0-9a-f]{64})\nsize (\d+)\n$/.exec(b.toString('latin1')) : null);

function clean(body) {
  if (!body.length || parse(body)) return body;
  const b = through('clean', body);
  const oid = createHash('sha256').update(b).digest('hex');
  mkdirSync(dirname(at(oid)), { recursive: true });
  if (!existsSync(at(oid))) writeFileSync(at(oid), b);
  return Buffer.from(`version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${b.length}\n`);
}
const smudge = (b) => { const m = parse(b); return m ? through('smudge', readFileSync(at(m[1]))) : b; }; // 개체가 없으면 진짜는 내려받으려 해요: 여기서는 실패

const again = (f) => { for (;;) try { return f(); } catch (e) { if (e.code !== 'EAGAIN') throw e; } };
const put = (b) => { for (let i = 0; i < b.length;) i += again(() => writeSync(1, b, i)); };
const read = (n) => { const b = Buffer.alloc(n); for (let i = 0; i < n;) { const k = again(() => readSync(0, b, i, n - i)); if (!k) process.exit(0); i += k; } return b; };
const packet = () => { const n = parseInt(read(4).toString(), 16); return n ? read(n - 4) : null; };
const list = () => { const out = []; for (let p = packet(); p; p = packet()) out.push(p); return out; };
const send = (x) => { const b = Buffer.isBuffer(x) ? x : Buffer.from(`${x}\n`); put(Buffer.concat([Buffer.from((b.length + 4).toString(16).padStart(4, '0')), b])); };
const flush = () => put(Buffer.from('0000'));

if (cmd === 'clean') put(clean(readFileSync(0)));
else if (cmd === 'smudge') put(smudge(readFileSync(0)));
else if (cmd === 'filter-process') {
  list(); send('git-filter-server'); send('version=2'); flush();
  list(); send('capability=clean'); send('capability=smudge'); flush();
  for (;;) {
    const command = list().map(String).find((x) => x.startsWith('command=')).trim().slice(8);
    const body = Buffer.concat(list());
    let out;
    try { out = command === 'clean' ? clean(body) : smudge(body); } catch { send('status=error'); flush(); continue; }
    send('status=success'); flush();
    for (let i = 0; i < out.length; i += 65516) send(out.subarray(i, i + 65516));
    flush(); flush();
  }
} else process.exit(2);
