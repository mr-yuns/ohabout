// 남이 쓴 글을 그리는 자리의 울타리: 한 줄을 그리지 못해도 앱 전체가 아니라 그 줄만 "이 부분을 보여 줄 수 없어요"로 바뀌어요(Mac 과 같은 부품 @app/ErrorBoundary.jsx).
// 글을 다듬는 일까지 울타리 안에서 하도록 함수도 받아요: <Fence where="bookmark" id={x.id}>{() => <article>…</article>}</Fence>
import React from 'react';
import { ErrorBoundary } from '@app/ErrorBoundary.jsx';

const Draw = ({ draw }) => draw();
export const Fence = ({ where, id, children }) => <ErrorBoundary where={where} resetKey={id}>{typeof children === 'function' ? <Draw draw={children} /> : children}</ErrorBoundary>;
