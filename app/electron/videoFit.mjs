// 큰 동영상을 줄여서 보내기(D-27)의 Mac 부품. iPhone 의 OhaboutVideoFit.swift 와 같은 일을 같은 값(core/sendFit.mjs)으로 해요.
// - 줄이기는 macOS 의 AVAssetExportSession 이 다른 프로세스(osascript 의 자바스크립트)에서 해요: 크기를 고르고 파일 크기 한도를 주면 자르지 않고 화질을 낮춰 맞춰요.
//   macOS 의 avconvert 는 크기 한도를 받지 않아 20MB 에 맞출 수 없어요.
// - 화면이 고른 파일을 조각으로 받아 앱 임시 폴더에 두고 해요. 화면이 준 경로는 열지 않아요. 프로세스는 샌드박스 안이라 이 폴더 밖에 쓰거나 홈 폴더를 읽거나 네트워크를 쓰지 못해요.
// - 찍은 자리·기기·때는 옮기지 않아요. 붙일 때 하는 위치 확인(content.mjs checkPlace)도 줄인 결과에 그대로 거쳐요.
// - 끝나거나 그만두면 만든 폴더째 지워요. 한 번에 하나씩 해요.
// Electron 을 부르지 않습니다. 시험: test/videoFitMac.test.mjs
import { spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { chmod, mkdir, open, readFile, realpath, rm, stat, statfs } from 'node:fs/promises';
import { homedir } from 'node:os';
import { extname, join } from 'node:path';
import { fitTarget, fittable, movieSeconds } from '../core/videoFit.mjs';
import { PDF_SANDBOX, SANDBOX_EXEC } from './preview.mjs';
import { track } from './procs.mjs';

const OSASCRIPT = '/usr/bin/osascript';
const SIDES = [[1080, '1920x1080'], [720, '1280x720'], [540, '960x540']];
const TRIES = 4;
const STUCK_S = 30; // 이만큼 조금도 나아가지 않으면 그만둬요
const IDLE_MS = 60e3; // 조각이 이만큼 오지 않으면(창이 닫힘) 치워요
const SPARE = 50 * 1024 * 1024;
const JOBS = 20;

// 경로와 값은 인자로만 넘깁니다(스크립트 글에 끼워 넣지 않음). 0.2초마다 어디까지 했는지 한 줄씩 적어, 앱이 갑자기 꺼지면 적을 곳이 없어 함께 끝나요.
// 원본에 적힌 것 대신 빈칸 하나를 적어요: 나눔용 거르개만으로는 때와 기기가 남아요.
const SCRIPT = `
ObjC.import('AVFoundation');
function run(argv) {
  var c = function (n) { return $.NSClassFromString(n); };
  var say = function (x) { $.NSFileHandle.fileHandleWithStandardOutput.writeData($(x + '\\n').dataUsingEncoding($.NSUTF8StringEncoding)); };
  var asset = c('AVURLAsset').URLAssetWithURLOptions($.NSURL.fileURLWithPath(argv[0]), $());
  var s = c('AVAssetExportSession').exportSessionWithAssetPresetName(asset, $('AVAssetExportPreset' + argv[2]));
  if (s.isNil()) return JSON.stringify({ status: 0, codes: [] });
  var blank = c('AVMutableMetadataItem').metadataItem;
  blank.identifier = $('common/software');
  blank.value = $(' ');
  blank.dataType = $('com.apple.metadata.datatype.UTF-8');
  s.outputURL = $.NSURL.fileURLWithPath(argv[1]);
  s.outputFileType = $(argv[3]);
  s.metadata = $([blank]);
  s.metadataItemFilter = c('AVMetadataItemFilter').metadataItemFilterForSharing;
  s.shouldOptimizeForNetworkUse = true;
  s.fileLengthLimit = Number(argv[4]);
  s.exportAsynchronouslyWithCompletionHandler(function () {});
  while (Number(s.status) < 3) { delay(0.2); say(Number(s.progress).toFixed(3)); }
  var codes = [];
  for (var e = s.error, n = 0; n < 5 && !e.isNil(); n += 1) { codes.push(ObjC.unwrap(e.domain) + ' ' + Number(e.code)); e = e.userInfo.objectForKey($('NSUnderlyingError')); }
  return JSON.stringify({ status: Number(s.status), codes: codes });
}`;
const FULL = new Set(['AVFoundationErrorDomain -11807', 'NSCocoaErrorDomain 640', 'NSPOSIXErrorDomain 28']);

const problem = (code, cause) => Object.assign(new Error(code, { cause }), { code });
const cancelled = () => problem('cancelled');
const spaceOr = (e) => (['ENOSPC', 'EDQUOT'].includes(e?.code) ? problem('no_space', e) : e);
const roomLeft = async (dir) => { const s = await statfs(dir); return s.bavail * s.bsize; };

/** 한 번 줄여 봐요. hold(child): 그만둘 때 끝낼 프로세스를 넘겨받음 */
function convert({ dir, source, output, side, type, target }, onPart, hold) {
  return new Promise((resolve, reject) => {
    const args = ['-l', 'JavaScript', '-e', SCRIPT, source, output, SIDES[side][1], type, String(target)];
    const boxed = existsSync(SANDBOX_EXEC) ? [SANDBOX_EXEC, ['-p', PDF_SANDBOX, '-D', `WORK=${dir}`, '-D', `HOME=${homedir()}`, OSASCRIPT, ...args]] : [OSASCRIPT, args];
    const child = track(spawn(...boxed, { stdio: ['ignore', 'pipe', 'pipe'] }), 'videoFit');
    hold(child);
    let [rest, last, err, part, quiet] = ['', '', '', 0, 0];
    const watch = setInterval(() => { quiet += 1; if (quiet >= STUCK_S) child.kill('SIGKILL'); }, 1000); // 깨어 있는 초로 세요
    child.stdout.setEncoding('utf8').on('data', (text) => {
      const lines = (rest + text).split('\n');
      rest = lines.pop();
      for (const line of lines) {
        if (line.startsWith('{')) { last = line; continue; }
        const now = Number(line);
        if (now > part) { part = now; quiet = 0; onPart(Math.min(1, now)); }
      }
    });
    child.stderr.setEncoding('utf8').on('data', (text) => { err = (err + text).slice(-500); });
    child.once('error', (e) => { clearInterval(watch); reject(problem('failed', e)); });
    child.once('close', () => {
      clearInterval(watch);
      let out = null;
      try { out = JSON.parse(rest.startsWith('{') ? rest : last); } catch { /* 도중에 끝남 */ }
      if (out?.status === 3) resolve();
      else reject(problem(out?.codes?.some((c) => FULL.has(c)) ? 'no_space' : 'failed', out?.codes?.join(', ') || err || 'ended'));
    });
  });
}

const secondsOf = async (path) => {
  const file = await open(path, 'r');
  try {
    return await movieSeconds((await file.stat()).size, async (from, count) => { const { bytesRead, buffer } = await file.read(Buffer.alloc(count), 0, count, from); return buffer.subarray(0, bytesRead); });
  } finally { await file.close(); }
};

export class VideoFits {
  #jobs = new Map(); // 번호 → { dir, source, size, got, file, child, stopped, idle, writing }
  #queue = Promise.resolve();

  /** root: 앱 전용 임시 폴더. 앱을 켤 때·끌 때·로그인이 끝날 때 부르는 쪽이 통째로도 지워요. free(폴더): 남은 자리 · run: 한 번 줄이기(시험에서 바꿈) */
  constructor({ root, free = roomLeft, run = convert, idleMs = IDLE_MS }) { Object.assign(this, { root, free, run, idleMs }); }

  get count() { return this.#jobs.size; }

  #job(id) { const job = this.#jobs.get(id); if (!job) throw cancelled(); return job; }
  #wait(id, job) { clearTimeout(job.idle); job.idle = setTimeout(() => this.stop(id), this.idleMs); job.idle.unref?.(); }

  /** 줄일 파일을 받을 자리를 만들어요. max: 줄인 결과의 한도, target: 부품에 줄 한도(core/sendFit.mjs fitPlan) */
  async open(id, { name, size, max, target = fitTarget(max) }) {
    if (!fittable(name) || !Number.isSafeInteger(size) || size <= max || this.#jobs.size >= JOBS) throw problem('failed', 'input');
    this.stop(id);
    const job = { size, max, target, got: 0, type: /\.mov$/i.test(name) ? 'com.apple.quicktime-movie' : 'public.mpeg-4' };
    this.#jobs.set(id, job);
    this.#wait(id, job);
    try {
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      await chmod(this.root, 0o700);
      job.dir = join(await realpath(this.root), `fit-${id}`); // 샌드박스는 심볼릭 링크를 따라간 경로로 판단해요
      if (await this.free(this.root) < size + max * 2 + SPARE) throw problem('no_space');
      await mkdir(job.dir, { mode: 0o700 });
      job.source = join(job.dir, `in${extname(name).toLowerCase()}`);
      job.file = await open(job.source, 'wx', 0o600);
      if (job.stopped) throw cancelled();
    } catch (e) { const { stopped } = job; this.stop(id, job); await job.file?.close().catch(() => {}); this.#clear(job); throw stopped ? cancelled() : spaceOr(e); } // 여는 사이에 그만뒀어도 만든 것을 남기지 않아요
  }

  /** 다음 조각. 차례대로 하나씩 와요 */
  async write(id, bytes) {
    const job = this.#job(id);
    if (!job.file || job.got + bytes.length > job.size) { this.stop(id); throw problem('failed', 'size'); }
    this.#wait(id, job);
    job.got += bytes.length;
    try { await job.file.write(bytes); } catch (e) { const stopped = job.stopped; this.stop(id); throw stopped ? cancelled() : spaceOr(e); }
    if (job.stopped) throw cancelled();
  }

  /** 받은 파일의 자리(첫 장면을 만들 때). 다 받기 전이거나 그만뒀으면 '' */
  source(id) { const job = this.#jobs.get(id); return job && job.got === job.size ? job.source : ''; }

  /** 줄여요. side: 처음 해 볼 크기(core/videoFit.mjs fitSide) → 줄인 내용. 못 하면 code 가 too_large·no_space·cancelled·failed 인 오류 */
  async fit(id, side, onPart = () => {}) {
    const job = this.#job(id);
    clearTimeout(job.idle);
    const mine = this.#queue.then(async () => {
      if (job.stopped) throw cancelled();
      const { file } = job;
      job.file = null;
      await file?.close();
      if (job.got !== job.size) throw problem('failed', 'size');
      return await this.#shrink(job, side, onPart);
    });
    this.#queue = mine.then(() => {}, () => {});
    try { return await mine; } catch (e) { throw job.stopped ? cancelled() : spaceOr(e); } finally { this.stop(id, job); }
  }

  async #shrink(job, side, onPart) {
    const was = await secondsOf(job.source);
    const output = join(job.dir, `out${extname(job.source)}`);
    let step = Math.max(0, SIDES.findIndex(([s]) => s <= side));
    let { target } = job;
    let shown = 0;
    for (let n = 1; ; n += 1) {
      const from = shown;
      await rm(output, { force: true });
      if (await this.free(job.dir) < job.max * 2 + SPARE) throw problem('no_space');
      if (job.stopped) throw cancelled();
      await this.run({ dir: job.dir, source: job.source, output, side: step, type: job.type, target }, (part) => { shown = Math.max(shown, from + (1 - from) * 0.9 * part); if (!job.stopped) onPart(shown); }, (child) => { job.child = child; });
      job.child = null;
      if (job.stopped) throw cancelled();
      const { size } = await stat(output);
      const now = await secondsOf(output);
      if (!size || !(Math.abs(was - now) < Math.max(1, was * 0.02))) throw problem('failed', 'length'); // 잘린 동영상은 보내지 않아요
      if (size <= job.max) { onPart(1); return await readFile(output); }
      if (n >= TRIES) throw problem('too_large');
      step = Math.min(step + 1, SIDES.length - 1);
      target = Math.floor(target * (job.max / size) * 0.95);
    }
  }

  /** 그만두고 쓴 것을 지워요. 이미 끝났으면 아무 일도 없어요 */
  stop(id, only = null) {
    const job = this.#jobs.get(id);
    if (!job || (only && job !== only)) return;
    this.#jobs.delete(id);
    clearTimeout(job.idle);
    job.stopped = true;
    try { job.child?.kill('SIGKILL'); } catch { /* 이미 끝남 */ }
    void job.file?.close().catch(() => {});
    this.#clear(job);
  }
  #clear(job) { if (job.dir) try { rmSync(job.dir, { recursive: true, force: true }); } catch { /* 앱을 켤 때 임시 폴더째 지워요 */ } }
  /** 로그인이 끝나거나 앱을 끔 */
  stopAll() { for (const id of [...this.#jobs.keys()]) this.stop(id); }
}
