import fs from 'node:fs';
import path from 'node:path';
import { resolvePath, ensureDir, videoConfig } from './config.mjs';
import { frameTimeline, concatList, frameCount } from './timeline.mjs';
import { renderVideo } from './render.mjs';
import { buildAudio, measureLoudness, runFFmpeg } from './audio.mjs';

export { frameTimeline } from './timeline.mjs';
export { duckExpr } from './audio.mjs';

export async function build(rec, opts = {}) {
  const video = videoConfig(rec.meta);
  const timeline = frameTimeline(rec.frames, rec.recStart + rec.sceneStart, rec.capEnd);
  const out = resolvePath(rec.meta.out ?? `out/${opts.name ?? 'tutorial'}.mp4`);
  ensureDir(path.dirname(out));
  let picture;
  if (rec.events.some(e => ['pointer', 'camera', 'caption', 'title', 'outro'].includes(e.type))) {
    picture = await renderVideo(rec, timeline, video, opts.onProgress);
  } else {
    const list = path.join(rec.work, 'frames.ffconcat');
    fs.writeFileSync(list, concatList(timeline));
    const file = path.join(rec.work, 'picture.mp4');
    const duration = frameCount(timeline.reduce((sum, f) => sum + f.dur, 0), video.fps) / video.fps;
    runFFmpeg(['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-vf', `fps=${video.fps},scale=${video.viewport.width}:${video.viewport.height},format=yuv420p`,
      '-t', String(duration), '-c:v', 'libx264', '-crf', String(video.crf), '-preset', 'medium', '-threads', '4', file]);
    picture = { file, duration };
  }
  const audio = buildAudio(rec, picture.duration);
  const temporary = path.join(path.dirname(out), `.${path.basename(out)}.${process.pid}.tmp.mp4`);
  try {
    const mux = (gain = 0) => runFFmpeg(['-y', '-loglevel', 'error', '-i', picture.file, ...(audio ? ['-i', audio.file] : []), '-map', '0:v:0',
      ...(audio ? ['-map', '1:a:0', '-af', `volume=${gain}dB`, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000'] : ['-an']),
      '-c:v', 'copy', '-t', String(picture.duration), '-movflags', '+faststart', temporary]);
    let measured = null, gain = 0;
    for (let attempt = 0; attempt < 4; attempt++) {
      mux(gain);
      measured = audio ? measureLoudness(temporary, audio.settings.loudness, audio.settings.truePeak) : null;
      if (!audio?.settings.normalize || audio.silent || Number(measured.input_tp) <= audio.settings.truePeak) break;
      // AAC peak overshoot changes with bit allocation, so correction is measured again.
      if (attempt === 3) throw new Error(`Encoded audio peak ${measured.input_tp} exceeds ${audio.settings.truePeak} dBTP`);
      gain -= Math.max(0.5, Number(measured.input_tp) - audio.settings.truePeak + 0.35);
    }
    const report = { viewport: video.viewport, capture: video.capture, fps: video.fps, crf: video.crf, duration: picture.duration,
      capturedFrames: rec.frames.length, timelineFrames: timeline.length, audio: measured ? {
        channels: 2, loudness: Number(measured.input_i), truePeak: Number(measured.input_tp), range: Number(measured.input_lra),
        target: audio.settings.normalize ? audio.settings.loudness : null,
        peakCorrectionDb: gain,
        silent: measured.input_i === '-inf',
      } : null };
    fs.renameSync(temporary, out);
    fs.writeFileSync(out + '.quality.json', JSON.stringify(report, null, 2) + '\n');
    return out;
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}
