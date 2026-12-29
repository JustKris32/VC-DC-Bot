// Lightweight, persistent pattern-learning memory for Chess & Board Game AIs.
// Whenever the AI loses a match, it remembers the positions/moves that led to defeat
// and gently nudges future choices away from them — while keeping Easy & Medium chill.

const GAME_KEYS = ['chess', 'connect4', 'checkers', 'othello', 'tictactoe'];
const MAX_PATTERNS_PER_GAME = 250;
const MAX_PENALTY = 6;
const MAX_GEN = 12;

function defaultEntry() {
  return {
    gen: 1,
    losses: 0,
    wins: 0,
    draws: 0,
    patterns: {}, // `${posKey}::${moveKey}` -> penalty count (1..MAX_PENALTY)
    lastLearnedAt: null,
  };
}

function ensureAiMemory(config) {
  if (!config || typeof config !== 'object') return { games: Object.fromEntries(GAME_KEYS.map(k => [k, defaultEntry()])) };
  if (!config.aiMemory || typeof config.aiMemory !== 'object') config.aiMemory = {};
  if (!config.aiMemory.games || typeof config.aiMemory.games !== 'object') config.aiMemory.games = {};
  for (const k of GAME_KEYS) {
    const e = config.aiMemory.games[k];
    if (!e || typeof e !== 'object') {
      config.aiMemory.games[k] = defaultEntry();
    } else {
      e.gen = Number.isInteger(e.gen) && e.gen >= 1 ? Math.min(MAX_GEN, e.gen) : 1;
      e.losses = Number.isInteger(e.losses) && e.losses >= 0 ? e.losses : 0;
      e.wins = Number.isInteger(e.wins) && e.wins >= 0 ? e.wins : 0;
      e.draws = Number.isInteger(e.draws) && e.draws >= 0 ? e.draws : 0;
      if (!e.patterns || typeof e.patterns !== 'object') e.patterns = {};
    }
  }
  return config.aiMemory;
}

function getGameEntry(config, gameType) {
  const mem = ensureAiMemory(config);
  const key = GAME_KEYS.includes(gameType) ? gameType : 'chess';
  return mem.games[key];
}

// Record a compact (positionKey, moveKey) step taken by the AI during an active match
function recordAiDecision(game, posKey, moveKey) {
  if (!game || !posKey || moveKey === undefined || moveKey === null) return;
  game.aiTrace ||= [];
  game.aiTrace.push({ p: String(posKey).slice(0, 80), m: String(moveKey).slice(0, 20) });
  if (game.aiTrace.length > 20) game.aiTrace.shift();
}

// Query how strongly the AI should avoid a move in this position (0..MAX_PENALTY)
function getPenalty(config, gameType, posKey, moveKey) {
  const e = getGameEntry(config, gameType);
  const k = `${String(posKey).slice(0, 80)}::${String(moveKey).slice(0, 20)}`;
  return e.patterns[k] || 0;
}

// Gentle adaptation rate based on difficulty — keeps Easy & Medium relaxed and beatable!
function adaptChance(level, entry) {
  const losses = entry?.losses || 0;
  if (losses <= 0) return 0;
  if (level === 'easy') return Math.min(0.22, 0.04 + losses * 0.025);
  if (level === 'medium') return Math.min(0.42, 0.12 + losses * 0.035);
  return Math.min(0.95, 0.55 + losses * 0.06); // Hard learns aggressively from mistakes
}

// Call once when a match against the AI ends. Returns an evolution notice if the AI lost.
function recordOutcome(config, save, gameType, outcome, trace = []) {
  const e = getGameEntry(config, gameType);
  const prevGen = e.gen;
  let newlyLearned = 0;

  if (outcome === 'loss') {
    e.losses++;
    e.lastLearnedAt = Date.now();
    // Focus mostly on the last 10 AI moves (most likely where the mistake happened)
    const steps = (Array.isArray(trace) ? trace : []).slice(-10);
    for (const s of steps) {
      if (!s?.p || s?.m === undefined) continue;
      const k = `${String(s.p).slice(0, 80)}::${String(s.m).slice(0, 20)}`;
      if (!e.patterns[k]) newlyLearned++;
      e.patterns[k] = Math.min(MAX_PENALTY, (e.patterns[k] || 0) + 1);
    }
    // Prune oldest/weakest entries if map grows large
    const keys = Object.keys(e.patterns);
    if (keys.length > MAX_PATTERNS_PER_GAME) {
      keys.sort((a, b) => e.patterns[a] - e.patterns[b]);
      for (const old of keys.slice(0, keys.length - MAX_PATTERNS_PER_GAME)) delete e.patterns[old];
    }
    e.gen = Math.min(MAX_GEN, 1 + Math.floor(e.losses / 2));
  } else if (outcome === 'win') {
    e.wins++;
  } else {
    e.draws++;
  }

  if (typeof save === 'function') save();

  const totalPatterns = Object.keys(e.patterns).length;
  if (outcome === 'loss') {
    const leveledUp = e.gen > prevGen;
    const notice = leveledUp
      ? `⚠️ AI Evolved to Gen ${e.gen}! It studied this loss (+${newlyLearned} pattern${newlyLearned === 1 ? '' : 's'}, ${totalPatterns} total) and may avoid that trick next time — still kept chill on Easy/Medium.`
      : `⚠️ AI adapted after losing! Learned +${newlyLearned} pattern${newlyLearned === 1 ? '' : 's'} (${totalPatterns} total, Gen ${e.gen}) — still tuned to stay fair & relaxed.`;
    return { evolved: true, leveledUp, gen: e.gen, newlyLearned, totalPatterns, notice };
  }
  return { evolved: false, leveledUp: false, gen: e.gen, newlyLearned: 0, totalPatterns, notice: '' };
}

function getWarningLine(config, gameType, level = 'medium') {
  const e = getGameEntry(config, gameType);
  const patterns = Object.keys(e.patterns).length;
  const pace = level === 'hard'
    ? 'adapts fast on Hard'
    : level === 'easy'
      ? 'stays gentle & easygoing on Easy'
      : 'stays relaxed & fair on Medium';
  if (e.losses === 0) {
    return `⚠️ Adaptive AI (Gen 1): Learns from every loss and remembers your patterns — ${pace}.`;
  }
  return `⚠️ Adaptive AI (Gen ${e.gen} · ${e.losses} loss${e.losses === 1 ? '' : 'es'} studied · ${patterns} pattern${patterns === 1 ? '' : 's'} learned): ${pace}.`;
}

function summary(config) {
  const mem = ensureAiMemory(config);
  const games = {};
  for (const k of GAME_KEYS) {
    const e = mem.games[k];
    games[k] = {
      gen: e.gen,
      losses: e.losses,
      wins: e.wins,
      draws: e.draws,
      patterns: Object.keys(e.patterns).length,
      lastLearnedAt: e.lastLearnedAt,
    };
  }
  return { games };
}

function resetMemory(config, save, gameType = 'all') {
  const mem = ensureAiMemory(config);
  if (gameType === 'all') {
    for (const k of GAME_KEYS) mem.games[k] = defaultEntry();
  } else if (GAME_KEYS.includes(gameType)) {
    mem.games[gameType] = defaultEntry();
  } else {
    return false;
  }
  if (typeof save === 'function') save();
  return true;
}

// Helper: filter/nudge a scored move array using gentle learned avoidance penalties
function applyPatternAvoidance(config, gameType, posKey, scoredMoves, level, penaltyWeight = 1) {
  const chance = adaptChance(level, getGameEntry(config, gameType));
  if (chance <= 0 || Math.random() > chance) return scoredMoves;
  return scoredMoves.map(item => {
    const p = getPenalty(config, gameType, posKey, item.key);
    return p > 0 ? { ...item, s: item.s - p * penaltyWeight } : item;
  }).sort((a, b) => b.s - a.s);
}

module.exports = {
  GAME_KEYS,
  ensureAiMemory,
  getGameEntry,
  recordAiDecision,
  getPenalty,
  adaptChance,
  recordOutcome,
  getWarningLine,
  summary,
  resetMemory,
  applyPatternAvoidance,
};
