// 에이전트 대화(내 AI 창) 안의 파일·이미지·긴 출력을 여는 곳: 지난 기록과 지금 쓰는 중인 답이 함께 씁니다(AiChat 의 대화 칸 전체를 감쌈).
// - 여는 곳은 대화 오른쪽의 파일 칸 하나(paneKey, lib/filePane.js·FilePane.jsx). 칸을 둘 수 없는 곳(paneKey 없음)에서는 미리보기 창
// - 파일(답 글의 링크·경로·코드 글자, 도구 칸의 대상, 고친 파일): 줄 번호가 있으면 그 줄을, 이 차례에 고친 파일이면 바뀐 곳을 표시
// - 폴더 밖 파일: 이 작업의 도구가 다룬 파일만(allowed: 진행·기록 조각에서 모은 경로, core/touchedPaths.mjs). 메인이 다시 판정합니다.
// - 도구 결과 이미지(ai/aiStore.mjs 에 보관한 참조)·Markdown 의 data 이미지: 크게 보기(복사·다른 이름으로 저장)
// - 잘린 출력: 전체 보기(메인이 보관한 전체 글)
// 채널 메시지(Message.jsx)에는 이 Provider 가 없습니다: 다른 사람의 글로 내 파일이 열리지 않게.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import FilePreview from './FilePreview.jsx';
import { FileOpener } from './AiParts.jsx';
import { aiImageSource, imageSizeOf, noteImageSize, thumbOf, thumbReady } from '../lib/fileSource.js';
import { dataImageDims } from '../lib/markdown.jsx';
import { entriesTouched, touchedPaths } from '../../core/touchedPaths.mjs';
import { useT } from '../lib/i18n.jsx';
import { openFilePane, shareOpener } from '../lib/filePane.js';
import { closeReviewPane } from '../lib/review.js';
import { closeAgentPane } from '../lib/agentPane.js';

const outputSource = { key: 'ai-output', copy: true, preview: (f) => window.room.aiOutput(f.id).then((text) => ({ kind: 'text', text })) };
const inlineSource = { inline: true };
const EXISTS_MAX = 100; // 있는 파일인지 한 번에 묻는 수. 메인이 이만큼만 봐요(main.mjs pathList)

/** 파일 미리보기의 번호: 줄이 있으면 "경로:12" · "경로:12-20"(메인의 splitLine 이 다시 나눔) */
export const fileId = (abs, line = 0, end = 0) => (line > 0 ? `${abs}:${line}${end > line ? `-${end}` : ''}` : abs);

export function AgentFiles({ files, folder, entries, live, paneKey = null, onToast, children }) {
  const { t } = useT();
  const [viewing, setViewing] = useState(null); // { file, source }
  // 다룬 파일: 기록·진행이 바뀔 때마다 더하기만 합니다(링크 판정이 이 값을 바로 읽게 ref 로 둠, 화면 전체를 다시 그리지 않게).
  const touched = useRef(new Set());
  // 아래 글이 그려지기 전에 채워야 링크 판정이 맞습니다(효과에서 채우면 처음 그릴 때 폴더 밖 파일이 글자로만 보였음).
  useMemo(() => { for (const p of entriesTouched(entries)) touched.current.add(p); }, [entries]);
  useMemo(() => { for (const p of touchedPaths(live?.parts)) touched.current.add(p); }, [live?.parts]);
  // 맨 경로가 있는 파일인지: 같은 틱에 물은 것을 모아 한 번에 묻고, 답은 기억해 둡니다.
  const known = useRef(new Map());
  const asking = useRef(null);
  useEffect(() => { known.current = new Map(); }, [files, folder]);
  const [opener, kept] = useMemo(() => {
    if (!files) return [null, null];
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
    const build = (show) => ({
      folder,
      // part: 누른 고침 조각(그 차례의 바뀐 내용 diff, 어떻게 승인했는지 asked)
      open: (abs, line = 0, end = 0, part = null) => show({ file: { id: fileId(abs, line, end), name: name(abs), path: abs }, source: files, line, diff: part?.kind === 'diff' ? part.diff : '', asked: part?.asked }),
      allowed: (abs) => touched.current.has(abs),
      check,
      known: (abs) => known.current.get(abs),
      localImage: (abs) => thumbOf(pics, { id: abs }).then((src) => { const d = dataImageDims(src); if (d) noteImageSize(pics, { id: abs }, d.w, d.h); return src; }),
      // 받기 전에 크기만(파일 머리에서). 적어 두면 localNow 가 줘요. 모르면 예전처럼 받은 뒤에 정해져요.
      localSize: async (abs) => { if (files.exists && !imageSizeOf(pics, { id: abs })) { const d = await ask(abs, true); if (d?.w) noteImageSize(pics, { id: abs }, d.w, d.h); } },
      localNow: (abs) => ({ src: thumbReady(pics, { id: abs }), dims: imageSizeOf(pics, { id: abs }) }),
      image: (ref, title) => show({ file: { id: ref, name: title || t('agent.files.image'), image: true }, source: aiImageSource }),
      dataImage: (src, title) => show({ file: { id: `data:${src.length}:${src.slice(-24)}`, name: title || t('agent.files.image'), image: true, src }, source: inlineSource }),
      output: (ref, title) => show({ file: { id: ref, name: title || t('agent.files.fullOutput') }, source: outputSource }),
    });
    if (paneKey === null) return [build(setViewing), null];
    // 오른쪽 칸은 누른 것 하나만: 대화에서 열면 보던 보조 에이전트·바뀐 파일 칸을 닫고, 보조 에이전트 칸에서 열면 그 위에 열어 [뒤로]로 돌아가요
    const pane = (keep) => build((req) => { closeReviewPane(paneKey); if (!keep) closeAgentPane(paneKey); openFilePane(paneKey, req); });
    return [pane(false), pane(true)];
  }, [files, folder, paneKey, t]);
  useEffect(() => (kept ? shareOpener(paneKey, kept) : undefined), [paneKey, kept]);
  return (
    <FileOpener.Provider value={opener}>
      {children}
      {viewing && <FilePreview file={viewing.file} source={viewing.source} onClose={() => setViewing(null)} onToast={onToast} />}
    </FileOpener.Provider>
  );
}
