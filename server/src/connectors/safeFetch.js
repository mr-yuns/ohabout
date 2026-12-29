// 사람이 넣은 주소(GitLab·Jira 인스턴스)로 서버가 부를 때 쓰는 fetch(서비스 봇 서버 보안 검토 3번: SSRF).
//   · https 만(운영). 주소의 이름을 DNS 로 풀어 나온 주소가 하나라도 사설·루프백·링크 로컬·CGNAT·ULA·문서·멀티캐스트 등 바깥 주소가 아니면 거절해요.
//   · 확인한 그 IP 로만 연결해요(lookup 고정): 확인한 뒤 DNS 가 내부 주소로 바뀌어도(DNS rebinding) 그쪽으로 가지 않아요.
//     TLS 인증서는 원래 이름(servername)으로 확인하고, Host 머리도 원래 이름이에요. 리다이렉트는 따라가지 않아요(3xx 는 실패).
//   · allowLocal(시험·개발: ROOM_SVC_ALLOW_LOCAL=1)이면 이 확인 없이 fetchImpl 을 그대로 써요(가짜 GitLab·Jira 가 이 컴퓨터의 http 주소라서).
// 돌려주는 함수는 fetch 와 같은 꼴(ok·status·headers.get·text·json)이고, safe.check(url) 은 연결을 맺지 않고 주소만 확인해요(연결 저장 전 안내 문구용).
import { keyedError } from '../keyedError.mjs';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

const RESPONSE_MAX = 8 * 1024 * 1024;
// IPv4·IPv6 를 따로 둬요(한 목록에 IPv6 ::ffff:0:0/96 을 넣으면 Node 가 모든 IPv4 를 그 규칙으로 맞춰 봐요)
const blocked4 = new net.BlockList();
const blocked6 = new net.BlockList();
for (const [a, p] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked4.addSubnet(a, p, 'ipv4');
for (const [a, p] of [
  ['::', 96], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 32], ['2001:db8::', 32], ['2002::', 16],
  ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
]) blocked6.addSubnet(a, p, 'ipv6');

/** 바깥(공인) 주소가 아니면 true. IP 가 아니면 true. ::ffff:a.b.c.d·6to4·Teredo·NAT64 처럼 IPv4 를 품은 꼴도 막아요. */
export function isBlockedAddress(address) {
  const ip = String(address || '').replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const family = net.isIP(ip);
  if (family === 4) return blocked4.check(ip, 'ipv4');
  if (family === 6) return blocked6.check(ip, 'ipv6');
  return true;
}

const defaultResolve = (host) => dns.promises.lookup(host, { all: true, verbatim: true });
const refuse = (key) => Object.assign(keyedError(key), { status: 400, code: 'svc_url_blocked', blocked: true });

/**
 * @param {{ allowLocal?: boolean, fetchImpl?: typeof fetch, resolve?: (host: string) => Promise<{ address: string, family: number }[]>, allowHttp?: boolean, allowPrivate?: boolean }} o
 *   allowHttp·allowPrivate 는 이 파일의 시험만 써요(고정 연결을 이 컴퓨터의 http 서버로 확인).
 */
export function createSafeFetch({ allowLocal = false, fetchImpl = globalThis.fetch, resolve = defaultResolve, allowHttp = false, allowPrivate = false } = {}) {
  if (allowLocal) {
    const pass = (url, init) => fetchImpl(url, init);
    pass.check = async () => {};
    return pass;
  }
  /** → 연결할 주소 하나({ address, family }). 거절이면 status 400·code svc_url_blocked 오류 */
  async function pin(raw) {
    let u;
    try { u = raw instanceof URL ? raw : new URL(String(raw)); } catch { throw refuse('errors.svc_url_blocked'); }
    if (u.protocol !== 'https:' && !(allowHttp && u.protocol === 'http:')) throw refuse('errors.svc_url_blocked_2');
    if (u.username || u.password) throw refuse('errors.svc_url_blocked_3');
    const host = u.hostname.replace(/^\[|\]$/g, '');
    let addrs;
    try { addrs = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await resolve(host); } catch {
      throw keyedError('errors.ext_dns_failed', undefined, { status: 502 });
    }
    if (!Array.isArray(addrs) || !addrs.length) throw keyedError('errors.ext_dns_failed', undefined, { status: 502 });
    if (!allowPrivate && addrs.some((a) => isBlockedAddress(a.address))) throw refuse('errors.svc_url_blocked_4');
    return { u, host, address: addrs[0].address, family: addrs[0].family === 6 || net.isIP(addrs[0].address) === 6 ? 6 : 4 };
  }
  async function safeFetch(url, init = {}) {
    const { u, host, address, family } = await pin(url);
    const body = init.body === undefined || init.body === null ? null : Buffer.from(String(init.body));
    return new Promise((resolveRes, reject) => {
      const mod = u.protocol === 'https:' ? https : http;
      const req = mod.request({
        protocol: u.protocol, hostname: host, port: u.port || undefined, path: `${u.pathname}${u.search}`, method: init.method || 'GET',
        headers: { ...(init.headers || {}), ...(body ? { 'Content-Length': String(body.length) } : {}) },
        ...(u.protocol === 'https:' && !net.isIP(host) ? { servername: host } : {}),
        // 확인한 IP 로만(DNS 를 다시 풀지 않음)
        lookup: (_name, opts, cb) => (opts?.all ? cb(null, [{ address, family }]) : cb(null, address, family)),
        agent: false, signal: init.signal,
      }, (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          if (size > RESPONSE_MAX) { req.destroy(keyedError('errors.ext_too_big', undefined, { status: 502 })); return; }
          chunks.push(c);
        });
        res.on('error', reject);
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const status = res.statusCode || 0;
          resolveRes({
            ok: status >= 200 && status < 300, status,
            headers: { get: (name) => { const v = res.headers[String(name).toLowerCase()]; return v === undefined ? null : Array.isArray(v) ? v.join(', ') : String(v); } },
            text: async () => buf.toString('utf8'),
            json: async () => JSON.parse(buf.toString('utf8')),
          });
        });
      });
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });
  }
  safeFetch.check = async (url) => { await pin(url); };
  return safeFetch;
}
