// 큰 사진·동영상·파일을 줄여서 보내기의 Mac 화면 쪽. 얼마부터 어느 크기로 줄일지는 core/sendFit.mjs 가 정해요.
//   · 동영상은 메인이 띄운 다른 프로세스(electron/videoFit.mjs)가 줄이고, 여기서는 고른 파일을 조각으로 넘기고 줄인 것을 받아요.
//   · 사진과 다른 파일은 화면 밖 일꾼(sendFit.js)이, 화면이 풀 수 없는 아이폰 사진(HEIC)은 메인이 해요.
//   · 줄이지 못했거나 별로 작아지지 않으면 원본을 보내요. 원본이 20MB(FILE_MAX)를 넘을 때만 보낼 수 없다고 알려요.
// 채널·다이렉트 메시지·스레드의 입력칸에서만 써요(fileSource.js roomFiles). 차례·이어받기·그만두기는 폰과 같은 것(fitJobs.js)이에요.
// 줄이거나 올리는 중에 앱이 꺼지면 이어 하지 않아요(원본을 다시 골라야 함). 그 파일의 이름만 적어 두었다가 다시 켰을 때 한 번 알려요(openFitNote).
import { t } from '../../core/i18n/index.mjs';
import { heicMime } from '../../core/imageBytes.mjs';
import { HEAD, PHOTO, fitPlan, isPhoto, mayFit as may, photoHead, renamed } from '../../core/sendFit.mjs';
import { fittable, movieSeconds } from '../../core/videoFit.mjs';
import { firstFrame } from './firstFrame.js';
import { createFits } from './fitJobs.js';
import { FILE_MAX } from './format.js';
import { fitPhoto, packFile, parts, peekOf } from './sendFit.js';

const PIECE = 4 * 1024 * 1024;
const COPY = 0.1; // 고리에서 원본을 넘기는 몫
const unreadable = (name) => Object.assign(new Error(t('chat.attachNotice.unreadable', { names: name })), { code: 'unreadable' });
const tooBig = (name) => Object.assign(new Error(t('main.app.file20MbLarger', { name })), { code: 'file_too_large' });
const piece = (file, from, count) => file.slice(from, from + count).arrayBuffer().then((b) => new Uint8Array(b), () => { throw unreadable(file.name); });
const reader = (file) => (from, count) => piece(file, from, count);

let original = false;
/** 설정 › 화면의 사진·동영상 화질: 원본이면 20MB 를 넘는 것만 줄여요 */
export const setOriginal = (on) => { original = on; };
const how = () => ({ max: FILE_MAX, original });

const able = { film: () => typeof window.room?.videoFitOpen === 'function', photo: () => parts.photos(), pack: () => parts.zips() };
const lane = (file) => (fittable(file.name) ? 'film' : isPhoto(file) || file.size <= FILE_MAX ? 'photo' : 'pack');
const plans = new WeakMap(); // 파일 → { original, plan: 약속 }. 붙일 때와 줄일 때 두 번 읽지 않게
function planOf(file) {
  const had = plans.get(file);
  if (had?.original === original) return had.plan;
  const plan = fitPlan(file, reader(file), how()).then((p) => (p && able[p.way]() ? p : null));
  plans.set(file, { original, plan });
  return plan;
}
/** 이 파일을 줄일 수 있는지(한도를 넘으면 줄여야만 보낼 수 있음). 이미 충분히 작거나, 줄여도 알아보기 어려울 만큼 긴 동영상이거나, 묶어도 작아지지 않을 형식이거나, 읽을 수 없으면 false(시작하기 전에 알림) */
export const canFit = async (file) => !!(await planOf(file).catch(() => null));
/** 한도 안이지만 줄일 수도 있는 파일인지(읽지 않고 바로 앎). 정말 줄일지는 줄일 차례에 읽어 보고 정해요 */
export const mayFit = (file) => may(file, how()) && able[lane(file)]();

const looks = new Map(); // key → { done: 약속, tell } 줄이는 중인 사진·동영상의 그림과 길이 { p, s }. 보낸 글의 칸이 올리기 전에도 보여요
const LOOKS_MAX = 20;
/** 이 key 의 그림이 오면 부를 함수. 처음 알린 것만 써요 */
function lookFor(key) {
  let tell;
  const done = new Promise((ok) => { tell = ok; });
  looks.delete(key);
  looks.set(key, { done, tell });
  if (looks.size > LOOKS_MAX) looks.delete(looks.keys().next().value);
  return tell;
}
/** 줄이는 사진이나 동영상의 첫 장면. 아직이면 올 때까지 기다리고, 없으면 null */
export const fitLook = (key) => looks.get(key)?.done || Promise.resolve(null);

async function shrinkFilm(file, { seconds, side, max, target }, id, { key, or, at }) {
  const { room } = window;
  const off = room.onVideoFit((x) => {
    if (x.id !== id) return;
    if (x.look) looks.get(key)?.tell({ p: x.look, s: seconds });
    else at(COPY + (0.98 - COPY) * x.part);
  });
  try {
    await or(room.videoFitOpen(id, { name: file.name, size: file.size, max, target }));
    for (let from = 0; from < file.size; from += PIECE) {
      await or(room.videoFitWrite(id, await or(piece(file, from, PIECE)), file.name));
      at(COPY * Math.min(1, (from + PIECE) / file.size));
    }
    const bytes = await or(room.videoFit(id, side, file.name));
    return new File([bytes], file.name, { type: file.type || (/\.mov$/i.test(file.name) ? 'video/quicktime' : 'video/mp4') });
  } finally { off(); }
}
async function shrinkPhoto(file, plan, _id, { key, or }) {
  if (!heicMime(plan.mime)) return or(fitPhoto(file, plan, FILE_MAX, () => fits.part([key]) != null));
  const bytes = await or(window.room.heicPhoto(new Uint8Array(await or(file.arrayBuffer()))));
  return bytes.length <= Math.min(FILE_MAX, file.size * PHOTO.gain) ? new File([bytes], renamed(file.name, 'image/jpeg'), { type: 'image/jpeg' }) : null;
}
const WAYS = { film: shrinkFilm, photo: shrinkPhoto, pack: (file, _plan, _id, { or, at }) => or(packFile(file, (from, count) => or(piece(file, from, count)), FILE_MAX, at)) };

async function shrink(file, id, o) {
  try {
    const plan = await o.or(planOf(file));
    const small = plan && await WAYS[plan.way](file, plan, id, o);
    if (small) return small;
  } catch (e) {
    if (file.size > FILE_MAX || e?.code === 'cancelled') throw typeof e?.code === 'string' ? e : tooBig(file.name);
    console.warn('[fit] kept the original', e?.code || e?.message);
  }
  if (file.size > FILE_MAX) throw tooBig(file.name);
  return file;
}

let noteKey = '';
let fitting = []; // 줄이는 중인 것 [key, 이름]
let owed = []; // 보낼 줄에서 아직 올리지 못한 것 [key, 이름]
const save = () => { const names = [...new Map([...owed, ...fitting]).values()]; if (!noteKey) return; try { if (names.length) localStorage.setItem(noteKey, JSON.stringify(names)); else localStorage.removeItem(noteKey); } catch { /* 적지 못하면 알리지 못할 뿐 */ } };
const fits = createFits({ work: shrink, lane, same: async (file) => file.size <= FILE_MAX && !(await canFit(file)), stop: (id) => { window.room.videoFitStop?.(id).catch(() => {}); }, problem: (e) => e, onNames: (list) => { fitting = list; save(); } });
/** 보낼 줄에 있는, 다 올리지 못한 동영상(outbox.js cutFiles): 줄이기가 끝났어도 올리기 전에 앱이 꺼지면 이름을 알려요 */
export function noteOwed(list) { owed = list; save(); }

const base64 = async (blob) => { const b = new Uint8Array(await blob.arrayBuffer()); let text = ''; for (let i = 0; i < b.length; i += 8192) text += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(text); };
// 차례를 기다리는 동안에도 그림이 보이게, 줄이기와 따로 바로 그려요
async function peekPhoto(file, done) {
  const { mime, ...dims } = photoHead(await piece(file, 0, HEAD));
  const peek = await peekOf(heicMime(mime) ? await done : file, dims); // 화면이 풀 수 없는 형식은 바꾼 것으로
  return peek && { p: await base64(peek), s: 0 };
}
async function peekFilm(file) {
  const [p, s] = await Promise.all([firstFrame(file), movieSeconds(file.size, reader(file)).catch(() => null)]);
  return p && { p, s };
}
/** 줄이기 → 새 File(형식이 바뀌면 이름의 끝도 바뀜), 줄일 것이 없거나 줄이지 못하면 원본 그대로. 같은 key 로 하는 중이면 그 약속 */
export function fitFile(file, key) {
  if (fits.part([key]) != null) return fits.fit(file, key);
  const tell = lookFor(key);
  const done = fits.fit(file, key);
  if (isPhoto(file)) peekPhoto(file, done).then(tell, () => tell(null)); // 줄이기보다 늦게 올 수 있어요
  else {
    if (fittable(file.name)) void peekFilm(file).then((look) => { if (look) tell(look); }, () => {}); // 화면이 그리지 못하면 메인이 만든 것을 기다려요
    done.then(() => tell(null), () => tell(null));
  }
  return done;
}
export const stopFit = fits.stop;
export const fitPart = fits.part;
export const useFit = fits.use;

const noteOf = (serverUrl, userId, windowRoom) => `draft:${serverUrl}:${userId}:fit${windowRoom || ''}:unsent:names`;
/** 적어 둔 이름을 꺼내고 지워요. rooms: 닫힌 별도 창의 방들(없으면 이 창의 것과, keep 에 없는 별도 창의 것) */
export function takeFitNames({ serverUrl, userId, windowRoom = null, rooms = null, keep = [] }) {
  const base = noteOf(serverUrl, userId, 'ROOM').split('ROOM');
  const mine = (id) => (rooms ? rooms.map(String).includes(id) : windowRoom ? id === String(windowRoom) : !keep.map(String).includes(id));
  const names = [];
  for (const k of Object.keys(localStorage)) {
    if (!k.startsWith(base[0]) || !k.endsWith(base[1]) || k === noteKey || !mine(k.slice(base[0].length, -base[1].length))) continue;
    try { names.push(...JSON.parse(localStorage.getItem(k)).filter((n) => typeof n === 'string')); } catch { /* 상한 것은 버림 */ }
    localStorage.removeItem(k);
  }
  return names;
}
/** 로그인한 뒤: 앞으로 하는 일의 이름을 적을 자리를 정하고, 지난번에 끝내지 못한 것의 이름을 돌려줘요 */
export function openFitNote(where) {
  noteKey = '';
  const names = takeFitNames(where);
  noteKey = noteOf(where.serverUrl, where.userId, where.windowRoom);
  return names;
}
/** 로그인이 끝남(로그아웃·만료·계정 바꾸기): 모두 그만둬요. 적어 둔 이름은 그 계정으로 돌아왔을 때 알려요 */
export function closeFits() {
  noteKey = '';
  fits.stopAll();
  fitting = owed = [];
  for (const { tell } of looks.values()) tell(null);
  looks.clear();
}
