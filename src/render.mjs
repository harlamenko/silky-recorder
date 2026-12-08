import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';
import ffmpeg from 'ffmpeg-static';
import { resolvePath, MOTION } from './config.mjs';
import { frameCount } from './timeline.mjs';

export async function renderVideo(rec, timeline, video, onProgress = () => {}) {
  const output = path.join(rec.work, 'picture.mp4');
  const duration = timeline.reduce((sum, f) => sum + f.dur, 0);
  const count = frameCount(duration, video.fps);
  const trim = rec.sceneStart;
  const events = rec.events.map(e => ({ ...e, t: e.t - trim }));
  const browser = await chromium.launch({ headless: true });
  let encoder;
  try {
    const page = await browser.newPage({ viewport: video.viewport });
    await page.setContent('<!doctype html><canvas></canvas>');
    await page.addScriptTag({ content: fs.readFileSync(resolvePath('src/overlay.js'), 'utf8') });
    await page.evaluate(scene => window.setScene(scene), { events, ...video.viewport, motion: video.motion ?? MOTION });
    encoder = spawn(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(video.fps), '-vcodec', 'png', '-i', '-',
      '-an', '-c:v', 'libx264', '-crf', String(video.crf), '-preset', 'medium', '-pix_fmt', 'yuv420p', '-threads', '4', output], { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '', failure;
    encoder.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-16000); });
    encoder.stdin.on('error', error => { failure = error; });
    const finished = new Promise(resolve => {
      encoder.once('error', error => { failure = error; resolve(null); });
      encoder.once('close', code => resolve(code));
    });
    let index = 0, until = timeline[0].dur, previousFile;
    for (let frame = 0; frame < count; frame++) {
      const seconds = frame / video.fps;
      while (index + 1 < timeline.length && seconds + 1e-9 >= until) until += timeline[++index].dur;
      const file = timeline[index].file;
      const source = file === previousFile ? null : `data:image/${path.extname(file) === '.png' ? 'png' : 'jpeg'};base64,${fs.readFileSync(file).toString('base64')}`;
      previousFile = file;
      const png = await page.evaluate(args => window.renderFrame(args), { source, t: seconds * 1000 });
      if (failure) throw failure;
      if (!encoder.stdin.write(Buffer.from(png, 'base64'))) await once(encoder.stdin, 'drain');
      if (frame % video.fps === 0) onProgress(frame, count);
    }
    encoder.stdin.end();
    const status = await finished;
    if (status !== 0 || failure) throw new Error(`Video render failed: ${stderr || failure?.message}`);
    onProgress(count, count);
    return { file: output, duration: count / video.fps };
  } finally {
    if (encoder && encoder.exitCode === null) encoder.kill('SIGKILL');
    await browser.close();
  }
}
