(() => {
  const canvas = document.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
  const ease = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  let image, width, height, motion, pointers, cameras, clicks, texts;
  const fade = (age, duration) => duration === 0 ? 1 : ease(age / duration);
  window.setScene = scene => {
    ({ width, height, motion } = scene);
    canvas.width = width; canvas.height = height;
    pointers = scene.events.filter(e => e.type === 'pointer');
    cameras = scene.events.filter(e => e.type === 'camera');
    clicks = scene.events.filter(e => e.type === 'click');
    texts = scene.events.filter(e => ['caption', 'title', 'outro'].includes(e.type));
  };

  function lines(text, maxWidth, font) {
    ctx.font = font;
    const result = [];
    for (const paragraph of String(text ?? '').split('\n')) {
      let line = '';
      for (const word of paragraph.split(/\s+/)) {
        const candidate = line ? line + ' ' + word : word;
        if (ctx.measureText(candidate).width <= maxWidth) { line = candidate; continue; }
        if (line) { result.push(line); line = ''; }
        for (const character of word) {
          if (ctx.measureText(line + character).width > maxWidth) { result.push(line); line = ''; }
          line += character;
        }
      }
      result.push(line.trimEnd());
    }
    return result;
  }

  window.renderFrame = async ({ source, t }) => {
    if (source) {
      image = new Image();
      image.src = source;
      await image.decode();
    }
    const unit = Math.min(width / 1920, height / 1080);
    const camera = cameras.findLast(e => e.t <= t && t < e.t + e.transition * 2 + e.hold);
    let scale = 1, left = 0, top = 0;
    if (camera) {
      const elapsed = t - camera.t;
      const amount = camera.transition === 0 ? 1 : Math.min(ease(elapsed / camera.transition), ease((camera.transition * 2 + camera.hold - elapsed) / camera.transition));
      scale = 1 + (camera.scale - 1) * amount;
      const finalLeft = clamp(camera.x - width / camera.scale * (camera.originX ?? 0.5), 0, width - width / camera.scale);
      const finalTop = clamp(camera.y - height / camera.scale / 2, 0, height - height / camera.scale);
      const ratio = camera.scale === 1 ? 0 : (1 - 1 / scale) / (1 - 1 / camera.scale);
      left = finalLeft * ratio; top = finalTop * ratio;
    }
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, left * image.width / width, top * image.height / height, image.width / scale, image.height / scale, 0, 0, width, height);

    const index = pointers.findLastIndex(e => e.t <= t);
    if (index >= 0) {
      const p = pointers[index], next = pointers[index + 1];
      const fraction = next ? clamp((t - p.t) / (next.t - p.t), 0, 1) : 0;
      const x = ((p.x + ((next?.x ?? p.x) - p.x) * fraction) - left) * scale;
      const y = ((p.y + ((next?.y ?? p.y) - p.y) * fraction) - top) * scale;
      for (const click of clicks.filter(e => e.t <= t && t - e.t < motion.ripple)) {
        const progress = (t - click.t) / motion.ripple;
        ctx.globalAlpha = 1 - progress;
        ctx.beginPath(); ctx.arc((click.x - left) * scale, (click.y - top) * scale, (8 + 32 * ease(progress)) * unit, 0, Math.PI * 2);
        ctx.strokeStyle = '#ff9b36'; ctx.lineWidth = 3 * unit; ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.save(); ctx.translate(x, y); ctx.scale(unit * 1.2, unit * 1.2);
      ctx.shadowColor = '#0008'; ctx.shadowBlur = 5;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 24); ctx.lineTo(6, 18); ctx.lineTo(10, 27); ctx.lineTo(14, 25); ctx.lineTo(10, 16); ctx.lineTo(19, 16); ctx.closePath();
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#171923'; ctx.lineWidth = 1.5; ctx.fill(); ctx.stroke(); ctx.restore();
    }
    const textEvent = texts.findLast(e => e.t <= t);
    if (textEvent?.type === 'caption') {
      const fontSize = Math.max(18, 28 * unit), font = `500 ${fontSize}px Arial, sans-serif`;
      const textLines = lines(textEvent.text, width * 0.75, font);
      const boxWidth = Math.min(width * 0.9, Math.max(...textLines.map(line => ctx.measureText(line).width)) + 52 * unit);
      const boxHeight = textLines.length * fontSize * 1.35 + 32 * unit;
      const alpha = fade(t - textEvent.t, motion.caption);
      const x = (width - boxWidth) / 2, y = height * 0.94 - boxHeight + (1 - alpha) * 20 * unit;
      ctx.globalAlpha = alpha; ctx.fillStyle = '#14151bea'; ctx.beginPath(); ctx.roundRect(x, y, boxWidth, boxHeight, 14 * unit); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      textLines.forEach((line, i) => ctx.fillText(line, width / 2, y + 16 * unit + i * fontSize * 1.35));
    }
    const titleFadeOut = textEvent?.fadeOut ?? motion.title;
    if (textEvent?.type === 'outro' || (textEvent?.type === 'title' && t < textEvent.t + textEvent.duration + titleFadeOut)) {
      const age = t - textEvent.t;
      ctx.globalAlpha = Math.min(fade(age, motion.title), fade(textEvent.duration + titleFadeOut - age, titleFadeOut));
      const gradient = ctx.createRadialGradient(width / 2, height * 0.4, 0, width / 2, height / 2, width * 0.7);
      gradient.addColorStop(0, '#2b3249'); gradient.addColorStop(1, '#10121b'); ctx.fillStyle = gradient; ctx.fillRect(0, 0, width, height);
      const fontSize = Math.max(28, 64 * unit), font = `700 ${fontSize}px Arial, sans-serif`;
      const heading = lines(textEvent.text, width * 0.84, font);
      ctx.font = font; ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      heading.forEach((line, i) => ctx.fillText(line, width / 2, height * 0.46 + (i - (heading.length - 1) / 2) * fontSize * 1.15));
      const subSize = Math.max(16, 26 * unit), subFont = `400 ${subSize}px Arial, sans-serif`;
      const subtitle = lines(textEvent.sub, width * 0.8, subFont);
      ctx.font = subFont; ctx.fillStyle = '#c4cbde';
      subtitle.forEach((line, i) => ctx.fillText(line, width / 2, height * 0.46 + heading.length * fontSize * 0.6 + 32 * unit + i * subSize * 1.4));
    }
    ctx.globalAlpha = 1;
    return canvas.toDataURL('image/png').split(',')[1];
  };
})();
