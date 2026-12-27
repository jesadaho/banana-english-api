import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DailySpeakFeedbackService,
  collectDailySpeakBankLines,
  localDailySpeakFeedback,
} from './daily-speak-feedback.service';

describe('Daily Speak feedback', () => {
  it('uses local copy only and never needs Gemini', async () => {
    const service = new DailySpeakFeedbackService();
    const almost = await service.generate({
      diagnosis: {
        target: 'I will try again tomorrow.',
        transcript: 'I will try again',
        reviewCase: 'almost',
        missingWords: ['tomorrow'],
      },
    });
    assert.equal(almost, 'ใกล้แล้วครับ ลองพูดอีกครั้งให้ครบประโยคนะ');
    assert.doesNotMatch(almost, /tomorrow/);
  });

  it('uses three fixed teacher lines with no interpolated words', () => {
    assert.equal(
      localDailySpeakFeedback({
        target: 'I can handle whatever comes my way.',
        transcript: 'I can handle',
        reviewCase: 'rough',
        listenLines: ['I can handle', 'whatever comes my way'],
      }),
      'ไม่เป็นไรครับ ค่อย ๆ พูดไปทีละส่วนก็ได้',
    );
    assert.equal(
      localDailySpeakFeedback({
        target: 'I can handle whatever comes my way.',
        transcript: 'I can handle whatever comes my way.',
        reviewCase: 'great',
      }),
      'ดีมากครับ! ประโยคนี้พูดได้ชัดเจนเลย',
    );
  });

  it('banks only the three spoken teacher lines', () => {
    assert.deepEqual(collectDailySpeakBankLines(), [
      'ดีมากครับ! ประโยคนี้พูดได้ชัดเจนเลย',
      'ใกล้แล้วครับ ลองพูดอีกครั้งให้ครบประโยคนะ',
      'ไม่เป็นไรครับ ค่อย ๆ พูดไปทีละส่วนก็ได้',
    ]);
  });
});
