// 외부 관찰 호스트의 타이머 또는 감시 서비스에서 한 번씩 실행합니다.
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const isLoopback = (hostname) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
const allowsTransport = (url) => url.protocol === 'https:' || (isLoopback(url.hostname) && url.protocol === 'http:');

class AlertDeliveryError extends Error {}

function webhookDelivery(value) {
  if (!value) return null;
  const url = new URL(value);
  if (!allowsTransport(url) || url.username || url.password || url.hash) {
    throw new Error('경보 수신기의 HTTPS 주소를 확인해 주세요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  }
  return async (alert) => {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': alert.id },
        body: JSON.stringify(alert),
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      await response.body?.cancel().catch(() => {});
      if (!response.ok) throw new Error('경보 수신기가 전달을 확인하지 않았어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    } catch {
      throw new AlertDeliveryError('경보를 전달하지 못했어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    }
  };
}

async function saveState(state, consecutiveFailures, pendingAlerts) {
  const temp = state + '.' + randomUUID();
  try {
    const value = pendingAlerts.length ? { consecutiveFailures, pendingAlerts } : { consecutiveFailures };
    await writeFile(temp, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 });
    await rename(temp, state);
  } finally { await rm(temp, { force: true }); }
}

function lockState(state) {
  // SQLite 잠금은 감시 프로세스가 강제 종료돼도 운영체제가 풀어 줍니다.
  const lock = new DatabaseSync(state + '.lock.sqlite');
  try {
    lock.exec('BEGIN EXCLUSIVE');
    return lock;
  } catch (error) {
    lock.close();
    if (error.code === 'ERR_SQLITE_ERROR' && error.errcode === 5) return null; // SQLITE_BUSY
    throw error;
  }
}

async function healthFailure(url, fetchHealth) {
  let response;
  try {
    // 서버가 ROOM_HEALTH_TOKEN 을 두었으면 같은 값을 OHABOUT_HEALTH_TOKEN 에 적어요: 그래야 운영 상태 코드(problems, 예: disk_full)를 받아요.
    const token = String(process.env.OHABOUT_HEALTH_TOKEN || '').trim();
    response = await fetchHealth(url, { redirect: 'error', signal: AbortSignal.timeout(4000), ...(token ? { headers: { 'X-Ohabout-Health-Token': token } } : {}) });
  } catch { return 'unreachable'; }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return 'http_error';
  }
  const reader = response.body?.getReader();
  if (!reader) return 'bad_response';
  let bytes = 0;
  const chunks = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 32 * 1024) return 'bad_response';
      chunks.push(Buffer.from(value));
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    // ohabout 서버 표식(product)이 맞는지 봅니다.
    if (body?.ok !== true || body.product !== 'ohabout' || typeof body.healthy !== 'boolean') {
      return 'bad_response';
    }
    if (!body.healthy) return 'unhealthy';
    // 작은 DB 점검 쓰기가 성공해도 디스크 여유가 부족하면 실제 메시지와 첨부 쓰기는 거절됩니다.
    return Array.isArray(body.problems) && body.problems.includes('disk_full') ? 'disk_full' : null;
  } catch { return 'bad_response'; }
  finally { await reader.cancel().catch(() => {}); }
}

export async function checkOperationalHealth({ url, state, fetchHealth = fetch, deliver = null, emit = (event) => console.log(JSON.stringify(event)) }) {
  const origin = new URL(url);
  if (!allowsTransport(origin) || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/') {
    throw new Error('감시할 HTTPS 서비스 출처를 적어 주세요. 로컬 시험은 HTTP 루프백을 쓸 수 있어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  }
  const lock = lockState(state);
  if (!lock) return 'busy';
  try {
    return await probe({ origin, state, fetchHealth, deliver, emit });
  } finally {
    lock.close();
  }
}

async function probe({ origin, state, fetchHealth, deliver, emit }) {
  const wrapped = await readFile(state, 'utf8').then(JSON.parse)
    .catch((error) => { if (error.code === 'ENOENT') return { consecutiveFailures: 0 }; throw error; });
  const previous = Number(wrapped.consecutiveFailures);
  const pendingAlerts = wrapped.pendingAlerts ?? [];
  if (!Number.isInteger(previous) || previous < 0 || previous > 3) throw new Error('상태 파일의 장애 횟수가 맞지 않아요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  if (!Array.isArray(pendingAlerts)) throw new Error('상태 파일의 대기 경보를 읽지 못했어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)

  const cause = await healthFailure(new URL('/api/health', origin), fetchHealth);
  const failures = cause ? Math.min(previous + 1, 3) : 0;
  const at = new Date().toISOString();
  let transition;
  if (failures === 3 && previous < 3) transition = { event: 'ohabout_unavailable', level: 'error', at, cause };
  if (!failures && previous === 3) transition = { event: 'ohabout_recovered', level: 'info', at };

  if (transition && deliver) pendingAlerts.push({ id: randomUUID(), ...transition });
  if (failures !== previous) await saveState(state, failures, pendingAlerts);
  if (transition) emit(transition);

  if (deliver && pendingAlerts.length) {
    await deliver(pendingAlerts[0]);
    await saveState(state, failures, pendingAlerts.slice(1));
  }
  return failures === 3 ? 'down' : cause ? 'pending' : 'healthy';
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [url, state] = process.argv.slice(2);
  try {
    if (!url || !state) throw new Error('사용법: node src/operationalHealth.js <서비스 출처> <상태 파일 경로>'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    const deliver = webhookDelivery(process.env.OHABOUT_HEALTH_WEBHOOK_URL);
    await checkOperationalHealth({ url, state, deliver });
  } catch (error) {
    const event = error instanceof AlertDeliveryError ? 'ohabout_alert_delivery_failed' : 'ohabout_probe_failed';
    console.error(JSON.stringify({ event, level: 'error', at: new Date().toISOString() }));
    process.exitCode = 1;
  }
}
