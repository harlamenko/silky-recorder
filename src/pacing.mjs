export function pacingConfig(meta) {
  const config = { mode: 'guided', wordsPerMinute: 140, charactersPerSecond: 15, beforeClick: 350, afterAction: 800, ...meta.pacing };
  if (!['guided', 'manual'].includes(config.mode)) throw new Error('pacing.mode must be guided or manual');
  for (const [key, min, max] of [['wordsPerMinute', 30, 400], ['charactersPerSecond', 3, 40], ['beforeClick', 0, 10000], ['afterAction', 0, 30000]]) {
    if (!Number.isFinite(config[key]) || config[key] < min || config[key] > max) throw new Error(`pacing.${key} must be between ${min} and ${max}`);
  }
  return config;
}

export function readingDuration(text, pacing, minimum = 2000) {
  if (pacing.mode === 'manual') return 0;
  const normalized = String(text ?? '').trim().replace(/\s+/gu, ' ');
  const characters = [...normalized].length;
  const words = normalized ? normalized.split(' ').length : 0;
  const reading = Math.max(characters / pacing.charactersPerSecond * 1000, words / pacing.wordsPerMinute * 60000);
  return Math.ceil(Math.max(minimum, 600 + reading));
}
