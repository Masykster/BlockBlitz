import './styles/main.css';

import {
  BLITZ_INITIAL_SECONDS,
  BLOCK_COLORS,
  BOMB_DEFUSE_BONUS,
  GAME_MODES,
  GAME_MODE_LIST,
  GRAPHICS_OPTIONS,
  GRID_SIZE,
  INITIAL_BOOSTERS,
  MAX_BOOSTER_CHARGES,
  MAX_COMBO_GRACE_MOVES,
  THEMES,
} from './game/constants.js';
import {
  applyHammerBlast,
  calculateLineClearScore,
  canPieceFitAnywhere,
  canPieceFitAt,
  cloneBoard,
  cloneTrayPieces,
  createEmptyBoard,
  generateBalancedTray,
  hasAnyValidMove,
  rotateMatrixClockwise,
  simulateLinesToClear,
} from './game/logic.js';
import {
  addBlitzTime,
  getAdventureLevelConfig,
  maybeSpawnBomb,
  tickBombsOnBoard,
} from './game/modes.js';
import {
  clearModeSave,
  loadBestScores,
  loadModeSave,
  loadSettings,
  loadStats,
  recordAdventureProgress,
  recordGameStarted,
  recordLineClearStats,
  resetAllStats,
  saveModeSave,
  saveSettings,
  updateBestScore,
} from './game/storage.js';
import { SoundFX } from './game/sound.js';
import { haptics } from './game/haptics.js';
import { ParticleSystem } from './game/particles.js';
import { buildParticleAtlas, installBlockSkins } from './game/blockSkins.js';
import {
  animateEl,
  cancelCountUp,
  countUp,
  flashScreen,
  onReducedMotionChange,
  prefersReducedMotion,
  replayClass,
  richFx,
  setLowGfx,
} from './game/effects.js';
import { setupNativeBridge } from './game/native.js';

// Timing (ms). Input stays locked for CLEAR_LOCK_MS after a line clear, exactly as before.
const CLEAR_LOCK_MS = 295;
const LANDING_GLIDE_MS = 90;
const RETURN_FLIGHT_MS = 200;
const SCREEN_EXIT_MS = 160;
const SCREEN_ENTER_CLEANUP_MS = 1100;
const TRAY_STAGGER_MS = 70;
const TRAY_ANIM_CLASSES = ['tray-drop', 'tray-flip', 'tray-spin', 'tray-pop', 'tray-return', 'tray-dead'];

const BANNER_STYLES = {
  gold: { top: '#fff7c2', mid: '#ffd23f', bottom: '#ff8a1f', depth: '#6b3300' },
  aqua: { top: '#eafffb', mid: '#5eead4', bottom: '#3b82f6', depth: '#0b3a5c' },
  magenta: { top: '#ffe4f3', mid: '#f472b6', bottom: '#c026d3', depth: '#4a0d4f' },
};

let settings = loadSettings();
let bestScores = loadBestScores();
const sfx = new SoundFX(settings.soundEnabled);
haptics.setEnabled(settings.hapticsEnabled);

// Active session state
let currentScreen = 'menu'; // 'menu' | 'game'
let currentMode = 'classic';
let board = createEmptyBoard();
let trayPieces = [null, null, null];
let score = 0;
let displayedScore = 0;
let comboCount = 0;
let movesSinceLastClear = 0;
let movesCount = 0;
let currentLevel = 1;
let currentLevelTitle = '';
let targetLines = 4;
let linesClearedInRun = 0;
let timeLeft = BLITZ_INITIAL_SECONDS;
let rerollCharges = INITIAL_BOOSTERS.reroll;
let rotateCharges = INITIAL_BOOSTERS.rotate;
let hammerCharges = INITIAL_BOOSTERS.hammer;
let undoCharges = INITIAL_BOOSTERS.undo;
let undoSnapshot = null;

let isGameOver = false;
let isLevelComplete = false;
let isPaused = false;
let isClearing = false;
let isHammerTargeting = false;
let gameOverQueued = false;
let gameOverStarted = false;
let blitzIntervalId = null;
let resetStatsArmedTimeout = null;

// Drag, landing & render optimization state
let dragState = null;
let landingState = null;
let cachedBoardMetrics = null;
let snapRafId = null;
let tiltRafId = null;
let pendingDragCoords = null;
let scoreRafId = null;
let returnTimeoutId = null;
let returningSlotIndex = null;
let pendingClear = null;
let lastComboDisplayed = 0;
let lastBoosterCounts = null;
let screenSwapTimer = null;
let screenEnterCleanupTimer = null;
let sequenceTimers = [];
const modalCloseTimers = new WeakMap();
const lastCellSignatures = Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(''));
const lastCellBombs = Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(null));

// DOM References
const mainMenuScreen = document.getElementById('main-menu-screen');
const gameScreen = document.getElementById('game-screen');
const modeCardsContainer = document.getElementById('mode-cards-container');
const fxCanvas = document.getElementById('fx-canvas');
const fxFlashEl = document.getElementById('fx-flash');
const boardGridEl = document.getElementById('board-grid');
const boardContainerEl = document.getElementById('board-container');
const floatingUiEl = document.getElementById('floating-ui');
const hammerBannerEl = document.getElementById('hammer-banner');
const currentScoreEl = document.getElementById('current-score-el');
const bestScoreEl = document.getElementById('best-score-el');
const hudPillIcon = document.getElementById('hud-pill-icon');
const hudPillLabel = document.getElementById('hud-pill-label');
const modeStatusPill = document.getElementById('mode-status-pill');
const modeStatusIcon = document.getElementById('mode-status-icon');
const modeStatusText = document.getElementById('mode-status-text');
const comboBadgeEl = document.getElementById('combo-badge');
const comboCountEl = document.getElementById('combo-count');
const streakDotsEl = document.getElementById('streak-dots');
const dragProxyEl = document.getElementById('drag-proxy');
const dragProxyInnerEl = document.getElementById('drag-proxy-inner');
const pieceDockEl = document.getElementById('piece-dock');
const exitToastEl = document.getElementById('exit-toast');
const slotEls = [0, 1, 2].map((i) => document.getElementById(`slot-${i}`));

const rerollBtn = document.getElementById('reroll-btn');
const rotateBtn = document.getElementById('rotate-btn');
const hammerBtn = document.getElementById('hammer-btn');
const undoBtn = document.getElementById('undo-btn');
const rerollCountEl = document.getElementById('reroll-count');
const rotateCountEl = document.getElementById('rotate-count');
const hammerCountEl = document.getElementById('hammer-count');
const undoCountEl = document.getElementById('undo-count');

const pauseModal = document.getElementById('pause-modal');
const settingsModal = document.getElementById('settings-modal');
const statsModal = document.getElementById('stats-modal');
const levelClearModal = document.getElementById('level-clear-modal');
const gameOverModal = document.getElementById('game-over-modal');
const modalScoreEl = document.getElementById('modal-score');
const modalBestEl = document.getElementById('modal-best');
const newRecordBadgeEl = document.getElementById('new-record-badge');
const levelClearScoreEl = document.getElementById('level-clear-score');

const particles = new ParticleSystem(fxCanvas);
const cellElements = [];

/* ---------------------------------------------------------------------------
 * Timers: one-shot sequences (game over, level clear) and the pending end of a
 * line-clear / hammer animation, so restarts and menu exits can cancel them.
 * ------------------------------------------------------------------------- */

function scheduleSequence(fn, delayMs) {
  const id = setTimeout(() => {
    sequenceTimers = sequenceTimers.filter((t) => t !== id);
    fn();
  }, delayMs);
  sequenceTimers.push(id);
  return id;
}

function clearSequenceTimers() {
  sequenceTimers.forEach((id) => clearTimeout(id));
  sequenceTimers = [];
}

function setPendingClear(run, delayMs) {
  flushPendingClear();
  const entry = { run, id: null };
  entry.id = setTimeout(() => {
    if (pendingClear === entry) pendingClear = null;
    run();
  }, delayMs);
  pendingClear = entry;
}

// Finish the in-flight clear animation right now (keeps game state consistent).
function flushPendingClear() {
  if (!pendingClear) return;
  const { id, run } = pendingClear;
  clearTimeout(id);
  pendingClear = null;
  run();
}

// Drop the in-flight clear completely (the game is being thrown away).
function cancelPendingClear() {
  if (!pendingClear) return;
  clearTimeout(pendingClear.id);
  pendingClear = null;
  isClearing = false;
}

/* ---------------------------------------------------------------------------
 * Modals & screens
 * ------------------------------------------------------------------------- */

function setModalVisible(modalEl, visible, immediate = false) {
  if (!modalEl) return;
  const existingTimer = modalCloseTimers.get(modalEl);
  if (existingTimer) {
    clearTimeout(existingTimer);
    modalCloseTimers.delete(modalEl);
  }

  if (visible) {
    modalEl.classList.remove('hidden', 'modal-closing', 'pointer-events-none');
    modalEl.classList.add('flex', 'modal-open');
    return;
  }

  if (immediate || modalEl.classList.contains('hidden')) {
    modalEl.classList.add('hidden');
    modalEl.classList.remove('flex', 'modal-open', 'modal-closing', 'pointer-events-none');
    return;
  }

  modalEl.classList.remove('modal-open');
  modalEl.classList.add('modal-closing', 'pointer-events-none');
  const timer = setTimeout(() => {
    modalCloseTimers.delete(modalEl);
    modalEl.classList.add('hidden');
    modalEl.classList.remove('flex', 'modal-closing', 'pointer-events-none');
  }, 145);
  modalCloseTimers.set(modalEl, timer);
}

function isModalVisible(modalEl) {
  return (
    modalEl &&
    !modalEl.classList.contains('hidden') &&
    !modalEl.classList.contains('modal-closing')
  );
}

/**
 * Swap screens: the outgoing screen fades/shrinks out, then the incoming one plays its
 * staggered entrance (header drops in, board rises in 3D, tray pieces fall in).
 */
function setScreen(targetEl, otherEl) {
  if (screenSwapTimer !== null) {
    clearTimeout(screenSwapTimer);
    screenSwapTimer = null;
  }
  if (screenEnterCleanupTimer !== null) {
    clearTimeout(screenEnterCleanupTimer);
    screenEnterCleanupTimer = null;
  }
  document.body.classList.toggle('in-game', targetEl === gameScreen);

  const reveal = () => {
    screenSwapTimer = null;
    otherEl.classList.add('hidden');
    otherEl.classList.remove('flex', 'screen-exit', 'screen-enter');
    const wasVisible = !targetEl.classList.contains('hidden');
    targetEl.classList.remove('hidden', 'screen-exit', 'screen-enter');
    targetEl.classList.add('flex');
    if (wasVisible) {
      // Same screen again (e.g. restart): flush so the entrance replays
      void targetEl.offsetWidth;
    }
    targetEl.classList.add('screen-enter');
    screenEnterCleanupTimer = setTimeout(() => {
      screenEnterCleanupTimer = null;
      targetEl.classList.remove('screen-enter');
    }, SCREEN_ENTER_CLEANUP_MS);
  };

  const outgoingVisible = !otherEl.classList.contains('hidden');
  if (outgoingVisible && richFx()) {
    otherEl.classList.add('screen-exit');
    screenSwapTimer = setTimeout(reveal, SCREEN_EXIT_MS);
  } else {
    reveal();
  }
}

/* ---------------------------------------------------------------------------
 * Settings UI
 * ------------------------------------------------------------------------- */

function applyTheme(themeId) {
  const validTheme = THEMES[themeId] ? themeId : 'classic';
  document.body.dataset.theme = validTheme;
  settings.theme = validTheme;
  saveSettings(settings);
  renderThemeOptions();
}

function syncSoundUI() {
  sfx.setEnabled(settings.soundEnabled);
  document.querySelectorAll('.sound-icon').forEach((icon) => {
    icon.className = settings.soundEnabled
      ? 'sound-icon fa-solid fa-volume-high'
      : 'sound-icon fa-solid fa-volume-xmark';
  });

  const pill = document.getElementById('setting-sound-pill');
  if (pill) {
    pill.textContent = settings.soundEnabled ? 'ON' : 'OFF';
    pill.className = settings.soundEnabled
      ? 'px-3 py-1 rounded-full text-xs font-extrabold bg-emerald-500 text-white'
      : 'px-3 py-1 rounded-full text-xs font-extrabold bg-slate-600 text-slate-200';
  }
}

function syncHapticsUI() {
  haptics.setEnabled(settings.hapticsEnabled);
  const pill = document.getElementById('setting-haptics-pill');
  if (pill) {
    pill.textContent = settings.hapticsEnabled ? 'ON' : 'OFF';
    pill.className = settings.hapticsEnabled
      ? 'px-3 py-1 rounded-full text-xs font-extrabold bg-emerald-500 text-white'
      : 'px-3 py-1 rounded-full text-xs font-extrabold bg-slate-600 text-slate-200';
  }
}

function syncGraphicsUI() {
  const low = settings.graphics === 'low';
  document.body.classList.toggle('gfx-low', low);
  setLowGfx(low);
  particles.setLowQuality(low);
  particles.setEnabled(!prefersReducedMotion());

  const pill = document.getElementById('setting-graphics-pill');
  if (pill) {
    const option = GRAPHICS_OPTIONS[settings.graphics] || GRAPHICS_OPTIONS.high;
    pill.textContent = option.label;
    pill.className = low
      ? 'px-3 py-1 rounded-full text-xs font-extrabold bg-sky-600 text-white'
      : 'px-3 py-1 rounded-full text-xs font-extrabold bg-emerald-500 text-white';
  }
}

function renderThemeOptions() {
  const grid = document.getElementById('theme-options-grid');
  if (!grid) return;
  grid.innerHTML = '';

  Object.values(THEMES).forEach((theme) => {
    const active = settings.theme === theme.id;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `rounded-xl p-2 border-2 flex flex-col items-center gap-1.5 transition-transform ${
      active ? 'border-amber-400 bg-white/10 scale-[1.03]' : 'border-white/10 bg-black/20'
    }`;

    const swatch = document.createElement('span');
    swatch.className = 'w-7 h-7 rounded-lg border border-white/30 shadow';
    swatch.style.backgroundColor = theme.preview;

    const label = document.createElement('span');
    label.className = 'text-[10px] font-bold text-white leading-tight text-center';
    label.textContent = theme.label;

    btn.appendChild(swatch);
    btn.appendChild(label);
    btn.addEventListener('click', () => {
      sfx.pickup();
      haptics.pickup();
      applyTheme(theme.id);
    });
    grid.appendChild(btn);
  });
}

function persistCurrentState() {
  if (currentScreen !== 'game') return;
  saveModeSave(currentMode, {
    mode: currentMode,
    board,
    trayPieces,
    score,
    comboCount,
    movesSinceLastClear,
    movesCount,
    level: currentLevel,
    targetLines,
    linesClearedInRun,
    timeLeft,
    rerollCharges,
    rotateCharges,
    hammerCharges,
    undoCharges,
    isGameOver,
    isLevelComplete,
  });
}

function buildBoardDOM() {
  boardGridEl.innerHTML = '';
  cellElements.length = 0;

  for (let r = 0; r < GRID_SIZE; r++) {
    const rowEls = [];
    for (let c = 0; c < GRID_SIZE; c++) {
      const cell = document.createElement('div');
      cell.className = 'grid-cell';
      cell.dataset.r = String(r);
      cell.dataset.c = String(c);
      cell.addEventListener('click', () => onBoardCellTapped(r, c));
      boardGridEl.appendChild(cell);
      rowEls.push(cell);
      lastCellSignatures[r][c] = 'grid-cell';
      lastCellBombs[r][c] = null;
    }
    cellElements.push(rowEls);
  }
}

/* ---------------------------------------------------------------------------
 * Main menu
 * ------------------------------------------------------------------------- */

function showMainMenu() {
  finishLandingNow();
  flushPendingClear();
  if (currentScreen === 'game') {
    persistCurrentState();
  }
  clearSequenceTimers();
  stopBlitzTimer();
  cancelDragIfActive();
  setHammerTargeting(false);

  currentScreen = 'menu';
  setModalVisible(pauseModal, false, true);
  setModalVisible(gameOverModal, false, true);
  setModalVisible(levelClearModal, false, true);

  setScreen(mainMenuScreen, gameScreen);
  renderMainMenuCards();
}

function renderMainMenuCards() {
  bestScores = loadBestScores();
  const stats = loadStats();
  modeCardsContainer.innerHTML = '';

  GAME_MODE_LIST.forEach((mode, idx) => {
    const saved = loadModeSave(mode.id);
    const hasContinuableSave = Boolean(saved && !saved.isGameOver && !saved.isLevelComplete);

    const card = document.createElement('div');
    card.className =
      'mode-card menu-card-enter theme-panel border-2 rounded-2xl p-3.5 flex flex-col justify-between gap-2.5';
    card.style.animationDelay = `${110 + idx * 65}ms`;

    const topRow = document.createElement('div');
    topRow.className = 'flex items-start justify-between gap-2.5';

    const infoWrap = document.createElement('div');
    infoWrap.className = 'flex items-center gap-3 min-w-0';

    const iconBox = document.createElement('div');
    iconBox.className = `icon-gloss w-11 h-11 shrink-0 rounded-2xl bg-gradient-to-br ${mode.accent} flex items-center justify-center text-white text-lg`;
    const iconEl = document.createElement('i');
    iconEl.className = `${mode.icon} relative drop-shadow`;
    iconBox.appendChild(iconEl);

    const textWrap = document.createElement('div');
    textWrap.className = 'min-w-0';
    const titleEl = document.createElement('h3');
    titleEl.className = 'text-base font-extrabold text-white leading-tight';
    titleEl.textContent = mode.label;
    const descEl = document.createElement('p');
    descEl.className = 'text-[11px] text-blue-200/75 leading-snug mt-0.5';
    descEl.textContent = mode.desc;
    textWrap.appendChild(titleEl);
    textWrap.appendChild(descEl);

    infoWrap.appendChild(iconBox);
    infoWrap.appendChild(textWrap);

    const badge = document.createElement('div');
    badge.className = 'shrink-0 bg-black/30 border border-white/10 rounded-xl px-2.5 py-1 text-right';
    const badgeLabel = document.createElement('div');
    badgeLabel.className = 'text-[9px] uppercase font-bold text-amber-300/80 leading-none';
    badgeLabel.textContent = mode.id === 'adventure' ? 'Stage' : 'Terbaik';
    const badgeVal = document.createElement('div');
    badgeVal.className = 'text-sm font-extrabold text-amber-300 leading-tight';
    badgeVal.textContent =
      mode.id === 'adventure'
        ? `Lv ${stats.highestAdventureLevel}`
        : (bestScores[mode.id] || 0).toLocaleString('id-ID');
    badge.appendChild(badgeLabel);
    badge.appendChild(badgeVal);

    topRow.appendChild(infoWrap);
    topRow.appendChild(badge);

    const btnRow = document.createElement('div');
    btnRow.className = 'flex items-center gap-2';

    if (hasContinuableSave) {
      const contBtn = document.createElement('button');
      contBtn.type = 'button';
      contBtn.className = 'btn-3d flex-1 py-2 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-500 text-white text-xs font-extrabold border border-white/25 flex items-center justify-center gap-1.5';
      contBtn.innerHTML = '<i class="fa-solid fa-play text-[10px]"></i><span>Lanjutkan</span>';
      contBtn.addEventListener('click', () => {
        sfx.pickup();
        haptics.pickup();
        startModeGame(mode.id, true);
      });
      btnRow.appendChild(contBtn);
    }

    const newBtn = document.createElement('button');
    newBtn.type = 'button';
    newBtn.className = hasContinuableSave
      ? 'btn-3d px-3.5 py-2 rounded-xl theme-btn border text-white text-xs font-bold'
      : `btn-3d flex-1 py-2 rounded-xl bg-gradient-to-r ${mode.accent} text-white text-xs font-extrabold border border-white/25 flex items-center justify-center gap-1.5`;
    newBtn.innerHTML = hasContinuableSave
      ? '<span>Baru</span>'
      : '<i class="fa-solid fa-play text-[10px]"></i><span>Mainkan</span>';
    newBtn.addEventListener('click', () => {
      sfx.pickup();
      haptics.pickup();
      startModeGame(mode.id, false);
    });
    btnRow.appendChild(newBtn);

    card.appendChild(topRow);
    card.appendChild(btnRow);
    modeCardsContainer.appendChild(card);
  });
}

/* ---------------------------------------------------------------------------
 * Mode HUD & timers
 * ------------------------------------------------------------------------- */

function stopBlitzTimer() {
  if (blitzIntervalId !== null) {
    clearInterval(blitzIntervalId);
    blitzIntervalId = null;
  }
}

function startBlitzTimerIfNeeded() {
  stopBlitzTimer();
  if (currentMode !== 'blitz') return;

  blitzIntervalId = setInterval(() => {
    if (
      currentScreen !== 'game' ||
      isPaused ||
      isGameOver ||
      isLevelComplete ||
      isModalVisible(settingsModal) ||
      isModalVisible(statsModal)
    ) {
      return;
    }

    timeLeft = Math.max(0, timeLeft - 1);
    updateModeHUD();
    if (timeLeft <= 0) {
      // A piece already released before the buzzer still counts (and may buy time).
      finishLandingNow();
      if (timeLeft > 0 || isGameOver) return;
      stopBlitzTimer();
      cancelDragIfActive();
      beginGameOver('WAKTU HABIS!', 'Waktu Time Blitz telah berakhir.', 'fa-solid fa-stopwatch');
    }
  }, 1000);
}

function formatTimer(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function updateModeHUD() {
  bestScores = loadBestScores();
  let urgent = false;

  if (currentMode === 'adventure') {
    hudPillIcon.className = 'fa-solid fa-compass text-emerald-400 text-base shrink-0';
    hudPillLabel.textContent = 'Petualangan';
    bestScoreEl.textContent = `Stage ${currentLevel}`;
    bestScoreEl.className = 'text-base sm:text-lg font-extrabold text-emerald-300 leading-tight';

    modeStatusPill.classList.remove('hidden', 'border-rose-400', 'text-rose-200');
    modeStatusPill.classList.add('flex');
    modeStatusIcon.className = 'fa-solid fa-bullseye text-emerald-300';
    const stagePrefix = currentLevelTitle ? `${currentLevelTitle} • ` : '';
    modeStatusText.textContent = `${stagePrefix}${Math.min(linesClearedInRun, targetLines)}/${targetLines} Baris`;
  } else {
    hudPillIcon.className = 'fa-solid fa-crown text-amber-400 text-base shrink-0';
    hudPillLabel.textContent = 'Terbaik';
    bestScoreEl.textContent = (bestScores[currentMode] || 0).toLocaleString('id-ID');
    bestScoreEl.className = 'text-base sm:text-lg font-extrabold text-amber-400 leading-tight';

    if (currentMode === 'blitz') {
      modeStatusPill.classList.remove('hidden');
      modeStatusPill.classList.add('flex');
      modeStatusIcon.className = 'fa-solid fa-stopwatch text-amber-300';
      modeStatusText.textContent = formatTimer(timeLeft);
      if (timeLeft <= 15) {
        modeStatusPill.classList.add('border-rose-400', 'text-rose-200');
      } else {
        modeStatusPill.classList.remove('border-rose-400', 'text-rose-200');
      }
      urgent = timeLeft <= 10 && timeLeft > 0 && !isGameOver;
    } else if (currentMode === 'bomb') {
      let bombs = 0;
      let minBomb = Infinity;
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          const b = board[r][c]?.bomb;
          if (typeof b === 'number') {
            bombs++;
            if (b < minBomb) minBomb = b;
          }
        }
      }
      modeStatusPill.classList.remove('hidden');
      modeStatusPill.classList.add('flex');
      modeStatusIcon.className = 'fa-solid fa-bomb text-rose-400';
      modeStatusText.textContent = bombs > 0 ? `Bom: ${bombs} (Min ${minBomb})` : 'Bom Aman';
      if (minBomb <= 3) {
        modeStatusPill.classList.add('border-rose-400', 'text-rose-200');
      } else {
        modeStatusPill.classList.remove('border-rose-400', 'text-rose-200');
      }
      urgent = minBomb <= 2 && !isGameOver;
    } else {
      modeStatusPill.classList.add('hidden');
      modeStatusPill.classList.remove('flex');
    }
  }

  modeStatusPill.classList.toggle('timer-urgent', urgent);
}

/* ---------------------------------------------------------------------------
 * Game start
 * ------------------------------------------------------------------------- */

function startModeGame(modeId, continueSaved = false, explicitAdventureLevel = null) {
  finishLandingNow();
  cancelPendingClear();
  clearSequenceTimers();
  stopBlitzTimer();
  cancelDragIfActive();
  setHammerTargeting(false);
  cancelCountUp(modalScoreEl);
  cancelCountUp(levelClearScoreEl);

  currentMode = GAME_MODES[modeId] ? modeId : 'classic';
  currentScreen = 'game';
  setScreen(gameScreen, mainMenuScreen);

  setModalVisible(pauseModal, false, true);
  setModalVisible(gameOverModal, false, true);
  setModalVisible(levelClearModal, false, true);

  isPaused = false;
  isClearing = false;
  gameOverQueued = false;
  gameOverStarted = false;
  undoSnapshot = null;
  floatingUiEl.innerHTML = '';
  particles.clearAll();

  const saved = continueSaved ? loadModeSave(currentMode) : null;
  if (saved && !saved.isGameOver && !saved.isLevelComplete) {
    board = saved.board;
    trayPieces = saved.trayPieces;
    score = saved.score;
    displayedScore = saved.score;
    comboCount = saved.comboCount;
    movesSinceLastClear = saved.movesSinceLastClear;
    movesCount = saved.movesCount;
    currentLevel = saved.level;
    currentLevelTitle =
      currentMode === 'adventure' ? getAdventureLevelConfig(currentLevel).title : '';
    targetLines = saved.targetLines;
    linesClearedInRun = saved.linesClearedInRun;
    timeLeft = saved.timeLeft;
    rerollCharges = saved.rerollCharges;
    rotateCharges = saved.rotateCharges;
    hammerCharges = saved.hammerCharges;
    undoCharges = saved.undoCharges;
    isGameOver = false;
    isLevelComplete = false;
    if (trayPieces.every((p) => p === null)) {
      trayPieces = generateBalancedTray(board);
    }
  } else {
    recordGameStarted();
    score = 0;
    displayedScore = 0;
    comboCount = 0;
    movesSinceLastClear = 0;
    movesCount = 0;
    linesClearedInRun = 0;
    timeLeft = BLITZ_INITIAL_SECONDS;
    rerollCharges = INITIAL_BOOSTERS.reroll;
    rotateCharges = INITIAL_BOOSTERS.rotate;
    hammerCharges = INITIAL_BOOSTERS.hammer;
    undoCharges = INITIAL_BOOSTERS.undo;
    isGameOver = false;
    isLevelComplete = false;

    if (currentMode === 'adventure') {
      const stats = loadStats();
      const targetStage = explicitAdventureLevel || stats.highestAdventureLevel || 1;
      const cfg = getAdventureLevelConfig(targetStage);
      currentLevel = cfg.level;
      currentLevelTitle = cfg.title;
      targetLines = cfg.targetLines;
      board = cfg.board;
    } else {
      currentLevel = 1;
      currentLevelTitle = '';
      targetLines = 4;
      board = createEmptyBoard();
    }

    trayPieces = generateBalancedTray(board);
  }

  if (scoreRafId !== null) {
    cancelAnimationFrame(scoreRafId);
    scoreRafId = null;
  }
  currentScoreEl.textContent = score.toLocaleString('id-ID');
  updateModeHUD();
  updateComboUI();
  updateBoostersUI({ silent: true });
  invalidateBoardDiffCache();
  renderBoard(null);
  playBoardIntro();
  renderTray('drop', { baseDelay: 280 });
  persistCurrentState();
  startBlitzTimerIfNeeded();
  checkGameOverState();
}

// Blocks already on the board (Continue / Adventure presets) drop in as a wave.
function playBoardIntro() {
  if (!richFx()) return;
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      if (!board[r][c]) continue;
      const el = cellElements[r][c];
      el.style.animationDelay = `${170 + r * 34 + c * 10}ms`;
      el.classList.add('cell-intro');
      lastCellSignatures[r][c] = '';
    }
  }
}

function invalidateBoardDiffCache() {
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      lastCellSignatures[r][c] = '';
      // undefined = "unknown": forces the next render to rewrite the badge, so a
      // bomb left over from the previous game can never linger on an empty cell.
      lastCellBombs[r][c] = undefined;
    }
  }
}

/* ---------------------------------------------------------------------------
 * Board & tray rendering
 * ------------------------------------------------------------------------- */

function renderBoard(previewData = null) {
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      const el = cellElements[r][c];
      const cellState = board[r][c];
      const isWillClear =
        previewData && (previewData.clearingRows.has(r) || previewData.clearingCols.has(c));

      let nextClass = 'grid-cell';
      let bombVal = null;

      if (cellState) {
        nextClass = `grid-cell jewel-block ${cellState.cls}`;
        if (isWillClear) nextClass += ' will-clear';
        if (typeof cellState.bomb === 'number') {
          bombVal = cellState.bomb;
          nextClass += cellState.bomb <= 3 ? ' bomb-cell bomb-urgent' : ' bomb-cell';
        }
      } else if (previewData) {
        const pr = r - previewData.r;
        const pc = c - previewData.c;
        if (
          pr >= 0 &&
          pr < previewData.piece.matrix.length &&
          pc >= 0 &&
          pc < previewData.piece.matrix[0].length &&
          previewData.piece.matrix[pr][pc] === 1
        ) {
          nextClass = `grid-cell jewel-block ${previewData.piece.color.cls} ${
            isWillClear ? 'will-clear' : 'ghost-preview'
          }`;
        }
      }

      if (nextClass !== lastCellSignatures[r][c]) {
        el.style.animationDelay = '';
        el.className = nextClass;
        lastCellSignatures[r][c] = nextClass;
      }

      if (bombVal !== lastCellBombs[r][c]) {
        lastCellBombs[r][c] = bombVal;
        if (bombVal === null) {
          el.textContent = '';
        } else {
          el.innerHTML = `<span class="bomb-badge"><span class="bomb-orb"><span class="bomb-fuse"></span><span class="bomb-num">${bombVal}</span></span></span>`;
        }
      }
    }
  }
}

/**
 * Viewport rect of a board cell, from one bounding-rect read plus layout offsets
 * (follows the board while it shakes, without forcing a layout per cell).
 */
function getCellRectFn() {
  const gridRect = boardGridEl.getBoundingClientRect();
  const layoutWidth = boardGridEl.offsetWidth || gridRect.width || 1;
  const scale = gridRect.width / layoutWidth || 1;
  // All layout reads happen here, once. The returned function is pure arithmetic, so callers
  // can interleave it with class/style writes without forcing a layout per cell.
  const m = getBoardLayerMetrics();
  const originX = gridRect.left + (m.x0 - m.gridLeft) * scale;
  const originY = gridRect.top + (m.y0 - m.gridTop) * scale;
  const stepX = m.stepX * scale;
  const stepY = m.stepY * scale;
  const width = m.cellW * scale;
  const height = m.cellH * scale;
  return (r, c) => ({
    left: originX + c * stepX,
    top: originY + r * stepY,
    width,
    height,
  });
}

/**
 * One batch of layout reads describing the board grid in #floating-ui space (the board
 * frame's padding box). Cells sit on a uniform grid, so any cell is x0 + c * stepX.
 * Read this before writing classes in a frame to avoid forced synchronous layouts.
 */
function getBoardLayerMetrics() {
  const first = cellElements[0][0];
  const last = cellElements[GRID_SIZE - 1][GRID_SIZE - 1];
  const p0 = cellPosInGrid(first);
  const pN = cellPosInGrid(last);
  const gridLeft = boardGridEl.offsetLeft;
  const gridTop = boardGridEl.offsetTop;
  return {
    layerWidth: boardContainerEl.clientWidth,
    layerHeight: boardContainerEl.clientHeight,
    gridLeft,
    gridTop,
    gridWidth: boardGridEl.offsetWidth,
    gridHeight: boardGridEl.offsetHeight,
    cellW: first.offsetWidth,
    cellH: first.offsetHeight,
    stepX: (pN.x - p0.x) / (GRID_SIZE - 1),
    stepY: (pN.y - p0.y) / (GRID_SIZE - 1),
    x0: gridLeft + p0.x,
    y0: gridTop + p0.y,
  };
}

/**
 * Cell offset relative to #board-grid. The grid's `contain: layout` makes it the cells'
 * offsetParent (Chrome/WebView), so offsetLeft/Top are usually grid-relative already;
 * the fallback keeps this right if that containment is ever removed.
 */
function cellPosInGrid(el) {
  if (el.offsetParent === boardGridEl) {
    return { x: el.offsetLeft, y: el.offsetTop };
  }
  return { x: el.offsetLeft - boardGridEl.offsetLeft, y: el.offsetTop - boardGridEl.offsetTop };
}

function bumpScore(big) {
  if (big) {
    animateEl(
      currentScoreEl,
      [
        { transform: 'scale(1)', color: '#ffffff' },
        { transform: 'scale(1.24)', color: '#ffe27a', offset: 0.25 },
        { transform: 'scale(0.97)', color: '#fff3c0', offset: 0.6 },
        { transform: 'scale(1)', color: '#ffffff' },
      ],
      { duration: 560, easing: 'ease-out' }
    );
  } else {
    animateEl(
      currentScoreEl,
      [
        { transform: 'scale(1)' },
        { transform: 'scale(1.12)', offset: 0.35 },
        { transform: 'scale(1)' },
      ],
      { duration: 300, easing: 'ease-out' }
    );
  }
}

function addScore(points, { big = false } = {}) {
  score += points;
  const best = updateBestScore(currentMode, score);
  bestScores[currentMode] = best;
  if (currentMode !== 'adventure') {
    bestScoreEl.textContent = best.toLocaleString('id-ID');
  }

  bumpScore(big);

  if (scoreRafId !== null) return;

  const animateStep = () => {
    if (displayedScore < score) {
      const diff = score - displayedScore;
      const step = Math.max(1, Math.ceil(diff * 0.28));
      displayedScore = Math.min(score, displayedScore + step);
      currentScoreEl.textContent = displayedScore.toLocaleString('id-ID');
      scoreRafId = requestAnimationFrame(animateStep);
    } else {
      displayedScore = score;
      currentScoreEl.textContent = displayedScore.toLocaleString('id-ID');
      scoreRafId = null;
    }
  };
  scoreRafId = requestAnimationFrame(animateStep);
}

function spawnNewTray(animation = 'drop') {
  trayPieces = generateBalancedTray(board);
  renderTray(animation);
  persistCurrentState();
  checkGameOverState();
}

/**
 * Render the 3 tray slots. `animation`: 'drop' (new pieces fall in), 'flip' (reroll),
 * 'spin' (rotate booster), 'pop' (undo) or null.
 */
function renderTray(animation = null, { baseDelay = 0, slots = null } = {}) {
  const animClass = animation ? `tray-${animation}` : null;
  const toAnimate = [];

  for (let i = 0; i < 3; i++) {
    const slotEl = slotEls[i];
    slotEl.innerHTML = '';
    slotEl.style.opacity =
      (dragState && dragState.slotIndex === i) ||
      returningSlotIndex === i ||
      (landingState && landingState.slotIndex === i)
        ? '0'
        : '1';
    slotEl.style.animationDelay = '';
    slotEl.classList.remove('unplaceable', ...TRAY_ANIM_CLASSES);

    const piece = trayPieces[i];
    if (!piece) continue;

    if (animClass && (!slots || slots.includes(i))) {
      toAnimate.push({ slotEl, delayMs: baseDelay + toAnimate.length * TRAY_STAGGER_MS });
    }

    if (!canPieceFitAnywhere(board, piece)) {
      slotEl.classList.add('unplaceable');
    }

    const rows = piece.matrix.length;
    const cols = piece.matrix[0].length;
    const maxDim = Math.max(rows, cols);
    const cellSize = maxDim >= 5 ? 15 : maxDim === 4 ? 18 : 21;

    const pieceGrid = document.createElement('div');
    pieceGrid.style.display = 'grid';
    pieceGrid.style.gridTemplateRows = `repeat(${rows}, ${cellSize}px)`;
    pieceGrid.style.gridTemplateColumns = `repeat(${cols}, ${cellSize}px)`;
    pieceGrid.style.gap = '2px';

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = document.createElement('div');
        if (piece.matrix[r][c] === 1) {
          cell.className = `jewel-block ${piece.color.cls}`;
        }
        pieceGrid.appendChild(cell);
      }
    }
    slotEl.appendChild(pieceGrid);
  }

  if (toAnimate.length > 0) {
    // One style flush so classes removed above can restart when re-added
    void pieceDockEl.offsetWidth;
    for (const { slotEl, delayMs } of toAnimate) {
      slotEl.style.animationDelay = `${delayMs}ms`;
      slotEl.classList.add(animClass);
    }
  }
}

/**
 * Board geometry in viewport space for drag snapping. Uses the layout offset chain, which
 * ignores CSS transforms, so snapping stays exact while the screen-entrance / shake
 * animations transform the board. Recomputed at the start of every drag.
 */
function computeBoardMetrics() {
  let left = 0;
  let top = 0;
  let node = boardGridEl;
  while (node) {
    left += node.offsetLeft;
    top += node.offsetTop;
    const parent = node.offsetParent;
    if (parent) {
      left += parent.clientLeft;
      top += parent.clientTop;
    }
    node = parent;
  }
  left -= window.scrollX || 0;
  top -= window.scrollY || 0;

  const width = boardGridEl.offsetWidth > 0 ? boardGridEl.offsetWidth : 320;
  const height = boardGridEl.offsetHeight > 0 ? boardGridEl.offsetHeight : width;
  const firstCell = cellElements[0]?.[0];
  const cellSize =
    firstCell && firstCell.offsetWidth > 0 ? firstCell.offsetWidth : width / GRID_SIZE - 4;
  const gap = Math.max(0, (width - cellSize * GRID_SIZE) / (GRID_SIZE - 1));
  const cellStep = cellSize + gap;
  return {
    rect: { left, top, right: left + width, bottom: top + height, width, height },
    cellStep,
    cellSize,
    gap,
  };
}

/* ---------------------------------------------------------------------------
 * Drag & drop
 * ------------------------------------------------------------------------- */

function resetDragProxy() {
  dragProxyEl.classList.remove('is-returning', 'is-landing');
  dragProxyEl.style.display = 'none';
  dragProxyEl.style.opacity = '1';
  dragProxyEl.style.transform = 'translate3d(-9999px, -9999px, 0)';
}

function cancelReturnAnimation() {
  if (returnTimeoutId !== null) {
    clearTimeout(returnTimeoutId);
    returnTimeoutId = null;
  }
  if (returningSlotIndex !== null) {
    const prevSlot = slotEls[returningSlotIndex];
    if (prevSlot) prevSlot.style.opacity = '1';
    returningSlotIndex = null;
  }
  dragProxyEl.classList.remove('is-returning');
  dragProxyEl.style.opacity = '1';
}

function stopTiltLoop() {
  if (tiltRafId !== null) {
    cancelAnimationFrame(tiltRafId);
    tiltRafId = null;
  }
}

function cancelDragIfActive() {
  finishLandingNow();
  cancelReturnAnimation();
  stopTiltLoop();
  if (snapRafId !== null) {
    cancelAnimationFrame(snapRafId);
    snapRafId = null;
  }
  pendingDragCoords = null;
  if (dragState) {
    const slotEl = slotEls[dragState.slotIndex];
    if (slotEl) slotEl.style.opacity = '1';
    dragState = null;
    renderBoard(null);
  }
  resetDragProxy();
}

function applyProxyTransform() {
  if (!dragState) return;
  const { leftX, topY, tilt } = dragState;
  const rotate = Math.abs(tilt) > 0.05 ? ` rotate(${tilt.toFixed(2)}deg)` : '';
  dragProxyEl.style.transform = `translate3d(${leftX}px, ${topY}px, 0)${rotate}`;
}

// Lean the held piece a few degrees in the direction it is being swung.
function startTiltLoop() {
  if (!richFx() || tiltRafId !== null) return;
  const step = () => {
    tiltRafId = null;
    if (!dragState) return;
    const ds = dragState;
    ds.velX *= 0.8;
    const target = Math.max(-5, Math.min(5, ds.velX * 0.6));
    ds.tilt += (target - ds.tilt) * 0.3;
    applyProxyTransform();
    tiltRafId = requestAnimationFrame(step);
  };
  tiltRafId = requestAnimationFrame(step);
}

function startDrag(slotIndex, clientX, clientY, isTouch, touchId = null) {
  if (currentScreen !== 'game' || dragState) return;
  // Touching the tray while a piece is still gliding in lands it immediately
  finishLandingNow();
  if (isClearing || isGameOver || isLevelComplete || isPaused || isHammerTargeting) {
    return;
  }

  const piece = trayPieces[slotIndex];
  if (!piece) return;

  cancelReturnAnimation();
  sfx.pickup();
  haptics.pickup();

  cachedBoardMetrics = computeBoardMetrics();
  const { cellStep, cellSize, gap } = cachedBoardMetrics;
  const rows = piece.matrix.length;
  const cols = piece.matrix[0].length;

  const frag = document.createDocumentFragment();
  dragProxyInnerEl.innerHTML = '';
  dragProxyInnerEl.classList.add('is-picking');
  dragProxyInnerEl.style.display = 'grid';
  dragProxyInnerEl.style.gridTemplateRows = `repeat(${rows}, ${cellSize}px)`;
  dragProxyInnerEl.style.gridTemplateColumns = `repeat(${cols}, ${cellSize}px)`;
  dragProxyInnerEl.style.gap = `${gap}px`;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cell = document.createElement('div');
      if (piece.matrix[r][c] === 1) {
        cell.className = `jewel-block ${piece.color.cls}`;
      }
      frag.appendChild(cell);
    }
  }
  dragProxyInnerEl.appendChild(frag);
  dragProxyEl.classList.remove('is-returning', 'is-landing');
  dragProxyEl.style.opacity = '1';
  dragProxyEl.style.display = 'block';

  const proxyWidth = cols * cellSize + Math.max(0, cols - 1) * gap;
  const proxyHeight = rows * cellSize + Math.max(0, rows - 1) * gap;

  slotEls[slotIndex].style.opacity = '0';

  dragState = {
    slotIndex,
    piece,
    proxyWidth,
    proxyHeight,
    cellStep,
    isTouch,
    touchId,
    targetR: null,
    targetC: null,
    leftX: 0,
    topY: 0,
    lastLeft: null,
    velX: 0,
    tilt: 0,
  };

  moveDrag(clientX, clientY);
  startTiltLoop();
  requestAnimationFrame(() => {
    dragProxyInnerEl.classList.remove('is-picking');
  });
}

function updateDragSnapPreview(coords) {
  if (!dragState || !cachedBoardMetrics || !coords) return;

  const { rect, cellStep } = cachedBoardMetrics;
  const { piece } = dragState;
  const { leftX, topY, centerX, centerY } = coords;

  const rawC = (leftX - rect.left + cellStep * 0.5) / cellStep;
  const rawR = (topY - rect.top + cellStep * 0.5) / cellStep;

  const snapC = Math.floor(rawC);
  const snapR = Math.floor(rawR);

  const margin = cellStep * 1.15;
  const insideBoardBounds =
    centerX >= rect.left - margin &&
    centerX <= rect.right + margin &&
    centerY >= rect.top - margin &&
    centerY <= rect.bottom + margin;

  let validR = null;
  let validC = null;

  if (insideBoardBounds) {
    if (canPieceFitAt(board, piece, snapR, snapC)) {
      validR = snapR;
      validC = snapC;
    } else {
      const candidates = [
        [snapR, snapC],
        [snapR - 1, snapC],
        [snapR + 1, snapC],
        [snapR, snapC - 1],
        [snapR, snapC + 1],
      ];
      let bestDist = Infinity;
      for (const [cr, cc] of candidates) {
        if (canPieceFitAt(board, piece, cr, cc)) {
          const cellLeft = rect.left + cc * cellStep;
          const cellTop = rect.top + cr * cellStep;
          const dist = Math.hypot(leftX - cellLeft, topY - cellTop);
          if (dist < cellStep * 0.85 && dist < bestDist) {
            bestDist = dist;
            validR = cr;
            validC = cc;
          }
        }
      }
    }
  }

  if (validR !== dragState.targetR || validC !== dragState.targetC) {
    dragState.targetR = validR;
    dragState.targetC = validC;

    if (validR !== null && validC !== null) {
      const { clearingRows, clearingCols } = simulateLinesToClear(board, piece, validR, validC);
      renderBoard({
        r: validR,
        c: validC,
        piece,
        clearingRows,
        clearingCols,
      });
    } else {
      renderBoard(null);
    }
  }
}

function moveDrag(clientX, clientY) {
  if (!dragState) return;

  const ds = dragState;
  const verticalLift = ds.isTouch ? 85 : 35;
  const centerX = clientX;
  const centerY = clientY - verticalLift;
  const leftX = centerX - ds.proxyWidth / 2;
  const topY = centerY - ds.proxyHeight / 2;

  if (ds.lastLeft !== null) {
    ds.velX = ds.velX * 0.5 + (leftX - ds.lastLeft) * 0.5;
  }
  ds.lastLeft = leftX;
  ds.leftX = leftX;
  ds.topY = topY;

  // Immediate GPU-composited translation (0ms layout reflow)
  applyProxyTransform();

  pendingDragCoords = { leftX, topY, centerX, centerY };
  if (snapRafId === null) {
    snapRafId = requestAnimationFrame(() => {
      snapRafId = null;
      if (pendingDragCoords && dragState) {
        updateDragSnapPreview(pendingDragCoords);
      }
    });
  }
}

function endDrag() {
  if (!dragState) return;

  if (snapRafId !== null) {
    cancelAnimationFrame(snapRafId);
    snapRafId = null;
  }
  if (pendingDragCoords) {
    updateDragSnapPreview(pendingDragCoords);
    pendingDragCoords = null;
  }
  stopTiltLoop();

  const { slotIndex, piece, proxyWidth, proxyHeight, targetR, targetC } = dragState;
  const slotEl = slotEls[slotIndex];
  dragState = null;

  if (targetR !== null && targetC !== null && canPieceFitAt(board, piece, targetR, targetC)) {
    beginLanding(slotIndex, piece, targetR, targetC);
    return;
  }

  sfx.invalid();
  haptics.invalid();
  renderBoard(null);

  const slotRect = slotEl.getBoundingClientRect();
  const targetLeft = slotRect.left + slotRect.width / 2 - proxyWidth / 2;
  const targetTop = slotRect.top + slotRect.height / 2 - proxyHeight / 2;

  returningSlotIndex = slotIndex;
  dragProxyEl.classList.add('is-returning');
  requestAnimationFrame(() => {
    dragProxyEl.style.opacity = '0.18';
    dragProxyEl.style.transform = `translate3d(${targetLeft}px, ${targetTop}px, 0) scale(0.54)`;
  });

  returnTimeoutId = setTimeout(() => {
    returnTimeoutId = null;
    returningSlotIndex = null;
    resetDragProxy();
    slotEl.style.opacity = '1';
    replayClass(slotEl, 'tray-return', TRAY_ANIM_CLASSES);
  }, RETURN_FLIGHT_MS);
}

/**
 * Valid drop: the held piece glides into its exact socket, then lands on the board.
 * Anything that needs a settled board calls finishLandingNow() first.
 */
function beginLanding(slotIndex, piece, targetR, targetC) {
  // Own copy: the rotate booster mutates tray piece matrices in place
  const landingPiece = {
    ...piece,
    matrix: piece.matrix.map((row) => row.slice()),
    color: { ...piece.color },
  };

  if (prefersReducedMotion()) {
    resetDragProxy();
    placePieceOnBoard(slotIndex, landingPiece, targetR, targetC);
    return;
  }

  const cellRect = cellElements[targetR][targetC].getBoundingClientRect();
  dragProxyEl.classList.add('is-landing');
  dragProxyEl.style.transform = `translate3d(${cellRect.left}px, ${cellRect.top}px, 0)`;

  landingState = {
    slotIndex,
    piece: landingPiece,
    targetR,
    targetC,
    timer: setTimeout(finishLandingNow, LANDING_GLIDE_MS),
  };
}

function finishLandingNow() {
  if (!landingState) return;
  const { slotIndex, piece, targetR, targetC, timer } = landingState;
  clearTimeout(timer);
  landingState = null;
  resetDragProxy();

  if (
    currentScreen !== 'game' ||
    !trayPieces[slotIndex] ||
    !canPieceFitAt(board, piece, targetR, targetC)
  ) {
    slotEls[slotIndex].style.opacity = '1';
    renderBoard(null);
    return;
  }
  placePieceOnBoard(slotIndex, piece, targetR, targetC);
}

function findTrackedTouch(touchList, touchId) {
  for (let i = 0; i < touchList.length; i++) {
    if (touchList[i].identifier === touchId) {
      return touchList[i];
    }
  }
  return null;
}

for (let i = 0; i < 3; i++) {
  const slotEl = slotEls[i];

  slotEl.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    startDrag(i, e.clientX, e.clientY, false);
  });

  slotEl.addEventListener(
    'touchstart',
    (e) => {
      if (e.changedTouches.length > 0 && !dragState) {
        const t = e.changedTouches[0];
        startDrag(i, t.clientX, t.clientY, true, t.identifier);
      }
    },
    { passive: true }
  );
}

window.addEventListener('mousemove', (e) => {
  if (dragState && !dragState.isTouch) {
    moveDrag(e.clientX, e.clientY);
  }
});

window.addEventListener(
  'touchmove',
  (e) => {
    if (!dragState || !dragState.isTouch) return;
    const t = findTrackedTouch(e.touches, dragState.touchId) || e.touches[0];
    if (t) moveDrag(t.clientX, t.clientY);
  },
  { passive: true }
);

window.addEventListener('mouseup', () => {
  if (dragState && !dragState.isTouch) endDrag();
});

window.addEventListener('touchend', (e) => {
  if (!dragState || !dragState.isTouch) return;
  if (findTrackedTouch(e.changedTouches, dragState.touchId) || e.touches.length === 0) {
    endDrag();
  }
});

window.addEventListener('touchcancel', (e) => {
  if (!dragState || !dragState.isTouch) return;
  if (findTrackedTouch(e.changedTouches, dragState.touchId) || e.touches.length === 0) {
    endDrag();
  }
});

/* ---------------------------------------------------------------------------
 * Board FX
 * ------------------------------------------------------------------------- */

function shakeBoard(strong = false) {
  if (prefersReducedMotion()) return;
  const a = strong ? 1 : 0.55;
  const k = (x, y, r = 0) =>
    `translate3d(${(x * a).toFixed(1)}px, ${(y * a).toFixed(1)}px, 0) rotate(${(r * a).toFixed(2)}deg)`;
  animateEl(
    boardContainerEl,
    [
      { transform: k(0, 0) },
      { transform: k(-3, 2, -0.3), offset: 0.1 },
      { transform: k(5, -3, 0.4), offset: 0.22 },
      { transform: k(-6, 3, -0.45), offset: 0.36 },
      { transform: k(5, -2, 0.35), offset: 0.5 },
      { transform: k(-3, 2, -0.2), offset: 0.66 },
      { transform: k(2, -1, 0.1), offset: 0.82 },
      { transform: k(0, 0) },
    ],
    { duration: strong ? 440 : 320, easing: 'linear' }
  );
}

// Beams sweep outward from where the piece landed. `m` comes from getBoardLayerMetrics(),
// read before any writes this frame, so building the beams never forces a layout.
function spawnLineBeams(clearingRows, clearingCols, originCol, originRow, m) {
  const fragment = document.createDocumentFragment();
  const beams = [];
  // Origin inside a beam = the piece centre, relative to the beam's own top-left corner
  const originX = (m.x0 - m.gridLeft + originCol * m.stepX + m.cellW / 2).toFixed(1);
  const originY = (m.y0 - m.gridTop + originRow * m.stepY + m.cellH / 2).toFixed(1);

  clearingRows.forEach((r) => {
    const beam = document.createElement('div');
    beam.className = 'line-beam line-beam-row';
    beam.style.left = `${m.gridLeft}px`;
    beam.style.top = `${(m.y0 + r * m.stepY).toFixed(1)}px`;
    beam.style.width = `${m.gridWidth}px`;
    beam.style.height = `${m.cellH}px`;
    beam.style.transformOrigin = `${originX}px 50%`;
    fragment.appendChild(beam);
    beams.push(beam);
  });

  clearingCols.forEach((c) => {
    const beam = document.createElement('div');
    beam.className = 'line-beam line-beam-col';
    beam.style.left = `${(m.x0 + c * m.stepX).toFixed(1)}px`;
    beam.style.top = `${m.gridTop}px`;
    beam.style.width = `${m.cellW}px`;
    beam.style.height = `${m.gridHeight}px`;
    beam.style.transformOrigin = `50% ${originY}px`;
    fragment.appendChild(beam);
    beams.push(beam);
  });

  if (beams.length === 0) return;
  floatingUiEl.appendChild(fragment);
  setTimeout(() => beams.forEach((beam) => beam.remove()), 320);
}

// Little dust puffs under the bottom edge of a piece that just landed.
function spawnLandingDust(piece, startR, startC, rectOf) {
  const rows = piece.matrix.length;
  const cols = piece.matrix[0].length;
  for (let c = 0; c < cols; c++) {
    for (let r = rows - 1; r >= 0; r--) {
      if (piece.matrix[r][c] === 1) {
        const rect = rectOf(startR + r, startC + c);
        particles.spawnDust(rect.left + rect.width / 2, rect.top + rect.height - 2, {
          count: 2,
          delay: 0.03,
        });
        break;
      }
    }
  }
}

function captureUndoSnapshot() {
  undoSnapshot = {
    board: cloneBoard(board),
    trayPieces: cloneTrayPieces(trayPieces),
    score,
    displayedScore,
    comboCount,
    movesSinceLastClear,
    movesCount,
    linesClearedInRun,
    timeLeft,
  };
}

/* ---------------------------------------------------------------------------
 * Placement & line clears
 * ------------------------------------------------------------------------- */

function placePieceOnBoard(slotIndex, piece, startR, startC) {
  captureUndoSnapshot();

  sfx.place();
  haptics.place();
  movesCount++;

  const rows = piece.matrix.length;
  const cols = piece.matrix[0].length;
  let blocksPlacedCount = 0;
  const newlyPlacedCoords = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (piece.matrix[r][c] === 1) {
        board[startR + r][startC + c] = { ...piece.color };
        blocksPlacedCount++;
        newlyPlacedCoords.push([startR + r, startC + c]);
      }
    }
  }

  trayPieces[slotIndex] = null;

  // Layout reads first (one batch), DOM writes after: keeps this frame free of forced layouts
  const metrics = getBoardLayerMetrics();
  const rectOf = getCellRectFn();

  // Empty the slot now so the placed piece never flashes back in the tray during a clear
  const placedSlotEl = slotEls[slotIndex];
  placedSlotEl.innerHTML = '';
  placedSlotEl.style.opacity = '1';
  placedSlotEl.classList.remove('unplaceable', ...TRAY_ANIM_CLASSES);

  const { clearingRows, clearingCols } = simulateLinesToClear(board, null, 0, 0);
  const totalLinesCleared = clearingRows.size + clearingCols.size;

  renderBoard(null);
  newlyPlacedCoords.forEach(([r, c]) => {
    const el = cellElements[r][c];
    el.style.animationDelay = `${Math.min((r - startR + (c - startC)) * 14, 84)}ms`;
    el.classList.add('just-placed');
    lastCellSignatures[r][c] = '';
  });

  spawnLandingDust(piece, startR, startC, rectOf);

  // Piece centre (board cells, may be fractional) and floating-text anchor (board px)
  const centerR = startR + (rows - 1) / 2;
  const centerC = startC + (cols - 1) / 2;
  const relX = metrics.x0 + centerC * metrics.stepX + metrics.cellW / 2;
  const relY = metrics.y0 + startR * metrics.stepY;

  if (totalLinesCleared > 0) {
    comboCount++;
    movesSinceLastClear = 0;
    linesClearedInRun += totalLinesCleared;
    recordLineClearStats(totalLinesCleared, comboCount);

    if (comboCount % 4 === 0) {
      rerollCharges = Math.min(MAX_BOOSTER_CHARGES, rerollCharges + 1);
      rotateCharges = Math.min(MAX_BOOSTER_CHARGES, rotateCharges + 1);
      if (comboCount % 8 === 0) {
        hammerCharges = Math.min(MAX_BOOSTER_CHARGES, hammerCharges + 1);
      }
    }

    const cellsToClear = [];
    let defusedBombs = 0;
    for (let r = 0; r < GRID_SIZE; r++) {
      for (let c = 0; c < GRID_SIZE; c++) {
        if (clearingRows.has(r) || clearingCols.has(c)) {
          const cell = board[r][c];
          if (cell && typeof cell.bomb === 'number') {
            defusedBombs++;
          }
          cellsToClear.push({ r, c, color: cell });
          board[r][c] = null;
        }
      }
    }

    const isBoardEmpty = board.every((row) => row.every((cell) => cell === null));
    const { totalEarned } = calculateLineClearScore(
      blocksPlacedCount,
      totalLinesCleared,
      comboCount,
      isBoardEmpty
    );
    const bombBonus = defusedBombs * BOMB_DEFUSE_BONUS;
    const totalPoints = totalEarned + bombBonus;

    if (currentMode === 'blitz') {
      timeLeft = addBlitzTime(timeLeft, totalLinesCleared);
    }

    sfx.clear(totalLinesCleared, comboCount);
    haptics.clear(totalLinesCleared);
    if (defusedBombs > 0) {
      setTimeout(() => sfx.defuse(), 100);
    }

    const rich = richFx();
    const isBigClear = totalLinesCleared >= 3 || comboCount >= 5 || isBoardEmpty;
    const isMediumClear = totalLinesCleared >= 2 || comboCount >= 2;

    if (isBigClear) {
      shakeBoard(true);
    } else if (isMediumClear) {
      shakeBoard(false);
    }

    spawnLineBeams(clearingRows, clearingCols, centerC, centerR, metrics);

    // Flash wave spreading from the piece, then each block shatters into shards
    cellsToClear.forEach(({ r, c, color }) => {
      const el = cellElements[r][c];
      const dist = Math.abs(r - centerR) + Math.abs(c - centerC);
      const waveDelay = Math.min(Math.round(dist * 12), 70);
      el.classList.remove('just-placed');
      el.style.animationDelay = `${waveDelay}ms`;
      el.classList.add('clearing-cell');
      el.textContent = '';
      lastCellSignatures[r][c] = '';
      lastCellBombs[r][c] = null;

      const info = color || piece.color;
      const rect = rectOf(r, c);
      particles.spawnFlash(rect, { delay: waveDelay / 1000 });
      particles.spawnShatter(rect, info.cls, info.hex, {
        delay: (waveDelay + 55) / 1000,
        power: isBigClear ? 1.15 : 1,
      });
      if (color && typeof color.bomb === 'number') {
        particles.spawnBurst(rect.left + rect.width / 2, rect.top + rect.height / 2, 'gold', 12, {
          delay: (waveDelay + 40) / 1000,
          speed: 300,
        });
      }
    });

    const firstRect = rectOf(startR, startC);
    const lastRect = rectOf(startR + rows - 1, startC + cols - 1);
    const cx = (firstRect.left + lastRect.left + lastRect.width) / 2;
    const cy = (firstRect.top + lastRect.top + lastRect.height) / 2;
    const boardSpan = metrics.gridWidth || 320;

    if (rich && (isMediumClear || isBigClear)) {
      particles.spawnRing(cx, cy, {
        radius: boardSpan * (isBigClear ? 0.75 : 0.55),
        life: 0.5,
        width: isBigClear ? 7 : 5,
        color: '#fff3c4',
      });
    }
    if (isBigClear) {
      flashScreen(fxFlashEl, isBoardEmpty ? 0.38 : 0.24);
      if (rich) {
        particles.spawnRing(cx, cy, {
          radius: boardSpan * 0.95,
          life: 0.62,
          width: 3,
          delay: 0.08,
          color: '#ffd23f',
          alpha: 0.7,
        });
      }
    }
    if (isBoardEmpty) {
      // Grid edges from the pre-read geometry (no layout read after this frame's writes)
      const topLeft = rectOf(0, 0);
      const bottomRight = rectOf(GRID_SIZE - 1, GRID_SIZE - 1);
      const gridLeftPx = topLeft.left;
      const gridRightPx = bottomRight.left + bottomRight.width;
      const gridBottomPx = bottomRight.top + bottomRight.height;
      const gridWidthPx = gridRightPx - gridLeftPx;
      particles.spawnConfetti(gridLeftPx + gridWidthPx * 0.2, gridBottomPx, {
        count: 45,
        delay: 0.15,
      });
      particles.spawnConfetti(gridRightPx - gridWidthPx * 0.2, gridBottomPx, {
        count: 45,
        delay: 0.15,
      });
    }

    addScore(totalPoints, { big: true });
    const floatLabel =
      currentMode === 'blitz'
        ? `+${totalPoints} • +${totalLinesCleared * 3}d`
        : defusedBombs > 0
          ? `+${totalPoints} DEFUSE!`
          : `+${totalPoints}`;
    showFloatingScore(floatLabel, relX, relY, true, metrics);
    showAnnouncementBanner(totalLinesCleared, comboCount, isBoardEmpty);

    if (isBoardEmpty) {
      setTimeout(() => {
        sfx.allClear();
        haptics.allClear();
      }, 210);
    }

    isClearing = true;
    updateBoostersUI();
    updateComboUI();
    updateModeHUD();
    persistCurrentState();

    setPendingClear(() => {
      isClearing = false;
      renderBoard(null);
      finishMoveModeLifecycle();
    }, CLEAR_LOCK_MS);
  } else {
    addScore(blocksPlacedCount);
    showFloatingScore(`+${blocksPlacedCount}`, relX, relY, false, metrics);

    if (comboCount > 0) {
      movesSinceLastClear++;
      if (movesSinceLastClear >= MAX_COMBO_GRACE_MOVES) {
        comboCount = 0;
        movesSinceLastClear = 0;
      }
    }

    updateComboUI();
    updateBoostersUI();
    finishMoveModeLifecycle();
  }
}

function finishMoveModeLifecycle() {
  if (currentMode === 'adventure' && linesClearedInRun >= targetLines) {
    isLevelComplete = true;
    cancelDragIfActive();
    setHammerTargeting(false);
    recordAdventureProgress(currentLevel + 1);
    clearModeSave('adventure');
    sfx.levelWin();
    haptics.levelWin();

    document.getElementById('level-clear-title').textContent = `STAGE ${currentLevel} SELESAI!`;
    document.getElementById('level-clear-subtitle').textContent =
      `"${currentLevelTitle}" ditaklukkan! Siap ke Stage ${currentLevel + 1}?`;
    celebrateLevelClear();
    return;
  }

  if (currentMode === 'bomb') {
    const { exploded } = tickBombsOnBoard(board);
    if (exploded) {
      isGameOver = true;
      gameOverQueued = true;
      cancelDragIfActive();
      renderBoard(null);
      updateModeHUD();
      persistCurrentState();
      playBombExplosion();
      scheduleSequence(
        () =>
          beginGameOver(
            'BOM MELEDAK!',
            'Salah satu bom mencapai hitungan 0 sebelum dihancurkan.',
            'fa-solid fa-bomb'
          ),
        richFx() ? 420 : 150
      );
      return;
    }
    maybeSpawnBomb(board, movesCount);
    renderBoard(null);
  }

  updateModeHUD();

  if (trayPieces.every((p) => p === null)) {
    spawnNewTray('drop');
  } else {
    renderTray();
    persistCurrentState();
    checkGameOverState();
  }
}

function playBombExplosion() {
  const rectOf = getCellRectFn();
  const rich = richFx();
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      const cell = board[r][c];
      if (!cell || cell.bomb !== 0) continue;
      const el = cellElements[r][c];
      const rect = rectOf(r, c);
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      el.classList.add('clearing-cell');
      el.textContent = '';
      lastCellSignatures[r][c] = '';
      lastCellBombs[r][c] = null;
      particles.spawnFlash(rect, { life: 0.3 });
      particles.spawnShatter(rect, cell.cls, cell.hex, { power: 1.5 });
      particles.spawnBurst(cx, cy, 'gold', 22, { speed: 420, size: 22, life: 0.6 });
      if (rich) {
        particles.spawnRing(cx, cy, { radius: 200, width: 8, life: 0.55, color: '#ffb347' });
      }
    }
  }
  sfx.hammer();
  shakeBoard(true);
  flashScreen(fxFlashEl, 0.45, 460);
}

/* ---------------------------------------------------------------------------
 * Hammer booster
 * ------------------------------------------------------------------------- */

function setHammerTargeting(active) {
  isHammerTargeting = Boolean(active);
  if (isHammerTargeting) {
    gameScreen.classList.add('hammer-mode');
    hammerBannerEl.classList.remove('hidden');
    hammerBtn.classList.add('booster-active');
  } else {
    gameScreen.classList.remove('hammer-mode');
    hammerBannerEl.classList.add('hidden');
    hammerBtn.classList.remove('booster-active');
  }
}

function spawnHammerStrike(r, c, m) {
  const strike = document.createElement('div');
  strike.className = 'hammer-strike';
  strike.style.left = `${(m.x0 + c * m.stepX + m.cellW / 2).toFixed(1)}px`;
  strike.style.top = `${(m.y0 + r * m.stepY + m.cellH / 2).toFixed(1)}px`;
  strike.innerHTML = '<i class="fa-solid fa-hammer"></i>';
  floatingUiEl.appendChild(strike);
  setTimeout(() => strike.remove(), 380);
}

function onBoardCellTapped(r, c) {
  if (!isHammerTargeting || isClearing || isGameOver || isLevelComplete || isPaused) return;

  // Check if 3x3 area has at least 1 occupied cell
  let hasAnyCell = false;
  for (let dr = -1; dr <= 1 && !hasAnyCell; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < GRID_SIZE && nc >= 0 && nc < GRID_SIZE && board[nr][nc]) {
        hasAnyCell = true;
        break;
      }
    }
  }

  if (!hasAnyCell) {
    sfx.invalid();
    haptics.invalid();
    return;
  }

  // Layout reads first (one batch), DOM writes after
  const metrics = getBoardLayerMetrics();
  const rectOf = getCellRectFn();

  captureUndoSnapshot();
  hammerCharges--;
  setHammerTargeting(false);

  const { clearedCells, defusedBombs } = applyHammerBlast(board, r, c);
  const rich = richFx();
  const impactMs = rich ? 150 : 0;
  if (rich) {
    spawnHammerStrike(r, c, metrics);
  }

  isClearing = true;
  let lastCellDelay = 0;
  clearedCells.forEach(({ r: cr, c: cc, color }) => {
    const el = cellElements[cr][cc];
    const ring = Math.max(Math.abs(cr - r), Math.abs(cc - c));
    const delay = impactMs + ring * 30;
    lastCellDelay = Math.max(lastCellDelay, delay);
    el.style.animationDelay = `${delay}ms`;
    el.classList.add('clearing-cell');
    el.textContent = '';
    lastCellSignatures[cr][cc] = '';
    lastCellBombs[cr][cc] = null;
    const rect = rectOf(cr, cc);
    particles.spawnFlash(rect, { delay: delay / 1000 });
    particles.spawnShatter(rect, color.cls, color.hex, { delay: (delay + 50) / 1000, power: 1.25 });
    if (typeof color.bomb === 'number') {
      particles.spawnBurst(rect.left + rect.width / 2, rect.top + rect.height / 2, 'gold', 12, {
        delay: (delay + 40) / 1000,
        speed: 300,
      });
    }
  });

  const centerRect = rectOf(r, c);
  const impact = () => {
    sfx.hammer();
    haptics.hammer();
    if (defusedBombs > 0) {
      setTimeout(() => sfx.defuse(), 90);
    }
    shakeBoard(true);
    if (rich) {
      particles.spawnRing(centerRect.left + centerRect.width / 2, centerRect.top + centerRect.height / 2, {
        radius: centerRect.width * 3.2,
        width: 6,
        life: 0.42,
        color: '#ffe08a',
      });
    }
  };
  if (impactMs > 0) {
    setTimeout(impact, impactMs);
  } else {
    impact();
  }

  const points = clearedCells.length * 2 + defusedBombs * BOMB_DEFUSE_BONUS;
  addScore(points, { big: true });

  showFloatingScore(
    defusedBombs > 0 ? `+${points} PALU DEFUSE!` : `+${points}`,
    metrics.x0 + c * metrics.stepX + metrics.cellW / 2,
    metrics.y0 + r * metrics.stepY,
    true,
    metrics
  );

  updateModeHUD();
  updateBoostersUI();
  persistCurrentState();

  setPendingClear(() => {
    isClearing = false;
    renderBoard(null);
    renderTray();
  }, lastCellDelay + 230);
}

/* ---------------------------------------------------------------------------
 * HUD feedback
 * ------------------------------------------------------------------------- */

function updateComboUI() {
  if (comboCount > 0) {
    comboCountEl.textContent = String(comboCount);
    comboBadgeEl.classList.remove('hidden');
    comboBadgeEl.classList.add('flex');
    if (comboCount !== lastComboDisplayed) {
      animateEl(
        comboBadgeEl,
        [
          { transform: 'scale(0.7)' },
          { transform: 'scale(1.18)', offset: 0.6 },
          { transform: 'scale(1)' },
        ],
        { duration: 300, easing: 'ease-out' }
      );
    }

    streakDotsEl.classList.remove('hidden');
    streakDotsEl.classList.add('flex');
    const remainingGrace = MAX_COMBO_GRACE_MOVES - movesSinceLastClear;
    const dots = streakDotsEl.children;
    for (let i = 0; i < 3; i++) {
      dots[i].className = i < remainingGrace ? 'streak-dot' : 'streak-dot spent';
    }
  } else {
    comboBadgeEl.classList.add('hidden');
    comboBadgeEl.classList.remove('flex');
    streakDotsEl.classList.add('hidden');
    streakDotsEl.classList.remove('flex');
  }
  lastComboDisplayed = comboCount;
}

// `bounds` = getBoardLayerMetrics() read earlier in the frame, so clamping never forces a layout
function showFloatingScore(text, x, y, isBig, bounds = null) {
  const layerWidth = bounds ? bounds.layerWidth : boardContainerEl.clientWidth;
  const layerHeight = bounds ? bounds.layerHeight : boardContainerEl.clientHeight;
  const el = document.createElement('div');
  el.className = `score-float ${isBig ? 'text-2xl sm:text-3xl' : 'is-small text-base sm:text-lg'}`;
  el.style.left = `${Math.min(Math.max(x, 48), layerWidth - 48)}px`;
  el.style.top = `${Math.min(Math.max(y, 28), layerHeight - 28)}px`;
  el.textContent = text;
  floatingUiEl.appendChild(el);
  setTimeout(() => el.remove(), 950);
}

function showAnnouncementBanner(lines, combo, isAllClear) {
  let label = '';
  let iconClass = 'fa-solid fa-bolt';
  let style = BANNER_STYLES.gold;

  if (isAllClear) {
    label = 'PERFECT CLEAR! +300';
    iconClass = 'fa-solid fa-star';
    style = BANNER_STYLES.aqua;
  } else if (combo >= 5) {
    label = `UNBELIEVABLE! COMBO x${combo}`;
    iconClass = 'fa-solid fa-fire-flame-curved';
    style = BANNER_STYLES.magenta;
  } else if (combo >= 2) {
    label = `COMBO x${combo}!`;
    iconClass = 'fa-solid fa-bolt';
  } else if (lines >= 4) {
    label = 'FANTASTIC! 4 BARIS!';
    iconClass = 'fa-solid fa-burst';
  } else if (lines === 3) {
    label = 'TRIPLE CLEAR!';
    iconClass = 'fa-solid fa-wand-magic-sparkles';
  } else if (lines === 2) {
    label = 'DOUBLE CLEAR!';
    iconClass = 'fa-solid fa-thumbs-up';
  } else {
    return;
  }

  floatingUiEl.querySelectorAll('.combo-banner').forEach((el) => el.remove());

  const banner = document.createElement('div');
  banner.className = 'combo-banner';
  banner.style.setProperty('--banner-top', style.top);
  banner.style.setProperty('--banner-mid', style.mid);
  banner.style.setProperty('--banner-bottom', style.bottom);
  banner.style.setProperty('--banner-depth', style.depth);

  const row = document.createElement('div');
  row.className = 'banner-row';

  const iconEl = document.createElement('i');
  iconEl.className = `${iconClass} banner-icon`;

  // Extruded 3D lettering: dark outlined depth layer behind a glossy gradient face
  const textWrap = document.createElement('span');
  textWrap.className = 'banner-text';
  const depthEl = document.createElement('span');
  depthEl.className = 'banner-depth';
  depthEl.setAttribute('aria-hidden', 'true');
  depthEl.textContent = label;
  const faceEl = document.createElement('span');
  faceEl.className = 'banner-face';
  faceEl.textContent = label;
  textWrap.appendChild(depthEl);
  textWrap.appendChild(faceEl);

  row.appendChild(iconEl);
  row.appendChild(textWrap);
  banner.appendChild(row);
  floatingUiEl.appendChild(banner);
  setTimeout(() => banner.remove(), 1150);
}

function popBoosterBadge(el) {
  animateEl(
    el,
    [
      { transform: 'scale(1)' },
      { transform: 'scale(1.7)', offset: 0.4 },
      { transform: 'scale(1)' },
    ],
    { duration: 420, easing: 'ease-out' }
  );
  if (richFx()) {
    const rect = el.getBoundingClientRect();
    particles.spawnBurst(rect.left + rect.width / 2, rect.top + rect.height / 2, 'gold', 8, {
      speed: 160,
      size: 12,
      life: 0.4,
    });
  }
}

function updateBoostersUI({ silent = false } = {}) {
  const counts = [rerollCharges, rotateCharges, hammerCharges, undoCharges];
  const countEls = [rerollCountEl, rotateCountEl, hammerCountEl, undoCountEl];
  countEls.forEach((el, i) => {
    el.textContent = String(counts[i]);
  });
  if (!silent && lastBoosterCounts) {
    counts.forEach((n, i) => {
      if (n > lastBoosterCounts[i]) popBoosterBadge(countEls[i]);
    });
  }
  lastBoosterCounts = counts;

  rerollBtn.disabled = rerollCharges <= 0;
  rotateBtn.disabled = rotateCharges <= 0;
  hammerBtn.disabled = hammerCharges <= 0;
  undoBtn.disabled = undoCharges <= 0 || undoSnapshot === null;
}

/* ---------------------------------------------------------------------------
 * Game over & level clear sequences
 * ------------------------------------------------------------------------- */

function stampNewRecord() {
  if (currentScreen !== 'game' || !isModalVisible(gameOverModal)) return;
  // Un-hiding replays the stamp animation (the element was display:none)
  newRecordBadgeEl.classList.remove('hidden');
  sfx.allClear();
  haptics.allClear();
  if (richFx()) {
    const rect = newRecordBadgeEl.getBoundingClientRect();
    particles.spawnConfetti(rect.left + rect.width / 2, rect.top + rect.height / 2, {
      count: 60,
      spread: 1.7,
      speed: 720,
    });
  }
}

/**
 * Game over: tray pieces shudder and dim, the board turns to stone in a wave from the top,
 * then the modal springs in with a counting score (and a record stamp + confetti).
 * Used by "no room", the Blitz timeout and a bomb explosion.
 */
function beginGameOver(title, reason, iconClass = 'fa-solid fa-burst') {
  if (gameOverStarted || currentScreen !== 'game') return;
  gameOverStarted = true;
  gameOverQueued = true;
  isGameOver = true;
  flushPendingClear();
  cancelDragIfActive();
  setHammerTargeting(false);
  stopBlitzTimer();
  updateModeHUD();
  persistCurrentState();

  sfx.gameOver();
  haptics.gameOver();

  const best = updateBestScore(currentMode, score);
  bestScores[currentMode] = best;
  const isNewRecord = score > 0 && score >= best;

  document.getElementById('game-over-icon').className = iconClass;
  document.getElementById('game-over-title').textContent = title;
  document.getElementById('game-over-reason').textContent = reason;
  modalScoreEl.textContent = '0';
  modalBestEl.textContent = best.toLocaleString('id-ID');
  newRecordBadgeEl.classList.add('hidden');

  const rich = richFx();

  slotEls.forEach((slotEl, i) => {
    if (!trayPieces[i]) return;
    slotEl.classList.remove(...TRAY_ANIM_CLASSES);
    slotEl.style.animationDelay = '';
    slotEl.classList.add('tray-dead');
  });

  let maxDelay = 0;
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      if (!board[r][c]) continue;
      const el = cellElements[r][c];
      const delay = rich ? r * 55 + c * 12 : 0;
      el.style.setProperty('--petrify-delay', `${delay}ms`);
      el.classList.add('petrify');
      lastCellSignatures[r][c] = '';
      maxDelay = Math.max(maxDelay, delay);
    }
  }

  scheduleSequence(
    () => {
      if (currentScreen !== 'game' || !isGameOver) return;
      setModalVisible(gameOverModal, true);
      scheduleSequence(() => {
        countUp(modalScoreEl, score, { duration: score > 0 ? 900 : 0 });
        if (isNewRecord) {
          scheduleSequence(stampNewRecord, score > 0 ? 950 : 150);
        }
      }, 260);
    },
    rich ? Math.min(maxDelay + 420, 1000) : 260
  );
}

function checkGameOverState() {
  if (gameOverStarted || gameOverQueued) return;
  const remainingPieces = trayPieces.filter((p) => p !== null);
  if (remainingPieces.length === 0) return;

  if (!hasAnyValidMove(board, remainingPieces)) {
    isGameOver = true;
    gameOverQueued = true;
    persistCurrentState();
    scheduleSequence(() => {
      if (isGameOver && currentScreen === 'game') {
        beginGameOver(
          'TIDAK ADA RUANG!',
          'Tidak ada lagi balok yang muat di papan.',
          'fa-solid fa-burst'
        );
      }
    }, 380);
  }
}

/**
 * Stage cleared: the remaining blocks do a happy bounce wave and confetti pops,
 * then the modal arrives with stars popping in one by one and a counting score.
 */
function celebrateLevelClear() {
  const rich = richFx();
  if (rich) {
    const gridRect = boardGridEl.getBoundingClientRect(); // read before the class writes below
    for (let r = 0; r < GRID_SIZE; r++) {
      for (let c = 0; c < GRID_SIZE; c++) {
        if (!board[r][c]) continue;
        const el = cellElements[r][c];
        el.style.animationDelay = `${c * 45 + r * 15}ms`;
        el.classList.add('victory-bounce');
        lastCellSignatures[r][c] = '';
      }
    }
    particles.spawnConfetti(gridRect.left + gridRect.width * 0.15, gridRect.bottom, { count: 50 });
    particles.spawnConfetti(gridRect.right - gridRect.width * 0.15, gridRect.bottom, {
      count: 50,
      delay: 0.12,
    });
  }

  levelClearScoreEl.textContent = '0';
  scheduleSequence(
    () => {
      if (currentScreen !== 'game' || !isLevelComplete) return;
      setModalVisible(levelClearModal, true);
      scheduleSequence(() => {
        countUp(levelClearScoreEl, score, { duration: score > 0 ? 850 : 0 });
      }, 300);
    },
    rich ? 750 : 250
  );
}

/* ---------------------------------------------------------------------------
 * Pause & stats
 * ------------------------------------------------------------------------- */

function openPauseModal() {
  if (currentScreen !== 'game' || isGameOver || isLevelComplete) return;
  isPaused = true;
  cancelDragIfActive();
  setHammerTargeting(false);
  persistCurrentState();
  document.getElementById('pause-mode-label').textContent =
    currentMode === 'adventure'
      ? `Petualangan • Stage ${currentLevel}`
      : `Mode ${GAME_MODES[currentMode].label}`;
  setModalVisible(pauseModal, true);
}

function resumeFromPause() {
  isPaused = false;
  setModalVisible(pauseModal, false);
}

function openStatsModal() {
  const stats = loadStats();
  bestScores = loadBestScores();
  document.getElementById('stat-games-played').textContent = stats.gamesPlayed.toLocaleString('id-ID');
  document.getElementById('stat-lines-cleared').textContent = stats.totalLinesCleared.toLocaleString('id-ID');
  document.getElementById('stat-max-combo').textContent = `x${stats.maxCombo}`;
  document.getElementById('stat-adventure-level').textContent = `Lv ${stats.highestAdventureLevel}`;
  document.getElementById('stat-best-classic').textContent = (bestScores.classic || 0).toLocaleString('id-ID');
  document.getElementById('stat-best-bomb').textContent = (bestScores.bomb || 0).toLocaleString('id-ID');
  document.getElementById('stat-best-blitz').textContent = (bestScores.blitz || 0).toLocaleString('id-ID');
  setModalVisible(statsModal, true);
}

/* ---------------------------------------------------------------------------
 * Booster buttons
 * ------------------------------------------------------------------------- */

rerollBtn.addEventListener('click', () => {
  finishLandingNow();
  if (isClearing || isGameOver || isLevelComplete || isPaused || rerollCharges <= 0) return;
  setHammerTargeting(false);
  rerollCharges--;
  sfx.pickup();
  haptics.pickup();
  updateBoostersUI();
  spawnNewTray('flip');
});

rotateBtn.addEventListener('click', () => {
  finishLandingNow();
  if (isClearing || isGameOver || isLevelComplete || isPaused || rotateCharges <= 0) return;
  if (!trayPieces.some((p) => p !== null)) return;
  setHammerTargeting(false);
  rotateCharges--;
  sfx.pickup();
  haptics.pickup();
  for (let i = 0; i < 3; i++) {
    if (trayPieces[i]) {
      trayPieces[i].matrix = rotateMatrixClockwise(trayPieces[i].matrix);
    }
  }
  updateBoostersUI();
  renderTray('spin');
  persistCurrentState();
  checkGameOverState();
});

hammerBtn.addEventListener('click', () => {
  finishLandingNow();
  if (isClearing || isGameOver || isLevelComplete || isPaused || hammerCharges <= 0) return;
  sfx.pickup();
  haptics.pickup();
  setHammerTargeting(!isHammerTargeting);
});

hammerBannerEl.addEventListener('click', () => {
  if (!isHammerTargeting) return;
  sfx.pickup();
  haptics.pickup();
  setHammerTargeting(false);
});

undoBtn.addEventListener('click', () => {
  finishLandingNow();
  if (isClearing || isGameOver || isLevelComplete || isPaused || undoCharges <= 0 || !undoSnapshot) {
    return;
  }
  setHammerTargeting(false);
  undoCharges--;

  const previousBoard = board;
  board = cloneBoard(undoSnapshot.board);
  trayPieces = cloneTrayPieces(undoSnapshot.trayPieces);
  score = undoSnapshot.score;
  displayedScore = undoSnapshot.score;
  comboCount = undoSnapshot.comboCount;
  movesSinceLastClear = undoSnapshot.movesSinceLastClear;
  movesCount = undoSnapshot.movesCount;
  linesClearedInRun = undoSnapshot.linesClearedInRun;
  timeLeft = undoSnapshot.timeLeft;
  undoSnapshot = null;

  sfx.pickup();
  haptics.pickup();
  if (scoreRafId !== null) {
    cancelAnimationFrame(scoreRafId);
    scoreRafId = null;
  }
  currentScoreEl.textContent = score.toLocaleString('id-ID');
  invalidateBoardDiffCache();
  renderBoard(null);

  // Cells that come back (cleared lines, hammered blocks) pop in again
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      if (board[r][c] && !previousBoard[r][c]) {
        cellElements[r][c].classList.add('cell-restore');
        lastCellSignatures[r][c] = '';
      }
    }
  }

  renderTray('pop');
  updateComboUI();
  updateModeHUD();
  updateBoostersUI();
  persistCurrentState();
});

/* ---------------------------------------------------------------------------
 * Header, menu & modal listeners
 * ------------------------------------------------------------------------- */

document.getElementById('pause-btn').addEventListener('click', () => {
  sfx.pickup();
  haptics.pickup();
  openPauseModal();
});

document.getElementById('pause-resume-btn').addEventListener('click', () => {
  sfx.pickup();
  haptics.pickup();
  resumeFromPause();
});

document.getElementById('pause-restart-btn').addEventListener('click', () => {
  sfx.pickup();
  haptics.pickup();
  startModeGame(currentMode, false, currentMode === 'adventure' ? currentLevel : null);
});

document.getElementById('pause-settings-btn').addEventListener('click', () => {
  sfx.pickup();
  setModalVisible(settingsModal, true);
});

document.getElementById('pause-menu-btn').addEventListener('click', () => {
  sfx.pickup();
  showMainMenu();
});

document.getElementById('menu-settings-btn').addEventListener('click', () => {
  sfx.pickup();
  setModalVisible(settingsModal, true);
});

document.getElementById('settings-close-btn').addEventListener('click', () => {
  sfx.pickup();
  setModalVisible(settingsModal, false);
});

document.getElementById('setting-sound-toggle').addEventListener('click', () => {
  settings.soundEnabled = !settings.soundEnabled;
  saveSettings(settings);
  syncSoundUI();
  if (settings.soundEnabled) sfx.pickup();
});

document.getElementById('setting-haptics-toggle').addEventListener('click', () => {
  settings.hapticsEnabled = !settings.hapticsEnabled;
  saveSettings(settings);
  syncHapticsUI();
  sfx.pickup();
  if (settings.hapticsEnabled) haptics.pickup();
});

document.getElementById('setting-graphics-toggle').addEventListener('click', () => {
  settings.graphics = settings.graphics === 'low' ? 'high' : 'low';
  saveSettings(settings);
  syncGraphicsUI();
  sfx.pickup();
  haptics.pickup();
});

document.getElementById('menu-stats-btn').addEventListener('click', () => {
  sfx.pickup();
  openStatsModal();
});

document.getElementById('stats-close-btn').addEventListener('click', () => {
  sfx.pickup();
  setModalVisible(statsModal, false);
});

let statsResetArmed = false;
document.getElementById('stats-reset-btn').addEventListener('click', () => {
  const label = document.getElementById('stats-reset-label');
  if (!statsResetArmed) {
    statsResetArmed = true;
    label.textContent = 'Ketuk Sekali Lagi untuk Konfirmasi';
    if (resetStatsArmedTimeout) clearTimeout(resetStatsArmedTimeout);
    resetStatsArmedTimeout = setTimeout(() => {
      statsResetArmed = false;
      label.textContent = 'Reset Statistik';
    }, 2500);
    return;
  }

  statsResetArmed = false;
  if (resetStatsArmedTimeout) clearTimeout(resetStatsArmedTimeout);
  label.textContent = 'Reset Statistik';
  resetAllStats();
  sfx.pickup();
  openStatsModal();
  renderMainMenuCards();
});

document.querySelectorAll('.sound-toggle-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    settings.soundEnabled = !settings.soundEnabled;
    saveSettings(settings);
    syncSoundUI();
    if (settings.soundEnabled) {
      sfx.pickup();
      haptics.pickup();
    }
  });
});

document.querySelectorAll('.restart-trigger-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    sfx.pickup();
    haptics.pickup();
    startModeGame(currentMode, false, currentMode === 'adventure' ? currentLevel : null);
  });
});

document.getElementById('play-again-btn').addEventListener('click', () => {
  sfx.pickup();
  haptics.pickup();
  startModeGame(currentMode, false, currentMode === 'adventure' ? currentLevel : null);
});

document.getElementById('game-over-menu-btn').addEventListener('click', () => {
  sfx.pickup();
  showMainMenu();
});

document.getElementById('next-level-btn').addEventListener('click', () => {
  sfx.pickup();
  haptics.pickup();
  startModeGame('adventure', false, currentLevel + 1);
});

document.getElementById('level-clear-menu-btn').addEventListener('click', () => {
  sfx.pickup();
  showMainMenu();
});

// Tap backdrop outside modal card to dismiss Pause / Settings / Stats
pauseModal.addEventListener('click', (e) => {
  if (e.target === pauseModal) {
    sfx.pickup();
    resumeFromPause();
  }
});

settingsModal.addEventListener('click', (e) => {
  if (e.target === settingsModal) {
    sfx.pickup();
    setModalVisible(settingsModal, false);
  }
});

statsModal.addEventListener('click', (e) => {
  if (e.target === statsModal) {
    sfx.pickup();
    setModalVisible(statsModal, false);
  }
});

function handleHardwareBack() {
  if (isModalVisible(settingsModal)) {
    setModalVisible(settingsModal, false);
    return true;
  }
  if (isModalVisible(statsModal)) {
    setModalVisible(statsModal, false);
    return true;
  }
  if (currentScreen === 'game') {
    if (isHammerTargeting) {
      setHammerTargeting(false);
      return true;
    }
    if (isModalVisible(pauseModal)) {
      resumeFromPause();
      return true;
    }
    if (isModalVisible(gameOverModal) || isModalVisible(levelClearModal)) {
      showMainMenu();
      return true;
    }
    openPauseModal();
    return true;
  }
  return false;
}

/* ---------------------------------------------------------------------------
 * Boot
 * ------------------------------------------------------------------------- */

let hasBooted = false;
function bootApp() {
  if (hasBooted && cellElements.length === GRID_SIZE) return;
  hasBooted = true;

  applyTheme(settings.theme);
  syncSoundUI();
  syncHapticsUI();
  syncGraphicsUI();
  const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.1-beta';
  document.querySelectorAll('.app-version-label').forEach((el) => {
    el.textContent = `v${appVersion}`;
  });

  // Procedural glossy 3D block art: board/tray skins (async) + particle atlas
  particles.setAtlas(buildParticleAtlas(BLOCK_COLORS));
  installBlockSkins(BLOCK_COLORS).catch(() => {
    // Gradient fallbacks in main.css stay in place
  });

  buildBoardDOM();
  showMainMenu();
  onReducedMotionChange(syncGraphicsUI);

  setupNativeBridge({
    exitToastEl,
    onSaveState: persistCurrentState,
    onSuspendAudio: () => sfx.suspend(),
    onResumeAudio: () => sfx.resume(),
    onPauseIfNeeded: () => {
      if (currentScreen === 'game' && currentMode === 'blitz' && !isGameOver && !isLevelComplete) {
        openPauseModal();
      }
    },
    onBackPressed: handleHardwareBack,
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootApp);
} else {
  bootApp();
}

window.addEventListener('resize', () => {
  particles.resize();
  if (currentScreen === 'game') {
    cachedBoardMetrics = computeBoardMetrics();
    renderTray();
  }
});
