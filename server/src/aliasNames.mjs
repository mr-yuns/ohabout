// 임시 이름: 이름을 공개하지 않은 사람이 다른 사람에게 보이는 이름이에요. 꾸밈말 + 동물("졸린 수달", "Sleepy Otter").
// 낱말은 이 파일 하나에만 둬요. 놀리거나 불쾌하거나 외모·신체를 말하는 말, 욕이나 낮춤말로 쓰이는 동물은 넣지 않아요.
// 다른 언어를 더하려면 WORDS 에 언어 코드로 더해요(없는 언어는 영어로 뽑아요).
import { randomInt } from 'node:crypto';

// hangul-ok-start: 임시 이름의 낱말(저장하는 이름을 만드는 데이터, 본인의 언어로 한 번 뽑아 둠)
const WORDS = {
  ko: {
    traits: ['졸린', '느긋한', '용감한', '다정한', '씩씩한', '명랑한', '상냥한', '차분한', '부지런한', '재빠른', '신나는', '즐거운', '행복한', '꼼꼼한', '슬기로운', '든든한',
      '따뜻한', '산뜻한', '반가운', '너그러운', '활기찬', '포근한', '조용한', '당당한', '기운찬', '노래하는', '춤추는', '산책하는', '여행하는', '책 읽는', '꿈꾸는', '낮잠 자는',
      '헤엄치는', '별 보는', '휘파람 부는', '그림 그리는', '소풍 가는', '정다운', '성실한', '재치 있는', '친절한', '수줍은'],
    animals: ['수달', '판다', '코알라', '펭귄', '돌고래', '고래', '토끼', '다람쥐', '청설모', '고슴도치', '부엉이', '올빼미', '참새', '제비', '두루미', '백조', '오리', '기러기', '앵무새', '까치',
      '종달새', '꾀꼬리', '딱따구리', '물총새', '갈매기', '독수리', '사슴', '노루', '고라니', '기린', '얼룩말', '낙타', '알파카', '라마', '양', '캥거루', '왈라비', '쿼카', '비버', '카피바라',
      '라쿤', '담비', '미어캣', '햄스터', '친칠라', '고양이', '강아지', '호랑이', '사자', '표범', '치타', '물범', '바다사자', '해달', '거북이', '해마', '나비', '반딧불이', '무당벌레', '꿀벌', '잠자리', '조랑말'],
  },
  en: {
    traits: ['Sleepy', 'Brave', 'Calm', 'Cheerful', 'Clever', 'Cozy', 'Curious', 'Daring', 'Dreamy', 'Eager', 'Friendly', 'Gentle', 'Happy', 'Helpful', 'Hopeful', 'Jolly', 'Joyful', 'Kind', 'Lively', 'Lucky',
      'Merry', 'Mellow', 'Nimble', 'Patient', 'Peaceful', 'Playful', 'Polite', 'Quick', 'Quiet', 'Relaxed', 'Sincere', 'Sunny', 'Swift', 'Thoughtful', 'Upbeat', 'Warm', 'Wise', 'Witty', 'Steady', 'Breezy'],
    animals: ['Otter', 'Panda', 'Koala', 'Penguin', 'Dolphin', 'Rabbit', 'Squirrel', 'Chipmunk', 'Hedgehog', 'Owl', 'Sparrow', 'Swallow', 'Crane', 'Swan', 'Duck', 'Parrot', 'Magpie', 'Lark', 'Robin', 'Finch',
      'Kingfisher', 'Seagull', 'Eagle', 'Falcon', 'Heron', 'Puffin', 'Deer', 'Elk', 'Giraffe', 'Zebra', 'Camel', 'Alpaca', 'Llama', 'Lamb', 'Kangaroo', 'Wallaby', 'Quokka', 'Beaver', 'Capybara', 'Raccoon',
      'Marten', 'Meerkat', 'Hamster', 'Chinchilla', 'Kitten', 'Puppy', 'Tiger', 'Lion', 'Leopard', 'Cheetah', 'Lynx', 'Seal', 'Turtle', 'Seahorse', 'Butterfly', 'Firefly', 'Ladybug', 'Honeybee', 'Dragonfly', 'Pony'],
  },
};
// hangul-ok-end

export const ALIAS_WORDS = WORDS;
const TRIES = 30; // 이만큼 뽑아도 모두 쓰는 이름이면 끝에 숫자를 붙여요

/** 겹침을 볼 때 견주는 값(NFKC·공백 없앰·소문자). 봇 별칭의 겹침 값(server.js botNameKey, personal_bots.alias_key)과 같아요 */
export const nameKey = (name) => String(name || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();

/**
 * 임시 이름을 하나 뽑아요. taken(겹침 값)이 참이면 이미 쓰는 이름이라 다시 뽑고, 그래도 겹치면 끝에 숫자를 붙여요.
 * @param {string} lang 본인의 언어 코드 @param {(key: string) => boolean} taken @param {(max: number) => number} pick 0 이상 max 미만(시험에서 바꿔 끼움)
 */
export function newAlias(lang, taken, pick = randomInt) {
  const { traits, animals } = Object.hasOwn(WORDS, lang) ? WORDS[lang] : WORDS.en;
  const draw = () => `${traits[pick(traits.length)]} ${animals[pick(animals.length)]}`;
  for (let i = 0; i < TRIES; i++) {
    const name = draw();
    if (!taken(nameKey(name))) return name;
  }
  const base = draw();
  let n = 2;
  while (taken(nameKey(`${base} ${n}`))) n++;
  return `${base} ${n}`;
}
