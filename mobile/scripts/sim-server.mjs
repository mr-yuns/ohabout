// iOS 시뮬레이터 촬영용 로컬 임시 서버(운영 서버·운영 계정은 쓰지 않음). 개발용이며 제품 코드가 아닙니다.
//   1) VITE_ROOM_URL=https://localhost:5443 npm run ios:sync:debug   (Debug 빌드에서만 이 주소를 씀)
//   2) node scripts/sim-server.mjs [시뮬레이터 UDID|booted]            (이 서버를 켬: 임시 방 서버 + https 중계)
//   3) Xcode 에서 Debug 로 시뮬레이터에 설치·실행해 가입/로그인(메일은 @example.invalid)
// https 는 이 스크립트가 만든 임시 인증서(1일)를 시뮬레이터 키체인에만 믿게 해서 열어요. 앱의 http 허용·ATS 예외는 없습니다.
// 임시 CA 는 localhost·127.0.0.1 이름만 보증하도록 제한(nameConstraints)하고, 잎 인증서를 서명한 직후 CA 개인 키를 지웁니다. 끝낼 때 임시 폴더도 통째로 지워요.
// 시뮬레이터에 믿게 한 CA 를 지우려면: xcrun simctl keychain <기기> reset   (그 시뮬레이터의 키체인을 모두 비움)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../../server/src/server.js';

const device = process.argv[2] || 'booted';
const PORT = Number(process.env.SIM_PORT || 5443);
const dir = mkdtempSync(join(tmpdir(), 'ohabout-sim-'));
const sh = (...a) => execFileSync(a[0], a.slice(1), { cwd: dir, stdio: 'pipe' });
writeFileSync(join(dir, 'ca.cnf'), [
  '[req]', 'distinguished_name=dn', 'x509_extensions=ca', 'prompt=no', '[dn]', 'CN=ohabout sim CA',
  '[ca]', 'basicConstraints=critical,CA:TRUE,pathlen:0', 'keyUsage=critical,keyCertSign,cRLSign',
  'nameConstraints=critical,permitted;DNS:localhost,permitted;IP:127.0.0.1/255.255.255.255', '',
].join('\n'));
sh('openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '1', '-config', 'ca.cnf');
sh('openssl', 'req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'leaf.key', '-out', 'leaf.csr', '-subj', '/CN=localhost');
writeFileSync(join(dir, 'ext.cnf'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\nbasicConstraints=critical,CA:FALSE\n');
sh('openssl', 'x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'leaf.pem', '-days', '1', '-extfile', 'ext.cnf');
rmSync(join(dir, 'ca.key')); // 잎 인증서에 서명한 뒤에는 CA 개인 키가 필요 없어요
const cleanup = () => rmSync(dir, { recursive: true, force: true });
process.on('exit', cleanup);
execFileSync('xcrun', ['simctl', 'keychain', device, 'add-root-cert', join(dir, 'ca.pem')], { stdio: 'inherit' });

const room = createRoomServer({ dbPath: join(dir, 'sim.sqlite'), allowedDomain: 'example.invalid', privateProfiles: false });
await new Promise((resolve, reject) => { room.server.once('error', reject); room.server.listen(0, '127.0.0.1', resolve); });
const upstream = room.server.address().port;

const front = https.createServer({ key: readFileSync(join(dir, 'leaf.key')), cert: readFileSync(join(dir, 'leaf.pem')) }, (req, res) => {
  const out = http.request({ host: '127.0.0.1', port: upstream, method: req.method, path: req.url, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  out.on('error', () => res.destroy());
  req.pipe(out);
});
front.on('upgrade', (req, socket, head) => {
  const out = net.connect(upstream, '127.0.0.1', () => {
    out.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
    out.write(head);
    socket.pipe(out).pipe(socket);
  });
  out.on('error', () => socket.destroy());
  socket.on('error', () => out.destroy());
});
front.listen(PORT, '127.0.0.1', () => console.log(`임시 서버 https://localhost:${PORT} (중계 대상 http://127.0.0.1:${upstream}) — 끝내려면 Ctrl+C`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { front.close(); await room.close(); process.exit(0); }); // exit 처리기가 임시 폴더를 지움
