'use strict';
/* カースサバイバル Web版 クライアント（素のCanvas） */
const $ = (id) => document.getElementById(id);
const wrap = $('rotateWrap'), canvas = $('canvas'), ctx = canvas.getContext('2d');
const minimap = $('minimap'), mm = minimap.getContext('2d');

let ws = null, myId = null, roomCode = '', world = null, state = null;
let prevEntities = new Map(), currEntities = new Map(), stateTime = 0, prevStateTime = 0;
let fxList = [], floaters = [];
let keys = {}, mouse = { x: 0, y: 0, down: false, seen: false, type: '' };
let dpad = { active: false, dx: 0, dy: 0, id: null };
let touchAim = { angle: 0, x: 0, y: 0, at: 0 };
let lastMinimapAt = 0, minimapStatic = null, minimapStaticWorld = null;
let hudSig = '', cachedSets = null, cachedSetsAt = 0;
let attackHeld = false, lastAttackSent = 0, lastInputSent = 0;
let buildKind = null, buildVertical = false;
let rotated = localStorage.getItem('cs_rotated') === '1';
let hurtFlash = 0, bannerTimer = null;

const HOTBAR_SIZE = 5;
const ITEM_LABELS = {
  knife: 'ナイフ（攻撃力10）', axe: '斧（攻撃力18）', rifle: 'ライフル（攻撃力30）',
  rifle2: 'ライフル×2（攻撃力60）', rifle3: 'ライフル×3（攻撃力90）',
  rifle4: 'ライフル×4（攻撃力120）', shotgun: 'ショットガン（攻撃力60・散弾）',
  food: '食料（タップ/Fで食べる）', drink: '飲み物（タップ/Fで飲む）',
  medkit: '回復キット（タップ/Fで使う）', berry: 'ベリー（タップ/Fで食べる）',
};
const HOTBAR_WEAPONS = ['knife', 'axe', 'rifle', 'rifle2', 'rifle3', 'rifle4', 'shotgun'];
function hotbarOf(p) {
  const hb = Array.isArray(p.hotbar) ? p.hotbar.slice(0, HOTBAR_SIZE) : ['knife'];
  while (hb.length < HOTBAR_SIZE) hb.push(null);
  return hb;
}
const BUILD_DEFS = [
  { kind: 'wall', name: '木の壁', cost: { wood: 4 } },
  { kind: 'stonewall', name: '石の壁', cost: { stone: 3 } },
  { kind: 'gate', name: '木の門', cost: { wood: 5 } },
  { kind: 'spike', name: '棘', cost: { wood: 3, stone: 1 } },
  { kind: 'turret', name: 'タレット', cost: { wood: 6, stone: 6 } },
  { kind: 'campfire', name: '焚き火', cost: { wood: 3, stone: 2 } },
];

// ---------- 回転 ----------
function applyRotate() {
  wrap.classList.toggle('rotated', rotated);
  localStorage.setItem('cs_rotated', rotated ? '1' : '0');
  $('rotateBtnLobby').textContent = rotated ? '⟳ 縦に戻す' : '⟳ 横画面にする';
  $('rotateBtnGame').textContent = rotated ? '⟳ 縦に戻す' : '⟳ 横画面';
  $('rotateHint').classList.toggle('hidden', !rotated);
  setTimeout(resize, 60);
}
$('rotateBtnLobby').onclick = () => { rotated = !rotated; applyRotate(); };
$('rotateBtnGame').onclick = () => { rotated = !rotated; applyRotate(); };

function resize() {
  const w = wrap.clientWidth, h = wrap.clientHeight;
  // 軽量化: 内部解像度をCSSサイズの半分にして拡大表示する。
  // 描画ピクセル数が1/4になり、ドット絵らしく粗めの見た目になる。
  const scale = 0.5;
  canvas.width = Math.max(2, Math.round(w * scale));
  canvas.height = Math.max(2, Math.round(h * scale));
  canvas.dataset.cssW = w; canvas.dataset.cssH = h; canvas.dataset.dpr = scale;
}
window.addEventListener('resize', resize);

// ---------- 接続 ----------
function connect(onOpen) {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}`);
  ws.onopen = onOpen;
  ws.onmessage = (ev) => {
    let msg; try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.t === 'error') { $('lobbyError').textContent = msg.text; return; }
    if (msg.t === 'world') {
      const firstWorld = !world;
      world = msg.world; myId = msg.you; roomCode = msg.code;
      $('lobby').classList.add('hidden');
      $('game').classList.remove('hidden');
      $('roomInfo').textContent = `部屋コード: ${roomCode}`;
      resize();
      if (firstWorld) toast(`部屋コード ${roomCode} を友達に教えてね`);
      return;
    }
    if (msg.t === 'state') {
      prevEntities = currEntities; prevStateTime = stateTime;
      currEntities = new Map();
      for (const p of msg.players) currEntities.set('p' + p.id, p);
      for (const e of msg.enemies) currEntities.set('e' + e.id, e);
      state = msg; stateTime = performance.now();
      handleEvents(msg);
      updateHud();
    }
  };
  ws.onclose = () => {
    if (world) toast('接続が切れたよ。ページを再読み込みしてね');
  };
}
function send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }

function myClientId() {
  let id = localStorage.getItem('cs_client_id');
  if (!id) {
    id = 'c' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem('cs_client_id', id);
  }
  return id;
}
function myName() {
  const n = $('nameInput').value.trim() || 'プレイヤー';
  localStorage.setItem('cs_name', n);
  return n;
}
$('nameInput').value = localStorage.getItem('cs_name') || '';
$('createBtn').onclick = () => { $('lobbyError').textContent = '接続中…'; connect(() => send({ t: 'create', name: myName(), clientId: myClientId() })); };
$('soloBtn').onclick = () => { $('lobbyError').textContent = '接続中…'; connect(() => send({ t: 'create', name: myName(), clientId: myClientId() })); };
$('joinBtn').onclick = () => {
  const code = $('codeInput').value.trim().toUpperCase();
  if (!code) { $('lobbyError').textContent = '部屋コードを入れてね'; return; }
  $('lobbyError').textContent = '接続中…';
  connect(() => send({ t: 'join', code, name: myName(), clientId: myClientId() }));
};
$('restartBtn').onclick = () => send({ t: 'restart' });

function handleEvents(msg) {
  for (const text of msg.events || []) {
    const div = document.createElement('div');
    div.textContent = text;
    const log = $('eventLog');
    log.appendChild(div);
    while (log.children.length > 4) log.removeChild(log.firstChild);
    setTimeout(() => { if (div.parentNode) div.remove(); }, 9000);
    if (text.includes('⚠') || text.includes('🏆')) showBanner(text);
  }
  for (const fx of msg.fx || []) {
    fx.born = performance.now();
    if (fx.type === 'msg' && fx.to === myId) toast(fx.text);
    else if (fx.type === 'openMerchant' && fx.to === myId) openPanel('merchantPanel');
    else if (fx.type === 'hurt' && fx.to === myId) hurtFlash = 1;
    else if (fx.type === 'hit') floaters.push({ x: fx.x, y: fx.y, text: fx.dmg, born: performance.now() });
    else fxList.push(fx);
  }
}
let toastTimer = null;
function toast(text) {
  const el = $('toast');
  el.textContent = text; el.style.opacity = '1';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.opacity = '0'; }, 2600);
}
function showBanner(text) {
  const el = $('banner');
  el.textContent = text; el.classList.remove('hidden');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => el.classList.add('hidden'), 4500);
}

// ---------- HUD ----------
function me() { return state ? state.players.find((p) => p.id === myId) : null; }
function updateHud() {
  if (!state) return;
  const p = me();
  const phaseJp = state.phase === 'day' ? '☀昼' : '🌙夜';
  const mm2 = Math.floor(state.timeLeft / 60), ss = String(state.timeLeft % 60).padStart(2, '0');
  const sig = [state.day, phaseJp, mm2, ss, state.baseHp,
    p && p.hp, p && p.hunger, p && p.thirst].join('|');
  if (sig !== hudSig) {
    hudSig = sig;
    $('dayInfo').textContent = `${state.day}日目 ${phaseJp} ${mm2}:${ss}`;
    $('baseBar').style.width = `${Math.max(0, state.baseHp / state.baseMaxHp * 100)}%`;
    $('baseNum').textContent = `${state.baseHp}/${state.baseMaxHp}`;
    if (p) {
      $('hpBar').style.width = `${Math.max(0, p.hp)}%`;
      $('hpNum').textContent = `${p.hp}/100`;
      $('hungerBar').style.width = `${p.hunger}%`;
      $('thirstBar').style.width = `${p.thirst}%`;
    }
  }
  if (p) {
    renderHotbar(p);
    if (!$('bagPanel').classList.contains('hidden')) renderBag(p);
    if (!$('merchantPanel').classList.contains('hidden')) renderMerchant(p);
  }
  const over = $('gameOver');
  if (state.over) {
    over.classList.remove('hidden');
    $('gameOverTitle').textContent = 'ゲームオーバー';
    $('gameOverText').textContent = `${state.day}日目まで生き延びた。部屋のみんなで再挑戦しよう。`;
  } else over.classList.add('hidden');
}
function slotCount(p, key) {
  if (!key) return '';
  if (key === 'knife' || key === 'axe') return '';
  if (key.startsWith('rifle') || key === 'shotgun') return p.inv.ammo;
  return p.inv[key] || 0;
}
function renderHotbar(p) {
  const bar = $('hotbar');
  const hb = hotbarOf(p);
  const sig = JSON.stringify([hb, p.selectedSlot, p.weapon, p.gear, p.weaponId,
    hb.map((k) => (k ? slotCount(p, k) : ''))]);
  if (bar.dataset.sig !== sig) {
    bar.dataset.sig = sig;
    bar.innerHTML = hb.map((key, i) => {
      const def = key ? BAG_ITEMS.find((b) => b.key === key) : null;
      const count = key ? slotCount(p, key) : '';
      const empty = !key || (typeof p.inv[key] === 'number' && p.inv[key] <= 0);
      const dur = key ? durBarHtml(p, key) : '';
      return `<button class="slot${p.selectedSlot === i ? ' selected' : ''}${empty ? ' empty' : ''}${dur ? ' hasDur' : ''}"
        data-hotbar="${i}" aria-label="手持ち${i + 1}${def ? ' ' + def.name : ' 空'}">
        ${def ? bagIconHtml(def.icon, 'hotIcon') : ''}
        <span class="slotNum">${i + 1}</span>
        ${def ? `<span class="sname">${def.name}</span>` : ''}
        ${count !== '' ? `<span class="count">${count}</span>` : ''}
        ${dur}
      </button>`;
    }).join('');
    bar.querySelectorAll('[data-hotbar]').forEach((b) => {
      b.onclick = () => useSlot(Number(b.dataset.hotbar));
    });
  }
  const selKey = p.selectedSlot >= 0 ? hb[p.selectedSlot] : null;
  const selDur = selKey ? durText(p, selKey) : '';
  $('selectedName').textContent = buildKind
    ? `建築: ${BUILD_DEFS.find((b) => b.kind === buildKind).name}（${buildVertical ? '縦' : '横'}）攻撃ボタンで設置`
    : (selKey ? ITEM_LABELS[selKey] + (selDur ? ` ${selDur}` : '') : '素手（攻撃力5）');
}
function useSlot(i) {
  const p = me(); if (!p) return;
  const key = hotbarOf(p)[i];
  if (!key) { send({ t: 'selectSlot', slot: i }); return; }
  if (HOTBAR_WEAPONS.includes(key)) {
    // 装備中の武器をもう一度タップで素手に戻る
    send({ t: 'selectSlot', slot: p.selectedSlot === i && p.weapon === key ? -1 : i });
  } else {
    send({ t: 'useSlot', slot: i }); // 消費アイテムはタップで使う
  }
}
function selectSlotKey(i) { send({ t: 'selectSlot', slot: i }); }

// ---------- パネル ----------
function openPanel(id) {
  $('bagPanel').classList.add('hidden');
  $('merchantPanel').classList.add('hidden');
  if (id) $(id).classList.remove('hidden');
  const p = me();
  if (p && id === 'bagPanel') renderBag(p);
  if (p && id === 'merchantPanel') renderMerchant(p);
}
document.querySelectorAll('.closePanel').forEach((b) => { b.onclick = () => openPanel(null); });
// ---------- 鞄（マイクラのチェスト風グリッド） ----------
// 差し替えを app.js だけで済ませるため、CSSとDOMはここから注入する
let bagSelected = 'knife';
let bagSignature = '';
const BAG_ITEMS = [
  { key: 'knife', name: 'ナイフ', icon: 'px:knife', desc: '攻撃力10の近接武器。最初から持っている。', how: '初期装備' },
  { key: 'axe', name: '斧', icon: 'px:axe', desc: '攻撃力18の近接武器。木を切るのにも使える。', how: '建物・廃車で拾う／商人と食料7個で交換' },
  { key: 'rifle', name: 'ライフル', icon: 'px:rifle', desc: '攻撃力30。通常ゾンビを2発で倒せる。弾薬を消費する。', how: '建物で低確率／商人と食料10個で交換' },
  { key: 'rifle2', name: 'ライフル×2', icon: 'px:rifle2', badge: '×2', desc: '攻撃力60の強化ライフル。弾薬を消費する。', how: '北の雪国のゾンビがドロップ' },
  { key: 'rifle3', name: 'ライフル×3', icon: 'px:rifle3', badge: '×3', desc: '攻撃力90の強化ライフル。弾薬を消費する。', how: '西の森林のゾンビがドロップ' },
  { key: 'rifle4', name: 'ライフル×4', icon: 'px:rifle4', badge: '×4', desc: '攻撃力120の強化ライフル。弾薬を消費する。', how: '南の砂漠のゾンビがドロップ' },
  { key: 'shotgun', name: 'ショットガン', icon: 'px:shotgun', desc: '攻撃力60の散弾銃。近距離で強いが射程は短い。弾薬を消費する。', how: '南の砂漠のゾンビが低確率でドロップ' },
  { key: 'ammo', name: '弾薬', icon: 'px:ammo', desc: 'ライフルとショットガンの弾。撃つたびに1発消費する。', how: '建物・廃車で拾う' },
  { key: 'food', name: '食料', icon: 'px:food', desc: '食べると空腹が45回復する。商人との交換にも使う。', how: '建物・廃車／ゾンビのドロップ／ベリー5個でクラフト' },
  { key: 'drink', name: '飲み物', icon: 'px:drink', desc: '飲むと渇きが50回復する。', how: '建物・廃車で拾う' },
  { key: 'medkit', name: '回復キット', icon: 'px:medkit', desc: '使うとHPが50回復する。', how: '建物・廃車／商人と食料3個で交換' },
  { key: 'berry', name: 'ベリー', icon: 'sprite:berry', desc: '食べると空腹15・渇き8回復。5個で食料1個にクラフトできる。', how: 'ベリーの茂みから採る' },
  { key: 'wood', name: '木材', icon: 'sprite:stump', desc: '建築の素材。木の壁・門・棘・タレット・焚き火に使う。', how: '木を切る' },
  { key: 'stone', name: '石材', icon: 'sprite:rock', desc: '建築の素材。石の壁・棘・タレット・焚き火に使う。', how: '岩を砕く' },
];
const BAG_WEAPONS = ['knife', 'axe', 'rifle', 'rifle2', 'rifle3', 'rifle4', 'shotgun'];
const BAG_USABLE = { food: '食べる', drink: '飲む', medkit: '使う', berry: '食べる' };
// 防具（帽子・服・靴 各9種類）。カタログはサーバーから受け取る（単一の正）。
const ARMOR_SLOT_LABELS = { hat: '帽子', clothes: '服', shoes: '靴' };
const ARMOR_REGION_LABELS = { north: '北の雪国', west: '西の森林', south: '南の砂漠' };
function armorCatalog() { return (state && state.armorCatalog) || []; }
function armorDef(key) { return armorCatalog().find((a) => a.key === key) || null; }
function bagItems(p) {
  const items = BAG_ITEMS.slice();
  for (const def of armorCatalog()) {
    const n = p.inv[def.key] || 0;
    const eq = p.equippedArmor && p.equippedArmor[def.slot];
    if (n > 0 || (eq && eq.key === def.key)) {
      items.push({ key: def.key, name: def.name, icon: 'armor:' + def.key, armor: def,
        desc: `${ARMOR_SLOT_LABELS[def.slot]}の防具。防御力${def.def}。装備するとダメージを合計防御力の分だけ軽減する。被弾で耐久力が減り、0で壊れる。`,
        how: `${ARMOR_REGION_LABELS[def.region]}の建物内で低確率（約5%）` });
    }
  }
  return items;
}
function gearList(p, key) { return (p.gear && p.gear[key]) || []; }
function bestGear(p, key) {
  return gearList(p, key).reduce((best, inst) => (!best || inst.dur > best.dur ? inst : best), null);
}
function durBarHtml(p, key) {
  const inst = (p.weapon === key && gearList(p, key).find((i) => i.id === p.weaponId)) || bestGear(p, key);
  if (!inst) return '';
  const pct = Math.max(0, Math.min(100, inst.dur / inst.maxDur * 100));
  const col = pct > 50 ? '#66bb6a' : pct > 25 ? '#e6c34a' : '#e53935';
  return `<span class="durBarWrap"><span class="durBar" style="width:${pct}%;background:${col}"></span></span>`;
}
function durText(p, key) {
  const list = gearList(p, key);
  if (!list.length) return '';
  const parts = list.map((i) => `${i.dur}/${i.maxDur}`).join('、');
  return list.length > 1 ? `耐久力: ${parts}（${list.length}個所持）` : `耐久力: ${parts}`;
}
const BUILD_ICONS = { wall: 'sprite:wall', stonewall: 'px:stonewall', gate: 'sprite:gate',
  spike: 'sprite:spike', turret: 'sprite:turret', campfire: 'sprite:campfire' };

// ドット絵アイコン（14x14のピクセルマップから生成）
const PX_PALETTE = { k: '#2b2b2b', s: '#c8ccd2', S: '#8f959e', w: '#ffffff', b: '#7a4a21',
  B: '#a06a35', g: '#5d8a3c', r: '#c0392b', R: '#e5735f', y: '#e6c34a', o: '#d98a3d',
  t: '#3d7ea6', T: '#7fc4e8', p: '#e8b4b8', G: '#9a9a9a', d: '#5a5a5a' };
const PX_MAPS = {
  knife: ['..............','..........ss..','.........sSs..','........sSs...','.......sSs....','......sSs.....','.....sSs......','....ksk.......','...kbk........','..kbk.........','.kbk..........','kkk...........','..............','..............'],
  axe: ['.....ssss.....','....sSSSSs....','...sSS..SSb...','...sS....b....','....ss...b....','........b.....','.......b......','......b.......','.....b........','....b.........','...b..........','..b...........','..............','..............'],
  rifle: ['..............','..............','.........kkk..','....kkkkkkkkkk','..kddddddddddk','...kk.bb.k....','......bb......','.....bb.......','..............','..............','..............','..............','..............','..............'],
  shotgun: ['..............','..............','.........kkk..','..kkkkkkkkkkkk','..kddddddddddk','...kk.ooo.k...','......bb......','.....bb.......','..............','..............','..............','..............','..............','..............'],
  ammo: ['..............','...y...y...y..','...y...y...y..','..kyk.kyk.kyk.','..kRk.kRk.kRk.','..kRk.kRk.kRk.','..kkk.kkk.kkk.','..kGk.kGk.kGk.','..kGk.kGk.kGk.','..kkk.kkk.kkk.','..............','..............','..............','..............'],
  food: ['..............','....rrrr......','..rrRRRRrr....','..rRRRRRRr....','..rrRRRRrr....','...rrrr.......','....pp........','.....pp...ww..','......pp.wwww.','.......pwwww..','........ww....','..............','..............','..............'],
  drink: ['.....kkk......','.....kTk......','....kkkkk.....','....kTTTk.....','....kTtTk.....','....kTTTk.....','....kwwwk.....','....kTTTk.....','....kTtTk.....','....kTTTk.....','....kkkkk.....','..............','..............','..............'],
  medkit: ['..............','....kkkkkk....','...kwwwwwwk...','..kwwwwwwwwk..','..kwwwrrwwwk..','..kwwwrrwwwk..','..kwwrrrrwwk..','..kwwrrrrwwk..','..kwwwrrwwwk..','..kwwwrrwwwk..','..kkkkkkkkkk..','..............','..............','..............'],
  stonewall: ['..............','.kkkkkkkkkkkk.','kGGGkGGGGkGGGk','kGGGkGGGGkGGGk','.kkkkkkkkkkkk.','kGGkGGGGkGGGGk','kGGkGGGGkGGGGk','.kkkkkkkkkkkk.','kGGGkGGGGkGGGk','kGGGkGGGGkGGGk','.kkkkkkkkkkkk.','..............','..............','..............'],
};
const pxIconCache = {};
function pxIconUrl(name) {
  if (pxIconCache[name]) return pxIconCache[name];
  const base = name.startsWith('rifle') && name !== 'rifle' ? 'rifle' : name;
  const map = PX_MAPS[base];
  const cv = document.createElement('canvas');
  cv.width = 14; cv.height = 14;
  const c = cv.getContext('2d');
  const tint = { rifle2: '#7fc4e8', rifle3: '#8bc34a', rifle4: '#e6c34a' }[name];
  map.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === '.') return;
      c.fillStyle = (tint && (ch === 'd' || ch === 'b')) ? tint : (PX_PALETTE[ch] || '#f0f');
      c.fillRect(x, y, 1, 1);
    });
  });
  return (pxIconCache[name] = cv.toDataURL());
}
const armorIconCache = {};
function armorIconUrl(def) {
  if (armorIconCache[def.key]) return armorIconCache[def.key];
  const cv = document.createElement('canvas');
  cv.width = 14; cv.height = 14;
  const c = cv.getContext('2d');
  const R = (x, y, w, h, col) => { c.fillStyle = col; c.fillRect(x, y, w, h); };
  if (def.slot === 'hat') {
    R(4, 2, 6, 2, def.color); R(3, 4, 8, 4, def.color);
    R(3, 7, 8, 1, def.trim); R(1, 8, 12, 2, def.trim);
    R(6, 3, 2, 3, 'rgba(255,255,255,.35)');
  } else if (def.slot === 'clothes') {
    R(1, 3, 3, 5, def.color); R(10, 3, 3, 5, def.color);
    R(4, 2, 6, 10, def.color); R(5, 2, 4, 2, def.trim);
    R(4, 9, 6, 1, def.trim); R(6, 4, 1, 5, 'rgba(0,0,0,.25)');
  } else { // shoes
    R(2, 3, 3, 7, def.color); R(2, 10, 5, 2, def.color); R(2, 12, 5, 1, def.trim);
    R(8, 3, 3, 7, def.color); R(8, 10, 5, 2, def.color); R(8, 12, 5, 1, def.trim);
    R(2, 3, 3, 1, def.trim); R(8, 3, 3, 1, def.trim);
  }
  return (armorIconCache[def.key] = cv.toDataURL());
}
function bagIconHtml(iconSpec, cls) {
  const [kind, name] = iconSpec.split(':');
  if (kind === 'armor') {
    const def = armorDef(name);
    if (def) return `<img class="${cls}" src="${armorIconUrl(def)}" alt="">`;
    return `<div class="${cls} bagIconFallback">?</div>`;
  }
  const src = kind === 'sprite' ? (typeof SPRITE_DATA !== 'undefined' && SPRITE_DATA[name]) : pxIconUrl(name);
  if (src) return `<img class="${cls}" src="${src}" alt="">`;
  return `<div class="${cls} bagIconFallback">?</div>`;
}

function initBagUI() {
  const help = document.querySelector && document.querySelector('.controlsHelp');
  if (help) help.innerHTML = help.innerHTML.replace('1〜7 切替', '1〜5 手持ち切替');
  if (!document.getElementById('bagChestStyle')) {
    const style = document.createElement('style');
    style.id = 'bagChestStyle';
    style.textContent = `
      #bagPanel.bagChest { width: min(660px, 97%); max-height: 96%; overflow-y: auto; padding: 12px;
        background: #c6c6c6; color: #2b2b2b; border: 3px solid #000; border-radius: 6px;
        box-shadow: inset 0 0 0 2px #fff, inset 0 0 0 4px #8b8b8b, 0 8px 30px rgba(0,0,0,.6);
        container-type: inline-size; }
      .bagHead { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
      .bagHead h3 { margin: 0; font-size: 18px; color: #3f3f3f; }
      .bagClose { width: 40px; height: 40px; font-size: 20px; font-weight: bold; cursor: pointer;
        background: #a8a8a8; color: #2b2b2b; border: 2px solid #000; border-radius: 4px;
        box-shadow: inset 2px 2px 0 #e8e8e8, inset -2px -2px 0 #6f6f6f; }
      .bagMain { display: flex; gap: 10px; align-items: stretch; }
      .bagGrid { flex: 1; display: grid; grid-template-columns: repeat(7, 1fr); gap: 3px; }
      .bagSlot { position: relative; aspect-ratio: 1; padding: 0; cursor: pointer;
        background: #8b8b8b; border: 2px solid; border-color: #373737 #fff #fff #373737; }
      .bagSlot.emptySlot { cursor: default; }
      .bagSlot.selected { outline: 3px solid #fff; outline-offset: -3px; background: #a5a5a5; }
      .bagSlot.equipped { background: #b8a86a; }
      .bagSlot .bagIcon { position: absolute; left: 50%; top: 44%; transform: translate(-50%,-50%);
        width: 80%; height: 80%; object-fit: contain; image-rendering: pixelated; pointer-events: none; }
      .bagSlot.unowned .bagIcon { filter: grayscale(1); opacity: .25; }
      .bagSlot .bagLabel { position: absolute; left: 2px; bottom: 1px; max-width: 72%;
        font-size: 9px; line-height: 1.1; color: #fff; text-shadow: 1px 1px 0 #222;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
      .bagSlot.unowned .bagLabel { color: #d8d8d8; }
      .bagSlot .bagCount { position: absolute; right: 3px; bottom: 0; font-size: 15px; font-weight: bold;
        color: #fff; text-shadow: 2px 2px 0 #3f3f3f; pointer-events: none; }
      .bagSlot .bagBadge { position: absolute; right: 2px; top: 1px; font-size: 10px; font-weight: bold;
        color: #ffe082; text-shadow: 1px 1px 0 #222; pointer-events: none; }
      .bagSlot .bagEquip { position: absolute; left: 2px; top: 1px; font-size: 9px; font-weight: bold;
        color: #fff59d; text-shadow: 1px 1px 0 #222; pointer-events: none; }
      .bagDetail { width: 196px; flex: none; display: flex; flex-direction: column; gap: 6px;
        background: #b5b5b5; border: 2px solid; border-color: #373737 #fff #fff #373737; padding: 10px; }
      .bagDetailTop { display: flex; gap: 8px; align-items: center; }
      .bagDetailIcon { width: 44px; height: 44px; object-fit: contain; image-rendering: pixelated;
        background: #8b8b8b; border: 2px solid; border-color: #373737 #fff #fff #373737; padding: 3px; }
      .bagDetailName { font-size: 16px; font-weight: bold; color: #2b2b2b; }
      .bagDetailCount { font-size: 12px; color: #555; }
      .bagDetailDesc { font-size: 13px; line-height: 1.55; color: #333; flex: 1; }
      .bagDetailHow { font-size: 11px; line-height: 1.5; color: #666; }
      .bagActionBtn, .bagCraftBtn { min-height: 46px; font-size: 15px; font-weight: bold; cursor: pointer;
        color: #fff; background: #5d8a3c; border: 2px solid #000; border-radius: 4px;
        box-shadow: inset 2px 2px 0 rgba(255,255,255,.45), inset -2px -2px 0 rgba(0,0,0,.35); }
      .bagActionBtn:disabled, .bagCraftBtn:disabled { background: #8a8a8a; color: #d8d8d8; cursor: default; }
      .bagCraftBtn { background: #7a5a2e; font-size: 14px; }
      .bagBuildHead { display: flex; justify-content: space-between; align-items: center; margin: 10px 0 6px; }
      .bagBuildHead h3 { margin: 0; font-size: 15px; color: #3f3f3f; }
      .bagRotateBtn { min-height: 36px; padding: 4px 14px; font-size: 14px; font-weight: bold; cursor: pointer;
        background: #a8a8a8; color: #2b2b2b; border: 2px solid #000; border-radius: 4px;
        box-shadow: inset 2px 2px 0 #e8e8e8, inset -2px -2px 0 #6f6f6f; }
      .bagBuildGrid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 3px; }
      .bagBuildSlot { position: relative; aspect-ratio: 1.15; padding: 0; cursor: pointer;
        background: #8b8b8b; border: 2px solid; border-color: #373737 #fff #fff #373737; }
      .bagBuildSlot:disabled { cursor: default; }
      .bagBuildSlot:disabled .bagIcon { filter: grayscale(1); opacity: .3; }
      .bagBuildSlot .bagIcon { position: absolute; left: 50%; top: 42%; transform: translate(-50%,-50%);
        width: 76%; height: 76%; object-fit: contain; image-rendering: pixelated; pointer-events: none; }
      .bagBuildSlot .bagLabel { position: absolute; left: 2px; bottom: 1px; font-size: 9px; color: #fff;
        text-shadow: 1px 1px 0 #222; pointer-events: none; white-space: nowrap; }
      .bagBuildSlot .bagCost { position: absolute; right: 2px; bottom: 1px; font-size: 10px; font-weight: bold;
        color: #ffe082; text-shadow: 1px 1px 0 #222; pointer-events: none; }
      #hotbar .slot .hotIcon { position: absolute; left: 50%; top: 42%; transform: translate(-50%,-50%);
        width: 78%; height: 78%; object-fit: contain; image-rendering: pixelated; pointer-events: none; }
      #hotbar .slot .slotNum { position: absolute; left: 4px; top: 2px; font-size: 10px;
        color: #cfd8c3; text-shadow: 1px 1px 0 #222; pointer-events: none; }
      #hotbar .slot .sname { position: absolute; left: 0; right: 0; bottom: 1px; pointer-events: none;
        text-shadow: 1px 1px 0 #222; white-space: nowrap; overflow: hidden; }
      #hotbar .slot .count { top: auto; bottom: 12px; right: 4px; text-shadow: 2px 2px 0 #222; }
      .bagHotbarHead { display: flex; justify-content: space-between; align-items: baseline; margin: 10px 0 6px; }
      .bagHotbarHead h3 { margin: 0; font-size: 15px; color: #3f3f3f; }
      .bagHotbarHint { font-size: 11px; color: #666; }
      .bagHotbarRow { display: grid; grid-template-columns: repeat(5, 1fr); gap: 3px; max-width: 430px; }
      .bagHotSlotWrap { position: relative; }
      .bagHotSlot { width: 100%; }
      .bagHotSlot.target { outline: 3px dashed #5d8a3c; outline-offset: -3px; }
      .bagHotClear { position: absolute; right: 1px; top: 1px; width: 22px; height: 22px; z-index: 2;
        font-size: 13px; font-weight: bold; line-height: 1; cursor: pointer;
        background: rgba(0,0,0,.55); color: #fff; border: none; border-radius: 50%; }
      .durBarWrap { position: absolute; left: 3px; right: 3px; bottom: 2px; height: 4px;
        background: rgba(0,0,0,.55); border-radius: 2px; overflow: hidden; pointer-events: none; }
      .durBar { display: block; height: 100%; }
      .bagSlot.hasDur .bagLabel { bottom: 8px; }
      .bagSlot.hasDur .bagCount { bottom: 6px; }
      #hotbar .slot.hasDur .sname { bottom: 7px; }
      #hotbar .slot.hasDur .count { bottom: 18px; }
      .bagEquipHead { display: flex; justify-content: space-between; align-items: baseline; margin: 10px 0 6px; }
      .bagEquipHead h3 { margin: 0; font-size: 15px; color: #3f3f3f; }
      .bagTotalDef { font-size: 13px; font-weight: bold; color: #3f3f3f; }
      .bagEquipRow { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px; max-width: 430px; }
      .bagEquipSlotWrap { position: relative; }
      .bagEquipSlot { width: 100%; }
      .bagEquipSlot .bagSlotName { position: absolute; left: 0; right: 0; top: 40%; text-align: center;
        font-size: 13px; font-weight: bold; color: #d8d8d8; text-shadow: 1px 1px 0 #222; pointer-events: none; }
      @container (max-width: 540px) {
        .bagMain { flex-direction: column; }
        .bagDetail { width: auto; }
        .bagDetailDesc { flex: none; }
      }
    `;
    document.head.appendChild(style);
  }
  const panel = $('bagPanel');
  panel.classList.add('bagChest');
  panel.innerHTML = `
    <div class="bagHead"><h3>🎒 鞄</h3><button id="bagCloseBtn" class="bagClose" aria-label="閉じる">✕</button></div>
    <div class="bagMain">
      <div id="bagGrid" class="bagGrid"></div>
      <div id="bagDetail" class="bagDetail"></div>
    </div>
    <div class="bagEquipHead"><h3>🛡 装備</h3><span id="bagTotalDef" class="bagTotalDef"></span></div>
    <div id="bagEquip" class="bagEquipRow"></div>
    <div class="bagHotbarHead"><h3>✋ 手持ちスロット</h3>
      <span class="bagHotbarHint">アイテムを選んでスロットをタップでセット</span></div>
    <div id="bagHotbar" class="bagHotbarRow"></div>
    <div class="bagBuildHead"><h3>🔨 建築（素材を消費）</h3>
      <button id="buildRotateBtn" class="bagRotateBtn">⟳ 縦横切替</button></div>
    <div id="buildList" class="bagBuildGrid"></div>`;
  $('bagCloseBtn').onclick = () => openPanel(null);
}
initBagUI();

function bagItemState(p, item) {
  const v = p.inv[item.key];
  const owned = typeof v === 'boolean' ? v : v > 0;
  let count = '';
  if (owned && typeof v === 'number') count = v;
  if (owned && (item.key.startsWith('rifle') || item.key === 'shotgun')) count = p.inv.ammo;
  return { owned, count };
}
function SETTABLE_HINT(item, p) {
  if (item.armor) {
    const eq = p.equippedArmor && p.equippedArmor[item.armor.slot];
    return `<div class="bagDetailHow">${eq && eq.key === item.key
      ? '装備中。下の装備欄の✕、または「外す」で外せる'
      : '「装備する」で装備欄に入る（手持ちにはセットできない）'}</div>`;
  }
  if (![...BAG_WEAPONS, ...Object.keys(BAG_USABLE)].includes(item.key)) {
    return '<div class="bagDetailHow">素材は手持ちにセットできない（建築で使う）</div>';
  }
  const idx = hotbarOf(p).indexOf(item.key);
  return `<div class="bagDetailHow">${idx >= 0
    ? `手持ち${idx + 1}番にセット中。下のスロットをタップで移動、✕で解除`
    : '下の手持ちスロットをタップするとセットできる'}</div>`;
}
function renderBag(p) {
  const sig = JSON.stringify([p.inv, p.weapon, p.hotbar, p.selectedSlot, bagSelected, buildVertical,
    p.gear, p.equippedArmor, p.totalDef, armorCatalog().length]);
  if (sig === bagSignature && $('bagGrid').children.length) return;
  bagSignature = sig;

  // スロットグリッド（7列、余りは空きスロット。防具は所持しているものだけ表示）
  const items = bagItems(p);
  const cells = items.map((item) => {
    const { owned, count } = bagItemState(p, item);
    const armorEquipped = item.armor && p.equippedArmor &&
      p.equippedArmor[item.armor.slot] && p.equippedArmor[item.armor.slot].key === item.key;
    const dur = owned ? durBarHtml(p, item.key) : '';
    const cls = ['bagSlot', owned ? '' : 'unowned',
      bagSelected === item.key ? 'selected' : '',
      (p.weapon === item.key || armorEquipped) ? 'equipped' : '',
      dur ? 'hasDur' : ''].join(' ');
    return `<button class="${cls}" data-bag-item="${item.key}" aria-label="${item.name}">
      ${bagIconHtml(item.icon, 'bagIcon')}
      ${item.badge ? `<span class="bagBadge">${item.badge}</span>` : ''}
      ${item.armor ? `<span class="bagBadge">防${item.armor.def}</span>` : ''}
      ${(p.weapon === item.key || armorEquipped) ? '<span class="bagEquip">装備中</span>'
        : hotbarOf(p).includes(item.key) ? `<span class="bagEquip">手持ち${hotbarOf(p).indexOf(item.key) + 1}</span>` : ''}
      <span class="bagLabel">${item.name}</span>
      ${count !== '' ? `<span class="bagCount">${count}</span>` : ''}
      ${dur}
    </button>`;
  });
  while (cells.length < 21 || cells.length % 7 !== 0) cells.push('<div class="bagSlot emptySlot"></div>');
  $('bagGrid').innerHTML = cells.join('');
  $('bagGrid').querySelectorAll('[data-bag-item]').forEach((b) => {
    b.onclick = () => { bagSelected = b.dataset.bagItem; const me2 = me(); if (me2) renderBag(me2); };
  });

  // 詳細パネル
  const item = items.find((i) => i.key === bagSelected) || items[0];
  const { owned, count } = bagItemState(p, item);
  const isWeapon = BAG_WEAPONS.includes(item.key);
  const usable = BAG_USABLE[item.key];
  const armorEq = item.armor && p.equippedArmor ? p.equippedArmor[item.armor.slot] : null;
  const armorEquipped = !!(armorEq && armorEq.key === item.key);
  let actionHtml = '';
  if (item.armor) {
    actionHtml = owned
      ? `<button id="bagActionBtn" class="bagActionBtn">${armorEquipped ? '外す' : '装備する'}</button>`
      : '<button class="bagActionBtn" disabled>まだ持っていない</button>';
  } else if (isWeapon) {
    actionHtml = owned
      ? `<button id="bagActionBtn" class="bagActionBtn">${p.weapon === item.key ? '装備を外す' : '装備する'}</button>`
      : '<button class="bagActionBtn" disabled>まだ持っていない</button>';
  } else if (usable) {
    actionHtml = owned
      ? `<button id="bagActionBtn" class="bagActionBtn">${usable}（残り${count}）</button>`
      : '<button class="bagActionBtn" disabled>持っていない</button>';
  }
  const countText = !owned ? '未所持'
    : item.armor ? `${count}個・防御力${item.armor.def}${armorEquipped ? '・装備中' : ''}`
    : isWeapon && (item.key.startsWith('rifle') || item.key === 'shotgun') ? `所持・弾薬${p.inv.ammo}発`
    : typeof p.inv[item.key] === 'number' ? `${count}個` : '所持';
  const itemDurText = durText(p, item.key);
  $('bagDetail').innerHTML = `
    <div class="bagDetailTop">${bagIconHtml(item.icon, 'bagDetailIcon')}
      <div><div class="bagDetailName">${item.name}</div>
      <div class="bagDetailCount">${countText}</div></div></div>
    <div class="bagDetailDesc">${item.desc}</div>
    ${itemDurText ? `<div class="bagDetailHow">${itemDurText}</div>` : ''}
    <div class="bagDetailHow">入手: ${item.how}</div>
    ${SETTABLE_HINT(item, p)}
    ${actionHtml}
    <button id="craftFoodBtn" class="bagCraftBtn" ${p.inv.berry >= 5 ? '' : 'disabled'}>
      🫐ベリー5個 → 🍖食料1個（ベリー${p.inv.berry}個）</button>`;
  const actionBtn = $('bagActionBtn');
  if (actionBtn) actionBtn.onclick = () => {
    if (item.armor) send({ t: 'equipArmor', key: item.key });
    else if (isWeapon) send({ t: 'select', weapon: p.weapon === item.key ? 'bare' : item.key });
    else send({ t: 'use', item: item.key });
  };
  $('craftFoodBtn').onclick = () => send({ t: 'craft', what: 'foodFromBerry' });

  // 装備欄（帽子・服・靴）と合計防御力
  $('bagTotalDef').textContent = `合計防御力 ${p.totalDef || 0}（ダメージをその分軽減）`;
  $('bagEquip').innerHTML = ['hat', 'clothes', 'shoes'].map((slot) => {
    const eq = p.equippedArmor ? p.equippedArmor[slot] : null;
    if (!eq) {
      return `<div class="bagEquipSlotWrap"><button class="bagSlot bagEquipSlot emptySlot" disabled
        aria-label="${ARMOR_SLOT_LABELS[slot]} 空">
        <span class="bagSlotName">${ARMOR_SLOT_LABELS[slot]}</span></button></div>`;
    }
    const pct = Math.max(0, Math.min(100, eq.dur / eq.maxDur * 100));
    const col = pct > 50 ? '#66bb6a' : pct > 25 ? '#e6c34a' : '#e53935';
    return `<div class="bagEquipSlotWrap">
      <button class="bagSlot bagEquipSlot equipped hasDur${bagSelected === eq.key ? ' selected' : ''}"
        data-bag-equip="${eq.key}" aria-label="${ARMOR_SLOT_LABELS[slot]} ${eq.name}">
        ${bagIconHtml('armor:' + eq.key, 'bagIcon')}
        <span class="bagBadge">防${eq.def}</span>
        <span class="bagLabel">${eq.name}</span>
        <span class="durBarWrap"><span class="durBar" style="width:${pct}%;background:${col}"></span></span>
      </button>
      <button class="bagHotClear" data-bag-unequip="${slot}" aria-label="${ARMOR_SLOT_LABELS[slot]}を外す">✕</button>
    </div>`;
  }).join('');
  $('bagEquip').querySelectorAll('[data-bag-equip]').forEach((b) => {
    b.onclick = () => { bagSelected = b.dataset.bagEquip; const me2 = me(); if (me2) renderBag(me2); };
  });
  $('bagEquip').querySelectorAll('[data-bag-unequip]').forEach((b) => {
    b.onclick = () => send({ t: 'equipArmor', slot: b.dataset.bagUnequip });
  });

  // 手持ちスロット（選択中アイテムをタップでセット／✕で解除）
  const hb = hotbarOf(p);
  const selItem = items.find((i) => i.key === bagSelected);
  const selSettable = selItem && [...BAG_WEAPONS, ...Object.keys(BAG_USABLE)].includes(selItem.key);
  $('bagHotbar').innerHTML = hb.map((key, i) => {
    const def = key ? BAG_ITEMS.find((b) => b.key === key) : null;
    const count = key ? slotCount(p, key) : '';
    return `<div class="bagHotSlotWrap">
      <button class="bagSlot bagHotSlot${p.selectedSlot === i ? ' selected' : ''}${selSettable ? ' target' : ''}"
        data-bag-hotbar="${i}" aria-label="手持ち${i + 1}${def ? ' ' + def.name : ' 空'}">
        ${def ? bagIconHtml(def.icon, 'bagIcon') : ''}
        <span class="bagBadge">${i + 1}</span>
        ${def ? `<span class="bagLabel">${def.name}</span>` : ''}
        ${count !== '' ? `<span class="bagCount">${count}</span>` : ''}
      </button>
      ${key ? `<button class="bagHotClear" data-bag-clear="${i}" aria-label="手持ち${i + 1}を空にする">✕</button>` : ''}
    </div>`;
  }).join('');
  $('bagHotbar').querySelectorAll('[data-bag-hotbar]').forEach((b) => {
    b.onclick = () => {
      const slot = Number(b.dataset.bagHotbar);
      if (!selSettable) { toast(selItem && selItem.armor ? '防具は装備欄で装備してね' : '素材は手持ちにセットできない'); return; }
      const { owned } = bagItemState(p, selItem);
      if (!owned) { toast('持っていないアイテムはセットできない'); return; }
      if (hb[slot] === selItem.key) send({ t: 'setSlot', slot, item: null }); // 同じ所をタップで解除
      else send({ t: 'setSlot', slot, item: selItem.key });
    };
  });
  $('bagHotbar').querySelectorAll('[data-bag-clear]').forEach((b) => {
    b.onclick = () => send({ t: 'setSlot', slot: Number(b.dataset.bagClear), item: null });
  });

  // 建築スロット
  $('buildRotateBtn').textContent = `⟳ ${buildVertical ? '縦向き' : '横向き'}`;
  $('buildList').innerHTML = BUILD_DEFS.map((b) => {
    const costText = Object.entries(b.cost)
      .map(([k, v]) => `${k === 'wood' ? '木' : '石'}${v}`).join(' ');
    const can = Object.entries(b.cost).every(([k, v]) => p.inv[k] >= v);
    return `<button class="bagBuildSlot" data-build="${b.kind}" ${can ? '' : 'disabled'} aria-label="${b.name}">
      ${bagIconHtml(BUILD_ICONS[b.kind], 'bagIcon')}
      <span class="bagLabel">${b.name}</span><span class="bagCost">${costText}</span></button>`;
  }).join('');
  $('buildList').querySelectorAll('[data-build]').forEach((b) => {
    b.onclick = () => { buildKind = b.dataset.build; openPanel(null); toast('照準方向に攻撃ボタン/クリックで設置。Rで縦横'); };
  });
}
$('buildRotateBtn').onclick = () => { buildVertical = !buildVertical; toast(buildVertical ? '縦向き' : '横向き'); const p2 = me(); if (p2) renderBag(p2); };
function renderMerchant(p) {
  $('merchantFood').textContent = `あなたの食料: ${p.inv.food}個`;
  const trades = [
    { what: 'axe', name: '🪓 斧（攻18）', cost: 7 },
    { what: 'rifle', name: '🔫 ライフル（攻30）+弾12', cost: 10 },
    { what: 'medkit', name: '🩹 回復キット', cost: 3 },
  ];
  $('tradeList').innerHTML = trades.map((t) =>
    `<div class="tradeRow"><span>${t.name}</span>
     <button data-trade="${t.what}" ${p.inv.food >= t.cost ? '' : 'disabled'}>食料${t.cost}と交換</button></div>`).join('');
  $('tradeList').querySelectorAll('[data-trade]').forEach((b) => {
    b.onclick = () => send({ t: 'trade', what: b.dataset.trade });
  });
}

// ---------- 入力 ----------
function screenToLocal(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const cssW = Number(canvas.dataset.cssW) || rect.width;
  const cssH = Number(canvas.dataset.cssH) || rect.height;
  if (!rotated) return { x: clientX - rect.left, y: clientY - rect.top };
  const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
  const sdx = clientX - cx, sdy = clientY - cy;
  return { x: sdy + cssW / 2, y: -sdx + cssH / 2 };
}
canvas.addEventListener('pointermove', (e) => {
  const pos = screenToLocal(e.clientX, e.clientY);
  mouse.x = pos.x; mouse.y = pos.y; mouse.seen = true; mouse.type = e.pointerType || '';
});
canvas.addEventListener('pointerdown', (e) => {
  const pos = screenToLocal(e.clientX, e.clientY);
  mouse.x = pos.x; mouse.y = pos.y; mouse.seen = true; mouse.type = e.pointerType || '';
  mouse.down = true;
  const p = me();
  if (p && e.pointerType !== 'mouse') {
    // スマホ: タップした方向を照準にする
    const cssW = Number(canvas.dataset.cssW) || 800, cssH = Number(canvas.dataset.cssH) || 450;
    touchAim = { angle: Math.atan2(pos.y - cssH / 2, pos.x - cssW / 2), x: pos.x, y: pos.y, at: performance.now() };
  }
  doAttack();
});
window.addEventListener('pointerup', () => { mouse.down = false; });

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  keys[e.key.toLowerCase()] = true;
  if (e.key === ' ') { attackHeld = true; doAttack(); e.preventDefault(); }
  if (e.key.toLowerCase() === 'e') send({ t: 'interact' });
  if (e.key.toLowerCase() === 'f') {
    const p = me();
    if (p) {
      const selKey = p.selectedSlot >= 0 ? hotbarOf(p)[p.selectedSlot] : null;
      const item = (selKey && ['food', 'drink', 'medkit', 'berry'].includes(selKey) && p.inv[selKey] > 0) ? selKey
        : p.hp < 55 && p.inv.medkit > 0 ? 'medkit'
        : p.thirst < p.hunger && p.inv.drink > 0 ? 'drink'
        : p.inv.food > 0 ? 'food' : p.inv.berry > 0 ? 'berry' : 'drink';
      send({ t: 'use', item });
    }
  }
  if (e.key.toLowerCase() === 'q') send({ t: 'selectSlot', slot: -1 });
  if (e.key.toLowerCase() === 'r') { buildVertical = !buildVertical; toast(buildVertical ? '建築: 縦向き' : '建築: 横向き'); }
  if (e.key.toLowerCase() === 'c') { buildKind = buildKind ? null : 'wall'; toast(buildKind ? '建築モード（壁）。もう一度Cで解除' : '建築モード解除'); }
  if (e.key === 'Tab' || e.key.toLowerCase() === 'b') {
    e.preventDefault();
    openPanel($('bagPanel').classList.contains('hidden') ? 'bagPanel' : null);
  }
  const num = parseInt(e.key, 10);
  if (num >= 1 && num <= HOTBAR_SIZE) selectSlotKey(num - 1);
  if (num === 0) send({ t: 'selectSlot', slot: -1 });
});
window.addEventListener('keyup', (e) => {
  keys[e.key.toLowerCase()] = false;
  if (e.key === ' ') attackHeld = false;
});

// 8方向十字キー（Dパッド）: 十字＋斜め。押しっぱなし・指ずらしで方向変更
function dpadDirFromOffset(dx, dy) {
  // 中心からのずれを8方向に量子化する。中心付近は停止
  const len = Math.hypot(dx, dy);
  if (len < 14) return { dx: 0, dy: 0, sector: -1 };
  const sector = ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8;
  const table = [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];
  const [tx, ty] = table[sector];
  const n = Math.hypot(tx, ty) || 1;
  return { dx: tx / n, dy: ty / n, sector };
}
function initControlsUI() {
  const help = document.querySelector && document.querySelector('.controlsHelp');
  if (help) help.innerHTML = help.innerHTML.replace('左スティック移動', '左の十字キー（斜めも可）で移動');
  if (!document.getElementById('controlsStyle')) {
    const style = document.createElement('style');
    style.id = 'controlsStyle';
    style.textContent = `
      #canvas { image-rendering: pixelated; cursor: none; }
      #stickBase { display: none !important; }
      #dpad { position: absolute; left: 16px; bottom: calc(92px + env(safe-area-inset-bottom));
        width: 168px; height: 168px; z-index: 5; display: grid;
        grid-template-columns: repeat(3, 1fr); grid-template-rows: repeat(3, 1fr);
        gap: 4px; touch-action: none; user-select: none; -webkit-user-select: none; }
      #dpad .dkey { display: flex; align-items: center; justify-content: center;
        font-size: 22px; color: rgba(255,255,255,.85);
        background: rgba(30,40,28,.55); border: 2px solid rgba(255,255,255,.28);
        border-radius: 14px; pointer-events: none; }
      #dpad .dkey.center { background: rgba(30,40,28,.35); border-radius: 50%; }
      #dpad .dkey.on { background: rgba(230,195,74,.75); color: #222; border-color: #ffe082; }
      @media (hover: hover) and (pointer: fine) { #dpad { opacity: .4; } }
    `;
    document.head.appendChild(style);
  }
  if (document.getElementById('dpad')) return;
  const pad = document.createElement('div');
  pad.id = 'dpad';
  pad.setAttribute('aria-label', '十字キー');
  // 3x3: 左上 上 右上 / 左 中 右 / 左下 下 右下（sector番号をdataに持つ）
  const cells = [[3,'↖'],[6,'▲'],[7,'↗'],[4,'◀'],[-1,'●'],[0,'▶'],[5,'↙'],[2,'▼'],[1,'↘']];
  pad.innerHTML = cells.map(([sec, label]) =>
    `<div class="dkey${sec < 0 ? ' center' : ''}" data-sector="${sec}">${label}</div>`).join('');
  $('game').appendChild(pad);
  const setDir = (e) => {
    const r = pad.getBoundingClientRect();
    let sdx = e.clientX - (r.left + r.width / 2);
    let sdy = e.clientY - (r.top + r.height / 2);
    // 回転モードでは画面座標をゲーム座標へ変換（旧スティックと同じ変換）
    let dx, dy;
    if (rotated) { dx = sdy; dy = -sdx; } else { dx = sdx; dy = sdy; }
    const d = dpadDirFromOffset(dx, dy);
    dpad.dx = d.dx; dpad.dy = d.dy;
    pad.querySelectorAll('.dkey').forEach((k) =>
      k.classList.toggle('on', Number(k.dataset.sector) === d.sector));
  };
  const end = (e) => {
    if (e.pointerId !== dpad.id) return;
    dpad.active = false; dpad.dx = 0; dpad.dy = 0; dpad.id = null;
    pad.querySelectorAll('.dkey.on').forEach((k) => k.classList.remove('on'));
  };
  pad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    dpad.active = true; dpad.id = e.pointerId;
    try { pad.setPointerCapture(e.pointerId); } catch (_) {}
    setDir(e);
  });
  pad.addEventListener('pointermove', (e) => {
    if (!dpad.active || e.pointerId !== dpad.id) return;
    e.preventDefault(); setDir(e);
  });
  pad.addEventListener('pointerup', end);
  pad.addEventListener('pointercancel', end);
}

function bindHold(id, onDown, onUp) {
  const el = $(id);
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); onDown(); });
  el.addEventListener('pointerup', () => onUp && onUp());
  el.addEventListener('pointerleave', () => onUp && onUp());
}
bindHold('btnAttack', () => { attackHeld = true; doAttack(); }, () => { attackHeld = false; });
bindHold('btnInteract', () => send({ t: 'interact' }));
bindHold('btnBag', () => openPanel($('bagPanel').classList.contains('hidden') ? 'bagPanel' : null));
bindHold('btnBuild', () => openPanel('bagPanel'));

function currentMove() {
  let dx = dpad.dx, dy = dpad.dy;
  if (keys['a'] || keys['arrowleft']) dx -= 1;
  if (keys['d'] || keys['arrowright']) dx += 1;
  if (keys['w'] || keys['arrowup']) dy -= 1;
  if (keys['s'] || keys['arrowdown']) dy += 1;
  const len = Math.hypot(dx, dy);
  if (len > 1) { dx /= len; dy /= len; }
  return { dx, dy };
}
function aimInfo(p) {
  // 攻撃方向と照準表示の情報を返す。mode: mouse / tap / enemy / dir
  const cssW = Number(canvas.dataset.cssW) || 800, cssH = Number(canvas.dataset.cssH) || 450;
  if (mouse.seen && mouse.type === 'mouse') {
    return { angle: Math.atan2(mouse.y - cssH / 2, mouse.x - cssW / 2),
      mode: 'mouse', sx: mouse.x, sy: mouse.y, target: null };
  }
  if (performance.now() - touchAim.at < 1500) {
    return { angle: touchAim.angle, mode: 'tap', sx: touchAim.x, sy: touchAim.y, target: null };
  }
  // スマホ: 近くの敵へ自動照準し、その敵に照準を合わせる
  if (state) {
    let best = null, bestD = 560;
    for (const e of state.enemies) {
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d < bestD) { best = e; bestD = d; }
    }
    if (best) return { angle: Math.atan2(best.y - p.y, best.x - p.x),
      mode: 'enemy', target: best };
  }
  const mv = currentMove();
  const angle = Math.hypot(mv.dx, mv.dy) > 0.1 ? Math.atan2(mv.dy, mv.dx) : (p.aim || 0);
  return { angle, mode: 'dir', target: null };
}
function currentAim(p) { return aimInfo(p).angle; }
function doAttack() {
  const p = me(); if (!p || p.dead) return;
  if (buildKind) {
    send({ t: 'build', kind: buildKind, vertical: buildVertical });
    return;
  }
  send({ t: 'attack' });
  lastAttackSent = performance.now();
}

// ---------- 参考画像スプライト（切り抜きをBase64埋め込み） ----------
const SPRITE_DATA = {
  playerFront: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEwAAAB5CAMAAACk/jcHAAACf1BMVEXn2dji3tyon5zl39ygmpfh2tiwqqhfWFfWsrLCu7hlV2GiomynnpvVxLhwaGN0alzv77ZlZRlqRR9+gYS0f3+cgVfCu7b//38QEBA+QEBgOR1APEN5foF/f/+gaD6Db2CZmcy4u8K3wcH/f3/Cn4H//wAAAABMOCsrGRA1JBlsWEd5ZlKHaVD0uodXRTZoSDMzKSVMSkk2NDL+/v50VDpRU1X3w5CJWztGKhiLclerd1SHXETQl26IeGg6Q0gTCQW0h2jJqIePiodFLCN/f3/kp3hMMRtxamYaFRSqqqr+/v3Hi2fFhluTg3KYk5GwlnU0OkJSW2KamprVs5DOyMeSYjz++vi7u7thPCl6dG+wglvWpXm7pIZWVleqfGJmTUKvqab++/pqZ2epmo/mrIOOioeZlJHxtH1qW1TLycivrKy2tLVTS0hZUk33y6EiCwFmZmaKhIO5tbMZHCGalZWsp6fOyMbX1taff3+DenfKysrX09F5dXSBeXXJvbfJxMQbICQ3Nzd5YD1yamiimpe1tLK3tLO4tLK5trTinm3n5+tXYmqIgX6OiYu6oHyopKPDubfZ0tH48+46QD5AHAt/X19oW1lqY1p8dXJ7dXV7c2+WaGiOh4WVkY2jbVCjmZgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA11OSoAAAAoHRSTlMrXWHYFaK0nRKeGwfZ8FT9Bgb/wgX/agJvev//yQL//wX/GQL/AQD+/v7+/v7//v7+/v4G/v7//v7///7//f77/v76/gT//v37BDP///3+//7/C//9/2cG/vv///8F//74Up37/42H/8uPTE7Q0v//Bclp+syQcgsIzAmRzrX5S/sE/8yKNY/Q9P8N/81J/23T/4z//wi10kmOtQWzrf/PFieA8wAAD61JREFUeNqVmoljE9e1xmVsIBBI075ub+1b2rnLjObOJnu0Wau1GRljTIxs8FIbAqENYW/YE5JAaPatSdok/2q/c2e0WQL8TmwJjTy/Ofs9dyYJY5z4hv/aGNmib54jiRFOc+nw2Wrrg7t/juVPkeD9wr2Ev9RcueXvGRYjD7gCwgelweWkYfx/NPP9l/a98sq3V+8xLR7E8WJx6kevPpiYmHi16e8Fhj/aetxOpaR03bo5KjJ/ZvPJcsJY2Qvs1aoxuUD2CcfN59NaLBK8m/m8FI7HWWfqWXEYgr1kGK3NumfDPltGlL6YVtpkTHDB/nTg5njaIGzFOHvjexccuSGlafWMs+IX/EhT4lILh3zjbPW5MN9o3dn2BLNd2yZYus+KwWSraduCfXTVH2fqIMy/uCwdzyW9pNnXzOr9WmkLmpFucsL3nwPDV60rNunl2lALPtJIMCyz5zb6AEtZgW2OoyV6avmtyU3EyoYQzDSDQJqDEUjHQNO0Pc9tH362z5qG8UPZ9Bw7gsEmGQSmae0OaSx2wTvw2rM088/676echmCpGEYZGrHibEtr3ch5CExees7C8k3DqI6FGf5FcBiz+7DYXZS26V2K0ZWc+hFt0FjYTa2UZsneKYhdV+z+1y59dlJXxsPg/tcm6c+Z/uOUPhunuMzRtYUfiOgJPng8deXrpRV/FNY0fv2kbVO2ahipgY7BxosjqJ0wLq+PD0DV+KBcEDHMTaVshl6GbibsnsH9qJBP4QnmPvr2UmKMZr80DpW5Y8de82BQpJYt0TvyJGaUfD9DLAHSB5jbWTiQGKyqrmY3yug62mu6IzJSJG8GEoHUbciMy8KkZKYiBbIjnc75wRh0Ye/lqSrJPIhGWVbeVIGGgSJ7+aJhVFXob7x+znh5BOaf7ziIpHYuBSKqStMOuik2DKMDZhrNchxsyTiXRxdFxJnU3tanWlqztE7dHgw6KZOOdWHN0aR9L0/ZA73g4x5M2jGsH006GtX/M2DUfY5IIWzKL7OvGd5VVAfRoW4pbETc/DjYktE8cBe57gAkVd9MatF2ECiFSohqo19QUucHYOdHYFMLKc6wwEEHJa2uGikXAYkqSYihUtI5mOqM06xqLOXdKNflRlczlIHr8F1r+oAIzszfSWccrOyK2CXRW1RXIJFxip2GqCFhIWcb0hbjYbwL0+3FpeTlsEWuFyHr65kMvRfn8TOPl3XrdBgK5vERn0UwFsFoZbJZxeH88mVmWZl1OrsvufljeMmBa9H1Cs+EBQRLIf2ZgLcYU9kMNMqgNH/E2+oxLRkSfZhx4ZY3L+0q9Bjmagt1AB0opmDY6nzGClD6tSCTiVjzOKRwnSALzezr+1/b3YKiADCsly5pxSn8PJwp5iDzRYXQFZT+MDc3l8utZb7il3mwvs5YfmvXijKgmcuokekG7Qg6fS45N5dMI6aX5cnp5OvJSI6HnIdWaU2pR/5op/0lYDppPcqqkBKyIoLc2hydfrQoGoITLJbpXMgL4eqb04G6YPgjS13VmCrbBXic3B4lUSgUjKJz3yzW+DBsrcYb4er0mzPsAmah3bAlY2WzjtWGw1PpYsayVCiEmo9g00U2AhO8tjo9HbALxijMN55Olv+cYoDVVsnR66EIFczsa2bGMLy+WerC7HEwyO2lt94ok8MyazilGIah1my6C7OSPc16sJlnwSAPtpFdYYaMy4RfcYK9rjULL/PLQXLIZ5cRgOR4M0mzl0kzgq3N7eysIginchFsOncqCILVAVgSXs2sac388ZpNGQ82HcHDYnJnZy6HainmPgTsdfzMlU6uJadjn01Hr3ibzj7TzBVj4r7rFMR6aWdnJ0cswOZigJaeYsn4k7T/5vtVf5zP/u43y6yARlRMJgFDVOc+nOub1oPFQLxYrIPKHAubMp4uL1BrVUg1lPUgq6tcrOF0xDOfrVnTfzrx6V1ZQHPNWpnVearqvhZJVCmcuba21tfTJJ+9M4CqrgxO28aDn1xxuaKUVTx2jOq8b1fUxyA5zaIEDMSF1qCZfk+zP1Rp4mvtv+9yrD1WcR69a61rY3J6bvWUlv86pWF0rCTt/NYADL3npe6KjsMTE/snl1NUBxoGS+PY4S13LJa1KKDJ48q6/9gf6NlLxr7NnpnvX095DMtbg2DprknaO9NDsdRVYAXbR7cSwxvxGx0qdP9p4s6he3VH6C6LNZGFan1eh7Qfz15WoC6MYs3eN+gwGjAutl3AbmHHulmWDKMAhgFaLhuFipX5EW0/t6NdFv90ZQ2nlw3j581B57fupVI0RvqtX8saC/Sm4V0pGS3YYU2tF1EIpWSpdPIk/SaTJ7Wgq0SEW4Mp9o7xW7eewI514r60zWjLK1W8pOh8G9jlYOHSW0X6FIzZt75j/GvqZ4mV6qfbJli/WgUuUEzP2DJQNTQ1mlPotT9hRD4dA3vL+K7jJpaM99pctn+Vtk7NaFahwBkGzSBg8fqCQQO//3ZaMb1MoL2PgVWXps61E28Z5+tcptM0iCkWDTgilEiOADqFNq23WjIZa0OxCnjjYOg7ieXE3zFoCzt9Sv1CKZp7Krh+yBXZXKPBm8YEjBwZPV5UBMHGmVk1Xt63Ddj5DrfTFsFIMSx2ARYkFaQtychliKtVLB3P/X7bAvxZmqEA2iwy0zYDFVlZwRwB12FegmWKCyek1aV45jhEakUxatmjN6KM/UelGIDZMA+rcDAzg6mE15B2iqq+UhEs2hbYwlEY8DAw7baxeTuxnWcqgjFMxqpGgYLDZ6AT48zKAFah7Y9woukY/5CWAkyNON/YuoBLJt7yz9cLGM6U0ndTJBSDagRbXYWZNoXF0eMkcqUyFlY1zr5/U/JQas1iGHlfZrPZmRmrRpphnBKKYF69jd1dW4pKkB0L+7hs2uHpLAp9Xx5bTRsuQ4YCRoplATPT6/AZYmsLlt9ut9vHTcGCGTUagGbrRgptQlqJ1hefSS5qNllJRkYwBEASTESwNkXzjIWdVXYMDK3MczasbJDYv5nH6ltD5xH8NFyP5jyTRedAEeQJhhoTtfbJM2dKpTxg2mdsmLVv4h+sAphKbLoFjzaHgldC5DrBLLp8TSJpuQjoA8FKpVI6hjm7svanzXoFMAkY42Y+LbX3FdkI98NKXgsUpR3sVjDz5CegWYJgmEL5MOztjUpF0Wyd2GYoczOoadiMpT1GdcRIrw0KrhJhpBlggXWK8nEYxqhssoo5iQWPI7+VGIApqkmGVBGSYBQA7bO0CAN4lO2Gof/pgm5EMKsLO0W1pGhNYTZ5DHZHsMjMcAYwGDoM4za6qqqxemKBcWW9a/c1y1qSnEWNKAzwGRcSPTPxB6i1XT0IZwb4+85jggXvIpdwvh3BsvJ0hdpzTRf9EKyStbJUuLvMxKV5Qf7D0JoFEYxOplqytNVo3gHBsjbvBQC1OTMGVsDioGFlrw/DpnImglVohygtXfSK114A41h1uLz3stbs3T5Mx8CiO1ocuUMetDRsrRTnmTZzmKas9Wz2tPzG6Pssav8qOEUXz8sKD2uUxpZFZpaOf/LJGROaZWdGYVYpmStlNw4alBrwjR1GQ4aOKNlZg5a6Y2fJzLxu2yZWLUs3u2FYdh67vcD+RsNUNGIUCtHWCW0GS7BVyhXRNmpo1IAd17AoV0ZgmdyHuVzWhWZthytJLZBF2UFSC4PM6k4yWbKgG9o2+lkEq+iYINeHYNhnZyy1cN1IbNY9jaD7ZjENm/lMNIXmVtG/CUZmbmtYlmDDPSg3V0qHFw5d9ROTP5lupBDpRmWA6cwq5l6PxjGFVsihGdbg41LDqDPlh2G5ohQ/YJqitr2Apqvwn+1R4wMM4Ylnu5MxrEgPBwBTFvWU3TBLKXmgVSXY00/LNpY43SFpPhAiq2HY6yRP0tLJWadNtwrR3tHxCNYZgh0P5P07CYzFiWbTuLX/aKqBrtN7AiMxMcZCMBHfjqGpAZHeYIX85OeDScvkFy1a1jE5Vv3WF+V6NACJiuCXuTYTiu2s5U5jHabj8bSrg10p1D8v22EPdqR9r2X8PN4HYA9w4/Ejr1FooBuyCjQrYj9GNx5+zFbgRa6HMn0xitRGhbt5l0bgGDa5v2W86ne3O3Rn/+MO3SePrWEqQ/vrjAorTgVTged5i4v/7jn4AikErkOFh1wf3N/0bkf/p3Hpf8oL5Q1xOpuX2h5kJ6ahr+iuEGDu4uysuzhwD8zBek2DphyzEfvv5v8+eOONqVfydGtQRTNy/0RvlsT1HN7AnqPQcNDSAaOB4u2bTQTRH326k9jav7ztYjKj+7UNchSnG3ueOxvJoufpuzENd3Mb+QtY2D7g/9+YDX9zqvrZ8nY57zp0j97Vp+kHa1+6bpdG/3KxYa5PfoZrYoVrT96kh1UjMOy2H8n4fM92SQlv0XVTLsms9+WXmhXBFm4eXqBUcu5PGLeN8bBvXHxPPIeCF6vi0t1H7yFdRH9MEeyicbFdl/XyneF9dd9Mw7hSlvWOe00nQnQiOC49PrzWaNBFQE9FMN/f9/G3H++75VfH3iTB0X3vfXfuXN17SEqkToB04gSUStVP1Gcb1whG9BMpp1C+uMeHpf+SuoaozZ746wmS1KLbuX7let1pkOl08K8pj8y8Vf367NfV4aceQ7Bq8/DZs//hNhYX+5p59XP45o9uw+teAZot3HnxU0R9M+BuDEuNwJxFQmmf7Qm2tHT20ey1CHZC85zOD81mk2CLFJVUN5r+3nymNVt0SYnU7Gxn86rW7JoO8WycZ3uAVY3b7x++G8O0Xp735AtqKRFslkqBYIjmb14EWzIuPakj81GFsxqGHDvv0/7jj+5DymFKu9QeYVXjjQWn8dBxo8QHz3Mi2EH3IRWW1pZgHxjVPcDKDYQtPkububzla82c3jGkRmdPsEvla41uEZI4zuMtuktAsK4wgr20sjfNHKfXfTzHvhH7jHtRM6N7zIXyoReXE8GEhkWdFnte6gsES3FCiej5RyN/4/YLU+MvgGFVEaL7zKTBNhOJJSPSrPvshJpi/ciW//xH34BdKlNH04/86IXby1oxgkUPAmniwmbYrv/t0nOeVvdhdBJOCTBnCbZwMbGyMgDD8kaPM2zH+6w1fP9mnJkiggX6JhNz2JObxpRhfKdh9HBG00zJnOWt0f83YncA6IGO1kyf5jrlq7iG7hosNpTGJewnXwT7Swyz7fiB0CAsfiwc6ltEWORfBENtLjh84FEw1lrAEM6DKa4zr3uYMe9Qa2hhGoFNAVbYJQsa9un1u2+TfPTRFcjB778/+NGLotmkG4+6wLulY7tHHtC61dpq9WSrZbR8o/WiPKM7osufLw/I58v7x5z0Tn/uGZZ/AqttDrM5Wh+hAAAAAElFTkSuQmCC',
  playerFrontAxe: 'data:image/png;base64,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',
  playerBack: 'data:image/png;base64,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',
  playerBack2: 'data:image/png;base64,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',
  playerSide: 'data:image/png;base64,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',
  playerSideAxe: 'data:image/png;base64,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',
  zombie1: 'data:image/png;base64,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',
  zombie2: 'data:image/png;base64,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',
  zombie3: 'data:image/png;base64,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',
  zombie4: 'data:image/png;base64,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',
  skeleton: 'data:image/png;base64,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',
  tree: 'data:image/png;base64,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',
  stump: 'data:image/png;base64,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',
  rock: 'data:image/png;base64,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',
  berry: 'data:image/png;base64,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',
  wall: 'data:image/png;base64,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',
  gate: 'data:image/png;base64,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',
  spike: 'data:image/png;base64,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',
  turret: 'data:image/png;base64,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',
  campfire: 'data:image/png;base64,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',
  workbench: 'data:image/png;base64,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',
  chest: 'data:image/png;base64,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',
  boss: 'data:image/png;base64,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',
};
const SPRITES = {};
for (const [k, src] of Object.entries(SPRITE_DATA)) { const img = new Image(); img.src = src; SPRITES[k] = img; }
const SPRITE_CACHE = {};
function spriteCanvas(name) {
  // 軽量化: 大きな切り抜き画像を一度だけ表示サイズ近くまで縮小して使い回す
  if (SPRITE_CACHE[name]) return SPRITE_CACHE[name];
  const img = SPRITES[name];
  if (!img || !img.complete || !img.naturalWidth) return null;
  const maxH = name === 'boss' ? 240 : 128;
  if (img.naturalHeight <= maxH) { SPRITE_CACHE[name] = img; return img; }
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * maxH / img.naturalHeight));
  c.height = maxH;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(img, 0, 0, c.width, c.height);
  SPRITE_CACHE[name] = c;
  return c;
}
function drawSprite(name, cx, bottomY, height, flip) {
  const img = spriteCanvas(name);
  if (!img) return false;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const w = height * iw / ih;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  if (flip) { ctx.translate(cx, 0); ctx.scale(-1, 1); ctx.translate(-cx, 0); }
  ctx.drawImage(img, Math.round(cx - w / 2), Math.round(bottomY - height), Math.round(w), Math.round(height));
  ctx.restore();
  return true;
}
function drawSpriteBox(name, cx, cy, w, h, rotate90) {
  const img = spriteCanvas(name);
  if (!img) return false;
  ctx.save(); ctx.imageSmoothingEnabled = false; ctx.translate(cx, cy);
  if (rotate90) ctx.rotate(Math.PI / 2);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  ctx.restore();
  return true;
}

// ---------- 地域の風景 ----------
// 中央=廃墟の街 / 北=雪国 / 西=森林の村 / 南=砂漠
const BIOMES = {
  center: { ground: '#39512f', groundAlt: 'rgba(255,255,220,.045)', road: '#4c4a44',
    wall: '#6e6255', roof: '#7d6f5e', trim: '#8d7d68', door: '#7a4e2c', map: 'rgba(80,110,70,.95)' },
  north: { ground: '#dfe9f2', groundAlt: 'rgba(255,255,255,.5)', road: '#aebfd0',
    wall: '#8a7a68', roof: '#f4f8fc', trim: '#c8d6e2', door: '#6e4526', map: 'rgba(210,228,242,.95)' },
  west: { ground: '#2d5a2e', groundAlt: 'rgba(180,255,180,.05)', road: '#6b5636',
    wall: '#7a5a3c', roof: '#3e6b34', trim: '#96683c', door: '#5d4037', map: 'rgba(34,92,44,.95)' },
  south: { ground: '#d9b878', groundAlt: 'rgba(255,240,200,.25)', road: '#c2a05e',
    wall: '#c8a878', roof: '#b8935a', trim: '#a8845a', door: '#8a6238', map: 'rgba(217,184,120,.95)' },
};
function biomeAt(x, y) {
  for (const t of (world && world.towns) || []) {
    if (x >= t.ox && x < t.ox + t.w && y >= t.oy && y < t.oy + t.h) return t.key;
  }
  return 'center';
}
function drawCactus(x, y, h) {
  rect(x - 7, y - h, 14, h, '#3e7a44');
  rect(x - 22, y - h * 0.72, 10, h * 0.4, '#35703c'); rect(x - 22, y - h * 0.72, 16, 9, '#35703c');
  rect(x + 12, y - h * 0.55, 10, h * 0.32, '#35703c'); rect(x + 6, y - h * 0.55, 16, 9, '#35703c');
  circle(x, y - h - 2, 5, '#e53935'); circle(x - 17, y - h * 0.72 - 2, 4, '#e53935');
  for (let i = 0; i < 5; i++) rect(x - 4 + (i % 2) * 7, y - h + 8 + i * (h / 6), 2, 5, '#d8e8c8');
}

// ---------- 描画ヘルパー ----------
function hash(n) { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); }
function rect(x, y, w, h, color) { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); }
function circle(x, y, r, color) { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
function shadow(x, y, r) { ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.fillRect(x - r, y - 5, r * 2, 10); }

function drawPlayer(p, x, y, t) {
  const bob = p.moving ? Math.abs(Math.sin(p.walk)) * 3 : 0;
  const aim = p.aim;
  const back = Math.sin(aim) < -0.55, front = Math.sin(aim) > 0.55;
  const flip = Math.cos(aim) < 0;
  shadow(x, y + 24, 18);
  let name;
  if (back) name = (p.moving && Math.sin(p.walk) > 0) ? 'playerBack2' : 'playerBack';
  else if (front) name = p.weapon === 'axe' ? 'playerFrontAxe' : 'playerFront';
  else name = p.weapon === 'axe' ? 'playerSideAxe' : 'playerSide';
  drawSprite(name, x, y + 26 - bob, 92, flip && !back);
  // 装備中の防具を重ね描き（帽子・服・靴の色が変わる）
  const eqA = p.equippedArmor || {};
  if (eqA.clothes) { ctx.globalAlpha = 0.88; rect(x - 17, y - 42 - bob, 34, 27, eqA.clothes.color);
    rect(x - 17, y - 19 - bob, 34, 4, eqA.clothes.trim); ctx.globalAlpha = 1; }
  if (eqA.shoes) { rect(x - 16, y + 13 - bob, 13, 10, eqA.shoes.color);
    rect(x + 3, y + 13 - bob, 13, 10, eqA.shoes.color);
    rect(x - 16, y + 21 - bob, 13, 3, eqA.shoes.trim); rect(x + 3, y + 21 - bob, 13, 3, eqA.shoes.trim); }
  if (eqA.hat) { rect(x - 15, y - 72 - bob, 30, 13, eqA.hat.color);
    rect(x - 19, y - 61 - bob, 38, 5, eqA.hat.trim); }
  // 色マーカー（プレイヤーの見分け）
  circle(x, y + 26, 5, p.color);
  // ナイフ/ライフルは重ね描き（斧はスプライト内蔵）
  if (p.weapon === 'knife' || p.weapon.startsWith('rifle') || p.weapon === 'shotgun') {
    ctx.save(); ctx.translate(x, y - 18 - bob); ctx.rotate(aim);
    if (p.weapon === 'knife') { rect(16, -2, 10, 4, '#5a3d26'); rect(26, -3, 18, 6, '#cfd8dc'); rect(42, -1, 6, 2, '#eceff1'); }
    if (p.weapon.startsWith('rifle')) { rect(8, -3, 46, 7, '#4e342e'); rect(48, -2, 20, 4, '#263238'); rect(18, 3, 8, 9, '#37474f');
      if (p.weapon !== 'rifle') rect(30, -6, 10, 3, '#e6c34a'); }
    if (p.weapon === 'shotgun') { rect(6, -4, 38, 9, '#5d4037'); rect(40, -3, 18, 6, '#263238'); rect(14, 4, 10, 8, '#37474f'); }
    ctx.restore();
  }
  ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(0,0,0,.55)';
  const tw = ctx.measureText(p.name).width + 14;
  ctx.fillRect(x - tw / 2, y - 92, tw, 18);
  ctx.fillStyle = p.color; ctx.fillText(p.name, x, y - 78);
  if (p.id === myId) { ctx.fillStyle = '#ffe082'; ctx.beginPath();
    ctx.moveTo(x - 6, y - 102); ctx.lineTo(x + 6, y - 102); ctx.lineTo(x, y - 94); ctx.fill(); }
  if (p.hp < 100) { rect(x - 20, y - 72, 40, 5, 'rgba(0,0,0,.6)'); rect(x - 20, y - 72, 40 * Math.max(0, p.hp) / 100, 5, '#66bb6a'); }
  if (p.hurt) circle(x, y - 16, 34, 'rgba(255,60,40,.25)');
  if (p.dead) { ctx.fillStyle = '#fff'; ctx.font = 'bold 16px sans-serif'; ctx.fillText('倒れている…', x, y - 52); }
}
function drawZombie(e, x, y) {
  const bob = Math.abs(Math.sin(e.walk)) * 2.5;
  shadow(x, y + 24, 18);
  const frames = ['zombie1', 'zombie2', 'zombie3', 'zombie4'];
  const frame = frames[Math.abs(Math.floor(e.walk / 1.6)) % 4];
  const scale = 1 + ((e.mult || 1) - 1) * 0.14;
  drawSprite(frame, x, y + 26 - bob, 90 * scale, Math.cos(e.aim) < 0);
  if (e.mult > 1) {
    circle(x, y - 16, 36 * scale, ['','rgba(255,160,40,.16)','rgba(255,80,40,.18)','rgba(200,40,220,.20)'][e.mult] || '');
    ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd54f'; ctx.fillText('×' + e.mult, x, y - 52 * scale);
  }
  enemyHpBar(e, x, y - 24 - (scale - 1) * 60);
  if (e.hurt) circle(x, y - 16, 34, 'rgba(255,60,40,.3)');
}
function drawSkeleton(e, x, y) {
  const bob = Math.abs(Math.sin(e.walk)) * 2.5;
  shadow(x, y + 24, 16);
  const sScale = 1 + ((e.mult || 1) - 1) * 0.14;
  drawSprite('skeleton', x, y + 26 - bob, 88 * sScale, Math.cos(e.aim) < 0);
  if (e.mult > 1) { ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd54f'; ctx.fillText('×' + e.mult, x, y - 52 * sScale); }
  enemyHpBar(e, x, y - 24 - (sScale - 1) * 60);
  if (e.hurt) circle(x, y - 16, 32, 'rgba(255,60,40,.3)');
}
function enemyHpBar(e, x, y) {
  if (e.hp >= e.maxHp) return;
  rect(x - 20, y - 50, 40, 5, 'rgba(0,0,0,.6)');
  rect(x - 20, y - 50, 40 * Math.max(0, e.hp / e.maxHp), 5, '#e53935');
}
function drawBoss(e, x, y, t) {
  const bob = Math.abs(Math.sin(e.walk * 0.7)) * 3;
  circle(x, y + 54, 48, 'rgba(0,0,0,.4)');
  if (e.shockTele) {
    ctx.strokeStyle = `rgba(124,252,0,${0.5 + Math.sin(t / 90) * 0.4})`;
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(x, y, 300, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = 'rgba(124,252,0,.07)';
    ctx.beginPath(); ctx.arc(x, y, 300, 0, Math.PI * 2); ctx.fill();
  }
  drawSprite('boss', x, y + 58 - bob, 252, Math.cos(e.aim) < 0);
  ctx.font = 'bold 16px sans-serif'; ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(x - 92, y - 226, 184, 24);
  ctx.fillStyle = '#a5d6a7'; ctx.fillText('💀 アンデッドの王', x, y - 208);
  rect(x - 90, y - 198, 180, 10, 'rgba(0,0,0,.65)');
  rect(x - 90, y - 198, 180 * Math.max(0, e.hp / e.maxHp), 10, '#69f05a');
  if (e.hurt) circle(x, y - 40, 80, 'rgba(255,60,40,.22)');
}
function drawMerchant(x, y, t) {
  // 屋台
  rect(x - 52, y - 6, 104, 40, '#6d4c33');
  rect(x - 58, y - 52, 116, 14, '#8e3b3b');
  for (let i = 0; i < 6; i++) rect(x - 58 + i * 20, y - 52, 10, 14, i % 2 ? '#a34a4a' : '#7c3232');
  rect(x - 54, y - 40, 6, 36, '#5d4037'); rect(x + 48, y - 40, 6, 36, '#5d4037');
  circle(x - 34, y + 8, 9, '#e6c34a'); circle(x + 36, y + 8, 9, '#fb8c00'); // 商品
  rect(x - 8, y + 2, 16, 12, '#8d6e63');
  // 商人本体
  const bob = Math.sin(t / 600) * 1.5;
  ctx.save(); ctx.translate(x, y - 26 + bob);
  rect(-13, -14, 26, 26, '#4a5d7a');
  rect(-10, -34, 20, 20, '#eec39b');
  rect(-8, -20, 16, 16, '#eceff1'); // 白髭
  rect(-6, -27, 3, 3, '#222'); rect(3, -27, 3, 3, '#222');
  rect(-12, -42, 24, 9, '#37474f'); rect(-15, -35, 30, 4, '#37474f'); // 帽子
  rect(-7, -30, 5, 2, '#eceff1'); rect(2, -30, 5, 2, '#eceff1'); // 眉
  rect(-4, -22, 9, 3, '#cfd8dc'); // 口ひげ
  rect(-13, -14, 26, 5, '#8e3b3b'); // スカーフ
  circle(-5, -2, 2, '#e6c34a'); circle(-5, 5, 2, '#e6c34a'); // ボタン
  ctx.restore();
  ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(x - 34, y - 86, 68, 18);
  ctx.fillStyle = '#ffe082'; ctx.fillText('商人', x, y - 72);
}
function buildingInteriorVisible(b) {
  if (!state) return false;
  return state.players.some((pl) => Math.abs(pl.x - b.x) < b.w / 2 + 30 && Math.abs(pl.y - b.y) < b.h / 2 + 30);
}
function drawProp(pr) {
  const x = pr.x - pr.w / 2, y = pr.y - pr.h / 2;
  if (pr.kind === 'crate') { drawSprite('chest', pr.x, pr.y + pr.h / 2 + 8, 62, false); return; }
  if (pr.kind === 'table') { drawSprite('workbench', pr.x, pr.y + pr.h / 2 + 10, 62, false); return; }
  rect(x + 3, y + 4, pr.w, pr.h, 'rgba(0,0,0,.25)');
  if (pr.kind === 'shelf') {
    rect(x, y, pr.w, pr.h, '#5d4037');
    for (let i = 0; i < 3; i++) {
      rect(x + 3, y + 4 + i * (pr.h / 3), pr.w - 6, 3, '#7a5a44');
      for (let j = 0; j < 5; j++) rect(x + 5 + j * ((pr.w - 12) / 5), y + 6 + i * (pr.h / 3), 5, pr.h / 3 - 6,
        ['#8e3b3b','#3b5a8e','#3b8e5a','#c9a227','#6a4a8e'][Math.floor(hash(pr.seed + i * 9 + j) * 5)]);
    }
  } else if (pr.kind === 'table') {
    rect(x, y, pr.w, pr.h, '#7a5a3c'); rect(x + 4, y + 4, pr.w - 8, pr.h - 8, '#8a6a48');
    rect(x + pr.w * 0.3, y + pr.h * 0.3, 14, 10, '#e8e2d4'); circle(x + pr.w * 0.72, y + pr.h * 0.5, 6, '#b0bec5');
  } else if (pr.kind === 'bed') {
    rect(x, y, pr.w, pr.h, '#546e7a'); rect(x + 3, y + 3, pr.w - 6, pr.h - 6, '#78909c');
    rect(x + 5, y + 5, 20, pr.h - 10, '#eceff1'); rect(x + 28, y + 4, pr.w - 32, pr.h - 8, '#6d4c5e');
  } else if (pr.kind === 'sofa') {
    rect(x, y, pr.w, pr.h, '#5e4a3a'); rect(x + 5, y + 5, pr.w / 2 - 7, pr.h - 10, '#6e5844');
    rect(x + pr.w / 2 + 2, y + 5, pr.w / 2 - 7, pr.h - 10, '#6e5844');
  } else { // crate
    rect(x, y, pr.w, pr.h, '#8a6a44');
    ctx.strokeStyle = '#5d4630'; ctx.lineWidth = 3;
    ctx.strokeRect(x + 2, y + 2, pr.w - 4, pr.h - 4);
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + pr.w, y + pr.h);
    ctx.moveTo(x + pr.w, y); ctx.lineTo(x, y + pr.h); ctx.stroke();
  }
}
function drawBuilding(b, searched, lootTakenSet) {
  const x = b.x - b.w / 2, y = b.y - b.h / 2;
  const interior = buildingInteriorVisible(b);
  rect(x + 8, y + 10, b.w, b.h, 'rgba(0,0,0,.3)');
  if (interior) {
    // 室内: 木の床・絨毯・家具・ルート（屋根は透過）
    rect(x, y, b.w, b.h, '#a07a52');
    for (let fy = y + 14; fy < y + b.h; fy += 22) rect(x + 4, fy, b.w - 8, 2, 'rgba(70,50,32,.45)');
    for (let i = 0; i < 8; i++) rect(x + hash(b.seed + i) * (b.w - 30), y + hash(b.seed + i + 40) * (b.h - 20), 18, 4, 'rgba(40,30,20,.35)');
    ctx.fillStyle = 'rgba(120,52,52,.75)';
    ctx.beginPath(); ctx.ellipse(b.x, b.y, b.w * 0.27, b.h * 0.24, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(230,195,74,.6)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(b.x, b.y, b.w * 0.22, b.h * 0.19, 0, 0, Math.PI * 2); ctx.stroke();
    for (const pr of b.props || []) drawProp(pr);
    const lootIcon = { ammo: '🔸', food: '🍖', drink: '🥤', medkit: '🩹', rifle: '🔫', axe: '🪓' };
    const armorLootIcon = (kind) => {
      const def = armorDef(kind);
      return def ? { hat: '🧢', clothes: '👕', shoes: '👢' }[def.slot] : null;
    };
    for (const l of b.loot || []) {
      if (lootTakenSet && lootTakenSet.has(l.id)) continue;
      const bobY = Math.sin(performance.now() / 300 + l.id) * 3;
      circle(l.x, l.y + 9, 15, 'rgba(255,224,130,.35)');
      ctx.font = '24px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(lootIcon[l.kind] || armorLootIcon(l.kind) || '❓', l.x, l.y + 6 + bobY);
    }
    // 壁（南中央に扉口）
    ctx.fillStyle = '#4e3b2a';
    ctx.fillRect(x - 6, y - 8, b.w + 12, 16);
    ctx.fillRect(x - 8, y, 16, b.h);
    ctx.fillRect(x + b.w - 8, y, 16, b.h);
    ctx.fillRect(x - 6, y + b.h - 8, b.w / 2 - 28 + 6, 16);
    ctx.fillRect(b.x + 28, y + b.h - 8, b.w / 2 - 28 + 6, 16);
    rect(b.x - 34, y + b.h + 6, 68, 10, '#7a756f'); // 玄関ステップ
    return;
  }
  // 外観: 地域ごとの見た目（北=雪の屋根 西=木造 南=砂岩 中央=廃墟）
  const bio = BIOMES[b.region || 'center'] || BIOMES.center;
  rect(x, y, b.w, b.h, bio.wall); // 壁
  // レンガ模様とひび・蔦
  for (let fy = y + 12; fy < y + b.h - 8; fy += 26) rect(x + 4, fy, b.w - 8, 2, 'rgba(40,32,26,.28)');
  for (let i = 0; i < 6; i++) {
    const cx = x + 14 + hash(b.seed + i + 200) * (b.w - 28);
    rect(cx, y + 10 + hash(b.seed + i + 210) * 30, 3, 26 + hash(b.seed + i) * 30, 'rgba(30,24,20,.5)');
  }
  for (let i = 0; i < 5; i++) {
    circle(x + 10 + hash(b.seed + i + 300) * (b.w - 20), y + b.h - 12 - hash(b.seed + i + 310) * 46,
      6 + hash(b.seed + i) * 6, 'rgba(62,110,52,.65)');
  }
  rect(x + 10, y + 10, b.w - 20, b.h - 20, bio.roof); // 屋根
  for (let fy = y + 18; fy < y + b.h - 14; fy += 24) rect(x + 12, fy, b.w - 24, 3, 'rgba(52,42,34,.4)'); // 瓦
  for (let i = 0; i < 4; i++) {
    const hx = x + 16 + hash(b.seed + i) * (b.w - 40);
    const hy = y + 16 + hash(b.seed + i + 50) * (b.h - 40);
    rect(hx, hy, 14 + hash(b.seed + i + 9) * 26, 5, 'rgba(30,26,22,.55)');
  }
  rect(x + 10, y + 10, b.w - 20, 6, 'rgba(255,255,255,.08)');
  if (b.region === 'north') { // 雪の積もった屋根と軒
    for (let i = 0; i < 5; i++) circle(x + 24 + hash(b.seed + i + 500) * (b.w - 48),
      y + 22 + hash(b.seed + i + 510) * (b.h - 60), 16 + hash(b.seed + i) * 14, 'rgba(255,255,255,.85)');
    rect(x - 4, y + b.h - 4, b.w + 8, 10, 'rgba(240,248,255,.9)');
  }
  if (b.region === 'south') { // 砂の吹きだまり
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = 'rgba(232,200,140,.8)';
      ctx.beginPath(); ctx.ellipse(x + 30 + hash(b.seed + i + 600) * (b.w - 60), y + b.h + 8,
        42, 11, 0, 0, Math.PI * 2); ctx.fill();
    }
  }
  if (b.region === 'west') { // 木造の柱と蔦
    for (let i = 0; i < 5; i++) rect(x + 14 + i * ((b.w - 28) / 4), y + 8, 7, b.h - 16, 'rgba(70,48,28,.55)');
  }
  // 窓（割れた窓・枠）
  for (let i = 0; i < 4; i++) {
    const wx = x + 24 + i * ((b.w - 60) / 3);
    if (Math.abs(wx + 10 - b.x) < 42) continue; // 扉の上は空ける
    rect(wx - 2, y + b.h - 36, 24, 20, bio.trim);
    rect(wx, y + b.h - 34, 20, 16, hash(b.seed + i + 99) > 0.4 ? '#2c3844' : '#14181d');
    rect(wx + 9, y + b.h - 34, 2, 16, bio.trim);
    if (hash(b.seed + i + 120) > 0.55) { ctx.strokeStyle = 'rgba(200,220,235,.6)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(wx + 2, y + b.h - 20); ctx.lineTo(wx + 12, y + b.h - 30); ctx.lineTo(wx + 18, y + b.h - 22); ctx.stroke(); }
  }
  // ドア（南中央・分かりやすく）
  const dx = b.x - 17, dy = y + b.h - 46;
  rect(dx - 5, dy - 6, 44, 52, '#3e2f22');
  rect(dx, dy, 34, 46, bio.door);
  rect(dx + 4, dy + 4, 26, 16, '#8a5a34');
  rect(dx + 4, dy + 25, 26, 16, '#6e4526');
  circle(dx + 27, dy + 26, 3.5, '#e6c34a');
  rect(b.x - 34, y + b.h + 2, 68, 10, '#7a756f'); // 玄関ステップ
  // 瓦礫
  for (let i = 0; i < 3; i++) {
    circle(x + 12 + hash(b.seed + i + 400) * (b.w - 24), y + b.h + 10 + hash(b.seed + i + 410) * 14,
      5 + hash(b.seed + i) * 6, '#6a655e');
  }
}

function drawCar(c, searched) {
  ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.rot);
  rect(-44, -20, 96, 48, 'rgba(0,0,0,.3)');
  rect(-48, -24, 96, 48, c.color);
  rect(-48, -24, 96, 8, 'rgba(255,255,255,.12)');
  rect(-22, -18, 42, 36, '#263238'); // 窓
  rect(-18, -14, 16, 28, '#37474f');
  rect(30, -18, 12, 10, '#cfd8dc'); rect(30, 8, 12, 10, '#b0bec5'); // ライト
  for (const [wx, wy] of [[-32, -27], [30, -27], [-32, 20], [30, 20]]) circle(wx, wy, 10, '#1c1c1c');
  // 錆・破損
  for (let i = 0; i < 3; i++) rect(-44 + hash(c.seed + i) * 84, -20 + hash(c.seed + i + 7) * 36, 10, 5, 'rgba(120,70,40,.7)');
  if (searched) rect(-6, -26, 12, 52, 'rgba(0,0,0,.35)');
  ctx.restore();
}
function drawResource(r, down) {
  if (down) {
    if (r.kind === 'tree') drawSprite('stump', r.x, r.y + 18, 52, false);
    return;
  }
  shadow(r.x, r.y + 20, 22);
  const region = biomeAt(r.x, r.y);
  if (r.kind === 'cactus') { drawCactus(r.x, r.y + 24, 84); return; }
  if (r.kind === 'tree') {
    if (region === 'south') { // 枯れた木
      drawSprite('stump', r.x, r.y + 24, 56, false);
      ctx.strokeStyle = '#7a6248'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(r.x, r.y - 6); ctx.lineTo(r.x - 34, r.y - 52);
      ctx.moveTo(r.x, r.y - 12); ctx.lineTo(r.x + 30, r.y - 64);
      ctx.moveTo(r.x, r.y - 4); ctx.lineTo(r.x + 4, r.y - 78); ctx.stroke();
    } else {
      drawSprite('tree', r.x, r.y + 30, 138, false);
      if (region === 'north') { // 雪をかぶった松
        circle(r.x, r.y - 96, 17, 'rgba(255,255,255,.9)');
        circle(r.x - 18, r.y - 58, 15, 'rgba(255,255,255,.85)');
        circle(r.x + 18, r.y - 58, 15, 'rgba(255,255,255,.85)');
        circle(r.x, r.y - 24, 22, 'rgba(255,255,255,.75)');
      }
    }
  }
  else if (r.kind === 'rock') {
    drawSprite('rock', r.x, r.y + 22, 66, false);
    if (region === 'north') circle(r.x, r.y - 16, 20, 'rgba(255,255,255,.8)');
    if (region === 'south') circle(r.x, r.y + 14, 26, 'rgba(232,200,140,.55)');
  }
  else if (r.kind === 'berry') {
    drawSprite('berry', r.x, r.y + 20, 58, false);
    if (region === 'north') circle(r.x, r.y - 14, 18, 'rgba(255,255,255,.8)');
  }
}
function drawStructure(s) {
  const horiz = s.w >= s.h;
  if (s.kind === 'stonewall') {
    // 石積みの壁（新規描画）。縦向きは90度回転して描く
    ctx.save(); ctx.translate(s.x, s.y); if (!horiz) ctx.rotate(Math.PI / 2);
    const W = (horiz ? s.w : s.h) + 30, H = 72;
    rect(-W / 2, -H / 2, W, H, '#6f6f72');
    const rows = 4, bh = H / rows;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * 22;
      for (let bx = -W / 2 - 22 + off; bx < W / 2; bx += 44) {
        const shade = ['#7d7d80', '#8a8a8d', '#747478', '#838387'][(r * 3 + Math.round((bx + W / 2) / 44)) % 4];
        rect(Math.max(bx, -W / 2) + 2, -H / 2 + r * bh + 2, Math.min(40, W / 2 - bx - 2), bh - 4, shade);
        rect(Math.max(bx, -W / 2) + 4, -H / 2 + r * bh + 3, 12, 3, 'rgba(255,255,255,.18)');
      }
    }
    ctx.strokeStyle = '#4c4c4f'; ctx.lineWidth = 3; ctx.strokeRect(-W / 2, -H / 2, W, H);
    rect(-W / 2, -H / 2, W, 6, '#9a9a9d');
    ctx.restore();
  } else if (s.kind === 'wall' || s.kind === 'gate') {
    // 参考画像の木の壁/門。縦向きは90度回転
    if (horiz) drawSpriteBox(s.kind, s.x, s.y - 8, s.w + 26, 74, false);
    else drawSpriteBox(s.kind, s.x, s.y, s.h + 26, 74, true);
  } else if (s.kind === 'spike') {
    if (horiz) drawSpriteBox('spike', s.x, s.y - 6, s.w + 30, 72, false);
    else drawSpriteBox('spike', s.x, s.y, s.h + 30, 72, true);
  } else if (s.kind === 'turret') {
    shadow(s.x, s.y + 18, 26);
    drawSprite('turret', s.x, s.y + 26, 78, false);
  } else if (s.kind === 'campfire') {
    const fl = 1 + Math.sin(performance.now() / 140 + s.id) * 0.05;
    drawSprite('campfire', s.x, s.y + 24, 72 * fl, false);
  }
  if (s.hp < s.maxHp && s.kind !== 'campfire') {
    rect(s.x - 24, s.y - 58, 48, 5, 'rgba(0,0,0,.6)');
    rect(s.x - 24, s.y - 58, 48 * Math.max(0, s.hp / s.maxHp), 5, '#a1887f');
  }
}

const LIGHT_CACHE = {};
function lightSprite(color) {
  // 軽量化: 放射グラデーションを色ごとに一度だけ作って使い回す
  if (LIGHT_CACHE[color]) return LIGHT_CACHE[color];
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, color); grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  LIGHT_CACHE[color] = c;
  return c;
}

// ---------- メイン描画 ----------
function interpPos(key, cur) {
  const prev = prevEntities.get(key);
  if (!prev || !prevStateTime) return { x: cur.x, y: cur.y };
  const span = Math.max(1, stateTime - prevStateTime);
  const alpha = Math.min(1, (performance.now() - stateTime) / span + 0.0);
  const a = Math.min(1, alpha + 0.55); // 少し先行させて遅延感を減らす
  return { x: prev.x + (cur.x - prev.x) * a, y: prev.y + (cur.y - prev.y) * a };
}

function draw() {
  requestAnimationFrame(draw);
  if (!world || !state) return;
  const p = me(); if (!p) return;
  const now = performance.now();
  const cssW = Number(canvas.dataset.cssW) || wrap.clientWidth;
  const cssH = Number(canvas.dataset.cssH) || wrap.clientHeight;
  const dpr = Number(canvas.dataset.dpr) || 1;
  const zoom = Math.max(0.6, Math.min(1.25, cssH / 760));
  const myPos = interpPos('p' + p.id, p);
  const camX = myPos.x - cssW / zoom / 2, camY = myPos.y - cssH / zoom / 2;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;
  // 地面（地域ごとに色が違う。街の外は暗い荒野）
  ctx.fillStyle = '#2c3a28'; ctx.fillRect(0, 0, cssW, cssH);
  ctx.save();
  ctx.scale(zoom, zoom);
  ctx.translate(-camX, -camY);
  const viewL = camX - 80, viewT = camY - 80, viewR = camX + cssW / zoom + 80, viewB = camY + cssH / zoom + 80;
  const inView = (x, y, m = 160) => x > viewL - m && x < viewR + m && y > viewT - m && y < viewB + m;
  // 街ごとの地面（北=雪原 西=森林 南=砂漠 中央=廃墟の街）
  for (const t of world.towns || []) {
    if (t.ox + t.w < viewL || t.ox > viewR || t.oy + t.h < viewT || t.oy > viewB) continue;
    ctx.fillStyle = (BIOMES[t.key] || BIOMES.center).ground;
    ctx.fillRect(t.ox, t.oy, t.w, t.h); // townGround
  }

  // 草のまだら
  const tile = 280;
  for (let gx = Math.floor(viewL / tile); gx * tile < viewR; gx++) {
    for (let gy = Math.floor(viewT / tile); gy * tile < viewB; gy++) {
      const h = hash(gx * 31 + gy * 57);
      ctx.fillStyle = h > 0.5 ? 'rgba(255,255,220,.045)' : 'rgba(0,40,0,.09)';
      ctx.fillRect(gx * tile, gy * tile, tile, tile);
      if (h > 0.8) { ctx.fillStyle = 'rgba(20,50,20,.5)';
        for (let i = 0; i < 3; i++) ctx.fillRect(gx * tile + hash(gx + gy + i) * 240, gy * tile + hash(gy + i * 3) * 240, 4, 12); }
    }
  }
  // マップ境界
  ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 10;
  ctx.strokeRect(0, 0, world.w, world.h);
  // 道路
  for (const r of world.roads || []) {
    if (r.x + r.w < viewL || r.x > viewR || r.y + r.h < viewT || r.y > viewB) continue;
    ctx.fillStyle = (BIOMES[biomeAt(r.x + r.w / 2, r.y + r.h / 2)] || BIOMES.center).road;
    ctx.fillRect(r.x, r.y, r.w, r.h);
  }
  ctx.fillStyle = 'rgba(230,195,74,.5)';
  for (const r of world.roads || []) {
    if (r.x + r.w < viewL || r.x > viewR || r.y + r.h < viewT || r.y > viewB) continue;
    if (r.w > r.h) for (let x = Math.max(r.x + 40, Math.floor(viewL / 130) * 130); x < Math.min(r.x + r.w, viewR); x += 130) ctx.fillRect(x, r.y + r.h / 2 - 3, 62, 6);
    else for (let y = Math.max(r.y + 40, Math.floor(viewT / 130) * 130); y < Math.min(r.y + r.h, viewB); y += 130) ctx.fillRect(r.x + r.w / 2 - 3, y, 6, 62);
  }
  // 街の名前（中心付近に表示）
  for (const t of world.towns || []) {
    const cx = t.ox + t.w / 2, cy = t.oy + 220;
    if (!inView(cx, cy, 400)) continue;
    ctx.font = 'bold 34px sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    const label = t.mult > 1 ? `${t.name}（ゾンビ×${t.mult}）` : t.name;
    ctx.fillRect(cx - 190, cy - 42, 380, 52);
    ctx.fillStyle = '#ffe082'; ctx.fillText(label, cx, cy - 6);
  }
  // 広場
  const plaza = world.plaza;
  const plazaInView = inView(plaza.x, plaza.y, plaza.r + 120);
  if (plazaInView) {
  circle(plaza.x, plaza.y, plaza.r, '#55504e');
  circle(plaza.x, plaza.y, plaza.r - 26, '#5f5957');
  ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 3;
  for (let r = 150; r < plaza.r; r += 110) { ctx.beginPath(); ctx.arc(plaza.x, plaza.y, r, 0, Math.PI * 2); ctx.stroke(); }
  for (let i = 0; i < 16; i++) { // 石畳のひび
    const a = hash(i * 7) * Math.PI * 2, r = 130 + hash(i * 13) * (plaza.r - 170);
    rect(plaza.x + Math.cos(a) * r, plaza.y + Math.sin(a) * r, 22, 4, 'rgba(0,0,0,.3)');
  }
  } // plaza地面
  // 装飾（広場・各地域。画面内だけ描く）
  for (const d of world.decor) {
    if (!inView(d.x, d.y)) continue;
    if (d.kind === 'pillar') {
      rect(d.x - 17, d.y - 64, 34, 78, '#8a8580'); rect(d.x - 22, d.y - 74, 44, 12, '#9a958f');
      rect(d.x - 22, d.y + 8, 44, 10, '#7a756f');
      rect(d.x - 10, d.y - 58, 5, 64, 'rgba(0,0,0,.18)');
    } else if (d.kind === 'lamp') {
      rect(d.x - 3, d.y - 58, 6, 62, '#333');
      const fl = Math.sin(now / 160 + d.seed) * 2;
      circle(d.x, d.y - 66 + fl, 11, 'rgba(105,240,90,.35)');
      circle(d.x, d.y - 66 + fl, 6, '#69f05a');
    } else if (d.kind === 'bones') {
      circle(d.x, d.y, 9, '#e8e2d4'); circle(d.x - 3, d.y - 1, 2.5, '#222'); circle(d.x + 3, d.y - 1, 2.5, '#222');
      rect(d.x + 10, d.y + 4, 22, 4, '#ddd5c2'); rect(d.x - 26, d.y + 8, 18, 4, '#ddd5c2');
    } else if (d.kind === 'snow') {
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      ctx.beginPath(); ctx.ellipse(d.x, d.y, 46, 17, hash(d.seed), 0, Math.PI * 2); ctx.fill();
      circle(d.x - 14, d.y - 6, 13, 'rgba(255,255,255,.9)');
    } else if (d.kind === 'bush') {
      circle(d.x - 16, d.y + 4, 19, '#24512a'); circle(d.x + 16, d.y + 4, 19, '#2c6034');
      circle(d.x, d.y - 10, 21, '#35703c');
    } else if (d.kind === 'cactusDecor') {
      drawCactus(d.x, d.y + 20, 58);
    } else if (d.kind === 'poison') {
      ctx.fillStyle = 'rgba(90,200,60,.4)';
      ctx.beginPath(); ctx.ellipse(d.x, d.y, 44, 20, hash(d.seed), 0, Math.PI * 2); ctx.fill();
      circle(d.x - 12, d.y - 4, 5, 'rgba(160,255,120,.6)');
    }
  }
  // 噴水
  if (plazaInView) {
  circle(plaza.x, plaza.y, 98, '#7a756f');
  circle(plaza.x, plaza.y, 84, '#3d6b7a');
  circle(plaza.x, plaza.y, 70, '#4a8296');
  rect(plaza.x - 12, plaza.y - 58, 24, 58, '#8a8580');
  circle(plaza.x, plaza.y - 62, 16, '#9a958f');
  for (let i = 0; i < 6; i++) {
    const a = now / 700 + i;
    circle(plaza.x + Math.cos(a) * 46, plaza.y + Math.sin(a) * 30, 4, 'rgba(200,240,255,.7)');
  }
  } // plazaInView

  if (!cachedSets || cachedSetsAt !== stateTime) {
    cachedSetsAt = stateTime;
    cachedSets = { searched: new Set(state.searched || []),
      lootTaken: new Set(state.lootTaken || []), resDown: new Set(state.resDown || []) };
  }
  const searchedSet = cachedSets.searched, lootTakenSet = cachedSets.lootTaken, resDownSet = cachedSets.resDown;
  for (const b of world.buildings) if (inView(b.x, b.y, 320)) drawBuilding(b, searchedSet.has(b.id), lootTakenSet);
  for (const c of world.cars) if (inView(c.x, c.y)) drawCar(c, searchedSet.has(c.id));
  for (const r of world.resources) if (inView(r.x, r.y)) drawResource(r, resDownSet.has(r.id));
  for (const s of state.structures) if (inView(s.x, s.y)) drawStructure(s);

  // 拠点コア
  const base = world.base;
  if (inView(base.x, base.y, 220)) {
  shadow(base.x, base.y + 16, 52);
  rect(base.x - 44, base.y - 6, 88, 30, '#5d4a68');
  rect(base.x - 36, base.y - 18, 72, 14, '#6e5a7c');
  const pulse = 0.75 + Math.sin(now / 300) * 0.25;
  ctx.fillStyle = `rgba(186,104,200,${pulse})`;
  ctx.beginPath(); ctx.moveTo(base.x, base.y - 92); ctx.lineTo(base.x + 24, base.y - 40);
  ctx.lineTo(base.x, base.y - 14); ctx.lineTo(base.x - 24, base.y - 40); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(243,229,245,.9)';
  ctx.beginPath(); ctx.moveTo(base.x, base.y - 78); ctx.lineTo(base.x + 11, base.y - 42);
  ctx.lineTo(base.x, base.y - 24); ctx.lineTo(base.x - 11, base.y - 42); ctx.closePath(); ctx.fill();
  ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(base.x - 42, base.y + 30, 84, 20);
  ctx.fillStyle = '#e1bee7'; ctx.fillText('拠点コア', base.x, base.y + 45);
  }
  if (inView(world.merchant.x, world.merchant.y, 200)) drawMerchant(world.merchant.x, world.merchant.y, now);

  // ドロップ
  const dropIcon = { ammo: '🔸', food: '🍖', drink: '🥤', medkit: '🩹', rifle2: '🔫', rifle3: '🔫', rifle4: '🔫', shotgun: '💥' };
  for (const d of state.drops) {
    if (!inView(d.x, d.y)) continue;
    const bobY = Math.sin(now / 300 + d.id) * 3;
    circle(d.x, d.y + 8, 13, 'rgba(0,0,0,.3)');
    ctx.font = '20px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(dropIcon[d.kind] || '❓', d.x, d.y + 4 + bobY);
  }

  // 建築プレビュー
  if (buildKind && !p.dead) {
    const aim = currentAim(p);
    const bx = p.x + Math.cos(aim) * 78, by = p.y + Math.sin(aim) * 78;
    const horiz = !buildVertical;
    const bw = buildKind === 'campfire' || buildKind === 'turret' ? 52 : (horiz ? 96 : 34);
    const bh = buildKind === 'campfire' || buildKind === 'turret' ? 52 : (horiz ? 34 : 96);
    ctx.fillStyle = 'rgba(230,195,74,.35)';
    ctx.fillRect(bx - bw / 2, by - bh / 2, bw, bh);
    ctx.strokeStyle = '#e6c34a'; ctx.lineWidth = 2;
    ctx.strokeRect(bx - bw / 2, by - bh / 2, bw, bh);
  }

  // キャラクター（y順）
  const chars = [];
  for (const e of state.enemies) chars.push({ kind: e.kind, e, pos: interpPos('e' + e.id, e) });
  for (const pl of state.players) chars.push({ kind: 'player', e: pl, pos: interpPos('p' + pl.id, pl) });
  chars.sort((a, b) => a.pos.y - b.pos.y);
  for (const c of chars) {
    if (!inView(c.pos.x, c.pos.y, 260)) continue;
    if (c.kind === 'player') drawPlayer(c.e, c.pos.x, c.pos.y, now);
    else if (c.kind === 'zombie') drawZombie(c.e, c.pos.x, c.pos.y);
    else if (c.kind === 'skeleton') drawSkeleton(c.e, c.pos.x, c.pos.y);
    else if (c.kind === 'boss') drawBoss(c.e, c.pos.x, c.pos.y, now);
  }

  // FX
  fxList = fxList.filter((fx) => now - fx.born < 900);
  for (const fx of fxList) {
    const age = (now - fx.born) / 1000;
    if (fx.type === 'shot') {
      ctx.strokeStyle = `rgba(255,235,150,${Math.max(0, 0.9 - age * 4)})`;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(fx.x, fx.y - 8); ctx.lineTo(fx.x2, fx.y2 - 8); ctx.stroke();
    } else if (fx.type === 'swing') {
      ctx.strokeStyle = `rgba(255,255,255,${Math.max(0, 0.75 - age * 3)})`;
      ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(fx.x, fx.y - 8, fx.weapon === 'axe' ? 74 : 62, fx.aim - 0.9 + age * 3, fx.aim + 0.2 + age * 3); ctx.stroke();
    } else if (fx.type === 'shockwave') {
      ctx.strokeStyle = `rgba(124,252,0,${Math.max(0, 0.9 - age * 1.4)})`;
      ctx.lineWidth = 10;
      ctx.beginPath(); ctx.arc(fx.x, fx.y, fx.r * Math.min(1, age * 2.4), 0, Math.PI * 2); ctx.stroke();
    } else if (fx.type === 'bossSwing') {
      ctx.strokeStyle = `rgba(165,214,167,${Math.max(0, 0.8 - age * 2.5)})`;
      ctx.lineWidth = 12;
      ctx.beginPath(); ctx.arc(fx.x, fx.y, 130, fx.aim - 1.1 + age * 3.4, fx.aim + 0.3 + age * 3.4); ctx.stroke();
    } else if (fx.type === 'baseHit') {
      circle(fx.x, fx.y - 40, 60, `rgba(186,104,200,${Math.max(0, 0.4 - age)})`);
    }
  }
  floaters = floaters.filter((f) => now - f.born < 800);
  ctx.font = 'bold 17px sans-serif'; ctx.textAlign = 'center';
  for (const f of floaters) {
    const age = (now - f.born) / 1000;
    ctx.fillStyle = `rgba(255,235,150,${1 - age})`;
    ctx.fillText(f.text, f.x, f.y - age * 42);
  }
  ctx.restore();

  // 夜の暗転
  let dark = 0;
  if (state.phase === 'night') dark = Math.min(0.62, 0.62 * Math.min(1, (state.phaseLen - state.timeLeft) / 6 + 0.25));
  else if (state.timeLeft < 8) dark = 0.35 * (1 - state.timeLeft / 8);
  if (dark > 0.01) {
    ctx.fillStyle = `rgba(8,10,34,${dark})`;
    ctx.fillRect(0, 0, cssW, cssH);
    // 光源
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const lights = [{ x: myPos.x, y: myPos.y, r: 240, c: 'rgba(255,220,150,.20)' },
      { x: base.x, y: base.y, r: 300, c: 'rgba(186,104,200,.18)' }];
    for (const s of state.structures) if (s.kind === 'campfire') lights.push({ x: s.x, y: s.y, r: 210, c: 'rgba(255,160,60,.22)' });
    for (const d of world.decor) if (d.kind === 'lamp') lights.push({ x: d.x, y: d.y, r: 150, c: 'rgba(105,240,90,.16)' });
    for (const L of lights) {
      const sx = (L.x - camX) * zoom, sy = (L.y - camY) * zoom;
      if (sx < -320 || sy < -320 || sx > cssW + 320 || sy > cssH + 320) continue;
      const rr = L.r * zoom;
      ctx.drawImage(lightSprite(L.c), sx - rr, sy - rr, rr * 2, rr * 2);
    }
    ctx.restore();
  }
  if (hurtFlash > 0) {
    ctx.fillStyle = `rgba(220,40,30,${hurtFlash * 0.28})`;
    ctx.fillRect(0, 0, cssW, cssH);
    hurtFlash = Math.max(0, hurtFlash - 0.04);
  }
  // 照準カーソル: PCはマウス位置、スマホはタップ位置／自動照準の敵／向いている方向
  if (!p.dead) {
    const ai = aimInfo(p);
    let cx, cy, locked = false;
    if (ai.mode === 'mouse' || ai.mode === 'tap') { cx = ai.sx; cy = ai.sy; }
    else if (ai.mode === 'enemy' && ai.target) {
      const tp = interpPos('e' + ai.target.id, ai.target);
      cx = (tp.x - camX) * zoom; cy = (tp.y - 20 - camY) * zoom; locked = true;
    } else {
      cx = cssW / 2 + Math.cos(ai.angle) * 92 * zoom;
      cy = cssH / 2 + Math.sin(ai.angle) * 92 * zoom;
    }
    const col = locked ? '#ff5252' : '#ffe082';
    ctx.strokeStyle = 'rgba(0,0,0,.65)'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(cx, cy, 13, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(cx, cy, 13, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 20, cy); ctx.lineTo(cx - 7, cy);
    ctx.moveTo(cx + 7, cy); ctx.lineTo(cx + 20, cy);
    ctx.moveTo(cx, cy - 20); ctx.lineTo(cx, cy - 7);
    ctx.moveTo(cx, cy + 7); ctx.lineTo(cx, cy + 20);
    ctx.stroke();
    ctx.fillStyle = col; ctx.fillRect(cx - 1.5, cy - 1.5, 3, 3);
  }
  // ミニマップは毎フレーム描かず間引く
  if (now - lastMinimapAt > 200) { lastMinimapAt = now; drawMinimap(p); }
}

function drawMinimap(p) {
  const W = minimap.width, H = minimap.height;
  const sx = W / world.w, sy = H / world.h;
  // 軽量化: 街・建物など動かない部分は一度だけ描いて使い回す
  if (!minimapStatic || minimapStaticWorld !== world) {
    minimapStaticWorld = world;
    minimapStatic = document.createElement('canvas');
    minimapStatic.width = W; minimapStatic.height = H;
    const g = minimapStatic.getContext('2d');
    g.fillStyle = 'rgba(30,44,30,.95)'; g.fillRect(0, 0, W, H);
    for (const t of world.towns || []) {
      g.fillStyle = (BIOMES[t.key] || BIOMES.center).map;
      g.fillRect(t.ox * sx, t.oy * sy, t.w * sx, t.h * sy);
      g.strokeStyle = 'rgba(255,255,255,.35)'; g.strokeRect(t.ox * sx, t.oy * sy, t.w * sx, t.h * sy);
      g.font = 'bold 9px sans-serif'; g.textAlign = 'center';
      g.fillStyle = t.key === 'north' || t.key === 'south' ? '#5d4037' : '#ffe082';
      g.fillText(t.mult > 1 ? `${t.name}×${t.mult}` : t.name, (t.ox + t.w / 2) * sx, (t.oy + 300) * sy);
    }
    g.fillStyle = 'rgba(200,200,200,.35)';
    for (const b of world.buildings) g.fillRect(b.x * sx - 1.5, b.y * sy - 1.5, 3, 3);
    g.fillStyle = 'rgba(140,140,140,.8)';
    g.beginPath(); g.arc(world.plaza.x * sx, world.plaza.y * sy, world.plaza.r * sx, 0, Math.PI * 2); g.fill();
    g.font = '9px sans-serif'; g.textAlign = 'center'; g.fillStyle = '#fff';
    g.fillText('広場', world.plaza.x * sx, world.plaza.y * sy - world.plaza.r * sy - 3);
    g.fillStyle = '#ba68c8';
    g.beginPath(); g.arc(world.base.x * sx, world.base.y * sy, 4, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffe082';
    g.beginPath(); g.arc(world.merchant.x * sx, world.merchant.y * sy, 3, 0, Math.PI * 2); g.fill();
  }
  mm.clearRect(0, 0, W, H);
  mm.drawImage(minimapStatic, 0, 0);
  for (const e of state.enemies) {
    if (e.kind !== 'boss') continue;
    mm.fillStyle = '#69f05a';
    mm.beginPath(); mm.arc(e.x * sx, e.y * sy, 5, 0, Math.PI * 2); mm.fill();
    mm.fillStyle = '#10240f'; mm.font = 'bold 8px sans-serif'; mm.textAlign = 'center';
    mm.fillText('王', e.x * sx, e.y * sy + 3);
  }
  for (const pl of state.players) {
    mm.fillStyle = pl.color;
    mm.beginPath(); mm.arc(pl.x * sx, pl.y * sy, pl.id === myId ? 4 : 3.2, 0, Math.PI * 2); mm.fill();
    mm.strokeStyle = '#fff'; mm.lineWidth = 1; mm.stroke();
  }
}

// 入力送信ループ
setInterval(() => {
  if (!ws || ws.readyState !== 1 || !world || !state) return;
  const p = me(); if (!p) return;
  const mv = currentMove();
  send({ t: 'input', dx: +mv.dx.toFixed(2), dy: +mv.dy.toFixed(2),
    aim: +currentAim(p).toFixed(3), dash: !!(keys['shift']) });
  if ((attackHeld || mouse.down) && performance.now() - lastAttackSent > 190) doAttack();
}, 66);

initControlsUI();
applyRotate();
resize();
requestAnimationFrame(draw);

// テスト用フック（サーバー側でTEST_HOOKS=1のときだけ有効）
if (new URLSearchParams(location.search).get('test') === '1') {
  window.__csTest = (action, opts = {}) => send({ t: 'test', action, ...opts });
  window.__csWorld = () => world;
  window.__csState = () => state;
}
