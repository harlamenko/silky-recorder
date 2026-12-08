import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import { build } from '../src/build.mjs';
import { runFFmpeg, buildAudio } from '../src/audio.mjs';
import { renderVideo } from '../src/render.mjs';
import { chromium } from 'playwright';
import { resolvePath, MOTION } from '../src/config.mjs';
import { frameTimeline } from '../src/timeline.mjs';

function picture(file, x = 0) {
  const pixels = Buffer.alloc(320 * 180 * 3);
  for (let y = 70; y < 90; y++) for (let dx = x; dx < x + 12; dx++) pixels.fill(255, (y * 320 + dx) * 3, (y * 320 + dx + 1) * 3);
  fs.writeFileSync(file, Buffer.concat([Buffer.from('P6\n320 180\n255\n'), pixels]));
}
function temporary(t) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'silky-export-test-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  return work;
}
function decode(file, extra = []) {
  const result = spawnSync(ffmpeg, ['-v', 'error', '-i', file, ...extra, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 64 << 20 });
  assert.equal(result.status, 0, result.stderr.toString());
  return result.stdout;
}

test('both export paths preserve 120 distinct positions at 60 fps', async t => {
  const work = temporary(t);
  const frames = Array.from({ length: 120 }, (_, i) => {
    const file = path.join(work, `${i}.ppm`); picture(file, i * 2);
    return { file: path.join(work, `${i}.png`), ts: i * 1000 / 60 };
  });
  runFFmpeg(['-y', '-loglevel', 'error', '-framerate', '60', '-i', path.join(work, '%d.ppm'), '-start_number', '0', path.join(work, '%d.png')]);
  const rec = { frames, recStart: 0, sceneStart: 0, capEnd: 2000, work, events: [], voice: null,
    meta: { out: path.join(work, 'video.mp4'), viewport: { width: 320, height: 180 }, music: false, sfx: false } };
  const direct = await build(rec);
  const composed = await renderVideo(rec, frameTimeline(frames, 0, 2000), { viewport: rec.meta.viewport, fps: 60, crf: 18 });
  for (const out of [direct, composed.file]) {
    const pixels = decode(out), size = 320 * 180 * 3;
    assert.equal(pixels.length / size, 120);
    const positions = [];
    for (let frame = 0; frame < 120; frame++) {
      let total = 0, count = 0;
      for (let x = 0; x < 320; x++) {
        if (pixels[frame * size + (80 * 320 + x) * 3] > 200) { total += x; count++; }
      }
      positions.push(Math.round(total / count));
    }
    assert.equal(new Set(positions).size, 120, JSON.stringify(positions));
  }
});

test('export preserves stereo and measures the encoded loudness and true peak', async t => {
  const work = temporary(t), file = path.join(work, 'image.ppm'), music = path.join(work, 'music.wav');
  picture(file);
  runFFmpeg(['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=3',
    '-filter_complex', '[0:a][1:a]amerge=inputs=2', '-c:a', 'pcm_s16le', music]);
  const out = await build({ frames: [{ file, ts: 0 }], recStart: 0, sceneStart: 0, capEnd: 3000, work, events: [], voice: null,
    meta: { out: path.join(work, 'stereo.mp4'), viewport: { width: 320, height: 180 }, music: { file: music }, sfx: false } });
  const info = runFFmpeg(['-i', out, '-t', '0', '-f', 'null', '-']);
  assert.match(info, /48000 Hz, stereo/);
  const report = JSON.parse(fs.readFileSync(out + '.quality.json'));
  assert.ok(Math.abs(report.audio.loudness + 16) < 1, JSON.stringify(report.audio));
  assert.ok(report.audio.truePeak <= -1, JSON.stringify(report.audio));
  const audio = spawnSync(ffmpeg, ['-v', 'error', '-i', out, '-vn', '-f', 's16le', '-'], { maxBuffer: 2 << 20 }).stdout;
  let different = 0;
  for (let i = 0; i + 3 < audio.length; i += 4) if (audio.readInt16LE(i) !== audio.readInt16LE(i + 2)) different++;
  assert.ok(different > 48000, 'left and right music must remain different');
});

test('offline camera and Cyrillic overlays render identically twice', async t => {
  const work = temporary(t), file = path.join(work, 'background.png');
  runFFmpeg(['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=640x360', '-frames:v', '1', file]);
  const rec = { work, sceneStart: 0, events: [
    { type: 'pointer', t: 0, x: 30, y: 20 }, { type: 'pointer', t: 1000, x: 300, y: 160 },
    { type: 'caption', t: 0, text: 'Проверяем русский текст и движение курсора' },
    { type: 'camera', t: 0, x: 80, y: 100, scale: 1.5, transition: 250, hold: 500 },
  ] };
  const video = { viewport: { width: 640, height: 360 }, fps: 30, crf: 18 };
  const first = await renderVideo(rec, [{ file, dur: 1 }], video);
  const pixels = decode(first.file);
  const second = await renderVideo(rec, [{ file, dur: 1 }], video);
  assert.deepEqual(decode(second.file), pixels);
  assert.notDeepEqual(pixels.subarray(0, 640 * 360 * 3), pixels.subarray(-640 * 360 * 3));
});

test('zero music fade durations leave the first and last samples at full volume', t => {
  const work = temporary(t), music = path.join(work, 'constant.wav');
  runFFmpeg(['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'aevalsrc=0.1|0.2:s=48000:d=1', '-c:a', 'pcm_f32le', music]);
  const audio = buildAudio({ work, sceneStart: 0, events: [], voice: null,
    meta: { music: { file: music, vol: 1 }, sfx: false, audio: { normalize: false, fadeIn: 0, fadeOut: 0 } } }, 1);
  const result = spawnSync(ffmpeg, ['-v', 'error', '-i', audio.file, '-f', 'f32le', '-'], { maxBuffer: 2 << 20 });
  assert.equal(result.status, 0);
  for (const sample of [4800, 43000]) {
    assert.ok(Math.abs(result.stdout.readFloatLE(sample * 8) - 0.1) < 0.001);
    assert.ok(Math.abs(result.stdout.readFloatLE(sample * 8 + 4) - 0.2) < 0.001);
  }
});

test('bundled music and transient effects respect the ceiling after AAC encoding', async t => {
  const work = temporary(t), file = path.join(work, 'image.ppm'); picture(file);
  const out = await build({ work, recStart: 0, sceneStart: 0, capEnd: 8200, frames: [{ file, ts: 0 }], voice: null,
    events: [2100, 4200, 5100].map(t => ({ type: 'click', t })).concat([3100, 3225, 3350, 3475, 3600].map(t => ({ type: 'key', t }))),
    meta: { out: path.join(work, 'transients.mp4'), viewport: { width: 320, height: 180 } } });
  const { audio } = JSON.parse(fs.readFileSync(out + '.quality.json'));
  assert.ok(audio.truePeak <= -1.5, JSON.stringify(audio));
  assert.ok(Math.abs(audio.loudness + 16) < 2, JSON.stringify(audio));
});

test('intentional silence exports without invalid loudness corrections', async t => {
  const work = temporary(t), file = path.join(work, 'image.ppm'); picture(file);
  const out = await build({ work, recStart: 0, sceneStart: 0, capEnd: 1000, frames: [{ file, ts: 0 }], voice: null, events: [],
    meta: { out: path.join(work, 'silent.mp4'), viewport: { width: 320, height: 180 }, music: { vol: 0 }, sfx: false } });
  const { audio } = JSON.parse(fs.readFileSync(out + '.quality.json'));
  assert.equal(audio.silent, true);
  assert.equal(audio.loudness, null);
  assert.equal(audio.peakCorrectionDb, 0);
});


test('the outro remains opaque after its hold and through frame rounding', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<canvas></canvas>');
    await page.addScriptTag({ content: fs.readFileSync(resolvePath('src/overlay.js'), 'utf8') });
    const images = await page.evaluate(async motion => {
      window.setScene({ width: 320, height: 180, motion, events: [{ type: 'outro', t: 0, text: 'Готово', duration: 1000, fadeOut: 0 }] });
      const background = document.createElement('canvas');
      background.width = 320; background.height = 180;
      const context = background.getContext('2d');
      context.fillStyle = 'red'; context.fillRect(0, 0, 320, 180);
      const full = await window.renderFrame({ source: background.toDataURL(), t: 700 });
      const last = await window.renderFrame({ source: null, t: 1033 });
      return [full, last];
    }, MOTION);
    assert.equal(images[0], images[1], 'no flash of the page after the outro');
  } finally { await browser.close(); }
});
