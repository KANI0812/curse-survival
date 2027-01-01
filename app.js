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
// シンプルな画面（写真風）: 常時表示は最小限。style.cssは変えずapp.jsから上書きする
(function () {
  const st = document.createElement('style'); st.id = 'simpleUiStyle';
  st.textContent = `
    #game, #canvas { touch-action: none; -webkit-touch-callout: none; }
    /* 上部中央: HP・空腹・渇きのアイコン＋バーだけ */
    #bars { left: 50%; transform: translateX(-50%); top: calc(8px + env(safe-area-inset-top));
      width: auto; max-width: 96%; display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; }
    #bars .barRow { margin: 0; gap: 5px; background: rgba(0,0,0,.45); border-radius: 999px;
      padding: 5px 10px 5px 7px; align-items: center; }
    #bars .barLabel { width: auto; font-size: 15px; }
    #bars .bar { flex: none; width: 62px; height: 10px; }
    #bars .barNum { min-width: 0; font-size: 12px; font-weight: bold; }
    #bars .barRow:nth-child(4) { display: none; }
    #bars.showBase .barRow:nth-child(4) { display: flex; }
    /* 上部右: 日数と時刻だけ。部屋コードは常時表示しない（開始時トーストのみ） */
    #hudTop { left: auto; right: 12px; top: calc(8px + env(safe-area-inset-top)); }
    #dayInfo { font-size: 15px; padding: 7px 14px; background: rgba(0,0,0,.5); }
    #roomInfo { display: none; }
    /* 回転ボタンは左上の小さなアイコンに */
    #rotateBtnGame { position: absolute; left: 12px; top: calc(8px + env(safe-area-inset-top));
      width: 44px; height: 44px; padding: 0; font-size: 20px; z-index: 6;
      background: rgba(0,0,0,.45); border-radius: 50%; }
    /* ミニマップは小さく隅に。タップで拡大 */
    #minimap { top: calc(54px + env(safe-area-inset-top)); right: 12px; opacity: .9;
      border-radius: 12px; cursor: pointer; }
    #minimap.expanded { width: 240px !important; height: 176px !important; opacity: 1; z-index: 8; }
    #eventLog { top: calc(60px + env(safe-area-inset-top)); left: 12px; font-size: 12px;
      line-height: 1.5; max-width: 46vw; }
    #eventLog div { background: rgba(0,0,0,.4); border-radius: 999px; padding: 2px 10px;
      margin-bottom: 4px; width: fit-content; max-width: 100%; }
    #toast { bottom: 176px; font-size: 15px; max-width: 94%; white-space: normal; text-align: center; }
    /* 下部中央: 手持ち5マス＋鞄ボタン。アイテム名は一瞬だけ */
    #hotbarWrap { bottom: calc(14px + env(safe-area-inset-bottom)); }
    #selectedName { font-size: 14px; opacity: 0; transition: opacity .25s; pointer-events: none; }
    #selectedName.show { opacity: 1; }
    #hotbarRow { display: flex; gap: 6px; align-items: center; justify-content: center; }
    #hotbar .slot { width: 54px; height: 54px; border-radius: 12px; touch-action: none; }
    #hotbar .slot.selected { border-color: #ffd54f; box-shadow: 0 0 0 2px rgba(255,213,79,.55); }
    .slot .sname { font-size: 10px; } .slot .count { font-size: 13px; }
    /* 十字キー: 左下に半透明の8方向キー（縦横＋斜め） */
    #stickBase { display: none !important; }
    #dpad { position: absolute; left: calc(14px + env(safe-area-inset-left));
      bottom: calc(84px + env(safe-area-inset-bottom)); width: 156px; height: 156px;
      z-index: 6; touch-action: none; user-select: none; -webkit-user-select: none; }
    .dpadBtn { position: absolute; width: 52px; height: 52px; padding: 0;
      background: rgba(255,255,255,.10); border: 2px solid rgba(255,255,255,.35);
      border-radius: 12px; color: rgba(255,255,255,.85); font-size: 22px; line-height: 1;
      touch-action: none; user-select: none; -webkit-user-select: none; }
    .dpadBtn.held { background: rgba(255,213,79,.55);
      border-color: rgba(255,213,79,.9); color: #fff; }
    #dpadUp { left: 52px; top: 0; } #dpadDown { left: 52px; bottom: 0; }
    #dpadLeft { left: 0; top: 52px; } #dpadRight { right: 0; top: 52px; }
    #dpadUp-left { left: 0; top: 0; } #dpadUp-right { right: 0; top: 0; }
    #dpadDown-left { left: 0; bottom: 0; } #dpadDown-right { right: 0; bottom: 0; }
    .dpadBtn.diag { font-size: 17px; background: rgba(255,255,255,.06); }
    .dpadCenter { position: absolute; left: 52px; top: 52px; width: 52px; height: 52px;
      background: rgba(255,255,255,.06); border-radius: 12px; pointer-events: none; }
    /* 右下: 大きな攻撃ボタン1つ＋文脈ボタン（必要なときだけ）＋建築アイコン */
    #touchBtns { display: contents; }
    .touchBtn { touch-action: none; user-select: none; -webkit-user-select: none; }
    #btnAttack { position: absolute; right: calc(18px + env(safe-area-inset-right));
      bottom: calc(88px + env(safe-area-inset-bottom)); width: 92px; height: 92px; z-index: 6;
      font-size: 34px; line-height: 1; background: rgba(150,62,38,.78);
      border-color: rgba(255,255,255,.4); }
    #btnAttack .btnSub { display: block; font-size: 13px; margin-top: 2px; }
    #btnAttack.held { filter: brightness(1.45); }
    #btnInteract { position: absolute; right: calc(122px + env(safe-area-inset-right));
      bottom: calc(104px + env(safe-area-inset-bottom)); width: 68px; height: 68px; z-index: 6;
      font-size: 14px; background: rgba(46,94,52,.85); border-color: rgba(255,255,255,.45); }
    #btnInteract.ctxHidden { display: none; }
    #btnBuild { position: absolute; right: calc(24px + env(safe-area-inset-right));
      bottom: calc(192px + env(safe-area-inset-bottom)); width: 52px; height: 52px; z-index: 6;
      font-size: 24px; background: rgba(40,52,36,.65); }
    #btnBag { width: 54px; height: 54px; border-radius: 12px; font-size: 26px;
      background: rgba(90,64,32,.85); border: 2px solid #c9a86a; }
    .bagClose { width: 44px !important; height: 44px !important; }
    .panel .closePanel { min-height: 48px; font-size: 16px; }
    @media (max-height: 500px) {
      #hotbar .slot, #btnBag { width: 48px; height: 48px; }
      #btnAttack { width: 84px; height: 84px; bottom: calc(78px + env(safe-area-inset-bottom)); }
      #btnInteract { right: calc(114px + env(safe-area-inset-right));
        bottom: calc(100px + env(safe-area-inset-bottom)); }
      /* 建築ボタンはミニマップの下に重ならないよう左へ、十字キーはホットバーより上に */
      #btnBuild { right: calc(190px + env(safe-area-inset-right));
        bottom: calc(180px + env(safe-area-inset-bottom)); }
      #dpad { width: 132px; height: 132px; bottom: calc(96px + env(safe-area-inset-bottom)); }
      .dpadBtn, .dpadCenter { width: 44px; height: 44px; }
      #dpadUp { left: 44px; } #dpadDown { left: 44px; }
      #dpadLeft { top: 44px; } #dpadRight { top: 44px; }
      .dpadCenter { left: 44px; top: 44px; }
      #bars .bar { width: 48px; }
    }
    @media (hover: hover) and (pointer: fine) {
      #dpad { opacity: .55; } #dpad:hover { opacity: 1; }
      #btnAttack, #btnBuild { opacity: .6; } #btnAttack:hover, #btnBuild:hover { opacity: 1; }
    }
    .bagIcon,.hotIcon,.bagDetailIcon{image-rendering:pixelated}
    @media (max-aspect-ratio: 3/4) {
      #bars { top: calc(56px + env(safe-area-inset-top)); }
      #minimap { top: calc(112px + env(safe-area-inset-top)); }
      #dpad { bottom: calc(150px + env(safe-area-inset-bottom)); }
      #btnAttack { bottom: calc(154px + env(safe-area-inset-bottom)); }
      #btnInteract { bottom: calc(170px + env(safe-area-inset-bottom)); }
      #btnBuild { bottom: calc(258px + env(safe-area-inset-bottom)); }
      #eventLog { top: calc(112px + env(safe-area-inset-top)); }
      /* 縦画面でもステータスが折り返してミニマップ等と重ならないようにする */
      #bars { flex-wrap: nowrap; gap: 4px; }
      #bars .barRow { padding: 4px 7px 4px 5px; gap: 3px; }
      #bars .barLabel { font-size: 13px; }
      #bars .bar { width: 38px; }
      #bars .barNum { font-size: 11px; }
      #hotbar .slot, #btnBag { width: 48px; height: 48px; }
      #btnInteract { right: calc(114px + env(safe-area-inset-right)); }
    }
    /* 90度回転モード: ビューポートは縦向きのままなので、縦画面用メディアクエリと
       物理セーフエリアをそのまま使うとボタンがずれる。回転後の横画面配置に戻し、
       セーフエリアも回転後の辺（上=物理右・右=物理下・下=物理左・左=物理上）に合わせる */
    #rotateWrap.rotated #bars { top: calc(8px + env(safe-area-inset-right)); }
    #rotateWrap.rotated #hudTop { right: calc(12px + env(safe-area-inset-bottom));
      top: calc(8px + env(safe-area-inset-right)); }
    #rotateWrap.rotated #rotateBtnGame { left: calc(12px + env(safe-area-inset-top));
      top: calc(8px + env(safe-area-inset-right)); }
    #rotateWrap.rotated #minimap { top: calc(54px + env(safe-area-inset-right));
      right: calc(12px + env(safe-area-inset-bottom)); }
    #rotateWrap.rotated #eventLog { top: calc(60px + env(safe-area-inset-right));
      left: calc(12px + env(safe-area-inset-top)); }
    #rotateWrap.rotated #hotbarWrap { bottom: calc(14px + env(safe-area-inset-left)); }
    #rotateWrap.rotated #hotbar .slot, #rotateWrap.rotated #btnBag { width: 48px; height: 48px; }
    #rotateWrap.rotated #dpad { left: calc(14px + env(safe-area-inset-top));
      bottom: calc(76px + env(safe-area-inset-left)); width: 132px; height: 132px; }
    #rotateWrap.rotated .dpadBtn, #rotateWrap.rotated .dpadCenter { width: 44px; height: 44px; }
    #rotateWrap.rotated #dpadUp { left: 44px; } #rotateWrap.rotated #dpadDown { left: 44px; }
    #rotateWrap.rotated #dpadLeft { top: 44px; } #rotateWrap.rotated #dpadRight { top: 44px; }
    #rotateWrap.rotated .dpadCenter { left: 44px; top: 44px; }
    #rotateWrap.rotated #btnAttack { right: calc(18px + env(safe-area-inset-bottom));
      bottom: calc(78px + env(safe-area-inset-left)); width: 84px; height: 84px; }
    #rotateWrap.rotated #btnInteract { right: calc(114px + env(safe-area-inset-bottom));
      bottom: calc(92px + env(safe-area-inset-left)); }
    #rotateWrap.rotated #btnBuild { right: calc(24px + env(safe-area-inset-bottom));
      bottom: calc(172px + env(safe-area-inset-left)); }`;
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
let dpad = { dir: null, id: null, altId: null, altDir: null }; // 十字キー（8方向・2本指対応）
let keyDirStack = []; // PCキー押下履歴（同時押しで斜め）
let myDir = 'down'; // 自プレイヤーの向き（8方向）
const DIR_VEC = { up: { dx: 0, dy: -1 }, down: { dx: 0, dy: 1 },
  left: { dx: -1, dy: 0 }, right: { dx: 1, dy: 0 },
  'up-left': { dx: -1, dy: -1 }, 'up-right': { dx: 1, dy: -1 },
  'down-left': { dx: -1, dy: 1 }, 'down-right': { dx: 1, dy: 1 } };
const KEY_DIR = { w: 'up', arrowup: 'up', s: 'down', arrowdown: 'down',
  a: 'left', arrowleft: 'left', d: 'right', arrowright: 'right' };
function dirOfMove(mv) {
  const dx = Math.sign(mv.dx), dy = Math.sign(mv.dy);
  if (!dx && !dy) return null;
  if (dx && dy) return (dy < 0 ? 'up' : 'down') + '-' + (dx < 0 ? 'left' : 'right');
  return dx ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
}
let lastMinimapAt = 0, minimapStatic = null, minimapStaticWorld = null;
let hudSig = '', cachedSets = null, cachedSetsAt = 0;
let attackHeld = false, lastAttackSent = 0, lastInputSent = 0, selectedNameTimer = null;
let buildKind = null, buildVertical = false;
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
};
let rotated = store.get('cs_rotated') === '1';
let hurtFlash = 0, bannerTimer = null, victoryShown = false, deadInputCleared = false;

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
  store.set('cs_rotated', rotated ? '1' : '0');
  $('rotateBtnLobby').textContent = rotated ? '⟳ 縦に戻す' : '⟳ 横画面にする';
  $('rotateBtnGame').title = rotated ? '縦に戻す' : '横画面にする';
  $('rotateHint').classList.toggle('hidden', !rotated);
  setTimeout(resize, 60);
}
$('rotateBtnLobby').onclick = () => { rotated = !rotated; applyRotate(); };
$('rotateBtnGame').onclick = () => { rotated = !rotated; applyRotate(); };

function resize() {
  if (rotated && window.innerWidth > window.innerHeight) {
    rotated = false; // 物理的に横画面なら二重回転しない
    wrap.classList.remove('rotated');
    store.set('cs_rotated', '0');
  }
  const w = wrap.clientWidth, h = wrap.clientHeight;
  // 世界の内部解像度はCSSサイズの1.0倍（0.2倍から5倍に引き上げ）。
  // 文字レイヤーだけは実解像度（最大2倍）で描いてくっきりさせる。
  const scale = 1.0;
  canvas.width = Math.max(2, Math.round(w * scale));
  canvas.height = Math.max(2, Math.round(h * scale));
  canvas.dataset.cssW = w; canvas.dataset.cssH = h; canvas.dataset.dpr = scale;
  textDpr = Math.min(2, (typeof devicePixelRatio !== 'undefined' && devicePixelRatio) || 1);
  textCanvas.width = Math.max(2, Math.round(w * textDpr));
  textCanvas.height = Math.max(2, Math.round(h * textDpr));
  // ミニマップも裏側を2倍にして文字をくっきり（表示サイズは同じ）
  if (minimap.width !== 328) {
    minimap.width = 328; minimap.height = 240;
    minimap.style.width = '120px'; minimap.style.height = '88px';
    minimapStatic = null; minimapStaticWorld = null;
  }
}
window.addEventListener('resize', resize);

// ---------- 接続 ----------
let reconnectTimer = null, reconnectDelay = 1200;
function connect(onOpen) {
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return; // 二重接続防止
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const sock = new WebSocket(`${proto}//${location.host}`);
  ws = sock;
  sock.onopen = () => { reconnectDelay = 1200; if (onOpen) onOpen(); };
  sock.onmessage = (ev) => {
    let msg; try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.t === 'error') {
      if (world) {
        // 再接続先の部屋が消えていたらロビーへ戻す（操作不能で固まらない）
        toast(msg.text);
        world = null; state = null; roomCode = ''; pred = null;
        $('game').classList.add('hidden');
        $('lobby').classList.remove('hidden');
        $('lobbyError').textContent = msg.text;
      } else $('lobbyError').textContent = msg.text;
      return;
    }
    if (msg.t === 'world') {
      const firstWorld = !world;
      world = msg.world; myId = msg.you; roomCode = msg.code;
      snapBuffer = []; renderStates = new Map(); pred = null; camSmooth = null;
      clearTimeout(reconnectTimer); reconnectDelay = 1200;
      state = null; hudSig = ''; bagSignature = ''; merchantSig = '';
      buildKind = null; fxList = []; floaters = []; victoryShown = false;
      cancelInputs(); openPanel(null);
      $('gameOver').classList.add('hidden');
      store.set('cs_room_code', roomCode);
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
  sock.onerror = () => {};
  sock.onclose = () => {
    if (ws === sock) ws = null;
    cancelInputs(); // 切断時に入力状態を固めない
    if (world && roomCode) {
      // 自動再接続: 同じ部屋・同じプレイヤーとして復帰する（広場で操作不能にならない）
      toast('接続が切れたよ。再接続中…');
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        connect(() => send({ t: 'join', code: roomCode, name: myName(), clientId: myClientId() }));
      }, reconnectDelay);
      reconnectDelay = Math.min(6000, reconnectDelay * 1.6);
    }
  };
}
let lastSentMsg = null;
function send(obj) { lastSentMsg = obj; if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }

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
    // 8方向直線移動なので、補間もまっすぐ（斜め移動は斜めに表示）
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
    // プレイヤーは青鬼風に即時切替（止まるとピタッと止まる）、敵は従来通り滑らか
    rs.blend = isPlayer ? blendTarget
      : rs.blend + (blendTarget - rs.blend) * (1 - Math.exp(-dt * 10));
    rs.aim = angleLerp(rs.aim, pos.aim || 0, 1 - Math.exp(-dt * (isSelf ? 20 : 12)));
  }
  return { ...cur, x: rs.x, y: rs.y, walk: rs.walk, aim: rs.aim,
    moving: rs.blend > 0.12, _blend: rs.blend };
}
// 自プレイヤーの衝突（サーバーと同じ判定・同じ数値をクライアントでも行い、めり込みと押し戻しを防ぐ）
const PLAYER_RADIUS = 15;
const DOOR_HALF = 42;
// 街の境界壁（サーバーの BORDER_WALLS と同じ）。接続道路の幅156だけ開いている。
function borderWallsClient() {
  if (world && Array.isArray(world.borderWalls) && world.borderWalls.length) return world.borderWalls;
  const TW = 5200, TH = 3800, t = 36, half = t / 2, gap = 78, walls = [];
  const hWall = (y, x1, x2, openX = null) => {
    if (openX == null) { walls.push({ x: x1, y: y - half, w: x2 - x1, h: t }); return; }
    walls.push({ x: x1, y: y - half, w: (openX - gap) - x1, h: t });
    walls.push({ x: openX + gap, y: y - half, w: x2 - (openX + gap), h: t });
  };
  const vWall = (x, y1, y2, openY = null) => {
    if (openY == null) { walls.push({ x: x - half, y: y1, w: t, h: y2 - y1 }); return; }
    walls.push({ x: x - half, y: y1, w: t, h: (openY - gap) - y1 });
    walls.push({ x: x - half, y: openY + gap, w: t, h: y2 - (openY + gap) });
  };
  hWall(TH, TW, TW * 2, TW + 2600); hWall(TH * 2, TW, TW * 2, TW + 2600);
  vWall(TW, TH, TH * 2, TH + 1900);
  hWall(0, TW, TW * 2); vWall(TW, 0, TH); vWall(TW * 2, 0, TH);
  vWall(0, TH, TH * 2); hWall(TH, 0, TW); hWall(TH * 2, 0, TW);
  hWall(TH * 3, TW, TW * 2); vWall(TW, TH * 2, TH * 3); vWall(TW * 2, TH * 2, TH * 3);
  vWall(TW * 2, TH, TH * 2);
  return walls;
}
function clientSolids(ent) {
  const solids = [];
  const resDown = new Set((state && state.resDown) || []);
  const RES_SOLID = { tree: [18, 16], rock: [2, 26], berry: [10, 14], cactus: [14, 14] };
  for (const r of world.resources || []) {
    const d = RES_SOLID[r.kind];
    if (!d || resDown.has(r.id)) continue;
    if (Math.abs(ent.x - r.x) > 120 || Math.abs(ent.y - r.y) > 120) continue;
    solids.push({ x: r.x, y: r.y + d[0], cr: d[1] });
  }
  for (const c of world.cars || []) {
    if (Math.abs(ent.x - c.x) > 170 || Math.abs(ent.y - c.y) > 170) continue;
    solids.push({ x: c.x, y: c.y, hw: c.w / 2, hh: c.h / 2 });
  }
  const DECOR_SOLID = { pillar: [14, 20], lamp: [16, 12], cactusDecor: [14, 12] };
  for (const d of world.decor || []) {
    const sd = DECOR_SOLID[d.kind];
    if (!sd || Math.abs(ent.x - d.x) > 110 || Math.abs(ent.y - d.y) > 110) continue;
    solids.push({ x: d.x, y: d.y + sd[0], cr: sd[1] });
  }
  for (const bw of borderWallsClient()) {
    if (Math.abs(ent.x - (bw.x + bw.w / 2)) > bw.w / 2 + 320 ||
        Math.abs(ent.y - (bw.y + bw.h / 2)) > bw.h / 2 + 320) continue;
    solids.push({ x: bw.x + bw.w / 2, y: bw.y + bw.h / 2, hw: bw.w / 2, hh: bw.h / 2 });
  }
  solids.push({ x: world.merchant.x, y: world.merchant.y + 6, hw: 84, hh: 24 });
  solids.push({ x: world.merchant.x - 122, y: world.merchant.y + 14, hw: 26, hh: 16 });
  solids.push({ x: world.merchant.x + 122, y: world.merchant.y + 14, hw: 26, hh: 16 });
  for (const b of world.buildings) {
    if (Math.abs(ent.x - b.x) > b.w / 2 + 90 || Math.abs(ent.y - b.y) > b.h / 2 + 90) continue;
    const t = 9, segW = (b.w / 2 - DOOR_HALF) / 2;
    solids.push({ x: b.x, y: b.y - b.h / 2, hw: b.w / 2, hh: t });
    solids.push({ x: b.x - b.w / 2, y: b.y, hw: t, hh: b.h / 2 });
    solids.push({ x: b.x + b.w / 2, y: b.y, hw: t, hh: b.h / 2 });
    solids.push({ x: b.x - DOOR_HALF - segW, y: b.y + b.h / 2, hw: segW, hh: t });
    solids.push({ x: b.x + DOOR_HALF + segW, y: b.y + b.h / 2, hw: segW, hh: t });
    for (const pr of b.props || []) solids.push({ x: pr.x, y: pr.y, hw: pr.w / 2, hh: pr.h / 2 });
  }
  for (const st of (state && state.structures) || []) {
    if (st.kind === 'campfire' || st.kind === 'gate') continue;
    solids.push({ x: st.x, y: st.y, hw: st.w / 2, hh: st.h / 2 });
  }
  return solids;
}
// 軸固定の衝突（サーバーと同じ）。押し出しは移動軸方向だけなので斜めに滑らない
function resolveCircleAxisClient(ent, r, cx, cy, cr, axis, dir) {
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
function resolveRectAxisClient(ent, r, s, axis, dir) {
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
function overlapPushesClient(ent, r, cx, cy, hw, hh, isCircle) {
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
function clampToTownsClient(ent) {
  if (!world || !world.towns) return;
  const r = PLAYER_RADIUS;
  if (world.towns.some((t) => ent.x >= t.ox && ent.x < t.ox + t.w && ent.y >= t.oy && ent.y < t.oy + t.h)) return;
  let best = null, bestD = Infinity;
  for (const t of world.towns) {
    const cx = Math.max(t.ox + r, Math.min(ent.x, t.ox + t.w - r));
    const cy = Math.max(t.oy + r, Math.min(ent.y, t.oy + t.h - r));
    const d = Math.hypot(ent.x - cx, ent.y - cy);
    if (d < bestD) { bestD = d; best = { x: cx, y: cy }; }
  }
  if (best) { ent.x = best.x; ent.y = best.y; }
}
function collideClient(ent, axis = null, dir = 0, solids = null) {
  const r = PLAYER_RADIUS;
  const list = solids || clientSolids(ent);
  if (axis && dir) {
    if (axis === 'x') ent.x = Math.max(r, Math.min(world.w - r, ent.x));
    else ent.y = Math.max(r, Math.min(world.h - r, ent.y));
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      if (resolveCircleAxisClient(ent, r, world.plaza.x, world.plaza.y, 95, axis, dir)) moved = true;
      if (resolveCircleAxisClient(ent, r, world.base.x, world.base.y, 46, axis, dir)) moved = true;
      for (const sd of list) {
        const dx = ent.x - sd.x, dy = ent.y - sd.y;
        if (sd.cr) {
          if (Math.abs(dx) > sd.cr + r || Math.abs(dy) > sd.cr + r) continue;
          if (resolveCircleAxisClient(ent, r, sd.x, sd.y, sd.cr, axis, dir)) moved = true;
        } else {
          if (Math.abs(dx) > sd.hw + r || Math.abs(dy) > sd.hh + r) continue;
          if (resolveRectAxisClient(ent, r, sd, axis, dir)) moved = true;
        }
      }
      if (axis === 'x') ent.x = Math.max(r, Math.min(world.w - r, ent.x));
      else ent.y = Math.max(r, Math.min(world.h - r, ent.y));
      if (!moved) break;
    }
    clampToTownsClient(ent);
    return;
  }
  ent.x = Math.max(r, Math.min(world.w - r, ent.x));
  ent.y = Math.max(r, Math.min(world.h - r, ent.y));
  for (let pass = 0; pass < 8; pass++) {
    let best = null;
    const consider = (cx, cy, hw, hh, isCircle) => {
      const pushes = overlapPushesClient(ent, r, cx, cy, hw, hh, isCircle);
      if (!pushes) return;
      for (const p of pushes) if (!best || p.amount < best.amount) best = p;
    };
    consider(world.plaza.x, world.plaza.y, 95, 95, true);
    consider(world.base.x, world.base.y, 46, 46, true);
    for (const sd of list) {
      if (Math.abs(ent.x - sd.x) > (sd.cr || sd.hw) + r || Math.abs(ent.y - sd.y) > (sd.cr || sd.hh) + r) continue;
      consider(sd.x, sd.y, sd.cr || sd.hw, sd.cr || sd.hh, !!sd.cr);
    }
    if (!best) break;
    if (best.axis === 'x') ent.x = Math.max(r, Math.min(world.w - r, best.to));
    else ent.y = Math.max(r, Math.min(world.h - r, best.to));
  }
  clampToTownsClient(ent);
}
// 8方向直線移動（サーバーの moveEntity と同じ）。軸分離の衝突解決で壁沿いに滑る
function moveClient(ent, mx, my) {
  const solids = clientSolids(ent);
  const startX = ent.x, startY = ent.y;
  const steps = Math.max(1, Math.min(8, Math.ceil(Math.max(Math.abs(mx), Math.abs(my)) / 6)));
  for (let i = 0; i < steps; i++) {
    if (mx) { ent.x += mx / steps; collideClient(ent, 'x', mx, solids); }
    if (my) { ent.y += my / steps; collideClient(ent, 'y', my, solids); }
  }
  if (!mx && !my) collideClient(ent, null, 0, solids);
  const actualX = ent.x - startX, actualY = ent.y - startY;
  return {
    x: actualX, y: actualY,
    blockedX: !!mx && Math.abs(actualX) < Math.abs(mx) * 0.35,
    blockedY: !!my && Math.abs(actualY) < Math.abs(my) * 0.35,
  };
}
// 自プレイヤーの予測移動: 入力で即座に動かし、サーバー位置とは滑らかに補正する
function updatePrediction(p, dt) {
  if (!pred || p.dead || Math.hypot(pred.x - p.x, pred.y - p.y) > 260) {
    pred = { x: p.x, y: p.y, vx: 0, vy: 0 };
    return pred;
  }
  const mv = currentMove();
  const sp = 143 * (keys['shift'] ? 1.45 : 1); // サーバーのPLAYER_SPEEDと同じ
  const mvLen = Math.hypot(mv.dx, mv.dy) || 1;
  const inputSpeed = Math.hypot(mv.dx, mv.dy) ? sp : 0; // 斜めでも等速
  // 青鬼風: 加減速なしの等速直線移動。押した瞬間に動き出し、離した瞬間にピタッと止まる
  pred.vx = mv.dx / mvLen * sp;
  pred.vy = mv.dy / mvLen * sp;
  const moved = moveClient(pred, pred.vx * dt, pred.vy * dt);
  if (moved.blockedX) pred.vx = 0; // 壁向きの速度を残さない（張り付いて動けなくなるのを防ぐ）
  if (moved.blockedY) pred.vy = 0;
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
      moveClient(pred, ex * pull, ey * pull); // 両軸まとめて寄せる（斜めずれも解消）
    }
    // back > 2 の間はその場で静止してサーバーの到着を待つ（戻らない）
  } else if (err > 20) {
    // 移動中もずれが残らないよう、許容分を超えた分を両軸で滑らかに寄せる
    const pull = (err - 20) * (1 - Math.exp(-dt * 6)) / err;
    moveClient(pred, ex * pull, ey * pull);
  }
  return pred;
}

function myClientId() {
  let id = store.get('cs_client_id');
  if (!id) {
    id = 'c' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    store.set('cs_client_id', id);
  }
  return id;
}
function myName() {
  const n = $('nameInput').value.trim() || 'プレイヤー';
  store.set('cs_name', n);
  return n;
}
$('nameInput').value = store.get('cs_name') || '';
$('createBtn').onclick = () => { $('lobbyError').textContent = '接続中…'; connect(() => send({ t: 'create', name: myName(), clientId: myClientId() })); };
$('soloBtn').onclick = () => { $('lobbyError').textContent = '接続中…'; connect(() => send({ t: 'create', name: myName(), clientId: myClientId() })); };
$('joinBtn').onclick = () => {
  const code = $('codeInput').value.trim().toUpperCase();
  if (!code) { $('lobbyError').textContent = '部屋コードを入れてね'; return; }
  $('lobbyError').textContent = '接続中…';
  connect(() => send({ t: 'join', code, name: myName(), clientId: myClientId() }));
};
$('restartBtn').onclick = () => send({ t: 'restart' });
$('codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('joinBtn').click(); });
$('nameInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('createBtn').click(); });

function handleEvents(msg) {
  for (const text of msg.events || []) {
    const div = document.createElement('div');
    div.textContent = text;
    const log = $('eventLog');
    log.appendChild(div);
    while (log.children.length > 4) log.removeChild(log.firstChild);
    setTimeout(() => { if (div.parentNode) div.remove(); }, 6000);
    if (text.includes('⚠') || text.includes('🏆')) showBanner(text);
  }
  for (const fx of msg.fx || []) {
    fx.born = performance.now();
    if (fx.type === 'msg' && fx.to === myId) toast(fx.text);
    else if (fx.type === 'openMerchant' && fx.to === myId) openPanel('merchantPanel');
    else if (fx.type === 'hurt' && fx.to === myId) hurtFlash = 1;
    else if (fx.type === 'hit') {
      floaters.push({ x: fx.x, y: fx.y, text: fx.dmg, born: performance.now() });
      if (floaters.length > 60) floaters.splice(0, floaters.length - 60);
    }
    else {
      if (fx.type === 'swing' && fx.pid === myId && pred) { fx.x = pred.x; fx.y = pred.y; }
      fxList.push(fx);
      if (fxList.length > 80) fxList.splice(0, fxList.length - 80);
    }
  }
}
let toastTimer = null, lastToastText = '', lastToastAt = 0;
function toast(text) {
  const now = performance.now();
  if (text === lastToastText && now - lastToastAt < 900) return;
  lastToastText = text; lastToastAt = now;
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
  $('bars').classList.toggle('showBase', state.phase === 'night' || state.baseHp < state.baseMaxHp);
  if (p) {
    renderHotbar(p);
    updateContextButton(p);
    if (!$('bagPanel').classList.contains('hidden')) renderBag(p);
    if (!$('merchantPanel').classList.contains('hidden')) renderMerchant(p);
  }
  if (state.victory && !victoryShown) {
    victoryShown = true;
    showBanner('🏆 7日目の夜を生き延びた！');
    toast('勝利！ このまま続けられるよ（ゾンビは少し強くなる）');
  }
  if (p && p.dead && !deadInputCleared) { deadInputCleared = true; cancelInputs(); }
  if (p && !p.dead) deadInputCleared = false;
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
      b.onpointerdown = (e) => { e.preventDefault(); useSlot(Number(b.dataset.hotbar)); };
    });
  }
  const selKey = p.selectedSlot >= 0 ? hb[p.selectedSlot] : null;
  const selDur = selKey ? durText(p, selKey) : '';
  const nameText = buildKind
    ? `建築: ${BUILD_DEFS.find((b) => b.kind === buildKind).name}（${buildVertical ? '縦' : '横'}）攻撃ボタンで設置`
    : (selKey ? ITEM_LABELS[selKey] + (selDur ? ` ${selDur}` : '') : '素手（攻撃力5）');
  const nameEl = $('selectedName');
  if (nameEl.textContent !== nameText) {
    nameEl.textContent = nameText;
    nameEl.classList.add('show'); // アイテム名は切り替えたとき一瞬だけ表示
    clearTimeout(selectedNameTimer);
    if (!buildKind) selectedNameTimer = setTimeout(() => nameEl.classList.remove('show'), 1600);
  }
}
function useSlot(i) {
  const p = me(); if (!p || panelOpen()) return;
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
  if (id) cancelInputs(); // パネル表示中は移動・攻撃と競合させない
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
  const eqArmor = p.equippedArmor && Object.values(p.equippedArmor).find((e) => e && e.key === key);
  const inst = (eqArmor && gearList(p, key).find((i) => i.id === eqArmor.id)) ||
    (p.weapon === key && gearList(p, key).find((i) => i.id === p.weaponId)) || bestGear(p, key);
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

// アイコン: Muse版のような細かいドット絵（48x48をピクセル単位で描いてキャッシュ）
const pxIconCache = {};
function pixelIconCanvas(paint) {
  const cv = document.createElement('canvas');
  cv.width = 48; cv.height = 48;
  const c = cv.getContext('2d');
  c.imageSmoothingEnabled = false;
  const r = (x, y, w, h, col) => { c.fillStyle = col; c.fillRect(x | 0, y | 0, w, h); };
  const px = (x, y, col) => r(x, y, 1, 1, col);
  // 落ち影（ドット段々）
  r(12, 43, 24, 3, 'rgba(0,0,0,.25)'); r(16, 46, 16, 2, 'rgba(0,0,0,.18)');
  paint({ c, r, px });
  return cv.toDataURL();
}
const ICON_PAINTERS = {
  food({ r }) { // 骨付き肉
    r(30, 30, 8, 6, '#f3e6cf'); r(36, 26, 7, 7, '#fff6e8'); r(34, 34, 7, 6, '#e3d3b8'); // 骨
    r(36, 28, 3, 3, '#d8c8a8');
    // 肉の塊（段々の輪郭＋陰影）
    r(12, 8, 18, 4, '#c7432f'); r(8, 12, 26, 6, '#d84f38'); r(6, 18, 28, 10, '#d84f38');
    r(8, 28, 24, 6, '#c7432f'); r(12, 34, 16, 4, '#a82e22');
    r(10, 12, 14, 4, '#f08a6b'); r(8, 16, 8, 6, '#e8705a'); // 光の当たる側
    r(14, 20, 8, 5, '#f2a18c'); r(24, 26, 6, 4, '#f2a18c'); // 脂の模様
    r(12, 14, 5, 3, '#ffd9c4'); // 光沢
    r(6, 18, 2, 10, '#8f271b'); r(32, 18, 2, 10, '#8f271b'); // 輪郭の影
  },
  drink({ r }) {
    r(20, 3, 8, 5, '#3a3a3a'); r(20, 3, 8, 2, '#6a6a6a'); // キャップ
    r(19, 8, 10, 4, '#7fc4e8'); r(16, 12, 16, 30, '#4aa3d8'); r(18, 42, 12, 3, '#2b6ea8'); // 瓶
    r(18, 14, 4, 26, '#a8dcf5'); r(28, 14, 3, 26, '#2b6ea8'); // 光沢と影
    r(16, 24, 16, 11, '#f4f8fa'); r(16, 24, 16, 2, '#c8d4dc'); // ラベル
    r(21, 27, 6, 5, '#4aa3d8'); r(23, 28, 2, 3, '#a8dcf5');
    r(19, 16, 2, 4, '#e8f6fc'); r(25, 18, 2, 3, '#e8f6fc'); // 泡
  },
  medkit({ r }) {
    r(19, 6, 10, 3, '#8a959c'); r(19, 6, 3, 6, '#8a959c'); r(26, 6, 3, 6, '#8a959c'); // 取っ手
    r(6, 12, 36, 30, '#e8ecee'); r(6, 12, 36, 4, '#ffffff'); r(6, 38, 36, 4, '#b8c0c6');
    r(6, 12, 3, 30, '#f4f8fa'); r(39, 12, 3, 30, '#9aa4ac');
    r(21, 18, 6, 18, '#d83a30'); r(15, 24, 18, 6, '#d83a30'); // 赤十字
    r(21, 18, 2, 18, '#f06050'); r(15, 24, 18, 2, '#f06050');
    r(9, 15, 4, 3, '#c8d0d6'); r(35, 15, 4, 3, '#c8d0d6'); // 留め具
  },
  berry({ r }) {
    r(18, 6, 14, 4, '#35703c'); r(22, 3, 10, 4, '#4c8a44'); r(14, 9, 8, 4, '#6ab04c'); // 葉
    r(23, 9, 3, 6, '#5d4037'); // 茎
    const berry = (x, y) => {
      r(x + 2, y, 8, 3, '#d83a50'); r(x, y + 3, 12, 7, '#c22e44');
      r(x + 2, y + 10, 8, 3, '#9c1f36'); r(x + 2, y + 2, 4, 3, '#f08090'); r(x + 3, y + 3, 2, 2, '#ffd9de');
    };
    berry(6, 16); berry(20, 13); berry(32, 20); berry(13, 28); berry(27, 31);
  },
  knife({ r }) {
    // 斜めのナイフ（段々の刃）
    r(6, 36, 12, 6, '#6e4520'); r(8, 34, 10, 4, '#8a5a30'); r(10, 38, 3, 3, '#4a3018'); // 柄
    r(17, 30, 6, 6, '#c9a227'); r(18, 31, 3, 3, '#e6c34a'); // 鍔
    r(22, 24, 8, 6, '#c8d4dc'); r(28, 18, 8, 6, '#dbe6ec'); r(34, 12, 7, 5, '#eef3f6');
    r(40, 7, 5, 4, '#ffffff'); // 切っ先
    r(24, 26, 6, 2, '#ffffff'); r(30, 20, 6, 2, '#ffffff'); // 刃の光
    r(22, 29, 8, 2, '#8fa4b2'); r(29, 23, 7, 2, '#8fa4b2');
  },
  axe({ r }) {
    r(20, 18, 6, 26, '#7a4e24'); r(20, 18, 2, 26, '#a06a35'); r(24, 18, 2, 26, '#5d3c1e'); // 柄
    r(18, 40, 10, 5, '#5d3c1e');
    // 斧の頭
    r(14, 6, 16, 6, '#8fa4b2'); r(12, 10, 20, 8, '#b8c6cf'); r(14, 18, 16, 5, '#7e939f');
    r(30, 8, 5, 14, '#eef3f6'); r(34, 11, 3, 8, '#ffffff'); // 刃先
    r(16, 8, 8, 3, '#dbe6ec'); r(20, 12, 5, 6, '#5d3c1e'); // 柄の差し込み
  },
  rifle({ r }, tint) {
    const body = tint || '#6e4a2c';
    r(4, 26, 16, 8, body); r(4, 32, 10, 8, body); r(6, 28, 12, 3, 'rgba(255,255,255,.25)'); // ストック
    r(18, 24, 16, 7, '#3a3a3a'); r(18, 24, 16, 2, '#5a5a5a'); // 本体
    r(34, 26, 11, 4, '#263238'); r(43, 25, 3, 6, '#161c20'); // 銃身
    r(24, 31, 6, 9, '#37474f'); r(25, 31, 2, 9, '#546e7a'); // マガジン
    r(20, 18, 12, 5, '#263238'); r(21, 19, 8, 2, '#7fc4e8'); r(24, 23, 3, 2, '#263238'); // スコープ
    r(14, 31, 5, 6, '#263238'); // グリップ
    if (tint) { r(18, 24, 16, 2, tint); r(34, 26, 11, 2, tint); }
  },
  shotgun({ r }) {
    r(3, 25, 15, 9, '#8a5a34'); r(3, 32, 10, 8, '#6e4520'); r(5, 27, 11, 3, '#b07a42');
    r(16, 23, 17, 8, '#3a3a3a'); r(16, 23, 17, 2, '#5a5a5a');
    r(33, 24, 12, 6, '#263238'); r(43, 23, 3, 8, '#161c20'); // 太い銃身
    r(24, 31, 11, 6, '#c9853c'); r(25, 32, 9, 2, '#e09a4a'); // ポンプ
    r(18, 18, 4, 5, '#263238'); // 照星まわり
  },
  ammo({ r }) {
    for (const x of [9, 20, 31]) {
      r(x + 2, 8, 4, 6, '#ffe9a0'); r(x + 1, 12, 6, 4, '#e6c34a'); // 弾頭
      r(x, 16, 8, 20, '#d8a832'); r(x + 1, 17, 2, 17, '#f0d47a'); r(x + 6, 17, 2, 17, '#b8862a');
      r(x, 36, 8, 5, '#a85a3c'); r(x, 39, 8, 2, '#7a4030'); // 底
    }
  },
  wood({ r }) {
    // 丸太2本（年輪つき）
    r(6, 14, 30, 12, '#8a5a30'); r(6, 14, 30, 3, '#b07a42'); r(6, 23, 30, 3, '#6e4520');
    r(34, 12, 9, 16, '#ecd2a4'); r(36, 15, 5, 10, '#d8b078'); r(38, 18, 2, 4, '#a87a48');
    r(10, 30, 28, 11, '#7a4e24'); r(10, 30, 28, 3, '#a06a35');
    r(36, 28, 8, 15, '#e2c491'); r(38, 31, 4, 9, '#c9a468'); r(39, 34, 2, 3, '#96683c');
    r(12, 19, 16, 2, '#6e4520'); r(16, 35, 14, 2, '#5d3c1e'); // 木目
  },
  stone({ r }) {
    r(14, 10, 20, 6, '#9aa0a6'); r(8, 16, 32, 8, '#8a9096'); r(6, 24, 36, 12, '#7d838a');
    r(10, 36, 28, 6, '#646a70'); r(14, 42, 20, 3, '#4e545a');
    r(12, 14, 14, 5, '#c2c8ce'); r(10, 20, 8, 8, '#aab0b6'); // 光
    r(28, 26, 4, 4, '#e6c34a'); r(16, 32, 3, 3, '#e6c34a'); r(34, 18, 3, 3, '#f0d47a'); // 鉱石
    r(24, 16, 2, 10, '#5c6268'); r(14, 28, 10, 2, '#5c6268'); // ひび
  },
  wall({ r }) {
    for (let i = 0; i < 5; i++) {
      const x = 5 + i * 8;
      r(x, 8, 7, 34, i % 2 ? '#8a5f30' : '#96683c');
      r(x, 8, 7, 3, '#c9a468'); r(x + 1, 14, 2, 24, '#b07a42'); r(x + 5, 12, 1, 28, '#63421e');
    }
    r(3, 18, 42, 6, '#7a4e24'); r(3, 18, 42, 2, '#a06a35');
    r(3, 32, 42, 6, '#7a4e24'); r(3, 32, 42, 2, '#a06a35');
    for (const x of [8, 24, 40]) { r(x, 20, 2, 2, '#3a2a18'); r(x, 34, 2, 2, '#3a2a18'); } // 釘
  },
  stonewall({ r }) {
    const rows = [8, 19, 30];
    rows.forEach((y, ri) => {
      const off = ri % 2 ? -7 : 0;
      for (let i = 0; i < 4; i++) {
        const x = 5 + off + i * 12;
        if (x < 2 || x > 36) continue;
        r(x, y, 11, 10, ri % 2 ? '#8f959c' : '#9aa0a6');
        r(x, y, 11, 2, '#c2c8ce'); r(x, y + 8, 11, 2, '#646a70'); r(x + 2, y + 3, 4, 2, '#b8bec4');
      }
    });
    r(4, 40, 40, 3, '#4e545a');
  },
  gate({ r }) {
    r(4, 6, 7, 38, '#6e4a2c'); r(37, 6, 7, 38, '#6e4a2c');
    r(4, 6, 7, 3, '#96683c'); r(37, 6, 7, 3, '#96683c');
    for (const x0 of [12, 25]) {
      for (let i = 0; i < 2; i++) {
        const x = x0 + i * 6;
        r(x, 12, 5, 28, i ? '#8a5f30' : '#96683c'); r(x, 12, 5, 2, '#c9a468'); r(x + 1, 16, 1, 20, '#b07a42');
      }
      r(x0, 18, 11, 4, '#7a4e24'); r(x0, 30, 11, 4, '#7a4e24');
    }
    r(20, 25, 3, 3, '#e6c34a'); r(25, 25, 3, 3, '#e6c34a'); // 取っ手
  },
  spike({ r }) {
    for (let i = 0; i < 4; i++) {
      const x = 8 + i * 10;
      r(x + 3, 6, 3, 6, '#e8d0a0'); r(x + 2, 12, 5, 10, '#c9a468');
      r(x, 22, 9, 14, '#a87a48'); r(x, 22, 3, 14, '#8a5f30'); r(x + 6, 22, 3, 14, '#7a4e24');
    }
    r(3, 36, 42, 6, '#6e4a2c'); r(3, 36, 42, 2, '#96683c');
    for (const x of [10, 24, 38]) r(x, 38, 2, 2, '#3a2a18');
  },
  turret({ r }) {
    r(26, 18, 18, 7, '#4a4a52'); r(42, 16, 4, 11, '#2c2c33'); r(28, 19, 14, 2, '#7a7a84'); // 砲身
    r(12, 14, 18, 16, '#96683c'); r(14, 12, 14, 4, '#b07a42'); r(12, 26, 18, 4, '#6e4a2c'); // 本体
    r(16, 18, 6, 6, '#e6c34a'); r(18, 20, 2, 2, '#8a6a1a'); // 照準レンズ
    r(18, 30, 8, 6, '#7a4e24'); // 支柱
    r(8, 36, 28, 5, '#6e4a2c'); r(8, 36, 28, 2, '#96683c'); // 土台
    r(10, 41, 8, 4, '#5d3c1e'); r(27, 41, 8, 4, '#5d3c1e'); // 脚
  },
  campfire({ r }) {
    // 炎（段々のドット）
    r(22, 4, 4, 6, '#f5a83c'); r(20, 10, 8, 7, '#f07a28'); r(17, 17, 14, 8, '#e67e22');
    r(20, 12, 8, 10, '#ffd76a'); r(22, 16, 5, 8, '#fff3b0');
    r(14, 25, 20, 6, '#d8541e');
    // 薪
    r(10, 32, 28, 5, '#6e4520'); r(14, 30, 20, 4, '#8a5a30');
    r(36, 31, 4, 5, '#ecd2a4');
    // 石の輪
    for (const [x, y] of [[6, 36], [14, 39], [23, 40], [32, 39], [39, 36]]) {
      r(x, y, 8, 6, '#8a9096'); r(x + 1, y, 6, 2, '#c2c8ce'); r(x, y + 4, 8, 2, '#646a70');
    }
    r(16, 8, 2, 2, '#ffd76a'); r(31, 6, 2, 2, '#ffd76a'); // 火の粉
  },
};
function pxIconUrl(name) {
  if (pxIconCache[name]) return pxIconCache[name];
  const tint = { rifle2: '#7fc4e8', rifle3: '#8bc34a', rifle4: '#e6c34a' }[name];
  const base = name.startsWith('rifle') && name !== 'rifle' ? 'rifle' : name;
  const painter = ICON_PAINTERS[base];
  if (!painter) return null;
  return (pxIconCache[name] = pixelIconCanvas((h) => painter(h, tint)));
}
const armorIconCache = {};
function armorIconUrl(def) {
  if (armorIconCache[def.key]) return armorIconCache[def.key];
  const url = pixelIconCanvas(({ r }) => {
    if (def.slot === 'hat') {
      r(16, 8, 16, 5, def.color); r(12, 13, 24, 8, def.color); r(12, 21, 24, 5, def.trim);
      r(15, 10, 8, 4, 'rgba(255,255,255,.35)'); // 光
      r(6, 26, 36, 6, def.trim); r(6, 26, 36, 2, def.color); // つば
      r(21, 4, 6, 5, def.trim); // てっぺんの飾り
      r(12, 17, 24, 2, 'rgba(0,0,0,.22)');
    } else if (def.slot === 'clothes') {
      r(17, 7, 14, 5, def.trim); // 襟
      r(8, 11, 9, 12, def.color); r(31, 11, 9, 12, def.color); // 袖
      r(8, 20, 9, 4, def.trim); r(31, 20, 9, 4, def.trim);
      r(15, 11, 18, 30, def.color); r(15, 11, 5, 30, 'rgba(255,255,255,.22)');
      r(28, 11, 5, 30, 'rgba(0,0,0,.18)');
      r(15, 32, 18, 5, def.trim); r(22, 32, 4, 5, '#e6c34a'); // ベルト
      r(23, 15, 2, 16, 'rgba(0,0,0,.25)'); // 前の合わせ
      for (const y of [18, 23, 28]) r(20, y, 2, 2, '#e6c34a'); // ボタン
    } else { // 靴（ブーツ2つ）
      for (const x of [7, 27]) {
        r(x, 8, 11, 20, def.color); r(x, 8, 11, 5, def.trim);
        r(x + 1, 14, 3, 14, 'rgba(255,255,255,.28)');
        r(x + 8, 14, 3, 14, 'rgba(0,0,0,.2)');
        r(x, 28, 17, 8, def.color); r(x + 12, 30, 5, 6, def.color); // つま先
        r(x, 36, 17, 5, def.trim); r(x, 36, 17, 2, 'rgba(255,255,255,.25)'); // 靴底
        r(x + 2, 18, 7, 2, 'rgba(0,0,0,.25)'); r(x + 2, 22, 7, 2, 'rgba(0,0,0,.25)'); // 紐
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
  if (!items.some((i) => i.key === bagSelected)) bagSelected = items[0].key;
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
let merchantSig = '';
function renderMerchant(p) {
  // 食料が変わったときだけ描き直す（毎スナップショット再描画でタップが消えるのを防ぐ）
  const sig = String(p.inv.food);
  if (sig === merchantSig && $('tradeList').children.length) return;
  merchantSig = sig;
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
  if (panelOpen()) return;
  const pos = screenToLocal(e.clientX, e.clientY);
  if (e.pointerType === 'mouse') {
    mouse.x = pos.x; mouse.y = pos.y; mouse.seen = true; mouse.type = 'mouse';
    mouse.down = true;
    doAttack();
    return;
  }
  // スマホの移動は左下の十字キー（画面タップでは攻撃も移動もしない）
});
window.addEventListener('pointermove', (e) => {
  if (e.pointerId !== dpad.id && e.pointerId !== dpad.altId) return;
  const pos = screenToLocal(e.clientX, e.clientY);
  dpadMoveAt(pos.x, pos.y, e.pointerId);
});
window.addEventListener('pointerup', (e) => { mouse.down = false; dpadEnd(e.pointerId); });
window.addEventListener('pointercancel', (e) => { mouse.down = false; dpadEnd(e.pointerId); });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'Escape') {
    if (panelOpen()) openPanel(null);
    else if (buildKind) { buildKind = null; toast('建築モード解除'); }
    return;
  }
  if (panelOpen() && e.key !== 'Tab' && e.key.toLowerCase() !== 'b') return; // パネル中は移動・攻撃しない
  if (e.ctrlKey || e.metaKey || e.altKey) return; // ブラウザショートカットと競合させない
  if (e.repeat && !KEY_DIR[e.key.toLowerCase()] && e.key !== ' ') return; // 長押し暴発防止
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' '].includes(e.key)) e.preventDefault();
  keys[e.key.toLowerCase()] = true;
  const kd = KEY_DIR[e.key.toLowerCase()];
  if (kd && !e.repeat) { // 最後に押した方向を優先（斜め移動にしない）
    keyDirStack = keyDirStack.filter((d) => d !== kd);
    keyDirStack.push(kd);
  }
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
  const kd = KEY_DIR[e.key.toLowerCase()];
  if (kd) { // 同じ方向のもう一方のキー（WASD/矢印）が押されていなければ外す
    const still = Object.keys(KEY_DIR).some((k) => KEY_DIR[k] === kd && keys[k]);
    if (!still) keyDirStack = keyDirStack.filter((d) => d !== kd);
  }
  if (e.key === ' ') attackHeld = false;
});

// スマホ用十字キー: 左下の8方向キー（縦横＋斜め）。指ずらしで方向変更、離して停止
function dpadDirFromOffset(dx, dy) {
  if (Math.hypot(dx, dy) < 14) return null;
  const sector = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
  return ['right', 'down-right', 'down', 'down-left', 'left', 'up-left', 'up', 'up-right']
    [(sector + 8) % 8];
}
function panelOpen() {
  return !$('bagPanel').classList.contains('hidden')
    || !$('merchantPanel').classList.contains('hidden');
}
function dpadSetDir(dir) {
  if (dpad.dir === dir) return;
  dpad.dir = dir;
  document.querySelectorAll('.dpadBtn').forEach((b) =>
    b.classList.toggle('held', b.dataset.dir === dir));
}
function dpadCenter() {
  const el = $('dpad');
  if (!el) return null;
  return { x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop + el.offsetHeight / 2 };
}
function dpadMoveAt(x, y, id) {
  const c = dpadCenter();
  if (!c) return;
  const dx = x - c.x, dy = y - c.y;
  if (Math.hypot(dx, dy) > 150) return; // 大きく外れたら方向を維持
  const dir = dpadDirFromOffset(dx, dy);
  if (id != null && id === dpad.altId) { dpad.altDir = dir; return; }
  dpadSetDir(dir); // 中心に戻すと止まる
}
function dpadStartAt(x, y, id) {
  if (panelOpen() || !world) return false;
  mouse.seen = false; // タッチ操作に戻ったら自動照準を復活させる
  const c = dpadCenter();
  const dir = c ? dpadDirFromOffset(x - c.x, y - c.y) : null;
  if (dpad.id !== null && dpad.id !== id) {
    if (dpad.altId === null) { dpad.altId = id; dpad.altDir = dir; }
    return true;
  }
  dpad.id = id;
  if (dir) dpadSetDir(dir);
  return true;
}
function dpadEnd(id) {
  if (id != null && id === dpad.altId) { dpad.altId = null; dpad.altDir = null; return; }
  if (dpad.id === null || (id != null && id !== dpad.id)) return;
  if (dpad.altId !== null) {
    // 残っている2本目の指で移動を継続する
    dpad.id = dpad.altId; dpad.altId = null;
    dpadSetDir(dpad.altDir); dpad.altDir = null;
    sendInput();
    return;
  }
  dpad.id = null;
  dpadSetDir(null);
  sendInput(); // 指を離した瞬間に入力ゼロを送り、サーバー側もすぐ止める
}
function cancelInputs() {
  dpadEnd(dpad.id);
  attackHeld = false; mouse.down = false;
  keys = {}; keyDirStack = [];
  document.querySelectorAll('.held').forEach((el) => el.classList.remove('held'));
  sendInput();
}
// フォーカス喪失・画面切替で入力が押しっぱなし扱いのまま固まらないようにする
window.addEventListener('blur', cancelInputs);
document.addEventListener('visibilitychange', () => { if (document.hidden) cancelInputs(); });
function initControlsUI() {
  if (!document.getElementById('controlsStyle')) {
    const style = document.createElement('style');
    style.id = 'controlsStyle';
    style.textContent = `#canvas { image-rendering: pixelated; }`;
    document.head.appendChild(style);
  }
  if ($('dpad')) return;
  const game = $('game');
  if (!game) return;
  const pad = document.createElement('div');
  pad.id = 'dpad';
  pad.setAttribute('aria-label', '十字キー');
  const center = document.createElement('div');
  center.className = 'dpadCenter';
  pad.appendChild(center);
  for (const [dir, ch, label] of [['up', '▲', '上'], ['down', '▼', '下'],
      ['left', '◀', '左'], ['right', '▶', '右'],
      ['up-left', '◤', '左上'], ['up-right', '◥', '右上'],
      ['down-left', '◣', '左下'], ['down-right', '◢', '右下']]) {
    const b = document.createElement('button');
    b.className = 'dpadBtn' + (dir.includes('-') ? ' diag' : '');
    b.id = 'dpad' + dir.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join('-');
    b.dataset.dir = dir;
    b.textContent = ch;
    b.setAttribute('aria-label', label);
    pad.appendChild(b);
  }
  pad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { pad.setPointerCapture(e.pointerId); } catch (_) {}
    const pos = screenToLocal(e.clientX, e.clientY);
    if (dpadStartAt(pos.x, pos.y, e.pointerId)) {
      // ボタンを直接押した場合はその方向を優先
      const dir = e.target && e.target.dataset ? e.target.dataset.dir : null;
      if (dir) dpadSetDir(dir);
    }
  });
  pad.addEventListener('lostpointercapture', (e) => dpadEnd(e.pointerId));
  pad.addEventListener('contextmenu', (e) => e.preventDefault());
  game.appendChild(pad);
}

function bindHold(id, onDown, onUp) {
  const el = $(id);
  let pid = null;
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (e.pointerType !== 'mouse') mouse.seen = false;
    if (pid !== null) return;
    pid = e.pointerId;
    try { el.setPointerCapture(e.pointerId); } catch (_) {}
    el.classList.add('held');
    onDown();
  });
  const end = (e) => {
    if (e.pointerId !== pid) return;
    pid = null;
    el.classList.remove('held');
    if (onUp) onUp();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('lostpointercapture', end);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
bindHold('btnAttack', () => { attackHeld = true; doAttack(); }, () => { attackHeld = false; });
bindHold('btnInteract', () => send({ t: 'interact' }));
bindHold('btnBag', () => openPanel($('bagPanel').classList.contains('hidden') ? 'bagPanel' : null));
bindHold('btnBuild', () => {
  if (buildKind) { buildKind = null; toast('建築モード解除'); }
  else {
    openPanel('bagPanel');
    setTimeout(() => { const el = $('buildList'); if (el) el.scrollIntoView({ block: 'center' }); }, 60);
  }
});

// 文脈ボタン: 近くに対象があるときだけ出す（商人・未調査の廃車）
function contextAction(p) {
  if (!p || !world || !state || p.dead) return null;
  const px = pred ? pred.x : p.x, py = pred ? pred.y : p.y;
  if (Math.hypot(px - world.merchant.x, py - world.merchant.y) < 110) {
    return { label: '💬 話す' };
  }
  const searched = new Set(state.searched || []);
  for (const c of world.cars || []) {
    if (searched.has(c.id)) continue;
    const d = Math.max(0, Math.hypot(px - c.x, py - c.y) - Math.max(c.w, c.h) / 2);
    if (d < 110) return { label: '🔍 調べる' };
  }
  return null;
}
function updateContextButton(p) {
  const btn = $('btnInteract');
  if (!btn) return;
  const act = panelOpen() ? null : contextAction(p);
  btn.classList.toggle('ctxHidden', !act);
  if (act && btn.textContent !== act.label) btn.textContent = act.label;
}
// 画面構成の組み替え: 鞄はホットバーの横、回転は左上アイコン、ボタンはアイコン表示
function initSimpleUI() {
  const game = $('game');
  const rotateBtn = $('rotateBtnGame');
  if (game && rotateBtn && rotateBtn.parentNode !== game) game.appendChild(rotateBtn);
  if (rotateBtn) rotateBtn.textContent = '⟳';
  const wrapEl = $('hotbarWrap'), bar = $('hotbar'), bagBtn = $('btnBag');
  if (wrapEl && bar && bagBtn && !$('hotbarRow')) {
    const row = document.createElement('div');
    row.id = 'hotbarRow';
    wrapEl.appendChild(row);
    row.appendChild(bar);
    row.appendChild(bagBtn);
  }
  if (bagBtn) { bagBtn.textContent = '🎒'; bagBtn.setAttribute('aria-label', '鞄'); }
  const atk = $('btnAttack');
  if (atk) atk.innerHTML = '⚔️<span class="btnSub">攻撃</span>';
  const build = $('btnBuild');
  if (build) { build.textContent = '🔨'; build.setAttribute('aria-label', '建築'); }
  const inter = $('btnInteract');
  if (inter) inter.classList.add('ctxHidden');
  const mmEl = $('minimap');
  if (mmEl && !mmEl.dataset.bound) {
    mmEl.dataset.bound = '1';
    mmEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      mmEl.classList.toggle('expanded');
      if (roomCode) toast(`部屋コード: ${roomCode}`);
    });
  }
  const help = document.querySelector && document.querySelector('.controlsHelp');
  if (help) help.innerHTML =
    'スマホ: 左下の8方向キーで移動（斜めも可・指ずらしで方向変更） ・ 右下の大きなボタンで攻撃（押しっぱなし可）<br>' +
    '近くに商人や車があるときだけ「話す／調べる」ボタンが出る ・ 下の手持ちと🎒で鞄<br>' +
    'PC: WASD/矢印 移動 ・ クリック/Space 攻撃 ・ E 調べる ・ 1〜5 切替 ・ F 使う ・ Tab/B 鞄 ・ C 建築 ・ R 縦横切替';
}
function currentMove() {
  // 8方向移動: 十字キー優先、PCは同時押しで斜め（反対方向は打ち消し）
  if (panelOpen()) return { dx: 0, dy: 0 };
  const meNow = me();
  if (meNow && (meNow.dead || (state && state.over))) return { dx: 0, dy: 0 };
  if (dpad.dir) { myDir = dpad.dir; return { ...DIR_VEC[dpad.dir] }; }
  const pressed = (dir) => Object.keys(KEY_DIR).some((k) => KEY_DIR[k] === dir && keys[k]);
  const dx = (pressed('right') ? 1 : 0) - (pressed('left') ? 1 : 0);
  const dy = (pressed('down') ? 1 : 0) - (pressed('up') ? 1 : 0);
  const dir = dirOfMove({ dx, dy });
  if (dir) myDir = dir;
  return { dx, dy };
}
const WEAPON_RANGE = { bare: 90, knife: 100, axe: 110, rifle: 720, rifle2: 720,
  rifle3: 720, rifle4: 720, shotgun: 380 };
function segmentRectHit(x1, y1, x2, y2, s) {
  const dx = x2 - x1, dy = y2 - y1;
  let tMin = 0, tMax = 1;
  for (const [p, d, lo, hi] of [[x1, dx, s.x - s.hw, s.x + s.hw], [y1, dy, s.y - s.hh, s.y + s.hh]]) {
    if (Math.abs(d) < 0.0001) { if (p < lo || p > hi) return false; continue; }
    let t1 = (lo - p) / d, t2 = (hi - p) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1); tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }
  return tMax > 0.02 && tMin < 0.98;
}
// 自動照準で壁の向こうの敵を狙わないための簡易LOS（サーバー判定と概ね一致）
function lineBlockedClient(x1, y1, x2, y2) {
  if (!world) return false;
  for (const b of world.buildings || []) {
    if (Math.abs(x1 - b.x) > b.w / 2 + 760 || Math.abs(y1 - b.y) > b.h / 2 + 760) continue;
    const inA = Math.abs(x1 - b.x) < b.w / 2 && Math.abs(y1 - b.y) < b.h / 2;
    const inB = Math.abs(x2 - b.x) < b.w / 2 && Math.abs(y2 - b.y) < b.h / 2;
    if (inA && inB) continue;
    if (segmentRectHit(x1, y1, x2, y2, { x: b.x, y: b.y, hw: b.w / 2, hh: b.h / 2 })) return true;
  }
  for (const st of (state && state.structures) || []) {
    if (st.kind === 'campfire' || st.kind === 'gate' || st.kind === 'spike') continue;
    if (segmentRectHit(x1, y1, x2, y2, { x: st.x, y: st.y, hw: st.w / 2, hh: st.h / 2 })) return true;
  }
  for (const bw of borderWallsClient()) { // 境界壁の向こうの敵は狙わない（弾も止まる）
    if (segmentRectHit(x1, y1, x2, y2,
      { x: bw.x + bw.w / 2, y: bw.y + bw.h / 2, hw: bw.w / 2, hh: bw.h / 2 })) return true;
  }
  for (const c of world.cars || []) {
    if (Math.abs(x1 - c.x) > 820 || Math.abs(y1 - c.y) > 820) continue;
    if (segmentRectHit(x1, y1, x2, y2, { x: c.x, y: c.y, hw: c.w / 2, hh: c.h / 2 })) return true;
  }
  return false;
}
function aimInfo(p) {
  // 攻撃方向を返す。PCはマウス方向、スマホは近くの敵へ自動照準（狙った敵IDも返す）
  const px = (p.id === myId && pred) ? pred.x : p.x;
  const py = (p.id === myId && pred) ? pred.y : p.y;
  const cssW = Number(canvas.dataset.cssW) || 800, cssH = Number(canvas.dataset.cssH) || 450;
  if (mouse.seen && mouse.type === 'mouse') {
    // カメラの滑らか追従で画面中央と自キャラがずれていても、マウスのワールド位置へ正確に狙う
    if (viewInfo) {
      const wx = viewInfo.camX + mouse.x / viewInfo.zoom;
      const wy = viewInfo.camY + mouse.y / viewInfo.zoom;
      return { angle: Math.atan2(wy - py, wx - px), mode: 'mouse', sx: mouse.x, sy: mouse.y, target: null };
    }
    return { angle: Math.atan2(mouse.y - cssH / 2, mouse.x - cssW / 2),
      mode: 'mouse', sx: mouse.x, sy: mouse.y, target: null };
  }
  if (buildKind) {
    // 建築中は敵ではなく向いている方向へ置く
    const v = DIR_VEC[myDir] || { dx: 1, dy: 0 };
    return { angle: Math.atan2(v.dy, v.dx), mode: 'dir', target: null };
  }
  // スマホ: 武器の射程内で、壁に遮られていない一番近い敵へ自動照準
  if (state) {
    const range = (WEAPON_RANGE[p.weapon] || 120) + 30;
    let best = null, bestD = range, fallback = null, fallbackD = range;
    for (const e of state.enemies) {
      const rs = renderStates.get('e' + e.id);
      const ex = rs ? rs.x : e.x, ey = rs ? rs.y : e.y;
      const d = Math.hypot(ex - px, ey - py);
      if (d < fallbackD) { fallback = { ...e, x: ex, y: ey }; fallbackD = d; }
      if (d < bestD && !lineBlockedClient(px, py, ex, ey)) {
        best = { ...e, x: ex, y: ey }; bestD = d;
      }
    }
    const target = best; // 壁の向こうの敵は狙わない
    if (target) return { angle: Math.atan2(target.y - py, target.x - px),
      mode: 'enemy', target };
  }
  const mv = currentMove();
  const angle = Math.hypot(mv.dx, mv.dy) > 0.1 ? Math.atan2(mv.dy, mv.dx) : (p.aim || 0);
  return { angle, mode: 'dir', target: null };
}
function currentAim(p) { return aimInfo(p).angle; }
function sendInput(info) {
  const p = me(); if (!p) return;
  const mv = currentMove();
  const aim = info || aimInfo(p);
  send({ t: 'input', dx: +mv.dx.toFixed(2), dy: +mv.dy.toFixed(2),
    aim: +aim.angle.toFixed(3), dash: !!(keys['shift']),
    targetId: aim.target ? aim.target.id : null });
}
function doAttack() {
  const p = me(); if (!p || p.dead || panelOpen()) return;
  const info = aimInfo(p);
  sendInput(info); // 攻撃前に最新の向き・狙った敵をサーバーへ伝える
  if (buildKind) {
    // 設置は1回だけ（押しっぱなしで素材を溶かさない）。続けたいときは鞄から選び直す
    send({ t: 'build', kind: buildKind, vertical: buildVertical });
    buildKind = null;
    lastAttackSent = performance.now();
    const nameEl = $('selectedName'); if (nameEl) nameEl.classList.remove('show');
    return;
  }
  send({ t: 'attack', targetId: info.target ? info.target.id : null });
  lastAttackSent = performance.now();
}

// ---------- 参考画像スプライト（切り抜きをBase64埋め込み） ----------
const SPRITE_DATA = {
  playerFront: 'data:image/png;base64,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',
  playerFrontAxe: 'data:image/png;base64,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',
  playerBack: 'data:image/png;base64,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',
  playerBack2: 'data:image/png;base64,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',
  playerSide: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEYAAACDCAMAAAAH1Z2xAAACf1BMVEXf3NtxaGSlnprs6OXc29Wlop7rrq7k5LP+265YNSNlYWBfVVKtrJqjnpva2NSXYzqRhHx9YD1/b1+Xf3+HenaTXkuVlX/FvLrIt7DFrJ///38qAAAeHCBmMzNEPzx/n5+Rf5G2ttqq//++wML/f3/NkV/BvsDJxL4AAABNNyssGQ81JBlsV0hqSDSMaE7zuodXRjgyKSR5Z1T+/f04NTVUVFRPSkiMc1lGKhqIW0OKd2Z0Uzv3w5GIWTzPl3FuaGWyhmi2po4TCAKqeVSxlXZGLSP+/v47QUYaFBGqqarkp3g4O0KUlZWThHK6urrIi2VlPCpWW2JPMxt+fn2alZL8/PuOZDrSy8jXo3fQqYitqKfztn1uaGN7c23Z1dNmTUOqmowmDQGOiIaZlZT6+vlbYWacl5XPtJbNyMfEhlyqfGS3g1m6trPZ2dnY1tXOy8olHiHOzMzmrIXQycb816xYWFjDvLZBHRCPiYe5trbPy8rh2tfo5+eQi4vQysfZ1NL2yqPt6OZbUT2xmZm4t7XIwbrW1tTk3djp6Obr6+rp5eRbVFBra2uHg36Qi4uKhoOZlJKmnZmwq6isp6e2sq3s5udMRkZ7dHOAbWeBe3eNiYenopytqqi+sJS3tbPX1dcAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAshvNUAAAAoHRSTlNapVOaI5gEBv/xUtAU19f/1P8IDKb/DGC06wIG/wW9CA4HA/sC/6uTAP7+/v7+/v/+/v4I/v79//7//f7////8/v78///+L/77BP/+CP4G//7//gSrZ//t//72/8X7+v77/fb7UP/Q/3f////6CpGU/gv/1f8E9/zPkbL8FBdRef+J/wtr87BzMU/7zQa5bK6Ms3HQs3oJ1v7OhZEu/902GMTinQAAELZJREFUeNqNmod/20aWx+menmwv12/37jDAAEQjCBJiEZuoRlGU1WjTopqLZNmWux3HJeue3jZ1k3/1fm8GAItke99HlSK++L0yM28GSih7zFGU2vy+VlMcR9nXEoO/zu1M/X7q44fHT+5n3/9Ym5qaeqvhvAozLr/9vFbXLE2jT/qw8EFf3Ju1WO/L1SjO7tTUb27yujZkBLIObEy9Nb674+zlDGDmlNo7X71389sUM1OetFRoPJXyXL528+bpn3/+SWm8GOMc+3Xt4RfrtucxjdnZPVbgJiNqofNQ2RPqATXzo7alkgtmH2Y6/Gpz06U/qtYX80/jMO7BNA43rmTrLMVtw7ZtI7J0aLbNuWd6HvdYYfGKo0zthxl3GveufJ/lGuN2dhq3JpItvspvwvgKYSzLXt8YCnOIuaYo//cIkTVNTv6k7WETNI6/pzyrrqZO33X2wTiO8/TrrKrx+LJ0qGWAxcHxTGZprvf2hjJ3bAgzrjj3zne5ZdoUT4MY+AhDJAmBzkkRgUwG0PQRRfnzEGZXeavNXTPFyR9EM50WsZUx7sNkDaEHUWbeJ7Uhp+DkxuM1tWRSYo29NohZQfg803QLjy88c/owTsNxbl/3LNUkj9KDiY5RnHM79oosNd2+shEPL2AUZ+N7hkFjCgreLC5OZ/tAcb5ktijQVl1rX4irMKEcBeajusqYiTvyQNf5PhZistkeplQfwDTG7xwqlFTLdRksHs7MpclB/KZZJhfpliUoMcyyuhf7MHDq+VpJDCUtxIDDIoim4k8uhjxdDBKPosPc6c+dGOOgaN7BNMWEmbEbJv2o60GAH1ApzKW7pHoY6CkccKj8pZqztz+ZNusYSwXbNmloI65ZSq38kX7hoUjciyRhLgoxSoxxPsMUg3LqTE9Pd4AJB7QRBIbEIH82jTWIAM0SJHBASn2ScOakV4lvPipZkIraEm+3qYSRZVsPImI6zXWOCQdFQ8PAkqSUZ2pri3fCiTBxqlCybOQRF1EyI09sXY8wWcKQKLoNE4G3KNqm1mk3Isz7hZLbyXK6t0FqqOzoCl38mM3KXzhVdVYGF5IsJr53Lu7M7cZqXDtNF6UNSk80TegmN2I1K1zES6YPOlANruumfutEo4EwTKRITktUY1zOLL3JhwcCI/6Ov3IRa0vjB3Z3wrk0xqQ4zbWmLDC+ByNmnkCqoTrG+mGxzqPrP8kCFBguMaIedDOyD/HC4KD6UKjhuqAh2manc4TKF5jnHYFhYezkUOgtlbK2TeEnN8MfTMmhUX68RqukUFPlYZmq+5mAUfWteD3Mh2GoWYSZf1NltsD4vl+t+vQV36uMfqwKMVX6JiolylSIgVsR5jGvM8+r4ratzNDsKUdFGhMrbhMP3RUKscCkWE8NnIJukqJvFYszsPxe29LhHPnHVlY86Rwo/ZiNky4FgOHuZVjxHGwmtG38XiyWy1vlHJTgbQiSiHiY2D6Mc+T8NBoASJGelLfPSQNluyxfK86AZuiMZjDBwgBfGcQod5982eaqTu/zW37LyOf/Z0b6dq644Pus1dLL5Fg5o2t1mToRb48qp6cGNXjlu1W9mE+36E3p5YnI8vmcuoqXmoSZKRvcF9nXVBrh3iAGI91ZLKwG+WQxwBv84kgytmWDwH56aeJEciJfLOohBt9cNoyZuwNMLnn1jOFrWqsy0uOMlCkW+vLIieRIcimfD1TRS4oytRj39qhRjZHXkiEmeeJEiLlfpNLWz9xPRhiaRXUdFUkcppasAUxHNXpqSIZUNLKFV1RzGeSRE0tLhFEZT5fLafhviZx9PohZGCGMGmKSIUaqgVMnkicmgNGYhsqYyVcMwlid9tk7zni4agKThZrXkmmh5n4vOCPbQxif+bwC7ypCTeGLw9H0Fzt1BrFB7PzK1RgzMpJGLFdbhDlxAvnXVV8L8sBQUi/V124pyseOMoBJXk2WdVMPlgVFejay3aKxJtQkqYxQjDkxyDK4Y33tyFGn1woIp4KRq8nkmTNnZHhHQkVL+UqxmE8mKXXAFDG6tiXG11ShZghjADMiLPom/UrGgZoQ14sJYPlPHGpKnR/3wbwW6eirvzhnEeacwFRQzyUrtf5lX7d1tIeRAUlGopLSm0HMdrmY5TrTVK99qDaEoSoeiTA9S/YKOsTMzJQzmAoxqLzOBafXYgunrnyHTEkMXbw0MbEkbKLfuyWhpmhwvaqW6qkDB5/2NfwyNnbJpkxJLUvlyM71cyaEGJq9aOmd/nRo69FQ7vypoNpnroaZAWbh3XcXyMqDGIpLMeOrl5jdWf/8zp3DzgDm8JP2tF2sLIdJWdomIzX5gQjPFMtGeotSzTrr091Tixdqczv9fbFz98dsq1W82p/piYnLEz0xGArnMLkHYooQM7tXKKwdFBuFvo3QT2umZixHQ2m4dpLJ/DlaJLL6ariUlvBRQpixr9qNMY1x58loNjDKy4MXU76FoglQyrTq0dqgtVpilcHn2qmE48QY2jbMv82ZsXw/uY9dvrxULBfTTAqxaPMQBLat+9gLPnoitq+JaH/u/HFU50WMxNi25Net4laZdg78xqqqVS2JERYAvLZ4VsG+M9prHlX+8Mf3ugYLGxy2x6q+esNn1EIy1tLD9R3vnV4/7Iw78c73mOM8uW6Hvcg+LcrqquozHb2IWHMIgyk5bTDNu4iWPxGdOjS+ufKmJ9ocLOgm2vzY8KJap2UeP0MN3cQPDFSnsRczrsyfr9L6YaGvYXY2LUYDbadoOSF1jLq+apUaMCRLD6jMDYP5qXsxhkJc+22VugbGfNWH7xTe7WIxHTDfp3WySr0IU6si05raknp+BTVn+zDOs6++Y9So4otPfUoxTz0JoujfoNaG6bZoKVhA/jLcKYAeJKsPM+Uc/uokw/1MigDVOzMqNFkWcQUmdaatsgDuEZ9ncvoKw4LGgl8tLAxhDrY9ckWn21JMER2IqdA6Sh2gpbKckdbxepDL5HIrOhzVSM8A5m/KwWmG6w0di+uKLsqTi36cegyEzFKbRjmNZYobC7kM9JBiM4AxzYwxvwkxXBcJEXcNO1ZVbHu0Vd0oEga1C8y7ukiGxLAQ82eE+EGXtQI9EBi0Q5opN3k23kU74eqqnhaYjAGfoKZF8YNXCBe75cztJJRrzn98+sN7WTNWYwS+xisV7PYqaUYxxciOMNzIkQW0NCD38F/1vhEj/JoytZZSTbEDNwmTIUyXMN0sYTAq/RiTERjxEjppgbn19AOMqY+VDzqeqhsZ3ae6wmUIMR8drVQqo9MSYwg1yKPGeUaAaOpB+E3T11xe+GRDYL71ND1jNFEVmlSjAjPa7S7HGFVPpzNUCHpOYDIZGWXc2GVW4Z2EMudMZbnfJIxqUZVLzD8AOhNh/FVG0wuN2sCQGGyHgDGRUVZKnUoo/6bMZVduNDMZU8yQLIB3aqo7OrpMGJVlhBpf57wPI+SIIZLNeqXUo4TzL8rfsysYIhRfSiLSqQmnQjWEyTXR5lB2UCyhUwIDJw3DLPHrCaVW21iDmoDma4rMIEaqMYwW9DTBESkHhCpZYLHBJIzz5ddfZHU/xFQ53UdTU4OYMuYVyKHzQ+gVmAzNYcg5vCjx84n5k5h+yVaESHrPXoyYvJiYSDDzEQT1QfMFMIGpAoPtvIaiyUnPeQDJAvOPQUymSROGxBh9GATVXAXmOWFkxFZVk+K3PwbpE2c8kZpcjGGEwe7O10X+SA3VqMSc6WEWCEOjkBYNiclFGEzKjJxalBjplB5hOKpmQA2qT29pISbXwzByKhVhcplmpCaTiRO+3FNDbplUf8Dk+jAUm1KEyWR+1wzVyITzLoZmdzTELIRysNKETqEigzg2fRi9GTtF5ZeqkI1mI6dy+Iq3MKzhgxhGdSMxGpVNM0w4jNRUKmgLYgw8IEwTfZ9aFZJzUWw4Ya4jU3VaVVfoHXiRztYwF/OeGhrh+utNRKPZpHvRihDQBNiHWaSEa1VWrdIGTGBwH38Yk2tiCOg9DG6mSwyWDS/bvS0w6o0bsm0gXUj4EGYBRY7gve4zMRrxzfdb2NtUxdEi61x5UANGXNxkfj8mEJguYbBY58gvcQay9zzFtbsHnXGMKdXIL+crWZ2cQhSDnpoQQ1N4RqzC1Flo0iGdjnuwqXI7tx1x0qYZyfvJy0VeFXOrVKOLo7EsVk2qTTK9SWu5WN2Xl5bwUUkbWPILa8drzk6DnDKWLy/lyzRmMBVQiKsaC49Pqb7kPEXTFC25aHvDjnemiH15uI1J0O7lMnrwsi5iw0iyr9F5HJ30EkZUG8YmzTeqmo465oltXIJ9uKP8lc5vbDWNrcIEqdHMFczJ2KKIYz0CEYbTOoA6keqy90XTjh5+ZktX3SM1xTkKzDsFny9fxj4Sy5A4XNRpi+J63tjkmOeGLV8YUoopLxaXsBOYuHx5izA/1KbESdvGZwUjjf48b7D4hE0TGBj5Rc1gVUx9wknNfz2fzAOT/x2uSL2h/F0e9P5y+7rRNLpFWoZCIzVjwiZda09n61eS+aXl5ZmMvmJn36CjBbGDqd3tck3Up6qFMXFdCSE9dZVEXrp0ycIntYF+lnr5ylbAutcPfrAjMQ5ELXbFmZWF4NATsjHp0Zg7KeRQvK2eaRiC1Mgh+d1DirITbcsaO1faJ7MFu9DBuh5hSI/ATII0Oem6k5FONGAh1ft2w5lzetuy3fG5Dz6YSyzyupuanZ2lx3TSJqV39AiPyBJjrS+eP99ut8+futU72e97iHgopbqpzdnZTYHB7er1Ut2aHJMPAmOM+/X8xrNEIvFs42nfPhz2X1PXfj13zfkDswSmIDH/Wre8lOdNumMCg0KalGp+cPoeyA6pGVecswKzWSAMLrlUL7Tb62spazJ8LOlNwoA5Xms0dhuNhuMo+2JMy50tFAgzKTDrF3bvPfhszI0wgmNZf5l3nP92nP7HbgMYz3I3BYY8cC+V3r6AHeCnhTFvNkWBnxV4y/pqY1x50XPNEDNb2ISgzdSYUHNxSlHeKLhjUs3mrMR87iivwpD+zc1NyosKp6DmjZQbehVl8Eht55UYZHeWbiswF/GHh20EOXzy64nRWrjyv86LnrJKzKRUM0tqNImpPV4bc6MnyAgzCme9/YKnrBLj4raoPoQHwcSgFBgnsea5sz2Oa5VSN/8JDA0Hj+4aYi4MY+qF0y/ENJSNxVQdPiFNpKYPsw7MrBxs8vWXYKaU2m1PjHD5RN0NMXPOXahJySfsnvdKzBwGgxaNPvqUmP9Ufr9eiGczl7FXqXn2yCtp1AmFzxLVevcCOeucytYttW/iehlGUQ53WQl7OfRU8lRCrY8Cs+M4hwq9Jyo0/b0QM64c+/LTA5z5ZmBwec5BaxI9/8QkWXvT0lh8/PESzJRyrL3GWLTIm+KUR1VDNfMnsVsWW1g6uGYvw/ztNC/RpjeQC5tYIeujhyjh90Zt2ikEgegQydmXYrDfpA2nfKpBBxH1NmES5zkzo9MTgSm9HCNWGVoewyAIp5Szbatq8+CfxpTih1uaeAxqWe3b+NvdNqtGxzkygy/BvHUaNYbaos/wGZJrtR/TO9quihZTPLnyq1RPpcLb+2N2lZ2LX392fNge/uLMKfcW3ZJaEgd9kZGauX0wWPJq+xidMjm/3Drw7292Oh99VBBmF+zXb94KTw1f+I8zA3atIf8hYePB8+cPvnn//VNk7596sDH8Tx3K/wMMOrAzfyjMaQAAAABJRU5ErkJggg==',
  playerSideAxe: 'data:image/png;base64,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',
  zombieFront: 'data:image/png;base64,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',
  zombieSide: 'data:image/png;base64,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',
  zombieFront2: 'data:image/png;base64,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',
  zombieSide2: 'data:image/png;base64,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',
  skeleton: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFAAAABgCAYAAACKa/UAAAAt8UlEQVR42u19eXhT1532e650JV1LsmRLsg3eJMLqBTDGYILBYEJIQsjQkECBJCzhY5gJ02mnSZrpZAhhMm3TZqZb2iEpZWsCsSGNJwQIYTNgymKME2y8AZbkBWRLtmVL8tV27/n+kK8RW4CQTMk8c57HzyNLd33vb/+951zg/8Y9DXI/X5woiiwArF27Vvy6jpmVmSWbv2B+8H81gKIosgzDhJoa6hZXna14Zc+e3VV6nV4DAAole822wUDojo6pULIIBkIYP2GilwbFNxatWNEonederlV+PwJ4pqJCYbeVckIAOFF+ZOiRQwcydTo9VBx7jSRySsUdHY8PBOHnQ0w4zMPr9VYXFkzHwYP7FQzDBP/XSGBJcYli/oL5QUnqzpw5fWH8+AnDEo1shtPZfs/Xyft4eujwCVGtURFDgmV7j9ut9ngDK97dvLnrWy+BEnhCODj7xOEPt+7dtVOsa2gcpVGKZMzi2WRkxtB7PoefDxCrtYXpcLnovr3/vbDd4WTefOuXw9Zv3Dju3XffJStXrqRfRZ3J/WTvLjWe2WK1tQomA8daLMnQxMZAr0+4GRjwB3ru+lyHDh4H7wvQJmsLvdLeFhyUmKzw8mTbQzNnYWS86fs5j8/p+lZJoORlhXBw9sclv//T5k3bqcmUyKz+h2eRNaaAAIC7u5UCgDZWFwVgx8BnlpUBAEIh4Ybvor9nWRkm5OUAAMkdPx61ddUq3hegu3btX1Qmk58f+dR3v10qLEmeIAg5Jw5/+PHx49WBoqICxWNPzJXF6VVoa+109LsKJKcYkgBAEDzU03uj5EWDdP1gWRlCIQEeT29IE6vud+F9xGRMgGlUIpqsLbBZL2Y1ebqPtDZZH0sZYmn5Vqnwjm1bF5eXfbKls6tHXLLkGWb6jIdk7u5W6vNx7dHbqdV8ovTZ5+u8YwCl36Xf1GoDfL5OnD1TD97HU6fLBQCoqKwR1Bpj3YxH/ybvbuJE5q/lNERRZJsa6ha3X275Q2Z2jvDiD1fIzUPMjKSyySmGJOlPreYT/XwAbnfHAHihkHBb4G6m0tere0bWMFI4LZ8Y4nXMpcbqzIk5GXbJtNyXAEoel1Ka9d//Xfrir375nyoAyBpTQOL0Kvj5ACR1/TIgbmb7bjWiwb5eer0eP7zeME0wGonZbKaNDVWmlou1zadPnVLfCZD/4wDOXzA/WFL8kpYQUrN++3/NTUwyiaAeVhA81OfrHPCunt4euLtbqePyJernAxBE7x1L2c1AVSl1kDEaNDbYcPov5yjv4wcekNPZTiyWVBRNn8QUb99BFy18yhQjt3fddxIoqe74scufOH54/4kfPPvsmfG5o2EyJsDT2zNw4253x8CfP9BzS/BuJYXXqyzLygYejNfjh5f3kF6Pt0sKsCUwOTVH/MEA9fMhpvq8t/i+8sL9XjcoPCXkHPisdOPPf/YW+w+rl9KXXv4ecTmvwO3u+FIVvJWdk7zs7cKY6i8uDHyn4bQUQLwEmgTkV7mvv4oTgSymSa1Wwuvh4XJeuefDsazsSx2J9JvT1YFoaYtO86K3D4d5cJzKeN8H0hotB01sDLy9fTcFQMZoBj5LanwzaVSrDQOf3e6OgW0k6VOrDdBoVXC6AEl1JQnkfTzl1ByJVuVvdTVGrTYMeOI7CUmuH3p9Avx8ACpOeYPH5X0BajIa469X25tJ5f2twgDkcu6m4A14TU45IHlflvde70B8vs7IPtc9BK/Hj1up7Le+GuPt7YbXG6ZANzQaOQEArzdMNRo50cTGfKnU6fUJaG22obbmIgUAL+8hINoQqIedkJeDlDTzAJicWkkA0K8TxL8KgIa4uPBV8PrQ3NxJT1UcoDarnfh8vAgA3W4fU1CQKy5b9jQTZ9Bek3Vcb+OOlJ2kGzdtJz5fAGq1El1d3Wx8fBws/zFKVMf6GV+vAxZLMiyWZDhdncTp6P52S2Bnd7ccAGRsfACA6lRFFT1fU49ut4/09LgH7NCZynPIzBqKohmTbwhXPJ7e0JXLXWzZ4W20pvoi5HIOanXENCQkRMzDli3viYZ4HaZNe5DJHjMMLCuD1doGL+8h/aHMwOj1eLs4NWdQKZTkW2EDAUChZGTq2CT4vH5qs7cxPT3uKHuoREP9BebAwSP+m+2blGRhvR4/aqovorXNRcJhHj7ftXbv5Ikz8t27DzLXqyvvC1CnywWpkHAvtvG+sIFqjYoAgE6nhygKvPQ9xym4WLXhS/NRrU4vxPl4ptsNRqfj+oN2gWcYGafT6SMx3XXetcft5gFAp9dzTpcLSqWqKxDwx0OrgT8YoDdzcPelBN5seDweTvrj+SD8wQD19vbdsJ3DYQ0BgKRy4TB/wzbXfyepf1JyYoxMpuS8nsjvgYA//vp9ed7v+lYBqNPpr/msVitvCHFul3FIgDGMjLtVtmIyxMBiSUOfvwenKyoHpPH6caeZyF8dQE5JMMSSSlKSjVSyfVKcOGLkMHHU8AdkmtgY+HydaLE2o7vTE5XJqJCdPYwxm830ZrGlyWgUs0dnhzVa1Q35stcboj4fTzu7Paroffx8mPb0uCGEw6n3tQ2MVi+T0QiTKVH0+XgCqMEHguCUCrywejkzpXAy3O4OnD1Tj+3FO/zDHjArV656lrBsLKsaokbOuFzy2Z4DTF1Do+jnQ4yKY0VOqUC328eo1Rwxp6cTk9FwTdgTCaW0frWa46S4MKLOLiQnG2TA2FAwFK76VjgRFaeEKSmOzH68SCblpdJv2WOGAQBO/+Uc3bOvTGhr7VQE+sI4fqSKTnhwNJE6dmlmM5YseVLSJob3BSgAyqmVRMNpmeig29HaBq/Hj0DIz5kt6TTBaBw437Hyz8NTCsbK//57r743Imv08wufW36fAij0DQEA3uuStzbbYDIaMGrUIKi4m8dgVmsLPt17QJ6cnIiG+gsAQCc8OBqRgNuPkRlDSV5+Ljy9PfD5OqFWG0hUakdCIWFA9WvO2zvr6i/E3XAOW6uo16mZFPOY2hFZo59fs2aNbN26dcJ9BaAoiiylFFpdYnH26OzvHiv/nFZXX2BmP150jWfQxMYMGH4pP05OToTJaBQBMGZLOqWIJZINBYCW5gtwtLaBD4owGT0DKaI0as7bOwMBf3x19QW909lOTKZEUa1RkQ6Xi3b3aENOZ7ti5qwnAlnZY0/fDWfmfwxAhmFCoiiyMpmsShTF5ydOnLTv399YOwsCv9DZyYeANlZSWwk4qYk0YdJoYrGkUlNSCryeTmi0hgHgImUuJVhWBk1sHDT9D8Db2wdn59Xwp67+QpzNar/Gcfq8fmqz2YjZbJY/s+yF53Jz8zBkxKj379tAWgKx/+m+39pkPXqs/DCa6s8s3rL5kDhqxHBqsSTLUtLMAzYLAHLGGaCN1RFPbw9xuzug1ycwPl8n3O6ea5gLcgUNAUDx+7vlHS4XlUACAKeznQEAVqEJh4JeubvHJ6o4OVGrOSZz7KTqSflTjqYMsbQcPLhfMWPGzODXCmBJcckNNKinnn7qK3FJJBBbmj/mUsyWFlEUnz9+cLBco+UWeD086a+qkJQ0M1qbbYiuxrQ223D6zMVQxkizPDU9jkgFVCnQjjPEsmfP1KNkZym6urqJUhkxBZkZQ6lWpxesVjvj512sFDKZ09OJistdlZKS3NdgvdheUlyiKJoxM/S1SuCaNWtuTkhccG+SCCAkUcxam6w/Sk5L333q1IlZJ8s/XWRKSqGjsnTM27/9k5CdPYx54R9fZPoBpJ99egAa1UOQnMYv/+NXtOxIJX3xh6uYrDELyNkz9VSjjRV9vgADAIlJJnHmrCeCQqhLWX2umvh8Afzt360IxxmSl+fm5sE8bETJvXAEbwvgunXrBEEQcm72GyGkJgqQux4zZswM9qt0C4D3Vy5dulcM+hdaba0id1JOnM52psmqojVflFN1bBJqay7SUNArd7pcqKv5Al5vmNqbXUKz3S6vrWmkWWMuotneQv18iNFqtbwoBjlOqYAQ6lJKaRsAGIzJjd9Z8MwAcFKv+qvcA7md17RdaJh/4LPSjT4etZzcm8KHNa1qDhlaXWLxwueWP3e3NuNWJuLBvLzEEyePTf3vP7+/6eSJM/KbESojXlcBPhDszxpCzPWBuVSRcbvdmPzgeDohLxcaLYeWVnfw8OEyZU+PG2++9cvzc+cvfq540ybf0OzstgkTJ/q+EQlkGCZkb6x5a8vmLTKvp3dM/wUa1GoltLq4OEEQcmQyWdWdxky3GjXna4T5C+a37Ni2FX4+TBOTTKLFki5arXaGUyqgVnNEq9MLnh63zNXVQ43xOhK5Fl7sdvuYiD1LpdHbAGBMpkTRlKSXBYNqv0rlYa/XnkUrVoTu1THKb+4wKpTD1FNZPlYx4yc/+WnHpPzJ+nFjhyq8vIdI9bQma8ujf/j1mvxtGzZMrm9uvnSvIAJAckpiMDnZIJtSMJY89sRc+du//q2o1erpqr97jlFxSvk7v9tES3aWMi+sWkKnTp9CXM4r5LU1b9HztRfJj//1tdrCqaMyP9tzgB46fII+NquImpL0MhBtKF4Hpc0qBMNhXiYVdD/84L352zZsqMifMjnP5e4ttdnsIYMxDnerTfJodd25YyfptwVB4BewN9b8pqa60jT/qdlk3nfnkShqGfm3139BDxw8GTtvwQOvrlu37rmVS5fGA/hKdNmsTD4GgGfig9P7Ko5/NhAgZ2bnCCYDx0oNpoys4WSaq0BMM5uJilPCaBqECXm5MJkShQfMXCYAOF0uqDUqYrGkglNzqK1plJ93uWhbW+eAupe898dh+jjTRoMpqV6pVjDfWfBMyYSJE0P3JIGSQd22YcNwAGBjFHl7P9ku55QKOF0e0XGlSSYl41LYoOLk5MD+fffeIzE+HAB+cUOO/OSTD7ERWxcAH6CYUjgZUwonM1L4wrIyLFm+iKg4pUxib2VkDSMZWcOI1+NHZWWtcPLESWKztzFqtZKRqj02exsDexsDIBtA9f4DB2Zv27ChNn/K5DwFqzraYL3YfqeSKI92FpWVFfiisnyzs9NXq1KEMm1WO7HZ20j+JAgyRoMQem7bl72nNE8Mg9MYw84rLfL62otU6tABgDo2aSAujC6QBkHBB/z9DkYHoAVejx/N9hZafe4Lhg8EqVqthMloFM1mM5Wq31KQ3el0jARQfKT8cH2qJTU0efrMkpQhltBdS6CMCG+dOn5Er1LJ8MjDedm8j6dDLKkwW9LFjJEW5lYEn/R089dC0uxnq142GTi2ZHu5WLKzlJEcg0qhJNE3fmOxVBsKhTysVqunjisO2Gw2IjkXAESjjRUzs0YiwWhkNNpIzVB6UKcrKhmfj6fubmfme3/aet7R3j6/qaHujuPDAQCrvjhXdeLk8YeXLHmSeWzOY/D09kgXTBwOaygUEtho6bvS3hbscnoUGVkTm+8FOAqQ144cE9avX69YuXTRD3q6XCGbvY11u93o6uomAORSRuF2u6VeycD+8fFxAKCUwpdAoA88H4Rer0cg0AelMgYpyUPJEEsqZGx8wGZtIjabjQkFvXKzJZ0WFRWQtPRUptneQr0ePuvU8SMbGIKLLndvKYA7B5Dn/S5jvI7wvgCVck6pIqJSqdmr6ZIW3t5utLV2KozxOmIZYk4FgHH5+V5s3nzXAL63+oXYdevW9ax6/rk5PV2uBSpOTv5h9VJaXX1BrDhzRubzBaDT6ZGSbKQmU6LoDwao1Aex2WwkYtc44uvvqElq6vP6qT8YGEjZmqwtJMHIK93dTtHd7STdbh+ZkJeLwmn5JM6gxbjxI0l3pwcvrP5XtrvXW7Vo6aCvpxoj1dG8vd3QxMZF/me0lFMqYDIliuPGjQ+VFJcozOZ0NuK9725ciDd4RVFk//7/LQUj9wt5ufnKeU9/hwAfMRVnzgyU+IcNzwpOnpx9TaOk2d5CnS6P6PG44fP6qcWcwhROn0I0GjmJMB0iw+lsJ797e6O4295GdDq9LCXZSNVqjmq03DUlLwDo8/kDCQkmjZTG3i40GwAwO1Oz4AMATdYWWnW2nno9nQzv42mvx9uVmGQyWCzJV+t1GjlRqzk4ne2EZdlDEdZpyVdS4XXr1gnr1q0TSopfOnhwr3ABQJZEeTMZjaIkXSdOHmcvNNZQZYw8EOgLK7NHjxEfeWQ6o9HIZU5XJziVjjqd7eTI4WO0w+USNRqWeL0hCUSqVnMkM2MoZRWasF6nZmw2G/F6eMIHRaBfOCLOLMh1dDi9d+WFASBGk718wfy5Wzdu2o7zNfUAIParR3zuuKw+iyU5Rq6goXCQsAAwe84MwvsCtK3ZPnvHtq0IeXorSopLbHeaU0r848s2e9KgtOTRP//Za+N8XtcoICmqE8cRkylRBNoZp8tFvJ5eAFD5fAGYTInQaOQkzqCVJuQQ/mwPDpeV0/6wBT5fYMDxZGYMpUVFBQAg93p41DU00g6Xizod3XC6XEhLTyUmQwymTSsQ/UH5mFXPPzd3xoyH1FKZ60sBlOpzQjjotlpbPrbaWkV9nCkcCnlYn9cvHj1WodLp9VSpVPXmTxprAIAn530H9bUXsWPHxvn5BY+EF61YcVeFyC/27NbmPD6na9uGDVx7l/ONTz76KBsA8nKzBrZpbXMRkykRRUUFMBmN1/RLNFqVTK6goRZrM6s36kOtzTbWZDTghdXLGWcnHzpfXSXr7OoRDfE6RlLvq/ty8PMh5nxNvXi+pp72d/UYiyWfLFv2NAMge9OmHTsPfLbvfHX9xQ8OHtyvuHDhElatWhW8pQQePLhfIZMrdjc11D0XvcHJo6Vb9+wLCBWVNRj+QAonVXslxpPP66fnvjir2bFt6+KEpEH+dmf3rtvVCulrrzHk8TldoiiyFX8p++GeX+3INMbryIS8XHAaY9hqbWNbWt3BcJhXAkBaeirJmzAepsQIl1obq4OntwetzTYWACSt0MTGYM7cBUQQPGxdzVBYrW2MRmsQOZWc4f09xOnopl4/ws4rLfJwmEdD42VGqYxBt9sHAELhtHyZdJzOrh7RZm9tfmfz+wIA4Y6qMTfrBTQ11C2urKzAgc/2vXypsTpzzpyZZO68mURyMF5vmJaWHgi6u53yl378xtYRWaOfP33qlPpWFY6VS5fGTysoMJaVl7tSUhJ/Ha+PnSeEupQZWcOIyWjAkbKTtLr6gljX0Eg4pQKZWSMBAAlGI5FiOCBCVXtw8tiQFCFID9ZqbYs4DlcHnA43jZY6p8sjcko5czV0awhbrTY2Z2ymkJZqCgTDMqXJqGUKp+WT0xVVqDxrryYy2Wsvv/zPagCQKRt2pZvn9t7SCzMMEzp4cP9AkHX5o1JuyIhR74uiyDIEr+wNemiTtQXHj1SBU3NEciyO9lZZ9blqWV1dzSCpQmO3lcZef7L+B9T17ubNXSuXLo0/V3VmPgC8+uoqIgHg9fBwOtsZTqmgSYMHiQlGo+x0RSXKysqJzxcYiPNSU1N5iyWNGz4idqD8f/ovB+jv1m+h7Q4nc72AqNVKtLW1yx559KHwkiXPMF5PJ1PXeInE6dWieUjW3w8xDzny+3d++R8jhz3wSOG0fFnGCDN4XyDL6fLs2L7lt4wpZURjq6Pzg/Xr1yuiVVl+syJn1L/Bgwf3Kw4fPoiccXk/G5ScGNyyceurxSWlWRPycqnFkkwgesjUqbny9DQjPby/9OG9u3cnNzXU/fzipdYdJcUvabu6HwgAgLqmmmMYpmfl0qXxr/zzjx6trKzAz954nU1JNlIpPautuUittlYxe/QY+P1C2GazMXwgLE7Iy2Um5OVGiJGBsOj3C+HUFL1K0gJNbAz8fACcmiOjRgwXLZb0Af6hp8ctk3oh5vRUeVJiiuD1dMpraxpp9blq+eBU86Y/7X7vs4aqZvvzzy7o7u1tDXl7u2Wa2DjMfqKI7P74EFOyczcdmdFZ8cc/Fd+gzreNA6MAfR8A/nbp4lf7g9aBpzvrkalobLCRN3/6e5o0eNCoysoKPL3oueB1cWFQFEW2+L3Nv3r5n1YvUHFyEg7ziHhZyKKbQ2NyC5Y21NbHwGZ723HFgdmPFxGLJRlG0yCoOKVMH5cid3e30tZm28A+LucVWCzJ+NG/vCS7ap96BwofXm9YrtHISW3NRcXmTdupdA9pqZbxzy5crqxvbpZVHD8QUjCCkg+K0CAyOSctPZUY43WQy+RjHptZ+MyyZc/Ted+9Ws2+467c+vXrFbFyuZmNUfw8OyvjDxcav1CcPnMxbDJwbFKKAJPRgB/9898zp0+cI5/u3T2rqaEOlZUVyM3Ni/Rt21r9xw9+Nq+z48pcd7dTlpk8EsuXLaQAmN0fH6KcWkl4XwBF0ycxk/KnHH1ywWLjj763UrzQWCPXaFWIM2ixZ88eNNtdAqeUMxlZw4nEXIjuJQO9URNwou2HhwBx8PoRPl97kQ0E+shjjz9ZnZqS/naiJd22aMUK4Yer/zbui7Mn6JYtHwmGeB0zMS+HAMDSZQvJ7k8OZbS3tW5tbW374vDhgzvuuq3Zr/eNABqbGurw5k9rXy7Zvj1z+bKFVKXUES/6MGpUFmprLsB+qW7Rxnd/udDjcZPysk/Q2dUjSumXPxig06cVkMLCscT8QAY+3PER3bhpO2EYBT916gRlQnLmNqli7PWHFvp8/M6yw8dQW3MBhw6V42zVORnPB1H0UL4/b8KbKskzS2WvLRu30S/OfxGIVRtYqZUZPbJHj2H+YfVSumvXfpoz2jx45ff/bbPUKfxg48ZXRmRkjHrn7d+MCId5tLV1hpKTDbKnn/4OpLTQ0+uumT59Br2nvrCCVR19eNasVz7yukSrtUWWZm6JEHS8LWiyttB4kzZYOG2KAgA+2bULR8qOypcseVYonDZO5nR00zSzGWZL6gATH4jwAgGI8xc9UyyTK1oEQcgpLJz2ZPXnp/HJJ4cJAOSNHy+8+dM1jCkpjng9flXF6TMD+0sz3DVaDoG+sLKutZG2O5zXRBlutxtmSzrJzc0gfCBIq87ZLrc0f8wBCLU0f8wtWrGiURCERadO/OUHn1eeeSY52SAbYkklTmc7kWzpPTfWRVFkL9vsyBmX97OAt21rcUkpDpeVS8EonM52ZkJerjJn3EiijdXBamsNlZWVMyajljEZDeAUDIHowdHDx6jT5UKTtYWajEa6fNlMkpCcue1Kc9u5/trg4I6284stlnQhLzeLNFlb6MS8HCYjayiJcFkuhnZ/XCp3dfVQqW+SlT0UTz89l8x+ogiOy70AQJ3OdlJb00j5QFjklHLGNChVcHbygp8PsTmjzYNT057gASDdPLd35dKl8TKZrOr5ZyM9W4lb7e3tg8/H03CYJ/cMYL/xbAHw/rYNGyqSkofucLRdzAJAL9laG2UIj9BoOSIZ+GabdUCNnK7OgWLnrl37qdPlYvLGjxenFj36weqXf/KfhJAayTgL4SBSzGNqm6wto5wujzht2oOyKYWT0dpsw6ZNO8Ty8kq2n1NNdDo9bPY2uLp6xGnTpxBNbAySBke4M0mDY2EyxBAwWqbZZsOpikiGYrGYQ6ZBIxyXbfYkAC2iKLKFhVO9JcUlin2ffDjQ5Ysu4cnlHHjep965Yye5JwmUbIbtQkOe01mXlTEiCYXT8mW7dx0eebisnB46VI5du/aLZrOZ+oMBqtHGil7P1afn9fAwm830geHZ1YWTs7Lyp879VCaTVUUf/0pz27nxk2In7z+gKjpTdnSn44pDEEl8PQC0tXUOB8BMK5wsuHt8otVqY3U6PbyeXubNn/5eVPenfCZTojj78SJZ1phccEpCauttobKycjZ7dLZoTEpeMHHilMpowZgypUAxf8H8oCSBUtX7ZqwMiVhwT9yYqrMVrxw6VI7ZT8wNG02DWIslFacrIhfvdLkYAKI+ziQCwOGycnq4rJwCgD7OJMxbsLh4SsH0fwmG/FMVrOpoSXGJIjoFlBL4Hdu2qqkgnPd5XaO2v7dleCjolbMKTXjZ8uX+OU/8Tc97m3+f4O52ipIJqThzRubsZzefr70oczrbqcl0SPQHA9TT45bnPzi9OjUl/e1X3/hJ6fo/br3lvWm0sSIA5voWRjAQwj1J4DX1uJa28Nmqc2TB/LlyFacEp+bIhLxc2uFyUYnEc8XRJpPyXD4QFp2dvtqHZ81icsbl7esH6f2b0UUkPk7I01tRWDD9aTZGkccQvNLpahuuUUE+dfoUNmmwgTMNSg2q1Zw8aVASdVxxwJyeSlmFJhyRSg6urh7q6uohfj4kyxmbKTzz7HOhydNnbh6ePVZhNqez16ecVZ/sin+7+L2b3u/NiOz3BGBaarLcaEzka+utCq//gGgycGxG1nCisXOYmJcjt1pbULKzlBk1YrhQOH0KYxqUuVUdo107KD3NeMXe7PrT6hd0g78zly86Wh4mr79+DQshqizWCACtTVb+1KljrwCA14+wIOq7rNaLicGAKACQO65EFvnoD8wZFceK43NHI8FoJN09gaC72ykfO25iqKOjXXlt+/bq+LslS805j89pjFZhqaCsVnPE6QLGT5jovScVllTsss2eNHHilMcmTp6a6+z0vX7yxPbMH/3zS6LJqGJMhhhJjalUei8tPRDMnciz8xcvMUr2bv369YpOVzeuBy+6Xmi70DDf0d4cfO21V+a4HLaM5pZ2f4xapfzs0wPxep1acPf4ZKxCE7aYU+QaLQevh4fV1ir6+RBjs9qpz+sX/cGAzHH5CnE625U+Hz9qxmOzf9TUUNekYFUDtb5+ikpjU0Pd4jd/+saYiBobxJQ0MxM9cfF69v5XlkDpxKIoOn791puvHdz/KXP6xAkaIULGkdqaC7TH7ebXrn05hvfx5M+lB5hQyLMoJTk540DZrh88NG3OMSkpv1kV6LLNnpQyxNIihIPuA5+V/lnDUdnjyxYSAJxGq8KRsrN0796DMhXHklEjhg8QxaMrNudrL5JphYmY9+SjA/dZWVkrnjxyaK1KEXtucmFRadT5g0I4OPu/fvWLP1xqrFZEcvPPSW3N59Tr4eHz8VQuj9j36Gv9ygBGV5RTUpLfeuEfX3yxvraG2bPvUKYxXgdXVw9NTjEwT8x9BACI0+WSdzgd2Fn8x7GjRg77c1ND3fdPnToxiwbFNxiGaYzuP5QUlygGm9MdrU3W1F0f7Xzh6JEyYojXYdz4kVCrDdIqRrLDZUfFQUnJQnb2MPnN7FX+pPHh7OxhMqlq5O3thsmoZWz2FlJfW8OMzh0fAiLrEzY11C3+2Zrvb7XaWsXp0yKrJnU4HbhwyRZoqLOqfL4AUauV6HPbZzU11C2W2p5fGcCop9AC4H1BEGpfWLksfVL+5O0nTh5n/XyICfSFlVZrGyyWZMydN5O0WJvxm99vCXR29ej27j2wlVVowpMLH8oWwsFXX1/3xqcS0+t8gkmczzDhHdu2Ti0v++Rhx+UrSEpMCXV3epShkAC3uwMmowEvrFpCrNYWeTR1TRomo1EseHB8T1ZmukFqHDU3d1IZGx8wGY0KABj6gE8FIPj81Oc1/lBPkVQfnP140UBm47jcq9y79xMao9KhrvGSUFxSKiPKxFnmYSNKruEL3+uQyWRV6/+4tfTRx59d8ObPXiNPzp1FbfYW0myPpHmhkIBUSxq+t3q1ct6Tj8qLigqQnGyQnf/8RNafSz7Qr1u3Tui/IQz9cKf6Gh6zvY0Jha6yqxytkaLpw489RExJeiKFSIfLymnJzlKi1qjIC6uXM/mTxhr0Rv01pkEIdQ3kj6dOBf0AkP5Qes+fS7fbVJycFBTkiiZDDIymQdDrE6DRyEmCKQmz50wneblZMpu95Ro6y9fGkZbs2IxHp30shINPHDpwoLirqztGkg5HaxtSLWlITY8jqelxmFI4mRw7cpy8//6ugRvc+6nDL7U6pe/8wQANBPpwvqYeEmM1d9wIIlF+M0aYsTxiGyE5rrT0VEaq1Hh7+1hNbBy8vd04VVFFbVZ7NGthoOr+5k/feGrek4/Ks8bk4u1f/1Y0xJ3yL3ruyZjr254AIK2m+bUCyDBMSLJjhJF/1tbuvxQfH5dtsaTeEBIAVxeUUHHy21JDRgwfJna7fYztyHH4g4GwUqnqSUzqM2i0KpiMBmRkxUUdYyjkChry+31wu9wsADg7+1Bb00jLysqZrq5uSEyHsKfXDKAxFAoVXWqsztwd9Ai1NY1MJHc3qooeeog2N3eiw+mIzDP28JDLuWuWIf1GWPr9+SXkcm5gqqkmNg4nT3zeeehImTrQF1ZKZEhWoaEJSYP8t2RuxesYT2QSthgO84zVameqz1Ub5n3n0b4n5j4SI1fQ0JXLXay0JoLJEAO9UY9wkLCVZxvorl37aWdXb0AUg1wUFQQjM7LEqUUzBoznA8OzzwNA8+UemIzGTLWaI05nO7FaW2h/f5lEHvi1rNlvBMBB6WlGyRP2T2Im3t5udLQ7uC6nR2E2m0WZQlun1hjx8KxZTGpyigoA4uPib3q8oqICZGQNY/opa/SDDz5EZ7dHZbW2gffxcinejJA/jXB29rEmQwyarC3UZm9jdDo999STc6kpSU9MxgRs3rT9monV6hjt2sKC6VxZeblrWkGBMSyEX+3pci3gfbw8EhYZicmUSDXaFvj5EBO98O03AuAVe7NLksD+cjp1dvaRzm6Pymw20x+/9ubSk8eOVwDAxIlT+Jsl6aIosh9+8J7kUTF8hBndnR44XR2yzIyhtKysnCkvr0S0ZHg9vUzEnCj4GLVKCUSmzsbp1aLFkkrS0gzQxMZBq9MLns6Lwy47O7qiY1oAeHfz5i4pE/H6EfZ6eHmHy0Urz5whTdYWCoDo9HrfNwogADw8axbT2FhXt2df2bD+YiT1+XiMzckLA8CiFSsabxUafWdCno5hmK5tGzZUsKw25OUj4UskjkuAVqcXzOmQDRueFfT4/I23uoZOp2NkKOglPh+PUxVVlFM/SDSxcVAplERrGHphsCkhXhTFgXSusHAqOXLkKJ09syDU6+6SlWzf3k8gA87X1FMAGD8hv3rBdxcHvxEApUD4srOja4g2rnDEqKypVBBeP1/TMBQAho1IJt293p3mYSNKVi5dGv9OerqbvvaaLBq89evXK3Ien9MlCEJOacn7W93dTjmQCJaVofJsA62uviBarXZm+rSp4vKVP1ihYFVHnbU1vjpHu7GpyeEbMiRJDQBybaxt3ycfbiCCeqHPZ7taPYnMZmIAYLA53RE9e2rKlAIFwzCh559dwPp5f4NUyDKZOIvTyVuHDx8VLtDop6pjtLHfqAT2Vzh8AErXrFmzS3PJLouUsYZqktLSehiGEQB0vQsAUXmwFEhL4G1/b8twd7eTTMiP0D163G7eZrOpRmaM2ZYzviAnfejwWplMJqnfDfzspoa6fRvf/eXCsiPHGbPZLEgsBn8wEN5duj07KSnxj61N1n9hGKZFSuciMS33/WHDR18busQBhQUFxkUrVvTg7d/1fOMqLD3VfqkUAODYsfKuW+W+JcUliunTZ9CVS5fG/+HXaz6L1WripxSMRYfTAZMxAWfP1CMQ8nNDR42dJwrM0SHaOFyxN6tFUWTXrl0rRtPQ1qxZIxs8eLBMwaqOZo7J355YdnSRxHD19nbD0+OW2extxOFoz77Ztd9qbWnp++jr/8am/H8ZN+Zmv/327d+AYZgQIxOnlv/ljI5Tc2TuvJnk6afnkuwxw3DmTAU9dbKaigJz9N3Nm7tyHp/TlTLE0hL1kG4wJSlDLC1yuXwfp1RgiCWVaLSR2f2rv7eMLFuygHJyb8q6da/7bne90Wza67e971btuFoRNojRa2l5vSHqdLkYRiZOlTg2d3osaWYTp2CgiY2DyWiARsuhrv5C3PSiqb+SCiO3W/KT9DuUbzwOvNehUiiJ1dYqeD2dEncZNqud9JfZAQB1ly5676r4m55KRmblwO3ugONyL+3vrQgOR3t2y6GWGAA9X2XO330DYE4wJB67Ssllfvfb38oizahepqurG/HxcTAZjV9pzStOqUCzvYW+v/UDNFlbaILRSDpcLnrF0SYDgNSi1L6vet33DYD6WbMoTp3CjBkPqYvfbwvL5Rw7/6nZJC09Fc32FnroUDlcXT1f6dh8IIiSnbulOXYEANVq9XTUiOHYWbwl29Pr3tjaZP3x3S7CfV/awMSkBxx6nZpJSTbSjKxhZNz4kSiclk/MlnQaPTvzdmNcTg4LAKNHjy36pxd/XDc+dzRYhSb80svfx7JlTzNPPTVTtmDh08Tr6WXaWltHr1v3um/NmjWyby2AhYVTZACQkhyflJ09jInuy0bWEmSJlMjfyfrOUrdNHaNdO3HilMfyCx7ZptepmWabbYCE6fVE5s+ZDOqMH774T79Yu3Yt862WQFEU2fQHHnBLC/F4Pf4BelqMSgdOqUCbvd7BMExo1ANDNXdyzMHmdEfKEEvLxImT9iUNSsLv1m+hZWV/EaVpEHPmPC5wSjnzb2tferb4vc1/vJtVzO8rAKdPn0EZhgnJ5IrdrDr5OYs5hamsrBVqay5S3h+ZNdXZ1RuY8+TiTYIg5Ly7eXPXnd7s6VOn1ApWdfTZZau3TsqfHOrs6hGbbTbwPp5mjLQwpkGpYavVzni8nrxvpROx20pjGYbpbW2ypvr6PGsB4LL9C3S4Wgin5gin0lGNlkNaaqIKQt+Q1kt1e1qbrBOiUrDbBe2hkuKSUM35mpW5EyezJ8s/XRS9TTAgCsZ4nTzY502/UFuzXhTFVffdujFf1tljGKZXEISc3/zHzzfuLN6SLb3/aObMR4MmU6ICAJRKVZfZkh53+sQJ5rNPD8QvfGbJHkEQnmMYpup2IEqk96aGusV7dv35KZvVTmxWO6TFdxKMRqXJlChu2rhRVV1TO76wYLpFaujf1wBGz1H+9x+vPNbc4lSOGjGc+oOBsJ8PU5vNxuzY8REdYkklSmUkDeuficl2utqG36n6frJ7t7+poW7x73/z1obPqypYp8tFIqsgtTNAoggjSNKgJODz8wgL4S/qm5sv3dcqLK2S0dpkTW27bH313Xfe4T6vPBMzKmNo+MUfrpCnpJlRX3uRrn3tpzQU9JLMrKGE9/njh1hSwbLa4OHDZcp+Ssdtx9mqqtC6deuE7JFDEadTKuYvXBg2GTim2d5CqqsviEXTJzFpZjMAMI4rDoECcDQ363CHs+//KgAe2LtHA6Dr6KGD3J5PdywzxOuYH/5gBeXUnFziOms0cpKZNZImGI3IGJVNI29cSMbpMxeZw4fL7ug8K5cujV+1alXXquefm/vO229tyZ+ULxYVjWb1+gQcO3KcHDpUzvSvA0GlDqCS475dTkStMda1tTlGnmUviqGQh939ySHqDwaoIV7HAJFV1ere2UylHNnpbJeHwzxCItNw25y6rm5gnkq328c4rjiE0385Rzk1R2prGqnPx1Onww2nsZ3wPp76+TBV3h1+f10Ahc+r2judjpFWq4294mgTrxY9QKrP9TJyOXdTSpnPF4CaQ8ZdFSg4Vqz6/Lys6vPz0jEJALJn3yHxz6X7CAASDvOsITE9degDI+5vAKNiuL7JFxqWy4jwlj8o7onepq6uZhBw42KwHKcyCuFwqkjxM0JITUlxyS3fUJixbBmDU6dQWDjtSTXHfQzc+GrJSBhz1YH3vzrSeKcv7Lsv3mx4t9H/nRZAoyvU19w0eZ1S+hpZu3Ytc/2LT7/ul5f+37jN+P83RZqHp5/aXQAAAABJRU5ErkJggg==',
  pine: 'data:image/png;base64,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',
  stump: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEsAAABICAYAAAC+2ghEAAAZmklEQVR42t1ce3wT15X+7kgzGkkzetvIxkYyYB6hLhASTNrmRWi6paTtNqWPXzfZNC2hu+0+uv0tmzQbQki22+0m6TbNZgNNgaVNS+2m27TksQmBEJLwDCElgMGAbAssWZb1HEmj19z9QxpZkmXwi3bb+48ljWbm3m/O+c53zrkWwZ/YUBSFV18zDCNP9lqEYdJnd+40cq0tP9D+KYHEMIw8WYCqr6coCs91n/rBnl2v3vQnAdamTZs4hmHkHdu23HOx13PrjJmz0vm8svdzd961fffu3VixYsW4AOzo6NCoQL21e9dzT33nvo/Z2Ryj/VOxqP4+z5df+e3z/7T/xU73rzOa7JL2D73+hbvullevXq2ZzPVTyYT1ZNc5ZrbTgD9qsDo6OjS9XV3W/j7Pn+3Yuvn+AwcP1/fH8khE/VwqFvmn/j5PrnFGy1YV0IncgzcYCAAQ1kSZPzaAjh48ZPnGmq86jx48ZJntcostV13lA4D+U0dnRD2/MzaaNOD1PJ2q+8nJJAWAeCxE/ujAurp9aeTJHz3jv7p9aeTwsXeT/X2eL2dTyY80mxXtZ1Z+CNffcG0UAPS81jGV941kGPpH5YaekycbBoK+T+742Q5l3be/nWuc0bJ14RuvcV3Hj9/EC0YsvfZqBIJBS7PDQqf63ma9gfzewCrXPxMZDMPIR43GcHzP8XXBcwf5V377vNzf58GG++5dGjr7nvujH5kHAEjEkxXnrV69WtPb1WUF4JvsGrS/L6Amo39Wr16toQ9S5m8eWWPp+t2xk/FgYKXjnYPxUHDg/tDZ91risRCpczggCoSkhi5Qmo0R9dzOzs58Z2fnpIDi9TwleenKWJaiKPyDGzZkH9qwgX1ww4asCpSSz80f98UI42EYRiYgAOBvv+qqVLPDgkP7j4i/fu5/dGYjT5xmDqmhC0jHDZBowYC1yZAhm0p+ZNOT97106/I7iBoIJkTyKZmA466MZangPLxxY76cb17+9a9+DABalq34fi6bHfWzaDTq+caar37riU2bIz/b/PS0bVu36JsWtMZbo+dML0YHdXffdi3mtc2HRSeT0z1JKksJAMDv3u/W/uM3/+5zVov1Rpv50EEAX5qshWuvhLup/FTkCrjmzrFsf/rJnRu+fW9jXoMK7rLxw2E+JMvExvM0JMuk7Niy9ps/Jj/37HY+l88siwcvuOdbmwisjWiLyb7WFqGxfZEbF7094Ie8BAA1G8046/dhIBQyAphJCbN3KnJF7ZVwwY7t2+40icJdiWTSAwB797yyLNrzjvWaeW6ONRpL1pZNJEjV6RQAWKNRUY+xRiON+87+5S+e/C5RXaK5jhCXqxkzm/WNJqMIKTpYcRGDgcP1ba6CLutLTjoyFnSbMnWcpeZnB954be2BN179t/1794hySl7G63lq4RQCAG0LF+eazYqWF4wAAIHI0NubKidGhqoBRLdHom8c9kFK5TDbaSh9npVlwCgCACSp0mha3fWAyRnxRw6bJy1Mp4KzVHdjGEZeu3Ztppifrbtw4l1xIBjJAEBrs5NrbTJB4Bl8etVcVl2YIPAjFlgYdQUgMjGwnAkAYLfXkWXXtCCS5qlFJxP13HAwRU1ijAD24dPzSRJRaD+AhmabzsIajcpUGYR2Koh8sL//0U0/fEx56N51nxk6d9wNANctWcDa2RzT6q6HQ9TA6tATi60ekVAAglCgLfXvKMY/4hNHvUh4vh40l0A4FIDVoR9hhVIqTzXSkJ0XZqKlZQbs7GHm8IG9d93zpc8DAO5fvx7NrfO/rnLr5Xgsl81OHqznenv5G1j2EQAY8vtvOXHw9baTXecYXs/T5YtmkJtuXkbqi9pHzxLIcgqRUACSJGNoaHBC9zSJOlht9QBQ/BsY8R1BryGqiwPAUFaryCmZee/A3rs0nIg+78WXm1vHrmDKo/SEwYr+4D90ry9e2ND5859+Uhm6YPAGI7i+zYWVN89kWJ5Hox3g9WnI8TjSxXPCoUBp0bF4egQAlxvhUACD/n5oOW3JRQEgGksUrbQO3WcD8EeyXDASJwDo9HqHkon4mLP+JOEB6vf1R37vbigsu07qO3Vcd/rYESMAFSiycPES0FwC0VgCcjKO3l7vCOtwu1sQjRVcSV202WSs+F46V8jxeV5fIFk5BYQCSKbzcDkbS65auH4AVls9BIFH6+x6rLTOjLTaJSsANJsVbQ9rokCSAICzodEynnVOiRsCgGAU02o55Lq2BuJyNSMSClRYQjlI5ZYAoATaoL8f4dDlp8JyJsydX1cCUb1XwUoLgH2wbR4+CFijsQSk+AWiypE/OMGrw8IpxOGeA51Yh3R8EOFQYISbmU1GRGOJCktQAU2m80A6f2mgeB5WGw+73Y5EIlmwtDKXVgED6mtKiQkDVOQsfzQzebA0nIhIJk57PH0EALXoZMJyJpjEWAkw1ZokSS7jqwDCoYK1uFxjL0hc9PZUgNHQNAvWZBySJCObiaG311t6QBnioLwQQCyRIepctQyXudw9bDYbu2vXLrbcDZ3mSeis1QA2l71/9c0u6nzfQ5bfdC1tv9pNIqEAWE6ukAeF1zxicW8JSJeLH8FXRGusXYALBUocyPI8GqfVgef1sNvtZUAOu77H04fui6lcNJXUAIVMXKPTXNYt1QaHoih8Ipn08Hq+XTRZpi7d6fb6Sbe3oJznug3IEAcVhCBRF2e312F6o730emhoECZRh3Bo2MKGQU3UvIdqmSxngiDw4A0iIqEAIqHh41ZbPfoHBvHCLw/QM54LkFI5rYUDIrh8qVnVXZ6TJxsA4Gebn+YCA952C6cQd4srN2VgtTY7Kc3GSHdPAHgtiRW3LCEZ4qAv7tmLeCyY+fynluqmN9qRzjGY3mgvWdxwtBzWXkNDo9/H5WrG9GZ36f3pwCB+2HGg38KQhpU3zySC0Izz3hQ9erKnqLu0IKyJ+r1+YuTEMZG9a+4cy5t7Xtuy7409dUPnjreoUXXKCN5p0RV0Tp8P3X2g/nAWTocZvsFBSKkcFw6maDrHEDkZh1wlJcq5bTRyz8oyWJ4vgjlUIStSQ8GG5pZCjvnmkT56/H0PAEA02WhlMnzpsXv37tLr86dP1b/48m9nNlotSrPDRgFMbfFPFHRondGAZDKDoyd7IJpslLAmCIgRifI4643TYM+ZinMWLZlD3G7jmO+RzjE47zmPwIUwBYBgPF+RcHf3BNDd56sASk2Gx2pZ5eWjma7p1M4WRN+Ul2hEoaCnWmc0QBR0pCecV9xWExGIjNf3HMDRkz0Q9FpIqRwEvRaLlswB0RohyylQzehRUc8W0kBKKUxGEYd8Hrxx9DymO+wj52CyUadFR5LJDGIZOiGdFQoOULWM5Ado61RbVjVoWdaas7N+rcCzsDr0JH48TQW9Fg11dfANDkLQkcybR/o4oG/08og0kuz9wSgGAvGCJElEL51PcoSMF7De02cizTPnHnTPbXs3NnjxdgDwRpncFQNL4BlQJqP1F997B4cnzFuducX1Nu35Hj/3qxffRiTDlGpeqgAs55jyY+WkLZpsoNkYkVK5MRbwxiYZXtm3b2jWrFlfWf35L04bOrf/lgPvnDT1eHo1V7S7Ixq0IA49BL2GyFJixGSn1YuIJqIQ9CDAcL93dgGMCiBaZzRUuzqJS2n4ikE0LqXhvExbVcNz2bHMe+3atapw7X3n9Vc+bHaf3Plfj3/XfUXBUiuiyCchSQW3IayJqkCKBjOcDjPiyRwSyUp3y7LWPJsNa894LlRwYfFY0ZT82oa6QgQGgHgyN2Vz3/IP3zTf/fj3o4tvWOExmhyx/e1veZipJvYKdyEyHGLlJhaajRELm9E6RE0JTKKkIPAMBH54Os1mRauCIqVyiEvD8oLNhrVsNqwVBV3FfSNZbsrQ+vLj34+pTRcdz69sdzYtmTLLyrLWHJsNj3o9SR6u7hIlBUAHgciQ80kiyQpVeU7gGUiyAkmKg80ql52fCmIymQFvHXncYOAQy6THvR5SrFaU9xsnbFmd1cLxEkCVj4a6uhFl4GqrKge3oa6upjyIS+kKa4tlKJXDfm0ymYGJI6TWvfNyhp3IWnft2sX/9XUfMU45Z5UvYDR3LZZ+6eWiqQqYwcChwaEvHfMFUyN0VbGyQFW5oAIIZMh4CX60KDlpzspn4pPjtWLNvBZQKvCioIMgiBAEcXQ9ZeRouZVNpWVN2g3D4bCmlkXVAmS8o5zfqq2VMvoR33dadMRp0RETR4iJI8Rp0ZFyC2ONRiqnZDLZeU0YrLVr12Zs0+pHWM1obljNSeMGUIoD+SQpBIfaw2DgYDBwFTxmMHBQc7s/CFiKovDdO3cKoYHAhK1lPNxXxnNjcm01OtZ6/XsDq3zDx7FwcFP3kddWWziFCHrtZYl9PKDGpTT8kTQtX6SUytPROA4o9AerrUx1Q4OBA6/nqaDJk3Qqpevt6rI+sH695oqCpXZvX9m3b+jVl1+S9x1+T3P1VW7MaWlCa7MwsjtM+YoSyliHP5Ku2JA2Jp03cpNJhWVZOIWYjBx9/pnHPnrknUOP3njDDSzDMPJ4QBsXWBQgiqLwRpovJWpOhxludyOgMdBqXlIrBlIqT8dredXJ8WgWVQ1yuUWq/GUwcGid0QDWaKT7Dr+nefXll2T/2TPTrqhlEYAyDCP/xdf+uneW2zXNwinEG2VyspQA8klSi5S7ewLwBVMlnTQW0EwcIeXFu7iULrlhLW6bCCf96w//0w8AXadOTS1YHR0dGqCwe2+wv//R3tMnfjx47r1bq5W7SuKqLpJkBb7BwYqI2ODQAxrDJQWpwcBBDf/jsaxaBF8OpOqqpnzkjhd/1fGUoih8Z2dnXl3fGIzl8uMba77qvFoUU9ycVsu+N/a8FvOfdwOAukumWFkg3V6pBEKrux7eKJPr8fRqTBwh0+rFQu4niHCIGgQjcVJtLYJeQ/zhLFUJXtVQAEqcKKXy1BdModrV/JE0jcdCpLz2rlZL1e8MZbVKyOdlRJONMvampMVq7+AM4v0A0HbNtaE1a9Ywl9pVc1nLUhSFtzY0Dt79+Pejp/v9Fyhh9p7sOsdUAFVjdPcEIIf92mowqqsQ1Xmi6lbVBC+l8rQc3IvBoZpK3R/NIJbIENZoHHHMzuYYNTU6feyIMX3+zS8p73fFn/zRM/61a9dmyrd4jgss+iBlfvr0Uy6GYeSwr79ux7Yt97CZxLdDZ9+7q3ZlbaRrqdahPll1sUFSF5lM+UdtjFS7anVFdCirVaoBdVp0ZM50EU4zh4Qiso03tT/4919bs2bHti33KPnc/EsBNmoiTR4iCoBeRVH4557d/tgTj//77dO4PFtILVwF7skniZTK00vlbCpoolBYWGErUNxabXEqkKKgQzKZKRUJa33P6TDD6SjU4itSIY0AIFniJ6dFR/w1Enbe6syJkbQGAI7tfuFbrNFI5bYFvd6zp9uVfO5RhmFO1droNgKsowcPWf7nhZ3xuY3OpqaZc5c89+z223e99EJ7bOAiZzBzaG1yw+1uVGUBleQofMEARrMqmo0Rs9Fc4Ksyki4XmfE0RwlSxaBQuwFRjKi0vGIh8AzikipI06UNuma9oWIO5SRvMHCQw35toc8JHD47QBGMkP997icuADfdDEDJ5x7t7eqKeE6erKhnaav5iWGYCADs2LblYz/f9vQ6tSO78ro5pfyuvONSHrpVdyufHGFN1GDgiCCI4AUjFYiMHl+kgosScqKYJOdqSgv1M18whdZmoSRTBL0GoqCjkNLMkNGoIJEhRTck6mYQtRoRy1Bq4kgF4QPAtbOnEX8kTfe/cyILFACbN+A/tOyGWzaN6oabnrzPyTCM/6dPP+VK5Lzpnz7z/bpB32CLnJLJklkNcLsbIRC54Eb55AiOKq8dlfNELJEhJo6UysyjpTeT6SIBOkBKM2rXX8prqFo6Mhm5ElDDyfWwClCbH6uWzdX5Iwm6c/vT7rdnL1yq5HNv9J4+E9myY0fgoQ0bWIZhZG2ZRfmL/PSdfS+dbdclh2YuXzSjNCFZShRKwKr7CNVAFSJUdSd4rJqoulpQ6zvT6sVCZbWG5hIFHUzGNB0IhYiRE6mGE4cflpGj5df0R9LUxBFiMHDVpSXij6SpKR+54+Vf/2r+gg8sOPXwxo1fqdBZHR0dGpvNxoZ9F37sPX+6/a3n/3smZ2lQblrczFS4XdH8/eEsVd1D5YXyiamvVTcwcYQsnGsjvLluhBtWVz7Lr1eu6GMZSp0WHWkottbUCCxJ8dL5qtaKZJgSWIImT8oLg6UyuNFIRyvdqHNYtPwTj/mD0cef2LQ5wjCMrFVZv/Mn27b/4snvfgEAmhfdGGthgyY5OlgtHEuve8J5peDFaVKrWqm+Lw/vspQABOMIF7xcmz2WocXEum64bq/uStZrSINDT4vZA3FaGuCPpOENRqDhREh5DUXxIfbH8mg0aQoPFQAsupoWzhqNNJtIkGO7X/iWbfZCO8MwXxlB8P2xPFwNJtrCBk3lEUuSlWKHWQ9/IITuPh8iGaa0m67WSERDMBmd4K3OXLNZ0apAy1KiJAHGk9cR1kSTyQzxBYuND4eeCvokgcZABaFACwIfhyQr8EfSpY0giegggbmORoMFa/YGSw+9Zh+g0AkqGIA3GIFt9ijSodGkQTaRIAe6oVSbaCFEZ5VsIk0iGQbNDgtssxduG+jvN01rbIwN9PebDCT5572+GElEB0l5/6+kb4pWJUeTUFOWcvK93IhlKI1l0nBadKRQXi4DukARNC6lQbMx4jRzoJo8gbmOti1e5Jkzd96xXCZdEpuHd/3m495gBHJKJryeL5WdVVErp2RiNNfRUXVW4T/XBwmv53G+dvelpGVssxduXXLdzPt37VUGp82ai3BGwWOPfe/Ov//amid6T8cNTWaGVCjsfJLI0eRwWhMLZhKKyF6qwXD5Mk6elgcaQa8hrc0CAFCVd0wA7rzjzhdTrH4dAJw7d06xWq35cz29mwcy739JwxWaGNXbkYycSKu7QSWwli69Vr7nG1/vefvt/a/PcrtKtR4tp5MBoPyp8Bnfhxo/eAu/+o67/OUX+8Fj34NGDuvllEzmLJoDp8M8XLopkrFamZDSlCPsxLZdJ5MZJJKJyrp+mZQRhWwpshUt2vTh65dX6Jbe0yfQ673w7oDPd76UChX3yBt02sFkOldHQW2u5iZsfvYXUBSF1w7/lyn55w9e86HUh12zc/G6+gqLs4qCPhyXUgCQjud1DnkoEa+r1z6wfr3m4Y0b8907dwrbDx1KAYDJObMHXedmqm4nRys1mRqqa6Uz3iKvlLuE6iZmvaEU1QwGDlnWmqNMRhtP5iAatBXu6LSyEHiGAiCHzw7Qn2z90ad7T5/48TPP/uIeVTM1t87/+nj+LaWks6rb1DXGZRPfhzduzP/VV78MUYnNcJq5kjarFqDVmqqcApodFjD2piSXDcRK7lA3NwUAaiahNlNbhbDWHy4C79AXeoomZwTh89aCDhQhygosnEIGes4I6hz//BOrRAAT+s0abXmq8+CGDWPu2KpP6IH16zWzVq7MPbz+4S8+dO+6+z3vd2ubHPbKhmhRzMalNKKJKGKZYauKx0LEHy0QddN1H48tu+Gj69586+3fqMevFsXU75LS54509TxhNvI6AIimeMRjodIOP0lWIAiAgw5asoZCCSiaLu6d0GuRTSTInl2v3rRj25Z7rm5fulnVlp/97GfZsVpVBVjjRVr9/+euU6fAMIz8yH3fWnz83WMtIiRMq6/cKKWK2Fout6j9xvPzea0jJeeCKz/9ucCKT9y27wt33e2vSu47F7UtuHf/W28NC2D/eXc2kVB5iQh8HMhriMNSJOpknAh6DRrq6qg/ksbO7U+7GXvTY/19nqyzyfXzYimGHc+6p2yvg0IRbzRp4LQ0FIi9DKiBQBwGA1dQ2BmeRKOFkB1NyOmrpvO21X+z8ZvDxHsmsmDBAt1nbr891yLFhSP7D+dC8Zh8622feuTW2z41bNn3rrv/2MF9LQV+c9J4LJgVTQ4OAIHGQFWebHUbIAaj5MX9Z9AKGGLB8N86m1w/n8gapwwshkCsVahTXS+aAKRUjkQzDG12WOBuceX6Yvnc/Os/06U+6fLzTpw4AQBRAHhqxQoA2Fp+vPMn21aISmxGj6dXU5AoOg4Aur0SbXDkIQgiVPLPstbcNJtNyxqNVG/UHZ3oGqfUsgCg+0KMxqWCAhYFHYayWuVCtLAntNlhQ1uLK/+B6z/uvfW2Tz2innvs8BF+06ZNyqxZs5jly5ePoARFUfhf/vKX2XA4rFk+fTq3++LFzIdvvHFXPq/svUa1yO6uT3qP/O/K7j4f/BEbrYpJmmgqSU0JblL7HaYMrPkL2ua9/PxvkIgOEm+QL9+IwagywD6rzfMP3/3evwBA44yWreNt7gLIq7J9bZWl7di2BYPn3rs1cnZAUysB40z2LGNvyP5Bweq46ipKCz9PsLdt8aL2cCRcErQaOawHgDxvTQGA3mT5NxWkTZs2cQBw6/XX213z5oXHG2COHjxkOXzs3aSR5hsyZ7ojAND+iS925iwzXrdZTM5QJOa3WUxOAAhFYn5bPLZs+Uc/dtA1d8HmiQY1MhVW1b1zp9C6apWk/jwTABhEa7iivZ5Ln2ic0bJ1165dvEuWta2rVkn4A4zJ/GrIlLhh66pV0gPr12uKVjOqez2wfr1mvL+/N9bxwPr1mrYPfACdnZ1jdelxDzLVT+1KTfT/w/g/c3w5yzo/IUUAAAAASUVORK5CYII=',
  rock: 'data:image/png;base64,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',
  berryBush: 'data:image/png;base64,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',
  woodWall: 'data:image/png;base64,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',
  woodGate: 'data:image/png;base64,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911z7SHyzrxyufxY9/Don/39w48gtVT7wPCqq8LZvf/969uvfv+Xjh49yp44ccJs8eWt9jFecen/u/EqQfPJ+PTkqWjx0vnjr834L1+6xA7E+rVZCeB0k/XigGk9YAAavZQSEeY4fPGP71GPTck7RrfvuFwul9nss88yAPTbbrv9CwC+/srJ18MAcGVP1J7fu7KfGhADV4iJlLRy/z13bhm5atfT5MWpu3bu3LD7dPfHP04B9S+A/nWsuo51uVTadfan//jClx7+QbuRmPGT/idp1tQW6XlVxZ33fkJsHxhR/+Bznz/g8/vPk7c1mgBFVQrxcqm0a2F22pWyh7eNL7uU35mpPkVZoHbuOXAJ74HlcpuJiQnG5/efj09PXje05dzFkxdOobM9evmiVBpgdQOygbkAFx4rqvm5EI0x6CpkA3N33//pjpHxnQd8fv958r5lwsJtitiaC8bxHlou4x06dEifmJhgRrfviK9cmrnvxAevNQHgmmt2fxMATp16847hoe7PJZaTxzq7e68aGuj9b6dOvXkHRdOKz+9v+l7kVt/B/l58vzyabbhcLrPOn2s/+836zdr0+n8/lu3ddFcyYAAAAABJRU5ErkJggg==',
  spikes: 'data:image/png;base64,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',
  turret: 'data:image/png;base64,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',
  campfire: 'data:image/png;base64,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',
  workbench: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHUAAABQCAYAAAAnZTo5AAAp00lEQVR42u19eZAc13nf73X3nD09586xOzOYWSwAc0GCJAgeQijRoHXaJHUxpmmJjPiHE/kQy4njVOyUq5ZIJamKY8V2bMWW40MKaZuCRImkzMOUbN6CJRAkSBBcEtfuYGd27run5+rulz96urdndmYPAJQcSl/V1s50v+5+/X7f973vem+AHzKpqsqpqsotLCwwm7Ur57J7VFXlHn7owWn9T78eP6GJ9EMbnIcfenAaABiGyerHbj540DqpPcMwPQCnB1+Na+6+596foLYJkR/FQ8u57B5fKHyeYRh5I0mtFvI7J53f6Hpdkje6/3a1CwAcPnxYXVhYYMjhwypdWGAIOaziAeCBTa5/YMz3B8Y0olTTXpfab/LDBPIfn/2D1Z+59d/O5Fcz/y00PfPgb/76/S9/7OOftPzRl/53eXd8xm1u/3t/+Ec3F7Krhli2xUYfABwutyU0PfPg1PTMY/qAXy7wfiKpA5W6eOZs/rvPPMPtP9BWR8+//33/Pvjs7/9BqTuX9PzeH/7RzU988+uf/f7RlxXX9I5fELMXvtaV8YKNwy0nM9V3ZFUG25NsPkYJthlydk9i9hq2X78rr7gQZkXo/4nD3W5IavIrRx4pfeEL13JiYc57ZmW1cVWvR/Xnfvn48b7++fMHDljetFqJ+fxWSL/GfK/3NKiqqnJH/uavg3ffc292q9e89eor33j1xGs3Pf7k0zMRF9PWj+dE1dEXGyRXKihqS2IY3qmG2T7yigVqSzKMqWm3RbUIApmO7egcuOH9T95+512/E4hMn57Uv0o+d5suzZdKpezqJ35ogBCyqE8tF6uFtm0oLSwsMIMHZXVwdWnc6LpjR19Wj735ThQADYejzqivTwEgRxKkIXaIZfF1JnXqDagticnzThUAmMH/MNtHPBln9s0I0snVhpN1OA8un148fN9dd94/7llPfP1vPxIJB7788EMP7nn68UcvSdI+9vFPWhZPvPaLqezqze82oMn4TPiKq/b/PMMwp3+o1u/87l1h3Rqt5HO3deuVz67aSSNuZfmNrnvlhSfvzJdrar/ZpDlWZFyJT5FdiSgJAti7e4/y+HdDDAC6snxW1SWWdXu4oNVGObmhAoDKKjxTz+PYkS9FjwG/4JzaM/ZZ33nq0Ttou+FQLJ7/6bSyQ+eK2Ux3o34Gp6M28/dH/upPuyDyvxzXtt9sUgCwCMKmGm+0rfm7/nnH/JXdVuerM8azv/bbdlVVO9uV1m2p34cfenD67nvuzerq7ct/8LvfeuX1U6DVjDLu5fTOrnuoL8redOuHMZucRa5cRiQQ0FRxuYx2s4FKqQD/VAgOwY3M0lksvfaiCgA3z3mY812PRHJnnKuyTZ3hukyq2lPGPUOqV1inx69cDgmS6hUWANz8GoPInMe4d6FcYQBAsQhg+82haxWLgGm3Zcje4OQ622gpQ/dbrSsUAG7/1F2P/Zvf+K2vXsrUsSVJNev2ci67p5LPzf/DCy9/69hzzyiFcoW5YVeEVT1hOm3pE7Xfhssr4HzXI9F2w5Er16gObjwZZxw79hFJlAwQi+UKKZYrCAb8NBIIYGrflQQAOo0azqYytFNMSelaxwYA52peCjQc1BOmEYCoAE0gz6qeMAUApp4nTl5zfSWfFU5+WEylVm/iO+rXmdvqx8RknLrkKgEAkfPpn1mR89FcuUapooE2zfaRV8LD/rbG3gbDRwJeMueNgVEkNJoKXF4BYq2JaL1NUtWekitmP/LEN78u33fXnS/feeenP/IvfvpnXtFth63OsVsC9cjf/HUQQPbue+7NvvjMtz+QSue++PiTT9NCucLMeFgymwhh75VJ0mlrz7M7OOwFnMcyUQCLWGk2qTU+z0Svu4nsu2qeiGKH5splTd0F/LTdbGiv3qplOg17zO72oprPpc/94B98PzhX5Dm3BzP+oJofyEbExbTtwYSzU0xJKuCY81Kyc2ccQAytWmnbnO0W1sdAFFbzsFq1Eup9hgBOQ9F0mhTnaoTmyjUqc24mnozRUDBMACCmM4lLay+JEgrFPO2tLKoAMDfnYbS+AqzSgMK6wSoNNJo9zFbabL6Ucn7r/576lMXlk+ot6YOU0i/oQRgdh8sCqtnYeP6ZZwKFUs7XW1lUb9gVYWlkt2QXZKfbSuG2sug1a6TWFjQjaHmRriyvqMQXZQEYqtjlspMIAsb3vp3NlDtKtNxRouVUhgbsuUy5o0Tdc/vJh+Y04AGQzNJZAEB0dpczYGczKUaOHnvulML4rKxd4DET9I8FaLukA7parKDTbCNfqg1JsOoJU10DWeMxet0NN5HZ5OzYe+XKZeDkGyRfS5PMcoo8dwIKANYMLADMJsKYTQAnzhZxtr5K+s3qZ6WTf985vyvhf9cNpaV0HuUTz9o53sbMX3UjZoJuZ6tWQrlS1ZtQsPoL1SgA7N53DaxuP+MQ3FQUO1SXSvN9A3Y2AwDpYjWabiLqENy4IhpMW3hvdGomQjqNGnTG2JWIEgCx1DunaKFcYQpl0LmYi7B+7rIBev78CpZSBazKNrXfFA2jJhIIk0hynkSvmyERmqI5kiCzyVm4XHaiv5vBrK1aJmBn0U4mowAYmXODVjNYShWgM2HIwxpjx/M2xP0cZrgukwIUAMhni913BdTE/FWVhYWrGABIv7MIVyx5QWxKcUCDb5x0VKjdmEsHRg/V50+XlaMAog2xQxgrB5eVow5hKKCEgJ3NWHhvVJ9fRbFDdYNKV9/ZRg/UG1ZJLc9kqz3MXQajyO7g0GnLePlcXe03ezSeDDOO/R8w/GX/VAizyVncuP9q9a0zp1nHAEhR7NB+q5Z5aykbkzsNHdyo1e0nA3VMo7O7ka5mkKr2lNlmi0XQj0ZPsy3LlSoaPT/OpOrIFIsAp3mIXp972/7qlkBNLb7p/8qRR0oA8F9+8368XToPqV5hO80WWD+HRrM3ND+xSgOdSoXo5vrq4jFJdQSdhWJe1efEQdBhoE53w+lywj8VAgA4BDfKHSUaGThJZ1MZ2m424BDcBtjtZgOZpTMAgFDAr+oMBsDoj1uwDvVts3l0lCyCQKLXfXBIEgcaJvqD195gANB+q5Ypd5RowM5m0sVqVFw52VrJ1ZwWl3sA7NLaNCM2SF6xIMz2DdXbF7X+ugUr+mIFjCINWdy1amPbAYgtgaoDCgC825/1x2ZDhXTaUFduoTE8GC4/4qhghusyL6ezyCsWG3BaCbN9EF+UXRHhpNWMorsdeblBZM7NRGd3I5ZMGm5NNZcjdt5JG2KHyJ0GRamA9lQo6ugoqJQK0KNQGLgM+uCMgjuOzMCbSTf2dJcsvbysMxodaBDoRh4AFMuVWG01Tc+1i76cqNIL+TJPS5mh4IkeQAEAQayw2IKrpbtjXp9b1jNaLPtm87KBevyfvrc7kUjuPfrCs/xT337sjrOvvGiYgiEPi0LdjSlnhwAAY+EpQFFg3ZhNhPRm7KpsUwE7+gOfFgDmkxGonjCTK9corWaUgsvN6L5zoZinoWAYzrYTkihR3aKslAoYtRwK5QqT8FkNsOp9Bh6LavzPV9oT301vMwqwPq8VinlaKOYRCoaJdyZGEPBHR+9RKObpyvJZGwCVtqQ1f7yWZwAgmkzQSCBCAMAluxCe8rJhv2Od1nDbPERl61RudVUJFfY7J1ccJe47d5dz2ROByPTpl48e7emxgosCVVVV7vDhw+rhw4dVqVHe//RTp74onfx7bzG34nDzLDwON/SOhTwsAJ6q/RZR+y2iAQvs3BmHbuWdrAhM4fXncKxcoYLNSa67YgpX75kGAPI9eLHSbNLeyqKaXlkE8UVZi8s9PhAgSpDEZRSKeQoAbL8JF7cWRHELVmAghTpYdoFHp9lCvlSDyPmGjJkrBRDeO2VYoUYwQLapQA99saExGUCdLicQ8KPdbEDsyQQAeo0K1duE2T7ajEIcLrsCAOl0lx34pvjwdbFBH2Mmq0x7pmAhBAAsPEPDfgcSyRizuJwDraaZ7AXvJ/7yy18qPvzQgw9csvplGEZeWFhgVFXlHvnabz/5gxfO/+WFxbds8zEXk7j2Rk0Ve9dkptesrUWTOjXi49yw8AwFgDfeqbRyq2nnSrWnujiwV8TdCE950exYWpLU4PXAVqFcYRSLAEYpKHFNatcBmlk6g1ypoACA2pIYdhDpmYu51jh+RKW6AZxg98LlBRSVI3sDbQoAmaqFlAHsdLTRabuHgO03mzTb6DMzPpNqLqakzMBh7RRTLT0ZwckNVVevV8Td0Of3tugDVSSsLK+o5710yI2xuPwA/HBbKdR+C3Knj16zRtyClb5vf8LQci+fq9HjD/75L137vlvct3zsjt+4+557swsLC8wDhw9TYnITt6x+y+XHGIY5LN988GBvxsl8Q6pX/lX42hiu3RVEo0fgtmr3VPstwtktWFO/QL+lkkJdwfnzKzh5aoVfKVURn/Kxh376akNyCqsZviUrYFo9ItUrrGBzwj3tV2XOzfbFBgoAjbSZ9gi6Tj17syPqp7s8PiY85UXQpM5GaaUiI1/KSNddEXIkQleu+sKRGABw+VxaLpyYOX+hQOJ+znBn9OgXlldUWs0gr1gQAdgc3A6ISzTiYtoruZpzNbVMB24WmXZbaMJnZcNTfmT7FsrU8+S6K6YgtXpYXM6xL71SR75Uw/sPJGBx+dEXKygyIdoXCwQA1aUVALqeGN0tFIjF5Ue+9Bqz1O6C4+gdLPvmv9ZxIYC8LUnVTeg7A5/A4dxTe773/D9e/7X/8/u3uHkWdoEHz9sAdNHoEaxKHN3Da6Imd/pAp0YI40ajW6fnU3U89/yrqgSOAYDZqBdhvwP5SgtLqYLxvMXlHCrNLm7eF0HomoOMHrToVTO4ANgkW4gDAGe3IANQvIzCOlx2JRLwMom4E/EJ/qnCulGhdtppniGAB3X3PrIrHInZ3V7sDIeUt4BYsQD1rRInAbJzJrh27YH9u0Ac7u6FxVM2tSUxmDIFFER1iIO8jELaosKKFgrVY6HTlj5xDiRN5JrI8CwaLQWLp86r4SkvszuxuQrVJBloCQnJ6rjgWDqz9HBDUu0PP/SgwLJvNv/4j0+IF2Uo3Xr4sFz65c/P11vSfxebUoQD0Gm2kK320Bc1hzkIkGpTUwO6RVnvl1HJ1fHq4juQwDEHrtyB8JQXAJCvtLGUKiBTLJqD4qxfsEH1hGmwl5Z4L+UZn5XVg/UDMA1yuOzKfMzFhr3UmDfHUYXaKQB4Z3fTGZJwDgIcsU6jhrcaNRYAuNC1q9fhxEymakG5AkR9feonHTLjlEkmHHXyzRSQFhVObhDAbUgTrWaUabemnQIWjk1Xu1gpVREHCJLTQ/2IBoOIagzDvPTKKeRLUVy9Zxoz0zJxW31Q+y0CANWmlsifccrGc/hmyukyobSVHPZYUKuF/M6FhYWzhw8fHhqxRksBo0jotGW0Bu7DqGuggyaKXTRaCuJTPiRmo5gJ+nH+/ArypRqcvBVy1aOk01kWAGKxaR0korIKrxlgIcwmwE7quG6k6c/VY6gAcCZVx7kaoUADkeQ8SfzUlZl94UjMY2XC9d4wEwTn5mJFIF0vvxNdXlqiOVbElXEnZoJ+7PM3sTobRUvguhcWT9mymTfImpui+Zs75q/sAoBj8ZQtna6yQBUulw3BvtY/l1cwgvbFehuNloLjpy6A51i4BSvKehTOHIkSK4a08hx76Vmageo9rWf8C9nVe+XCiRmpXiFunoXKOo3BGwfoyVMrKJeKqgSOmU9GMJsIwWNRDUDNmZKYwGrtYi42POWFXeANyQtvMEean6m7MEBlLSok8HC454iHkZH4qSsz+hyaqUhcrlymmaWza5Gh3XtUWWzF/MUqNVKR9BxWixXMBP3YuSMEoODkYy5Y6kTV28xwXcbJuxC21Z1aOtEKqW4zppOUx68kfFbW5RWGMkFOyCrH25hivY2XjqcMDTZkpA4CEMHg2lixsvS5XTtmjpeyq6sA4A9HnmAYRj5yhLJ33UWULc2plXzutqefeuKPdStxPhmBk7fCLvDrLMxGs2dI6EqpCufAB51NhAZzaBtirQmp1dNCYADAeRCYCjLzYQGjgI6CNxpEMD87X2kbropjxz7iYWSw/hlcHfRlLLw36nLZY3pYMbN0FstLS3Rl+awamQqxuPXDcLnsrCh26Gxy1sjvvvWDlAQA9im7w9/ukLifg8cyjUSfGVur3Gm2MJsIIehxoCVrkoh6gYiWIMTaWrwgPOUFf81uplhvI1XtKdJyjnV6RGU+5mIFhwtqvz14P9b0rixCsdhygJOThVLufzz91BNVpS0dverADW8BOKP2HgqNZm64UeOIYRi5lF39xNtvvvb1R44c4eIRrxQOR/HBWw+sGSAjaaNz5wt44fUluHkW8SkfXC4bMwqoyyugWG9Dc6w5Zj5pZU3BiSFA17kkG6TGgDpEzkeJw932T4WcMROYZ1MZ2l5u0EqpYKTAaC1Nw2wfnNxQ08vLjFJZpax/BrGgL+MLR2IRBOgZR9BJKudobalOOkb2pwH3GO3UaPbgGWgV/X2dHlFBvUDS1S6AGmajXpglNuhxAAC7WNfCgQULBcIYYu4192wawWAvma+08fK5C/ZvfPn3IzO7r1Keff6FKgC89E9fLE5Uv2Rk/lxeWc3TaiaSlRv2j+4BLA7/Op3v4whJ13r0ldfPqE4AckvGvuvjTNjvQL3P4Nz5HIr1NkSxC2RqhhRvRuPCe+a5c7VYwVulxiB048GB/SEHF7q2auG9TpfLHuNcPGSxhXazgVePfZ+uLJ81/EiLIJB4Ms7kyjWafvU5JT0oI3EIH4wGbG64bW7ygUO30hefAzlXOUfn0CII+g03ZCOG0/t9fdLDFutWpKo9ZaWkxXD3DUB1CywaTUUDNhmBKGoG1kqpikPXu7Bzp98ITPgEKwGAgN9HgTxmUgVmsV7Z+pyqhyuWn/i2Ybq1xQ6b8Gnqz431NzuVLdPSSgGJZIxJLafV66/ZzYT9DvDeKeTPr6BY19SJBqasAhyTSMYYnVsZRYLVGxwbpptEq8UKTq1INFeu2SMBLzmwfxeC+z7G7N29Z/qtM6fJ2VTGMDrSy8tGRMgiCGSXhzItYYe0d0p2Eoe7nU1fsPebTZoTVYd96SwCdjbtC0diLpedvO+G/Wm5QGY6pVWsFitDblORCdGgWiCjn/X53C7wcHlbAArsy+kugCpcKRuCHgfcAgu3oNkmLq+guXYloNLs4txyFk6eM6JwcqcPzm6B2m8Rt2ClTt4Kc4nOwsICUy4/trmhlLztjmwpu6rZC4qETLGLen8WbhM36vPc4psppJbTaiIZYw799HWM1JK1OGtlZcgPNcd6zSrXKvATfcxx6na1WEFqKQNwPlx74CAT9fVp3b2PBAG8deY0K4odmlk6izMnX4fF5aZ6tOf6uQhzZdxJNDXfc2rMIzv3Ts3grRIn0XbDsby0RCVRisaSSTqbnIUvHIlVcW36rbcLvmz6gv3mOQ+z90otET4DmfRFLbzns9eI3BlgKliprqI7A8PIL9gG6cIuRLE7XhWbJBantOO7Ex40+5Si30PA70PAzyM8VcdiWsTK0vlWRbU0vnLkEfXzBw6wG0rq4dECMdYJoItOswUlGAerNIakKbWcNgILUktGvlSBuNxFuU8UPXVkPIi3MeGp4VD8Rj7mKLFKA51mC1Krh8g18+TaWz5IRLGDermMk28uUj1lJ4mSlr1JLTPTbosy47Oys14KPWKkW+7xQcpwp63uPNcmRtwZOMQ6BDdQBj1z8o1oevGUwsl1BvAMZXK8gwiQ3BlfgWoXeEwrEg5dvxf5UgWLy7mBtgIzazKCtKoHjdHLJ4hSHmTlhgzXQTxdasloix3W6nXi5aNHexuqX1VVOQqg/Cu/vItSOl/Irt6beudUtFyrggq2dfOdGVgnZHVxOcekqj3NhHfZALHLArKabiqMX7BhPhlB0OOAk+fG+phblVS7oMUg8vmMVDz5tCNTtZBsY/27xZO7GFpL0/0RnnXynPG80aD92vPbBMk4k66rhFTO0TMnNbdFz9cSX0zVa8g6bRk+jhA6hh8FCyHNPqV6UiHPOjEbdxhuDgCUS0W13m4w0WAQgMNwYRpNBZxcZ7XvfpiZ6HTLq844ZdJsi2h2JUq7wue++qU/dN/7K/d/hmGYvq6K9bgCq9fy7rvm2sbv/t4Xy/d99hf/66snXrvpneMvCFBVdde0h7li5xQcFm1Auz0F3UFVptihJFuTiBOymi41WGp1Kp7ZKzq5fJGRul3WYeMMlWu127YFqGAhxMYSoscKKGMD028hnavjwkqOefvtZbq6fI62xTJalSytpU6rjewy9dgUIvD29k07eSvv4FvxeMiq9918b/2+NhsLbyAEnlApyvesJ/OUtEvLai11WkWnSePJOHPNjI3ZnfCAtTrgUusEdLjCpNmn1MZqkmu+r4XVPKBaoweHlQXH2UhbkqjaVyjH2UjPHaJElkih3MaZdBaNlgKblUE8FkXAa1/z5119pgcr2q0OUit5Yuu1mC4f2lu6cG7+7s989qUj33ik8/zzz9NDhw6R559/nrIAEEhd6B7LZJj53bvCX3/wrz78/Wcev9FHOszBG3Yx110RhM3GGoNBONYA1WKzYdrrRFdhSV/pw9JtIptOW/tdLQavA8ooEmweLwKmeJd+z0nUU9cGCAAY2tUYqt3Daq07tjAaAHykw+wMcBbOZkVsirUytDv23kPOPu2Cd3us1WoDtF5Epd5WObnOsp4gdEABQO21YWM1adT7p99rtL+6AABAT1Hh8/IQeB6dnkrKUo/IFqfSqDVoqdGjZzJFUq51iMPGYWc0jOl4CB7HmkvssLHEbrWg3+uCZVnUe6ySe/tV5nyhvtfD293pzOqx+3/915uz4anAiVOLEqcnXf9bIb8nGvD/59Uzb96ZTmfZePJGunNHiLit1CiMavYpNQcEwn4Hwn6HFgpL2bC4nGMqzS50lTubCA2CFWu+l272j6rxrZZyzu0MYSoeYTvNlpHtMasq+zaMr9E5O+x3wC7MYrbZYhnFD5V1MqORLX0MNtMyACD4bUPt82gjFBYMm6PS1BjOL9gQn43A5bJhLuaaaGvMJsLgvVNIzFbYp198R6HVDJbOnHafffypEgDYzi3X11m/+noRv2DDnJeScf6jOWdp/s4oLjj5HUYYMOhxrHOkzWpXf/GtDNIosDzrBoIDo2vwXy8YY5UGikzIuGdQLZAiE6J7+BozatTo6UI9kO4WrJqV7/cMMcronLmd/goWQiBYqS4EOg+dkesAbHDzLKLBoGEsjUshyp0+OGjGklaQ4EdikPDoyniB28ilUdrSUQCf2ojzzBw7nJQOIBjESJCfg2AhRq51HPns21v6oedrzcTzNrRaXbitLAAfdvCM6Z4RBFpdAvDUOqEbAf/wMiA9azLmmTSwwfnR4zoggoUQXWrdghVhvwOJ2Sh6tSJU1omw3zHE+Pp4Txq3Vq2kBXRAYONwS/D227+M48dhOahQHN8k9aYnwTm7Zd1gml+OsfA04Mda/ap3alDisj4DcbGkm/VaLnc9TTq+2bnxZKMXd37j63wAWq0uAoZnF5zUlG7Ud947BZcrhXK1t/18aqNHBiqtRxXWvm4OWnt4byRUVkIBa3U/epx21KUw+40bhQy1LAxo3N9DuTJwbxyc4TPqKncPXxsKuJ9ueVVdBY9KgVmNTurf5SL9/toUoQz1fWQ8113DVnLwCVZiFqrNlpZMBDVfqgGnlkzGSH28OlQkEwDmDFDBpJ4cJolrm46VofbbRjzUHBs1XkBe+1xaYQcO+7g8cZa8sk4rpAgANCZIAQCorBOMkt0WSMPvOZxVGU9Z41mTxm6dZmLr5nbUfL1Ya2LSar+JoIoyqNTqkTxq4GtNtGRlwxVjY+8hapady2UDMK5Ec+1Y0cQvxfrke0qbnB+lQTZkiDGG1BjHAlhfSjvafrN333qfxE3767ZRcq7QoaNttRV4PaM/nFxnzcspNwXVXHI5aUA2Iw3MHw3Nheyk0SUbzm8bVRTo5/R3N5ZHmsAdt/Rxo7ajjDEXspNsS6WjfWl0CQ16HEYyRL9+tE/bVr+irFXImdZiDr3E6AuMlaoNBmAr3H8pZAZ00iDoxyeBu5m0ThoDqdXTNMQASAOQwX+3TXMVG11CN2KsUWCHGI63AsVtgtprdwkAzHkpkVouNNsieI5dx7njuH5Sm1Ha7PxWBnB0UFqysu7Y6HfG4jDm9a1I8mbvMwq2k7euu8bMIJtpkHHTx2j/IYuYpHo3tX7Pdz3STr7ubLax6UCtzRoWQ7o3An07NA5M/ZlmgDbifHMfx117MWRIzRgmmMQk5n5s1Aed+Ubb64zUFjusvhLAKF44ypJ1oO7cucuIT6WqPWWeTznzzQE3muYFaYLR4+StcI3ZR2Lci16K+pVGDK0taQF5WNtsRTNsrR+YMCbrpVdTx1tkalkcam/ergAAml2JOlzDbmZ3LunB8eOlIVAJh08DgGV6h5JOX2ALZRt1cSCiDKobT4R1YpRDDKpuH6i22GGpybQ3P+ufGw1sDWzWv3UbiJjHZbtjVO1hNDctyqD6FNmV8cJY9TvYBxBUxjfjyfjPZ984D9Y9RRUATrdFIWKHLdf0leJdoIYtFaNaHWsRll67S6wOm9GZSe0Ui4D6JlEoL6NMHNSayo69dnTXlCFH3yJsLeg/cH/qRKDj7qm/W6WZZc3vth0mHWUcPegf8K4t6hFYkJpFoPFknLn+AzffavP4HwWQ/djHP2n5ypFHwA0qvqfv+sxnz2fKlX93/S0/x9z0UefBQRxYg/Hsiz/71GKdz589SceBYwZlonukJdsJBJsxKEqjRFj3FD1w9U5EkvPG/eqDnV89jDz0eYt0WaW8PmEXWr0/5iQ90y5K+hobpVEik8aFsOvL73RtpY+XDq7VYUMo4FdvvOVD344m54YGgXU4D1537X4mPBMVAGQ//KEPCQCyHAAsnjmbZxhGBZAt57K/o1+0vLxEk8lZ8r3npx6NVx/9s9WU4EC7C8HmJI7A5IWzukrVOzaqjpyDNmVo29O9/9O/xN64/2oV//+T/W/+4k/wwso5Uoaxwn1oXJpdiUKWtDEcmsaG50d9jGoqSxXO+dXTqcxvffTOu32BclksBwIuAEgmZwkA/K8/+dOz5v/Glqf6Vqzj9vt7+KEHm7JMvs32m3exDht1uOxqwre2R5G+UZVhZAGKVJfYXrtLINhgbmtuo6vxG/dfrcZ37mTfA6CC9c9o+1yMvLe23hVKs6ut2HO47Mq4cRkdo2a5wgAePPC5+yw7bnzf0kZbBejlLIZuGTQ+re8Meghg8rt3jU0jaBUHaxUFZkC3S4PteN4LUoqV8+cVpbLKjFOx5h1XtkO9dpfYHex9dPee+6qF/N6HH3pwnXEwumiKm9Qgd+AA251L9r9y5JGSvqu2vk3bVkG0OmyUsE4ySUUDQMzDULyHKOrrU4fLrmoWq/uy3//ue+7N3nfXnVOJ+asqowvYDAGddPGfHj8uJ+avqlxKB8ZZuusk1eFuv5dAzZHEhu98se5aW2w+qn/WtkCa/BsE2y7m0Ts1LkitO8cBscuanXE9YzPO2vtxJBcHopWDBrfUftLGnZcFVLbfNK4QHC7wXHsoahSe8kJqyZBcPaBkuDqk3NeW2o2Etljd5B/sSaRkUmfXqRObhe12+4pN/2y4WYNj7wbVe6ply36l2KEul514rEw/U5E4fYsePSo3zg91cSCD2C2rC8doZomxOCCKWTZ9Ef3nNnD26MIEn0/1hKmTp4RR1ow3FysMKgdbQGn8/AmsbfpEWCdCHrt6YfGUjbb/nL70TRBgbFDDOe5zXnEZ62QAQN8TeCjSxrm3bMCNXL+hQTPmvlQfS2raUmg0EjQwnqhZs+nC0eiCmpdjAGvpS4sgEIdL+CSl9EEApx/AxtGZbatfp8evTFv6LMANqgbW1KjHoqIz0r7ZlaiLAyGsc0jl6hLLyXX2ndcrhk87TlVNOtdrd7dkH2yRLvr6kSADEwr4Vfdgn4fRsTB/FxwuOHkOYk2rnrA73S3B3ufN+z75BRs6beUr6eXTz9z8odueuO+uO6dw+HCZOXxYvmygahymLWVodiytTlPiAb00w7HOUPILNlO8eM3B1n20VNWjOD2YuMQx4bOyotg1VHjAQln984+aNtooWuY8ipsfrk4gevBh8B4Tx9fpHmxFtEaZQu1FQKvtJZuEUS99282eTKBtILluZzHdpXFPB9V+s2kAac42zJs2Wp5keDl5K0Im1ax/3qy64F0nXwQTpowBBYfOpwCFKtK2giyVZhezMfa+q/fOe6uF/H/68vHjp+nCAkPXfsvg8oFa7zPw2Ps8AjGx08zxwNpKarPqdLjsygzXZeGzYhRQnfRcIz8pKazP5SO5x9H2467fiEbTcBvlRMflas21W+Z6KHNSX3C4jH2VEj4r+7aoTUP1dgPA9Nh+CfY+L0ma1+AXbADlHiqXsk9ece115y+7+h2XzdA64Nw2U2wlt6ktzjV3UZhYgTdaqafvtaAzhb7ibmi+NjTE6AKqNSYaTVY7ec5oz6M9xEiMxbHuGABMW/ok6wlTpp43DDu51VWdPDc0j3fKaZcQDa9TrZ1OV/7AR+44AgCfP3BgU/W7LeNgNNXU7FhazY6lNdHclyc/fFxGfzOg9GPj/tYB5hWGSldGgZNasvFn1gSbVUOM3mczyvYtVAfWfDwwFdzW2N93151TW/3hwkuaUyWpwTOKBBhW8HigzAF/o3qitRasmhSG0AuvJlXubSMeo/0rbbP90Of2Nq/TpaZN8ia/VZ9Ty6WiCsQZXSMZ75zJE3sgJgJtfmAQGicZhpE/f+CA5aJBpQB5YDMfYKAK9f+a1LZ5s/WbTmdZq6NCM1hf0aAHvXVXxxwE/2FGnEY1ymi1x2WkjY0kK0fRk8mo5XvZgg+bxS09FhVNIWKo3k4zx4/rDOueoiH3ZvsA2A0n+2JDY5dCzi0eu1xu0MWo33cNVFEGdY4YSWuqeP0wsO4pmrjyatx26y3fwk8Ix4+99HMXFk/ZBj9ORKSWDCfPodFU1lTwwD3UAzPvOqjbpWm3RZ2ys9+4/c67FgCtkuK9ApBedaBXh0xqp5+nlM4DQDZ94dMoV1DuE2UOYH/kkrptqa4XSFfGC5N+PfHHicq59YuwNEtb+NGCKticGxoOayvkBuY88ZEAgGcXFrj87l3Bpx9/tP+5+atq79bAPTdSQXFo4LI9B6iHAEY/f+gS48SlKzr2ib68ctUQSiz7ZlNRrhK+893vDvmDmmr1GO4XxhiGWoixwv6zkNRBPY6xjeqtWvQje/PBg9ZbjzzyQ/tV4sMmkCd9vlhFtNVzX//b/+i6+557s9//3reCb79W2dRXH+dz2+027l0DVXMzNCY1hwPtAj9wa3iz5Ur0/QB/QhgrhWq/zZrV7zhAL4YuWg3pe/CF/Q54LOpQh/TAfV6xoFhMO34CIRCucpzO8HqZjzl/qo+fPq7vCqjj4ovjwn71PqMv31//ImwfwWCs/RNIAeHA9YLZF9fdlc0A3CjUetnm1LbYYc/VCJ1Di0gteWiZozD4nqr2lFDAj9h1h9iPHrq5/hcPHwEA3P9rvxp4+ejR7I8TmDsS73OY59nw7gNMv9lUGvUKu5QqQPWEqUvWfv5FcLggterIcQGJtslFa7htg1quVfHO66+TdzbmLOb693+gfeCqn3pyJjF7TD9312c+W7z7nnt/rCT0hvd9orr8xLenfaHw+ds+/fN/zTqeOPiDdtH3ve9813nsbI66uBwBtN/W0Ssl3DzrbLQUVJpd1uqw0awkZ6m02gCAN61WctlA5Th6RyjgV7ONPiOasjWj5Sa9dpfEYtPKjbd8pPqzP3f77wQi02f07MJ2f4juvUAMw8jLT3xbf/fHStlVyIUT3/z+96co+s019dpSjHEU6xq4+jqamblEUuop7pePotTZt4/i6NGLA1X/WTAA4C3MrQdueP+TskyUmS2+TGJ6Ro+i/NgHHpK33ZHVt7P3hyNPvHii+IUDB/bfslVhis/uaST39DtfOQL8h1s+MHX3n/3Zxf3Wm1mqWn31WZvH/6zUU/oA8LGPf3LT9I/T53MRQsh2f/vzvUx0YYEhDCPffPDgX9z/a7/66LggxZjLfkMLakAAIP44TmH/7Gmrie5LoS3lCxcWFhg9zJb7u79jI7ffPrEORT8/v3tX+BfOnM2TCes9fpzJvGSiXH5syB8MBD4xNF6pxTf9G62bGUf/D71ZoB4rd/8sAAAAAElFTkSuQmCC',
  chest: 'data:image/png;base64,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',
};
const SPRITES = {};
for (const [k, src] of Object.entries(SPRITE_DATA)) { const img = new Image(); img.src = src; SPRITES[k] = img; }
const SPRITE_CACHE = {};
function spriteCanvas(name) {
  // 軽量化: 切り抜き画像は表示サイズ近くまで縮小済み。一度だけキャッシュして使い回す
  if (SPRITE_CACHE[name]) return SPRITE_CACHE[name];
  const img = SPRITES[name];
  if (!img || !img.complete || !img.naturalWidth) return null;
  SPRITE_CACHE[name] = img;
  return img;
}
function blit(img, cx, bottomY, w, h, flip) {
  if (!img) return false;
  ctx.save();
  ctx.imageSmoothingEnabled = false; // ドット絵のピクセル感を保つ（ぼやけた拡大にしない）
  if (flip) { ctx.translate(cx, 0); ctx.scale(-1, 1); ctx.translate(-cx, 0); }
  ctx.drawImage(img, Math.round(cx - w / 2), Math.round(bottomY - h), Math.round(w), Math.round(h));
  ctx.restore();
  return true;
}
function drawSprite(name, cx, bottomY, height, flip) {
  const img = spriteCanvas(name);
  if (!img) { // 読み込み前は簡易図形で表示（透明にならない）
    rect(cx - height * 0.22, bottomY - height * 0.8, height * 0.44, height * 0.8, 'rgba(180,180,160,.75)');
    circle(cx, bottomY - height * 0.88, height * 0.16, 'rgba(230,220,200,.85)');
    return false;
  }
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  return blit(img, cx, bottomY, height * iw / ih, height, flip);
}
// 色違いスプライト（雪をかぶった松・濃い森林の松など）も一度だけ作ってキャッシュ
const TINT_CACHE = {};
function tintedSprite(name, color, alpha) {
  const key = name + '|' + color + '|' + alpha;
  if (TINT_CACHE[key]) return TINT_CACHE[key];
  const img = spriteCanvas(name);
  if (!img) return null;
  const c = document.createElement('canvas');
  c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(img, 0, 0);
  g.globalCompositeOperation = 'source-atop';
  g.globalAlpha = alpha; g.fillStyle = color; g.fillRect(0, 0, c.width, c.height);
  TINT_CACHE[key] = c;
  return c;
}

// ---------- ドット絵の事前描画キャッシュ ----------
// 細かい描き込みは一度だけオフスクリーンに描き、毎フレームは drawImage だけにする
const PX_CACHE = {};
function pxSprite(key, w, h, painter) {
  if (PX_CACHE[key]) {
    const hit = PX_CACHE[key];
    delete PX_CACHE[key]; PX_CACHE[key] = hit; // LRU: 最近使ったものを後ろへ
    return hit;
  }
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.round(w)); c.height = Math.max(2, Math.round(h));
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  const r = (x, y, ww, hh, col) => { g.fillStyle = col; g.fillRect(Math.round(x), Math.round(y), Math.round(ww), Math.round(hh)); };
  const px = (x, y, col) => r(x, y, 1, 1, col);
  // 段々の円（ドット絵らしく）
  const disc = (cx, cy, rad, col) => {
    for (let yy = -rad; yy <= rad; yy++) {
      const half = Math.floor(Math.sqrt(rad * rad - yy * yy));
      r(cx - half, cy + yy, half * 2 + 1, 1, col);
    }
  };
  painter(g, r, px, disc);
  PX_CACHE[key] = c;
  const keys = Object.keys(PX_CACHE);
  if (keys.length > 180) for (const k of keys.slice(0, keys.length - 180)) delete PX_CACHE[k];
  return c;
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
// 地面・道路のドット柄パターン（地域ごとに一度だけ作る）
const PATTERN_CACHE = {};
function groundPattern(key) {
  if (PATTERN_CACHE['g' + key]) return PATTERN_CACHE['g' + key];
  const bio = BIOMES[key] || BIOMES.center;
  const tile = pxSprite('gtile' + key, 96, 96, (g, r) => {
    r(0, 0, 96, 96, bio.ground);
    const speck = { center: ['#2f4527', '#45653a', '#51753f'], north: ['#cddcea', '#ffffff', '#b8cddd'],
      west: ['#244a26', '#386b38', '#437a3e'], south: ['#c9a55e', '#e8cc8e', '#b8935a'] }[key] || [];
    for (let i = 0; i < 90; i++) {
      const x = hash(i * 7 + key.length * 31) * 94, y = hash(i * 13 + 5) * 94;
      r(x, y, 3, 2, speck[i % speck.length]);
    }
    if (key === 'center' || key === 'west') { // 草の束
      for (let i = 0; i < 14; i++) {
        const x = hash(i * 17 + 3) * 90, y = hash(i * 29 + 8) * 90;
        r(x, y, 2, 6, speck[2]); r(x + 3, y + 2, 2, 4, speck[1]); r(x - 3, y + 2, 2, 4, speck[0]);
      }
    }
  });
  return (PATTERN_CACHE['g' + key] = ctx.createPattern(tile, 'repeat'));
}
function roadPattern(key) {
  if (PATTERN_CACHE['r' + key]) return PATTERN_CACHE['r' + key];
  const bio = BIOMES[key] || BIOMES.center;
  const tile = pxSprite('rtile' + key, 96, 96, (g, r) => {
    r(0, 0, 96, 96, bio.road);
    for (let i = 0; i < 70; i++) {
      const x = hash(i * 11 + 7) * 94, y = hash(i * 19 + 2) * 94;
      r(x, y, 3, 2, i % 2 ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.14)');
    }
    for (let i = 0; i < 5; i++) { // ひび
      let x = hash(i * 23) * 80, y = hash(i * 37) * 80;
      for (let s = 0; s < 6; s++) { r(x, y, 4, 2, 'rgba(0,0,0,.28)'); x += 4; y += (hash(i + s) - 0.5) * 6; }
    }
  });
  return (PATTERN_CACHE['r' + key] = ctx.createPattern(tile, 'repeat'));
}

// ---------- 描画ヘルパー ----------
function hash(n) { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); }
function rect(x, y, w, h, color) { ctx.fillStyle = color; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); }
function circle(x, y, r, color) { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
function ell(x, y, rx, ry, color, rot = 0) {
  ctx.fillStyle = color; ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2); ctx.fill();
}
function shadow(x, y, r) { ell(x, y, r, Math.max(4, r * 0.32), 'rgba(0,0,0,.3)'); }

// 足元の土台・影で「通れない範囲」を見た目と一致させる。近づくと縁が光る。
function nearMe(x, y, d = 210) {
  const p = me(); if (!p) return false;
  const px = pred ? pred.x : p.x, py = pred ? pred.y : p.y;
  return Math.hypot(px - x, py - y) < d;
}
function footEllipse(x, y, rx, ry, near) {
  ell(x, y, rx, ry, 'rgba(0,0,0,.30)');
  if (near) {
    ctx.strokeStyle = 'rgba(255,213,79,.85)'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
  }
}
function footRect(x, y, w, h, near, passable) {
  rect(x - w / 2, y - h / 2, w, h, passable ? 'rgba(120,220,120,.13)' : 'rgba(0,0,0,.26)');
  ctx.strokeStyle = near ? 'rgba(255,213,79,.9)'
    : passable ? 'rgba(140,230,140,.55)' : 'rgba(0,0,0,.38)';
  ctx.lineWidth = near ? 3 : 2;
  if (passable) ctx.setLineDash([7, 6]);
  ctx.strokeRect(x - w / 2, y - h / 2, w, h);
  ctx.setLineDash([]);
}
function drawPlayer(p, x, y, t) {
  const bob = Math.abs(Math.sin(p.walk)) * 3 * (p._blend != null ? p._blend : (p.moving ? 1 : 0));
  const aim = p.aim;
  // 向きは8方向（自プレイヤーは入力方向、他者はサーバーのdir）。斜めは横向き絵で表す
  const pdir = (p.id === myId ? myDir : p.dir)
    || (Math.sin(aim) < -0.55 ? 'up' : Math.sin(aim) > 0.55 ? 'down'
      : Math.cos(aim) < 0 ? 'left' : 'right');
  const back = pdir === 'up', front = pdir === 'down';
  const flip = pdir.includes('left');
  shadow(x, y + 24, 18);
  let name;
  if (back) name = (p.moving && Math.sin(p.walk) > 0) ? 'playerBack2' : 'playerBack';
  else if (front) name = p.weapon === 'axe' ? 'playerFrontAxe' : 'playerFront';
  else name = p.weapon === 'axe' ? 'playerSideAxe' : 'playerSide';
  if (p.dead) ctx.globalAlpha = 0.45;
  drawSprite(name, x, y + 26 - bob, 92, flip && !back);
  ctx.globalAlpha = 1;
  // 装備中の防具を重ね描き（帽子・服・靴の色が変わる）
  const eqA = p.equippedArmor || {};
  if (eqA.clothes) { ctx.globalAlpha = 0.88; rect(x - 17, y - 42 - bob, 34, 27, eqA.clothes.color);
    rect(x - 17, y - 19 - bob, 34, 4, eqA.clothes.trim); ctx.globalAlpha = 1; }
  if (eqA.shoes) { rect(x - 16, y + 13 - bob, 13, 10, eqA.shoes.color);
    rect(x + 3, y + 13 - bob, 13, 10, eqA.shoes.color);
    rect(x - 16, y + 21 - bob, 13, 3, eqA.shoes.trim); rect(x + 3, y + 21 - bob, 13, 3, eqA.shoes.trim); }
  if (eqA.hat) { rect(x - 15, y - 72 - bob, 30, 13, eqA.hat.color);
    rect(x - 19, y - 61 - bob, 38, 5, eqA.hat.trim); }
  circle(x, y + 26, 5, p.color); // 色マーカー（プレイヤーの見分け）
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
  if (p.hp < 100) { rect(x - 20, y - 56, 40, 5, 'rgba(0,0,0,.6)'); rect(x - 20, y - 56, 40 * Math.max(0, p.hp) / 100, 5, '#66bb6a'); }
  if (p.hurt) circle(x, y - 16, 34, 'rgba(255,60,40,.25)');
  if (p.dead) queueText('倒れている…', x, y - 52, { size: 17, color: '#fff', bg: 'rgba(0,0,0,.5)' });
}
function drawZombie(e, x, y) {
  const blend = e._blend != null ? e._blend : 1;
  const bob = Math.abs(Math.sin(e.walk)) * 2.5 * blend;
  const scale = 1 + ((e.mult || 1) - 1) * 0.14;
  const front = Math.sin(e.aim) > 0.45;
  const flip = Math.cos(e.aim) < 0 && !front;
  const frame = Math.sin(e.walk) > 0 ? '2' : '';
  shadow(x, y + 24, 18 * scale);
  if (e.mult > 1) circle(x, y - 16, 38 * scale,
    ['','rgba(255,160,40,.16)','rgba(255,80,40,.18)','rgba(200,40,220,.20)','rgba(255,40,90,.22)'][e.mult] || 'rgba(255,160,40,.16)');
  drawSprite((front ? 'zombieFront' : 'zombieSide') + frame, x, y + 26 - bob, 88 * scale, flip);
  if (e.mult > 1) queueText('×' + e.mult, x, y - 66 * scale, { size: 15, color: '#ffd54f' });
  enemyHpBar(e, x, y - 34 - (scale - 1) * 60);
  if (e.hurt) circle(x, y - 16, 34, 'rgba(255,60,40,.3)');
}
function drawSkeleton(e, x, y) {
  const blend = e._blend != null ? e._blend : 1;
  const bob = Math.abs(Math.sin(e.walk)) * 2.5 * blend;
  const sScale = 1 + ((e.mult || 1) - 1) * 0.14;
  const flip = Math.cos(e.aim) < 0;
  shadow(x, y + 24, 16 * sScale);
  drawSprite('skeleton', x, y + 26 - bob, 88 * sScale, flip);
  if (e.mult > 1) queueText('×' + e.mult, x, y - 66 * sScale, { size: 15, color: '#ffd54f' });
  enemyHpBar(e, x, y - 34 - (sScale - 1) * 60);
  if (e.hurt) circle(x, y - 16, 32, 'rgba(255,60,40,.3)');
}
function enemyHpBar(e, x, y) {
  if (e.hp >= e.maxHp) return;
  rect(x - 20, y - 50, 40, 5, 'rgba(0,0,0,.6)');
  rect(x - 20, y - 50, 40 * Math.max(0, e.hp / e.maxHp), 5, '#e53935');
}
// ボス「アンデッドの王」: 王冠・緑に光る目と核・棘の肩鎧・鎖・マント・大鉈をドットで描き込み、2フレームをキャッシュ
function bossSprite(frame) {
  return pxSprite('boss' + frame, 190, 216, (g, r, px, disc) => {
    const raise = frame ? -14 : 0;
    // マント（ほつれた裾）
    for (let i = 0; i < 9; i++) r(38 + i * 4, 52 + i * 6, 10, 130 - i * 4, i % 2 ? '#33283a' : '#3d2f45');
    r(30, 168, 12, 26, '#33283a'); r(46, 178, 10, 18, '#3d2f45'); r(60, 170, 10, 24, '#33283a');
    // 脚（鎧＋骨の足）
    r(66, 138, 20, 44, '#4c4c56'); r(106, 138, 20, 44, '#42424c');
    r(66, 138, 20, 8, '#66666f'); r(106, 138, 20, 8, '#5a5a64');
    r(70, 158, 12, 16, '#33333c'); r(110, 158, 12, 16, '#2c2c34'); // 膝当て
    r(62, 182, 28, 10, '#5a5a64'); r(102, 182, 28, 10, '#4c4c56'); // 脛当て
    for (let i = 0; i < 4; i++) { r(64 + i * 7, 194, 5, 8, '#d8d2c2'); r(104 + i * 7, 194, 5, 8, '#cfc8b4'); } // 骨の指
    // 胴体（鎧＋露出した肋骨）
    r(58, 62, 76, 80, '#55555f'); r(58, 62, 76, 10, '#6e6e78'); r(58, 128, 76, 14, '#3e3e47');
    r(62, 76, 10, 52, '#66666f'); r(120, 76, 10, 52, '#42424c');
    for (let i = 0; i < 4; i++) { // 肋骨
      r(74, 82 + i * 12, 44, 5, '#ddd6c4'); r(74, 82 + i * 12, 44, 2, '#f2ecd8');
      r(74, 85 + i * 12, 44, 2, '#a89f88');
    }
    r(92, 76, 8, 56, '#cfc8b4'); // 背骨
    disc(96, 112, 13, '#2e7d32'); disc(96, 112, 9, '#69f05a'); disc(96, 112, 4, '#d8ffb0'); // 緑の核
    // ベルトと鎖
    r(58, 134, 76, 10, '#5d4037'); r(88, 133, 16, 12, '#c9a227'); r(92, 136, 8, 6, '#8a6a1a');
    for (let i = 0; i < 11; i++) r(58 + i * 7, 70 + Math.round(Math.sin(i / 10 * Math.PI) * 10), 5, 5, i % 2 ? '#8a8a92' : '#5c5c64');
    // 肩鎧（棘つき）
    for (const sx of [34, 128]) {
      disc(sx + 14, 66, 24, '#5f5f69'); disc(sx + 10, 58, 15, '#7a7a84');
      r(sx + 10, 26, 7, 22, '#cfc8b4'); r(sx + 12, 20, 3, 8, '#e8e2d4'); // 棘
      r(sx - 2, 44, 6, 16, '#b8b09a'); r(sx + 24, 44, 6, 16, '#b8b09a');
      disc(sx + 14, 66, 6, '#c9a227'); disc(sx + 14, 66, 3, '#8a6a1a'); // リベット
      for (let i = 0; i < 4; i++) r(sx + 2 + i * 7, 84, 5, 12, '#4c4c56'); // 鎖帷子
    }
    // 左腕（爪）
    r(36, 84, 18, 44, '#8a6a5e'); r(36, 84, 6, 44, '#a88472');
    r(34, 122, 22, 10, '#6e6e78'); // 腕鎧
    for (let i = 0; i < 4; i++) r(34 + i * 6, 134, 4, 14, '#d8d2c2'); // 爪
    for (let i = 0; i < 6; i++) px(40 + (i * 7) % 12, 92 + i * 6, '#69f05a'); // 緑の血管
    // 右腕＋大鉈
    r(140, 84 + raise, 18, 40, '#8a6a5e'); r(138, 118 + raise, 22, 10, '#6e6e78');
    g.save(); g.translate(150, 130 + raise); g.rotate(0.5 + (frame ? -0.25 : 0));
    r(-5, -6, 10, 30, '#4a3423'); r(-5, -6, 4, 30, '#6e4a2c'); // 柄
    for (let i = 0; i < 5; i++) r(-7 + (i % 2) * 3, 22 + i * 4, 5, 4, '#8a8a92'); // 鎖
    // 刃（錆びた大鉈）
    for (let i = 0; i < 12; i++) r(-2 + i * 2, -8 - i * 6, 26 - i, 6, i % 3 ? '#9a9aa2' : '#a86a4a');
    r(16, -76, 8, 20, '#b8b8c0'); r(22, -70, 4, 14, '#d8d8e0'); // 刃先の光
    for (let i = 0; i < 7; i++) r(2 + (i * 5) % 16, -18 - i * 8, 4, 4, '#8a5638'); // 錆
    for (let i = 0; i < 5; i++) px(8 + i * 3, -30 - i * 9, '#69f05a'); // 緑の光
    g.restore();
    // 頭蓋骨
    r(74, 26, 44, 38, '#e0dac8'); r(74, 26, 44, 6, '#f2ecd8'); r(80, 60, 32, 14, '#d8d2c2');
    r(74, 40, 6, 24, '#c9c2ac'); r(112, 40, 6, 24, '#b8b09a');
    disc(86, 46, 7, '#14240f'); disc(106, 46, 7, '#14240f'); // 眼窩
    disc(86, 46, 3, '#69f05a'); disc(106, 46, 3, '#69f05a'); // 緑に光る目
    r(94, 52, 5, 8, '#8a8272'); // 鼻腔
    for (let i = 0; i < 6; i++) r(82 + i * 5, 64, 3, 9, '#f2ecd8'); // 歯
    r(80, 62, 32, 3, '#8a8272');
    r(78, 30, 10, 3, '#a89f88'); r(104, 34, 8, 3, '#a89f88'); // ひび
    // 緑の霧（口元）
    for (let i = 0; i < 8; i++) r(112 + i * 5, 58 - i * 3, 6, 4, i % 2 ? 'rgba(105,240,90,.55)' : 'rgba(105,240,90,.3)');
    // 王冠（錆びた金）
    r(70, 14, 52, 14, '#b08a3e'); r(70, 14, 52, 4, '#d8b45e'); r(70, 24, 52, 4, '#8a6a2a');
    for (let i = 0; i < 5; i++) {
      const cxp = 72 + i * 11;
      r(cxp, 2 + (i % 2) * 4, 5, 14 - (i % 2) * 4, '#c9a44a'); r(cxp + 1, 0 + (i % 2) * 4, 3, 4, '#e6c97a');
    }
    for (const cxp of [80, 94, 108]) { disc(cxp, 21, 3, '#69f05a'); }
    r(76, 16, 4, 4, '#8a5638'); r(112, 18, 4, 4, '#8a5638'); // 錆
  });
}
function drawBoss(e, x, y, t) {
  const bob = Math.abs(Math.sin(e.walk * 0.7)) * 3 * (e._blend != null ? e._blend : 1);
  ell(x, y + 54, 52, 15, 'rgba(0,0,0,.4)');
  if (e.shockTele) {
    ctx.strokeStyle = `rgba(124,252,0,${0.5 + Math.sin(t / 90) * 0.4})`;
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(x, y, 300, 0, Math.PI * 2); ctx.stroke();
  }
  const flip = Math.cos(e.aim) < 0;
  const frame = Math.sin(e.walk * 0.7) > 0 ? 1 : 0;
  blit(bossSprite(frame), x, y + 56 - bob, 190, 216, flip);
  queueText('💀 アンデッドの王', x, y - 172, { size: 18, color: '#a5d6a7', bg: 'rgba(0,0,0,.6)' });
  rect(x - 90, y - 164, 180, 10, 'rgba(0,0,0,.65)');
  rect(x - 90, y - 164, 180 * Math.max(0, e.hp / e.maxHp), 10, '#69f05a');
  if (e.hurt) circle(x, y - 40, 80, 'rgba(255,60,40,.22)');
}
// 商人（屋台・作業台・チェストつき）を一度だけ描いてキャッシュ
function merchantSprite() {
  return pxSprite('merchant', 190, 140, (g, r, px, disc) => {
    // 屋台の柱と台
    r(28, 52, 8, 66, '#5d4037'); r(154, 52, 8, 66, '#5d4037');
    r(20, 92, 150, 14, '#6d4c33'); r(20, 92, 150, 4, '#96683c'); r(20, 102, 150, 4, '#4a3018');
    for (let i = 0; i < 8; i++) r(28 + i * 18, 96, 3, 8, '#4a3018'); // 板の継ぎ目
    r(28, 106, 10, 26, '#5d4037'); r(152, 106, 10, 26, '#5d4037');
    // 屋根（縞の幌）
    for (let i = 0; i < 8; i++) r(14 + i * 21, 26, 21, 24, i % 2 ? '#a8433c' : '#e8dcc4');
    r(14, 26, 168, 5, 'rgba(255,255,255,.35)'); r(14, 45, 168, 5, 'rgba(0,0,0,.25)');
    for (let i = 0; i < 8; i++) r(18 + i * 21, 50, 13, 7, i % 2 ? '#8e3b3b' : '#d8c8a8'); // 幌の垂れ
    // 商人（眉・口ひげ・スカーフ）
    r(80, 74, 30, 24, '#4a5d7a'); r(80, 74, 30, 5, '#5d7396'); r(92, 79, 6, 19, '#37474f');
    r(84, 72, 22, 7, '#c0392b'); r(100, 76, 6, 14, '#a93226'); // スカーフ
    r(82, 46, 26, 28, '#eec39b'); r(82, 46, 26, 5, '#f7d7ae'); r(82, 46, 5, 28, '#e0aa7e');
    r(86, 56, 5, 3, '#4a3423'); r(99, 56, 5, 3, '#4a3423'); // 眉
    r(87, 60, 3, 4, '#26221e'); r(100, 60, 3, 4, '#26221e'); // 目
    r(93, 62, 4, 6, '#e0aa7e'); // 鼻
    r(84, 68, 22, 6, '#eceff1'); r(88, 73, 14, 5, '#d8dee2'); // 白い口ひげ・あごひげ
    r(78, 36, 34, 12, '#37474f'); r(78, 36, 34, 4, '#546e7a'); r(74, 46, 42, 5, '#263238'); // 帽子
    r(90, 38, 10, 6, '#e6c34a'); // 帽子の飾り
    // 商品（肉・瓶・金貨の袋）
    r(34, 78, 16, 10, '#d84f38'); r(36, 76, 10, 4, '#f08a6b'); r(48, 84, 8, 5, '#f3e6cf');
    r(58, 70, 8, 20, '#4aa3d8'); r(59, 72, 3, 16, '#a8dcf5'); r(60, 66, 5, 5, '#3a3a3a');
    disc(132, 84, 10, '#c9a227'); r(126, 72, 12, 6, '#a8841a'); r(128, 78, 4, 4, '#ffe082');
    // 作業台（左）とチェスト（右）
    r(2, 108, 44, 8, '#8a6a44'); r(2, 108, 44, 3, '#c9a468');
    r(6, 116, 7, 18, '#6e4a2c'); r(35, 116, 7, 18, '#6e4a2c');
    r(12, 102, 14, 5, '#b8c6cf'); r(24, 100, 8, 4, '#8fa4b2'); r(30, 104, 10, 4, '#5d4037'); // 工具
    r(146, 104, 42, 30, '#8a5a30'); r(146, 104, 42, 8, '#a8743e'); r(146, 124, 42, 4, '#6e4520');
    r(146, 104, 6, 30, '#5c5c64'); r(182, 104, 6, 30, '#5c5c64'); // 金具
    r(162, 114, 10, 12, '#c9a227'); r(165, 118, 4, 5, '#5d4037'); // 錠前
  });
}
function drawMerchant(x, y, t) {
  const bob = Math.sin(t / 600) * 1.5;
  const near = nearMe(x, y, 260);
  footRect(x, y + 6, 168, 48, near); // 屋台の土台（通れない範囲）
  footRect(x - 122, y + 14, 52, 32, near);
  footRect(x + 122, y + 14, 52, 32, near);
  shadow(x, y + 34, 78);
  blit(merchantSprite(), x, y + 36 + bob, 190, 140, false);
  drawSprite('workbench', x - 122, y + 36, 52, false);
  drawSprite('chest', x + 122, y + 36, 52, false);
  queueText('商人', x, y - 112, { size: 15, color: '#ffe082', bg: 'rgba(0,0,0,.55)' });
}
const interiorCache = new Map();
function buildingInteriorVisible(b) {
  const p = me(); if (!p) return false;
  const px = pred ? pred.x : p.x, py = pred ? pred.y : p.y;
  const was = interiorCache.get(b.id) || false;
  const margin = was ? 46 : 18; // ヒステリシスで点滅を防ぐ。自プレイヤー基準
  const visible = Math.abs(px - b.x) < b.w / 2 + margin && Math.abs(py - b.y) < b.h / 2 + margin;
  interiorCache.set(b.id, visible);
  return visible;
}
// アイテムアイコンをゲーム内にも描く（鞄と同じドット絵）
const ICON_IMG = {};
function iconImg(kind) {
  if (ICON_IMG[kind]) return ICON_IMG[kind];
  const def = armorDef(kind);
  const url = def ? armorIconUrl(def) : pxIconUrl(kind);
  if (!url) return null;
  const img = new Image(); img.src = url;
  ICON_IMG[kind] = img;
  return img;
}
function drawItemIcon(kind, cx, cy, size) {
  const img = iconImg(kind);
  if (img && img.complete && img.naturalWidth) {
    ctx.save(); ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, Math.round(cx - size / 2), Math.round(cy - size / 2), size, size);
    ctx.restore();
    return true;
  }
  return false;
}
function drawProp(g, r, pr, ox, oy) {
  const x = pr.x - pr.w / 2 - ox, y = pr.y - pr.h / 2 - oy;
  r(x - 3, y + pr.h - 4, pr.w + 6, 7, 'rgba(0,0,0,.35)'); // 家具の足元の影＝通れない範囲
  r(x - 2, y - 2, pr.w + 4, 3, 'rgba(0,0,0,.30)');
  if (pr.kind === 'shelf') {
    r(x, y, pr.w, pr.h, '#5d4037'); r(x, y, pr.w, 4, '#8a6a48');
    for (let s = 0; s < 3; s++) {
      const sy = y + 6 + s * (pr.h - 12) / 3;
      r(x + 3, sy + (pr.h - 12) / 3 - 3, pr.w - 6, 3, '#8a6a48');
      for (let i = 0; i < 6; i++) { // 本と瓶
        const bx = x + 5 + i * (pr.w - 12) / 6;
        const col = ['#a8433c', '#4a5d7a', '#35703c', '#c9a227', '#6d4c5e', '#4aa3d8'][(i + s) % 6];
        r(bx, sy + 3, 5, (pr.h - 12) / 3 - 7, col); r(bx, sy + 3, 5, 2, 'rgba(255,255,255,.35)');
      }
    }
  } else if (pr.kind === 'table') {
    r(x, y, pr.w, pr.h, '#7a5a3c'); r(x + 4, y + 4, pr.w - 8, pr.h - 8, '#96683c');
    for (let i = 1; i < 4; i++) r(x + 4, y + 4 + i * (pr.h - 8) / 4, pr.w - 8, 2, '#7a4e24');
    r(x + pr.w * 0.3, y + pr.h * 0.3, 14, 10, '#e8dcc4'); r(x + pr.w * 0.3 + 2, y + pr.h * 0.3 + 2, 10, 2, '#8a7a68'); // 紙
    r(x + pr.w * 0.62, y + pr.h * 0.5, 8, 8, '#4aa3d8'); r(x + pr.w * 0.62 + 1, y + pr.h * 0.5 + 1, 3, 3, '#a8dcf5'); // コップ
  } else if (pr.kind === 'bed') {
    r(x, y, pr.w, pr.h, '#5d4037'); r(x + 3, y + 3, pr.w - 6, pr.h - 6, '#546e7a');
    r(x + 6, y + 6, 22, pr.h - 12, '#eceff1'); r(x + 8, y + 8, 18, 4, '#ffffff'); // 枕
    r(x + 30, y + 5, pr.w - 35, pr.h - 10, '#6d4c5e'); // 布団
    for (let i = 0; i < 3; i++) r(x + 34 + i * 14, y + 8, 8, pr.h - 16, 'rgba(255,255,255,.10)');
    r(x + 30, y + 5, pr.w - 35, 5, '#8a6a7e');
  } else if (pr.kind === 'sofa') {
    r(x, y, pr.w, pr.h, '#5e4a3a'); r(x + 5, y + 5, pr.w - 10, pr.h - 10, '#6e5844');
    r(x, y, 12, pr.h, '#4e3d2f'); r(x + pr.w - 12, y, 12, pr.h, '#4e3d2f'); // 肘掛け
    for (let i = 1; i < 3; i++) r(x + 12 + i * (pr.w - 24) / 3, y + 6, 2, pr.h - 12, '#4e3d2f');
    r(x + 16, y + 8, 14, 10, '#a8433c'); r(x + pr.w - 30, y + 8, 14, 10, '#c9a227'); // クッション
  } else { // crate = チェスト
    r(x, y, pr.w, pr.h, '#8a5a30'); r(x, y, pr.w, 8, '#a8743e');
    for (let i = 1; i < 3; i++) r(x, y + i * pr.h / 3, pr.w, 2, '#6e4520');
    r(x, y, 6, pr.h, '#5c5c64'); r(x + pr.w - 6, y, 6, pr.h, '#5c5c64');
    r(pr.x - ox - 5, pr.y - oy - 6, 10, 12, '#c9a227'); r(pr.x - ox - 2, pr.y - oy - 2, 4, 5, '#5d4037');
  }
}
function buildingSprite(b, interior) {
  const key = `bld${b.id}|${Math.round(b.x)},${Math.round(b.y)},${b.w}x${b.h}|${b.region || 'center'}|${interior ? 'in' : 'out'}`;
  const W = b.w + 28, H = b.h + 30, ox = b.x - b.w / 2 - 14, oy = b.y - b.h / 2 - 16;
  return pxSprite(key, W, H, (g, r, px, disc) => {
    const x = 14, y = 16, bio = BIOMES[b.region || 'center'] || BIOMES.center;
    const seed = Math.round(b.x * 3 + b.y * 7);
    r(x + 8, y + 12, b.w, b.h, 'rgba(0,0,0,.3)'); // 影
    if (interior) {
      // 木の床（板張り）
      r(x, y, b.w, b.h, '#a07a52');
      for (let i = 0; i < b.h / 18; i++) {
        r(x, y + i * 18, b.w, 2, '#84643f');
        r(x + (hash(seed + i) * b.w * 0.8), y + i * 18, 3, 18, '#84643f');
        r(x, y + i * 18 + 2, b.w, 3, 'rgba(255,235,200,.10)');
      }
      // 絨毯（模様つき）
      const rx = x + b.w * 0.24, ry = y + b.h * 0.26, rw = b.w * 0.52, rh = b.h * 0.48;
      r(rx, ry, rw, rh, '#7a3a3a'); r(rx + 6, ry + 6, rw - 12, rh - 12, '#8e4646');
      r(rx + 12, ry + 12, rw - 24, rh - 24, '#7a3a3a');
      for (let i = 0; i < 8; i++) r(rx + 16 + i * (rw - 32) / 7, ry + rh / 2 - 3, 6, 6, '#c9a227');
      for (const pr of b.props || []) drawProp(g, r, pr, ox, oy);
      // 壁（南中央に扉口）＋壁の上端の陰影
      r(x - 6, y - 8, b.w + 12, 16, '#4e3b2a'); r(x - 6, y - 8, b.w + 12, 4, '#6e543c');
      r(x - 8, y, 16, b.h, '#4e3b2a'); r(x - 8, y, 4, b.h, '#6e543c');
      r(x + b.w - 8, y, 16, b.h, '#4e3b2a'); r(x + b.w + 4, y, 4, b.h, '#3a2c1e');
      r(x - 6, y + b.h - 8, b.w / 2 - 36, 16, '#4e3b2a');
      r(x + b.w / 2 + 42, y + b.h - 8, b.w / 2 - 36, 16, '#4e3b2a');
      // 扉口（幅84・通れる）は明るい床と矢印で分かるように
      r(x + b.w / 2 - 42, y + b.h - 10, 84, 20, 'rgba(255,224,130,.4)');
      r(x + b.w / 2 - 3, y + b.h - 2, 6, 10, '#ffe082');
      r(x + b.w / 2 - 46, y + b.h + 6, 92, 10, '#7a756f'); // 玄関ステップ
      r(x + b.w / 2 - 46, y + b.h + 6, 92, 3, '#9a958f');
      return;
    }
    // 外観: レンガ壁＋瓦屋根の廃墟
    r(x, y, b.w, b.h, bio.wall);
    // レンガ模様（下半分に濃く）
    for (let row = 0; row < b.h / 14; row++) {
      const yy = y + row * 14;
      r(x, yy, b.w, 2, 'rgba(0,0,0,.18)');
      for (let i = 0; i < b.w / 34; i++) {
        const xx = x + i * 34 + (row % 2 ? 17 : 0);
        if (xx < x + b.w - 2) r(xx, yy, 2, 14, 'rgba(0,0,0,.15)');
      }
    }
    for (let i = 0; i < 26; i++) { // 汚れ・欠け
      const xx = x + hash(seed + i * 3) * (b.w - 12), yy = y + hash(seed + i * 7) * (b.h - 10);
      r(xx, yy, 8, 5, i % 3 ? 'rgba(0,0,0,.13)' : 'rgba(255,255,255,.10)');
    }
    // 屋根（瓦の段々）
    const roofH = b.h - 52;
    r(x + 8, y + 8, b.w - 16, roofH, bio.roof);
    for (let row = 0; row < roofH / 16; row++) {
      const yy = y + 8 + row * 16;
      r(x + 8, yy + 13, b.w - 16, 3, 'rgba(0,0,0,.28)');
      r(x + 8, yy, b.w - 16, 3, 'rgba(255,255,255,.16)');
      for (let i = 0; i < (b.w - 16) / 26; i++) {
        const xx = x + 8 + i * 26 + (row % 2 ? 13 : 0);
        if (xx < x + b.w - 10) r(xx, yy, 2, 16, 'rgba(0,0,0,.20)');
      }
    }
    r(x + 4, y + 4, b.w - 8, 7, bio.trim); // 軒
    if (b.region === 'north') { // 雪の屋根と軒
      r(x + 8, y + 8, b.w - 16, 16, 'rgba(244,248,252,.95)');
      for (let i = 0; i < 10; i++) r(x + 14 + hash(seed + i) * (b.w - 40), y + 26 + hash(seed + i * 3) * 30, 20, 6, 'rgba(244,248,252,.8)');
      r(x - 4, y + b.h - 4, b.w + 8, 10, 'rgba(240,248,255,.9)');
    }
    if (b.region === 'west') for (let i = 0; i < 4; i++) r(x + 16 + i * ((b.w - 32) / 3), y + 8, 7, b.h - 16, 'rgba(70,48,28,.5)'); // 木の柱
    // 蔦（壁を這う）
    for (let v = 0; v < 3; v++) {
      let vx = x + 18 + hash(seed + v * 11) * (b.w - 36), vy = y + b.h - 8;
      for (let s = 0; s < 9; s++) {
        r(vx, vy, 7, 7, s % 2 ? '#35703c' : '#2c6034');
        r(vx + 2, vy + 1, 3, 3, '#4c8a44');
        vx += (hash(seed + v * 31 + s) - 0.5) * 18; vy -= 11;
        if (vy < y + 16) break;
      }
    }
    // ひび
    for (let cr = 0; cr < 3; cr++) {
      let cxp = x + 24 + hash(seed + cr * 17) * (b.w - 48), cyp = y + 20 + hash(seed + cr * 5) * 40;
      for (let s = 0; s < 7; s++) { r(cxp, cyp, 4, 3, 'rgba(30,24,20,.55)'); cxp += (hash(seed + cr + s) - 0.4) * 12; cyp += 9; }
    }
    // 窓（割れた窓・板打ち）
    for (let i = 0; i < 3; i++) {
      const wx = x + 26 + i * ((b.w - 72) / 2);
      if (Math.abs(wx + 10 - (x + b.w / 2)) < 44) continue;
      const wy = y + b.h - 38;
      r(wx - 3, wy - 3, 26, 24, bio.trim); r(wx - 3, wy - 3, 26, 4, 'rgba(255,255,255,.25)');
      r(wx, wy, 20, 18, '#22303c');
      r(wx + 2, wy + 2, 7, 6, '#3d5a6e'); // ガラスの残り
      r(wx + 9, wy, 2, 18, bio.trim); r(wx, wy + 8, 20, 2, bio.trim); // 桟
      if (i === 1) { r(wx - 2, wy + 4, 24, 5, '#7a5a3c'); r(wx - 2, wy + 12, 24, 5, '#6e4a2c'); } // 板打ち
    }
    // 扉口（南中央・幅84で開いていて通れることが分かる）
    const dx = x + b.w / 2 - 38, dy = y + b.h - 52;
    r(dx - 7, dy - 9, 90, 61, '#3e2f22'); r(dx - 7, dy - 9, 90, 6, '#5d4630'); // 枠
    r(dx, dy, 76, 52, '#17110c'); // 開いた扉口（中は暗い）
    r(dx + 4, dy + 6, 68, 8, 'rgba(255,224,130,.22)'); // 中の明かり
    r(dx + 10, dy + 40, 56, 12, 'rgba(255,224,130,.30)');
    // 開いた扉（左に寄せて斜めに）
    g.save(); g.translate(dx + 2, dy + 4); g.rotate(0.5);
    r(-4, 0, 26, 48, bio.door); r(-4, 0, 26, 5, 'rgba(255,255,255,.16)');
    for (let i = 1; i < 3; i++) r(-4 + i * 8, 0, 2, 48, 'rgba(0,0,0,.28)');
    disc(16, 26, 4, '#e6c34a'); g.restore();
    r(x + b.w / 2 - 46, y + b.h + 2, 92, 10, '#7a756f'); // 玄関ステップ
    r(x + b.w / 2 - 46, y + b.h + 2, 92, 3, '#9a958f');
    r(x + b.w / 2 - 42, y + b.h + 12, 84, 8, 'rgba(255,224,130,.35)'); // 入口の明るい道
    // 瓦礫
    for (let i = 0; i < 7; i++) {
      const gx = x + 8 + hash(seed + i * 13) * (b.w - 24);
      r(gx, y + b.h + 4 + hash(seed + i) * 6, 9, 6, i % 2 ? '#8a8580' : '#6e6255');
      r(gx + 2, y + b.h + 4 + hash(seed + i) * 6, 4, 2, '#a8a29a');
    }
    if (b.region === 'south') { // 砂の吹きだまり
      for (const fx of [0.25, 0.75]) {
        for (let s = 0; s < 4; s++) r(x + b.w * fx - 44 + s * 8, y + b.h + 10 - s * 3, 88 - s * 16, 5, 'rgba(232,200,140,.85)');
      }
    }
  });
}
function drawBuilding(b, searched, lootTakenSet) {
  const interior = buildingInteriorVisible(b);
  if (!interior) {
    // 建物の外形＝壁の位置。近づくと縁と扉口が光る
    const near = nearMe(b.x, b.y, Math.max(b.w, b.h) / 2 + 170);
    ctx.strokeStyle = near ? 'rgba(255,213,79,.75)' : 'rgba(0,0,0,.35)';
    ctx.lineWidth = near ? 3 : 2;
    ctx.strokeRect(b.x - b.w / 2, b.y - b.h / 2, b.w, b.h);
    if (near) { // 扉口（南中央・通れる）
      rect(b.x - 42, b.y + b.h / 2 - 4, 84, 30, 'rgba(140,230,140,.30)');
      ctx.strokeStyle = 'rgba(140,230,140,.9)'; ctx.setLineDash([7, 6]);
      ctx.strokeRect(b.x - 42, b.y + b.h / 2 - 4, 84, 30);
      ctx.setLineDash([]);
    }
  }
  const img = buildingSprite(b, interior);
  blit(img, b.x, b.y + b.h / 2 + 14, b.w + 28, b.h + 30, false);
  if (!interior) return;
  for (const l of b.loot || []) {
    if (lootTakenSet && lootTakenSet.has(l.id)) continue;
    const bobY = Math.sin(performance.now() / 300 + l.id) * 3;
    circle(l.x, l.y + 12, 15, 'rgba(255,224,130,.35)');
    if (!drawItemIcon(l.kind, l.x, l.y + bobY, 38)) {
      queueText('❓', l.x, l.y + 8 + bobY, { size: 26 });
    }
  }
}
function carSprite(c, searched) {
  return pxSprite(`car|${c.color}|${searched ? 1 : 0}`, 124, 72, (g, r, px, disc) => {
    // 上から見た廃車: 車体・窓・屋根・タイヤ4つ・ライト・錆・ひび
    r(12, 8, 104, 56, 'rgba(0,0,0,.3)'); // 影
    for (const [wx, wy] of [[26, 2], [88, 2], [26, 60], [88, 60]]) { // タイヤ
      r(wx, wy, 20, 10, '#161616'); r(wx + 5, wy + 2, 10, 6, '#3a3a3a');
      r(wx + 8, wy + 3, 4, 4, '#8a9096'); // ホイール
      for (let i = 0; i < 4; i++) r(wx + 2 + i * 5, wy + 1, 2, 8, '#262626'); // 溝
    }
    // 車体
    r(10, 12, 100, 48, c.color); r(104, 18, 10, 36, c.color); r(6, 18, 8, 36, c.color);
    r(10, 12, 100, 7, 'rgba(255,255,255,.28)'); r(10, 53, 100, 7, 'rgba(0,0,0,.28)');
    r(104, 18, 10, 6, 'rgba(255,255,255,.22)');
    // フロントガラス（ひび入り）・屋根・リアガラス
    r(76, 16, 14, 40, '#9fd4e8'); r(76, 16, 14, 8, '#c8ecf8');
    for (let i = 0; i < 6; i++) r(78 + i * 2, 22 + i * 5, 5, 2, 'rgba(255,255,255,.75)'); // ひび
    r(44, 15, 32, 42, c.color); r(44, 15, 32, 6, 'rgba(255,255,255,.22)');
    r(44, 51, 32, 6, 'rgba(0,0,0,.22)'); r(48, 20, 10, 6, 'rgba(255,255,255,.18)');
    r(30, 17, 13, 38, '#7fb8cc'); r(30, 17, 13, 7, '#a8d8e8');
    r(12, 17, 16, 38, 'rgba(0,0,0,.14)'); // トランク
    // ドアの継ぎ目と取っ手
    r(74, 14, 2, 44, 'rgba(0,0,0,.3)'); r(42, 14, 2, 44, 'rgba(0,0,0,.3)');
    r(64, 17, 8, 3, 'rgba(0,0,0,.4)'); r(64, 52, 8, 3, 'rgba(0,0,0,.4)');
    // ミラー
    r(78, 8, 8, 6, '#263238'); r(78, 58, 8, 6, '#263238');
    // ヘッドライト（前・黄色）とテールランプ（後・赤）
    disc(110, 22, 5, '#ffe082'); disc(110, 50, 5, '#ffe082');
    disc(109, 21, 2, '#fff8e1'); disc(109, 49, 2, '#fff8e1');
    r(6, 18, 4, 9, '#e53935'); r(6, 45, 4, 9, '#e53935');
    // 錆と傷
    const seed = c.color.length * 13 + (searched ? 7 : 0);
    for (let i = 0; i < 12; i++) {
      const sx = 14 + hash(seed + i * 7) * 92, sy = 16 + hash(seed + i * 11) * 40;
      r(sx, sy, 6, 4, 'rgba(138,86,56,.75)'); r(sx + 2, sy + 1, 3, 2, 'rgba(168,106,74,.8)');
    }
    for (let i = 0; i < 5; i++) r(20 + hash(seed + i * 3) * 80, 18 + hash(seed + i * 5) * 36, 9, 2, 'rgba(0,0,0,.25)');
    if (searched) { // 調べた後は色あせてドアが開いている
      r(6, 8, 110, 56, 'rgba(96,96,96,.42)');
      g.save(); g.translate(72, 14); g.rotate(-0.65);
      r(-2, -26, 30, 6, c.color); r(-2, -26, 30, 2, 'rgba(255,255,255,.3)'); g.restore();
      g.save(); g.translate(72, 58); g.rotate(0.65);
      r(-2, 20, 30, 6, c.color); r(-2, 24, 30, 2, 'rgba(0,0,0,.3)'); g.restore();
    }
  });
}
function drawCar(c, searched) {
  ctx.save(); ctx.translate(c.x, c.y);
  // 車体の土台（通れない範囲＝判定と同じ108x58）
  const near = nearMe(c.x, c.y, 230);
  rect(-c.w / 2, -c.h / 2, c.w, c.h, 'rgba(0,0,0,.28)');
  ctx.strokeStyle = near ? 'rgba(255,213,79,.9)' : 'rgba(0,0,0,.4)';
  ctx.lineWidth = near ? 3 : 2;
  ctx.strokeRect(-c.w / 2, -c.h / 2, c.w, c.h);
  ctx.rotate(c.rot);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(carSprite(c, searched), -62, -36, 124, 72);
  ctx.restore();
}
function cactusSprite() {
  return pxSprite('cactus', 64, 96, (g, r, px, disc) => {
    r(26, 8, 13, 84, '#3e7a44'); r(28, 8, 4, 84, '#5da864'); r(35, 8, 4, 84, '#2c5c34');
    r(26, 8, 13, 5, '#5da864');
    r(8, 34, 10, 30, '#35703c'); r(8, 34, 4, 30, '#4c8a44'); r(8, 30, 20, 9, '#35703c');
    r(46, 44, 10, 26, '#35703c'); r(49, 44, 4, 26, '#4c8a44'); r(38, 40, 18, 9, '#35703c');
    for (let i = 0; i < 16; i++) px(29 + (i * 5) % 9, 14 + i * 5, '#e8f5d8'); // 棘
    for (let i = 0; i < 6; i++) px(11 + (i * 3) % 5, 38 + i * 5, '#e8f5d8');
    disc(32, 6, 6, '#e53935'); disc(30, 4, 2, '#ffb3ab'); // 花
    r(20, 90, 24, 5, 'rgba(0,0,0,.25)');
  });
}
function deadTreeSprite() {
  return pxSprite('deadtree', 96, 110, (g, r) => {
    r(43, 62, 11, 46, '#6e563e'); r(45, 62, 4, 46, '#8a6f4e'); r(51, 62, 3, 46, '#54402c');
    r(36, 102, 26, 6, '#54402c'); // 根
    const branch = (x0, y0, dx, dy, len, w) => {
      for (let i = 0; i < len; i++) r(x0 + dx * i, y0 + dy * i, w, w, i % 3 ? '#7a6248' : '#8a6f4e');
    };
    branch(46, 66, -2.4, -3.4, 13, 6); branch(50, 62, 2.2, -3.8, 13, 6);
    branch(48, 58, 0.2, -4.2, 13, 6);
    branch(24, 34, -1.8, -2.6, 7, 4); branch(72, 28, 1.8, -2.4, 7, 4); branch(50, 18, -1.4, -2.2, 6, 4);
    for (let i = 0; i < 8; i++) r(44 + (i * 3) % 8, 70 + i * 5, 3, 3, '#54402c'); // 樹皮の模様
  });
}
function drawResource(r, down) {
  if (down) { // 切り株など倒れた資源は通れる（土台なし）
    if (r.kind === 'tree') drawSprite('stump', r.x, r.y + 24, 52, false);
    return;
  }
  // 根元の土台＝判定の円（木は幹だけ、岩は全体）
  const solid = { tree: [18, 16], rock: [2, 26], berry: [10, 14], cactus: [14, 14] }[r.kind];
  if (solid) footEllipse(r.x, r.y + solid[0], solid[1] + 15, (solid[1] + 15) * 0.62, nearMe(r.x, r.y, 190));
  else shadow(r.x, r.y + 20, 24);
  const region = biomeAt(r.x, r.y);
  if (r.kind === 'cactus') { blit(cactusSprite(), r.x, r.y + 26, 64, 96, false); return; }
  if (r.kind === 'tree') {
    if (region === 'south') { blit(deadTreeSprite(), r.x, r.y + 26, 96, 110, false); return; }
    const img = region === 'west' ? tintedSprite('pine', '#1e4a26', 0.35) : spriteCanvas('pine');
    blit(img, r.x, r.y + 28, 112, 132, false);
    if (region === 'north') { // 雪をかぶった松
      rect(r.x - 14, r.y - 104, 28, 8, 'rgba(255,255,255,.92)');
      rect(r.x - 24, r.y - 78, 20, 7, 'rgba(255,255,255,.85)');
      rect(r.x + 6, r.y - 60, 22, 7, 'rgba(255,255,255,.8)');
      rect(r.x - 32, r.y - 40, 24, 7, 'rgba(255,255,255,.75)');
    }
  } else if (r.kind === 'rock') {
    drawSprite('rock', r.x, r.y + 24, 72, false);
    if (region === 'north') rect(r.x - 20, r.y - 46, 40, 8, 'rgba(255,255,255,.88)');
  } else if (r.kind === 'berry') {
    drawSprite('berryBush', r.x, r.y + 22, 66, false);
    if (region === 'north') rect(r.x - 24, r.y - 42, 48, 8, 'rgba(255,255,255,.85)');
  }
}
function stoneWallSprite(W) {
  return pxSprite('stonewall' + Math.round(W), W, 72, (g, r) => {
    r(0, 6, W, 60, '#7d838a');
    const rows = [6, 26, 46];
    rows.forEach((y, ri) => {
      const off = ri % 2 ? -18 : 0;
      for (let x = off; x < W; x += 36) {
        r(Math.max(0, x), y, Math.min(34, W - Math.max(0, x)), 18, ri % 2 ? '#8f959c' : '#9aa0a6');
        r(Math.max(0, x), y, Math.min(34, W - Math.max(0, x)), 4, '#c2c8ce');
        r(Math.max(0, x), y + 15, Math.min(34, W - Math.max(0, x)), 3, '#5c6268');
        r(Math.max(0, x) + 5, y + 6, 10, 3, 'rgba(255,255,255,.3)');
      }
    });
    r(0, 0, W, 8, '#aab0b6'); r(0, 0, W, 3, '#d2d8de'); // 天端
    for (let i = 0; i < W / 22; i++) r(6 + i * 22, 1, 12, 6, '#9aa0a6'); // 凹凸
    r(0, 64, W, 6, '#4e545a');
    for (let i = 0; i < 8; i++) r(hash(i * 7 + W) * (W - 10), 12 + hash(i * 3) * 46, 6, 4, 'rgba(70,90,60,.5)'); // 苔
  });
}
function drawStructure(s) {
  const horiz = s.w >= s.h;
  const near = nearMe(s.x, s.y, 220);
  if (s.kind === 'gate') {
    // 門はプレイヤーが通れる: 緑の破線の道＋左右に開いた扉で示す
    footRect(s.x, s.y, s.w, s.h, near, true);
    ctx.save(); ctx.translate(s.x, s.y); if (!horiz) ctx.rotate(Math.PI / 2);
    const W = (horiz ? s.w : s.h) + 40, H = 76;
    const img = spriteCanvas('woodGate');
    if (img) {
      ctx.imageSmoothingEnabled = false;
      // 左半分と右半分を外へずらして中央を開ける
      ctx.drawImage(img, 0, 0, img.width / 2, img.height, -W / 2 - 16, -H + 26, W / 2, H);
      ctx.drawImage(img, img.width / 2, 0, img.width / 2, img.height, 16, -H + 26, W / 2, H);
    }
    ctx.restore();
  } else if (s.kind === 'stonewall') {
    footRect(s.x, s.y, s.w, s.h, near);
    ctx.save(); ctx.translate(s.x, s.y); if (!horiz) ctx.rotate(Math.PI / 2);
    const W = (horiz ? s.w : s.h) + 34;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(stoneWallSprite(W), -W / 2, -40, W, 72);
    ctx.restore();
  } else if (s.kind === 'wall' || s.kind === 'spike') {
    footRect(s.x, s.y, s.w, s.h, near);
    const name = s.kind === 'wall' ? 'woodWall' : 'spikes';
    ctx.save(); ctx.translate(s.x, s.y); if (!horiz) ctx.rotate(Math.PI / 2);
    const W = (horiz ? s.w : s.h) + 40, H = 76;
    const img = spriteCanvas(name);
    if (img) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, -W / 2, -H + 26, W, H);
    }
    ctx.restore();
  } else if (s.kind === 'turret') {
    footEllipse(s.x, s.y + 14, 30, 17, near);
    const flip = Math.cos(s.aim || 0) < 0;
    drawSprite('turret', s.x, s.y + 24, 72, flip);
  } else if (s.kind === 'campfire') {
    // 焚き火は通れる（暖かい地面の円だけ、土台の縁なし）
    circle(s.x, s.y + 8, 30, 'rgba(255,170,60,.14)');
    const fl = 1 + Math.sin(performance.now() / 140 + s.id) * 0.07;
    shadow(s.x, s.y + 16, 28);
    drawSprite('campfire', s.x, s.y + 20, 66 * fl, false);
    circle(s.x, s.y - 12, 30, 'rgba(255,170,60,.16)'); // 炎の明かり
  }
  if (s.hp < s.maxHp && s.kind !== 'campfire') {
    rect(s.x - 24, s.y - 58, 48, 5, 'rgba(0,0,0,.6)');
    rect(s.x - 24, s.y - 58, 48 * Math.max(0, s.hp / s.maxHp), 5, '#a1887f');
  }
}
// 広場・装飾・拠点コア（事前描画キャッシュ）
function plazaGroundSprite(rad) {
  const D = Math.round(rad * 2);
  return pxSprite('plaza' + D, D, D, (g, r, px, disc) => {
    disc(rad, rad, rad, '#4c4745');
    disc(rad, rad, rad - 22, '#5a5451');
    // 石畳の目地（同心円＋放射線をドットで）
    for (let ring = 90; ring < rad - 10; ring += 64) {
      for (let a = 0; a < Math.PI * 2; a += 4 / ring) {
        px(rad + Math.cos(a) * ring, rad + Math.sin(a) * ring, 'rgba(0,0,0,.35)');
      }
    }
    for (let i = 0; i < 16; i++) {
      const a = i / 16 * Math.PI * 2;
      for (let d = 110; d < rad - 14; d += 7) {
        r(rad + Math.cos(a) * d - 2, rad + Math.sin(a) * d - 2, 4, 4, 'rgba(0,0,0,.28)');
      }
    }
    for (let i = 0; i < 240; i++) { // 石のまだらとひび
      const a = hash(i * 7) * Math.PI * 2, d = Math.sqrt(hash(i * 13)) * (rad - 26);
      const x = rad + Math.cos(a) * d, y = rad + Math.sin(a) * d;
      r(x, y, 7, 5, i % 3 ? 'rgba(255,255,255,.06)' : 'rgba(0,0,0,.16)');
    }
    for (let i = 0; i < 26; i++) { // 緑の汚れ
      const a = hash(i * 17 + 4) * Math.PI * 2, d = Math.sqrt(hash(i * 23)) * (rad - 40);
      r(rad + Math.cos(a) * d, rad + Math.sin(a) * d, 10, 6, 'rgba(90,160,70,.20)');
    }
  });
}
function fountainSprite() {
  return pxSprite('fountain', 220, 220, (g, r, px, disc) => {
    disc(110, 116, 100, 'rgba(0,0,0,.3)');
    disc(110, 110, 98, '#6e6965'); disc(110, 110, 92, '#8a8580');
    for (let i = 0; i < 20; i++) { // 縁石の継ぎ目
      const a = i / 20 * Math.PI * 2;
      r(110 + Math.cos(a) * 90 - 3, 110 + Math.sin(a) * 90 - 3, 6, 6, '#5c5754');
    }
    disc(110, 110, 82, '#2f5a6b'); disc(110, 110, 76, '#3d7a94'); // 水
    for (let i = 0; i < 40; i++) { // 水面のきらめき
      const a = hash(i * 7) * Math.PI * 2, d = 26 + hash(i * 11) * 46;
      r(110 + Math.cos(a) * d, 110 + Math.sin(a) * d, 6, 3, 'rgba(200,240,255,.55)');
    }
    disc(110, 110, 30, '#7a756f'); disc(110, 110, 24, '#8a8580'); // 中央の台
    r(100, 52, 20, 58, '#8a8580'); r(100, 52, 7, 58, '#a8a29a'); r(113, 52, 7, 58, '#6e6965');
    disc(110, 48, 17, '#9a958f'); disc(105, 43, 7, '#c2bcb4');
    r(96, 66, 28, 7, '#7a756f'); r(96, 66, 28, 3, '#a8a29a'); // 受け皿
    for (let i = 0; i < 9; i++) { // 滝のような水しぶき（ドット）
      r(84 + i * 6, 76 + (i % 3) * 7, 3, 12, 'rgba(190,235,255,.8)');
    }
    for (let i = 0; i < 12; i++) r(78 + hash(i * 5) * 64, 92 + hash(i * 9) * 20, 4, 3, 'rgba(230,250,255,.85)');
  });
}
function decorSprite(kind) {
  return pxSprite('decor' + kind, 96, 110, (g, r, px, disc) => {
    if (kind === 'pillar') {
      r(28, 96, 40, 10, '#6e6965'); r(24, 88, 48, 9, '#7a756f'); r(24, 88, 48, 3, '#9a958f');
      r(32, 22, 32, 68, '#8a8580');
      for (let i = 0; i < 4; i++) r(36 + i * 8, 24, 3, 64, 'rgba(0,0,0,.20)'); // 溝
      r(32, 22, 8, 68, 'rgba(255,255,255,.16)'); r(56, 22, 8, 68, 'rgba(0,0,0,.20)');
      r(26, 12, 44, 12, '#9a958f'); r(26, 12, 44, 4, '#c2bcb4'); r(30, 4, 36, 9, '#8a8580');
      for (let i = 0; i < 6; i++) r(34 + hash(i * 7) * 26, 30 + i * 10, 5, 4, 'rgba(90,140,70,.5)'); // 苔
      r(44, 40, 4, 26, 'rgba(30,26,24,.5)'); // ひび
    } else if (kind === 'lamp') {
      r(34, 100, 28, 8, '#3a3a40'); r(40, 92, 16, 9, '#4c4c56');
      r(45, 34, 7, 60, '#33333a'); r(45, 34, 3, 60, '#55555f');
      r(38, 26, 21, 8, '#26262c'); // 傘
      r(40, 8, 17, 20, '#1e2e1a'); // ランプの枠
      disc(48, 18, 8, '#69f05a'); disc(48, 18, 4, '#d8ffb0'); // 緑の炎
      r(46, 6, 5, 5, '#69f05a');
      r(38, 8, 3, 20, '#33333a'); r(56, 8, 3, 20, '#33333a');
    } else if (kind === 'bones') {
      disc(34, 78, 15, '#e8e2d4'); disc(29, 73, 6, '#f7f2e2');
      disc(28, 78, 4, '#26221e'); disc(40, 78, 4, '#26221e');
      r(32, 84, 4, 6, '#8a8272');
      for (let i = 0; i < 4; i++) r(27 + i * 4, 90, 2, 5, '#f2ecd8');
      const bone = (x, y, len, horiz) => {
        if (horiz) { r(x, y, len, 5, '#ddd5c2'); disc(x, y + 2, 5, '#e8e2d4'); disc(x + len, y + 2, 5, '#e8e2d4'); }
        else { r(x, y, 5, len, '#ddd5c2'); disc(x + 2, y, 5, '#e8e2d4'); disc(x + 2, y + len, 5, '#e8e2d4'); }
      };
      bone(52, 88, 34, true); bone(8, 96, 30, true); bone(62, 62, 26, false);
      for (let i = 0; i < 4; i++) r(56, 66 + i * 7, 18, 3, '#cfc8b4'); // 肋骨
    } else if (kind === 'snow') {
      for (let s = 0; s < 4; s++) r(8 + s * 9, 84 - s * 7, 80 - s * 18, 9, s % 2 ? '#eef4fa' : '#ffffff');
      disc(34, 62, 13, '#ffffff'); disc(60, 68, 10, '#eef4fa');
      for (let i = 0; i < 10; i++) px(16 + hash(i * 7) * 64, 66 + hash(i * 3) * 24, '#c8dcec');
    } else if (kind === 'bush') {
      for (const [cx, cy, rad, col] of [[30, 76, 22, '#24512a'], [66, 76, 22, '#2c6034'],
          [48, 58, 26, '#35703c'], [34, 52, 16, '#3e7a44'], [62, 50, 15, '#2c6034']]) disc(cx, cy, rad, col);
      for (let i = 0; i < 36; i++) {
        const x = 16 + hash(i * 7) * 64, y = 40 + hash(i * 13) * 52;
        r(x, y, 4, 3, i % 3 ? '#4c8a44' : '#6ab04c'); // 葉のドット
      }
      r(42, 92, 12, 12, '#5d4037');
    } else if (kind === 'poison') {
      for (let s = 0; s < 4; s++) r(8 + s * 9, 78 - s * 6, 80 - s * 18, 8, s % 2 ? 'rgba(90,200,60,.45)' : 'rgba(70,170,50,.5)');
      for (let i = 0; i < 12; i++) {
        const x = 18 + hash(i * 7) * 60, y = 62 + hash(i * 11) * 22;
        disc(x, y, 3 + (i % 3), 'rgba(170,255,130,.65)'); // 泡
      }
      disc(48, 70, 7, 'rgba(200,255,160,.5)');
    }
  });
}
function drawDecor(d, now) {
  // 石柱・街灯・サボテンは根元だけ通れない。骨・毒だまり・雪・茂みは通れる（土台なし）
  const solid = { pillar: [14, 20], lamp: [16, 12], cactusDecor: [14, 12] }[d.kind];
  if (solid) footEllipse(d.x, d.y + solid[0], solid[1] + 15, (solid[1] + 15) * 0.62, nearMe(d.x, d.y, 190));
  if (d.kind === 'cactusDecor') { blit(cactusSprite(), d.x, d.y + 22, 52, 78, false); return; }
  const img = decorSprite(d.kind);
  if (!img) return;
  const H = d.kind === 'pillar' ? 104 : d.kind === 'lamp' ? 104 : 72;
  blit(img, d.x, d.y + 22, H * 96 / 110, H, false);
  if (d.kind === 'lamp') { // 緑の炎のゆらめき
    const fl = Math.sin(now / 160 + (d.seed || 0)) * 2;
    circle(d.x, d.y - 74 + fl, 16, 'rgba(105,240,90,.22)');
    circle(d.x, d.y - 74 + fl, 6, 'rgba(160,255,140,.75)');
  }
}
function baseSprite() {
  return pxSprite('basecore', 140, 150, (g, r, px, disc) => {
    r(18, 122, 104, 16, '#4a3a56'); r(18, 122, 104, 5, '#6e5a7c'); // 台座
    r(28, 104, 84, 20, '#5d4a68'); r(28, 104, 84, 5, '#7d6690');
    for (let i = 0; i < 6; i++) r(34 + i * 14, 110, 8, 8, '#3e3049'); // ルーン石
    for (const sx of [24, 104]) { // 柱
      r(sx, 66, 12, 44, '#6e5a7c'); r(sx, 66, 12, 5, '#8e76a4');
      disc(sx + 6, 60, 8, '#ba68c8'); disc(sx + 4, 58, 3, '#f3e5f5');
    }
    // クリスタル（面の陰影つき）
    const rows = [[66, 6, 8], [60, 18, 20], [52, 34, 36], [46, 52, 48], [52, 70, 36], [60, 86, 20], [66, 98, 8]];
    for (const [x, y, w] of rows) {
      r(x, y, w, 18, '#9c4fae');
      r(x, y, Math.round(w * 0.42), 18, '#c07ccf');
      r(x + Math.round(w * 0.42), y, 4, 18, '#e8c8f2');
    }
    r(62, 30, 8, 34, 'rgba(255,255,255,.65)'); // 光の筋
    for (let i = 0; i < 10; i++) px(40 + hash(i * 7) * 60, 20 + hash(i * 11) * 80, '#e8c8f2'); // きらめき
  });
}
function drawBaseCore(base, now) {
  footEllipse(base.x, base.y, 61, 61, nearMe(base.x, base.y, 260));
  shadow(base.x, base.y + 20, 56);
  blit(baseSprite(), base.x, base.y + 26, 140, 150, false);
  const pulse = 0.16 + Math.sin(now / 300) * 0.10;
  circle(base.x, base.y - 58, 44, `rgba(186,104,200,${pulse})`);
  queueText('拠点コア', base.x, base.y + 48, { size: 16, color: '#e1bee7', bg: 'rgba(0,0,0,.55)' });
}
function drawDrop(d, now) {
  const bobY = Math.sin(now / 300 + d.id) * 3;
  circle(d.x, d.y + 10, 14, 'rgba(0,0,0,.3)');
  circle(d.x, d.y + 2 + bobY, 17, 'rgba(255,224,130,.28)');
  if (!drawItemIcon(d.kind, d.x, d.y + bobY, 36)) {
    queueText('❓', d.x, d.y + 6 + bobY, { size: 22 });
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
  const dt = Math.min(0.1, Math.max(0.001, (now - (lastFrameAt || now)) / 1000));
  lastFrameAt = now;
  const cssW = Number(canvas.dataset.cssW) || wrap.clientWidth;
  const cssH = Number(canvas.dataset.cssH) || wrap.clientHeight;
  const dpr = Number(canvas.dataset.dpr) || 1;
  const zoom = Math.max(0.6, Math.min(1.25, cssH / 760));
  // 自プレイヤーは予測位置。カメラは青鬼風に直線追従（整数ピクセルに丸めてカクカク、揺れない）
  const myPos = updatePrediction(p, dt);
  updateContextButton(p); // 予測位置で毎フレーム判定し、車・商人の近くで遅れず出す
  const camTargetX = myPos.x - cssW / zoom / 2, camTargetY = myPos.y - cssH / zoom / 2;
  camSmooth = { x: Math.round(camTargetX), y: Math.round(camTargetY) };
  const camX = camSmooth.x, camY = camSmooth.y;
  textQueue.length = 0;
  viewInfo = { camX, camY, zoom, cssW, cssH };

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false; // ドット絵のピクセル感を保つ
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
    ctx.fillStyle = groundPattern(t.key);
    ctx.fillRect(t.ox, t.oy, t.w, t.h); // townGround
  }

  // マップ境界
  ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 10;
  ctx.strokeRect(0, 0, world.w, world.h);
  // 道路
  for (const r of world.roads || []) {
    if (r.x + r.w < viewL || r.x > viewR || r.y + r.h < viewT || r.y > viewB) continue;
    ctx.fillStyle = roadPattern(biomeAt(r.x + r.w / 2, r.y + r.h / 2));
    ctx.fillRect(r.x, r.y, r.w, r.h);
  }
  ctx.fillStyle = 'rgba(230,195,74,.5)';
  for (const r of world.roads || []) {
    if (r.x + r.w < viewL || r.x > viewR || r.y + r.h < viewT || r.y > viewB) continue;
    if (r.w > r.h) for (let x = Math.max(r.x + 40, Math.floor(viewL / 200) * 200); x < Math.min(r.x + r.w, viewR); x += 200) ctx.fillRect(x, r.y + r.h / 2 - 3, 62, 6);
    else for (let y = Math.max(r.y + 40, Math.floor(viewT / 200) * 200); y < Math.min(r.y + r.h, viewB); y += 200) ctx.fillRect(r.x + r.w / 2 - 3, y, 6, 62);
  }
  // 街の境界壁（接続道路のところだけ開いている石壁。判定と同じ36px厚）
  for (const bw of borderWallsClient()) {
    if (bw.x + bw.w < viewL || bw.x > viewR || bw.y + bw.h < viewT || bw.y > viewB) continue;
    const horiz = bw.w >= bw.h;
    rect(bw.x - 3, bw.y - 3, bw.w + 6, bw.h + 6, 'rgba(0,0,0,.45)'); // 影・縁
    rect(bw.x, bw.y, bw.w, bw.h, '#5d5348');
    if (horiz) rect(bw.x, bw.y, bw.w, 9, '#8a7a68');                 // 上面の明るい帯
    else rect(bw.x, bw.y, 9, bw.h, '#8a7a68');
    // 石の継ぎ目（画面内だけ）
    ctx.fillStyle = 'rgba(0,0,0,.35)';
    if (horiz) {
      for (let x = Math.max(bw.x + 40, Math.floor(viewL / 78) * 78); x < Math.min(bw.x + bw.w, viewR); x += 78) {
        ctx.fillRect(x, bw.y + 4, 4, bw.h - 8);
      }
      ctx.fillRect(Math.max(bw.x, viewL), bw.y + bw.h / 2 - 2,
        Math.min(bw.x + bw.w, viewR) - Math.max(bw.x, viewL), 4);
    } else {
      for (let y = Math.max(bw.y + 40, Math.floor(viewT / 78) * 78); y < Math.min(bw.y + bw.h, viewB); y += 78) {
        ctx.fillRect(bw.x + 4, y, bw.w - 8, 4);
      }
      ctx.fillRect(bw.x + bw.w / 2 - 2, Math.max(bw.y, viewT), 4,
        Math.min(bw.y + bw.h, viewB) - Math.max(bw.y, viewT));
    }
    // 両端の柱（開口部の端が入口だと分かるように、壁の内側だけに描く）
    const post = (px, py) => {
      rect(px - 17, py - 17, 34, 34, '#4a4038');
      rect(px - 13, py - 13, 26, 26, '#7d6f5e');
      rect(px - 13, py - 13, 26, 7, '#a08b74');
    };
    if (horiz) { post(bw.x + 18, bw.y + bw.h / 2); post(bw.x + bw.w - 18, bw.y + bw.h / 2); }
    else { post(bw.x + bw.w / 2, bw.y + 18); post(bw.x + bw.w / 2, bw.y + bw.h - 18); }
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
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(plazaGroundSprite(plaza.r), plaza.x - plaza.r, plaza.y - plaza.r, plaza.r * 2, plaza.r * 2);
  } // plaza地面
  // 装飾（広場・各地域。画面内だけ描く）
  for (const d of world.decor) {
    if (!inView(d.x, d.y)) continue;
    drawDecor(d, now);
  }
  // 噴水
  if (plazaInView) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(fountainSprite(), plaza.x - 110, plaza.y - 110, 220, 220);
    if (nearMe(plaza.x, plaza.y, 340)) { // 噴水の縁＝通れない範囲
      ctx.strokeStyle = 'rgba(255,213,79,.8)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(plaza.x, plaza.y, 95, 0, Math.PI * 2); ctx.stroke();
    }
    for (let i = 0; i < 3; i++) { // 水しぶきのきらめき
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
  if (inView(base.x, base.y, 220)) drawBaseCore(base, now);
  if (inView(world.merchant.x, world.merchant.y, 200)) drawMerchant(world.merchant.x, world.merchant.y, now);

  // ドロップ（鞄と同じドット絵アイコン）
  for (const d of state.drops) {
    if (!inView(d.x, d.y)) continue;
    drawDrop(d, now);
  }

  // 建築プレビュー
  if (buildKind && !p.dead) {
    const aim = currentAim(p);
    const bx = myPos.x + Math.cos(aim) * 78, by = myPos.y + Math.sin(aim) * 78;
    const horiz = !buildVertical;
    const bw = buildKind === 'campfire' || buildKind === 'turret' ? 52 : (horiz ? 96 : 34);
    const bh = buildKind === 'campfire' || buildKind === 'turret' ? 52 : (horiz ? 34 : 96);
    const def = BUILD_DEFS.find((d) => d.kind === buildKind);
    const canAfford = def && Object.entries(def.cost).every(([k, v]) => p.inv[k] >= v);
    const blocked = !canAfford ||
      Math.hypot(bx - world.base.x, by - world.base.y) < 150 ||
      Math.hypot(bx - world.plaza.x, by - world.plaza.y) < 150 ||
      Math.hypot(bx - world.merchant.x, by - world.merchant.y) < 170 ||
      (state.structures || []).some((st) =>
        st.w / 2 + bw / 2 - Math.abs(st.x - bx) > 12 &&
        st.h / 2 + bh / 2 - Math.abs(st.y - by) > 12);
    ctx.fillStyle = blocked ? 'rgba(229,57,53,.35)' : 'rgba(102,187,106,.35)';
    ctx.fillRect(bx - bw / 2, by - bh / 2, bw, bh);
    ctx.strokeStyle = blocked ? '#e53935' : '#66bb6a'; ctx.lineWidth = 2;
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
      ctx.beginPath(); ctx.moveTo(fx.x, fx.y - 18); ctx.lineTo(fx.x2, fx.y2 - 18); ctx.stroke();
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
  const phaseElapsed = state.phaseLen - state.timeLeft;
  if (state.phase === 'night') dark = 0.35 + 0.27 * Math.min(1, phaseElapsed / 20);
  else if (state.timeLeft < 8) dark = 0.35 * (1 - state.timeLeft / 8);
  else if (phaseElapsed < 8) dark = 0.62 * (1 - phaseElapsed / 8);
  if (dark > 0.01) {
    ctx.fillStyle = `rgba(8,10,34,${dark})`;
    ctx.fillRect(0, 0, cssW, cssH);
    // 光源
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const lights = [{ x: myPos.x, y: myPos.y, r: 240, c: 'rgba(255,220,150,.20)' },
      { x: base.x, y: base.y, r: 300, c: 'rgba(186,104,200,.18)' },
      { x: world.merchant.x, y: world.merchant.y, r: 200, c: 'rgba(255,220,150,.16)' }];
    for (const pl of state.players) if (pl.id !== myId && !pl.dead) {
      lights.push({ x: pl.x, y: pl.y, r: 190, c: 'rgba(255,220,150,.15)' });
    }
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
    g.fillStyle = 'rgba(40,32,24,.95)'; // 境界壁（接続道路の開口部だけ空く）
    for (const bw of borderWallsClient()) {
      g.fillRect(bw.x * sx, bw.y * sy, Math.max(2, bw.w * sx), Math.max(2, bw.h * sy));
    }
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
initSimpleUI();
applyRotate();
resize();
requestAnimationFrame(draw);

// テスト用フック（サーバー側でTEST_HOOKS=1のときだけ有効）
if (new URLSearchParams(location.search).get('test') === '1') {
  window.__csTest = (action, opts = {}) => send({ t: 'test', action, ...opts });
  window.__csWorld = () => world;
  window.__csState = () => state;
  window.__csDebug = {
    recordSnapshot, bufferPos, renderView, updatePrediction, collideClient, moveClient, aimInfo, lineBlockedClient,
    setWorldState: (w, s, id) => { world = w; state = s; myId = id;
      snapBuffer = []; renderStates = new Map(); pred = null; camSmooth = null; },
    setDpad: (dir) => { dpadSetDir(dir); },
    queueText, flushText, drawCar, draw, pxIconUrl, armorIconUrl, dpadDirFromOffset, currentMove,
    drawZombie, drawSkeleton, drawBoss, drawMerchant, drawBuilding, drawResource, drawStructure,
    drawDecor, drawBaseCore, drawDrop, bossSprite, merchantSprite, buildingSprite, carSprite,
    getTextQueue: () => textQueue,
    textCanvas,
    setViewInfo: (v) => { viewInfo = v; },
    getPred: () => pred,
    dpadStartAt, dpadMoveAt, dpadEnd, contextAction, updateContextButton, footRect, footEllipse, nearMe,
    getDpad: () => ({ ...dpad }),
    setKeyDir: (dir) => { keyDirStack = dir ? [dir] : [];
      for (const k of Object.keys(KEY_DIR)) keys[k] = KEY_DIR[k] === dir; },
    pushKeyDir: (dir) => { keyDirStack = keyDirStack.filter((d) => d !== dir);
      keyDirStack.push(dir);
      for (const k of Object.keys(KEY_DIR)) if (KEY_DIR[k] === dir) keys[k] = true; },
    releaseKeyDir: (dir) => { keyDirStack = keyDirStack.filter((d) => d !== dir);
      for (const k of Object.keys(KEY_DIR)) if (KEY_DIR[k] === dir) keys[k] = false; },
    isAttackHeld: () => attackHeld,
    getLastSent: () => lastSentMsg, useSlot,
    setPred: (v) => { pred = v; }, setMouse: (v) => { mouse = { ...mouse, ...v }; },
  };
}
