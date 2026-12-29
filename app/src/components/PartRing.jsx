// 어디까지 했는지 보이는 고리 하나: 사진 판에서 가져오는 중(PhotoSheet.jsx), 동영상을 줄이는 중(입력칸 타일·보낼 글 옆, 폰과 공용). 색은 놓인 자리의 글자색이에요.
import React from 'react';
import './partRing.css';

export default function PartRing({ part, size = 34 }) {
  return <svg className="part-ring" viewBox="0 0 36 36" width={size} height={size} aria-hidden="true"><circle cx="18" cy="18" r="14" pathLength="1" /><circle className="on" cx="18" cy="18" r="14" pathLength="1" strokeDasharray={`${Math.max(0.06, part)} 1`} /></svg>;
}
