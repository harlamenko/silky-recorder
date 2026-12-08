import fs from 'node:fs';
import { record } from '../src/runner.mjs';
import { build } from '../src/build.mjs';
import { resolvePath } from '../src/config.mjs';

const profile = process.argv[2] ?? 'standard';
const out = resolvePath(process.argv[3] ?? `out/quality-${profile}.mp4`);
const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;background:#edf1f7;color:#172333;font:24px Arial,sans-serif}
header{height:100px;position:fixed;inset:0 0 auto;background:white;border-bottom:1px solid #cbd4e2;padding:32px 64px;font-weight:bold}
main{margin:170px auto;width:calc(100% - 160px);max-width:1400px}h1{font-size:46px;margin-bottom:12px}.note{color:#53637a}
.card{background:white;border:1px solid #cbd4e2;border-radius:20px;padding:44px;margin-top:40px;box-shadow:0 16px 40px #15345b0a}
label{display:block;font-size:22px;margin-bottom:18px}input{font:26px Arial;padding:20px;border:1px solid #8291a8;border-radius:10px;width:65%}
button{font:bold 24px Arial;background:#155ac3;color:white;padding:22px 38px;border:0;border-radius:10px;margin-left:18px}
button:hover{background:#103e89}button:focus-visible,input:focus-visible{outline:3px solid #d98500;outline-offset:4px}
#result{display:block;width:fit-content;margin-top:24px;color:#216d3d;min-height:30px}.small{font-size:18px;color:#53637a;line-height:1.6}
</style><header>silky-recorder / Проверка качества</header><main><h1>Управление клиентами</h1><p class="note">Запись настоящих действий. Оформление после записи.</p>
<div class="card"><label for="name">Имя клиента</label><input id="name" placeholder="Введите имя"><button onclick="document.querySelector('#result').textContent='Клиент сохранён'">Сохранить</button><div id="result" role="status"></div><p class="small">Мелкий текст для проверки резкости: Ёжик, подъезд, скидка 15%, заказ № 1250.<br>Тонкие границы и кириллица остаются читаемыми при увеличении.</p></div></main></html>`;
const scenario = { meta: { url: 'data:text/html,' + encodeURIComponent(html), readyWhen: '#name', settle: 100, profile, out }, steps: [
  { type: 'title', text: 'Добавление клиента', sub: 'Введите имя и сохраните запись' },
  { type: 'caption', text: 'Добавим нового клиента' },
  { type: 'click', target: '#name', move: 650 },
  { type: 'type', target: '#name', text: 'Мария', move: 0, cps: 8 },
  { type: 'hover', target: 'button', move: 650, hold: 1500 },
  { type: 'click', target: 'button', move: 0, readyWhen: { text: 'Клиент сохранён' } },
  { type: 'caption', text: 'Клиент сохранён' },
  { type: 'zoom', target: '#result', scale: 1.5 },
  { type: 'outro', text: 'Клиент сохранён', sub: 'Можно перейти к следующей записи' },
] };
if (process.argv.includes('--voice')) {
  scenario.meta.voice = { name: 'ru-RU-SvetlanaNeural' };
  for (const step of scenario.steps) step.say = false;
  scenario.steps.find(step => step.type === 'click' && step.target === 'button').say = 'Клиент сохранён.';
}
let rec;
const start = performance.now();
try {
  rec = await record(scenario);
  const captureMs = performance.now() - start;
  await build(rec, { onProgress: (done, total) => { if (done % 120 === 0 || done === total) console.log(`Render ${done}/${total}`); } });
  console.log(JSON.stringify({ out, profile, captureMs, totalMs: performance.now() - start, frames: rec.frames.length }));
} finally {
  if (rec) fs.rmSync(rec.work, { recursive: true, force: true });
}
