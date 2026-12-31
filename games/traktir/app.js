// ===== Утилиты =====
var $ = function(id) { return document.getElementById(id); };
function fmt(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function now() { return performance.now(); }

// ===== Telegram Mini App: развернуть окно, задать цвета =====
const TG = window.Telegram && window.Telegram.WebApp;
if (TG && TG.initData !== undefined) {
  document.body.classList.add('tg');
  try {
    TG.ready(); TG.expand();
    if (TG.setHeaderColor) TG.setHeaderColor('#1a0f08');
    if (TG.setBackgroundColor) TG.setBackgroundColor('#1a0f08');
    if (TG.disableVerticalSwipes) TG.disableVerticalSwipes();
  } catch (e) {}
}

// ===== Telegram ID и ключ устройства =====
const STORED_INIT = (function(){try{return sessionStorage.getItem('gg_tg_init')||''}catch(e){return ''}})();
const STORED_START = (function(){try{return sessionStorage.getItem('gg_start')||''}catch(e){return ''}})();
const TG_INIT = (TG && TG.initData) ? TG.initData : STORED_INIT;
const TG_USER = (TG && TG.initDataUnsafe && TG.initDataUnsafe.user) ? TG.initDataUnsafe.user : (function(){try{var d=TG_INIT;if(!d)return null;var p=new URLSearchParams(d);return JSON.parse(p.get('user')||'null');}catch(e){return null}})();

const AD_CFG = window.GATIKA_PLAY || {};
const BOT_USER = String(AD_CFG.botUsername || '').trim();

// Приложение Гатика открывает страницу и передаёт ключ устройства в ?uid=<64 hex>
const APP_UID = (() => {
  try {
    const u = (new URLSearchParams(location.search).get('uid') || '').toLowerCase();
    return /^[0-9a-f]{64}$/.test(u) ? u : '';
  } catch (e) { return ''; }
})();

// Telegram открывает игру по ссылке t.me/<бот>?startapp=<ключ устройства>
const TG_START = (() => {
  try {
    let raw = (TG && TG.initDataUnsafe && TG.initDataUnsafe.start_param) || '';
    if (!raw) { try { raw = STORED_START || ''; } catch (e) {} }
    if (!raw && location.hash.length > 1) {
      raw = new URLSearchParams(location.hash.slice(1)).get('tgWebAppStartParam') || '';
    }
    const u = String(raw).toLowerCase();
    return /^[0-9a-f]{64}$/.test(u) ? u : '';
  } catch (e) { return ''; }
})();

const UID_KEY = 'gatika-traktir-device-uid';
let DEVICE_UID = TG_START || APP_UID || '';
try {
  if (TG_START) localStorage.setItem(UID_KEY, TG_START);
  else {
    const saved = (localStorage.getItem(UID_KEY) || '').toLowerCase();
    if (!DEVICE_UID && /^[0-9a-f]{64}$/.test(saved)) DEVICE_UID = saved;
  }
} catch (e) {}

// Один счёт на два входа: ключ устройства или Telegram ID
const ACCOUNT_UID = (TG_INIT && TG_USER) ? (DEVICE_UID || ('tg:' + TG_USER.id)) : (APP_UID || '');
// Ключ игрового профиля (токены, улучшения). В Telegram — по ID пользователя.
const PROFILE_UID = TG_USER ? ('tg:' + TG_USER.id) : (APP_UID || '');

// ===== Реклама Adsgram =====
let adController = null;
let adLastErr = '';
let adLastAt = 0;
let adBusy = false; // ролик уже показывается: второй клик не должен плодить интенты
const AD_COOLDOWN_MS = 4000;
const ADS_AVAILABLE = !!(TG_INIT && TG_USER);

function initAds() {
  const id = String(AD_CFG.adsgramBlockId || '').trim();
  if (!id || !ADS_AVAILABLE) return;
  const s = document.createElement('script');
  s.src = 'https://sad.adsgram.ai/js/sad.min.js';
  s.onload = () => {
    try {
      adController = window.Adsgram.init({
        blockId: id,
        debug: !!AD_CFG.adsgramDebug,
      });
      adController.addEventListener('onBannerNotFound', () => { adLastErr = 'нет ролика сейчас — попробуй позже'; });
      adController.addEventListener('onNonStopShow', () => { adLastErr = 'подожди пару секунд перед следующим роликом'; });
      adController.addEventListener('onTooLongSession', () => { adLastErr = 'сессия длинная — перезапусти игру'; });
      adController.addEventListener('onError', () => { adLastErr = 'ролик не загрузился'; });
    } catch (e) { adController = null; }
  };
  document.head.appendChild(s);
}

/**
 * Ролик за награду. Две ступени, и обе решает сервер:
 *  1. /v1/bonus/ad-intent до показа — одноразовый токен, без него кредит не берут.
 *  2. /v1/bonus/ad-credit только после досмотра (res.done) — сервер сжигает
 *     интент и проверяет дневной лимит вида по московским суткам.
 * Клиент сам факт досмотра не доказывает: Adsgram не отдаёт подписи в
 * результате show(). Поэтому награду начисляет только ответ кредита.
 * kind — 'extend' | 'freeze' | 'tip2' | 'extra' | 'game' (обмен на минуты).
 */
async function showAd(kind) {
  const id = String(AD_CFG.adsgramBlockId || '').trim();
  if (!ADS_AVAILABLE) throw new Error('ролики показывают только в Telegram');
  if (!id) throw new Error('реклама ещё не подключена');
  if (!adController) throw new Error('реклама ещё загружается, повтори');
  if (adBusy) throw new Error('ролик уже идёт');
  const wait = AD_COOLDOWN_MS - (Date.now() - adLastAt);
  if (wait > 0) throw new Error('подожди ' + Math.ceil(wait / 1000) + ' с перед следующим роликом');
  const intent = await apiPost('/v1/bonus/ad-intent', { kind, ...adAuth() });
  if (!intent || intent.error || !intent.intent) {
    throw new Error(adIntentError(intent) || 'сервер не выдал интент, попробуй ещё раз');
  }
  adBusy = true;
  adLastErr = '';
  let res;
  try {
    res = await adController.show();
  } catch (e) {
    throw new Error(adLastErr || (e && e.description) || 'ролик не показан');
  } finally {
    adBusy = false;
  }
  adLastAt = Date.now();
  if (!res || !(res.done || res.status === 'success')) throw new Error(adLastErr || 'ролик не досмотрен');
  const credit = await apiPost('/v1/bonus/ad-credit', { intent: intent.intent, ...adAuth() });
  if (!credit || !credit.granted) {
    throw new Error(creditError(credit) || 'награда не зачтена');
  }
  return credit;
}

/** Тело запроса к серверу: подписанный initData, если есть, иначе ключ устройства. */
function adAuth() {
  const body = TG_INIT ? { initData: TG_INIT } : { uid: ACCOUNT_UID };
  if (TG_INIT && DEVICE_UID) body.uid = DEVICE_UID;
  return body;
}

function adIntentError(intent) {
  if (!intent) return '';
  if (intent.error === 'bad-auth') return 'сессия Telegram устарела';
  if (intent.error === 'bad_kind') return 'неизвестный вид ролика';
  if (intent.error === 'not_configured') return 'сервер ещё не настроен';
  return '';
}

function creditError(credit) {
  if (!credit) return '';
  if (credit.reason === 'ad-kind-limit') return 'лимит этого бонуса на сегодня исчерпан';
  if (credit.reason === 'already') return 'этот ролик уже зачтён';
  if (credit.reason === 'bad-kind') return 'неизвестный вид ролика';
  if (credit.error === 'intent-expired') return 'интент истёк, попробуй ещё раз';
  if (credit.error === 'bad-auth') return 'сессия Telegram устарела';
  if (credit.error === 'bad_intent') return 'интент не принят, попробуй ещё раз';
  return credit.reason || credit.error || '';
}

initAds();

// ===== API =====
const API_HOSTS = ['https://api.gatika.ru:8443', 'https://gatika-access.goldklonleks.workers.dev'];

async function apiGet(path) {
  let lastErr = null;
  for (const host of API_HOSTS) {
    try {
      const r = await fetch(host + path);
      if (!r.ok) { lastErr = new Error('http ' + r.status); continue; }
      return await r.json();
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('network');
}

async function apiPost(path, body) {
  let lastErr = null;
  for (const host of API_HOSTS) {
    try {
      const r = await fetch(host + path, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      if (r.status >= 500 && r.status !== 503) { lastErr = new Error('http ' + r.status); continue; }
      return await r.json();
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('network');
}

// Конфиг игры с сервера
let EXCHANGE_COST = 500;
let GAME_MIN = 5;
let GAME_PER_DAY = 0;

async function loadConfig() {
  try {
    const c = await apiGet('/v1/config');
    if (c && typeof c === 'object') {
      if (c.exchangeCost > 0) EXCHANGE_COST = c.exchangeCost | 0;
      if (c.exchangeMin > 0) GAME_MIN = c.exchangeMin | 0;
      if (typeof c.gamePerDay === 'number') GAME_PER_DAY = c.gamePerDay | 0;
    }
  } catch (e) {}
}

// Состояние минут и лимитов роликов с сервера
async function refreshFromServer() {
  if (!ACCOUNT_UID) return;
  try {
    const st = await apiGet('/v1/bonus/state?uid=' + encodeURIComponent(ACCOUNT_UID));
    if (typeof st.remainingMin === 'number') S.serverMin = st.remainingMin;
    if (typeof st.gameLeftToday === 'number') {
      S.gameLeft = st.gameLeftToday;
      if (GAME_PER_DAY > 0) S.minsToday = (GAME_PER_DAY - st.gameLeftToday) * GAME_MIN;
    } else { S.gameLeft = null; }
    // Дневные лимиты видов роликов — только с сервера: localStorage сбрасывается.
    if (st.adKinds && typeof st.adKinds === 'object') {
      for (var k in LIM) if (typeof st.adKinds[k] === 'number') serverAdLeft[k] = st.adKinds[k];
      if (typeof st.adKinds.game === 'number') S.gameLeft = st.adKinds.game;
    }
    syncLocalAdCounters();
  } catch (e) {}
}

// ===== Состояние игры =====
const SAVE_KEY = 'gatika-traktir-v2';
const KEY = 'gatika-traktir-v1'; // старый ключ для миграции

function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

function defaultState() {
  return {
    v: 2, day: today(), tokens: 200, totalServed: 0, best: 0,
    up: { speed: 1, menu: 1, price: 1, waiter: 1, tables: [1, 0, 0, 0] },
    shiftsUsed: 0, ad: { extend: 0, freeze: 0, tip2: 0, extra: 0 },
    tasks: { served: 0, earn: 0, shifts: 0, claimed: {} },
    tipNext: false, tut: false,
    // Серверные поля
    rev: 0, gameLeft: null, serverMin: null, minsToday: 0,
    lastSeen: 0,
  };
}

function loadState() {
  // Проверяем флаг очистки кеша
  var params = new URLSearchParams(window.location.search);
  if (params.get('clear') === '1') {
    localStorage.removeItem(SAVE_KEY);
    localStorage.removeItem(KEY);
    // Удаляем параметр из URL и перезагружаем
    window.location.href = window.location.pathname;
    return defaultState();
  }

  // Пытаемся загрузить новый формат
  var s = null;
  try { s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch (e) {}
  if (!s) {
    // Миграция со старого формата
    try { s = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
    if (s) {
      s.v = 2;
      s.tokens = s.tokens || 0;
      s.rev = 0;
      s.gameLeft = null;
      s.serverMin = null;
      s.minsToday = 0;
      s.lastSeen = 0;
      // Миграция столов
      if (s.up && !s.up.tables) {
        var oldT = s.up.table || 1, oldS = s.up.seats || 1;
        s.up.tables = [Math.max(1, Math.min(5, oldT + 2)), (oldS >= 2 ? 3 : 0), 0, 0];
        delete s.up.table;
        delete s.up.seats;
      }
    }
  }
  if (!s) return defaultState();
  var d = defaultState();
  s = Object.assign(d, s);
  s.up = Object.assign({ speed: 1, menu: 1, price: 1, waiter: 1, tables: [1, 0, 0, 0] }, s.up || {});
  if (!s.up.tables || !s.up.tables.length) {
    s.up.tables = [1, 0, 0, 0];
  }
  s.ad = Object.assign({ extend: 0, freeze: 0, tip2: 0, extra: 0 }, s.ad || {});
  s.tasks = Object.assign({ served: 0, earn: 0, shifts: 0, claimed: {} }, s.tasks || {});
  if (s.day !== today()) {
    s.day = today();
    s.shiftsUsed = 0;
    s.ad = { extend: 0, freeze: 0, tip2: 0, extra: 0 };
    s.tasks = { served: 0, earn: 0, shifts: 0, claimed: {} };
    s.tipNext = false;
    s.minsToday = 0;
  }
  return s;
}

var S = loadState();

function save() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) {}
  schedulePush();
}

function persistLocal() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) {}
}

function resetDay() {
  S.day = today();
  S.shiftsUsed = 0;
  S.ad = { extend: 0, freeze: 0, tip2: 0, extra: 0 };
  S.tasks = { served: 0, earn: 0, shifts: 0, claimed: {} };
  S.tipNext = false;
  S.minsToday = 0;
  save();
}

// ===== Синхронизация профиля =====
let pushAt = 0, pushTimer = 0, synced = false, lastPushedSig = '', pulling = false;

function profileSnapshot() {
  const p = {};
  for (const k of Object.keys(S)) {
    if (k === 'gameLeft' || k === 'serverMin' || k === 'minsToday' || k === 'rev') continue;
    p[k] = S[k];
  }
  return p;
}

function progressSig() {
  const p = profileSnapshot();
  return JSON.stringify({
    tokens: p.tokens, totalServed: p.totalServed, best: p.best,
    up: p.up, shiftsUsed: p.shiftsUsed, ad: p.ad, tasks: p.tasks,
  });
}

function schedulePush() {
  if (!PROFILE_UID || !synced) return;
  const now = Date.now();
  if (now - pushAt >= 1200) { pushAt = now; pushProfile(); }
  else if (!pushTimer) {
    pushTimer = setTimeout(() => { pushTimer = 0; pushAt = Date.now(); pushProfile(); }, 1200 - (now - pushAt));
  }
}

async function pushProfile() {
  if (!PROFILE_UID || !synced) return;
  const sig = progressSig();
  if (sig === lastPushedSig) return;
  const rev = Date.now();
  try {
    const body = { profile: profileSnapshot(), lastSeen: rev, game: 'traktir' };
    if (TG_INIT) body.initData = TG_INIT; else body.uid = PROFILE_UID;
    if (TG_INIT && DEVICE_UID) body.uid = DEVICE_UID;
    const r = await apiPost('/v1/bonus/profile', body);
    if (r && r.accepted === false && r.profile && typeof r.profile === 'object') {
      mergeProfile(r.profile);
      S.rev = Number(r.lastSeen) || 0;
      lastPushedSig = progressSig();
      persistLocal();
    } else if (r && r.ok) {
      S.rev = Number(r.lastSeen) || rev;
      lastPushedSig = sig;
      persistLocal();
    }
  } catch (e) {}
}

async function pullProfile(initial) {
  if (!PROFILE_UID) { synced = true; return; }
  if (pulling) return;
  pulling = true;
  let ok = false;
  const tries = initial ? 3 : 1;
  for (let attempt = 0; attempt < tries && !ok; attempt++) {
    try {
      let q = 'game=traktir&';
      if (TG_INIT) q += 'initData=' + encodeURIComponent(TG_INIT);
      else q += 'uid=' + encodeURIComponent(PROFILE_UID);
      if (TG_INIT && DEVICE_UID) q += '&uid=' + encodeURIComponent(DEVICE_UID);
      const r = await apiGet('/v1/bonus/profile?' + q);
      ok = true;
      const hasSrv = r && r.profile && typeof r.profile === 'object';
      if (hasSrv) {
        const localRev = Number(S.rev) || 0, serverRev = Number(r.lastSeen) || 0;
        if (initial && localRev === 0) {
          if ((r.profile.tokens || 0) > (S.tokens || 0)) {
            mergeProfile(r.profile);
            adopted = true;
          }
        } else if (serverRev > localRev) {
          mergeProfile(r.profile);
          adopted = true;
        }
        if (adopted) {
          S.rev = Math.max(serverRev, Number(S.rev) || 0);
          lastPushedSig = progressSig();
          persistLocal();
        }
      } else if (initial) {
        lastPushedSig = '';
      }
    } catch (e) {
      if (initial && attempt < 2) await new Promise((z) => setTimeout(z, 1500));
    }
  }
  pulling = false;
  if (ok) {
    synced = true;
    if (initial && lastPushedSig === '') pushProfile();
  } else if (initial) {
    setTimeout(() => { if (!synced) pullProfile(true); }, 6000);
  }
}

function mergeProfile(d) {
  try {
    for (const k of Object.keys(S)) {
      if (!(k in d) || d[k] === null) continue;
      if (k === 'up' || k === 'rev' || k === 'lastSeen') continue;
      if (typeof d[k] === typeof S[k]) S[k] = d[k];
    }
    if (d.up && typeof d.up === 'object') {
      for (const k of Object.keys(S.up)) {
        if (k === 'tables' && Array.isArray(d.up.tables)) {
          S.up.tables = d.up.tables.slice(0, 4);
        } else if (typeof d.up[k] === 'number') {
          S.up[k] = d.up[k];
        }
      }
    }
  } catch (e) {}
}

// ===== Данные игры =====
var DISHES = {
  uha: { name: 'Уха', icon: '🍲', cook: 5, price: 8, need: 1 },
  pirog: { name: 'Пирог', icon: '🥟', cook: 7, price: 13, need: 2 },
  zhar: { name: 'Жаркое', icon: '🍖', cook: 10, price: 20, need: 3 },
  blin: { name: 'Блины', icon: '🥞', cook: 4, price: 11, need: 4 }
};

var UPG = {
  speed: { name: 'Кухня', icon: '🔥', desc: 'Готовка быстрее: −7% времени за уровень', base: 70, grow: 1.75, max: 10 },
  menu: { name: 'Меню', icon: '📜', desc: 'Новые блюда: Пирог → Жаркое → Блины', base: 150, grow: 2.2, max: 4 },
  price: { name: 'Чаевые', icon: '💰', desc: '+8% к оплате за уровень', base: 120, grow: 1.8, max: 10 },
  waiter: { name: 'Официант', icon: '🤵', desc: 'Скорость официанта: +8% за уровень', base: 90, grow: 1.8, max: 10 }
};

var SHIFTS_PER_DAY = 5, SHIFT_LEN = 120;
// Потолки видов роликов — зеркало AD_KINDS на сервере (access/bonus.mjs).
// Дневной остаток берётся из /v1/bonus/state (serverAdLeft); до ответа сервера
// localStorage — запасной вариант, но не источник правды.
var LIM = { extend: 2, freeze: 2, tip2: 2, extra: 2 };
var serverAdLeft = null; // null — сервер ещё не ответил, считаем по S.ad

/** Сколько ещё можно сегодня: серверный остаток, иначе потолок минус localStorage. */
function adLeft(kind) {
  if (serverAdLeft && typeof serverAdLeft[kind] === 'number') return serverAdLeft[kind];
  return Math.max(0, LIM[kind] - (S.ad[kind] || 0));
}

/**
 * После кредита сервера S.ad нужно дотянуть до дневного остатка, иначе экран
 * покажет «осталось 2», а сервер уже отклонит третий показ. Без ответа
 * сервера (serverAdLeft === null) счётчики трогать нельзя.
 */
function syncLocalAdCounters() {
  if (!serverAdLeft) return;
  for (var k in LIM) {
    if (typeof serverAdLeft[k] === 'number') S.ad[k] = Math.max(0, LIM[k] - serverAdLeft[k]);
  }
}

function dishList() { var o = []; for (var k in DISHES) if (DISHES[k].need <= S.up.menu) o.push(k); return o; }
function speedFactor() { return Math.pow(1.075, S.up.speed - 1); }
function cookTime(k) { return DISHES[k].cook / speedFactor(); }
function seatsTotal() { var n = 0; for (var i = 0; i < 16; i++) if (seatActive(i)) n++; return n; }
function priceMult() { return 1 + 0.08 * (S.up.price - 1); }
function upgCost(k) { var u = UPG[k]; return Math.round(u.base * Math.pow(u.grow, S.up[k] - 1)); }
function levelNow() { return 1 + Math.floor(S.totalServed / 25); }
function shiftsTotal() { return SHIFTS_PER_DAY + S.ad.extra; }

// ===== Мир =====
var W = 400, H = 560;
var DOOR = { x: 200, y: 545 };
var BASE = { x: 200, y: 238 };
var TABLES = [{ x: 100, y: 300 }, { x: 300, y: 300 }, { x: 100, y: 460 }, { x: 300, y: 460 }];
var SEAT_OFF = [{ dx: -50, dy: 0 }, { dx: 50, dy: 0 }, { dx: -20, dy: -24 }, { dx: 20, dy: -24 }];
var SEATS = (function() {
  var a = [];
  for (var t = 0; t < 4; t++) for (var k = 0; k < 4; k++)
    a.push({ x: TABLES[t].x + SEAT_OFF[k].dx, y: TABLES[t].y + SEAT_OFF[k].dy });
  return a;
})();

function seatActive(i) {
  var t = Math.floor(i / 4), k = i % 4;
  return ((S.up.tables && S.up.tables[t]) || 0) >= 2 + k;
}

var BURN = { x: [88, 168], y: 138, r: 22 };
var PASSBAR = { y1: 172, y2: 206, cy: 189 };
var WAITER_SPEED = 120;
var GUEST_SPEED = 130;
function waiterSpeed() { return WAITER_SPEED * (1 + 0.08 * (S.up.waiter - 1)); }

var cv = null, ctx = null, dpr = 2;

// ===== Состояние смены =====
var sh = null, rafId = 0, lastFrame = 0, adPaused = false;
var waiter = { x: BASE.x, y: BASE.y, phase: 0, walking: false, task: null, carry: null };

function newWaiter() { return { x: BASE.x, y: BASE.y, phase: 0, walking: false, task: null, carry: null }; }

function startShift() {
  if (S.shiftsUsed >= shiftsTotal()) { toast('Смены на сегодня кончились — «Бонусы» → ещё смена'); return; }
  S.shiftsUsed++;
  save();
  sh = {
    left: SHIFT_LEN,
    guests: new Array(16).fill(null),
    burners: [null, null],
    pass: [],
    served: 0, lost: 0, earned: 0,
    nextId: 1, spawnAt: now() + 700, frozenUntil: 0, done: false,
    tip2: !!S.tipNext, floats: []
  };
  S.tipNext = false;
  save();
  waiter = newWaiter();
  $('shift-idle').style.display = 'none';
  $('shift-summary').style.display = 'none';
  $('shift-active').style.display = 'block';
  buildScene();
  lastFrame = now();
  if (!rafId) rafId = requestAnimationFrame(frame);
}

function now() { return performance.now(); }

function buildScene() {
  $('shift-active').innerHTML =
    '<div class="hud"><span id="tleft">2:00</span><span class="s" id="tstats"></span></div>' +
    '<div class="bar"><i id="tbar" style="width:100%"></i></div>' +
    '<div style="height:6px"></div>' +
    '<canvas id="game" width="' + (W * dpr) + '" height="' + (H * dpr) + '"></canvas>' +
    '<div class="hintbar">👆 тап по гостю — официант примет заказ · 🍽 тап по блюду на раздаче — понесёт гостю</div>' +
    '<div class="boosts">' +
      '<button class="btn" id="bExtend">⏳ +30 с<span class="ad">РЕКЛАМА</span></button>' +
      '<button class="btn" id="bFreeze">🧊 Заморозка<span class="ad">РЕКЛАМА</span></button>' +
    '</div>';
  cv = $('game');
  ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  cv.addEventListener('click', onCanvasClick);
  $('bExtend').onclick = function() { adBoost('extend'); };
  $('bFreeze').onclick = function() { adBoost('freeze'); };
}

// ===== Ввод =====
function onCanvasClick(e) {
  if (!sh || sh.done) return;
  var r = cv.getBoundingClientRect();
  var x = (e.clientX - r.left) / r.width * W, y = (e.clientY - r.top) / r.height * H;
  // раздача
  for (var i = 0; i < sh.pass.length; i++) {
    var it = sh.pass[i];
    if (it.x == null) continue;
    if (Math.hypot(x - it.x, y - it.y) < 26) { dispatchServe(i); return; }
  }
  // гости
  for (var s = 0; s < 16; s++) {
    if (!seatActive(s)) continue;
    var g = sh.guests[s];
    if (!g) continue;
    if (g.state !== 'waiting' && g.state !== 'ready') continue;
    var gx = g.x, gy = g.y - 20;
    if (Math.hypot(x - gx, y - gy) < 34 && x > 0) {
      if (g.state === 'ready') {
        for (var p = 0; p < sh.pass.length; p++) if (sh.pass[p].seat === s) { dispatchServe(p); return; }
        return;
      }
      dispatchOrder(s);
      return;
    }
  }
}

function dispatchOrder(seat) {
  var g = sh.guests[seat];
  if (!g || g.state !== 'waiting') return;
  if (waiter.task) { toast('Официант занят — ведёт заказ'); return; }
  if (sh.burners[0] && sh.burners[1]) { toast('Обе плиты заняты — подожди'); return; }
  g.state = 'calling';
  waiter.task = { type: 'order', seat: seat, stage: 'go' };
}

function dispatchServe(idx) {
  if (waiter.task) { toast('Официант занят — ведёт заказ'); return; }
  var it = sh.pass[idx];
  if (!it) return;
  waiter.task = { type: 'serve', item: it, seat: it.seat, stage: 'go' };
}

// ===== Логика кадра =====
function frame(t) {
  var dt = Math.min(0.05, (t - lastFrame) / 1000);
  lastFrame = t;
  if (sh && !sh.done && !adPaused) update(dt);
  if (sh) draw(t);
  rafId = requestAnimationFrame(frame);
}

function update(dt) {
  var t = now(), frozen = t < sh.frozenUntil;
  if (!frozen) {
    sh.left -= dt;
    if (sh.left <= 0) { finishShift(); return; }
  }
  // гости
  for (var i = 0; i < sh.guests.length; i++) {
    var g = sh.guests[i];
    if (!g) continue;
    if (g.state === 'enter') {
      if (moveToward(g, SEATS[g.seat].x, SEATS[g.seat].y, dt, GUEST_SPEED)) {
        g.state = 'waiting';
        g.max = g.patience;
      }
    } else if (g.state === 'leave') {
      if (moveToward(g, DOOR.x, DOOR.y, dt, GUEST_SPEED)) { sh.guests[i] = null; continue; }
    } else {
      if (!frozen && g.state !== 'eating' && g.state !== 'cooking' && g.state !== 'calling' && g.state !== 'ready') g.patience -= dt;
      if (g.state === 'waiting' && g.patience <= 0) { g.state = 'leave'; sh.lost++; toast('Гость ушёл, не дождавшись'); }
      if (g.state === 'eating' && t >= g.eatUntil) { g.state = 'leave'; }
    }
  }
  // плиты
  for (var b = 0; b < 2; b++) {
    var br = sh.burners[b];
    if (br && t >= br.readyAt) {
      var gg = sh.guests[br.seat];
      sh.pass.push({ dish: br.dish, seat: br.seat });
      if (gg && gg.state === 'cooking') gg.state = 'ready';
      sh.burners[b] = null;
    }
  }
  // официант
  updateWaiter(dt);
  // новый гость
  var taken = 0;
  for (var q = 0; q < sh.guests.length; q++) if (sh.guests[q]) taken++;
  if (t >= sh.spawnAt && taken < seatsTotal()) {
    spawnGuest(t);
    sh.spawnAt = t + spawnInterval();
  }
  // всплывающие надписи
  for (var f = sh.floats.length - 1; f >= 0; f--) {
    if (t >= sh.floats[f].until) sh.floats.splice(f, 1);
  }
  // HUD
  var left = Math.max(0, sh.left);
  $('tleft').textContent = Math.floor(left / 60) + ':' + String(Math.floor(left % 60)).padStart(2, '0') + (frozen ? ' 🧊' : '');
  $('tstats').textContent = '+' + fmt(sh.earned) + ' Т · гостей ' + sh.served + (sh.lost ? ' · ушло ' + sh.lost : '');
  $('tbar').style.width = Math.max(0, Math.min(100, left / SHIFT_LEN * 100)) + '%';
}

function spawnGuest(t) {
  var free = -1;
  for (var i = 0; i < 16; i++) if (seatActive(i) && !sh.guests[i]) { free = i; break; }
  if (free < 0) return;
  var list = dishList();
  var k = list[Math.floor(Math.random() * list.length)];
  var pat = cookTime(k) * 1.5 + 14 + Math.random() * 4;
  sh.guests[free] = {
    seat: free, dish: k, state: 'enter', x: DOOR.x, y: DOOR.y,
    patience: pat, max: pat, phase: Math.random() * 6, look: makeLook(), id: sh.nextId++
  };
}

function spawnInterval() {
  return Math.max(2.6, 4.0 - 0.05 * (seatsTotal() - 2) * 2 - 0.05 * (S.up.speed - 1));
}

function moveToward(e, tx, ty, dt, speed) {
  var dx = tx - e.x, dy = ty - e.y, d = Math.hypot(dx, dy);
  if (d < 2) { e.x = tx; e.y = ty; e.walking = false; return true; }
  var step = speed * dt;
  if (step >= d) { e.x = tx; e.y = ty; e.walking = false; return true; }
  e.x += dx / d * step;
  e.y += dy / d * step;
  e.walking = true;
  e.phase += dt * 11;
  return false;
}

function updateWaiter(dt) {
  var w = waiter, task = w.task;
  if (!task) { w.walking = false; return; }
  var dest;
  if (task.type === 'order') {
    dest = task.stage === 'go' ? SEATS[task.seat] : BASE;
  } else {
    if (task.stage === 'go') { dest = { x: task.item.x || 200, y: PASSBAR.cy - 4 }; }
    else if (task.stage === 'carry') { dest = SEATS[task.seat]; }
    else dest = BASE;
  }
  var arrived = moveToward(w, dest.x, dest.y, dt, waiterSpeed());
  if (!arrived) return;
  if (task.type === 'order') {
    if (task.stage === 'go') {
      startCooking(task.seat);
      task.stage = 'back';
    } else { w.task = null; }
  } else {
    if (task.stage === 'go') {
      var idx = sh.pass.indexOf(task.item);
      if (idx >= 0) sh.pass.splice(idx, 1);
      w.carry = task.item;
      task.stage = 'carry';
    } else if (task.stage === 'carry') {
      serveGuest(task);
      task.stage = 'back';
    } else { w.task = null; w.carry = null; }
  }
}

function startCooking(seat) {
  var g = sh.guests[seat];
  if (!g) return;
  var free = -1;
  for (var b = 0; b < 2; b++) if (!sh.burners[b]) { free = b; break; }
  if (free < 0) { g.state = 'waiting'; return; }
  sh.burners[free] = { dish: g.dish, seat: seat, readyAt: now() + cookTime(g.dish) * 1000 };
  g.state = 'cooking';
  toast('Заказ принят — повар готовит ' + DISHES[g.dish].name);
}

function serveGuest(task) {
  var g = sh.guests[task.seat];
  var dish = task.item && task.item.dish || (g ? g.dish : 'uha');
  waiter.carry = null;
  var base = DISHES[dish].price * priceMult();
  var fast = false;
  if (g && g.max > 0) fast = (g.patience / g.max > 0.5);
  var earn = Math.round(base * (fast ? 1.5 : 1)) * (sh.tip2 ? 2 : 1);
  if (g) { g.state = 'eating'; g.eatUntil = now() + 1700; }
  S.tokens += earn;
  S.totalServed++;
  sh.earned += earn;
  sh.served++;
  S.tasks.served++;
  S.tasks.earn += earn;
  save();
  renderHeader();
  toast((fast ? 'Быстрая подача! +' : '+') + fmt(earn) + ' Т');
  sh.floats.push({ x: SEATS[task.seat].x, y: SEATS[task.seat].y - 60, text: '+' + fmt(earn), until: now() + 950 });
}

function finishShift() {
  sh.done = true;
  if (sh.earned > S.best) S.best = sh.earned;
  S.tasks.shifts++;
  save();
  $('shift-active').style.display = 'none';
  renderSummary();
  $('shift-summary').style.display = 'block';
  renderHeader();
  renderTasks();
}

function renderSummary() {
  var canAgain = S.shiftsUsed < shiftsTotal();
  $('shift-summary').innerHTML =
    '<div class="card summary">' +
      '<div class="h">Смена закрыта</div>' +
      '<div class="big">+' + fmt(sh.earned) + ' Т</div>' +
      '<div class="s" style="margin:4px 0 10px">Обслужено: ' + sh.served + ' · ушло: ' + sh.lost + ' · рекорд: ' + fmt(S.best) + ' Т</div>' +
      (sh.tip2 ? '<div class="s">×2 чаевые были активны</div>' : '') +
      '<div style="height:10px"></div>' +
      '<button class="btn" id="btnAgain"' + (canAgain ? '' : ' disabled') + '>' + (canAgain ? 'Следующая смена' : 'Смены на сегодня кончились') + '</button>' +
      '<div style="height:8px"></div>' +
      '<button class="btn ghost" id="btnToUp">Улучшения</button>' +
    '</div>';
  var b = $('btnAgain');
  if (b) b.onclick = function() { if (S.shiftsUsed < shiftsTotal()) startShift(); else switchTab('bonus'); };
  var bu = $('btnToUp');
  if (bu) bu.onclick = function() { switchTab('up'); };
}

// ===== Отрисовка =====
function makeLook() {
  var skins = ['#f2c9a0', '#e6b48a', '#d29c72', '#f5d3b3', '#c98a5e'];
  var hairs = ['#2b1a0e', '#5a3a1e', '#8a5a2a', '#c89a4a', '#3d3d3d', '#a33a2a'];
  var shirts = ['#c94f4f', '#4f7fc9', '#4fae7c', '#b48fd9', '#d99a4a', '#7a8e9a'];
  var pants = ['#2f3640', '#3a2a1a', '#2a3a5a', '#40302a'];
  return {
    skin: skins[Math.floor(Math.random() * skins.length)],
    hair: hairs[Math.floor(Math.random() * hairs.length)],
    body: shirts[Math.floor(Math.random() * shirts.length)],
    pants: pants[Math.floor(Math.random() * pants.length)]
  };
}

var WAITER_LOOK = { skin: '#f0c69c', hair: '#3a2413', body: '#f3eee2', pants: '#33302c' };

function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function circ(x, y, r) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }

function drawPerson(x, y, look, phase, walking, scale) {
  scale = scale || 1;
  var sw = walking ? Math.sin(phase) * 4 * scale : 0;
  ctx.fillStyle = 'rgba(0,0,0,.25)';
  ctx.beginPath();
  ctx.ellipse(x, y, 12 * scale, 4 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  // ноги
  ctx.strokeStyle = look.pants;
  ctx.lineWidth = 4.6 * scale;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - 4 * scale, y - 17 * scale);
  ctx.lineTo(x - 4 * scale + sw, y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + 4 * scale, y - 17 * scale);
  ctx.lineTo(x + 4 * scale - sw, y);
  ctx.stroke();
  // руки
  ctx.strokeStyle = look.body;
  ctx.lineWidth = 3.6 * scale;
  ctx.beginPath();
  ctx.moveTo(x - 8 * scale, y - 30 * scale);
  ctx.lineTo(x - 13 * scale + sw * 0.5, y - 19 * scale);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + 8 * scale, y - 30 * scale);
  ctx.lineTo(x + 13 * scale - sw * 0.5, y - 19 * scale);
  ctx.stroke();
  // корпус
  ctx.fillStyle = look.body;
  rr(x - 9 * scale, y - 34 * scale, 18 * scale, 19 * scale, 6 * scale);
  ctx.fill();
  // голова
  ctx.fillStyle = look.skin;
  circ(x, y - 43 * scale, 8 * scale);
  ctx.fillStyle = look.hair;
  ctx.beginPath();
  ctx.arc(x, y - 45 * scale, 8 * scale, Math.PI * 1.05, Math.PI * 1.95);
  ctx.fill();
  // глаза
  ctx.fillStyle = '#33241a';
  circ(x - 3 * scale, y - 43 * scale, 1.3 * scale);
  circ(x + 3 * scale, y - 43 * scale, 1.3 * scale);
}

function drawBubble(x, y, text, pat, max) {
  var bwy = y - 98, bww = 40;
  ctx.fillStyle = 'rgba(0,0,0,.25)';
  rr(x - bww / 2 + 1, bwy + 2, bww, 26, 9);
  ctx.fill();
  ctx.fillStyle = '#f7ead0';
  rr(x - bww / 2, bwy, bww, 26, 9);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x - 5, bwy + 26);
  ctx.lineTo(x + 5, bwy + 26);
  ctx.lineTo(x, bwy + 32);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#3a2413';
  ctx.font = '16px serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, bwy + 11);
  var p = max > 0 ? Math.max(0, Math.min(1, pat / max)) : 0;
  ctx.fillStyle = 'rgba(0,0,0,.18)';
  rr(x - bww / 2 + 4, bwy + 20, bww - 8, 3.4, 2);
  ctx.fill();
  ctx.fillStyle = p > 0.5 ? '#5fd48a' : (p > 0.25 ? '#ffa02e' : '#e4584b');
  rr(x - bww / 2 + 4, bwy + 20, (bww - 8) * p, 3.4, 2);
  ctx.fill();
}

function draw(t) {
  if (!ctx) return;
  // стена
  var g = ctx.createLinearGradient(0, 0, 0, 172);
  g.addColorStop(0, '#4a311d');
  g.addColorStop(1, '#2c1b0e');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, 172);
  // балки
  ctx.fillStyle = 'rgba(0,0,0,.25)';
  ctx.fillRect(0, 26, W, 4);
  ctx.fillRect(0, 88, W, 4);
  // лампы
  [70, 200, 330].forEach(function(lx) {
    ctx.fillStyle = 'rgba(255,190,80,.18)';
    circ(lx, 30, 26);
    ctx.fillStyle = '#ffca62';
    circ(lx, 30, 6);
  });
  // пол
  var fg = ctx.createLinearGradient(0, 172, 0, H);
  fg.addColorStop(0, '#5a3b1d');
  fg.addColorStop(1, '#2b1c0e');
  ctx.fillStyle = fg;
  ctx.fillRect(0, 172, W, H - 172);
  ctx.strokeStyle = 'rgba(0,0,0,.16)';
  ctx.lineWidth = 1;
  for (var x = 0; x < W; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 172);
    ctx.lineTo(x - 20, H);
    ctx.stroke();
  }
  drawKitchen(t);
  drawPass(t);
  drawChairs();
  drawGuests();
  drawTables();
  drawWaiter();
  drawFloats();
}

function drawKitchen(t) {
  ctx.fillStyle = '#1d130a';
  rr(36, 104, 190, 62, 10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,211,138,.25)';
  ctx.lineWidth = 1.5;
  rr(36, 104, 190, 62, 10);
  ctx.stroke();
  // повар
  drawPerson(18, 168, { skin: '#f2c9a0', hair: '#2b1a0e', body: '#e8e2d4', pants: '#3a3a3a' }, 0, false, 1);
  // плиты
  for (var b = 0; b < 2; b++) {
    var bx = BURN.x[b], by = BURN.y, r = BURN.r;
    ctx.fillStyle = '#0d0805';
    circ(bx, by, r);
    ctx.strokeStyle = 'rgba(255,255,255,.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.stroke();
    var br = sh && sh.burners ? sh.burners[b] : null;
    if (br) {
      var dur = cookTime(br.dish) * 1000;
      var p = Math.max(0, Math.min(1, (t - (br.readyAt - dur)) / dur));
      ctx.strokeStyle = '#ffc53d';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(bx, by, r - 3, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
      ctx.stroke();
      ctx.fillStyle = '#3a2413';
      ctx.font = '20px serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(DISHES[br.dish].icon, bx, by + 1);
    }
  }
  ctx.fillStyle = 'rgba(255,215,150,.55)';
  ctx.font = '9px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('КУХНЯ', 44, 116);
}

function drawPass(t) {
  var g = ctx.createLinearGradient(0, PASSBAR.y1, 0, PASSBAR.y2);
  g.addColorStop(0, '#7a5424');
  g.addColorStop(.6, '#5b3d18');
  g.addColorStop(1, '#3b2710');
  ctx.fillStyle = g;
  ctx.fillRect(14, PASSBAR.y1, W - 28, PASSBAR.y2 - PASSBAR.y1);
  ctx.fillStyle = 'rgba(0,0,0,.25)';
  ctx.fillRect(14, PASSBAR.y2, W - 28, 4);
  ctx.fillStyle = 'rgba(255,215,150,.5)';
  ctx.font = '8px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('РАЗДАЧА', 20, PASSBAR.y1 + 11);
  if (sh && sh.pass) {
    for (var i = 0; i < sh.pass.length; i++) {
      var it = sh.pass[i];
      var n = sh.pass.length;
      var cx = W / 2 + (i - (n - 1) / 2) * 56, cy = PASSBAR.cy - 1;
      it.x = cx;
      it.y = cy;
      ctx.fillStyle = 'rgba(0,0,0,.3)';
      circ(cx, cy + 3, 17);
      ctx.fillStyle = '#f7ead0';
      circ(cx, cy, 15);
      ctx.fillStyle = '#3a2413';
      ctx.font = '17px serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(DISHES[it.dish].icon, cx, cy + 1);
    }
  }
}

function drawTables() {
  for (var i = 0; i < 4; i++) {
    if (((S.up.tables && S.up.tables[i]) || 0) < 1) continue;
    var tb = TABLES[i];
    ctx.fillStyle = 'rgba(0,0,0,.3)';
    ctx.beginPath();
    ctx.ellipse(tb.x, tb.y + 16, 44, 14, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#7b5225';
    ctx.beginPath();
    ctx.ellipse(tb.x, tb.y, 40, 16, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#9a6a34';
    ctx.beginPath();
    ctx.ellipse(tb.x, tb.y - 1, 40, 16, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,220,150,.25)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(tb.x, tb.y - 1, 40, 16, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#4a3015';
    ctx.fillRect(tb.x - 4, tb.y + 12, 8, 16);
  }
  // дверь
  ctx.fillStyle = '#1a1008';
  rr(172, 516, 56, 44, 6);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,211,138,.3)';
  ctx.lineWidth = 2;
  rr(172, 516, 56, 44, 6);
  ctx.stroke();
  ctx.fillStyle = '#c2a886';
  ctx.font = '18px serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('🚪', 200, 538);
}

function drawChairs() {
  for (var c = 0; c < 16; c++) {
    if (!seatActive(c)) continue;
    drawChair(SEATS[c].x, SEATS[c].y, seatDir(c));
  }
}

function seatDir(i) {
  var t = Math.floor(i / 4), k = i % 4;
  if (k >= 2) return 0;
  return SEATS[i].x < TABLES[t].x ? 1 : -1;
}

function drawChair(x, y, dir) {
  ctx.strokeStyle = '#4a3015';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(x - 10, y - 14);
  ctx.lineTo(x - 10, y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + 10, y - 14);
  ctx.lineTo(x + 10, y);
  ctx.stroke();
  ctx.fillStyle = '#5d3d1b';
  ctx.beginPath();
  ctx.ellipse(x, y - 15, 14, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#6b4720';
  ctx.beginPath();
  ctx.ellipse(x, y - 16, 14, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  var bx = x - dir * 13;
  ctx.fillStyle = '#6b4720';
  rr(bx - 3, y - 46, 6, 31, 3);
  ctx.fill();
}

function drawSeated(x, y, look, dir) {
  ctx.fillStyle = 'rgba(0,0,0,.22)';
  ctx.beginPath();
  ctx.ellipse(x, y, 13, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  if (dir !== 0) {
    ctx.strokeStyle = look.pants;
    ctx.lineWidth = 4.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x - dir * 4, y - 18);
    ctx.lineTo(x + dir * 12, y - 16);
    ctx.lineTo(x + dir * 12, y - 2);
    ctx.stroke();
  }
  ctx.fillStyle = look.body;
  rr(x - 9, y - 42, 18, 22, 6);
  ctx.fill();
  if (dir !== 0) {
    ctx.strokeStyle = look.body;
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.moveTo(x + dir * 6, y - 36);
    ctx.lineTo(x + dir * 14, y - 24);
    ctx.stroke();
  }
  ctx.fillStyle = look.skin;
  circ(x, y - 50, 8);
  ctx.fillStyle = look.hair;
  ctx.beginPath();
  ctx.arc(x, y - 52, 8, Math.PI * 1.05, Math.PI * 1.95);
  ctx.fill();
  ctx.fillStyle = '#33241a';
  circ(x - 3, y - 50, 1.3);
  circ(x + 3, y - 50, 1.3);
}

function drawGuests() {
  for (var i = 0; i < sh.guests.length; i++) {
    var g = sh.guests[i];
    if (!g) continue;
    if (g.state === 'enter' || g.state === 'leave') {
      drawPerson(g.x, g.y, g.look, g.phase, !!g.walking, 1);
    } else {
      drawSeated(SEATS[i].x, SEATS[i].y, g.look, seatDir(i));
    }
    if (g.state === 'waiting') {
      var bx = SEATS[i].x, by = SEATS[i].y;
      drawBubble(bx - 12, by, DISHES[g.dish].icon, g.patience, g.max);
    } else if (g.state === 'calling') {
      ctx.globalAlpha = 0.4;
      drawBubble(SEATS[i].x - 12, SEATS[i].y, DISHES[g.dish].icon, g.patience, g.max);
      ctx.globalAlpha = 1;
    }
  }
}

function drawWaiter() {
  var w = waiter;
  drawPerson(w.x, w.y, WAITER_LOOK, w.phase, !!w.walking, 1);
  if (w.carry) {
    ctx.fillStyle = '#f7ead0';
    circ(w.x + 12, w.y - 34, 11);
    ctx.fillStyle = '#3a2413';
    ctx.font = '14px serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(DISHES[w.carry.dish].icon, w.x + 12, w.y - 33);
  }
}

function drawFloats() {
  if (!sh || !sh.floats) return;
  ctx.font = 'bold 14px sans-serif';
  ctx.textAlign = 'center';
  for (var i = 0; i < sh.floats.length; i++) {
    var f = sh.floats[i];
    var left = f.until - now();
    ctx.globalAlpha = Math.max(0, Math.min(1, left / 500));
    ctx.fillStyle = '#ffe08a';
    ctx.fillText(f.text, f.x, f.y - Math.max(0, (950 - left)) * 0.03);
    ctx.globalAlpha = 1;
  }
}

// ===== Реклама =====
/** После кредита: обновить локальные счётчики из ответа сервера. */
function applyAdCredit(credit) {
  if (credit && credit.adKinds && typeof credit.adKinds === 'object') {
    serverAdLeft = Object.assign({}, serverAdLeft, credit.adKinds);
    syncLocalAdCounters();
  }
  if (credit && typeof credit.remainingMin === 'number') S.serverMin = credit.remainingMin;
  if (credit && typeof credit.gameLeftToday === 'number') S.gameLeft = credit.gameLeftToday;
}

function adBoost(kind) {
  if (!sh || sh.done) { toast('Доступно во время смены'); return; }
  if (adLeft(kind) <= 0) { toast('Лимит этого бонуса на сегодня исчерпан'); return; }

  showAd(kind).then((credit) => {
    applyAdCredit(credit);
    if (kind === 'extend') sh.left += 30;
    if (kind === 'freeze') sh.frozenUntil = now() + 10000;
    save();
    renderBonus();
    toast('Награда получена: ' + (kind === 'extend' ? '⏳ +30 секунд' : '🧊 Заморозка на 10 секунд'));
  }).catch((e) => {
    toast(e.message || 'реклама не показана');
  });
}

// ===== UI =====
function fmt(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }

var toastTimer = 0;
function toast(m) {
  var t = $('toast');
  t.textContent = m;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function() { t.classList.remove('on'); }, 1700);
}

function renderHeader() {
  var hTokens = $('hTokens');
  if (hTokens) hTokens.textContent = 'Т ' + fmt(S.tokens);
  $('hLvl').textContent = 'Ур. ' + levelNow();
}

function renderIdle() {
  var total = shiftsTotal(), left = Math.max(0, total - S.shiftsUsed);
  $('shift-idle').innerHTML =
    '<div class="card">' +
      '<div class="h">Трактир открыт</div>' +
      '<div class="s" style="line-height:1.5;margin-bottom:10px">Гость входит и садится за стол. Тапни по нему — официант подойдёт принять заказ; блюдо готовится на кухне, затем его надо забрать с раздачи и донести гостю. Всё это занимает время.</div>' +
      '<button class="btn" id="btnStart"' + (left > 0 ? '' : ' disabled') + '>' + (left > 0 ? 'Начать смену' : 'Смены на сегодня кончились') + '</button>' +
      '<div style="height:8px"></div>' +
      '<button class="btn ghost" id="btnExtra"' + (adLeft('extra') <= 0 ? ' disabled' : '') + '>+ Ещё смена за рекламу <span class="ad">РЕКЛАМА</span></button>' +
      '<div class="s" style="margin-top:8px">Смены сегодня: ' + S.shiftsUsed + ' / ' + total + ' · ещё смен за рекламу сегодня: ' + adLeft('extra') + ' · рекорд: ' + fmt(S.best) + ' Т</div>' +
    '</div>' +
    '<div class="card">' +
      '<div class="h">Перед сменой</div>' +
      '<button class="btn ghost" id="btnTip2">×2 чаевые на смену <span class="ad">РЕКЛАМА</span></button>' +
      '<div class="s" style="margin-top:6px">Осталось сегодня: ' + adLeft('tip2') + ' · ' +
      (S.tipNext ? '<b style="color:var(--green)">активно на следующую смену</b>' : 'не активно') + '</div>' +
    '</div>';
  var bs = $('btnStart');
  if (bs) bs.onclick = startShift;
  var be = $('btnExtra');
  if (be) be.onclick = function() {
    if (adLeft('extra') <= 0) { toast('Лишние смены на сегодня уже взяты'); return; }
    showAd('extra').then((credit) => {
      applyAdCredit(credit);
      save();
      renderIdle();
      renderBonus();
      toast('Добавлена смена — можно начинать');
    }).catch((e) => toast(e.message || 'реклама не показана'));
  };
  var bt = $('btnTip2');
  if (bt) bt.onclick = function() {
    if (S.tipNext) { toast('×2 чаевые уже активны'); return; }
    if (adLeft('tip2') <= 0) { toast('Лимит на сегодня исчерпан'); return; }
    showAd('tip2').then((credit) => {
      applyAdCredit(credit);
      S.tipNext = true;
      save();
      renderIdle();
      renderBonus();
      toast('×2 чаевые активны на следующую смену');
    }).catch((e) => toast(e.message || 'реклама не показана'));
  };
}

var TABLE_NAMES = ['Первый стол', 'Второй стол', 'Третий стол', 'Четвёртый стол'];
function tableCost(t, lvl) { return Math.round(60 * Math.pow(1.7, lvl) * Math.pow(2.2, t)); }
function tableIcon(lvl) {
  if (lvl >= 3) return '🍽';
  if (lvl >= 1) return '🪑';
  return '<svg width="22" height="22" viewBox="0 0 24 24"><rect x="2" y="8" width="20" height="4" rx="1.5" fill="#e0aa66"/><rect x="4" y="12" width="3" height="9" rx="1" fill="#a8763f"/><rect x="17" y="12" width="3" height="9" rx="1" fill="#a8763f"/></svg>';
}
function tableDesc(lvl) {
  if (lvl <= 0) return 'Купить стол (стульев ещё нет)';
  if (lvl === 1) return 'Стол без стульев — купи стул, чтобы принимать гостей';
  if (lvl < 5) return 'Стол + ' + (lvl - 1) + ' стул(а) — ещё один стул';
  return 'Стол + 4 стула — максимум';
}

function renderUpgrades() {
  var groups = [
    { title: 'Улучшения кухни', keys: ['speed', 'menu'] },
    { title: 'Улучшения официанта', keys: ['waiter'] }
  ];
  var html = '';
  for (var gi = 0; gi < groups.length; gi++) {
    var grp = groups[gi];
    html += '<div class="card"><div class="h">' + grp.title + '</div>';
    for (var ki = 0; ki < grp.keys.length; ki++) {
      var k = grp.keys[ki], u = UPG[k], lv = S.up[k], maxed = lv >= u.max, cost = upgCost(k);
      html += '<div class="upg">' +
        '<div class="ic">' + u.icon + '</div>' +
        '<div class="grow"><div class="nm">' + u.name + '</div><div class="ds">' + u.desc + '</div>' +
        '<div class="lv">Ур. ' + lv + (maxed ? ' (макс.)' : ' · ' + fmt(cost) + ' Т') + '</div></div>' +
        '<button class="buy" data-up="' + k + '"' + (maxed || S.tokens < cost ? ' disabled' : '') + '>' + (maxed ? 'MAX' : 'Улучшить') + '</button>' +
      '</div>';
    }
    html += '</div>';
  }

  // Улучшения зала
  html += '<div class="card"><div class="h">Улучшения зала</div>';
  for (var t = 0; t < 4; t++) {
    if (t > 0 && ((S.up.tables[t - 1] || 0) < 5)) continue;
    var lvl = (S.up.tables[t] || 0), maxedTab = lvl >= 5, tcost = tableCost(t, lvl);
    html += '<div class="upg">' +
      '<div class="ic">' + tableIcon(lvl) + '</div>' +
      '<div class="grow"><div class="nm">' + TABLE_NAMES[t] + '</div><div class="ds">' + tableDesc(lvl) + '</div>' +
      '<div class="lv">Ур. ' + lvl + ' / 5' + (maxedTab ? ' (макс.)' : ' · ' + fmt(tcost) + ' Т') + '</div></div>' +
      '<button class="buy" data-tbl="' + t + '"' + (maxedTab || S.tokens < tcost ? ' disabled' : '') + '>' + (maxedTab ? 'MAX' : (lvl === 0 ? 'Купить' : 'Улучшить')) + '</button>' +
    '</div>';
  }
  // чаевые
  (function() {
    var k = 'price', u = UPG[k], lv = S.up[k], maxed = lv >= u.max, cost = upgCost(k);
    html += '<div class="upg">' +
      '<div class="ic">' + u.icon + '</div>' +
      '<div class="grow"><div class="nm">' + u.name + '</div><div class="ds">' + u.desc + '</div>' +
      '<div class="lv">Ур. ' + lv + (maxed ? ' (макс.)' : ' · ' + fmt(cost) + ' Т') + '</div></div>' +
      '<button class="buy" data-up="' + k + '"' + (maxed || S.tokens < cost ? ' disabled' : '') + '>' + (maxed ? 'MAX' : 'Улучшить') + '</button>' +
    '</div>';
  })();
  html += '</div>';

  $('upBody').innerHTML = html;
  $('upBody').onclick = function(e) {
    var tb = e.target.closest('[data-tbl]');
    if (tb) {
      var t = Number(tb.getAttribute('data-tbl')), lvl = (S.up.tables[t] || 0);
      if (lvl >= 5) { toast('Максимальный уровень'); return; }
      var cost = tableCost(t, lvl);
      if (S.tokens < cost) { toast('Не хватает токенов: нужно ' + fmt(cost) + ' Т'); return; }
      S.tokens -= cost;
      S.up.tables[t] = lvl + 1;
      save();
      renderHeader();
      renderUpgrades();
      toast(TABLE_NAMES[t] + ' → ур. ' + S.up.tables[t]);
      return;
    }
    var b = e.target.closest('[data-up]');
    if (!b) return;
    var k = b.getAttribute('data-up'), u = UPG[k], lv = S.up[k];
    if (lv >= u.max) { toast('Максимальный уровень'); return; }
    var cost = upgCost(k);
    if (S.tokens < cost) { toast('Не хватает токенов: нужно ' + fmt(cost) + ' Т'); return; }
    S.tokens -= cost;
    S.up[k]++;
    save();
    renderHeader();
    renderUpgrades();
    toast(u.name + ' → ур. ' + S.up[k]);
  };
}

function renderBonus() {
  var items = [
    { icon: '⏳', n: 'Продлить смену', d: '+30 секунд, когда время на исходе', lim: LIM.extend, kind: 'extend' },
    { icon: '🧊', n: 'Заморозка кухни', d: '10 секунд таймеры стоят', lim: LIM.freeze, kind: 'freeze' },
    { icon: '💰', n: '×2 чаевые на смену', d: 'Двойная оплата за всю следующую смену', lim: LIM.tip2, kind: 'tip2' },
    { icon: '🍳', n: 'Ещё смена', d: 'Дополнительная смена сверх дневных 5', lim: LIM.extra, kind: 'extra' }
  ];
  var html = '<div class="card"><div class="h">Бонусы за рекламу</div>' +
    '<div class="s" style="margin-bottom:9px">Все награды — по явному нажатию. Ролики показываются через Adsgram.</div>';
  for (var i = 0; i < items.length; i++) {
    var it = items[i], left = adLeft(it.kind);
    html += '<div class="upg">' +
      '<div class="ic">' + it.icon + '</div>' +
      '<div class="grow"><div class="nm">' + it.n + '</div><div class="ds">' + it.d + '</div>' +
      '<div class="lv">Осталось сегодня: ' + left + ' из ' + it.lim + '</div></div>' +
      '<button class="buy" data-ad="' + it.kind + '"' + (left > 0 ? '' : ' disabled') + '>' + (left > 0 ? 'Смотреть' : 'Нет') + '</button>' +
    '</div>';
  }
  html += '</div>';
  $('bonusBody').innerHTML = html;
  $('bonusBody').onclick = function(e) {
    var b = e.target.closest('[data-ad]');
    if (!b) return;
    var kind = b.getAttribute('data-ad');
    if (kind === 'extend' || kind === 'freeze') {
      if (!sh || sh.done) { toast('Доступно во время смены'); return; }
      adBoost(kind);
      return;
    }
    if (kind === 'tip2') {
      if (S.tipNext) { toast('Уже активно'); return; }
      if (adLeft('tip2') <= 0) { toast('Лимит на сегодня исчерпан'); return; }
      showAd('tip2').then((credit) => {
        applyAdCredit(credit);
        S.tipNext = true;
        save();
        renderIdle();
        renderBonus();
        toast('×2 чаевые активны');
      }).catch((e) => toast(e.message || 'реклама не показана'));
      return;
    }
    if (kind === 'extra') {
      if (adLeft('extra') <= 0) { toast('Лимит на сегодня исчерпан'); return; }
      showAd('extra').then((credit) => {
        applyAdCredit(credit);
        save();
        renderIdle();
        renderBonus();
        toast('Добавлена смена — начинай!');
      }).catch((e) => toast(e.message || 'реклама не показана'));
    }
  };
}

var TASKS = [
  { id: 'served', name: 'Обслужи 15 гостей', icon: '🍽', goal: 15, reward: 80 },
  { id: 'earn', name: 'Заработай 300 монет', icon: 'Т', goal: 300, reward: 150 },
  { id: 'shifts', name: 'Проведи 3 смены', icon: '🍳', goal: 3, reward: 120 }
];

function renderTasks() {
  var html = '<div class="card"><div class="h">Задания на сегодня</div>';
  for (var i = 0; i < TASKS.length; i++) {
    var t = TASKS[i];
    var cur = Math.min(S.tasks[t.id] || 0, t.goal);
    var done = cur >= t.goal, claimed = !!S.tasks.claimed[t.id];
    html += '<div class="task' + (done ? ' done' : '') + '">' +
      '<div class="ig">' + t.icon + '</div>' +
      '<div class="grow" style="flex:1"><div class="nm">' + t.name + '</div>' +
      '<div class="pg">' + fmt(cur) + ' / ' + fmt(t.goal) + ' · награда ' + fmt(t.reward) + ' Т</div></div>' +
      (claimed ? '<span class="s" style="color:var(--green);font-weight:800">получено</span>'
              : '<button class="buy" data-claim="' + t.id + '"' + (done ? '' : ' disabled') + '>Забрать</button>') +
    '</div>';
  }
  html += '</div>';
  $('tasksBody').innerHTML = html;
  $('tasksBody').onclick = function(e) {
    var b = e.target.closest('[data-claim]');
    if (!b) return;
    var id = b.getAttribute('data-claim');
    var t = null;
    for (var i = 0; i < TASKS.length; i++) if (TASKS[i].id === id) t = TASKS[i];
    if (!t || S.tasks.claimed[id]) return;
    if ((S.tasks[id] || 0) < t.goal) return;
    S.tasks.claimed[id] = true;
    S.tokens += t.reward;
    save();
    renderHeader();
    renderTasks();
    toast('+' + fmt(t.reward) + ' Т за задание');
  };
}

// ===== Обмен токенов на минуты =====
function renderExchange() {
  var exSub = $('exSub');
  var exBtn = $('exBtn');
  if (!exSub || !exBtn) return;
  var exRate = $('exRate');
  if (exRate) exRate.textContent = EXCHANGE_COST + ' токенов = ' + GAME_MIN + ' минут · токены начисляются за обслуженных гостей (1:1 с монетами).';
  
  // Обновляем счётчики токенов и минут
  var exTokens = $('exTokens');
  var exMinutes = $('exMinutes');
  if (exTokens) exTokens.textContent = fmt(S.tokens);
  if (exMinutes) exMinutes.textContent = (S.serverMin === null ? '—' : S.serverMin) + ' мин';
  
  var noAcc = !ACCOUNT_UID;
  var inTg = !!(TG_INIT && TG_USER);
  var tgOnly = inTg && !DEVICE_UID;
  var needTgApp = !inTg && !!DEVICE_UID && !!BOT_USER;
  
  if (noAcc) {
    exSub.textContent = 'обмен работает в Telegram или в приложении Гатика';
    exBtn.classList.add('off');
  } else if (!ADS_AVAILABLE) {
    exSub.textContent = needTgApp ? 'обмен за ролик — в Telegram, минуты придут на этот счёт' : 'обмен за ролик работает в Telegram';
    exBtn.classList.add('off');
  } else if (tgOnly) {
    exSub.textContent = EXCHANGE_COST + ' токенов + ролик = ' + GAME_MIN + ' мин · минуты на счёт Telegram';
    exBtn.classList.toggle('off', S.tokens < EXCHANGE_COST || (S.gameLeft !== null && S.gameLeft <= 0));
  } else {
    var limitText = GAME_PER_DAY > 0 ? ' · сегодня ' + S.minsToday + ' из ' + (GAME_PER_DAY * GAME_MIN) + ' мин' : '';
    var leftText = S.gameLeft !== null ? (S.gameLeft > 0 ? ' · осталось обменов: ' + S.gameLeft : ' · дневной лимит исчерпан') : '';
    exSub.textContent = EXCHANGE_COST + ' токенов + ролик = ' + GAME_MIN + ' мин' + limitText + leftText;
    exBtn.classList.toggle('off', S.tokens < EXCHANGE_COST || (S.gameLeft !== null && S.gameLeft <= 0));
  }
  
  // Кнопка открытия в Telegram
  var tgRow = $('tgRow');
  if (tgRow) {
    tgRow.style.display = needTgApp ? '' : 'none';
    if (needTgApp) {
      $('tgLink').href = window.GatikaHost
        ? 'tg://resolve?domain=' + encodeURIComponent(BOT_USER) + '&appname=traktir&startapp=' + DEVICE_UID
        : 'https://t.me/' + encodeURIComponent(BOT_USER) + '/traktir?startapp=' + DEVICE_UID;
    }
  }
}

let exBusy = false;
async function doExchange() {
  if (!ACCOUNT_UID) return toast('обмен минут работает в Telegram или в приложении Гатика');
  if (!ADS_AVAILABLE) return toast('обмен за ролик доступен в Telegram');
  if (S.tokens < EXCHANGE_COST) return toast('нужно ' + EXCHANGE_COST + ' токенов');
  if (S.gameLeft !== null && S.gameLeft <= 0) return toast('дневной лимит исчерпан');
  if (exBusy) return;
  
  exBusy = true;
  let done = 0, totalMin = 0, stopMsg = '';
  
  while (S.tokens >= EXCHANGE_COST && (S.gameLeft === null || S.gameLeft > 0)) {
    let credit;
    try {
      // showAd('game') сам делает интент до показа и кредит после досмотра;
      // минуты начисляет сервер, токены списываем только по granted.
      credit = await showAd('game');
    } catch (e) {
      stopMsg = e.message || 'ролик не показан';
      break;
    }
    const m = (credit && credit.minutes) || GAME_MIN;
    S.tokens -= EXCHANGE_COST;
    S.minsToday += m;
    totalMin += m;
    done++;
    synced = true;
    applyAdCredit(credit);
    try {
      if (window.GatikaHost && typeof GatikaHost.gameMinutes === 'function') {
        GatikaHost.gameMinutes(String(m));
      }
    } catch (e) {}
    // GAME_PER_DAY = 0: дневного потолка нет, цикл ограничен токенами.
    if (S.gameLeft !== null && S.gameLeft <= 0) break;
  }
  
  exBusy = false;
  if (done > 0) {
    toast('+' + totalMin + ' премиум-минут зачислено в Гатику');
  } else if (stopMsg) {
    toast(stopMsg);
  }
  pushAt = 0;
  save();
  renderExchange();
  renderHeader();
}

// ===== Вкладки =====
function switchTab(name) {
  var tabs = document.querySelectorAll('#tabbar div');
  for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('on', tabs[i].getAttribute('data-tab') === name);
  var views = document.querySelectorAll('.view');
  for (var v = 0; v < views.length; v++) views[v].classList.remove('on');
  $('v-' + name).classList.add('on');
  if (name === 'up') renderUpgrades();
  if (name === 'bonus') renderBonus();
  if (name === 'tasks') renderTasks();
  if (name === 'exchange') renderExchange();
}

function showTutorialIfNeeded() { if (S.tut) return; $('tut').classList.add('on'); }

// ===== Инициализация =====
function boot() {
  // Привязка обработчиков после загрузки DOM
  $('tabbar').onclick = function(e) {
    var el = e.target.closest('[data-tab]');
    if (el) switchTab(el.getAttribute('data-tab'));
  };
  $('tutOk').onclick = function() { $('tut').classList.remove('on'); S.tut = true; save(); };
  
  renderHeader();
  renderIdle();
  renderUpgrades();
  renderBonus();
  renderTasks();
  renderExchange();
  if (window.Telegram && window.Telegram.WebApp) {
    try {
      window.Telegram.WebApp.ready();
      window.Telegram.WebApp.expand();
    } catch (e) {}
  }
  showTutorialIfNeeded();
  
  // Загружаем конфиг и профиль с сервера
  loadConfig();
  refreshFromServer();
  pullProfile(true);
  
  // Периодическая синхронизация
  setInterval(() => { if (synced) pullProfile(false); }, 2500);
}

boot();

// Экспорт для отладки
window.__traktir = {
  state: S,
  startShift: startShift,
  resetDay: function() { resetDay(); renderIdle(); renderTasks(); renderBonus(); },
  exchange: doExchange,
};
