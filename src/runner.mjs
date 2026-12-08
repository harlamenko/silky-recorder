import fs from 'node:fs';
import { makeWorkdir, videoConfig } from './config.mjs';
import { authState } from './auth.mjs';
import { voiceConfig, narrationOf, prepareVoices } from './tts.mjs';
import { startCapture } from './capture.mjs';
import { pacingConfig, readingDuration } from './pacing.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const ease = t => t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
const TYPES = new Set(['title', 'outro', 'caption', 'say', 'move', 'click', 'type', 'zoom', 'scroll', 'hover', 'key', 'wait']);
const ACTIONS = new Set(['click', 'type', 'key', 'scroll']);

async function waitReady(page, condition) {
  if (!condition) return;
  if (typeof condition === 'string') await page.locator(condition).first().waitFor();
  else if (condition.selector) await page.locator(condition.selector).first().waitFor();
  else if (condition.text) await page.getByText(condition.text).first().waitFor();
  else throw new Error('readyWhen requires a selector or text');
}

function locatorFor(page, target) {
  if (typeof target === 'string') return page.locator(target).first();
  if (target?.css) return page.locator(target.css).nth(target.index ?? 0);
  if (target?.text) return page.getByText(target.text, { exact: !!target.exact }).first();
  if (target?.id) return page.locator(`[class*="id_${String(target.id).replaceAll('"', '\\"')}"]`).first();
  throw new Error('Invalid target: ' + JSON.stringify(target));
}

async function targetBox(page, target) {
  const locator = locatorFor(page, target);
  await locator.waitFor({ state: 'visible' });
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error('Target has no visible bounds: ' + JSON.stringify(target));
  return { locator, box };
}

async function move(page, target, duration, ctx) {
  if (ctx.video.reducedMotion) duration = 0;
  const { locator, box } = await targetBox(page, target);
  const dest = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const from = ctx.pointer;
  const start = performance.now();
  do {
    const progress = duration > 0 ? Math.min(1, (performance.now() - start) / duration) : 1;
    const p = ease(progress);
    ctx.pointer = { x: from.x + (dest.x - from.x) * p, y: from.y + (dest.y - from.y) * p };
    await page.mouse.move(ctx.pointer.x, ctx.pointer.y);
    ctx.mark('pointer', ctx.pointer);
    if (progress === 1) break;
    await sleep(1000 / ctx.video.fps);
  } while (true);
  return locator;
}

async function camera(page, step, hold, ctx) {
  const { box } = await targetBox(page, step.target);
  const requestedScale = step.scale ?? step.zoom ?? 1.4;
  if (!Number.isFinite(requestedScale) || requestedScale < 1 || requestedScale > 4) throw new Error('Zoom scale must be between 1 and 4');
  const originX = step.originX ?? 0.5;
  if (!Number.isFinite(originX) || originX <= 0 || originX >= 1) throw new Error('originX must be between 0 and 1');
  const { width, height } = ctx.video.viewport;
  const padding = Math.min(width, height) * 0.04;
  const scale = Math.max(1, Math.min(requestedScale, width * Math.min(originX, 1 - originX) / (box.width / 2 + padding), height / (box.height + padding * 2)));
  const transition = ctx.video.reducedMotion ? 0 : (step.transition ?? ctx.video.motion.camera);
  ctx.mark('camera', { x: box.x + box.width / 2, y: box.y + box.height / 2, scale, originX, transition, hold });
  await sleep(transition * 2 + hold);
}

async function runStep(page, step, ctx) {
  const startedAt = Date.now();
  const text = ctx.voice && narrationOf(step);
  const clip = text && ctx.clips.get(text);
  const sayMs = clip ? ctx.voice.lead + clip.durMs + ctx.voice.pad : 0;
  if (clip) ctx.mark('voice', { file: clip.file, durMs: clip.durMs }, ctx.voice.lead);
  const hold = fallback => Math.max(step.hold ?? fallback, sayMs);
  const guided = ctx.pacing.mode === 'guided';
  switch (step.type) {
    case 'title': case 'outro': {
      const reading = readingDuration([step.text, step.sub].filter(Boolean).join(' '), ctx.pacing, 3000);
      const duration = ctx.video.motion.title + Math.max(hold(2600), reading);
      const fadeOut = step.type === 'outro' ? 0 : ctx.video.motion.title;
      ctx.mark(step.type, { text: step.text, sub: step.sub ?? '', duration, fadeOut });
      await sleep(duration + fadeOut);
      break;
    }
    case 'caption': {
      ctx.mark('caption', { text: step.text });
      const reading = Math.max(step.read ?? (guided ? 0 : 2600), readingDuration(step.text, ctx.pacing), sayMs);
      await sleep(ctx.video.motion.caption + reading);
      break;
    }
    case 'say': await sleep(hold(0)); break;
    case 'move': await move(page, step.target, step.dur ?? 800, ctx); break;
    case 'click': {
      const locator = await move(page, step.target, step.move ?? 900, ctx);
      await locator.click({ trial: true });
      if (guided) await sleep(ctx.pacing.beforeClick);
      const box = await locator.boundingBox();
      if (!box) throw new Error('Click target disappeared');
      ctx.pointer = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      ctx.mark('pointer', ctx.pointer);
      ctx.mark('click', ctx.pointer);
      await locator.click();
      break;
    }
    case 'type': {
      const locator = await move(page, step.target, step.move ?? 700, ctx);
      await locator.focus();
      const cps = step.cps ?? 4;
      if (!Number.isFinite(cps) || cps <= 0) throw new Error('cps must be positive');
      for (const ch of String(step.text)) {
        ctx.mark('key');
        await page.keyboard.type(ch);
        await sleep(1000 / cps);
      }
      break;
    }
    case 'zoom': await camera(page, step, Math.max(hold(3000), guided ? 2500 : 0), ctx); break;
    case 'scroll': {
      const locator = locatorFor(page, step.target);
      await locator.waitFor({ state: 'visible' });
      await locator.evaluate((el, options) => el.scrollIntoView(options), {
        block: step.block ?? 'start', behavior: ctx.video.reducedMotion ? 'instant' : 'smooth',
      });
      await locator.evaluate(el => new Promise(resolve => {
        let previous = el.getBoundingClientRect().top, stable = 0;
        const started = performance.now();
        function tick() {
          const top = el.getBoundingClientRect().top;
          stable = Math.abs(top - previous) < 0.1 ? stable + 1 : 0;
          previous = top;
          if (stable >= 8 || performance.now() - started > 3000) resolve();
          else requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      }));
      break;
    }
    case 'hover':
      await move(page, step.target, step.move ?? 1000, ctx);
      if (step.zoom) await camera(page, step, Math.max(hold(2600), guided ? 2500 : 0), ctx);
      else await sleep(Math.max(hold(2600), guided ? 1500 : 0));
      break;
    case 'key': ctx.mark('key'); await page.keyboard.press(step.key ?? 'Enter'); break;
    case 'wait': await sleep(step.ms ?? 1000); break;
  }
  await waitReady(page, step.readyWhen);
  const after = Math.max(step.after ?? 0, guided && ACTIONS.has(step.type) ? ctx.pacing.afterAction : 0);
  if (after) await sleep(after);
  const left = sayMs - (Date.now() - startedAt);
  if (left > 0) await sleep(left);
}

export async function record(scenario, opts = {}) {
  if (!scenario?.meta?.url || !Array.isArray(scenario.steps)) throw new Error('Scenario requires meta.url and steps');
  for (const [i, step] of scenario.steps.entries()) {
    if (!TYPES.has(step.type)) throw new Error(`Unknown step ${i + 1}: ${step.type}`);
    for (const name of ['hold', 'read', 'move', 'dur', 'transition', 'after', 'ms']) {
      if (step[name] != null && (!Number.isFinite(step[name]) || step[name] < 0)) throw new Error(`Invalid ${name} in step ${i + 1}`);
    }
  }
  const meta = scenario.meta, video = videoConfig(meta), voice = voiceConfig(meta), pacing = pacingConfig(meta);
  let clips = new Map();
  if (voice) {
    const result = await prepareVoices(scenario, voice, (done, total) => opts.onVoice?.(done, total));
    clips = result.clips;
    opts.onVoiceDone?.(result);
  }
  const state = await authState(meta);
  const work = makeWorkdir();
  const { chromium } = await import('playwright');
  let browser, stopCapture, succeeded = false;
  try {
    browser = await chromium.launch({ headless: !opts.headed, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });
    const context = await browser.newContext({ viewport: video.viewport, deviceScaleFactor: video.capture.scale,
      reducedMotion: video.reducedMotion ? 'reduce' : 'no-preference', ...(state ? { storageState: state } : {}) });
    context.setDefaultTimeout(meta.timeout ?? 15000);
    await context.addInitScript(hide => {
      const install = () => {
        const style = document.createElement('style');
        style.textContent = '*{cursor:none!important}' + hide.map(selector => `${selector}{display:none!important}`).join('');
        document.documentElement.appendChild(style);
      };
      if (document.documentElement) install();
      else document.addEventListener('DOMContentLoaded', install, { once: true });
    }, meta.hide ?? []);
    const page = await context.newPage();
    await page.goto(meta.url, { waitUntil: 'load', timeout: 45000 });
    await waitReady(page, meta.readyWhen);
    await page.evaluate(() => document.fonts.ready);
    await sleep(meta.settle ?? 800);
    const recStart = Date.now();
    stopCapture = await startCapture(page, work, video);
    await sleep(100);
    const sceneStart = Date.now() - recStart;
    const events = [];
    const mark = (type, extra = {}, offset = 0) => events.push({ type, t: Date.now() - recStart + offset, ...extra });
    const ctx = { mark, voice, clips, video, pacing, pointer: { x: video.viewport.width / 2, y: video.viewport.height * 0.55 } };
    await page.mouse.move(ctx.pointer.x, ctx.pointer.y);
    mark('pointer', ctx.pointer);
    for (const [i, step] of scenario.steps.entries()) {
      if (opts.verbose) console.log(`  ${i + 1}. ${step.type}`);
      try { await runStep(page, step, ctx); }
      catch (error) { throw new Error(`Step ${i + 1} (${step.type}): ${error.message}`, { cause: error }); }
    }
    const capEnd = Date.now();
    const frames = await stopCapture();
    stopCapture = null;
    succeeded = true;
    return { frames, recStart, capEnd, events, sceneStart, totalMs: capEnd - recStart, work, meta, voice };
  } finally {
    if (stopCapture) await stopCapture().catch(() => {});
    if (browser) await browser.close();
    if (!succeeded) fs.rmSync(work, { recursive: true, force: true });
  }
}
