/**
 * 방의 구성원 줄(members)로 "이 방을 볼 수 있는 사람"을 고르는 SQL 조각.
 * 채널은 워크스페이스에서 빠지면 줄도 지워져요. 1:1 대화는 줄이 남아요(다시 함께하면 이어지게). 그래서 줄만으로는 "볼 수 있음·부를 수 있음·받음·센다"를 정하지 않고,
 * 그 방의 워크스페이스에도 있는지 함께 봐요. 줄을 그대로 보는 것은 "대화의 두 사람이 누구인지"와 다시 이어질 때 쓰는 것(시작점·지울 글)뿐이에요.
 * JS 에서는 server.js 의 audience·canSeeRoom 이 같은 일을 해요.
 */
/** 구성원 줄 m 의 사람이 방 r 의 워크스페이스에도 있는지. 지운 워크스페이스인지는 부르는 질의가 봐요 */
export const inRoomSpace = (m, r) => `EXISTS (SELECT 1 FROM space_members rs WHERE rs.space_id = ${r}.space_id AND rs.user_id = ${m}.user_id)`;
/** 구성원 줄 m 의 사람이 그 방을 지금 볼 수 있는지(방·워크스페이스를 스스로 찾음) */
export const seesRoom = (m) => `EXISTS (SELECT 1 FROM rooms rr JOIN spaces ss ON ss.id = rr.space_id AND ss.deleted_at IS NULL WHERE rr.id = ${m}.room_id AND ${inRoomSpace(m, 'rr')})`;
