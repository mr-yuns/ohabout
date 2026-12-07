// 라이어 게임 제시어 단어장(design.md 5.1, 사용자 확정: 제시어는 서버 단어장에서 서버가 뽑아요).
// 주제마다 누구나 아는 낱말만 둬요. 서버가 씨앗으로 주제·낱말 번호를 뽑아요(app 도 같은 목록이라 끝난 뒤 다시 계산할 수 있어요).
// "a|b" 는 같은 것을 가리키는 다른 이름이에요(라이어의 정답 맞히기에서 서버가 먼저 같은 말로 봐요). 화면에는 앞 이름만 보여요.
// 이 파일의 사본이 server/src/games/·server/test/support/games/ 에 있어요. 고치면 함께 맞춰요.

import { t } from '../i18n/index.mjs';
import { koT } from './judge.mjs';

export const LIAR_CATEGORIES = [
  { id: 'food', get name() { return t('games.liarTopics.food'); }, words: ['떡볶이', '김밥', '비빔밥', '라면|라멘', '짜장면|자장면', '냉면', '삼겹살', '치킨|통닭', '피자', '햄버거', '초밥|스시', '김치찌개', '된장찌개', '불고기', '순대', '만두'] }, // hangul-ok: word list is game content, the same for every player
  { id: 'place', get name() { return t('games.liarTopics.place'); }, words: ['도서관', '병원', '공항', '놀이공원|놀이동산', '영화관|극장', '찜질방', '편의점', '학교', '동물원', '바닷가|해변', '노래방', '수영장', '캠핑장', '지하철역', '미용실', '박물관'] }, // hangul-ok: word list is game content, the same for every player
  { id: 'animal', get name() { return t('games.liarTopics.animal'); }, words: ['고양이', '강아지|개', '코끼리', '기린', '펭귄', '호랑이', '토끼', '판다', '거북이', '돌고래', '캥거루', '다람쥐', '앵무새', '사자', '하마', '부엉이'] }, // hangul-ok: word list is game content, the same for every player
  { id: 'job', get name() { return t('games.liarTopics.job'); }, words: ['의사', '소방관', '경찰관|경찰', '요리사|셰프', '선생님|교사', '조종사|파일럿', '간호사', '가수', '농부', '우체부|집배원', '변호사', '미용사', '택배기사', '사진작가', '제빵사', '프로그래머|개발자'] }, // hangul-ok: word list is game content, the same for every player
  { id: 'genre', get name() { return t('games.liarTopics.genre'); }, words: ['공포|호러', '로맨스|멜로', '코미디', '액션', '공상과학|SF', '애니메이션', '스릴러', '뮤지컬', '다큐멘터리', '판타지', '전쟁', '범죄'] }, // hangul-ok: word list is game content, the same for every player
  { id: 'office', get name() { return t('games.liarTopics.office'); }, words: ['복사기', '스테이플러|호치키스', '명함', '화이트보드', '포스트잇|점착 메모지', '모니터', '사원증', '커피머신', '프린터', '계산기', '서류철|파일철', '회의실', '키보드', '탕비실', '빔프로젝터|프로젝터', '의자'] }, // hangul-ok: word list is game content, the same for every player
  { id: 'sport', get name() { return t('games.liarTopics.sport'); }, words: ['축구', '야구', '농구', '배구', '수영', '탁구', '테니스', '골프', '볼링', '스키', '마라톤', '태권도', '배드민턴', '등산', '요가', '양궁'] }, // hangul-ok: word list is game content, the same for every player
  { id: 'fruit', get name() { return t('games.liarTopics.fruit'); }, words: ['사과', '바나나', '딸기', '수박', '포도', '귤|감귤', '복숭아', '참외', '배', '망고', '파인애플', '키위', '체리', '블루베리', '레몬', '감'] }, // hangul-ok: word list is game content, the same for every player
];

export const liarCategory = (id) => LIAR_CATEGORIES.find((c) => c.id === id) || null;
/** 심판 AI 에 넘기는 주제 이름: 화면 언어와 상관없이 한국어(AI 로 가는 글은 3단계까지 한국어) */
export const liarCategoryKo = (id) => (liarCategory(id) ? koT(`games.liarTopics.${id}`) : '');
/** 단어장의 한 칸 → { word: 보일 이름, aliases: 다른 이름들 } */
export function liarWordAt(category, index) {
  const [word, ...aliases] = String(category.words[index] || '').split('|');
  return { word, aliases };
}
