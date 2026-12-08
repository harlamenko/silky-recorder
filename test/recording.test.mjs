import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { record } from '../src/runner.mjs';

test('real hover activates CSS and the camera leaves fixed elements in place', async () => {
  const seen = new Set();
  const server = http.createServer((req, res) => {
    if (req.url !== '/') { seen.add(req.url); res.end('ok'); return; }
    res.setHeader('Content-Type', 'text/html');
    res.end(`<style>body{height:2000px;margin:0}header{position:fixed;top:0;right:0;width:100px;height:40px}button{margin:100px}button:hover{background:rgb(255,0,0)}</style>
      <header>Fixed</header><button>Hover me</button><input id="typing"><script>
      const button = document.querySelector('button');
      button.addEventListener('mouseenter', () => {
        if (getComputedStyle(button).backgroundColor === 'rgb(255, 0, 0)') fetch('/hover');
      });
      document.querySelector('input').addEventListener('keydown', () => fetch('/keydown'));
      setInterval(() => {
        const box = document.querySelector('header').getBoundingClientRect();
        if (box.top !== 0 || box.right !== innerWidth) fetch('/displaced');
      }, 50);
      </script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let rec;
  try {
    rec = await record({ meta: { url: `http://127.0.0.1:${server.address().port}`, readyWhen: 'button', settle: 0 }, steps: [
      { type: 'hover', target: { text: 'Hover me', exact: true }, move: 100, hold: 100 },
      { type: 'type', target: '#typing', text: 'A', move: 0, cps: 100 },
      { type: 'zoom', target: 'button', scale: 1.5, hold: 100 },
    ] });
    assert.ok(seen.has('/hover'), 'the page must receive real hover, including CSS');
    assert.ok(seen.has('/keydown'), 'typing must reach keyboard handlers, not only input listeners');
    assert.ok(!seen.has('/displaced'), 'camera must not transform the live DOM');
    assert.ok(rec.events.some(e => e.type === 'camera' && e.scale > 1));
  } finally {
    if (rec) fs.rmSync(rec.work, { recursive: true, force: true });
    await new Promise(resolve => server.close(resolve));
  }
});

test('invalid steps fail before opening a browser', async () => {
  await assert.rejects(record({ meta: { url: 'about:blank' }, steps: [{ type: 'typo' }] }), /Unknown step 1/);
});

test('a failed click aborts recording and cleans its temporary capture', async t => {
  const captures = [];
  const mkdtemp = fs.mkdtempSync;
  t.mock.method(fs, 'mkdtempSync', (prefix, ...rest) => {
    const directory = mkdtemp(prefix, ...rest);
    if (String(prefix).endsWith('silky-')) captures.push(directory);
    return directory;
  });
  await assert.rejects(record({ meta: { url: 'data:text/html,<button>Present</button>', readyWhen: 'button', settle: 0, timeout: 150 },
    steps: [{ type: 'click', target: '#missing', move: 0 }] }), /Step 1 \(click\)/);
  assert.equal(captures.length, 1);
  assert.ok(!fs.existsSync(captures[0]));
});

test('studio captures physical 2x pixels while clicks and navigation keep CSS coordinates', async () => {
  const seen = new Set();
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    if (req.url === '/') res.end('<a style="position:fixed;right:0;bottom:0" href="/next">Next</a>');
    else if (req.url === '/next') res.end('<button style="position:fixed;right:0;bottom:0" onclick="fetch(`/clicked?width=${innerWidth}&height=${innerHeight}`)">Click</button>');
    else { seen.add(req.url); res.end('ok'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let rec;
  try {
    rec = await record({ meta: { url: `http://127.0.0.1:${server.address().port}`, readyWhen: 'a', settle: 0, profile: 'studio', viewport: { width: 320, height: 180 } },
      steps: [{ type: 'click', target: 'a', move: 50 }, { type: 'click', target: 'button', move: 50, after: 100 }] });
    assert.ok(seen.has('/clicked?width=320&height=180'));
    for (const frame of rec.frames) {
      const png = fs.readFileSync(frame.file);
      assert.equal(png.readUInt32BE(16), 640);
      assert.equal(png.readUInt32BE(20), 360);
    }
  } finally {
    if (rec) fs.rmSync(rec.work, { recursive: true, force: true });
    await new Promise(resolve => server.close(resolve));
  }
});
