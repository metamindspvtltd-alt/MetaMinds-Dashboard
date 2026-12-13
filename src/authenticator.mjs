import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/**
 * Encodes raw bytes to unpadded RFC 4648 Base32 for TOTP authenticator keys.
 */
export function encodeBase32(buffer) {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

/**
 * Decodes an RFC 4648 Base32 secret string back to a Buffer.
 */
export function decodeBase32(secret) {
  const cleaned = String(secret || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret() {
  return encodeBase32(randomBytes(20));
}

export function buildTotpUri({ secret, accountEmail, issuer = "MetaMinds Pvt. Ltd." }) {
  const cleanIssuer = issuer.trim();
  const cleanAccount = accountEmail.trim().toLowerCase();
  const label = `${encodeURIComponent(cleanIssuer)}:${encodeURIComponent(cleanAccount)}`;
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(cleanIssuer)}&algorithm=SHA1&digits=6&period=30`;
}

export function computeTotpCode(secret, timeMs = Date.now(), stepSeconds = 30) {
  const key = decodeBase32(secret);
  const counter = Math.floor(timeMs / 1000 / stepSeconds);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24)
    | ((hmac[offset + 1] & 0xff) << 16)
    | ((hmac[offset + 2] & 0xff) << 8)
    | (hmac[offset + 3] & 0xff);
  return String(binary % 1000000).padStart(6, "0");
}

export function verifyTotpCode(secret, submittedCode, { window = 1, nowMs = Date.now(), stepSeconds = 30 } = {}) {
  const cleanCode = String(submittedCode || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleanCode)) return false;
  const submittedBuf = Buffer.from(cleanCode, "utf8");
  let matched = false;
  for (let delta = -window; delta <= window; delta += 1) {
    const candidate = computeTotpCode(secret, nowMs + delta * stepSeconds * 1000, stepSeconds);
    const candidateBuf = Buffer.from(candidate, "utf8");
    if (timingSafeEqual(submittedBuf, candidateBuf)) {
      matched = true;
    }
  }
  return matched;
}

// --- Pure ISO/IEC 18004 QR Code (Byte mode, Error Correction L, Versions 1..8) ---

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_EXP[i + 255] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
}

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(ecCount);
  for (const byte of data) {
    const factor = byte ^ res[0];
    res.copyWithin(0, 1);
    res[ecCount - 1] = 0;
    for (let j = 0; j < ecCount; j += 1) {
      res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

// EC Level L specifications for Versions 1..8
const QR_VERSIONS_L = [
  { version: 1, size: 21, maxBytes: 17, blocks: 1, dataPerBlock: 19, ecPerBlock: 7, alignments: [] },
  { version: 2, size: 25, maxBytes: 32, blocks: 1, dataPerBlock: 34, ecPerBlock: 10, alignments: [6, 18] },
  { version: 3, size: 29, maxBytes: 53, blocks: 1, dataPerBlock: 55, ecPerBlock: 15, alignments: [6, 22] },
  { version: 4, size: 33, maxBytes: 78, blocks: 1, dataPerBlock: 80, ecPerBlock: 20, alignments: [6, 26] },
  { version: 5, size: 37, maxBytes: 106, blocks: 1, dataPerBlock: 108, ecPerBlock: 26, alignments: [6, 30] },
  { version: 6, size: 41, maxBytes: 134, blocks: 2, dataPerBlock: 68, ecPerBlock: 18, alignments: [6, 34] },
  { version: 7, size: 45, maxBytes: 154, blocks: 2, dataPerBlock: 78, ecPerBlock: 20, alignments: [6, 22, 38] },
  { version: 8, size: 49, maxBytes: 192, blocks: 2, dataPerBlock: 97, ecPerBlock: 24, alignments: [6, 24, 42] },
];

function bchFormatBitsL(mask) {
  const base = (0b01 << 3) | (mask & 7);
  let d = base << 10;
  for (let i = 4; i >= 0; i -= 1) {
    if ((d >>> (i + 10)) & 1) d ^= 0x537 << i;
  }
  return ((base << 10) | d) ^ 0x5412;
}

function bchVersionBits(version) {
  let d = version << 12;
  for (let i = 5; i >= 0; i -= 1) {
    if ((d >>> (i + 12)) & 1) d ^= 0x1f25 << i;
  }
  return (version << 12) | d;
}

function maskCondition(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return ((r >> 1) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2 + (r * c) % 3) === 0;
    case 6: return (((r * c) % 2 + (r * c) % 3) % 2) === 0;
    default: return (((r + c) % 2 + (r * c) % 3) % 2) === 0;
  }
}

function penaltyScore(modules, size) {
  let score = 0;
  for (let r = 0; r < size; r += 1) {
    let runRow = 1;
    let runCol = 1;
    for (let c = 1; c < size; c += 1) {
      if (modules[r][c] === modules[r][c - 1]) {
        runRow += 1;
        if (runRow === 5) score += 3;
        else if (runRow > 5) score += 1;
      } else {
        runRow = 1;
      }
      if (modules[c][r] === modules[c - 1][r]) {
        runCol += 1;
        if (runCol === 5) score += 3;
        else if (runCol > 5) score += 1;
      } else {
        runCol = 1;
      }
    }
  }
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const sum = modules[r][c] + modules[r][c + 1] + modules[r + 1][c] + modules[r + 1][c + 1];
      if (sum === 0 || sum === 4) score += 3;
    }
  }
  return score;
}

export function buildQrMatrix(text) {
  const bytes = Buffer.from(String(text || ""), "utf8");
  const spec = QR_VERSIONS_L.find((entry) => bytes.length <= entry.maxBytes);
  if (!spec) {
    throw new Error("QR payload exceeds maximum capacity.");
  }

  const totalDataCodewords = spec.blocks * spec.dataPerBlock;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode indicator
  pushBits(bytes.length, 8);
  for (const byte of bytes) pushBits(byte, 8);
  const maxBits = totalDataCodewords * 8;
  pushBits(0, Math.min(4, maxBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (bits.length < maxBits) {
    pushBits(padBytes[padIdx % 2], 8);
    padIdx += 1;
  }

  const dataBytes = new Uint8Array(totalDataCodewords);
  for (let i = 0; i < totalDataCodewords; i += 1) {
    let byte = 0;
    for (let b = 0; b < 8; b += 1) byte = (byte << 1) | bits[i * 8 + b];
    dataBytes[i] = byte;
  }

  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < spec.blocks; b += 1) {
    const slice = dataBytes.subarray(b * spec.dataPerBlock, (b + 1) * spec.dataPerBlock);
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeEc(slice, spec.ecPerBlock));
  }

  const codewords = [];
  for (let i = 0; i < spec.dataPerBlock; i += 1) {
    for (let b = 0; b < spec.blocks; b += 1) codewords.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (let b = 0; b < spec.blocks; b += 1) codewords.push(ecBlocks[b][i]);
  }

  const { size } = spec;
  const base = Array.from({ length: size }, () => new Uint8Array(size));
  const fixed = Array.from({ length: size }, () => new Uint8Array(size));

  const setFixed = (r, c, val) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      base[r][c] = val ? 1 : 0;
      fixed[r][c] = 1;
    }
  };

  const placeFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onRing = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFixed(r, c, inOuter && (onRing || inCenter) ? 1 : 0);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i += 1) {
    setFixed(6, i, i % 2 === 0 ? 1 : 0);
    setFixed(i, 6, i % 2 === 0 ? 1 : 0);
  }
  setFixed(4 * spec.version + 9, 8, 1); // Dark module

  for (const rCenter of spec.alignments) {
    for (const cCenter of spec.alignments) {
      if (fixed[rCenter][cCenter]) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setFixed(rCenter + dr, cCenter + dc, dark ? 1 : 0);
        }
      }
    }
  }

  // Reserve format info cells
  for (let i = 0; i < 9; i += 1) {
    if (!fixed[8][i]) setFixed(8, i, 0);
    if (!fixed[i][8]) setFixed(i, 8, 0);
  }
  for (let i = 0; i < 8; i += 1) {
    setFixed(8, size - 1 - i, 0);
    if (i < 7) setFixed(size - 1 - i, 8, 0);
  }

  if (spec.version >= 7) {
    const vBits = bchVersionBits(spec.version);
    for (let i = 0; i < 18; i += 1) {
      const bit = (vBits >>> i) & 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFixed(a, b, bit);
      setFixed(b, a, bit);
    }
  }

  // Place data + EC bits in standard upward/downward two-column zigzag
  let bitIndex = 0;
  const totalPayloadBits = codewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = right - dx;
        if (fixed[r][c]) continue;
        let bit = 0;
        if (bitIndex < totalPayloadBits) {
          const cw = codewords[bitIndex >>> 3];
          bit = (cw >>> (7 - (bitIndex & 7))) & 1;
          bitIndex += 1;
        }
        base[r][c] = bit;
      }
    }
    upward = !upward;
  }

  // Choose lowest-penalty mask and write format info
  let bestGrid = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    const grid = base.map((row) => new Uint8Array(row));
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (!fixed[r][c] && maskCondition(mask, r, c)) {
          grid[r][c] ^= 1;
        }
      }
    }
    const fmt = bchFormatBitsL(mask);
    for (let i = 0; i < 15; i += 1) {
      const bit = (fmt >>> i) & 1;
      if (i < 6) grid[i][8] = bit;
      else if (i < 8) grid[i + 1][8] = bit;
      else grid[size - 15 + i][8] = bit;

      if (i < 8) grid[8][size - 1 - i] = bit;
      else if (i < 9) grid[8][15 - i] = bit;
      else grid[8][14 - i] = bit;
    }
    grid[size - 8][8] = 1;
    const score = penaltyScore(grid, size);
    if (score < bestScore) {
      bestScore = score;
      bestGrid = grid;
    }
  }

  return bestGrid;
}

export function renderQrCodeSvg(text) {
  const matrix = buildQrMatrix(text);
  const size = matrix.length;
  const margin = 3;
  const view = size + margin * 2;
  const paths = [];
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (matrix[r][c]) paths.push(`M${c + margin},${r + margin}h1v1h-1z`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${view} ${view}" width="168" height="168" role="img" aria-label="Authenticator Setup QR Code"><rect width="${view}" height="${view}" fill="#ffffff" rx="8"/><path d="${paths.join("")}" fill="#0f172a"/></svg>`;
}
