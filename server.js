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
// マップ: 中央の街 + 北・西・南の街（各5200x3800、十字配置）
const TOWN_W = 5200, TOWN_H = 3800;
const WORLD = { w: TOWN_W * 3, h: TOWN_H * 3 };
const REGIONS = {
  center: { key: 'center', name: '中央の街', ox: TOWN_W, oy: TOWN_H, mult: 1 },
  north:  { key: 'north',  name: '北の街',   ox: TOWN_W, oy: 0,        mult: 2 },
  west:   { key: 'west',   name: '西の街',   ox: 0,      oy: TOWN_H,   mult: 3 },
  south:  { key: 'south',  name: '南の街',   ox: TOWN_W, oy: TOWN_H*2, mult: 4 },
};
const REGION_CAP = 8; // 北・西・南それぞれのゾンビ上限（中央とは別枠）
const BASE_POS = { x: TOWN_W + 760, y: TOWN_H + 1500 };
const MERCHANT_POS = { x: TOWN_W + 920, y: TOWN_H + 1360 };
const PLAZA = { x: TOWN_W + 4450, y: TOWN_H + 1900, r: 650 };
// 街の境界壁: 街同士をつなぐ道路（北-中央-南の縦道 x=7800、西-中央の横道 y=5700、
// どちらも幅156）の部分だけ開けて、それ以外の街の境界と外周は通れない壁にする。
// 広場は中央の街の東側の内部にあるので、横道を東へ進めばそのまま入れる（壁で塞がない）。
const BORDER_WALL_T = 36; // 壁の厚み（見た目と当たり判定で共通）
const ROAD_GAP = 156;     // 開口部の幅＝接続道路の幅
const TOWN_GATES = [
  { a: 'north', b: 'center', x: TOWN_W + 2600, y: TOWN_H },
  { a: 'west',  b: 'center', x: TOWN_W,        y: TOWN_H + 1900 },
  { a: 'south', b: 'center', x: TOWN_W + 2600, y: TOWN_H * 2 },
];
function makeBorderWalls() {
  const t = BORDER_WALL_T, half = t / 2, gap = ROAD_GAP / 2;
  const walls = [];
  // 横向きの壁（中心線 y、x1〜x2）。openX があればその中心に幅156の開口部を作る
  const hWall = (y, x1, x2, openX = null) => {
    if (openX == null) { walls.push({ x: x1, y: y - half, w: x2 - x1, h: t }); return; }
    walls.push({ x: x1, y: y - half, w: (openX - gap) - x1, h: t });
    walls.push({ x: openX + gap, y: y - half, w: x2 - (openX + gap), h: t });
  };
  // 縦向きの壁（中心線 x、y1〜y2）
  const vWall = (x, y1, y2, openY = null) => {
    if (openY == null) { walls.push({ x: x - half, y: y1, w: t, h: y2 - y1 }); return; }
    walls.push({ x: x - half, y: y1, w: t, h: (openY - gap) - y1 });
    walls.push({ x: x - half, y: openY + gap, w: t, h: y2 - (openY + gap) });
  };
  // 街同士の境界（接続道路のところだけ開く）
  hWall(TOWN_H, TOWN_W, TOWN_W * 2, TOWN_W + 2600);       // 北-中央
  hWall(TOWN_H * 2, TOWN_W, TOWN_W * 2, TOWN_W + 2600);   // 中央-南
  vWall(TOWN_W, TOWN_H, TOWN_H * 2, TOWN_H + 1900);       // 西-中央
  // 外周（街のない四隅・東側の空き地へ出られないようにする）
  hWall(0, TOWN_W, TOWN_W * 2);                            // 北の街の北
  vWall(TOWN_W, 0, TOWN_H);                                // 北の街の西
  vWall(TOWN_W * 2, 0, TOWN_H);                            // 北の街の東
  vWall(0, TOWN_H, TOWN_H * 2);                            // 西の街の西
  hWall(TOWN_H, 0, TOWN_W);                                // 西の街の北
  hWall(TOWN_H * 2, 0, TOWN_W);                            // 西の街の南
  hWall(TOWN_H * 3, TOWN_W, TOWN_W * 2);                   // 南の街の南
  vWall(TOWN_W, TOWN_H * 2, TOWN_H * 3);                   // 南の街の西
  vWall(TOWN_W * 2, TOWN_H * 2, TOWN_H * 3);               // 南の街の東
  vWall(TOWN_W * 2, TOWN_H, TOWN_H * 2);                   // 中央の街の東（広場の東側）
  return walls;
}
const BORDER_WALLS = makeBorderWalls();
function regionAt(x, y) {
  for (const r of Object.values(REGIONS)) {
    if (x >= r.ox && x < r.ox + TOWN_W && y >= r.oy && y < r.oy + TOWN_H) return r;
  }
  return null;
}
const DAY_LEN = Number(process.env.DAY_SECONDS) || 360; // 昼6分
const NIGHT_LEN = Number(process.env.NIGHT_SECONDS) || 120; // 夜2分
const PLAYER_SPEED = 143;
const PLAYER_RADIUS = 15; // 足元の判定。見た目より少し小さくして扉・角で引っかかりにくくする
const DOOR_HALF = 42; // 建物の扉口は幅84（旧56は有効幅が狭く入りにくかった）
const PLAYER_MAX_HP = 100;
const BASE_MAX_HP = 1400;
const TICK_MS = 50;          // シミュレーション 20Hz
const SNAPSHOT_MS = 100;     // 状態送信 10Hz
const COLORS = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#9b59b6', '#e67e22', '#ecf0f1', '#fd79a8'];
const WEAPONS = {
  bare:  { dmg: 5,  range: 62,  arc: 1.9, cd: 0.38 },
  knife: { dmg: 10, range: 70,  arc: 1.9, cd: 0.34, dur: 120 },
  axe:   { dmg: 18, range: 78,  arc: 2.0, cd: 0.5, dur: 150 },
  rifle: { dmg: 30, range: 720, arc: 0,   cd: 0.78, dur: 200 }, // 通常ゾンビ(HP60)をちょうど2発
  rifle2: { dmg: 60,  range: 720, arc: 0, cd: 0.78, dur: 220 }, // 北ゾンビのドロップ（攻撃力2倍）
  rifle3: { dmg: 90,  range: 720, arc: 0, cd: 0.78, dur: 260 }, // 西ゾンビのドロップ（3倍）
  rifle4: { dmg: 120, range: 720, arc: 0, cd: 0.78, dur: 300 }, // 南ゾンビのドロップ（4倍）
  shotgun: { dmg: 60, range: 380, arc: 0.28, cd: 1.1, pellets: 6, dur: 120 }, // 南ゾンビ低確率。散弾6発x10
};
const WEAPON_NAMES = { knife: 'ナイフ', axe: '斧', rifle: 'ライフル', rifle2: 'ライフル×2',
  rifle3: 'ライフル×3', rifle4: 'ライフル×4', shotgun: 'ショットガン' };

// ---- 防具（帽子・服・靴 各9種類） ----
// 北の街=弱い3種類ずつ、西の街=中間3種類ずつ、南の街=一番いい3種類ずつ。
// 中央の街（拠点のある街）には出ない。建物内ルートで低確率（約5%）スポーン。
const ARMOR_SLOTS = ['hat', 'clothes', 'shoes'];
const ARMOR_SLOT_NAMES = { hat: '帽子', clothes: '服', shoes: '靴' };
const ARMOR_TABLE = {
  north: { // 雪国の防寒具
    hat:     [['毛糸の帽子', 1, '#b5524a', '#e8dcc8'], ['耳あて付き帽子', 1, '#7a4a3a', '#d8c8b0'], ['雪国のフード', 2, '#4a6a8a', '#ffffff']],
    clothes: [['厚手のセーター', 1, '#a03a3a', '#e8dcc8'], ['防寒コート', 2, '#5a6a7a', '#d8e4ee'], ['毛皮のコート', 2, '#8a6a4a', '#f0e6d4']],
    shoes:   [['長靴', 1, '#4a5a4a', '#2b2b2b'], ['雪道ブーツ', 1, '#6a4a32', '#d8c8b0'], ['毛皮ブーツ', 1, '#8a6a4a', '#f0e6d4']],
  },
  west: { // 森林の村の革・布
    hat:     [['布の帽子', 2, '#7a8a4a', '#e8e0c0'], ['革の帽子', 2, '#8a5a34', '#5d3d22'], ['森のフード', 3, '#3d6a34', '#c8e0a8']],
    clothes: [['布の服', 2, '#9a8a5a', '#6a5a3a'], ['革のベスト', 3, '#8a5a34', '#5d3d22'], ['丈夫な革服', 3, '#6a4a2a', '#a8c888']],
    shoes:   [['布の靴', 1, '#9a8a6a', '#6a5a3a'], ['革の靴', 2, '#8a5a34', '#5d3d22'], ['森歩きのブーツ', 2, '#5d4a2a', '#8ab86a']],
  },
  south: { // 砂漠の高性能装備（一番いい）
    hat:     [['砂よけターバン', 3, '#e0c088', '#b5524a'], ['砂漠のフード', 3, '#d8a85a', '#8a5a2a'], ['黄金のターバン', 4, '#e6c34a', '#a03a3a']],
    clothes: [['砂漠のローブ', 3, '#e8d8a8', '#b58a4a'], ['強化ローブ', 4, '#d8b878', '#8a5a2a'], ['太陽の鎧', 5, '#e6b84a', '#a03a3a']],
    shoes:   [['砂漠ブーツ', 2, '#c8a468', '#8a5a2a'], ['強化ブーツ', 2, '#b58a4a', '#6a4a22'], ['太陽のブーツ', 3, '#e6b84a', '#a03a3a']],
  },
};
const ARMOR_DUR_BY_RANK = [100, 110, 120, 130, 140, 150, 160, 180, 200]; // 弱い順（被弾回数）
const ARMOR = {};
['north', 'west', 'south'].forEach((region, regionIdx) => {
  for (const slot of ARMOR_SLOTS) {
    ARMOR_TABLE[region][slot].forEach(([name, def, color, trim], tier) => {
      const key = `${slot}_${region}${tier + 1}`;
      ARMOR[key] = { key, slot, region, tier: tier + 1, name, def, color, trim,
        maxDur: ARMOR_DUR_BY_RANK[regionIdx * 3 + tier] };
    });
  }
});
const ARMOR_LOOT_RATE = 0.05; // 北・西・南の建物で防具が出る確率（約5%、物資とは別枠）
const BUILDING_LOOT_RATE = 0.25; // 建物4つのうち1つくらいに物資がある
// 物資がある場合の種類の割合（食糧・飲み物で50%）
const BUILDING_LOOT_KINDS = [['food', 0.25], ['drink', 0.25], ['medkit', 0.30],
  ['ammo', 0.10], ['axe', 0.07], ['rifle', 0.03]];
const REGIONAL_RIFLE_RATES = { north: 0.04, west: 0.03, south: 0.02 }; // 強化ライフルのドロップ率
const SHOTGUN_DROP_RATE = 0.01; // 南ゾンビのショットガンドロップ率
const BUILD_COST = {
  wall:     { wood: 4, stone: 0, hp: 220 },
  stonewall:{ wood: 0, stone: 3, hp: 500 }, // 石の壁: 木の壁より丈夫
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
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};
const normAngle = (a) => {
  const v = Number(a);
  return Number.isFinite(v) ? Math.atan2(Math.sin(v), Math.cos(v)) : 0;
};
// 8方向の向き名（斜め含む）
function dirName(dx, dy) {
  if (dx > 0 && dy < 0) return 'up-right';
  if (dx > 0 && dy > 0) return 'down-right';
  if (dx < 0 && dy > 0) return 'down-left';
  if (dx < 0 && dy < 0) return 'up-left';
  if (dx > 0) return 'right';
  if (dx < 0) return 'left';
  if (dy > 0) return 'down';
  return 'up';
}
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
let nextId = 1;
const uid = () => nextId++;

// 建物の室内ルート抽選: 25%の建物に物資が1種類だけある。
// 種類は食糧25%・飲み物25%・医療キット30%・弾丸10%・斧7%・ライフル3%。
// 防具は北・西・南の街の建物だけに約5%で、物資とは別枠で出る（中央には出ない）。
function rollBuildingLoot(building, rnd) {
  const rand = rnd || Math.random;
  const loot = [];
  const addLoot = (kind, amount) => loot.push({ id: uid(), kind, amount,
    x: building.x + (rand() - 0.5) * (building.w - 110),
    y: building.y + (rand() - 0.5) * (building.h - 110), taken: false });
  if (rand() < BUILDING_LOOT_RATE) {
    let r = rand(), kind = BUILDING_LOOT_KINDS[BUILDING_LOOT_KINDS.length - 1][0];
    for (const [k, w] of BUILDING_LOOT_KINDS) { r -= w; if (r < 0) { kind = k; break; } }
    const amount = ['food', 'drink', 'ammo'].includes(kind) ? 1 + Math.floor(rand() * 3) : 1;
    addLoot(kind, amount);
  }
  if (building.region && building.region !== 'center' && rand() < ARMOR_LOOT_RATE) {
    const candidates = Object.values(ARMOR).filter((a) => a.region === building.region);
    addLoot(candidates[Math.floor(rand() * candidates.length)].key, 1);
  }
  // 家具の下に物資が出て拾えない、を避ける（再生成時も家具を避ける）
  for (const l of loot) {
    for (let tries = 0; tries < 24 && (building.props || []).some((pr) =>
      Math.abs(l.x - pr.x) < pr.w / 2 + 30 && Math.abs(l.y - pr.y) < pr.h / 2 + 30); tries++) {
      l.x = building.x + (rand() - 0.5) * (building.w - 110);
      l.y = building.y + (rand() - 0.5) * (building.h - 110);
    }
  }
  building.loot = loot;
  return loot;
}
// 物資は2日に一度（3日目・5日目…の朝）全建物で再抽選。拾い残しは置き換わる。
function regenerateBuildingLoot(room) {
  for (const b of room.world.buildings) rollBuildingLoot(b);
  pushEvent(room, '📦 建物の物資が補充された（2日に一度ランダム）');
  for (const p of room.players.values()) sendWorld(room, p);
}

// ---- ワールド生成（部屋ごと） ----
function generateWorld(seed) {
  const rnd = mulberry32(seed);
  const buildings = [], cars = [], resources = [], decor = [], roads = [];
  const roadsY = [950, 1900, 2850], roadsX = [1300, 2600, 3900]; // 規則正しい格子状の道路
  for (const region of Object.values(REGIONS)) {
    const { ox, oy } = region;
    const onRoad = (x, y, m) =>
      roadsY.some((ry) => Math.abs(y - ry) < 95 + m) || roadsX.some((rx) => Math.abs(x - rx) < 95 + m);
    const nearBase = (x, y, r) => region.key === 'center' &&
      Math.hypot(ox + x - BASE_POS.x, oy + y - BASE_POS.y) < r;
    const inPlaza = (x, y, m) => region.key === 'center' &&
      Math.hypot(ox + x - PLAZA.x, oy + y - PLAZA.y) < PLAZA.r + m;
    const nearTownCenter = (x, y, r) => region.key !== 'center' &&
      Math.hypot(x - TOWN_W / 2, y - TOWN_H / 2) < r;
    const nearMerchant = (x, y, r) => region.key === 'center' &&
      Math.hypot(ox + x - MERCHANT_POS.x, oy + y - MERCHANT_POS.y) < r;
    // 扉の正面（南側）に物があって入れない、という配置を避ける
    const blocksDoor = (x, y, pad = 0) => buildings.some((b) =>
      Math.abs(ox + x - b.x) < DOOR_HALF + 34 + pad &&
      oy + y > b.y + b.h / 2 - 24 - pad && oy + y < b.y + b.h / 2 + 150 + pad);
    for (const ry of roadsY) roads.push({ x: ox, y: oy + ry - 78, w: TOWN_W, h: 156 });
    for (const rx of roadsX) roads.push({ x: ox + rx - 78, y: oy, w: 156, h: TOWN_H });
    // 廃墟は格子状の道路で区切られた各ブロック（隙間）に2×2＝4棟ずつ規則正しく置く。
    // 道路: 縦1300/2600/3900・横950/1900/2850（幅156）で、ブロックは4列×4行。
    // ブロック中心から横±300・縦±170に同じ大きさ（320×230）の廃墟を置くので、
    // 道路との間は112、棟同士の横の隙間は280、縦の隙間は110で全ブロック共通。
    // 南側の扉は道路側（下段）または棟同士の隙間（上段）を向き、扉前は塞がれない。
    // 中央の街だけ、拠点・商人のブロック（0列1行）と広場のブロック（3列1〜2行）は空ける。
    const BUILDING_W = 320, BUILDING_H = 230;
    const reservedBlocks = region.key === 'center' ? new Set(['0,1', '3,1', '3,2']) : new Set();
    const blockCentersX = [650, 1950, 3250, 4550];
    const blockCentersY = [475, 1425, 2375, 3325];
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 4; col++) {
        if (reservedBlocks.has(`${col},${row}`)) continue;
        for (const dy of [-170, 170]) {
          for (const dx of [-300, 300]) {
            const lx = blockCentersX[col] + dx, ly = blockCentersY[row] + dy;
            const x = ox + lx, y = oy + ly, w = BUILDING_W, h = BUILDING_H;
            const building = { id: uid(), kind: 'building', x, y, w, h, region: region.key,
              blockCol: col, blockRow: row,
              seed: Math.floor(rnd() * 1e9), searched: false, loot: [], props: [] };
            rollBuildingLoot(building, rnd); // 25%の建物に物資1種類（+地域では防具5%別枠）
            const propKinds = ['shelf','table','bed','crate','sofa'];
            const propCount = 3 + Math.floor(rnd() * 2);
            for (let i = 0; i < propCount * 4 && building.props.length < propCount; i++) {
              const pw = 54 + rnd() * 42, ph = 30 + rnd() * 24;
              const px = x + (rnd() - 0.5) * (w - pw - 70);
              const py = y + (rnd() - 0.5) * (h - ph - 70);
              if (Math.abs(px - x) < DOOR_HALF + 42 && py > y + h / 2 - 150) continue; // 扉への動線を塞がない
              if (building.props.some((q) => Math.abs(q.x - px) < (q.w + pw) / 2 + 20 && Math.abs(q.y - py) < (q.h + ph) / 2 + 20)) continue; // 家具同士を重ねない
              if (building.loot.some((l) => Math.hypot(l.x - px, l.y - py) < 62)) continue;
              building.props.push({ kind: propKinds[Math.floor(rnd() * propKinds.length)], x: px, y: py, w: pw, h: ph, seed: Math.floor(rnd() * 1e9) });
            }
            buildings.push(building);
          }
        }
      }
    }
    let guard = 0, made = 0;
    guard = 0; made = 0;
    while (made < 26 && guard++ < 2000) {
      const horizontal = rnd() < 0.6;
      let lx, ly;
      if (horizontal) { lx = 300 + rnd() * 4600; ly = roadsY[Math.floor(rnd() * 3)] + (rnd() * 70 - 35); }
      else { lx = roadsX[Math.floor(rnd() * 3)] + (rnd() * 70 - 35); ly = 300 + rnd() * 3200; }
      if (nearBase(lx, ly, 260) || nearMerchant(lx, ly, 240) || inPlaza(lx, ly, 40) || blocksDoor(lx, ly, 46)) continue;
      const x = ox + lx, y = oy + ly;
      if (buildings.some((bb) => Math.abs(bb.x - x) < bb.w / 2 + 70 && Math.abs(bb.y - y) < bb.h / 2 + 70)) continue;
      if (cars.some((c) => Math.hypot(c.x - x, c.y - y) < 150)) continue;
      cars.push({ id: uid(), kind: 'car', x, y, w: horizontal ? 108 : 58, h: horizontal ? 58 : 108,
        rot: horizontal ? 0 : Math.PI / 2, color: ['#7a4a3a', '#4a5a6a', '#6a6a4a', '#5a3a4a', '#8a8a8a'][Math.floor(rnd() * 5)],
        seed: Math.floor(rnd() * 1e9), searched: false });
      made++;
    }
    const addRes = (kind, n, hp) => {
      let g = 0, m2 = 0;
      while (m2 < n && g++ < 7000) {
        const lx = 160 + rnd() * 4880, ly = 160 + rnd() * 3480;
        if (onRoad(lx, ly, 10) || nearBase(lx, ly, 220) || nearMerchant(lx, ly, 230) || inPlaza(lx, ly, 30) || blocksDoor(lx, ly, 30)) continue;
        const x = ox + lx, y = oy + ly;
        if (buildings.some((b) => Math.abs(b.x - x) < b.w / 2 + 40 && Math.abs(b.y - y) < b.h / 2 + 40)) continue;
        if (blockCentersX.some((bx) => Math.abs(lx - bx) < 500) && blockCentersY.some((by) => Math.abs(ly - by) < 325)) continue; // 2×2の隙間と扉前を塞がない
        if (cars.some((c) => Math.abs(c.x - x) < c.w / 2 + 42 && Math.abs(c.y - y) < c.h / 2 + 42)) continue;
        if (resources.some((r) => Math.hypot(r.x - x, r.y - y) < 56)) continue; // 資源同士が壁のように並ばない
        resources.push({ id: uid(), kind, x, y, hp, maxHp: hp, seed: Math.floor(rnd() * 1e9), respawn: 0 });
        m2++;
      }
    };
    // 地域ごとの植生: 北=雪国(木少なめ) 西=森林(木とベリー多め) 南=砂漠(サボテン)
    if (region.key === 'west') { addRes('tree', 120, 40); addRes('rock', 18, 50); addRes('berry', 38, 10); }
    else if (region.key === 'north') { addRes('tree', 44, 40); addRes('rock', 36, 50); addRes('berry', 14, 10); }
    else if (region.key === 'south') { addRes('tree', 16, 40); addRes('rock', 40, 50); addRes('cactus', 34, 10); }
    else { addRes('tree', 64, 40); addRes('rock', 30, 50); addRes('berry', 24, 10); }
    // 地域の小物
    const decorKind = { north: 'snow', west: 'bush', south: 'cactusDecor' }[region.key];
    if (decorKind) {
      for (let i = 0, guard2 = 0; i < 40 && guard2++ < 600;) {
        const lx = 150 + rnd() * (TOWN_W - 300), ly = 150 + rnd() * (TOWN_H - 300);
        const x = ox + lx, y = oy + ly;
        if (blocksDoor(lx, ly, 24) || nearMerchant(lx, ly, 220)) continue;
        if (buildings.some((b) => Math.abs(b.x - x) < b.w / 2 + 34 && Math.abs(b.y - y) < b.h / 2 + 34)) continue;
        if (blockCentersX.some((bx) => Math.abs(lx - bx) < 500) && blockCentersY.some((by) => Math.abs(ly - by) < 325)) continue;
        if (cars.some((c) => Math.abs(c.x - x) < c.w / 2 + 36 && Math.abs(c.y - y) < c.h / 2 + 36)) continue;
        if (resources.some((r) => Math.hypot(r.x - x, r.y - y) < 52)) continue;
        decor.push({ kind: decorKind, x, y, seed: Math.floor(rnd() * 1e9) });
        i++;
      }
    }
    if (region.key !== 'center') {
      // 街の中心の目印（石柱と緑の炎の街灯）
      const cx = ox + TOWN_W / 2, cy = oy + TOWN_H / 2;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        for (const [kind, rr, aa] of [['pillar', 240, a], ['lamp', 170, a + 0.52]]) {
          const x = cx + Math.cos(aa) * rr, y = cy + Math.sin(aa) * rr;
          if (resources.some((r) => Math.hypot(r.x - x, r.y - y) < 54)) continue;
          if (cars.some((c) => Math.abs(c.x - x) < c.w / 2 + 36 && Math.abs(c.y - y) < c.h / 2 + 36)) continue;
          if (buildings.some((bb) => Math.abs(bb.x - x) < bb.w / 2 + 34 && Math.abs(bb.y - y) < bb.h / 2 + 34)) continue;
          decor.push({ kind, x, y, seed: i });
        }
      }
    }
  }
  // 街同士をつなぐ道（北-中央-南の縦道、西-中央の横道）
  roads.push({ x: TOWN_W + 2600 - 78, y: 0, w: 156, h: WORLD.h });
  roads.push({ x: 0, y: TOWN_H + 1900 - 78, w: TOWN_W * 2, h: 156 });
  // 広場の装飾
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    for (const [kind, rr, aa] of [['pillar', 520, a], ['lamp', 400, a + 0.39]]) {
      const x = PLAZA.x + Math.cos(aa) * rr, y = PLAZA.y + Math.sin(aa) * rr;
      if (resources.some((r) => Math.hypot(r.x - x, r.y - y) < 54)) continue;
      if (cars.some((c) => Math.abs(c.x - x) < c.w / 2 + 36 && Math.abs(c.y - y) < c.h / 2 + 36)) continue;
      if (buildings.some((bb) => Math.abs(bb.x - x) < bb.w / 2 + 34 && Math.abs(bb.y - y) < bb.h / 2 + 34)) continue;
      decor.push({ kind, x, y, seed: i });
    }
  }
  for (let i = 0; i < 14; i++) {
    const a = rnd() * Math.PI * 2, r = 180 + rnd() * 430;
    decor.push({ kind: rnd() < 0.5 ? 'bones' : 'poison', x: PLAZA.x + Math.cos(a) * r, y: PLAZA.y + Math.sin(a) * r, seed: Math.floor(rnd() * 1e9) });
  }
  const towns = Object.values(REGIONS).map((r) => ({ key: r.key, name: r.name, ox: r.ox, oy: r.oy, w: TOWN_W, h: TOWN_H, mult: r.mult }));
  return { buildings, cars, resources, decor, roads, towns, borderWalls: BORDER_WALLS };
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
  const p = {
    id: uid(), name: String(name || 'プレイヤー').slice(0, 12) || 'プレイヤー',
    color: COLORS[colorIdx % COLORS.length],
    x: BASE_POS.x + (Math.random() * 120 - 60), y: BASE_POS.y + 130 + Math.random() * 60,
    vx: 0, vy: 0, aim: 0, facing: 1, dir: 'down', walkPhase: 0, moving: false,
    hp: PLAYER_MAX_HP, hunger: 100, thirst: 100, dead: false, respawnTimer: 0,
    input: { dx: 0, dy: 0, aim: 0, dash: false, targetId: null },
    weapon: 'knife', weaponId: null, attackCd: 0, hurtCd: 0, useCd: 0, buildCd: 0, lastInputAt: Date.now(), lastSeenAt: Date.now(),
    hotbar: ['knife', null, null, null, null], selectedSlot: 0,
    clientId: null, connected: true,
    inv: { knife: false, axe: false, rifle: false, rifle2: false, rifle3: false, rifle4: false, shotgun: false, ammo: 0, food: 0, drink: 0, medkit: 0, wood: 0, stone: 0, berry: 0 },
    gear: {}, // 耐久力のある装備の個体: { itemKey: [{id, dur}, ...] }（武器・防具）
    equipped: { hat: null, clothes: null, shoes: null }, // {key, id} 装備中の防具
    ws: null,
  };
  p.weaponId = addGear(p, 'knife').id; // 初期ナイフ（耐久力120）
  return p;
}

// ---- 耐久力のある装備（武器・防具）の個体管理 ----
const DURABLE_WEAPONS = Object.keys(WEAPONS).filter((k) => k !== 'bare');
function maxDurOf(key) {
  if (WEAPONS[key] && WEAPONS[key].dur) return WEAPONS[key].dur;
  if (ARMOR[key]) return ARMOR[key].maxDur;
  return 0;
}
function gearName(key) { return WEAPON_NAMES[key] || (ARMOR[key] && ARMOR[key].name) || key; }
function gearInstances(p, key) { return p.gear[key] || []; }
function bestInstance(p, key) {
  return gearInstances(p, key).reduce((best, inst) => (!best || inst.dur > best.dur ? inst : best), null);
}
function syncInv(p) {
  for (const w of DURABLE_WEAPONS) p.inv[w] = gearInstances(p, w).length > 0;
  for (const key of Object.keys(ARMOR)) p.inv[key] = gearInstances(p, key).length;
}
function addGear(p, key) {
  // 新品の個体を追加する。重複取得でも既存個体の耐久力は回復しない。
  if (!maxDurOf(key)) return { id: uid(), dur: 0 };
  if (gearInstances(p, key).length >= 12) {
    // 個体の無限増殖防止: 最も傷んだ個体を新品に置き換える
    const worst = gearInstances(p, key).reduce((a, b) => (a.dur <= b.dur ? a : b));
    worst.dur = maxDurOf(key); syncInv(p); return worst;
  }
  const inst = { id: uid(), dur: maxDurOf(key) };
  if (!p.gear[key]) p.gear[key] = [];
  p.gear[key].push(inst);
  syncInv(p);
  return inst;
}
function totalDefense(p) {
  let total = 0;
  for (const slot of ARMOR_SLOTS) {
    const eq = p.equipped[slot];
    if (eq && ARMOR[eq.key]) total += ARMOR[eq.key].def;
  }
  return total;
}
function equippedArmorInfo(p) {
  const info = {};
  for (const slot of ARMOR_SLOTS) {
    const eq = p.equipped[slot];
    const inst = eq ? gearInstances(p, eq.key).find((i) => i.id === eq.id) : null;
    const def = eq ? ARMOR[eq.key] : null;
    info[slot] = (eq && inst && def)
      ? { key: eq.key, id: eq.id, name: def.name, def: def.def, dur: inst.dur,
          maxDur: def.maxDur, color: def.color, trim: def.trim }
      : null;
  }
  return info;
}
function equipArmor(p, key) {
  const def = ARMOR[key];
  if (!def) return false;
  const inst = bestInstance(p, key);
  if (!inst) return false;
  p.equipped[def.slot] = { key, id: inst.id };
  return true;
}
function breakGear(room, p, key, inst) {
  p.gear[key] = gearInstances(p, key).filter((i) => i.id !== inst.id);
  for (const slot of ARMOR_SLOTS) {
    if (p.equipped[slot] && p.equipped[slot].id === inst.id) {
      p.equipped[slot] = null;
      // 予備があれば自動で装備し直す（武器と同じ扱い）
      let spare = null;
      for (const k of Object.keys(ARMOR)) {
        if (ARMOR[k].slot !== slot) continue;
        const cand = bestInstance(p, k);
        if (cand && (!spare || ARMOR[k].def > ARMOR[spare.key].def)) spare = { key: k, id: cand.id };
      }
      if (spare) p.equipped[slot] = spare;
    }
  }
  if (p.weaponId === inst.id) {
    const next = bestInstance(p, key);
    if (next) p.weaponId = next.id; // 予備があればそちらに持ち替える
    else {
      p.weapon = 'bare'; p.weaponId = null;
      p.hotbar = p.hotbar.map((k) => (k === key ? null : k));
    }
  }
  syncInv(p);
  pushFx(room, { type: 'msg', to: p.id, text: `💥 ${gearName(key)}が壊れた！` });
}
function wearGear(room, p, key, inst, amount = 1) {
  if (!inst) return;
  inst.dur -= amount;
  if (inst.dur <= 0) breakGear(room, p, key, inst);
}
// プレイヤーへのダメージ: 合計防御力の分だけ軽減（最低1ダメージ）。
// 装備中の防具は被弾ごとに耐久力が1減り、0で壊れる。
function checkAllDead(room) {
  const connected = [...room.players.values()].filter((q) => q.connected);
  if (connected.length && connected.every((q) => q.dead) && !room.over) {
    room.over = true;
    pushEvent(room, '💀 全員倒れた… ゲームオーバー');
  }
}
function damagePlayer(room, p, rawDmg) {
  if (p.dead || p.hp <= 0) return 0; // 倒れた人を殴り続けて防具を壊さない
  const taken = Math.max(1, rawDmg - totalDefense(p));
  p.hp -= taken;
  p.hurtCd = 0.25;
  pushFx(room, { type: 'hurt', to: p.id });
  const worn = ARMOR_SLOTS.map((slot) => p.equipped[slot]).filter(Boolean);
  for (const eq of worn) {
    const inst = gearInstances(p, eq.key).find((i) => i.id === eq.id);
    if (inst) wearGear(room, p, eq.key, inst, 1);
  }
  if (p.hp <= 0 && !p.dead) {
    // 致死ダメージは即座に死亡判定（回復で蘇生したり行動できたりしない）
    p.hp = 0; p.dead = true; p.respawnTimer = 6;
    p.input = { dx: 0, dy: 0, aim: p.aim, dash: false, targetId: null };
    pushEvent(room, `${p.name} が倒れた！`);
    checkAllDead(room);
  }
  return taken;
}


// ---- 手持ちスロット（5マス・自由セット） ----
const HOTBAR_SIZE = 5;
const SETTABLE_ITEMS = ['knife', 'axe', 'rifle', 'rifle2', 'rifle3', 'rifle4', 'shotgun',
  'food', 'drink', 'medkit', 'berry'];
const HOTBAR_WEAPONS = ['knife', 'axe', 'rifle', 'rifle2', 'rifle3', 'rifle4', 'shotgun'];
function ownsItem(p, item) {
  const v = p.inv[item];
  return typeof v === 'boolean' ? v : v > 0;
}
function applySelected(p) {
  const item = p.selectedSlot >= 0 ? p.hotbar[p.selectedSlot] : null;
  if (item && HOTBAR_WEAPONS.includes(item) && p.inv[item]) {
    p.weapon = item;
    if (!gearInstances(p, item).some((i) => i.id === p.weaponId)) {
      const inst = bestInstance(p, item);
      p.weaponId = inst ? inst.id : null;
    }
  } else {
    p.weapon = 'bare';
    p.weaponId = null;
  }
}
function setHotbarSlot(p, slot, item) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= HOTBAR_SIZE) return false;
  if (item !== null) {
    if (!SETTABLE_ITEMS.includes(item) || !ownsItem(p, item)) return false;
    // 重複防止: 他のスロットにあれば移動扱いで外す
    p.hotbar = p.hotbar.map((k, i) => (k === item && i !== slot ? null : k));
  }
  p.hotbar[slot] = item;
  applySelected(p);
  return true;
}
function selectHotbarSlot(p, slot) {
  if (!Number.isInteger(slot) || slot < -1 || slot >= HOTBAR_SIZE) return false;
  p.selectedSlot = slot;
  applySelected(p);
  return true;
}
function autoAssignHotbar(p, item) {
  if (p.hotbar.includes(item)) return;
  const empty = p.hotbar.indexOf(null);
  if (empty >= 0) p.hotbar[empty] = item;
}

function createRoom() {
  const code = makeRoomCode();
  const room = {
    code, seed: Math.floor(Math.random() * 1e9),
    players: new Map(), enemies: [], drops: [], structures: [],
    day: 1, phase: 'day', phaseTime: 0, baseHp: BASE_MAX_HP,
    over: false, victory: false, hordeSpawned: false, spawnTimer: 0,
    events: [], fx: [], lastSnapshot: 0, bossId: null, regionTimer: 0, forceDrop: false,
  };
  room.world = generateWorld(room.seed);
  spawnBoss(room);
  for (let i = 0; i < 3; i++) spawnZombieAtEdge(room); // 1日目は少なめに3体から
  for (const key of ['north', 'west', 'south']) {
    for (let i = 0; i < REGION_CAP; i++) spawnRegionalZombie(room, key);
  }
  rooms.set(code, room);
  return room;
}

function resetRoom(room) {
  room.world = generateWorld(Math.floor(Math.random() * 1e9));
  room.enemies = []; room.drops = []; room.structures = [];
  room.day = 1; room.phase = 'day'; room.phaseTime = 0;
  room.baseHp = BASE_MAX_HP; room.over = false; room.victory = false;
  room.hordeSpawned = false; room.spawnTimer = 0;
  room.events = []; room.fx = []; room.regionTimer = 0; room.forceDrop = false;
  room.emptySince = null; room.seed = Math.floor(Math.random() * 1e9);
  for (const p of room.players.values()) {
    const keepWs = p.ws, keepName = p.name, keepColor = p.color, keepId = p.id;
    const keepClientId = p.clientId, keepConnected = p.connected;
    Object.assign(p, newPlayer(keepName, 0));
    p.ws = keepWs; p.color = keepColor; p.id = keepId;
    p.clientId = keepClientId; p.connected = keepConnected;
  }
  spawnBoss(room);
  for (let i = 0; i < 3; i++) spawnZombieAtEdge(room);
  for (const key of ['north', 'west', 'south']) {
    for (let i = 0; i < REGION_CAP; i++) spawnRegionalZombie(room, key);
  }
  pushEvent(room, '新しいゲームが始まった。拠点を守れ！');
  for (const p of room.players.values()) sendWorld(room, p);
}

function pushEvent(room, text) { room.events.push(text); if (room.events.length > 6) room.events.shift(); }
function pushFx(room, fx) { room.fx.push(fx); if (room.fx.length > 40) room.fx.shift(); }

// ---- 敵 ----
function spawnEnemy(room, kind, x, y, opts = {}) {
  const stats = {
    zombie:   { hp: 60, speed: 70, dmg: 8, r: 17, hitR: 31 }, // 昼70・夜85。r=足元の衝突、hitR=弾が当たる体の幅
    skeleton: { hp: 45, speed: 92, dmg: 10, r: 15, hitR: 28 },
    boss:     { hp: 2600, speed: 48, dmg: 26, r: 50, hitR: 74 },
  }[kind];
  const mult = opts.mult || 1; // 地域ゾンビの強さ倍率（HPと攻撃力。速度は変えない）
  const e = {
    id: uid(), kind, x, y, hp: stats.hp * mult, maxHp: stats.hp * mult,
    region: opts.region || 'center', mult,
    speed: stats.speed * (0.95 + Math.random() * 0.1), dmg: stats.dmg * mult, r: stats.r * (1 + (mult - 1) * 0.12),
    hitR: stats.hitR * (1 + (mult - 1) * 0.14), stuckT: 0, avoidT: 0, avoidA: 0,
    aim: Math.PI / 2, dir: 'down', walkPhase: Math.random() * 6, attackCd: 0, hurtCd: 0,
    wanderA: Math.floor(Math.random() * 4) * Math.PI / 2, wanderT: 0, moveAxis: null, avoidT: 0,
    swingCd: 0, shockCd: 5, shockTele: 0, chasing: false, targetId: null, horde: false, state: 'wander',
  };
  room.enemies.push(e);
  return e;
}
function spawnBoss(room) {
  const boss = spawnEnemy(room, 'boss', PLAZA.x, PLAZA.y - 240);
  room.bossId = boss.id;
}
function zombieCap(room) {
  // 1日目昼5体を基準に毎日+1（2日目昼6体、3日目昼7体…、昼20体で頭打ち）。
  // 夜はその日の昼+1体。全体上限で、プレイヤー数では増えない。
  // 7日目の夜の大群38体は特別イベントで、この式とは別扱い。
  const dayCap = Math.min(5 + (room.day - 1), 20);
  return room.phase === 'night' ? dayCap + 1 : dayCap;
}
function spawnSpotFree(room, x, y, r) {
  if (!regionAt(x, y)) return false;
  if (Math.hypot(x - PLAZA.x, y - PLAZA.y) < 95 + r + 8) return false;
  if (Math.hypot(x - BASE_POS.x, y - BASE_POS.y) < 46 + r + 8) return false;
  const query = { minX: x - r - 90, minY: y - r - 90, maxX: x + r + 90, maxY: y + r + 90 };
  for (const sd of solidsFor(room, false, false, query)) {
    if (sd.res && sd.res.hp <= 0) continue;
    if (sd.cr) { if (Math.hypot(x - sd.x, y - sd.y) < sd.cr + r + 4) return false; }
    else if (Math.abs(x - sd.x) < sd.hw + r + 4 && Math.abs(y - sd.y) < sd.hh + r + 4) return false;
  }
  return true;
}
function spawnZombieAtEdge(room) {
  // マップ内のランダムな場所に湧く。プレイヤー・拠点からは十分離す
  // （画面外かつ索敵範囲の外）ので、湧いた直後に襲ってくることはない。
  const players = [...room.players.values()].filter((p) => !p.dead && p.connected);
  for (let tries = 0; tries < 40; tries++) {
    const x = REGIONS.center.ox + 120 + Math.random() * (TOWN_W - 240);
    const y = REGIONS.center.oy + 120 + Math.random() * (TOWN_H - 240);
    if (players.some((p) => Math.hypot(p.x - x, p.y - y) < 720)) continue;
    if (Math.hypot(BASE_POS.x - x, BASE_POS.y - y) < 680) continue;
    if (Math.hypot(PLAZA.x - x, PLAZA.y - y) < PLAZA.r) continue;
    if (room.world.buildings.some((b) => Math.abs(b.x - x) < b.w / 2 + 40 && Math.abs(b.y - y) < b.h / 2 + 40)) continue;
    if (!spawnSpotFree(room, x, y, 20)) continue; // 車・木・建築物の中に湧かない
    const kind = room.day >= 2 && Math.random() < 0.22 ? 'skeleton' : 'zombie';
    spawnEnemy(room, kind, x, y);
    return;
  }
}
function spawnRegionalZombie(room, regionKey) {
  // 北・西・南の街専用ゾンビ。自分の街の中だけに湧き、夜でも拠点へは来ない。
  const region = REGIONS[regionKey];
  const players = [...room.players.values()].filter((p) => !p.dead && p.connected);
  for (let tries = 0; tries < 40; tries++) {
    const x = region.ox + 200 + Math.random() * (TOWN_W - 400);
    const y = region.oy + 200 + Math.random() * (TOWN_H - 400);
    if (players.some((p) => Math.hypot(p.x - x, p.y - y) < 560)) continue;
    if (room.world.buildings.some((b) => Math.abs(b.x - x) < b.w / 2 + 40 && Math.abs(b.y - y) < b.h / 2 + 40)) continue;
    if (!spawnSpotFree(room, x, y, 24)) continue;
    const kind = room.day >= 2 && Math.random() < 0.22 ? 'skeleton' : 'zombie';
    return spawnEnemy(room, kind, x, y, { region: regionKey, mult: region.mult });
  }
  return null;
}
function spawnHorde(room) {
  for (let i = 0; i < 38; i++) {
    const a = (i / 38) * Math.PI * 2 + Math.random() * 0.2;
    const r = 780 + Math.random() * 260;
    const kind = Math.random() < 0.25 ? 'skeleton' : 'zombie';
    let hx = clamp(BASE_POS.x + Math.cos(a) * r, 60, WORLD.w - 60);
    let hy = clamp(BASE_POS.y + Math.sin(a) * r, 60, WORLD.h - 60);
    for (let tries = 0; tries < 12 && !spawnSpotFree(room, hx, hy, 20); tries++) {
      const a2 = a + tries * 0.35, r2 = r + tries * 40;
      hx = clamp(BASE_POS.x + Math.cos(a2) * r2, 60, WORLD.w - 60);
      hy = clamp(BASE_POS.y + Math.sin(a2) * r2, 60, WORLD.h - 60);
    }
    const e = spawnEnemy(room, kind, hx, hy);
    e.horde = true; e.state = 'horde';
  }
  pushEvent(room, '⚠ 7日目の夜！ ゾンビの大群が拠点を襲う！');
}

// ---- 衝突 ----
// 当たり判定は見た目（足元の土台・影）と一致させる。クライアント側 collideClient と同じ数値。
const RES_SOLID = { // 資源ごとの円判定 {中心のずれ, 半径}。倒れた木（切り株）は通れる
  tree: { dy: 18, r: 16 }, rock: { dy: 2, r: 26 },
  berry: { dy: 10, r: 14 }, cactus: { dy: 14, r: 14 },
};
const DECOR_SOLID = { pillar: { dy: 14, r: 20 }, lamp: { dy: 16, r: 12 }, cactusDecor: { dy: 14, r: 12 } };
// bones/poison/snow/bush は地面の装飾なので通れる
function staticSolidsFor(world) {
  if (world.staticSolids) return world.staticSolids;
  const list = [];
  for (const b of world.buildings) {
    const t = 9; // 壁の半分の厚み。南壁中央に幅84の扉口を開ける
    list.push({ x: b.x, y: b.y - b.h / 2, hw: b.w / 2, hh: t });
    list.push({ x: b.x - b.w / 2, y: b.y, hw: t, hh: b.h / 2 });
    list.push({ x: b.x + b.w / 2, y: b.y, hw: t, hh: b.h / 2 });
    const segW = (b.w / 2 - DOOR_HALF) / 2;
    list.push({ x: b.x - DOOR_HALF - segW, y: b.y + b.h / 2, hw: segW, hh: t });
    list.push({ x: b.x + DOOR_HALF + segW, y: b.y + b.h / 2, hw: segW, hh: t });
    for (const pr of b.props || []) list.push({ x: pr.x, y: pr.y, hw: pr.w / 2, hh: pr.h / 2 });
  }
  for (const c of world.cars) list.push({ x: c.x, y: c.y, hw: c.w / 2, hh: c.h / 2, car: c });
  for (const r of world.resources) {
    const d = RES_SOLID[r.kind];
    if (d) list.push({ x: r.x, y: r.y + d.dy, cr: d.r, res: r });
  }
  for (const d of world.decor || []) {
    const sd = DECOR_SOLID[d.kind];
    if (sd) list.push({ x: d.x, y: d.y + sd.dy, cr: sd.r });
  }
  // 街の境界壁（接続道路の開口部以外は通れない。弾も建物の壁と同じく止まる）
  for (const bw of world.borderWalls || BORDER_WALLS) {
    list.push({ x: bw.x + bw.w / 2, y: bw.y + bw.h / 2, hw: bw.w / 2, hh: bw.h / 2, border: true });
  }
  // 商人の屋台（カウンター）と両脇の作業台・チェスト
  list.push({ x: MERCHANT_POS.x, y: MERCHANT_POS.y + 6, hw: 84, hh: 24 });
  list.push({ x: MERCHANT_POS.x - 122, y: MERCHANT_POS.y + 14, hw: 26, hh: 16 });
  list.push({ x: MERCHANT_POS.x + 122, y: MERCHANT_POS.y + 14, hw: 26, hh: 16 });
  world.staticSolids = list;
  // 建物が増えても重くならないよう、静的判定を格子バケットに入れて近くだけ見る
  const cell = 650, grid = new Map();
  for (const sd of list) {
    const hw = sd.cr || sd.hw, hh = sd.cr || sd.hh;
    const x0 = Math.floor((sd.x - hw) / cell), x1 = Math.floor((sd.x + hw) / cell);
    const y0 = Math.floor((sd.y - hh) / cell), y1 = Math.floor((sd.y + hh) / cell);
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
      const key = gx + ',' + gy;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(sd);
    }
  }
  world.staticGrid = grid;
  return list;
}
function staticSolidsNear(world, minX, minY, maxX, maxY) {
  staticSolidsFor(world);
  const cell = 650, out = [], seen = new Set();
  const x0 = Math.floor(minX / cell), x1 = Math.floor(maxX / cell);
  const y0 = Math.floor(minY / cell), y1 = Math.floor(maxY / cell);
  for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
    for (const sd of world.staticGrid.get(gx + ',' + gy) || []) {
      if (!seen.has(sd)) { seen.add(sd); out.push(sd); }
    }
  }
  return out;
}
function solidsFor(room, isPlayer, forBullet = false, query = null) {
  const list = query
    ? staticSolidsNear(room.world, query.minX, query.minY, query.maxX, query.maxY)
    : staticSolidsFor(room.world).slice();
  for (const st of room.structures) {
    if (st.kind === 'campfire') continue; // 焚き火は通れる・弾も通る
    if (st.kind === 'spike' && (forBullet || !isPlayer)) continue; // 棘は敵が踏んでダメージを受ける（敵は通れる）・弾も通る
    if ((isPlayer || forBullet) && st.kind === 'gate') continue; // 開いた門はプレイヤーと弾が通れる
    list.push({ x: st.x, y: st.y, hw: st.w / 2, hh: st.h / 2, struct: st });
  }
  return list;
}
// ---- 4方向直線移動のための軸固定衝突 ----
// プレイヤーも敵も上下左右にしか動かない。衝突の押し出しも移動軸方向だけに限定し、
// 角や円い物に当たっても斜めに滑らない（青鬼風）。
function resolveCircleAxis(ent, r, cx, cy, cr, axis, dir) {
  const rr = cr + r;
  if (axis === 'x') {
    const dy = ent.y - cy;
    if (Math.abs(dy) >= rr) return false;
    const dx = ent.x - cx;
    if (dx * dx + dy * dy >= rr * rr) return false;
    const boundary = cx - Math.sign(dir) * Math.sqrt(rr * rr - dy * dy);
    if (dir > 0 && ent.x > boundary && ent.x <= cx) { ent.x = boundary; return true; }
    if (dir < 0 && ent.x < boundary && ent.x >= cx) { ent.x = boundary; return true; }
    return false;
  }
  const dx = ent.x - cx;
  if (Math.abs(dx) >= rr) return false;
  const dy = ent.y - cy;
  if (dx * dx + dy * dy >= rr * rr) return false;
  const boundary = cy - Math.sign(dir) * Math.sqrt(rr * rr - dx * dx);
  if (dir > 0 && ent.y > boundary && ent.y <= cy) { ent.y = boundary; return true; }
  if (dir < 0 && ent.y < boundary && ent.y >= cy) { ent.y = boundary; return true; }
  return false;
}
function resolveRectAxis(ent, r, s, axis, dir) {
  if (axis === 'x') {
    const dyAbs = Math.abs(ent.y - s.y);
    if (dyAbs >= s.hh + r) return false;
    const xExtent = s.hw + Math.sqrt(Math.max(0, r * r - Math.max(0, dyAbs - s.hh) ** 2));
    if (Math.abs(ent.x - s.x) >= xExtent) return false;
    const boundary = s.x - Math.sign(dir) * xExtent;
    if (dir > 0 && ent.x > boundary && ent.x <= s.x) { ent.x = boundary; return true; }
    if (dir < 0 && ent.x < boundary && ent.x >= s.x) { ent.x = boundary; return true; }
    return false;
  }
  const dxAbs = Math.abs(ent.x - s.x);
  if (dxAbs >= s.hw + r) return false;
  const yExtent = s.hh + Math.sqrt(Math.max(0, r * r - Math.max(0, dxAbs - s.hw) ** 2));
  if (Math.abs(ent.y - s.y) >= yExtent) return false;
  const boundary = s.y - Math.sign(dir) * yExtent;
  if (dir > 0 && ent.y > boundary && ent.y <= s.y) { ent.y = boundary; return true; }
  if (dir < 0 && ent.y < boundary && ent.y >= s.y) { ent.y = boundary; return true; }
  return false;
}
// 静止時の重なり解消も1軸だけ動かす（斜めに押し出されない）
function overlapPushes(ent, r, cx, cy, hw, hh, isCircle) {
  const dx = ent.x - cx, dy = ent.y - cy;
  let xExtent, yExtent;
  if (isCircle) {
    const rr = hw + r;
    if (dx * dx + dy * dy >= rr * rr) return null;
    xExtent = Math.sqrt(Math.max(0, rr * rr - dy * dy));
    yExtent = Math.sqrt(Math.max(0, rr * rr - dx * dx));
  } else {
    if (Math.abs(dx) >= hw + r || Math.abs(dy) >= hh + r) return null;
    xExtent = hw + Math.sqrt(Math.max(0, r * r - Math.max(0, Math.abs(dy) - hh) ** 2));
    yExtent = hh + Math.sqrt(Math.max(0, r * r - Math.max(0, Math.abs(dx) - hw) ** 2));
  }
  return [
    { axis: 'x', to: cx - xExtent, amount: ent.x - (cx - xExtent) },
    { axis: 'x', to: cx + xExtent, amount: (cx + xExtent) - ent.x },
    { axis: 'y', to: cy - yExtent, amount: ent.y - (cy - yExtent) },
    { axis: 'y', to: cy + yExtent, amount: (cy + yExtent) - ent.y },
  ].filter((p) => p.amount > 0.001);
}
function clampToTowns(ent, r) {
  // 街のない四隅の虚無地帯には入れない（十字配置の街の中だけ歩ける）
  if (regionAt(ent.x, ent.y)) return;
  let best = null, bestD = Infinity;
  for (const t of Object.values(REGIONS)) {
    const cx = clamp(ent.x, t.ox + r, t.ox + TOWN_W - r);
    const cy = clamp(ent.y, t.oy + r, t.oy + TOWN_H - r);
    const d = Math.hypot(ent.x - cx, ent.y - cy);
    if (d < bestD) { bestD = d; best = { x: cx, y: cy }; }
  }
  if (best) { ent.x = best.x; ent.y = best.y; }
}
function collide(room, ent, r, isPlayer, axis = null, dir = 0, solids = null) {
  const query = { minX: ent.x - r - 90, minY: ent.y - r - 90, maxX: ent.x + r + 90, maxY: ent.y + r + 90 };
  const list = solids || solidsFor(room, isPlayer, false, query);
  if (axis && dir) {
    // 移動軸方向だけ押し戻す。直交軸の座標は一切変えない
    if (axis === 'x') ent.x = clamp(ent.x, r, WORLD.w - r);
    else ent.y = clamp(ent.y, r, WORLD.h - r);
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      if (resolveCircleAxis(ent, r, PLAZA.x, PLAZA.y, 95, axis, dir)) moved = true; // 噴水
      if (resolveCircleAxis(ent, r, BASE_POS.x, BASE_POS.y, 46, axis, dir)) moved = true; // 拠点コア
      for (const s of list) {
        if (s.res && s.res.hp <= 0) continue; // 倒れた資源（切り株など）は通れる
        const dx = ent.x - s.x, dy = ent.y - s.y;
        if (s.cr) {
          if (Math.abs(dx) > s.cr + r || Math.abs(dy) > s.cr + r) continue;
          if (resolveCircleAxis(ent, r, s.x, s.y, s.cr, axis, dir)) moved = true;
        } else {
          if (Math.abs(dx) > s.hw + r || Math.abs(dy) > s.hh + r) continue;
          if (resolveRectAxis(ent, r, s, axis, dir)) moved = true;
        }
      }
      if (axis === 'x') ent.x = clamp(ent.x, r, WORLD.w - r);
      else ent.y = clamp(ent.y, r, WORLD.h - r);
      if (!moved) break;
    }
    clampToTowns(ent, r);
    return;
  }
  // 静止時: 重なっていたら一番小さい1軸の押し出しだけを行う
  ent.x = clamp(ent.x, r, WORLD.w - r);
  ent.y = clamp(ent.y, r, WORLD.h - r);
  for (let pass = 0; pass < 8; pass++) {
    let best = null;
    const consider = (cx, cy, hw, hh, isCircle) => {
      const pushes = overlapPushes(ent, r, cx, cy, hw, hh, isCircle);
      if (!pushes) return;
      for (const p of pushes) if (!best || p.amount < best.amount) best = p;
    };
    consider(PLAZA.x, PLAZA.y, 95, 95, true);
    consider(BASE_POS.x, BASE_POS.y, 46, 46, true);
    for (const s of list) {
      if (s.res && s.res.hp <= 0) continue;
      if (Math.abs(ent.x - s.x) > (s.cr || s.hw) + r || Math.abs(ent.y - s.y) > (s.cr || s.hh) + r) continue;
      consider(s.x, s.y, s.cr || s.hw, s.cr || s.hh, !!s.cr);
    }
    if (!best) break;
    if (best.axis === 'x') ent.x = clamp(best.to, r, WORLD.w - r);
    else ent.y = clamp(best.to, r, WORLD.h - r);
  }
  clampToTowns(ent, r);
}
// 8方向直線移動（縦横＋斜め）。衝突は軸ごとに分けて解決するので、
// 斜めに壁へ当たっても壁沿いに滑り、角・扉口・門で引っかからない。
// プレイヤー・ゾンビ・骸骨・ボス・ノックバック全てこの経路を通る。
function moveEntity(room, ent, mx, my, r, isPlayer) {
  if (!Number.isFinite(mx)) mx = 0;
  if (!Number.isFinite(my)) my = 0;
  const query = {
    minX: Math.min(ent.x, ent.x + mx) - r - 90, maxX: Math.max(ent.x, ent.x + mx) + r + 90,
    minY: Math.min(ent.y, ent.y + my) - r - 90, maxY: Math.max(ent.y, ent.y + my) + r + 90,
  };
  const solids = solidsFor(room, isPlayer, false, query);
  const startX = ent.x, startY = ent.y;
  const steps = Math.max(1, Math.min(8, Math.ceil(Math.max(Math.abs(mx), Math.abs(my)) / 6)));
  for (let i = 0; i < steps; i++) {
    if (mx) { ent.x += mx / steps; collide(room, ent, r, isPlayer, 'x', mx, solids); }
    if (my) { ent.y += my / steps; collide(room, ent, r, isPlayer, 'y', my, solids); }
  }
  if (!mx && !my) collide(room, ent, r, isPlayer, null, 0, solids);
  const actualX = ent.x - startX, actualY = ent.y - startY;
  return {
    x: actualX, y: actualY,
    blockedX: !!mx && Math.abs(actualX) < Math.abs(mx) * 0.35,
    blockedY: !!my && Math.abs(actualY) < Math.abs(my) * 0.35,
  };
}
// ---- 弾の線分判定（すり抜け防止） ----
function segmentCircleT(x1, y1, x2, y2, cx, cy, r) {
  const dx = x2 - x1, dy = y2 - y1;
  const fx = x1 - cx, fy = y1 - cy;
  const a = dx * dx + dy * dy;
  if (a < 0.0001) return null;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  if (c <= 0) return 0; // 始点が円の中
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : null;
}
function segmentRectT(x1, y1, x2, y2, s) {
  const dx = x2 - x1, dy = y2 - y1;
  let tMin = 0, tMax = 1;
  for (const [p, d, lo, hi] of [[x1, dx, s.x - s.hw, s.x + s.hw], [y1, dy, s.y - s.hh, s.y + s.hh]]) {
    if (Math.abs(d) < 0.0001) { if (p < lo || p > hi) return null; continue; }
    let t1 = (lo - p) / d, t2 = (hi - p) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1); tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  return tMin;
}
// 弾が最初に当たる障害物までの距離。見えない判定で消えないよう、判定は見た目より少し小さくする。
function bulletObstacleDist(room, x1, y1, x2, y2, ignoreStructId = null, ignoreCarId = null) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 0.01) return Infinity;
  let best = Infinity;
  const consider = (t) => {
    if (t == null) return;
    const d = t * len;
    if (d > 1 && d < best) best = d; // 始点が障害物の中にある場合だけ無視（壁張り付き貫通防止）
  };
  consider(segmentCircleT(x1, y1, x2, y2, PLAZA.x, PLAZA.y, 88)); // 噴水
  consider(segmentCircleT(x1, y1, x2, y2, BASE_POS.x, BASE_POS.y, 42)); // 拠点コア
  const query = { minX: Math.min(x1, x2) - 90, maxX: Math.max(x1, x2) + 90,
    minY: Math.min(y1, y2) - 90, maxY: Math.max(y1, y2) + 90 };
  for (const s of solidsFor(room, true, true, query)) {
    if (s.res && s.res.hp <= 0) continue;
    if (ignoreStructId && s.struct && s.struct.id === ignoreStructId) continue;
    if (ignoreCarId && s.car && s.car.id === ignoreCarId) continue; // 調べる対象の車自身で遮らない
    if (s.cr) consider(segmentCircleT(x1, y1, x2, y2, s.x, s.y, s.cr * 0.85));
    else consider(segmentRectT(x1, y1, x2, y2,
      { x: s.x, y: s.y, hw: Math.max(1, s.hw - 2), hh: Math.max(1, s.hh - 2) }));
  }
  return best;
}
// 1発の弾道: 敵（体の幅 hitR）と障害物のどちらが先かを線分で判定する
function raycastShot(room, ox, oy, angle, range) {
  const ex = ox + Math.cos(angle) * range, ey = oy + Math.sin(angle) * range;
  const obstacleDist = bulletObstacleDist(room, ox, oy, ex, ey);
  let best = null, bestDist = Infinity;
  for (const e of room.enemies) {
    if (e.dead) continue;
    const t = segmentCircleT(ox, oy, ex, ey, e.x, e.y, e.hitR || e.r + 10);
    if (t == null) continue;
    const d = t * range;
    if (d < bestDist) { best = e; bestDist = d; }
  }
  if (best && bestDist <= obstacleDist + 2 &&
      bulletObstacleDist(room, ox, oy, best.x, best.y) >= dist({ x: ox, y: oy }, best) - (best.hitR || 24) * 0.5) {
    const d = Math.min(range, bestDist + (best.hitR || 24) * 0.55);
    return { enemy: best, dist: bestDist, endX: ox + Math.cos(angle) * d, endY: oy + Math.sin(angle) * d };
  }
  const d = Math.min(range, obstacleDist);
  return { enemy: null, dist: d, endX: ox + Math.cos(angle) * d, endY: oy + Math.sin(angle) * d };
}
function segmentBlocked(room, a, b, ignoreCarId = null) {
  // 噴水または壁が間にあるか（衝撃波回避用）。線分判定で取りこぼさない。
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  return bulletObstacleDist(room, a.x, a.y, b.x, b.y, null, ignoreCarId) < len - 6;
}

// ---- アクション ----
// 地域ゾンビの武器ドロップ抽選: 強化ライフル 北4%・西3%・南2%、南はショットガン1%
function rollRegionalDrops(region, rnd) {
  const rand = rnd || Math.random;
  return {
    rifle: rand() < (REGIONAL_RIFLE_RATES[region] || 0),
    shotgun: region === 'south' && rand() < SHOTGUN_DROP_RATE,
  };
}
function addDrop(room, kind, amount, x, y) {
  let dx = x + Math.random() * 30 - 15, dy = y + Math.random() * 30 - 15;
  // 境界壁の真上に落ちて拾えなくならないよう、一番近い壁の外へ出す
  for (const bw of BORDER_WALLS) {
    if (dx <= bw.x - 4 || dx >= bw.x + bw.w + 4 || dy <= bw.y - 4 || dy >= bw.y + bw.h + 4) continue;
    const exits = [
      { d: dx - bw.x, x: bw.x - 8, y: dy }, { d: bw.x + bw.w - dx, x: bw.x + bw.w + 8, y: dy },
      { d: dy - bw.y, x: dx, y: bw.y - 8 }, { d: bw.y + bw.h - dy, x: dx, y: bw.y + bw.h + 8 },
    ].sort((a, b) => a.d - b.d);
    dx = exits[0].x; dy = exits[0].y;
  }
  room.drops.push({ id: uid(), kind, amount, bornAt: Date.now(), x: dx, y: dy });
  if (room.drops.length > 160) room.drops.splice(0, room.drops.length - 160); // 無限増殖防止
}
function damageEnemy(room, e, dmg, fromPlayer) {
  if (e.dead) return; // 二重死亡・ドロップ重複防止
  e.hp -= dmg; e.hurtCd = 0.15;
  // 撃たれたら距離によらず追ってくる（ボス含む。射程外からの一方的な狙撃防止）
  if (fromPlayer) { e.chasing = true; e.targetId = fromPlayer.id; }
  pushFx(room, { type: 'hit', x: Math.round(e.x), y: Math.round(e.y - 30), dmg: Math.round(dmg) });
  if (e.hp <= 0) {
    e.dead = true;
    if (e.kind === 'boss') {
      pushEvent(room, '💀 アンデッドの王を倒した！');
      addDrop(room, 'medkit', 2, e.x, e.y);
      addDrop(room, 'ammo', 30, e.x, e.y);
      addDrop(room, 'food', 5, e.x, e.y);
    } else {
      addDrop(room, 'food', 1, e.x, e.y); // ゾンビは食べ物を1個落とす（弾丸は落とさない）
      if (e.region && e.region !== 'center') {
        // 強化ライフル 北4%・西3%・南2%、南はショットガン1%（食べ物ドロップとは別枠）
        const drops = room.forceDrop ? { rifle: true, shotgun: e.region === 'south' }
          : rollRegionalDrops(e.region);
        if (drops.rifle) addDrop(room, 'rifle' + e.mult, 1, e.x, e.y);
        if (drops.shotgun) addDrop(room, 'shotgun', 1, e.x, e.y);
        room.forceDrop = false;
      }
      if (Math.random() < 0.12) addDrop(room, 'drink', 1, e.x, e.y);
    }
  }
}
// 自動照準で狙った敵が指定されていれば、サーバーの現在位置へ照準を合わせ直す。
// クライアント表示（補間・予測）とサーバー位置のずれで弾が外れるのを防ぐ。
function assistedAim(room, p, w, targetId) {
  const aim = p.input.aim;
  const id = targetId != null ? targetId : p.input.targetId;
  if (id == null) return aim;
  const e = room.enemies.find((en) => en.id === id && !en.dead);
  if (!e) return aim;
  const d = dist(p, e);
  if (d > w.range + 70) return aim;
  const toEnemy = Math.atan2(e.y - p.y, e.x - p.x);
  if (Math.abs(angDiff(toEnemy, aim)) > 0.5) return aim; // 大きく違う方向は補正しない
  return toEnemy;
}
function playerAttack(room, p, targetId = null) {
  if (p.dead || room.over || p.attackCd > 0) return;
  const weaponKey = p.weapon;
  const w = WEAPONS[weaponKey] || WEAPONS.bare;
  if (weaponKey.startsWith('rifle') || weaponKey === 'shotgun') {
    if (p.inv.ammo <= 0) { pushFx(room, { type: 'msg', to: p.id, text: '弾薬がない！' }); p.attackCd = 0.3; return; }
    p.inv.ammo--;
  }
  p.attackCd = w.cd;
  const aim = assistedAim(room, p, w, targetId);
  p.aim = aim;
  pushFx(room, { type: 'swing', x: Math.round(p.x), y: Math.round(p.y), aim: +aim.toFixed(2), weapon: weaponKey, pid: p.id });
  let hitSomething = false;
  if (weaponKey.startsWith('rifle') || weaponKey === 'shotgun') {
    // ヒットスキャン。ショットガンは散弾（6発x10、射程380、広がりあり）
    const pellets = w.pellets || 1;
    const pelletDmg = pellets > 1 ? w.dmg / pellets : w.dmg;
    for (let i = 0; i < pellets; i++) {
      const a = aim + (pellets > 1 ? (i / (pellets - 1) - 0.5) * w.arc : 0);
      const shot = raycastShot(room, p.x, p.y, a, w.range);
      pushFx(room, { type: 'shot', x: Math.round(p.x), y: Math.round(p.y),
        x2: Math.round(shot.endX), y2: Math.round(shot.endY) });
      if (shot.enemy) { damageEnemy(room, shot.enemy, pelletDmg, p); hitSomething = true; }
    }
  } else {
    for (const e of room.enemies) {
      if (e.dead) continue;
      const d = dist(p, e);
      if (d < w.range + e.r && Math.abs(angDiff(Math.atan2(e.y - p.y, e.x - p.x), aim)) < w.arc / 2 &&
          !segmentBlocked(room, p, e)) { // 壁越しに殴れない
        damageEnemy(room, e, w.dmg, p);
        const kb = e.kind === 'boss' ? 4 : 14; // ボスはほとんど吹き飛ばない
        moveEntity(room, e, Math.cos(aim) * kb, Math.sin(aim) * kb, e.r, false); // ノックバックも壁で止まる（斜めも可）
        hitSomething = true;
      }
    }
    if (!hitSomething) {
      // 資源採取（最寄りの資源を対象にする）
      let targetRes = null, targetResD = Infinity;
      for (const r of room.world.resources) {
        if (r.hp <= 0) continue;
        const d = dist(p, r);
        if (d < targetResD && d < w.range + 26 &&
            Math.abs(angDiff(Math.atan2(r.y - p.y, r.x - p.x), aim)) < w.arc / 2 &&
            !segmentBlocked(room, p, r)) { targetRes = r; targetResD = d; }
      }
      if (targetRes) {
        const r = targetRes;
        {
          hitSomething = true;
          r.hp -= w.dmg;
          pushFx(room, { type: 'hit', x: Math.round(r.x), y: Math.round(r.y - 30), dmg: Math.round(w.dmg) });
          if (r.hp <= 0) {
            r.respawn = 90;
            if (r.kind === 'tree') { p.inv.wood += 3; pushFx(room, { type: 'msg', to: p.id, text: '木材+3' }); }
            if (r.kind === 'rock') { p.inv.stone += 3; pushFx(room, { type: 'msg', to: p.id, text: '石材+3' }); }
            if (r.kind === 'berry' || r.kind === 'cactus') { p.inv.berry += 2; pushFx(room, { type: 'msg', to: p.id, text: 'ベリー+2' }); }
          }
        }
      }
    }
  }
  // 耐久力: 銃は撃つたび、近接武器は当たったとき（敵・資源）に1減る。素手は減らない。
  if (weaponKey !== 'bare' && (hitSomething || weaponKey.startsWith('rifle') || weaponKey === 'shotgun')) {
    const inst = gearInstances(p, weaponKey).find((i) => i.id === p.weaponId) || bestInstance(p, weaponKey);
    if (inst) wearGear(room, p, weaponKey, inst, 1);
  }
}

const LOOT_TABLE = [ // 廃車からはライフルは出ない
  ['nothing', 0.32], ['food', 0.23], ['drink', 0.19], ['ammo', 0.15],
  ['medkit', 0.07], ['axe', 0.04],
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
  if (got === 'rifle') { addGear(p, 'rifle'); autoAssignHotbar(p, 'rifle'); }
  if (got === 'axe') { addGear(p, 'axe'); autoAssignHotbar(p, 'axe'); }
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
  let best = null, bestD = 110;
  for (const s of room.world.cars) {
    if (s.searched) continue;
    const d = Math.max(0, dist(p, s) - Math.max(s.w, s.h) / 2);
    if (d < bestD && !segmentBlocked(room, p, s, s.id)) { best = s; bestD = d; } // 壁越し不可（車自身は除く）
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
  if (p.dead || room.over || (p.useCd || 0) > 0) return;
  // 満タンでは消費しない（無駄遣い防止）。連打防止に短い間隔を入れる
  if (item === 'food' && p.inv.food > 0 && p.hunger < 99) { p.inv.food--; p.hunger = clamp(p.hunger + 45, 0, 100); }
  else if (item === 'drink' && p.inv.drink > 0 && p.thirst < 99) { p.inv.drink--; p.thirst = clamp(p.thirst + 50, 0, 100); }
  else if (item === 'medkit' && p.inv.medkit > 0 && p.hp < PLAYER_MAX_HP) { p.inv.medkit--; p.hp = clamp(p.hp + 50, 0, PLAYER_MAX_HP); }
  else if (item === 'berry' && p.inv.berry > 0 && (p.hunger < 99 || p.thirst < 99)) { p.inv.berry--; p.hunger = clamp(p.hunger + 15, 0, 100); p.thirst = clamp(p.thirst + 8, 0, 100); }
  else return;
  p.useCd = 0.35;
}

function playerCraft(room, p, what) {
  if (p.dead || room.over) return;
  if (what === 'foodFromBerry') {
    if (p.inv.berry < 5) { pushFx(room, { type: 'msg', to: p.id, text: 'ベリーが足りない（5個必要）' }); return; }
    p.inv.berry -= 5; p.inv.food += 1;
    pushFx(room, { type: 'msg', to: p.id, text: 'ベリー5個で食べ物を作った！' });
  }
}
function playerTrade(room, p, what) {
  if (p.dead || room.over || dist(p, MERCHANT_POS) > 160) return;
  if (segmentBlocked(room, p, { x: MERCHANT_POS.x, y: MERCHANT_POS.y + 46 })) return; // 壁越し取引防止（屋台自体は除く）
  const trades = { axe: 7, rifle: 10, medkit: 3 };
  if (!hasOwn(trades, what)) return;
  const cost = trades[what];
  if (!cost) return;
  if (p.inv.food < cost) { pushFx(room, { type: 'msg', to: p.id, text: '食料が足りない' }); return; }
  p.inv.food -= cost;
  if (what === 'axe') { addGear(p, 'axe'); autoAssignHotbar(p, 'axe'); }
  if (what === 'rifle') { addGear(p, 'rifle'); p.inv.ammo += 12; autoAssignHotbar(p, 'rifle'); }
  if (what === 'medkit') p.inv.medkit += 1;
  pushFx(room, { type: 'msg', to: p.id, text: '取引した！' });
}

function playerBuild(room, p, kind, vertical) {
  if (p.dead || room.over || (p.buildCd || 0) > 0) return; // 押しっぱなし連打で素材を溶かさない
  if (!hasOwn(BUILD_COST, kind)) return;
  if (room.structures.length >= 320) {
    pushFx(room, { type: 'msg', to: p.id, text: '建築物が多すぎる' }); return;
  }
  const cost = BUILD_COST[kind];
  if (!cost) return;
  if (p.inv.wood < cost.wood || p.inv.stone < cost.stone) {
    pushFx(room, { type: 'msg', to: p.id, text: '素材が足りない' });
    return;
  }
  const d = 78;
  const x = clamp(p.x + Math.cos(p.input.aim) * d, 40, WORLD.w - 40);
  const y = clamp(p.y + Math.sin(p.input.aim) * d, 40, WORLD.h - 40);
  if (Math.hypot(x - BASE_POS.x, y - BASE_POS.y) < 150 || Math.hypot(x - PLAZA.x, y - PLAZA.y) < 150 ||
      Math.hypot(x - MERCHANT_POS.x, y - MERCHANT_POS.y) < 170 || !regionAt(x, y)) {
    pushFx(room, { type: 'msg', to: p.id, text: 'そこには建てられない' });
    return;
  }
  const horiz = !vertical;
  const bw = kind === 'campfire' || kind === 'turret' ? 52 : (horiz ? 96 : 34);
  const bh = kind === 'campfire' || kind === 'turret' ? 52 : (horiz ? 34 : 96);
  // 人や物に重ねて建てて閉じ込めない（重なる場合は素材を消費せず拒否）
  const rect = { x, y, hw: bw / 2, hh: bh / 2 };
  const circleHitsRect = (cx, cy, cr) => {
    const nx = clamp(cx, x - rect.hw, x + rect.hw), ny = clamp(cy, y - rect.hh, y + rect.hh);
    return Math.hypot(cx - nx, cy - ny) < cr;
  };
  let overlaps = false;
  for (const q of room.players.values()) if (!q.dead && circleHitsRect(q.x, q.y, PLAYER_RADIUS + 3)) overlaps = true;
  for (const e of room.enemies) if (!e.dead && circleHitsRect(e.x, e.y, e.r + 3)) overlaps = true;
  if (!overlaps) {
    // 既存建築物（門・焚き火含む）との大きな重なりは拒否（重ね置き・門封鎖防止）。
    // 角を作る程度の小さな重なりだけ許す。
    for (const st of room.structures) {
      const ox = st.w / 2 + rect.hw - Math.abs(st.x - x);
      const oy = st.h / 2 + rect.hh - Math.abs(st.y - y);
      if (ox > 12 && oy > 12) { overlaps = true; break; }
    }
  }
  if (!overlaps) {
    // 建物の中・扉口の前には建てられない（閉じ込め防止）
    for (const b of room.world.buildings) {
      if (Math.abs(b.x - x) > b.w / 2 + rect.hw + 80 || Math.abs(b.y - y) > b.h / 2 + rect.hh + 90) continue;
      if (Math.abs(b.x - x) < b.w / 2 + rect.hw - 4 && Math.abs(b.y - y) < b.h / 2 + rect.hh - 4) { overlaps = true; break; }
      const doorY = b.y + b.h / 2 + 42;
      if (Math.abs(b.x - x) < DOOR_HALF + rect.hw + 16 && Math.abs(doorY - y) < 58 + rect.hh) { overlaps = true; break; }
    }
  }
  if (!overlaps) {
    const query = { minX: x - rect.hw - 90, minY: y - rect.hh - 90, maxX: x + rect.hw + 90, maxY: y + rect.hh + 90 };
    for (const sd of solidsFor(room, true, false, query)) {
      if (sd.res && sd.res.hp <= 0) continue;
      if (sd.struct) continue; // 建築物同士は上で判定済み
      if (sd.cr) { if (circleHitsRect(sd.x, sd.y, sd.cr - 2)) { overlaps = true; break; } }
      else if (Math.abs(sd.x - x) < sd.hw + rect.hw - 2 && Math.abs(sd.y - y) < sd.hh + rect.hh - 2) { overlaps = true; break; }
    }
  }
  if (overlaps) {
    pushFx(room, { type: 'msg', to: p.id, text: 'そこには建てられない（重なっている）' });
    return;
  }
  p.inv.wood -= cost.wood; p.inv.stone -= cost.stone;
  p.buildCd = 0.45;
  room.structures.push({
    id: uid(), kind, x, y, w: bw, h: bh,
    hp: cost.hp, maxHp: cost.hp, cd: 0, vertical: !!vertical,
  });
  pushFx(room, { type: 'msg', to: p.id, text: '建築した！' });
}

// 敵が別の街の目的地へ向かうとき、境界壁に張り付かず接続道路の開口部を経由させる。
// まず開口部の手前（自分の街側）に寄り、次に開口部を抜けた先を目指す。
function gateWaypoint(e, tx, ty) {
  const from = regionAt(e.x, e.y), to = regionAt(tx, ty);
  if (!from || !to || from.key === to.key) return null;
  const nextKey = from.key === 'center' ? to.key : 'center'; // 街同士は中央経由でつながる
  const gate = TOWN_GATES.find((g) =>
    (g.a === from.key && g.b === nextKey) || (g.b === from.key && g.a === nextKey));
  if (!gate) return null;
  const next = REGIONS[nextKey];
  const dirX = Math.sign((next.ox + TOWN_W / 2) - gate.x);
  const dirY = Math.sign((next.oy + TOWN_H / 2) - gate.y);
  const pre = { x: gate.x - dirX * 110, y: gate.y - dirY * 110 };
  // 開口部の正面（幅156の内側）にいる間は抜けた先を目指し続ける。
  // 手前との距離だけで切り替えると、開口部の途中で目標が前後して止まってしまう。
  const perp = dirX ? Math.abs(e.y - gate.y) : Math.abs(e.x - gate.x);
  if (perp >= 55 && Math.hypot(e.x - pre.x, e.y - pre.y) > 90) return pre;
  return { x: gate.x + dirX * 110, y: gate.y + dirY * 110 };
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
      for (const e of room.enemies) e.horde = false; // 大群は朝に通常ゾンビに戻る（昼に拠点を襲い続けない）
      pushEvent(room, `☀ ${room.day}日目の朝`);
      if (room.day >= 3 && room.day % 2 === 1) regenerateBuildingLoot(room);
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
  const aliveZombies = room.enemies.filter((e) => !e.dead && e.kind !== 'boss' && e.region === 'center').length;
  if (room.spawnTimer <= 0) {
    room.spawnTimer = 8; // 補充はゆっくり1体ずつ
    if (aliveZombies < zombieCap(room)) spawnZombieAtEdge(room);
  }

  // 地域ゾンビ補充（各街8体まで、ゆっくり）
  room.regionTimer = (room.regionTimer || 0) - dt;
  if (room.regionTimer <= 0) {
    room.regionTimer = 6;
    for (const key of ['north', 'west', 'south']) {
      const n = room.enemies.filter((e) => !e.dead && e.region === key).length;
      if (n < REGION_CAP) spawnRegionalZombie(room, key);
    }
  }

  // プレイヤー
  for (const p of room.players.values()) {
    if (!p.connected) continue; // 切断中は保持のみ（再接続で復帰）
    p.attackCd = Math.max(0, p.attackCd - dt);
    p.hurtCd = Math.max(0, p.hurtCd - dt);
    p.useCd = Math.max(0, (p.useCd || 0) - dt);
    p.buildCd = Math.max(0, (p.buildCd || 0) - dt);
    // 入力が途絶えたら止まる（回線断で走り続けない）
    if (Date.now() - (p.lastInputAt || 0) > 2500 && (p.input.dx || p.input.dy)) {
      p.input = { dx: 0, dy: 0, aim: p.aim, dash: false, targetId: null };
    }
    if (p.dead) {
      p.respawnTimer -= dt;
      if (p.respawnTimer <= 0 && ![...room.players.values()].filter((q) => q.connected).every((q) => q.dead)) {
        p.dead = false; p.hp = PLAYER_MAX_HP; p.hunger = Math.max(p.hunger, 50); p.thirst = Math.max(p.thirst, 50);
        p.x = BASE_POS.x; p.y = BASE_POS.y + 140;
        pushEvent(room, `${p.name} が拠点で復活した`);
      }
      continue;
    }
    const { dx, dy, dash } = p.input;
    p.moving = dx !== 0 || dy !== 0; // 8方向（縦横＋斜め）
    if (p.moving) {
      const sp = PLAYER_SPEED * (dash ? 1.45 : 1);
      // 斜めでも縦横と同じ速さ（正規化）。壁沿い・角では軸分離で滑る
      const len = Math.hypot(dx, dy) || 1;
      moveEntity(room, p, dx / len * sp * dt, dy / len * sp * dt, PLAYER_RADIUS, true);
      p.walkPhase += dt * (dash ? 11 : 7.5);
      p.dir = dirName(dx, dy);
      if (dx !== 0) p.facing = dx > 0 ? 1 : -1;
    } else {
      collide(room, p, PLAYER_RADIUS, true);
    }
    p.aim = p.input.aim;
    // 空腹・渇き・回復
    p.hunger = clamp(p.hunger - dt * (100 / 620) * (dash && p.moving ? 1.5 : 1), 0, 100);
    p.thirst = clamp(p.thirst - dt * (100 / 500), 0, 100);
    if (p.hunger >= 99 && p.thirst >= 99) p.hp = clamp(p.hp + dt * 2.2, 0, PLAYER_MAX_HP);
    if (p.hunger <= 0 || p.thirst <= 0) p.hp -= dt * 1.6;
    // 焚き火（重ねても回復量は増えない）
    if (room.structures.some((s) => s.kind === 'campfire' && dist(p, s) < 110)) {
      p.hp = clamp(p.hp + dt * 3, 0, PLAYER_MAX_HP);
    }
    // 室内ルート拾得（サーバー権威で二重取得防止）
    for (const b of room.world.buildings) {
      if (Math.abs(p.x - b.x) > b.w / 2 || Math.abs(p.y - b.y) > b.h / 2) continue;
      for (const l of b.loot || []) {
        if (l.taken || dist(p, l) >= 44) continue;
        l.taken = true;
        const label = { food: '食料', drink: '飲み物', ammo: '弾薬', medkit: '回復キット', rifle: 'ライフル', axe: '斧' }[l.kind]
          || gearName(l.kind);
        if (l.kind === 'rifle' || l.kind === 'axe') { addGear(p, l.kind); autoAssignHotbar(p, l.kind); }
        else if (ARMOR[l.kind]) {
          addGear(p, l.kind);
          // 装備欄が空、または今より強い防具ならそのまま装備する
          const curEq = p.equipped[ARMOR[l.kind].slot];
          if (!curEq || ARMOR[l.kind].def > ARMOR[curEq.key].def) {
            equipArmor(p, l.kind);
            pushFx(room, { type: 'msg', to: p.id, text: `${label}（防御力${ARMOR[l.kind].def}）を手に入れて装備した！` });
            continue;
          }
        }
        else p.inv[l.kind] += l.amount;
        pushFx(room, { type: 'msg', to: p.id, text: `${label}を手に入れた！` });
      }
    }
    // ドロップ拾得
    for (const d of room.drops) {
      if (d.taken) continue;
      if (dist(p, d) < 42 && !segmentBlocked(room, p, d)) { // 壁越しに拾えない
        d.taken = true;
        if (['rifle2','rifle3','rifle4','shotgun'].includes(d.kind)) {
          addGear(p, d.kind); p.inv.ammo += 6; autoAssignHotbar(p, d.kind);
        }
        else if (d.kind === 'ammo') p.inv.ammo += d.amount;
        if (d.kind === 'food') p.inv.food += d.amount;
        if (d.kind === 'drink') p.inv.drink += d.amount;
        if (d.kind === 'medkit') p.inv.medkit += d.amount;
        pushFx(room, { type: 'msg', to: p.id, text: `${{ ammo: '弾薬', food: '食料', drink: '飲み物', medkit: '回復キット', rifle2: 'ライフル×2', rifle3: 'ライフル×3', rifle4: 'ライフル×4', shotgun: 'ショットガン' }[d.kind]}${['rifle2','rifle3','rifle4','shotgun'].includes(d.kind) ? 'を手に入れた！' : '+' + d.amount}` });
      }
    }
    if (p.hp <= 0 && !p.dead) {
      p.hp = 0; p.dead = true; p.respawnTimer = 6;
      p.input = { dx: 0, dy: 0, aim: p.aim, dash: false, targetId: null };
      pushEvent(room, `${p.name} が倒れた！`);
      checkAllDead(room);
    }
  }
  room.drops = room.drops.filter((d) => !d.taken && Date.now() - (d.bornAt || 0) < 180000); // ドロップは3分で消える

  // 資源リスポーン
  for (const r of room.world.resources) {
    if (r.hp <= 0 && r.respawn > 0) { r.respawn -= dt; if (r.respawn <= 0) r.hp = r.maxHp; }
  }

  // タレット・棘
  for (const s of room.structures) {
    s.cd = Math.max(0, (s.cd || 0) - dt);
    if (s.kind === 'turret' && s.cd <= 0) {
      // 見えている敵だけ撃つ（壁の向こうの敵を撃って弾が消えたように見せない）
      let best = null, bestD = 340;
      for (const e of room.enemies) {
        if (e.dead) continue;
        const d = dist(s, e);
        if (d >= bestD) continue;
        if (bulletObstacleDist(room, s.x, s.y, e.x, e.y, s.id) < d - 12) continue;
        best = e; bestD = d;
      }
      if (best) {
        s.cd = 0.7;
        s.aim = Math.atan2(best.y - s.y, best.x - s.x);
        pushFx(room, { type: 'shot', x: Math.round(s.x), y: Math.round(s.y - 18), x2: Math.round(best.x), y2: Math.round(best.y) });
        damageEnemy(room, best, 14, null);
      }
    }
    if (s.kind === 'spike') {
      for (const e of room.enemies) {
        if (e.dead || e.kind === 'boss') continue;
        if (Math.abs(e.x - s.x) <= s.w / 2 + e.r && Math.abs(e.y - s.y) <= s.h / 2 + e.r) {
          e.spikeCd = (e.spikeCd || 0) - dt;
          if (e.spikeCd <= 0) { e.spikeCd = 0.6; s.hp -= 4; damageEnemy(room, e, 9, null); }
        }
      }
    }
  }
  room.structures = room.structures.filter((s) => s.hp > 0);

  // 敵AI
  const alivePlayers = [...room.players.values()].filter((p) => !p.dead && p.connected);
  for (const e of room.enemies) {
    if (e.dead) continue;
    e.attackCd = Math.max(0, e.attackCd - dt);
    e.hurtCd = Math.max(0, e.hurtCd - dt);
    e.swingCd = Math.max(0, (e.swingCd || 0) - dt);
    // ターゲット決定
    // 昼: 索敵範囲（260px）内のプレイヤーだけ追跡し、範囲外は徘徊。
    //     420px超離れたら追跡をやめる。建物内のプレイヤーは壁越しに追わない。
    // 夜: 拠点へ向かう。途中で索敵範囲（320px）内のプレイヤーがいればそちら優先。
    // 7日目の夜の大群（e.horde）も拠点を襲う。
    const insideBuilding = (ent) => room.world.buildings.find((b) =>
      Math.abs(ent.x - b.x) < b.w / 2 && Math.abs(ent.y - b.y) < b.h / 2) || null;
    const eBuilding = insideBuilding(e);
    const isRegional = e.region && e.region !== 'center';
    const home = isRegional ? REGIONS[e.region] : null;
    const visible = (p) => {
      const pb = insideBuilding(p);
      if (pb && pb !== eBuilding) return false; // 建物内プレイヤーは外から索敵しない
      if (isRegional) {
        // 自分の街の外のプレイヤーは追わない（境界壁の開口部から他地域へ出ていかない）
        const pr = regionAt(p.x, p.y);
        if (!pr || pr.key !== home.key) return false;
      }
      return true;
    };
    let target = null, targetD = Infinity;
    for (const p of alivePlayers) {
      if (!visible(p)) continue;
      const d = dist(e, p);
      if (d < targetD) { target = p; targetD = d; }
    }
    const aggroRange = e.kind === 'boss' ? 520 : (night ? 320 : 260);
    const deaggroRange = 420;
    let tx, ty, attackTarget = null; // attackTarget: {type:'player'|'base'|'struct', ref}
    let moveSpeed = 0;
    const baseSpeed = e.speed * (night && e.kind === 'zombie' ? 85 / 70
      : night && e.kind === 'skeleton' ? 104 / 92 : 1);
    if (e.kind === 'boss') {
      if (target && (targetD < aggroRange || (e.chasing && targetD < 1100))) {
        tx = target.x; ty = target.y; attackTarget = { type: 'player', ref: target };
        e.chasing = true; e.state = 'chase'; moveSpeed = baseSpeed;
      } else {
        tx = PLAZA.x; ty = PLAZA.y - 240;
        if (Math.hypot(tx - e.x, ty - e.y) <= 60) e.chasing = false;
        e.state = 'wander';
        moveSpeed = Math.hypot(tx - e.x, ty - e.y) > 30 ? baseSpeed * 0.6 : 0;
      }
    } else {
      // 追跡の開始/終了（ヒステリシス）
      if (e.chasing && (!target || targetD > deaggroRange)) { e.chasing = false; e.targetId = null; }
      if (!e.chasing && target && targetD <= aggroRange) { e.chasing = true; e.targetId = target.id; }
      if (e.chasing && target) {
        tx = target.x; ty = target.y; attackTarget = { type: 'player', ref: target };
        e.state = 'chase'; moveSpeed = baseSpeed;
      } else if (!isRegional && (night || e.horde)) {
        // 夜は拠点へ。拠点近くでは壁・門・プレイヤーも攻撃する（下の構造物判定）
        tx = BASE_POS.x; ty = BASE_POS.y; attackTarget = { type: 'base' };
        e.state = e.horde ? 'horde' : 'base'; moveSpeed = baseSpeed;
      } else {
        // 索敵範囲外: ゆっくり徘徊。地域ゾンビは自分の街の中にとどまる（夜も拠点へ行かない）
        e.state = 'wander';
        e.wanderT -= dt;
        if (e.wanderT <= 0) { e.wanderT = 2.5 + Math.random() * 3;
          e.wanderA = Math.floor(Math.random() * 8) * Math.PI / 4; } // 徘徊も8方向
        tx = e.x + Math.cos(e.wanderA) * 120;
        ty = e.y + Math.sin(e.wanderA) * 120;
        moveSpeed = 26;
        if (isRegional) {
          const outside = e.x < home.ox + 120 || e.x > home.ox + TOWN_W - 120 ||
                          e.y < home.oy + 120 || e.y > home.oy + TOWN_H - 120;
          if (outside) { tx = home.ox + TOWN_W / 2; ty = home.oy + TOWN_H / 2; moveSpeed = baseSpeed; }
          tx = clamp(tx, home.ox + 100, home.ox + TOWN_W - 100);
          ty = clamp(ty, home.oy + 100, home.oy + TOWN_H - 100);
        }
      }
    }

    // 建物内に取り残された敵は、まず南の扉口へ向かって脱出する
    if (eBuilding && e.kind !== 'boss') {
      const targetOutside = !target || !insideBuilding(target) || insideBuilding(target) !== eBuilding;
      const headingBase = attackTarget && attackTarget.type === 'base';
      if ((targetOutside && (e.chasing || headingBase)) || (!target && (night || e.horde))) {
        tx = eBuilding.x; ty = eBuilding.y + eBuilding.h / 2 + 70;
        if (attackTarget && attackTarget.type === 'player' && targetD < e.r + 34) {
          tx = target.x; ty = target.y; // 目の前にいるなら攻撃優先
        }
      }
    }
    // 目的地が別の街なら、境界壁の開口部（接続道路）を経由する
    const waypoint = gateWaypoint(e, tx, ty);
    if (waypoint) { tx = waypoint.x; ty = waypoint.y; }
    const dTarget = Math.hypot(tx - e.x, ty - e.y);
    const stopDist = attackTarget && attackTarget.type === 'base' ? 78 : (e.r + 26);
    // 近くの建築物を殴る（進路を塞ぐ壁）
    let structTarget = null;
    for (const s of room.structures) {
      if (s.kind === 'campfire' || s.kind === 'spike') continue;
      if (Math.abs(e.x - s.x) >= s.w / 2 + e.r + 6 || Math.abs(e.y - s.y) >= s.h / 2 + e.r + 6) continue;
      // 進路（目的地への線分）を塞いでいる建築物だけを殴る。脇や背後の壁は無視。
      // ボスも門や壁を壊して進める（門で封殺できない）
      const segHit = segmentRectT(e.x, e.y, tx, ty,
        { x: s.x, y: s.y, hw: s.w / 2 + e.r * 0.6, hh: s.h / 2 + e.r * 0.6 });
      const toward = (s.x - e.x) * (tx - e.x) + (s.y - e.y) * (ty - e.y) > 0;
      if (segHit != null && toward) { structTarget = s; break; }
    }
    if (structTarget && dTarget > stopDist) attackTarget = { type: 'struct', ref: structTarget };

    const canAttack = attackTarget && (
      (attackTarget.type === 'player' && targetD < e.r + 34 &&
        !segmentBlocked(room, e, attackTarget.ref)) || // 壁越しに殴れない
      (attackTarget.type === 'base' && dTarget < 92 &&
        !segmentBlocked(room, e, { x: BASE_POS.x + (e.x - BASE_POS.x) / (dTarget || 1) * 52,
          y: BASE_POS.y + (e.y - BASE_POS.y) / (dTarget || 1) * 52 })) ||
      (attackTarget.type === 'struct'));
    if (attackTarget && attackTarget.type === 'player') {
      e.aim = Math.atan2(attackTarget.ref.y - e.y, attackTarget.ref.x - e.x);
      e.dir = dirName(Math.sign(attackTarget.ref.x - e.x), Math.sign(attackTarget.ref.y - e.y));
    }
    if (canAttack && e.attackCd <= 0) {
      e.attackCd = e.kind === 'boss' ? 1.6 : 0.9;
      const dmg = e.dmg * dmgMul;
      if (attackTarget.type === 'player') {
        damagePlayer(room, attackTarget.ref, dmg);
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
              damagePlayer(room, p, 30 * dmgMul);
            }
          }
          e.shockCd = 7;
        }
      } else if (e.shockCd <= 0 && target && targetD < 430) {
        e.shockTele = 1.2;
        pushFx(room, { type: 'shockTele', x: Math.round(e.x), y: Math.round(e.y), r: 300 });
      }
    }

    // 移動: プレイヤーと同じ8方向直線移動（縦横＋斜め、等速）。
    // 目的地へまっすぐ進み、壁で進めなくなったら直交方向へ回り込む。
    if (dTarget > stopDist && !structTarget && moveSpeed > 0) {
      const dxT = tx - e.x, dyT = ty - e.y;
      let mx, my;
      if (e.avoidT > 0) {
        e.avoidT -= dt;
        mx = Math.cos(e.avoidA) * moveSpeed * dt;
        my = Math.sin(e.avoidA) * moveSpeed * dt;
      } else {
        // 8方向に丸めた向きで直進（斜めも等速）
        const step = Math.round(Math.atan2(dyT, dxT) / (Math.PI / 4)) * (Math.PI / 4);
        mx = Math.cos(step) * moveSpeed * dt;
        my = Math.sin(step) * moveSpeed * dt;
        e.aim = step;
      }
      e.dir = dirName(Math.sign(Math.round(mx * 100)), Math.sign(Math.round(my * 100)));
      const expected = moveSpeed * dt;
      const res = moveEntity(room, e, mx, my, e.r, false);
      const actual = Math.hypot(res.x, res.y);
      e.walkPhase += actual / 11;
      if (actual < expected * 0.35 && dTarget > stopDist + 14) {
        e.stuckT = (e.stuckT || 0) + dt;
        if (e.stuckT > 0.3) {
          e.stuckT = 0;
          // 8方向の候補から、障害物に当たらず目的地へ近づける向きを選んで回り込む
          let bestA = null, bestScore = Infinity;
          for (let i = 0; i < 8; i++) {
            const a = i * Math.PI / 4;
            const px = e.x + Math.cos(a) * 52, py = e.y + Math.sin(a) * 52;
            if (!spawnSpotFree(room, px, py, e.r)) continue;
            const score = Math.hypot(tx - px, ty - py) +
              Math.abs(angDiff(a, Math.atan2(dyT, dxT))) * 26;
            if (score < bestScore) { bestScore = score; bestA = a; }
          }
          if (bestA == null) {
            const side = e.avoidT > 0 ? -(e.avoidSide || 1) : (e.id % 2 === 0 ? 1 : -1);
            e.avoidSide = side;
            bestA = Math.round((Math.atan2(dyT, dxT) + side * Math.PI / 2) / (Math.PI / 4)) * (Math.PI / 4);
          }
          e.avoidA = bestA;
          e.avoidT = 0.85;
        }
      } else {
        e.stuckT = Math.max(0, (e.stuckT || 0) - dt * 2);
      }
    } else if (target && e.chasing) {
      const dxT = target.x - e.x, dyT = target.y - e.y;
      e.dir = dirName(Math.sign(dxT), Math.sign(dyT));
      e.aim = Math.atan2(dyT, dxT);
      collide(room, e, e.r, false);
    } else {
      collide(room, e, e.r, false);
    }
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
      decor: room.world.decor, roads: room.world.roads, towns: room.world.towns,
      borderWalls: room.world.borderWalls || BORDER_WALLS },
  });
}
function snapshot(room) {
  const phaseLen = room.phase === 'day' ? DAY_LEN : NIGHT_LEN;
  return {
    t: 'state',
    day: room.day, phase: room.phase, timeLeft: Math.ceil(phaseLen - room.phaseTime),
    phaseLen, baseHp: Math.ceil(room.baseHp), baseMaxHp: BASE_MAX_HP,
    over: room.over, victory: room.victory,
    players: [...room.players.values()].filter((p) => p.connected).map((p) => ({
      id: p.id, name: p.name, color: p.color,
      x: Math.round(p.x), y: Math.round(p.y), aim: +p.aim.toFixed(2), facing: p.facing, dir: p.dir,
      walk: +p.walkPhase.toFixed(1), moving: p.moving, dead: p.dead,
      hp: Math.ceil(p.hp), hunger: Math.round(p.hunger), thirst: Math.round(p.thirst),
      weapon: p.weapon, weaponId: p.weaponId, hurt: p.hurtCd > 0, inv: p.inv,
      hotbar: p.hotbar, selectedSlot: p.selectedSlot,
      gear: Object.fromEntries(Object.entries(p.gear).map(([k, list]) =>
        [k, list.map((i) => ({ id: i.id, dur: i.dur, maxDur: maxDurOf(k) }))])),
      equippedArmor: equippedArmorInfo(p), totalDef: totalDefense(p),
    })),
    enemies: room.enemies.map((e) => ({
      id: e.id, kind: e.kind, x: Math.round(e.x), y: Math.round(e.y),
      hp: Math.ceil(e.hp), maxHp: e.maxHp, aim: +e.aim.toFixed(2), dir: e.dir || 'down',
      walk: +e.walkPhase.toFixed(1), hurt: e.hurtCd > 0, shockTele: e.shockTele > 0,
      state: e.state, chasing: !!e.chasing, speed: Math.round(e.speed), region: e.region, mult: e.mult, dmg: Math.round(e.dmg),
      r: Math.round(e.r), hitR: Math.round(e.hitR || e.r + 10),
    })),
    drops: room.drops.map((d) => ({ id: d.id, kind: d.kind, amount: d.amount, x: Math.round(d.x), y: Math.round(d.y) })),
    structures: room.structures.map((s) => ({ id: s.id, kind: s.kind, x: Math.round(s.x), y: Math.round(s.y),
      w: s.w, h: s.h, hp: Math.ceil(s.hp), maxHp: s.maxHp, aim: +(s.aim || 0).toFixed(2) })),
    searched: room.world.cars.filter((s) => s.searched).map((s) => s.id),
    lootTaken: room.world.buildings.flatMap((b) => (b.loot || []).filter((l) => l.taken).map((l) => l.id)),
    zombieCap: zombieCap(room),
    lootRates: { buildingLoot: BUILDING_LOOT_RATE, buildingKinds: Object.fromEntries(BUILDING_LOOT_KINDS),
      buildingRifle: 0.03, carRifle: 0, regionalRifle: REGIONAL_RIFLE_RATES,
      shotgun: SHOTGUN_DROP_RATE, buildingArmor: ARMOR_LOOT_RATE },
    armorCatalog: Object.values(ARMOR),
    resDown: room.world.resources.filter((r) => r.hp <= 0).map((r) => r.id),
    events: room.events.splice(0),
    fx: room.fx.splice(0),
  };
}
function broadcast(room) {
  const msg = JSON.stringify(snapshot(room));
  for (const p of room.players.values()) {
    if (!p.ws || p.ws.readyState !== 1) continue;
    if (p.ws.bufferedAmount > 1024 * 1024) { try { p.ws.terminate(); } catch {} continue; }
    p.ws.send(msg);
  }
}

// ---- HTTP静的配信 ----
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8' };
const server = http.createServer((req, res) => {
  let urlPath;
  try {
    urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  } catch { res.writeHead(400); res.end('bad request'); return; }
  if (/[\0-\x1f\x7f]/.test(urlPath)) { res.writeHead(400); res.end('bad request'); return; }
  if (urlPath === '/') urlPath = '/index.html';
  if (urlPath === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok'); return; }
  if (!PUBLIC_FILES.has(urlPath)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return; }
  const filePath = path.normalize(path.join(PUBLIC_DIR, urlPath));
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403); res.end('forbidden'); return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

// ---- WebSocket ----
const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 });
wss.on('error', () => {});
wss.on('connection', (ws) => {
  let room = null, player = null;
  let msgWindowStart = Date.now(), msgCount = 0;
  ws.isAlive = true;
  ws.on('error', () => {}); // 不正フレームでプロセスを落とさない
  ws.on('pong', () => { ws.isAlive = true; });

  const joinRoom = (targetRoom, name, clientId) => {
    const cid = clientId ? String(clientId).slice(0, 64) : null;
    // 再接続・再入室: 同じclientIdのプレイヤーがいれば持ち物とスロット割り当てを維持して復帰
    const existing = cid ? [...targetRoom.players.values()].find((q) => q.clientId === cid) : null;
    const connectedCount = [...targetRoom.players.values()].filter((q) => q.connected).length;
    // 切断中の既存プレイヤーの再接続も4人上限の対象（5人目防止）。
    // 接続中の同一clientIdの乗っ取り再接続だけは許可する。
    if ((!existing || !existing.connected) && connectedCount >= 4) {
      send(ws, { t: 'error', text: '部屋が満員です（最大4人）' }); return;
    }
    room = targetRoom;
    room.emptySince = null;
    if (existing) {
      player = existing;
      if (player.ws && player.ws !== ws) { try { player.ws.close(); } catch {} }
      player.ws = ws; player.connected = true; player.lastSeenAt = Date.now(); player.lastInputAt = Date.now();
      player.input = { dx: 0, dy: 0, aim: player.aim, dash: false, targetId: null };
      if (name) player.name = String(name).slice(0, 12) || player.name;
      sendWorld(room, player);
      pushEvent(room, `${player.name} が再参加した`);
      broadcast(room);
      return;
    }
    const usedColors = new Set([...targetRoom.players.values()].filter((q) => q.connected).map((q) => q.color));
    let colorIdx = 0;
    while (usedColors.has(COLORS[colorIdx % COLORS.length]) && colorIdx < COLORS.length) colorIdx++;
    player = newPlayer(name, colorIdx);
    player.ws = ws;
    player.clientId = cid;
    room.players.set(player.id, player);
    sendWorld(room, player);
    pushEvent(room, `${player.name} が参加した（${connectedCount + 1}/4人）`);
    broadcast(room);
  };

  ws.on('message', (raw) => {
    const nowMs = Date.now();
    if (nowMs - msgWindowStart > 1000) { msgWindowStart = nowMs; msgCount = 0; }
    if (++msgCount > 240) return; // 連打・増幅防止
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;

    if (msg.t === 'create') {
      if (!room) {
        if (rooms.size >= 200) { send(ws, { t: 'error', text: '部屋が多すぎます。少し待ってね' }); return; }
        joinRoom(createRoom(), msg.name, msg.clientId);
      }
      return;
    }
    if (msg.t === 'join') {
      if (room) return;
      const code = String(msg.code || '').trim().toUpperCase();
      const target = rooms.get(code);
      if (!target) { send(ws, { t: 'error', text: 'その部屋コードの部屋が見つかりません' }); return; }
      joinRoom(target, msg.name, msg.clientId);
      return;
    }
    if (!room || !player) return;

    switch (msg.t) {
      case 'input': {
        // 8方向移動: 各軸を-1/0/1に丸める（斜めもそのまま。速度は移動側で正規化）
        const dx = Math.sign(clamp(Number(msg.dx) || 0, -1, 1));
        const dy = Math.sign(clamp(Number(msg.dy) || 0, -1, 1));
        player.input = { dx, dy, aim: normAngle(msg.aim), dash: !!msg.dash,
          targetId: Number.isFinite(Number(msg.targetId)) && msg.targetId != null ? Number(msg.targetId) : null };
        player.lastInputAt = Date.now();
        player.lastSeenAt = Date.now();
        break;
      }
      case 'attack': playerAttack(room, player, msg.targetId != null ? Number(msg.targetId) : null); break;
      case 'interact': playerInteract(room, player); break;
      case 'use': playerUse(room, player, String(msg.item || '')); break;
      case 'trade': playerTrade(room, player, String(msg.what || '')); break;
      case 'craft': playerCraft(room, player, String(msg.what || '')); break;
      case 'build': playerBuild(room, player, String(msg.kind || ''), !!msg.vertical); break;
      case 'select': {
        const w = String(msg.weapon || 'bare');
        if (w === 'bare') { player.selectedSlot = -1; player.weapon = 'bare'; player.weaponId = null; }
        else if (player.inv[w] && HOTBAR_WEAPONS.includes(w)) {
          // 手持ちに入っていなければ空き（なければ選択中）スロットへ入れてから装備
          if (!player.hotbar.includes(w)) {
            const empty = player.hotbar.indexOf(null);
            const slot = empty >= 0 ? empty : (player.selectedSlot >= 0 ? player.selectedSlot : 0);
            player.hotbar = player.hotbar.map((k) => (k === w ? null : k));
            player.hotbar[slot] = w;
          }
          player.selectedSlot = player.hotbar.indexOf(w);
          applySelected(player);
        }
        break;
      }
      case 'setSlot': {
        setHotbarSlot(player, Number(msg.slot),
          msg.item === null || msg.item === undefined ? null : String(msg.item));
        broadcast(room);
        break;
      }
      case 'selectSlot': {
        selectHotbarSlot(player, Number(msg.slot));
        broadcast(room);
        break;
      }
      case 'equipArmor': {
        const key = msg.key ? String(msg.key) : null;
        const slot = msg.slot ? String(msg.slot) : null;
        if (key && hasOwn(ARMOR, key)) {
          const def = ARMOR[key];
          const cur = player.equipped[def.slot];
          const inst = bestInstance(player, key);
          // 装備中（最良個体）をもう一度選ぶと外す。それ以外は装備/付け替え
          if (cur && inst && cur.id === inst.id) player.equipped[def.slot] = null;
          else equipArmor(player, key);
        } else if (slot && ARMOR_SLOTS.includes(slot)) {
          player.equipped[slot] = null;
        }
        broadcast(room);
        break;
      }
      case 'useSlot': {
        const slot = Number(msg.slot);
        const item = Number.isInteger(slot) && slot >= 0 && slot < HOTBAR_SIZE
          ? player.hotbar[slot] : null;
        if (item && ['food', 'drink', 'medkit', 'berry'].includes(item)) {
          playerUse(room, player, item); // 消費アイテム使用で武器は外れない
        } else {
          selectHotbarSlot(player, slot);
        }
        broadcast(room);
        break;
      }
      case 'restart': if (room.over || room.victory) resetRoom(room); break;
      case 'test': {
        if (process.env.TEST_HOOKS !== '1') break;
        if (msg.action === 'giveMaterials') { player.inv.wood += 20; player.inv.stone += 20; }
        if (msg.action === 'giveRifle') { if (!player.inv.rifle) addGear(player, 'rifle'); player.inv.ammo += 20; player.weapon = 'rifle'; player.weaponId = bestInstance(player, 'rifle').id; }
        if (msg.action === 'teleport') { player.x = Number(msg.x) || player.x; player.y = Number(msg.y) || player.y; }
        if (msg.action === 'spawnZombie') spawnEnemy(room, 'zombie', Number(msg.x) || player.x + 180, Number(msg.y) || player.y);
        if (msg.action === 'spawnSkeleton') spawnEnemy(room, 'skeleton', Number(msg.x) || player.x + 180, Number(msg.y) || player.y);
        if (msg.action === 'setDayPhase') { room.day = Number(msg.day) || room.day; room.phase = msg.phase === 'night' ? 'night' : 'day'; room.phaseTime = 0; }
        if (msg.action === 'nextMorning') { room.phase = 'night'; room.phaseTime = NIGHT_LEN - 0.01; }
        if (msg.action === 'spawnRegional') { const r = REGIONS[msg.region] || REGIONS.north;
          spawnEnemy(room, 'zombie', Number(msg.x) || r.ox + 2600, Number(msg.y) || r.oy + 1900, { region: r.key, mult: r.mult }); }
        if (msg.action === 'giveWeapon') { const w = String(msg.weapon || 'rifle2'); if (!player.inv[w]) addGear(player, w); player.inv.ammo += 20; player.weapon = w; player.weaponId = bestInstance(player, w).id; }
        if (msg.action === 'giveGear') { addGear(player, String(msg.item || 'knife')); }
        if (msg.action === 'giveArmor') { addGear(player, String(msg.key || 'hat_north1')); }
        if (msg.action === 'setDurability') { const inst = bestInstance(player, String(msg.item || 'knife'));
          if (inst) inst.dur = Number(msg.dur) || 1; }
        if (msg.action === 'setHp') { player.hp = Number(msg.hp) || PLAYER_MAX_HP; player.dead = false; }
        if (msg.action === 'hurtPlayer') { damagePlayer(room, player, Number(msg.dmg) || 10); }
        if (msg.action === 'lootSample') {
          const rnd = mulberry32(12345); const res = {};
          for (const region of ['center', 'north', 'west', 'south']) {
            let armor = 0, supply = 0; const kinds = {}, supplyKinds = {};
            for (let i = 0; i < 4000; i++) {
              const b = { x: 0, y: 0, w: 320, h: 230, region, loot: [] };
              rollBuildingLoot(b, rnd);
              for (const l of b.loot) {
                if (ARMOR[l.kind]) { armor++; kinds[l.kind] = (kinds[l.kind] || 0) + 1; }
                else { supply++; supplyKinds[l.kind] = (supplyKinds[l.kind] || 0) + 1; }
              }
            }
            res[region] = { armor, kinds, supply, supplyKinds };
          }
          pushFx(room, { type: 'msg', to: player.id, text: 'LOOTSAMPLE:' + JSON.stringify(res) });
        }
        if (msg.action === 'dropSample') {
          const rnd = mulberry32(67890); const res = {};
          for (const region of ['north', 'west', 'south']) {
            let rifle = 0, shotgun = 0;
            for (let i = 0; i < 20000; i++) {
              const d = rollRegionalDrops(region, rnd);
              if (d.rifle) rifle++;
              if (d.shotgun) shotgun++;
            }
            res[region] = { rifle, shotgun };
          }
          pushFx(room, { type: 'msg', to: player.id, text: 'DROPSAMPLE:' + JSON.stringify(res) });
        }
        if (msg.action === 'forceDrop') room.forceDrop = true;
        if (msg.action === 'giveBerry') player.inv.berry += Number(msg.n) || 5;
        if (msg.action === 'giveFood') player.inv.food += Number(msg.n) || 5;
        if (msg.action === 'setNeeds') { player.hunger = Number(msg.hunger); player.thirst = Number(msg.thirst); }
        if (msg.action === 'bossShock') { const boss = room.enemies.find((e) => e.kind === 'boss');
          if (boss) { boss.shockCd = 0; boss.shockTele = 0; } }
        if (msg.action === 'bossPos') { const boss = room.enemies.find((e) => e.kind === 'boss');
          if (boss) { boss.x = Number(msg.x) || boss.x; boss.y = Number(msg.y) || boss.y; } }
        if (msg.action === 'clearEnemies') room.enemies = room.enemies.filter((e) => e.kind === 'boss');
        if (msg.action === 'clearStructures') room.structures = [];
        if (msg.action === 'spawnTurret') room.structures.push({ id: uid(), kind: 'turret',
          x: Number(msg.x) || player.x, y: Number(msg.y) || player.y, w: 52, h: 52, hp: 200, maxHp: 200, cd: 0, aim: 0 });
        if (msg.action === 'giveAmmo') player.inv.ammo += Number(msg.n) || 30;
        if (msg.action === 'spawnStructure') { const kind = String(msg.kind || 'wall');
          const vertical = !!msg.vertical;
          room.structures.push({ id: uid(), kind, x: Number(msg.x) || player.x, y: Number(msg.y) || player.y,
            w: kind === 'campfire' || kind === 'turret' ? 52 : (vertical ? 34 : 96),
            h: kind === 'campfire' || kind === 'turret' ? 52 : (vertical ? 96 : 34),
            hp: (BUILD_COST[kind] || {}).hp || 200, maxHp: (BUILD_COST[kind] || {}).hp || 200, cd: 0, aim: 0 }); }
        if (msg.action === 'clearArea') { const cx = Number(msg.x) || player.x, cy = Number(msg.y) || player.y;
          const rr = Number(msg.r) || 500;
          room.world.buildings = room.world.buildings.filter((b) => Math.hypot(b.x - cx, b.y - cy) > rr);
          room.world.cars = room.world.cars.filter((c) => Math.hypot(c.x - cx, c.y - cy) > rr);
          room.world.resources = room.world.resources.filter((r) => Math.hypot(r.x - cx, r.y - cy) > rr);
          room.world.decor = (room.world.decor || []).filter((d) => Math.hypot(d.x - cx, d.y - cy) > rr);
          room.world.staticSolids = null; }
        break;
      }
      case 'ping': send(ws, { t: 'pong' }); break;
    }
  });

  ws.on('close', () => {
    if (room && player && player.ws === ws) {
      player.connected = false;
      player.ws = null;
      player.lastSeenAt = Date.now();
      player.input = { dx: 0, dy: 0, aim: player.aim, dash: false, targetId: null };
      pushEvent(room, `${player.name} が退出した`);
      // 生きてる人が切断して倒れた人だけ残ったら、復活不能で固まらないよう判定する
      checkAllDead(room);
      if (![...room.players.values()].some((q) => q.connected)) room.emptySince = Date.now();
      broadcast(room);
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
    if (room.emptySince && now - room.emptySince > 10 * 60 * 1000) { rooms.delete(room.code); continue; }
    // 切断したまま10分過ぎたプレイヤーレコードは掃除する
    for (const [pid, q] of room.players) {
      if (!q.connected && now - (q.lastSeenAt || 0) > 10 * 60 * 1000) room.players.delete(pid);
    }
    // 誰も接続していない部屋は時間を止める（戻ったら拠点が壊れていた、を防ぐ）
    if (![...room.players.values()].some((q) => q.connected)) continue;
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
