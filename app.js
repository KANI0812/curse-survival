'use strict';
/* カースサバイバル Web版 クライアント（素のCanvas） */
const $ = (id) => document.getElementById(id);
const wrap = $('rotateWrap'), canvas = $('canvas'), ctx = canvas.getContext('2d');
const minimap = $('minimap'), mm = minimap.getContext('2d');

let ws = null, myId = null, roomCode = '', world = null, state = null;
let prevEntities = new Map(), currEntities = new Map(), stateTime = 0, prevStateTime = 0;
let fxList = [], floaters = [];
let keys = {}, mouse = { x: 0, y: 0, down: false, seen: false };
let stick = { active: false, dx: 0, dy: 0, id: null, ox: 0, oy: 0 };
let attackHeld = false, lastAttackSent = 0, lastInputSent = 0;
let buildKind = null, buildVertical = false;
let rotated = localStorage.getItem('cs_rotated') === '1';
let hurtFlash = 0, bannerTimer = null;

const SLOTS = [
  { key: 'knife', icon: '🔪', name: 'ナイフ', label: 'ナイフ（攻撃力10）', weapon: true },
  { key: 'axe', icon: '🪓', name: '斧', label: '斧（攻撃力18）', weapon: true },
  { key: 'rifle', icon: '🔫', name: 'ライフル', label: 'ライフル（攻撃力30）', weapon: true },
  { key: 'food', icon: '🍖', name: '食料', label: '食料（Fで食べる）' },
  { key: 'drink', icon: '🥤', name: '飲み物', label: '飲み物（Fで飲む）' },
  { key: 'medkit', icon: '🩹', name: '回復', label: '回復キット（Fで使う）' },
  { key: 'berry', icon: '🫐', name: 'ベリー', label: 'ベリー（Fで食べる）' },
];
const BUILD_DEFS = [
  { kind: 'wall', name: '木の壁', cost: { wood: 4 } },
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
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.dataset.cssW = w; canvas.dataset.cssH = h; canvas.dataset.dpr = dpr;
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
      world = msg.world; myId = msg.you; roomCode = msg.code;
      $('lobby').classList.add('hidden');
      $('game').classList.remove('hidden');
      $('roomInfo').textContent = `部屋コード: ${roomCode}`;
      resize();
      toast(`部屋コード ${roomCode} を友達に教えてね`);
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

function myName() {
  const n = $('nameInput').value.trim() || 'プレイヤー';
  localStorage.setItem('cs_name', n);
  return n;
}
$('nameInput').value = localStorage.getItem('cs_name') || '';
$('createBtn').onclick = () => { $('lobbyError').textContent = '接続中…'; connect(() => send({ t: 'create', name: myName() })); };
$('soloBtn').onclick = () => { $('lobbyError').textContent = '接続中…'; connect(() => send({ t: 'create', name: myName() })); };
$('joinBtn').onclick = () => {
  const code = $('codeInput').value.trim().toUpperCase();
  if (!code) { $('lobbyError').textContent = '部屋コードを入れてね'; return; }
  $('lobbyError').textContent = '接続中…';
  connect(() => send({ t: 'join', code, name: myName() }));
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
  $('dayInfo').textContent = `${state.day}日目 ${phaseJp} ${mm2}:${ss}`;
  $('baseBar').style.width = `${Math.max(0, state.baseHp / state.baseMaxHp * 100)}%`;
  $('baseNum').textContent = `${state.baseHp}/${state.baseMaxHp}`;
  if (p) {
    $('hpBar').style.width = `${Math.max(0, p.hp)}%`;
    $('hpNum').textContent = `${p.hp}/100`;
    $('hungerBar').style.width = `${p.hunger}%`;
    $('thirstBar').style.width = `${p.thirst}%`;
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
  if (key === 'knife') return p.inv.knife ? '' : 0;
  if (key === 'axe') return p.inv.axe ? '' : 0;
  if (key === 'rifle') return p.inv.rifle ? p.inv.ammo : 0;
  return p.inv[key] || 0;
}
function renderHotbar(p) {
  const bar = $('hotbar');
  if (bar.children.length !== SLOTS.length) {
    bar.innerHTML = '';
    SLOTS.forEach((slot, i) => {
      const btn = document.createElement('button');
      btn.className = 'slot';
      btn.innerHTML = `<div class="icon">${slot.icon}</div><div class="sname">${slot.name}</div><div class="count"></div>`;
      btn.onclick = () => useSlot(i);
      bar.appendChild(btn);
    });
  }
  SLOTS.forEach((slot, i) => {
    const el = bar.children[i];
    const count = slotCount(p, slot.key);
    el.querySelector('.count').textContent = ''; // 所持数は鞄で確認（HUD最小限）
    el.classList.toggle('empty', count === 0);
    el.classList.toggle('selected', p.weapon === slot.key);
  });
  const sel = SLOTS.find((s) => s.key === p.weapon);
  $('selectedName').textContent = buildKind
    ? `建築: ${BUILD_DEFS.find((b) => b.kind === buildKind).name}（${buildVertical ? '縦' : '横'}）攻撃ボタンで設置`
    : (sel ? sel.label : '素手（攻撃力5）');
}
function useSlot(i) {
  const slot = SLOTS[i];
  const p = me(); if (!p) return;
  if (slot.weapon) {
    if (slot.key === 'knife' || p.inv[slot.key]) {
      send({ t: 'select', weapon: p.weapon === slot.key ? 'bare' : slot.key });
    } else toast('まだ持っていない');
  } else {
    send({ t: 'use', item: slot.key });
  }
}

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
function renderBag(p) {
  const names = { knife: '🔪 ナイフ（攻10）', axe: '🪓 斧（攻18）', rifle: '🔫 ライフル（攻30）',
    ammo: '弾薬', food: '🍖 食料', drink: '🥤 飲み物', medkit: '🩹 回復キット',
    wood: '🪵 木材', stone: '🪨 石材', berry: '🫐 ベリー' };
  $('bagList').innerHTML = Object.keys(names).map((k) => {
    const v = p.inv[k];
    const disp = typeof v === 'boolean' ? (v ? '所持' : '未所持') : v;
    const useBtn = ['food', 'drink', 'medkit', 'berry'].includes(k) && v > 0
      ? `<button data-use="${k}">使う</button>` : '';
    return `<div class="bagRow"><span>${names[k]}</span><span>${disp} ${useBtn}</span></div>`;
  }).join('');
  $('bagList').querySelectorAll('[data-use]').forEach((b) => {
    b.onclick = () => send({ t: 'use', item: b.dataset.use });
  });
  $('buildList').innerHTML = BUILD_DEFS.map((b) => {
    const costText = Object.entries(b.cost).map(([k, v]) => `${k === 'wood' ? '木材' : '石材'}${v}`).join(' ');
    const can = Object.entries(b.cost).every(([k, v]) => p.inv[k] >= v);
    return `<div class="buildRow"><span>${b.name}（${costText}）</span>
      <button data-build="${b.kind}" ${can ? '' : 'disabled'}>建てる</button></div>`;
  }).join('');
  $('buildList').querySelectorAll('[data-build]').forEach((b) => {
    b.onclick = () => { buildKind = b.dataset.build; openPanel(null); toast('照準方向に攻撃ボタン/クリックで設置。Rで縦横'); };
  });
}
$('buildRotateBtn').onclick = () => { buildVertical = !buildVertical; toast(buildVertical ? '縦向き' : '横向き'); };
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
  mouse.x = pos.x; mouse.y = pos.y; mouse.seen = true;
});
canvas.addEventListener('pointerdown', (e) => {
  const pos = screenToLocal(e.clientX, e.clientY);
  mouse.x = pos.x; mouse.y = pos.y; mouse.seen = true; mouse.down = true;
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
      const item = p.hp < 55 && p.inv.medkit > 0 ? 'medkit'
        : p.thirst < p.hunger && p.inv.drink > 0 ? 'drink'
        : p.inv.food > 0 ? 'food' : p.inv.berry > 0 ? 'berry' : 'drink';
      send({ t: 'use', item });
    }
  }
  if (e.key.toLowerCase() === 'q') send({ t: 'select', weapon: 'bare' });
  if (e.key.toLowerCase() === 'r') { buildVertical = !buildVertical; toast(buildVertical ? '建築: 縦向き' : '建築: 横向き'); }
  if (e.key.toLowerCase() === 'c') { buildKind = buildKind ? null : 'wall'; toast(buildKind ? '建築モード（壁）。もう一度Cで解除' : '建築モード解除'); }
  if (e.key === 'Tab' || e.key.toLowerCase() === 'b') {
    e.preventDefault();
    openPanel($('bagPanel').classList.contains('hidden') ? 'bagPanel' : null);
  }
  const num = parseInt(e.key, 10);
  if (num >= 1 && num <= 7) useSlot(num - 1);
  if (num === 0) send({ t: 'select', weapon: 'bare' });
});
window.addEventListener('keyup', (e) => {
  keys[e.key.toLowerCase()] = false;
  if (e.key === ' ') attackHeld = false;
});

// スティック
const stickBase = $('stickBase'), stickKnob = $('stickKnob');
stickBase.addEventListener('pointerdown', (e) => {
  stick.active = true; stick.id = e.pointerId; stick.ox = e.clientX; stick.oy = e.clientY;
  stickBase.setPointerCapture(e.pointerId);
});
stickBase.addEventListener('pointermove', (e) => {
  if (!stick.active || e.pointerId !== stick.id) return;
  let sdx = e.clientX - stick.ox, sdy = e.clientY - stick.oy;
  let dx, dy;
  if (rotated) { dx = sdy; dy = -sdx; } else { dx = sdx; dy = sdy; }
  const len = Math.hypot(dx, dy), max = 46;
  const cl = Math.min(len, max);
  const nx = len > 0 ? dx / len : 0, ny = len > 0 ? dy / len : 0;
  stick.dx = nx * (cl / max); stick.dy = ny * (cl / max);
  stickKnob.style.transform = `translate(calc(-50% + ${nx * cl}px), calc(-50% + ${ny * cl}px))`;
});
const stickEnd = (e) => {
  if (e.pointerId !== stick.id) return;
  stick.active = false; stick.dx = 0; stick.dy = 0;
  stickKnob.style.transform = 'translate(-50%,-50%)';
};
stickBase.addEventListener('pointerup', stickEnd);
stickBase.addEventListener('pointercancel', stickEnd);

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
  let dx = stick.dx, dy = stick.dy;
  if (keys['a'] || keys['arrowleft']) dx -= 1;
  if (keys['d'] || keys['arrowright']) dx += 1;
  if (keys['w'] || keys['arrowup']) dy -= 1;
  if (keys['s'] || keys['arrowdown']) dy += 1;
  const len = Math.hypot(dx, dy);
  if (len > 1) { dx /= len; dy /= len; }
  return { dx, dy };
}
function currentAim(p) {
  if (mouse.seen && !stick.active) {
    const cssW = Number(canvas.dataset.cssW) || 800, cssH = Number(canvas.dataset.cssH) || 450;
    return Math.atan2(mouse.y - cssH / 2, mouse.x - cssW / 2);
  }
  // タッチ: 近くの敵へ自動照準、なければ移動方向
  if (state) {
    let best = null, bestD = 560;
    for (const e of state.enemies) {
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d < bestD) { best = e; bestD = d; }
    }
    if (best) return Math.atan2(best.y - p.y, best.x - p.x);
  }
  const mv = currentMove();
  if (Math.hypot(mv.dx, mv.dy) > 0.1) return Math.atan2(mv.dy, mv.dx);
  return p.aim || 0;
}
function doAttack() {
  const p = me(); if (!p || p.dead) return;
  if (buildKind) {
    send({ t: 'build', kind: buildKind, vertical: buildVertical });
    return;
  }
  send({ t: 'attack' });
  lastAttackSent = performance.now();
}

// ---------- 描画ヘルパー ----------
function hash(n) { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); }
function rect(x, y, w, h, color) { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); }
function circle(x, y, r, color) { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }

function drawPlayer(p, x, y, t) {
  const bob = p.moving ? Math.abs(Math.sin(p.walk)) * 3 : 0;
  const legSwing = p.moving ? Math.sin(p.walk) * 7 : 0;
  const aim = p.aim;
  const back = Math.sin(aim) < -0.55, front = Math.sin(aim) > 0.55;
  const flip = Math.cos(aim) < 0 ? -1 : 1;
  circle(x, y + 22, 17, 'rgba(0,0,0,.3)');
  ctx.save(); ctx.translate(x, y - bob); ctx.scale(flip, 1);
  // 脚
  rect(-11 + legSwing * 0.4, 8, 9, 15, '#3a3f4a'); rect(3 - legSwing * 0.4, 8, 9, 15, '#333845');
  rect(-12 + legSwing * 0.4, 21, 11, 5, '#5a3d26'); rect(2 - legSwing * 0.4, 21, 11, 5, '#5a3d26');
  // リュック（背面/横）
  if (back || !front) { rect(-17, -16, 13, 24, '#7a5230'); rect(-15, -12, 9, 8, '#8d6238'); rect(-15, 0, 9, 6, '#66452a'); }
  // 胴（茶ジャケット＋白シャツ）
  rect(-13, -18, 26, 28, '#8a5a34');
  if (front) { rect(-5, -18, 10, 26, '#e8e2d4'); rect(-13, -18, 6, 28, '#7a4e2c'); rect(7, -18, 6, 28, '#7a4e2c'); }
  if (back) { rect(-11, -16, 22, 24, '#7a5230'); rect(-8, -12, 16, 10, '#8d6238'); }
  rect(-13, 6, 26, 4, '#4a3421'); // ベルト
  rect(-2, 6, 5, 4, '#c9a227'); // バックル
  if (front) { rect(-1, -18, 2, 24, '#5d4228'); rect(-11, 0, 7, 6, '#7a4e2c'); rect(5, 0, 7, 6, '#7a4e2c'); }
  rect(-9, -19, 18, 5, p.color); rect(5, -15, 5, 10, p.color); // 色マフラー（見分け用）
  // 腕
  rect(-18, -14, 7, 18, '#7a4e2c'); rect(11, -14, 7, 18, '#7a4e2c');
  circle(-14, 6, 4, '#e8b98d'); circle(14, 6, 4, '#e8b98d');
  // 頭
  rect(-10, -36, 20, 19, back ? '#6b4a2f' : '#eec39b');
  if (front) { rect(-7, -30, 5, 2, '#5d4228'); rect(2, -30, 5, 2, '#5d4228');
    rect(-6, -27, 3, 4, '#222'); rect(3, -27, 3, 4, '#222');
    rect(-5, -26, 1, 1, '#fff'); rect(4, -26, 1, 1, '#fff');
    rect(-1, -24, 2, 3, '#d9a06b'); rect(-2, -20, 5, 2, '#b97f56');
    circle(-10, -25, 3, '#e8b98d'); circle(10, -25, 3, '#e8b98d'); }
  if (!front && !back) { rect(3, -30, 5, 2, '#5d4228'); rect(4, -27, 3, 4, '#222'); rect(8, -23, 3, 2, '#d9a06b'); }
  // ニット帽
  rect(-11, -42, 22, 10, '#6e4f30'); rect(-11, -34, 22, 4, '#5d4228');
  for (let i = -9; i < 10; i += 3) rect(i, -42, 1.5, 8, '#7d5a38');
  circle(0, -44, 4, '#8a6a44'); // ポンポン
  rect(-11, -34, 22, 1.5, '#4e3820');
  ctx.restore();
  // 武器（照準方向）
  if (p.weapon && p.weapon !== 'bare') {
    ctx.save(); ctx.translate(x, y - 6 - bob); ctx.rotate(aim);
    if (p.weapon === 'knife') { rect(14, -2, 10, 4, '#5a3d26'); rect(24, -3, 18, 6, '#cfd8dc'); rect(40, -1, 6, 2, '#eceff1'); }
    if (p.weapon === 'axe') { rect(12, -2, 30, 5, '#7a5230'); rect(34, -12, 12, 24, '#90a4ae'); rect(42, -9, 5, 18, '#cfd8dc'); }
    if (p.weapon === 'rifle') { rect(8, -3, 46, 7, '#4e342e'); rect(48, -2, 20, 4, '#263238'); rect(18, 3, 8, 9, '#37474f'); }
    ctx.restore();
  }
  // 名前と色マーカー
  ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(0,0,0,.55)';
  const tw = ctx.measureText(p.name).width + 14;
  ctx.fillRect(x - tw / 2, y - 66, tw, 18);
  ctx.fillStyle = p.color; ctx.fillText(p.name, x, y - 52);
  if (p.id === myId) { ctx.fillStyle = '#ffe082'; ctx.beginPath();
    ctx.moveTo(x - 6, y - 76); ctx.lineTo(x + 6, y - 76); ctx.lineTo(x, y - 68); ctx.fill(); }
  if (p.hp < 100) { rect(x - 20, y - 48, 40, 5, 'rgba(0,0,0,.6)'); rect(x - 20, y - 48, 40 * Math.max(0, p.hp) / 100, 5, '#66bb6a'); }
  if (p.hurt) circle(x, y - 8, 30, 'rgba(255,60,40,.25)');
  if (p.dead) { ctx.fillStyle = '#fff'; ctx.font = 'bold 16px sans-serif'; ctx.fillText('倒れている…', x, y - 40); }
}
function drawZombie(e, x, y) {
  const bob = Math.abs(Math.sin(e.walk)) * 2.5;
  const legSwing = Math.sin(e.walk) * 6;
  circle(x, y + 22, 17, 'rgba(0,0,0,.3)');
  ctx.save(); ctx.translate(x, y - bob);
  rect(-11 + legSwing * 0.4, 8, 9, 15, '#3d4450'); rect(3 - legSwing * 0.4, 8, 9, 15, '#353c46');
  rect(-13, -18, 26, 28, '#6d5b43'); // 破れた服
  rect(-13, -6, 9, 12, '#5d4e39'); rect(5, -14, 8, 10, '#7fae56'); // 破れから見える肌
  rect(-4, -18, 8, 20, '#5d4e39');
  ctx.restore();
  // 前へ伸ばす腕（照準方向）
  ctx.save(); ctx.translate(x, y - 10 - bob); ctx.rotate(e.aim);
  rect(8, -13, 26, 8, '#7fae56'); rect(8, 6, 26, 8, '#74a04e');
  rect(32, -14, 7, 10, '#8fbf63'); rect(32, 5, 7, 10, '#8fbf63');
  ctx.restore();
  ctx.save(); ctx.translate(x, y - bob);
  rect(-11, -38, 22, 21, '#8fbf63'); // 緑の頭
  rect(-11, -38, 22, 6, '#7fae56');
  rect(-7, -28, 4, 4, '#f5e663'); rect(4, -28, 4, 4, '#f5e663'); // 目
  rect(-4, -21, 9, 3, '#3e2723'); // 口
  rect(-2, -21, 2, 4, '#e8e2d4'); rect(3, -21, 2, 4, '#e8e2d4');
  rect(6, -34, 5, 8, '#c62828'); // 傷
  for (let i = 0; i < 3; i++) rect(5 + i * 3, -32 + i * 2, 4, 1.5, '#37474f'); // 縫い目
  rect(-11, -40, 8, 4, '#4e5d3a'); rect(2, -41, 7, 4, '#435233'); // 髪の残り
  circle(-11, -27, 3, '#7fae56'); circle(11, -27, 3, '#7fae56'); // 耳
  rect(-12, 21, 12, 5, '#2e2a26'); rect(2, 21, 12, 5, '#2e2a26'); // 靴
  ctx.restore();
  enemyHpBar(e, x, y);
  if (e.hurt) circle(x, y - 8, 30, 'rgba(255,60,40,.3)');
}
function drawSkeleton(e, x, y) {
  const bob = Math.abs(Math.sin(e.walk)) * 2.5;
  const legSwing = Math.sin(e.walk) * 6;
  circle(x, y + 22, 15, 'rgba(0,0,0,.3)');
  ctx.save(); ctx.translate(x, y - bob);
  rect(-10 + legSwing * 0.4, 8, 6, 15, '#e8e2d4'); rect(4 - legSwing * 0.4, 8, 6, 15, '#ddd5c2');
  // 肋骨
  rect(-3, -18, 6, 26, '#e8e2d4');
  for (let i = 0; i < 4; i++) { rect(-12, -16 + i * 6, 24, 3, '#e8e2d4'); }
  // 腕と骨の武器
  rect(-17, -14, 5, 18, '#e8e2d4'); rect(12, -14, 5, 18, '#ddd5c2');
  ctx.restore();
  ctx.save(); ctx.translate(x + 14, y - 2 - bob); ctx.rotate(e.aim + 0.7);
  rect(0, -3, 30, 6, '#f2ecd9'); circle(32, -4, 6, '#f2ecd9'); circle(32, 4, 6, '#f2ecd9');
  ctx.restore();
  ctx.save(); ctx.translate(x, y - bob);
  rect(-10, -38, 20, 20, '#f2ecd9'); // 頭蓋骨
  rect(-6, -30, 5, 6, '#1a1a1a'); rect(2, -30, 5, 6, '#1a1a1a'); // 眼窩
  rect(-1, -23, 3, 4, '#1a1a1a');
  for (let i = -6; i < 7; i += 3) rect(i, -19, 2, 4, '#cfc7ae'); // 歯
  rect(-8, -37, 6, 1.5, '#b8ae94'); rect(4, -35, 5, 1.5, '#b8ae94'); // ひび
  rect(-11, 6, 22, 6, '#ddd5c2'); circle(-6, 9, 3, '#1a1a1a'); circle(6, 9, 3, '#1a1a1a'); // 骨盤
  ctx.restore();
  enemyHpBar(e, x, y);
  if (e.hurt) circle(x, y - 8, 28, 'rgba(255,60,40,.3)');
}
function enemyHpBar(e, x, y) {
  if (e.hp >= e.maxHp) return;
  rect(x - 20, y - 50, 40, 5, 'rgba(0,0,0,.6)');
  rect(x - 20, y - 50, 40 * Math.max(0, e.hp / e.maxHp), 5, '#e53935');
}
function drawBoss(e, x, y, t) {
  const bob = Math.abs(Math.sin(e.walk * 0.7)) * 3;
  circle(x, y + 52, 44, 'rgba(0,0,0,.4)');
  // 衝撃波予告
  if (e.shockTele) {
    ctx.strokeStyle = `rgba(124,252,0,${0.5 + Math.sin(t / 90) * 0.4})`;
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(x, y, 300, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = 'rgba(124,252,0,.07)';
    ctx.beginPath(); ctx.arc(x, y, 300, 0, Math.PI * 2); ctx.fill();
  }
  ctx.save(); ctx.translate(x, y - bob); ctx.scale(2.15, 2.15);
  // マント
  ctx.fillStyle = '#2c2135';
  ctx.beginPath(); ctx.moveTo(-20, -24); ctx.lineTo(-30, 34); ctx.lineTo(-14, 26); ctx.lineTo(-6, 36);
  ctx.lineTo(4, 27); ctx.lineTo(14, 36); ctx.lineTo(28, 30); ctx.lineTo(20, -24); ctx.closePath(); ctx.fill();
  // 脚・腰鎧
  rect(-15, 12, 11, 20, '#5d4a3a'); rect(5, 12, 11, 20, '#544234');
  rect(-17, 30, 14, 5, '#3e3229'); rect(4, 30, 14, 5, '#3e3229');
  rect(-16, 2, 32, 13, '#6b5540'); rect(-4, 4, 8, 8, '#8a6d4f');
  // 肋骨と緑の核
  rect(-13, -24, 26, 28, '#3a2f33');
  for (let i = 0; i < 4; i++) rect(-12, -22 + i * 6, 24, 3, '#d8d0ba');
  const pulse = 0.7 + Math.sin(t / 220) * 0.3;
  circle(0, -9, 6.5, `rgba(105,240,90,${pulse})`);
  circle(0, -9, 3, '#d6ffd0');
  // 鎖
  ctx.strokeStyle = '#9e9e9e'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-18, -26); ctx.quadraticCurveTo(0, -14, 18, -26); ctx.stroke();
  // 肩鎧（棘付き）
  for (const s of [-1, 1]) {
    rect(s * 14 - (s < 0 ? 14 : 0), -32, 16, 15, '#6e5a44');
    rect(s * 14 - (s < 0 ? 12 : 2), -29, 12, 4, '#857052');
    ctx.fillStyle = '#c9b18c';
    ctx.beginPath();
    const bx = s * 20;
    ctx.moveTo(bx - 4, -32); ctx.lineTo(bx, -46); ctx.lineTo(bx + 4, -32); ctx.closePath(); ctx.fill();
    // 腕
    rect(s * 20 - 5, -18, 10, 26, s < 0 ? '#8a6a52' : '#7d6050');
    rect(s * 20 - 6, -8, 12, 10, '#6e5a44'); // 腕鎧
    circle(s * 20, 12, 6, '#a87f63');
  }
  // 頭蓋骨
  rect(-11, -52, 22, 22, '#e6dec8');
  rect(-11, -52, 22, 6, '#d5cbb0');
  circle(-5, -42, 3.4, '#69f05a'); circle(5, -42, 3.4, '#69f05a');
  rect(-1.5, -37, 3, 4, '#2a2a2a');
  for (let i = -7; i < 8; i += 3.5) rect(i, -33, 2, 5, '#bdb096');
  rect(-13, -50, 4, 26, '#4a3b33'); rect(9, -50, 4, 26, '#4a3b33'); // 髪
  for (const rx of [-24, -16, 16, 24]) circle(rx, -24, 1.8, '#c9b18c'); // 鎧のリベット
  // 王冠
  rect(-12, -60, 24, 8, '#a8842c');
  for (let i = 0; i < 5; i++) {
    const cx = -11 + i * 5.5;
    ctx.fillStyle = '#c19a35';
    ctx.beginPath(); ctx.moveTo(cx, -60); ctx.lineTo(cx + 2.5, -70 - (i === 2 ? 3 : 0)); ctx.lineTo(cx + 5, -60); ctx.closePath(); ctx.fill();
  }
  circle(0, -56, 2.6, '#69f05a');
  ctx.restore();
  // 大鉈
  ctx.save(); ctx.translate(x + 46, y + 6 - bob); ctx.rotate(e.aim + 0.55);
  rect(0, -4, 44, 8, '#5d4037');
  ctx.fillStyle = '#8d6e63';
  ctx.beginPath(); ctx.moveTo(40, -26); ctx.lineTo(104, -16); ctx.lineTo(112, 8); ctx.lineTo(84, 30); ctx.lineTo(44, 18); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#a1887f';
  ctx.beginPath(); ctx.moveTo(48, -18); ctx.lineTo(100, -10); ctx.lineTo(104, 4); ctx.lineTo(80, 20); ctx.lineTo(50, 12); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(105,240,90,.8)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(58, -12); ctx.lineTo(76, 8); ctx.lineTo(92, -4); ctx.stroke();
  ctx.restore();
  // 名前とHPバー
  ctx.font = 'bold 16px sans-serif'; ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(x - 92, y - 178, 184, 24);
  ctx.fillStyle = '#a5d6a7'; ctx.fillText('💀 アンデッドの王', x, y - 160);
  rect(x - 90, y - 150, 180, 10, 'rgba(0,0,0,.65)');
  rect(x - 90, y - 150, 180 * Math.max(0, e.hp / e.maxHp), 10, '#69f05a');
  if (e.hurt) circle(x, y - 20, 66, 'rgba(255,60,40,.22)');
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
    for (const l of b.loot || []) {
      if (lootTakenSet && lootTakenSet.has(l.id)) continue;
      const bobY = Math.sin(performance.now() / 300 + l.id) * 3;
      circle(l.x, l.y + 9, 15, 'rgba(255,224,130,.35)');
      ctx.font = '24px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(lootIcon[l.kind] || '❓', l.x, l.y + 6 + bobY);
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
  // 外観: ボロボロの廃墟（名前なし）
  rect(x, y, b.w, b.h, '#6e6255'); // 壁
  // レンガ模様とひび・蔦
  for (let fy = y + 12; fy < y + b.h - 8; fy += 16) rect(x + 4, fy, b.w - 8, 2, 'rgba(40,32,26,.28)');
  for (let i = 0; i < 6; i++) {
    const cx = x + 14 + hash(b.seed + i + 200) * (b.w - 28);
    rect(cx, y + 10 + hash(b.seed + i + 210) * 30, 3, 26 + hash(b.seed + i) * 30, 'rgba(30,24,20,.5)');
  }
  for (let i = 0; i < 10; i++) {
    circle(x + 10 + hash(b.seed + i + 300) * (b.w - 20), y + b.h - 12 - hash(b.seed + i + 310) * 46,
      6 + hash(b.seed + i) * 6, 'rgba(62,110,52,.65)');
  }
  rect(x + 10, y + 10, b.w - 20, b.h - 20, '#7d6f5e'); // 屋根
  for (let fy = y + 18; fy < y + b.h - 14; fy += 15) rect(x + 12, fy, b.w - 24, 3, 'rgba(52,42,34,.4)'); // 瓦
  for (let i = 0; i < 7; i++) {
    const hx = x + 16 + hash(b.seed + i) * (b.w - 40);
    const hy = y + 16 + hash(b.seed + i + 50) * (b.h - 40);
    rect(hx, hy, 14 + hash(b.seed + i + 9) * 26, 5, 'rgba(30,26,22,.55)');
  }
  rect(x + 10, y + 10, b.w - 20, 6, 'rgba(255,255,255,.08)');
  // 窓（割れた窓・枠）
  for (let i = 0; i < 4; i++) {
    const wx = x + 24 + i * ((b.w - 60) / 3);
    if (Math.abs(wx + 10 - b.x) < 42) continue; // 扉の上は空ける
    rect(wx - 2, y + b.h - 36, 24, 20, '#8d7d68');
    rect(wx, y + b.h - 34, 20, 16, hash(b.seed + i + 99) > 0.4 ? '#2c3844' : '#14181d');
    rect(wx + 9, y + b.h - 34, 2, 16, '#8d7d68');
    if (hash(b.seed + i + 120) > 0.55) { ctx.strokeStyle = 'rgba(200,220,235,.6)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(wx + 2, y + b.h - 20); ctx.lineTo(wx + 12, y + b.h - 30); ctx.lineTo(wx + 18, y + b.h - 22); ctx.stroke(); }
  }
  // ドア（南中央・分かりやすく）
  const dx = b.x - 17, dy = y + b.h - 46;
  rect(dx - 5, dy - 6, 44, 52, '#3e2f22');
  rect(dx, dy, 34, 46, '#7a4e2c');
  rect(dx + 4, dy + 4, 26, 16, '#8a5a34');
  rect(dx + 4, dy + 25, 26, 16, '#6e4526');
  circle(dx + 27, dy + 26, 3.5, '#e6c34a');
  rect(b.x - 34, y + b.h + 2, 68, 10, '#7a756f'); // 玄関ステップ
  // 瓦礫
  for (let i = 0; i < 5; i++) {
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
  for (let i = 0; i < 5; i++) rect(-44 + hash(c.seed + i) * 84, -20 + hash(c.seed + i + 7) * 36, 10, 5, 'rgba(120,70,40,.7)');
  if (searched) rect(-6, -26, 12, 52, 'rgba(0,0,0,.35)');
  ctx.restore();
}
function drawResource(r, down) {
  if (down) {
    if (r.kind === 'tree') { rect(r.x - 14, r.y - 6, 28, 12, '#6d4c33'); circle(r.x, r.y, 11, '#8d6e4f'); }
    return;
  }
  if (r.kind === 'tree') {
    rect(r.x - 5, r.y + 6, 10, 22, '#5d4037');
    const sway = Math.sin(performance.now() / 900 + r.seed) * 2;
    for (let i = 0; i < 4; i++) {
      const w = 62 - i * 13, yy = r.y + 14 - i * 20;
      ctx.fillStyle = ['#2e5d33', '#35703c', '#3e8347', '#479551'][i];
      ctx.beginPath(); ctx.moveTo(r.x - w / 2 + sway * i * 0.3, yy);
      ctx.lineTo(r.x + sway * i * 0.3, yy - 30); ctx.lineTo(r.x + w / 2 + sway * i * 0.3, yy);
      ctx.closePath(); ctx.fill();
    }
  } else if (r.kind === 'rock') {
    ctx.fillStyle = '#757575';
    ctx.beginPath(); ctx.moveTo(r.x - 26, r.y + 16); ctx.lineTo(r.x - 16, r.y - 14);
    ctx.lineTo(r.x + 6, r.y - 24); ctx.lineTo(r.x + 26, r.y - 4); ctx.lineTo(r.x + 20, r.y + 16);
    ctx.closePath(); ctx.fill();
    rect(r.x - 12, r.y - 16, 14, 7, '#9e9e9e');
    circle(r.x + 8, r.y - 4, 4, '#e6c34a'); circle(r.x - 6, r.y + 6, 3, '#e6c34a');
  } else if (r.kind === 'berry') {
    circle(r.x - 14, r.y + 4, 17, '#2e6b34'); circle(r.x + 14, r.y + 4, 17, '#357a3c');
    circle(r.x, r.y - 10, 19, '#3e8a46');
    for (let i = 0; i < 9; i++) {
      circle(r.x - 20 + hash(r.seed + i) * 40, r.y - 20 + hash(r.seed + i + 31) * 32, 4, '#e53935');
    }
  }
}
function drawStructure(s) {
  const x = s.x - s.w / 2, y = s.y - s.h / 2;
  if (s.kind === 'wall' || s.kind === 'gate') {
    rect(x, y, s.w, s.h, s.kind === 'gate' ? '#8a6238' : '#7a5230');
    const horiz = s.w > s.h;
    const n = Math.floor((horiz ? s.w : s.h) / 16);
    for (let i = 0; i <= n; i++) {
      if (horiz) rect(x + i * 16, y, 3, s.h, '#5d3f24');
      else rect(x, y + i * 16, s.w, 3, '#5d3f24');
    }
    rect(x, y, s.w, 5, '#96683c');
    if (s.kind === 'gate') circle(s.x + (horiz ? 12 : 0), s.y + (horiz ? 0 : 12), 4, '#e6c34a');
  } else if (s.kind === 'spike') {
    rect(x, y, s.w, s.h, '#5d4a33');
    ctx.fillStyle = '#c9b18c';
    const horiz = s.w > s.h;
    for (let i = 0; i < 6; i++) {
      const px2 = horiz ? x + 8 + i * ((s.w - 16) / 5) : s.x;
      const py2 = horiz ? s.y : y + 8 + i * ((s.h - 16) / 5);
      ctx.beginPath(); ctx.moveTo(px2 - 6, py2 + 10); ctx.lineTo(px2, py2 - 16); ctx.lineTo(px2 + 6, py2 + 10);
      ctx.closePath(); ctx.fill();
    }
  } else if (s.kind === 'turret') {
    circle(s.x, s.y + 12, 24, 'rgba(0,0,0,.3)');
    rect(s.x - 20, s.y - 4, 40, 24, '#6d4c33');
    circle(s.x, s.y - 8, 17, '#8a6238');
    rect(s.x - 5, s.y - 34, 10, 28, '#37474f');
    circle(s.x, s.y - 8, 7, '#546e7a');
  } else if (s.kind === 'campfire') {
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2;
      circle(s.x + Math.cos(a) * 22, s.y + Math.sin(a) * 16, 7, '#757575');
    }
    const fl = Math.sin(performance.now() / 110 + s.id) * 4;
    ctx.fillStyle = '#fb8c00';
    ctx.beginPath(); ctx.moveTo(s.x - 13, s.y + 8); ctx.lineTo(s.x, s.y - 30 + fl); ctx.lineTo(s.x + 13, s.y + 8); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fdd835';
    ctx.beginPath(); ctx.moveTo(s.x - 7, s.y + 8); ctx.lineTo(s.x, s.y - 18 + fl); ctx.lineTo(s.x + 7, s.y + 8); ctx.closePath(); ctx.fill();
  }
  if (s.hp < s.maxHp && s.kind !== 'campfire') {
    rect(s.x - 24, y - 12, 48, 5, 'rgba(0,0,0,.6)');
    rect(s.x - 24, y - 12, 48 * Math.max(0, s.hp / s.maxHp), 5, '#a1887f');
  }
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
  // 地面
  ctx.fillStyle = '#39512f'; ctx.fillRect(0, 0, cssW, cssH);
  ctx.save();
  ctx.scale(zoom, zoom);
  ctx.translate(-camX, -camY);
  const viewL = camX - 80, viewT = camY - 80, viewR = camX + cssW / zoom + 80, viewB = camY + cssH / zoom + 80;
  const inView = (x, y, m = 160) => x > viewL - m && x < viewR + m && y > viewT - m && y < viewB + m;

  // 草のまだら
  const tile = 180;
  for (let gx = Math.floor(viewL / tile); gx * tile < viewR; gx++) {
    for (let gy = Math.floor(viewT / tile); gy * tile < viewB; gy++) {
      const h = hash(gx * 31 + gy * 57);
      ctx.fillStyle = h > 0.5 ? 'rgba(255,255,220,.045)' : 'rgba(0,40,0,.09)';
      ctx.fillRect(gx * tile, gy * tile, tile, tile);
      if (h > 0.72) { ctx.fillStyle = 'rgba(20,50,20,.5)';
        for (let i = 0; i < 5; i++) ctx.fillRect(gx * tile + hash(gx + gy + i) * 160, gy * tile + hash(gy + i * 3) * 160, 3, 9); }
    }
  }
  // マップ境界
  ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 10;
  ctx.strokeRect(0, 0, world.w, world.h);
  // 道路
  ctx.fillStyle = '#4c4a44';
  for (const ry of world.roadsY) ctx.fillRect(0, ry - 78, world.w - 900, 156);
  for (const rx of world.roadsX) ctx.fillRect(rx - 78, 0, 156, world.h);
  ctx.fillStyle = 'rgba(230,195,74,.5)';
  for (const ry of world.roadsY) for (let x = 40; x < world.w - 940; x += 130) ctx.fillRect(x, ry - 3, 62, 6);
  for (const rx of world.roadsX) for (let y = 40; y < world.h - 60; y += 130) ctx.fillRect(rx - 3, y, 6, 62);
  // 広場
  const plaza = world.plaza;
  circle(plaza.x, plaza.y, plaza.r, '#55504e');
  circle(plaza.x, plaza.y, plaza.r - 26, '#5f5957');
  ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 3;
  for (let r = 150; r < plaza.r; r += 110) { ctx.beginPath(); ctx.arc(plaza.x, plaza.y, r, 0, Math.PI * 2); ctx.stroke(); }
  for (let i = 0; i < 40; i++) { // 石畳のひび
    const a = hash(i * 7) * Math.PI * 2, r = 130 + hash(i * 13) * (plaza.r - 170);
    rect(plaza.x + Math.cos(a) * r, plaza.y + Math.sin(a) * r, 22, 4, 'rgba(0,0,0,.3)');
  }
  // 広場装飾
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
    } else if (d.kind === 'poison') {
      ctx.fillStyle = 'rgba(90,200,60,.4)';
      ctx.beginPath(); ctx.ellipse(d.x, d.y, 44, 20, hash(d.seed), 0, Math.PI * 2); ctx.fill();
      circle(d.x - 12, d.y - 4, 5, 'rgba(160,255,120,.6)');
    }
  }
  // 噴水
  circle(plaza.x, plaza.y, 98, '#7a756f');
  circle(plaza.x, plaza.y, 84, '#3d6b7a');
  circle(plaza.x, plaza.y, 70, '#4a8296');
  rect(plaza.x - 12, plaza.y - 58, 24, 58, '#8a8580');
  circle(plaza.x, plaza.y - 62, 16, '#9a958f');
  for (let i = 0; i < 6; i++) {
    const a = now / 700 + i;
    circle(plaza.x + Math.cos(a) * 46, plaza.y + Math.sin(a) * 30, 4, 'rgba(200,240,255,.7)');
  }

  const searchedSet = new Set(state.searched || []);
  const lootTakenSet = new Set(state.lootTaken || []);
  const resDownSet = new Set(state.resDown || []);
  for (const b of world.buildings) if (inView(b.x, b.y, 320)) drawBuilding(b, searchedSet.has(b.id), lootTakenSet);
  for (const c of world.cars) if (inView(c.x, c.y)) drawCar(c, searchedSet.has(c.id));
  for (const r of world.resources) if (inView(r.x, r.y)) drawResource(r, resDownSet.has(r.id));
  for (const s of state.structures) if (inView(s.x, s.y)) drawStructure(s);

  // 拠点コア
  const base = world.base;
  circle(base.x, base.y + 16, 52, 'rgba(0,0,0,.35)');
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

  drawMerchant(world.merchant.x, world.merchant.y, now);

  // ドロップ
  const dropIcon = { ammo: '🔸', food: '🍖', drink: '🥤', medkit: '🩹' };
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
      const grad = ctx.createRadialGradient(sx, sy, 10, sx, sy, L.r * zoom);
      grad.addColorStop(0, L.c); grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(sx, sy, L.r * zoom, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  if (hurtFlash > 0) {
    ctx.fillStyle = `rgba(220,40,30,${hurtFlash * 0.28})`;
    ctx.fillRect(0, 0, cssW, cssH);
    hurtFlash = Math.max(0, hurtFlash - 0.04);
  }
  drawMinimap(p);
}

function drawMinimap(p) {
  const W = minimap.width, H = minimap.height;
  const sx = W / world.w, sy = H / world.h;
  mm.clearRect(0, 0, W, H);
  mm.fillStyle = 'rgba(46,74,42,.9)'; mm.fillRect(0, 0, W, H);
  mm.fillStyle = 'rgba(200,200,200,.35)';
  for (const b of world.buildings) mm.fillRect(b.x * sx - 1.5, b.y * sy - 1.5, 3, 3);
  mm.fillStyle = 'rgba(140,140,140,.8)';
  mm.beginPath(); mm.arc(world.plaza.x * sx, world.plaza.y * sy, world.plaza.r * sx, 0, Math.PI * 2); mm.fill();
  mm.font = '9px sans-serif'; mm.textAlign = 'center'; mm.fillStyle = '#fff';
  mm.fillText('広場', world.plaza.x * sx, world.plaza.y * sy - world.plaza.r * sy - 3);
  mm.fillStyle = '#ba68c8';
  mm.beginPath(); mm.arc(world.base.x * sx, world.base.y * sy, 4, 0, Math.PI * 2); mm.fill();
  mm.fillStyle = '#ffe082';
  mm.beginPath(); mm.arc(world.merchant.x * sx, world.merchant.y * sy, 3, 0, Math.PI * 2); mm.fill();
  for (const e of state.enemies) {
    if (e.kind !== 'boss') continue;
    mm.fillStyle = '#69f05a';
    mm.beginPath(); mm.arc(e.x * sx, e.y * sy, 5, 0, Math.PI * 2); mm.fill();
    mm.fillStyle = '#10240f'; mm.font = 'bold 8px sans-serif';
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

applyRotate();
resize();
requestAnimationFrame(draw);

// テスト用フック（サーバー側でTEST_HOOKS=1のときだけ有効）
if (new URLSearchParams(location.search).get('test') === '1') {
  window.__csTest = (action, opts = {}) => send({ t: 'test', action, ...opts });
  window.__csWorld = () => world;
  window.__csState = () => state;
}
