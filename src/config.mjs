import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Единый размер кадра: вьюпорт браузера, скринкаст и финальное видео.
export const VIEWPORT = { width: 1920, height: 1080 };
export const MOTION = { camera: 650, caption: 420, title: 500, ripple: 550 };

const PROFILES = {
  draft: { format: 'jpeg', quality: 80, scale: 1, crf: 23, fps: 30 },
  standard: { format: 'jpeg', quality: 95, scale: 1, crf: 18, fps: 60 },
  studio: { format: 'png', scale: 2, crf: 16, fps: 60 },
};

export function videoConfig(meta) {
  const profile = PROFILES[meta.profile ?? 'standard'];
  if (!profile) throw new Error('Unknown video profile: ' + meta.profile);
  const viewport = { ...VIEWPORT, ...meta.viewport };
  const capture = { format: profile.format, quality: profile.quality, scale: profile.scale, ...meta.capture };
  const fps = meta.fps ?? profile.fps;
  const crf = meta.video?.crf ?? profile.crf;
  for (const n of Object.values(viewport)) {
    if (!Number.isInteger(n) || n < 64 || n > 3840 || n % 2) throw new Error('Viewport dimensions must be even integers between 64 and 3840');
  }
  if (!Number.isInteger(fps) || fps < 1 || fps > 60) throw new Error('fps must be an integer between 1 and 60');
  if (!['jpeg', 'png'].includes(capture.format)) throw new Error('capture.format must be jpeg or png');
  if (![1, 2].includes(capture.scale)) throw new Error('capture.scale must be 1 or 2');
  if (capture.quality != null && (!Number.isFinite(capture.quality) || capture.quality < 0 || capture.quality > 100)) throw new Error('capture.quality must be between 0 and 100');
  if (!Number.isFinite(crf) || crf < 0 || crf > 51) throw new Error('video.crf must be between 0 and 51');
  const motion = Object.fromEntries(Object.entries(MOTION).map(([key, value]) => [key, meta.reducedMotion ? 0 : value]));
  return { viewport, capture, fps, crf, motion, reducedMotion: !!meta.reducedMotion };
}

// ~/x -> $HOME/x ; относительные -> от корня репо ; абсолютные как есть
export function resolvePath(p, base = ROOT) {
  if (!p) return p;
  if (p.startsWith('~')) return path.join(os.homedir(), p.slice(1));
  if (path.isAbsolute(p)) return p;
  return path.resolve(base, p);
}

// временная рабочая папка (кросс-платформенно, чистится вызывающим)
export function makeWorkdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'silky-'));
}

export function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}
