// Emberfall Tactics — The Ashen Vale. A complete turn-based tactics campaign:
// 3 chapters, 5 hero classes with specials, terrain, damage forecasts,
// counterattacks, crits, an enemy AI, synthesized sound, keyboard + mouse.
(() => {
'use strict';
const { terrain: TER, classes: CLS, chapters: CH } = window.EmberData;
const AU = window.EmberAudio;
const cv = document.getElementById('game'), ctx = cv.getContext('2d');
const W = 1280, H = 720, COLS = 12, ROWS = 9, TILE = 72;
const BX = 28, BY = 54;                 // board origin
const PX = BX + COLS * TILE + 18;       // side panel x
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
let seed = parseInt(params.get('seed') || '20261214', 10) || 1;
function rng() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
const ri = (a, b) => a + Math.floor(rng() * (b - a + 1));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const key = (x, y) => x + ',' + y;
const inB = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS;

let screen = 'title';        // title | intro | play | help | over
let helpFrom = 'title', paused = false;
let chapter = 0, turn = 1, phase = 'player';   // player | enemy | anim
let units = [], map = [], selected = null, hover = null, cursor = { x: 1, y: 4 };
let reachable = new Map(), pathPreview = [], mode = 'move'; // move|attack|ability
let log = [], particles = [], floats = [], projectiles = [], shake = 0, banner = null;
let stats = { kills: 0, turns: 0, heroesLost: 0, damage: 0 };
let campaignTurns = 0, won = false, finalChapter = false, mouse = { x: 0, y: 0 };
let buttons = [], time = 0, movedFrom = null, forecast = null;

function makeUnit([cls, name, x, y], team, id) {
  const c = CLS[cls];
  return { id, cls, name, team, x, y, px: x, py: y, hp: c.hp, maxHp: c.hp,
    atk: c.atk, def: c.def, move: c.move, range: c.range.slice(), speed: c.speed,
    done: false, moved: false, cooldown: 0, guard: 0, flash: 0, lunge: 0, lx: 0, ly: 0, dead: false, fade: 1 };
}
function loadChapter(i, keepStats) {
  chapter = i; turn = 1; phase = 'player'; selected = null; mode = 'move';
  particles = []; floats = []; projectiles = []; log = []; movedFrom = null; forecast = null;
  if (!keepStats) { stats = { kills: 0, turns: 0, heroesLost: 0, damage: 0 }; campaignTurns = 0; }
  map = CH[i].map.map(r => r.split(''));
  units = [
    ...CH[i].heroes.map((h, n) => makeUnit(h, 'hero', 'h' + n)),
    ...CH[i].foes.map((f, n) => makeUnit(f, 'foe', 'f' + n)),
  ];
  cursor = { x: units[0].x, y: units[0].y };
  say(CH[i].objective);
  showBanner(CH[i].title, CH[i].objective);
}
function say(s) { log.unshift(s); log = log.slice(0, 5); }
function showBanner(t, s) { banner = { t, s, until: time + 2600 }; }
const alive = t => units.filter(u => !u.dead && (!t || u.team === t));
const unitAt = (x, y) => units.find(u => !u.dead && u.x === x && u.y === y);
const tileAt = (x, y) => map[y][x];
const terr = (x, y) => TER[tileAt(x, y)];

// ---------- movement / ranges ----------
function reachableTiles(u) {
  const best = new Map([[key(u.x, u.y), { x: u.x, y: u.y, cost: 0, from: null }]]);
  const q = [{ x: u.x, y: u.y, cost: 0 }];
  while (q.length) {
    q.sort((a, b) => a.cost - b.cost);
    const cur = q.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = cur.x + dx, y = cur.y + dy;
      if (!inB(x, y)) continue;
      const t = terr(x, y); if (t.cost > 90) continue;
      const occ = unitAt(x, y);
      if (occ && occ.team !== u.team) continue;              // cannot pass enemies
      const cost = cur.cost + t.cost;
      if (cost > u.move) continue;
      const k = key(x, y), prev = best.get(k);
      if (!prev || cost < prev.cost) {
        best.set(k, { x, y, cost, from: key(cur.x, cur.y) });
        q.push({ x, y, cost });
      }
    }
  }
  for (const [k, v] of [...best]) {                            // cannot stop on a unit
    const occ = unitAt(v.x, v.y);
    if (occ && occ !== u) best.delete(k);
  }
  return best;
}
function pathTo(u, tx, ty) {
  const r = reachableTiles(u); let node = r.get(key(tx, ty)); if (!node) return [];
  const path = [];
  while (node) { path.unshift({ x: node.x, y: node.y }); node = node.from ? r.get(node.from) : null; }
  return path;
}
function effRange(u) {
  const bonus = (tileAt(u.x, u.y) === 'H' && u.range[1] > 1) ? 1 : 0;
  return [u.range[0], u.range[1] + bonus];
}
function targetsFrom(u, x, y) {
  const [lo, hi] = effRange({ ...u, x, y });
  return alive(u.team === 'hero' ? 'foe' : 'hero')
    .filter(t => { const d = Math.abs(t.x - x) + Math.abs(t.y - y); return d >= lo && d <= hi; });
}
function hitChance(att, def) {
  let h = 88 - terr(def.x, def.y).avoid;
  if (tileAt(att.x, att.y) === 'H') h += 8;
  return clamp(h, 45, 98);
}
function baseDamage(att, def) {
  return Math.max(1, att.atk - def.def - terr(def.x, def.y).def - (def.guard || 0));
}
function forecastFor(att, def) {
  const d = dist(att, def), [lo, hi] = effRange(def);
  const counter = d >= lo && d <= hi;
  return { dmg: baseDamage(att, def), hit: hitChance(att, def), crit: 10,
    kills: baseDamage(att, def) >= def.hp,
    counterDmg: counter ? baseDamage(def, att) : 0,
    counterHit: counter ? hitChance(def, att) : 0 };
}

// ---------- combat ----------
function burst(x, y, color, n = 16, speed = 2.4) {
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, s = (0.4 + rng()) * speed;
    particles.push({ x: BX + x * TILE + 36, y: BY + y * TILE + 36,
      vx: Math.cos(a) * s, vy: Math.sin(a) * s - 0.8, life: 1, color, r: 2 + rng() * 3 });
  }
}
function floatText(x, y, text, color, big) {
  floats.push({ x: BX + x * TILE + 36, y: BY + y * TILE + 14, text, color, life: 1, big: !!big });
}
const wait = ms => new Promise(r => setTimeout(r, SHOT ? 0 : ms));
async function animateMove(u, path) {
  for (const step of path.slice(1)) {
    const sx = u.px, sy = u.py, t0 = performance.now();
    AU.move();
    await new Promise(res => {
      const tick = now => {
        const k = SHOT ? 1 : clamp((now - t0) / 130, 0, 1);
        u.px = sx + (step.x - sx) * k; u.py = sy + (step.y - sy) * k;
        if (k < 1) requestAnimationFrame(tick); else res();
      };
      requestAnimationFrame(tick);
    });
    u.x = step.x; u.y = step.y;
  }
  u.px = u.x; u.py = u.y;
}
async function strike(att, def, opts = {}) {
  const w = CLS[att.cls].weapon;
  att.lunge = 1; att.lx = Math.sign(def.x - att.x); att.ly = Math.sign(def.y - att.y);
  if (w === 'bow') AU.bow(); else if (w === 'magic') AU.magic(); else AU.sword();
  if (w !== 'sword') {
    projectiles.push({ x: BX + att.x * TILE + 36, y: BY + att.y * TILE + 30,
      tx: BX + def.x * TILE + 36, ty: BY + def.y * TILE + 34, k: 0,
      color: w === 'magic' ? '#ff9a3c' : '#e8dcc0', magic: w === 'magic' });
    await wait(240);
  } else await wait(170);
  const hit = opts.forceHit || rng() * 100 < hitChance(att, def);
  if (!hit) { floatText(def.x, def.y, 'MISS', '#cfd6e4'); say(`${att.name} misses ${def.name}.`); return 0; }
  const crit = rng() < 0.10;
  let dmg = Math.max(1, baseDamage(att, def) + ri(-1, 1));
  if (opts.flat) dmg = opts.flat;
  if (crit) dmg = Math.round(dmg * 1.5);
  def.hp -= dmg; def.flash = 1; shake = Math.max(shake, crit ? 7 : 3);
  if (att.team === 'hero') stats.damage += dmg;
  burst(def.x, def.y, crit ? '#ffd24a' : '#ff7a4d', crit ? 26 : 15);
  floatText(def.x, def.y, (crit ? 'CRIT ' : '') + '-' + dmg, crit ? '#ffd24a' : '#ffb59a', crit);
  AU.hurt();
  say(`${att.name} hits ${def.name} for ${dmg}${crit ? ' — a critical blow!' : '.'}`);
  if (def.hp <= 0 && !def.dead) await kill(def, att);
  await wait(260);
  return dmg;
}
async function kill(u, by) {
  u.dead = true; u.hp = 0;
  burst(u.x, u.y, u.team === 'hero' ? '#9fc3ff' : '#ff6b35', 34, 3.4);
  floatText(u.x, u.y, 'FALLEN', '#ffffff', true);
  AU.death();
  say(`${u.name} has fallen${by ? ' to ' + by.name : ''}.`);
  if (u.team === 'foe') stats.kills++; else stats.heroesLost++;
  await wait(300);
}
function checkEnd() {
  const heroes = alive('hero').length, foes = alive('foe').length;
  const bossDown = chapter === 2 && !alive('foe').some(u => u.cls === 'warden');
  if (heroes === 0) { endCampaign(false); return true; }
  if (foes === 0 || bossDown) {
    if (chapter < 2) {
      campaignTurns += turn;
      AU.win(); showBanner('Victory!', 'The vale breathes again… for now.');
      phase = 'anim';
      setTimeout(() => { loadChapter(chapter + 1, true); screen = 'intro'; }, SHOT ? 0 : 1400);
    } else endCampaign(true);
    return true;
  }
  return false;
}
function endCampaign(victory) {
  won = victory; finalChapter = true; campaignTurns += turn; screen = 'over'; phase = 'anim';
  if (victory) AU.win(); else AU.lose();
}
async function attack(att, def) {
  phase = 'anim'; forecast = null;
  await strike(att, def);
  if (!def.dead && !att.dead) {                              // counterattack
    const d = dist(att, def), [lo, hi] = effRange(def);
    if (d >= lo && d <= hi) { say(`${def.name} counterattacks!`); await strike(def, att); }
  }
  att.done = true;
  if (!checkEnd()) { phase = att.team === 'hero' ? 'player' : 'enemy'; afterHeroAction(); }
}
async function useAbility(u, tx, ty) {
  const c = CLS[u.cls]; phase = 'anim'; u.cooldown = 3; forecast = null;
  if (c.abilityKind === 'self') {
    u.guard = 5; u.hp = clamp(u.hp + 6, 0, u.maxHp);
    burst(u.x, u.y, '#d9b45b', 22); floatText(u.x, u.y, 'AEGIS +6', '#ffe9a8', true); AU.heal();
    say(`${u.name} swears the Aegis Oath: +5 DEF, healed 6.`);
    await wait(420);
  } else if (c.abilityKind === 'ally') {
    const t = unitAt(tx, ty);
    if (t) { t.hp = clamp(t.hp + 14, 0, t.maxHp); burst(t.x, t.y, '#a8ffc9', 24);
      floatText(t.x, t.y, '+14', '#a8ffc9', true); AU.heal(); say(`${u.name} mends ${t.name} for 14.`); }
    await wait(420);
  } else if (c.abilityKind === 'tile') {
    burst(u.x, u.y, '#7fd4c1', 20); u.x = tx; u.y = ty; u.px = tx; u.py = ty;
    burst(tx, ty, '#7fd4c1', 24); AU.magic(); say(`${u.name} shadowsteps across the field.`);
    await wait(380);
  } else {                                                   // aoe
    AU.magic(); shake = 6;
    projectiles.push({ x: BX + u.x * TILE + 36, y: BY + u.y * TILE + 28,
      tx: BX + tx * TILE + 36, ty: BY + ty * TILE + 36, k: 0, color: '#ff9a3c', magic: true });
    await wait(260);
    for (let y = ty - 1; y <= ty + 1; y++) for (let x = tx - 1; x <= tx + 1; x++)
      if (inB(x, y)) burst(x, y, '#ff9a3c', 9, 2);
    const flat = u.cls === 'mage' ? 9 : 7;
    for (const t of alive('foe').filter(t => Math.abs(t.x - tx) <= 1 && Math.abs(t.y - ty) <= 1)) {
      t.hp -= flat; t.flash = 1; stats.damage += flat;
      floatText(t.x, t.y, '-' + flat, '#ffb59a', true);
      say(`${u.name}'s ${c.ability} scorches ${t.name} for ${flat}.`);
      if (t.hp <= 0) await kill(t, u);
    }
    await wait(380);
  }
  u.done = true;
  if (!checkEnd()) { phase = 'player'; afterHeroAction(); }
}
function afterHeroAction() {
  selected = null; mode = 'move'; movedFrom = null; reachable = new Map(); pathPreview = [];
  if (phase === 'player' && alive('hero').every(u => u.done)) endTurn();
}
async function endTurn() {
  if (phase !== 'player') return;
  phase = 'enemy'; selected = null; forecast = null; AU.turn();
  showBanner('Enemy Phase', 'The ash-raiders move…');
  say('— Enemy phase —');
  await wait(650);
  for (const foe of alive('foe').sort((a, b) => b.speed - a.speed)) {
    if (foe.dead || alive('hero').length === 0) break;
    await foeAct(foe);
    if (checkEnd()) return;
    await wait(180);
  }
  turn++; stats.turns++;
  for (const u of alive()) { u.done = false; u.moved = false; u.guard = 0;
    if (u.cooldown > 0) u.cooldown--; }
  phase = 'player'; AU.turn();
  showBanner('Turn ' + turn, 'Your move, commander.');
  say('— Turn ' + turn + ' —');
}
async function foeAct(foe) {
  const heroes = alive('hero'); if (!heroes.length) return;
  const reach = reachableTiles(foe);
  let best = null;
  for (const spot of reach.values()) {
    for (const h of heroes) {
      const d = Math.abs(h.x - spot.x) + Math.abs(h.y - spot.y);
      const [lo, hi] = effRange({ ...foe, x: spot.x, y: spot.y });
      if (d < lo || d > hi) continue;
      const dmg = Math.max(1, foe.atk - h.def - terr(h.x, h.y).def - (h.guard || 0));
      const score = dmg * 10 + (dmg >= h.hp ? 500 : 0) - h.hp - terr(spot.x, spot.y).def * -6;
      if (!best || score > best.score) best = { spot, target: h, score };
    }
  }
  if (best) {
    const path = pathTo(foe, best.spot.x, best.spot.y);
    if (path.length > 1) await animateMove(foe, path);
    foe.moved = true;
    await strike(foe, best.target);
    if (!best.target.dead && !foe.dead) {
      const d = dist(foe, best.target), [lo, hi] = effRange(best.target);
      if (d >= lo && d <= hi) await strike(best.target, foe);
    }
    foe.done = true; return;
  }
  // No attack in reach: advance toward the nearest hero, preferring cover.
  let dest = null, destScore = 1e9;
  for (const spot of reach.values()) {
    const near = Math.min(...heroes.map(h => Math.abs(h.x - spot.x) + Math.abs(h.y - spot.y)));
    const score = near * 10 - terr(spot.x, spot.y).def * 3 - terr(spot.x, spot.y).avoid / 10;
    if (score < destScore) { destScore = score; dest = spot; }
  }
  if (dest && (dest.x !== foe.x || dest.y !== foe.y)) {
    await animateMove(foe, pathTo(foe, dest.x, dest.y));
  }
  foe.done = true;
}

// ---------- drawing ----------
function rr(x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function text(s, x, y, size, color, align = 'left', font = 'Georgia', bold = false) {
  ctx.font = `${bold ? 'bold ' : ''}${size}px ${font}, serif`;
  ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillStyle = color;
  ctx.fillText(s, x, y);
}
const hash = (x, y, n) => { let v = Math.sin(x * 127.1 + y * 311.7 + n * 74.7) * 43758.5453; return v - Math.floor(v); };

function drawTile(x, y) {
  const px = BX + x * TILE, py = BY + y * TILE, t = tileAt(x, y), h1 = hash(x, y, 1), h2 = hash(x, y, 2);
  const base = { '.': ['#5d6b46', '#66754c'], '=': ['#8a7a5c', '#94835f'], F: ['#42563a', '#485f3e'],
    H: ['#77684c', '#817154'], R: ['#6b6f78', '#747985'], W: ['#274b63', '#2b546e'], B: ['#7d7468', '#877c6f'] }[t];
  ctx.fillStyle = (x + y) % 2 ? base[0] : base[1];
  ctx.fillRect(px, py, TILE, TILE);
  // painterly speckle
  for (let i = 0; i < 7; i++) {
    ctx.fillStyle = `rgba(${h1 > .5 ? '255,240,200' : '20,30,20'},${0.05 + hash(x, y, i) * 0.06})`;
    ctx.beginPath(); ctx.ellipse(px + hash(x, y, i + 3) * TILE, py + hash(x, y, i + 9) * TILE,
      4 + hash(x, y, i + 5) * 10, 3 + hash(x, y, i + 7) * 5, hash(x, y, i) * 3, 0, 7); ctx.fill();
  }
  if (t === '.' || t === '=') {
    ctx.strokeStyle = 'rgba(38,54,30,.55)'; ctx.lineWidth = 1.6;
    for (let i = 0; i < 5; i++) {
      const gx = px + 8 + hash(x, y, i + 50) * 56, gy = py + 14 + hash(x, y, i + 60) * 50;
      ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx - 3, gy - 7);
      ctx.moveTo(gx + 3, gy); ctx.lineTo(gx + 5, gy - 8); ctx.stroke();
    }
  }
  if (t === 'W') {
    ctx.strokeStyle = 'rgba(170,220,255,.55)'; ctx.lineWidth = 2;
    for (let i = 0; i < 3; i++) {
      const yy = py + 16 + i * 20 + Math.sin(time / 500 + x + i) * 2;
      ctx.beginPath(); ctx.moveTo(px + 8 + h1 * 14, yy);
      ctx.quadraticCurveTo(px + 30, yy - 5, px + 52 + h2 * 12, yy); ctx.stroke();
    }
  }
  if (t === '=') { ctx.fillStyle = 'rgba(60,48,32,.35)';
    ctx.fillRect(px + 6, py + 14, TILE - 12, 3); ctx.fillRect(px + 6, py + TILE - 17, TILE - 12, 3); }
  if (t === 'B') { ctx.fillStyle = 'rgba(40,34,28,.5)';
    for (let i = 0; i < 4; i++) ctx.fillRect(px + 4 + i * 18, py + 4, 3, TILE - 8);
    ctx.fillStyle = '#5d5348'; ctx.fillRect(px, py + 2, TILE, 6); ctx.fillRect(px, py + TILE - 8, TILE, 6); }
  if (t === 'H') {
    ctx.fillStyle = 'rgba(52,42,30,.55)';
    ctx.beginPath(); ctx.moveTo(px + 8, py + TILE - 10); ctx.lineTo(px + 36, py + 14);
    ctx.lineTo(px + TILE - 8, py + TILE - 10); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,230,180,.28)';
    ctx.beginPath(); ctx.moveTo(px + 36, py + 14); ctx.lineTo(px + TILE - 8, py + TILE - 10);
    ctx.lineTo(px + 36, py + TILE - 10); ctx.closePath(); ctx.fill();
  }
  if (t === 'R') {
    ctx.fillStyle = '#9aa0ab';
    ctx.fillRect(px + 10, py + 16, 12, 42); ctx.fillRect(px + TILE - 22, py + 10, 12, 48);
    ctx.fillStyle = '#7e8592'; ctx.fillRect(px + 6, py + 8, 20, 8); ctx.fillRect(px + TILE - 26, py + 2, 20, 8);
    ctx.fillStyle = 'rgba(255,170,80,.85)';
    ctx.beginPath(); ctx.arc(px + 36, py + 44, 4 + Math.sin(time / 300 + x) * 1.2, 0, 7); ctx.fill();
  }
  if (t === 'F') {
    for (let i = 0; i < 3; i++) {
      const tx = px + 16 + hash(x, y, i + 20) * 40, ty = py + 44 + hash(x, y, i + 30) * 20, s = 0.8 + hash(x, y, i + 40) * 0.5;
      ctx.fillStyle = '#4a3524'; ctx.fillRect(tx - 2.5, ty - 8, 5, 12);
      for (let j = 0; j < 3; j++) {
        ctx.fillStyle = ['#2e4d2c', '#375c33', '#426b3a'][j];
        ctx.beginPath(); ctx.moveTo(tx - (17 - j * 4) * s, ty - 6 - j * 11 * s);
        ctx.lineTo(tx, ty - 30 * s - j * 10 * s); ctx.lineTo(tx + (17 - j * 4) * s, ty - 6 - j * 11 * s);
        ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = 'rgba(255,140,60,.8)';
      ctx.beginPath(); ctx.arc(tx + 6 * s, ty - 22 * s, 1.8, 0, 7); ctx.fill();
    }
  }
  ctx.strokeStyle = 'rgba(10,14,10,.28)'; ctx.lineWidth = 1;
  ctx.strokeRect(px + .5, py + .5, TILE - 1, TILE - 1);
}
function drawUnit(u) {
  if (u.dead && u.fade <= 0) return;
  const c = CLS[u.cls];
  const bob = Math.sin(time / 420 + u.x * 1.7 + u.y) * 1.6;
  const cx = BX + u.px * TILE + 36 + u.lx * u.lunge * 14;
  const cy = BY + u.py * TILE + 40 + u.ly * u.lunge * 10 + bob;
  ctx.save(); ctx.globalAlpha = u.dead ? u.fade : (u.done && u.team === 'hero' && phase === 'player' ? 0.55 : 1);
  // shadow + team ring
  ctx.fillStyle = 'rgba(0,0,0,.35)';
  ctx.beginPath(); ctx.ellipse(cx, BY + u.py * TILE + 64, 22, 7, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = u.team === 'hero' ? '#6db3ff' : '#ff6b4d'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.ellipse(cx, BY + u.py * TILE + 64, 24, 8, 0, 0, 7); ctx.stroke();
  if (selected === u) {
    ctx.strokeStyle = '#ffd24a'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(cx, BY + u.py * TILE + 64, 28 + Math.sin(time / 160) * 2, 10, 0, 0, 7); ctx.stroke();
  }
  // cloak / body
  ctx.fillStyle = u.flash > 0.4 ? '#ffffff' : c.color;
  ctx.beginPath(); ctx.moveTo(cx - 18, cy + 23); ctx.quadraticCurveTo(cx - 20, cy - 14, cx, cy - 21);
  ctx.quadraticCurveTo(cx + 20, cy - 14, cx + 18, cy + 23); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(8,10,16,.65)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = c.accent;                                   // chest plate / sash
  ctx.beginPath(); ctx.moveTo(cx - 9, cy - 14); ctx.lineTo(cx + 9, cy - 14);
  ctx.lineTo(cx + 5, cy + 6); ctx.lineTo(cx - 5, cy + 6); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(20,16,12,.85)'; ctx.fillRect(cx - 15, cy + 8, 30, 5);   // belt
  ctx.fillStyle = c.accent;
  ctx.beginPath(); ctx.arc(cx - 16, cy - 10, 7, 0, 7); ctx.arc(cx + 16, cy - 10, 7, 0, 7); ctx.fill();
  // head + helm/hood
  ctx.fillStyle = u.flash > 0.4 ? '#fff' : '#e8c39a';
  ctx.beginPath(); ctx.arc(cx, cy - 25, 12.5, 0, 7); ctx.fill();
  ctx.fillStyle = c.color;
  ctx.beginPath(); ctx.arc(cx, cy - 27, 12, Math.PI, 0); ctx.fill();
  ctx.fillRect(cx - 12, cy - 28, 24, 4);
  ctx.fillStyle = c.accent; ctx.fillRect(cx - 1.5, cy - 40, 3, 9);      // crest
  ctx.fillStyle = '#222'; ctx.fillRect(cx - 6, cy - 25, 3, 3); ctx.fillRect(cx + 3, cy - 25, 3, 3);
  // weapon
  ctx.save(); ctx.translate(cx + 16, cy - 4); ctx.rotate(-0.5 + u.lunge * 0.9);
  if (c.weapon === 'sword') {
    ctx.strokeStyle = '#dfe6f2'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(0, 8); ctx.lineTo(4, -20); ctx.stroke();
    ctx.strokeStyle = c.accent; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(-6, 6); ctx.lineTo(8, 9); ctx.stroke();
  } else if (c.weapon === 'bow') {
    ctx.strokeStyle = '#8a5a34'; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.arc(0, 0, 17, -1.25, 1.25); ctx.stroke();
    ctx.strokeStyle = 'rgba(240,240,230,.8)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(5, -16); ctx.lineTo(5, 16); ctx.stroke();
  } else {
    ctx.strokeStyle = '#6b4a2e'; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.moveTo(0, 14); ctx.lineTo(3, -18); ctx.stroke();
    ctx.fillStyle = c.accent; ctx.shadowColor = c.accent; ctx.shadowBlur = 12;
    ctx.beginPath(); ctx.arc(3, -21, 5.5 + Math.sin(time / 200 + u.x) * 1.2, 0, 7); ctx.fill();
    ctx.shadowBlur = 0;
  }
  ctx.restore();
  // class badge
  ctx.fillStyle = 'rgba(10,12,20,.82)';
  ctx.beginPath(); ctx.arc(cx - 17, cy - 30, 10, 0, 7); ctx.fill();
  ctx.strokeStyle = c.accent; ctx.lineWidth = 1.5; ctx.stroke();
  text(c.icon, cx - 17, cy - 29, 13, '#fff', 'center');
  if (u.guard > 0) text('🛡', cx + 18, cy - 30, 14, '#ffe9a8', 'center');
  ctx.restore();
  // HP bar
  if (!u.dead) {
    const bw = 46, bx = BX + u.px * TILE + 36 - bw / 2, by = BY + u.py * TILE + 2;
    ctx.fillStyle = 'rgba(0,0,0,.65)'; rr(bx - 1, by - 1, bw + 2, 9, 3); ctx.fill();
    const k = clamp(u.hp / u.maxHp, 0, 1);
    ctx.fillStyle = k > .5 ? '#62c370' : k > .25 ? '#e0b84a' : '#e05545';
    if (bw * k > 2) { rr(bx, by, bw * k, 7, 3); ctx.fill(); }
    text(u.hp + '', BX + u.px * TILE + 36, by + 3.5, 9, '#fff', 'center', 'Verdana', true);
  }
}
function button(x, y, w, h, label, action, opts = {}) {
  const hov = mouse.x >= x && mouse.x <= x + w && mouse.y >= y && mouse.y <= y + h;
  buttons.push({ x, y, w, h, action, disabled: opts.disabled });
  ctx.fillStyle = opts.disabled ? '#2a2f3d' : hov ? (opts.hot ? '#b3542e' : '#3d4a68') : (opts.hot ? '#8a3f22' : '#2c3550');
  rr(x, y, w, h, 9); ctx.fill();
  ctx.strokeStyle = opts.hot ? '#ffb59a' : '#7d8db3'; ctx.lineWidth = 1.4; ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, opts.size || 16, opts.disabled ? '#7a8194' : '#f4ecd8', 'center', 'Georgia', true);
}
function panelBox(x, y, w, h, title) {
  ctx.fillStyle = 'rgba(16,20,34,.92)'; rr(x, y, w, h, 12); ctx.fill();
  ctx.strokeStyle = '#4a5878'; ctx.lineWidth = 1.5; ctx.stroke();
  if (title) text(title, x + 14, y + 17, 13, '#c9a85c', 'left', 'Verdana', true);
}
function drawPanel() {
  const x = PX, w = W - PX - 22;
  panelBox(x, BY, w, 150, 'TURN ORDER');
  const order = alive().slice().sort((a, b) => b.speed - a.speed);
  order.slice(0, 8).forEach((u, i) => {
    const yy = BY + 36 + i * 12.5;
    const active = (phase === 'player' && u.team === 'hero' && !u.done) || (phase === 'enemy' && u.team === 'foe');
    ctx.fillStyle = u.team === 'hero' ? '#6db3ff' : '#ff6b4d';
    ctx.beginPath(); ctx.arc(x + 18, yy, 4, 0, 7); ctx.fill();
    text(`${u.name}`, x + 30, yy, 12.5, active ? '#ffffff' : '#8b93a8', 'left', 'Verdana', active);
    text(`${u.hp}/${u.maxHp}`, x + w - 14, yy, 12, '#aab3c8', 'right', 'Verdana');
    if (u.done && u.team === 'hero') text('✓', x + w - 62, yy, 12, '#62c370', 'right', 'Verdana', true);
  });
  if (order.length > 8) text(`+${order.length - 8} more`, x + 30, BY + 36 + 8 * 12.5, 11, '#8b93a8', 'left', 'Verdana');

  const focus = (hover && unitAt(hover.x, hover.y)) || selected;
  panelBox(x, BY + 162, w, 196, focus ? (focus.team === 'hero' ? 'HERO' : 'ENEMY') : 'INSPECT');
  if (focus) {
    const c = CLS[focus.cls];
    text(`${c.icon} ${focus.name}`, x + 14, BY + 196, focus.name.length > 15 ? 16.5 : 21, '#fff', 'left', 'Georgia', true);
    text(c.label, x + w - 14, BY + 196, 13, c.accent, 'right', 'Verdana', true);
    const rows = [['HP', `${focus.hp} / ${focus.maxHp}`], ['ATK', focus.atk], ['DEF', focus.def + (focus.guard ? ` (+${focus.guard})` : '')],
      ['MOVE', focus.move], ['RANGE', focus.range[0] === focus.range[1] ? focus.range[0] : focus.range[0] + '–' + focus.range[1]],
      ['SPEED', focus.speed]];
    rows.forEach(([k, v], i) => {
      const cx = x + 14 + (i % 3) * (w / 3), cy = BY + 228 + Math.floor(i / 3) * 34;
      text(k, cx, cy, 10.5, '#8b93a8', 'left', 'Verdana', true);
      text(v + '', cx, cy + 15, 16, '#f4ecd8', 'left', 'Verdana', true);
    });
    if (c.ability) {
      text(`✦ ${c.ability}${focus.cooldown ? ` (ready in ${focus.cooldown})` : ''}`, x + 14, BY + 312, 13.5, '#ffd24a', 'left', 'Verdana', true);
      wrap(c.abilityDesc, x + 14, BY + 332, w - 28, 12, '#c6cddc');
    } else text('No special ability. It just hits hard.', x + 14, BY + 318, 12.5, '#c6cddc', 'left', 'Verdana');
  } else {
    wrap('Click a blue-ringed hero to see movement, then a glowing tile to move. Red tiles are attack range. Hover any unit or tile to inspect it.',
      x + 14, BY + 200, w - 28, 13.5, '#c6cddc');
    if (hover && inB(hover.x, hover.y)) {
      const t = terr(hover.x, hover.y);
      text(t.name, x + 14, BY + 286, 17, '#fff', 'left', 'Georgia', true);
      wrap(t.desc, x + 14, BY + 308, w - 28, 12.5, '#c6cddc');
    }
  }

  // forecast / actions
  const ay = BY + 370;
  panelBox(x, ay, w, 158, forecast ? 'DAMAGE FORECAST' : 'ORDERS');
  if (forecast && selected) {
    const f = forecast, t = forecast.target;
    text(`${selected.name} → ${t.name}`, x + 14, ay + 42, 15, '#fff', 'left', 'Verdana', true);
    text(`Damage ${f.dmg}   Hit ${f.hit}%   Crit ${f.crit}%`, x + 14, ay + 66, 14, '#ffb59a', 'left', 'Verdana', true);
    text(f.kills ? '☠ This blow would slay them!' : `Enemy HP ${t.hp} → ${Math.max(0, t.hp - f.dmg)}`,
      x + 14, ay + 88, 13, f.kills ? '#ffd24a' : '#c6cddc', 'left', 'Verdana');
    text(f.counterDmg ? `Counter: ${f.counterDmg} dmg at ${f.counterHit}%` : 'No counterattack possible.',
      x + 14, ay + 110, 13, '#9fc3ff', 'left', 'Verdana');
    text('Click the enemy again to strike · Esc to cancel', x + 14, ay + 136, 11.5, '#8b93a8', 'left', 'Verdana');
  } else if (selected && phase === 'player') {
    const c = CLS[selected.cls];
    text(selected.moved ? 'Now attack, use a special, or wait.' : 'Move, attack, use a special, or wait.',
      x + 14, ay + 40, 13, '#c6cddc', 'left', 'Verdana');
    button(x + 12, ay + 56, (w - 36) / 2, 38, '⚔ Attack', () => setMode('attack'));
    button(x + 24 + (w - 36) / 2, ay + 56, (w - 36) / 2, 38,
      selected.cooldown ? `✦ ${selected.cooldown}` : '✦ Special',
      () => setMode('ability'), { disabled: selected.cooldown > 0 });
    button(x + 12, ay + 102, (w - 36) / 2, 38, '↩ Undo move', undoMove, { disabled: !movedFrom });
    button(x + 24 + (w - 36) / 2, ay + 102, (w - 36) / 2, 38, '⏳ Wait', () => { selected.done = true; AU.select(); afterHeroAction(); });
  } else {
    wrap(phase === 'enemy' ? 'Enemy phase — hold your nerve…' :
      'Select a hero. Tab cycles heroes, Space ends the turn, H opens help.',
      x + 14, ay + 44, w - 28, 13.5, '#c6cddc');
  }
  button(x, BY + 540, w, 46, phase === 'player' ? '⚑  END TURN  (Space)' : 'Enemy phase…',
    () => endTurn(), { hot: true, disabled: phase !== 'player', size: 17 });
  // log
  log.slice(0, 2).forEach((s, i) =>
    text(s.length > 52 ? s.slice(0, 51) + '…' : s, x + 2, BY + 604 + i * 17, 11.5, i ? '#6f7890' : '#aab3c8', 'left', 'Verdana'));
}
function wrap(s, x, y, maxW, size, color) {
  ctx.font = `${size}px Verdana, sans-serif`;
  const words = s.split(' '); let line = '', yy = y;
  for (const word of words) {
    if (ctx.measureText(line + word).width > maxW && line) {
      text(line.trim(), x, yy, size, color, 'left', 'Verdana'); line = ''; yy += size + 5;
    }
    line += word + ' ';
  }
  if (line.trim()) text(line.trim(), x, yy, size, color, 'left', 'Verdana');
  return yy;
}
function drawBoard() {
  // backdrop
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#171c2e'); g.addColorStop(1, '#0b0e17');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = `rgba(255,${180 + hash(i, 3, 1) * 60},120,${0.12 + hash(i, 5, 2) * 0.3})`;
    const ex = hash(i, 7, 3) * W, ey = (hash(i, 11, 4) * H + time / (26 + hash(i, 2, 5) * 40)) % H;
    ctx.beginPath(); ctx.arc(ex, H - ey, 1 + hash(i, 4, 6) * 1.8, 0, 7); ctx.fill();
  }
  text('EMBERFALL TACTICS', BX, 30, 25, '#f4ecd8', 'left', 'Georgia', true);
  text(CH[chapter].title, BX + 300, 31, 15, '#c9a85c', 'left', 'Georgia');
  text(`Turn ${turn} · ${phase === 'player' ? 'Your phase' : phase === 'enemy' ? 'Enemy phase' : '…'} · Foes left ${alive('foe').length} · Heroes ${alive('hero').length}/5`,
    W - 22, 30, 14.5, '#c6cddc', 'right', 'Verdana', true);
  ctx.save();
  if (shake > 0.2) ctx.translate((rng() - .5) * shake, (rng() - .5) * shake);
  // frame
  ctx.fillStyle = '#0e1220'; rr(BX - 8, BY - 8, COLS * TILE + 16, ROWS * TILE + 16, 14); ctx.fill();
  ctx.strokeStyle = '#c9a85c'; ctx.lineWidth = 2; ctx.stroke();
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) drawTile(x, y);
  // highlights
  if (selected && phase === 'player') {
    if (mode === 'move' && !selected.moved) {
      for (const t of reachable.values()) {
        if (t.x === selected.x && t.y === selected.y) continue;
        ctx.fillStyle = 'rgba(90,170,255,.34)';
        ctx.fillRect(BX + t.x * TILE + 2, BY + t.y * TILE + 2, TILE - 4, TILE - 4);
        ctx.strokeStyle = 'rgba(160,210,255,.75)'; ctx.lineWidth = 1.5;
        ctx.strokeRect(BX + t.x * TILE + 3, BY + t.y * TILE + 3, TILE - 6, TILE - 6);
      }
      for (const p of pathPreview) {
        ctx.fillStyle = 'rgba(255,210,74,.85)';
        ctx.beginPath(); ctx.arc(BX + p.x * TILE + 36, BY + p.y * TILE + 36, 6, 0, 7); ctx.fill();
      }
    }
    if (mode === 'attack' || selected.moved) {
      for (const t of targetsFrom(selected, selected.x, selected.y)) {
        ctx.fillStyle = 'rgba(255,70,50,.30)';
        ctx.fillRect(BX + t.x * TILE + 2, BY + t.y * TILE + 2, TILE - 4, TILE - 4);
        ctx.strokeStyle = '#ff6b4d'; ctx.lineWidth = 2.5;
        ctx.strokeRect(BX + t.x * TILE + 3, BY + t.y * TILE + 3, TILE - 6, TILE - 6);
        text('⚔', BX + t.x * TILE + 58, BY + t.y * TILE + 16, 17, '#ffd24a', 'center');
      }
    }
    if (mode === 'ability') {
      const c = CLS[selected.cls];
      for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
        const d = Math.abs(x - selected.x) + Math.abs(y - selected.y);
        const ok = c.abilityKind === 'aoe' ? (d >= (selected.cls === 'mage' ? 1 : 2) && d <= (selected.cls === 'mage' ? 3 : 4))
          : c.abilityKind === 'ally' ? d <= 3 : c.abilityKind === 'tile' ? (d <= 4 && !unitAt(x, y) && terr(x, y).cost < 90) : d === 0;
        if (ok) { ctx.fillStyle = 'rgba(255,170,60,.30)';
          ctx.fillRect(BX + x * TILE + 2, BY + y * TILE + 2, TILE - 4, TILE - 4); }
      }
      if (hover && c.abilityKind === 'aoe') {
        ctx.strokeStyle = '#ffd24a'; ctx.lineWidth = 3;
        ctx.strokeRect(BX + (hover.x - 1) * TILE + 2, BY + (hover.y - 1) * TILE + 2, TILE * 3 - 4, TILE * 3 - 4);
      }
    }
  }
  if (hover && inB(hover.x, hover.y) && screen === 'play') {
    ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 2;
    ctx.strokeRect(BX + hover.x * TILE + 2, BY + hover.y * TILE + 2, TILE - 4, TILE - 4);
  }
  ctx.strokeStyle = 'rgba(255,210,74,.9)'; ctx.lineWidth = 2; ctx.setLineDash([6, 5]);
  ctx.strokeRect(BX + cursor.x * TILE + 6, BY + cursor.y * TILE + 6, TILE - 12, TILE - 12);
  ctx.setLineDash([]);
  const sorted = units.slice().sort((a, b) => a.py - b.py);
  for (const u of sorted) drawUnit(u);
  for (const p of projectiles) {
    ctx.fillStyle = p.color; ctx.shadowColor = p.color; ctx.shadowBlur = p.magic ? 16 : 4;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.magic ? 7 : 3.5, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
  }
  for (const p of particles) {
    ctx.globalAlpha = clamp(p.life, 0, 1); ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (const f of floats) {
    ctx.globalAlpha = clamp(f.life, 0, 1);
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.75)';
    ctx.font = `bold ${f.big ? 25 : 19}px Verdana`; ctx.textAlign = 'center';
    ctx.strokeText(f.text, f.x, f.y); text(f.text, f.x, f.y, f.big ? 25 : 19, f.color, 'center', 'Verdana', true);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  drawPanel();
  if (banner && time < banner.until && screen === 'play') {
    const k = clamp((banner.until - time) / 500, 0, 1);
    ctx.globalAlpha = Math.min(1, k);
    ctx.fillStyle = 'rgba(10,12,22,.78)'; rr(BX + 150, BY + 250, COLS * TILE - 300, 92, 16); ctx.fill();
    ctx.strokeStyle = '#c9a85c'; ctx.lineWidth = 2; ctx.stroke();
    text(banner.t, BX + COLS * TILE / 2, BY + 282, 30, '#f4ecd8', 'center', 'Georgia', true);
    text(banner.s, BX + COLS * TILE / 2, BY + 316, 15, '#c6cddc', 'center', 'Verdana');
    ctx.globalAlpha = 1;
  }
}
function overlayPanel(w, h) {
  ctx.fillStyle = 'rgba(5,7,14,.72)'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(18,22,38,.97)'; rr(W / 2 - w / 2, H / 2 - h / 2, w, h, 20); ctx.fill();
  ctx.strokeStyle = '#c9a85c'; ctx.lineWidth = 2.5; ctx.stroke();
}
function drawTitle() {
  loadBackdropOnly();
  // a living battlefield behind the title
  drawBoard(); buttons = [];
  ctx.fillStyle = 'rgba(5,7,14,.68)'; ctx.fillRect(0, 0, W, H);
  text('⚔', W / 2, 128, 54, '#ffd24a', 'center');
  ctx.shadowColor = '#ff6b35'; ctx.shadowBlur = 34;
  text('EMBERFALL', W / 2, 205, 92, '#f7ead0', 'center', 'Georgia', true);
  ctx.shadowBlur = 0;
  text('T A C T I C S', W / 2, 262, 40, '#ffb59a', 'center', 'Georgia', true);
  text('— The Ashen Vale —', W / 2, 306, 22, '#c9a85c', 'center', 'Georgia');
  wrap('Command five heroes across three chapters of grid warfare: forest cover, hilltop archers, ' +
    'damage forecasts, counterattacks and blazing specials — against an enemy that hunts your weakest.',
    W / 2 - 330, 352, 660, 16, '#e6e2d4');
  // hero roster
  ['knight', 'archer', 'mage', 'cleric', 'rogue'].forEach((cls, i) => {
    const c = CLS[cls], x = W / 2 - 320 + i * 160;
    ctx.fillStyle = 'rgba(18,22,38,.92)'; rr(x - 70, 428, 140, 92, 12); ctx.fill();
    ctx.strokeStyle = c.accent; ctx.lineWidth = 1.6; ctx.stroke();
    text(c.icon, x, 458, 30, c.accent, 'center');
    text(c.label, x, 488, 14.5, '#fff', 'center', 'Verdana', true);
    text(`HP ${c.hp} · MOV ${c.move}`, x, 506, 11.5, '#aab3c8', 'center', 'Verdana');
  });
  button(W / 2 - 150, 548, 300, 58, '⚑  BEGIN THE CAMPAIGN', () => { AU.unlock(); loadChapter(0); screen = 'intro'; }, { hot: true, size: 19 });
  button(W / 2 - 150, 620, 300, 44, 'How to play  (H)', () => { helpFrom = 'title'; screen = 'help'; });
  text('Mouse + keyboard · Enter starts · M mutes · no downloads, no network', W / 2, 692, 13, '#8b93a8', 'center', 'Verdana');
}
let backdropLoaded = false;
function loadBackdropOnly() {
  if (!backdropLoaded) { backdropLoaded = true; if (!units.length) loadChapter(0); banner = null; }
}
function drawIntro() {
  drawBoard(); buttons = [];
  overlayPanel(760, 430);
  text(CH[chapter].title, W / 2, H / 2 - 168, 34, '#f4ecd8', 'center', 'Georgia', true);
  wrap(CH[chapter].intro, W / 2 - 310, H / 2 - 112, 620, 17, '#e6e2d4');
  text('OBJECTIVE', W / 2, H / 2 - 38, 13, '#c9a85c', 'center', 'Verdana', true);
  wrap(CH[chapter].objective, W / 2 - 310, H / 2 - 12, 620, 16, '#ffd9a8');
  text(`Your five heroes face ${alive('foe').length} foes. Terrain matters: forest and shrines grant cover, hills extend range.`,
    W / 2, H / 2 + 52, 14, '#aab3c8', 'center', 'Verdana');
  button(W / 2 - 140, H / 2 + 88, 280, 54, '⚔  TO BATTLE', () => { screen = 'play'; banner = null; AU.turn(); }, { hot: true, size: 18 });
  text('Enter to begin', W / 2, H / 2 + 168, 12.5, '#8b93a8', 'center', 'Verdana');
}
function drawHelp() {
  drawBoard(); buttons = []; overlayPanel(860, 600);
  text('How to play', W / 2, 104, 36, '#f4ecd8', 'center', 'Georgia', true);
  const lines = [
    ['Goal', 'Win all three chapters. Rout the foe — in Chapter III, slay the Cinder Warden. If every hero falls, the vale is lost.'],
    ['Your phase', 'Each hero may move once and take one action (attack, special, or wait), in any order. Blue tiles are movement (terrain costs apply); red-ringed foes are in weapon range.'],
    ['Combat', 'Hover a foe in range for a damage forecast: damage, hit %, crit chance and the counterattack you would suffer. Forest +2 DEF/+15 avoid, shrine +3 DEF, hills +1 range for ranged units.'],
    ['Specials', 'Every hero has a signature special on a 3-turn cooldown: Aegis Oath, Ember Volley, Cinder Nova, Dawn Mend, Shadowstep. Press ✦ Special, then click a target.'],
    ['Enemy', 'Ash-raiders hunt the weakest hero they can reach, focus fire, and take cover. Watch the turn-order panel.'],
    ['Keys', 'Arrows/WASD cursor · Enter select/confirm · Tab next hero · Space end turn · Esc cancel · U undo move · H help · P pause · M mute · R restart chapter'],
  ];
  let y = 152;
  for (const [k, v] of lines) {
    text(k, W / 2 - 390, y, 16, '#ffd24a', 'left', 'Verdana', true);
    y = wrap(v, W / 2 - 250, y, 640, 14.5, '#e6e2d4') + 30;
  }
  button(W / 2 - 110, 612, 220, 46, 'Back', () => { screen = helpFrom; }, { hot: true });
}
function drawOver() {
  drawBoard(); buttons = []; overlayPanel(720, 500);
  text(won ? '🏆' : '☠', W / 2, H / 2 - 196, 52, '#ffd24a', 'center');
  text(won ? 'THE VALE IS FREE' : 'THE EMBER DIES', W / 2, H / 2 - 140, 44, won ? '#f7ead0' : '#ffb59a', 'center', 'Georgia', true);
  wrap(won ? 'The Cinder Warden falls, and the last ember passes to steadier hands. Bram, Sella, Odric, Miren and Fenn walk home under a clearing sky.'
           : 'The ash closes over the vale. But embers, given one more breath, have a way of catching again.',
    W / 2 - 290, H / 2 - 92, 580, 16, '#e6e2d4');
  const rank = !won ? '—' : campaignTurns <= 16 && stats.heroesLost === 0 ? 'S — Legend of the Vale'
    : campaignTurns <= 22 ? 'A — Ember Knight' : campaignTurns <= 30 ? 'B — Vale Warden' : 'C — Survivor';
  const rows = [['Chapters cleared', won ? '3 / 3' : chapter + ' / 3'], ['Total turns', campaignTurns],
    ['Foes defeated', stats.kills], ['Damage dealt', stats.damage], ['Heroes fallen', stats.heroesLost], ['Rank', rank]];
  rows.forEach(([k, v], i) => {
    const yy = H / 2 - 6 + i * 34;
    text(k, W / 2 - 220, yy, 16, '#aab3c8', 'left', 'Verdana');
    text(v + '', W / 2 + 220, yy, 16, '#fff', 'right', 'Verdana', true);
  });
  button(W / 2 - 260, H / 2 + 206, 250, 52, '↻ Play again', () => { loadChapter(0); screen = 'intro'; }, { hot: true });
  button(W / 2 + 10, H / 2 + 206, 250, 52, 'Title screen', () => { screen = 'title'; });
}
function draw() {
  buttons = [];
  if (screen === 'title') drawTitle();
  else if (screen === 'intro') drawIntro();
  else if (screen === 'help') drawHelp();
  else if (screen === 'over') drawOver();
  else {
    drawBoard();
    if (paused) { overlayPanel(460, 300);
      text('Paused', W / 2, H / 2 - 84, 40, '#f4ecd8', 'center', 'Georgia', true);
      button(W / 2 - 120, H / 2 - 30, 240, 48, 'Resume (P)', () => paused = false, { hot: true });
      button(W / 2 - 120, H / 2 + 32, 240, 48, 'Restart chapter (R)', () => { paused = false; loadChapter(chapter, true); screen = 'intro'; });
    }
  }
}
function frame(now) {
  time = now;
  shake *= 0.86;
  for (const u of units) { u.flash *= 0.88; u.lunge *= 0.82; if (u.dead) u.fade = Math.max(0, u.fade - 0.02); }
  particles = particles.filter(p => (p.life -= 0.022) > 0);
  for (const p of particles) { p.x += p.vx; p.y += p.vy; p.vy += 0.05; }
  floats = floats.filter(f => (f.life -= 0.014) > 0);
  for (const f of floats) f.y -= 0.7;
  projectiles = projectiles.filter(p => (p.k += 0.09) < 1.05);
  for (const p of projectiles) {
    const sx = p.x, sy = p.y;
    if (p.k0 === undefined) { p.k0 = 0; p.x0 = sx; p.y0 = sy; }
    p.x = p.x0 + (p.tx - p.x0) * p.k;
    p.y = p.y0 + (p.ty - p.y0) * p.k - Math.sin(p.k * Math.PI) * 46;
    if (p.magic && rng() < 0.8) particles.push({ x: p.x, y: p.y, vx: 0, vy: 0.4, life: 0.6, color: '#ff9a3c', r: 3 });
  }
  draw();
  requestAnimationFrame(frame);
}

// ---------- input ----------
function setMode(m) {
  if (!selected) return;
  const c = CLS[selected.cls];
  if (m === 'ability' && c.abilityKind === 'self') { useAbility(selected, selected.x, selected.y); return; }
  mode = m; forecast = null; AU.select();
  say(m === 'attack' ? 'Choose a red-ringed foe.' : m === 'ability' ? `${c.ability}: choose a target.` : '');
}
function selectUnit(u) {
  selected = u; mode = 'move'; movedFrom = null; forecast = null;
  reachable = u.moved ? new Map() : reachableTiles(u);
  cursor = { x: u.x, y: u.y }; AU.select();
}
function undoMove() {
  if (!selected || !movedFrom) return;
  selected.x = movedFrom.x; selected.y = movedFrom.y;
  selected.px = selected.x; selected.py = selected.y; selected.moved = false;
  movedFrom = null; mode = 'move'; reachable = reachableTiles(selected); AU.select();
}
async function tileAction(x, y) {
  if (screen !== 'play' || phase !== 'player' || paused) return;
  cursor = { x, y };
  const clicked = unitAt(x, y);
  if (selected && mode === 'ability') {
    const c = CLS[selected.cls], d = Math.abs(x - selected.x) + Math.abs(y - selected.y);
    const ok = c.abilityKind === 'aoe' ? (d >= (selected.cls === 'mage' ? 1 : 2) && d <= (selected.cls === 'mage' ? 3 : 4))
      : c.abilityKind === 'ally' ? (clicked && clicked.team === 'hero' && d <= 3)
      : c.abilityKind === 'tile' ? (d <= 4 && !clicked && terr(x, y).cost < 90) : false;
    if (ok) { const u = selected; selected = null; await useAbility(u, x, y); return; }
    AU.error(); return;
  }
  if (selected && clicked && clicked.team === 'foe' &&
      targetsFrom(selected, selected.x, selected.y).includes(clicked)) {
    if (forecast && forecast.target === clicked) {      // second click confirms
      const att = selected; selected = null; await attack(att, clicked);
    } else {
      forecast = { ...forecastFor(selected, clicked), target: clicked }; mode = 'attack'; AU.select();
    }
    return;
  }
  if (clicked && clicked.team === 'hero' && !clicked.done) { selectUnit(clicked); return; }
  if (selected && !selected.moved && reachable.has(key(x, y)) &&
      !(x === selected.x && y === selected.y)) {
    const u = selected, path = pathTo(u, x, y);
    movedFrom = { x: u.x, y: u.y }; phase = 'anim';
    await animateMove(u, path);
    u.moved = true; phase = 'player'; mode = 'attack'; reachable = new Map(); pathPreview = [];
    say(`${u.name} advances. Attack, use a special, or wait.`);
    return;
  }
  if (clicked && clicked.team === 'hero' && clicked.done) { say(`${clicked.name} has already acted this turn.`); AU.error(); }
}
function canvasPos(e) {
  const r = cv.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
}
cv.addEventListener('mousemove', e => {
  mouse = canvasPos(e);
  const x = Math.floor((mouse.x - BX) / TILE), y = Math.floor((mouse.y - BY) / TILE);
  hover = inB(x, y) ? { x, y } : null;
  if (hover && selected && mode === 'move' && !selected.moved && reachable.has(key(x, y)))
    pathPreview = pathTo(selected, x, y);
  else pathPreview = [];
  if (hover && selected && phase === 'player') {
    const t = unitAt(x, y);
    if (t && t.team === 'foe' && targetsFrom(selected, selected.x, selected.y).includes(t))
      forecast = { ...forecastFor(selected, t), target: t };
    else if (mode !== 'attack') forecast = null;
  }
});
cv.addEventListener('click', e => {
  AU.unlock(); mouse = canvasPos(e);
  for (const b of buttons.slice().reverse())
    if (!b.disabled && mouse.x >= b.x && mouse.x <= b.x + b.w && mouse.y >= b.y && mouse.y <= b.y + b.h) { b.action(); return; }
  const x = Math.floor((mouse.x - BX) / TILE), y = Math.floor((mouse.y - BY) / TILE);
  if (inB(x, y)) tileAction(x, y);
});
cv.addEventListener('contextmenu', e => {
  e.preventDefault();
  if (forecast) forecast = null;
  else if (mode !== 'move') mode = selected && selected.moved ? 'attack' : 'move';
  else selected = null;
});
document.addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'tab'].includes(k)) e.preventDefault();
  AU.unlock();
  if (k === 'm') { const m = AU.toggleMute(); say(m ? 'Sound muted.' : 'Sound on.'); return; }
  if (screen === 'title') {
    if (k === 'enter' || k === ' ') { loadChapter(0); screen = 'intro'; }
    if (k === 'h') { helpFrom = 'title'; screen = 'help'; }
    return;
  }
  if (screen === 'intro') { if (k === 'enter' || k === ' ') { screen = 'play'; banner = null; } return; }
  if (screen === 'help') { if (k === 'escape' || k === 'h' || k === 'enter') screen = helpFrom; return; }
  if (screen === 'over') { if (k === 'enter' || k === 'r') { loadChapter(0); screen = 'intro'; } return; }
  if (k === 'h') { helpFrom = 'play'; screen = 'help'; return; }
  if (k === 'p') { paused = !paused; return; }
  if (paused) return;
  if (k === 'r') { loadChapter(chapter, true); screen = 'intro'; return; }
  if (phase !== 'player') return;
  const moves = { arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1],
    arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0] };
  if (moves[k]) {
    cursor.x = clamp(cursor.x + moves[k][0], 0, COLS - 1);
    cursor.y = clamp(cursor.y + moves[k][1], 0, ROWS - 1);
    hover = { ...cursor }; AU.select(); return;
  }
  if (k === 'enter') { tileAction(cursor.x, cursor.y); return; }
  if (k === 'tab') {
    const ready = alive('hero').filter(u => !u.done);
    if (ready.length) {
      const i = ready.indexOf(selected);
      selectUnit(ready[(i + 1) % ready.length]);
    }
    return;
  }
  if (k === ' ') { endTurn(); return; }
  if (k === 'u') { undoMove(); return; }
  if (k === 'escape') {
    if (forecast) forecast = null;
    else if (mode !== 'move') mode = 'move';
    else selected = null;
  }
});

// ---------- screenshot staging (?shot=title|play|battle|win) ----------
function stageShot() {
  if (!SHOT) return;
  if (SHOT === 'title') { loadChapter(0); banner = null; screen = 'title'; return; }
  if (SHOT === 'play') {
    loadChapter(0); screen = 'play'; banner = null;
    const bram = units[0]; selectUnit(bram);
    hover = { x: 5, y: 4 }; cursor = { x: 5, y: 4 };
    pathPreview = pathTo(bram, 5, 4);
    say('Bram advances toward the bridge.');
    return;
  }
  if (SHOT === 'battle') {
    loadChapter(2); screen = 'play'; banner = null; turn = 4;
    const place = (u, x, y, hp) => { u.x = x; u.y = y; u.px = x; u.py = y; if (hp) u.hp = hp; };
    place(units[0], 5, 4, 26); place(units[1], 3, 5, 24); place(units[2], 7, 5, 17);
    place(units[3], 4, 6, 25); place(units[4], 6, 3, 20);
    const warden = units.find(u => u.cls === 'warden'); place(warden, 5, 2, 38);
    units[1].done = true;
    const mage = units[2]; selectUnit(mage); mage.moved = true; mode = 'ability';
    hover = { x: 5, y: 2 }; cursor = { x: 5, y: 2 };
    forecast = null;
    burst(5, 2, '#ff9a3c', 22); burst(6, 3, '#ffd24a', 14);
    floatText(5, 2, '-9', '#ffb59a', true);
    say("Odric's Cinder Nova scorches the Warden for 9.");
    say('Fenn strikes from the shrine steps!');
    return;
  }
  if (SHOT === 'win') {
    loadChapter(2); campaignTurns = 17;
    stats = { kills: 21, turns: 17, heroesLost: 0, damage: 342 };
    for (const u of alive('foe')) { u.dead = true; u.hp = 0; u.fade = 0; }
    won = true; screen = 'over'; banner = null;
    return;
  }
}
loadChapter(0);
banner = null;
stageShot();
requestAnimationFrame(frame);
})();
