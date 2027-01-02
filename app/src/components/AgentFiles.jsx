// 에이전트 대화(내 AI 창) 안의 파일·이미지·긴 출력을 여는 곳: 지난 기록과 지금 쓰는 중인 답이 함께 씁니다(AiChat 의 대화 칸 전체를 감쌈).
// - 파일을 여는 곳은 대화 오른쪽의 파일 칸 하나(paneKey, lib/filePane.js·FilePane.jsx). 칸을 둘 수 없는 곳(paneKey 없음)에서는 미리보기 창
// - 파일(답 글의 링크·경로·코드 글자, 도구 칸의 대상, 고친 파일): 줄 번호가 있으면 그 줄을, 이 차례에 고친 파일이면 바뀐 곳을 표시
// - 폴더 밖 파일: 이 작업의 도구가 다룬 파일만(allowed: 진행·기록 조각에서 모은 경로, core/touchedPaths.mjs). 메인이 다시 판정합니다.
// - 도구 결과 이미지(ai/aiStore.mjs 에 보관한 참조)·Markdown 의 data 이미지: 크게 보기(복사·다른 이름으로 저장)
// - 크게 본 그림은 그 대화의 그림들(보낸 사진·도구 결과·답 속 그림, lib/agentPics.js)을 앞뒤로 넘겨 봐요(ChatPictures. 큰 창과 파일 칸의 큰 창이 같이 씀)
// - 잘린 출력: 전체 보기(메인이 보관한 전체 글)
// 채널 메시지(Message.jsx)에는 이 Provider 가 없습니다: 다른 사람의 글로 내 파일이 열리지 않게.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import FilePreview, { PicturePreview } from './FilePreview.jsx';
import { FileOpener, openableFile } from './AiParts.jsx';
import { aiImageSource, imageSizeOf, logFiles, noteImageSize, sessionHistoryFiles, thumbOf, thumbReady } from '../lib/fileSource.js';
import { dataImageDims, localFileRef, safeDataImage } from '../lib/markdown.jsx';
import { chatPics, dataPicId, findPic } from '../lib/agentPics.js';
import { previewKind } from '../../electron/previewKind.mjs';
import { entriesTouched, touchedPaths } from '../../core/touchedPaths.mjs';
import { useT } from '../lib/i18n.jsx';
import { openFilePane, shareOpener, sharePics } from '../lib/filePane.js';
import { closeReviewPane } from '../lib/review.js';
import { closeAgentPane } from '../lib/agentPane.js';

export const outputSource = { key: 'ai-output', copy: true, preview: (f) => window.room.aiOutput(f.id).then((text) => ({ kind: 'text', text })) };
const inlineSource = { inline: true };
const EXISTS_MAX = 100; // 있는 파일인지 한 번에 묻는 수. 메인이 이만큼만 봐요(main.mjs pathList)

/** 파일 미리보기의 번호: 줄이 있으면 "경로:12" · "경로:12-20"(메인의 splitLine 이 다시 나눔) */
export const fileId = (abs, line = 0, end = 0) => (line > 0 ? `${abs}:${line}${end > line ? `-${end}` : ''}` : abs);

const isPicture = (file) => !!file.image || previewKind(file) === 'image';
/**
 * 대화의 그림을 크게 본 채 앞뒤로 넘기는 창. shown: 누른 그림 { file, source, row? }
 * pics: 그 대화의 그림들 { rows(): 보이는 차례의 줄들, make(그림, 줄), whole: 지난 대화를 다 불러왔는지, check(경로): 있는 파일인지 }. 없으면 누른 것 하나만
 */
export function ChatPictures({ pics, shown, onClose, onToast }) {
  const all = useMemo(() => (pics ? chatPics(pics.rows(), pics.make) : []), [pics]);
  const [start] = useState(() => findPic(all, shown.row, shown.file.id) || { key: `${shown.row || ''}|${shown.file.id}`, row: shown.row, f: shown.file, source: shown.source });
  const [gone, setGone] = useState([]); // 글에만 있고 이 Mac 에는 없는 그림
  const paths = [...new Set(all.map((x) => x.f.path).filter(Boolean))];
  useEffect(() => {
    let alive = true;
    void Promise.all(paths.map((p) => pics.check(p))).then((there) => { if (alive) setGone(paths.filter((_, i) => !there[i])); });
    return () => { alive = false; };
  }, [paths.join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => all.filter((x) => !gone.includes(x.f.path)), [all, gone]);
  return <PicturePreview start={start} list={list} whole={!pics || pics.whole} onClose={onClose} onToast={onToast} />;
}

/** rows(): 그림을 찾을 줄들(보이는 차례) · whole: 지난 대화를 다 불러왔는지 · sent: 내가 보낸 파일을 읽는 곳 · home: 홈의 작업인지 */
export function AgentFiles({ files, folder, entries, live, rows, whole = true, sent, home = false, paneKey = null, onToast, children }) {
  const { t } = useT();
  const [viewing, setViewing] = useState(null); // { file, source, row, pics? }
  // 다룬 파일: 기록·진행이 바뀔 때마다 더하기만 합니다(링크 판정이 이 값을 바로 읽게 ref 로 둠, 화면 전체를 다시 그리지 않게).
  const touched = useRef(new Set());
  // 아래 글이 그려지기 전에 채워야 링크 판정이 맞습니다(효과에서 채우면 처음 그릴 때 폴더 밖 파일이 글자로만 보였음).
  useMemo(() => { for (const p of entriesTouched(entries)) touched.current.add(p); }, [entries]);
  useMemo(() => { for (const p of touchedPaths(live?.parts)) touched.current.add(p); }, [live?.parts]);
  // 맨 경로가 있는 파일인지: 같은 틱에 물은 것을 모아 한 번에 묻고, 답은 기억해 둡니다.
  const known = useRef(new Map());
  const asking = useRef(null);
  useEffect(() => { known.current = new Map(); }, [files, folder]);
  const [opener, kept, make] = useMemo(() => {
    if (!files) return [null, null, () => null];
    // pic: 그림으로 그릴 경로. 답이 { w, h } 로 와요(크기를 모르면 true). 자리를 먼저 잡아야 해서 모으느라 기다리지 않아요.
    const ask = (abs, pic = false) => {
      const batch = asking.current ||= { paths: new Map(), pics: new Set(), timer: 0 };
      if (pic) batch.pics.add(abs);
      if (pic || !batch.timer) {
        clearTimeout(batch.timer);
        batch.timer = setTimeout(() => {
          asking.current = null;
          const list = [...batch.paths.keys()];
          for (let at = 0; at < list.length; at += EXISTS_MAX) {
            const part = list.slice(at, at + EXISTS_MAX);
            files.exists(part, part.filter((p) => batch.pics.has(p))).then((r) => part.forEach((p, i) => { known.current.set(p, !!r?.[i]); batch.paths.get(p).forEach((done) => done(r?.[i])); }),
              () => part.forEach((p) => batch.paths.get(p).forEach((done) => done(false))));
          }
        }, pic ? 0 : 30);
      }
      return new Promise((done) => { if (!batch.paths.has(abs)) batch.paths.set(abs, []); batch.paths.get(abs).push(done); });
    };
    const check = (abs) => {
      if (known.current.has(abs)) return Promise.resolve(known.current.get(abs));
      if (!files.exists) return Promise.resolve(true);
      return ask(abs).then(Boolean);
    };
    const name = (p) => String(p).split('/').filter(Boolean).pop() || String(p);
    const pics = { key: `${files.key || 'folder'}:img`, thumb: (f) => files.preview(f).then((p) => { if (p?.kind !== 'image') throw new Error(t('agent.files.notImage')); return p.src; }) };
    const allowed = (abs) => touched.current.has(abs);
    const imported = sessionHistoryFiles(home ? files : null);
    const local = { ...files, ready: (f) => thumbReady(pics, f) }; // 대화에 이미 그린 그림이면 읽는 동안 그것부터
    const make = (p, e) => {
      if (p.kind === 'tool') return { f: { id: p.ref, name: `${t(p.made ? 'ai.parts.madeImage' : 'ai.parts.resultImage')} ${p.n}`, image: true }, source: aiImageSource };
      if (p.kind === 'data') return safeDataImage(p.src) ? { f: { id: dataPicId(p.src), name: p.name || t('agent.files.image'), image: true, src: p.src }, source: inlineSource } : null;
      if (p.kind === 'path') {
        const abs = p.part && !openableFile(p.part, { folder }) ? '' : localFileRef(p.path, folder, allowed)?.abs;
        return abs && isPicture({ name: abs }) ? { f: { id: abs, name: name(abs), path: abs }, source: local } : null;
      }
      if (p.staged) return { f: p.f, source: sent };
      if (e.files[0].imported || e.files[0].codex) return p.f.src ? { f: p.f, source: imported } : null;
      return { f: logFiles({ files: [p.f], batch: e.batch })[0], source: sent };
    };
    // show: 파일과 긴 출력을 여는 곳 · big: 그림을 여는 곳(늘 큰 창, 앞뒤로 넘김)
    const build = (show, big = setViewing) => ({
      folder,
      // part: 누른 고침 조각(그 차례의 바뀐 내용 diff, 어떻게 승인했는지 asked)
      open: (abs, line = 0, end = 0, part = null) => show({ file: { id: fileId(abs, line, end), name: name(abs), path: abs }, source: files, line, diff: part?.kind === 'diff' ? part.diff : '', asked: part?.asked, row: part?.row }),
      allowed,
      check,
      known: (abs) => known.current.get(abs),
      localImage: (abs) => thumbOf(pics, { id: abs }).then((src) => { const d = dataImageDims(src); if (d) noteImageSize(pics, { id: abs }, d.w, d.h); return src; }),
      // 받기 전에 크기만(파일 머리에서). 적어 두면 localNow 가 줘요. 모르면 예전처럼 받은 뒤에 정해져요.
      localSize: async (abs) => { if (files.exists && !imageSizeOf(pics, { id: abs })) { const d = await ask(abs, true); if (d?.w) noteImageSize(pics, { id: abs }, d.w, d.h); } },
      localNow: (abs) => ({ src: thumbReady(pics, { id: abs }), dims: imageSizeOf(pics, { id: abs }) }),
      // row: 그림이 든 줄(같은 그림이 여러 줄에 있을 때 누른 자리에서 넘기게)
      image: (ref, title, row) => big({ file: { id: ref, name: title || t('agent.files.image'), image: true }, source: aiImageSource, row }),
      picture: (abs, row) => big({ file: { id: abs, name: name(abs), path: abs }, source: local, row }), // 답 글 속에 그려진 그림(파일 이름을 누르면 open)
      dataImage: (src, title, row) => big({ file: { id: dataPicId(src), name: title || t('agent.files.image'), image: true, src }, source: inlineSource, row }),
      sent: (file, source, row) => setViewing({ file, source, row }), // 내가 보낸 사진은 늘 창으로
      output: (ref, title) => show({ file: { id: ref, name: title || t('agent.files.fullOutput') }, source: outputSource }),
    });
    if (paneKey === null) return [build(setViewing), null, make];
    // 오른쪽 칸은 누른 것 하나만: 대화에서 열면 보던 보조 에이전트·바뀐 파일 칸을 닫고, 보조 에이전트 칸에서 열면 그 위에 열어 [뒤로]로 돌아가요
    const pane = (keep) => build((req) => { closeReviewPane(paneKey); if (!keep) closeAgentPane(paneKey); openFilePane(paneKey, req); });
    // of(줄들): 보조 에이전트 칸에서 연 그림은 대화가 아니라 그 칸의 그림들끼리 넘겨요(누른 때의 것. 파일 칸이 그 칸을 덮어요)
    const of = (read) => {
      const here = (req) => ({ ...req, pics: { rows: read, make, whole: true, check } });
      return build((req) => { closeReviewPane(paneKey); openFilePane(paneKey, here(req)); }, (req) => setViewing(here(req)));
    };
    return [pane(false), Object.assign(pane(true), { of }), make];
  }, [files, folder, paneKey, sent, home, t]);
  const pics = useMemo(() => (rows ? { rows, make, whole, check: opener?.check } : null), [rows, make, whole, opener]);
  useEffect(() => { sharePics(paneKey, pics); }, [paneKey, pics]);
  useEffect(() => () => sharePics(paneKey, null), [paneKey]);
  useEffect(() => (kept ? shareOpener(paneKey, kept) : undefined), [paneKey, kept]);
  return (
    <FileOpener.Provider value={opener}>
      {children}
      {viewing && (isPicture(viewing.file) ? <ChatPictures pics={viewing.pics || pics} shown={viewing} onClose={() => setViewing(null)} onToast={onToast} />
        : <FilePreview file={viewing.file} source={viewing.source} onClose={() => setViewing(null)} onToast={onToast} />)}
    </FileOpener.Provider>
  );
}
