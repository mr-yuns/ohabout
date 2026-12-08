// 에이전트 대화(내 AI 창) 안의 파일·이미지·긴 출력을 여는 곳: 지난 기록과 지금 쓰는 중인 답이 함께 씁니다(AiChat 의 대화 칸 전체를 감쌈).
// - 파일(답 글의 링크·경로·코드 글자, 도구 칸의 대상, 고친 파일): 미리보기 창으로, 줄 번호가 있으면 그 줄을 표시
// - 폴더 밖 파일: 이 작업의 도구가 다룬 파일만(allowed: 진행·기록 조각에서 모은 경로, core/touchedPaths.mjs). 메인이 다시 판정합니다.
// - 도구 결과 이미지(ai/aiStore.mjs 에 보관한 참조)·Markdown 의 data 이미지: 크게 보기(복사·다른 이름으로 저장)
// - 잘린 출력: 전체 보기(메인이 보관한 전체 글)
// 채널 메시지(Message.jsx)에는 이 Provider 가 없습니다: 다른 사람의 글로 내 파일이 열리지 않게.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import FilePreview from './FilePreview.jsx';
import { FileOpener } from './AiParts.jsx';
import { aiImageSource, thumbOf } from '../lib/fileSource.js';
import { entriesTouched, touchedPaths } from '../../core/touchedPaths.mjs';
import { useT } from '../lib/i18n.jsx';

const outputSource = { key: 'ai-output', preview: (f) => window.room.aiOutput(f.id).then((text) => ({ kind: 'text', text })) };
const inlineSource = { inline: true };

/** 파일 미리보기의 번호: 줄이 있으면 "경로:12" · "경로:12-20"(메인의 splitLine 이 다시 나눔) */
export const fileId = (abs, line = 0, end = 0) => (line > 0 ? `${abs}:${line}${end > line ? `-${end}` : ''}` : abs);

export function AgentFiles({ files, folder, entries, live, onToast, children }) {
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
  const opener = useMemo(() => {
    if (!files) return null;
    const check = (abs) => {
      if (known.current.has(abs)) return Promise.resolve(known.current.get(abs));
      if (!files.exists) return Promise.resolve(true);
      if (!asking.current) {
        const batch = { paths: new Map() };
        asking.current = batch;
        setTimeout(() => {
          asking.current = null;
          const list = [...batch.paths.keys()];
          files.exists(list).then((r) => list.forEach((p, i) => { known.current.set(p, !!r?.[i]); batch.paths.get(p).forEach((done) => done(!!r?.[i])); }),
            () => list.forEach((p) => batch.paths.get(p).forEach((done) => done(false))));
        }, 30);
      }
      return new Promise((done) => { const b = asking.current.paths; if (!b.has(abs)) b.set(abs, []); b.get(abs).push(done); });
    };
    const name = (p) => String(p).split('/').filter(Boolean).pop() || String(p);
    return {
      folder,
      open: (abs, line = 0, end = 0) => setViewing({ file: { id: fileId(abs, line, end), name: name(abs) }, source: files }),
      allowed: (abs) => touched.current.has(abs),
      check,
      known: (abs) => known.current.get(abs),
      localImage: (abs) => thumbOf({ key: `${files.key || 'folder'}:img`, thumb: (f) => files.preview(f).then((p) => { if (p?.kind !== 'image') throw new Error(t('agent.files.notImage')); return p.src; }) }, { id: abs }),
      image: (ref, title) => setViewing({ file: { id: ref, name: title || t('agent.files.image'), image: true }, source: aiImageSource }),
      dataImage: (src, title) => setViewing({ file: { id: `data:${src.length}:${src.slice(-24)}`, name: title || t('agent.files.image'), image: true, src }, source: inlineSource }),
      output: (ref, title) => setViewing({ file: { id: ref, name: title || t('agent.files.fullOutput') }, source: outputSource }),
    };
  }, [files, folder, t]);
  return (
    <FileOpener.Provider value={opener}>
      {children}
      {viewing && <FilePreview file={viewing.file} source={viewing.source} onClose={() => setViewing(null)} onToast={onToast} />}
    </FileOpener.Provider>
  );
}
