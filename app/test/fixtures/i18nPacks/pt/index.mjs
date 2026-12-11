// 시험용 포르투갈어 팩(앱에 등록하지 않음): 몇 키만 번역해서, 빠진 키가 영어로 보이는지 봐요.
export const meta = { code: 'pt', name: 'Português', englishName: 'Portuguese', dir: 'ltr', fallback: 'en', status: 'beta' };

export default {
  common: {
    cancel: 'Cancelar',
    languageAuto: 'Automático (dispositivo)',
  },
  settings: {
    mode: { system: 'Sistema' },
    language: {
      title: 'Idioma',
    },
  },
  time: {
    deletedBy: '{name} apagou esta mensagem.',
  },
  account: {
    saved: {
      // 복수형은 함수 값으로(h.plural: 포르투갈어 PluralRules 의 one·many·other, 없는 형태는 other 로)
      unread: (p, h) => h.plural(p.n, { one: '# mensagem não lida', other: '# mensagens não lidas' }),
    },
  },
};
