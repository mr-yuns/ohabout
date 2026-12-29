// 20MB(FILE_MAX)가 넘는 동영상을 줄여서 보내기(D-27)의 Mac 화면 쪽. 줄이는 일은 메인이 띄운 다른 프로세스(electron/videoFit.mjs)가 하고, 여기서는 고른 파일을 조각으로 넘기고 줄인 것을 받아요.
// 채널·다이렉트 메시지·스레드의 입력칸에서만 써요(fileSource.js roomFiles). 차례·이어받기·그만두기는 폰과 같은 것(fitJobs.js)이에요.
// 줄이거나 올리는 중에 앱이 꺼지면 이어 하지 않아요(원본을 다시 골라야 함). 그 파일의 이름만 적어 두었다가 다시 켰을 때 한 번 알려요(openFitNote).
import { t } from '../../core/i18n/index.mjs';
import { fitSide, fittable, movieSeconds } from '../../core/videoFit.mjs';
import { firstFrame } from './firstFrame.js';
import { createFits } from './fitJobs.js';
import { FILE_MAX } from './format.js';

const PIECE = 4 * 1024 * 1024;
const COPY = 0.1; // 고리에서 원본을 넘기는 몫
const unreadable = (name) => Object.assign(new Error(t('chat.attachNotice.unreadable', { names: name })), { code: 'unreadable' });
const tooBig = (name) => Object.assign(new Error(t('main.app.file20MbLarger', { name })), { code: 'file_too_large' });
const piece = (file, from, count) => file.slice(from, from + count).arrayBuffer().then((b) => new Uint8Array(b), () => { throw unreadable(file.name); });

const sideOf = async (file) => fitSide(await movieSeconds(file.size, (from, count) => piece(file, from, count)), FILE_MAX);
/** 한도를 넘는 이 파일을 줄여 보낼 수 있는지. 동영상이 아니거나, 줄여도 알아보기 어려울 만큼 길거나, 읽을 수 없으면 false(시작하기 전에 알림) */
export const canFit = async (file) => typeof window.room?.videoFitOpen === 'function' && fittable(file.name) && !!(await sideOf(file).catch(() => null));

const looks = new Map(); // key → { p, s } 줄이는 중인 동영상의 첫 장면과 길이. 보낸 글의 칸이 올리기 전에도 보여요
const waiting = new Map(); // key → 첫 장면을 기다리는 것들
const LOOKS_MAX = 20;
function setLook(key, look) {
  if (look && !looks.has(key)) looks.set(key, look);
  if (looks.size > LOOKS_MAX) looks.delete(looks.keys().next().value);
  for (const fn of waiting.get(key) || []) fn(look);
  waiting.delete(key);
}
/** 줄이는 동영상의 첫 장면. 아직이면 올 때까지 기다리고, 없으면 null */
export const fitLook = (key) => (looks.has(key) || fits.part([key]) == null ? Promise.resolve(looks.get(key) || null) : new Promise((done) => { waiting.set(key, [...(waiting.get(key) || []), done]); }));

async function shrink(file, id, { key, or, at }) {
  const { room } = window;
  const seconds = await or(movieSeconds(file.size, (from, count) => piece(file, from, count)));
  const side = fitSide(seconds, FILE_MAX);
  if (!side) throw tooBig(file.name);
  const off = room.onVideoFit((x) => {
    if (x.id !== id) return;
    if (x.look) setLook(key, { p: x.look, s: seconds });
    else at(COPY + (0.98 - COPY) * x.part);
  });
  try {
    await or(room.videoFitOpen(id, { name: file.name, size: file.size }));
    for (let from = 0; from < file.size; from += PIECE) {
      await or(room.videoFitWrite(id, await or(piece(file, from, PIECE)), file.name));
      at(COPY * Math.min(1, (from + PIECE) / file.size));
    }
    const bytes = await or(room.videoFit(id, side, file.name));
    return new File([bytes], file.name, { type: file.type || (/\.mov$/i.test(file.name) ? 'video/quicktime' : 'video/mp4') });
  } finally {
    off();
    setLook(key, null);
  }
}

let noteKey = '';
let fitting = []; // 줄이는 중인 것 [key, 이름]
let owed = []; // 보낼 줄에서 아직 올리지 못한 것 [key, 이름]
const save = () => { const names = [...new Map([...owed, ...fitting]).values()]; if (!noteKey) return; try { if (names.length) localStorage.setItem(noteKey, JSON.stringify(names)); else localStorage.removeItem(noteKey); } catch { /* 적지 못하면 알리지 못할 뿐 */ } };
const fits = createFits({ work: shrink, stop: (id) => { window.room.videoFitStop(id).catch(() => {}); }, problem: (e) => e, onNames: (list) => { fitting = list; save(); } });
/** 보낼 줄에 있는, 다 올리지 못한 동영상(outbox.js cutFiles): 줄이기가 끝났어도 올리기 전에 앱이 꺼지면 이름을 알려요 */
export function noteOwed(list) { owed = list; save(); }

// 차례를 기다리는 동안에도 첫 장면이 보이게, 줄이기와 따로 바로 그려요
async function scene(file, key) {
  const [p, s] = await Promise.all([firstFrame(file), movieSeconds(file.size, (from, count) => piece(file, from, count)).catch(() => null)]);
  if (p && fits.part([key]) != null) setLook(key, { p, s });
}
/** 줄이기 → 새 File(이름과 형식은 그대로). 같은 key 로 하는 중이면 그 약속 */
export function fitVideo(file, key) {
  const fresh = fits.part([key]) == null;
  const done = fits.fit(file, key);
  if (fresh) void scene(file, key);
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
  looks.clear();
}
