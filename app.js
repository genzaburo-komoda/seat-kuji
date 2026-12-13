'use strict';

/*
 * 席くじ — くじ引き＋指定席ハイブリッド
 *
 * 席の状態:
 *   free     … 空席（くじの対象）
 *   drawn    … くじで決定済み（グレーアウト）
 *   reserved … 指定席（くじで使わない番号）
 *
 * 「残り人数」= 参加人数 − くじで決定 − 指定席
 * 残り人数が 0 になるか、空席がなくなるとくじは終了。
 */

const STORAGE_KEY = 'seat-kuji-state-v1';
const $ = (id) => document.getElementById(id);

let state = null;
let reserveMode = false;
let rolling = false;

// ---------- 乱数（偏りのない整数） ----------
function randomInt(max) {
  // 0 <= n < max を一様に返す（rejection sampling）
  const range = 0x100000000;
  const limit = range - (range % max);
  const buf = new Uint32Array(1);
  let x;
  do {
    crypto.getRandomValues(buf);
    x = buf[0];
  } while (x >= limit);
  return x % max;
}

// ---------- 状態 ----------
function newState(rows, cols, seatCount, participants) {
  return {
    rows, cols, seatCount, participants,
    seats: Array.from({ length: seatCount }, () => ({ status: 'free', name: '' })),
    history: [],
    lastSeat: null,
  };
}

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) { /* 無視 */ }
}

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (s && Array.isArray(s.seats) && s.seats.length === s.seatCount) return s;
  } catch (_) { /* 無視 */ }
  return null;
}

function counts() {
  let drawn = 0, reserved = 0, free = 0;
  for (const s of state.seats) {
    if (s.status === 'drawn') drawn++;
    else if (s.status === 'reserved') reserved++;
    else free++;
  }
  const remainingPeople = Math.max(0, state.participants - drawn - reserved);
  return { drawn, reserved, free, remainingPeople };
}

function freeSeatIndexes() {
  const out = [];
  state.seats.forEach((s, i) => { if (s.status === 'free') out.push(i); });
  return out;
}

// ---------- 設定画面 ----------
function syncSetupDefaults(e) {
  const rows = parseInt($('rows').value, 10) || 0;
  const cols = parseInt($('cols').value, 10) || 0;
  const total = rows * cols;
  if (e && (e.target.id === 'rows' || e.target.id === 'cols')) {
    // 席配置を変えたら全席数・参加人数を n×m に合わせる
    $('seat-count').value = total;
    $('participants').value = total;
  } else if (e && e.target.id === 'seat-count') {
    $('participants').value = $('seat-count').value;
  }
}

function startFromSetup() {
  const rows = parseInt($('rows').value, 10);
  const cols = parseInt($('cols').value, 10);
  const seatCount = parseInt($('seat-count').value, 10);
  const participants = parseInt($('participants').value, 10);
  const err = $('setup-error');

  if (!(rows >= 1 && rows <= 50 && cols >= 1 && cols <= 50)) {
    err.textContent = '縦・横はそれぞれ 1〜50 の整数で指定してください。'; return;
  }
  if (!(seatCount >= 1 && seatCount <= rows * cols)) {
    err.textContent = `全席数は 1〜${rows * cols}（n×m）の範囲で指定してください。`; return;
  }
  if (!(participants >= 1 && participants <= seatCount)) {
    err.textContent = `参加人数は 1〜${seatCount}（全席数）の範囲で指定してください。`; return;
  }
  err.textContent = '';
  state = newState(rows, cols, seatCount, participants);
  save();
  showDrawScreen();
}

// ---------- くじ画面 ----------
function showDrawScreen() {
  $('setup-screen').hidden = true;
  $('draw-screen').hidden = false;
  setReserveMode(false);
  $('result-number').textContent = state.lastSeat != null ? state.lastSeat + 1 : '—';
  render();
}

function showSetupScreen() {
  $('draw-screen').hidden = true;
  $('setup-screen').hidden = false;
  $('resume-btn').hidden = !state;
}

function render() {
  const c = counts();
  $('stat-drawn').textContent = c.drawn;
  $('stat-reserved').textContent = c.reserved;
  $('stat-remaining-people').textContent = c.remainingPeople;
  $('stat-free').textContent = c.free;

  const finished = c.remainingPeople === 0 || c.free === 0;
  $('draw-btn').disabled = rolling || reserveMode || finished;
  $('undo-btn').disabled = rolling || state.history.length === 0;
  $('mode-btn').disabled = rolling;
  $('reset-btn').disabled = rolling;

  if (!rolling) {
    if (finished) {
      $('result-label').textContent = c.remainingPeople === 0
        ? '全員の席が決まりました！'
        : '空席がなくなりました。';
    } else if (state.history.length === 0) {
      $('result-label').textContent = 'ボタンを押してくじを引いてください';
    }
  }

  renderGrid();
  renderHistory();
}

function renderGrid() {
  const grid = $('grid');
  grid.style.gridTemplateColumns = `repeat(${state.cols}, minmax(2.2rem, 4.5rem))`;
  grid.classList.toggle('reserve-mode', reserveMode);
  grid.innerHTML = '';
  const cells = state.rows * state.cols;
  for (let i = 0; i < cells; i++) {
    const el = document.createElement('div');
    if (i >= state.seatCount) {
      el.className = 'seat none';
      grid.appendChild(el);
      continue;
    }
    const seat = state.seats[i];
    el.className = `seat ${seat.status}`;
    if (i === state.lastSeat && seat.status === 'drawn') el.classList.add('last');
    el.dataset.index = i;
    el.textContent = i + 1;
    if (seat.name) {
      const who = document.createElement('span');
      who.className = 'who';
      who.textContent = seat.name;
      el.appendChild(who);
    }
    const label = { free: '空席', drawn: 'くじで決定', reserved: '指定席' }[seat.status];
    el.title = `${i + 1}番：${label}${seat.name ? '（' + seat.name + '）' : ''}`;
    grid.appendChild(el);
  }
}

function renderHistory() {
  const ol = $('history');
  ol.innerHTML = '';
  state.history.forEach((h) => {
    const li = document.createElement('li');
    const tag = document.createElement('span');
    tag.className = `tag ${h.type}`;
    tag.textContent = { draw: 'くじ', reserve: '指定', unreserve: '指定解除' }[h.type];
    li.appendChild(tag);
    li.appendChild(document.createTextNode(
      `${h.seat + 1}番${h.name ? '：' + h.name : ''}`
    ));
    ol.appendChild(li);
  });
  ol.scrollTop = ol.scrollHeight;
}

function draw() {
  const pool = freeSeatIndexes();
  const c = counts();
  if (rolling || pool.length === 0 || c.remainingPeople === 0) return;

  const name = $('name-input').value.trim();
  const chosen = pool[randomInt(pool.length)];
  rolling = true;
  render();

  const num = $('result-number');
  num.classList.remove('pop');
  num.classList.add('rolling');
  $('result-label').textContent = '抽選中…';

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duration = reduceMotion ? 0 : 900;
  const start = performance.now();

  const tick = (now) => {
    if (now - start < duration) {
      num.textContent = pool[randomInt(pool.length)] + 1;
      setTimeout(() => requestAnimationFrame(tick), 50);
      return;
    }
    // 確定
    state.seats[chosen] = { status: 'drawn', name };
    state.lastSeat = chosen;
    state.history.push({ type: 'draw', seat: chosen, name });
    save();
    rolling = false;
    num.classList.remove('rolling');
    void num.offsetWidth; // アニメーション再始動
    num.classList.add('pop');
    num.textContent = chosen + 1;
    $('result-label').textContent = name ? `${name} さんは ${chosen + 1} 番の席です` : `${chosen + 1} 番の席です`;
    $('name-input').value = '';
    render();
    $('name-input').focus();
  };
  requestAnimationFrame(tick);
}

function setReserveMode(on) {
  reserveMode = on;
  const btn = $('mode-btn');
  btn.setAttribute('aria-pressed', String(on));
  btn.textContent = on ? '指定席の設定を終える' : '指定席を設定する';
  $('mode-hint').hidden = !on;
  if (state) render();
}

function onGridClick(e) {
  if (!reserveMode) return;
  const el = e.target.closest('.seat');
  if (!el || el.dataset.index === undefined) return;
  const i = parseInt(el.dataset.index, 10);
  const seat = state.seats[i];

  if (seat.status === 'free') {
    if (counts().remainingPeople === 0) {
      alert('残り人数が 0 のため、これ以上指定席を増やせません。');
      return;
    }
    const name = prompt(`${i + 1}番を指定席にします。座る人の名前（任意）：`, '');
    if (name === null) return; // キャンセル
    state.seats[i] = { status: 'reserved', name: name.trim() };
    state.history.push({ type: 'reserve', seat: i, name: name.trim() });
  } else if (seat.status === 'reserved') {
    if (!confirm(`${i + 1}番の指定席を解除して空席に戻しますか？`)) return;
    state.history.push({ type: 'unreserve', seat: i, name: seat.name });
    state.seats[i] = { status: 'free', name: '' };
  } else {
    return; // くじで決定済みの席は変更しない
  }
  save();
  render();
}

function undo() {
  const h = state.history.pop();
  if (!h) return;
  if (h.type === 'draw' || h.type === 'reserve') {
    state.seats[h.seat] = { status: 'free', name: '' };
  } else if (h.type === 'unreserve') {
    state.seats[h.seat] = { status: 'reserved', name: h.name };
  }
  // 直前に決定した席を更新
  const lastDraw = [...state.history].reverse().find((x) => x.type === 'draw');
  state.lastSeat = lastDraw ? lastDraw.seat : null;
  $('result-number').textContent = state.lastSeat != null ? state.lastSeat + 1 : '—';
  $('result-label').textContent = `${h.seat + 1}番の操作を取り消しました`;
  save();
  render();
}

function reset() {
  if (!confirm('すべての結果を消去して設定画面に戻りますか？')) return;
  localStorage.removeItem(STORAGE_KEY);
  $('rows').value = state.rows;
  $('cols').value = state.cols;
  $('seat-count').value = state.seatCount;
  $('participants').value = state.participants;
  state = null;
  showSetupScreen();
}

// ---------- 初期化 ----------
function init() {
  ['rows', 'cols', 'seat-count'].forEach((id) => $(id).addEventListener('input', syncSetupDefaults));
  $('start-btn').addEventListener('click', () => {
    if (state && !confirm('前回の結果を破棄して新しく始めますか？')) return;
    startFromSetup();
  });
  $('resume-btn').addEventListener('click', showDrawScreen);
  $('draw-btn').addEventListener('click', draw);
  $('name-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) draw(); });
  $('mode-btn').addEventListener('click', () => setReserveMode(!reserveMode));
  $('undo-btn').addEventListener('click', undo);
  $('reset-btn').addEventListener('click', reset);
  $('grid').addEventListener('click', onGridClick);

  state = load();
  if (state) {
    $('rows').value = state.rows;
    $('cols').value = state.cols;
    $('seat-count').value = state.seatCount;
    $('participants').value = state.participants;
  }
  $('resume-btn').hidden = !state;
}

init();
