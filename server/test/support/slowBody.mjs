// 큰 본문을 조금씩, 답을 기다리지 않고 끝까지 보내는 쪽(다 보낸 뒤에 답을 읽음, WH-01). 진짜 웹훅을 보내는 곳들이 이렇게 해요.
import net from 'node:net';

/** @returns {Promise<{ error?: string, sentAll: boolean, text: string }>} error: 연결이 끊긴 까닭(ECONNRESET·EPIPE), text: 받은 답 그대로 */
export const sendSlowly = (port, path, total, { chunked = false } = {}) => new Promise((resolve) => {
  let text = '';
  let sentAll = false;
  const s = net.connect(port, '127.0.0.1');
  s.on('error', (e) => resolve({ error: e.code, sentAll, text }));
  s.on('data', (c) => { text += c; });
  s.on('close', () => resolve({ sentAll, text }));
  const piece = Buffer.alloc(64 * 1024, 120);
  s.write(`POST ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\n${chunked ? 'Transfer-Encoding: chunked' : `Content-Length: ${total}`}\r\n\r\n`);
  let left = total;
  const more = () => {
    if (s.destroyed) return;
    const n = Math.min(left, piece.length);
    left -= n;
    if (chunked) s.write(`${n.toString(16)}\r\n`);
    s.write(piece.subarray(0, n));
    if (chunked) s.write('\r\n');
    if (left) setTimeout(more, 4);
    else { if (chunked) s.write('0\r\n\r\n'); sentAll = true; }
  };
  more();
});
