// 로그인·가입 화면 문구(한국어).
export default {
  parts: {
    minChars: (p, h) => `${h.number(p.min)}자 이상으로 정해 주세요`,
    moreChars: (p, h) => `${h.number(p.n)}자 더 필요해요`,
    fair: '보통이에요',
    good: '좋아요',
    strong: '아주 좋아요',
    same: '두 칸이 같아요',
    differ: '두 칸이 서로 달라요',
    digit: '{n}번째 자리',
    code: '인증번호 {n}자리',
  },
};
