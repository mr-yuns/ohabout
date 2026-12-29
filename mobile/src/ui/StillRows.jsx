// 위쪽 줄이 늘거나 줄어도 읽던 줄이 화면에서 밀리지 않게 해요(에이전트 탭의 고정한 작업).
// WebKit 에는 스크롤 자리 지킴이 없어요(parts.jsx useHoldPlace 와 같은 까닭).
import React from 'react';

const places = (box, selector) => [...box.querySelectorAll(selector)].map((el) => ({ el, at: el.getBoundingClientRect() }));

/** 서로의 차례가 그대로인 가장 긴 줄기(예전 차례의 목록에서). 혼자 올라가거나 내려간 줄은 빠져요 */
function steady(rows) {
  const best = []; // 줄마다 { n: 그 줄로 끝나는 길이, from: 앞줄 }
  rows.forEach((x, i) => { best[i] = { n: 1, from: -1 }; for (let k = 0; k < i; k++) if (rows[k].top < x.top && best[k].n >= best[i].n) best[i] = { n: best[k].n + 1, from: k }; });
  const kept = new Set();
  for (let i = best.reduce((m, x, k) => (x.n > best[m].n ? k : m), 0); i >= 0 && best[i]; i = best[i].from) kept.add(rows[i]);
  return kept;
}

/**
 * sig 가 바뀔 때: 목록의 첫 줄(line)이 화면 위로 지나갔으면 보이던 첫 줄이 움직인 만큼 스크롤을 맞춰요(그사이 새로 그려졌거나 혼자 올라가고 내려간 줄은 따라가지 않음).
 * 첫 줄이 보이면 자리를 옮기지 않아 새로 온 줄이 바로 보여요.
 */
export class StillRows extends React.Component {
  box = React.createRef();

  getSnapshotBeforeUpdate(prev) {
    const scroll = prev.sig === this.props.sig ? null : this.box.current?.closest('.scroll');
    const view = scroll?.getBoundingClientRect();
    if (!view || view.bottom <= view.top) return null; // 숨은 화면
    const lines = places(this.box.current, this.props.line);
    const eye = Math.max(view.top, scroll.closest('.list-root')?.querySelector('.side-parts')?.getBoundingClientRect().bottom || 0); // 첫 화면의 머리는 목록 위에 떠 있어 그 아래부터 보여요
    if (!(lines[0]?.at.top < eye)) return null;
    return { scroll, lines: lines.map((x) => ({ ...x, seen: (x.at.top + x.at.bottom) / 2 > eye && x.at.top < view.bottom })) }; // 반 넘게 보이는 줄부터
  }

  componentDidUpdate(_props, _state, was) {
    if (!was) return;
    const rows = was.lines.filter(({ el }) => el.isConnected).map((x) => ({ ...x, top: x.el.getBoundingClientRect().top })), kept = steady(rows);
    const anchor = rows.find((x) => x.seen && kept.has(x)); // 보이던 줄이 모두 혼자 옮겨 갔으면 그대로 둬요
    if (anchor) was.scroll.scrollTop += anchor.top - anchor.at.top;
  }

  render() { return <div ref={this.box}>{this.props.children}</div>; }
}
