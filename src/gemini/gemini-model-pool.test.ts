import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  migrateGeminiTtsModel,
  migrateGeminiTtsModelList,
} from './gemini-model-pool';

test('retired Gemini TTS ids map to 3.8 replacements', () => {
  assert.equal(migrateGeminiTtsModel('gemini-3.1-flash-tts-preview'), 'gemini-3.8-flash-tts');
  assert.equal(migrateGeminiTtsModel(' gemini-2.5-flash-preview-tts '), 'gemini-3.8-flash-lite-tts');
  assert.equal(migrateGeminiTtsModel('gemini-3.8-flash-tts'), 'gemini-3.8-flash-tts');
});

test('stale env list is migrated and de-duplicated', () => {
  assert.equal(
    migrateGeminiTtsModelList(
      'gemini-3.1-flash-tts-preview,gemini-2.5-pro-preview-tts;gemini-2.5-flash-preview-tts',
    ),
    'gemini-3.8-flash-tts,gemini-3.8-flash-lite-tts',
  );
});
