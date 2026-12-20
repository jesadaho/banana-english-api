import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  shouldIssueOpenRouterFallback,
  shouldIssueTogether,
} from './together-stt';
import { shouldWithholdGroq } from './deepinfra-stt';

describe('together stt gate', () => {
  it('issues Together only for the configured provider, key, and version', () => {
    assert.equal(
      shouldIssueTogether({
        provider: 'together',
        apiKey: 'secret',
        appVersion: '1.0.347+347',
        minVersion: '',
      }),
      true,
    );
    assert.equal(
      shouldIssueTogether({
        provider: 'deepinfra',
        apiKey: 'secret',
        appVersion: '1.0.359+359',
        minVersion: '',
      }),
      false,
    );
    assert.equal(
      shouldIssueTogether({
        provider: 'together',
        apiKey: '',
        appVersion: '1.0.359+359',
        minVersion: '',
      }),
      false,
    );
    assert.equal(
      shouldIssueTogether({
        provider: 'together',
        apiKey: 'secret',
        appVersion: '1.0.358+358',
        minVersion: '1.0.359',
      }),
      false,
    );
  });

  it('issues the OpenRouter key as the Together fallback', () => {
    assert.equal(
      shouldIssueOpenRouterFallback({
        togetherIssued: true,
        openrouterApiKey: 'secret',
      }),
      true,
    );
    assert.equal(
      shouldIssueOpenRouterFallback({
        togetherIssued: true,
        openrouterApiKey: '',
      }),
      false,
    );
    assert.equal(
      shouldIssueOpenRouterFallback({
        togetherIssued: false,
        openrouterApiKey: 'secret',
      }),
      false,
    );
  });

  it('withholds Groq when Together is the STT provider', () => {
    assert.equal(shouldWithholdGroq('together'), true);
    assert.equal(shouldWithholdGroq('openrouter'), true);
    assert.equal(shouldWithholdGroq('deepinfra'), true);
    assert.equal(shouldWithholdGroq('gcp'), true);
    assert.equal(shouldWithholdGroq('groq'), false);
  });
});
