export function frameTimeline(frames, t0, endTs) {
  if (!frames.length) throw new Error('No captured frames');
  if (![t0, endTs, ...frames.map(f => f.ts)].every(Number.isFinite)) throw new Error('Invalid frame timestamp');
  const end = Math.max(endTs, t0 + 1);
  const ordered = [...new Map([...frames].sort((a, b) => a.ts - b.ts).map(f => [f.ts, f])).values()];
  const start = Math.max(0, ordered.findLastIndex(f => f.ts <= t0));
  const used = ordered.slice(start).filter((f, i) => i === 0 || f.ts < end);
  return used.map((f, i) => {
    const from = i === 0 ? t0 : Math.max(f.ts, t0);
    const to = i + 1 < used.length ? used[i + 1].ts : end;
    return { file: f.file, dur: Math.max(to - from, 1) / 1000 };
  });
}

export function concatList(timeline) {
  const quote = file => file.replaceAll("'", "'\\''");
  // Image demuxers default to 1/25 time bases, which destroys 60 fps timestamps.
  const entry = file => [`file '${quote(file)}'`, 'option framerate 1000'];
  return ['ffconcat version 1.0', ...timeline.flatMap(f => [...entry(f.file), `duration ${f.dur.toFixed(6)}`]),
    ...entry(timeline.at(-1).file), ''].join('\n');
}

export const frameCount = (duration, fps) => Math.max(1, Math.ceil(duration * fps - 1e-7));
