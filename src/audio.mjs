import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import { resolvePath } from './config.mjs';

export function runFFmpeg(args) {
  const result = spawnSync(ffmpeg, ['-hide_banner', '-nostdin', ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (result.status !== 0) throw new Error('FFmpeg failed: ' + (result.error?.message || result.stderr));
  return result.stderr;
}

export function duckExpr(segments, duck, rampMs) {
  const r = Math.max(0.05, rampMs / 1000);
  const humps = segments.map(({ at, durMs }) => {
    const s = (at - r).toFixed(3), e = (at + durMs / 1000 + r).toFixed(3);
    return `clip(min((t-${s})/${r}\\,(${e}-t)/${r})\\,0\\,1)`;
  });
  return segments.length ? `1-${(1 - duck).toFixed(3)}*min(1\\,${humps.join('+')})` : '1';
}

export function measureLoudness(file, target = -16, peak = -1.5) {
  const stderr = runFFmpeg(['-i', file, '-vn', '-af', `loudnorm=I=${target}:TP=${peak}:LRA=7:print_format=json`, '-f', 'null', '-']);
  const json = stderr.match(/\{\s*"input_i"[\s\S]*?\}/)?.[0];
  if (!json) throw new Error('FFmpeg returned no loudness measurement');
  return JSON.parse(json);
}

export function normalizeAudio(input, output, { loudness = -16, truePeak = -1.5 } = {}) {
  const stats = measureLoudness(input, loudness, truePeak);
  const measurable = ['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset'].every(key => Number.isFinite(Number(stats[key])));
  const filter = measurable
    ? `loudnorm=I=${loudness}:TP=${truePeak}:LRA=7:measured_I=${stats.input_i}:measured_TP=${stats.input_tp}:measured_LRA=${stats.input_lra}:measured_thresh=${stats.input_thresh}:offset=${stats.target_offset}:linear=true`
    : 'anull';
  runFFmpeg(['-y', '-loglevel', 'error', '-i', input, '-af', filter, '-ar', '48000', '-c:a', 'pcm_s24le', output]);
  return { before: stats, silent: !measurable };
}

export function buildAudio(rec, duration) {
  const { meta, voice, events, work } = rec;
  const settings = { normalize: true, loudness: -16, truePeak: -1.5, fadeIn: 0.35, fadeOut: 0.6, ...meta.audio };
  for (const [key, min, max] of [['loudness', -70, -5], ['truePeak', -9, 0], ['fadeIn', 0, 30], ['fadeOut', 0, 30]]) {
    if (!Number.isFinite(settings[key]) || settings[key] < min || settings[key] > max) throw new Error(`audio.${key} must be between ${min} and ${max}`);
  }
  const inputs = [], filters = [], labels = [];
  let index = 0;
  const input = file => {
    file = resolvePath(file);
    if (!fs.existsSync(file)) throw new Error('Audio file not found: ' + file);
    inputs.push('-i', file);
    return index++;
  };
  const volume = (value, fallback) => {
    const n = value ?? fallback;
    if (!Number.isFinite(n) || n < 0 || n > 4) throw new Error('Audio volume must be between 0 and 4');
    return n;
  };
  const at = event => Math.max(0, event.t - rec.sceneStart);
  const said = events.filter(e => e.type === 'voice').map(e => ({ ...e, at: at(e) / 1000 }));
  if (meta.music !== false) {
    const music = meta.music ?? {};
    inputs.push('-stream_loop', '-1');
    if (music.start != null) {
      if (!Number.isFinite(music.start) || music.start < 0) throw new Error('music.start must be nonnegative');
      inputs.push('-ss', String(music.start));
    }
    const n = input(music.file ?? 'assets/music.mp3');
    const duck = said.length ? `,volume='${duckExpr(said, voice.duck, voice.ramp)}':eval=frame` : '';
    const fadeIn = settings.fadeIn > 0 ? `,afade=t=in:d=${Math.min(duration, settings.fadeIn)}` : '';
    const fadeOut = settings.fadeOut > 0 ? `,afade=t=out:st=${Math.max(0, duration - settings.fadeOut)}:d=${Math.min(duration, settings.fadeOut)}` : '';
    filters.push(`[${n}:a]aformat=channel_layouts=stereo:sample_rates=48000,atrim=duration=${duration},asetpts=PTS-STARTPTS,volume=${volume(music.vol, 0.85)}${duck}${fadeIn}${fadeOut}[music]`);
    labels.push('[music]');
  }
  said.forEach((clip, i) => {
    const n = input(clip.file);
    filters.push(`[${n}:a]loudnorm=I=-18:TP=-3:LRA=7,aformat=channel_layouts=stereo:sample_rates=48000,adelay=${Math.round(clip.at * 1000)}:all=1,volume=${volume(voice.vol, 1)}[voice${i}]`);
    labels.push(`[voice${i}]`);
  });
  if (meta.sfx !== false) {
    const sfx = meta.sfx ?? {};
    for (const [type, defaultVolume] of [['click', 0.34], ['key', 0.17]]) {
      const sounds = events.filter(e => e.type === type);
      if (!sounds.length || sfx[type] === false) continue;
      const n = input(sfx[type] ?? `assets/${type}.wav`);
      filters.push(`[${n}:a]aformat=channel_layouts=stereo:sample_rates=48000,asplit=${sounds.length}${sounds.map((_, i) => `[${type}${i}]`).join('')}`);
      sounds.forEach((event, i) => {
        const label = `[${type}delay${i}]`;
        filters.push(`[${type}${i}]adelay=${Math.round(at(event))}:all=1,volume=${volume(sfx[type + 'Vol'], defaultVolume)}${label}`);
        labels.push(label);
      });
    }
  }
  if (!labels.length) return null;
  const mixed = path.join(work, 'mix.wav');
  filters.push(`${labels.join('')}amix=inputs=${labels.length}:normalize=0:dropout_transition=0,apad,atrim=duration=${duration},alimiter=limit=0.89:level=false:latency=true[mix]`);
  runFFmpeg(['-y', '-loglevel', 'error', ...inputs, '-filter_complex', filters.join(';'), '-map', '[mix]', '-ar', '48000', '-c:a', 'pcm_s24le', mixed]);
  if (!settings.normalize) return { file: mixed, settings };
  const normalized = path.join(work, 'master.wav');
  const measurement = normalizeAudio(mixed, normalized, settings);
  return { file: normalized, settings, ...measurement };
}
