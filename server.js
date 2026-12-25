'use strict';
/*
 * カースサバイバル スタンドアロンWeb版 サーバー
 * Node標準httpで静的配信 + wsでWebSocket。サーバー権威型。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
// スマホ向けフラット構成: 全ファイルがルート直下。配信は許可リストの3ファイルのみ
// （server.js や package.json 等をダウンロードできないようにするため）
const PUBLIC_DIR = __dirname;
const PUBLIC_FILES = new Set(['/index.html', '/style.css', '/app.js']);

// ---- ゲーム定数 ----
const WORLD = { w: 5200, h: 3800 };
const BASE_POS = { x: 760, y: 1500 };
const MERCHANT_POS = { x: 920, y: 1360 };
const PLAZA = { x: 4450, y: 1900, r: 650 };
const DAY_LEN = Number(process.env.DAY_SECONDS) || 240;
const NIGHT_LEN = Number(process.env.NIGHT_SECONDS) || 75;
const PLAYER_SPEED = 185;
const PLAYER_MAX_HP = 100;
const BASE_MAX_HP = 1400;
const TICK_MS = 50;          // シミュレーション 20Hz
const SNAPSHOT_MS = 100;     // 状態送信 10Hz
const COLORS = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#9b59b6', '#e67e22', '#ecf0f1', '#fd79a8'];
const WEAPONS = {
  bare:  { dmg: 5,  range: 62,  arc: 1.9, cd: 0.38 },
  knife: { dmg: 10, range: 70,  arc: 1.9, cd: 0.34 },
  axe:   { dmg: 18, range: 78,  arc: 2.0, cd: 0.5 },
  rifle: { dmg: 30, range: 720, arc: 0,   cd: 0.78 }, // 通常ゾンビ(HP60)をちょうど2発
};
const BUILD_COST = {
  wall:     { wood: 4, stone: 0, hp: 220 },
  gate:     { wood: 5, stone: 0, hp: 180 },
  spike:    { wood: 3, stone: 1, hp: 120 },
  turret:   { wood: 6, stone: 6, hp: 200 },
  campfire: { wood: 3, stone: 2, hp: 9999 },
};

// ---- ユーティリティ ----
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angDiff = (a, b) => {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
};
let nextId = 1;
const uid = () => nextId++;

// ---- ワールド生成（部屋ごと） ----
function generateWorld(seed) {
  const rnd = mulberry32(seed);
  const buildings = [], cars = [], resources = [], decor = [];
  const roadsY = [850, 1900, 2950], roadsX = [1400, 2400, 3400];
  const onRoad = (x, y, m) =>
    roadsY.some((ry) => Math.abs(y - ry) < 95 + m) || roadsX.some((rx) => Math.abs(x - rx) < 95 + m);
  const nearBase = (x, y, r) => Math.hypot(x - BASE_POS.x, y - BASE_POS.y) < r;
  const inPlaza = (x, y, m) => Math.hypot(x - PLAZA.x, y - PLAZA.y) < PLAZA.r + m;

  let guard = 0;
  while (buildings.length < 22 && guard++ < 3000) {
    const w = 230 + rnd() * 150, h = 190 + rnd() * 120;
    const x = 280 + rnd() * 3300, y = 260 + rnd() * 3280;
    if (onRoad(x, y, 60) || nearBase(x, y, 430) || inPlaza(x, y, 120)) continue;
    if (buildings.some((b) => Math.abs(b.x - x) < (b.w + w) / 2 + 70 && Math.abs(b.y - y) < (b.h + h) / 2 + 70)) continue;
    const building = { id: uid(), kind: 'building', x, y, w, h, seed: Math.floor(rnd() * 1e9), searched: false, loot: [], props: [] };
    // 室内ルート: 約25%は空の建物。残りは1〜3個を床に置く
    if (rnd() >= 0.25) {
      const lootKinds = [['food',0.26],['drink',0.22],['ammo',0.22],['medkit',0.10],['rifle',0.10],['axe',0.10]];
      const count = 1 + Math.floor(rnd() * 3);
      for (let i = 0; i < count; i++) {
        let roll = rnd(), acc = 0, kind = 'food';
        for (const [k, prob] of lootKinds) { acc += prob; if (roll < acc) { kind = k; break; } }
        const amount = kind === 'ammo' ? 6 + Math.floor(rnd() * 9)
          : kind === 'food' ? 1 + Math.floor(rnd() * 2) : 1;
        building.loot.push({ id: uid(), kind, amount,
          x: x + (rnd() - 0.5) * (w - 110), y: y + (rnd() - 0.5) * (h - 110), taken: false });
      }
    }
    // 室内の家具（棚・机・ベッド等）。扉前は空ける
    const propKinds = ['shelf','table','bed','crate','sofa'];
    const propCount = 3 + Math.floor(rnd() * 2);
    for (let i = 0; i < propCount * 4 && building.props.length < propCount; i++) {
      const pw = 54 + rnd() * 42, ph = 30 + rnd() * 24;
      const px = x + (rnd() - 0.5) * (w - pw - 70);
      const py = y + (rnd() - 0.5) * (h - ph - 70);
      if (Math.abs(px - x) < 70 && py > y + h / 2 - 110) continue;
      if (building.loot.some((l) => Math.hypot(l.x - px, l.y - py) < 62)) continue;
      building.props.push({ kind: propKinds[Math.floor(rnd() * propKinds.length)], x: px, y: py, w: pw, h: ph, seed: Math.floor(rnd() * 1e9) });
    }
    buildings.push(building);
  }
  guard = 0;
  while (cars.length < 26 && guard++ < 2000) {
    const horizontal = rnd() < 0.6;
    let x, y;
    if (horizontal) { x = 300 + rnd() * 3400; y = roadsY[Math.floor(rnd() * 3)] + (rnd() * 70 - 35); }
    else { x = roadsX[Math.floor(rnd() * 3)] + (rnd() * 70 - 35); y = 300 + rnd() * 3200; }
    if (nearBase(x, y, 260) || inPlaza(x, y, 40)) continue;
    if (cars.some((c) => Math.hypot(c.x - x, c.y - y) < 150)) continue;
    cars.push({ id: uid(), kind: 'car', x, y, w: horizontal ? 96 : 52, h: horizontal ? 52 : 96,
      rot: horizontal ? 0 : Math.PI / 2, color: ['#7a4a3a', '#4a5a6a', '#6a6a4a', '#5a3a4a', '#8a8a8a'][Math.floor(rnd() * 5)],
      seed: Math.floor(rnd() * 1e9), searched: false });
  }
  const addRes = (kind, n, hp) => {
    let g = 0, made = 0;
    while (made < n && g++ < 3000) {
      const x = 160 + rnd() * 3850, y = 160 + rnd() * 3480;
      if (onRoad(x, y, 10) || nearBase(x, y, 200) || inPlaza(x, y, 30)) continue;
      if (buildings.some((b) => Math.abs(b.x - x) < b.w / 2 + 40 && Math.abs(b.y - y) < b.h / 2 + 40)) continue;
      resources.push({ id: uid(), kind, x, y, hp, maxHp: hp, seed: Math.floor(rnd() * 1e9), respawn: 0 });
      made++;
    }
  };
  addRes('tree', 64, 40);
  addRes('rock', 30, 50);
  addRes('berry', 24, 10);
  // 広場の装飾
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    decor.push({ kind: 'pillar', x: PLAZA.x + Math.cos(a) * 520, y: PLAZA.y + Math.sin(a) * 520, seed: i });
    decor.push({ kind: 'lamp', x: PLAZA.x + Math.cos(a + 0.39) * 400, y: PLAZA.y + Math.sin(a + 0.39) * 400, seed: i });
  }
  for (let i = 0; i < 14; i++) {
    const a = rnd() * Math.PI * 2, r = 180 + rnd() * 430;
    decor.push({ kind: rnd() < 0.5 ? 'bones' : 'poison', x: PLAZA.x + Math.cos(a) * r, y: PLAZA.y + Math.sin(a) * r, seed: Math.floor(rnd() * 1e9) });
  }
  return { buildings, cars, resources, decor, roadsX, roadsY };
}

// ---- 部屋 ----
const rooms = new Map();
function makeRoomCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code;
  do { code = Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join(''); }
  while (rooms.has(code));
  return code;
}

function newPlayer(name, colorIdx) {
  return {
    id: uid(), name: String(name || 'プレイヤー').slice(0, 12) || 'プレイヤー',
    color: COLORS[colorIdx % COLORS.length],
    x: BASE_POS.x + (Math.random() * 120 - 60), y: BASE_POS.y + 130 + Math.random() * 60,
    vx: 0, vy: 0, aim: 0, facing: 1, walkPhase: 0, moving: false,
    hp: PLAYER_MAX_HP, hunger: 100, thirst: 100, dead: false, respawnTimer: 0,
    input: { dx: 0, dy: 0, aim: 0, dash: false },
    weapon: 'knife', attackCd: 0, hurtCd: 0,
    inv: { knife: true, axe: false, rifle: false, ammo: 0, food: 0, drink: 0, medkit: 0, wood: 0, stone: 0, berry: 0 },
    ws: null,
  };
}

function createRoom() {
  const code = makeRoomCode();
  const room = {
    code, seed: Math.floor(Math.random() * 1e9),
    players: new Map(), enemies: [], drops: [], structures: [],
    day: 1, phase: 'day', phaseTime: 0, baseHp: BASE_MAX_HP,
    over: false, victory: false, hordeSpawned: false, spawnTimer: 0,
    events: [], fx: [], lastSnapshot: 0, bossId: null,
  };
  room.world = generateWorld(room.seed);
  spawnBoss(room);
  for (let i = 0; i < 3; i++) spawnZombieAtEdge(room); // 1日目は少なめに3体から
  rooms.set(code, room);
  return room;
}

function resetRoom(room) {
  room.world = generateWorld(Math.floor(Math.random() * 1e9));
  room.enemies = []; room.drops = []; room.structures = [];
  room.day = 1; room.phase = 'day'; room.phaseTime = 0;
  room.baseHp = BASE_MAX_HP; room.over = false; room.victory = false;
  room.hordeSpawned = false; room.spawnTimer = 0;
  for (const p of room.players.values()) {
    const keepWs = p.ws, keepName = p.name, keepColor = p.color, keepId = p.id;
    Object.assign(p, newPlayer(keepName, 0));
    p.ws = keepWs; p.color = keepColor; p.id = keepId;
  }
  spawnBoss(room);
  for (let i = 0; i < 3; i++) spawnZombieAtEdge(room);
  pushEvent(room, '新しいゲームが始まった。拠点を守れ！');
  for (const p of room.players.values()) sendWorld(room, p);
}

function pushEvent(room, text) { room.events.push(text); if (room.events.length > 6) room.events.shift(); }
function pushFx(room, fx) { room.fx.push(fx); if (room.fx.length > 40) room.fx.shift(); }

// ---- 敵 ----
function spawnEnemy(room, kind, x, y) {
  const stats = {
    zombie:   { hp: 60, speed: 56, dmg: 8, r: 20 },
    skeleton: { hp: 45, speed: 78, dmg: 10, r: 18 },
    boss:     { hp: 2600, speed: 40, dmg: 26, r: 52 },
  }[kind];
  const e = {
    id: uid(), kind, x, y, hp: stats.hp, maxHp: stats.hp,
    speed: stats.speed * (0.9 + Math.random() * 0.2), dmg: stats.dmg, r: stats.r,
    aim: 0, walkPhase: Math.random() * 6, attackCd: 0, hurtCd: 0, wanderA: Math.random() * Math.PI * 2, wanderT: 0,
    swingCd: 0, shockCd: 5, shockTele: 0,
  };
  room.enemies.push(e);
  return e;
}
function spawnBoss(room) {
  const boss = spawnEnemy(room, 'boss', PLAZA.x, PLAZA.y - 240);
  room.bossId = boss.id;
}
function zombieCap(room) {
  // 1日目5体 → 7日目昼17体・夜20体で頭打ち（抑えめ）
  const dayCap = Math.min(5 + (room.day - 1) * 2, 17);
  return room.phase === 'night' ? Math.min(dayCap + 3, 20) : dayCap;
}
function spawnZombieAtEdge(room) {
  const players = [...room.players.values()].filter((p) => !p.dead);
  for (let tries = 0; tries < 12; tries++) {
    const a = Math.random() * Math.PI * 2;
    const anchor = players.length && Math.random() < 0.7
      ? players[Math.floor(Math.random() * players.length)] : BASE_POS;
    const r = 620 + Math.random() * 320;
    const x = clamp(anchor.x + Math.cos(a) * r, 60, WORLD.w - 60);
    const y = clamp(anchor.y + Math.sin(a) * r, 60, WORLD.h - 60);
    if (players.some((p) => Math.hypot(p.x - x, p.y - y) < 460)) continue;
    if (room.world.buildings.some((b) => Math.abs(b.x - x) < b.w / 2 + 30 && Math.abs(b.y - y) < b.h / 2 + 30)) continue;
    const kind = room.day >= 2 && Math.random() < 0.22 ? 'skeleton' : 'zombie';
    spawnEnemy(room, kind, x, y);
    return;
  }
}
function spawnHorde(room) {
  for (let i = 0; i < 38; i++) {
    const a = (i / 38) * Math.PI * 2 + Math.random() * 0.2;
    const r = 780 + Math.random() * 260;
    const kind = Math.random() < 0.25 ? 'skeleton' : 'zombie';
    spawnEnemy(room, kind,
      clamp(BASE_POS.x + Math.cos(a) * r, 60, WORLD.w - 60),
      clamp(BASE_POS.y + Math.sin(a) * r, 60, WORLD.h - 60));
  }
  pushEvent(room, '⚠ 7日目の夜！ ゾンビの大群が拠点を襲う！');
}

// ---- 衝突 ----
function solidsFor(room, isPlayer) {
  const list = [];
  for (const b of room.world.buildings) {
    const t = 9; // 壁の半分の厚み。南壁中央に幅56の扉口を開ける
    list.push({ x: b.x, y: b.y - b.h / 2, hw: b.w / 2, hh: t });
    list.push({ x: b.x - b.w / 2, y: b.y, hw: t, hh: b.h / 2 });
    list.push({ x: b.x + b.w / 2, y: b.y, hw: t, hh: b.h / 2 });
    const segW = (b.w / 2 - 28) / 2;
    list.push({ x: b.x - 28 - segW, y: b.y + b.h / 2, hw: segW, hh: t });
    list.push({ x: b.x + 28 + segW, y: b.y + b.h / 2, hw: segW, hh: t });
    for (const pr of b.props || []) list.push({ x: pr.x, y: pr.y, hw: pr.w / 2, hh: pr.h / 2 });
  }
  for (const s of room.structures) {
    if (s.kind === 'campfire') continue;
    if (isPlayer && s.kind === 'gate') continue;
    list.push({ x: s.x, y: s.y, hw: s.w / 2, hh: s.h / 2, struct: s });
  }
  return list;
}
function collide(room, ent, r, isPlayer) {
  ent.x = clamp(ent.x, r, WORLD.w - r);
  ent.y = clamp(ent.y, r, WORLD.h - r);
  // 噴水
  const fd = Math.hypot(ent.x - PLAZA.x, ent.y - PLAZA.y);
  if (fd < 95 + r && fd > 0.01) {
    ent.x = PLAZA.x + ((ent.x - PLAZA.x) / fd) * (95 + r);
    ent.y = PLAZA.y + ((ent.y - PLAZA.y) / fd) * (95 + r);
  }
  // 拠点コア
  const bd = Math.hypot(ent.x - BASE_POS.x, ent.y - BASE_POS.y);
  if (bd < 46 + r && bd > 0.01) {
    ent.x = BASE_POS.x + ((ent.x - BASE_POS.x) / bd) * (46 + r);
    ent.y = BASE_POS.y + ((ent.y - BASE_POS.y) / bd) * (46 + r);
  }
  for (const s of solidsFor(room, isPlayer)) {
    const dx = ent.x - s.x, dy = ent.y - s.y;
    if (Math.abs(dx) < s.hw + r && Math.abs(dy) < s.hh + r) {
      const pushX = s.hw + r - Math.abs(dx), pushY = s.hh + r - Math.abs(dy);
      if (pushX < pushY) ent.x = s.x + Math.sign(dx || 1) * (s.hw + r);
      else ent.y = s.y + Math.sign(dy || 1) * (s.hh + r);
    }
  }
}
function segmentBlocked(room, a, b) {
  // 噴水または壁が間にあるか（衝撃波回避用）
  const steps = 24;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
    if (Math.hypot(x - PLAZA.x, y - PLAZA.y) < 95) return true;
    for (const s of room.structures) {
      if (s.kind === 'campfire') continue;
      if (Math.abs(x - s.x) < s.w / 2 && Math.abs(y - s.y) < s.h / 2) return true;
    }
    for (const bl of room.world.buildings) {
      if (Math.abs(x - bl.x) < bl.w / 2 && Math.abs(y - bl.y) < bl.h / 2) return true;
    }
  }
  return false;
}

// ---- アクション ----
function addDrop(room, kind, amount, x, y) {
  room.drops.push({ id: uid(), kind, amount, x: x + Math.random() * 30 - 15, y: y + Math.random() * 30 - 15 });
}
function damageEnemy(room, e, dmg, fromPlayer) {
  e.hp -= dmg; e.hurtCd = 0.15;
  pushFx(room, { type: 'hit', x: Math.round(e.x), y: Math.round(e.y - 30), dmg: Math.round(dmg) });
  if (e.hp <= 0) {
    e.dead = true;
    if (e.kind === 'boss') {
      pushEvent(room, '💀 アンデッドの王を倒した！');
      addDrop(room, 'medkit', 2, e.x, e.y);
      addDrop(room, 'ammo', 30, e.x, e.y);
      addDrop(room, 'food', 5, e.x, e.y);
    } else {
      addDrop(room, 'ammo', 2 + Math.floor(Math.random() * 4), e.x, e.y); // 必ず弾薬
      if (Math.random() < 0.18) addDrop(room, 'food', 1, e.x, e.y);
      if (Math.random() < 0.12) addDrop(room, 'drink', 1, e.x, e.y);
    }
  }
}
function playerAttack(room, p) {
  if (p.dead || room.over || p.attackCd > 0) return;
  const w = WEAPONS[p.weapon] || WEAPONS.bare;
  if (p.weapon === 'rifle') {
    if (p.inv.ammo <= 0) { pushFx(room, { type: 'msg', to: p.id, text: '弾薬がない！' }); p.attackCd = 0.3; return; }
    p.inv.ammo--;
  }
  p.attackCd = w.cd;
  const aim = p.input.aim;
  p.aim = aim;
  pushFx(room, { type: 'swing', x: Math.round(p.x), y: Math.round(p.y), aim: +aim.toFixed(2), weapon: p.weapon, pid: p.id });
  let hitSomething = false;
  if (p.weapon === 'rifle') {
    // ヒットスキャン: 射線に最も近い敵
    let best = null, bestT = Infinity;
    for (const e of room.enemies) {
      if (e.dead) continue;
      const dx = e.x - p.x, dy = e.y - p.y;
      const t = dx * Math.cos(aim) + dy * Math.sin(aim);
      if (t < 0 || t > w.range) continue;
      const perp = Math.abs(-dx * Math.sin(aim) + dy * Math.cos(aim));
      if (perp < e.r + 8 && t < bestT) { best = e; bestT = t; }
    }
    const endX = p.x + Math.cos(aim) * (best ? bestT : w.range);
    const endY = p.y + Math.sin(aim) * (best ? bestT : w.range);
    pushFx(room, { type: 'shot', x: Math.round(p.x), y: Math.round(p.y), x2: Math.round(endX), y2: Math.round(endY) });
    if (best) { damageEnemy(room, best, w.dmg, p); hitSomething = true; }
  } else {
    for (const e of room.enemies) {
      if (e.dead) continue;
      const d = dist(p, e);
      if (d < w.range + e.r && Math.abs(angDiff(Math.atan2(e.y - p.y, e.x - p.x), aim)) < w.arc / 2) {
        damageEnemy(room, e, w.dmg, p);
        e.x += Math.cos(aim) * 14; e.y += Math.sin(aim) * 14;
        hitSomething = true;
      }
    }
    if (!hitSomething) {
      // 資源採取
      for (const r of room.world.resources) {
        if (r.hp <= 0) continue;
        const d = dist(p, r);
        if (d < w.range + 26 && Math.abs(angDiff(Math.atan2(r.y - p.y, r.x - p.x), aim)) < w.arc / 2) {
          r.hp -= w.dmg;
          pushFx(room, { type: 'hit', x: Math.round(r.x), y: Math.round(r.y - 30), dmg: Math.round(w.dmg) });
          if (r.hp <= 0) {
            r.respawn = 90;
            if (r.kind === 'tree') { p.inv.wood += 3; pushFx(room, { type: 'msg', to: p.id, text: '木材+3' }); }
            if (r.kind === 'rock') { p.inv.stone += 3; pushFx(room, { type: 'msg', to: p.id, text: '石材+3' }); }
            if (r.kind === 'berry') { p.inv.berry += 2; pushFx(room, { type: 'msg', to: p.id, text: 'ベリー+2' }); }
          }
          break;
        }
      }
    }
  }
}

const LOOT_TABLE = [
  ['nothing', 0.30], ['food', 0.22], ['drink', 0.18], ['ammo', 0.15],
  ['medkit', 0.07], ['rifle', 0.04], ['axe', 0.04],
];
function rollLoot(room, p, spot) {
  let roll = Math.random(), acc = 0, got = 'nothing';
  for (const [kind, prob] of LOOT_TABLE) { acc += prob; if (roll < acc) { got = kind; break; } }
  const label = { nothing: '何もなかった…', food: '食料を手に入れた！', drink: '飲み物を手に入れた！',
    ammo: '弾薬を手に入れた！', medkit: '回復キットを手に入れた！', rifle: 'ライフルを手に入れた！', axe: '斧を手に入れた！' }[got];
  if (got === 'food') p.inv.food += 1 + Math.floor(Math.random() * 2);
  if (got === 'drink') p.inv.drink += 1;
  if (got === 'ammo') p.inv.ammo += 6 + Math.floor(Math.random() * 8);
  if (got === 'medkit') p.inv.medkit += 1;
  if (got === 'rifle') { if (p.inv.rifle) p.inv.ammo += 10; p.inv.rifle = true; }
  if (got === 'axe') { if (p.inv.axe) p.inv.wood += 4; p.inv.axe = true; }
  pushFx(room, { type: 'msg', to: p.id, text: label });
}

function playerInteract(room, p) {
  if (p.dead || room.over) return;
  // 商人
  if (dist(p, MERCHANT_POS) < 110) {
    pushFx(room, { type: 'openMerchant', to: p.id });
    return;
  }
  // 廃車（建物は扉から入って室内ルートを拾う）
  let best = null, bestD = 150;
  for (const s of room.world.cars) {
    if (s.searched) continue;
    const d = Math.max(0, dist(p, s) - Math.max(s.w, s.h) / 2);
    if (d < bestD) { best = s; bestD = d; }
  }
  if (best) {
    best.searched = true;
    rollLoot(room, p, best);
    return;
  }
  const nearBuilding = room.world.buildings.some((b) =>
    Math.abs(p.x - b.x) < b.w / 2 + 70 && Math.abs(p.y - b.y) < b.h / 2 + 70);
  pushFx(room, { type: 'msg', to: p.id, text: nearBuilding ? '南側の扉から中に入れるよ' : '調べられるものが近くにない' });
}

function playerUse(room, p, item) {
  if (p.dead || room.over) return;
  if (item === 'food' && p.inv.food > 0) { p.inv.food--; p.hunger = clamp(p.hunger + 45, 0, 100); }
  else if (item === 'drink' && p.inv.drink > 0) { p.inv.drink--; p.thirst = clamp(p.thirst + 50, 0, 100); }
  else if (item === 'medkit' && p.inv.medkit > 0) { p.inv.medkit--; p.hp = clamp(p.hp + 50, 0, PLAYER_MAX_HP); }
  else if (item === 'berry' && p.inv.berry > 0) { p.inv.berry--; p.hunger = clamp(p.hunger + 15, 0, 100); p.thirst = clamp(p.thirst + 8, 0, 100); }
}

function playerTrade(room, p, what) {
  if (p.dead || room.over || dist(p, MERCHANT_POS) > 160) return;
  const trades = { axe: 7, rifle: 10, medkit: 3 };
  const cost = trades[what];
  if (!cost) return;
  if (p.inv.food < cost) { pushFx(room, { type: 'msg', to: p.id, text: '食料が足りない' }); return; }
  p.inv.food -= cost;
  if (what === 'axe') p.inv.axe = true;
  if (what === 'rifle') { p.inv.rifle = true; p.inv.ammo += 12; }
  if (what === 'medkit') p.inv.medkit += 1;
  pushFx(room, { type: 'msg', to: p.id, text: '取引した！' });
}

function playerBuild(room, p, kind, vertical) {
  if (p.dead || room.over) return;
  const cost = BUILD_COST[kind];
  if (!cost) return;
  if (p.inv.wood < cost.wood || p.inv.stone < cost.stone) {
    pushFx(room, { type: 'msg', to: p.id, text: '素材が足りない' });
    return;
  }
  const d = 78;
  const x = clamp(p.x + Math.cos(p.input.aim) * d, 40, WORLD.w - 40);
  const y = clamp(p.y + Math.sin(p.input.aim) * d, 40, WORLD.h - 40);
  if (Math.hypot(x - BASE_POS.x, y - BASE_POS.y) < 80 || Math.hypot(x - PLAZA.x, y - PLAZA.y) < 120) {
    pushFx(room, { type: 'msg', to: p.id, text: 'そこには建てられない' });
    return;
  }
  p.inv.wood -= cost.wood; p.inv.stone -= cost.stone;
  const horiz = !vertical;
  room.structures.push({
    id: uid(), kind, x, y,
    w: kind === 'campfire' || kind === 'turret' ? 52 : (horiz ? 96 : 34),
    h: kind === 'campfire' || kind === 'turret' ? 52 : (horiz ? 34 : 96),
    hp: cost.hp, maxHp: cost.hp, cd: 0, vertical: !!vertical,
  });
  pushFx(room, { type: 'msg', to: p.id, text: '建築した！' });
}

// ---- シミュレーション ----
function tickRoom(room, dt) {
  if (room.over) return;
  // 昼夜
  room.phaseTime += dt;
  const phaseLen = room.phase === 'day' ? DAY_LEN : NIGHT_LEN;
  if (room.phaseTime >= phaseLen) {
    room.phaseTime = 0;
    if (room.phase === 'day') {
      room.phase = 'night';
      pushEvent(room, `🌙 ${room.day}日目の夜になった`);
      if (room.day === 7 && !room.hordeSpawned) { room.hordeSpawned = true; spawnHorde(room); }
    } else {
      room.phase = 'day';
      room.day++;
      pushEvent(room, `☀ ${room.day}日目の朝`);
      if (room.day === 8 && !room.victory) {
        room.victory = true;
        pushEvent(room, '🏆 7日目の夜を生き延びた！ このまま続けられる（ゾンビ強化）');
      }
    }
  }
  const night = room.phase === 'night';
  const dmgMul = (night ? 1.2 : 1) * (room.day >= 8 ? 1.18 : 1);

  // ゾンビ補充
  room.spawnTimer -= dt;
  const aliveZombies = room.enemies.filter((e) => !e.dead && e.kind !== 'boss').length;
  if (room.spawnTimer <= 0) {
    room.spawnTimer = 3.5;
    if (aliveZombies < zombieCap(room)) spawnZombieAtEdge(room);
  }

  // プレイヤー
  for (const p of room.players.values()) {
    p.attackCd = Math.max(0, p.attackCd - dt);
    p.hurtCd = Math.max(0, p.hurtCd - dt);
    if (p.dead) {
      p.respawnTimer -= dt;
      if (p.respawnTimer <= 0 && ![...room.players.values()].every((q) => q.dead)) {
        p.dead = false; p.hp = PLAYER_MAX_HP; p.hunger = Math.max(p.hunger, 50); p.thirst = Math.max(p.thirst, 50);
        p.x = BASE_POS.x; p.y = BASE_POS.y + 140;
        pushEvent(room, `${p.name} が拠点で復活した`);
      }
      continue;
    }
    const { dx, dy, dash } = p.input;
    const len = Math.hypot(dx, dy);
    p.moving = len > 0.1;
    if (p.moving) {
      const sp = PLAYER_SPEED * (dash ? 1.45 : 1);
      p.x += (dx / Math.max(1, len)) * sp * dt * Math.min(1, len);
      p.y += (dy / Math.max(1, len)) * sp * dt * Math.min(1, len);
      p.walkPhase += dt * (dash ? 13 : 10);
      if (Math.abs(dx) > 0.1) p.facing = dx > 0 ? 1 : -1;
    }
    p.aim = p.input.aim;
    collide(room, p, 18, true);
    // 空腹・渇き・回復
    p.hunger = clamp(p.hunger - dt * (100 / 620) * (dash && p.moving ? 1.5 : 1), 0, 100);
    p.thirst = clamp(p.thirst - dt * (100 / 500), 0, 100);
    if (p.hunger >= 99 && p.thirst >= 99) p.hp = clamp(p.hp + dt * 2.2, 0, PLAYER_MAX_HP);
    if (p.hunger <= 0 || p.thirst <= 0) p.hp -= dt * 1.6;
    // 焚き火
    for (const s of room.structures) {
      if (s.kind === 'campfire' && dist(p, s) < 110) p.hp = clamp(p.hp + dt * 3, 0, PLAYER_MAX_HP);
    }
    // 室内ルート拾得（サーバー権威で二重取得防止）
    for (const b of room.world.buildings) {
      if (Math.abs(p.x - b.x) > b.w / 2 || Math.abs(p.y - b.y) > b.h / 2) continue;
      for (const l of b.loot || []) {
        if (l.taken || dist(p, l) >= 44) continue;
        l.taken = true;
        const label = { food: '食料', drink: '飲み物', ammo: '弾薬', medkit: '回復キット', rifle: 'ライフル', axe: '斧' }[l.kind];
        if (l.kind === 'rifle') { if (p.inv.rifle) p.inv.ammo += 10; p.inv.rifle = true; }
        else if (l.kind === 'axe') { if (p.inv.axe) p.inv.wood += 4; p.inv.axe = true; }
        else p.inv[l.kind] += l.amount;
        pushFx(room, { type: 'msg', to: p.id, text: `${label}を手に入れた！` });
      }
    }
    // ドロップ拾得
    for (const d of room.drops) {
      if (d.taken) continue;
      if (dist(p, d) < 42) {
        d.taken = true;
        if (d.kind === 'ammo') p.inv.ammo += d.amount;
        if (d.kind === 'food') p.inv.food += d.amount;
        if (d.kind === 'drink') p.inv.drink += d.amount;
        if (d.kind === 'medkit') p.inv.medkit += d.amount;
        pushFx(room, { type: 'msg', to: p.id, text: `${{ ammo: '弾薬', food: '食料', drink: '飲み物', medkit: '回復キット' }[d.kind]}+${d.amount}` });
      }
    }
    if (p.hp <= 0) {
      p.hp = 0; p.dead = true; p.respawnTimer = 6;
      pushEvent(room, `${p.name} が倒れた！`);
      if ([...room.players.values()].every((q) => q.dead)) {
        room.over = true;
        pushEvent(room, '💀 全員倒れた… ゲームオーバー');
      }
    }
  }
  room.drops = room.drops.filter((d) => !d.taken);

  // 資源リスポーン
  for (const r of room.world.resources) {
    if (r.hp <= 0 && r.respawn > 0) { r.respawn -= dt; if (r.respawn <= 0) r.hp = r.maxHp; }
  }

  // タレット・棘
  for (const s of room.structures) {
    s.cd = Math.max(0, (s.cd || 0) - dt);
    if (s.kind === 'turret' && s.cd <= 0) {
      let best = null, bestD = 340;
      for (const e of room.enemies) {
        if (e.dead) continue;
        const d = dist(s, e);
        if (d < bestD) { best = e; bestD = d; }
      }
      if (best) {
        s.cd = 0.7;
        pushFx(room, { type: 'shot', x: Math.round(s.x), y: Math.round(s.y - 18), x2: Math.round(best.x), y2: Math.round(best.y) });
        damageEnemy(room, best, 14, null);
      }
    }
    if (s.kind === 'spike') {
      for (const e of room.enemies) {
        if (e.dead || e.kind === 'boss') continue;
        if (Math.abs(e.x - s.x) < s.w / 2 + e.r && Math.abs(e.y - s.y) < s.h / 2 + e.r) {
          e.spikeCd = (e.spikeCd || 0) - dt;
          if (e.spikeCd <= 0) { e.spikeCd = 0.6; s.hp -= 4; damageEnemy(room, e, 9, null); }
        }
      }
    }
  }
  room.structures = room.structures.filter((s) => s.hp > 0);

  // 敵AI
  const alivePlayers = [...room.players.values()].filter((p) => !p.dead);
  for (const e of room.enemies) {
    if (e.dead) continue;
    e.attackCd = Math.max(0, e.attackCd - dt);
    e.hurtCd = Math.max(0, e.hurtCd - dt);
    e.swingCd = Math.max(0, (e.swingCd || 0) - dt);
    // ターゲット決定
    let target = null, targetD = Infinity;
    for (const p of alivePlayers) {
      const d = dist(e, p);
      if (d < targetD) { target = p; targetD = d; }
    }
    const aggroRange = e.kind === 'boss' ? 640 : (night ? 620 : 460);
    const goBase = e.kind !== 'boss' && (night || targetD > aggroRange);
    let tx, ty, attackTarget = null; // attackTarget: {type:'player'|'base'|'struct', ref}
    if (e.kind === 'boss') {
      if (target && targetD < aggroRange) { tx = target.x; ty = target.y; attackTarget = { type: 'player', ref: target }; }
      else { tx = PLAZA.x; ty = PLAZA.y - 240; }
    } else if (goBase && (!target || targetD > 300)) {
      tx = BASE_POS.x; ty = BASE_POS.y; attackTarget = { type: 'base' };
    } else if (target) {
      tx = target.x; ty = target.y; attackTarget = { type: 'player', ref: target };
    } else { tx = e.x; ty = e.y; }

    const dTarget = Math.hypot(tx - e.x, ty - e.y);
    const stopDist = attackTarget && attackTarget.type === 'base' ? 78 : (e.r + 26);
    // 近くの建築物を殴る（進路を塞ぐ壁）
    let structTarget = null;
    if (e.kind !== 'boss') {
      for (const s of room.structures) {
        if (s.kind === 'campfire' || s.kind === 'spike') continue;
        if (Math.abs(e.x - s.x) < s.w / 2 + e.r + 6 && Math.abs(e.y - s.y) < s.h / 2 + e.r + 6) { structTarget = s; break; }
      }
    }
    if (structTarget && dTarget > stopDist) attackTarget = { type: 'struct', ref: structTarget };

    const canAttack = attackTarget && (
      (attackTarget.type === 'player' && targetD < e.r + 34) ||
      (attackTarget.type === 'base' && dTarget < 92) ||
      (attackTarget.type === 'struct'));
    if (canAttack && e.attackCd <= 0) {
      e.attackCd = e.kind === 'boss' ? 1.6 : 0.9;
      const dmg = e.dmg * dmgMul;
      if (attackTarget.type === 'player') {
        const p = attackTarget.ref;
        p.hp -= dmg; p.hurtCd = 0.25;
        pushFx(room, { type: 'hurt', to: p.id });
      } else if (attackTarget.type === 'base') {
        room.baseHp -= dmg;
        pushFx(room, { type: 'baseHit', x: BASE_POS.x, y: BASE_POS.y });
        if (room.baseHp <= 0) {
          room.baseHp = 0; room.over = true;
          pushEvent(room, '💀 拠点コアが破壊された… ゲームオーバー');
        }
      } else if (attackTarget.type === 'struct') {
        attackTarget.ref.hp -= dmg;
      }
      if (e.kind === 'boss') pushFx(room, { type: 'bossSwing', x: Math.round(e.x), y: Math.round(e.y), aim: +e.aim.toFixed(2) });
    }

    // ボス衝撃波
    if (e.kind === 'boss') {
      e.shockCd -= dt;
      if (e.shockTele > 0) {
        e.shockTele -= dt;
        if (e.shockTele <= 0) {
          pushFx(room, { type: 'shockwave', x: Math.round(e.x), y: Math.round(e.y), r: 300 });
          for (const p of alivePlayers) {
            if (dist(e, p) < 300 && !segmentBlocked(room, e, p)) {
              p.hp -= 30; p.hurtCd = 0.3;
              pushFx(room, { type: 'hurt', to: p.id });
            }
          }
          e.shockCd = 7;
        }
      } else if (e.shockCd <= 0 && target && targetD < 430) {
        e.shockTele = 1.2;
        pushFx(room, { type: 'shockTele', x: Math.round(e.x), y: Math.round(e.y), r: 300 });
      }
    }

    // 移動
    if (dTarget > stopDist && !structTarget) {
      const sp = e.speed * (night && e.kind !== 'boss' ? 1.15 : 1);
      const a = Math.atan2(ty - e.y, tx - e.x);
      e.aim = a;
      e.x += Math.cos(a) * sp * dt;
      e.y += Math.sin(a) * sp * dt;
      e.walkPhase += dt * 8;
    } else if (target) {
      e.aim = Math.atan2(target.y - e.y, target.x - e.x);
    }
    collide(room, e, e.r, false);
  }
  room.enemies = room.enemies.filter((e) => !e.dead);
}

// ---- 送信 ----
function send(ws, obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}
function sendWorld(room, p) {
  send(p.ws, {
    t: 'world', code: room.code, you: p.id,
    world: { w: WORLD.w, h: WORLD.h, base: BASE_POS, merchant: MERCHANT_POS, plaza: PLAZA,
      buildings: room.world.buildings, cars: room.world.cars,
      resources: room.world.resources.map((r) => ({ id: r.id, kind: r.kind, x: Math.round(r.x), y: Math.round(r.y), seed: r.seed })),
      decor: room.world.decor, roadsX: room.world.roadsX, roadsY: room.world.roadsY },
  });
}
function snapshot(room) {
  const phaseLen = room.phase === 'day' ? DAY_LEN : NIGHT_LEN;
  return {
    t: 'state',
    day: room.day, phase: room.phase, timeLeft: Math.ceil(phaseLen - room.phaseTime),
    phaseLen, baseHp: Math.ceil(room.baseHp), baseMaxHp: BASE_MAX_HP,
    over: room.over, victory: room.victory,
    players: [...room.players.values()].map((p) => ({
      id: p.id, name: p.name, color: p.color,
      x: Math.round(p.x), y: Math.round(p.y), aim: +p.aim.toFixed(2), facing: p.facing,
      walk: +p.walkPhase.toFixed(1), moving: p.moving, dead: p.dead,
      hp: Math.ceil(p.hp), hunger: Math.round(p.hunger), thirst: Math.round(p.thirst),
      weapon: p.weapon, hurt: p.hurtCd > 0, inv: p.inv,
    })),
    enemies: room.enemies.map((e) => ({
      id: e.id, kind: e.kind, x: Math.round(e.x), y: Math.round(e.y),
      hp: Math.ceil(e.hp), maxHp: e.maxHp, aim: +e.aim.toFixed(2),
      walk: +e.walkPhase.toFixed(1), hurt: e.hurtCd > 0, shockTele: e.shockTele > 0,
    })),
    drops: room.drops.map((d) => ({ id: d.id, kind: d.kind, amount: d.amount, x: Math.round(d.x), y: Math.round(d.y) })),
    structures: room.structures.map((s) => ({ id: s.id, kind: s.kind, x: Math.round(s.x), y: Math.round(s.y),
      w: s.w, h: s.h, hp: Math.ceil(s.hp), maxHp: s.maxHp })),
    searched: room.world.cars.filter((s) => s.searched).map((s) => s.id),
    lootTaken: room.world.buildings.flatMap((b) => (b.loot || []).filter((l) => l.taken).map((l) => l.id)),
    zombieCap: zombieCap(room),
    resDown: room.world.resources.filter((r) => r.hp <= 0).map((r) => r.id),
    events: room.events.splice(0),
    fx: room.fx.splice(0),
  };
}
function broadcast(room) {
  const msg = JSON.stringify(snapshot(room));
  for (const p of room.players.values()) if (p.ws && p.ws.readyState === 1) p.ws.send(msg);
}

// ---- HTTP静的配信 ----
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8' };
const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  if (urlPath === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok'); return; }
  if (!PUBLIC_FILES.has(urlPath)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return; }
  const filePath = path.normalize(path.join(PUBLIC_DIR, urlPath));
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

// ---- WebSocket ----
const wss = new WebSocketServer({ server });
wss.on('connection', (ws) => {
  let room = null, player = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  const joinRoom = (targetRoom, name) => {
    if (targetRoom.players.size >= 4) { send(ws, { t: 'error', text: '部屋が満員です（最大4人）' }); return; }
    room = targetRoom;
    player = newPlayer(name, room.players.size);
    player.ws = ws;
    room.players.set(player.id, player);
    sendWorld(room, player);
    pushEvent(room, `${player.name} が参加した（${room.players.size}/4人）`);
    broadcast(room);
  };

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;

    if (msg.t === 'create') { if (!room) joinRoom(createRoom(), msg.name); return; }
    if (msg.t === 'join') {
      if (room) return;
      const code = String(msg.code || '').trim().toUpperCase();
      const target = rooms.get(code);
      if (!target) { send(ws, { t: 'error', text: 'その部屋コードの部屋が見つかりません' }); return; }
      joinRoom(target, msg.name);
      return;
    }
    if (!room || !player) return;

    switch (msg.t) {
      case 'input': {
        const dx = clamp(Number(msg.dx) || 0, -1, 1), dy = clamp(Number(msg.dy) || 0, -1, 1);
        player.input = { dx, dy, aim: Number(msg.aim) || 0, dash: !!msg.dash };
        break;
      }
      case 'attack': playerAttack(room, player); break;
      case 'interact': playerInteract(room, player); break;
      case 'use': playerUse(room, player, String(msg.item || '')); break;
      case 'trade': playerTrade(room, player, String(msg.what || '')); break;
      case 'build': playerBuild(room, player, String(msg.kind || ''), !!msg.vertical); break;
      case 'select': {
        const w = String(msg.weapon || 'bare');
        if (w === 'bare' || player.inv[w]) player.weapon = w;
        break;
      }
      case 'restart': if (room.over || room.victory) resetRoom(room); break;
      case 'test': {
        if (process.env.TEST_HOOKS !== '1') break;
        if (msg.action === 'giveRifle') { player.inv.rifle = true; player.inv.ammo += 20; player.weapon = 'rifle'; }
        if (msg.action === 'teleport') { player.x = Number(msg.x) || player.x; player.y = Number(msg.y) || player.y; }
        if (msg.action === 'spawnZombie') spawnEnemy(room, 'zombie', Number(msg.x) || player.x + 180, Number(msg.y) || player.y);
        if (msg.action === 'setDayPhase') { room.day = Number(msg.day) || room.day; room.phase = msg.phase === 'night' ? 'night' : 'day'; room.phaseTime = 0; }
        if (msg.action === 'clearEnemies') room.enemies = room.enemies.filter((e) => e.kind === 'boss');
        break;
      }
      case 'ping': send(ws, { t: 'pong' }); break;
    }
  });

  ws.on('close', () => {
    if (room && player) {
      room.players.delete(player.id);
      pushEvent(room, `${player.name} が退出した`);
      if (room.players.size === 0) rooms.delete(room.code);
      else broadcast(room);
    }
  });
});

// ハートビート
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

// メインループ
let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.1, (now - lastTick) / 1000);
  lastTick = now;
  for (const room of rooms.values()) {
    tickRoom(room, dt);
    if (now - room.lastSnapshot >= SNAPSHOT_MS) {
      room.lastSnapshot = now;
      broadcast(room);
    }
  }
}, TICK_MS);

server.listen(PORT, () => {
  console.log(`カースサバイバル Web版: http://localhost:${PORT}`);
});
