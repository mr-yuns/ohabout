// 사다리 게임(#12): 입력칸의 "사다리 게임" 단추로 여는 만들기 창(LadderDialog)과, 방 본문에 보이는 사다리 카드(LadderCard).
// 사다리(참가자·결과·가로줄)는 만들 때 이 Mac 에서 정해 글과 함께 잠가 올립니다(core/ladder.mjs, core/content.mjs).
// 사다리를 타는 것은 각자의 화면에서만 합니다(누가 어떤 이름을 눌렀는지는 서버로 가지 않음). 같은 사다리라 누구에게나 결과는 같습니다.
import React, { useState } from 'react';
import { BusyButton, Field, Icon, IconButton, Modal } from '../ui.jsx';
import { LADDER_LABEL_MAX, LADDER_MAX, LADDER_MIN, LADDER_TITLE_MAX, ladderProblem, makeRungs, shuffled, tracePath } from '../../core/ladder.mjs';
import { newCid } from '../lib/outbox.js';
import { ladderDefaults, secureRandom } from '../lib/ladder.js';
import { roomKind } from '../../core/roomTerms.mjs';
import { useT } from '../lib/i18n.jsx';

// post·clientId·onPosted: AI 제안 미리보기(ActivityPreview)의 [수정]에서 열 때 넘깁니다. 같은 전송 번호로 올려 미리보기와 두 번 올라가지 않게 합니다.
// dm: 올릴 방의 종류(room.dm): 설명의 "채널 구성원"/"다이렉트 메시지 구성원"(core/roomTerms.mjs)
export function LadderDialog({ roomId, dm = null, members, me, draft, post, clientId, onPosted, onClose, onToast }) {
  const { t } = useT();
  const [title, setTitle] = useState(draft?.title || '');
  // 초안(결과를 아직 정하지 않음)이면 결과 칸은 비우고, 참가자가 1명이면 빈 줄을 하나 더해 두 줄부터 시작합니다.
  const [rows, setRows] = useState(() => {
    if (!draft) return ladderDefaults(members, me);
    const list = draft.players.map((player, i) => ({ player, result: draft.results[i] ?? '' }));
    return list.length >= LADDER_MIN ? list : [...list, ...Array(LADDER_MIN - list.length).fill(null).map(() => ({ player: '', result: '' }))];
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const players = rows.map((r) => r.player);
  const results = rows.map((r) => r.result);
  const set = (i, key, v) => setRows((list) => list.map((r, j) => (j === i ? { ...r, [key]: v } : r)));
  async function save() {
    const problem = ladderProblem({ title, players, results }, { needRungs: false, fresh: true }, t);
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError('');
    try {
      // 결과 순서도 섞어 올립니다(적은 순서대로면 첫 참가자 아래에 첫 결과가 놓여 보임). 사다리는 암호용 난수로 만듭니다.
      const ladder = { title, players, results: shuffled(results, secureRandom), ...makeRungs(rows.length, secureRandom) };
      const payload = { kind: 'chat', body: '', ladder, clientId: clientId || newCid() };
      await (post ? post(payload) : window.room.api('POST', `/api/rooms/${roomId}/messages`, payload));
      onPosted?.();
      onToast?.(t('chat.ladder.posted'));
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={t('chat.ladder.make')} desc={t('chat.ladder.desc', { kind: roomKind(dm) || '' })} lockOutside lockEscape={busy}
      onClose={() => { if (!busy) onClose(); }} foot={<>
        <button className="btn text" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy} busyText={t('chat.poll.posting')} disabled={rows.length < LADDER_MIN} onClick={save}>{t('chat.ladder.post')}</BusyButton>
      </>}>
      <Field label={t('chat.feedback.subject')} htmlFor="ladder-title" optional>
        <input id="ladder-title" className="input" value={title} maxLength={LADDER_TITLE_MAX} disabled={busy} placeholder={t('chat.ladder.example')} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label={t('chat.ladder.playersAndResults')}>
        <div className="ladder-edit-rows">
          {rows.map((r, i) => (
            <div key={i} className="ladder-edit-row">
              <input className="input" aria-label={t('chat.ladder.playerN', { n: i + 1 })} value={r.player} maxLength={LADDER_LABEL_MAX} disabled={busy} placeholder={t('chat.ladder.playerN', { n: i + 1 })} onChange={(e) => set(i, 'player', e.target.value)} />
              <Icon.Right size={14} />
              <input className="input" aria-label={t('chat.ladder.resultN', { n: i + 1 })} value={r.result} maxLength={LADDER_LABEL_MAX} disabled={busy} placeholder={t('chat.ladder.resultN', { n: i + 1 })} onChange={(e) => set(i, 'result', e.target.value)} />
              {rows.length > LADDER_MIN && <IconButton label={t('chat.ladder.removeRow', { n: i + 1 })} title={t('chat.poll.remove')} disabled={busy} onClick={() => setRows(rows.filter((_, j) => j !== i))}><Icon.Close size={12} /></IconButton>}
            </div>
          ))}
          {rows.length < LADDER_MAX && <button type="button" className="link-btn" disabled={busy} onClick={() => setRows([...rows, { player: '', result: t('chat.ladder.miss') }])}><Icon.Plus size={14} />{t('chat.ladder.addPlayer')}</button>}
        </div>
      </Field>
      <p className="hint">{t('chat.ladder.hint')}</p>
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}

const COLORS = ['#4f7cff', '#e8590c', '#2f9e44', '#ae3ec9', '#f08c00', '#1098ad', '#e64980', '#5c940d', '#7048e8', '#c92a2a'];
// 그림판 크기(가상 단위). 참가자 수와 상관없이 같은 비율로 그려 카드 폭에 맞춥니다(세로줄은 위아래 이름 칸의 가운데에 옴).
const W = 400;
const H = 170;

// preview: 아직 올리지 않은 AI 제안을 실제 첫 화면(가로줄 가림)으로만 보여 줍니다. 이름을 눌러 타기는 막습니다(사다리는 올릴 때 새로 만듦. ActivityPreview.jsx).
export function LadderCard({ ladder, aside, preview = false }) {
  const { t } = useT();
  const [shown, setShown] = useState([]); // 이 화면에서 사다리를 탄 참가자(누른 순서)
  const n = ladder.players.length;
  const w = W;
  const h = H;
  const ROW = H / (ladder.rows + 1);
  const x = (col) => ((col + 0.5) * W) / n;
  const paths = shown.map((i) => ({ i, ...tracePath(ladder, i) }));
  const endOf = new Map(paths.map((p) => [p.end, p.i]));
  const all = shown.length === n;
  const play = (i) => { if (!preview) setShown((list) => (list.includes(i) ? list : [...list, i])); };
  const card = (
    <div className={`ladder-card${preview ? ' preview' : ''}`} style={{ '--ladder-n': n }}>
      <div className="poll-head"><span className="poll-badge">{t('chat.ladder.badge')}</span></div>
      {ladder.title && <div className="poll-question selectable">{ladder.title}</div>}
      <div className="ladder-cols">
        {ladder.players.map((p, i) => (
          <button key={i} type="button" className={`ladder-player${shown.includes(i) ? ' on' : ''}`} style={{ '--c': COLORS[i % COLORS.length] }} aria-pressed={shown.includes(i)} disabled={preview} title={preview ? undefined : t('chat.ladder.ride', { name: p })} onClick={() => play(i)}>{p}</button>
        ))}
      </div>
      {/* 사다리 그림은 카드 폭에 맞춰 줄어드므로, 안내 글은 그림 안 글자가 아니라 그 위에 얹은 글(늘 같은 크기)로 둡니다. */}
      <div className="ladder-stage">
      <svg className={`ladder-svg${shown.length ? '' : ' covered'}`} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={shown.length ? t('chat.ladder.svg') : preview ? t('chat.ladder.previewHint') : t('chat.ladder.tapHint')}>
        {ladder.players.map((_, i) => <line key={`v${i}`} className="ladder-line" x1={x(i)} y1={0} x2={x(i)} y2={h} />)}
        {shown.length > 0 && ladder.rungs.map(([r, c]) => <line key={`r${r}:${c}`} className="ladder-line" x1={x(c)} y1={(r + 1) * ROW} x2={x(c + 1)} y2={(r + 1) * ROW} />)}
        {paths.map((p) => <polyline key={`p${p.i}`} className="ladder-path" pathLength="1" style={{ stroke: COLORS[p.i % COLORS.length] }} points={p.points.map(([c, y]) => `${x(c)},${y * ROW}`).join(' ')} />)}
      </svg>
      {!shown.length && <span className="ladder-cover-text" aria-hidden="true">{preview ? t('chat.ladder.previewHint') : t('chat.ladder.tapCover')}</span>}
      </div>
      <div className="ladder-cols">
        {ladder.results.map((r, j) => {
          const who = endOf.get(j);
          return <span key={j} className={`ladder-result${who !== undefined ? ' on' : ''}`} style={who !== undefined ? { '--c': COLORS[who % COLORS.length] } : undefined}>{r}</span>;
        })}
      </div>
      {paths.length > 0 && <ul className="ladder-summary">
        {paths.map((p) => <li key={p.i} style={{ '--c': COLORS[p.i % COLORS.length] }}><b>{ladder.players[p.i]}</b><Icon.Right size={12} />{ladder.results[p.end]}</li>)}
      </ul>}
      <div className="poll-foot">
        <span>{t('chat.ladder.players', { n })}</span>
        <span className="grow" />
        {!all && !preview && <button type="button" className="link-btn" onClick={() => setShown([...shown, ...ladder.players.map((_, i) => i).filter((i) => !shown.includes(i))])}>{t('chat.ladder.showAll')}</button>}
        {shown.length > 0 && <button type="button" className="link-btn" onClick={() => setShown([])}>{t('chat.ladder.reset')}</button>}
      </div>
    </div>
  );
  return aside ? <div className="mine-line">{aside}{card}</div> : card;
}
