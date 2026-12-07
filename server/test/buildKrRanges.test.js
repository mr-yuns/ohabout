// APNIC 할당 자료의 형식(손으로 쓴 작은 예시)에서 한국 범위만 뽑아 내는 스크립트. 진짜 자료는 내려받지 않아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildKrRanges } from '../scripts/build-kr-ranges.mjs';
import { ipv4ToInt } from '../src/ohabout-site/ip.mjs';
import { isKoreanIp, parseKrRanges } from '../src/ohabout-site/visitorLang.mjs';

const sample = fileURLToPath(new URL('./fixtures/apnic-delegated-sample.txt', import.meta.url));
const script = fileURLToPath(new URL('../scripts/build-kr-ranges.mjs', import.meta.url));

test('KR 의 할당·배정만 모아 IPv4 는 합친 정수 범위, IPv6 는 정확한 접두어로 낸다', async () => {
  const ranges = buildKrRanges(await readFile(sample, 'utf8'));
  const n = ipv4ToInt;
  assert.deepEqual(ranges.ipv4, [
    [n('1.11.0.0'), n('1.11.255.255')],
    [n('1.16.0.0'), n('1.19.5.255')], // 1.16/15 + 1.18/16 + 1.19.0.0 의 1536개가 이어져 하나로
    [n('211.32.0.0'), n('211.32.7.255')],
  ]);
  // 정렬돼 있고 겹치지 않는다.
  for (let i = 1; i < ranges.ipv4.length; i++) assert.ok(ranges.ipv4[i][0] > ranges.ipv4[i - 1][1] + 1);
  assert.deepEqual(ranges.ipv6, ['2001:2b8::/32', '2400:5600::/29', '2407:b800::/32']);
  assert.equal(ranges.source, 'apnic-delegated');
});

test('다른 나라·예약·ASN·요약·주석 줄은 무시한다', () => {
  const ranges = buildKrRanges([
    '# KR 0', 'apnic|*|ipv4|*|1|summary', 'apnic|JP|ipv4|1.0.16.0|4096|20110412|allocated',
    'apnic|KR|ipv4|1.20.0.0|256|20110412|reserved', 'apnic|KR|asn|9318|1|20000101|allocated', 'apnic|KR|ipv4|bad|256|20110412|allocated', '',
  ].join('\n'));
  assert.deepEqual(ranges, { source: 'apnic-delegated', ipv4: [], ipv6: [] });
});

test('만든 범위로 정확히 찾는다(경계 포함, 접두어 길이 그대로)', async () => {
  const ranges = parseKrRanges(buildKrRanges(await readFile(sample, 'utf8')));
  for (const ip of ['1.11.0.0', '1.11.200.7', '1.11.255.255', '1.19.5.255', '211.32.7.255', '::ffff:1.11.3.4',
    '2001:2b8::1', '2001:2b8:ffff:ffff:ffff:ffff:ffff:ffff', '2400:5600:7:1::9', '2407:b800:1::']) {
    assert.equal(isKoreanIp(ip, ranges), true, ip);
  }
  for (const ip of ['1.10.255.255', '1.12.0.0', '1.19.6.0', '1.20.0.1', '211.32.8.0', '8.8.8.8', 'not-an-ip', '',
    '2001:2b9::1', '2001:2b7:ffff::', '2400:5608::1', '2001:250::1', '::1']) {
    assert.equal(isKoreanIp(ip, ranges), false, ip);
  }
  assert.equal(isKoreanIp('1.11.0.1', null), false);
});

test('명령줄: 파일을 읽어 --out 에 쓰고, 인자가 없거나 한국 범위가 없으면 실패한다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kr-ranges-'));
  try {
    const out = join(dir, 'kr.json');
    const log = execFileSync(process.execPath, [script, sample, '--out', out], { encoding: 'utf8' });
    assert.match(log, /IPv4 3개 범위, IPv6 3개 접두어/);
    const written = JSON.parse(await readFile(out, 'utf8'));
    assert.deepEqual(written, buildKrRanges(await readFile(sample, 'utf8')));
    assert.throws(() => execFileSync(process.execPath, [script], { stdio: 'pipe' }), (error) => error.status === 2);
    assert.throws(() => execFileSync(process.execPath, [script, script, '--out', out], { stdio: 'pipe' }), (error) => error.status === 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
