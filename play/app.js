// ===== Telegram Mini App: развернуть окно, задать цвета =====
const TG = window.Telegram && window.Telegram.WebApp;
if (TG && TG.initData !== undefined) {
  document.body.classList.add('tg');
  try {
    TG.ready(); TG.expand();
    if (TG.setHeaderColor) TG.setHeaderColor('#07100C');
    if (TG.setBackgroundColor) TG.setBackgroundColor('#07100C');
    if (TG.disableVerticalSwipes) TG.disableVerticalSwipes();
  } catch (e) {}
}
// Пользователь Telegram: id нужен серверу, чтобы начислять минуты на его учётку
const STORED_INIT = (function(){try{return sessionStorage.getItem('gg_tg_init')||''}catch(e){return ''}})();
const STORED_START = (function(){try{return sessionStorage.getItem('gg_start')||''}catch(e){return ''}})();
const TG_INIT = (TG && TG.initData) ? TG.initData : STORED_INIT;
const TG_USER = (TG && TG.initDataUnsafe && TG.initDataUnsafe.user) ? TG.initDataUnsafe.user : (function(){try{var d=TG_INIT;if(!d)return null;var p=new URLSearchParams(d);return JSON.parse(p.get('user')||'null');}catch(e){return null}})();
const AD_CFG = window.GATIKA_PLAY || {};
// Имя бота из config.js: по нему кнопка «Открыть» ведёт в Telegram с ключом устройства.
const BOT_USER = String(AD_CFG.botUsername || '').trim();
// Приложение Гатика открывает страницу в браузере и передаёт ключ устройства
// в адресе (?uid=<64 hex>). Тогда минуты идут на счёт приложения.
const APP_UID = (() => {
  try {
    const u = (new URLSearchParams(location.search).get('uid') || '').toLowerCase();
    return /^[0-9a-f]{64}$/.test(u) ? u : '';
  } catch (e) { return ''; }
})();
// Telegram открывает игру по ссылке t.me/<бот>?startapp=<ключ устройства>:
// ключ приходит в start_param. Это привязывает минуты из Telegram к счёту приложения.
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
// Привязка запоминается в Telegram: при следующем входе через меню бота
// start_param может не прийти, а минуты должны идти на тот же счёт.
const UID_KEY = 'gatika-play-device-uid';
let DEVICE_UID = TG_START || APP_UID || '';
try {
  if (TG_START) localStorage.setItem(UID_KEY, TG_START);
  else {
    const saved = (localStorage.getItem(UID_KEY) || '').toLowerCase();
    if (!DEVICE_UID && /^[0-9a-f]{64}$/.test(saved)) DEVICE_UID = saved;
  }
} catch (e) {}
// Один счёт на два входа: ключ устройства (приложение или Telegram по ссылке)
// или Telegram ID, если привязки к устройству ещё нет.
const ACCOUNT_UID = (TG_INIT && TG_USER) ? (DEVICE_UID || ('tg:' + TG_USER.id)) : (APP_UID || '');
// Ключ игрового профиля (токены, уровень, улучшения). В Telegram — по ID
// пользователя, чтобы один Telegram ID на телефоне, эмуляторе и компьютере вёл
// к ОДНОМУ профилю. Во встроенном браузере приложения Telegram-личности нет,
// поэтому там ключ — устройства. Минуты Гатики (ACCOUNT_UID) живут отдельно.
const PROFILE_UID = TG_USER ? ('tg:' + TG_USER.id) : (APP_UID || '');

// ===== Реклама Adsgram (модуль Reward) =====
// Ролики показываются только внутри Telegram Mini App. В браузере Гатики
// рекламного SDK нет, поэтому обмен минут там закрыт: без ролика минуты не выдаём.
let adController = null;
let adLastErr = '';       // причина последнего отказа Adsgram (для тоста)
let adLastAt = 0;         // время последнего показа — пауза между роликами
const AD_COOLDOWN_MS = 4000; // Adsgram блокирует «ролики подряд» (onNonStopShow)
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
      // Понятные причины вместо «ролик не показан»: нет ролика под GEO/время,
      // подряд, длинная сессия, ошибка рендера.
      adController.addEventListener('onBannerNotFound', () => { adLastErr = 'нет ролика сейчас — попробуй позже'; });
      adController.addEventListener('onNonStopShow', () => { adLastErr = 'подожди пару секунд перед следующим роликом'; });
      adController.addEventListener('onTooLongSession', () => { adLastErr = 'сессия длинная — перезапусти игру'; });
      adController.addEventListener('onError', () => { adLastErr = 'ролик не загрузился'; });
    } catch (e) { adController = null; }
  };
  document.head.appendChild(s);
}
function showAd() {
  return new Promise((resolve, reject) => {
    const id = String(AD_CFG.adsgramBlockId || '').trim();
    if (!ADS_AVAILABLE) { reject(new Error('ролики показывают только в Telegram')); return; }
    if (!id) { reject(new Error('реклама ещё не подключена')); return; }
    if (!adController) { reject(new Error('реклама ещё загружается, повтори')); return; }
    const wait = AD_COOLDOWN_MS - (Date.now() - adLastAt);
    if (wait > 0) { reject(new Error('подожди ' + Math.ceil(wait / 1000) + ' с перед следующим роликом')); return; }
    adLastErr = '';
    adController.show().then((res) => {
      adLastAt = Date.now();
      // Adsgram отдаёт done только за досмотренный ролик
      if (res && (res.done || res.status === 'success')) resolve(res);
      else reject(new Error(adLastErr || 'ролик не досмотрен'));
    }).catch((e) => reject(new Error(adLastErr || (e && e.description) || 'ролик не показан')));
  });
}
initAds();

const SAVE_KEY = 'gatika-potok-web-v1';
function defaultMissions() {
  return [
    { id: 'combo10', t: 'Собери цепочку ×10', done: false, r: 100 },
    { id: 'taps50', t: '50 тапов по каналам', done: false, r: 80 },
    { id: 'ad1', t: 'Посмотри ролик за бонус', done: false, r: 150 },
    { id: 'spin', t: 'Прокрути колесо удачи', done: false, r: 60 },
  ];
}
function defaultAch() {
  return [
    { id: 'first', n: 'Первый тап', d: 'начало потока', got: false, ic: '⚡' },
    { id: 'c10', n: 'Цепочка ×10', d: 'десять чередований', got: false, ic: '🔗' },
    { id: 'm10', n: '10 минут', d: 'обменял токены на минуты', got: false, ic: '⏱' },
    { id: 'rich', n: 'Ускоритель III', d: 'скорость до уровня 3', got: false, ic: '🚀' },
    { id: 'ads5', n: 'Пять роликов', d: 'реклама за сессию', got: false, ic: '📺' },
  ];
}
function freshState() {
  return {
    tokens: 0, combo: 1, lastCh: -1, repeats: 0, failCh: -1, failUntil: 0, shield: false,
    x2Until: 0, adX2: 2, adDay: new Date().toDateString(), dailyDay: '',
    spinFree: 1, spinAd: 0, spins: 0, streak: 1, streakDay: '', dayTaps: 0, dayAdViews: 0, daySpins: 0, missionsDay: '', weekKey: '', weekAds: 0, weekDone: false,
    up: { speed: 0, channel: 0, offline: 0, tolerance: 0, auto: 0 },
    minsToday: 0, offlineMin: 0, level: 1, xp: 0,
    missions: defaultMissions(), taps: 0, ach: defaultAch(), adViews: 0,
    autoLeftSec: 0, lastSeen: 0, rev: 0, welcomed: false, firstExchange: false,
    // Серверные значения (приходят из /v1/bonus/state и /v1/bonus/game)
    gameLeft: null, serverMin: null,
  };
}
const S = freshState();
let GAME_PER_DAY = 0, GAME_MIN = 5; // 0 — без дневного лимита обменов (переопределяет /v1/config)
// Стоимость обмена: первый обмен новичку дешевле (быстрый первый успех), дальше 500.
const FIRST_EXCHANGE_COST = 300; let EXCHANGE_COST = 500;
function exCost() { return S.firstExchange ? EXCHANGE_COST : FIRST_EXCHANGE_COST; }
function exCapNote() { return (S.gameLeft !== null && S.gameLeft <= 0) ? ' · дневной лимит исчерпан, завтра снова' : ''; }
// Адреса API: основной сервер шлюза и резервный воркер.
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
// Конфиг игры с сервера: курс/потолок/лимит обменов — меняется без релиза. Если
// сервер не ответил, остаются значения по умолчанию (текущее поведение).
async function loadConfig() {
  try {
    const c = await apiGet('/v1/config');
    if (c && typeof c === 'object') {
      if (c.exchangeCost > 0) EXCHANGE_COST = c.exchangeCost | 0;
      if (c.exchangeMin > 0) GAME_MIN = c.exchangeMin | 0;
      if (typeof c.gamePerDay === 'number') GAME_PER_DAY = c.gamePerDay | 0;
      render();
    }
  } catch (e) {}
}
// Состояние минут с сервера: остаток в Гатике и сколько обменов осталось сегодня.
async function refreshFromServer() {
  if (!ACCOUNT_UID) return;
  try {
    const st = await apiGet('/v1/bonus/state?uid=' + encodeURIComponent(ACCOUNT_UID));
    if (typeof st.remainingMin === 'number') S.serverMin = st.remainingMin;
    if (typeof st.gameLeftToday === 'number') { S.gameLeft = st.gameLeftToday; if (GAME_PER_DAY > 0) S.minsToday = (GAME_PER_DAY - st.gameLeftToday) * GAME_MIN; }
    else { S.gameLeft = null; }
  } catch (e) { /* без сервера остаются прошлые значения */ }
  render();
}
// Снимок прогресса без серверных полей минут (их не переносим между устройствами).
function profileSnapshot() {
  const p = {};
  for (const k of Object.keys(S)) {
    if (k === 'gameLeft' || k === 'serverMin' || k === 'minsToday') continue;
    p[k] = S[k];
  }
  return p;
}
// Сохранение прогресса: localStorage (Telegram может перезагрузить страницу) и
// сервер (общий профиль на аккаунт, чтобы устройства видели одни данные).
//
// Синк устроен так, чтобы устройства с одним Telegram ID сходились и никто не
// затирал чужой прогресс:
//  - `synced` — пока не прочитали сервер (хотя бы раз), НИЧЕГО не пушим. Пустое
//    или свежее устройство не перебьёт сервер своим нулём.
//  - `rev` — версия успешно сохранённого на сервере профиля (время). Меняем её
//    ТОЛЬКО после удачной отправки, а не на каждом локальном сохранении. Иначе
//    после неудачной отправки устройство считало бы себя «новее» сервера и
//    переставало подтягивать общий профиль — отсюда и расходились данные.
//  - Миграция старого клиента (у него `rev` = 0): при первом запуске берём тот
//    профиль, где больше прогресса (по токенам), чтобы никто не потерял данные.
let pushAt = 0, pushTimer = 0, synced = false, lastPushedSig = '', pulling = false;
// Запись только на устройство — без отправки на сервер (для служебных полей вроде `rev`).
function persistLocal() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) {}
}
function save() {
  S.lastSeen = Date.now();
  persistLocal();
  schedulePush();
}
function schedulePush() {
  if (!PROFILE_UID || !synced) return;
  const now = Date.now();
  if (now - pushAt >= 1200) { pushAt = now; pushProfile(); }
  else if (!pushTimer) {
    pushTimer = setTimeout(() => { pushTimer = 0; pushAt = Date.now(); pushProfile(); }, 1200 - (now - pushAt));
  }
}
// Подпись только значимого прогресса: по ней решаем, есть ли что отправлять.
// Без неё простаивающее устройство каждую секунду переписывало общий профиль
// своим (возможно пустым) состоянием — из-за этого устройства и расходились.
function progressSig() {
  const p = profileSnapshot();
  return JSON.stringify({
    tokens: p.tokens, level: p.level, xp: p.xp, up: p.up, taps: p.taps,
    spins: p.spins, spinFree: p.spinFree, adViews: p.adViews, minsToday: p.minsToday,
    dailyDay: p.dailyDay,
    missions: (p.missions || []).map((m) => [m.id, !!m.done]),
    ach: (p.ach || []).map((a) => [a.id, !!a.got]),
  });
}
async function pushProfile() {
  if (!PROFILE_UID || !synced) return;
  const sig = progressSig();
  if (sig === lastPushedSig) return; // прогресс не менялся — не трогаем сервер
  const rev = Date.now();
  try {
    const body = { profile: profileSnapshot(), lastSeen: rev };
    if (TG_INIT) body.initData = TG_INIT; else body.uid = PROFILE_UID;
    if (TG_INIT && DEVICE_UID) body.uid = DEVICE_UID;
    const r = await apiPost('/v1/bonus/profile', body);
    if (r && r.accepted === false && r.profile && typeof r.profile === 'object') {
      // Сервер новее (профиль с другого устройства): берём его, свой не навязываем.
      mergeProfile(r.profile);
      S.rev = Number(r.lastSeen) || 0;
      lastPushedSig = progressSig();
      persistLocal();
      render();
    } else if (r && r.ok) {
      S.rev = Number(r.lastSeen) || rev;
      lastPushedSig = sig;
      persistLocal();
    }
  } catch (e) {}
}
// Чтение общего профиля. initial=true — стартовое (с миграцией и повторами),
// initial=false — периодический опрос для «почти мгновенного» синка между
// устройствами (берём сервер, только если он новее по rev).
async function pullProfile(initial) {
  if (!PROFILE_UID) { synced = true; return; }
  if (pulling) return;
  pulling = true;
  let ok = false;
  const tries = initial ? 3 : 1;
  for (let attempt = 0; attempt < tries && !ok; attempt++) {
    try {
      let q = TG_INIT
        ? ('initData=' + encodeURIComponent(TG_INIT))
        : ('uid=' + encodeURIComponent(PROFILE_UID));
      if (TG_INIT && DEVICE_UID) q += '&uid=' + encodeURIComponent(DEVICE_UID);
      const r = await apiGet('/v1/bonus/profile?' + q);
      ok = true;
      const hasSrv = r && r.profile && typeof r.profile === 'object';
      if (hasSrv) {
        const localRev = Number(S.rev) || 0, serverRev = Number(r.lastSeen) || 0;
        let adopted = false;
        if (initial && localRev === 0) {
          if ((r.profile.tokens || 0) > (S.tokens || 0)) { mergeProfile(r.profile); accrueOffline(); adopted = true; }
        } else if (serverRev > localRev) {
          mergeProfile(r.profile);
          accrueOffline();
          adopted = true;
        }
        if (adopted) {
          // Берём версию сервера (`lastSeen`), а не `rev` из снимка профиля: иначе
          // опрос каждые 2,5 с снова считал бы сервер новее и затирал прогресс.
          S.rev = Math.max(serverRev, Number(S.rev) || 0);
          lastPushedSig = progressSig(); // приняли сервер — обратно не шлём
          persistLocal();
          render();
        }
      } else if (initial) {
        // Профиля на сервере ещё нет — после чтения отправим локальный.
        lastPushedSig = '';
      }
    } catch (e) {
      if (initial && attempt < 2) await new Promise((z) => setTimeout(z, 1500));
    }
  }
  pulling = false;
  if (ok) {
    synced = true;
    // Первый синк: сервер пуст или локальный профиль новее (не принят) —
    // сразу сохраняем свой, чтобы сервер и устройство совпадали.
    if (initial && lastPushedSig === '') pushProfile();
  } else if (initial) setTimeout(() => { if (!synced) pullProfile(true); }, 6000);
  if (ok && initial) render();
}
function mergeProfile(d) {
  try {
    for (const k of Object.keys(S)) {
      if (!(k in d) || d[k] === null) continue;
      if (k === 'up' || k === 'missions' || k === 'ach' || k === 'rev') continue;
      if (typeof d[k] === typeof S[k]) S[k] = d[k];
    }
    if (d.up && typeof d.up === 'object') {
      for (const k of Object.keys(S.up)) if (typeof d.up[k] === 'number') S.up[k] = d.up[k];
    }
    if (Array.isArray(d.missions) && d.missions.length >= 3) {
      // Восстанавливаем ровно дневной набор (ротация меняет состав), а не только done.
      S.missions = d.missions
        .filter((m) => m && m.id)
        .map((m) => ({ id: m.id, t: m.t || '', done: !!m.done, r: m.r || 0 }));
    }
    if (Array.isArray(d.ach)) {
      for (const a of S.ach) {
        const old = d.ach.find((x) => x && x.id === a.id);
        if (old && old.got) a.got = true;
      }
    }
  } catch (e) {}
}
// Офлайн-доход: копилка растёт, пока игра закрыта (по lastSeen), с потолком.
function accrueOffline() {
  const now = Date.now();
  if (S.lastSeen > 0) {
    const mins = Math.max(0, Math.floor((now - S.lastSeen) / 60000));
    S.offlineMin = Math.min(offlineMaxMin(), Math.floor(S.offlineMin || 0) + mins);
  }
  S.lastSeen = now;
}
function load() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) mergeProfile(JSON.parse(raw));
  } catch (e) {}
  accrueOffline();
}
load();
// Приветственный бонус один раз: быстрый первый успех у новичка.
if (!S.welcomed) { S.welcomed = true; S.tokens += 150; try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) {} }

const NAMES = ['Новичок', 'Оператор', 'Инженер', 'Архитектор', 'Мастер потока', 'Легенда'];
const $ = (id) => document.getElementById(id);
const fmt = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(1) + 'K' : String(n);
let toastT = 0;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 1600); }
// Попап после досмотренного ролика: явно подтверждает, что показ засчитан и бонус начислен.
let rwTimer = 0;
function rewardPopup(title, sub, icon) {
  const m = $('rwModal');
  if (!m) return toast(title || 'готово');
  $('rwIc').textContent = icon || '✓';
  $('rwTitle').textContent = title;
  $('rwSub').textContent = sub || '';
  m.classList.add('on');
  clearTimeout(rwTimer);
  rwTimer = setTimeout(() => m.classList.remove('on'), 6000);
}
(function () {
  const hide = () => { clearTimeout(rwTimer); const m = $('rwModal'); if (m) m.classList.remove('on'); };
  const ok = $('rwOk'); if (ok) ok.addEventListener('click', hide);
  const m = $('rwModal'); if (m) m.addEventListener('click', (e) => { if (e.target.id === 'rwModal') hide(); });
})();
function xpNeed() { return 100 + (S.level - 1) * 120; }
function addXp(n) {
  S.xp += n;
  while (S.xp >= xpNeed() && S.level < 99) {
    S.xp -= xpNeed(); S.level++;
    toast('Уровень ' + S.level + ': ' + NAMES[Math.min(NAMES.length - 1, S.level - 1)]);
  }
  render();
}
// Число открытых каналов: сначала два, остальные покупаются «Открыть канал».
function chCount() { return Math.min(6, 2 + S.up.channel); }
// Потолок копилки растёт с 90 до 360 мин (6 ч) за 20 уровней: дольше 6 ч не
// копится — иначе игрок копит бесконечно и не возвращается смотреть рекламу.
function offlineMaxMin() { return Math.round(90 + 270 * (S.up.offline || 0) / 20); }
// Ставка офлайн-дохода: базовая 6 ток/мин, +3 за каждый уровень прокачки копилки.
function offlineRate() { return 6 + (S.up.offline || 0) * 3; }
function failWindowMs() { return 5000 + Math.min(15, S.up.speed || 0) * 1000; }
function autoDurationSec() { return 10 + S.up.auto * 8; }
// Награда за тап равна цепочке; ролик ×2 удваивает её на 10 минут.
function tapReward() {
  // Потолок минут фиксирован (30/день), поэтому большие множители добивали бы его
  // за минуту и отбивали желание играть/смотреть рекламу. Рост — от каналов (combo
  // 2..6) и лёгкого бонуса за уровень (до ×1.5), не от «силы тапа».
  const levelBonus = Math.min(1.5, 1 + 0.02 * (S.level - 1));
  const streakBonus = 1 + 0.05 * Math.min(7, Math.max(0, (S.streak || 1) - 1));
  const base = Math.round(S.combo * levelBonus * streakBonus);
  return Date.now() < S.x2Until ? base * 2 : base;
}
function weekKeyOf(d) { const n = new Date(d); const onejan = new Date(n.getFullYear(), 0, 1); const w = Math.ceil(((n - onejan) / 86400000 + onejan.getDay() + 1) / 7); return n.getFullYear() + '-W' + w; }
function dailyReset() {
  const d = new Date().toDateString();
  if (d !== S.adDay) {
    S.adDay = d; S.adX2 = 2; S.spinAd = 0; S.spinFree = Math.max(S.spinFree || 0, 1); S.minsToday = 0;
  }
  // Серия дней: заходил вчера — +1, пропустил — сброс в 1. Даёт до +35% к тапу (7 дней).
  if (d !== S.streakDay) {
    const y = new Date(Date.now() - 86400000).toDateString();
    S.streak = (S.streakDay === y) ? Math.min(30, (S.streak || 0) + 1) : 1;
    S.streakDay = d;
  }
  // Ротация ежедневных миссий: новый набор из 3 (из пула 4), счётчики дня обнуляются.
  if (d !== S.missionsDay) {
    S.missionsDay = d;
    S.dayTaps = 0; S.dayAdViews = 0; S.daySpins = 0;
    const pool = defaultMissions().slice();
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
    S.missions = pool.slice(0, 3).map((m) => ({ id: m.id, t: m.t, done: false, r: m.r }));
  }
  // Недельная цель: 10 роликов за неделю → +1000 ток (сбрасывается в новый год-неделю).
  const wk = weekKeyOf(Date.now());
  if (wk !== S.weekKey) { S.weekKey = wk; S.weekAds = 0; S.weekDone = false; }
}
const UPGRADES = {
  speed: { max: 15, cost: (l) => 120 * Math.pow(2, l) },
  channel: { max: 4, cost: (l) => 200 * (1 + l) },
  offline: { max: 20, cost: (l) => Math.round(400 * Math.pow(1.55, l)) },
  tolerance: { max: 1, cost: () => 300 },
  auto: { max: 5, cost: (l) => 600 * Math.pow(2, l) },
};
function upgradeCost(k) { return UPGRADES[k].cost(S.up[k] || 0); }
function canBuy(k) { return S.tokens >= upgradeCost(k) && (S.up[k] || 0) < UPGRADES[k].max; }
function nodes() { return [...document.querySelectorAll('.node')]; }
function render() {
  dailyReset();
  $('tokens').textContent = fmt(S.tokens);
  $('combo').textContent = '×' + S.combo;
  $('hint').textContent = S.failCh >= 0 ? 'сбой: тапни красный канал!' :
    S.repeats > 0 ? 'фильтр привык: смени канал' : 'тапай разные каналы';
  $('ring2').style.boxShadow = '0 0 ' + Math.min(40, S.combo * 3) + 'px rgba(53,224,125,' + Math.min(.5, S.combo * .03) + ')';
  nodes().forEach((n, i) => {
    n.style.display = i < chCount() ? '' : 'none';
    n.classList.toggle('hot', i === S.failCh);
    n.classList.toggle('done', i === S.lastCh && S.failCh < 0);
    n.classList.toggle('on', i <= 1);
  });
  $('minLeft').textContent = (S.serverMin === null ? '—' : S.serverMin) + ' мин';
  $('minSub').textContent = ACCOUNT_UID ? 'в Гатике' : 'открой в Telegram';
  // Обмен минут идёт только за rewarded-ролик (Adsgram в Telegram).
  // В браузере Гатики и в обычном браузере рекламы нет — обмен закрыт.
  const noAcc = !ACCOUNT_UID;
  const inTg = !!(TG_INIT && TG_USER);
  const tgOnly = inTg && !DEVICE_UID; // Telegram без привязки к счёту приложения
  const needTgApp = !inTg && !!DEVICE_UID && !!BOT_USER; // приложение: ролики в Telegram
  $('exSub').textContent = noAcc ? 'обмен работает в Telegram или в приложении Гатика'
    : !ADS_AVAILABLE ? (needTgApp ? 'обмен за ролик — в Telegram, минуты придут на этот счёт' : 'обмен за ролик работает в Telegram')
    : tgOnly ? exCost() + ' ток + ролик = ' + GAME_MIN + ' мин · минуты на счёт Telegram' + exCapNote()
    : GAME_PER_DAY > 0 ? exCost() + ' ток + ролик = ' + GAME_MIN + ' мин · сегодня ' + S.minsToday + ' из ' + (GAME_PER_DAY * GAME_MIN) + ' мин' + (S.gameLeft === null ? '' : (S.gameLeft > 0 ? ' · осталось обменов: ' + S.gameLeft : ' · дневной лимит исчерпан, завтра снова'))
    : exCost() + ' ток + ролик = ' + GAME_MIN + ' мин · сегодня ' + S.minsToday + ' мин';
  $('exBtn').classList.toggle('off', noAcc || !ADS_AVAILABLE || S.tokens < exCost() || (S.gameLeft !== null && S.gameLeft <= 0));
  // Кнопка в Telegram со startapp = ключ устройства: привязывает минуты к приложению.
  const tgRow = $('tgRow');
  tgRow.style.display = needTgApp ? '' : 'none';
  if (needTgApp) {
    // В браузере Гатики сразу открываем Telegram (схема tg://), иначе — ссылка t.me.
    $('tgLink').href = window.GatikaHost
      ? 'tg://resolve?domain=' + encodeURIComponent(BOT_USER) + '&appname=apps&startapp=' + DEVICE_UID
      : 'https://t.me/' + encodeURIComponent(BOT_USER) + '/apps?startapp=' + DEVICE_UID;
  }
  const offMin = Math.floor(S.offlineMin || 0);
  $('offlineSub').textContent = '+' + fmt(offMin * offlineRate()) + ' ток · копилось ' + offMin + ' мин из ' + offlineMaxMin();
  $('x2Sub').textContent = S.x2Until > Date.now() ? 'активно ещё ' + Math.ceil((S.x2Until - Date.now()) / 1000) + ' с' : 'на 10 мин · без ограничений';
  $('shieldSub').textContent = S.shield ? 'щит заряжен' : 'не потерять цепочку';
  $('autoSub').textContent = S.up.auto > 0 ? 'осталось ' + Math.max(0, S.autoLeftSec || 0) + ' с · +30 с за ролик' : 'нужен авто-кликер';
  $('autoAdBtn').classList.toggle('off', S.up.auto <= 0);
  $('lvName').textContent = NAMES[Math.min(NAMES.length - 1, S.level - 1)];
  $('lvTxt').textContent = 'ур. ' + S.level;
  $('lvBar').style.width = Math.min(100, S.xp / xpNeed() * 100) + '%';
  // магазин
  const map = { speed: 'u1Btn', channel: 'u2Btn', offline: 'u3Btn', tolerance: 'u4Btn', auto: 'u5Btn' };
  for (const k of Object.keys(map)) {
    const btn = $(map[k]);
    btn.textContent = upgradeCost(k);
    btn.classList.toggle('off', !canBuy(k));
  }
  $('u1Sub').textContent = '+1 с к гашению сбоя · ур. ' + S.up.speed;
  $('u2Sub').textContent = 'новый канал · открыто ' + chCount() + ' из 6';
  $('u3Sub').textContent = '+' + offlineRate() + ' ток/мин · копилка ' + offlineMaxMin() + ' мин';
  $('u4Sub').textContent = 'штраф за повтор ' + (S.up.tolerance ? '60%' : '40%');
  $('u5Sub').textContent = S.up.auto ? 'ур. ' + S.up.auto + ' · запас ' + autoDurationSec() + ' с' : '10 + 8·ур. с · купи за 600';
  // задания
  $('missions').innerHTML = S.missions.map((m) => {
    const ok = missionOk(m.id);
    return `<div class="row"><div><div class="t">${m.t}</div><div class="s">награда ${m.r} ток</div></div>
     <button class="btn ${m.done || !ok ? 'off' : ''}" data-mis="${m.id}">${m.done ? 'Готово' : ok ? 'Забрать' : '…'}</button></div>`;
  }).join('');
  $('spinSub').textContent = S.spinFree + ' бесплатная · ' + S.spinAd + ' за ролик';
  $('streakSub').textContent = S.streak + ' дн · +' + (5 * Math.min(7, Math.max(0, (S.streak || 1) - 1))) + '% к тапу';
  $('weekSub').textContent = S.weekDone ? 'получено · +1000 ток' : Math.min(10, S.weekAds || 0) + ' / 10 роликов · +1000 ток';
  $('weekBtn').classList.toggle('off', !!S.weekDone || (S.weekAds || 0) < 10);
  // Акцент на защите цепочки, когда она высокая: щит/переброс подсвечиваем.
  document.querySelectorAll('[data-boost]').forEach((b) => {
    const k = b.dataset.boost;
    const hot = (k === 'shield' && S.combo >= 4) || (k === 'reroll' && S.failCh >= 0 && S.combo >= 3);
    b.classList.toggle('hot', hot);
  });
  // достижения
  $('achList').innerHTML = S.ach.map((a) =>
    `<div class="ach ${a.got ? '' : 'locked'}"><div class="dot">${a.ic}</div>
     <div><div class="nm">${a.n}</div><div class="ds">${a.d}</div></div>
     <div style="margin-left:auto;font-size:10px;color:var(--dim)">${a.got ? '✓' : '…'}</div></div>`).join('');
  updateBar();
}
function updateBar(now) {
  const t = now || Date.now();
  const failActive = S.failCh >= 0;
  $('tickLabel').textContent = failActive ? 'сбой: гаси красный' : 'до события';
  $('tickLabel').style.color = failActive ? 'var(--danger)' : '';
  const bar = $('tickBar');
  if (failActive) {
    // Сбой без срока — держится, пока не тапнешь красный канал.
    $('tick').textContent = 'тапни красный';
    $('tick').style.color = 'var(--danger)';
    bar.style.width = '100%';
    bar.style.background = 'var(--danger)';
  } else {
    const left = Math.max(0, tickLeft);
    $('tick').textContent = String(left).padStart(2, '0') + ' / 10 с';
    $('tick').style.color = '';
    bar.style.width = (Math.max(0, Math.min(1, left / 10)) * 100) + '%';
    bar.style.background = '';
  }
}
function float(txt, color) {
  const f = document.createElement('div'); f.className = 'float'; f.textContent = txt;
  f.style.color = color || 'var(--accent)';
  f.style.left = (35 + Math.random() * 30) + '%'; f.style.top = (30 + Math.random() * 20) + '%';
  $('floats').appendChild(f); setTimeout(() => f.remove(), 1000);
}
// Сбой: на канале, отличном от текущего; гасится тапом по красному каналу.
function spawnFail(now) {
  const n = chCount();
  if (S.failCh >= 0 || n < 2) return;
  S.failCh = ((S.lastCh + 1 + (S.taps % (n - 1))) % n + n) % n;
  S.failUntil = 0; // без срока: держится, пока не тапнешь красный
  toast('сбой в канале ' + (S.failCh + 1) + ' — гаси тапом');
}
function tapChannel(i, auto) {
  if (i < 0 || i >= chCount()) return;
  if (S.failCh >= 0) {
    if (i !== S.failCh) { if (!auto) toast('сначала погаси красный канал'); return; }
    const gain = tapReward();
    const kept = S.shield ? S.combo : Math.max(1, Math.floor(S.combo / 2));
    S.failCh = -1; S.failUntil = 0; S.shield = false; S.combo = kept;
    S.repeats = 0; S.taps++; S.dayTaps = (S.dayTaps || 0) + 1; S.tokens += gain;
    float('+' + fmt(gain) + ' ✓');
    markAch('first');
    addXp(2);
    if (!auto) { save(); render(); }
    return;
  }
  S.taps++; S.dayTaps = (S.dayTaps || 0) + 1;
  const same = i === S.lastCh;
  S.lastCh = i;
  if (same) {
    S.repeats++;
    const penalty = S.up.tolerance ? 0.6 : 0.4;
    S.combo = Math.max(1, Math.floor(S.combo * penalty));
    if (S.repeats >= 3) {
      S.repeats = 0;
      spawnFail(Date.now());
      if (!auto) { save(); render(); }
      return;
    }
    if (!auto) toast('повтор: фильтр привык (−)');
  } else {
    S.repeats = 0;
    S.combo = Math.min(chCount(), S.combo + 1);
  }
  const gain = tapReward();
  S.tokens += gain;
  float('+' + fmt(gain));
  if (S.combo >= 10) markAch('c10');
  markAch('first');
  addXp(2);
  if (!auto) { save(); render(); }
}
// Тап ловим на pointerdown: на телефоне срабатывает сразу и не теряется,
// если палец чуть сдвинулся. Где pointer-событий нет — обычный click.
const TAP_EV = window.PointerEvent ? 'pointerdown' : 'click';
nodes().forEach((n, i) => n.addEventListener(TAP_EV, (ev) => {
  if (TAP_EV === 'pointerdown') ev.preventDefault();
  tapChannel(i);
}));
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach((x) => x.classList.remove('on'));
  document.querySelectorAll('.view').forEach((x) => x.classList.remove('on'));
  t.classList.add('on'); $('v-' + t.dataset.v).classList.add('on');
}));

// Бусты за ролик: показ через Adsgram, награда только после досмотра
document.querySelectorAll('[data-boost]').forEach((b) => b.addEventListener('click', async () => {
  const kind = b.dataset.boost;
  if (kind === 'auto' && S.up.auto <= 0) return toast('сначала купи авто-кликер');
  b.classList.add('wait');
  try {
    await showAd();
  } catch (e) {
    b.classList.remove('wait');
    return toast(e.message || 'реклама не показана');
  }
  b.classList.remove('wait');
  if (kind === 'x2') S.x2Until = Date.now() + 600000;
  if (kind === 'shield') S.shield = true;
  if (kind === 'reroll' && S.failCh >= 0) S.failCh = (S.failCh + 1) % chCount();
  if (kind === 'auto') S.autoLeftSec = (S.autoLeftSec || 0) + 30;
  S.adViews++; S.dayAdViews = (S.dayAdViews || 0) + 1; S.weekAds = (S.weekAds || 0) + 1; if (S.adViews >= 5) markAch('ads5');
  const rwText = { x2: '×2 токенов на 10 минут', shield: 'Щит на один сбой заряжен', reroll: 'Сбой переброшен на другой канал', auto: '+30 секунд авто-кликера' }[kind] || 'бонус начислен';
  rewardPopup('Ролик засчитан', rwText);
  save(); render();
}));
$('offlineBtn').addEventListener('click', () => {
  const mins = Math.floor(S.offlineMin || 0);
  if (mins <= 0) return toast('пока нечего забирать');
  const got = mins * offlineRate(); S.tokens += got; S.offlineMin = 0; float('+' + fmt(got)); save(); render();
});
document.querySelectorAll('[data-up]').forEach((b) => b.addEventListener('click', () => {
  const k = b.dataset.up;
  if (!canBuy(k)) return;
  S.tokens -= upgradeCost(k);
  S.up[k] = (S.up[k] || 0) + 1;
  if (k === 'auto') S.autoLeftSec = autoDurationSec();
  if (k === 'speed' && S.up.speed >= 3) markAch('rich');
  toast('улучшение куплено'); save(); render();
}));
document.addEventListener('click', (e) => {
  const mis = e.target.dataset && e.target.dataset.mis;
  if (mis) {
    const m = S.missions.find((x) => x.id === mis);
    if (!m || m.done || !missionOk(m.id)) return toast('ещё не выполнено');
    m.done = true; S.tokens += m.r; float('+' + m.r); save(); render();
  }
});
$('spinBtn').addEventListener('click', () => {
  if (S.spinFree > 0) S.spinFree--; else if (S.spinAd > 0) S.spinAd--; else return toast('прокрутки кончились');
  const prizes = [100, 250, 500, 50, 150, 1000];
  const p = prizes[Math.floor(Math.random() * prizes.length)];
  S.tokens += p; S.spins = (S.spins || 0) + 1; S.daySpins = (S.daySpins || 0) + 1;
  toast('выпало ' + p + ' токенов'); addXp(5); save(); render();
});
$('weekBtn').addEventListener('click', () => {
  if (S.weekDone) return;
  if ((S.weekAds || 0) < 10) return toast('посмотри ещё роликов: ' + (S.weekAds || 0) + ' / 10');
  S.weekDone = true; S.tokens += 1000; float('+1000'); toast('недельная цель: +1000 ток'); save(); render();
});
$('dailyBtn').addEventListener('click', () => {
  const d = new Date().toDateString();
  if (S.dailyDay === d) return toast('бонус дня уже получен');
  S.dailyDay = d; S.tokens += 200; float('+200'); toast('бонус дня: +200'); save(); render();
});
// Обмен минут: только через сервер. tx идемпотентен: повтор после обрыва
// связи не удвоит минуты. Обмениваем всё, что пускают токены и дневной лимит.
let exBusy = false;
$('exBtn').addEventListener('click', async () => {
  if (!ACCOUNT_UID) return toast('обмен минут работает в Telegram или в приложении Гатика');
  if (!ADS_AVAILABLE) return toast('обмен за ролик доступен в Telegram');
  if (S.tokens < exCost()) return toast('нужно ' + exCost() + ' токенов');
  if (S.gameLeft !== null && S.gameLeft <= 0) return toast('дневной лимит 30 мин исчерпан');
  if (exBusy) return;
  exBusy = true;
  let done = 0, totalMin = 0, stopMsg = '';
  while (S.tokens >= exCost() && (S.gameLeft === null || S.gameLeft > 0)) {
    // Каждый обмен — только за досмотренный ролик. Нет ролика — нет минут.
    try {
      await showAd();
    } catch (e) {
      stopMsg = e.message || 'ролик не показан';
      break;
    }
    const tx = 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    try {
      const body = TG_INIT ? { initData: TG_INIT, tx } : { uid: ACCOUNT_UID, tx };
      // Telegram со startapp: подпись проверяется на сервере, минуты идут на счёт устройства.
      if (TG_INIT && DEVICE_UID) body.uid = DEVICE_UID;
      const res = await apiPost('/v1/bonus/game', body);
      if (res.granted) {
        const m = res.minutes || GAME_MIN;
        S.tokens -= exCost(); S.firstExchange = true; S.minsToday += m; totalMin += m; done++;
        // Обмен только что прошёл через сервер — значит связь есть. Разрешаем
        // пуш профиля сразу (иначе списание токенов не сохранялось, если первый
        // pull не отработал и synced остался false).
        synced = true;
        if (typeof res.remainingMin === 'number') S.serverMin = res.remainingMin;
        if (typeof res.gameLeftToday === 'number') S.gameLeft = res.gameLeftToday;
        if (S.minsToday >= 10) markAch('m10');
        // В приложении Гатика сразу зачисляем минуты в его окно: синхронизация
        // приложения с сервером с мобильной сети может не пройти.
        try {
          if (window.GatikaHost && typeof GatikaHost.gameMinutes === 'function') {
            GatikaHost.gameMinutes(String(m));
          }
        } catch (e) {}
      } else {
        if (res.error === 'not_configured') stopMsg = 'сервер ещё не настроен';
        else if (res.error === 'auth-expired') stopMsg = 'сессия Telegram устарела: закрой и открой игру заново';
        else if (res.error === 'bad_tx' || res.error === 'bad-auth') stopMsg = 'сервер не принял вход';
        else if (res.reason === 'game-limit') { S.gameLeft = 0; stopMsg = 'дневной лимит 30 мин'; }
        else if (res.reason === 'already') stopMsg = 'этот обмен уже зачтён';
        else stopMsg = 'обмен не прошёл: ' + (res.reason || 'ошибка');
        break;
      }
    } catch (e) {
      stopMsg = 'нет связи с сервером, попробуй ещё раз';
      break;
    }
    if (S.gameLeft === null) break;
  }
  exBusy = false;
  if (done > 0) { float('+' + totalMin + ' мин'); rewardPopup('Обмен подтверждён', '+' + totalMin + ' премиум-минут зачислено в Гатику'); }
  else if (stopMsg) toast(stopMsg);
  pushAt = 0; // списание токенов уходит на сервер немедленно, без задержки
  save(); render();
});
function markAch(id) { const a = S.ach.find((x) => x.id === id); if (a && !a.got) { a.got = true; toast('достижение: ' + a.n); } }
function missionOk(id) {
  return id === 'combo10' ? S.combo >= 10 : id === 'taps50' ? (S.dayTaps || 0) >= 50 :
    id === 'ad1' ? (S.dayAdViews || 0) >= 1 : id === 'spin' ? (S.daySpins || 0) >= 1 : false;
}
// Сброс игры (dev/приложение): баланс, цепочка, улучшения и задания заново.
// Обменянные сегодня минуты сохраняются, чтобы сброс не возвращал дневной лимит.
if (APP_UID) {
  $('resetLink').style.display = 'inline';
  $('resetLink').addEventListener('click', () => {
    if (!confirm('Сбросить прогресс игры?')) return;
    const keepMins = S.minsToday, keepSeen = S.lastSeen, keepServerMin = S.serverMin, keepLeft = S.gameLeft;
    Object.assign(S, freshState(), { minsToday: keepMins, lastSeen: keepSeen, serverMin: keepServerMin, gameLeft: keepLeft });
    save(); render();
  });
}
// Тикер: сбой по таймеру каждые 10 секунд, срок сбоя, авто-кликер.
let tickLeft = 10;
setInterval(() => {
  const now = Date.now();
  dailyReset();
  // Авто-кликер: запас секунд тратится только на открытой игре и без сбоя.
  if (S.up.auto > 0 && S.autoLeftSec > 0 && S.failCh < 0) {
    const n = chCount();
    const ch = ((S.lastCh + 1 + (S.taps % (n - 1))) % n + n) % n;
    S.autoLeftSec--;
    tapChannel(ch, true);
  }
  // Сбой гасится ТОЛЬКО тапом по красному каналу — авто-сброса по времени нет.
  if (S.failCh < 0 && --tickLeft <= 0) {
    tickLeft = 10;
    spawnFail(now);
  }
  render();
  save();
}, 1000);
window.addEventListener('pagehide', save);
document.addEventListener('visibilitychange', save);
render();
refreshFromServer();
pullProfile(true);
loadConfig();
// Лёгкий опрос: чужие изменения (с другого устройства) прилетают за ~2–3 сек.
setInterval(() => { if (synced) pullProfile(false); }, 2500);