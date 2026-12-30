import { t } from '../../core/i18n/index.mjs';
import { askTogether } from '../../core/placeAsk.mjs';
import { isPhoto, renamed } from '../../core/sendFit.mjs';
import { attachNotice, bytesOf } from './attachNotice.js';
import { FILE_MAX, FILES_PER_MESSAGE, intlLocale } from './format.js';

const contents = async (item) => ({ name: item.name, mime: item.file.type || 'application/octet-stream', bytes: await bytesOf(item.file), uploadId: item.uploadId });
/** 붙이지 못한 것을 정리해요. 돌려주는 것은 알릴 까닭(읽을 수 없거나 줄여도 20MB 가 넘는 파일은 다시 해도 같아 실패로 남기지 않고 까닭만 알려요). 그 밖의 실패는 다시 올릴 수 있게 memo 에 남아요 */
function fail(memo, ticket, source, item, err) {
  if (err.place || err.code === 'cancelled') { memo.end(ticket, []); return ''; } // 위치가 남은 파일을 붙이지 않겠다고 함: 붙이지 않고 알리지도 않아요
  if (err.code === 'unreadable' || (item.fit && err.code === 'file_too_large')) { const mine = memo.end(ticket, []); if (memo.sameEpoch(ticket)) source.cancelDraft?.(item.uploadId); return mine ? err.message : ''; }
  if (!memo.end(ticket, [], { ...item, error: err.message || t('chat.attach.uploadFailed'), code: err.code || '' }) && memo.sameEpoch(ticket)) source.cancelDraft?.(item.uploadId);
  return '';
}

// 올리기 전에 이 Mac 에 먼저 남겨요(앱이 꺼져도 다시 고르지 않게). 남길 자리가 없으면 여기서 까닭을 알려요. 찍은 위치가 남아 물어야 하는 것이면 그 오류(ask)를 던져요. → 이어서 올릴지
async function keep(memo, ticket, source, item, problems) {
  if (item.kept || !source.keep || !item.file) return true;
  try {
    if (!memo.valid(ticket)) return false;
    const file = await contents(item);
    if (!memo.valid(ticket)) return false;
    item.kept = await source.keep(file);
  } catch (err) {
    if (err.ask && memo.valid(ticket)) throw err;
    problems.push(fail(memo, ticket, source, item, err));
    return false;
  }
  if (!memo.valid(ticket)) { if (memo.sameEpoch(ticket)) source.cancelDraft?.(item.uploadId); return false; } // 남기는 사이에 뺌
  if (item.kept) memo.kept(ticket);
  return true;
}

/** 함께 붙인 것을 모두 남겨요. 찍은 위치가 남은 것은 한 번에 묻고, 붙이지 않겠다고 한 것은 빼요. problems: 붙이지 못한 까닭을 더할 곳 → 이어서 올릴 것 */
async function keepAll(memo, source, jobs, problems) {
  const ready = [];
  let why = { place: true };
  const no = await askTogether(jobs, async (job) => { if (await keep(memo, job.ticket, source, job.item, problems)) ready.push(job); }, (ids) => source.askPlaces(ids).catch((err) => { why = err; return []; }));
  for (const { ticket, item } of no) problems.push(fail(memo, ticket, source, item, why));
  return ready;
}

/** 하나 올리기 → 붙이지 못한 까닭(fail) */
async function upload(memo, ticket, source, item) {
  let uploaded;
  try {
    if (!memo.valid(ticket)) return;
    if (item.kept) uploaded = await source.again(item.uploadId);
    else {
      const file = await contents(item);
      if (!memo.valid(ticket)) return;
      uploaded = await source.upload(file);
    }
  } catch (err) {
    return fail(memo, ticket, source, item, err);
    return;
  }
  source.moved?.(item.uploadId, uploaded.id);
  if (!memo.end(ticket, [{ ...uploaded, draftOrder: item.order }]) && memo.sameEpoch(ticket)) source.discard?.(uploaded);
}

/** 큰 사진·동영상·파일(item.fit)을 줄여요 → 이어서 남기고 올리면 참, 아니면 붙이지 못한 까닭. 줄이는 사이 보내면 보낼 줄이 이어받아요(finishUpload) */
async function shrink(memo, ticket, source, item) {
  try { item.file = await source.fit(item.fit.file, item.uploadId); } catch (err) { return ticket.handed ? '' : fail(memo, ticket, source, item, ticket.paused ? new Error('') : err); }
  if (!memo.valid(ticket)) return '';
  if (item.file !== item.fit.file) item.name = renamed(item.name, item.file.type);
  item.size = item.file.size;
  delete item.fit;
  memo.fitted(ticket, item.name);
  return true;
}
/** 줄인 것(shrunk: shrink 의 답)을 여느 파일처럼 남기고 올려요 → 붙이지 못한 까닭 */
async function attach(memo, ticket, source, item, shrunk) {
  const why = await shrunk;
  if (why !== true) return why;
  const problems = [];
  for (const job of await keepAll(memo, source, [{ ticket, item }], problems)) problems.push(await upload(memo, job.ticket, source, job.item));
  return problems.filter(Boolean).join(' ');
}

/**
 * 보낼 줄이 이어받은 파일(x: 입력칸 기억의 hand)을 줄이고 남기고 올려요. 다시 부르면 끝난 데서 이어서 해요 → 올린 파일
 * still(): 그사이 로그인이 바뀌었거나 줄이 사라졌으면 던져요. 위치가 남아 보내지 않겠다고 했으면 place 가 붙은 오류를 던져요.
 */
export async function finishUpload(source, x, still = () => {}) {
  if (x.up) return x.up;
  const small = x.small ||= await source.fit(x.file, x.uploadId);
  still();
  const file = { name: small === x.file ? x.name : renamed(x.name, small.type), mime: small.type || 'application/octet-stream', bytes: await bytesOf(small), uploadId: x.uploadId };
  still();
  let kept = false;
  const no = await askTogether([x], async () => { kept = await source.keep(file); }, (ids) => source.askPlaces(ids));
  if (no.length) throw Object.assign(new Error(''), { code: 'cancelled', place: true });
  still();
  x.up = kept ? await source.again(x.uploadId) : await source.upload(file);
  still();
  return x.up;
}

/** 앱을 끄기 전에 붙여 둔 파일(main 이 남겨 둔 것)을 그 입력칸에 순서대로 되살리고, 다 올리지 못한 것은 이어 올려요. → 붙이지 못한 까닭(없으면 빈 글) */
export async function resumeDraftFiles(memo, key, source, rows) {
  const jobs = [];
  for (const row of rows) {
    if (memo.holds(key, row.keep)) continue; // 이미 되살렸거나 올리는 중
    if (row.id) { memo.restore(key, [row]); continue; }
    const { keep: uploadId, name, size } = row;
    const ticket = memo.begin(key, { uploadId, name });
    memo.kept(ticket);
    jobs.push({ ticket, item: { uploadId, name, size, kept: true, order: ticket.order, cancel: () => source.cancelDraft?.(uploadId) } });
  }
  const problems = [];
  for (const { ticket, item } of jobs) problems.push(await upload(memo, ticket, source, item));
  return problems.filter(Boolean).join(' ');
}

// 채널·스레드별로 자리를 먼저 잡아 연속 드롭이나 채널 이동 중에도 5개 제한과 순서를 지킵니다.
// 파일 고르기 창으로 고른 묶음도 끌어다 놓은 것과 같게, 걸린 파일만 빼고 나머지는 붙입니다(안내는 빠진 파일만 알림).
// 줄일 수도 있는 것(core/sendFit.mjs)은 줄이는 동안 기다리지 않고 돌아가요. 20MB 가 넘는 것이 있을 때만 먼저 읽어 봐요: 없으면 부르자마자 자리를 잡아, 붙이고 바로 보내도 빠지지 않아요. 그 뒤에 붙이지 못하면 late(까닭)으로 알려요.
export async function addDraftFiles(memo, key, source, files, late = () => {}) {
  const fits = new Set();
  for (const file of files) if (file.size > FILE_MAX ? await source.canFit?.(file) : source.mayFit?.(file)) fits.add(file);
  const free = Math.max(0, FILES_PER_MESSAGE - memo.occupied(key));
  const big = [];
  const over = [];
  const problems = [];
  const jobs = [];
  const shrinks = [];
  for (const file of files) {
    if (file.size > FILE_MAX && !fits.has(file)) { big.push(file.name); continue; }
    const reason = source.check?.(file);
    if (reason) { problems.push(reason); continue; }
    if (jobs.length + shrinks.length >= free) { over.push(file.name); continue; }
    const name = file.name === 'image.png' ? t('chat.attach.pastedImage', { time: new Date().toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit' }) }) : file.name || t('chat.attach.fileFallback');
    const uploadId = crypto.randomUUID();
    const fit = fits.has(file) ? { file, size: file.size, ...(isPhoto(file) ? { image: true } : {}) } : null;
    const ticket = memo.begin(key, { uploadId, name, fit });
    (fit ? shrinks : jobs).push({ ticket, item: { uploadId, file, name, ...(fit ? { fit } : {}), size: file.size, order: ticket.order, cancel: () => source.cancelDraft?.(uploadId) } });
  }
  // 읽어 보니 줄일 것이 없는 파일은 여느 파일과 함께 남겨요: 찍은 위치를 한 번에 묻게
  const going = shrinks.map((job) => ({ ...job, shrunk: shrink(memo, job.ticket, source, job.item) }));
  const plain = await Promise.all(going.map(async ({ item: { file } }) => file.size <= FILE_MAX && !(await source.canFit(file))));
  for (const [i, { ticket, item, shrunk }] of going.entries()) {
    if (!plain[i]) void attach(memo, ticket, source, item, shrunk).then((why) => { if (why) late(why); });
    else { const why = await shrunk; if (why === true) jobs.push({ ticket, item }); else problems.push(why); }
  }
  // 모두 남긴 다음에 올려요: 앞 파일을 올리는 동안 앱이 꺼져도 뒤 파일까지 남아 있게
  for (const { ticket, item } of await keepAll(memo, source, jobs, problems)) problems.push(await upload(memo, ticket, source, item));
  return attachNotice({ maxBytes: FILE_MAX, maxFiles: FILES_PER_MESSAGE, big, over, problems: problems.filter(Boolean) });
}

let taken = 0; // 붙인 차례: 늦게 붙은 것(찍은 위치를 물은 것)도 고른 자리로 들어가게 해요(roomCache.js mergeDraftFiles)
/**
 * 자리를 먼저 잡아 두지 않는 입력칸(에이전트·작업 공간·개선 요청)에 하나씩 붙여요(put). 걸린 파일만 빼고 나머지는 붙여요.
 * 형식·크기 때문에 빠진 파일은 자리를 차지하지 않으므로 그 뒤의 파일이 이어서 붙어요.
 * @param held 이미 붙어 있는 수, gone() 다른 입력칸으로 옮겼거나 닫았는지 → 빠진 파일의 안내(없으면 빈 글)
 */
export async function addEach(source, files, { maxBytes, maxFiles, held, put, gone = () => false }) {
  const big = [];
  const over = [];
  const problems = [];
  let free = Math.max(0, maxFiles - held);
  const at = new Map(files.map((f) => [f, taken += 1]));
  await askTogether(files, async (f) => {
    if (gone()) return;
    if (f.size > maxBytes) { big.push(f.name); return; }
    // check: source 가 형식 같은 것을 더 확인합니다(문제가 있으면 안내 문장).
    const problem = source.check?.(f);
    if (problem) { problems.push(problem); return; }
    if (free <= 0) { over.push(f.name); return; }
    try {
      const name = f.name && f.name !== 'image.png' ? f.name : t('chat.attachUi.pasted', { time: new Date().toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }) });
      // keepFile: 보낼 때까지 큰 파일을 메모리에 읽어 두지 않고 File 만 들고 있습니다(개선 요청의 동영상).
      await put(async (src) => [{ ...await src.upload({ name, mime: f.type || 'application/octet-stream', ...(src.keepFile ? { file: f } : { bytes: await bytesOf(f) }) }), draftOrder: at.get(f) }]);
      free -= 1;
    } catch (e) {
      if (e.place) throw e;
      if (e.code !== 'cancelled') problems.push(e.message);
    }
  }, (ids) => source.askPlaces(ids).catch((e) => { problems.push(e.message); return []; })); // 찍은 위치가 남은 것은 한 번에 묻고, 붙이지 않겠다고 한 것만 빼요
  return attachNotice({ maxBytes, maxFiles, big, over, problems });
}

export async function retryDraftFile(memo, key, source, uploadId) {
  const item = memo.failed(key).find(f => f.uploadId === uploadId);
  if (!item) return;
  const ticket = memo.begin(key, { uploadId, name: item.name, fit: item.fit });
  memo.takeFailure(key, uploadId);
  if (item.fit) return attach(memo, ticket, source, item, shrink(memo, ticket, source, item));
  const problems = [];
  for (const job of await keepAll(memo, source, [{ ticket, item }], problems)) problems.push(await upload(memo, job.ticket, source, job.item));
  return problems.filter(Boolean).join(' ');
}
