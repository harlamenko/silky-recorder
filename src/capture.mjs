import fs from 'node:fs';
import path from 'node:path';

export async function startCapture(page, work, video) {
  const cdp = await page.context().newCDPSession(page);
  if (video.capture.scale !== 1) {
    // Screencast ignores DPR alone; its viewport scale must also be explicit.
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      ...video.viewport, deviceScaleFactor: video.capture.scale, mobile: false,
      viewport: { x: 0, y: 0, ...video.viewport, scale: video.capture.scale },
    });
  }
  const frames = [], writes = new Set();
  let failure, seq = 0;
  let firstFrame;
  const first = new Promise(resolve => { firstFrame = resolve; });
  cdp.on('Page.screencastFrame', ev => {
    const file = path.join(work, `f${String(seq++).padStart(6, '0')}.${video.capture.format}`);
    frames.push({ file, ts: ev.metadata.timestamp * 1000 });
    firstFrame();
    const write = fs.promises.writeFile(file, Buffer.from(ev.data, 'base64'))
      .catch(e => { failure ??= e; }).finally(() => writes.delete(write));
    writes.add(write);
    cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(e => { failure ??= e; });
  });
  await cdp.send('Page.startScreencast', {
    format: video.capture.format,
    ...(video.capture.format === 'jpeg' ? { quality: video.capture.quality } : {}),
    maxWidth: video.viewport.width * video.capture.scale,
    maxHeight: video.viewport.height * video.capture.scale, everyNthFrame: 1,
  });
  let timer;
  try {
    await Promise.race([first, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Timed out waiting for the first captured frame')), 15000);
    })]);
  } finally {
    clearTimeout(timer);
  }
  return async () => {
    try {
      await cdp.send('Page.stopScreencast');
      await Promise.all([...writes]);
      if (failure) throw failure;
      if (!frames.length) throw new Error('Browser returned no captured frames');
      return frames;
    } finally {
      await cdp.detach();
    }
  };
}
