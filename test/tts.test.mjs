import test from 'node:test';
import assert from 'node:assert/strict';
import { narrationOf, voiceConfig, speechText } from '../src/tts.mjs';

test('pronunciations replace whole terms once without changing screen captions', () => {
  const step = { type: 'caption', text: 'Проверьте API и APIClient', say: 'Откройте silky-recorder и API.' };
  const voice = voiceConfig({ voice: { pronunciations: { 'silky-recorder': 'Силки рекордер', API: 'эй пи ай', Силки: 'не заменять повторно' } } });
  assert.equal(speechText(narrationOf(step), voice), 'Откройте Силки рекордер и эй пи ай.');
  assert.equal(speechText(step.text, voice), 'Проверьте эй пи ай и APIClient');
  assert.equal(step.text, 'Проверьте API и APIClient');
  assert.equal(narrationOf({ ...step, say: false }), null);
});

test('invalid voice timings and empty pronunciations fail before synthesis', () => {
  assert.throws(() => voiceConfig({ voice: { duck: 2 } }), /voice.duck/);
  assert.throws(() => voiceConfig({ voice: { lead: -1 } }), /voice.lead/);
  assert.throws(() => speechText('test', { pronunciations: { test: '' } }), /pronunciations/);
});
