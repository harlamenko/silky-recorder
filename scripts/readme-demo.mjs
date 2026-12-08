import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { record } from '../src/runner.mjs';
import { build } from '../src/build.mjs';
import { resolvePath } from '../src/config.mjs';

const scenario = {
  meta: {
    title: 'Добавление клиента',
    url: pathToFileURL(resolvePath('scenarios/demo/clients.html')).href,
    readyWhen: '#name',
    profile: 'studio',
    voice: {},
    music: { vol: 0.3 },
    out: process.argv[2] ?? 'out/readme-demo.mp4',
  },
  steps: [
    { type: 'title', text: 'Добавим нового клиента', sub: 'От первого клика до готовой записи',
      say: 'Покажем, как добавить нового клиента.' },
    { type: 'caption', text: 'Нажмите на поле имени', say: 'Нажмите на поле имени.' },
    { type: 'click', target: '#name' },
    { type: 'type', target: '#name', text: 'Мария Иванова', cps: 7,
      say: 'Введите имя и фамилию клиента.' },
    { type: 'caption', text: 'Нажмите "Добавить клиента"', say: 'Теперь нажмите кнопку "Добавить клиента".' },
    { type: 'hover', target: 'button', hold: 1500 },
    { type: 'click', target: 'button', readyWhen: '#result.success' },
    { type: 'caption', text: 'Клиент появился в списке', say: 'Готово. Мария появилась в списке клиентов.' },
    { type: 'zoom', target: '#clients .new', scale: 1.35 },
    { type: 'outro', text: 'Клиент добавлен', sub: 'Можно продолжить работу',
      say: 'Клиент добавлен. Можно продолжить работу.' },
  ],
};

let rec;
try {
  rec = await record(scenario, { onVoice: (done, total) => console.log(`Voice ${done}/${total}`) });
  const out = await build(rec, { onProgress: (done, total) => {
    if (done % 120 === 0 || done === total) console.log(`Render ${done}/${total}`);
  } });
  console.log(out);
} finally {
  if (rec) fs.rmSync(rec.work, { recursive: true, force: true });
}
