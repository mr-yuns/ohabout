// 폰 에이전트 입력칸(작업·작업 공간·새 작업·서비스 봇)의 "/" 목록: 입력칸 바로 위 카드에 그 자리의 에이전트가 쓸 수 있는 명령·스킬·MCP.
// 목록은 Mac 이 줘요(원격 ai.commands, docs/remote-ai.md). 첫 "/"에서 한 번 읽어 그 자리에서 다시 쓰고, 읽는 동안에도 글은 그대로 써져요.
// "@글자"는 같은 카드에 그 자리의 파일·폴더를 찾아 보여요(원격 ai.mentions). 서비스 봇에는 없어요(Mac 과 같음).
// Mac 이 꺼져 있거나 이 요청을 모르는 옛 Mac 이면 목록 없이 예전처럼 글로 보내요(Mac 이 "/이름"을 알아들음).
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { insertMention, mentionAt } from '../../../app/electron/mentionText.mjs';
import { agentSlashAt } from '@app/lib/agentSlash.js';
import { fileMatches } from '@app/lib/composerLists.js';
import { aiLabelOf } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { composerTokens } from '@app/lib/composerToken.js';
import { plainMarks } from '@app/lib/slashMark.js';
import { learnSlash, useSlashWanted } from '@app/lib/slashKnown.js';
import ComposerToken, { useMarks } from '@app/components/ComposerToken.jsx';
import { useMacs } from './AiParts.jsx';
import { fades } from './leave.jsx';
import { Spinner, haptic } from './parts.jsx';
import { SlashMark, slashGroup, slashLogoKeys } from '@app/components/SlashMark.jsx';
import { slashTitle } from '@app/lib/slashPick.js';
import { toolStore, useLogos } from '@app/lib/tools.js';
import { fileRow, slashPick, slashRows } from './slashList.js';
import './slash.css';

const SLOW_MS = 400; // 이보다 오래 걸릴 때만 기다리는 표시
const AGAIN_MS = 5000; // 읽지 못했으면 이만큼 지난 뒤의 새 "/"에서 다시 물어요
const NO_REMOTE = { macs: [], on() {}, off() {} }; // 목록을 물을 자리가 없는 입력칸
const TYPE_MS = 120; // @파일: 이어 치는 동안에는 묻지 않고, 멈춘 글자로만 찾아요
const FIXED = new Set(['claude', 'codex']); // 나머지(ACP)는 일하는 중에도 목록을 새로 알려 줘서 새 "/"마다 뒤에서 다시 읽어요

/**
 * 그 자리의 목록. word: 지금 치는 "/"의 자리(없으면 -1) · named: 남아 있던 글에 "/이름"이 있음(색을 입히려고 읽음). 둘 다 아니면 읽지 않아요 → { items: 목록·null(없음·못 읽음), slow: 처음 읽는 중이 길어짐 }
 */
function useCommands({ remote, place, ai, word, named }) {
  const { mac, live, off, gen } = useMacs(remote || NO_REMOTE);
  const sid = !off && mac?.sid ? mac.sid : '';
  const on = `${sid}|${gen}`;
  const key = sid && place && typeof remote?.ai?.commands === 'function' ? `${on}|${ai}|${JSON.stringify(place)}` : '';
  const [got, setGot] = useState(null); // { key, items }
  const [slow, setSlow] = useState('');
  const reads = useRef(null); // 지금·마지막 읽기 { key, busy, failedAt }
  const old = useRef(''); // 이 요청을 모르는 Mac
  const mine = got?.key === key ? got.items : null;
  useEffect(() => {
    if (!key || !live || (word < 0 && !named) || old.current === on) return; // 잠깐 끊긴 사이에는 받아 둔 목록만
    const last = reads.current?.key === key ? reads.current : null;
    if (last?.busy || (mine && FIXED.has(ai)) || (last?.failedAt && Date.now() - last.failedAt < AGAIN_MS)) return;
    const read = { key, busy: true, failedAt: 0 };
    reads.current = read;
    const timer = setTimeout(() => setSlow(key), SLOW_MS);
    remote.ai.commands(place).then((items) => {
      if (!items) read.failedAt = Date.now();
      learnSlash(ai, items);
      if (reads.current === read) setGot((now) => (items ? { key, items } : now));
    }, (e) => {
      read.failedAt = Date.now();
      if (e?.code === 'bad_op') old.current = on;
    }).finally(() => {
      clearTimeout(timer);
      read.busy = false;
      if (reads.current === read) setSlow('');
    });
  }, [key, word, named]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { reads.current = null; }, []);
  return { items: mine, slow: !!key && slow === key && !mine };
}

/** @파일·@폴더 찾기: 치는 글자마다 그 자리의 Mac 에 물어요(Mac 입력칸과 같은 목록). 새 답이 올 때까지는 받아 둔 것 가운데 맞는 것만 → 줄들 */
function useFiles({ remote, place, at }) {
  const { mac, live, off, gen } = useMacs(remote || NO_REMOTE);
  const on = !off && mac?.sid ? `${mac.sid}|${gen}` : '';
  const key = on && place && !place.botId && typeof remote?.ai?.mentions === 'function' ? `${on}|${JSON.stringify(place)}` : '';
  const [found, setFound] = useState(null); // { key, query, items }
  const old = useRef(''); // 이 요청을 모르는 Mac
  const query = at ? at.query : null;
  useEffect(() => {
    if (!key || !live || query === null || old.current === on) return undefined;
    let gone = false;
    const timer = setTimeout(() => {
      remote.ai.mentions(place, query).then((items) => { if (!gone) setFound({ key, query, items }); }, (e) => { if (e?.code === 'bad_op') old.current = on; });
    }, query ? TYPE_MS : 0);
    return () => { gone = true; clearTimeout(timer); };
  }, [key, live, query]); // eslint-disable-line react-hooks/exhaustive-deps
  return query !== null && found?.key === key ? fileMatches(found, query).items : [];
}

/**
 * 입력칸에 "/" 목록과 @파일 목록을 달아요 → { list: 카드(없으면 null), layer·className: 글 칸을 감싸는 칸에 줄 것(고른 이름을 그림과 색으로), field: 글 칸에 줄 것, change(el): 글이 바뀔 때마다 부름 }.
 * place: 목록을 물을 자리(ai.commands 의 인자, 없으면 목록 없음) · acts: 폰에서 되는 앱 명령 { act: 할 일 } · ops: 말로 보내는 앱 명령 · onSend: 바로 보내기(없으면 채우기만)
 */
export function useSlash({ remote, place = null, ai = '', text, setText, input, acts, ops, onSend = null }) {
  const [caret, setCaret] = useState(-1); // 글 칸에 초점이 없으면 -1
  const [shut, setShut] = useState(-1); // Esc 로 닫은 "/"의 자리
  const at = place && caret >= 0 ? agentSlashAt(text, Math.min(caret, text.length)) : null;
  const word = at ? at.start : -1;
  useEffect(() => { if (word < 0) setShut(-1); }, [word]);
  const said = useSlashWanted(ai); // 보낸 말풍선에 아직 모르는 이름이 있음
  const named = said || /(?:^|\s)\/[\p{L}\p{N}]/u.test(text);
  const { items, slow } = useCommands({ remote, place, ai, word, named });
  const tokens = useMemo(() => composerTokens(text, items), [text, items]);
  const marks = useMarks({ text, tokens, input, setText });
  const rows = at && shut !== word ? slashRows(items, at, { acts, ops }) : [];
  const waiting = !!at && shut !== word && slow;
  const fileAt = place && caret >= 0 && !at ? mentionAt(text, Math.min(caret, text.length)) : null;
  const fileStart = fileAt ? fileAt.start : -1;
  const [fileShut, setFileShut] = useState(-1); // 고르거나 닫은 "@"의 자리
  useEffect(() => { if (fileStart < 0) setFileShut(-1); }, [fileStart]);
  const files = useFiles({ remote, place, at: fileAt && fileShut !== fileStart ? fileAt : null });
  const open = rows.length > 0 || waiting || files.length > 0;
  const moved = (el) => setCaret(el.selectionStart === el.selectionEnd ? el.selectionStart : -1);
  const pick = (item) => {
    haptic('select');
    const next = slashPick(text, at, item, { sends: !!onSend, items });
    setText(next.text);
    setCaret(next.caret);
    if (next.act) { acts[next.act](); return; }
    if (next.send) onSend(next.send);
    requestAnimationFrame(() => { const el = input.current; if (!el) return; el.focus(); el.setSelectionRange(next.caret, next.caret); });
  };
  const pickFile = (item) => {
    haptic('select');
    const next = insertMention(text, fileAt, Math.min(caret, text.length), item.path);
    setText(next.value);
    setCaret(next.caret);
    requestAnimationFrame(() => { const el = input.current; if (!el) return; el.focus(); el.setSelectionRange(next.caret, next.caret); });
  };
  const field = {
    value: marks.value,
    ...marks.props,
    onSelect: (e) => moved(e.currentTarget),
    onFocusCapture: (e) => moved(e.currentTarget), // 사진 붙여넣기(useImagePaste.js)의 onFocus·onBlur 와 함께 쓰게
    onBlurCapture: () => setCaret(-1),
    // 목록만 닫고 뒤의 시트·화면은 그대로
    onKeyDown: (e) => { if (marks.erase(e)) return; if (e.key === 'Escape' && open && !e.nativeEvent?.isComposing) { e.preventDefault(); e.stopPropagation(); if (files.length) setFileShut(fileStart); else setShut(word); } },
  };
  return { list: !open ? null : files.length ? <SlashPicks files={files} query={fileAt.query} onPick={pickFile} /> : <SlashPicks rows={rows} query={at.query} name={aiLabelOf(ai) || ai} onPick={pick} />, layer: <ComposerToken tokens={tokens} text={marks.value} input={input} />, className: `token-field${tokens.length ? ' has-token' : ''}`, field, change: (el) => { setText(plainMarks(el.value)); moved(el); } };
}

function SlashPicks({ rows = [], files = null, query, name, onPick }) {
  const { t } = useT();
  const logos = useLogos(toolStore(), slashLogoKeys(rows));
  const box = useRef(null);
  const set = useCallback((el) => { box.current = el; const gone = fades(el); return () => { box.current = null; gone(); }; }, []);
  // 머리줄(시트면 제목 줄) 아래까지만: 큰 글자·작은 화면에서 목록이 화면을 덮지 않게
  useLayoutEffect(() => {
    const fit = () => {
      const el = box.current, seat = el?.offsetParent;
      if (!seat) return;
      const head = el.closest('.sheet')?.querySelector('.sheet-heading') || el.closest('.screen')?.querySelector('.bar');
      const top = head?.getBoundingClientRect().bottom || 0, end = seat.getBoundingClientRect().top - 14;
      el.style.setProperty('--slash-room', `${Math.max(0, Math.floor(end - top))}px`);
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  });
  useLayoutEffect(() => { if (box.current) box.current.scrollTop = 0; }, [query]);
  return (
    <ul ref={set} className={`mention-picks slash-picks${files ? '' : ' tools-ui'}`} role="listbox" aria-label={t(files ? 'ai.chat.files' : 'ai.chat.commands')} aria-busy={(!files && !rows.length) || undefined}>
      {files ? files.map((i) => {
        const { name: file, at: where } = fileRow(i);
        return (
          <li key={i.path} role="none">
            <button type="button" role="option" aria-selected="false" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(i)}>
              <span className="pick-name">{file}</span>
              {where ? <small>{where}</small> : null}
            </button>
          </li>
        );
      }) : rows.length ? rows.map((i, n) => (
        <React.Fragment key={`${i.group}:${i.kind}:${i.name}`}>
          {n === 0 || rows[n - 1].group !== i.group ? <li role="presentation" className="slash-group">{slashGroup(i.group, t)}</li> : null}
          <li role="none">
            <button type="button" role="option" aria-selected="false" className="slash-row" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(i)}>
              <SlashMark item={i} logos={logos} size={34} />
              <span className="slash-tx"><span className="pick-name">{slashTitle(i)}</span>{i.desc ? <small>{i.desc}</small> : null}</span>
              {i.group !== 'tool' && i.tool?.title ? <small className="slash-from">{i.tool.title}</small> : null}
            </button>
          </li>
        </React.Fragment>
      )) : <li role="none" className="slash-wait"><Spinner small /><span className="sr-only">{t('ai.chat.commandsChecking', { name })}</span></li>}
    </ul>
  );
}
