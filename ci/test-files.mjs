// CI 에서 시험 파일을 여러 대에 나눠 돌립니다. 걸리는 시간(ci/test-times.json, 초)이 고르게, 모든 파일이 꼭 한 묶음에 들어가게 나눕니다.
// 앞에 node 의 --import 들을 그대로 두고, 그 시험 폴더의 위(app·mobile·server)에서 부릅니다. 끝에 --list 를 붙이면 돌리지 않고 파일만 보여 줍니다.
//   node ci/test-files.mjs app 3/8       앱 시험 가운데 Linux 에서 도는 것을 여덟로 나눈 셋째
//   node ci/test-files.mjs mac 1/2       앱 시험 가운데 Mac 이 있어야 하는 것
//   node ci/test-files.mjs mobile 1/6 · server 1/3
// Mac 이 있어야 하는 파일: 본문이 macOS 만의 도구나 조건을 말하거나, 아래 이름(디스크·소켓·git LFS 가 Linux 와 다르게 움직이거나, 걸린 시간을 견주는 것).
// 파일은 Linux 에서 돌고 그 안의 하나만 Mac 이 있어야 하면 그 시험을 Linux 에서 건너뛰고 ci/app-test.sh 의 mac 에 이름을 적습니다.
// test-times.json 에 없는 파일은 짧은 것으로 봅니다. 한 묶음만 유난히 느려지면 그 파일의 초를 적거나 고칩니다.
import { readFileSync, readdirSync } from 'node:fs';
import { run } from 'node:test';
import { spec, tap } from 'node:test/reporters';

const MAC_WORDS = /darwin|chflags|sandbox-exec|seatbelt|codesign|hdiutil|osascript|swiftc|xcrun|plutil|\/usr\/bin\/(?:security|sips|ditto)/i;
const MAC_NAMES = /^(?:lfs\w*|askMcp|isolationMcp|svcGitFinish|serviceBotRunner|folderFile|svcHiddenText)\.test\.mjs$/;
const SHORT = 1;
// 서버의 배포·설치 스크립트 시험은 다른 이미지에서 따로 돕니다(ci/server-test.sh)
const APART = { server: ['deploy.test.js', 'install.test.js'] };

const [, , kind, part = '1/1', list] = process.argv;
const [i, n] = part.split('/').map(Number);
if (!['app', 'mac', 'mobile', 'server'].includes(kind) || !(i >= 1 && i <= n)) throw new Error('쓰는 법: test-files.mjs app|mac|mobile|server <몇째>/<묶음 수>');
const dir = new URL(`../${kind === 'mac' ? 'app' : kind}/test/`, import.meta.url);
const mac = (f) => MAC_NAMES.test(f) || MAC_WORDS.test(readFileSync(new URL(f, dir), 'utf8'));
let files = readdirSync(dir).filter((f) => /\.test\.m?js$/.test(f) && !APART[kind]?.includes(f)).sort();
if (kind === 'app' || kind === 'mac') files = files.filter((f) => mac(f) === (kind === 'mac'));

const { [kind]: times, '첫 묶음이 더 하는 일': first } = JSON.parse(readFileSync(new URL('./test-times.json', import.meta.url), 'utf8'));
const took = (f) => times[f] ?? SHORT;
const parts = Array.from({ length: n }, (_, k) => ({ sum: k ? 0 : first[kind], files: [] }));
// 오래 걸리는 것부터 지금 가장 가벼운 묶음에
for (const f of files.sort((a, b) => took(b) - took(a) || (a < b ? -1 : 1))) {
  const to = parts.reduce((a, b) => (b.sum < a.sum ? b : a));
  to.sum += took(f);
  to.files.push(f);
}
if (!parts[i - 1].files.length) throw new Error('고른 시험 파일이 없어요');
const mine = parts[i - 1].files.map((f) => `test/${f}`);
if (list === '--list') console.log(mine.join('\n'));
else {
  // node --test 는 파일을 이름순으로 돌려 가장 긴 것이 끝에 혼자 남을 때가 있어요. 긴 것부터 차례로 시작해요.
  // 시험 하나가 멈춰도 묶음 전체가 끝없이 기다리지 않게 10분에서 끊어요.
  console.log(`${kind} ${part}: 파일 ${mine.length}개`);
  let ran = 0;
  run({ files: mine, concurrency: true, timeout: 600_000 })
    .on('test:pass', () => { ran += 1; })
    .on('test:fail', (e) => { if (!e.todo) process.exitCode = 1; })
    .on('end', () => { if (!ran) process.exitCode = 1; })
    .compose(kind === 'server' ? tap : spec)
    .pipe(process.stdout);
}
