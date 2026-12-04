'use strict';

const game = {
  state: 'normal_idle',
  mode: 'normal',
  spinRate: DEFAULT_SPIN_RATE,
  mochiDama: 0,
  toushi: 0,
  totalSpins: 0,
  currentSpins: 0,
  lastHitSpins: 0,
  lastHitToushi: 0,
  normalHitCounts: { rushEntry: 0, single: 0 },
  totalRushHits: 0,
  allRushStats: { rushTotalSpins: 0, big: 0, mid: 0, small: 0 },
  rush: null,
  rushCycleSpins: 0,
  rushEntryBonus: null,
  pending: {},
  eigyoAlertShown: false,
  enzokuMissStreak: 0,
  log: [],
};

function addLog(text, type = '') {
  game.log.unshift({ text, type });
  if (game.log.length > 50) game.log.pop();
  renderLog();
}

// ---- 球数・投資 ----

function consumeSpinCost() {
  const cost = calcSpinCost(game.spinRate);
  if (game.mochiDama >= cost) {
    game.mochiDama -= cost;
  } else {
    const shortfall = cost - game.mochiDama;
    game.mochiDama = 0;
    const units = Math.ceil(shortfall / 250);
    game.toushi   += units * 1000;
    game.mochiDama = units * 250 - shortfall;
  }
  recordSlump();
  Complete.update();
}

function addBalls(n) {
  game.mochiDama += n;
}

function handleSpinRateChange(value) {
  game.spinRate = Number(value);
  render();
}

// ---- 通常時ハンドラ ----

function checkEigyoAlert() {
  if (!game.eigyoAlertShown && game.totalSpins >= 2000) {
    game.eigyoAlertShown = true;
    setState('eigyo_alert');
    return true;
  }
  return false;
}

// 1回転処理。演出発生など画面遷移が起きたら true を返す
function runNormalSpin() {
  game.totalSpins++;
  game.currentSpins++;
  consumeSpinCost();
  const result = spinNormal();
  const interval = game.totalSpins - game.lastHitSpins;

  if (result === 'hit' || result === 'false_enzoku') {
    const spentSinceLastHit = game.toushi - game.lastHitToushi;
    game.pending = { type: result, interval, spentSinceLastHit };
    addLog(`${interval}回転で先バレ発生！`);
    setState('enzoku');
    return true;
  }
  return false;
}

function resolveNormalHit(interval) {
  game.currentSpins = 0;
  game.lastHitSpins = game.totalSpins;
  addBalls(NORMAL_HIT_ACTUAL);
  game.pending = { ...game.pending, interval };
  game.lastHitToushi = game.toushi;
  addLog(`${interval}回転で大兎殲滅戦BONUS ＋${NORMAL_HIT_ACTUAL}球`, 'win');
  setState('normal_hit_result');
}

function handleStart() {
  if (checkEigyoAlert()) return;
  if (!runNormalSpin()) {
    setState('lose_result');
  }
}

function autoSpin(count) {
  for (let i = 0; i < count; i++) {
    if (checkEigyoAlert()) return;
    if (runNormalSpin()) return;
  }
  setState('normal_idle');
}

const ENZOKU_STREAK_NOTICE_MIN = 3;

function handleEnzokuJudge() {
  if (game.pending.type === 'hit') {
    game.enzokuMissStreak = 0;
    resolveNormalHit(game.pending.interval);
  } else {
    game.enzokuMissStreak = (game.enzokuMissStreak || 0) + 1;
    addLog(game.enzokuMissStreak >= ENZOKU_STREAK_NOTICE_MIN
      ? `はずれ（先バレ${game.enzokuMissStreak}連続はずれ）` : 'はずれ');
    setState('enzoku_lose_result');
  }
}

function backToNormal() {
  game.mode = 'normal';
  setState('normal_idle');
}

function handleNormalHitContinue() {
  setState('rush_entry_challenge');
}

function handleRushEntryJudge() {
  if (rollRushEntry()) {
    game.normalHitCounts.rushEntry++;
    enterRush({ label: '初当たり', nominal: NORMAL_HIT_NOMINAL, actual: NORMAL_HIT_ACTUAL });
    // RUSH突入成功は2ブロック目(1500/1400)を即座に上乗せしてから、bigヒットと
    // 同じ上乗せチェーンに入る。
    addBalls(ADDON_ACTUAL);
    game.rushEntryBonus = {
      ...game.rushEntryBonus,
      nominal: game.rushEntryBonus.nominal + ADDON_NOMINAL,
      actual: game.rushEntryBonus.actual + ADDON_ACTUAL,
    };
    game.pending = {
      addonTarget: 'entry', addOnCount: 0,
      cumulativeNominal: game.rushEntryBonus.nominal,
      cumulativeActual: game.rushEntryBonus.actual,
    };
    addLog('RUSH突入！', 'rush');
    setState('rush_entry_win');
  } else {
    game.normalHitCounts.single++;
    addLog('RUSH突入ならず…');
    setState('rush_entry_lose');
  }
}

function handleAfterRushEntry() {
  setState(game.mode === 'rush' ? 'rush_idle' : 'normal_idle');
}

// テレビを消す時のように、中心の十字（レインボー）が閉じていく0.3秒の暗転演出。
// アニメーション終了後にcallbackを呼んで画面を切り替える。
function playTvOffFlash(callback) {
  const el = document.getElementById('tv-off-flash');
  el.classList.add('active');
  setTimeout(() => {
    el.classList.remove('active');
    callback();
  }, 300);
}

// bigヒット(RUSH中)・RUSH突入成功(通常時)、どちらも同じ上乗せチェーンを辿る。
// game.pending.addonTarget で「game.rush」と「game.rushEntryBonus」どちらの
// 累計に上乗せ分を加算するかを切り替える。
function applyAddOn() {
  addBalls(ADDON_ACTUAL);
  if (game.pending.addonTarget === 'entry') {
    game.rushEntryBonus = {
      ...game.rushEntryBonus,
      nominal: game.rushEntryBonus.nominal + ADDON_NOMINAL,
      actual: game.rushEntryBonus.actual + ADDON_ACTUAL,
    };
  } else {
    game.rush = {
      ...game.rush,
      nominalBalls: game.rush.nominalBalls + ADDON_NOMINAL,
      actualBalls: game.rush.actualBalls + ADDON_ACTUAL,
    };
  }
  game.pending.cumulativeNominal += ADDON_NOMINAL;
  game.pending.cumulativeActual += ADDON_ACTUAL;
  game.pending.addOnCount++;
  addLog(`${game.pending.cumulativeNominal}BONUS！ ＋${ADDON_ACTUAL}球`, 'rush');
  playTvOffFlash(() => setState('addon_hit'));
}

// ---- 上乗せカウントダウン演出 ----
// 超強欲3000BONUS表示後、金色の 3→2→1→0 カウントダウンを行う。
// 上乗せ(25%)当選時は、5%/15%/30%/50% で 3/2/1/0 のいずれかのタイミングで発生。
// 非当選時は 0 表示と同時に「次へ」のロックを解除する。
const COUNTDOWN_STATES = ['rush_entry_win', 'addon_hit'];
const COUNTDOWN_STEP_MS = 667;
const COUNTDOWN_HIT_DELAY_MS = 400;
const COUNTDOWN_UNLOCK_DELAY_MS = 200;
let countdownTimer = null;

function needsCountdown(state) {
  if (COUNTDOWN_STATES.includes(state)) return true;
  return state === 'rush_hit_result' && game.pending.hitType === 'big';
}

function clearCountdown() {
  if (countdownTimer) clearTimeout(countdownTimer);
  countdownTimer = null;
}

function startAddOnCountdown() {
  clearCountdown();
  const hit = rollAddOn();
  const timing = hit ? rollAddOnTiming() : null;
  const tick = (n) => {
    const el = document.getElementById('addon-countdown');
    if (!el) return;
    el.textContent = n;
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
    if (hit && n === timing) {
      countdownTimer = setTimeout(() => { countdownTimer = null; applyAddOn(); }, COUNTDOWN_HIT_DELAY_MS);
    } else if (n === 0) {
      countdownTimer = setTimeout(() => {
        countdownTimer = null;
        const btn = document.getElementById('addon-next-btn');
        if (btn) {
          btn.disabled = false;
          btn.classList.remove('locked');
          btn.textContent = '▶ 次へ';
        }
        showAddOnRarity();
      }, COUNTDOWN_UNLOCK_DELAY_MS);
    } else {
      countdownTimer = setTimeout(() => tick(n - 1), COUNTDOWN_STEP_MS);
    }
  };
  tick(3);
}

// 6000BONUS以上で上乗せが終わった時、その到達確率を表示する
const ADDON_RARITY_MIN_NOMINAL = 6000;

function showAddOnRarity() {
  const { cumulativeNominal, addOnCount } = game.pending;
  if (cumulativeNominal < ADDON_RARITY_MIN_NOMINAL) return;
  const el = document.getElementById('addon-rarity');
  if (!el) return;
  const prob = addOnStreakProbability(addOnCount);
  const pct = prob * 100;
  const pctText = pct >= 1 ? pct.toFixed(2) : pct >= 0.01 ? pct.toFixed(3) : pct.toPrecision(2);
  const rare = pct < 1 ? `<br>約${Math.round(1 / prob).toLocaleString()}回に1回の割合です` : '';
  el.innerHTML = `${cumulativeNominal}BONUS到達確率 ${pctText}%<br>（上乗せ25%を${addOnCount}回連続）${rare}`;
}

function handleAddOnNext() {
  clearCountdown();
  setState('rush_idle');
}

// 確率の表示。1%未満なら「約○回に1回」の希少性表示を付ける
function probRowHtml(label, prob) {
  const pct = prob * 100;
  const pctText = pct >= 1 ? pct.toFixed(1) : pct >= 0.01 ? pct.toFixed(2) : pct.toPrecision(2);
  const rare = pct < 1
    ? `<p class="rr-rare">約${Math.round(1 / prob).toLocaleString()}回に1回の割合です</p>`
    : '';
  return `<div class="result-row">
      <span class="rr-label">${label}</span>
      <span class="rr-val">${pctText}%</span>
    </div>${rare}`;
}

// 初当たりの回転数表示。1000回転超・100回転未満はその出現率も表示
function hitIntervalProbHtml(n) {
  let probHtml = '';
  let prob = null, label = '';
  if (n > 1000) {
    prob = hitIntervalProbability(n).atLeast;
    label = `${n.toLocaleString()}回転以上ハマる確率`;
  } else if (n < 100) {
    prob = hitIntervalProbability(n).within;
    label = `${n}回転以内に当たる確率`;
  }
  if (prob !== null) {
    const pct = prob * 100;
    const pctText = pct >= 1 ? pct.toFixed(1) : pct >= 0.01 ? pct.toFixed(2) : pct.toPrecision(2);
    const rare = pct < 1 ? `<br>約${Math.round(1 / prob).toLocaleString()}回に1回の割合です` : '';
    probHtml = `<p class="hit-interval-prob">${label} ${pctText}%${rare}</p>`;
  }
  return probHtml;
}

// RUSH中の獲得出玉（初当たり分＋RUSH中）。1万発超でレインボー表示
const RUSH_BALLS_RAINBOW_MIN = 10000;

function rushBallsHtml() {
  const total = game.rush.actualBalls + (game.rushEntryBonus ? game.rushEntryBonus.actual : 0);
  const cls = total > RUSH_BALLS_RAINBOW_MIN ? 'rush-balls rainbow' : 'rush-balls';
  return `<p class="${cls}">獲得出玉 <span>${total.toLocaleString()}</span>球</p>`;
}

function addOnCountdownHtml() {
  return `<p id="addon-countdown" class="addon-countdown"></p>
    <p id="addon-rarity" class="addon-rarity"></p>
    <button id="addon-judge-btn" class="btn-action" onclick="handleAddOnJudge()">▶ 上乗せジャッジ</button>
    <button id="addon-next-btn" class="btn-action locked" disabled hidden onclick="handleAddOnNext()">🔒 次へ</button>`;
}

// 「上乗せジャッジ」を押したらカウントダウン（3→2→1→0）を開始する
function handleAddOnJudge() {
  const judgeBtn = document.getElementById('addon-judge-btn');
  if (!judgeBtn) return;
  judgeBtn.remove();
  const nextBtn = document.getElementById('addon-next-btn');
  if (nextBtn) nextBtn.hidden = false;
  startAddOnCountdown();
}

function enterRush(entryBonus = null) {
  game.mode = 'rush';
  game.rush = createRushState();
  game.rushCycleSpins = 0;
  game.rushEntryBonus = entryBonus;
}

// ---- RUSH(ST)中ハンドラ ----

// 1回転処理。画面遷移が起きたら true を返す
function runRushSpin(opts = {}) {
  game.allRushStats.rushTotalSpins++;
  game.rushCycleSpins++;
  const { rushState, outcome } = applyRushSpin(game.rush);
  game.rush = rushState;

  if (outcome === 'miss') {
    if (!opts.silent) {
      addLog(`ST残り${rushState.stRemaining}回`);
      // ST中の外れは「外れ」画面を出さず、そのまま続けて押せるようにする
      handleRushMissContinue();
      return true;
    }
    return false;
  }

  if (outcome === 'st_end') {
    addLog('ST終了 → RUSHリザルトへ');
    setState('rush_result');
    return true;
  }

  const hitType = outcome.replace('hit_', '');
  const { nominal, actual } = RUSH_HIT_TYPES[hitType];
  game.totalRushHits++;
  game.allRushStats[hitType]++;
  addBalls(actual);
  game.pending = {
    hitType, nominal, actual, spinsThisCycle: game.rushCycleSpins,
    addonTarget: 'rush', addOnCount: 0,
    cumulativeNominal: nominal, cumulativeActual: actual,
  };
  game.rushCycleSpins = 0;
  addLog(`${nominal}個！ ＋${actual}球 (${rushState.chainCount + 1}連)`, 'rush');
  setState('rush_hit_result');
  return true;
}

function handleRushSpin() {
  runRushSpin();
}

function handleRushSpin10() {
  for (let i = 0; i < 10; i++) {
    if (runRushSpin({ silent: true })) return;
  }
  setState('rush_idle');
}

function handleRushFast() {
  runFastSkip({
    remaining: () => game.rush.stRemaining,
    stMax: RUSH_ST_COUNT,
    spin: () => runRushSpin({ silent: true }),
    toIdle: () => setState('rush_idle'),
  });
}

function handleRushSkip() {
  if (fastSkipping) return;
  for (;;) {
    if (runRushSpin({ silent: true })) return;
    if (game.rush.stRemaining <= 10) {
      setState('rush_idle');
      return;
    }
  }
}

function handleRushHitContinue() {
  setState('rush_idle');
}

function handleRushMissContinue() {
  setState('rush_idle');
}

function handleRushResultEnd() {
  addLog('RUSH終了 → 通常時へ');
  game.mode = 'normal';
  game.rush = null;
  game.rushCycleSpins = 0;
  game.rushEntryBonus = null;
  setState('normal_idle');
}

// ---- 営業終了・退店 ----

function handleEigyoHai() {
  setState(game.mode === 'rush' ? 'rush_idle' : 'normal_idle');
}

function handleEigyoIie() {
  setState('taiten_result');
}

function handleTaiten() {
  setState('taiten_result');
}

function resetGame() {
  Complete.reset();
  game.state           = 'normal_idle';
  game.mode            = 'normal';
  game.spinRate        = DEFAULT_SPIN_RATE;
  game.mochiDama       = 0;
  game.toushi          = 0;
  game.totalSpins      = 0;
  game.currentSpins    = 0;
  game.lastHitSpins    = 0;
  game.lastHitToushi   = 0;
  game.normalHitCounts = { rushEntry: 0, single: 0 };
  game.totalRushHits   = 0;
  game.allRushStats    = { rushTotalSpins: 0, big: 0, mid: 0, small: 0 };
  game.rush            = null;
  game.rushCycleSpins  = 0;
  game.rushEntryBonus  = null;
  game.pending         = {};
  game.eigyoAlertShown = false;
  game.enzokuMissStreak = 0;
  game.slump = [{ x: 0, y: 0 }];
  game.log             = [];
  render();
}

// ---- 状態セット & レンダリング ----

function setState(state) {
  clearCountdown();
  game.state = state;
  render();
}

// ---- 差玉推移グラフ ----
// 差玉 = 持ち玉 − 投資玉（1000円=250玉）。横軸は通常時の総回転数
function currentDiffBalls() {
  return Math.round(game.mochiDama - game.toushi / 4);
}
function recordSlump() {
  if (!game.slump) game.slump = [{ x: 0, y: 0 }];
  const y = currentDiffBalls();
  const pts = game.slump;
  const last = pts[pts.length - 1];
  if (last.x === game.totalSpins && last.y === y) return;
  pts.push({ x: game.totalSpins, y });
  if (pts.length > 40000) game.slump = pts.filter((_, i) => i % 2 === 0 || i === pts.length - 1);
}
function slumpNiceStep(range) {
  const raw = range / 4;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}
function renderSlumpGraph() {
  const el = document.getElementById('slump-svg');
  if (!el) return;
  recordSlump();
  const pts = game.slump;
  const W = 360, H = 170, L = 46, R = 8, T = 10, B = 22;
  const maxX = Math.max(100, pts[pts.length - 1].x);
  let minY = 0, maxY = 0;
  pts.forEach((p) => { if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; });
  if (maxY - minY < 1000) { maxY += 500; minY -= 500; }
  const step = slumpNiceStep(maxY - minY);
  minY = Math.floor(minY / step) * step;
  maxY = Math.ceil(maxY / step) * step;
  const sx = (x) => L + (x / maxX) * (W - L - R);
  const sy = (y) => T + (1 - (y - minY) / (maxY - minY)) * (H - T - B);
  let grid = '';
  for (let v = minY; v <= maxY + 1e-9; v += step) {
    const y = sy(v).toFixed(1);
    grid += `<line x1="${L}" y1="${y}" x2="${W - R}" y2="${y}" class="${v === 0 ? 'sl-zero' : 'sl-grid'}"/>`;
    grid += `<text x="${L - 4}" y="${(+y + 3).toFixed(1)}" class="sl-ylab">${v.toLocaleString()}</text>`;
  }
  const xStep = slumpNiceStep(maxX);
  for (let v = 0; v <= maxX + 1e-9; v += xStep) {
    const anchor = sx(v) > W - R - 16 ? ' style="text-anchor:end"' : '';
    grid += `<text x="${sx(v).toFixed(1)}" y="${H - 6}" class="sl-xlab"${anchor}>${v.toLocaleString()}</text>`;
  }
  const maxPts = (W - L - R) * 2;
  const stride = Math.max(1, Math.floor(pts.length / maxPts));
  const line = pts.filter((_, i) => i % stride === 0 || i === pts.length - 1)
    .map((p) => `${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' ');
  const cur = pts[pts.length - 1];
  const cls = cur.y >= 0 ? 'plus' : 'minus';
  // 0より上はプラス色、下はマイナス色で塗り分ける
  const zeroOff = Math.min(1, Math.max(0, (sy(0) - T) / (H - T - B))).toFixed(4);
  el.innerHTML = `<defs><linearGradient id="sl-grad" gradientUnits="userSpaceOnUse" x1="0" y1="${T}" x2="0" y2="${H - B}">
      <stop offset="${zeroOff}" stop-color="#2e9e5e"/><stop offset="${zeroOff}" stop-color="#d64545"/>
    </linearGradient></defs>
    ${grid}
    <polyline points="${line}" class="sl-line" stroke="url(#sl-grad)"/>
    <circle cx="${sx(cur.x).toFixed(1)}" cy="${sy(cur.y).toFixed(1)}" r="3" class="sl-dot ${cls}"/>`;
  document.getElementById('slump-now').innerHTML =
    `現在 <b class="${cls}">${cur.y >= 0 ? '+' : ''}${cur.y.toLocaleString()}玉</b>（${game.totalSpins.toLocaleString()}回転）`;
}

function render() {
  renderHeader();
  renderModeBadge();
  renderMainScreen();
  renderRushStats();
  renderSlumpGraph();
  Complete.update();
}

function renderHeader() {
  const mochiInt = Math.floor(game.mochiDama);
  document.getElementById('mochi-dama').textContent   = mochiInt.toLocaleString();
  document.getElementById('toushi-value').textContent = game.toushi.toLocaleString();

  const shuushi   = mochiInt * 4 - game.toushi;
  const shuushiEl = document.getElementById('shuushi-value');
  shuushiEl.textContent = (shuushi >= 0 ? '+' : '') + shuushi.toLocaleString();
  shuushiEl.className   = 'money-value ' + (shuushi >= 0 ? 'green' : 'red');
  document.getElementById('current-spins').textContent = game.currentSpins.toLocaleString();
  document.getElementById('total-spins-disp').textContent = game.totalSpins.toLocaleString();

  const rushCountEl = document.getElementById('rush-count');
  rushCountEl.textContent = game.mode === 'rush' ? `${game.rush.stRemaining}回` : '－';

  const rushEntries = game.normalHitCounts.rushEntry;
  const singles     = game.normalHitCounts.single;
  const normalHits  = rushEntries + singles;

  document.getElementById('rush-entry-count').textContent = rushEntries + '回';
  document.getElementById('rush-entry-rate').textContent =
    normalHits > 0 ? `(突入率${Math.round((rushEntries / normalHits) * 100)}%)` : '(突入率―%)';
  document.getElementById('single-count').textContent = singles + '回';

  const grandTotal = normalHits + game.totalRushHits;
  document.getElementById('total-hit-count').textContent = grandTotal + '回';

  document.getElementById('normal-first-hit').textContent  = normalHits + '回';
  document.getElementById('normal-first-prob').textContent = normalHits > 0 && game.totalSpins > 0
    ? '1/' + Math.round(game.totalSpins / normalHits).toLocaleString()
    : '1/―';

  document.getElementById('fee-block').textContent = `${game.spinRate}回転/千円`;
}

function renderModeBadge() {
  const el = document.getElementById('mode-badge');
  if (game.mode === 'rush') {
    el.textContent = 'RUSH中';
    el.className = 'rush';
  } else {
    el.textContent = '通常時';
    el.className = '';
  }
}

function renderMainScreen() {
  document.getElementById('main-screen').innerHTML = buildScreen(game.state);
}

// ---- 理論出玉率（＝千円あたり回転数 ÷ ボーダー）----
// 等価・実質出玉ベース。100%を超えれば理論上プラス、下回れば理論上マイナス
const BORDER_SPIN_RATE = 16.3;
function theoryRateHtml(rate = game.spinRate) {
  const pct = rate / BORDER_SPIN_RATE * 100;
  const cls = pct >= 100 ? 'plus' : 'minus';
  return `<p class="theory-rate">理論出玉率 <b class="${cls}">約${pct.toFixed(1)}%</b><span>（ボーダー 約${BORDER_SPIN_RATE.toFixed(1)}回転）</span></p>`;
}

function spinRateOptionsHtml() {
  return SPIN_RATE_OPTIONS.map(rate =>
    `<option value="${rate}" ${rate === game.spinRate ? 'selected' : ''}>${rate}回転</option>`
  ).join('');
}

function tenThousandYenSpins() {
  return game.spinRate * 10;
}

function buildNormalIdleScreen(interactive) {
  const startAttr  = interactive ? ' onclick="handleStart()"' : '';
  const rateAttr   = interactive ? ' onchange="handleSpinRateChange(this.value)"' : '';
  const spinAttr   = interactive ? ` onclick="autoSpin(${tenThousandYenSpins()})"` : '';
  const taitenAttr = interactive ? ' onclick="handleTaiten()"' : '';
  return `<div class="screen">
    <button class="btn-start"${startAttr}>START</button>
    <p class="prob-hint">大当たり確率 1/349.9</p>
    <div class="spin-rate-block">
      <span class="spin-rate-label">1000円あたりの回転数</span>
      <select class="spin-rate-select"${rateAttr}>
        ${spinRateOptionsHtml()}
      </select>
    </div>
    ${theoryRateHtml()}
    <div class="auto-spin-btns">
      <div class="auto-spin-wrap">
        <button class="btn-auto"${spinAttr}>1万円分回す</button>
        <p class="spin-cost-hint">約${tenThousandYenSpins()}回転分</p>
      </div>
    </div>
    <button class="btn-taiten"${taitenAttr}>退店する</button>
  </div>`;
}

function buildScreen(state) {
  switch (state) {

    case 'normal_idle':
      return buildNormalIdleScreen(true);

    case 'enzoku':
      return `<div class="screen">
        <p class="enzoku-label">${game.pending.interval}回転　先バレ発生！</p>
        <p class="result-sub">前回大当たりから ${game.pending.spentSinceLastHit.toLocaleString()}円使用</p>
        <p class="shinraido">信頼度 ${ENZOKU_CONFIDENCE}%</p>
        <button class="btn-action" onclick="handleEnzokuJudge()">▶ 判定に進む</button>
      </div>`;

    case 'enzoku_lose_result': {
      const n = game.enzokuMissStreak;
      let streakHtml = '';
      if (n >= ENZOKU_STREAK_NOTICE_MIN) {
        const prob = enzokuMissStreakProbability(n);
        const pct = prob * 100;
        const pctText = pct >= 1 ? pct.toFixed(1) : pct >= 0.01 ? pct.toFixed(2) : pct.toPrecision(2);
        const rare = pct < 1 ? `<br>約${Math.round(1 / prob).toLocaleString()}回に1回の割合です` : '';
        streakHtml = `<p class="enzoku-streak">先バレはずれ　${n}回連続中<br>
          ${n}連続ではずれる確率 ${pctText}%${rare}</p>`;
      }
      return `<div class="screen">
        <p class="result-main lose">はずれ</p>
        ${streakHtml}
        <button class="btn-sub" onclick="backToNormal()" style="margin-top:8px;">続ける</button>
      </div>`;
    }

    case 'lose_result':
      return `<div class="screen">
        <p class="result-main lose">はずれ</p>
        <button class="btn-sub" onclick="backToNormal()" style="margin-top:8px;">続ける</button>
      </div>`;

    case 'normal_hit_result':
      return `<div class="screen">
        <p class="hit-interval"><span>${game.pending.interval.toLocaleString()}</span>回転</p>
        <div class="vibun-box">
          <p class="bonus-main standard">大兎殲滅戦BONUS</p>
          <p class="bonus-sub">＋${NORMAL_HIT_ACTUAL.toLocaleString()}球獲得</p>
        </div>
        ${hitIntervalProbHtml(game.pending.interval)}
        <button class="btn-action" onclick="handleNormalHitContinue()">▶ RUSH突入ジャッジへ</button>
      </div>`;

    case 'rush_entry_challenge':
      return `<div class="screen">
        <p class="add-rush-title">RUSH突入ジャッジ！</p>
        <p class="result-sub">成功率 ${Math.round(P_RUSH_ENTRY * 100)}%</p>
        <button class="btn-action" onclick="handleRushEntryJudge()">▶ 判定</button>
      </div>`;

    case 'rush_entry_win': {
      const bonus = game.rushEntryBonus;
      return `<div class="screen">
        <p class="add-rush-title">RUSH突入！</p>
        <div class="vibun-box rush-box">
          <p class="bonus-main premium">超強欲3000BONUS</p>
          <p class="bonus-sub">＋${bonus.actual.toLocaleString()}球獲得</p>
        </div>
        ${addOnCountdownHtml()}
      </div>`;
    }

    case 'addon_hit': {
      const { cumulativeNominal, cumulativeActual } = game.pending;
      return `<div class="screen">
        <div class="vibun-box rush-box">
          <p class="bonus-main premium">${cumulativeNominal}BONUS</p>
          <p class="bonus-sub">＋${cumulativeActual.toLocaleString()}球獲得</p>
        </div>
        ${addOnCountdownHtml()}
      </div>`;
    }

    case 'rush_entry_lose':
      return `<div class="screen">
        <p class="result-main lose" style="font-size:26px;">RUSH突入ならず…</p>
        <button class="btn-sub" onclick="handleAfterRushEntry()" style="margin-top:12px;">続ける</button>
      </div>`;

    case 'rush_idle': {
      const skipDisabled = game.rush.stRemaining <= 10;
      return `<div class="screen">
        <p class="chain-label">${game.rush.chainCount + 1}連チャン中</p>
        ${rushBallsHtml()}
        <p class="rush-title">強欲RUSH</p>
        <p class="rush-sub">ST残り <span id="st-remaining-num">${game.rush.stRemaining}</span> 回</p>
        <div class="rush-spin-btns grid4">
          <button class="btn-rush-spin" onclick="handleRushSpin()">1回転</button>
          <button class="btn-rush-spin skip" ${skipDisabled ? 'disabled' : 'onclick="handleRushFast()"'}>高速消化</button>
          <button class="btn-rush-spin" onclick="handleRushSpin10()">10回転</button>
          <button class="btn-rush-spin skip" ${skipDisabled ? 'disabled' : 'onclick="handleRushSkip()"'}>スキップ</button>
        </div>
        <p class="prob-hint">大当たり確率 1/99.9</p>
        <button class="btn-taiten" onclick="handleTaiten()">退店する</button>
      </div>`;
    }

    case 'rush_hit_result': {
      const { hitType, nominal, actual, spinsThisCycle } = game.pending;
      const rankClass = hitType === 'big' ? 'premium' : hitType === 'mid' ? 'standard' : 'small';
      const isBig = hitType === 'big';
      return `<div class="screen">
        <p class="result-sub">${spinsThisCycle}回転で当選</p>
        <p class="chain-label">${game.rush.chainCount + 1}連チャン中</p>
        ${rushBallsHtml()}
        <div class="vibun-box rush-box">
          <p class="bonus-main ${rankClass}">${isBig ? '超強欲3000BONUS' : nominal + '個'}</p>
          <p class="bonus-sub">＋${actual.toLocaleString()}球獲得</p>
        </div>
        ${isBig ? addOnCountdownHtml() : `<button class="btn-action" onclick="handleRushHitContinue()" style="margin-top:16px;">
          ▶ RUSH継続へ
        </button>`}
      </div>`;
    }

    case 'rush_miss':
      return `<div class="screen">
        <p class="result-main lose">外れ</p>
        <p style="color:#7c4dff; font-size:18px; margin-top:4px;">ST残り ${game.rush.stRemaining}回</p>
        <button class="btn-sub" onclick="handleRushMissContinue()" style="margin-top:12px;">続ける</button>
      </div>`;

    case 'rush_result': {
      const s = game.rush;
      const bonus = game.rushEntryBonus;
      const lines = [];
      if (bonus) {
        lines.push(`<div class="result-row">
          <span class="rr-label">初当たり${bonus.nominal}</span>
          <span class="rr-val">×1回</span>
        </div>`);
      }
      if (s.counts.big > 0) {
        lines.push(`<div class="result-row">
          <span class="rr-label">3000+α</span>
          <span class="rr-val">×${s.counts.big}回</span>
        </div>`);
      }
      if (s.counts.mid > 0) {
        lines.push(`<div class="result-row">
          <span class="rr-label">1500</span>
          <span class="rr-val">×${s.counts.mid}回</span>
        </div>`);
      }
      if (s.counts.small > 0) {
        lines.push(`<div class="result-row">
          <span class="rr-label">300</span>
          <span class="rr-val">×${s.counts.small}回</span>
        </div>`);
      }
      if (lines.length === 0) lines.push(`<p style="color:#555; font-size:13px;">大当たりなし</p>`);

      const totalActual  = s.actualBalls  + (bonus ? bonus.actual  : 0);
      const totalNominal = s.nominalBalls + (bonus ? bonus.nominal : 0);
      const totalHits    = s.chainCount + (bonus ? 1 : 0);
      const dist         = chainProbability(s.chainCount);

      return `<div class="screen">
        <p class="rush-result-title">RUSH リザルト</p>
        <div class="rush-result-box">
          <div class="result-row highlight">
            <span class="rr-label">連チャン数</span>
            <span class="rr-val gold">${totalHits}連チャン</span>
          </div>
          <div class="result-row">
            <span class="rr-label">獲得出玉</span>
            <span class="rr-val gold">${totalActual.toLocaleString()}球</span>
          </div>
          <div class="result-row">
            <span class="rr-label">表示出玉</span>
            <span class="rr-val">${totalNominal.toLocaleString()}個</span>
          </div>
          <hr class="result-hr">
          <p class="rr-section">連チャン分布（ST当選率 ${(P_ST_HIT * 100).toFixed(1)}%）</p>
          ${probRowHtml(`${totalHits}連で終わる確率`, dist.exact)}
          ${probRowHtml(`${totalHits}連以上に届く確率`, dist.atLeast)}
          <hr class="result-hr">
          <p class="rr-section">ボーナス内訳</p>
          ${lines.join('')}
        </div>
        <button class="btn-action" onclick="handleRushResultEnd()" style="margin-top:16px;">▶ 通常へ戻る</button>
      </div>`;
    }

    case 'eigyo_alert':
      return `<div class="screen">
        <p style="font-size:22px; font-weight:bold; color:#7c4dff; text-align:center; line-height:1.6;">
          営業時間終了になりました
        </p>
        <p style="font-size:16px; color:#666; text-align:center;">このまま居座り続けますか？</p>
        <div style="display:flex; gap:16px; margin-top:8px;">
          <button class="btn-action" style="flex:1;" onclick="handleEigyoHai()">はい</button>
          <button class="btn-action" style="flex:1; background:linear-gradient(135deg,#999,#666); border-color:#ccc;"
            onclick="handleEigyoIie()">いいえ</button>
        </div>
      </div>`;

    case 'taiten_result': {
      const mochi    = Math.floor(game.mochiDama);
      const mochiYen = mochi * 4;
      const shuushi  = mochiYen - game.toushi;
      const shuushiColor = shuushi >= 0 ? '#2e9e5b' : '#d24141';
      const shuushiSign  = shuushi >= 0 ? '＋' : '';
      return `<div class="screen">
        <p style="font-size:24px; font-weight:bold; color:#666;">退店します</p>
        <div class="rush-result-box" style="max-width:320px;">
          <p class="rr-section" style="margin-bottom:8px;">収支発表</p>
          <div class="result-row">
            <span class="rr-label">総回転数</span>
            <span class="rr-val">${game.totalSpins.toLocaleString()}回</span>
          </div>
          <div class="result-row">
            <span class="rr-label">投資金額</span>
            <span class="rr-val" style="color:#d24141;">${game.toushi.toLocaleString()}円</span>
          </div>
          <div class="result-row">
            <span class="rr-label">持ち球換算</span>
            <span class="rr-val">${mochiYen.toLocaleString()}円</span>
          </div>
          <hr class="result-hr">
          <div class="result-row highlight">
            <span class="rr-label" style="font-weight:bold;">収支</span>
            <span class="rr-val" style="color:${shuushiColor}; font-size:22px;">
              ${shuushiSign}${shuushi.toLocaleString()}円
            </span>
          </div>
          <hr class="result-hr">
          <div class="result-row">
            <span class="rr-label">RUSH突入</span>
            <span class="rr-val">${game.normalHitCounts.rushEntry}回</span>
          </div>
          <div class="result-row">
            <span class="rr-label">単発</span>
            <span class="rr-val">${game.normalHitCounts.single}回</span>
          </div>
          <div class="result-row">
            <span class="rr-label">RUSH大当たり</span>
            <span class="rr-val">${game.totalRushHits}回</span>
          </div>
        </div>
        <button class="btn-action" onclick="resetGame()" style="margin-top:8px;">▶ 最初の画面に戻る</button>
      </div>`;
    }

    default:
      return `<div class="screen"><p>...</p></div>`;
  }
}

function renderRushStats() {
  const a     = game.allRushStats;
  const hits  = game.totalRushHits;
  const spins = a.rushTotalSpins;
  const prob  = hits > 0 && spins > 0
    ? '1/' + (spins / hits).toFixed(1)
    : '1/―';
  document.getElementById('rs-chain').textContent = hits + '回';
  document.getElementById('rs-prob').textContent  = prob;
  document.getElementById('rs-spins').textContent = spins + '回';
  document.getElementById('rs-big').textContent   = a.big + '回';
  document.getElementById('rs-mid').textContent   = a.mid + '回';
  document.getElementById('rs-small').textContent = a.small + '回';
}

function renderLog() {
  const el = document.getElementById('log-list');
  el.innerHTML = game.log.map(item =>
    `<div class="log-item ${item.type}">${item.text}</div>`
  ).join('');
}

render();

// ---- 高速消化：1回ずつ自動で高速消化（STの最初から残り10回までがちょうど3秒の速さ）----
// 残り回数は1回ずつ減っていく見た目。途中で当たれば当たり画面へ
const FAST_SKIP_STOP_AT = 10;
const FAST_SKIP_FULL_MS = 3000;
let fastSkipping = false;
// o = { remaining: () => 残り回数, stMax: ST回数, spin: () => 画面が変わったら true, toIdle: () => void,
//       stopAt: 止める残り回数（null なら止めない。既定 10）, spinMs: 1回あたりのミリ秒（省略時は stMax から計算） }
function runFastSkip(o) {
  const stopAt = o.stopAt === undefined ? FAST_SKIP_STOP_AT : o.stopAt;
  if (fastSkipping || (stopAt !== null && o.remaining() <= stopAt)) return;
  fastSkipping = true;
  const spinMs = o.spinMs || FAST_SKIP_FULL_MS / (o.stMax - (stopAt || 0));
  const screen = document.querySelector('#main-screen .screen');
  if (screen) screen.classList.add('fast-skipping');
  document.querySelectorAll('#main-screen button').forEach((b) => { b.disabled = true; });
  const numEl = document.getElementById('st-remaining-num');
  const start = performance.now();
  let done = 0;
  const tick = (now) => {
    const due = Math.floor((now - start) / spinMs) + 1;
    while (done < due) {
      done++;
      if (o.spin()) { fastSkipping = false; return; }
      if (numEl) numEl.textContent = o.remaining();
      if (stopAt !== null && o.remaining() <= stopAt) { fastSkipping = false; o.toIdle(); return; }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// コンプリート機能：差玉（実質）= 持ち玉 − 投資した玉
Complete.setup({
  getDiff: () => game.mochiDama - game.toushi / 4,
  onResult: () => handleTaiten(),
  adjust: n => { game.mochiDama -= n; render(); },
  onRestart: () => resetGame(),
});
