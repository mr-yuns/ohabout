// 긴 채널 지침에서 특정 절이나 식별자를 묻는 질문만 좁힙니다. 보낼 때마다 현재 원문에서 다시 고릅니다.
export function guideForQuestion(text, question) {
  const guide = String(text || '');
  const query = String(question || '').normalize('NFKC').toLowerCase();
  if (guide.length <= 3000 || !query.trim() || /전체|전반|전문|빠짐없이|요약|모두|모든|비교|summari[sz]e|entire|compare|overview/u.test(query)) return guide; // hangul-ok: Korean query keywords of the guide search

  const sections = [];
  let current = { heading:'', depth:0, lines:[] };
  let fence = '';
  for (const line of guide.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker && !fence) fence = marker;
    else if (marker && marker.startsWith(fence) && line.trim() === marker) fence = '';
    const heading = !fence && /^ {0,3}(#{1,6})[ \t]+(.+)$/.exec(line);
    if (heading) {
      sections.push(current);
      current = { heading:heading[2].trim(), depth:heading[1].length, lines:[] };
    }
    current.lines.push(line);
  }
  sections.push(current);
  if (sections.length < 3) return guide;

  // 자유로운 유사어 추론 대신 사용자가 적은 버전·티켓·코드 이름·인용문 또는 제목을 정확히 찾습니다.
  const anchors = [...query.matchAll(/`([^`\n]{2,100})`|“([^”\n]{2,100})”|"([^"\n]{2,100})"|\b(\d+(?:\.\d+)+(?:\s*[~–-]\s*\d+(?:\.\d+)+)?|[a-z][a-z\d]*-\d+|[a-z][a-z\d]*(?:_[a-z\d]+)+)\b/gu)]
    .map(hit => hit.slice(1).find(Boolean));
  const matched = new Set();
  const blocks = sections.map(section => section.lines.join('\n').normalize('NFKC').toLowerCase());
  for (const anchor of anchors) {
    const hits = blocks.flatMap((block, i) => block.includes(anchor) ? [i] : []);
    if (!hits.length) return guide;
    for (const i of hits) matched.add(i);
  }
  for (const [i, section] of sections.entries()) {
    const title = section.heading.replace(/^\d+[.)]\s*/, '').normalize('NFKC').toLowerCase();
    if (title.length >= 3 && query.includes(title)) matched.add(i);
  }
  if (!matched.size) return guide;

  // 해당 절의 하위 절, 상위 절 본문(상속되는 조건), 공통 조건·예외·정정은 함께 읽힙니다.
  for (const [i, section] of sections.entries()) {
    if (/공통|전제|예외|정정|유의|주의|제약|미확인의 경계|exception|errata|constraint/iu.test(section.heading)) matched.add(i); // hangul-ok: Korean query keywords of the guide search
  }
  const selected = new Set([0]);
  for (const i of matched) {
    selected.add(i);
    let depth = sections[i].depth;
    for (let j = i - 1; j >= 0 && depth > 0; j--) {
      if (sections[j].depth < depth) { selected.add(j); depth = sections[j].depth; }
    }
    for (let j = i + 1; j < sections.length && sections[j].depth > sections[i].depth; j++) selected.add(j);
  }
  const qualifier = /(?:^|[.。]\s*|\n)\s*(?:[-*]\s*)?(?:단[,， ]|다만|예외|정정|모든 (?:경우|버전|항목)|공통으로|however\b|unless\b|except\b)|(?:위|이|해당) (?:조항|조건|제한|규칙|정책).{0,80}(?:제외|적용하지 않|승인|폐기|대체)|(?:에|와|과) (?:관계없이|무관하게)/iu; // hangul-ok: Korean query keywords of the guide search
  const excerpt = sections.map((section, i) => {
    const block = section.lines.join('\n').trimEnd();
    if (selected.has(i)) return block;
    const paragraphs = section.lines.slice(section.heading ? 1 : 0).join('\n').split(/\n\s*\n/);
    const conditions = paragraphs.filter(p => qualifier.test(p));
    if (!conditions.length) return '';
    // 표·코드의 일부만 떼어 조건의 의미가 바뀌지 않도록 해당 절 전체를 사용합니다.
    if (section.lines.some(line => /^ {0,3}(?:`{3,}|~{3,}|\|)/.test(line))) return block;
    return [section.lines[0], ...conditions].join('\n\n');
  }).filter(Boolean).join('\n\n');
  return excerpt.length < guide.length * 0.8 ? excerpt : guide;
}
