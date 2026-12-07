// APNIC 공개 할당 자료(delegated-apnic-latest)에서 한국(KR) IP 범위만 뽑아 src/ohabout-site/kr-ranges.json 을 만듭니다.
//   node scripts/build-kr-ranges.mjs <delegated-apnic-latest 파일 경로> [--out <출력 경로>]
// 자료는 릴리스 때 사람이 내려받아 넘겨요(이 스크립트는 인터넷을 쓰지 않아요). 출력 모양:
//   { "source": "apnic-delegated", "ipv4": [[시작, 끝], …], "ipv6": ["2001:2b8::/32", …] }
// ipv4 는 정수 [시작, 끝](끝 포함)을 작은 것부터 늘어놓고 겹치거나 이어진 것은 합쳤어요. ipv6 는 정확한 접두어 길이를 그대로 적고 시작 주소 순서예요.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ipv4ToInt, ipv6ToBigInt } from '../src/ohabout-site/ip.mjs';

const ASSIGNED = new Set(['allocated', 'assigned']);

/** 자료 본문 → { ipv4, ipv6 }. 줄 모양: registry|cc|type|start|value|date|status (ipv4 의 value 는 개수, ipv6 는 접두어 길이). */
export function buildKrRanges(text) {
  const v4 = [];
  const v6 = new Map();
  for (const line of String(text).split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const [, cc, type, start, value, , status] = line.trim().split('|');
    if (cc !== 'KR' || !ASSIGNED.has(status)) continue;
    if (type === 'ipv4') {
      const first = ipv4ToInt(start);
      const count = Number(value);
      if (first === null || !Number.isInteger(count) || count < 1) continue;
      v4.push([first, first + count - 1]);
    } else if (type === 'ipv6') {
      const bits = Number(value);
      const address = ipv6ToBigInt(start);
      if (address === null || !Number.isInteger(bits) || bits < 0 || bits > 128) continue;
      v6.set(`${start.toLowerCase()}/${bits}`, address);
    }
  }
  v4.sort((a, b) => a[0] - b[0]);
  const ipv4 = [];
  for (const [first, last] of v4) {
    const tail = ipv4[ipv4.length - 1];
    if (tail && first <= tail[1] + 1) tail[1] = Math.max(tail[1], last);
    else ipv4.push([first, last]);
  }
  const ipv6 = [...v6].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)).map(([prefix]) => prefix);
  return { source: 'apnic-delegated', ipv4, ipv6 };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const outAt = args.indexOf('--out');
  const out = outAt >= 0 ? args.splice(outAt, 2)[1] : fileURLToPath(new URL('../src/ohabout-site/kr-ranges.json', import.meta.url));
  if (args.length !== 1 || !out) {
    console.error('사용법: node scripts/build-kr-ranges.mjs <delegated-apnic-latest 파일 경로> [--out <출력 경로>]');
    process.exit(2);
  }
  const ranges = buildKrRanges(readFileSync(args[0], 'utf8'));
  if (!ranges.ipv4.length) {
    console.error('한국 IPv4 범위를 찾지 못했어요. 파일이 delegated-apnic-latest 가 맞는지 확인해 주세요.');
    process.exit(1);
  }
  writeFileSync(out, JSON.stringify(ranges) + '\n');
  console.log(`${out}: IPv4 ${ranges.ipv4.length}개 범위, IPv6 ${ranges.ipv6.length}개 접두어`);
}
