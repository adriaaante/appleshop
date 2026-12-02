// Пост в канал магазина о том, что изменилось в каталоге с прошлого запуска: снижения цен и новинки.
// Запускается после build. Нужны KNOPOCHKI_TELEGRAM_BOT_TOKEN и KNOPOCHKI_CHANNEL (@username или id канала,
// бот — админ с правом публикации). Без них — молча ничего не делает. Что уже объявлено, помнит data/announced.json.
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { variantParts, regionLabel } from '../src/render.mjs';

const run = promisify(execFile);
const root = new URL('..', import.meta.url);
const read = async (p, fallback) => JSON.parse(await readFile(new URL(p, root), 'utf8').catch(() => fallback));

const token = process.env.KNOPOCHKI_TELEGRAM_BOT_TOKEN;
const channel = process.env.KNOPOCHKI_CHANNEL;
const config = await read('site.config.json');
const { products } = await read('data/catalog.json');
const state = await read('data/announced.json', '{"prices":{}}');
const first = !Object.keys(state.prices).length;

const nf = new Intl.NumberFormat('ru-RU');
const rub = (n) => `${nf.format(n)} ₽`;
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const site = (process.env.KNOPOCHKI_SITE_URL || config.siteUrl || '').replace(/\/$/, '');
const line = (p) => {
  const name = `${p.model}${variantParts(p.variant).length ? ', ' + variantParts(p.variant).join(', ') : ''}${p.regions.length ? ` (${regionLabel(p.regions)})` : ''}`;
  return site ? `<a href="${site}/p/${p.modelSlug}/">${esc(name)}</a>` : esc(name);
};

const live = products.filter((p) => p.inStock && !p.suspect);
const drops = live.filter((p) => state.prices[p.id] && p.price < state.prices[p.id]).sort((a, b) => (state.prices[b.id] - b.price) - (state.prices[a.id] - a.price));
const fresh = live.filter((p) => !(p.id in state.prices));

const was = { ...state.prices }; // цены прошлого запуска — для зачёркнутых в посте
// Новые цены запоминаем всегда; первый запуск только запоминает — иначе выйдет пост на 300 «новинок».
for (const p of live) state.prices[p.id] = p.price;
for (const id of Object.keys(state.prices)) if (!live.some((p) => p.id === id)) delete state.prices[id];
await writeFile(new URL('data/announced.json', root), JSON.stringify(state) + '\n');

if (first) {
  console.log('announce: первый запуск — запомнил цены, пост не отправляю');
  process.exit(0);
}
if (!drops.length && !fresh.length) {
  console.log('announce: изменений нет');
  process.exit(0);
}

const parts = [];
if (drops.length) {
  parts.push(`<b>Цены ниже 📉</b>\n` + drops.slice(0, 8).map((p) => `• ${line(p)} — <b>${rub(p.price)}</b> <s>${rub(was[p.id])}</s>`).join('\n'));
}
if (fresh.length) {
  const byModel = new Map();
  for (const p of fresh) byModel.set(p.modelSlug, [...(byModel.get(p.modelSlug) || []), p]);
  parts.push(`<b>Новое в каталоге ✨</b>\n` + [...byModel.values()].slice(0, 8).map((ps) => {
    const min = Math.min(...ps.map((p) => p.price));
    const name = site ? `<a href="${site}/p/${ps[0].modelSlug}/">${esc(ps[0].model)}</a>` : esc(ps[0].model);
    return `• ${name} — ${ps.length > 1 ? 'от ' : ''}<b>${rub(min)}</b>`;
  }).join('\n'));
}
const tail = `\n\nВесь каталог с актуальными ценами${site ? ` — ${site}` : ' — на сайте «Кнопочки»'}.\nЗаказ и вопросы — @${config.contacts.telegram}`;
const text = parts.join('\n\n') + tail;

if (!token || !channel) {
  console.log('announce: нет KNOPOCHKI_TELEGRAM_BOT_TOKEN или KNOPOCHKI_CHANNEL — пост не отправлен:\n' + text);
  process.exit(0);
}
const body = JSON.stringify({ chat_id: channel, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
const { stdout } = await run('curl', ['-sS', '-m', '30', '-H', 'Content-Type: application/json', '-d', body, `https://api.telegram.org/bot${token}/sendMessage`]);
const res = JSON.parse(stdout);
if (!res.ok) throw new Error(`sendMessage: ${res.description}`);
console.log(`announce: пост отправлен (${drops.length} снижений, ${fresh.length} новых позиций)`);
