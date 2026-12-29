// 암호화 도구가 만든 것과 같은 모양의 파일들(진짜 도구는 필요 없음, 내용은 무작위)과 git-crypt 처럼 도는 가짜 필터.
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BASE } from './lfsRepo.mjs';

const wrap = (text, width) => `${text.match(new RegExp(`.{1,${width}}`, 'g')).join('\n')}\n`;
const b64 = (n) => randomBytes(n).toString('base64');
const value = (type = 'str') => `ENC[AES256_GCM,data:${b64(9)},iv:${b64(32)},tag:${b64(16)},type:${type}]`;
export const LOCKED = {
  gitCrypt: (n = 60) => Buffer.concat([Buffer.from('\0GITCRYPT\0'), randomBytes(12 + n)]),
  age: () => Buffer.concat([Buffer.from(`age-encryption.org/v1\n-> X25519 ${b64(32).slice(0, 43)}\n${b64(32).slice(0, 43)}\n--- ${b64(32).slice(0, 43)}\n`), randomBytes(16 + 90)]),
  ageArmor: () => `-----BEGIN AGE ENCRYPTED FILE-----\n${wrap(b64(250), 64)}-----END AGE ENCRYPTED FILE-----\n`,
  pgp: () => `-----BEGIN PGP MESSAGE-----\nVersion: GnuPG v2\n\n${wrap(b64(250), 64)}=${b64(3)}\n-----END PGP MESSAGE-----\n`,
  transcrypt: () => wrap(Buffer.concat([Buffer.from('Salted__'), randomBytes(8 + 16 * 9)]).toString('base64'), 64),
  openssl: () => Buffer.concat([Buffer.from('Salted__'), randomBytes(8 + 16 * 4)]),
  strongbox: () => `# STRONGBOX ENCRYPTED RESOURCE ; See https://github.com/uw-labs/strongbox\n${wrap(b64(200), 76)}`,
  vault: () => `$ANSIBLE_VAULT;1.1;AES256\n${wrap(randomBytes(150).toString('hex'), 80)}`,
  sopsYaml: (more = '') => `#${value("comment")}\ndb:\n    user: ${value()}\n    ports:\n        - ${value('int')}\n${more}empty: ""\nsops:\n    kms: []\n    age:\n        - recipient: age1abc\n          enc: |\n            -----BEGIN AGE ENCRYPTED FILE-----\n            ${b64(30)}\n            -----END AGE ENCRYPTED FILE-----\n    lastmodified: "2026-12-01T00:00:00Z"\n    mac: ${value()}\n    version: 3.9.0\n`,
  sopsJson: (more = '') => `{\n\t"db": {\n\t\t"user": "${value()}",\n${more}\t\t"ports": [\n\t\t\t"${value('int')}"\n\t\t]\n\t},\n\t"sops": {\n\t\t"kms": null,\n\t\t"lastmodified": "2026-12-01T00:00:00Z",\n\t\t"version": "3.9.0"\n\t}\n}\n`,
  sopsEnv: (more = '') => `A=${value()}\n${more}B=${value()}\nsops_version=3.9.0\nsops_lastmodified=2026-12-01T00:00:00Z\n`,
};

// git-crypt 처럼: 머리 10바이트 + 내용에서 나온 12바이트 + 바꾼 내용. 같은 내용은 늘 같게 잠겨요
const SCRIPT = join(BASE, 'seal.mjs');
writeFileSync(SCRIPT, `import { createHash } from 'node:crypto';
const parts = []; for await (const d of process.stdin) parts.push(d);
const b = Buffer.concat(parts), head = Buffer.from('\\0GITCRYPT\\0'), flip = (x) => Buffer.from(x.map((c) => c ^ 0xa5));
if (process.argv[2] === 'clean') process.stdout.write(Buffer.concat([head, createHash('sha1').update(b).digest().subarray(0, 12), flip(b)]));
else process.stdout.write(b.subarray(0, 10).equals(head) ? flip(b.subarray(22)) : b);
`);
/** 설정 글: git-crypt 처럼 도는 필터 */
export const sealFilter = (name = 'git-crypt') => `[filter "${name}"]\n\tclean = '${process.execPath}' '${SCRIPT}' clean\n\tsmudge = '${process.execPath}' '${SCRIPT}' smudge\n\trequired = true\n`;
/** 설정 글: 글자만 바꾸는, 앱이 모르는 암호화 필터 */
export const rotFilter = (name = 'secret', more = '\trequired = true\n') => `[filter "${name}"]\n\tclean = tr A-Z N-ZA-M\n\tsmudge = tr A-Z N-ZA-M\n${more}`;
/** 설정 글: 앞에 글을 붙이고 떼는, 앱이 모르는 필터. 거치지 않은 내용은 풀어도 그대로예요 */
export const cutFilter = (name) => `[filter "${name}"]\n\tclean = sed s/^/LOCK:/\n\tsmudge = sed s/^LOCK://\n\trequired = true\n`;

// gpg 의 이진 출력처럼: 잠글 때마다 다르고, 잠긴 것이 아니면 풀다 실패해요
const GPG = join(BASE, 'gpg.mjs');
writeFileSync(GPG, `import { randomBytes } from 'node:crypto';
const parts = []; for await (const d of process.stdin) parts.push(d);
const b = Buffer.concat(parts), k = randomBytes(1)[0] | 1, flip = (x, n) => Buffer.from(x.map((c) => c ^ n));
if (process.argv[2] === 'clean') process.stdout.write(Buffer.concat([Buffer.from([0x85, k]), randomBytes(8), flip(b, k)]));
else if (b[0] === 0x85) process.stdout.write(flip(b.subarray(10), b[1])); else process.exit(2);
`);
export const gpgFilter = (name = 'gpg') => `[filter "${name}"]\n\tclean = '${process.execPath}' '${GPG}' clean\n\tsmudge = '${process.execPath}' '${GPG}' smudge\n\trequired = true\n`;
