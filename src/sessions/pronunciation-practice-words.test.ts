import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolvePronunciationPracticeWords } from './pronunciation-practice-words';

describe('resolvePronunciationPracticeWords', () => {
  it('maps a phonetic guess to the real word from the best sentence', () => {
    const issues = resolvePronunciationPracticeWords({
      issues: [{ word: 'Rabai', scorePercent: 60 }],
      canonicalTexts: [
        'I have to do a coding audit. It is so difficult.',
        'hobby งานอดิเรก I enjoy hiking.',
      ],
    });
    assert.deepEqual(issues, []);
  });

  it('keeps a real mispronounced word from vocab or the best sentence', () => {
    const issues = resolvePronunciationPracticeWords({
      issues: [
        { word: 'difficult', scorePercent: 62 },
        { word: 'audit', scorePercent: 70 },
      ],
      canonicalTexts: [
        'I have to do a coding audit. It is so difficult.',
        'audit การตรวจสอบ',
      ],
    });
    assert.deepEqual(
      issues.map((item) => item.word),
      ['Difficult', 'Audit'],
    );
  });

  it('fuzzy-maps a close STT token to the canonical word', () => {
    const issues = resolvePronunciationPracticeWords({
      issues: [{ word: 'hoby', scorePercent: 55 }],
      canonicalTexts: ['I enjoy my hobby', 'hobby'],
    });
    assert.deepEqual(issues, [{ word: 'Hobby', scorePercent: 55 }]);
  });

  it('drops leftover STT junk and stopwords', () => {
    const issues = resolvePronunciationPracticeWords({
      issues: [
        { word: 'the', scorePercent: 40 },
        { word: 'n/a', scorePercent: 10 },
        { word: 'asdfgh', scorePercent: 20 },
      ],
      canonicalTexts: ['This is my hobby'],
    });
    assert.deepEqual(issues, []);
  });
});
