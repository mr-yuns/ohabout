// 오픈소스 고지 자료 만들기: package-lock.json 의 운영 의존성(개발용이 아닌 것)과 사용권 전문, 앱에 넣은 글꼴·아이콘 등의 사용권(licenses/*.txt)을
// licenses/third-party.json 으로 모아요. 빌드 때(npm run build·pack·dist) 다시 만들고, 설정 › 앱 정보 › 오픈소스 고지가 이 파일을 읽어요.
//   node scripts/genLicenses.mjs [--check]   --check: 파일을 쓰지 않고 lock 과 맞는지만 확인(맞지 않으면 종료 코드 1)
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEXT_MAX = 24000;
// 오픈소스 사용권 식별자(SPDX). 여기에 없는 것(예: claude-agent-sdk 의 "SEE LICENSE IN README.md")은 오픈소스가 아닌 사용권으로 따로 표시해요.
const OPEN = /^(MIT|MIT-0|ISC|BSD-[23]-Clause|Apache-2\.0|0BSD|BlueOak-1\.0\.0|CC0-1\.0|CC-BY-4\.0|Unlicense|MPL-2\.0|OFL-1\.1|Unicode-3\.0|Python-2\.0|WTFPL)$/;
const isOpen = (license) => String(license).replace(/[()]/g, '').split(/\s+(?:OR|AND)\s+/).every((l) => OPEN.test(l.trim()));
const EXTRA = [
  { file: 'Pretendard-1.3.9-OFL.txt', name: 'Pretendard', version: '1.3.9', license: 'OFL-1.1' },
  { file: 'standardwebhooks-1.1.1.txt', name: 'Standard Webhooks', version: '1.1.1', license: 'MIT' },
  { file: 'orca-agent-icons-MIT.txt', name: 'Orca 에이전트 아이콘', version: '', license: 'MIT' },
  { file: 'unicode-data-license.txt', name: 'Unicode 데이터', version: '', license: 'Unicode-3.0' },
];
const read = (f) => (existsSync(f) ? readFileSync(f, 'utf8').slice(0, TEXT_MAX) : '');
const licenseText = (dir) => {
  if (!existsSync(dir)) return '';
  const f = readdirSync(dir).find((n) => /^(licen[cs]e|copying|notice)(\.(md|txt))?$/i.test(n));
  return f ? read(join(dir, f)) : '';
};

export function build() {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const items = [];
  for (const [path, info] of Object.entries(lock.packages || {})) {
    if (!path.startsWith('node_modules/') || info.dev || info.devOptional) continue;
    const name = path.slice('node_modules/'.length).replace(/^.*node_modules\//, '');
    if (/^@anthropic-ai\/claude-agent-sdk-/.test(name)) continue; // 플랫폼별 실행 파일은 앱에 싣지 않음(package.json 의 build.files)
    const dir = join(root, path);
    let license = info.license || '';
    if (!license && existsSync(join(dir, 'package.json'))) { const l = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).license; license = typeof l === 'string' ? l : l?.type || ''; }
    license = license || '확인 필요';
    items.push({ name, version: info.version || '', license, open: isOpen(license), text: licenseText(dir) });
  }
  items.sort((a, b) => a.name.localeCompare(b.name));
  for (const e of EXTRA) items.push({ name: e.name, version: e.version, license: e.license, open: isOpen(e.license), text: read(join(root, 'licenses', e.file)) });
  return { from: 'package-lock.json', items };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = join(root, 'licenses', 'third-party.json');
  const made = build();
  if (process.argv.includes('--check')) {
    const now = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : { items: [] };
    const key = (d) => d.items.map((i) => `${i.name}@${i.version}:${i.license}`).join('\n');
    if (key(now) !== key(made)) { console.error('licenses/third-party.json 이 package-lock.json 과 달라요. node scripts/genLicenses.mjs 로 다시 만들어 주세요.'); process.exit(1); }
  } else {
    writeFileSync(out, JSON.stringify(made));
    console.log(`licenses/third-party.json: ${made.items.length}개`);
  }
}
