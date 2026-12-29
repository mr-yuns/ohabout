// 링크 미리보기: 제목·og 태그만 뽑고, 쿠키·인증 없이, 3초 제한·앞부분만 읽기·리다이렉트 3번까지를 지킵니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fetchPreview as rawFetchPreview, parsePreview, blockedAddress, publicAddress } from '../electron/linkPreview.mjs';
import { heldTimers } from './support/heldTimers.mjs';
import { until } from './support/until.mjs';

let server, local;
// 시험 서버는 127.0.0.1 에 뜨는데, 미리보기는 인터넷의 공개 주소로만 요청합니다.
// 그래서 시험에서는 공개 주소로 풀리는 이름(wiki.test → 93.184.216.34)으로 부르고, 실제 연결만 시험 서버로 돌립니다.
const base = 'http://wiki.test';
const viaLocal = {
  fetchImpl: (url, init) => fetch(String(url).replace(base, local), init),
  lookup: async () => [{ address: '93.184.216.34', family: 4 }],
};
const fetchPreview = (url, opts = {}) => rawFetchPreview(url, { ...viaLocal, ...opts });
const seen = [];
before(async () => {
  server = http.createServer((req, res) => {
    seen.push({ url: req.url, headers: req.headers });
    const html = (body, type = 'text/html; charset=utf-8') => { res.writeHead(200, { 'Content-Type': type }); res.end(body); };
    if (req.url === '/og') return html('<html><head><title>문서 제목</title><meta property="og:title" content="배포 절차 &amp; 점검"><meta content="금요일 배포 전에 볼 것" property="og:description"><meta property="og:site_name" content="사내 위키"></head><body>본문</body></html>');
    if (req.url === '/title') return html('<html><head><TITLE>\n  제목만 <b>있는</b> 쪽 \n</TITLE><meta name="description" content=\'설명 &#39;하나&#39;\'></head></html>');
    if (req.url === '/none') return html('<html><head></head><body>제목 없음</body></html>');
    if (req.url === '/json') return html('{"title":"x"}', 'application/json');
    if (req.url === '/euckr') { res.writeHead(200, { 'Content-Type': 'text/html; charset=euc-kr' }); return res.end(Buffer.from([0x3c, 0x74, 0x69, 0x74, 0x6c, 0x65, 0x3e, 0xc7, 0xd1, 0xb1, 0xdb, 0x3c, 0x2f, 0x74, 0x69, 0x74, 0x6c, 0x65, 0x3e])); }
    if (req.url === '/slow') return undefined; // 답하지 않음
    if (req.url === '/big') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.write('<html><head>' + ' '.repeat(4000)); res.write('x'.repeat(300000)); return res.end('<title>뒤쪽 제목</title>'); }
    const hop = /^\/r(\d)$/.exec(req.url);
    if (hop) { res.writeHead(302, { Location: Number(hop[1]) > 1 ? `/r${hop[1] - 1}` : '/og', 'Set-Cookie': 'sid=1' }); return res.end(); }
    if (req.url === '/to-file') { res.writeHead(302, { Location: 'file:///etc/passwd' }); return res.end(); }
    res.writeHead(404, { 'Content-Type': 'text/html' });
    res.end('<title>없음</title>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  local = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

test('링크 미리보기: og 태그가 먼저, 없으면 <title>·description', async () => {
  assert.deepEqual(await fetchPreview(`${base}/og`), { url: `${base}/og`, title: '배포 절차 & 점검', description: '금요일 배포 전에 볼 것', site: new URL(base).host }); // og:site_name("사내 위키")은 쓰지 않고 실제 호스트를 보여 줌
  const t = await fetchPreview(`${base}/title`);
  assert.equal(t.title, '제목만 있는 쪽');
  assert.equal(t.description, "설명 '하나'");
  assert.equal(t.site, new URL(base).host);
  assert.equal((await fetchPreview(`${base}/euckr`)).title, '한글');
});

test('링크 미리보기: 쿠키·인증을 보내지 않음', async () => {
  seen.length = 0;
  await fetchPreview(`${base}/r1`);
  assert.equal(seen.length, 2);
  for (const r of seen) {
    assert.equal(r.headers.cookie, undefined); // 리다이렉트 응답이 준 쿠키도 다음 요청에 싣지 않음
    assert.equal(r.headers.authorization, undefined);
  }
  assert.equal(await fetchPreview('http://user:pw@wiki.test/og'), null); // 주소에 든 계정 정보는 보내지 않음
});

test('링크 미리보기: 리다이렉트는 3번까지, http(s) 가 아닌 곳으로는 가지 않음', async () => {
  assert.equal((await fetchPreview(`${base}/r3`)).title, '배포 절차 & 점검');
  assert.equal(await fetchPreview(`${base}/r4`), null);
  assert.equal(await fetchPreview(`${base}/to-file`), null);
  assert.equal(await fetchPreview('file:///etc/passwd'), null);
  assert.equal(await fetchPreview('javascript:alert(1)'), null);
});

test('링크 미리보기: 실패는 조용히 null(제목 없음·HTML 아님·404·시간 초과·닿지 않음), 본문은 앞부분만 읽음', async (t) => {
  assert.equal(await fetchPreview(`${base}/none`), null);
  assert.equal(await fetchPreview(`${base}/json`), null);
  assert.equal(await fetchPreview(`${base}/missing`), null);
  const limit = heldTimers(t, 300);
  let late;
  void fetchPreview(`${base}/slow`, { timeout: 300 }).then((r) => { late = [r]; });
  await until(() => seen.at(-1).url === '/slow', '물음이 닿음');
  assert.deepEqual([late, limit.size], [undefined, 1]);
  limit.fire();
  await until(() => late, '정해 준 시간에 그만둠');
  assert.deepEqual([late, limit.size], [[null], 0]);
  assert.equal(await rawFetchPreview('http://93.184.216.35:9/', { fetchImpl: async () => { throw new TypeError('fetch failed'); } }), null); // 닿지 않는 주소
  assert.equal(await fetchPreview(`${base}/big`), null); // 제목이 읽는 범위(앞부분) 뒤에 있으면 가져오지 않음
});

test('링크 미리보기: 태그와 제어 문자를 걷어 내고 길이를 맞춤', () => {
  const p = parsePreview(`<title>${'가'.repeat(300)}</title><meta name="description" content="&lt;b&gt;굵게&lt;/b&gt;   설명\u0007">`, 'https://example.com/a');
  assert.equal(p.title.length, 140);
  assert.equal(p.description, '<b>굵게</b> 설명'); // 글자로만 다룹니다(화면에서도 글자로 그림)
  assert.equal(p.site, 'example.com');
});

// 걸린 시간(ms): 벽시계와 이 프로세스가 쓴 CPU 시간 가운데 작은 쪽. 되돌아가기가 쌓이는 파서는 둘 다 길어지고,
// 시험을 동시에 돌리는 러너에서 다른 프로세스에 밀려 기다린 시간은 벽시계에만 붙어 세지 않습니다.
const cpuNow = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
const stopwatch = () => { const t0 = performance.now(); const c0 = cpuNow(); return () => Math.min(performance.now() - t0, cpuNow() - c0); };

test('링크 미리보기: 꼬아 만든 페이지를 받아도 멈추지 않음(160KB 입력이 100ms 안에 끝남)', () => {
  const n = 160 * 1024;
  const cases = {
    '속성 이름만 긴 meta': `<meta ${'a'.repeat(n)}>`,
    '< 만 이어지는 title': `<title>${'<'.repeat(n)}</title>`,
    '닫히지 않는 meta 가 이어짐': '<meta '.repeat(n / 6),
    '닫히지 않는 따옴표가 이어짐': '<meta a="'.repeat(n / 9),
    '< 만 이어짐': '<'.repeat(n),
    'title 이 이어짐': '<title'.repeat(n / 6),
    '설명에 < 가 이어짐': `<title>제목</title><meta name="description" content="${'<'.repeat(n)}">`,
    '엔티티 시작만 이어짐': `<title>${'&#x'.repeat(n / 3)}</title>`,
  };
  parsePreview('<title>준비</title>', 'https://example.com/'); // 첫 실행 준비 시간을 빼고 잽니다.
  for (const [name, html] of Object.entries(cases)) {
    const watch = stopwatch();
    parsePreview(html, 'https://example.com/');
    const ms = watch();
    assert.ok(ms < 100, `${name}: ${ms.toFixed(1)}ms`);
  }
});

test('링크 미리보기: 글자 집합을 찾을 때도 멈추지 않음', async () => {
  const body = '<meta'.repeat(12000) + '<title>제목</title>';
  const watch = stopwatch();
  await rawFetchPreview('http://wiki.test/x', {
    lookup: viaLocal.lookup,
    fetchImpl: async () => new Response(body, { status: 200, headers: { 'Content-Type': 'text/html' } }),
  });
  const ms = watch();
  assert.ok(ms < 300, `${ms.toFixed(1)}ms`);
});

test('링크 미리보기: 파서가 예전과 같은 것을 뽑음(따옴표 안의 >, 대소문자, 따옴표 없는 값, 본문 쪽 태그 무시)', () => {
  const p = parsePreview('<HTML><HEAD><META NAME=description CONTENT="a > b"><meta property=\'og:title\' content=제목/><title>다른 제목</title></HEAD><body><meta property="og:description" content="본문 쪽"></body>', 'https://example.com/');
  assert.deepEqual(p, { url: 'https://example.com/', title: '제목/', description: 'a > b', site: 'example.com' });
  assert.equal(parsePreview('<title>a < b</title>', 'https://example.com/').title, 'a < b'); // 닫히지 않은 < 는 글자로 둠
  assert.equal(parsePreview('<metadata name="og:title" content="x"><titles>y</titles>', 'https://example.com/'), null); // 이름이 비슷한 다른 태그는 보지 않음
});

test('링크 미리보기: 공개 주소로만 요청(이 Mac 자신·링크로컬·사설 대역·IPv4 를 담은 IPv6 는 이름·리다이렉트로 가도 막음, 보안 검토 6)', async () => {
  for (const a of ['127.0.0.1', '127.9.9.9', '0.0.0.0', '169.254.169.254', '::1', '[::1]', '::', 'fe80::1', 'febf::1%en0', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe']) assert.equal(blockedAddress(a), true, a);
  for (const a of ['10.0.0.5', '172.16.0.1', '172.31.255.254', '192.168.0.10', '8.8.8.8', '169.253.0.1', 'fd00::1', '2001:db8::1', '::ffff:10.0.0.5', 'fec0::1']) assert.equal(blockedAddress(a), false, a);
  for (const a of ['8.8.8.8', '93.184.216.34', '169.253.0.1', '172.32.0.1', '2606:4700::1111', '2001:4860:4860::8888']) assert.equal(publicAddress(a), true, a);
  for (const a of ['10.0.0.5', '172.16.0.1', '172.31.255.254', '192.168.0.10', '100.64.0.1', '127.0.0.1', '169.254.169.254', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1', '192.0.2.1',
    'fd00::1', 'fc00::1', 'fe80::1', 'fec0::1', '::1', '::', '::ffff:10.0.0.5', '::ffff:a00:5', '::ffff:c0a8:1', '64:ff9b::a00:5', '2002:a00:5::1', '2001:0:a00:5::1', '2001:db8::1', 'ff02::1', 'x']) assert.equal(publicAddress(a), false, a);

  let calls = 0;
  const page = async () => { calls++; return new Response('<title>열림</title>', { status: 200, headers: { 'Content-Type': 'text/html' } }); };
  const noLookup = async () => { throw new Error('숫자 주소는 이름을 찾지 않아요'); };
  for (const url of ['http://localhost:3000/', 'http://LOCALHOST/', 'http://app.localhost/', 'http://127.0.0.1:8080/', 'http://127.1/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'http://0.0.0.0/',
    'http://169.254.169.254/latest/meta-data', 'http://[::1]:8080/', 'http://[fe80::1]/', 'http://[::ffff:127.0.0.1]/']) {
    assert.equal(await rawFetchPreview(url, { fetchImpl: page, lookup: noLookup }), null, url);
  }
  assert.equal(calls, 0); // 요청 자체를 보내지 않음
  // 이름이 127.0.0.1 이나 링크로컬로 풀리면 보내지 않음
  assert.equal(await rawFetchPreview('http://evil.example/', { fetchImpl: page, lookup: async () => [{ address: '93.184.216.34', family: 4 }, { address: '127.0.0.1', family: 4 }] }), null);
  assert.equal(await rawFetchPreview('http://evil.example/', { fetchImpl: page, lookup: async () => [{ address: 'fe80::1', family: 6 }] }), null);
  assert.equal(calls, 0);
  // 사설 대역(숫자로 적음, 이름이 사설 주소로 풀림, IPv4 를 담은 IPv6)도 보내지 않음
  for (const url of ['http://10.20.30.40/wiki', 'http://172.16.5.5/', 'http://192.168.0.1/reboot', 'http://100.100.100.200/', 'http://[fd00::5]/', 'http://[::ffff:c0a8:1]/', 'http://10.1/', 'http://0xc0.0xa8.0.1/']) {
    assert.equal(await rawFetchPreview(url, { fetchImpl: page, lookup: noLookup }), null, url);
  }
  assert.equal(await rawFetchPreview('http://wiki.corp.example/', { fetchImpl: page, lookup: async () => [{ address: '10.1.2.3', family: 4 }] }), null);
  assert.equal(await rawFetchPreview('http://mixed.example/', { fetchImpl: page, lookup: async () => [{ address: '93.184.216.34', family: 4 }, { address: '192.168.0.1', family: 4 }] }), null);
  assert.equal(calls, 0);
  // 바깥 공개 주소는 가져오고, 찾아본 숫자 주소로만 연결함(다시 찾아보지 않아 DNS 리바인딩으로 바뀌지 않음)
  const pins = [];
  const pinned = async (url, init) => { pins.push(init.pin); return page(); };
  let asked = 0;
  const flip = async () => (asked++ ? [{ address: '127.0.0.1', family: 4 }] : [{ address: '93.184.216.34', family: 4 }]);
  assert.equal((await rawFetchPreview('http://rebind.example/', { fetchImpl: pinned, lookup: flip })).title, '열림');
  assert.deepEqual([pins[0], asked], [{ address: '93.184.216.34', family: 4 }, 1]);
  // 리다이렉트로 넘어간 주소도 같은 기준으로 막음(이 Mac 자신, 사설 대역, 사설 주소로 풀리는 이름)
  calls = 0;
  for (const to of ['http://127.0.0.1:9000/admin', 'http://192.168.0.1/reboot', 'http://router.example/reboot']) {
    const hop = async (url) => (String(url).includes('start') ? new Response('', { status: 302, headers: { Location: to } }) : page());
    const look = async (host) => [{ address: host === 'router.example' ? '192.168.0.1' : '93.184.216.34', family: 4 }];
    assert.equal(await rawFetchPreview('http://public.example/start', { fetchImpl: hop, lookup: look }), null, to);
  }
  assert.equal(calls, 0);
});
