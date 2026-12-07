import { isIP } from 'node:net';

/** '1.2.3.4' → 32비트 정수. IPv4 가 아니면 null. */
export function ipv4ToInt(text) {
  if (isIP(text) !== 4) return null;
  return text.split('.').reduce((n, part) => n * 256 + Number(part), 0);
}

/** IPv6 문자열 → BigInt(128비트). IPv6 가 아니면 null. 끝의 점 표기(::ffff:1.2.3.4)도 읽어요. */
export function ipv6ToBigInt(text) {
  if (isIP(text) !== 6) return null;
  let address = text.split('%')[0];
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (tail) {
    const v4 = ipv4ToInt(tail[1]);
    address = address.slice(0, tail.index) + ((v4 >>> 16).toString(16)) + ':' + ((v4 & 0xffff).toString(16));
  }
  const [head, rest] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = rest === undefined ? [] : (rest ? rest.split(':') : []);
  const groups = rest === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return groups.reduce((n, group) => (n << 16n) | BigInt(parseInt(group, 16)), 0n);
}

/** IPv4 로 매핑된 IPv6(::ffff:a.b.c.d)은 IPv4 주소로 되돌려요. 그 밖에는 그대로. */
export function unmapIp(text) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(text);
  return mapped ? mapped[1] : text;
}
