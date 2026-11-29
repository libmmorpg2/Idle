'use strict';
/* Подземелья для группы живых игроков (2–4 человека), бой в реальном времени.
   Сервер ведёт бой сам (10 раз в секунду): враги идут волнами, подходят и бьют героев, герои бьют
   по своим атаке/скорости/криту, умения игроков (POST /cast) применяются сразу.
   Ход боя рассылается участникам потоком SSE (GET /stream, 5 кадров в секунду); если поток не работает,
   клиент опрашивает POST /poll. Действует только тот, у кого открыта игра (поток или опрос за 6 с).
   Группы и бои живут в памяти сервера (после перезапуска пропадают).
   Награду выдаёт клиент по runId победы (один раз), см. public/js/game/dungeons.js. */
const express = require('express');
const crypto = require('crypto');

// z — уровень зоны, по которому считаются враги; need — нужный рекорд зоны
const DUNGEONS = [
  { id: 'goblin', z: 8,  need: 5,  min: 2, limit: 180 },
  { id: 'crypt',  z: 18, need: 15, min: 2, limit: 180 },
  { id: 'temple', z: 28, need: 25, min: 2, limit: 195 },
  { id: 'citadel',z: 38, need: 35, min: 3, limit: 210 },
  { id: 'heart',  z: 50, need: 45, min: 3, limit: 210 },
];
const MAX = 4;
const PRESENT_MS = 6000;
const IDLE_MS = 15 * 60 * 1000;
const TICK = 100, SEND = 200;
const eHp = z => Math.round(30 + 25 * (z - 1) + 0.9 * (z - 1) * (z - 1));   // как в public/js/game/heroes.js
const eDmg = z => Math.round(3 + 2 * (z - 1) + 0.05 * (z - 1) * (z - 1));
// Волны: 3 врага по 4 «единицы» здоровья (ед. = здоровье обычного врага зоны), босс — 36 ед.
const WAVE = 3, MOB_U = 4, BOSS_U = 36;
const hpMul = d => 1 + 0.25 * (d.min - 2);
const SKILLS = {   // cd — секунды
  nova:    { cls: 'mage', cd: 10 },   // урон всем врагам ×4 атаки
  taunt:   { cls: 'tank', cd: 12 },   // враги бьют танка 6 с, урон по нему −50%, удар ×2
  execute: { cls: 'asn',  cd: 10 },   // удар по переднему врагу ×8
  volley:  { cls: 'sam',  cd: 10 },   // урон всем врагам ×3.5
  heal:    { cls: null,   cd: 20 },   // лечит себя на 45%
};
const CLS_SKILL = { mage: 'nova', tank: 'taunt', asn: 'execute', sam: 'volley' };

module.exports = function dungeons(pool) {
  const r = express.Router();
  const parties = new Map();   // id → группа
  const byUser = new Map();    // tg_id → id группы

  const num = (v, max) => (Number.isFinite(v) && v >= 0 ? Math.min(v, max) : 0);
  function stats(m, b) {        // боевые параметры героя (их считает клиент)
    m.dps = num(b.dps, 1e15) || m.dps || 1;
    m.atk = num(b.atk, 1e15) || m.atk || m.dps;
    m.aps = Math.max(0.2, num(b.aps, 10) || m.aps || 1);
    m.crit = num(b.crit, 1); m.critM = Math.max(1, num(b.critM, 20) || m.critM || 1.5);
    m.maxHp = num(b.hp, 1e15) || m.maxHp || 100;
  }
  async function who(req) {
    const b = req.body || {};
    const { rows } = await pool.query('SELECT username, first_name FROM players WHERE tg_id = $1', [req.tgId]);
    const p = rows[0] || {};
    const m = {
      uid: String(req.tgId), name: String(p.first_name || (p.username ? '@' + p.username : 'Игрок')).slice(0, 24),
      hero: ['mage', 'tank', 'asn', 'sam'].includes(b.hero) ? b.hero : 'mage',
      lvl: Math.floor(num(b.lvl, 1e6)) || 1, best: Math.floor(num(b.best, 1e6)) || 1,
      seen: Date.now(), sse: 0, dmg: 0,
    };
    stats(m, b); return m;
  }
  const present = (m, now) => m.sse > 0 || now - m.seen < PRESENT_MS;

  function leave(uid) {
    const id = byUser.get(uid); if (!id) return;
    byUser.delete(uid); const p = parties.get(id); if (!p) return;
    p.members = p.members.filter(m => m.uid !== uid);
    if (!p.members.length) { closeSubs(p); parties.delete(id); return; }
    if (p.leader === uid) p.leader = p.members[0].uid;
    p.touched = Date.now(); pushView(p);
  }

  /* ---------- бой ---------- */
  function spawn(p) {
    const d = p.dg, now = Date.now();
    if (p.stage < 3) for (let j = 0; j < WAVE; j++) {
      const hp = Math.round(MOB_U * eHp(d.z) * hpMul(d));
      p.en.push({ id: ++p.eid, k: (p.stage + j) % 3, hp, max: hp, x: 1.05 + j * 0.22, slot: j * 0.09, dmg: eDmg(d.z), cd: 1.5, at: now + 800 + j * 300 });
    } else {
      const hp = Math.round(BOSS_U * eHp(d.z) * hpMul(d));
      p.en.push({ id: ++p.eid, k: 'b', hp, max: hp, x: 1.1, slot: 0, dmg: Math.round(eDmg(d.z) * 2.6), cd: 2.2, at: now + 1500, boss: true });
      p.slamAt = now + 9000; p.warned = false;
    }
    p.ev.push({ k: 'wave', n: p.stage });
  }
  function hurtEnemy(p, m, e, d, c) {
    if (e.hp <= 0) return;
    d = Math.min(d, e.hp); e.hp -= d; m.dmg += d;
    p.ev.push({ k: 'h', u: m.uid, e: e.id, d: Math.round(d), c: c ? 1 : 0 });
    if (e.hp <= 0) p.ev.push({ k: 'kill', e: e.id });
  }
  function hurtHero(p, m, d, e) {
    const h = m.f; if (h.dead) return;
    if (h.taunt > Date.now()) d *= 0.5;
    h.hp -= d; p.ev.push({ k: 'eh', e: e ? e.id : 0, u: m.uid, d: Math.round(d) });
    if (h.hp <= 0) { h.hp = 0; h.dead = true; h.resp = Date.now() + 10000; p.ev.push({ k: 'die', u: m.uid }); }
  }
  const front = p => p.en.filter(e => e.hp > 0 && e.x < 0.75).sort((a, b) => a.x - b.x)[0];
  function step(p, now, dt) {
    if (p.state !== 'fight') return;
    if (now >= p.startedAt + p.dg.limit * 1000) return end(p, 'lost');
    // враги идут к героям и бьют
    for (const e of p.en) {
      if (e.hp <= 0) continue;
      if (e.x > e.slot) { e.x = Math.max(e.slot, e.x - dt * 0.38); continue; }
      if (now >= e.at) {
        e.at = now + e.cd * 1000;
        const alive = p.members.filter(m => !m.f.dead);
        if (!alive.length) continue;
        const tank = alive.find(m => m.f.taunt > now);
        hurtHero(p, tank || alive[Math.floor(Math.random() * alive.length)], e.dmg, e);
      }
    }
    // удар босса по всей группе (с предупреждением)
    const boss = p.en.find(e => e.boss && e.hp > 0 && e.x <= e.slot);
    if (boss) {
      if (!p.warned && now >= p.slamAt - 1300) { p.warned = true; p.ev.push({ k: 'warn' }); }
      if (now >= p.slamAt) { p.slamAt = now + 9000; p.warned = false; p.ev.push({ k: 'slam' });
        for (const m of p.members) hurtHero(p, m, boss.dmg * 0.7, null); }
    }
    // герои бьют переднего врага
    for (const m of p.members) {
      const h = m.f;
      if (h.dead) { if (now >= h.resp) { h.dead = false; h.hp = m.maxHp * 0.5; p.ev.push({ k: 'rev', u: m.uid }); } continue; }
      if (!present(m, now) || now < h.at) continue;
      const e = front(p); if (!e) continue;
      h.at = now + 1000 / m.aps;
      const c = Math.random() < m.crit; hurtEnemy(p, m, e, m.atk * (c ? m.critM : 1), c);
    }
    p.en = p.en.filter(e => e.hp > 0 || false);
    if (p.members.every(m => m.f.dead)) return end(p, 'lost');
    if (!p.en.length) {
      if (!p.next) { p.next = now + 1500; if (p.stage >= 3) return end(p, 'won'); }
      if (now >= p.next) { p.next = 0; p.stage++; if (p.stage > 3) return end(p, 'won');
        for (const m of p.members) if (m.f.dead) { m.f.dead = false; m.f.hp = m.maxHp * 0.5; p.ev.push({ k: 'rev', u: m.uid }); }
        spawn(p); }
    }
  }
  function end(p, how) { p.state = how; p.endedAt = Date.now(); p.touched = p.endedAt; sendFrame(p); pushView(p); }
  function cast(p, m, s) {
    const S = SKILLS[s], now = Date.now(), h = m.f;
    if (!S || p.state !== 'fight' || h.dead || (S.cls && S.cls !== m.hero) || (h.cd[s] || 0) > now) return false;
    h.cd[s] = now + S.cd * 1000; p.ev.push({ k: 'cast', u: m.uid, s });
    const alive = p.en.filter(e => e.hp > 0 && e.x < 0.95);
    if (s === 'heal') { h.hp = Math.min(m.maxHp, h.hp + m.maxHp * 0.45); }
    else if (s === 'nova') alive.forEach(e => hurtEnemy(p, m, e, m.atk * 4, false));
    else if (s === 'volley') alive.forEach(e => hurtEnemy(p, m, e, m.atk * 3.5, false));
    else if (s === 'execute') { const e = front(p); if (e) hurtEnemy(p, m, e, m.atk * 8, true); }
    else if (s === 'taunt') { h.taunt = now + 6000; const e = front(p); if (e) hurtEnemy(p, m, e, m.atk * 2, false); }
    return true;
  }

  /* ---------- что видят клиенты ---------- */
  function view(p, uid) {
    const now = Date.now();
    return {
      id: p.id, dg: p.dg.id, leader: p.leader, me: uid, state: p.state, runId: p.runId,
      members: p.members.map(m => ({ uid: m.uid, name: m.name, hero: m.hero, lvl: m.lvl, dps: Math.round(m.dps), dmg: Math.round(m.dmg), on: present(m, now) })),
      stage: p.stage, limit: p.dg.limit,
      time: p.endedAt && p.startedAt ? Math.round((p.endedAt - p.startedAt) / 1000) : null,
    };
  }
  function frame(p, m, ev) {
    const now = Date.now();
    return {
      st: p.stage, left: Math.max(0, Math.ceil((p.startedAt + p.dg.limit * 1000 - now) / 1000)),
      en: p.en.map(e => ({ id: e.id, k: e.k, hp: Math.round(e.hp), max: e.max, x: +e.x.toFixed(3) })),
      he: p.members.map(x => ({ u: x.uid, hp: Math.round(x.f.hp), max: Math.round(x.maxHp), dead: x.f.dead ? Math.ceil((x.f.resp - now) / 1000) : 0, t: x.f.taunt > now ? 1 : 0, on: present(x, now) ? 1 : 0, dmg: Math.round(x.dmg) })),
      cd: m ? Object.fromEntries(Object.entries(m.f.cd).map(([k, v]) => [k, Math.max(0, +((v - now) / 1000).toFixed(1))])) : {},
      warn: p.warned ? 1 : 0, ev,
    };
  }
  const sse = (res, type, data) => { try { res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`); } catch (e) {} };
  function sendFrame(p) {
    if (!p.f0) return; const ev = p.ev; p.ev = [];
    p.lastEv = ev;   // для опроса без потока
    for (const [res, uid] of p.subs) sse(res, 'f', frame(p, p.members.find(m => m.uid === uid), ev));
  }
  function pushView(p) { for (const [res, uid] of p.subs) sse(res, 'view', view(p, uid)); }
  function closeSubs(p) { for (const [res] of p.subs) { sse(res, 'view', null); try { res.end(); } catch (e) {} } p.subs.clear(); }

  let lastStep = Date.now();
  setInterval(() => { const now = Date.now(), dt = Math.min(0.5, (now - lastStep) / 1000); lastStep = now;
    for (const p of parties.values()) step(p, now, dt); }, TICK).unref();
  setInterval(() => { for (const p of parties.values()) if (p.state === 'fight') sendFrame(p); }, SEND).unref();
  setInterval(() => { for (const p of parties.values()) if (p.state === 'lobby' && p.subs.size) pushView(p); }, 1500).unref();
  setInterval(() => { const now = Date.now();
    for (const p of parties.values()) {
      for (const [res] of p.subs) { try { res.write(': ping\n\n'); } catch (e) {} }
      if (now - p.touched > IDLE_MS || p.members.every(m => !present(m, now) && now - m.seen > IDLE_MS)) {
        for (const m of p.members) byUser.delete(m.uid); closeSubs(p); parties.delete(p.id); }
    }
  }, 15000).unref();

  const mine = uid => parties.get(byUser.get(uid)) || null;
  const openList = uid => [...parties.values()].filter(p => p.state === 'lobby' && p.members.length < MAX && !p.members.some(m => m.uid === uid))
    .sort((a, b) => b.touched - a.touched).slice(0, 30)
    .map(p => ({ id: p.id, dg: p.dg.id, leader: (p.members.find(m => m.uid === p.leader) || {}).name, n: p.members.length, hero: p.members.map(m => m.hero), lvl: Math.max(...p.members.map(m => m.lvl)) }));
  const newParty = (d, m) => ({ id: crypto.randomBytes(5).toString('hex'), dg: d, leader: m.uid, members: [m], state: 'lobby', stage: 0, en: [], eid: 0, ev: [], subs: new Map(), touched: Date.now() });

  r.get('/', (req, res) => {
    const uid = String(req.tgId), p = mine(uid);
    res.json({ dungeons: DUNGEONS.map(d => ({ id: d.id, z: d.z, need: d.need, min: d.min, max: MAX, limit: d.limit })), parties: openList(uid), mine: p && view(p, uid), f: p && p.state === 'fight' ? frame(p, p.members.find(m => m.uid === uid), []) : null });
  });
  r.post('/create', async (req, res, next) => {
    try {
      const d = DUNGEONS.find(x => x.id === (req.body || {}).dg); if (!d) return res.status(400).json({ error: 'bad dungeon' });
      const m = await who(req); if (m.best < d.need) return res.status(403).json({ error: 'need', need: d.need });
      leave(m.uid);
      const p = newParty(d, m); parties.set(p.id, p); byUser.set(m.uid, p.id);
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
      leave(m.uid); p.members.push(m); byUser.set(m.uid, p.id); p.touched = Date.now(); pushView(p);
      res.json({ mine: view(p, m.uid) });
    } catch (e) { next(e); }
  });
  r.post('/leave', (req, res) => { leave(String(req.tgId)); res.json({ ok: true }); });
  r.post('/kick', (req, res) => {
    const uid = String(req.tgId), p = mine(uid), who = String((req.body || {}).uid || '');
    if (!p || p.leader !== uid || p.state === 'fight' || who === uid) return res.status(403).json({ error: 'forbidden' });
    if (p.members.some(m => m.uid === who)) {
      for (const [s, u] of p.subs) if (u === who) { sse(s, 'view', null); p.subs.delete(s); try { s.end(); } catch (e) {} }
      leave(who);
    }
    res.json({ mine: view(p, uid) });
  });
  r.post('/start', (req, res) => {
    const uid = String(req.tgId), p = mine(uid);
    if (!p || p.leader !== uid) return res.status(403).json({ error: 'forbidden' });
    if (p.state === 'fight') return res.json({ mine: view(p, uid) });
    const now = Date.now();
    if (p.members.filter(m => present(m, now)).length < p.dg.min) return res.status(409).json({ error: 'few', min: p.dg.min });
    Object.assign(p, { state: 'fight', stage: 0, en: [], ev: [], startedAt: now, endedAt: null, next: 0, f0: true, runId: crypto.randomBytes(8).toString('hex'), touched: now });
    for (const m of p.members) { m.dmg = 0; m.f = { hp: m.maxHp, dead: false, resp: 0, at: now + 1200 + Math.random() * 400, cd: {}, taunt: 0 }; }
    spawn(p); pushView(p);
    res.json({ mine: view(p, uid) });
  });
  r.post('/again', (req, res) => {
    const uid = String(req.tgId), p = mine(uid);
    if (!p || p.leader !== uid || p.state === 'fight') return res.status(403).json({ error: 'forbidden' });
    Object.assign(p, { state: 'lobby', stage: 0, en: [], startedAt: null, endedAt: null, runId: null, f0: false, touched: Date.now() });
    pushView(p); res.json({ mine: view(p, uid) });
  });
  r.post('/cast', (req, res) => {
    const uid = String(req.tgId), p = mine(uid); if (!p) return res.status(404).json({ error: 'gone' });
    const m = p.members.find(x => x.uid === uid); m.seen = Date.now();
    res.json({ ok: cast(p, m, String((req.body || {}).s || '')) });
  });
  // Поток боя: event view — состав группы и состояние, event f — кадр боя
  r.get('/stream', (req, res) => {
    const uid = String(req.tgId), p = mine(uid);
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders(); res.write('retry: 2000\n\n');
    if (!p) { sse(res, 'view', null); return res.end(); }
    const m = p.members.find(x => x.uid === uid);
    p.subs.set(res, uid); m.sse++; m.seen = Date.now();
    sse(res, 'view', view(p, uid)); if (p.state === 'fight') sse(res, 'f', frame(p, m, []));
    pushView(p);
    req.on('close', () => { p.subs.delete(res); m.sse = Math.max(0, m.sse - 1); m.seen = Date.now(); });
  });
  // Запасной путь без потока: раз в секунду
  r.post('/poll', (req, res) => {
    const uid = String(req.tgId), p = mine(uid), b = req.body || {};
    if (!p) return res.json({ mine: null, parties: openList(uid) });
    const m = p.members.find(x => x.uid === uid); m.seen = Date.now();
    if (p.state !== 'fight') stats(m, b);
    res.json({ mine: view(p, uid), f: p.state === 'fight' ? frame(p, m, p.lastEv || []) : null });
  });
  return r;
};
