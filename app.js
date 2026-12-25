'use strict';
/* カースサバイバル Web版 クライアント（素のCanvas） */
const $ = (id) => document.getElementById(id);
const wrap = $('rotateWrap'), canvas = $('canvas'), ctx = canvas.getContext('2d');
const minimap = $('minimap'), mm = minimap.getContext('2d');
// 文字専用レイヤー: 世界は低解像度で軽く描き、文字だけ高解像度でくっきり描く
const textCanvas = document.createElement('canvas');
textCanvas.id = 'textCanvas';
textCanvas.style.position = 'absolute'; textCanvas.style.inset = '0';
textCanvas.style.width = '100%'; textCanvas.style.height = '100%';
textCanvas.style.pointerEvents = 'none'; textCanvas.style.zIndex = '2';
if (canvas.parentNode) canvas.parentNode.insertBefore(textCanvas, canvas.nextSibling);
const tctx = textCanvas.getContext('2d');
let textDpr = 1, textQueue = [], viewInfo = null;
function queueText(text, x, y, opt = {}) {
  textQueue.push({ text: String(text), x, y, size: opt.size || 14,
    color: opt.color || '#fff', bg: opt.bg || null,
    alpha: opt.alpha == null ? 1 : opt.alpha });
}
function flushText() {
  if (!viewInfo) { textQueue.length = 0; return; }
  const { camX, camY, zoom, cssW, cssH } = viewInfo;
  tctx.setTransform(textDpr, 0, 0, textDpr, 0, 0);
  tctx.clearRect(0, 0, cssW, cssH);
  tctx.textAlign = 'center'; tctx.textBaseline = 'alphabetic';
  tctx.lineJoin = 'round';
  for (const q of textQueue) {
    const sx = (q.x - camX) * zoom, sy = (q.y - camY) * zoom;
    if (sx < -160 || sy < -60 || sx > cssW + 160 || sy > cssH + 60) continue;
    const fs = Math.max(12, Math.round(q.size * zoom));
    tctx.font = `bold ${fs}px sans-serif`;
    tctx.globalAlpha = q.alpha;
    if (q.bg) {
      const tw = tctx.measureText(q.text).width;
      tctx.fillStyle = q.bg;
      tctx.fillRect(sx - tw / 2 - 7, sy - fs - 4, tw + 14, fs + 9);
    }
    tctx.lineWidth = Math.max(3, fs / 4);
    tctx.strokeStyle = 'rgba(0,0,0,.8)';
    tctx.strokeText(q.text, sx, sy);
    tctx.fillStyle = q.color;
    tctx.fillText(q.text, sx, sy);
  }
  tctx.globalAlpha = 1;
  textQueue.length = 0;
}
// DOM文字もスマホで読める大きさに（style.cssは変えずapp.jsから上書き）
(function () {
  const st = document.createElement('style'); st.id = 'readableTextStyle';
  st.textContent = `#dayInfo{font-size:16px} #roomInfo{font-size:14px}
    .barLabel,.barNum{font-size:13px} #eventLog{font-size:14px}
    #toast{font-size:16px} #selectedName{font-size:15px}
    .slot .sname{font-size:11px} .slot .count{font-size:13px}
    .touchBtn{font-size:16px} .touchBtn.big{font-size:19px} .touchBtn.small{font-size:15px}`;
  if (document.head) document.head.appendChild(st);
})();

let ws = null, myId = null, roomCode = '', world = null, state = null;
let stateTime = 0;
// 滑らか表示: スナップショットをバッファして少し遅らせて補間する（他者・敵用）。
// 自プレイヤーは入力から即座に予測移動し、サーバー位置へ滑らかに補正する。
const INTERP_DELAY_MS = 140;
let snapBuffer = [], renderStates = new Map();
let pred = null, camSmooth = null, lastFrameAt = 0;
let fxList = [], floaters = [];
let keys = {}, mouse = { x: 0, y: 0, down: false, seen: false, type: '' };
let stick = { active: false, dx: 0, dy: 0, id: null };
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
  // 軽量化: 世界の内部解像度をCSSサイズの0.4倍にして拡大表示する（粗めで軽い）。
  // 文字レイヤーだけは実解像度（最大2倍）で描いてくっきりさせる。
  const scale = 0.4;
  canvas.width = Math.max(2, Math.round(w * scale));
  canvas.height = Math.max(2, Math.round(h * scale));
  canvas.dataset.cssW = w; canvas.dataset.cssH = h; canvas.dataset.dpr = scale;
  textDpr = Math.min(2, (typeof devicePixelRatio !== 'undefined' && devicePixelRatio) || 1);
  textCanvas.width = Math.max(2, Math.round(w * textDpr));
  textCanvas.height = Math.max(2, Math.round(h * textDpr));
  // ミニマップも裏側を2倍にして文字をくっきり（表示サイズは同じ）
  if (minimap.width !== 336) {
    minimap.width = 336; minimap.height = 224;
    minimap.style.width = '168px'; minimap.style.height = '112px';
    minimapStatic = null; minimapStaticWorld = null;
  }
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
      snapBuffer = []; renderStates = new Map(); pred = null; camSmooth = null;
      $('lobby').classList.add('hidden');
      $('game').classList.remove('hidden');
      $('roomInfo').textContent = `部屋コード: ${roomCode}`;
      resize();
      if (firstWorld) toast(`部屋コード ${roomCode} を友達に教えてね`);
      return;
    }
    if (msg.t === 'state') {
      state = msg; stateTime = performance.now();
      recordSnapshot(msg, stateTime);
      handleEvents(msg);
      updateHud();
    }
  };
  ws.onclose = () => {
    if (world) toast('接続が切れたよ。ページを再読み込みしてね');
  };
}
function send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }

function recordSnapshot(msg, now) {
  const entities = new Map();
  for (const pl of msg.players || []) entities.set('p' + pl.id, pl);
  for (const e of msg.enemies || []) entities.set('e' + e.id, e);
  snapBuffer.push({ time: now, entities });
  while (snapBuffer.length > 14 || (snapBuffer.length > 2 && now - snapBuffer[0].time > 1200)) snapBuffer.shift();
  for (const [key, rs] of renderStates) if (now - rs.seen > 4000) renderStates.delete(key);
}
function angleLerp(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
// バッファ内のスナップショット間を補間した表示位置。スポーン/テレポートは即表示。
function bufferPos(key, cur, now) {
  const pos = bufferPosInner(key, cur, now);
  if (!pos.snap && Math.hypot(cur.x - pos.x, cur.y - pos.y) > 260) {
    return { x: cur.x, y: cur.y, aim: cur.aim, snap: true }; // テレポート/復活は即表示
  }
  return pos;
}
function bufferPosInner(key, cur, now) {
  const target = now - INTERP_DELAY_MS;
  let before = null, beforePrev = null, after = null;
  for (const snap of snapBuffer) {
    const ent = snap.entities.get(key);
    if (!ent) continue;
    if (snap.time <= target) { beforePrev = before; before = { time: snap.time, ent }; }
    else { after = { time: snap.time, ent }; break; }
  }
  if (!before) return { x: cur.x, y: cur.y, aim: cur.aim, snap: true };
  if (after) {
    const dist = Math.hypot(after.ent.x - before.ent.x, after.ent.y - before.ent.y);
    if (dist > 260) return { x: after.ent.x, y: after.ent.y, aim: after.ent.aim, snap: true };
    const a = Math.min(1, Math.max(0, (target - before.time) / Math.max(1, after.time - before.time)));
    return { x: before.ent.x + (after.ent.x - before.ent.x) * a,
      y: before.ent.y + (after.ent.y - before.ent.y) * a,
      aim: angleLerp(before.ent.aim || 0, after.ent.aim || 0, a) };
  }
  // 最新スナップショットより先は、直前の速度で少しだけ外挿して止める（受信の揺れ対策）
  if (beforePrev && before.time > beforePrev.time) {
    const vx = (before.ent.x - beforePrev.ent.x) / ((before.time - beforePrev.time) / 1000);
    const vy = (before.ent.y - beforePrev.ent.y) / ((before.time - beforePrev.time) / 1000);
    if (Math.hypot(vx, vy) < 420) {
      const extra = Math.min(0.1, Math.max(0, (target - before.time) / 1000));
      return { x: before.ent.x + vx * extra, y: before.ent.y + vy * extra, aim: before.ent.aim };
    }
  }
  return { x: before.ent.x, y: before.ent.y, aim: before.ent.aim };
}
// 表示用の個体状態（位置・歩行位相・向き）をフレームごとに滑らかに更新する
function renderView(key, cur, now, dt, isPlayer) {
  const isSelf = isPlayer && cur.id === myId && pred && !cur.dead;
  const pos = isSelf ? { x: pred.x, y: pred.y, aim: currentAim(cur) } : bufferPos(key, cur, now);
  let rs = renderStates.get(key);
  if (!rs || pos.snap || Math.hypot(pos.x - rs.x, pos.y - rs.y) > 300) {
    rs = { x: pos.x, y: pos.y, walk: cur.walk || 0, blend: 0, aim: pos.aim || 0, seen: now };
    renderStates.set(key, rs);
  } else {
    const dist = Math.hypot(pos.x - rs.x, pos.y - rs.y);
    rs.x = pos.x; rs.y = pos.y; rs.seen = now;
    // 歩行アニメは実際に動いた距離に比例させる（10Hzのwalk値の飛びをなくす）
    rs.walk += dist / (isPlayer ? 19 : 11);
    const speed = dist / Math.max(0.001, dt);
    const blendTarget = speed > 14 ? 1 : 0;
    rs.blend += (blendTarget - rs.blend) * (1 - Math.exp(-dt * 10));
    rs.aim = angleLerp(rs.aim, pos.aim || 0, 1 - Math.exp(-dt * (isSelf ? 20 : 12)));
  }
  return { ...cur, x: rs.x, y: rs.y, walk: rs.walk, aim: rs.aim,
    moving: rs.blend > 0.12, _blend: rs.blend };
}
// 自プレイヤーの衝突（サーバーと同じ判定をクライアントでも行い、めり込みを防ぐ）
function collideClient(ent) {
  const r = 18;
  ent.x = Math.max(r, Math.min(world.w - r, ent.x));
  ent.y = Math.max(r, Math.min(world.h - r, ent.y));
  for (const c of [{ x: world.plaza.x, y: world.plaza.y, r: 95 }, { x: world.base.x, y: world.base.y, r: 46 }]) {
    const d = Math.hypot(ent.x - c.x, ent.y - c.y);
    if (d < c.r + r && d > 0.01) {
      ent.x = c.x + ((ent.x - c.x) / d) * (c.r + r);
      ent.y = c.y + ((ent.y - c.y) / d) * (c.r + r);
    }
  }
  const solids = [];
  for (const b of world.buildings) {
    if (Math.abs(ent.x - b.x) > b.w / 2 + 60 || Math.abs(ent.y - b.y) > b.h / 2 + 60) continue;
    const t = 9, segW = (b.w / 2 - 28) / 2;
    solids.push({ x: b.x, y: b.y - b.h / 2, hw: b.w / 2, hh: t });
    solids.push({ x: b.x - b.w / 2, y: b.y, hw: t, hh: b.h / 2 });
    solids.push({ x: b.x + b.w / 2, y: b.y, hw: t, hh: b.h / 2 });
    solids.push({ x: b.x - 28 - segW, y: b.y + b.h / 2, hw: segW, hh: t });
    solids.push({ x: b.x + 28 + segW, y: b.y + b.h / 2, hw: segW, hh: t });
    for (const pr of b.props || []) solids.push({ x: pr.x, y: pr.y, hw: pr.w / 2, hh: pr.h / 2 });
  }
  for (const st of (state && state.structures) || []) {
    if (st.kind === 'campfire' || st.kind === 'gate') continue;
    solids.push({ x: st.x, y: st.y, hw: st.w / 2, hh: st.h / 2 });
  }
  for (const sd of solids) {
    const dx = ent.x - sd.x, dy = ent.y - sd.y;
    if (Math.abs(dx) < sd.hw + r && Math.abs(dy) < sd.hh + r) {
      const pushX = sd.hw + r - Math.abs(dx), pushY = sd.hh + r - Math.abs(dy);
      if (pushX < pushY) ent.x = sd.x + Math.sign(dx || 1) * (sd.hw + r);
      else ent.y = sd.y + Math.sign(dy || 1) * (sd.hh + r);
    }
  }
}
// 自プレイヤーの予測移動: 入力で即座に動かし、サーバー位置とは滑らかに補正する
function updatePrediction(p, dt) {
  if (!pred || p.dead || Math.hypot(pred.x - p.x, pred.y - p.y) > 260) {
    pred = { x: p.x, y: p.y, vx: 0, vy: 0 };
    return pred;
  }
  const mv = currentMove();
  const sp = 143 * (keys['shift'] ? 1.45 : 1); // サーバーのPLAYER_SPEEDと同じ
  const inputSpeed = Math.hypot(mv.dx, mv.dy) * sp;
  // 加速は滑らかに、停止は素早く（指を離したらその場で止まる。滑って戻らない）
  const k = 1 - Math.exp(-dt * (inputSpeed < 5 ? 30 : 16));
  pred.vx += (mv.dx * sp - pred.vx) * k;
  pred.vy += (mv.dy * sp - pred.vy) * k;
  if (inputSpeed < 5 && Math.hypot(pred.vx, pred.vy) < 6) { pred.vx = 0; pred.vy = 0; }
  pred.x += pred.vx * dt;
  pred.y += pred.vy * dt;
  collideClient(pred);
  if (inputSpeed >= 5) { // 進んでいる方向を覚えておく（停止時の補正判定用）
    pred.lastDirX = mv.dx / Math.hypot(mv.dx, mv.dy);
    pred.lastDirY = mv.dy / Math.hypot(mv.dx, mv.dy);
    pred.stopWait = 0;
  }
  // 補正: 移動中は通信遅延分のずれを許容し、大きくずれた分だけ滑らかに寄せる。
  // 停止中は、サーバーがまだ後ろにいる分（進行方向と逆向きのずれ）では引き戻さない。
  // サーバーが追いついて止まるのを待ち、それでも長くずれたままの時だけゆっくり寄せる。
  // これで「つまみが中央に戻るとキャラもその分戻る」動きをなくす。
  const ex = p.x - pred.x, ey = p.y - pred.y;
  const err = Math.hypot(ex, ey);
  if (inputSpeed < 5 && Math.hypot(pred.vx, pred.vy) < 24 && err > 0.5) {
    pred.stopWait = (pred.stopWait || 0) + dt;
    const back = -(ex * (pred.lastDirX || 0) + ey * (pred.lastDirY || 0)); // サーバーが後ろにいる量
    if (back <= 2 || pred.stopWait > 0.7) {
      const pull = 1 - Math.exp(-dt * (pred.stopWait > 0.7 ? 2.5 : 5));
      pred.x += ex * pull;
      pred.y += ey * pull;
      collideClient(pred);
    }
    // back > 2 の間はその場で静止してサーバーの到着を待つ（戻らない）
  } else if (err > 56) {
    const pull = (err - 56) * (1 - Math.exp(-dt * 6));
    pred.x += (ex / err) * pull;
    pred.y += (ey / err) * pull;
    collideClient(pred);
  }
  return pred;
}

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
    else {
      if (fx.type === 'swing' && fx.pid === myId && pred) { fx.x = pred.x; fx.y = pred.y; }
      fxList.push(fx);
    }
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
  { key: 'berry', name: 'ベリー', icon: 'px:berry', desc: '食べると空腹15・渇き8回復。5個で食料1個にクラフトできる。', how: 'ベリーの茂みから採る' },
  { key: 'wood', name: '木材', icon: 'px:wood', desc: '建築の素材。木の壁・門・棘・タレット・焚き火に使う。', how: '木を切る' },
  { key: 'stone', name: '石材', icon: 'px:stone', desc: '建築の素材。石の壁・棘・タレット・焚き火に使う。', how: '岩を砕く' },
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
const BUILD_ICONS = { wall: 'px:wall', stonewall: 'px:stonewall', gate: 'px:gate',
  spike: 'px:spike', turret: 'px:turret', campfire: 'px:campfire' };

// アイコン: 食料の肉のような滑らかな絵（曲線・グラデーション・影）で描き、キャッシュする
const pxIconCache = {};
function smoothIconCanvas(paint) {
  const cv = document.createElement('canvas');
  cv.width = 96; cv.height = 96;
  const c = cv.getContext('2d');
  c.lineJoin = 'round'; c.lineCap = 'round';
  const grad = (x0, y0, x1, y1, stops) => {
    const g = c.createLinearGradient(x0, y0, x1, y1);
    for (const [o, col] of stops) g.addColorStop(o, col);
    return g;
  };
  const rr = (x, y, w, h, r, fill) => {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r);
    c.closePath(); c.fillStyle = fill; c.fill();
  };
  const ell = (x, y, rx, ry, fill, rot = 0) => {
    c.beginPath(); c.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
    c.fillStyle = fill; c.fill();
  };
  const line = (x0, y0, x1, y1, w, col) => {
    c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1);
    c.lineWidth = w; c.strokeStyle = col; c.stroke();
  };
  const path = (pts, fill) => {
    c.beginPath(); c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    c.closePath(); c.fillStyle = fill; c.fill();
  };
  ell(48, 86, 30, 7, 'rgba(0,0,0,.22)'); // 落ち影
  paint({ c, grad, rr, ell, line, path });
  return cv.toDataURL();
}
const ICON_PAINTERS = {
  food({ c, grad, ell, path }) { // 骨付き肉
    c.save(); c.translate(48, 48); c.rotate(-0.5);
    ell(20, 22, 13, 10, grad(8, 12, 32, 32, [[0, '#fff6e8'], [1, '#e3d3b8']])); // 骨の端
    ell(28, 14, 11, 9, grad(18, 4, 38, 24, [[0, '#fff6e8'], [1, '#e3d3b8']]));
    c.beginPath(); // 肉の塊（丸みのある輪郭）
    c.moveTo(-34, 6);
    c.bezierCurveTo(-38, -22, -16, -38, 4, -34);
    c.bezierCurveTo(26, -30, 30, -8, 20, 8);
    c.bezierCurveTo(12, 22, -8, 28, -22, 20);
    c.bezierCurveTo(-32, 15, -33, 12, -34, 6);
    c.closePath();
    c.fillStyle = grad(-34, -36, 24, 26, [[0, '#f08a6b'], [0.55, '#d84f38'], [1, '#a82e22']]);
    c.fill();
    ell(-14, -18, 15, 8, 'rgba(255,220,200,.55)', -0.5); // 光沢
    ell(-2, -2, 12, 8, 'rgba(255,180,160,.5)', -0.4); // 脂の模様
    ell(8, 10, 7, 5, 'rgba(255,200,180,.45)', -0.4);
    c.restore();
  },
  drink({ grad, rr, ell }) {
    rr(40, 8, 16, 10, 4, grad(40, 8, 56, 18, [[0, '#5a5a5a'], [1, '#2e2e2e']])); // キャップ
    rr(36, 16, 24, 70, 11, grad(36, 16, 60, 86, [[0, '#a8dcf5'], [0.5, '#4aa3d8'], [1, '#2b6ea8']])); // 瓶
    rr(36, 46, 24, 22, 6, grad(36, 46, 60, 68, [[0, '#ffffff'], [1, '#dceef8']])); // ラベル
    ell(48, 57, 7, 7, '#4aa3d8');
    rr(41, 22, 6, 56, 3, 'rgba(255,255,255,.55)'); // 光沢
  },
  medkit({ c, grad, rr }) {
    c.beginPath(); c.moveTo(36, 28); c.quadraticCurveTo(36, 12, 48, 12);
    c.quadraticCurveTo(60, 12, 60, 28); // 取っ手
    c.lineWidth = 7; c.strokeStyle = '#8a959c'; c.stroke();
    rr(14, 26, 68, 56, 12, grad(14, 26, 82, 82, [[0, '#ffffff'], [1, '#d8dee2']]));
    rr(14, 26, 68, 14, 7, grad(14, 26, 82, 40, [[0, '#f2f2f2'], [1, '#c8d0d6']]));
    rr(42, 40, 12, 34, 4, grad(42, 40, 54, 74, [[0, '#f06050'], [1, '#c62828']]));
    rr(31, 51, 34, 12, 4, grad(31, 51, 65, 63, [[0, '#f06050'], [1, '#c62828']]));
  },
  berry({ c, grad, ell }) {
    ell(48, 26, 20, 11, grad(28, 15, 68, 37, [[0, '#6ab04c'], [1, '#35703c']]), -0.25); // 葉
    ell(34, 30, 14, 8, grad(20, 22, 48, 38, [[0, '#7cc45e'], [1, '#3e7a44']]), 0.5);
    for (const [x, y, r] of [[32, 52, 15], [54, 46, 16], [66, 64, 14], [42, 70, 15], [58, 78, 12]]) {
      ell(x, y, r, r, grad(x - r, y - r, x + r, y + r, [[0, '#f08090'], [0.5, '#d83a50'], [1, '#9c1f36']]));
      ell(x - r * 0.35, y - r * 0.4, r * 0.32, r * 0.2, 'rgba(255,255,255,.75)', -0.5);
    }
  },
  knife({ c, grad, rr, path }) {
    c.save(); c.translate(48, 48); c.rotate(-0.7);
    rr(-42, -7, 34, 14, 7, grad(-42, -7, -8, 7, [[0, '#a06a35'], [1, '#6e4520']])); // 柄
    rr(-12, -9, 7, 18, 3, grad(-12, -9, -5, 9, [[0, '#e6c34a'], [1, '#b8912a']])); // 鍔
    c.beginPath(); // 刃
    c.moveTo(-5, -8); c.quadraticCurveTo(28, -10, 46, 0);
    c.quadraticCurveTo(28, 8, -5, 8); c.closePath();
    c.fillStyle = grad(-5, -10, 46, 10, [[0, '#f4f8fa'], [0.6, '#c8d4dc'], [1, '#8fa4b2']]);
    c.fill();
    c.beginPath(); c.moveTo(-2, -3); c.quadraticCurveTo(24, -5, 42, 0);
    c.lineWidth = 3; c.strokeStyle = 'rgba(255,255,255,.8)'; c.stroke();
    c.restore();
  },
  axe({ c, grad, rr, path }) {
    c.save(); c.translate(48, 50); c.rotate(0.55);
    rr(-6, -44, 12, 88, 6, grad(-6, -44, 6, 44, [[0, '#b07a42'], [1, '#7a4e24']])); // 柄
    c.beginPath(); // 斧の頭
    c.moveTo(0, -46);
    c.bezierCurveTo(30, -48, 42, -34, 42, -18);
    c.bezierCurveTo(42, -2, 28, 4, 0, 2);
    c.closePath();
    c.fillStyle = grad(0, -48, 42, 4, [[0, '#eef3f6'], [0.6, '#b8c6cf'], [1, '#7e939f']]);
    c.fill();
    c.beginPath(); c.moveTo(36, -40); c.quadraticCurveTo(44, -20, 36, 0);
    c.lineWidth = 5; c.strokeStyle = 'rgba(255,255,255,.85)'; c.stroke(); // 刃先
    c.restore();
  },
  rifle({ c, grad, rr }, tint) {
    const body = tint || '#6e4a2c';
    rr(6, 44, 84, 13, 6, grad(6, 44, 90, 57, [[0, body], [1, '#3a3a3a']])); // 本体
    rr(62, 47, 28, 7, 3, grad(62, 47, 90, 54, [[0, '#5a6a72'], [1, '#22282c']])); // 銃身
    rr(10, 52, 18, 20, 7, grad(10, 52, 28, 72, [[0, body], [1, '#4a3018']])); // ストック
    rr(44, 55, 10, 20, 4, grad(44, 55, 54, 75, [[0, '#4a565e'], [1, '#22282c']])); // マガジン
    rr(38, 34, 20, 9, 4, grad(38, 34, 58, 43, [[0, '#5a6a72'], [1, '#2c3438']])); // スコープ
    rr(14, 47, 40, 4, 2, 'rgba(255,255,255,.35)');
  },
  shotgun({ grad, rr }) {
    rr(4, 42, 88, 16, 8, grad(4, 42, 92, 58, [[0, '#8a5a34'], [1, '#4a3018']]));
    rr(58, 45, 34, 10, 5, grad(58, 45, 92, 55, [[0, '#5a6a72'], [1, '#1e2428']]));
    rr(8, 54, 20, 20, 8, grad(8, 54, 28, 74, [[0, '#8a5a34'], [1, '#5d3c1e']]));
    rr(42, 56, 18, 11, 5, grad(42, 56, 60, 67, [[0, '#e09a4a'], [1, '#a86a28']])); // ポンプ
    rr(12, 45, 38, 4, 2, 'rgba(255,255,255,.35)');
  },
  ammo({ grad, rr, ell }) {
    for (const x of [24, 44, 64]) {
      ell(x + 6, 26, 6, 10, grad(x, 16, x + 12, 36, [[0, '#ffe9a0'], [1, '#d8a832']])); // 弾頭
      rr(x, 32, 12, 38, 5, grad(x, 32, x + 12, 70, [[0, '#f0c85a'], [1, '#b8862a']])); // 薬莢
      rr(x, 66, 12, 8, 3, grad(x, 66, x + 12, 74, [[0, '#c86a4a'], [1, '#8a4030']]));
      rr(x + 2, 36, 3, 30, 1.5, 'rgba(255,255,255,.55)');
    }
  },
  wood({ grad, rr, ell }) {
    for (const [y, x0] of [[30, 16], [54, 22]]) {
      rr(x0, y, 62, 20, 10, grad(x0, y, x0, y + 20, [[0, '#b07a42'], [1, '#7a4e24']]));
      ell(x0 + 62, y + 10, 9, 10, grad(x0 + 53, y, x0 + 71, y + 20, [[0, '#ecd2a4'], [1, '#c9a468']]));
      ell(x0 + 62, y + 10, 4.5, 5, 'rgba(160,110,60,.55)'); // 年輪
      rr(x0 + 8, y + 5, 40, 4, 2, 'rgba(255,230,190,.4)');
    }
  },
  stone({ c, grad, ell }) {
    c.beginPath();
    c.moveTo(16, 72);
    c.bezierCurveTo(10, 44, 26, 22, 48, 18);
    c.bezierCurveTo(72, 14, 86, 36, 82, 60);
    c.bezierCurveTo(79, 78, 62, 84, 44, 82);
    c.bezierCurveTo(28, 80, 18, 80, 16, 72);
    c.closePath();
    c.fillStyle = grad(14, 16, 84, 84, [[0, '#c8ccd0'], [0.55, '#8f959c'], [1, '#5f666e']]);
    c.fill();
    ell(38, 36, 16, 9, 'rgba(255,255,255,.5)', -0.4);
    ell(60, 52, 5, 4, '#e6c34a'); ell(34, 62, 4, 3, '#e6c34a'); ell(52, 30, 3.5, 3, '#f0d47a');
  },
  wall({ grad, rr }) {
    for (let i = 0; i < 4; i++) {
      const x = 14 + i * 18;
      rr(x, 16, 15, 62, 7, grad(x, 16, x + 15, 78, [[0, '#b07a42'], [1, '#7a4e24']]));
      rr(x + 3, 22, 3, 50, 1.5, 'rgba(255,230,190,.35)');
    }
    rr(8, 34, 80, 11, 5, grad(8, 34, 88, 45, [[0, '#96683c'], [1, '#63421e']]));
    rr(8, 58, 80, 11, 5, grad(8, 58, 88, 69, [[0, '#96683c'], [1, '#63421e']]));
  },
  stonewall({ grad, rr }) {
    const rows = [[14, 20], [14, 42], [14, 64]];
    rows.forEach(([x0, y], r) => {
      const off = r % 2 ? -11 : 0;
      for (let i = 0; i < 4; i++) {
        const x = x0 + off + i * 22;
        if (x < 8 || x > 70) continue;
        rr(x, y, 20, 19, 6, grad(x, y, x, y + 19, [[0, '#c2c6ca'], [1, '#7e858c']]));
        rr(x + 3, y + 3, 12, 4, 2, 'rgba(255,255,255,.45)');
      }
    });
  },
  gate({ grad, rr, ell }) {
    for (const x of [10, 74]) rr(x, 12, 12, 70, 6, grad(x, 12, x + 12, 82, [[0, '#96683c'], [1, '#5d3c1e']]));
    rr(24, 24, 22, 52, 8, grad(24, 24, 46, 76, [[0, '#b07a42'], [1, '#7a4e24']]));
    rr(50, 24, 22, 52, 8, grad(50, 24, 72, 76, [[0, '#b07a42'], [1, '#7a4e24']]));
    ell(42, 50, 4.5, 4.5, '#e6c34a'); ell(54, 50, 4.5, 4.5, '#e6c34a');
  },
  spike({ c, grad, rr }) {
    for (let i = 0; i < 4; i++) {
      const x = 20 + i * 19;
      c.beginPath();
      c.moveTo(x - 9, 76);
      c.quadraticCurveTo(x - 4, 40, x, 14);
      c.quadraticCurveTo(x + 4, 40, x + 9, 76);
      c.closePath();
      c.fillStyle = grad(x - 9, 14, x + 9, 76, [[0, '#d8b078'], [1, '#8a5f30']]);
      c.fill();
    }
    rr(8, 70, 80, 12, 6, grad(8, 70, 88, 82, [[0, '#96683c'], [1, '#63421e']]));
  },
  turret({ grad, rr, ell }) {
    rr(52, 34, 38, 15, 7, grad(52, 34, 90, 49, [[0, '#5a6a72'], [1, '#22282c']])); // 砲身
    ell(44, 44, 24, 22, grad(20, 22, 68, 66, [[0, '#c89a5e'], [1, '#7a4e24']])); // 本体
    ell(36, 34, 10, 6, 'rgba(255,235,200,.55)', -0.4);
    rr(26, 62, 36, 10, 5, grad(26, 62, 62, 72, [[0, '#96683c'], [1, '#5d3c1e']]));
    rr(18, 72, 14, 10, 5, '#6e4a2c'); rr(56, 72, 14, 10, 5, '#6e4a2c');
  },
  campfire({ c, grad, rr, ell }) {
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      ell(48 + Math.cos(a) * 30, 72 + Math.sin(a) * 9, 10, 8,
        grad(38, 64, 58, 80, [[0, '#b8bcc0'], [1, '#6e747a']]));
    }
    rr(24, 66, 48, 11, 5, grad(24, 66, 72, 77, [[0, '#96683c'], [1, '#5d3c1e']]));
    const flame = (w, h, stops) => {
      c.beginPath();
      c.moveTo(48 - w, 70);
      c.bezierCurveTo(48 - w, 70 - h * 0.5, 48 - w * 0.3, 70 - h * 0.72, 48, 70 - h);
      c.bezierCurveTo(48 + w * 0.3, 70 - h * 0.72, 48 + w, 70 - h * 0.5, 48 + w, 70);
      c.closePath();
      c.fillStyle = grad(48, 70 - h, 48, 70, stops);
      c.fill();
    };
    flame(20, 56, [[0, '#f5a83c'], [1, '#d8541e']]);
    flame(12, 40, [[0, '#ffd76a'], [1, '#f07a28']]);
    flame(6, 24, [[0, '#fff3b0'], [1, '#ffb03c']]);
  },
};
function pxIconUrl(name) {
  if (pxIconCache[name]) return pxIconCache[name];
  const tint = { rifle2: '#7fc4e8', rifle3: '#8bc34a', rifle4: '#e6c34a' }[name];
  const base = name.startsWith('rifle') && name !== 'rifle' ? 'rifle' : name;
  const painter = ICON_PAINTERS[base];
  if (!painter) return null;
  return (pxIconCache[name] = smoothIconCanvas((h) => painter(h, tint)));
}
const armorIconCache = {};
function armorIconUrl(def) {
  if (armorIconCache[def.key]) return armorIconCache[def.key];
  const url = smoothIconCanvas(({ c, grad, rr, ell }) => {
    const main = grad(14, 10, 82, 86, [[0, def.color], [1, def.trim]]);
    if (def.slot === 'hat') {
      c.beginPath(); // 帽子の山（丸み）
      c.moveTo(24, 58);
      c.bezierCurveTo(24, 28, 36, 14, 48, 14);
      c.bezierCurveTo(60, 14, 72, 28, 72, 58);
      c.closePath(); c.fillStyle = main; c.fill();
      ell(38, 30, 11, 7, 'rgba(255,255,255,.45)', -0.5);
      rr(12, 56, 72, 14, 7, grad(12, 56, 84, 70, [[0, def.trim], [1, def.color]])); // つば
    } else if (def.slot === 'clothes') {
      c.beginPath(); // 服（袖つきの輪郭）
      c.moveTo(36, 16); c.lineTo(18, 26); c.quadraticCurveTo(12, 30, 15, 44);
      c.lineTo(26, 48); c.lineTo(26, 80); c.quadraticCurveTo(26, 84, 31, 84);
      c.lineTo(65, 84); c.quadraticCurveTo(70, 84, 70, 80);
      c.lineTo(70, 48); c.lineTo(81, 44); c.quadraticCurveTo(84, 30, 78, 26);
      c.lineTo(60, 16); c.quadraticCurveTo(48, 26, 36, 16);
      c.closePath(); c.fillStyle = main; c.fill();
      rr(26, 66, 44, 8, 4, def.trim);
      ell(40, 38, 9, 16, 'rgba(255,255,255,.28)', 0.2);
    } else { // 靴
      for (const x of [16, 52]) {
        c.beginPath();
        c.moveTo(x, 20); c.lineTo(x + 18, 20); c.lineTo(x + 18, 56);
        c.quadraticCurveTo(x + 30, 62, x + 30, 72);
        c.quadraticCurveTo(x + 30, 80, x + 22, 80);
        c.lineTo(x, 80); c.closePath();
        c.fillStyle = main; c.fill();
        rr(x, 72, 30, 9, 4, def.trim);
        rr(x, 20, 18, 9, 4, def.trim);
        ell(x + 7, 42, 4, 14, 'rgba(255,255,255,.3)');
      }
    }
  });
  return (armorIconCache[def.key] = url);
}
function bagIconHtml(iconSpec, cls) {
  const [kind, name] = iconSpec.split(':');
  if (kind === 'armor') {
    const def = armorDef(name);
    if (def) return `<img class="${cls}" src="${armorIconUrl(def)}" alt="">`;
    return `<div class="${cls} bagIconFallback">?</div>`;
  }
  const src = pxIconUrl(name);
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
        width: 80%; height: 80%; object-fit: contain; pointer-events: none; }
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
      .bagDetailIcon { width: 44px; height: 44px; object-fit: contain;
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
        width: 76%; height: 76%; object-fit: contain; pointer-events: none; }
      .bagBuildSlot .bagLabel { position: absolute; left: 2px; bottom: 1px; font-size: 9px; color: #fff;
        text-shadow: 1px 1px 0 #222; pointer-events: none; white-space: nowrap; }
      .bagBuildSlot .bagCost { position: absolute; right: 2px; bottom: 1px; font-size: 10px; font-weight: bold;
        color: #ffe082; text-shadow: 1px 1px 0 #222; pointer-events: none; }
      #hotbar .slot .hotIcon { position: absolute; left: 50%; top: 42%; transform: translate(-50%,-50%);
        width: 78%; height: 78%; object-fit: contain; pointer-events: none; }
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
    b.onclick = () => { buildKind = b.dataset.build; openPanel(null); toast('向いている方向に攻撃ボタン/クリックで設置。Rで縦横'); };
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
  if (e.pointerType !== 'mouse') return;
  const pos = screenToLocal(e.clientX, e.clientY);
  mouse.x = pos.x; mouse.y = pos.y; mouse.seen = true; mouse.type = 'mouse';
});
canvas.addEventListener('pointerdown', (e) => {
  const pos = screenToLocal(e.clientX, e.clientY);
  if (e.pointerType === 'mouse') {
    mouse.x = pos.x; mouse.y = pos.y; mouse.seen = true; mouse.type = 'mouse';
    mouse.down = true;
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

// スマホ用スティック移動（回転モードでは座標変換）
function stickDirFromOffset(dx, dy) {
  const len = Math.hypot(dx, dy);
  if (len < 8) return { dx: 0, dy: 0 };
  const n = Math.min(1, len / 44);
  return { dx: dx / len * n, dy: dy / len * n };
}
function initControlsUI() {
  if (!document.getElementById('controlsStyle')) {
    const style = document.createElement('style');
    style.id = 'controlsStyle';
    style.textContent = `
      #canvas { image-rendering: auto; }
      #stickBase { touch-action: none; user-select: none; -webkit-user-select: none; }
    `;
    document.head.appendChild(style);
  }
  const base = $('stickBase'), knob = $('stickKnob');
  if (!base || base.dataset.bound) return;
  base.dataset.bound = '1';
  const setDir = (e) => {
    const r = base.getBoundingClientRect();
    let sdx = e.clientX - (r.left + r.width / 2);
    let sdy = e.clientY - (r.top + r.height / 2);
    const slen = Math.hypot(sdx, sdy);
    if (slen > 40) { sdx = sdx / slen * 40; sdy = sdy / slen * 40; }
    if (knob) knob.style.transform = `translate(calc(-50% + ${sdx}px), calc(-50% + ${sdy}px))`;
    // 回転モードでは画面座標をゲーム座標へ変換
    let dx, dy;
    if (rotated) { dx = sdy; dy = -sdx; } else { dx = sdx; dy = sdy; }
    const d = stickDirFromOffset(dx, dy);
    stick.dx = d.dx; stick.dy = d.dy;
  };
  const end = (e) => {
    if (e.pointerId !== stick.id) return;
    stick.active = false; stick.dx = 0; stick.dy = 0; stick.id = null;
    if (knob) knob.style.transform = 'translate(-50%,-50%)';
    sendInput(); // 指を離した瞬間に入力ゼロを送り、サーバー側もすぐ止める
  };
  base.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    stick.active = true; stick.id = e.pointerId;
    try { base.setPointerCapture(e.pointerId); } catch (_) {}
    setDir(e);
  });
  base.addEventListener('pointermove', (e) => {
    if (!stick.active || e.pointerId !== stick.id) return;
    e.preventDefault(); setDir(e);
  });
  base.addEventListener('pointerup', end);
  base.addEventListener('pointercancel', end);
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
  let dx = stick.dx, dy = stick.dy;
  if (keys['a'] || keys['arrowleft']) dx -= 1;
  if (keys['d'] || keys['arrowright']) dx += 1;
  if (keys['w'] || keys['arrowup']) dy -= 1;
  if (keys['s'] || keys['arrowdown']) dy += 1;
  const len = Math.hypot(dx, dy);
  if (len > 1) { dx /= len; dy /= len; }
  return { dx, dy };
}
function aimInfo(p) {
  // 攻撃方向を返す。PCはマウス方向、スマホは近くの敵へ自動照準
  const px = (p.id === myId && pred) ? pred.x : p.x;
  const py = (p.id === myId && pred) ? pred.y : p.y;
  const cssW = Number(canvas.dataset.cssW) || 800, cssH = Number(canvas.dataset.cssH) || 450;
  if (mouse.seen && mouse.type === 'mouse') {
    return { angle: Math.atan2(mouse.y - cssH / 2, mouse.x - cssW / 2),
      mode: 'mouse', sx: mouse.x, sy: mouse.y, target: null };
  }
  // スマホ: 近くの敵へ自動照準し、その敵に照準を合わせる
  if (state) {
    let best = null, bestD = 560;
    for (const e of state.enemies) {
      const rs = renderStates.get('e' + e.id);
      const ex = rs ? rs.x : e.x, ey = rs ? rs.y : e.y;
      const d = Math.hypot(ex - px, ey - py);
      if (d < bestD) { best = { ...e, x: ex, y: ey }; bestD = d; }
    }
    if (best) return { angle: Math.atan2(best.y - py, best.x - px),
      mode: 'enemy', target: best };
  }
  const mv = currentMove();
  const angle = Math.hypot(mv.dx, mv.dy) > 0.1 ? Math.atan2(mv.dy, mv.dx) : (p.aim || 0);
  return { angle, mode: 'dir', target: null };
}
function currentAim(p) { return aimInfo(p).angle; }
function sendInput() {
  const p = me(); if (!p) return;
  const mv = currentMove();
  send({ t: 'input', dx: +mv.dx.toFixed(2), dy: +mv.dy.toFixed(2),
    aim: +currentAim(p).toFixed(3), dash: !!(keys['shift']) });
}
function doAttack() {
  const p = me(); if (!p || p.dead) return;
  sendInput(); // 攻撃前に最新の向き・入力をサーバーへ伝える
  if (buildKind) {
    send({ t: 'build', kind: buildKind, vertical: buildVertical });
    return;
  }
  send({ t: 'attack' });
  lastAttackSent = performance.now();
}

// ---------- プレイヤーだけ参考画像スプライト（切り抜きをBase64埋め込み） ----------
const SPRITE_DATA = {
  playerFront: 'data:image/png;base64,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',
  playerFrontAxe: 'data:image/png;base64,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',
  playerBack: 'data:image/png;base64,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',
  playerBack2: 'data:image/png;base64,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',
  playerSide: 'data:image/png;base64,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',
  playerSideAxe: 'data:image/png;base64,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',
};
const SPRITES = {};
for (const [k, src] of Object.entries(SPRITE_DATA)) { const img = new Image(); img.src = src; SPRITES[k] = img; }
const SPRITE_CACHE = {};
function spriteCanvas(name) {
  // 軽量化: 大きな切り抜き画像を一度だけ表示サイズ近くまで縮小して使い回す
  if (SPRITE_CACHE[name]) return SPRITE_CACHE[name];
  const img = SPRITES[name];
  if (!img || !img.complete || !img.naturalWidth) return null;
  const maxH = 128;
  if (img.naturalHeight <= maxH) { SPRITE_CACHE[name] = img; return img; }
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * maxH / img.naturalHeight));
  c.height = maxH;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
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
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  if (flip) { ctx.translate(cx, 0); ctx.scale(-1, 1); ctx.translate(-cx, 0); }
  ctx.drawImage(img, cx - w / 2, bottomY - height, w, height);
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
  rect(x - 20, y - h * 0.7, 9, h * 0.35, '#35703c'); rect(x - 20, y - h * 0.7, 14, 8, '#35703c');
  rect(x + 11, y - h * 0.55, 9, h * 0.3, '#35703c'); rect(x + 5, y - h * 0.55, 14, 8, '#35703c');
  ell(x - 3, y - h * 0.6, 3, h * 0.3, 'rgba(200,255,200,.35)');
  circle(x, y - h - 2, 5, '#e53935');
}
// ---------- 描画ヘルパー ----------
function hash(n) { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); }
function rect(x, y, w, h, color) {
  ctx.fillStyle = color;
  const r = Math.min(7, Math.abs(w) / 2, Math.abs(h) / 2);
  if (r < 1.5 || w < 0 || h < 0) { ctx.fillRect(x, y, w, h); return; }
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath(); ctx.fill();
}
function circle(x, y, r, color) { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
function ell(x, y, rx, ry, color, rot = 0) {
  ctx.fillStyle = color; ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2); ctx.fill();
}
function shadow(x, y, r) { ell(x, y, r, Math.max(4, r * 0.32), 'rgba(0,0,0,.3)'); }

function drawPlayer(p, x, y, t) {
  const bob = Math.abs(Math.sin(p.walk)) * 3 * (p._blend != null ? p._blend : (p.moving ? 1 : 0));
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
  queueText(p.name, x, y - 78, { size: 15, color: p.color, bg: 'rgba(0,0,0,.55)' });
  if (p.id === myId) { ctx.fillStyle = '#ffe082'; ctx.beginPath();
    ctx.moveTo(x - 6, y - 102); ctx.lineTo(x + 6, y - 102); ctx.lineTo(x, y - 94); ctx.fill(); }
  if (p.hp < 100) { rect(x - 20, y - 72, 40, 5, 'rgba(0,0,0,.6)'); rect(x - 20, y - 72, 40 * Math.max(0, p.hp) / 100, 5, '#66bb6a'); }
  if (p.hurt) circle(x, y - 16, 34, 'rgba(255,60,40,.25)');
  if (p.dead) queueText('倒れている…', x, y - 52, { size: 17, color: '#fff', bg: 'rgba(0,0,0,.5)' });
}
function drawZombie(e, x, y) {
  const blend = e._blend != null ? e._blend : 1;
  const bob = Math.abs(Math.sin(e.walk)) * 2.5 * blend;
  const scale = 1 + ((e.mult || 1) - 1) * 0.14;
  const dir = Math.cos(e.aim) < 0 ? -1 : 1;
  const swing = Math.sin(e.walk) * 5 * blend;
  shadow(x, y + 24, 18 * scale);
  ctx.save(); ctx.translate(x, y - bob); ctx.scale(dir * scale, scale);
  rect(-11 + swing * 0.5, 0, 9, 24, '#3d4a3a'); rect(3 - swing * 0.5, 0, 9, 24, '#46543f'); // 脚
  rect(-15, -28, 30, 30, '#6b5a43'); // 胴体
  ell(-6, -18, 9, 13, 'rgba(255,240,210,.18)', 0.2);
  rect(8, -22 + swing * 0.3, 26, 8, '#7fae56'); // 前へ伸ばした腕
  rect(6, -11 - swing * 0.3, 24, 8, '#74a04e');
  rect(-13, -56, 26, 28, '#7fae56'); // 頭（緑肌）
  ell(-5, -48, 7, 9, 'rgba(230,255,190,.35)', -0.3);
  rect(-13, -56, 26, 6, '#3c4a34'); // 髪
  rect(3, -44, 5, 5, '#e8f5a0'); rect(-9, -44, 5, 5, '#e8f5a0'); // 目
  rect(0, -34, 11, 4, '#3a2a22'); // 口
  ctx.restore();
  if (e.mult > 1) {
    circle(x, y - 16, 36 * scale, ['','rgba(255,160,40,.16)','rgba(255,80,40,.18)','rgba(200,40,220,.20)'][e.mult] || '');
    queueText('×' + e.mult, x, y - 62 * scale, { size: 15, color: '#ffd54f' });
  }
  enemyHpBar(e, x, y - 34 - (scale - 1) * 60);
  if (e.hurt) circle(x, y - 16, 34, 'rgba(255,60,40,.3)');
}
function drawSkeleton(e, x, y) {
  const blend = e._blend != null ? e._blend : 1;
  const bob = Math.abs(Math.sin(e.walk)) * 2.5 * blend;
  const sScale = 1 + ((e.mult || 1) - 1) * 0.14;
  const dir = Math.cos(e.aim) < 0 ? -1 : 1;
  const swing = Math.sin(e.walk) * 5 * blend;
  shadow(x, y + 24, 16 * sScale);
  ctx.save(); ctx.translate(x, y - bob); ctx.scale(dir * sScale, sScale);
  const bone = '#e8e2d4';
  rect(-9 + swing * 0.5, 0, 6, 24, bone); rect(4 - swing * 0.5, 0, 6, 24, bone); // 脚
  rect(-11, -6, 22, 8, bone); // 骨盤
  for (let i = 0; i < 3; i++) rect(-14, -28 + i * 8, 28, 4, bone); // 肋骨
  rect(8, -24 + swing * 0.3, 20, 6, bone); // 腕
  ctx.save(); ctx.translate(30, -21 + swing * 0.3); ctx.rotate(-0.7); // 骨の武器
  rect(-2, -24, 5, 26, bone); circle(-4, -26, 6, bone); circle(5, -26, 6, bone); ctx.restore();
  rect(-12, -58, 24, 24, bone); // 頭蓋骨
  circle(4, -46, 5, '#222'); circle(-6, -46, 5, '#222');
  circle(4, -46, 2, '#9be15d'); circle(-6, -46, 2, '#9be15d');
  ctx.restore();
  if (e.mult > 1) queueText('×' + e.mult, x, y - 62 * sScale, { size: 15, color: '#ffd54f' });
  enemyHpBar(e, x, y - 34 - (sScale - 1) * 60);
  if (e.hurt) circle(x, y - 16, 32, 'rgba(255,60,40,.3)');
}
function enemyHpBar(e, x, y) {
  if (e.hp >= e.maxHp) return;
  rect(x - 20, y - 50, 40, 5, 'rgba(0,0,0,.6)');
  rect(x - 20, y - 50, 40 * Math.max(0, e.hp / e.maxHp), 5, '#e53935');
}
function drawBoss(e, x, y, t) {
  const bob = Math.abs(Math.sin(e.walk * 0.7)) * 3 * (e._blend != null ? e._blend : 1);
  circle(x, y + 54, 48, 'rgba(0,0,0,.4)');
  if (e.shockTele) {
    ctx.strokeStyle = `rgba(124,252,0,${0.5 + Math.sin(t / 90) * 0.4})`;
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(x, y, 300, 0, Math.PI * 2); ctx.stroke();
  }
  const dir = Math.cos(e.aim) < 0 ? -1 : 1;
  ctx.save(); ctx.translate(x, y - bob); ctx.scale(dir, 1);
  ctx.fillStyle = '#3a2e3e'; ctx.beginPath(); // マント
  ctx.moveTo(-30, -76); ctx.lineTo(-56, 52); ctx.lineTo(-8, 52); ctx.lineTo(-4, -70); ctx.closePath(); ctx.fill();
  rect(-24, 6, 16, 46, '#4a4a52'); rect(10, 6, 16, 46, '#3e3e46'); // 脚
  rect(-30, -62, 60, 68, '#55555e'); // 胴体（鎧）
  for (let i = 0; i < 3; i++) rect(-24, -42 + i * 12, 48, 5, '#d8d2c2'); // 肋骨
  circle(0, -26, 12, '#69f05a'); circle(0, -26, 6, '#c6ffb0'); // 緑の核
  circle(-38, -60, 19, '#6a6a72'); circle(38, -60, 19, '#6a6a72'); // 肩鎧
  rect(34, -54, 34, 14, '#55555e'); circle(70, -46, 10, '#d8d2c2'); // 腕
  ctx.save(); ctx.translate(70, -46); ctx.rotate(0.55); // 大鉈
  rect(-4, -8, 9, 34, '#4a3423');
  ctx.fillStyle = '#a8a8b0'; ctx.beginPath();
  ctx.moveTo(0, -8); ctx.lineTo(16, -72); ctx.lineTo(34, -66); ctx.lineTo(18, 2); ctx.closePath(); ctx.fill();
  ctx.restore();
  rect(-20, -108, 40, 40, '#e0dac8'); // 頭蓋骨
  circle(9, -90, 7, '#1c2416'); circle(-10, -90, 7, '#1c2416');
  circle(9, -90, 3.5, '#69f05a'); circle(-10, -90, 3.5, '#69f05a');
  ctx.fillStyle = '#b08a3e'; ctx.fillRect(-22, -118, 44, 12); // 王冠
  for (let i = 0; i < 5; i++) { ctx.beginPath();
    ctx.moveTo(-22 + i * 10, -118); ctx.lineTo(-17 + i * 10, -136); ctx.lineTo(-12 + i * 10, -118); ctx.closePath(); ctx.fill(); }
  ctx.restore();
  queueText('💀 アンデッドの王', x, y - 156, { size: 18, color: '#a5d6a7', bg: 'rgba(0,0,0,.6)' });
  rect(x - 90, y - 148, 180, 10, 'rgba(0,0,0,.65)');
  rect(x - 90, y - 148, 180 * Math.max(0, e.hp / e.maxHp), 10, '#69f05a');
  if (e.hurt) circle(x, y - 40, 80, 'rgba(255,60,40,.22)');
}
function drawMerchant(x, y, t) {
  rect(x - 52, y - 6, 104, 40, '#6d4c33'); // 屋台
  rect(x - 58, y - 52, 116, 14, '#8e3b3b'); // 屋根
  rect(x - 54, y - 40, 6, 36, '#5d4037'); rect(x + 48, y - 40, 6, 36, '#5d4037');
  circle(x - 34, y + 10, 9, '#e6c34a'); circle(x + 36, y + 10, 9, '#fb8c00'); // 商品
  const bob = Math.sin(t / 600) * 1.5;
  rect(x - 13, y - 40 + bob, 26, 26, '#4a5d7a'); // 体
  rect(x - 10, y - 60 + bob, 20, 20, '#eec39b'); // 顔
  ell(x - 4, y - 54 + bob, 5, 7, 'rgba(255,255,255,.4)', -0.3);
  rect(x - 8, y - 46 + bob, 16, 12, '#eceff1'); // 白髭
  rect(x - 12, y - 68 + bob, 24, 9, '#37474f'); // 帽子
  queueText('商人', x, y - 74, { size: 15, color: '#ffe082', bg: 'rgba(0,0,0,.55)' });
}
function buildingInteriorVisible(b) {
  if (!state) return false;
  return state.players.some((pl) => Math.abs(pl.x - b.x) < b.w / 2 + 30 && Math.abs(pl.y - b.y) < b.h / 2 + 30);
}
function drawProp(pr) {
  const x = pr.x - pr.w / 2, y = pr.y - pr.h / 2;
  if (pr.kind === 'shelf') {
    rect(x, y, pr.w, pr.h, '#5d4037');
    rect(x + 3, y + pr.h / 3, pr.w - 6, 3, '#8a6a48');
    rect(x + 3, y + pr.h * 2 / 3, pr.w - 6, 3, '#8a6a48');
  } else if (pr.kind === 'table') {
    rect(x, y, pr.w, pr.h, '#7a5a3c'); rect(x + 4, y + 4, pr.w - 8, pr.h - 8, '#8a6a48');
  } else if (pr.kind === 'bed') {
    rect(x, y, pr.w, pr.h, '#546e7a');
    rect(x + 5, y + 5, 20, pr.h - 10, '#eceff1'); // 枕
    rect(x + 28, y + 4, pr.w - 32, pr.h - 8, '#6d4c5e'); // 布団
  } else if (pr.kind === 'sofa') {
    rect(x, y, pr.w, pr.h, '#5e4a3a');
    rect(x + 5, y + 5, pr.w - 10, pr.h - 10, '#6e5844');
  } else { // crate
    rect(x, y, pr.w, pr.h, '#8a6a44');
    rect(x, y + pr.h * 0.34 - 2, pr.w, 4, '#5d4630');
    rect(pr.x - 5, pr.y - 4, 10, 12, '#c9a227');
  }
}
function drawBuilding(b, searched, lootTakenSet) {
  const x = b.x - b.w / 2, y = b.y - b.h / 2;
  const interior = buildingInteriorVisible(b);
  rect(x + 8, y + 10, b.w, b.h, 'rgba(0,0,0,.3)');
  if (interior) {
    rect(x, y, b.w, b.h, '#a07a52'); // 床
    ctx.fillStyle = 'rgba(120,52,52,.75)'; // 絨毯
    ctx.beginPath(); ctx.ellipse(b.x, b.y, b.w * 0.27, b.h * 0.24, 0, 0, Math.PI * 2); ctx.fill();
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
      queueText(lootIcon[l.kind] || armorLootIcon(l.kind) || '❓', l.x, l.y + 8 + bobY, { size: 26 });
    }
    ctx.fillStyle = '#4e3b2a'; // 壁（南中央に扉口）
    ctx.fillRect(x - 6, y - 8, b.w + 12, 16);
    ctx.fillRect(x - 8, y, 16, b.h);
    ctx.fillRect(x + b.w - 8, y, 16, b.h);
    ctx.fillRect(x - 6, y + b.h - 8, b.w / 2 - 28 + 6, 16);
    ctx.fillRect(b.x + 28, y + b.h - 8, b.w / 2 - 28 + 6, 16);
    rect(b.x - 34, y + b.h + 6, 68, 10, '#7a756f');
    return;
  }
  const bio = BIOMES[b.region || 'center'] || BIOMES.center;
  rect(x, y, b.w, b.h, bio.wall); // 壁
  rect(x + 10, y + 10, b.w - 20, b.h - 20, bio.roof); // 屋根
  if (b.region === 'north') rect(x - 4, y + b.h - 4, b.w + 8, 10, 'rgba(240,248,255,.9)'); // 雪の軒
  if (b.region === 'south') { // 砂の吹きだまり
    ctx.fillStyle = 'rgba(232,200,140,.8)';
    ctx.beginPath(); ctx.ellipse(b.x - b.w / 4, y + b.h + 8, 48, 11, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(b.x + b.w / 4, y + b.h + 8, 48, 11, 0, 0, Math.PI * 2); ctx.fill();
  }
  if (b.region === 'west') for (let i = 0; i < 3; i++) rect(x + 16 + i * ((b.w - 32) / 2), y + 8, 7, b.h - 16, 'rgba(70,48,28,.55)');
  for (let i = 0; i < 3; i++) { // 窓
    const wx = x + 26 + i * ((b.w - 72) / 2);
    if (Math.abs(wx + 10 - b.x) < 44) continue;
    rect(wx - 2, y + b.h - 36, 24, 20, bio.trim);
    rect(wx, y + b.h - 34, 20, 16, '#22303c');
  }
  const dx = b.x - 17, dy = y + b.h - 46; // ドア（南中央）
  rect(dx - 5, dy - 6, 44, 52, '#3e2f22');
  rect(dx, dy, 34, 46, bio.door);
  circle(dx + 27, dy + 24, 3.5, '#e6c34a');
  rect(b.x - 34, y + b.h + 2, 68, 10, '#7a756f');
}

function drawCar(c, searched) {
  // 上から見た車: 車体・窓・屋根・タイヤ4つ・ヘッドライトで車と分かる形
  ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.rot);
  rect(-46, -18, 96, 44, 'rgba(0,0,0,.3)'); // 影
  // タイヤ4つ（車体からはみ出す）
  for (const [wx, wy] of [[-34, -28], [30, -28], [-34, 20], [30, 20]]) {
    rect(wx - 9, wy, 18, 9, '#161616');
    rect(wx - 4, wy + 2, 8, 5, '#3a3a3a');
  }
  // 車体（前が+x方向）
  ctx.fillStyle = c.color;
  ctx.beginPath();
  ctx.moveTo(-44, -20); ctx.lineTo(28, -22);
  ctx.quadraticCurveTo(48, -20, 48, -8); ctx.lineTo(48, 8);
  ctx.quadraticCurveTo(48, 20, 28, 22); ctx.lineTo(-44, 20);
  ctx.quadraticCurveTo(-50, 20, -50, 8); ctx.lineTo(-50, -8);
  ctx.quadraticCurveTo(-50, -20, -44, -20); ctx.closePath(); ctx.fill();
  ell(-6, -12, 40, 7, 'rgba(255,255,255,.22)'); // 光沢
  // フロントガラス・屋根・リアガラス
  rect(14, -17, 12, 34, '#9fd4e8');
  rect(-16, -18, 30, 36, c.color);
  rect(-16, -18, 30, 36, 'rgba(0,0,0,.18)');
  rect(-28, -16, 11, 32, '#7fb8cc');
  rect(-46, -16, 14, 32, 'rgba(0,0,0,.12)'); // トランク
  // ヘッドライト（前・黄色）とテールランプ（後・赤）
  circle(46, -13, 5, '#ffe082'); circle(46, 13, 5, '#ffe082');
  rect(-48, -16, 4, 8, '#e53935'); rect(-48, 8, 4, 8, '#e53935');
  if (searched) { // 調べた後は色あせてドアが開いている
    rect(-48, -22, 96, 44, 'rgba(90,90,90,.45)');
    ctx.save(); ctx.translate(8, -20); ctx.rotate(-0.7); rect(-4, -22, 26, 5, c.color); ctx.restore();
    ctx.save(); ctx.translate(8, 20); ctx.rotate(0.7); rect(-4, 17, 26, 5, c.color); ctx.restore();
  }
  ctx.restore();
}
function drawStump(x, y, w) {
  rect(x - w / 2, y - 16, w, 20, '#7a5a3c');
  ctx.fillStyle = '#c9a878';
  ctx.beginPath(); ctx.ellipse(x, y - 16, w / 2, 8, 0, 0, Math.PI * 2); ctx.fill();
}
function drawResource(r, down) {
  if (down) {
    if (r.kind === 'tree') drawStump(r.x, r.y + 14, 44);
    return;
  }
  shadow(r.x, r.y + 20, 22);
  const region = biomeAt(r.x, r.y);
  if (r.kind === 'cactus') { drawCactus(r.x, r.y + 24, 84); return; }
  if (r.kind === 'tree') {
    rect(r.x - 6, r.y - 4, 12, 30, '#6e4a2c'); // 幹
    if (region === 'south') { // 枯れた木
      ctx.strokeStyle = '#7a6248'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(r.x, r.y - 20); ctx.lineTo(r.x - 32, r.y - 60);
      ctx.moveTo(r.x, r.y - 24); ctx.lineTo(r.x + 28, r.y - 72);
      ctx.moveTo(r.x, r.y - 28); ctx.lineTo(r.x + 2, r.y - 86); ctx.stroke();
    } else { // 松: 三角2段
      const green = region === 'west' ? '#2e6b34' : '#2f6b3a';
      ell(r.x, r.y - 16, 47, 26, green);
      ell(r.x - 24, r.y - 30, 28, 20, green); ell(r.x + 24, r.y - 30, 28, 20, green);
      ell(r.x, r.y - 52, 34, 24, green);
      ell(r.x, r.y - 80, 22, 20, green);
      ell(r.x - 12, r.y - 66, 13, 9, 'rgba(190,255,190,.28)', -0.4);
      if (region === 'north') circle(r.x, r.y - 96, 13, 'rgba(255,255,255,.92)'); // 雪
    }
  } else if (r.kind === 'rock') {
    ctx.fillStyle = '#8a8a8d'; ctx.beginPath();
    ctx.moveTo(r.x - 32, r.y + 20);
    ctx.bezierCurveTo(r.x - 34, r.y - 8, r.x - 16, r.y - 28, r.x + 2, r.y - 30);
    ctx.bezierCurveTo(r.x + 24, r.y - 32, r.x + 34, r.y - 6, r.x + 30, r.y + 20);
    ctx.closePath(); ctx.fill();
    ell(r.x - 10, r.y - 16, 13, 8, 'rgba(255,255,255,.4)', -0.4);
    circle(r.x + 8, r.y - 6, 4, '#e6c34a'); circle(r.x - 12, r.y + 4, 3, '#e6c34a');
    if (region === 'north') circle(r.x, r.y - 22, 16, 'rgba(255,255,255,.85)');
  } else if (r.kind === 'berry') {
    circle(r.x - 18, r.y + 4, 19, '#2e6b34'); circle(r.x + 18, r.y + 4, 19, '#357a3c');
    circle(r.x, r.y - 12, 22, '#2a6130');
    for (let i = 0; i < 7; i++) {
      const a = hash(r.x + i * 7) * Math.PI * 2, d = 8 + hash(r.y + i * 13) * 20;
      circle(r.x + Math.cos(a) * d, r.y - 2 + Math.sin(a) * d * 0.55, 4, '#c0392b');
    }
    if (region === 'north') circle(r.x, r.y - 26, 15, 'rgba(255,255,255,.85)');
  }
}
function drawStructure(s) {
  const horiz = s.w >= s.h;
  if (s.kind === 'stonewall') {
    ctx.save(); ctx.translate(s.x, s.y); if (!horiz) ctx.rotate(Math.PI / 2);
    const W = (horiz ? s.w : s.h) + 30, H = 64;
    rect(-W / 2, -H / 2, W, H, '#7d7d80');
    rect(-W / 2, -H / 2, W, 7, '#9a9a9d');
    for (let i = 1; i < 4; i++) rect(-W / 2 + i * (W / 4) - 2, -H / 2 + 8, 4, H - 14, '#5c5c5f');
    rect(-W / 2, -2, W, 4, '#5c5c5f');
    ctx.strokeStyle = '#4c4c4f'; ctx.lineWidth = 3; ctx.strokeRect(-W / 2, -H / 2, W, H);
    ctx.restore();
  } else if (s.kind === 'wall' || s.kind === 'gate') {
    ctx.save(); ctx.translate(s.x, s.y - 8); if (!horiz) ctx.rotate(Math.PI / 2);
    const W = (horiz ? s.w : s.h) + 26, H = 68;
    rect(-W / 2, -H / 2, W, H, '#7a5a3c');
    for (let i = 1; i < 5; i++) rect(-W / 2 + i * (W / 5) - 1, -H / 2, 3, H, '#63482e');
    rect(-W / 2, -H / 2 + 10, W, 9, '#6e4a2c');
    rect(-W / 2, H / 2 - 19, W, 9, '#6e4a2c');
    if (s.kind === 'gate') {
      rect(-4, -H / 2, 8, H, '#5d4037');
      circle(-12, 0, 5, '#c9a227'); circle(12, 0, 5, '#c9a227');
    }
    ctx.restore();
  } else if (s.kind === 'spike') {
    ctx.save(); ctx.translate(s.x, s.y - 6); if (!horiz) ctx.rotate(Math.PI / 2);
    const W = (horiz ? s.w : s.h) + 30;
    rect(-W / 2, 20, W, 10, '#6e4a2c');
    const n = Math.max(5, Math.round(W / 22));
    ctx.fillStyle = '#8a6a44';
    for (let i = 0; i < n; i++) {
      const px = -W / 2 + 10 + i * ((W - 20) / (n - 1));
      ctx.beginPath(); ctx.moveTo(px - 8, 26); ctx.lineTo(px, -32); ctx.lineTo(px + 8, 26); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  } else if (s.kind === 'turret') {
    shadow(s.x, s.y + 18, 26);
    rect(s.x - 24, s.y + 6, 48, 12, '#6e4a2c');
    circle(s.x, s.y - 10, 19, '#8a6a44');
    const aim = s.aim || 0;
    ctx.save(); ctx.translate(s.x, s.y - 12); ctx.rotate(aim);
    rect(6, -7, 42, 14, '#4a4a52'); rect(40, -9, 12, 18, '#33333a');
    ctx.restore();
  } else if (s.kind === 'campfire') {
    const fl = 1 + Math.sin(performance.now() / 140 + s.id) * 0.08;
    shadow(s.x, s.y + 16, 26);
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      circle(s.x + Math.cos(a) * 24, s.y + 10 + Math.sin(a) * 10, 8, '#7d7d80');
    }
    rect(s.x - 22, s.y + 4, 44, 8, '#6e4a2c');
    const flamePath = (w, h, col) => { // 炎（曲線）
      ctx.fillStyle = col; ctx.beginPath();
      ctx.moveTo(s.x - w, s.y + 8);
      ctx.bezierCurveTo(s.x - w, s.y + 8 - h * 0.5, s.x - w * 0.3, s.y + 8 - h * 0.72, s.x, s.y + 8 - h);
      ctx.bezierCurveTo(s.x + w * 0.3, s.y + 8 - h * 0.72, s.x + w, s.y + 8 - h * 0.5, s.x + w, s.y + 8);
      ctx.closePath(); ctx.fill();
    };
    flamePath(16, 46 * fl, '#e67e22');
    flamePath(10, 32 * fl, '#f5b041');
    flamePath(5, 19 * fl, '#ffe9a0');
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
function draw() {
  requestAnimationFrame(draw);
  if (!world || !state) return;
  const p = me(); if (!p) return;
  const now = performance.now();
  const dt = Math.min(0.05, Math.max(0.001, (now - (lastFrameAt || now)) / 1000));
  lastFrameAt = now;
  const cssW = Number(canvas.dataset.cssW) || wrap.clientWidth;
  const cssH = Number(canvas.dataset.cssH) || wrap.clientHeight;
  const dpr = Number(canvas.dataset.dpr) || 1;
  const zoom = Math.max(0.6, Math.min(1.25, cssH / 760));
  // 自プレイヤーは予測位置、カメラは滑らかに追従（急な揺れをなくす）
  const myPos = updatePrediction(p, dt);
  const camTargetX = myPos.x - cssW / zoom / 2, camTargetY = myPos.y - cssH / zoom / 2;
  if (!camSmooth || Math.hypot(camTargetX - camSmooth.x, camTargetY - camSmooth.y) > 320) {
    camSmooth = { x: camTargetX, y: camTargetY };
  } else {
    const ck = 1 - Math.exp(-dt * 12);
    camSmooth.x += (camTargetX - camSmooth.x) * ck;
    camSmooth.y += (camTargetY - camSmooth.y) * ck;
  }
  const camX = camSmooth.x, camY = camSmooth.y;
  textQueue.length = 0;
  viewInfo = { camX, camY, zoom, cssW, cssH };

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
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

  // 地面のまだら（粗いタイルで軽く）
  const tile = 460;
  for (let gx = Math.floor(viewL / tile); gx * tile < viewR; gx++) {
    for (let gy = Math.floor(viewT / tile); gy * tile < viewB; gy++) {
      ctx.fillStyle = hash(gx * 31 + gy * 57) > 0.5 ? 'rgba(255,255,220,.04)' : 'rgba(0,40,0,.08)';
      ctx.fillRect(gx * tile, gy * tile, tile, tile);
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
    if (r.w > r.h) for (let x = Math.max(r.x + 40, Math.floor(viewL / 200) * 200); x < Math.min(r.x + r.w, viewR); x += 200) ctx.fillRect(x, r.y + r.h / 2 - 3, 62, 6);
    else for (let y = Math.max(r.y + 40, Math.floor(viewT / 200) * 200); y < Math.min(r.y + r.h, viewB); y += 200) ctx.fillRect(r.x + r.w / 2 - 3, y, 6, 62);
  }
  // 街の名前（中心付近に表示）
  for (const t of world.towns || []) {
    const cx = t.ox + t.w / 2, cy = t.oy + 220;
    if (!inView(cx, cy, 400)) continue;
    const label = t.mult > 1 ? `${t.name}（ゾンビ×${t.mult}）` : t.name;
    queueText(label, cx, cy - 6, { size: 34, color: '#ffe082', bg: 'rgba(0,0,0,.45)' });
  }
  // 広場
  const plaza = world.plaza;
  const plazaInView = inView(plaza.x, plaza.y, plaza.r + 120);
  if (plazaInView) {
  circle(plaza.x, plaza.y, plaza.r, '#55504e');
  circle(plaza.x, plaza.y, plaza.r - 26, '#5f5957');
  ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 3;
  for (let r = 150; r < plaza.r; r += 110) { ctx.beginPath(); ctx.arc(plaza.x, plaza.y, r, 0, Math.PI * 2); ctx.stroke(); }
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
  for (let i = 0; i < 3; i++) {
    const a = now / 700 + i * 2.1;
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
  queueText('拠点コア', base.x, base.y + 46, { size: 16, color: '#e1bee7', bg: 'rgba(0,0,0,.55)' });
  }
  if (inView(world.merchant.x, world.merchant.y, 200)) drawMerchant(world.merchant.x, world.merchant.y, now);

  // ドロップ
  const dropIcon = { ammo: '🔸', food: '🍖', drink: '🥤', medkit: '🩹', rifle2: '🔫', rifle3: '🔫', rifle4: '🔫', shotgun: '💥' };
  for (const d of state.drops) {
    if (!inView(d.x, d.y)) continue;
    const bobY = Math.sin(now / 300 + d.id) * 3;
    circle(d.x, d.y + 8, 13, 'rgba(0,0,0,.3)');
    queueText(dropIcon[d.kind] || '❓', d.x, d.y + 6 + bobY, { size: 22 });
  }

  // 建築プレビュー
  if (buildKind && !p.dead) {
    const aim = currentAim(p);
    const bx = myPos.x + Math.cos(aim) * 78, by = myPos.y + Math.sin(aim) * 78;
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
  for (const e of state.enemies) {
    const view = renderView('e' + e.id, e, now, dt, false);
    chars.push({ kind: e.kind, e: view, pos: view });
  }
  for (const pl of state.players) {
    const view = renderView('p' + pl.id, pl, now, dt, true);
    chars.push({ kind: 'player', e: view, pos: view });
  }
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
  for (const f of floaters) {
    const age = (now - f.born) / 1000;
    queueText(f.text, f.x, f.y - age * 42, { size: 19, color: '#ffeb96', alpha: 1 - age });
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
    for (const s of state.structures) if (s.kind === 'campfire' && inView(s.x, s.y, 320)) lights.push({ x: s.x, y: s.y, r: 210, c: 'rgba(255,160,60,.22)' });
    for (const d of world.decor) if (d.kind === 'lamp' && inView(d.x, d.y, 320)) lights.push({ x: d.x, y: d.y, r: 150, c: 'rgba(105,240,90,.16)' });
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
    hurtFlash = Math.max(0, hurtFlash - dt * 2.4);
  }
  flushText(); // 文字は高解像度レイヤーに最後に描く（夜の暗転の上でも読める）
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
      g.font = 'bold 17px sans-serif'; g.textAlign = 'center';
      g.fillStyle = t.key === 'north' || t.key === 'south' ? '#5d4037' : '#ffe082';
      g.fillText(t.mult > 1 ? `${t.name}×${t.mult}` : t.name, (t.ox + t.w / 2) * sx, (t.oy + 300) * sy);
    }
    g.fillStyle = 'rgba(200,200,200,.35)';
    for (const b of world.buildings) g.fillRect(b.x * sx - 3, b.y * sy - 3, 6, 6);
    g.fillStyle = 'rgba(140,140,140,.8)';
    g.beginPath(); g.arc(world.plaza.x * sx, world.plaza.y * sy, world.plaza.r * sx, 0, Math.PI * 2); g.fill();
    g.font = '16px sans-serif'; g.textAlign = 'center'; g.fillStyle = '#fff';
    g.fillText('広場', world.plaza.x * sx, world.plaza.y * sy - world.plaza.r * sy - 3);
    g.fillStyle = '#ba68c8';
    g.beginPath(); g.arc(world.base.x * sx, world.base.y * sy, 8, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffe082';
    g.beginPath(); g.arc(world.merchant.x * sx, world.merchant.y * sy, 6, 0, Math.PI * 2); g.fill();
  }
  mm.clearRect(0, 0, W, H);
  mm.drawImage(minimapStatic, 0, 0);
  for (const e of state.enemies) {
    if (e.kind !== 'boss') continue;
    mm.fillStyle = '#69f05a';
    mm.beginPath(); mm.arc(e.x * sx, e.y * sy, 10, 0, Math.PI * 2); mm.fill();
    mm.fillStyle = '#10240f'; mm.font = 'bold 15px sans-serif'; mm.textAlign = 'center';
    mm.fillText('王', e.x * sx, e.y * sy + 5);
  }
  for (const pl of state.players) {
    const px = (pl.id === myId && pred) ? pred.x : pl.x;
    const py = (pl.id === myId && pred) ? pred.y : pl.y;
    mm.fillStyle = pl.color;
    mm.beginPath(); mm.arc(px * sx, py * sy, pl.id === myId ? 8 : 6.4, 0, Math.PI * 2); mm.fill();
    mm.strokeStyle = '#fff'; mm.lineWidth = 2; mm.stroke();
  }
}

// 入力送信ループ
setInterval(() => {
  if (!ws || ws.readyState !== 1 || !world || !state) return;
  sendInput();
  if ((attackHeld || mouse.down) && performance.now() - lastAttackSent > 190) doAttack();
}, 50);

initControlsUI();
applyRotate();
resize();
requestAnimationFrame(draw);

// テスト用フック（サーバー側でTEST_HOOKS=1のときだけ有効）
if (new URLSearchParams(location.search).get('test') === '1') {
  window.__csTest = (action, opts = {}) => send({ t: 'test', action, ...opts });
  window.__csWorld = () => world;
  window.__csState = () => state;
  window.__csDebug = {
    recordSnapshot, bufferPos, renderView, updatePrediction, collideClient,
    setWorldState: (w, s, id) => { world = w; state = s; myId = id;
      snapBuffer = []; renderStates = new Map(); pred = null; camSmooth = null; },
    setStick: (dx, dy) => { stick.dx = dx; stick.dy = dy; },
    queueText, flushText, drawCar, draw, pxIconUrl, armorIconUrl, stickDirFromOffset, currentMove,
    getTextQueue: () => textQueue,
    textCanvas,
    setViewInfo: (v) => { viewInfo = v; },
    getPred: () => pred,
    setPred: (v) => { pred = v; },
  };
}
