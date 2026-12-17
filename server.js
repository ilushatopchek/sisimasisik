// Wary — сервер: токен-вход, ID, онлайн-комната, рынок, Telegram-бот (админ-панель).
// Переменные в Railway (Variables): BOT_TOKEN — токен бота от @BotFather
//   DATA_DIR — папка для данных (если подключишь Volume, например /data). По умолчанию ./data
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ADMINS = [8231559792, 8919332854];            // Telegram ID админов (панель в боте)
const ADMIN_TG = ADMINS[0];
const CHEAT_TOKENS = ['7XFPN6'];                    // токены с чит-панелью
const SKINS = [["ak", "Redline"], ["ak", "Asiimov"], ["ak", "Vulcan"], ["ak", "Fire Serpent"], ["ak", "Neon Revolution"], ["ak", "Bloodsport"], ["ak", "Jaguar"], ["ak", "Case Hardened"], ["m4", "Asiimov"], ["m4", "Howl"], ["m4", "Hyper Beast"], ["m4", "Desolate Space"], ["m4", "Neo-Noir"], ["m4", "Bullet Rain"], ["m4", "Dragon King"], ["awp", "Dragon Lore"], ["awp", "Asiimov"], ["awp", "Hyper Beast"], ["awp", "Lightning Strike"], ["awp", "Neo-Noir"], ["awp", "Redline"], ["awp", "Medusa"], ["awp", "Graphite"], ["deagle", "Blaze"], ["deagle", "Hypnotic"], ["deagle", "Printstream"], ["deagle", "Golden Koi"], ["deagle", "Oxide Blaze"], ["deagle", "Code Red"], ["usp", "Kill Confirmed"], ["usp", "Neo-Noir"], ["usp", "Orion"], ["usp", "Caiman"], ["usp", "Cortex"], ["usp", "Dark Water"], ["p250", "Asiimov"], ["p250", "Whiteout"], ["p250", "Sand Dune"], ["p250", "Muertos"], ["p250", "Steel Disruption"], ["g22", "Royal Blue"], ["tec9", "Fuel Injector"], ["tec9", "Isaac"], ["fiveseven", "Monkey Business"], ["fiveseven", "Hyper Beast"], ["fal", "Hunting"], ["famas", "Roll Cage"], ["mp7", "Nemesis"], ["ump45", "Primal Saber"], ["akr12", "Vulcan"], ["m40", "Fever Dream"], ["knife", "Fade"], ["knife", "Doppler"], ["knife", "Tiger Tooth"], ["knife", "Marble Fade"], ["knife", "Crimson Web"], ["knife", "Case Hardened"], ["knife", "Slaughter"], ["knife", "Ultraviolet"], ["knife", "Autotronic"], ["knife", "Lore"]];   // [оружие, скин] — как в игре
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PORT = process.env.PORT || 3000;

/* ---------- база (JSON-файл) ---------- */
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_FILE = path.join(DATA_DIR, 'db.json');
let db = { nextId: 10000001, users: {}, lots: [], lotSeq: 1 };
try { db = Object.assign(db, JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))); } catch (e) {}
if (!db.promos) db.promos = {};
let dirty = false;
const touch = () => { dirty = true; };
function flush() {
  if (!dirty) return; dirty = false;
  try { fs.writeFileSync(DB_FILE + '.tmp', JSON.stringify(db)); fs.renameSync(DB_FILE + '.tmp', DB_FILE); }
  catch (e) { console.error('save error', e.message); dirty = true; }
}
setInterval(flush, 2000);
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { flush(); process.exit(0); });

/* ---------- аккаунты ---------- */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // без путаницы 0/O и 1/I
const newToken = () => {
  let t;
  do { t = Array.from(crypto.randomBytes(6), b => ALPHABET[b % ALPHABET.length]).join(''); } while (db.users[t]);
  return t;
};
const normTok = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
const ID_RE = /^[A-Za-z0-9_]{3,12}$/;
const byId = id => Object.entries(db.users).find(([, u]) => u.id.toLowerCase() === String(id).toLowerCase());
function issueToken(tg) {
  let t = Object.keys(db.users).find(k => db.users[k].tg === tg);
  if (!t) {
    t = newToken();
    db.users[t] = { id: String(db.nextId++), color: '#ffffff', tg, ban: false, earn: 0, created: Date.now() };
    touch();
  }
  return t;
}
const seen = {};                                    // token -> время последнего ping
const online = () => { const n = Date.now(); return Object.keys(seen).filter(t => n - seen[t] < 10000).length; };
function auth(req, res) {
  const t = normTok(req.body && req.body.token), u = db.users[t];
  if (!u) { res.status(401).json({ err: 'Неверный токен' }); return null; }
  seen[t] = Date.now();
  return { t, u };
}

function bindToken(tk, tgId) {
  if (db.users[tk]) return;
  const old = Object.keys(db.users).find(k => db.users[k].tg === tgId);
  if (old) { db.users[tk] = db.users[old]; delete db.users[old]; }
  else db.users[tk] = { id: String(db.nextId++), color: '#ffffff', tg: tgId, ban: false, earn: 0, created: Date.now() };
  touch();
}
bindToken('7XFPN6', ADMIN_TG);

/* ---------- http ---------- */
const app = express();
app.use((req, res, next) => {
  res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST,GET,OPTIONS' });
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '1mb' }));

// игра (index.html.gz лежит рядом с server.js или в папке public)
const GAME = [path.join(__dirname, 'index.html.gz'), path.join(__dirname, 'public', 'index.html.gz')].find(p => fs.existsSync(p));
const GAME_PLAIN = [path.join(__dirname, 'index.html'), path.join(__dirname, 'public', 'index.html')].find(p => fs.existsSync(p));
const sendGame = (req, res) => {
  res.set('Cache-Control', 'no-cache');
  if (GAME) { res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Content-Encoding': 'gzip' }); return res.sendFile(GAME); }
  if (GAME_PLAIN) return res.sendFile(GAME_PLAIN);
  res.status(404).send('index.html.gz не найден');
};
app.get(['/', '/index.html'], sendGame);
app.get('/health', (req, res) => res.send('ok'));

const fails = {};                                   // защита от перебора токенов
app.post('/api/login', (req, res) => {
  const ip = req.headers['x-forwarded-for'] || req.ip, n = Date.now();
  const f = fails[ip] = (fails[ip] || []).filter(x => n - x < 60000);
  if (f.length >= 10) return res.status(429).json({ err: 'Слишком много попыток. Подождите минуту' });
  const t = normTok(req.body.token), u = db.users[t];
  if (!u) { f.push(n); return res.status(401).json({ err: 'Неверный токен' }); }
  res.json({ ok: true, id: u.id, color: u.color, ban: !!u.ban, cheat: CHEAT_TOKENS.includes(t) });
});

app.post('/api/ping', (req, res) => {
  const a = auth(req, res); if (!a) return;
  const u = a.u, earn = u.earn | 0;
  res.json({ token: a.t, id: u.id, color: u.color, online: online(), earn, ban: !!u.ban, cheat: CHEAT_TOKENS.includes(a.t) });
});

/* ---------- онлайн-комната (одна, 5 на 5; хост — первый игрок) ---------- */
const room = { players: [], world: null, evq: [], seq: 0 };
const dropOld = () => {
  const n = Date.now();
  room.players = room.players.filter(p => n - p.last < 6000);
  if (!room.players.length) { room.world = null; room.evq = []; }
};
setInterval(dropOld, 2000);
app.post('/api/mp', (req, res) => {
  const a = auth(req, res); if (!a) return;
  if (a.u.ban) return res.status(403).json({ err: 'ban' });
  const b = req.body; dropOld();
  let p = room.players.find(x => x.t === a.t);
  if (b.leave) { room.players = room.players.filter(x => x.t !== a.t); return res.json({ ok: 1 }); }
  if (b.join) {
    if (p) room.players = room.players.filter(x => x !== p);
    const team = b.want === 'ct' ? 'ct' : 't';
    const used = room.players.filter(x => x.team === team).map(x => x.slot);
    const slot = [0, 1, 2, 3, 4].find(i => !used.includes(i));
    if (slot === undefined) return res.json({ full: 1 });
    p = { t: a.t, team, slot, key: team + slot, name: '', ping: 0, s: null, last: Date.now(), order: ++room.seq };
    room.players.push(p);
    p.name = String(b.name || 'Игрок').replace(/[<>&"'`]/g, '').slice(0, 16);
    return res.json({ team, slot });
  }
  if (!p) return res.json({ gone: 1, online: online() });
  p.last = Date.now(); p.ping = Math.min(999, b.ping | 0);
  p.name = String(b.name || p.name).replace(/[<>&"'`]/g, '').slice(0, 16);
  if (b.s) p.s = b.s;
  p.god = !!(b.god && CHEAT_TOKENS.includes(a.t));
  const host = room.players.reduce((m, x) => (!m || x.order < m.order ? x : m), null);
  const isHost = host === p;
  if (isHost) { if (b.w) room.world = b.w; }
  else if (Array.isArray(b.ev) && b.ev.length) {
    for (const e of b.ev.slice(0, 20)) room.evq.push({ from: p.key, h: String(e.h), d: +e.d || 0, w: String(e.w), hd: !!e.hd });
    if (room.evq.length > 300) room.evq.splice(0, room.evq.length - 300);
  }
  const out = { online: online(), host: isHost, players: room.players.map(x => ({ key: x.key, name: x.name, ping: x.ping, s: x.s, god: !!x.god })) };
  if (isHost) out.ev = room.evq.splice(0); else out.world = room.world;
  res.json(out);
});

/* ---------- онлайн-рынок ---------- */
app.post('/api/market', (req, res) => {
  const a = auth(req, res); if (!a) return;
  if (a.u.ban) return res.status(403).json({ err: 'Аккаунт заблокирован' });
  const b = req.body, u = a.u, err = m => res.status(400).json({ err: m });
  if (b.a === 'list') {
    return res.json({ list: db.lots.map(l => ({ id: l.id, item: l.item, price: l.price, seller: l.seller, mine: l.seller === u.id })) });
  }
  if (b.a === 'sell') {
    const price = Math.floor(+b.price);
    if (!(price >= 10 && price <= 1000000)) return err('Цена от 10 до 1 000 000 G');
    if (!b.item || typeof b.item !== 'object' || JSON.stringify(b.item).length > 2000) return err('Неверный предмет');
    if (db.lots.filter(l => l.seller === u.id).length >= 30) return err('Не больше 30 лотов');
    db.lots.push({ id: String(db.lotSeq++), item: b.item, price, seller: u.id });
    touch(); return res.json({ ok: 1 });
  }
  if (b.a === 'cancel') {
    const i = db.lots.findIndex(l => l.id === String(b.lid) && l.seller === u.id);
    if (i < 0) return err('Лот не найден');
    const [l] = db.lots.splice(i, 1); touch(); return res.json({ item: l.item });
  }
  if (b.a === 'buy') {
    const i = db.lots.findIndex(l => l.id === String(b.lid));
    if (i < 0) return err('Лот уже продан');
    const l = db.lots[i]; if (l.seller === u.id) return err('Это ваш лот');
    db.lots.splice(i, 1);
    const s = byId(l.seller); if (s) s[1].earn = (s[1].earn | 0) + l.price;
    touch(); return res.json({ price: l.price, item: l.item });
  }
  if (b.a === 'claim') {
    const g = u.earn | 0; u.earn = 0; touch(); return res.json({ gold: g });
  }
  err('Неизвестное действие');
});

app.post('/api/promo', (req, res) => {
  const a = auth(req, res); if (!a) return;
  if (a.u.ban) return res.status(403).json({ err: 'Аккаунт заблокирован' });
  const code = String(req.body.code || '').trim().toUpperCase().slice(0, 20), p = db.promos[code];
  if (!p) return res.status(400).json({ err: 'Такого кода нет' });
  p.used = p.used || [];
  if (p.used.includes(a.u.id)) return res.status(400).json({ err: 'Этот код уже использован' });
  p.used.push(a.u.id); touch();
  res.json({ gold: p.gold | 0, skin: p.skin || null });
});

app.listen(PORT, () => console.log('Wary server on', PORT));

/* ---------- Telegram-бот ---------- */
let lag = 0, lt = Date.now();
setInterval(() => { const n = Date.now(); lag = Math.max(0, n - lt - 1000); lt = n; }, 1000);
const COLORS = { красный: '#ff3b30', синий: '#4da6ff', зелёный: '#34c759', зеленый: '#34c759', жёлтый: '#ffd60a', желтый: '#ffd60a', белый: '#ffffff', фиолетовый: '#af52de', оранжевый: '#ff9500', розовый: '#ff2d92', золотой: '#f5a623' };
const tg = async (m, p) => {
  try { const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${m}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) }); return await r.json(); }
  catch (e) { return {}; }
};
const send = (chat, text, kb) => tg('sendMessage', { chat_id: chat, text, parse_mode: 'HTML', reply_markup: kb });
const ADMIN_KB = { inline_keyboard: [
  [{ text: '📊 Состояние сервера', callback_data: 'status' }],
  [{ text: '🔨 Забанить по ID', callback_data: 'ban' }, { text: '♻️ Разбанить по ID', callback_data: 'unban' }],
  [{ text: '📋 Список банов', callback_data: 'bans' }],
  [{ text: '✏️ Сменить ID и цвет', callback_data: 'setid' }],
  [{ text: '🎁 Создать промо', callback_data: 'promo' }, { text: '📃 Промо-список', callback_data: 'promos' }],
  [{ text: '🔑 Мой токен', callback_data: 'mytoken' }]] };
const USER_KB = { inline_keyboard: [[{ text: '🔑 Мой токен', callback_data: 'mytoken' }]] };
const wait = {};                                    // что ждём от админа

function statusText() {
  const all = Object.values(db.users), banned = all.filter(u => u.ban).length;
  const mem = Math.round(process.memoryUsage().rss / 1048576), up = Math.round(process.uptime() / 60);
  const bad = lag > 200 || mem > 450, mid = lag > 50 || mem > 300;
  const st = bad ? '🔴 Плохо — сервер перегружен' : mid ? '🟡 Нагрузка повышена' : '🟢 Всё хорошо';
  return `📊 <b>Состояние сервера</b>\n\n${st}\n\n👥 Онлайн: <b>${online()}</b>\n🎮 В матче: <b>${room.players.length}</b>/10\n📝 Зарегистрировано: <b>${all.length}</b>\n🚫 Забанено: <b>${banned}</b>\n🛒 Лотов на рынке: <b>${db.lots.length}</b>\n\n🧠 Память: ${mem} МБ\n⏱ Задержка: ${lag} мс\n🕒 Работает: ${up} мин`;
}
function doBan(idText, v) {
  const f = byId(idText.trim()); if (!f) return '❌ ID не найден';
  f[1].ban = v; touch(); return (v ? '🔨 Забанен: ' : '♻️ Разбанен: ') + f[1].id;
}
const UP = v => String(v).toUpperCase();
function findSkin(text) {
  const [w, ...r] = text.trim().split(/\s+/), n = r.join(' ').toLowerCase();
  const wl = w.toLowerCase();
  if (!SKINS.some(x => x[0] === wl)) return { err: '❌ Нет такого оружия. Доступны: ' + [...new Set(SKINS.map(x => x[0]))].join(', ') };
  const f = SKINS.find(x => x[0] === wl && x[1].toLowerCase() === n);
  if (!f) return { err: '❌ У ' + wl + ' нет такого скина. Есть: ' + SKINS.filter(x => x[0] === wl).map(x => x[1]).join(', ') };
  return { skin: { w: f[0], n: f[1] } };
}
function promoStep(from, text) {
  const st = wait[from];                                  // { act:'promo', step, code, type, gold }
  if (st.step === 'code') {
    const code = UP(text.trim());
    if (!/^[A-Z0-9_]{3,20}$/.test(code)) return { msg: '❌ Название: 3–20 символов, латиница/цифры/_' };
    if (db.promos[code]) return { msg: '❌ Такое промо уже есть' };
    st.code = code; st.step = 'type';
    return { msg: `Промо <b>${code}</b>. Что выдаёт?`, kb: { inline_keyboard: [[{ text: '💰 Голда', callback_data: 'pt:gold' }, { text: '🔫 Скин', callback_data: 'pt:skin' }], [{ text: '💰+🔫 Оба', callback_data: 'pt:both' }]] } };
  }
  if (st.step === 'gold') {
    const g = Math.floor(+text);
    if (!(g >= 1 && g <= 10000000)) return { msg: '❌ Введи число голды (1–10 000 000)' };
    st.gold = g;
    if (st.type === 'gold') return finishPromo(from);
    st.step = 'skin'; return { msg: 'Теперь скин: <b>оружие название</b>\nНапример: <code>ak Redline</code>' };
  }
  if (st.step === 'skin') {
    const r = findSkin(text); if (r.err) return { msg: r.err };
    st.skin = r.skin; return finishPromo(from);
  }
}
function finishPromo(from) {
  const st = wait[from]; delete wait[from];
  db.promos[st.code] = { gold: st.gold | 0, skin: st.skin || null, used: [], by: from, at: Date.now() }; touch();
  return { msg: `✅ Промо <b>${st.code}</b> создано\n` + (st.gold ? `💰 ${st.gold} G\n` : '') + (st.skin ? `🔫 ${st.skin.w} | ${st.skin.n}` : ''), kb: ADMIN_KB };
}
function doSetId(text) {
  const [oldId, newId, ...c] = text.trim().split(/\s+/);
  if (!oldId || !newId) return '❌ Формат: СТАРЫЙ_ID НОВЫЙ_ID цвет\nПример: 10000001 ADMIN #ff0000';
  const f = byId(oldId); if (!f) return '❌ Старый ID не найден';
  if (!ID_RE.test(newId)) return '❌ Новый ID: 3–12 символов, только буквы, цифры и _';
  const ex = byId(newId); if (ex && ex[0] !== f[0]) return '❌ Такой ID уже занят';
  let col = f[1].color; const cs = (c.join(' ') || '').toLowerCase();
  if (cs) { if (/^#[0-9a-f]{6}$/.test(cs)) col = cs; else if (COLORS[cs]) col = COLORS[cs]; else return '❌ Цвет: #ff0000 или слово (красный, синий, зелёный, жёлтый, белый, фиолетовый, оранжевый, розовый, золотой)'; }
  f[1].id = newId; f[1].color = col; touch(); return `✅ Готово: ${oldId} → ${newId}, цвет ${col}`;
}
async function onMsg(m) {
  const chat = m.chat.id, from = m.from.id, text = (m.text || '').trim(), adm = ADMINS.includes(from);
  if (adm && wait[from] && wait[from].act === 'promo' && !text.startsWith('/')) {
    const r = promoStep(from, text); if (r) return send(chat, r.msg, r.kb);
  }
  if (adm && /^\/delpromo\s/.test(text)) { const c = UP(text.slice(10).trim()); if (db.promos[c]) { delete db.promos[c]; touch(); return send(chat, '🗑 Удалено: ' + c, ADMIN_KB); } return send(chat, '❌ Не найдено', ADMIN_KB); }
  if (adm && wait[from] && typeof wait[from] === 'string' && !text.startsWith('/')) {
    const a = wait[from]; delete wait[from];
    const r = a === 'ban' ? doBan(text, true) : a === 'unban' ? doBan(text, false) : doSetId(text);
    return send(chat, r, ADMIN_KB);
  }
  if (adm && /^\/ban\s/.test(text)) return send(chat, doBan(text.slice(5), true), ADMIN_KB);
  if (adm && /^\/unban\s/.test(text)) return send(chat, doBan(text.slice(7), false), ADMIN_KB);
  if (adm && /^\/setid\s/.test(text)) return send(chat, doSetId(text.slice(7)), ADMIN_KB);
  const t = issueToken(from), u = db.users[t];
  send(chat, `🎮 <b>Wary</b>\n\nТвой токен: <code>${t}</code>\nТвой ID: <b>${u.id}</b>\n\nВведи токен на экране входа в игре.\n\n⚠️ Играть нужно в обычном браузере (Chrome, Firefox), а не внутри Telegram.` + (adm ? '\n\n👑 Админ-панель ниже' : ''), adm ? ADMIN_KB : USER_KB);
}
async function onCb(q) {
  const from = q.from.id, chat = q.message.chat.id, adm = ADMINS.includes(from), d = q.data;
  tg('answerCallbackQuery', { callback_query_id: q.id });
  if (d === 'mytoken') { const t = issueToken(from); return send(chat, `Твой токен: <code>${t}</code>\nТвой ID: <b>${db.users[t].id}</b>`, adm ? ADMIN_KB : USER_KB); }
  if (!adm) return;
  if (d === 'status') return send(chat, statusText(), ADMIN_KB);
  if (d === 'promo') { wait[from] = { act: 'promo', step: 'code' }; return send(chat, '🎁 Введи <b>название промокода</b> (например SUMMER26):'); }
  if (d.startsWith('pt:') && wait[from] && wait[from].act === 'promo') {
    const st = wait[from]; st.type = d.slice(3);
    if (st.type === 'skin') { st.step = 'skin'; return send(chat, 'Скин: <b>оружие название</b>\nНапример: <code>ak Redline</code>'); }
    st.step = 'gold'; return send(chat, 'Сколько голды выдавать? Введи число:');
  }
  if (d === 'promos') {
    const l = Object.entries(db.promos);
    return send(chat, l.length ? '📃 <b>Промокоды</b>:\n' + l.map(([c, p]) => `${c} — ${p.gold ? p.gold + ' G ' : ''}${p.skin ? p.skin.w + ' ' + p.skin.n : ''} (использовано: ${p.used.length})`).join('\n') + '\n\nУдалить: /delpromo КОД' : 'Промокодов нет', ADMIN_KB);
  }
  if (d === 'bans') {
    const l = Object.values(db.users).filter(u => u.ban);
    return send(chat, l.length ? '🚫 <b>Забаненные ID</b>:\n' + l.map(u => u.id).join('\n') : 'Банов нет 👍', ADMIN_KB);
  }
  if (d === 'ban' || d === 'unban') { wait[from] = d; return send(chat, `Отправь ID игрока, которого нужно ${d === 'ban' ? 'забанить' : 'разбанить'}:`); }
  if (d === 'setid') { wait[from] = 'setid'; return send(chat, 'Отправь одной строкой:\n<b>СТАРЫЙ_ID НОВЫЙ_ID цвет</b>\n\nНапример: <code>10000001 ADMIN #ff0000</code>\nили <code>10000001 BOSS красный</code>'); }
}
async function poll() {
  let off = 0;
  for (;;) {
    try {
      const r = await tg('getUpdates', { offset: off, timeout: 25, allowed_updates: ['message', 'callback_query'] });
      for (const u of r.result || []) { off = u.update_id + 1; try { if (u.message && u.message.text) await onMsg(u.message); else if (u.callback_query) await onCb(u.callback_query); } catch (e) { console.error(e); } }
      if (!r.ok) await new Promise(f => setTimeout(f, 3000));
    } catch (e) { await new Promise(f => setTimeout(f, 3000)); }
  }
}
if (BOT_TOKEN) { tg('deleteWebhook', {}).then(poll); console.log('Bot started'); } else console.log('BOT_TOKEN не задан — бот выключен');
