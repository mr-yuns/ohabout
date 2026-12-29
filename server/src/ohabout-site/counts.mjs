// 다운로드·방문 수를 보이는 글과 배지. 수가 0 이면 보이지 않아요(100 미만은 siteCounts.js 가 0 으로 줘요).
import { DEFAULT_SITE_LANG, isSiteLang } from './routes.mjs';

// badge: [이름, 이름 칸의 너비]
const words = {
  en: {
    line: { downloads: n => `${n} downloads`, visits: n => `${n} visits in the last 30 days` },
    badge: { downloads: ['Downloads', 78], visits: ['Visits · 30 days', 101] },
  },
  ko: {
    line: { downloads: n => `다운로드 ${n}회`, visits: n => `최근 30일 방문 ${n}회` },
    badge: { downloads: ['다운로드', 62], visits: ['최근 30일 방문', 96] },
  },
};
const number = (lang, n) => n.toLocaleString(lang);

/** 홈의 한 줄. 보일 수가 없으면 ''. */
export const countsLine = (lang, counts) => ['downloads', 'visits'].filter(kind => counts?.[kind])
  .map(kind => words[lang].line[kind](number(lang, counts[kind]))).join(' · ');

/** README 의 배지(docs/images/badges/macos.svg 와 같은 모양). 보일 수가 없으면 1×1 투명 그림. */
export function countBadge(kind, lang, n) {
  if (!n) return '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>\n';
  if (!isSiteLang(lang)) lang = DEFAULT_SITE_LANG;
  const [label, left] = words[lang].badge[kind];
  const value = number(lang, n);
  const right = [...value].reduce((width, char) => width + (/\d/.test(char) ? 7 : 4), 16);
  const width = left + right;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="22" viewBox="0 0 ${width} 22" role="img">
  <title>${label} ${value}</title>
  <clipPath id="corners"><rect width="${width}" height="22" rx="4"/></clipPath>
  <g clip-path="url(#corners)">
    <path fill="#45484d" d="M0 0h${left}v22H0z"/>
    <path fill="#28354a" d="M${left} 0h${right}v22H${left}z"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana, Arial, sans-serif" font-size="11">
    <text x="${left / 2}" y="15">${label}</text>
    <text x="${left + right / 2}" y="15">${value}</text>
  </g>
</svg>
`;
}

export const countBadgeHeaders = {
  'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff',
};
