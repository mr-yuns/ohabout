// 실행 파일이 기대는 동적 라이브러리 찾기(격리 프로파일이 그 파일만 읽기 전용으로 열게, ai/isolation.mjs).
// Homebrew node 처럼 /opt/homebrew 의 라이브러리에 기대는 실행 파일은 그 라이브러리를 읽지 못하면 dyld 가 SIGABRT 로 끝나요.
// Mach-O 의 load command 를 직접 읽어요(otool 같은 개발 도구가 없는 Mac 에서도 되게, 밖의 명령을 부르지 않음).
//   - LC_LOAD_DYLIB·LC_LOAD_WEAK_DYLIB·LC_REEXPORT_DYLIB·LC_LAZY_LOAD_DYLIB·LC_LOAD_UPWARD_DYLIB: 기대는 라이브러리
//   - LC_RPATH: @rpath 를 찾을 곳. @executable_path·@loader_path 를 풀어요. 실행 파일부터 이어지는 rpath 를 모두 봐요(dyld 와 같음).
//   - fat(유니버설) 파일은 모든 조각을 봐요.
// /usr/lib·/System 의 라이브러리는 dyld 공유 캐시에 있어 따로 열 필요가 없어요(프로파일의 시스템 읽기가 다룸).
// 링크(예: /opt/homebrew/opt/libuv → ../Cellar/libuv/…)는 적힌 경로와 실제 경로를 모두 돌려줘요.
import { closeSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize } from 'node:path';

const LC_REQ_DYLD = 0x80000000;
// JS 의 | 는 부호 있는 32비트라 >>> 0 으로 부호 없는 값으로 맞춰요(readUInt32LE 와 견주게).
const DYLIB_CMDS = new Set([0xc, (0x18 | LC_REQ_DYLD) >>> 0, (0x1f | LC_REQ_DYLD) >>> 0, 0x20, (0x23 | LC_REQ_DYLD) >>> 0]);
const LC_RPATH = (0x1c | LC_REQ_DYLD) >>> 0;
const MAX_FILES = 400;
const SYSTEM = /^\/(usr\/lib|System)\//;

function readAt(fd, pos, len) {
  const buf = Buffer.alloc(len);
  const n = readSync(fd, buf, 0, len, pos);
  return buf.subarray(0, n);
}
const cstr = (buf, at) => { const end = buf.indexOf(0, at); return buf.toString('utf8', at, end < 0 ? buf.length : end); };

/** Mach-O 한 조각(offset 에서 시작)의 { dylibs, rpaths }. Mach-O 가 아니면 null */
function parseSlice(fd, offset) {
  const head = readAt(fd, offset, 32);
  if (head.length < 28) return null;
  const magic = head.readUInt32LE(0);
  const is64 = magic === 0xfeedfacf;
  if (!is64 && magic !== 0xfeedface) return null;
  const ncmds = head.readUInt32LE(16);
  const sizeofcmds = head.readUInt32LE(20);
  if (ncmds > 10000 || sizeofcmds > 16 * 1024 * 1024) return null;
  const cmds = readAt(fd, offset + (is64 ? 32 : 28), sizeofcmds);
  const out = { dylibs: [], rpaths: [] };
  let at = 0;
  for (let i = 0; i < ncmds && at + 8 <= cmds.length; i++) {
    const cmd = cmds.readUInt32LE(at);
    const size = cmds.readUInt32LE(at + 4);
    if (size < 8 || at + size > cmds.length) break;
    if (DYLIB_CMDS.has(cmd) || cmd === LC_RPATH) {
      const nameOff = cmds.readUInt32LE(at + 8);
      if (nameOff < size) {
        const name = cstr(cmds.subarray(at, at + size), nameOff);
        if (cmd === LC_RPATH) out.rpaths.push(name); else out.dylibs.push(name);
      }
    }
    at += size;
  }
  return out;
}

/** 파일 하나의 { dylibs, rpaths } (fat 이면 모든 조각을 합침). Mach-O 가 아니면 null. 읽지 못하면 던져요. */
export function machoLoads(file) {
  const fd = openSync(file, 'r');
  try {
    if (!fstatSync(fd).isFile()) return null;
    const head = readAt(fd, 0, 8);
    if (head.length < 8) return null;
    const be = head.readUInt32BE(0);
    if (be === 0xcafebabe || be === 0xcafebabf) {
      const n = head.readUInt32BE(4);
      if (n > 64) return null;
      const wide = be === 0xcafebabf;
      const table = readAt(fd, 8, n * (wide ? 32 : 20));
      const all = { dylibs: [], rpaths: [] };
      for (let i = 0; i < n; i++) {
        const off = wide ? Number(table.readBigUInt64BE(i * 32 + 8)) : table.readUInt32BE(i * 20 + 8);
        const s = parseSlice(fd, off);
        if (s) { all.dylibs.push(...s.dylibs); all.rpaths.push(...s.rpaths); }
      }
      return { dylibs: [...new Set(all.dylibs)], rpaths: [...new Set(all.rpaths)] };
    }
    return parseSlice(fd, 0);
  } finally { closeSync(fd); }
}

const realOr = (p) => { try { return realpathSync(p); } catch { return null; } };

/**
 * 실행 파일들이 (재귀로) 기대는 라이브러리의 경로 목록. → { files: [적힌 경로와 실제 경로], missing: [찾지 못한 이름] }
 * 순수에 가까운 함수(파일만 읽음, 밖의 명령 없음). loads 는 시험에서 바꿔 끼워요.
 */
export function dylibClosure(executables, { loads = machoLoads } = {}) {
  const files = new Set();
  const missing = new Set();
  const seen = new Set();
  // [파일(실제 경로), 실행 파일 폴더, 이어받은 rpath 목록(이미 푼 것)]
  const queue = [];
  for (const exe of executables) {
    const real = realOr(exe);
    if (real) queue.push([real, dirname(real), []]);
  }
  while (queue.length && seen.size < MAX_FILES) {
    const [file, exeDir, inherited] = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    let info;
    try { info = loads(file); } catch { missing.add(file); continue; }
    if (!info) continue;
    const loaderDir = dirname(file);
    const expand = (p) => p.replace(/^@loader_path(?=\/|$)/, loaderDir).replace(/^@executable_path(?=\/|$)/, exeDir);
    const rpaths = [...info.rpaths.map(expand), ...inherited];
    for (const name of info.dylibs) {
      let candidates;
      if (name.startsWith('@rpath/')) candidates = rpaths.map((r) => join(r, name.slice('@rpath/'.length)));
      else if (name.startsWith('@loader_path') || name.startsWith('@executable_path')) candidates = [expand(name)];
      else if (isAbsolute(name)) candidates = [name];
      else candidates = [];
      if (candidates.some((c) => SYSTEM.test(normalize(c)))) continue;
      // dyld 는 '…/lib/../lib/x.dylib' 처럼 풀지 않은 경로로 열어요. 샌드박스가 그 글자 그대로 견주므로 적힌 꼴·정리한 꼴·실제 경로를 모두 넣어요.
      const hit = candidates.find((c) => realOr(c));
      if (!hit) { if (!candidates.every((c) => SYSTEM.test(c))) missing.add(name); continue; }
      const real = realOr(hit);
      files.add(hit);
      files.add(normalize(hit));
      files.add(real);
      queue.push([real, exeDir, rpaths]);
    }
  }
  return { files: [...files], missing: [...missing] };
}
