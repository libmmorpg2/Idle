'use strict';
/* Подземелья для группы живых игроков (2–4 человека).
   Группы и бои живут в памяти сервера (после перезапуска сервера группы пропадают).
   Бой считает сервер: каждый участник, у которого открыта игра (опрос не реже раза в 6 с),
   наносит урон по своему DPS; нажатия «Атаковать» дают дополнительный урон.
   Награду выдаёт клиент по runId победы (один раз), см. public/js/game/dungeons.js. */
const express = require('express');
const crypto = require('crypto');

// z — уровень зоны, по которому считаются здоровье врагов; need — нужный рекорд зоны
const DUNGEONS = [
  { id: 'goblin', z: 8,  need: 5,  min: 2, limit: 150 },
  { id: 'crypt',  z: 18, need: 15, min: 2, limit: 150 },
  { id: 'temple', z: 28, need: 25, min: 2, limit: 165 },
  { id: 'citadel',z: 38, need: 35, min: 3, limit: 180 },
  { id: 'heart',  z: 50, need: 45, min: 3, limit: 180 },
];
const MAX = 4;
const PRESENT_MS = 6000;         // кто не опрашивал сервер дольше — «отошёл» и не бьёт
const TAP_SEC = 0.6;             // одно нажатие «Атаковать» = 0,6 с урона героя
const MAX_TAPS = 12;             // за один опрос засчитываем не больше
const IDLE_MS = 15 * 60 * 1000;  // пустые/заброшенные группы удаляются
const eHp = z => Math.round(30 + 25 * (z - 1) + 0.9 * (z - 1) * (z - 1));   // как в public/js/game/heroes.js
// Здоровье: три волны по 12 и босс 36 «единиц» (ед. = здоровье обычного врага зоны)
const stageHp = d => [12, 12, 12, 36].map(k => Math.round(k * eHp(d.z) * (1 + 0.25 * (d.min - 2))));

module.exports = function dungeons(pool) {
  const r = express.Router();
  const parties = new Map();   // id → группа
  const byUser = new Map();    // tg_id → id группы

  const num = (v, max) => (Number.isFinite(v) && v >= 0 ? Math.min(v, max) : 0);
  async function who(req) {
    const b = req.body || {};
    const { rows } = await pool.query('SELECT username, first_name FROM players WHERE tg_id = $1', [req.tgId]);
    const p = rows[0] || {};
    return {
      uid: String(req.tgId), name: String(p.first_name || (p.username ? '@' + p.username : 'Игрок')).slice(0, 24),
      hero: ['mage', 'tank', 'asn', 'sam'].includes(b.hero) ? b.hero : 'mage',
      lvl: Math.floor(num(b.lvl, 1e6)) || 1, best: Math.floor(num(b.best, 1e6)) || 1,
      dps: num(b.dps, 1e15), seen: Date.now(), dmg: 0,
    };
  }
  function leave(uid) {
    const id = byUser.get(uid); if (!id) return;
    byUser.delete(uid); const p = parties.get(id); if (!p) return;
    p.members = p.members.filter(m => m.uid !== uid);
    if (!p.members.length) { parties.delete(id); return; }
    if (p.leader === uid) p.leader = p.members[0].uid;
    p.touched = Date.now();
  }
  function deal(p, m, d) {
    while (d > 0 && p.stage < p.hp.length) {
      const hit = Math.min(d, p.hp[p.stage]); p.hp[p.stage] -= hit; m.dmg += hit; d -= hit;
      if (p.hp[p.stage] <= 0) p.stage++;
    }
    if (p.stage >= p.hp.length && p.state === 'fight') { p.state = 'won'; p.endedAt = Date.now(); }
  }
  function tick(p, now) {
    if (p.state !== 'fight') return;
    const end = Math.min(now, p.startedAt + p.dg.limit * 1000), dt = Math.max(0, (end - p.lastTick) / 1000);
    p.lastTick = end;
    for (const m of p.members) if (now - m.seen < PRESENT_MS) deal(p, m, m.dps * dt);
    if (p.state === 'fight' && now >= p.startedAt + p.dg.limit * 1000) { p.state = 'lost'; p.endedAt = now; }
  }
  function view(p, uid) {
    const now = Date.now(); tick(p, now);
    return {
      id: p.id, dg: p.dg.id, leader: p.leader, me: uid, state: p.state, runId: p.runId,
      members: p.members.map(m => ({ uid: m.uid, name: m.name, hero: m.hero, lvl: m.lvl, dps: m.dps, dmg: Math.round(m.dmg), on: now - m.seen < PRESENT_MS })),
      stage: p.stage, hp: p.hp.map(Math.round), max: p.max,
      left: p.state === 'fight' ? Math.max(0, Math.ceil((p.startedAt + p.dg.limit * 1000 - now) / 1000)) : null,
      time: p.endedAt && p.startedAt ? Math.round((p.endedAt - p.startedAt) / 1000) : null,
    };
  }
  setInterval(() => { const now = Date.now();
    for (const p of parties.values()) if (now - p.touched > IDLE_MS || p.members.every(m => now - m.seen > IDLE_MS)) {
      for (const m of p.members) byUser.delete(m.uid); parties.delete(p.id); }
  }, 60000).unref();

  const mine = uid => { const p = parties.get(byUser.get(uid)); return p || null; };
  const openList = uid => [...parties.values()].filter(p => p.state === 'lobby' && p.members.length < MAX && !p.members.some(m => m.uid === uid))
    .sort((a, b) => b.touched - a.touched).slice(0, 30)
    .map(p => ({ id: p.id, dg: p.dg.id, leader: (p.members.find(m => m.uid === p.leader) || {}).name, n: p.members.length, hero: p.members.map(m => m.hero), lvl: Math.max(...p.members.map(m => m.lvl)) }));

  r.get('/', (req, res) => {
    const uid = String(req.tgId), p = mine(uid);
    res.json({ dungeons: DUNGEONS.map(d => ({ id: d.id, z: d.z, need: d.need, min: d.min, max: MAX, limit: d.limit })), parties: openList(uid), mine: p && view(p, uid) });
  });
  r.post('/create', async (req, res, next) => {
    try {
      const d = DUNGEONS.find(x => x.id === (req.body || {}).dg); if (!d) return res.status(400).json({ error: 'bad dungeon' });
      const m = await who(req); if (m.best < d.need) return res.status(403).json({ error: 'need', need: d.need });
      leave(m.uid);
      const id = crypto.randomBytes(5).toString('hex');
      const p = { id, dg: d, leader: m.uid, members: [m], state: 'lobby', stage: 0, hp: stageHp(d), max: stageHp(d), touched: Date.now() };
      parties.set(id, p); byUser.set(m.uid, id);
      res.json({ mine: view(p, m.uid) });
    } catch (e) { next(e); }
  });
  r.post('/join', async (req, res, next) => {
    try {
      const p = parties.get(String((req.body || {}).id || ''));
      if (!p || p.state !== 'lobby') return res.status(404).json({ error: 'gone' });
      const m = await who(req);
      if (p.members.some(x => x.uid === m.uid)) return res.json({ mine: view(p, m.uid) });
      if (p.members.length >= MAX) return res.status(409).json({ error: 'full' });
      if (m.best < p.dg.need) return res.status(403).json({ error: 'need', need: p.dg.need });
      leave(m.uid); p.members.push(m); byUser.set(m.uid, p.id); p.touched = Date.now();
      res.json({ mine: view(p, m.uid) });
    } catch (e) { next(e); }
  });
  r.post('/leave', (req, res) => { leave(String(req.tgId)); res.json({ ok: true }); });
  r.post('/kick', (req, res) => {
    const uid = String(req.tgId), p = mine(uid), who = String((req.body || {}).uid || '');
    if (!p || p.leader !== uid || p.state === 'fight' || who === uid) return res.status(403).json({ error: 'forbidden' });
    if (p.members.some(m => m.uid === who)) leave(who);
    res.json({ mine: view(p, uid) });
  });
  r.post('/start', (req, res) => {
    const uid = String(req.tgId), p = mine(uid);
    if (!p || p.leader !== uid) return res.status(403).json({ error: 'forbidden' });
    if (p.state === 'fight') return res.json({ mine: view(p, uid) });
    const now = Date.now(), on = p.members.filter(m => now - m.seen < PRESENT_MS);
    if (on.length < p.dg.min) return res.status(409).json({ error: 'few', min: p.dg.min });
    Object.assign(p, { state: 'fight', stage: 0, hp: stageHp(p.dg), max: stageHp(p.dg), startedAt: now, lastTick: now, endedAt: null, runId: crypto.randomBytes(8).toString('hex'), touched: now });
    p.members.forEach(m => { m.dmg = 0; });
    res.json({ mine: view(p, uid) });
  });
  r.post('/again', (req, res) => {   // после боя — снова в лобби той же группой
    const uid = String(req.tgId), p = mine(uid);
    if (!p || p.leader !== uid || p.state === 'fight') return res.status(403).json({ error: 'forbidden' });
    Object.assign(p, { state: 'lobby', stage: 0, hp: stageHp(p.dg), max: stageHp(p.dg), startedAt: null, endedAt: null, runId: null, touched: Date.now() });
    res.json({ mine: view(p, uid) });
  });
  // опрос раз в ~1 с: отметка «я здесь», свежий DPS героя и нажатия «Атаковать»
  r.post('/poll', (req, res) => {
    const uid = String(req.tgId), p = mine(uid), b = req.body || {};
    if (!p) return res.json({ mine: null, parties: openList(uid) });
    const m = p.members.find(x => x.uid === uid), now = Date.now();
    if (p.state === 'fight') tick(p, now);        // сначала досчитать урон до этого момента
    m.seen = now; if (p.state !== 'fight') m.dps = num(b.dps, 1e15) || m.dps;
    const taps = Math.floor(num(b.taps, MAX_TAPS));
    if (p.state === 'fight' && taps) deal(p, m, m.dps * TAP_SEC * taps);
    res.json({ mine: view(p, uid) });
  });
  return r;
};
