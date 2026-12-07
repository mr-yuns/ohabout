// Sign-in and sign-up screen copy (English).
export default {
  parts: {
    minChars: (p, h) => `Use at least ${h.plural(p.min, { one: '# character', other: '# characters' })}`,
    moreChars: (p, h) => `${h.plural(p.n, { one: '# more character', other: '# more characters' })} needed`,
    fair: 'Fair',
    good: 'Good',
    strong: 'Very strong',
    same: 'Both match',
    differ: "They don't match",
    digit: 'Digit {n}',
    code: '{n}-digit verification code',
  },
};
