import { useLayoutEffect, useMemo } from 'react';
import { draftMentionRanges, mentionSource } from './mentions.js';

// 채널 입력칸, 스레드, 편집칸이 같은 창에서 열릴 수 있으므로 각 입력칸이 만든 범위만 거둡니다.
const highlightName = 'ohabout-mention';

export function useMentionHighlights(ref, text, names, includeAll) {
  const source = useMemo(() => mentionSource(names, includeAll), [names, includeAll]);
  useLayoutEffect(() => {
    const input = ref.current;
    if (!input?.createValueRange || !globalThis.CSS?.highlights || typeof Highlight === 'undefined') return;
    const offsets = draftMentionRanges(input.value, source);
    if (!offsets.length) return;
    const registry = CSS.highlights;
    const highlights = registry.get(highlightName) || new Highlight();
    const ranges = offsets.map(([start, end]) => input.createValueRange(start, end));
    for (const range of ranges) highlights.add(range);
    if (!registry.has(highlightName)) registry.set(highlightName, highlights);
    return () => {
      for (const range of ranges) {
        highlights.delete(range);
        range.disconnect();
      }
      if (!highlights.size && registry.get(highlightName) === highlights) registry.delete(highlightName);
    };
  }, [ref, text, source]);
}
