import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fixMisheardWord as fix } from './misheard-words';

const on = {} as NodeJS.ProcessEnv;

describe('misheard lone words', () => {
  it('turns the usual mishearings into the taught word', () => {
    for (const [heard, word] of [
      ['And...', 'aunt'], ['end.', 'aunt'], ['Tisha.', 'teacher'],
      ['tissue', 'teacher'], ['Boo!', 'blue'], ["D'oh!", 'door'], ['Code.', 'cold'],
    ]) assert.equal(fix(heard, undefined, on), word);
  });

  it('keeps a real answer beside the taught word', () => {
    assert.equal(fix('Cool.', undefined, on), 'cold, cool');
    assert.equal(fix('Back.', undefined, on), 'bag, back');
  });

  it('never touches sentences, right words or other words', () => {
    for (const heard of ['And you?', 'I like cool weather.', 'Aunt.', 'Good.', 'uncle', 'Yes.', '8']) {
      assert.equal(fix(heard, undefined, on), heard);
    }
  });

  it('leaves apps that send the word alone, and can be turned off', () => {
    assert.equal(fix('And', 'aunt. aunt. aunt.', on), 'And');
    assert.equal(fix('And', undefined, { STT_MISHEARD_WORDS: 'off' }), 'And');
  });
});
