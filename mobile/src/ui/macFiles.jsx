// 에이전트 대화에서 Mac 의 파일을 폰에서 열기(Mac 의 AgentFiles·LocalFiles 에 해당, docs/remote-ai.md "파일 열기").
//  · MacFiles: 답 글·도구 출력 속 파일 경로와 코드 글자를 눌러 여는 곳(@app/lib/markdown.jsx LocalFiles). info.files 인 Mac 에서만 줘요(옛 Mac 은 지금처럼 글자만)
//    폰은 Mac 의 폴더 경로를 모르니 상대 경로는 가짜 뿌리(PHONE_ROOT) 아래로 두고, 절대 경로는 Mac 이 그 대화의 폴더 안이라고 한 것만 링크로 그려요(file.exists, 모아 물음)
//    줄 번호가 붙은 경로(a.js:12·#L3-L9)는 그 줄을 표시해 열고, 답 글의 그림(![](경로))은 그 자리에 그려 누르면 크게 봐요(Mac 과 같게)
//  · useFileView: 받는 동안 진행 고리, 다 받으면 폰의 보기 화면(FileViewer: 사진은 크게, PDF·글은 그 안에서, 그 밖은 다른 앱으로)
//  · MacFileOpen(useMacFileOpen): 변경 사항 시트 같은 곳이 폴더 안 자리 { path, root } 로 쓰는 것 { open(자리, 이름, 줄?, 끝 줄?, 고친 내용?), fetch(자리) → { blob, name }, show(받은 것) }
//    고친 내용(diff 글)을 주면 보기 화면이 Mac 파일 칸처럼 [바뀐 곳|전체]를 보여요
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { LocalFiles, safeDataImage } from '@app/lib/markdown.jsx';
import FileViewer, { viewKind } from './FileViewer.jsx';
import { errorText, haptic } from './parts.jsx';

/** 상대 경로를 두는 가짜 뿌리(폰은 Mac 의 폴더 경로를 모름). 이 아래의 경로는 Mac 에 폴더 안 자리로 물어요 */
export const PHONE_ROOT = '/~';
const ASK_MAX = 100; // 한 번에 묻는 경로 수(Mac 의 FILE_EXISTS_MAX)
const PICS_MAX = 40; // 답 글 속 그림(![](경로))을 받아 둔 수. 넘으면 오래된 것부터 버려요(다시 보이면 또 받음)
const baseName = (p) => String(p).split('/').filter(Boolean).pop() || String(p);
/** 링크가 가리키는 자리(localFileRef 의 abs) → Mac 에 물을 자리 { path, root } */
export const atOf = (abs) => (abs.startsWith(`${PHONE_ROOT}/`) ? { path: abs.slice(PHONE_ROOT.length + 1) } : { path: abs });
/** 받은 그림 → data URL(Markdown 의 그림 칸이 그 머리에서 크기를 읽어 자리를 잡아요) */
async function dataUrlOf(blob) {
  const b = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return `data:${blob.type};base64,${btoa(s)}`;
}

/**
 * 받아서 보는 화면 하나. open(받기(progress, signal) → Promise<{ blob, name }>, 이름, 크기?, 줄?): 누르면 바로 보기 화면을 띄우고 받는 동안 고리를 돌려요.
 * 줄 { line, end } 을 주면 글 파일에서 그 줄을 표시하고 가운데로(답 글의 a.js:12·#L3-L9). diff(고친 내용 글)를 주면 글 파일에 [바뀐 곳|전체].
 * 못 받으면 화면을 닫고 까닭을 알림 줄로. 옛 Mac(bad_op)이면 말없이 닫아요(그 Mac 에서는 열리지 않던 것).
 */
export function useFileView(toast) {
  const [view, setView] = useState(null);
  const alive = useRef(true);
  const stop = useRef(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; stop.current?.abort(); }; }, []);
  const close = useCallback(() => { stop.current?.abort(); stop.current = null; setView(null); }, []);
  const open = useCallback(async (fetch, name, size = null, at = null) => {
    haptic('tap');
    stop.current?.abort();
    const ctrl = new AbortController();
    stop.current = ctrl;
    setView({ name, loading: true, part: 0, ...(size ? { size } : {}) });
    try {
      const got = await fetch((n, all) => { if (alive.current && stop.current === ctrl) setView((v) => (v?.loading ? { ...v, part: all ? n / all : 1 } : v)); }, ctrl.signal);
      if (!alive.current || stop.current !== ctrl) return;
      stop.current = null;
      const shown = got.name || name;
      const text = viewKind(got.blob.type, shown) === 'text' ? new Uint8Array(await got.blob.arrayBuffer()) : null; // 글은 바이트로 그려요(FileViewer)
      if (!alive.current) return;
      setView({ name: shown, blob: got.blob, mime: got.blob.type, size: got.blob.size, ...(text ? { bytes: text } : {}), ...(text && at?.line > 0 ? { line: at.line, end: at.end || at.line } : {}), ...(text && typeof at?.diff === 'string' && at.diff ? { diff: at.diff } : {}) });
    } catch (e) {
      if (!alive.current || stop.current !== ctrl) return;
      stop.current = null;
      setView(null);
      if (e?.code !== 'aborted' && e?.code !== 'bad_op') toast?.(errorText(e), 'bad');
    }
  }, [toast]);
  return { open, close, shown: view ? <FileViewer file={view} onClose={close} /> : null };
}

export const MacFileOpen = createContext(null);
/** 폴더 안 자리 { path, root } 로 열고 받는 것(MacFiles 안의 파일을 여는 Mac 에서만, 없으면 null) */
export const useMacFileOpen = () => useContext(MacFileOpen);

/** 대화 전체를 감싸요. remote: 그 작업의 Mac 다리 · scope: { kind:'solo', key } | { kind:'room', roomId } · on: 파일을 여는 Mac(info.files)인지(아니면 아무것도 주지 않음, 켜지고 꺼져도 안의 화면은 그대로)
 * links: 글 속 파일 경로를 링크로 그리는지. 채널 화면은 Mac 처럼 글 속 경로는 글자로 두고 봇 답의 참고 자료 칩만 열어요(false) */
export function MacFiles({ remote, scope, toast, on = true, links = true, children }) {
  const view = useFileView(toast);
  const known = useRef(new Map()); // 자리 → 열 수 있는지
  const asking = useRef(null);
  const pics = useRef(new Map()); // 답 글 속 그림: 자리 → 약속({ src, blob, name })
  const [got, setGot] = useState(0); // 절대 경로가 폴더 안이라는 답이 오면 링크를 다시 그려요
  const key = scope?.kind === 'room' ? `room:${scope.roomId}` : `solo:${scope?.key}`;
  useEffect(() => { known.current = new Map(); pics.current = new Map(); }, [remote, key]);
  const value = useMemo(() => {
    if (!on || !remote?.ai?.file) return null;
    const fetch = (at, progress, signal) => remote.ai.file(scope, at, progress, signal);
    const read = (at, name, line = 0, end = 0, diff = '') => view.open((progress, signal) => fetch(at, progress, signal), name || baseName(at.path), null, { line, end, diff });
    const ask = (abs) => {
      const batch = asking.current ||= { wait: new Map(), timer: setTimeout(() => {
        asking.current = null;
        const list = [...batch.wait.keys()];
        for (let i = 0; i < list.length; i += ASK_MAX) {
          const part = list.slice(i, i + ASK_MAX);
          remote.ai.fileThere(scope, part.map(atOf)).then((there) => {
            let more = false;
            part.forEach((p, j) => { const ok = there[j] === true; known.current.set(p, ok); if (ok && !p.startsWith(`${PHONE_ROOT}/`)) more = true; batch.wait.get(p).forEach((done) => done(ok)); });
            if (more) setGot((n) => n + 1);
          }, () => part.forEach((p) => { known.current.set(p, false); batch.wait.get(p).forEach((done) => done(false)); }));
        }
      }, 30) };
      return new Promise((done) => { if (!batch.wait.has(abs)) batch.wait.set(abs, []); batch.wait.get(abs).push(done); });
    };
    const check = (abs) => (known.current.has(abs) ? Promise.resolve(known.current.get(abs)) : ask(abs));
    // 답 글의 ![](경로): Mac 처럼 그 자리에 그리고 누르면 크게. 그림(PNG·JPEG·GIF·WebP)이 아니면 Markdown 이 글자로 둬요
    const pic = (abs) => {
      let got = pics.current.get(abs);
      if (!got) {
        got = fetch(atOf(abs)).then(async ({ blob, name }) => {
          const src = await dataUrlOf(blob);
          if (!safeDataImage(src)) throw new Error('not an image');
          got.done = { src, blob, name: name || baseName(abs) };
          return got.done;
        });
        got.catch(() => { if (pics.current.get(abs) === got) pics.current.delete(abs); });
        pics.current.set(abs, got);
        for (const k of pics.current.keys()) { if (pics.current.size <= PICS_MAX) break; pics.current.delete(k); }
      }
      return got;
    };
    return {
      folder: PHONE_ROOT,
      open: (abs, line = 0, end = 0) => read(atOf(abs), baseName(abs), line, end), // 줄 번호가 붙은 경로(a.js:12)는 그 줄로
      // 폴더 밖으로 보이는 절대 경로: Mac 이 그 대화의 폴더 안이라고 한 것만(처음 보면 물어 두고, 답이 오면 다시 그림)
      allowed: (abs) => { if (!known.current.has(abs)) { void check(abs); return false; } return known.current.get(abs); },
      check,
      known: (abs) => known.current.get(abs),
      localImage: (abs) => pic(abs).then((p) => p.src),
      localNow: (abs) => { const p = pics.current.get(abs)?.done; return p ? { src: p.src, dims: null } : null; },
      picture: (abs) => { const p = pics.current.get(abs)?.done; if (p) view.open(async () => p, p.name); else read(atOf(abs), baseName(abs)); },
      at: { open: read, fetch, show: (got) => view.open(async () => got, got.name) },
    };
  }, [on, remote, key, got, view.open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <LocalFiles.Provider value={links ? value : null}>
      <MacFileOpen.Provider value={value?.at || null}>
        {children}
        {view.shown}
      </MacFileOpen.Provider>
    </LocalFiles.Provider>
  );
}
