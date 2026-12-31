const zlib = require('zlib');
const crypto = require('crypto');
const aiMemory = require('./aiMemory');
const {
  SlashCommandBuilder, EmbedBuilder, AttachmentBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, MessageFlags,
} = require('discord.js');

// ============================================================
// Pure-JS PNG Encoder & Drawing Primitives
// ============================================================
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
function blend(buf, w, h, x, y, col, a = 1) {
  if (x < 0 || y < 0 || x >= w || y >= h || a <= 0) return;
  const i = (y * w + x) * 4;
  const inv = 1 - a;
  buf[i] = Math.round(col[0] * a + buf[i] * inv);
  buf[i + 1] = Math.round(col[1] * a + buf[i + 1] * inv);
  buf[i + 2] = Math.round(col[2] * a + buf[i + 2] * inv);
  buf[i + 3] = 255;
}
function rect(buf, w, h, x0, y0, rw, rh, col, a = 1) {
  for (let y = y0; y < y0 + rh; y++) {
    for (let x = x0; x < x0 + rw; x++) blend(buf, w, h, x, y, col, a);
  }
}
function circle(buf, w, h, cx, cy, r, col, a = 1) {
  const x0 = Math.floor(cx - r - 1), x1 = Math.ceil(cx + r + 1);
  const y0 = Math.floor(cy - r - 1), y1 = Math.ceil(cy + r + 1);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= r - 0.5) blend(buf, w, h, x, y, col, a);
      else if (d < r + 0.5) blend(buf, w, h, x, y, col, a * (r + 0.5 - d));
    }
  }
}
function ring(buf, w, h, cx, cy, rIn, rOut, col, a = 1) {
  const x0 = Math.floor(cx - rOut - 1), x1 = Math.ceil(cx + rOut + 1);
  const y0 = Math.floor(cy - rOut - 1), y1 = Math.ceil(cy + rOut + 1);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d >= rIn && d <= rOut) blend(buf, w, h, x, y, col, a);
    }
  }
}
function line(buf, w, h, x0, y0, x1, y1, thick, col, a = 1) {
  const dx = x1 - x0, dy = y1 - y0;
  const len2 = dx * dx + dy * dy || 1;
  const minX = Math.floor(Math.min(x0, x1) - thick - 1);
  const maxX = Math.ceil(Math.max(x0, x1) + thick + 1);
  const minY = Math.floor(Math.min(y0, y1) - thick - 1);
  const maxY = Math.ceil(Math.max(y0, y1) + thick + 1);
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / len2));
      const d = Math.hypot(x - (x0 + t * dx), y - (y0 + t * dy));
      if (d <= thick) blend(buf, w, h, x, y, col, a);
      else if (d < thick + 1) blend(buf, w, h, x, y, col, a * (thick + 1 - d));
    }
  }
}

const FONT = {
  a: ['01110', '10001', '00001', '01111', '10001', '10001', '01111'],
  b: ['10000', '10000', '11110', '10001', '10001', '10001', '11110'],
  c: ['00000', '00000', '01110', '10001', '10000', '10001', '01110'],
  d: ['00001', '00001', '01111', '10001', '10001', '10001', '01111'],
  e: ['00000', '00000', '01110', '10001', '11111', '10000', '01110'],
  f: ['00110', '01000', '11110', '01000', '01000', '01000', '01000'],
  g: ['00000', '01111', '10001', '10001', '01111', '00001', '01110'],
  h: ['10000', '10000', '11110', '10001', '10001', '10001', '10001'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
};
function glyph(buf, w, h, ch, ox, oy, scale, col) {
  const rows = FONT[ch];
  if (!rows) return;
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      if (rows[r][c] === '1') rect(buf, w, h, ox + c * scale, oy + r * scale, scale, scale, col, 1);
    }
  }
}

const FILES = 'abcdefgh';
const sqName = sq => FILES[sq % 8] + (Math.floor(sq / 8) + 1);

// ============================================================
// Shared helpers
// ============================================================
const GAME_META = {
  connect4: { label: 'Connect Four', color: 0x3b82f6 },
  checkers: { label: 'Checkers', color: 0xef4444 },
  othello: { label: 'Othello', color: 0x22c55e },
  tictactoe: { label: 'Tic-Tac-Toe', color: 0x8b5cf6 },
};
const activeBoardGames = new Map(); // id -> game state object
const selectedSquare = new Map(); // id -> sq index (checkers)

function baseGame(type, { p1Id, p1Name, p2Id, p2Name, aiLevel = 'medium', guildId = null, channelId = null } = {}) {
  return {
    id: crypto.randomUUID().slice(0, 8),
    type,
    p1Id: p1Id || 'p1',
    p1Name: p1Name || 'Player 1',
    p2Id: p2Id || 'ai',
    p2Name: p2Name || (aiLevel === 'hard' ? 'Bot AI (Hard)' : aiLevel === 'easy' ? 'Bot AI (Easy)' : 'Bot AI (Club)'),
    aiSide: (p2Id === 'ai' || !p2Id) ? 2 : 0,
    aiLevel,
    turn: 1, // 1 or 2
    status: 'active', // active | win | draw | resigned
    winner: 0, // 0, 1, 2
    resultText: '',
    commentary: '',
    lastMove: null,
    winLine: [],
    guildId,
    channelId,
    history: [],
    moveCount: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

function pushSnapshot(g) {
  g.history ||= [];
  g.history.push({
    board: [...g.board],
    turn: g.turn,
    status: g.status,
    winner: g.winner,
    resultText: g.resultText,
    commentary: g.commentary,
    lastMove: g.lastMove ? (typeof g.lastMove === 'object' ? { ...g.lastMove } : g.lastMove) : null,
    winLine: Array.isArray(g.winLine) ? g.winLine.map(x => Array.isArray(x) ? [...x] : x) : [],
    flipped: Array.isArray(g.flipped) ? [...g.flipped] : [],
    mustJumpFrom: typeof g.mustJumpFrom === 'number' ? g.mustJumpFrom : -1,
    moveCount: g.moveCount || 0,
  });
  if (g.history.length > 60) g.history.shift();
}

function undoGame(g, steps = 1) {
  if (!g?.history?.length) return false;
  const count = Math.min(Math.max(1, Math.round(steps)), g.history.length);
  let snap = null;
  for (let k = 0; k < count; k++) snap = g.history.pop();
  if (!snap) return false;
  g.board = [...snap.board];
  g.turn = snap.turn;
  g.status = snap.status;
  g.winner = snap.winner;
  g.resultText = snap.resultText;
  g.commentary = snap.commentary || 'Move undone.';
  g.lastMove = snap.lastMove;
  g.winLine = snap.winLine;
  g.flipped = snap.flipped;
  if (typeof snap.mustJumpFrom === 'number') g.mustJumpFrom = snap.mustJumpFrom;
  g.moveCount = snap.moveCount || 0;
  g.updatedAt = Date.now();
  return true;
}

// ============================================================
// 1. CONNECT FOUR (7x6)
// ============================================================
const C4_W = 7, C4_H = 6;
function newConnect4(opts) {
  const g = baseGame('connect4', opts);
  g.board = Array(C4_W * C4_H).fill(0); // row 0 = bottom
  g.commentary = 'Drop a disc into columns 1–7 to connect four in a row!';
  return g;
}
function c4DropRow(board, col) {
  if (col < 0 || col >= C4_W) return -1;
  for (let r = 0; r < C4_H; r++) {
    if (board[r * C4_W + col] === 0) return r;
  }
  return -1;
}
function c4Legal(g) {
  const cols = [];
  for (let c = 0; c < C4_W; c++) if (c4DropRow(g.board, c) >= 0) cols.push(c);
  return cols;
}
function c4FindWin(board) {
  const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
  for (let r = 0; r < C4_H; r++) {
    for (let c = 0; c < C4_W; c++) {
      const p = board[r * C4_W + c];
      if (!p) continue;
      for (const [dr, dc] of dirs) {
        const lineCells = [[r, c]];
        for (let k = 1; k < 4; k++) {
          const nr = r + dr * k, nc = c + dc * k;
          if (nr < 0 || nr >= C4_H || nc < 0 || nc >= C4_W || board[nr * C4_W + nc] !== p) break;
          lineCells.push([nr, nc]);
        }
        if (lineCells.length === 4) return { winner: p, cells: lineCells };
      }
    }
  }
  return null;
}
function c4Eval(board, side) {
  const opp = side === 1 ? 2 : 1;
  let score = 0;
  // Center column preference
  for (let r = 0; r < C4_H; r++) {
    if (board[r * C4_W + 3] === side) score += 6;
    else if (board[r * C4_W + 3] === opp) score -= 6;
  }
  const scoreWindow = arr => {
    const s = arr.filter(x => x === side).length;
    const o = arr.filter(x => x === opp).length;
    const e = arr.filter(x => x === 0).length;
    if (s === 4) return 10000;
    if (s === 3 && e === 1) return 60;
    if (s === 2 && e === 2) return 12;
    if (o === 3 && e === 1) return -85;
    if (o === 2 && e === 2) return -10;
    return 0;
  };
  const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
  for (let r = 0; r < C4_H; r++) {
    for (let c = 0; c < C4_W; c++) {
      for (const [dr, dc] of dirs) {
        const cells = [];
        for (let k = 0; k < 4; k++) {
          const nr = r + dr * k, nc = c + dc * k;
          if (nr < 0 || nr >= C4_H || nc < 0 || nc >= C4_W) break;
          cells.push(board[nr * C4_W + nc]);
        }
        if (cells.length === 4) score += scoreWindow(cells);
      }
    }
  }
  return score;
}
function c4Search(board, depth, alpha, beta, curSide, aiSide) {
  const win = c4FindWin(board);
  if (win) return win.winner === aiSide ? (100000 + depth) : (-100000 - depth);
  const cols = [3, 2, 4, 1, 5, 0, 6].filter(c => c4DropRow(board, c) >= 0);
  if (!cols.length) return 0;
  if (depth <= 0) return c4Eval(board, aiSide);
  const max = curSide === aiSide;
  let best = max ? -Infinity : Infinity;
  const nextSide = curSide === 1 ? 2 : 1;
  for (const col of cols) {
    const r = c4DropRow(board, col);
    board[r * C4_W + col] = curSide;
    const val = c4Search(board, depth - 1, alpha, beta, nextSide, aiSide);
    board[r * C4_W + col] = 0;
    if (max) {
      if (val > best) best = val;
      if (best > alpha) alpha = best;
    } else {
      if (val < best) best = val;
      if (best < beta) beta = best;
    }
    if (beta <= alpha) break;
  }
  return best;
}
function boardSig(g) {
  const raw = g.board.join('');
  return raw.length <= 48 ? `${g.turn}:${raw}` : `${g.turn}:${crypto.createHash('sha1').update(raw).digest('hex').slice(0, 14)}`;
}

function c4AiMove(g, config = null) {
  const cols = [3, 2, 4, 1, 5, 0, 6].filter(c => c4DropRow(g.board, c) >= 0);
  if (!cols.length) return null;
  const opp = g.turn === 1 ? 2 : 1;
  const posKey = boardSig(g);
  const pickWithMem = c => {
    if (config && g.aiSide && g.turn === g.aiSide) aiMemory.recordAiDecision(g, posKey, String(c));
    return c;
  };
  if (g.aiLevel === 'easy') {
    // Mostly random; spots an immediate win only ~40% of the time; very gentle learning
    if (Math.random() < 0.4) {
      for (const c of cols) {
        const r = c4DropRow(g.board, c);
        g.board[r * C4_W + c] = g.turn;
        const w = c4FindWin(g.board);
        g.board[r * C4_W + c] = 0;
        if (w) return pickWithMem(c);
      }
    }
    let scored = cols.map(c => ({ c, key: String(c), s: Math.random() * 10 }));
    if (config) scored = aiMemory.applyPatternAvoidance(config, 'connect4', posKey, scored, 'easy', 2.2);
    return pickWithMem(scored[0].c);
  }
  if (g.aiLevel === 'medium') {
    // Casual: takes immediate wins, blocks obvious threats ~65% of the time, otherwise relaxed play
    for (const c of cols) {
      const r = c4DropRow(g.board, c);
      g.board[r * C4_W + c] = g.turn;
      const w = c4FindWin(g.board);
      g.board[r * C4_W + c] = 0;
      if (w) return pickWithMem(c);
    }
    if (Math.random() < 0.65) {
      for (const c of cols) {
        const r = c4DropRow(g.board, c);
        g.board[r * C4_W + c] = opp;
        const w = c4FindWin(g.board);
        g.board[r * C4_W + c] = 0;
        if (w) return pickWithMem(c);
      }
    }
    // Slight preference for middle columns without deep lookahead
    let scored = cols.map(c => ({ c, key: String(c), s: (4 - Math.abs(c - 3)) * 1.4 + Math.random() * 4 })).sort((a, b) => b.s - a.s);
    if (config) scored = aiMemory.applyPatternAvoidance(config, 'connect4', posKey, scored, 'medium', 2.6);
    const pool = scored.slice(0, Math.min(3, scored.length));
    return pickWithMem(pool[Math.floor(Math.random() * pool.length)].c);
  }
  // Hard: depth-4 alpha-beta search with learned blunder avoidance
  const depth = 4;
  const board = [...g.board];
  let scored = [];
  for (const col of cols) {
    const r = c4DropRow(board, col);
    board[r * C4_W + col] = g.turn;
    const score = c4Search(board, depth, -Infinity, Infinity, opp, g.turn);
    board[r * C4_W + col] = 0;
    scored.push({ col, key: String(col), s: score });
  }
  scored.sort((a, b) => b.s - a.s);
  if (config) scored = aiMemory.applyPatternAvoidance(config, 'connect4', posKey, scored, 'hard', 120);
  const bestScore = scored[0].s;
  const bestCols = scored.filter(x => bestScore - x.s <= 2).map(x => x.col);
  return pickWithMem(bestCols[Math.floor(Math.random() * bestCols.length)]);
}
function c4Move(g, col) {
  if (g.status !== 'active') return { error: 'Game is already over.' };
  const c = Number(col);
  const r = c4DropRow(g.board, c);
  if (r < 0) return { error: `Column ${c + 1} is full!` };
  pushSnapshot(g);
  g.board[r * C4_W + c] = g.turn;
  g.lastMove = { r, c };
  g.moveCount = (g.moveCount || 0) + 1;
  g.updatedAt = Date.now();
  const who = g.turn === 1 ? g.p1Name : g.p2Name;
  const win = c4FindWin(g.board);
  if (win) {
    g.status = 'win';
    g.winner = win.winner;
    g.winLine = win.cells;
    g.resultText = `${who} wins with Four in a Row!`;
    g.commentary = `${who} connected 4! Clean victory.`;
    return { ok: true };
  }
  if (!c4Legal(g).length) {
    g.status = 'draw';
    g.resultText = 'Board is full — Draw!';
    g.commentary = 'Not a single column left. Deadlock!';
    return { ok: true };
  }
  g.turn = g.turn === 1 ? 2 : 1;
  g.commentary = `${who} dropped into column ${c + 1}.`;
  return { ok: true };
}
function renderConnect4Png(g) {
  const CELL = 68, PAD = 18, TOP = 36;
  const W = PAD * 2 + C4_W * CELL; // 512
  const H = TOP + PAD + C4_H * CELL; // 462
  const rgba = Buffer.alloc(W * H * 4);
  rect(rgba, W, H, 0, 0, W, H, [15, 21, 32], 1);
  // Board frame
  rect(rgba, W, H, PAD - 4, TOP - 4, C4_W * CELL + 8, C4_H * CELL + 8, [34, 62, 128], 1);
  rect(rgba, W, H, PAD, TOP, C4_W * CELL, C4_H * CELL, [46, 84, 168], 1);

  const winSet = new Set((g.winLine || []).map(([r, c]) => `${r}:${c}`));
  for (let c = 0; c < C4_W; c++) {
    glyph(rgba, W, H, String(c + 1), PAD + c * CELL + 28, 12, 2.5 | 0, [148, 163, 184]);
  }
  for (let r = 0; r < C4_H; r++) {
    for (let c = 0; c < C4_W; c++) {
      const dr = C4_H - 1 - r; // row 5 at top
      const cx = PAD + c * CELL + CELL / 2;
      const cy = TOP + dr * CELL + CELL / 2;
      const v = g.board[r * C4_W + c];
      // Inner shadow rim
      circle(rgba, W, H, cx, cy, 27, [24, 46, 98], 1);
      if (v === 0) {
        circle(rgba, W, H, cx, cy, 24.5, [15, 21, 32], 1);
      } else if (v === 1) {
        circle(rgba, W, H, cx, cy, 25, [220, 58, 66], 1);
        circle(rgba, W, H, cx - 2, cy - 2, 21, [244, 78, 86], 1);
        circle(rgba, W, H, cx - 5, cy - 6, 8, [255, 164, 168], 0.45);
      } else {
        circle(rgba, W, H, cx, cy, 25, [218, 160, 26], 1);
        circle(rgba, W, H, cx - 2, cy - 2, 21, [248, 200, 56], 1);
        circle(rgba, W, H, cx - 5, cy - 6, 8, [255, 240, 175], 0.5);
      }
      if (winSet.has(`${r}:${c}`)) {
        ring(rgba, W, H, cx, cy, 24, 29, [255, 255, 255], 0.95);
      } else if (g.lastMove && g.lastMove.r === r && g.lastMove.c === c) {
        ring(rgba, W, H, cx, cy, 23, 26.5, [255, 255, 255], 0.72);
      }
    }
  }
  return encodePng(W, H, rgba);
}

// ============================================================
// 2. CHECKERS / DRAUGHTS (8x8, mandatory captures, multi-jump)
// ============================================================
// Cell values: 0 empty, 1 = p1 man (moves up), 3 = p1 king, 2 = p2 man (moves down), 4 = p2 king
const ckSide = v => (v === 1 || v === 3) ? 1 : (v === 2 || v === 4) ? 2 : 0;
const ckKing = v => v === 3 || v === 4;
function newCheckers(opts) {
  const g = baseGame('checkers', opts);
  g.board = Array(64).fill(0);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 8; c++) if ((r + c) % 2 === 0) g.board[r * 8 + c] = 1; // dark bottom
  }
  for (let r = 5; r < 8; r++) {
    for (let c = 0; c < 8; c++) if ((r + c) % 2 === 0) g.board[r * 8 + c] = 2; // dark top
  }
  g.mustJumpFrom = -1; // forced multi-jump lock
  g.commentary = 'Red (bottom) moves first. Captures are mandatory!';
  return g;
}
function ckMovesForSq(board, sq, side) {
  const v = board[sq];
  if (ckSide(v) !== side) return { moves: [], jumps: [] };
  const r = Math.floor(sq / 8), c = sq % 8;
  const dirs = ckKing(v) ? [[1, -1], [1, 1], [-1, -1], [-1, 1]] : (side === 1 ? [[1, -1], [1, 1]] : [[-1, -1], [-1, 1]]);
  const moves = [], jumps = [];
  for (const [dr, dc] of dirs) {
    const nr = r + dr, nc = c + dc;
    if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
    const nsq = nr * 8 + nc;
    if (board[nsq] === 0) {
      moves.push({ from: sq, to: nsq });
    } else if (ckSide(board[nsq]) === (side === 1 ? 2 : 1)) {
      const jr = r + dr * 2, jc = c + dc * 2;
      if (jr >= 0 && jr <= 7 && jc >= 0 && jc <= 7 && board[jr * 8 + jc] === 0) {
        jumps.push({ from: sq, to: jr * 8 + jc, cap: nsq });
      }
    }
  }
  return { moves, jumps };
}
function ckLegal(g, side = g.turn) {
  if (g.mustJumpFrom >= 0 && side === g.turn) {
    return ckMovesForSq(g.board, g.mustJumpFrom, side).jumps;
  }
  const allMoves = [], allJumps = [];
  for (let sq = 0; sq < 64; sq++) {
    if (ckSide(g.board[sq]) !== side) continue;
    const { moves, jumps } = ckMovesForSq(g.board, sq, side);
    allMoves.push(...moves);
    allJumps.push(...jumps);
  }
  return allJumps.length ? allJumps : allMoves;
}
function ckApplyMove(board, m) {
  const v = board[m.from];
  board[m.from] = 0;
  if (m.cap !== undefined) board[m.cap] = 0;
  let promoted = false;
  let nextV = v;
  const destR = Math.floor(m.to / 8);
  if (v === 1 && destR === 7) { nextV = 3; promoted = true; }
  if (v === 2 && destR === 0) { nextV = 4; promoted = true; }
  board[m.to] = nextV;
  return promoted;
}
function ckMove(g, from, to) {
  if (g.status !== 'active') return { error: 'Game is already over.' };
  const legal = ckLegal(g);
  const m = legal.find(x => x.from === Number(from) && x.to === Number(to));
  if (!m) return { error: 'Illegal checkers move (remember captures are mandatory!).' };
  pushSnapshot(g);
  const who = g.turn === 1 ? g.p1Name : g.p2Name;
  const promoted = ckApplyMove(g.board, m);
  g.lastMove = { from: m.from, to: m.to };
  g.moveCount = (g.moveCount || 0) + 1;
  g.updatedAt = Date.now();

  // Multi-jump continuation (stops if newly crowned king)
  if (m.cap !== undefined && !promoted) {
    const more = ckMovesForSq(g.board, m.to, g.turn).jumps;
    if (more.length) {
      g.mustJumpFrom = m.to;
      g.commentary = `${who} captured and has another jump with ${sqName(m.to)}!`;
      return { ok: true, multiJump: true };
    }
  }
  g.mustJumpFrom = -1;
  const opp = g.turn === 1 ? 2 : 1;
  const oppLegal = ckLegal({ ...g, mustJumpFrom: -1 }, opp);
  if (!oppLegal.length) {
    g.status = 'win';
    g.winner = g.turn;
    g.resultText = `${who} wins at Checkers!`;
    g.commentary = `All opponent moves eliminated — ${who} takes the crown!`;
    return { ok: true };
  }
  g.turn = opp;
  g.commentary = promoted
    ? `${who} got KINGED on ${sqName(m.to)}!`
    : m.cap !== undefined
      ? `${who} jumped from ${sqName(m.from)} to ${sqName(m.to)}!`
      : `${who} moved ${sqName(m.from)} → ${sqName(m.to)}.`;
  return { ok: true };
}
function ckEval(board, side) {
  let s = 0;
  for (let sq = 0; sq < 64; sq++) {
    const v = board[sq];
    if (!v) continue;
    const pSide = ckSide(v);
    const r = Math.floor(sq / 8);
    const val = ckKing(v) ? 185 : (100 + (pSide === 1 ? r * 4 : (7 - r) * 4));
    s += (pSide === side ? val : -val);
  }
  return s;
}
function ckSearch(board, depth, alpha, beta, curSide, aiSide) {
  const gTmp = { board, turn: curSide, mustJumpFrom: -1 };
  const moves = ckLegal(gTmp, curSide);
  if (!moves.length) return curSide === aiSide ? (-10000 - depth) : (10000 + depth);
  if (depth <= 0) return ckEval(board, aiSide);
  const max = curSide === aiSide;
  let best = max ? -Infinity : Infinity;
  for (const m of moves) {
    const b2 = [...board];
    const promo = ckApplyMove(b2, m);
    const keepTurn = m.cap !== undefined && !promo && ckMovesForSq(b2, m.to, curSide).jumps.length > 0;
    const val = ckSearch(b2, depth - (keepTurn ? 0 : 1), alpha, beta, keepTurn ? curSide : (curSide === 1 ? 2 : 1), aiSide);
    if (max) { if (val > best) best = val; if (best > alpha) alpha = best; }
    else { if (val < best) best = val; if (best < beta) beta = best; }
    if (beta <= alpha) break;
  }
  return best;
}
function ckAiMove(g, config = null) {
  const moves = ckLegal(g);
  if (!moves.length) return null;
  const posKey = boardSig(g);
  const pickWithMem = m => {
    if (config && g.aiSide && g.turn === g.aiSide && m) aiMemory.recordAiDecision(g, posKey, `${m.from}-${m.to}`);
    return m;
  };
  if (g.aiLevel === 'easy') {
    let scored = moves.map(m => ({ m, key: `${m.from}-${m.to}`, s: Math.random() * 10 }));
    if (config) scored = aiMemory.applyPatternAvoidance(config, 'checkers', posKey, scored, 'easy', 2.2);
    return pickWithMem(scored[0].m);
  }
  if (g.aiLevel === 'medium') {
    // Casual: shallow 1-ply eval with human noise, picking from top half
    let scored = moves.map(m => {
      const b2 = [...g.board];
      ckApplyMove(b2, m);
      return { m, key: `${m.from}-${m.to}`, s: ckEval(b2, g.turn) + (Math.random() - 0.5) * 180 };
    }).sort((a, b) => b.s - a.s);
    if (config) scored = aiMemory.applyPatternAvoidance(config, 'checkers', posKey, scored, 'medium', 45);
    const pool = scored.slice(0, Math.max(2, Math.ceil(scored.length * 0.55)));
    return pickWithMem(pool[Math.floor(Math.random() * pool.length)].m);
  }
  // Hard: depth-4 alpha-beta search with learned blunder avoidance
  const depth = 4;
  let scored = [];
  for (const m of moves) {
    const b2 = [...g.board];
    const promo = ckApplyMove(b2, m);
    const keepTurn = m.cap !== undefined && !promo && ckMovesForSq(b2, m.to, g.turn).jumps.length > 0;
    const val = ckSearch(b2, depth - 1, -Infinity, Infinity, keepTurn ? g.turn : (g.turn === 1 ? 2 : 1), g.turn);
    scored.push({ m, key: `${m.from}-${m.to}`, s: val });
  }
  scored.sort((a, b) => b.s - a.s);
  if (config) scored = aiMemory.applyPatternAvoidance(config, 'checkers', posKey, scored, 'hard', 95);
  const best = scored[0].s;
  const pool = scored.filter(x => best - x.s <= 2).map(x => x.m);
  return pickWithMem(pool[Math.floor(Math.random() * pool.length)]);
}
function renderCheckersPng(g, selSq = -1) {
  const SQ = 58, B = 24, SIZE = B * 2 + SQ * 8; // 512
  const rgba = Buffer.alloc(SIZE * SIZE * 4);
  rect(rgba, SIZE, SIZE, 0, 0, SIZE, SIZE, [36, 26, 22], 1);
  const legal = g.status === 'active' ? ckLegal(g) : [];
  const targets = selSq >= 0 ? new Set(legal.filter(m => m.from === selSq).map(m => m.to)) : new Set();

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const rank = 7 - r;
      const sq = rank * 8 + c;
      const isDark = (rank + c) % 2 === 0;
      const x0 = B + c * SQ, y0 = B + r * SQ;
      let col = isDark ? [138, 86, 60] : [235, 214, 184];
      if (g.lastMove && (g.lastMove.from === sq || g.lastMove.to === sq)) col = isDark ? [168, 134, 62] : [214, 200, 120];
      rect(rgba, SIZE, SIZE, x0, y0, SQ, SQ, col, 1);
      if (sq === selSq || sq === g.mustJumpFrom) rect(rgba, SIZE, SIZE, x0, y0, SQ, SQ, [99, 102, 241], 0.48);

      const v = g.board[sq];
      const cx = x0 + SQ / 2, cy = y0 + SQ / 2;
      if (v) {
        circle(rgba, SIZE, SIZE, cx + 1, cy + 2, 22, [0, 0, 0], 0.3);
        if (ckSide(v) === 1) {
          circle(rgba, SIZE, SIZE, cx, cy, 22, [172, 34, 42], 1);
          circle(rgba, SIZE, SIZE, cx, cy - 1, 18.5, [224, 58, 68], 1);
          ring(rgba, SIZE, SIZE, cx, cy - 1, 13, 15.5, [252, 165, 165], 0.55);
        } else {
          circle(rgba, SIZE, SIZE, cx, cy, 22, [18, 22, 30], 1);
          circle(rgba, SIZE, SIZE, cx, cy - 1, 18.5, [48, 56, 74], 1);
          ring(rgba, SIZE, SIZE, cx, cy - 1, 13, 15.5, [148, 163, 184], 0.55);
        }
        if (ckKing(v)) {
          circle(rgba, SIZE, SIZE, cx, cy - 1, 8, [250, 204, 21], 1);
          ring(rgba, SIZE, SIZE, cx, cy - 1, 8, 10, [161, 98, 7], 0.85);
        }
      }
      if (targets.has(sq)) circle(rgba, SIZE, SIZE, cx, cy, 8, [99, 102, 241], 0.85);
    }
  }
  for (let i = 0; i < 8; i++) {
    glyph(rgba, SIZE, SIZE, FILES[i], B + i * SQ + 24, B + SQ * 8 + 5, 2, [214, 192, 164]);
    glyph(rgba, SIZE, SIZE, String(8 - i), 7, B + i * SQ + 22, 2, [214, 192, 164]);
  }
  return encodePng(SIZE, SIZE, rgba);
}

// ============================================================
// 3. OTHELLO / REVERSI (8x8)
// ============================================================
const OT_DIRS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const OT_WEIGHTS = [
  120, -25, 20, 5, 5, 20, -25, 120,
  -25, -45, -5, -5, -5, -5, -45, -25,
  20, -5, 15, 3, 3, 15, -5, 20,
  5, -5, 3, 3, 3, 3, -5, 5,
  5, -5, 3, 3, 3, 3, -5, 5,
  20, -5, 15, 3, 3, 15, -5, 20,
  -25, -45, -5, -5, -5, -5, -45, -25,
  120, -25, 20, 5, 5, 20, -25, 120,
];
function newOthello(opts) {
  const g = baseGame('othello', opts);
  g.board = Array(64).fill(0);
  // 1 = Black (moves first), 2 = White
  g.board[3 * 8 + 3] = 2; g.board[3 * 8 + 4] = 1;
  g.board[4 * 8 + 3] = 1; g.board[4 * 8 + 4] = 2;
  g.flipped = [];
  g.commentary = 'Black moves first! Trap opponent discs to flip them to your color.';
  return g;
}
function otFlips(board, sq, side) {
  if (board[sq] !== 0) return [];
  const r = Math.floor(sq / 8), c = sq % 8;
  const opp = side === 1 ? 2 : 1;
  const flips = [];
  for (const [dr, dc] of OT_DIRS) {
    let nr = r + dr, nc = c + dc;
    const line = [];
    while (nr >= 0 && nr <= 7 && nc >= 0 && nc <= 7 && board[nr * 8 + nc] === opp) {
      line.push(nr * 8 + nc);
      nr += dr; nc += dc;
    }
    if (line.length && nr >= 0 && nr <= 7 && nc >= 0 && nc <= 7 && board[nr * 8 + nc] === side) {
      flips.push(...line);
    }
  }
  return flips;
}
function otLegal(board, side) {
  const out = [];
  for (let sq = 0; sq < 64; sq++) {
    const f = otFlips(board, sq, side);
    if (f.length) out.push({ sq, flips: f });
  }
  return out;
}
function otCounts(board) {
  let b = 0, w = 0;
  for (const v of board) { if (v === 1) b++; else if (v === 2) w++; }
  return { b, w };
}
function otMove(g, sq) {
  if (g.status !== 'active') return { error: 'Game is already over.' };
  const s = Number(sq);
  const flips = otFlips(g.board, s, g.turn);
  if (!flips.length) return { error: 'You must pick a square that flips at least one disc.' };
  pushSnapshot(g);
  const who = g.turn === 1 ? g.p1Name : g.p2Name;
  g.board[s] = g.turn;
  for (const f of flips) g.board[f] = g.turn;
  g.lastMove = s;
  g.flipped = flips;
  g.moveCount = (g.moveCount || 0) + 1;
  g.updatedAt = Date.now();

  const opp = g.turn === 1 ? 2 : 1;
  const oppMoves = otLegal(g.board, opp);
  const myMoves = otLegal(g.board, g.turn);
  if (!oppMoves.length && !myMoves.length) {
    const { b, w } = otCounts(g.board);
    if (b === w) {
      g.status = 'draw';
      g.resultText = `Draw! ${b}–${w}`;
      g.commentary = 'An exact tie on the board!';
    } else {
      g.status = 'win';
      g.winner = b > w ? 1 : 2;
      g.resultText = `${g.winner === 1 ? g.p1Name : g.p2Name} wins ${Math.max(b, w)}–${Math.min(b, w)}!`;
      g.commentary = `Final count: Black ${b} — White ${w}.`;
    }
    return { ok: true };
  }
  if (oppMoves.length) {
    g.turn = opp;
    g.commentary = `${who} placed ${sqName(s)} and flipped ${flips.length} disc${flips.length === 1 ? '' : 's'}!`;
  } else {
    g.commentary = `${who} flipped ${flips.length} on ${sqName(s)} — opponent has no legal moves and must pass!`;
  }
  return { ok: true };
}
function otAiMove(g, config = null) {
  const moves = otLegal(g.board, g.turn);
  if (!moves.length) return null;
  const posKey = boardSig(g);
  const pickWithMem = sq => {
    if (config && g.aiSide && g.turn === g.aiSide && sq !== null) aiMemory.recordAiDecision(g, posKey, String(sq));
    return sq;
  };
  if (g.aiLevel === 'easy') {
    let scored = moves.map(m => ({ sq: m.sq, key: String(m.sq), s: Math.random() * 10 }));
    if (config) scored = aiMemory.applyPatternAvoidance(config, 'othello', posKey, scored, 'easy', 2.2);
    return pickWithMem(scored[0].sq);
  }
  if (g.aiLevel === 'medium') {
    // Casual: prefers flipping more discs with generous randomness instead of strict corner theory
    let scored = moves.map(m => ({ sq: m.sq, key: String(m.sq), s: m.flips.length * 4 + (Math.random() - 0.5) * 28 }))
      .sort((a, b) => b.s - a.s);
    if (config) scored = aiMemory.applyPatternAvoidance(config, 'othello', posKey, scored, 'medium', 9);
    const pool = scored.slice(0, Math.max(2, Math.ceil(scored.length * 0.6)));
    return pickWithMem(pool[Math.floor(Math.random() * pool.length)].sq);
  }
  // Hard: positional weights + mobility + avoid gifting corners + learned avoidance
  const opp = g.turn === 1 ? 2 : 1;
  let scored = [];
  for (const m of moves) {
    const b2 = [...g.board];
    b2[m.sq] = g.turn;
    for (const f of m.flips) b2[f] = g.turn;
    const oppM = otLegal(b2, opp);
    let score = OT_WEIGHTS[m.sq] + m.flips.length * 2 - oppM.length * 8;
    if (oppM.some(om => om.sq === 0 || om.sq === 7 || om.sq === 56 || om.sq === 63)) score -= 120;
    score += Math.random() * 4;
    scored.push({ sq: m.sq, key: String(m.sq), s: score });
  }
  scored.sort((a, b) => b.s - a.s);
  if (config) scored = aiMemory.applyPatternAvoidance(config, 'othello', posKey, scored, 'hard', 28);
  return pickWithMem(scored[0].sq);
}
function renderOthelloPng(g) {
  const SQ = 58, B = 24, SIZE = B * 2 + SQ * 8;
  const rgba = Buffer.alloc(SIZE * SIZE * 4);
  rect(rgba, SIZE, SIZE, 0, 0, SIZE, SIZE, [14, 34, 24], 1);
  const legalSet = g.status === 'active' ? new Set(otLegal(g.board, g.turn).map(m => m.sq)) : new Set();
  const flipSet = new Set(g.flipped || []);

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const rank = 7 - r;
      const sq = rank * 8 + c;
      const x0 = B + c * SQ, y0 = B + r * SQ;
      rect(rgba, SIZE, SIZE, x0, y0, SQ, SQ, (rank + c) % 2 === 0 ? [34, 108, 68] : [30, 98, 62], 1);
      rect(rgba, SIZE, SIZE, x0, y0, SQ, 1, [14, 48, 28], 0.65);
      rect(rgba, SIZE, SIZE, x0, y0, 1, SQ, [14, 48, 28], 0.65);

      const cx = x0 + SQ / 2, cy = y0 + SQ / 2;
      const v = g.board[sq];
      if (v) {
        circle(rgba, SIZE, SIZE, cx + 1, cy + 2, 22, [0, 0, 0], 0.35);
        if (v === 1) {
          circle(rgba, SIZE, SIZE, cx, cy, 22, [20, 24, 32], 1);
          circle(rgba, SIZE, SIZE, cx - 2, cy - 2, 18, [44, 52, 68], 1);
          circle(rgba, SIZE, SIZE, cx - 6, cy - 6, 6, [148, 163, 184], 0.28);
        } else {
          circle(rgba, SIZE, SIZE, cx, cy, 22, [200, 206, 218], 1);
          circle(rgba, SIZE, SIZE, cx - 2, cy - 2, 18, [248, 250, 252], 1);
          circle(rgba, SIZE, SIZE, cx - 6, cy - 6, 6, [255, 255, 255], 0.7);
        }
        if (sq === g.lastMove) ring(rgba, SIZE, SIZE, cx, cy, 22, 25, [250, 204, 21], 0.95);
        else if (flipSet.has(sq)) ring(rgba, SIZE, SIZE, cx, cy, 21, 23.5, [125, 211, 252], 0.6);
      } else if (legalSet.has(sq)) {
        circle(rgba, SIZE, SIZE, cx, cy, 6, g.turn === 1 ? [15, 23, 42] : [248, 250, 252], 0.45);
      }
    }
  }
  for (let i = 0; i < 8; i++) {
    glyph(rgba, SIZE, SIZE, FILES[i], B + i * SQ + 24, B + SQ * 8 + 5, 2, [167, 216, 188]);
    glyph(rgba, SIZE, SIZE, String(8 - i), 7, B + i * SQ + 22, 2, [167, 216, 188]);
  }
  return encodePng(SIZE, SIZE, rgba);
}

// ============================================================
// 4. TIC-TAC-TOE (3x3)
// ============================================================
const TTT_LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
function newTicTacToe(opts) {
  const g = baseGame('tictactoe', opts);
  g.board = Array(9).fill(0);
  g.commentary = 'X moves first. Tap any open square!';
  return g;
}
function tttFindWin(board) {
  for (const ln of TTT_LINES) {
    const [a, b, c] = ln;
    if (board[a] && board[a] === board[b] && board[b] === board[c]) return { winner: board[a], line: ln };
  }
  return null;
}
function tttMinimax(board, cur, ai) {
  const w = tttFindWin(board);
  if (w) return w.winner === ai ? 10 : -10;
  const open = board.map((v, i) => (v === 0 ? i : -1)).filter(i => i >= 0);
  if (!open.length) return 0;
  const max = cur === ai;
  let best = max ? -Infinity : Infinity;
  for (const i of open) {
    board[i] = cur;
    const v = tttMinimax(board, cur === 1 ? 2 : 1, ai);
    board[i] = 0;
    best = max ? Math.max(best, v) : Math.min(best, v);
  }
  return best;
}
function tttAiMove(g, config = null) {
  const open = g.board.map((v, i) => (v === 0 ? i : -1)).filter(i => i >= 0);
  if (!open.length) return null;
  const posKey = boardSig(g);
  const pickWithMem = i => {
    if (config && g.aiSide && g.turn === g.aiSide && i !== null) aiMemory.recordAiDecision(g, posKey, String(i));
    return i;
  };
  if (g.aiLevel === 'easy') {
    let scored = open.map(i => ({ i, key: String(i), s: Math.random() * 10 }));
    if (config) scored = aiMemory.applyPatternAvoidance(config, 'tictactoe', posKey, scored, 'easy', 2.4);
    return pickWithMem(scored[0].i);
  }
  if (g.aiLevel === 'medium') {
    // Casual: usually takes an instant win, otherwise plays randomly ~70% of the time with gentle learning
    if (Math.random() < 0.8) {
      for (const i of open) {
        g.board[i] = g.turn;
        const w = tttFindWin(g.board);
        g.board[i] = 0;
        if (w) return pickWithMem(i);
      }
    }
    if (Math.random() < 0.7) {
      let scored = open.map(i => ({ i, key: String(i), s: Math.random() * 10 }));
      if (config) scored = aiMemory.applyPatternAvoidance(config, 'tictactoe', posKey, scored, 'medium', 4);
      return pickWithMem(scored[0].i);
    }
  }
  let scored = [];
  for (const i of open) {
    g.board[i] = g.turn;
    const s = tttMinimax(g.board, g.turn === 1 ? 2 : 1, g.turn);
    g.board[i] = 0;
    scored.push({ i, key: String(i), s });
  }
  scored.sort((a, b) => b.s - a.s);
  if (config) scored = aiMemory.applyPatternAvoidance(config, 'tictactoe', posKey, scored, 'hard', 2);
  const best = scored[0].s;
  const picks = scored.filter(x => x.s === best).map(x => x.i);
  return pickWithMem(picks[Math.floor(Math.random() * picks.length)]);
}
function tttMove(g, idx) {
  if (g.status !== 'active') return { error: 'Game is already over.' };
  const i = Number(idx);
  if (!Number.isInteger(i) || i < 0 || i > 8 || g.board[i] !== 0) return { error: 'Pick an empty square.' };
  pushSnapshot(g);
  g.board[i] = g.turn;
  g.lastMove = i;
  g.moveCount = (g.moveCount || 0) + 1;
  g.updatedAt = Date.now();
  const who = g.turn === 1 ? g.p1Name : g.p2Name;
  const w = tttFindWin(g.board);
  if (w) {
    g.status = 'win';
    g.winner = w.winner;
    g.winLine = w.line;
    g.resultText = `${who} wins Tic-Tac-Toe!`;
    g.commentary = `Three in a row for ${who}!`;
    return { ok: true };
  }
  if (!g.board.includes(0)) {
    g.status = 'draw';
    g.resultText = "Cat's game — Draw!";
    g.commentary = 'Nobody blinked. Rematch?';
    return { ok: true };
  }
  g.turn = g.turn === 1 ? 2 : 1;
  g.commentary = `${who} took square ${i + 1}.`;
  return { ok: true };
}
function renderTicTacToePng(g) {
  const SIZE = 420, PAD = 30, CELL = (SIZE - PAD * 2) / 3; // 120 each
  const rgba = Buffer.alloc(SIZE * SIZE * 4);
  rect(rgba, SIZE, SIZE, 0, 0, SIZE, SIZE, [15, 21, 32], 1);
  // Grid lines
  for (let i = 1; i <= 2; i++) {
    line(rgba, SIZE, SIZE, PAD + CELL * i, PAD, PAD + CELL * i, SIZE - PAD, 3, [71, 85, 105], 1);
    line(rgba, SIZE, SIZE, PAD, PAD + CELL * i, SIZE - PAD, PAD + CELL * i, 3, [71, 85, 105], 1);
  }
  for (let i = 0; i < 9; i++) {
    const r = Math.floor(i / 3), c = i % 3;
    const cx = PAD + c * CELL + CELL / 2, cy = PAD + r * CELL + CELL / 2;
    const v = g.board[i];
    if (v === 1) {
      line(rgba, SIZE, SIZE, cx - 32, cy - 32, cx + 32, cy + 32, 7, [99, 102, 241], 1);
      line(rgba, SIZE, SIZE, cx + 32, cy - 32, cx - 32, cy + 32, 7, [99, 102, 241], 1);
    } else if (v === 2) {
      ring(rgba, SIZE, SIZE, cx, cy, 27, 40, [244, 63, 94], 1);
    }
  }
  if (g.winLine?.length === 3) {
    const a = g.winLine[0], b = g.winLine[2];
    const ax = PAD + (a % 3) * CELL + CELL / 2, ay = PAD + Math.floor(a / 3) * CELL + CELL / 2;
    const bx = PAD + (b % 3) * CELL + CELL / 2, by = PAD + Math.floor(b / 3) * CELL + CELL / 2;
    line(rgba, SIZE, SIZE, ax, ay, bx, by, 5, [250, 204, 21], 0.95);
  }
  return encodePng(SIZE, SIZE, rgba);
}

// ============================================================
// Unified APIs (engine + PNG + Discord commands/components)
// ============================================================
function createGame(type, opts) {
  if (type === 'connect4') return newConnect4(opts);
  if (type === 'checkers') return newCheckers(opts);
  if (type === 'othello') return newOthello(opts);
  return newTicTacToe(opts);
}

function renderGamePng(g, sel = -1) {
  if (g.type === 'connect4') return renderConnect4Png(g);
  if (g.type === 'checkers') return renderCheckersPng(g, sel);
  if (g.type === 'othello') return renderOthelloPng(g);
  return renderTicTacToePng(g);
}

function applyAiTurnIfNeeded(g, config = null) {
  let guard = 0;
  while (g.status === 'active' && g.aiSide && g.turn === g.aiSide && guard++ < 8) {
    if (g.type === 'connect4') {
      const col = c4AiMove(g, config);
      if (col === null) break;
      c4Move(g, col);
    } else if (g.type === 'checkers') {
      const m = ckAiMove(g, config);
      if (!m) break;
      ckMove(g, m.from, m.to);
    } else if (g.type === 'othello') {
      const sq = otAiMove(g, config);
      if (sq === null) break;
      otMove(g, sq);
    } else {
      const idx = tttAiMove(g, config);
      if (idx === null) break;
      tttMove(g, idx);
    }
  }
}

function clientState(g) {
  const { history, aiTrace, ...rest } = g;
  const out = {
    ...rest,
    aiThinking: Boolean(g.aiThinking),
    canUndo: Boolean(history?.length),
    moveCount: g.moveCount || 0,
  };
  if (g.type === 'connect4') out.legalMoves = g.status === 'active' ? c4Legal(g) : [];
  if (g.type === 'checkers') out.legalMoves = g.status === 'active' ? ckLegal(g) : [];
  if (g.type === 'othello') {
    out.counts = otCounts(g.board);
    out.legalMoves = g.status === 'active' ? otLegal(g.board, g.turn).map(m => ({ sq: m.sq, flips: m.flips.length })) : [];
  }
  if (g.type === 'tictactoe') out.legalMoves = g.status === 'active' ? g.board.map((v, i) => (v === 0 ? i : -1)).filter(i => i >= 0) : [];
  return out;
}

function recordStats(config, save, g) {
  if (!config || typeof save !== 'function' || g.status === 'active') return;
  config.arcadeStats ||= {};
  const bump = (id, name, field) => {
    if (!id || id === 'ai' || id === 'p1' || id === 'p2') return;
    config.arcadeStats[id] ||= { name: name || 'Player', wins: 0, losses: 0, draws: 0 };
    config.arcadeStats[id].name = name || config.arcadeStats[id].name;
    config.arcadeStats[id][field]++;
  };
  if (g.winner === 1) { bump(g.p1Id, g.p1Name, 'wins'); bump(g.p2Id, g.p2Name, 'losses'); }
  else if (g.winner === 2) { bump(g.p2Id, g.p2Name, 'wins'); bump(g.p1Id, g.p1Name, 'losses'); }
  else { bump(g.p1Id, g.p1Name, 'draws'); bump(g.p2Id, g.p2Name, 'draws'); }
  if (g.aiSide && !g.aiRecorded) {
    g.aiRecorded = true;
    const outcome = g.winner === 0 ? 'draw' : (g.winner === g.aiSide ? 'win' : 'loss');
    const ev = aiMemory.recordOutcome(config, save, g.type, outcome, g.aiTrace || []);
    if (ev.evolved && ev.notice) {
      g.evolutionNotice = ev.notice;
      g.commentary = `${g.commentary ? g.commentary + '\n' : ''}${ev.notice}`;
    }
  }
  save();
}

function saveGames(config, save) {
  if (!config || typeof save !== 'function') return;
  config.boardGames = [...activeBoardGames.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 30)
    .map(({ history, aiTrace, ...rest }) => rest);
  save();
}
const aiThinkingTimers = new Map();

const PLAYER_COLORS = {
  connect4: { p1: { emoji: '🔴', label: 'Red' }, p2: { emoji: '🟡', label: 'Yellow' } },
  checkers: { p1: { emoji: '🔴', label: 'Red' }, p2: { emoji: '⚫', label: 'Black' } },
  othello: { p1: { emoji: '⚫', label: 'Black' }, p2: { emoji: '⚪', label: 'White' } },
  tictactoe: { p1: { emoji: '❌', label: 'X' }, p2: { emoji: '⭕', label: 'O' } },
};

function aiThinkDelayMs(level = 'medium', moveCount = 0) {
  if (moveCount <= 1) return Math.round(800 + Math.random() * 550);
  if (level === 'easy') return Math.round(850 + Math.random() * 750);
  if (level === 'hard') return Math.round(1600 + Math.random() * 1400);
  return Math.round(1150 + Math.random() * 1050);
}

function cancelAiMove(g) {
  if (!g) return;
  const t = aiThinkingTimers.get(g.id);
  if (t) {
    clearTimeout(t);
    aiThinkingTimers.delete(g.id);
  }
  g.aiThinking = false;
}

function scheduleAiMove(g, { config, save, isDiscord = false, onComplete } = {}) {
  if (!g || g.status !== 'active' || !g.aiSide || g.turn !== g.aiSide) return false;
  cancelAiMove(g);
  g.aiThinking = true;
  const colors = PLAYER_COLORS[g.type] || PLAYER_COLORS.connect4;
  const aiCol = g.aiSide === 1 ? colors.p1 : colors.p2;
  const aiName = g.aiSide === 1 ? g.p1Name : g.p2Name;
  g.commentary = `🤖 ${aiName} (${aiCol.label}) is thinking...`;
  g.updatedAt = Date.now();
  const delay = aiThinkDelayMs(g.aiLevel, g.moveCount || 0);
  const timer = setTimeout(() => {
    aiThinkingTimers.delete(g.id);
    if (g.status !== 'active' || !g.aiThinking || g.turn !== g.aiSide) {
      g.aiThinking = false;
      return;
    }
    try {
      g.aiThinking = false;
      applyAiTurnIfNeeded(g, config);
      if (g.status !== 'active') {
        if (isDiscord && config && typeof save === 'function') {
          recordStats(config, save, g);
        } else if (g.aiSide && !g.aiRecorded && config && typeof save === 'function') {
          g.aiRecorded = true;
          const outcome = g.winner === 0 ? 'draw' : (g.winner === g.aiSide ? 'win' : 'loss');
          const ev = aiMemory.recordOutcome(config, save, g.type, outcome, g.aiTrace || []);
          if (ev.evolved && ev.notice) {
            g.evolutionNotice = ev.notice;
            g.commentary = `${g.commentary ? g.commentary + ' ' : ''}${ev.notice}`;
          }
        }
      }
      if (isDiscord && config && typeof save === 'function') saveGames(config, save);
      if (typeof onComplete === 'function') Promise.resolve(onComplete(g)).catch(() => {});
    } catch {
      g.aiThinking = false;
    }
  }, delay);
  if (typeof timer.unref === 'function') timer.unref();
  aiThinkingTimers.set(g.id, timer);
  return true;
}

function loadGames(config) {
  for (const t of aiThinkingTimers.values()) clearTimeout(t);
  aiThinkingTimers.clear();
  activeBoardGames.clear();
  for (const g of (config?.boardGames || [])) {
    if (g?.id && g?.type) {
      g.aiThinking = false;
      activeBoardGames.set(g.id, g);
    }
  }
}

function makeBoardCommand(name, desc) {
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(desc)
    .addUserOption(o => o.setName('opponent').setDescription('Challenge a member (leave empty to play Bot AI)'))
    .addStringOption(o => o.setName('difficulty').setDescription('Bot AI difficulty').addChoices(
      { name: 'Easy', value: 'easy' },
      { name: 'Medium', value: 'medium' },
      { name: 'Hard', value: 'hard' },
    ));
}
const boardCommands = [
  makeBoardCommand('connect4', 'Play Connect Four against a friend or Bot AI!'),
  makeBoardCommand('checkers', 'Play Checkers (with mandatory jumps & kings)!'),
  makeBoardCommand('othello', 'Play Othello / Reversi with smart AI!'),
  makeBoardCommand('tictactoe', 'Play Tic-Tac-Toe right inside Discord buttons!'),
];
const commandNames = new Set(['connect4', 'checkers', 'othello', 'tictactoe']);

const IDLE_TIMEOUT_MS = 180_000;
let linkResolver = null;

function setLinkResolver(fn) {
  linkResolver = typeof fn === 'function' ? fn : null;
}

function makeLaunchButton(g, label = 'Play on board') {
  let url = '';
  try { url = linkResolver ? linkResolver(g.type, g.id) : ''; } catch {}
  if (url && /^https?:\/\//i.test(url)) {
    return new ButtonBuilder().setLabel(label).setEmoji('🎮').setStyle(ButtonStyle.Link).setURL(url);
  }
  return new ButtonBuilder().setCustomId(`bg:launch:${g.id}`).setLabel(label).setEmoji('🎮').setStyle(ButtonStyle.Success);
}

function findActiveGameForUser(userId, excludeGameId = null) {
  if (!userId || userId === 'ai' || userId === 'player' || userId === 'p1' || userId === 'p2') return null;
  for (const g of activeBoardGames.values()) {
    if (excludeGameId && g.id === excludeGameId) continue;
    if (g.status !== 'active') continue;
    if (g.p1Id === userId || g.p2Id === userId) return g;
  }
  return null;
}

function checkBoardIdle(g, now = Date.now()) {
  if (g.status !== 'active') return false;
  const ref = g.updatedAt || g.createdAt || now;
  if (now - ref < IDLE_TIMEOUT_MS) return false;
  const idleSide = g.turn;
  const winnerSide = idleSide === 1 ? 2 : 1;
  const idleName = idleSide === 1 ? g.p1Name : g.p2Name;
  const winnerName = winnerSide === 1 ? g.p1Name : g.p2Name;
  g.status = 'resigned';
  g.winner = winnerSide;
  g.resultText = `${winnerName} wins — ${idleName} was auto-resigned (180s inactive).`;
  g.commentary = `💤 ${idleName} made no move for 180 seconds and was automatically resigned.`;
  g.updatedAt = now;
  return true;
}

function sweepGames({ config, save, onEnd } = {}) {
  const now = Date.now();
  const ended = [];
  for (const g of activeBoardGames.values()) {
    if (checkBoardIdle(g, now)) {
      selectedSquare.delete(g.id);
      if (config && typeof save === 'function') recordStats(config, save, g);
      ended.push(g);
    }
  }
  if (ended.length && config && typeof save === 'function') {
    saveGames(config, save);
    if (typeof onEnd === 'function') {
      for (const g of ended) Promise.resolve(onEnd(g, 'idle_resign')).catch(() => {});
    }
  }
  return ended;
}

function buildDiscordPayload(g) {
  const meta = GAME_META[g.type];
  const colors = PLAYER_COLORS[g.type] || PLAYER_COLORS.connect4;
  const turnCol = g.turn === 1 ? colors.p1 : colors.p2;
  const turnName = g.turn === 1 ? g.p1Name : g.p2Name;
  const sel = selectedSquare.get(g.id) ?? -1;
  const png = g.type === 'tictactoe' ? null : renderGamePng(g, sel);
  const files = png ? [new AttachmentBuilder(png, { name: `${g.type}-${g.id}.png` })] : [];

  let extra = '';
  if (g.type === 'othello') {
    const { b, w } = otCounts(g.board);
    extra = `\n⚫ Black: **${b}** · ⚪ White: **${w}**`;
  }
  const colorRoster = `${colors.p1.emoji} **${colors.p1.label}:** ${g.p1Name}  ·  ${colors.p2.emoji} **${colors.p2.label}:** ${g.p2Name}`;
  const idleAtSec = Math.floor(((g.updatedAt || g.createdAt || Date.now()) + IDLE_TIMEOUT_MS) / 1000);
  const idleLine = g.status === 'active' ? `\n💤 Auto-resign if idle: <t:${idleAtSec}:R>` : '';
  const evoWarn = g.status === 'active' && g.aiSide && g.aiWarning ? `\n${g.aiWarning}` : '';
  const turnLine = g.status === 'active'
    ? (g.aiThinking
      ? `🤖 **${turnName} (${turnCol.label})** is thinking...`
      : `${turnCol.emoji} Turn: **${turnName} (${turnCol.label})**`)
    : `🏁 **${g.resultText}**`;
  const desc = `${colorRoster}\n${turnLine}` + idleLine + extra + (g.commentary ? `\n${g.commentary}` : '') + evoWarn;

  const emb = new EmbedBuilder()
    .setColor(g.status === 'active' ? meta.color : 0x22c55e)
    .setTitle(`${meta.label} · ${g.p1Name} (${colors.p1.label}) vs ${g.p2Name} (${colors.p2.label})`)
    .setDescription(desc)
    .setFooter({ text: `Game ID: ${g.id}${g.aiSide ? ' · AI: ' + g.aiLevel : ' · PvP'}` });
  if (png) emb.setImage(`attachment://${g.type}-${g.id}.png`);

  const components = [];
  if (g.status === 'active') {
    if (g.type === 'connect4') {
      const open = new Set(c4Legal(g));
      components.push(new ActionRowBuilder().addComponents(
        ...[0, 1, 2, 3].map(c => new ButtonBuilder().setCustomId(`bg:c4:${g.id}:${c}`).setLabel(String(c + 1)).setStyle(ButtonStyle.Primary).setDisabled(!open.has(c))),
      ));
      components.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`bg:c4:${g.id}:4`).setLabel('5').setStyle(ButtonStyle.Primary).setDisabled(!open.has(4)),
        new ButtonBuilder().setCustomId(`bg:c4:${g.id}:5`).setLabel('6').setStyle(ButtonStyle.Primary).setDisabled(!open.has(5)),
        new ButtonBuilder().setCustomId(`bg:c4:${g.id}:6`).setLabel('7').setStyle(ButtonStyle.Primary).setDisabled(!open.has(6)),
        makeLaunchButton(g),
        new ButtonBuilder().setCustomId(`bg:resign:${g.id}`).setLabel('Resign').setStyle(ButtonStyle.Danger),
      ));
    } else if (g.type === 'tictactoe') {
      for (let r = 0; r < 3; r++) {
        components.push(new ActionRowBuilder().addComponents(
          ...[0, 1, 2].map(c => {
            const idx = r * 3 + c;
            const v = g.board[idx];
            return new ButtonBuilder()
              .setCustomId(`bg:ttt:${g.id}:${idx}`)
              .setLabel(v === 1 ? 'X' : v === 2 ? 'O' : '\u200b')
              .setStyle(v === 1 ? ButtonStyle.Primary : v === 2 ? ButtonStyle.Danger : ButtonStyle.Secondary)
              .setDisabled(v !== 0);
          }),
        ));
      }
      components.push(new ActionRowBuilder().addComponents(
        makeLaunchButton(g),
        new ButtonBuilder().setCustomId(`bg:resign:${g.id}`).setLabel('Resign').setStyle(ButtonStyle.Danger),
      ));
    } else if (g.type === 'checkers') {
      const legal = ckLegal(g);
      const byFrom = new Map();
      for (const m of legal) {
        if (!byFrom.has(m.from)) byFrom.set(m.from, []);
        byFrom.get(m.from).push(m);
      }
      const pieceOpts = [...byFrom.entries()].slice(0, 25).map(([from, ms]) => ({
        label: `${sqName(from)} (${ckKing(g.board[from]) ? 'King' : 'Piece'} · ${ms.length} move${ms.length === 1 ? '' : 's'})`,
        value: String(from),
        default: from === sel,
      }));
      if (pieceOpts.length) {
        components.push(new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder().setCustomId(`bg:ckpiece:${g.id}`).setPlaceholder('1️⃣ Select a piece to move...').addOptions(pieceOpts),
        ));
      }
      if (sel >= 0 && byFrom.has(sel)) {
        components.push(new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder().setCustomId(`bg:ckmove:${g.id}`).setPlaceholder(`2️⃣ Move ${sqName(sel)} to...`).addOptions(
            byFrom.get(sel).slice(0, 25).map(m => ({
              label: `${sqName(m.from)} → ${sqName(m.to)}${m.cap !== undefined ? ' (Capture!)' : ''}`,
              value: `${m.from}:${m.to}`,
            })),
          ),
        ));
      }
      components.push(new ActionRowBuilder().addComponents(
        makeLaunchButton(g),
        new ButtonBuilder().setCustomId(`bg:resign:${g.id}`).setLabel('Resign').setStyle(ButtonStyle.Danger),
      ));
    } else if (g.type === 'othello') {
      const legal = otLegal(g.board, g.turn).slice(0, 25);
      if (legal.length) {
        components.push(new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder().setCustomId(`bg:ot:${g.id}`).setPlaceholder('Pick a square to place your disc...').addOptions(
            legal.map(m => ({ label: `${sqName(m.sq)} (flips ${m.flips.length})`, value: String(m.sq) })),
          ),
        ));
      }
      components.push(new ActionRowBuilder().addComponents(
        makeLaunchButton(g),
        new ButtonBuilder().setCustomId(`bg:resign:${g.id}`).setLabel('Resign').setStyle(ButtonStyle.Danger),
      ));
    }
  } else {
    if (g.type === 'tictactoe') {
      for (let r = 0; r < 3; r++) {
        components.push(new ActionRowBuilder().addComponents(
          ...[0, 1, 2].map(c => {
            const idx = r * 3 + c;
            const v = g.board[idx];
            const isWin = g.winLine?.includes(idx);
            return new ButtonBuilder()
              .setCustomId(`bg:dead:${g.id}:${idx}`)
              .setLabel(v === 1 ? 'X' : v === 2 ? 'O' : '\u200b')
              .setStyle(isWin ? ButtonStyle.Success : v === 1 ? ButtonStyle.Primary : v === 2 ? ButtonStyle.Danger : ButtonStyle.Secondary)
              .setDisabled(true);
          }),
        ));
      }
    }
    components.push(new ActionRowBuilder().addComponents(
      makeLaunchButton(g, 'Open board'),
      new ButtonBuilder().setCustomId(`bg:rematch:${g.id}`).setLabel('Rematch').setStyle(ButtonStyle.Primary),
    ));
  }
  return { embeds: [emb], files, components };
}

function isAllowedTurn(g, userId) {
  if (g.aiSide) return userId === (g.aiSide === 1 ? g.p2Id : g.p1Id);
  return userId === (g.turn === 1 ? g.p1Id : g.p2Id);
}
function isPlayer(g, userId) {
  return userId === g.p1Id || userId === g.p2Id;
}

async function handleSlash(i, { config, save, trackCommand }) {
  await i.deferReply();
  const type = i.commandName;
  if (trackCommand) trackCommand(type);
  const opp = i.options.getUser('opponent');
  const difficulty = i.options.getString('difficulty') || 'medium';
  if (opp && opp.id === i.user.id) {
    return i.editReply('Pick another member to challenge — or leave `opponent` empty to play the Bot AI!');
  }
  sweepGames({ config, save });
  const myActive = findActiveGameForUser(i.user.id);
  if (myActive) {
    return i.editReply({
      content: `⛔ You already have an active **${GAME_META[myActive.type]?.label || myActive.type}** game (ID: \`${myActive.id}\`). Finish or resign it first — or wait 180s of inactivity for auto-resign.`,
      allowedMentions: { parse: [] },
    });
  }
  const vsBot = !opp || opp.bot;
  if (!vsBot) {
    const oppActive = findActiveGameForUser(opp.id);
    if (oppActive) {
      return i.editReply({
        content: `⛔ <@${opp.id}> is already playing an active **${GAME_META[oppActive.type]?.label || oppActive.type}** game (ID: \`${oppActive.id}\`).`,
        allowedMentions: { parse: [] },
      });
    }
  }
  const p1Name = i.member?.displayName || i.user.displayName || i.user.username;
  const p2Name = vsBot ? undefined : (opp.globalName || opp.displayName || opp.username);
  const g = createGame(type, {
    p1Id: i.user.id,
    p1Name,
    p2Id: vsBot ? 'ai' : opp.id,
    p2Name,
    aiLevel: difficulty,
    guildId: i.guildId,
    channelId: i.channelId,
  });
  if (g.aiSide) {
    g.aiWarning = aiMemory.getWarningLine(config, type, g.aiLevel);
    g.aiTrace = [];
    g.aiRecorded = false;
    g.evolutionNotice = '';
  }
  activeBoardGames.set(g.id, g);
  if (activeBoardGames.size > 40) activeBoardGames.delete(activeBoardGames.keys().next().value);
  saveGames(config, save);
  const msg = await i.editReply(buildDiscordPayload(g));
  if (msg?.id) {
    g.messageId = msg.id;
    saveGames(config, save);
  }
  return msg;
}

async function handleComponent(i, { config, save, onAiDone }) {
  const parts = String(i.customId || '').split(':');
  if (parts[0] !== 'bg' || parts.length < 3) return;
  const [, action, gameId, arg] = parts;
  const g = activeBoardGames.get(gameId);
  if (!g) return i.reply({ content: 'This game has expired. Start a new one!', flags: MessageFlags.Ephemeral });

  if (action === 'rematch') {
    if (!isPlayer(g, i.user.id)) return i.reply({ content: 'Only the players can start a rematch.', flags: MessageFlags.Ephemeral });
    sweepGames({ config, save });
    const otherId = i.user.id === g.p1Id ? g.p2Id : g.p1Id;
    if (findActiveGameForUser(i.user.id, g.id)) {
      return i.reply({ content: '⛔ Finish or resign your other active game before starting a rematch!', flags: MessageFlags.Ephemeral });
    }
    if (otherId && otherId !== 'ai' && findActiveGameForUser(otherId, g.id)) {
      return i.reply({ content: '⛔ Your opponent is already playing another active game!', flags: MessageFlags.Ephemeral });
    }
    cancelAiMove(g);
    const next = createGame(g.type, {
      p1Id: g.p2Id === 'ai' ? g.p1Id : g.p2Id,
      p1Name: g.p2Id === 'ai' ? g.p1Name : g.p2Name,
      p2Id: g.p2Id === 'ai' ? 'ai' : g.p1Id,
      p2Name: g.p2Id === 'ai' ? g.p2Name : g.p1Name,
      aiLevel: g.aiLevel,
      guildId: g.guildId,
      channelId: g.channelId,
    });
    next.id = g.id;
    next.messageId = g.messageId || null;
    if (next.aiSide) {
      next.aiWarning = aiMemory.getWarningLine(config, next.type, next.aiLevel);
      next.aiTrace = [];
      next.aiRecorded = false;
      next.evolutionNotice = '';
    }
    activeBoardGames.set(g.id, next);
    selectedSquare.delete(g.id);
    saveGames(config, save);
    return i.update(buildDiscordPayload(next));
  }

  if (g.status === 'active' && checkBoardIdle(g)) {
    cancelAiMove(g);
    selectedSquare.delete(g.id);
    recordStats(config, save, g);
    saveGames(config, save);
    return i.update(buildDiscordPayload(g));
  }

  if (g.status !== 'active') return i.reply({ content: 'Game is already over.', flags: MessageFlags.Ephemeral });

  if (action === 'resign') {
    if (!isPlayer(g, i.user.id)) return i.reply({ content: 'Only players can resign.', flags: MessageFlags.Ephemeral });
    cancelAiMove(g);
    const loser = i.user.id === g.p1Id ? 1 : 2;
    g.status = 'resigned';
    g.winner = loser === 1 ? 2 : 1;
    g.resultText = `${g.winner === 1 ? g.p1Name : g.p2Name} wins — ${loser === 1 ? g.p1Name : g.p2Name} resigned.`;
    g.commentary = 'Good game!';
    selectedSquare.delete(g.id);
    recordStats(config, save, g);
    saveGames(config, save);
    return i.update(buildDiscordPayload(g));
  }

  if (g.aiThinking) {
    return i.reply({ content: '🤖 Hold on — Bot AI is still thinking!', flags: MessageFlags.Ephemeral });
  }

  if (!isAllowedTurn(g, i.user.id)) {
    const colors = PLAYER_COLORS[g.type] || PLAYER_COLORS.connect4;
    const waitCol = g.turn === 1 ? colors.p1 : colors.p2;
    return i.reply({ content: `It's **${g.turn === 1 ? g.p1Name : g.p2Name} (${waitCol.label})**'s turn!`, flags: MessageFlags.Ephemeral });
  }

  let res = { ok: true };
  if (action === 'c4') res = c4Move(g, arg);
  else if (action === 'ttt') res = tttMove(g, arg);
  else if (action === 'ckpiece' && i.isStringSelectMenu()) {
    selectedSquare.set(g.id, Number(i.values[0]));
    return i.update(buildDiscordPayload(g));
  } else if (action === 'ckmove' && i.isStringSelectMenu()) {
    const [from, to] = String(i.values[0]).split(':');
    res = ckMove(g, from, to);
    if (res.ok && !res.multiJump) selectedSquare.delete(g.id);
    else if (res.multiJump) selectedSquare.set(g.id, Number(to));
  } else if (action === 'ot' && i.isStringSelectMenu()) {
    res = otMove(g, i.values[0]);
  }
  if (res.error) return i.reply({ content: res.error, flags: MessageFlags.Ephemeral });

  if (g.status === 'active' && g.aiSide && g.turn === g.aiSide) {
    scheduleAiMove(g, {
      config,
      save,
      isDiscord: true,
      onComplete: (done) => (onAiDone ? onAiDone(done) : null),
    });
  }
  if (g.status !== 'active') recordStats(config, save, g);
  saveGames(config, save);
  return i.update(buildDiscordPayload(g));
}

module.exports = {
  GAME_META,
  IDLE_TIMEOUT_MS,
  boardCommands,
  commandNames,
  activeBoardGames,
  setLinkResolver,
  findActiveGameForUser,
  checkBoardIdle,
  sweepGames,
  createGame,
  c4Move,
  ckMove,
  otMove,
  tttMove,
  undoGame,
  applyAiTurnIfNeeded,
  PLAYER_COLORS,
  aiThinkDelayMs,
  cancelAiMove,
  scheduleAiMove,
  clientState,
  renderGamePng,
  loadGames,
  saveGames,
  buildDiscordPayload,
  handleSlash,
  handleComponent,
};
