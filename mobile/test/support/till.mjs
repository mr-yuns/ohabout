import { act } from 'react';
import { sleep, until } from '../../../app/test/support/until.mjs';

/** 화면이 그렇게 될 때까지 기다려요. 기다리는 동안 밀린 그리기도 마저 해요 */
export const till = (cond, what, limit) => until(async () => { await act(() => sleep(5)); return cond(); }, what, limit);
