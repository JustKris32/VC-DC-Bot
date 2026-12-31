const zlib = require('zlib');
const crypto = require('crypto');
const aiMemory = require('./aiMemory');

// ============================================================
// Pure-JS PNG Encoder (zero native dependencies)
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
    raw[y * (width * 4 + 1)] = 0; // filter none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ============================================================
// Themes & Crisp Vector-Rasterized Chess Piece Sprites
// ============================================================
const THEMES = {
  slate: {
    label: 'Slate',
    border: [18, 23, 34],
    labelText: [148, 163, 184],
    light: [125, 135, 158],
    dark: [54, 65, 86],
    lastLight: [130, 148, 214],
    lastDark: [88, 101, 200],
    sel: [99, 102, 241],
    check: [220, 58, 66],
    dot: [24, 30, 44],
    whiteFill: [245, 247, 252],
    whiteShade: [204, 212, 228],
    whiteStroke: [26, 32, 46],
    blackFill: [30, 35, 48],
    blackShade: [14, 17, 24],
    blackStroke: [215, 222, 238],
  },
  walnut: {
    label: 'Walnut',
    border: [46, 31, 22],
    labelText: [224, 198, 164],
    light: [240, 217, 181],
    dark: [181, 136, 99],
    lastLight: [205, 210, 106],
    lastDark: [170, 162, 58],
    sel: [95, 168, 120],
    check: [214, 58, 58],
    dot: [58, 42, 28],
    whiteFill: [255, 251, 242],
    whiteShade: [224, 210, 186],
    whiteStroke: [48, 32, 20],
    blackFill: [48, 34, 26],
    blackShade: [24, 16, 12],
    blackStroke: [232, 214, 188],
  },
  emerald: {
    label: 'Emerald',
    border: [18, 38, 30],
    labelText: [167, 216, 188],
    light: [235, 236, 208],
    dark: [115, 149, 82],
    lastLight: [245, 246, 130],
    lastDark: [185, 202, 67],
    sel: [56, 189, 248],
    check: [220, 58, 66],
    dot: [28, 52, 34],
    whiteFill: [252, 253, 246],
    whiteShade: [214, 222, 198],
    whiteStroke: [28, 44, 28],
    blackFill: [34, 46, 38],
    blackShade: [16, 24, 18],
    blackStroke: [226, 234, 214],
  },
  crimson: {
    label: 'Crimson',
    border: [28, 16, 24],
    labelText: [216, 174, 184],
    light: [226, 208, 212],
    dark: [128, 56, 74],
    lastLight: [238, 196, 118],
    lastDark: [176, 118, 56],
    sel: [236, 72, 153],
    check: [255, 68, 68],
    dot: [48, 20, 30],
    whiteFill: [252, 246, 248],
    whiteShade: [220, 202, 208],
    whiteStroke: [42, 18, 28],
    blackFill: [36, 22, 30],
    blackShade: [16, 10, 14],
    blackStroke: [236, 210, 218],
  },
};
const THEME_ORDER = ['slate', 'walnut', 'emerald', 'crimson'];

// 5x7 crisp bitmap font for board coordinates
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

// Signed-distance / layered polygon primitives on a normalized 0..100 sprite grid
// Produces crisp, smooth, Staunton-inspired silhouettes with shading at any resolution
function pointInPoly(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1];
    const xj = pts[j][0], yj = pts[j][1];
    const intersect = ((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}
function inCircle(x, y, cx, cy, r) {
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
function inEllipse(x, y, cx, cy, rx, ry) {
  return ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
}
function inRect(x, y, x0, y0, x1, y1) {
  return x >= x0 && x <= x1 && y >= y0 && y <= y1;
}

// Each shape function returns true if normalized (x,y in 0..100) is inside the piece body
const PIECE_SHAPES = {
  p(x, y) {
    return inCircle(x, y, 50, 29, 13)
      || inEllipse(x, y, 50, 44, 15, 5.5)
      || pointInPoly(x, y, [[41, 46], [59, 46], [66, 74], [34, 74]])
      || inEllipse(x, y, 50, 76, 23, 6.5)
      || inRect(x, y, 24, 78, 76, 86);
  },
  r(x, y) {
    const battlements = inRect(x, y, 26, 17, 37, 29)
      || inRect(x, y, 44, 17, 56, 29)
      || inRect(x, y, 63, 17, 74, 29)
      || inRect(x, y, 26, 25, 74, 34);
    const body = pointInPoly(x, y, [[30, 34], [70, 34], [64, 41], [36, 41]])
      || pointInPoly(x, y, [[36, 41], [64, 41], [67, 72], [33, 72]])
      || pointInPoly(x, y, [[27, 72], [73, 72], [77, 79], [23, 79]])
      || inRect(x, y, 21, 79, 79, 87);
    return battlements || body;
  },
  n(x, y) {
    // Classic noble knight facing left
    const poly = [
      [25, 86], [76, 86], [75, 78], [67, 73],
      [69, 54], [67, 38], [59, 25], [50, 17],
      [44, 12], [43, 20], [38, 17], [37, 25],
      [29, 34], [21, 46], [19, 53], [26, 56],
      [34, 52], [41, 46], [42, 52], [36, 62],
      [28, 73], [24, 79],
    ];
    return pointInPoly(x, y, poly) || inEllipse(x, y, 50, 82, 26, 5.5);
  },
  b(x, y) {
    const mitre = inCircle(x, y, 50, 16, 6)
      || inEllipse(x, y, 50, 39, 17, 20)
      || inEllipse(x, y, 50, 58, 15, 5)
      || pointInPoly(x, y, [[39, 59], [61, 59], [67, 74], [33, 74]])
      || inEllipse(x, y, 50, 77, 23, 6.5)
      || inRect(x, y, 22, 79, 78, 87);
    // Diagonal slash cutout on bishop mitre handled in detail mask
    return mitre;
  },
  q(x, y) {
    const balls = inCircle(x, y, 19, 28, 5.5)
      || inCircle(x, y, 33, 20, 5.5)
      || inCircle(x, y, 50, 16, 6)
      || inCircle(x, y, 67, 20, 5.5)
      || inCircle(x, y, 81, 28, 5.5);
    const crown = pointInPoly(x, y, [
      [19, 30], [29, 64], [71, 64], [81, 30],
      [66, 48], [67, 22], [55, 46], [50, 18],
      [45, 46], [33, 22], [34, 48],
    ]);
    const base = inEllipse(x, y, 50, 67, 23, 6)
      || inEllipse(x, y, 50, 77, 25, 6.5)
      || inRect(x, y, 21, 79, 79, 87);
    return balls || crown || base;
  },
  k(x, y) {
    const cross = inRect(x, y, 45.5, 9, 54.5, 29) || inRect(x, y, 39, 15, 61, 23);
    const crown = inEllipse(x, y, 34, 44, 17, 17)
      || inEllipse(x, y, 66, 44, 17, 17)
      || inEllipse(x, y, 50, 39, 14, 16)
      || pointInPoly(x, y, [[24, 54], [76, 54], [69, 69], [31, 69]]);
    const base = inEllipse(x, y, 50, 71, 22, 6)
      || inEllipse(x, y, 50, 79, 25, 6)
      || inRect(x, y, 21, 80, 79, 87);
    return cross || crown || base;
  },
};

function isDetailLine(pieceType, x, y) {
  if (pieceType === 'b') {
    // Diagonal mitre slit
    const d = Math.abs((x - 45) + (y - 43) * 0.9);
    if (y > 30 && y < 48 && x > 40 && x < 60 && d < 2.2) return true;
    // Collar seam
    if (Math.abs(y - 58) < 1.5 && x > 37 && x < 63) return true;
  }
  if (pieceType === 'n') {
    // Eye & nostril + mane groove
    if (inCircle(x, y, 37, 34, 3.0)) return true;
    if (inCircle(x, y, 24, 49, 1.9)) return true;
    if (x > 55 && x < 61 && y > 32 && y < 60 && Math.abs(x - (56 + (y - 32) * 0.14)) < 1.6) return true;
  }
  if (pieceType === 'r') {
    if (Math.abs(y - 40) < 1.6 && x > 33 && x < 67) return true;
    if (Math.abs(y - 72) < 1.6 && x > 28 && x < 72) return true;
  }
  if (pieceType === 'q') {
    if (Math.abs(y - 64) < 1.6 && x > 28 && x < 72) return true;
    if (Math.abs(y - 72) < 1.5 && x > 26 && x < 74) return true;
  }
  if (pieceType === 'k') {
    if (Math.abs(y - 56) < 1.5 && x > 28 && x < 72) return true;
    if (Math.abs(y - 69) < 1.6 && x > 27 && x < 73) return true;
    if (Math.abs(x - 50) < 1.5 && y > 34 && y < 56) return true;
  }
  if (pieceType === 'p') {
    if (Math.abs(y - 44) < 1.5 && x > 37 && x < 63) return true;
    if (Math.abs(y - 74) < 1.5 && x > 28 && x < 72) return true;
  }
  return false;
}

// Cache piece masks (60x60 supersampled 2x2) per pieceType
const MASK_SIZE = 60;
const SPRITE_MASKS = {};
function getPieceMask(type) {
  if (SPRITE_MASKS[type]) return SPRITE_MASKS[type];
  const fn = PIECE_SHAPES[type];
  // 0 = empty, 1 = stroke/outline, 2 = fill, 3 = shade, 4 = detail cutout
  const inside = new Uint8Array(MASK_SIZE * MASK_SIZE);
  for (let py = 0; py < MASK_SIZE; py++) {
    for (let px = 0; px < MASK_SIZE; px++) {
      let hits = 0;
      for (let sy = 0; sy < 2; sy++) {
        for (let sx = 0; sx < 2; sx++) {
          const nx = ((px + (sx + 0.5) / 2) / MASK_SIZE) * 100;
          const ny = ((py + (sy + 0.5) / 2) / MASK_SIZE) * 100;
          if (fn(nx, ny)) hits++;
        }
      }
      inside[py * MASK_SIZE + px] = hits; // 0..4
    }
  }
  const mask = new Uint8Array(MASK_SIZE * MASK_SIZE);
  for (let py = 0; py < MASK_SIZE; py++) {
    for (let px = 0; px < MASK_SIZE; px++) {
      const idx = py * MASK_SIZE + px;
      const h = inside[idx];
      if (h === 0) continue;
      // Edge detection: if any 4-neighbor is 0 or partial, draw outline stroke
      const edge = (px === 0 || inside[idx - 1] === 0)
        || (px === MASK_SIZE - 1 || inside[idx + 1] === 0)
        || (py === 0 || inside[idx - MASK_SIZE] === 0)
        || (py === MASK_SIZE - 1 || inside[idx + MASK_SIZE] === 0)
        || (px > 1 && inside[idx - 2] === 0)
        || (px < MASK_SIZE - 2 && inside[idx + 2] === 0)
        || (py > 1 && inside[idx - MASK_SIZE * 2] === 0)
        || (py < MASK_SIZE - 2 && inside[idx + MASK_SIZE * 2] === 0);
      const nx = ((px + 0.5) / MASK_SIZE) * 100;
      const ny = ((py + 0.5) / MASK_SIZE) * 100;
      if (edge) {
        mask[idx] = 1;
      } else if (isDetailLine(type, nx, ny)) {
        mask[idx] = 4;
      } else if (nx > 56 || ny > 76) {
        mask[idx] = 3;
      } else {
        mask[idx] = 2;
      }
    }
  }
  SPRITE_MASKS[type] = { mask, inside };
  return SPRITE_MASKS[type];
}

function blendPixel(buf, width, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= width) return;
  const idx = (y * width + x) * 4;
  if (idx < 0 || idx + 3 >= buf.length) return;
  const inv = 1 - a;
  buf[idx] = Math.round(r * a + buf[idx] * inv);
  buf[idx + 1] = Math.round(g * a + buf[idx + 1] * inv);
  buf[idx + 2] = Math.round(b * a + buf[idx + 2] * inv);
  buf[idx + 3] = 255;
}

function fillRectPx(buf, width, x0, y0, w, h, col, alpha = 1) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      blendPixel(buf, width, x, y, col[0], col[1], col[2], alpha);
    }
  }
}

function drawGlyph(buf, width, ch, ox, oy, scale, col) {
  const rows = FONT[ch];
  if (!rows) return;
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      if (rows[r][c] === '1') fillRectPx(buf, width, ox + c * scale, oy + r * scale, scale, scale, col, 1);
    }
  }
}

function renderBoardPng(game, options = {}) {
  const themeKey = THEMES[options.theme || game.theme] ? (options.theme || game.theme) : 'slate';
  const th = THEMES[themeKey];
  const flip = Boolean(options.flip);
  const selectedSq = typeof options.selected === 'number' ? options.selected : -1;
  const legalDests = new Set(Array.isArray(options.targets) ? options.targets : []);
  const last = game.history[game.history.length - 1] || null;
  const checkSq = game.isInCheck(game.turn) ? game.kingSquare(game.turn) : -1;

  const SQ = 60;
  const BORDER = 24;
  const SIZE = BORDER * 2 + SQ * 8; // 528x528
  const rgba = Buffer.alloc(SIZE * SIZE * 4);

  // Fill border
  fillRectPx(rgba, SIZE, 0, 0, SIZE, SIZE, th.border, 1);

  // Draw squares & highlights
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const rank = flip ? r : (7 - r);
      const file = flip ? (7 - c) : c;
      const sq = rank * 8 + file;
      const isLight = ((rank + file) % 2) === 1;
      let col = isLight ? th.light : th.dark;
      if (last && (last.from === sq || last.to === sq)) col = isLight ? th.lastLight : th.lastDark;
      const x0 = BORDER + c * SQ;
      const y0 = BORDER + r * SQ;
      fillRectPx(rgba, SIZE, x0, y0, SQ, SQ, col, 1);

      if (sq === selectedSq) {
        fillRectPx(rgba, SIZE, x0, y0, SQ, SQ, th.sel, 0.52);
      }
      if (sq === checkSq) {
        // Soft radial red danger halo
        const cx = x0 + SQ / 2;
        const cy = y0 + SQ / 2;
        for (let py = y0; py < y0 + SQ; py++) {
          for (let px = x0; px < x0 + SQ; px++) {
            const dist = Math.hypot(px - cx, py - cy) / (SQ * 0.55);
            if (dist < 1) {
              blendPixel(rgba, SIZE, px, py, th.check[0], th.check[1], th.check[2], (1 - dist) * 0.85);
            }
          }
        }
      }

      // Draw piece
      const piece = game.board[sq];
      if (piece) {
        const isWhite = piece === piece.toUpperCase();
        const type = piece.toLowerCase();
        const { mask, inside } = getPieceMask(type);
        const fill = isWhite ? th.whiteFill : th.blackFill;
        const shade = isWhite ? th.whiteShade : th.blackShade;
        const stroke = isWhite ? th.whiteStroke : th.blackStroke;
        // Soft drop shadow
        for (let py = 0; py < MASK_SIZE; py++) {
          for (let px = 0; px < MASK_SIZE; px++) {
            const h = inside[py * MASK_SIZE + px];
            if (h > 0) blendPixel(rgba, SIZE, x0 + px + 1, y0 + py + 2, 0, 0, 0, (h / 4) * 0.22);
          }
        }
        // Piece body
        for (let py = 0; py < MASK_SIZE; py++) {
          for (let px = 0; px < MASK_SIZE; px++) {
            const m = mask[py * MASK_SIZE + px];
            if (m === 0) continue;
            const alpha = Math.min(1, inside[py * MASK_SIZE + px] / 3.2);
            const pCol = (m === 1 || m === 4) ? stroke : (m === 3 ? shade : fill);
            blendPixel(rgba, SIZE, x0 + px, y0 + py, pCol[0], pCol[1], pCol[2], m === 4 ? 0.85 : alpha);
          }
        }
      }

      // Legal move indicator dots & capture rings
      if (legalDests.has(sq)) {
        const cx = x0 + SQ / 2;
        const cy = y0 + SQ / 2;
        if (piece) {
          for (let py = y0; py < y0 + SQ; py++) {
            for (let px = x0; px < x0 + SQ; px++) {
              const d = Math.hypot(px - cx, py - cy);
              if (d >= 23 && d <= 27.5) blendPixel(rgba, SIZE, px, py, th.sel[0], th.sel[1], th.sel[2], 0.85);
            }
          }
        } else {
          for (let py = y0; py < y0 + SQ; py++) {
            for (let px = x0; px < x0 + SQ; px++) {
              const d = Math.hypot(px - cx, py - cy);
              if (d <= 8.5) blendPixel(rgba, SIZE, px, py, th.dot[0], th.dot[1], th.dot[2], 0.55);
            }
          }
        }
      }
    }
  }

  // Thin crisp frame line around board
  fillRectPx(rgba, SIZE, BORDER - 1, BORDER - 1, SQ * 8 + 2, 1, [0, 0, 0], 0.35);
  fillRectPx(rgba, SIZE, BORDER - 1, BORDER + SQ * 8, SQ * 8 + 2, 1, [0, 0, 0], 0.35);

  // Draw rank & file labels on border
  for (let i = 0; i < 8; i++) {
    const fileChar = 'abcdefgh'[flip ? (7 - i) : i];
    const rankChar = String(flip ? (i + 1) : (8 - i));
    const fx = BORDER + i * SQ + 25;
    drawGlyph(rgba, SIZE, fileChar, fx, BORDER + SQ * 8 + 5, 2, th.labelText);
    drawGlyph(rgba, SIZE, fileChar, fx, 5, 2, th.labelText);
    const ry = BORDER + i * SQ + 23;
    drawGlyph(rgba, SIZE, rankChar, 7, ry, 2, th.labelText);
    drawGlyph(rgba, SIZE, rankChar, BORDER + SQ * 8 + 7, ry, 2, th.labelText);
  }

  return encodePng(SIZE, SIZE, rgba);
}

// ============================================================
// Chess Engine & Opening Book
// ============================================================
const FILES = 'abcdefgh';
const PIECE_NAMES = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' };
const PIECE_UNICODE = {
  P: '♙', N: '♘', B: '♗', R: '♖', Q: '♕', K: '♔',
  p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚',
};
const PIECE_VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };

// Piece-square tables (from White's perspective, index 0 = a8 ... 63 = h1)
const PST_BASE = {
  p: [
    0, 0, 0, 0, 0, 0, 0, 0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10,
    5, 5, 10, 27, 27, 10, 5, 5,
    0, 0, 0, 22, 22, 0, 0, 0,
    5, -5, -10, 0, 0, -10, -5, 5,
    5, 10, 10, -20, -20, 10, 10, 5,
    0, 0, 0, 0, 0, 0, 0, 0,
  ],
  n: [
    -50, -40, -30, -30, -30, -30, -40, -50,
    -40, -20, 0, 0, 0, 0, -20, -40,
    -30, 0, 12, 16, 16, 12, 0, -30,
    -30, 5, 16, 22, 22, 16, 5, -30,
    -30, 0, 16, 22, 22, 16, 0, -30,
    -30, 5, 12, 16, 16, 12, 5, -30,
    -40, -20, 0, 5, 5, 0, -20, -40,
    -50, -40, -30, -30, -30, -30, -40, -50,
  ],
  b: [
    -20, -10, -10, -10, -10, -10, -10, -20,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 6, 10, 10, 6, 0, -10,
    -10, 6, 6, 10, 10, 6, 6, -10,
    -10, 0, 10, 12, 12, 10, 0, -10,
    -10, 10, 10, 10, 10, 10, 10, -10,
    -10, 6, 0, 0, 0, 0, 6, -10,
    -20, -10, -10, -10, -10, -10, -10, -20,
  ],
  r: [
    0, 0, 0, 0, 0, 0, 0, 0,
    5, 10, 10, 10, 10, 10, 10, 5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    0, 0, 0, 5, 5, 0, 0, 0,
  ],
  q: [
    -20, -10, -10, -5, -5, -10, -10, -20,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 5, 5, 5, 0, -10,
    -5, 0, 5, 5, 5, 5, 0, -5,
    0, 0, 5, 5, 5, 5, 0, -5,
    -10, 5, 5, 5, 5, 5, 0, -10,
    -10, 0, 5, 0, 0, 0, 0, -10,
    -20, -10, -10, -5, -5, -10, -10, -20,
  ],
  k: [
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -20, -30, -30, -40, -40, -30, -30, -20,
    -10, -20, -20, -20, -20, -20, -20, -10,
    20, 20, 0, 0, 0, 0, 20, 20,
    20, 32, 10, 0, 0, 10, 32, 20,
  ],
};

const OPENINGS = [
  ['e4 e5 Ke2', 'Bongcloud Attack'],
  ['e4 e5 Nf3 Nc6 Bb5', 'Ruy Lopez'],
  ['e4 e5 Nf3 Nc6 Bc4 Bc5', 'Giuoco Piano'],
  ['e4 e5 Nf3 Nc6 Bc4 Nf6', 'Two Knights Defense'],
  ['e4 e5 Nf3 Nc6 Bc4', 'Italian Game'],
  ['e4 e5 Nf3 Nc6 d4', 'Scotch Game'],
  ['e4 e5 Nf3 Nf6', 'Petroff Defense'],
  ['e4 e5 f4', "King's Gambit"],
  ['e4 e5 Qh5', 'Wayward Queen Attack'],
  ['e4 e5 Bc4', "Bishop's Opening"],
  ['e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6', 'Sicilian Najdorf'],
  ['e4 c5 Nf3 Nc6', 'Sicilian Defense'],
  ['e4 c5', 'Sicilian Defense'],
  ['e4 e6 d4 d5', 'French Defense'],
  ['e4 e6', 'French Defense'],
  ['e4 c6 d4 d5', 'Caro-Kann Defense'],
  ['e4 c6', 'Caro-Kann Defense'],
  ['e4 d5', 'Scandinavian Defense'],
  ['e4 d6', 'Pirc Defense'],
  ['e4 g6', 'Modern Defense'],
  ['d4 d5 c4 e6', "Queen's Gambit Declined"],
  ['d4 d5 c4 dxc4', "Queen's Gambit Accepted"],
  ['d4 d5 c4', "Queen's Gambit"],
  ['d4 d5 Bf4', 'London System'],
  ['d4 Nf6 c4 g6 Nc3 Bg7', "King's Indian Defense"],
  ['d4 Nf6 c4 e6 Nc3 Bb4', 'Nimzo-Indian Defense'],
  ['d4 Nf6 Bf4', 'London System'],
  ['d4 f5', 'Dutch Defense'],
  ['c4 e5', 'English Opening'],
  ['c4', 'English Opening'],
  ['Nf3 d5', 'Réti Opening'],
  ['f4', "Bird's Opening"],
  ['b4', 'Polish Opening'],
  ['g4', 'Grob Attack'],
];

const sqName = sq => FILES[sq % 8] + (Math.floor(sq / 8) + 1);
const parseSq = s => {
  if (!/^[a-h][1-8]$/i.test(String(s || ''))) return -1;
  return (Number(s[1]) - 1) * 8 + FILES.indexOf(s[0].toLowerCase());
};
const isWhitePiece = p => Boolean(p) && p === p.toUpperCase();
const pieceColor = p => (p ? (isWhitePiece(p) ? 'w' : 'b') : null);

function generateChess960BackRank() {
  const rank = Array(8).fill('');
  const darkBishops = [0, 2, 4, 6];
  const lightBishops = [1, 3, 5, 7];
  rank[darkBishops[Math.floor(Math.random() * 4)]] = 'b';
  rank[lightBishops[Math.floor(Math.random() * 4)]] = 'b';
  const empty = () => rank.map((v, i) => (v ? -1 : i)).filter(i => i >= 0);
  let e = empty();
  rank[e[Math.floor(Math.random() * e.length)]] = 'q';
  e = empty();
  rank[e[Math.floor(Math.random() * e.length)]] = 'n';
  e = empty();
  rank[e[Math.floor(Math.random() * e.length)]] = 'n';
  e = empty(); // exactly 3 left: R, K, R in order
  rank[e[0]] = 'r';
  rank[e[1]] = 'k';
  rank[e[2]] = 'r';
  return { rank, kingFile: e[1], rookQ: e[0], rookK: e[2] };
}

const IDLE_TIMEOUT_MS = 180_000;
const TIME_CONTROLS = {
  '1+0': { key: '1+0', label: '1+0 Bullet', baseSec: 60, incSec: 0 },
  '3+0': { key: '3+0', label: '3+0 Blitz', baseSec: 180, incSec: 0 },
  '3+2': { key: '3+2', label: '3+2 Blitz', baseSec: 180, incSec: 2 },
  '5+0': { key: '5+0', label: '5+0 Blitz', baseSec: 300, incSec: 0 },
  '5+3': { key: '5+3', label: '5+3 Blitz', baseSec: 300, incSec: 3 },
  '10+0': { key: '10+0', label: '10+0 Rapid', baseSec: 600, incSec: 0 },
  '15+10': { key: '15+10', label: '15+10 Rapid', baseSec: 900, incSec: 10 },
  none: { key: 'none', label: 'Unlimited (180s idle)', baseSec: 0, incSec: 0 },
};

function resolveTimeControl(key) {
  return TIME_CONTROLS[key] || TIME_CONTROLS['10+0'];
}

function formatClockMs(ms) {
  const totalSec = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

class ChessGame {
  constructor(data) {
    if (data) {
      this.id = data.id;
      this.board = [...data.board];
      this.turn = data.turn;
      this.castling = { ...data.castling };
      this.castleFiles = data.castleFiles ? { ...data.castleFiles } : { wK: 4, wQR: 0, wKR: 7, bK: 4, bQR: 0, bKR: 7 };
      this.ep = data.ep;
      this.halfmove = data.halfmove || 0;
      this.fullmove = data.fullmove || 1;
      this.history = (data.history || []).map(h => ({ ...h }));
      this.snapshots = (data.snapshots || []).map(s => ({ ...s }));
      this.posCounts = { ...(data.posCounts || {}) };
      this.status = data.status || 'active';
      this.resultText = data.resultText || '';
      this.winner = data.winner || null;
      this.mode = data.mode || 'standard';
      this.theme = data.theme || 'slate';
      this.whiteId = data.whiteId || null;
      this.blackId = data.blackId || null;
      this.whiteName = data.whiteName || 'White';
      this.blackName = data.blackName || 'Black';
      this.aiColor = data.aiColor || null;
      this.aiLevel = data.aiLevel || 'medium';
      this.guildId = data.guildId || null;
      this.channelId = data.channelId || null;
      this.messageId = data.messageId || null;
      this.flip = Boolean(data.flip);
      this.drawOfferBy = data.drawOfferBy || null;
      this.commentary = data.commentary || '';
      this.createdAt = data.createdAt || Date.now();
      this.updatedAt = data.updatedAt || Date.now();
      const tc = resolveTimeControl(data.timeControlKey || data.timeControl?.key || 'none');
      this.timeControlKey = tc.key;
      this.timeControl = { ...tc };
      this.clocks = data.clocks && typeof data.clocks.w === 'number' && typeof data.clocks.b === 'number'
        ? { w: Math.max(0, data.clocks.w), b: Math.max(0, data.clocks.b) }
        : { w: tc.baseSec * 1000, b: tc.baseSec * 1000 };
      this.clockStarted = Boolean(data.clockStarted);
      this.turnStartedAt = typeof data.turnStartedAt === 'number' ? data.turnStartedAt : this.updatedAt;
      this.lastActivityAt = typeof data.lastActivityAt === 'number' ? data.lastActivityAt : this.updatedAt;
      return;
    }
    this.reset('standard');
  }

  reset(mode = 'standard') {
    this.id ||= crypto.randomUUID().slice(0, 8);
    this.theme ||= 'slate';
    this.whiteName ||= 'White';
    this.blackName ||= 'Black';
    this.aiLevel ||= 'medium';
    this.mode = mode === 'chess960' ? 'chess960' : 'standard';
    this.board = Array(64).fill('');
    let back;
    if (this.mode === 'chess960') {
      back = generateChess960BackRank();
    } else {
      back = { rank: ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'], kingFile: 4, rookQ: 0, rookK: 7 };
    }
    for (let f = 0; f < 8; f++) {
      this.board[f] = back.rank[f].toUpperCase();
      this.board[8 + f] = 'P';
      this.board[48 + f] = 'p';
      this.board[56 + f] = back.rank[f];
    }
    this.turn = 'w';
    this.castling = { K: true, Q: true, k: true, q: true };
    this.castleFiles = {
      wK: back.kingFile, wQR: back.rookQ, wKR: back.rookK,
      bK: back.kingFile, bQR: back.rookQ, bKR: back.rookK,
    };
    this.ep = -1;
    this.halfmove = 0;
    this.fullmove = 1;
    this.history = [];
    this.snapshots = [];
    this.posCounts = {};
    this.status = 'active';
    this.resultText = '';
    this.winner = null;
    this.drawOfferBy = null;
    this.commentary = this.mode === 'chess960'
      ? 'Chess960 randomized back rank! Both players share the same chaotic setup.'
      : 'Game on! White to make the opening move.';
    const now = Date.now();
    this.createdAt = now;
    this.updatedAt = now;
    const tc = resolveTimeControl(this.timeControlKey || '10+0');
    this.timeControlKey = tc.key;
    this.timeControl = { ...tc };
    this.clocks = { w: tc.baseSec * 1000, b: tc.baseSec * 1000 };
    this.clockStarted = false;
    this.turnStartedAt = now;
    this.lastActivityAt = now;
    this.recordPosition();
  }

  setTimeControl(key = '10+0') {
    const tc = resolveTimeControl(key);
    const now = Date.now();
    this.timeControlKey = tc.key;
    this.timeControl = { ...tc };
    this.clocks = { w: tc.baseSec * 1000, b: tc.baseSec * 1000 };
    this.clockStarted = false;
    this.turnStartedAt = now;
    this.lastActivityAt = now;
  }

  touchActivity(now = Date.now()) {
    this.lastActivityAt = now;
    this.updatedAt = now;
  }

  getRemainingClocks(now = Date.now()) {
    const baseMs = (this.timeControl?.baseSec || 0) * 1000;
    const w = this.clocks?.w ?? baseMs;
    const b = this.clocks?.b ?? baseMs;
    if (this.status !== 'active' || !baseMs || !this.clockStarted) {
      return { w: Math.max(0, w), b: Math.max(0, b) };
    }
    const elapsed = Math.max(0, now - (this.turnStartedAt || now));
    return {
      w: Math.max(0, this.turn === 'w' ? w - elapsed : w),
      b: Math.max(0, this.turn === 'b' ? b - elapsed : b),
    };
  }

  getIdleRemainingMs(now = Date.now()) {
    if (this.status !== 'active') return 0;
    const ref = this.lastActivityAt || this.updatedAt || now;
    return Math.max(0, IDLE_TIMEOUT_MS - Math.max(0, now - ref));
  }

  hasSufficientMaterial(color) {
    const own = this.board.filter(p => p && (color === 'w' ? isWhitePiece(p) : !isWhitePiece(p)));
    const others = own.filter(p => p.toLowerCase() !== 'k');
    if (!others.length) return false;
    if (others.some(p => /^[qrpQRP]$/.test(p))) return true;
    if (others.length === 1 && /^[nbNB]$/.test(others[0])) return false;
    return true;
  }

  checkTimers(now = Date.now()) {
    if (this.status !== 'active') return null;
    if ((this.timeControl?.baseSec || 0) > 0 && this.clockStarted) {
      const rem = this.getRemainingClocks(now);
      if (rem[this.turn] <= 0) {
        const loserColor = this.turn;
        const winnerColor = loserColor === 'w' ? 'b' : 'w';
        const loserName = loserColor === 'w' ? this.whiteName : this.blackName;
        const winnerName = winnerColor === 'w' ? this.whiteName : this.blackName;
        this.clocks = rem;
        if (!this.hasSufficientMaterial(winnerColor)) {
          this.status = 'draw';
          this.winner = 'draw';
          this.resultText = `Draw — ${loserName} ran out of time vs insufficient material.`;
          this.commentary = `Flag fell for ${loserName}, but ${winnerName} doesn’t have enough material to mate.`;
        } else {
          this.status = 'timeout';
          this.winner = winnerColor;
          this.resultText = `${winnerName} wins on time! (${loserName} flagged.)`;
          this.commentary = `⏰ Time’s up! ${loserName} ran out of time.`;
        }
        this.updatedAt = now;
        return 'timeout';
      }
    }
    if (this.getIdleRemainingMs(now) <= 0) {
      const idleColor = this.turn;
      const winnerColor = idleColor === 'w' ? 'b' : 'w';
      const idleName = idleColor === 'w' ? this.whiteName : this.blackName;
      const winnerName = winnerColor === 'w' ? this.whiteName : this.blackName;
      this.status = 'resigned';
      this.winner = winnerColor;
      this.resultText = `${winnerName} wins — ${idleName} was auto-resigned (180s inactive).`;
      this.commentary = `💤 ${idleName} made no move for 180 seconds and was automatically resigned.`;
      this.updatedAt = now;
      return 'idle_resign';
    }
    return null;
  }

  toJSON() {
    return {
      id: this.id,
      board: this.board,
      turn: this.turn,
      castling: this.castling,
      castleFiles: this.castleFiles,
      ep: this.ep,
      halfmove: this.halfmove,
      fullmove: this.fullmove,
      history: this.history,
      snapshots: this.snapshots,
      posCounts: this.posCounts,
      status: this.status,
      resultText: this.resultText,
      winner: this.winner,
      mode: this.mode,
      theme: this.theme,
      whiteId: this.whiteId,
      blackId: this.blackId,
      whiteName: this.whiteName,
      blackName: this.blackName,
      aiColor: this.aiColor,
      aiLevel: this.aiLevel,
      guildId: this.guildId,
      channelId: this.channelId,
      messageId: this.messageId,
      flip: this.flip,
      drawOfferBy: this.drawOfferBy,
      commentary: this.commentary,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      timeControlKey: this.timeControlKey || '10+0',
      timeControl: this.timeControl || TIME_CONTROLS['10+0'],
      clocks: this.clocks || { w: 600_000, b: 600_000 },
      clockStarted: Boolean(this.clockStarted),
      turnStartedAt: this.turnStartedAt || this.updatedAt,
      lastActivityAt: this.lastActivityAt || this.updatedAt,
    };
  }

  posKey() {
    const c = (this.castling.K ? 'K' : '') + (this.castling.Q ? 'Q' : '') + (this.castling.k ? 'k' : '') + (this.castling.q ? 'q' : '');
    return `${this.board.join(',')}|${this.turn}|${c}|${this.ep}`;
  }
  recordPosition() {
    const k = this.posKey();
    this.posCounts[k] = (this.posCounts[k] || 0) + 1;
  }

  kingSquare(color) {
    const target = color === 'w' ? 'K' : 'k';
    return this.board.indexOf(target);
  }

  isAttacked(sq, byColor) {
    const r = Math.floor(sq / 8);
    const c = sq % 8;
    const isW = byColor === 'w';
    const pawn = isW ? 'P' : 'p';
    const knight = isW ? 'N' : 'n';
    const bishop = isW ? 'B' : 'b';
    const rook = isW ? 'R' : 'r';
    const queen = isW ? 'Q' : 'q';
    const king = isW ? 'K' : 'k';

    // Pawns attacking sq
    const pr = isW ? r - 1 : r + 1;
    if (pr >= 0 && pr < 8) {
      if (c > 0 && this.board[pr * 8 + c - 1] === pawn) return true;
      if (c < 7 && this.board[pr * 8 + c + 1] === pawn) return true;
    }
    // Knights
    const kMoves = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
    for (const [dr, dc] of kMoves) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && this.board[nr * 8 + nc] === knight) return true;
    }
    // King
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && this.board[nr * 8 + nc] === king) return true;
      }
    }
    // Orthogonals (R/Q)
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      let nr = r + dr, nc = c + dc;
      while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const p = this.board[nr * 8 + nc];
        if (p) {
          if (p === rook || p === queen) return true;
          break;
        }
        nr += dr; nc += dc;
      }
    }
    // Diagonals (B/Q)
    for (const [dr, dc] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
      let nr = r + dr, nc = c + dc;
      while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const p = this.board[nr * 8 + nc];
        if (p) {
          if (p === bishop || p === queen) return true;
          break;
        }
        nr += dr; nc += dc;
      }
    }
    return false;
  }

  isInCheck(color = this.turn) {
    const ks = this.kingSquare(color);
    if (ks < 0) return false;
    return this.isAttacked(ks, color === 'w' ? 'b' : 'w');
  }

  pseudoMoves(color = this.turn) {
    const moves = [];
    const isW = color === 'w';
    const opp = isW ? 'b' : 'w';
    const homeRank = isW ? 0 : 7;
    const promoRank = isW ? 7 : 0;
    const dir = isW ? 1 : -1;

    for (let sq = 0; sq < 64; sq++) {
      const p = this.board[sq];
      if (!p || pieceColor(p) !== color) continue;
      const type = p.toLowerCase();
      const r = Math.floor(sq / 8);
      const c = sq % 8;

      if (type === 'p') {
        const nr = r + dir;
        if (nr >= 0 && nr < 8) {
          const one = nr * 8 + c;
          if (!this.board[one]) {
            if (nr === promoRank) {
              for (const pr of ['q', 'r', 'b', 'n']) moves.push({ from: sq, to: one, piece: p, promo: pr });
            } else {
              moves.push({ from: sq, to: one, piece: p });
              const startRank = isW ? 1 : 6;
              if (r === startRank) {
                const two = (r + dir * 2) * 8 + c;
                if (!this.board[two]) moves.push({ from: sq, to: two, piece: p, doublePush: true });
              }
            }
          }
          for (const dc of [-1, 1]) {
            const nc = c + dc;
            if (nc < 0 || nc > 7) continue;
            const target = nr * 8 + nc;
            const tp = this.board[target];
            if (tp && pieceColor(tp) === opp) {
              if (nr === promoRank) {
                for (const pr of ['q', 'r', 'b', 'n']) moves.push({ from: sq, to: target, piece: p, capture: tp, promo: pr });
              } else {
                moves.push({ from: sq, to: target, piece: p, capture: tp });
              }
            } else if (target === this.ep) {
              moves.push({ from: sq, to: target, piece: p, capture: isW ? 'p' : 'P', enPassant: true });
            }
          }
        }
      } else if (type === 'n') {
        for (const [dr, dc] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
          const nr = r + dr, nc = c + dc;
          if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
          const target = nr * 8 + nc;
          const tp = this.board[target];
          if (!tp || pieceColor(tp) === opp) moves.push({ from: sq, to: target, piece: p, capture: tp || undefined });
        }
      } else if (type === 'b' || type === 'r' || type === 'q') {
        const dirs = [];
        if (type === 'b' || type === 'q') dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
        if (type === 'r' || type === 'q') dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
        for (const [dr, dc] of dirs) {
          let nr = r + dr, nc = c + dc;
          while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
            const target = nr * 8 + nc;
            const tp = this.board[target];
            if (!tp) {
              moves.push({ from: sq, to: target, piece: p });
            } else {
              if (pieceColor(tp) === opp) moves.push({ from: sq, to: target, piece: p, capture: tp });
              break;
            }
            nr += dr; nc += dc;
          }
        }
      } else if (type === 'k') {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (!dr && !dc) continue;
            const nr = r + dr, nc = c + dc;
            if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
            const target = nr * 8 + nc;
            const tp = this.board[target];
            if (!tp || pieceColor(tp) === opp) moves.push({ from: sq, to: target, piece: p, capture: tp || undefined });
          }
        }
        // Castling (supports standard & Chess960!)
        if (r === homeRank && !this.isAttacked(sq, opp)) {
          const sides = isW
            ? [['K', this.castleFiles.wKR, 6, 5], ['Q', this.castleFiles.wQR, 2, 3]]
            : [['k', this.castleFiles.bKR, 6, 5], ['q', this.castleFiles.bQR, 2, 3]];
          for (const [flag, rookFile, kingDestFile, rookDestFile] of sides) {
            if (!this.castling[flag]) continue;
            const rookSq = homeRank * 8 + rookFile;
            const rookPiece = isW ? 'R' : 'r';
            if (this.board[rookSq] !== rookPiece) continue;
            const kDest = homeRank * 8 + kingDestFile;
            const rDest = homeRank * 8 + rookDestFile;
            // All squares traversed by king or rook (excluding king start & rook start) must be empty
            const minF = Math.min(c, kDest % 8, rookFile, rookDestFile);
            const maxF = Math.max(c, kDest % 8, rookFile, rookDestFile);
            let blocked = false;
            for (let f = minF; f <= maxF; f++) {
              const s = homeRank * 8 + f;
              if (s !== sq && s !== rookSq && this.board[s]) { blocked = true; break; }
            }
            if (blocked) continue;
            // King path must not pass through or end on attacked square
            const kStep = kDest > sq ? 1 : -1;
            let attacked = false;
            for (let s = sq + kStep; ; s += kStep) {
              if (this.isAttacked(s, opp)) { attacked = true; break; }
              if (s === kDest) break;
            }
            if (!attacked) {
              moves.push({
                from: sq,
                to: kDest,
                piece: p,
                castle: (flag === 'K' || flag === 'k') ? 'K' : 'Q',
                rookFrom: rookSq,
                rookTo: rDest,
              });
            }
          }
        }
      }
    }
    return moves;
  }

  applyRaw(m) {
    const prev = {
      ep: this.ep,
      castling: { ...this.castling },
      halfmove: this.halfmove,
      fullmove: this.fullmove,
      captured: m.enPassant ? this.board[m.from - (m.from % 8) + (m.to % 8)] : this.board[m.to],
      fromPiece: this.board[m.from],
      rookPiece: m.castle ? this.board[m.rookFrom] : null,
    };
    const p = this.board[m.from];
    const isW = isWhitePiece(p);
    this.board[m.from] = '';
    if (m.castle) {
      this.board[m.rookFrom] = '';
      this.board[m.to] = p;
      this.board[m.rookTo] = isW ? 'R' : 'r';
    } else if (m.enPassant) {
      const capSq = (m.from - (m.from % 8)) + (m.to % 8);
      this.board[capSq] = '';
      this.board[m.to] = p;
    } else {
      this.board[m.to] = m.promo ? (isW ? m.promo.toUpperCase() : m.promo.toLowerCase()) : p;
    }
    // Update castling rights
    if (p === 'K') { this.castling.K = false; this.castling.Q = false; }
    if (p === 'k') { this.castling.k = false; this.castling.q = false; }
    if (m.from === this.castleFiles.wKR || m.to === this.castleFiles.wKR) this.castling.K = false;
    if (m.from === this.castleFiles.wQR || m.to === this.castleFiles.wQR) this.castling.Q = false;
    if (m.from === 56 + this.castleFiles.bKR || m.to === 56 + this.castleFiles.bKR) this.castling.k = false;
    if (m.from === 56 + this.castleFiles.bQR || m.to === 56 + this.castleFiles.bQR) this.castling.q = false;

    this.ep = m.doublePush ? ((m.from + m.to) / 2) : -1;
    this.halfmove = (p.toLowerCase() === 'p' || m.capture) ? 0 : (this.halfmove + 1);
    if (this.turn === 'b') this.fullmove++;
    this.turn = this.turn === 'w' ? 'b' : 'w';
    return prev;
  }

  undoRaw(m, prev) {
    this.turn = this.turn === 'w' ? 'b' : 'w';
    this.ep = prev.ep;
    this.castling = prev.castling;
    this.halfmove = prev.halfmove;
    this.fullmove = prev.fullmove;
    if (m.castle) {
      this.board[m.to] = '';
      this.board[m.rookTo] = '';
      this.board[m.from] = prev.fromPiece;
      this.board[m.rookFrom] = prev.rookPiece;
    } else if (m.enPassant) {
      const capSq = (m.from - (m.from % 8)) + (m.to % 8);
      this.board[m.to] = '';
      this.board[m.from] = prev.fromPiece;
      this.board[capSq] = prev.captured;
    } else {
      this.board[m.from] = prev.fromPiece;
      this.board[m.to] = prev.captured || '';
    }
  }

  legalMoves(color = this.turn) {
    const out = [];
    for (const m of this.pseudoMoves(color)) {
      const prev = this.applyRaw(m);
      const illegal = this.isInCheck(color);
      this.undoRaw(m, prev);
      if (!illegal) out.push(m);
    }
    return out;
  }

  formatSan(m, allLegal) {
    if (m.castle === 'K') return 'O-O';
    if (m.castle === 'Q') return 'O-O-O';
    const type = m.piece.toLowerCase();
    let san = '';
    if (type === 'p') {
      if (m.capture) san += FILES[m.from % 8] + 'x';
      san += sqName(m.to);
      if (m.promo) san += '=' + m.promo.toUpperCase();
    } else {
      san += type.toUpperCase();
      const peers = (allLegal || this.legalMoves(pieceColor(m.piece))).filter(o => o.piece === m.piece && o.to === m.to && o.from !== m.from);
      if (peers.length) {
        const sameFile = peers.some(o => o.from % 8 === m.from % 8);
        const sameRank = peers.some(o => Math.floor(o.from / 8) === Math.floor(m.from / 8));
        if (!sameFile) san += FILES[m.from % 8];
        else if (!sameRank) san += (Math.floor(m.from / 8) + 1);
        else san += sqName(m.from);
      }
      if (m.capture) san += 'x';
      san += sqName(m.to);
    }
    const prev = this.applyRaw(m);
    const inCheck = this.isInCheck(this.turn);
    const hasReply = inCheck ? this.legalMoves(this.turn).length > 0 : true;
    this.undoRaw(m, prev);
    if (inCheck) san += hasReply ? '+' : '#';
    return san;
  }

  parseMove(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;
    const legal = this.legalMoves();
    const cleaned = raw.replace(/[!?+#]/g, '').replace(/\s+/g, '');
    const castleNorm = cleaned.replace(/0/g, 'O');

    // Exact castling
    if (/^O-O$/i.test(castleNorm)) return legal.find(m => m.castle === 'K') || null;
    if (/^O-O-O$/i.test(castleNorm)) return legal.find(m => m.castle === 'Q') || null;

    // UCI format: e2e4 or e7e8q
    const uci = cleaned.match(/^([a-h][1-8])([a-h][1-8])([qrbn])?$/i);
    if (uci) {
      const from = parseSq(uci[1]);
      const to = parseSq(uci[2]);
      const promo = uci[3]?.toLowerCase() || '';
      return legal.find(m => m.from === from && m.to === to && (m.promo || '') === (m.promo ? (promo || 'q') : '')) || null;
    }

    // SAN match
    for (const m of legal) {
      const san = this.formatSan(m, legal).replace(/[+#]/g, '');
      if (san === cleaned || san.toLowerCase() === cleaned.toLowerCase()) return m;
    }
    return null;
  }

  detectOpening() {
    const seq = this.history.map(h => h.san.replace(/[+#]/g, '')).join(' ');
    for (const [line, name] of OPENINGS) {
      if (seq === line || seq.startsWith(line + ' ')) return name;
    }
    return null;
  }

  isInsufficientMaterial() {
    const pieces = this.board.filter(Boolean);
    if (pieces.length <= 2) return true;
    const minors = pieces.filter(p => !'Kk'.includes(p));
    if (minors.length === 1 && /^[nbNB]$/.test(minors[0])) return true;
    if (minors.length === 2 && minors.every(p => /^[bB]$/.test(p))) {
      const b1 = this.board.findIndex(p => p === minors[0]);
      const b2 = this.board.findIndex((p, idx) => p === minors[1] && idx !== b1);
      const color1 = (Math.floor(b1 / 8) + (b1 % 8)) % 2;
      const color2 = (Math.floor(b2 / 8) + (b2 % 8)) % 2;
      return color1 === color2;
    }
    return false;
  }

  capturedAndMaterial() {
    const start = { P: 8, N: 2, B: 2, R: 2, Q: 1, p: 8, n: 2, b: 2, r: 2, q: 1 };
    const count = { P: 0, N: 0, B: 0, R: 0, Q: 0, p: 0, n: 0, b: 0, r: 0, q: 0 };
    for (const p of this.board) if (p in count) count[p]++;
    const whiteLost = [];
    const blackLost = [];
    let whiteScore = 0;
    let blackScore = 0;
    for (const t of ['q', 'r', 'b', 'n', 'p']) {
      const wCap = start[t.toUpperCase()] - count[t.toUpperCase()];
      const bCap = start[t] - count[t];
      for (let i = 0; i < wCap; i++) whiteLost.push(PIECE_UNICODE[t.toUpperCase()]);
      for (let i = 0; i < bCap; i++) blackLost.push(PIECE_UNICODE[t]);
      whiteScore += count[t.toUpperCase()] * (PIECE_VAL[t] / 100);
      blackScore += count[t] * (PIECE_VAL[t] / 100);
    }
    return {
      whiteCaptured: blackLost.join(''),
      blackCaptured: whiteLost.join(''),
      diff: Math.round(whiteScore - blackScore), // positive = White up
    };
  }

  makeCommentary(m, san, openerName) {
    const who = this.turn === 'w' ? this.blackName : this.whiteName; // side that just moved
    if (this.status === 'checkmate') return `Checkmate! ${who} wins with ${san}!`;
    if (this.status === 'stalemate') return 'Stalemate! Not a single legal move left.';
    if (this.status === 'draw') return this.resultText;
    if (openerName === 'Bongcloud Attack' && this.history.length === 3) {
      return 'THE BONGCLOUD?! Bold strategy, Cotton — let\'s see if it pays off.';
    }
    if (m.promo) return `${who} promotes a pawn to a ${PIECE_NAMES[m.promo]}!`;
    if (m.enPassant) return `Google en passant! ${who} pulled off the slickest move in chess.`;
    if (m.castle) return `${who} castles ${m.castle === 'K' ? 'kingside' : 'queenside'} to tuck the king away.`;
    if (san.endsWith('+')) return `Check! ${who} puts the pressure on with ${san}.`;
    if (m.capture) {
      const val = PIECE_VAL[m.capture.toLowerCase()];
      if (val >= 900) return `OH! ${who} just snatched the Queen (${san})!`;
      if (val >= 500) return `Big grab — ${who} takes a Rook with ${san}!`;
      return `${who} captures with ${san}.`;
    }
    if (openerName && this.history.length <= 6) return `${openerName} is on the board.`;
    return `${who} plays ${san}.`;
  }

  move(input, now = Date.now()) {
    if (this.status !== 'active') return { error: 'This game is already finished.' };
    const expired = this.checkTimers(now);
    if (expired) return { error: this.resultText, expired };

    const m = (typeof input === 'object' && input && typeof input.from === 'number') ? input : this.parseMove(input);
    if (!m) return { error: `Illegal move "${String(input)}". Check legal moves or pick a piece below.` };

    const legal = this.legalMoves();
    const match = legal.find(o => o.from === m.from && o.to === m.to && (o.promo || '') === (m.promo || ''));
    if (!match) return { error: 'That move is not legal right now.' };

    const moverColor = this.turn;

    // Save snapshot for Undo
    this.snapshots.push({
      board: [...this.board],
      turn: this.turn,
      castling: { ...this.castling },
      ep: this.ep,
      halfmove: this.halfmove,
      fullmove: this.fullmove,
      posCounts: { ...this.posCounts },
      commentary: this.commentary,
      clocks: this.clocks ? { ...this.clocks } : null,
      clockStarted: Boolean(this.clockStarted),
    });
    if (this.snapshots.length > 60) this.snapshots.shift();

    // Update chess clock (subtract elapsed time on mover's clock + add increment)
    if ((this.timeControl?.baseSec || 0) > 0) {
      if (this.clockStarted) {
        const elapsed = Math.max(0, now - (this.turnStartedAt || now));
        this.clocks[moverColor] = Math.max(0, (this.clocks[moverColor] ?? 0) - elapsed);
      }
      this.clocks[moverColor] += (this.timeControl.incSec || 0) * 1000;
      this.clockStarted = true;
    }

    const san = this.formatSan(match, legal);
    this.applyRaw(match);
    this.history.push({
      from: match.from,
      to: match.to,
      san,
      uci: sqName(match.from) + sqName(match.to) + (match.promo || ''),
      color: this.turn === 'w' ? 'b' : 'w',
    });
    this.drawOfferBy = null;
    this.recordPosition();
    this.turnStartedAt = now;
    this.lastActivityAt = now;
    this.updatedAt = now;

    // Determine terminal state
    const replies = this.legalMoves();
    const inCheck = this.isInCheck();
    if (!replies.length) {
      if (inCheck) {
        this.status = 'checkmate';
        this.winner = this.turn === 'w' ? 'b' : 'w';
        this.resultText = `${this.winner === 'w' ? this.whiteName : this.blackName} wins by checkmate!`;
      } else {
        this.status = 'stalemate';
        this.winner = 'draw';
        this.resultText = 'Draw by stalemate.';
      }
    } else if (this.halfmove >= 100) {
      this.status = 'draw';
      this.winner = 'draw';
      this.resultText = 'Draw by the 50-move rule.';
    } else if (this.posCounts[this.posKey()] >= 3) {
      this.status = 'draw';
      this.winner = 'draw';
      this.resultText = 'Draw by threefold repetition.';
    } else if (this.isInsufficientMaterial()) {
      this.status = 'draw';
      this.winner = 'draw';
      this.resultText = 'Draw by insufficient material.';
    }

    const opening = this.detectOpening();
    this.commentary = this.makeCommentary(match, san, opening);
    return { ok: true, move: match, san, opening };
  }

  undo(plies = 1) {
    let undone = 0;
    for (let i = 0; i < plies; i++) {
      const snap = this.snapshots.pop();
      if (!snap) break;
      this.board = snap.board;
      this.turn = snap.turn;
      this.castling = snap.castling;
      this.ep = snap.ep;
      this.halfmove = snap.halfmove;
      this.fullmove = snap.fullmove;
      this.posCounts = snap.posCounts;
      this.commentary = snap.commentary;
      if (snap.clocks) this.clocks = { ...snap.clocks };
      if (typeof snap.clockStarted === 'boolean') this.clockStarted = snap.clockStarted;
      this.history.pop();
      this.status = 'active';
      this.winner = null;
      this.resultText = '';
      this.drawOfferBy = null;
      undone++;
    }
    const now = Date.now();
    this.turnStartedAt = now;
    this.lastActivityAt = now;
    this.updatedAt = now;
    return undone;
  }

  fen() {
    const rows = [];
    for (let r = 7; r >= 0; r--) {
      let empty = 0;
      let line = '';
      for (let c = 0; c < 8; c++) {
        const p = this.board[r * 8 + c];
        if (!p) empty++;
        else {
          if (empty) { line += empty; empty = 0; }
          line += p;
        }
      }
      if (empty) line += empty;
      rows.push(line);
    }
    const castle = ((this.castling.K ? 'K' : '') + (this.castling.Q ? 'Q' : '') + (this.castling.k ? 'k' : '') + (this.castling.q ? 'q' : '')) || '-';
    return `${rows.join('/')} ${this.turn} ${castle} ${this.ep >= 0 ? sqName(this.ep) : '-'} ${this.halfmove} ${this.fullmove}`;
  }

  pgn() {
    const result = this.status === 'active' ? '*' : (this.winner === 'w' ? '1-0' : this.winner === 'b' ? '0-1' : '1/2-1/2');
    const headers = [
      `[Event "${this.mode === 'chess960' ? 'Discord Chess960' : 'Discord Chess'}"]`,
      `[Date "${new Date(this.createdAt).toISOString().slice(0, 10).replace(/-/g, '.')}"]`,
      `[White "${String(this.whiteName || 'White').replace(/"/g, '')}"]`,
      `[Black "${String(this.blackName || 'Black').replace(/"/g, '')}"]`,
      `[Result "${result}"]`,
    ];
    const moves = [];
    for (let i = 0; i < this.history.length; i += 2) {
      const n = Math.floor(i / 2) + 1;
      const w = this.history[i].san;
      const b = this.history[i + 1]?.san || '';
      moves.push(`${n}. ${w}${b ? ' ' + b : ''}`);
    }
    return `${headers.join('\n')}\n\n${moves.join(' ')} ${result}`.trim();
  }

  clientState(now = Date.now()) {
    const legal = this.status === 'active' ? this.legalMoves() : [];
    const clocks = this.getRemainingClocks(now);
    return {
      ...this.toJSON(),
      snapshots: undefined,
      posCounts: undefined,
      fen: this.fen(),
      pgn: this.pgn(),
      inCheck: this.isInCheck(),
      checkSquare: this.isInCheck() ? this.kingSquare(this.turn) : -1,
      opening: this.detectOpening(),
      material: this.capturedAndMaterial(),
      clocks,
      aiThinking: Boolean(this.aiThinking),
      serverNow: now,
      idleTimeoutSec: Math.round(IDLE_TIMEOUT_MS / 1000),
      idleRemainingSec: Math.ceil(this.getIdleRemainingMs(now) / 1000),
      legalMoves: legal.map(m => ({
        from: m.from,
        to: m.to,
        promo: m.promo || '',
        san: this.formatSan(m, legal),
        uci: sqName(m.from) + sqName(m.to) + (m.promo || ''),
        capture: Boolean(m.capture),
      })),
    };
  }
}

// ============================================================
// Built-in Minimax Alpha-Beta AI
// ============================================================
function evaluateBoard(game) {
  let score = 0;
  let pieces = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = game.board[sq];
    if (!p) continue;
    const isW = isWhitePiece(p);
    const t = p.toLowerCase();
    if (t !== 'p' && t !== 'k') pieces++;
    const r = Math.floor(sq / 8);
    const c = sq % 8;
    const pstIdx = isW ? ((7 - r) * 8 + c) : (r * 8 + c);
    const val = PIECE_VAL[t] + (PST_BASE[t]?.[pstIdx] || 0);
    score += isW ? val : -val;
  }
  // Small bonus for keeping king safe before endgame
  if (pieces <= 4) {
    // Encourage centralizing king slightly in endgame
    const wk = game.kingSquare('w');
    const bk = game.kingSquare('b');
    if (wk >= 0) score -= (Math.abs((wk % 8) - 3.5) + Math.abs(Math.floor(wk / 8) - 3.5)) * 8;
    if (bk >= 0) score += (Math.abs((bk % 8) - 3.5) + Math.abs(Math.floor(bk / 8) - 3.5)) * 8;
  }
  return score;
}

function scoreMoveOrder(m) {
  let s = 0;
  if (m.capture) s += 10 * PIECE_VAL[m.capture.toLowerCase()] - PIECE_VAL[m.piece.toLowerCase()];
  if (m.promo) s += PIECE_VAL[m.promo] || 800;
  if (m.castle) s += 80;
  return s;
}

function searchAlphaBeta(game, depth, alpha, beta, maximizing) {
  const legal = game.legalMoves();
  if (!legal.length) {
    if (game.isInCheck()) return maximizing ? (-19000 - depth) : (19000 + depth);
    return 0; // stalemate
  }
  if (depth <= 0) return evaluateBoard(game);

  legal.sort((a, b) => scoreMoveOrder(b) - scoreMoveOrder(a));
  if (maximizing) {
    let best = -Infinity;
    for (const m of legal) {
      const prev = game.applyRaw(m);
      const val = searchAlphaBeta(game, depth - 1, alpha, beta, false);
      game.undoRaw(m, prev);
      if (val > best) best = val;
      if (best > alpha) alpha = best;
      if (beta <= alpha) break;
    }
    return best;
  } else {
    let best = Infinity;
    for (const m of legal) {
      const prev = game.applyRaw(m);
      const val = searchAlphaBeta(game, depth - 1, alpha, beta, true);
      game.undoRaw(m, prev);
      if (val < best) best = val;
      if (best < beta) beta = best;
      if (beta <= alpha) break;
    }
    return best;
  }
}

function chessPosKey(game) {
  return game.fen().split(' ').slice(0, 2).join(' ');
}

function pickAiMove(game, level = 'medium', config = null) {
  const legal = game.legalMoves();
  if (!legal.length) return null;
  const maximizing = game.turn === 'w';
  const posKey = chessPosKey(game);
  const remember = m => {
    if (m && config && game.aiColor && game.turn === game.aiColor) {
      aiMemory.recordAiDecision(game, posKey, `${sqName(m.from)}${sqName(m.to)}${m.promo || ''}`);
    }
    return m;
  };

  if (level === 'easy') {
    // Beginner Bot: mostly random legal moves, gentle nudge away from previously losing moves
    if (Math.random() < 0.72) {
      const scoredRand = legal.map(m => ({ m, key: `${sqName(m.from)}${sqName(m.to)}${m.promo || ''}`, s: Math.random() * 10 }));
      const adjusted = config ? aiMemory.applyPatternAvoidance(config, 'chess', posKey, scoredRand, 'easy', 1.8) : scoredRand;
      return remember(adjusted[0].m);
    }
    const captures = legal.filter(m => m.capture);
    if (captures.length && Math.random() < 0.5) {
      return remember(captures[Math.floor(Math.random() * captures.length)]);
    }
    let scored = legal.map(m => {
      const prev = game.applyRaw(m);
      const base = evaluateBoard(game);
      game.undoRaw(m, prev);
      const jitter = (Math.random() - 0.5) * 900;
      return { m, key: `${sqName(m.from)}${sqName(m.to)}${m.promo || ''}`, s: (maximizing ? base : -base) + jitter };
    }).sort((a, b) => b.s - a.s);
    if (config) scored = aiMemory.applyPatternAvoidance(config, 'chess', posKey, scored, 'easy', 55);
    const pool = scored.slice(0, Math.min(Math.max(8, Math.ceil(scored.length * 0.55)), scored.length));
    return remember(pool[Math.floor(Math.random() * pool.length)].m);
  }

  if (level === 'medium') {
    // Casual Bot: 1-ply lookahead with noticeable human-style noise & gentle learned adaptation
    if (Math.random() < 0.22) {
      const scoredRand = legal.map(m => ({ m, key: `${sqName(m.from)}${sqName(m.to)}${m.promo || ''}`, s: Math.random() * 10 }));
      const adjusted = config ? aiMemory.applyPatternAvoidance(config, 'chess', posKey, scoredRand, 'medium', 2.5) : scoredRand;
      return remember(adjusted[0].m);
    }
    let scored = legal.map(m => {
      const prev = game.applyRaw(m);
      const base = evaluateBoard(game);
      game.undoRaw(m, prev);
      const jitter = (Math.random() - 0.5) * 360;
      return { m, key: `${sqName(m.from)}${sqName(m.to)}${m.promo || ''}`, s: (maximizing ? base : -base) + jitter };
    }).sort((a, b) => b.s - a.s);
    if (config) scored = aiMemory.applyPatternAvoidance(config, 'chess', posKey, scored, 'medium', 75);
    const poolSize = Math.min(scored.length, Math.max(4, Math.ceil(scored.length * 0.3)));
    const pool = scored.slice(0, poolSize);
    return remember(pool[Math.floor(Math.random() * pool.length)].m);
  }

  // Hard: 3-ply alpha-beta search with move ordering, piece-square tables, and strong blunder avoidance
  const depth = 2;
  legal.sort((a, b) => scoreMoveOrder(b) - scoreMoveOrder(a));
  let scored = [];
  for (const m of legal) {
    const prev = game.applyRaw(m);
    const rawVal = searchAlphaBeta(game, depth, -Infinity, Infinity, !maximizing);
    game.undoRaw(m, prev);
    const s = maximizing ? rawVal : -rawVal;
    scored.push({ m, key: `${sqName(m.from)}${sqName(m.to)}${m.promo || ''}`, s });
  }
  scored.sort((a, b) => b.s - a.s);
  if (config) scored = aiMemory.applyPatternAvoidance(config, 'chess', posKey, scored, 'hard', 140);
  const bestVal = scored[0]?.s ?? 0;
  const bestMoves = scored.filter(x => bestVal - x.s <= 4).map(x => x.m);
  return remember(bestMoves[Math.floor(Math.random() * bestMoves.length)] || legal[0]);
}

// ============================================================
// Discord Integration (/chess command + buttons + selects + modal)
// ============================================================
const {
  SlashCommandBuilder, EmbedBuilder, AttachmentBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags,
} = require('discord.js');

const chessCommand = new SlashCommandBuilder()
  .setName('chess')
  .setDescription('Play a live interactive Chess or Chess960 game!')
  .addUserOption(o => o.setName('opponent').setDescription('Challenge a server member (leave empty to play the Bot AI)'))
  .addStringOption(o => o.setName('difficulty').setDescription('Bot AI difficulty').addChoices(
    { name: 'Easy — Chill Bot', value: 'easy' },
    { name: 'Medium — Club Bot', value: 'medium' },
    { name: 'Hard — Grandmaster Bot', value: 'hard' },
  ))
  .addStringOption(o => o.setName('color').setDescription('Your color').addChoices(
    { name: 'White (first move)', value: 'w' },
    { name: 'Black', value: 'b' },
    { name: 'Random', value: 'random' },
  ))
  .addStringOption(o => o.setName('theme').setDescription('Board theme').addChoices(
    { name: 'Slate', value: 'slate' },
    { name: 'Walnut', value: 'walnut' },
    { name: 'Emerald', value: 'emerald' },
    { name: 'Crimson', value: 'crimson' },
  ))
  .addStringOption(o => o.setName('mode').setDescription('Game mode').addChoices(
    { name: 'Standard Chess', value: 'standard' },
    { name: 'Chess960 (Fischer Random)', value: 'chess960' },
  ))
  .addStringOption(o => o.setName('time').setDescription('Chess clock (plus 180s idle auto-resign)').addChoices(
    { name: '1+0 Bullet', value: '1+0' },
    { name: '3+0 Blitz', value: '3+0' },
    { name: '3+2 Blitz', value: '3+2' },
    { name: '5+0 Blitz', value: '5+0' },
    { name: '5+3 Blitz', value: '5+3' },
    { name: '10+0 Rapid (default)', value: '10+0' },
    { name: '15+10 Rapid', value: '15+10' },
    { name: 'Unlimited (180s idle only)', value: 'none' },
  ));

const activeGames = new Map(); // gameId -> ChessGame
const selectedPieceByGame = new Map(); // gameId -> sq index
let linkResolver = null; // (type, gameId) => public HTTPS URL | ''

function setLinkResolver(fn) {
  linkResolver = typeof fn === 'function' ? fn : null;
}

function getPlayLink(gameId) {
  try {
    const url = linkResolver ? linkResolver('chess', gameId) : '';
    return url && /^https?:\/\//i.test(url) ? url : '';
  } catch {
    return '';
  }
}

function findActiveGameForUser(userId, excludeGameId = null) {
  if (!userId || userId === 'ai' || userId === 'player') return null;
  for (const g of activeGames.values()) {
    if (excludeGameId && g.id === excludeGameId) continue;
    if (g.status !== 'active') continue;
    if (g.whiteId === userId || g.blackId === userId) return g;
  }
  return null;
}

function sweepGames({ config, save, onEnd } = {}) {
  const now = Date.now();
  const ended = [];
  for (const g of activeGames.values()) {
    if (g.status !== 'active') continue;
    const reason = g.checkTimers(now);
    if (reason) {
      selectedPieceByGame.delete(g.id);
      if (config && typeof save === 'function') recordChessResult(config, save, g);
      ended.push({ game: g, reason });
    }
  }
  if (ended.length && config && typeof save === 'function') {
    saveGames(config, save);
    if (typeof onEnd === 'function') {
      for (const item of ended) {
        Promise.resolve(onEnd(item.game, item.reason)).catch(() => {});
      }
    }
  }
  return ended;
}

function saveGames(config, save) {
  if (!config || typeof save !== 'function') return;
  const list = [...activeGames.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 25)
    .map(g => g.toJSON());
  config.chessGames = list;
  save();
}

const aiThinkingTimers = new Map(); // gameId -> timeoutId

function aiThinkDelayMs(level = 'medium', plyCount = 0) {
  if (plyCount === 0) return Math.round(950 + Math.random() * 550);
  if (level === 'easy') return Math.round(900 + Math.random() * 800);
  if (level === 'hard') return Math.round(1900 + Math.random() * 1600);
  return Math.round(1300 + Math.random() * 1200);
}

function cancelAiMove(game) {
  if (!game) return;
  const t = aiThinkingTimers.get(game.id);
  if (t) {
    clearTimeout(t);
    aiThinkingTimers.delete(game.id);
  }
  game.aiThinking = false;
}

function scheduleAiMove(game, { config, save, isDiscord = false, onComplete } = {}) {
  if (!game || game.status !== 'active' || !game.aiColor || game.turn !== game.aiColor) return false;
  cancelAiMove(game);
  game.aiThinking = true;
  const aiColorLabel = game.aiColor === 'w' ? 'White' : 'Black';
  const aiName = game.aiColor === 'w' ? game.whiteName : game.blackName;
  game.commentary = `🤖 ${aiName} (${aiColorLabel}) is thinking...`;
  game.lastActivityAt = Date.now();
  const delay = aiThinkDelayMs(game.aiLevel, game.history.length);
  const timer = setTimeout(() => {
    aiThinkingTimers.delete(game.id);
    if (game.status !== 'active' || !game.aiThinking || game.turn !== game.aiColor) {
      game.aiThinking = false;
      return;
    }
    try {
      const aiMove = pickAiMove(game, game.aiLevel, config);
      game.aiThinking = false;
      if (aiMove) game.move(aiMove);
      if (game.status !== 'active') {
        if (isDiscord && config && typeof save === 'function') {
          recordChessResult(config, save, game);
        } else if (game.aiColor && !game.aiRecorded && config && typeof save === 'function') {
          game.aiRecorded = true;
          const outcome = game.winner === 'draw' || !game.winner ? 'draw' : (game.winner === game.aiColor ? 'win' : 'loss');
          const ev = aiMemory.recordOutcome(config, save, 'chess', outcome, game.aiTrace || []);
          if (ev.evolved && ev.notice) {
            game.evolutionNotice = ev.notice;
            game.commentary = `${game.commentary ? game.commentary + ' ' : ''}${ev.notice}`;
          }
        }
      }
      if (isDiscord && config && typeof save === 'function') {
        saveGames(config, save);
      }
      if (typeof onComplete === 'function') {
        Promise.resolve(onComplete(game)).catch(() => {});
      }
    } catch {
      game.aiThinking = false;
    }
  }, delay);
  if (typeof timer.unref === 'function') timer.unref();
  aiThinkingTimers.set(game.id, timer);
  return true;
}

function loadGames(config) {
  for (const t of aiThinkingTimers.values()) clearTimeout(t);
  aiThinkingTimers.clear();
  activeGames.clear();
  for (const raw of (config?.chessGames || [])) {
    try {
      const g = new ChessGame(raw);
      g.aiThinking = false;
      activeGames.set(g.id, g);
    } catch {}
  }
}

function recordChessResult(config, save, game) {
  if (!config || typeof save !== 'function' || game.status === 'active') return;
  config.chessStats ||= {};
  const bump = (id, name, field) => {
    if (!id || id === 'ai') return;
    config.chessStats[id] ||= { name: name || 'Player', wins: 0, losses: 0, draws: 0 };
    config.chessStats[id].name = name || config.chessStats[id].name;
    config.chessStats[id][field]++;
  };
  if (game.winner === 'w') {
    bump(game.whiteId, game.whiteName, 'wins');
    bump(game.blackId, game.blackName, 'losses');
  } else if (game.winner === 'b') {
    bump(game.blackId, game.blackName, 'wins');
    bump(game.whiteId, game.whiteName, 'losses');
  } else {
    bump(game.whiteId, game.whiteName, 'draws');
    bump(game.blackId, game.blackName, 'draws');
  }
  if (game.aiColor && !game.aiRecorded) {
    game.aiRecorded = true;
    const outcome = game.winner === 'draw' || !game.winner
      ? 'draw'
      : (game.winner === game.aiColor ? 'win' : 'loss');
    const ev = aiMemory.recordOutcome(config, save, 'chess', outcome, game.aiTrace || []);
    if (ev.evolved && ev.notice) {
      game.evolutionNotice = ev.notice;
      game.commentary = `${game.commentary ? game.commentary + '\n' : ''}${ev.notice}`;
    }
  }
  save();
}

function buildDiscordPayload(game, options = {}) {
  const selectedSq = typeof options.selected === 'number' ? options.selected : (selectedPieceByGame.get(game.id) ?? -1);
  const legal = game.status === 'active' ? game.legalMoves() : [];
  const targets = selectedSq >= 0 ? legal.filter(m => m.from === selectedSq).map(m => m.to) : [];

  const png = renderBoardPng(game, { flip: game.flip, selected: selectedSq, targets, theme: game.theme });
  const file = new AttachmentBuilder(png, { name: `chess-${game.id}.png` });

  const mat = game.capturedAndMaterial();
  const turnColorLabel = game.turn === 'w' ? 'White' : 'Black';
  const turnName = game.turn === 'w' ? game.whiteName : game.blackName;
  const turnDot = game.turn === 'w' ? '⬜' : '⬛';
  const lastMove = game.history[game.history.length - 1];
  const opening = game.detectOpening();

  const colorRoster = `⬜ **White:** ${game.whiteName}  ·  ⬛ **Black:** ${game.blackName}`;
  const statusLine = game.status === 'active'
    ? (game.aiThinking
      ? `🤖 **${turnName} (${turnColorLabel})** is thinking...`
      : `${turnDot} **${turnName} (${turnColorLabel})** to move${game.isInCheck() ? ' — **CHECK!**' : ''}`)
    : `🏁 **${game.resultText}**`;

  const recentMoves = [];
  const startIdx = Math.max(0, game.history.length - 10);
  const pairStart = startIdx % 2 === 0 ? startIdx : startIdx - 1;
  for (let i = Math.max(0, pairStart); i < game.history.length; i += 2) {
    const n = Math.floor(i / 2) + 1;
    recentMoves.push(`${n}. ${game.history[i].san}${game.history[i + 1] ? ' ' + game.history[i + 1].san : ''}`);
  }

  const now = Date.now();
  const clocks = game.getRemainingClocks(now);
  const idleAtSec = Math.floor(((game.lastActivityAt || game.updatedAt || now) + IDLE_TIMEOUT_MS) / 1000);
  const hasClock = (game.timeControl?.baseSec || 0) > 0;
  const clockLine = hasClock
    ? `⏱️ **${game.timeControl.label}** · ⬜ \`${formatClockMs(clocks.w)}\`  |  ⬛ \`${formatClockMs(clocks.b)}\``
    : `⏱️ **Unlimited**`;
  const idleLine = game.status === 'active'
    ? `\n💤 Auto-resign if idle: <t:${idleAtSec}:R>`
    : '';

  const evoWarn = game.aiColor && game.aiWarning ? `\n${game.aiWarning}` : '';
  const emb = new EmbedBuilder()
    .setColor(game.status !== 'active' ? 0x22c55e : game.isInCheck() ? 0xef4444 : 0x5865f2)
    .setTitle(`${game.mode === 'chess960' ? 'Chess960' : 'Chess'} · ${game.whiteName} (W) vs ${game.blackName} (B)`)
    .setDescription(`${colorRoster}\n${statusLine}\n${clockLine}${idleLine}\n${game.commentary || ''}${game.status === 'active' ? evoWarn : ''}`)
    .addFields(
      {
        name: 'Captures',
        value: `White lost: ${game.capturedAndMaterial().blackCaptured || '—'}\nBlack lost: ${game.capturedAndMaterial().whiteCaptured || '—'}${mat.diff !== 0 ? `\nAdvantage: ${mat.diff > 0 ? 'White' : 'Black'} +${Math.abs(mat.diff)}` : ''}`,
        inline: true,
      },
      {
        name: opening ? `Moves · ${opening}` : 'Recent Moves',
        value: recentMoves.length ? `\`${recentMoves.join('  ')}\`` : '_No moves yet_',
        inline: true,
      },
    )
    .setImage(`attachment://chess-${game.id}.png`)
    .setFooter({ text: `Move ${game.fullmove} · Theme: ${THEMES[game.theme]?.label || 'Slate'} · ID: ${game.id}${lastMove ? ' · Last: ' + lastMove.san : ''}` });

  const components = [];

  if (game.status === 'active') {
    // Select 1: pick a movable piece
    const byFrom = new Map();
    for (const m of legal) {
      if (!byFrom.has(m.from)) byFrom.set(m.from, []);
      byFrom.get(m.from).push(m);
    }
    const pieceOptions = [...byFrom.entries()].slice(0, 25).map(([from, ms]) => {
      const p = game.board[from];
      const name = PIECE_NAMES[p.toLowerCase()];
      return {
        label: `${PIECE_UNICODE[p]} ${name} on ${sqName(from)} (${ms.length} move${ms.length === 1 ? '' : 's'})`,
        value: String(from),
        default: from === selectedSq,
      };
    });
    if (pieceOptions.length && !game.aiThinking) {
      components.push(new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`chess:piece:${game.id}`)
          .setPlaceholder(selectedSq >= 0 ? `Selected: ${sqName(selectedSq)} — change piece` : `1️⃣ ${turnDot} ${turnColorLabel}: Pick a piece to move...`)
          .addOptions(pieceOptions),
      ));
    }

    // Select 2: pick destination if piece selected
    if (selectedSq >= 0 && byFrom.has(selectedSq) && !game.aiThinking) {
      const destMoves = byFrom.get(selectedSq).slice(0, 25);
      components.push(new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`chess:move:${game.id}`)
          .setPlaceholder(`2️⃣ Move ${sqName(selectedSq)} to...`)
          .addOptions(destMoves.map(m => {
            const san = game.formatSan(m, legal);
            const tag = m.castle ? 'Castle' : m.promo ? `Promote to ${PIECE_NAMES[m.promo]}` : m.enPassant ? 'En passant' : m.capture ? 'Capture' : 'Move';
            return {
              label: `${san} — ${tag}`,
              value: `${m.from}:${m.to}:${m.promo || ''}`,
            };
          })),
      ));
    }

    // Action row 1: Type Move, Hint, Flip, Theme, PGN
    components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`chess:type:${game.id}`).setLabel(game.aiThinking ? 'AI Thinking...' : 'Type Move').setStyle(ButtonStyle.Primary).setDisabled(Boolean(game.aiThinking)),
      new ButtonBuilder().setCustomId(`chess:hint:${game.id}`).setLabel('Hint').setStyle(ButtonStyle.Secondary).setDisabled(Boolean(game.aiThinking)),
      new ButtonBuilder().setCustomId(`chess:flip:${game.id}`).setLabel('Flip').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`chess:theme:${game.id}`).setLabel('Theme').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`chess:pgn:${game.id}`).setLabel('PGN').setStyle(ButtonStyle.Secondary),
    ));

    // Action row 2: Play on board (direct link works on iOS/Android/Desktop without OS errors!), Undo (AI only), Draw, Resign
    const playLink = getPlayLink(game.id);
    const row2 = new ActionRowBuilder();
    if (playLink) {
      row2.addComponents(
        new ButtonBuilder()
          .setLabel('Play on board')
          .setEmoji('♟️')
          .setStyle(ButtonStyle.Link)
          .setURL(playLink),
      );
    } else {
      row2.addComponents(
        new ButtonBuilder()
          .setCustomId(`chess:launch:${game.id}`)
          .setLabel('Play on board')
          .setEmoji('♟️')
          .setStyle(ButtonStyle.Success),
      );
    }
    if (game.aiColor && game.history.length >= 2) {
      row2.addComponents(new ButtonBuilder().setCustomId(`chess:undo:${game.id}`).setLabel('Undo').setStyle(ButtonStyle.Secondary));
    }
    if (!game.aiColor) {
      const otherOffered = game.drawOfferBy && game.drawOfferBy !== game.turn;
      row2.addComponents(new ButtonBuilder()
        .setCustomId(`chess:draw:${game.id}`)
        .setLabel(otherOffered ? 'Accept Draw' : 'Offer Draw')
        .setStyle(otherOffered ? ButtonStyle.Success : ButtonStyle.Secondary));
    }
    row2.addComponents(new ButtonBuilder().setCustomId(`chess:resign:${game.id}`).setLabel('Resign').setStyle(ButtonStyle.Danger));
    components.push(row2);
  } else {
    const playLink = getPlayLink(game.id);
    components.push(new ActionRowBuilder().addComponents(
      playLink
        ? new ButtonBuilder().setLabel('Open board').setEmoji('♟️').setStyle(ButtonStyle.Link).setURL(playLink)
        : new ButtonBuilder().setCustomId(`chess:launch:${game.id}`).setLabel('Play on board').setEmoji('♟️').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`chess:rematch:${game.id}`).setLabel('Rematch (Swap Colors)').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`chess:flip:${game.id}`).setLabel('Flip').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`chess:theme:${game.id}`).setLabel('Theme').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`chess:pgn:${game.id}`).setLabel('PGN').setStyle(ButtonStyle.Secondary),
    ));
  }

  return { embeds: [emb], files: [file], components };
}

function isUserAllowed(game, userId) {
  if (game.aiColor) {
    const humanId = game.aiColor === 'w' ? game.blackId : game.whiteId;
    return userId === humanId;
  }
  const activeId = game.turn === 'w' ? game.whiteId : game.blackId;
  return userId === activeId;
}

function isParticipant(game, userId) {
  return userId === game.whiteId || userId === game.blackId;
}

async function handleSlash(i, { config, save, trackCommand, onAiDone }) {
  await i.deferReply();
  if (trackCommand) trackCommand('chess');

  const opponent = i.options.getUser('opponent');
  const difficulty = i.options.getString('difficulty') || 'medium';
  const colorOpt = i.options.getString('color') || 'w';
  const theme = i.options.getString('theme') || 'slate';
  const mode = i.options.getString('mode') || 'standard';
  const timeKey = i.options.getString('time') || '10+0';

  if (opponent && opponent.id === i.user.id) {
    return i.editReply('Pick another member to challenge — or leave `opponent` empty to play the Bot AI!');
  }

  // Sweep timed-out / 180s-inactive games before checking active locks
  sweepGames({ config, save });

  const myActive = findActiveGameForUser(i.user.id);
  if (myActive) {
    const oppLabel = myActive.whiteId === i.user.id ? myActive.blackName : myActive.whiteName;
    const idleSec = Math.ceil(myActive.getIdleRemainingMs() / 1000);
    return i.editReply({
      content: `⛔ You already have an active chess match vs **${oppLabel}** (ID: \`${myActive.id}\`). Finish or resign it first — or wait ${idleSec}s of inactivity for auto-resign.`,
      allowedMentions: { parse: [] },
    });
  }

  const vsBot = !opponent || opponent.bot;
  if (!vsBot) {
    const oppActive = findActiveGameForUser(opponent.id);
    if (oppActive) {
      return i.editReply({
        content: `⛔ <@${opponent.id}> is already playing an active chess match (ID: \`${oppActive.id}\`). Wait until their match finishes or they resign!`,
        allowedMentions: { parse: [] },
      });
    }
  }

  const userPlaysWhite = colorOpt === 'random' ? Math.random() < 0.5 : colorOpt === 'w';

  const g = new ChessGame();
  g.reset(mode);
  g.setTimeControl(timeKey);
  g.theme = THEMES[theme] ? theme : 'slate';
  g.guildId = i.guildId;
  g.channelId = i.channelId;
  g.aiLevel = difficulty;

  const challengerName = i.member?.displayName || i.user.displayName || i.user.username;
  if (vsBot) {
    const botLabel = difficulty === 'hard' ? 'Bot AI (GM)' : difficulty === 'easy' ? 'Bot AI (Chill)' : 'Bot AI (Club)';
    g.aiColor = userPlaysWhite ? 'b' : 'w';
    g.whiteId = userPlaysWhite ? i.user.id : 'ai';
    g.blackId = userPlaysWhite ? 'ai' : i.user.id;
    g.whiteName = userPlaysWhite ? challengerName : botLabel;
    g.blackName = userPlaysWhite ? botLabel : challengerName;
    g.flip = !userPlaysWhite;
  } else {
    const oppName = opponent.globalName || opponent.displayName || opponent.username;
    g.aiColor = null;
    g.whiteId = userPlaysWhite ? i.user.id : opponent.id;
    g.blackId = userPlaysWhite ? opponent.id : i.user.id;
    g.whiteName = userPlaysWhite ? challengerName : oppName;
    g.blackName = userPlaysWhite ? oppName : challengerName;
    g.flip = false;
  }

  if (g.aiColor) {
    g.aiWarning = aiMemory.getWarningLine(config, 'chess', g.aiLevel);
    g.aiTrace = [];
    g.aiRecorded = false;
    g.evolutionNotice = '';
  }

  activeGames.set(g.id, g);
  if (activeGames.size > 30) {
    const oldest = [...activeGames.values()].sort((a, b) => a.updatedAt - b.updatedAt)[0];
    if (oldest) activeGames.delete(oldest.id);
  }

  if (g.aiColor === 'w') {
    scheduleAiMove(g, {
      config,
      save,
      isDiscord: true,
      onComplete: (done) => (onAiDone ? onAiDone(done) : null),
    });
  }
  saveGames(config, save);

  const msg = await i.editReply(buildDiscordPayload(g));
  g.messageId = msg.id;
  saveGames(config, save);
}

async function applyMoveAndReply(interaction, game, moveObjOrText, { config, save, isModal = false, onAiDone }) {
  if (game.aiThinking) {
    return interaction.reply({ content: '🤖 Hold on — Bot AI is still thinking!', flags: MessageFlags.Ephemeral });
  }
  const res = game.move(moveObjOrText);
  if (res.error) {
    if (res.expired) {
      cancelAiMove(game);
      recordChessResult(config, save, game);
      saveGames(config, save);
      const payload = buildDiscordPayload(game);
      if (isModal && interaction.message) {
        await interaction.deferUpdate();
        return interaction.editReply(payload);
      }
      return interaction.update(payload);
    }
    return interaction.reply({ content: res.error, flags: MessageFlags.Ephemeral });
  }
  selectedPieceByGame.delete(game.id);

  // Schedule realistic delayed Bot AI reply instead of instant move
  if (game.status === 'active' && game.aiColor && game.turn === game.aiColor) {
    scheduleAiMove(game, {
      config,
      save,
      isDiscord: true,
      onComplete: (done) => (onAiDone ? onAiDone(done) : null),
    });
  }

  if (game.status !== 'active') recordChessResult(config, save, game);
  saveGames(config, save);

  const payload = buildDiscordPayload(game);
  if (isModal && interaction.message) {
    await interaction.deferUpdate();
    return interaction.editReply(payload);
  }
  return interaction.update(payload);
}

async function handleComponent(i, { config, save, onAiDone }) {
  const parts = String(i.customId || '').split(':');
  if (parts[0] !== 'chess' || parts.length < 3) return;
  const [, action, gameId] = parts;
  const game = activeGames.get(gameId);
  if (!game) {
    return i.reply({ content: 'This chess game has expired or been cleared. Start a new one with `/chess`!', flags: MessageFlags.Ephemeral });
  }

  if (action === 'pgn') {
    const text = `**PGN**\n\`\`\`pgn\n${game.pgn()}\n\`\`\`\n**FEN**\n\`${game.fen()}\``;
    return i.reply({ content: text.slice(0, 1990), flags: MessageFlags.Ephemeral });
  }

  if (action === 'flip') {
    if (!isParticipant(game, i.user.id)) {
      return i.reply({ content: 'Only the players in this match can flip the board.', flags: MessageFlags.Ephemeral });
    }
    game.flip = !game.flip;
    saveGames(config, save);
    return i.update(buildDiscordPayload(game));
  }

  if (action === 'theme') {
    if (!isParticipant(game, i.user.id)) {
      return i.reply({ content: 'Only the players in this match can change the theme.', flags: MessageFlags.Ephemeral });
    }
    const idx = THEME_ORDER.indexOf(game.theme);
    game.theme = THEME_ORDER[(idx + 1) % THEME_ORDER.length];
    saveGames(config, save);
    return i.update(buildDiscordPayload(game));
  }

  if (action === 'rematch') {
    if (!isParticipant(game, i.user.id)) {
      return i.reply({ content: 'Only the players in this match can start a rematch.', flags: MessageFlags.Ephemeral });
    }
    sweepGames({ config, save });
    const otherId = i.user.id === game.whiteId ? game.blackId : game.whiteId;
    const myActive = findActiveGameForUser(i.user.id, game.id);
    if (myActive) {
      return i.reply({ content: `⛔ Finish or resign your active chess match (\`${myActive.id}\`) before starting a rematch!`, flags: MessageFlags.Ephemeral });
    }
    const oppActive = otherId && otherId !== 'ai' ? findActiveGameForUser(otherId, game.id) : null;
    if (oppActive) {
      return i.reply({ content: `⛔ Your opponent is already playing another active chess match (\`${oppActive.id}\`).`, flags: MessageFlags.Ephemeral });
    }
    const oldWhiteId = game.whiteId;
    const oldWhiteName = game.whiteName;
    const oldBlackId = game.blackId;
    const oldBlackName = game.blackName;
    const oldTimeKey = game.timeControlKey || '10+0';
    game.reset(game.mode);
    game.setTimeControl(oldTimeKey);
    game.whiteId = oldBlackId;
    game.whiteName = oldBlackName;
    game.blackId = oldWhiteId;
    game.blackName = oldWhiteName;
    if (game.aiColor) {
      game.aiColor = game.whiteId === 'ai' ? 'w' : 'b';
      game.aiWarning = aiMemory.getWarningLine(config, 'chess', game.aiLevel);
      game.aiTrace = [];
      game.aiRecorded = false;
      game.evolutionNotice = '';
    }
    game.flip = game.aiColor === 'w';
    selectedPieceByGame.delete(game.id);
    cancelAiMove(game);
    if (game.aiColor === 'w') {
      scheduleAiMove(game, {
        config,
        save,
        isDiscord: true,
        onComplete: (done) => (onAiDone ? onAiDone(done) : null),
      });
    }
    saveGames(config, save);
    return i.update(buildDiscordPayload(game));
  }

  // Enforce timer / 180s inactivity check before accepting actions
  if (game.status === 'active') {
    const expired = game.checkTimers();
    if (expired) {
      cancelAiMove(game);
      selectedPieceByGame.delete(game.id);
      recordChessResult(config, save, game);
      saveGames(config, save);
      return i.update(buildDiscordPayload(game));
    }
  }

  if (game.status !== 'active') {
    return i.reply({ content: 'This game is already over. Hit **Rematch** to play again!', flags: MessageFlags.Ephemeral });
  }

  if (action === 'resign') {
    if (!isParticipant(game, i.user.id)) {
      return i.reply({ content: 'Only players in this match can resign.', flags: MessageFlags.Ephemeral });
    }
    cancelAiMove(game);
    const resigningColor = i.user.id === game.whiteId ? 'w' : 'b';
    game.status = 'resigned';
    game.winner = resigningColor === 'w' ? 'b' : 'w';
    const loser = resigningColor === 'w' ? game.whiteName : game.blackName;
    const winner = game.winner === 'w' ? game.whiteName : game.blackName;
    game.resultText = `${winner} wins — ${loser} resigned.`;
    game.commentary = `${loser} tipped their king. Good game!`;
    selectedPieceByGame.delete(game.id);
    recordChessResult(config, save, game);
    saveGames(config, save);
    return i.update(buildDiscordPayload(game));
  }

  if (action === 'draw') {
    if (!isParticipant(game, i.user.id)) {
      return i.reply({ content: 'Only players in this match can offer or accept draws.', flags: MessageFlags.Ephemeral });
    }
    const myColor = i.user.id === game.whiteId ? 'w' : 'b';
    if (game.drawOfferBy && game.drawOfferBy !== myColor) {
      game.status = 'draw';
      game.winner = 'draw';
      game.resultText = 'Draw by mutual agreement.';
      game.commentary = 'Both players shook hands on a draw.';
      selectedPieceByGame.delete(game.id);
      recordChessResult(config, save, game);
      saveGames(config, save);
      return i.update(buildDiscordPayload(game));
    }
    game.drawOfferBy = myColor;
    game.touchActivity();
    game.commentary = `${myColor === 'w' ? game.whiteName : game.blackName} offered a draw.`;
    saveGames(config, save);
    return i.update(buildDiscordPayload(game));
  }

  if (game.aiThinking) {
    return i.reply({ content: '🤖 Hold on — Bot AI is still thinking!', flags: MessageFlags.Ephemeral });
  }

  if (!isUserAllowed(game, i.user.id)) {
    const waitName = game.turn === 'w' ? game.whiteName : game.blackName;
    const waitColor = game.turn === 'w' ? 'White' : 'Black';
    return i.reply({ content: `It's **${waitName} (${waitColor})**'s turn right now!`, flags: MessageFlags.Ephemeral });
  }

  if (action === 'hint') {
    const best = pickAiMove(game, 'hard');
    if (!best) return i.reply({ content: 'No legal moves available.', flags: MessageFlags.Ephemeral });
    const san = game.formatSan(best);
    return i.reply({ content: `💡 Suggested move: **${san}** (\`${sqName(best.from)}${sqName(best.to)}${best.promo || ''}\`)`, flags: MessageFlags.Ephemeral });
  }

  if (action === 'undo') {
    if (!game.aiColor) return i.reply({ content: 'Undo is only available against the Bot AI.', flags: MessageFlags.Ephemeral });
    const humanColor = game.aiColor === 'w' ? 'b' : 'w';
    const plies = game.turn === humanColor ? 2 : 1;
    game.undo(plies);
    selectedPieceByGame.delete(game.id);
    saveGames(config, save);
    return i.update(buildDiscordPayload(game));
  }

  if (action === 'type') {
    const modal = new ModalBuilder()
      .setCustomId(`chess:modal:${game.id}`)
      .setTitle('Enter Your Chess Move')
      .addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('moveText')
          .setLabel('Move (SAN like Nf3, O-O or UCI like e2e4)')
          .setPlaceholder('e2e4 or Nf3 or O-O')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(16),
      ));
    return i.showModal(modal);
  }

  if (action === 'modal' && i.isModalSubmit()) {
    const text = i.fields.getTextInputValue('moveText');
    return applyMoveAndReply(i, game, text, { config, save, isModal: true, onAiDone });
  }

  if (action === 'piece' && i.isStringSelectMenu()) {
    const sq = Number(i.values[0]);
    if (!Number.isInteger(sq) || sq < 0 || sq > 63) return i.reply({ content: 'Invalid square.', flags: MessageFlags.Ephemeral });
    selectedPieceByGame.set(game.id, sq);
    return i.update(buildDiscordPayload(game, { selected: sq }));
  }

  if (action === 'move' && i.isStringSelectMenu()) {
    const [fromStr, toStr, promo] = String(i.values[0] || '').split(':');
    const from = Number(fromStr);
    const to = Number(toStr);
    return applyMoveAndReply(i, game, { from, to, promo: promo || undefined }, { config, save, onAiDone });
  }
}

module.exports = {
  ChessGame,
  IDLE_TIMEOUT_MS,
  TIME_CONTROLS,
  formatClockMs,
  resolveTimeControl,
  THEMES,
  THEME_ORDER,
  PIECE_UNICODE,
  PIECE_NAMES,
  renderBoardPng,
  pickAiMove,
  chessCommand,
  activeGames,
  setLinkResolver,
  findActiveGameForUser,
  sweepGames,
  recordChessResult,
  aiThinkDelayMs,
  cancelAiMove,
  scheduleAiMove,
  loadGames,
  saveGames,
  buildDiscordPayload,
  handleSlash,
  handleComponent,
  sqName,
  parseSq,
};
