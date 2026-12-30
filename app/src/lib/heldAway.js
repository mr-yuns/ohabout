// 입력칸에서 기다리던 보내기를, 다른 대화로 옮긴 뒤에도 이어 가기(카카오톡·Slack 처럼 누른 것은 간 것으로 봐요. 규칙은 sendBlock.js, 화면 안의 기다림은 useHeldSend.js).
// - 일반 글은 붙인 파일이 다 오르면 그 대화로 한 번만 보냅니다. 끊겨 있으면 '연결되면 보내기' 줄로 갑니다.
//   줄이는 중인 파일은 입력칸에서 보낼 때처럼 기다리지 않고 보낼 줄이 이어받습니다(later).
// - 봇을 부른 글은 연결돼 있고 이미 허용한 봇일 때만 갑니다. 끊긴 채 5분이 지나거나 누른 지 30분이 지나면 그만둡니다.
// - 옮긴 자리에서 정할 수 없는 것(질문, 아직 열리지 않은 대화, 처음 부르는 봇)은 저절로 보내지 않고, 5분 안에 돌아오면 그 자리에서 이어 갑니다.
// - 앱의 지금 서버·계정으로 쓴 글만 갑니다(mine). 기다리는 사이 계정을 바꾸거나 로그인이 끝났으면 그만둡니다.
// 보내기 전까지 글과 파일은 그 대화의 초안에 그대로 있어, 그만두거나 파일을 올리지 못해도 잃는 것이 없어요.
import { NEW } from './outbox.js';
import { BOT_HELD_MAX_MS, BOT_OFFLINE_WAIT_MS, botHeldTooLong, botWaitOver, countSince } from './sendBlock.js';

/** @param {{ memo: object, read: (key: string) => string, clear: (key: string) => void }} o memo: 입력칸 기억(roomCache.js createDraftMemo), read·clear: 그 입력칸의 초안 */
export function createHeldAway({ memo, read, clear }) {
  const jobs = new Map(); // 초안 키 → { text, files: 붙인 파일 수, bot, at: 누른 시각, offAt, payload?, ... }
  const late = (job, now = Date.now()) => botWaitOver(job.offAt, now) || (job.bot && botHeldTooLong(job.at, now));
  const fits = (key) => memo.uploads(key).filter((u) => u.fit).length;
  const waits = (key) => memo.pending(key) > fits(key);
  let app = { connected: true, mine: () => true, post: () => {}, allowed: async () => false };
  function drop(key) {
    const job = jobs.get(key);
    if (!job) return null;
    jobs.delete(key);
    clearTimeout(job.timer);
    job.off();
    return job;
  }
  async function look(key) {
    const job = jobs.get(key);
    if (!job || job.asking) return;
    const now = Date.now();
    if (!app.mine(key) || late(job, now)) { drop(key); return; } // 잠들었다 깨어나 막 연결된 때도 지난 시간으로 먼저 셈
    job.offAt = countSince(job.offAt, !job.payload || (job.bot && !app.connected), now);
    clearTimeout(job.timer);
    const until = Math.min(job.offAt ? job.offAt + BOT_OFFLINE_WAIT_MS : Infinity, job.bot && job.at ? job.at + BOT_HELD_MAX_MS : Infinity);
    if (until < Infinity) job.timer = setTimeout(() => look(key), until - now + 50);
    if (!job.payload || waits(key)) return;
    const same = () => jobs.get(key) === job && app.mine(key) && !waits(key) && !memo.failed(key).length && (memo.take(key)?.files || []).length + fits(key) === job.files && read(key) === job.text;
    if (!same()) { drop(key); return; }
    if (job.bot) {
      if (!app.connected) return;
      job.asking = true;
      const ok = await app.allowed(job, memo.take(key)?.files || []).catch(() => false);
      job.asking = false;
      if (jobs.get(key) !== job) return;
      if (!ok) { job.payload = null; look(key); return; }
      if (!same()) { drop(key); return; }
    }
    const files = memo.take(key)?.files || [];
    drop(key);
    const later = memo.hand(key);
    clear(key);
    const all = [...files, ...later.map((x) => ({ id: NEW + x.uploadId, name: x.name, size: x.size, image: x.image, draftOrder: x.order }))].sort((a, b) => (a.draftOrder ?? 0) - (b.draftOrder ?? 0));
    app.post(job, { ...job.payload, files: files.map((f) => f.id) }, { text: job.payload.body, files: all.map(({ id, name, size, image, w, h, keep }) => ({ id, name, size, image, ...(w > 0 && h > 0 ? { w, h } : {}), ...(keep ? { keep } : {}) })), later }); // keep: 이 Mac 에 남겨 둔 사본의 번호(앱을 껐다 켜도 줄의 파일이 남게)
  }
  return {
    /** 기다리는 채로 입력칸을 떠남 */
    leave(key, job) {
      drop(key);
      const again = () => look(key);
      jobs.set(key, { ...job, off: memo.listen(key, { pending: again, failures: again }) });
      look(key);
    },
    /** 그 입력칸으로 돌아옴: 아직 기다리는 중이면 { text, bot, offAt, at } */
    back(key) {
      const job = drop(key);
      return job && !late(job) ? { text: job.text, bot: !!job.bot, offAt: job.offAt || 0, at: job.at } : null;
    },
    /** 지금 연결과 앱의 보내기: mine(초안 키)(지금 서버·계정의 글인지) · post(job, body, view) · allowed(job, 붙인 파일)(이미 허용한 봇만 부르는지, 묻지 않음) */
    connect(next) {
      const was = app.connected;
      app = { ...app, ...next };
      if (was !== app.connected) for (const key of [...jobs.keys()]) look(key);
    },
    /** 로그아웃·채널 나가기 */
    drop(match = () => true) { for (const key of [...jobs.keys()]) if (match(key)) drop(key); },
  };
}
