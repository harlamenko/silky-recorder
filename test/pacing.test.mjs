import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { record } from '../src/runner.mjs';
import { pacingConfig, readingDuration } from '../src/pacing.mjs';

test('short authored timings cannot hide a title or start an action before reading finishes', async () => {
  let rec;
  try {
    const html = '<button onclick="setTimeout(() => document.querySelector(\'p\').textContent = \'Saved\', 400)">Save</button><p></p>';
    rec = await record({ meta: { url: 'data:text/html,' + encodeURIComponent(html), readyWhen: 'button', settle: 0, viewport: { width: 320, height: 180 } }, steps: [
      { type: 'title', text: 'Сохраняем клиента', sub: 'Проверьте имя и нажмите кнопку', hold: 20 },
      { type: 'caption', text: 'Введите имя клиента', read: 20 },
      { type: 'click', target: 'button', move: 0, after: 0, readyWhen: { text: 'Saved' } },
      { type: 'outro', text: 'Клиент сохранён', hold: 20 },
    ] });
    const [title, caption, click, outro] = ['title', 'caption', 'click', 'outro'].map(type => rec.events.find(e => e.type === type));
    assert.ok(title.duration >= 3500, `Only ${title.duration} ms for the title and its fade-in`);
    assert.ok(click.t - caption.t >= 2770, 'caption must be readable before the click');
    assert.ok(outro.t - click.t >= 1150, 'wait for the asynchronous result, then leave 800 ms to see it');
    assert.equal(outro.fadeOut, 0, 'final card must stay visible through the last frame');
  } finally {
    if (rec) fs.rmSync(rec.work, { recursive: true, force: true });
  }
});

test('reading time uses both words and characters without capping long instructions', () => {
  const pacing = pacingConfig({});
  assert.equal(readingDuration('Готово', pacing), 2000);
  assert.equal(readingDuration('а'.repeat(150), pacing), 10600);
  assert.ok(readingDuration('да '.repeat(14), pacing) >= 6600);
  assert.equal(readingDuration('длинный текст', pacingConfig({ pacing: { mode: 'manual' } })), 0);
  assert.throws(() => pacingConfig({ pacing: { wordsPerMinute: 0 } }), /wordsPerMinute/);
});
