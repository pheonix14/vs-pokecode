import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as zlib from 'zlib';
import * as https from 'https';
import * as http from 'http';
import { POKEMON_DATABASE } from '../data/pokemon-db';

export interface DecodedImage {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export type AsciiStyle = 'depth' | 'color' | 'mono' | 'shiny';

export interface AsciiRenderOptions {
  /** Max character columns for the Pokémon sprite (excluding outer padding). */
  width?: number;
  /** Max character rows for the Pokémon sprite. */
  maxHeight?: number;
  /** Render shiny variant if true. */
  isShiny?: boolean;
  /** Character aspect ratio correction (terminal char width / height). */
  charAspect?: number;
  /** Render background with dim '!' bitmap fill matching reference aesthetic. */
  fillBackground?: boolean;
  /** Add soft radial color-matched aura glow on the '!' backdrop. */
  auraGlow?: boolean;
  /** Add directional contour edge glyphs (- | / \) on strong structural lines. */
  edgeChars?: boolean;
  /** Subtle horizontal/vertical padding in bitmap cells. */
  paddingX?: number;
  paddingY?: number;
  /** Rendering style: 'depth' (default: vibrant 24-bit color + subtle shaded bg + 3D lighting), 'color' (transparent bg glyphs), 'mono' (classic silver), 'shiny' (gold-mono). */
  style?: AsciiStyle;
  /** Optional accent RGB used for aura tint fallback. */
  accentRgb?: [number, number, number];
}

// Aesthetic bitmap ramp (sparse/dark -> lush dense bright), faithful to the reference style:
// background uses dim '!', foreground uses . : - = + * # & % $ @
const RAMP = ['.', ':', '-', '=', '+', '*', '#', '&', '%', '$', '@'];
const BG_CHAR = '!';

const RESET = '\x1b[0m';
// Muted dark slate-purple '!' base backdrop
const BASE_BG_RGB: [number, number, number] = [62, 48, 76];

const FG_SHADES_MONO: [number, number, number][] = [
  [136, 132, 150],
  [152, 148, 166],
  [168, 165, 182],
  [184, 182, 198],
  [198, 196, 210],
  [212, 210, 222],
  [224, 222, 234],
  [234, 233, 242],
  [244, 243, 250],
  [250, 249, 254],
  [255, 255, 255]
];

const FG_SHADES_SHINY: [number, number, number][] = [
  [136, 118, 74],
  [158, 138, 86],
  [178, 156, 98],
  [196, 174, 110],
  [212, 190, 122],
  [226, 204, 136],
  [236, 216, 148],
  [244, 228, 164],
  [250, 238, 182],
  [254, 246, 204],
  [255, 254, 232]
];

const CACHE_DIR = path.join(os.homedir(), '.pokecode', 'cache', 'images');

function ensureCacheDir(): void {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function getImageUrls(speciesId: number, isShiny: boolean): string[] {
  const shinySeg = isShiny ? 'shiny/' : '';
  return [
    `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${shinySeg}${speciesId}.png`,
    `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/home/${shinySeg}${speciesId}.png`,
    `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${shinySeg}${speciesId}.png`
  ];
}

function httpGetBuffer(url: string, timeoutMs = 5500, maxRedirects = 4): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https://') ? https : http;
    const req = client.get(
      url,
      {
        headers: {
          'User-Agent': 'pokecode-ascii-renderer/2.0'
        }
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location && maxRedirects > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, url).toString();
          httpGetBuffer(nextUrl, timeoutMs, maxRedirects - 1).then(resolve, reject);
          return;
        }
        if (status !== 200) {
          res.resume();
          reject(new Error(`HTTP ${status} for ${url}`));
          return;
        }
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      }
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Timeout fetching ${url}`));
    });
    req.on('error', reject);
  });
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Pure-Node PNG decoder supporting non-interlaced PNGs (color types 0, 2, 3, 4, 6; bit depths 1, 2, 4, 8, 16).
 */
export function decodePng(buf: Buffer): DecodedImage {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(sig)) {
    throw new Error('Invalid PNG signature');
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idatChunks: Buffer[] = [];

  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) break;

    const data = buf.subarray(dataStart, dataEnd);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') {
      palette = new Uint8Array(data);
    } else if (type === 'tRNS') {
      trns = new Uint8Array(data);
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0) {
    throw new Error('Invalid PNG dimensions');
  }
  if (interlace !== 0) {
    throw new Error('Interlaced PNGs are not supported');
  }

  let channels = 0;
  switch (colorType) {
    case 0: channels = 1; break;
    case 2: channels = 3; break;
    case 3: channels = 1; break;
    case 4: channels = 2; break;
    case 6: channels = 4; break;
    default: throw new Error(`Unsupported PNG color type: ${colorType}`);
  }

  const bitsPerPixel = channels * bitDepth;
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8));
  const rowBytes = Math.ceil((width * bitsPerPixel) / 8);

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const expectedLen = (rowBytes + 1) * height;
  if (raw.length < expectedLen) {
    throw new Error(`Truncated PNG data: got ${raw.length}, expected ${expectedLen}`);
  }

  const recon = new Uint8Array(rowBytes * height);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (rowBytes + 1)];
    const srcOffset = y * (rowBytes + 1) + 1;
    const dstOffset = y * rowBytes;

    for (let x = 0; x < rowBytes; x++) {
      const val = raw[srcOffset + x];
      const left = x >= bpp ? recon[dstOffset + x - bpp] : 0;
      const up = y > 0 ? recon[dstOffset - rowBytes + x] : 0;
      const upLeft = y > 0 && x >= bpp ? recon[dstOffset - rowBytes + x - bpp] : 0;

      let out = val;
      if (filter === 1) {
        out = (val + left) & 0xff;
      } else if (filter === 2) {
        out = (val + up) & 0xff;
      } else if (filter === 3) {
        out = (val + ((left + up) >> 1)) & 0xff;
      } else if (filter === 4) {
        out = (val + paethPredictor(left, up, upLeft)) & 0xff;
      }
      recon[dstOffset + x] = out;
    }
  }

  const readSample = (rowStart: number, sampleIdx: number): number => {
    if (bitDepth === 8) return recon[rowStart + sampleIdx];
    if (bitDepth === 16) return recon[rowStart + sampleIdx * 2];
    const bitPos = sampleIdx * bitDepth;
    const byteVal = recon[rowStart + (bitPos >> 3)];
    const shift = 8 - bitDepth - (bitPos & 7);
    const mask = (1 << bitDepth) - 1;
    return (byteVal >> shift) & mask;
  };

  const scaleTo8 = (v: number): number => {
    if (bitDepth === 8 || bitDepth === 16) return v;
    const maxVal = (1 << bitDepth) - 1;
    return Math.round((v * 255) / maxVal);
  };

  const rgba = new Uint8Array(width * height * 4);
  const trnsGray = colorType === 0 && trns && trns.length >= 2 ? (trns[0] << 8) | trns[1] : -1;
  const trnsR = colorType === 2 && trns && trns.length >= 6 ? (trns[0] << 8) | trns[1] : -1;
  const trnsG = colorType === 2 && trns && trns.length >= 6 ? (trns[2] << 8) | trns[3] : -1;
  const trnsB = colorType === 2 && trns && trns.length >= 6 ? (trns[4] << 8) | trns[5] : -1;

  for (let y = 0; y < height; y++) {
    const rowStart = y * rowBytes;
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4;
      if (colorType === 6) {
        const s = x * 4;
        rgba[dst] = readSample(rowStart, s);
        rgba[dst + 1] = readSample(rowStart, s + 1);
        rgba[dst + 2] = readSample(rowStart, s + 2);
        rgba[dst + 3] = readSample(rowStart, s + 3);
      } else if (colorType === 2) {
        const s = x * 3;
        const rawR = readSample(rowStart, s);
        const rawG = readSample(rowStart, s + 1);
        const rawB = readSample(rowStart, s + 2);
        rgba[dst] = scaleTo8(rawR);
        rgba[dst + 1] = scaleTo8(rawG);
        rgba[dst + 2] = scaleTo8(rawB);
        rgba[dst + 3] = (trnsR === rawR && trnsG === rawG && trnsB === rawB) ? 0 : 255;
      } else if (colorType === 3) {
        const idx = readSample(rowStart, x);
        if (palette && idx * 3 + 2 < palette.length) {
          rgba[dst] = palette[idx * 3];
          rgba[dst + 1] = palette[idx * 3 + 1];
          rgba[dst + 2] = palette[idx * 3 + 2];
          rgba[dst + 3] = trns && idx < trns.length ? trns[idx] : 255;
        } else {
          rgba[dst + 3] = 0;
        }
      } else if (colorType === 4) {
        const s = x * 2;
        const g = scaleTo8(readSample(rowStart, s));
        rgba[dst] = g;
        rgba[dst + 1] = g;
        rgba[dst + 2] = g;
        rgba[dst + 3] = scaleTo8(readSample(rowStart, s + 1));
      } else if (colorType === 0) {
        const rawG = readSample(rowStart, x);
        const g = scaleTo8(rawG);
        rgba[dst] = g;
        rgba[dst + 1] = g;
        rgba[dst + 2] = g;
        rgba[dst + 3] = trnsGray === rawG ? 0 : 255;
      }
    }
  }

  return { width, height, rgba };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return [h, s, l];
}

function hueToRgb(p: number, q: number, t: number): number {
  let tt = t;
  if (tt < 0) tt += 1;
  if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 1 / 2) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(clamp(hueToRgb(p, q, h + 1 / 3) * 255, 0, 255)),
    Math.round(clamp(hueToRgb(p, q, h) * 255, 0, 255)),
    Math.round(clamp(hueToRgb(p, q, h - 1 / 3) * 255, 0, 255))
  ];
}

function quantRgb(v: number, step = 4): number {
  return clamp(Math.round(v / step) * step, 0, 255);
}

export type ColorMode = 'truecolor' | '256' | 'none';

/**
 * Detect terminal color capability cross-platform (Linux, macOS Terminal.app, iTerm2, Windows Terminal, CI/dumb).
 */
export interface ColorModeDetectionOptions {
  platform?: NodeJS.Platform;
  release?: string;
  isTTY?: boolean;
  env?: NodeJS.ProcessEnv;
}

export function detectColorMode(opts: ColorModeDetectionOptions = {}): ColorMode {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const release = opts.release ?? os.release();
  const isTTY = opts.isTTY ?? Boolean(process.stdout.isTTY);

  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return 'none';
  if (env.TERM === 'dumb') return 'none';
  if (env.FORCE_COLOR === '3') return 'truecolor';
  if (env.FORCE_COLOR === '0') return 'none';

  const colorTerm = (env.COLORTERM || '').toLowerCase();
  if (colorTerm.includes('truecolor') || colorTerm.includes('24bit')) return 'truecolor';

  const termProgram = (env.TERM_PROGRAM || '').toLowerCase();
  if (
    termProgram === 'vscode' ||
    termProgram === 'iterm.app' ||
    termProgram === 'wezterm' ||
    termProgram === 'hyper' ||
    termProgram === 'ghostty' ||
    termProgram === 'rio' ||
    termProgram === 'warp'
  ) {
    return 'truecolor';
  }
  if (env.WT_SESSION || env.KONSOLE_VERSION) return 'truecolor';

  const term = (env.TERM || '').toLowerCase();
  if (term.includes('kitty') || term.includes('alacritty') || term.includes('ghostty') || term.includes('wezterm')) {
    return 'truecolor';
  }
  // Default macOS Terminal.app and classic xterm-256color support 256 colors reliably
  if (termProgram === 'apple_terminal' || term.includes('256color')) return '256';
  // Windows 10 Creators Update (build 14931+) & Windows 11 conhost support 24-bit VT truecolor
  if (platform === 'win32' && isTTY) {
    const parts = release.split('.').map(n => parseInt(n, 10) || 0);
    const major = parts[0] || 0;
    const build = parts[2] || 0;
    if (major > 10 || (major === 10 && build >= 14931)) {
      return 'truecolor';
    }
  }
  // Fall back to 256-color if TTY looks modern, else plain ASCII when piped without FORCE_COLOR
  if (isTTY) return '256';
  return 'truecolor';
}

function rgbToAnsi256(r: number, g: number, b: number): number {
  const cr = clamp(Math.round(r), 0, 255);
  const cg = clamp(Math.round(g), 0, 255);
  const cb = clamp(Math.round(b), 0, 255);
  // Grayscale ramp check
  if (Math.abs(cr - cg) < 8 && Math.abs(cg - cb) < 8 && Math.abs(cr - cb) < 8) {
    const avg = (cr + cg + cb) / 3;
    if (avg < 8) return 16;
    if (avg > 248) return 231;
    return Math.round(((avg - 8) / 247) * 24) + 232;
  }
  const ri = Math.round((cr / 255) * 5);
  const gi = Math.round((cg / 255) * 5);
  const bi = Math.round((cb / 255) * 5);
  return 16 + 36 * ri + 6 * gi + bi;
}

function fgAnsi(r: number, g: number, b: number, mode: ColorMode = 'truecolor'): string {
  if (mode === 'none') return '';
  if (mode === '256') return `\x1b[38;5;${rgbToAnsi256(r, g, b)}m`;
  return `\x1b[38;2;${quantRgb(r)};${quantRgb(g)};${quantRgb(b)}m`;
}

function bgAnsi(r: number, g: number, b: number, mode: ColorMode = 'truecolor'): string {
  if (mode === 'none') return '';
  if (mode === '256') return `\x1b[48;5;${rgbToAnsi256(r, g, b)}m`;
  return `\x1b[48;2;${quantRgb(r)};${quantRgb(g)};${quantRgb(b)}m`;
}

/**
 * Find tight non-transparent bounding box of an RGBA image.
 */
function getAlphaBounds(img: DecodedImage, threshold = 24): { x0: number; y0: number; x1: number; y1: number } {
  let minX = img.width;
  let minY = img.height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const a = img.rgba[(y * img.width + x) * 4 + 3];
      if (a >= threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { x0: 0, y0: 0, x1: img.width, y1: img.height };
  }

  return { x0: minX, y0: minY, x1: maxX + 1, y1: maxY + 1 };
}

/**
 * Convert raw Pokémon pixel RGB to vibrant, 3D-shaded terminal foreground & subtle depth background colors.
 */
function shadeColor(
  r: number,
  g: number,
  b: number,
  tone: number,
  relief: number,
  isEdge: boolean,
  alphaCov = 1.0
): { fg: [number, number, number]; bg: [number, number, number] } {
  const [h, s, l] = rgbToHsl(r, g, b);

  // Boost saturation tastefully so Pokémon pop vividly without neon clipping
  const satBoost = s > 0.08 ? clamp(s * 1.30 + 0.06, 0, 0.97) : s;

  // Lift very dark colors slightly so dark bodies (Gengar, Umbreon, Shiny Rayquaza) keep rich depth
  // while preserving crisp dark eyes/pupils
  let lit = l;
  if (l < 0.20) {
    lit = 0.16 + l * 0.95;
  } else {
    lit = clamp(0.22 + Math.pow(l, 0.90) * 0.70, 0, 0.96);
  }

  // Apply 3D form relief (top-left lit surfaces lift, bottom-right recessed areas deepen)
  lit = clamp(lit + relief * 0.14 + (tone - 0.5) * 0.07, 0.12, 0.97);

  // Crisp luminous rim on outer silhouette edges for separation off backdrop
  if (isEdge && lit > 0.24) {
    lit = clamp(lit + 0.08, 0, 0.97);
  }

  // Artist color-temperature shift: shadows slightly cooler, highlights slightly warmer
  let shiftedH = h;
  if (satBoost > 0.12) {
    if (relief < -0.12 || tone < 0.30) {
      const diff = ((0.68 - h + 1.5) % 1) - 0.5;
      shiftedH = (h + diff * 0.08 + 1) % 1;
    } else if (relief > 0.15 || tone > 0.76) {
      const diff = ((0.12 - h + 1.5) % 1) - 0.5;
      shiftedH = (h + diff * 0.07 + 1) % 1;
    }
  }

  const fg = hslToRgb(shiftedH, satBoost, lit);

  // Very subtle tinted cell background fills glyph micro-gaps for huge 3D richness,
  // smoothly attenuated by alpha coverage on outer edges for anti-aliased silhouettes.
  const edgeFade = clamp((alphaCov - 0.42) / 0.36, 0.30, 1.0);
  const bgLit = clamp((lit * 0.25 + 0.025) * edgeFade, 0.03, 0.24);
  const bgSat = clamp(satBoost * 0.88, 0, 0.84);
  const bg = hslToRgb(shiftedH, bgSat, bgLit);

  return { fg, bg };
}

/**
 * Compute a harmonious vibrant dominant color from opaque Pokémon pixels for the aura halo.
 */
function extractDominantAura(
  rGrid: Float32Array,
  gGrid: Float32Array,
  bGrid: Float32Array,
  alphaGrid: Float32Array,
  fallback?: [number, number, number]
): [number, number, number] {
  // 12 hue buckets weighted by saturation^1.6 so neutral outlines/bellies don't drown out iconic color
  const bins = new Float32Array(12);
  const sumR = new Float32Array(12);
  const sumG = new Float32Array(12);
  const sumB = new Float32Array(12);
  let totalSatWeight = 0;

  for (let i = 0; i < alphaGrid.length; i++) {
    if (alphaGrid[i] < 0.44) continue;
    const r = rGrid[i];
    const g = gGrid[i];
    const b = bGrid[i];
    const [h, s, l] = rgbToHsl(r, g, b);
    if (s < 0.18 || l < 0.14 || l > 0.90) continue;
    const w = Math.pow(s, 1.6) * (0.4 + 0.6 * (1 - Math.abs(l - 0.5) * 1.6));
    const bin = Math.floor(h * 12) % 12;
    bins[bin] += w;
    sumR[bin] += r * w;
    sumG[bin] += g * w;
    sumB[bin] += b * w;
    totalSatWeight += w;
  }

  if (totalSatWeight < 1e-3) {
    return fallback || [148, 128, 210];
  }

  let best = 0;
  for (let i = 1; i < 12; i++) {
    if (bins[i] > bins[best]) best = i;
  }
  const w = bins[best];
  const [, s] = rgbToHsl(sumR[best] / w, sumG[best] / w, sumB[best] / w);
  const [h] = rgbToHsl(sumR[best] / w, sumG[best] / w, sumB[best] / w);
  return hslToRgb(h, clamp(Math.max(s, 0.55), 0, 0.90), 0.55);
}

/**
 * Compute Manhattan/Euclidean-approximated distance field outside the silhouette (in cells) for soft aura glow.
 */
function computeOutsideDistance(
  opaque: Uint8Array,
  totalW: number,
  totalH: number
): Float32Array {
  const INF = 1e6;
  const dist = new Float32Array(totalW * totalH);
  for (let i = 0; i < dist.length; i++) {
    dist[i] = opaque[i] ? 0 : INF;
  }

  // Two-pass chamfer distance transform (fast O(W*H), smooth octagonal-circular falloff)
  const ortho = 1.0;
  const diag = 1.414;
  for (let y = 0; y < totalH; y++) {
    for (let x = 0; x < totalW; x++) {
      const i = y * totalW + x;
      let d = dist[i];
      if (x > 0) d = Math.min(d, dist[i - 1] + ortho);
      if (y > 0) d = Math.min(d, dist[i - totalW] + ortho);
      if (x > 0 && y > 0) d = Math.min(d, dist[i - totalW - 1] + diag);
      if (x < totalW - 1 && y > 0) d = Math.min(d, dist[i - totalW + 1] + diag);
      dist[i] = d;
    }
  }
  for (let y = totalH - 1; y >= 0; y--) {
    for (let x = totalW - 1; x >= 0; x--) {
      const i = y * totalW + x;
      let d = dist[i];
      if (x < totalW - 1) d = Math.min(d, dist[i + 1] + ortho);
      if (y < totalH - 1) d = Math.min(d, dist[i + totalW] + ortho);
      if (x < totalW - 1 && y < totalH - 1) d = Math.min(d, dist[i + totalW + 1] + diag);
      if (x > 0 && y < totalH - 1) d = Math.min(d, dist[i + totalW - 1] + diag);
      dist[i] = d;
    }
  }
  return dist;
}

/**
 * Compute interior distance field (distance from silhouette edge) for ambient occlusion & 3D rounding.
 */
function computeInsideDistance(
  opaque: Uint8Array,
  cols: number,
  rows: number
): Float32Array {
  const INF = 1e6;
  const dist = new Float32Array(cols * rows);
  for (let i = 0; i < dist.length; i++) {
    dist[i] = opaque[i] ? INF : 0;
  }
  const ortho = 1.0;
  const diag = 1.414;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      if (!opaque[i]) continue;
      let d = dist[i];
      if (x === 0 || y === 0 || x === cols - 1 || y === rows - 1) d = Math.min(d, 1.0);
      if (x > 0) d = Math.min(d, dist[i - 1] + ortho);
      if (y > 0) d = Math.min(d, dist[i - cols] + ortho);
      if (x > 0 && y > 0) d = Math.min(d, dist[i - cols - 1] + diag);
      if (x < cols - 1 && y > 0) d = Math.min(d, dist[i - cols + 1] + diag);
      dist[i] = d;
    }
  }
  for (let y = rows - 1; y >= 0; y--) {
    for (let x = cols - 1; x >= 0; x--) {
      const i = y * cols + x;
      if (!opaque[i]) continue;
      let d = dist[i];
      if (x < cols - 1) d = Math.min(d, dist[i + 1] + ortho);
      if (y < rows - 1) d = Math.min(d, dist[i + cols] + ortho);
      if (x < cols - 1 && y < rows - 1) d = Math.min(d, dist[i + cols + 1] + diag);
      if (x > 0 && y < rows - 1) d = Math.min(d, dist[i + cols - 1] + diag);
      dist[i] = d;
    }
  }
  return dist;
}

/**
 * Pick a crisp directional contour glyph when Sobel edge magnitude is strong enough.
 */
function pickEdgeChar(gx: number, gy: number): string {
  // Angle of gradient vector; edge tangent is perpendicular to gradient
  const edgeAngle = Math.atan2(gy, gx) + Math.PI / 2;
  let deg = (edgeAngle * 180) / Math.PI;
  while (deg < 0) deg += 180;
  while (deg >= 180) deg -= 180;

  if (deg < 22.5 || deg >= 157.5) return '-';
  if (deg < 67.5) return '\\';
  if (deg < 112.5) return '|';
  return '/';
}

/**
 * Convert a decoded RGBA Pokémon image into vibrant, 3D-shaded, @AESTHETICBITMAP-style ANSI ASCII art lines.
 */
export function imageToAscii(img: DecodedImage, options: AsciiRenderOptions = {}): string[] {
  const fillBg = options.fillBackground !== false;
  const paddingX = options.paddingX ?? (fillBg ? 3 : 0);
  const paddingY = options.paddingY ?? (fillBg ? 1 : 0);
  const charAspect = options.charAspect ?? 0.48;
  const useEdgeChars = options.edgeChars !== false;
  const useAuraGlow = options.auraGlow !== false && fillBg;

  const resolvedStyle: AsciiStyle =
    options.style ?? (options.isShiny ? 'depth' : 'depth');
  const isMono = resolvedStyle === 'mono';
  const isShinyMono = resolvedStyle === 'shiny';
  const useColor = !isMono && !isShinyMono;
  const useDepthBg = resolvedStyle === 'depth';

  const bounds = getAlphaBounds(img, 24);
  const cropW = bounds.x1 - bounds.x0;
  const cropH = bounds.y1 - bounds.y0;

  const targetInnerW = Math.max(20, options.width ?? 62);
  const maxInnerH = Math.max(10, options.maxHeight ?? 30);

  let cols = targetInnerW;
  let rows = Math.max(8, Math.round(cols * (cropH / cropW) * charAspect));
  if (rows > maxInnerH) {
    rows = maxInnerH;
    cols = Math.max(16, Math.round(rows / ((cropH / cropW) * charAspect)));
  }

  const ALPHA_CUTOFF = 0.42;

  // Area-averaged downsampling preserving RGB color, alpha coverage, and luminance
  const rGrid = new Float32Array(cols * rows);
  const gGrid = new Float32Array(cols * rows);
  const bGrid = new Float32Array(cols * rows);
  const lumGrid = new Float32Array(cols * rows);
  const alphaGrid = new Float32Array(cols * rows);
  const innerOpaque = new Uint8Array(cols * rows);
  const opaqueLums: number[] = [];

  for (let gy = 0; gy < rows; gy++) {
    const sy0 = bounds.y0 + (gy * cropH) / rows;
    const sy1 = bounds.y0 + ((gy + 1) * cropH) / rows;
    const iy0 = Math.floor(sy0);
    const iy1 = Math.min(img.height, Math.ceil(sy1));

    for (let gx = 0; gx < cols; gx++) {
      const sx0 = bounds.x0 + (gx * cropW) / cols;
      const sx1 = bounds.x0 + ((gx + 1) * cropW) / cols;
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(img.width, Math.ceil(sx1));

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumLum = 0;
      let sumAlpha = 0;
      let totalWeight = 0;

      for (let py = iy0; py < iy1; py++) {
        const wy = Math.min(sy1, py + 1) - Math.max(sy0, py);
        if (wy <= 0) continue;
        for (let px = ix0; px < ix1; px++) {
          const wx = Math.min(sx1, px + 1) - Math.max(sx0, px);
          if (wx <= 0) continue;
          const w = wx * wy;
          const idx = (py * img.width + px) * 4;
          const r = img.rgba[idx];
          const g = img.rgba[idx + 1];
          const b = img.rgba[idx + 2];
          const a = img.rgba[idx + 3] / 255;

          const percLum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
          const maxCh = Math.max(r, g, b) / 255;
          const lum = percLum * 0.72 + maxCh * 0.28;

          sumR += r * a * w;
          sumG += g * a * w;
          sumB += b * a * w;
          sumLum += lum * a * w;
          sumAlpha += a * w;
          totalWeight += w;
        }
      }

      const cellIdx = gy * cols + gx;
      const avgAlpha = totalWeight > 0 ? sumAlpha / totalWeight : 0;
      const avgR = sumAlpha > 0 ? sumR / sumAlpha : 0;
      const avgG = sumAlpha > 0 ? sumG / sumAlpha : 0;
      const avgB = sumAlpha > 0 ? sumB / sumAlpha : 0;
      const avgLum = sumAlpha > 0 ? sumLum / sumAlpha : 0;

      rGrid[cellIdx] = avgR;
      gGrid[cellIdx] = avgG;
      bGrid[cellIdx] = avgB;
      alphaGrid[cellIdx] = avgAlpha;
      lumGrid[cellIdx] = avgLum;

      if (avgAlpha >= ALPHA_CUTOFF) {
        innerOpaque[cellIdx] = 1;
        opaqueLums.push(avgLum);
      }
    }
  }

  // Adaptive percentile contrast stretching
  opaqueLums.sort((a, b) => a - b);
  const lowP = opaqueLums.length > 10 ? opaqueLums[Math.floor(opaqueLums.length * 0.03)] : 0.05;
  const highP = opaqueLums.length > 10 ? opaqueLums[Math.floor(opaqueLums.length * 0.97)] : 0.95;
  const span = Math.max(0.20, highP - lowP);

  // Inside distance field for subtle ambient occlusion & 3D volume feel
  const insideDist = computeInsideDistance(innerOpaque, cols, rows);
  let maxInDist = 1;
  for (let i = 0; i < insideDist.length; i++) {
    if (insideDist[i] > maxInDist) maxInDist = insideDist[i];
  }

  // Sobel gradients & 3D relief shading
  const toned = new Float32Array(cols * rows);
  const reliefGrid = new Float32Array(cols * rows);
  const edgeMagGrid = new Float32Array(cols * rows);
  const edgeGxGrid = new Float32Array(cols * rows);
  const edgeGyGrid = new Float32Array(cols * rows);
  const isRimGrid = new Uint8Array(cols * rows);

  // Sample normalized luminance helper for Sobel (background = 0.0 so silhouette edges stay crisp)
  const sampleLum = (x: number, y: number): number => {
    if (x < 0 || y < 0 || x >= cols || y >= rows) return 0;
    const i = y * cols + x;
    return innerOpaque[i] ? lumGrid[i] : 0;
  };

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const idx = y * cols + x;
      if (!innerOpaque[idx]) continue;

      const c = lumGrid[idx];
      let neighborSum = 0;
      let neighborCnt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const nIdx = ny * cols + nx;
          if (innerOpaque[nIdx]) {
            neighborSum += lumGrid[nIdx];
            neighborCnt++;
          }
        }
      }

      // Interior Sobel gradient (avoid firing on background transition so outer rims stay dense & smooth)
      const interior =
        x > 0 &&
        y > 0 &&
        x < cols - 1 &&
        y < rows - 1 &&
        innerOpaque[idx - 1] &&
        innerOpaque[idx + 1] &&
        innerOpaque[idx - cols] &&
        innerOpaque[idx + cols];

      let gx = 0;
      let gy = 0;
      if (interior) {
        gx =
          -sampleLum(x - 1, y - 1) + sampleLum(x + 1, y - 1) +
          -2 * sampleLum(x - 1, y) + 2 * sampleLum(x + 1, y) +
          -sampleLum(x - 1, y + 1) + sampleLum(x + 1, y + 1);
        gy =
          -sampleLum(x - 1, y - 1) - 2 * sampleLum(x, y - 1) - sampleLum(x + 1, y - 1) +
          sampleLum(x - 1, y + 1) + 2 * sampleLum(x, y + 1) + sampleLum(x + 1, y + 1);
      }
      const mag = Math.sqrt(gx * gx + gy * gy);
      edgeMagGrid[idx] = mag;
      edgeGxGrid[idx] = gx;
      edgeGyGrid[idx] = gy;

      const isEdge =
        x === 0 ||
        y === 0 ||
        x === cols - 1 ||
        y === rows - 1 ||
        !innerOpaque[idx - 1] ||
        !innerOpaque[idx + 1] ||
        !innerOpaque[idx - cols] ||
        !innerOpaque[idx + cols];
      isRimGrid[idx] = isEdge ? 1 : 0;

      // Simulated top-left directional key light + subtle spherical volume bias
      const nxPos = cols > 1 ? (x / (cols - 1)) * 2 - 1 : 0;
      const nyPos = rows > 1 ? (y / (rows - 1)) * 2 - 1 : 0;
      const volumeDepth = Math.min(1, insideDist[idx] / Math.max(2.5, maxInDist * 0.65));
      const keyLight = (-nxPos * 0.35 - nyPos * 0.45) * 0.55;
      const bumpLight = clamp((-gx - gy) * 0.45, -0.5, 0.5);
      const relief = clamp(keyLight * 0.48 + bumpLight * 0.42 + (volumeDepth - 0.35) * 0.38, -1, 1);
      reliefGrid[idx] = relief;

      const avgN = neighborCnt > 0 ? neighborSum / neighborCnt : c;
      const sharpened = c + 0.62 * (c - avgN);

      let t = (sharpened - lowP) / span;
      // Blend in stronger 3D relief so flat yellow/cream torsos flow across # & % $ @ instead of solid '@'
      t = clamp(t * 0.90 + relief * 0.16, 0, 1);
      t = Math.pow(t, 0.92);

      if (isEdge && t > 0.18) {
        t = clamp(t * 0.92 + 0.06, 0, 1);
      }
      toned[idx] = t;
    }
  }

  // Build padded grid dimensions & outside distance field for soft aura glow
  const totalW = cols + paddingX * 2;
  const totalH = rows + paddingY * 2;
  const paddedOpaque = new Uint8Array(totalW * totalH);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (innerOpaque[y * cols + x]) {
        paddedOpaque[(y + paddingY) * totalW + (x + paddingX)] = 1;
      }
    }
  }
  const outsideDist = useAuraGlow ? computeOutsideDistance(paddedOpaque, totalW, totalH) : null;
  const auraRgb: [number, number, number] = options.accentRgb
    ? options.accentRgb
    : options.isShiny
    ? [248, 206, 78]
    : extractDominantAura(rGrid, gGrid, bGrid, alphaGrid);

  // Subtle floor shadow under the Pokémon's bottom row
  let bottomOpaqueY = -1;
  let bottomMinX = totalW;
  let bottomMaxX = -1;
  for (let y = rows - 1; y >= 0 && bottomOpaqueY === -1; y--) {
    for (let x = 0; x < cols; x++) {
      if (innerOpaque[y * cols + x]) {
        bottomOpaqueY = y + paddingY;
        break;
      }
    }
  }
  if (bottomOpaqueY >= 0) {
    for (let y = Math.max(0, bottomOpaqueY - 2); y <= bottomOpaqueY; y++) {
      for (let x = 0; x < totalW; x++) {
        if (paddedOpaque[y * totalW + x]) {
          if (x < bottomMinX) bottomMinX = x;
          if (x > bottomMaxX) bottomMaxX = x;
        }
      }
    }
  }

  // Render lines with ANSI run-length batching (minimal escape codes!) and terminal color auto-detection
  const colorMode = detectColorMode();
  const lines: string[] = [];
  const shinySparkle = options.isShiny === true;

  for (let py = 0; py < totalH; py++) {
    let line = '';
    let activeCode = '';

    const pushCell = (code: string, ch: string) => {
      if (code !== activeCode) {
        line += code;
        activeCode = code;
      }
      line += ch;
    };

    for (let px = 0; px < totalW; px++) {
      const gx = px - paddingX;
      const gy = py - paddingY;
      const inBounds = gx >= 0 && gy >= 0 && gx < cols && gy < rows;
      const cellIdx = inBounds ? gy * cols + gx : -1;
      const isOpaque = inBounds && innerOpaque[cellIdx] === 1;

      if (!isOpaque) {
        if (!fillBg) {
          pushCell(colorMode === 'none' ? '' : RESET, ' ');
          continue;
        }

        // Ground shadow right below feet (subtle depth anchor)
        const shadowRow = bottomOpaqueY + 1;
        const onShadow =
          useColor &&
          bottomOpaqueY >= 0 &&
          py === shadowRow &&
          px >= bottomMinX + 1 &&
          px <= bottomMaxX - 1;

        let ch = BG_CHAR;
        let bgR = BASE_BG_RGB[0];
        let bgG = BASE_BG_RGB[1];
        let bgB = BASE_BG_RGB[2];

        if (useAuraGlow && outsideDist) {
          const d = outsideDist[py * totalW + px];
          // Smooth radial halo fading over ~10 cells from the silhouette
          if (d < 10.5) {
            const strength = Math.pow(1 - d / 10.5, 1.85);
            const blend = useColor ? 0.56 * strength : 0.18 * strength;
            bgR = Math.round(bgR * (1 - blend) + auraRgb[0] * blend);
            bgG = Math.round(bgG * (1 - blend) + auraRgb[1] * blend);
            bgB = Math.round(bgB * (1 - blend) + auraRgb[2] * blend);

            // Tiny deterministic sparkle dots in the aura for shiny Pokémon
            if (shinySparkle && d >= 1.2 && d <= 4.5) {
              const hash = ((px * 73856093) ^ (py * 19349663)) >>> 0;
              if (hash % 23 === 0) {
                ch = '*';
                bgR = 250;
                bgG = 224;
                bgB = 112;
              } else if (hash % 37 === 0) {
                ch = '+';
                bgR = 236;
                bgG = 198;
                bgB = 92;
              }
            }
          }
        }

        if (onShadow && ch === BG_CHAR) {
          // Soft horizontal shadow directly beneath Pokémon feet
          const edgeDist = Math.min(px - bottomMinX, bottomMaxX - px);
          ch = edgeDist > 2 ? '=' : '-';
          bgR = Math.round(bgR * 0.65);
          bgG = Math.round(bgG * 0.62);
          bgB = Math.round(bgB * 0.72);
        }

        const code =
          colorMode === 'none'
            ? ''
            : useDepthBg
            ? `\x1b[49m${fgAnsi(bgR, bgG, bgB, colorMode)}`
            : fgAnsi(bgR, bgG, bgB, colorMode);
        pushCell(code, ch);
      } else {
        const t = toned[cellIdx];
        const mag = edgeMagGrid[cellIdx];
        const isEdge = isRimGrid[cellIdx] === 1;

        let ch = RAMP[Math.min(RAMP.length - 1, Math.max(0, Math.round(t * (RAMP.length - 1))))];
        // Use crisp directional contour characters on strong internal creases/features (eyes, mouths, jawlines)
        if (useEdgeChars && mag > 1.38 && !isEdge) {
          ch = pickEdgeChar(edgeGxGrid[cellIdx], edgeGyGrid[cellIdx]);
        }

        if (colorMode === 'none') {
          pushCell('', ch);
        } else if (!useColor) {
          const palette = isShinyMono ? FG_SHADES_SHINY : FG_SHADES_MONO;
          const shadeIdx = Math.min(palette.length - 1, Math.max(0, Math.round(t * (palette.length - 1))));
          const [sr, sg, sb] = palette[shadeIdx];
          pushCell(fgAnsi(sr, sg, sb, colorMode), ch);
        } else {
          const shaded = shadeColor(
            rGrid[cellIdx],
            gGrid[cellIdx],
            bGrid[cellIdx],
            t,
            reliefGrid[cellIdx],
            isEdge,
            alphaGrid[cellIdx]
          );
          if (useDepthBg) {
            const code = `${fgAnsi(shaded.fg[0], shaded.fg[1], shaded.fg[2], colorMode)}${bgAnsi(shaded.bg[0], shaded.bg[1], shaded.bg[2], colorMode)}`;
            pushCell(code, ch);
          } else {
            pushCell(fgAnsi(shaded.fg[0], shaded.fg[1], shaded.fg[2], colorMode), ch);
          }
        }
      }
    }

    line += colorMode === 'none' ? '' : RESET;
    lines.push(line);
  }

  return lines;
}

function isNetworkDownError(err: unknown): boolean {
  const code = (err as any)?.code;
  return (
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === 'ENETUNREACH' ||
    code === 'EHOSTUNREACH' ||
    code === 'ECONNREFUSED'
  );
}

/**
 * Download (or load from ~/.pokecode/cache/images) a Pokémon PNG image.
 */
export async function fetchPokemonImage(speciesId: number, isShiny = false): Promise<DecodedImage> {
  ensureCacheDir();
  const cacheName = `${isShiny ? 'shiny_' : ''}${speciesId}.png`;
  const cachePath = path.join(CACHE_DIR, cacheName);

  if (fs.existsSync(cachePath)) {
    try {
      const cached = fs.readFileSync(cachePath);
      if (cached.length > 100) {
        return decodePng(cached);
      }
    } catch (_) {
      // Corrupt cache entry: re-download below
    }
  }

  if (process.env.POKECODE_OFFLINE === '1' || process.env.POKECODE_OFFLINE === 'true') {
    throw new Error('Offline mode enabled (POKECODE_OFFLINE)');
  }

  const urls = getImageUrls(speciesId, isShiny);
  let lastErr: unknown = null;

  for (const url of urls) {
    try {
      const buf = await httpGetBuffer(url, 3200);
      const img = decodePng(buf);
      try {
        fs.writeFileSync(cachePath, buf);
      } catch (_) {}
      return img;
    } catch (err) {
      lastErr = err;
      // Fail fast when DNS/network is unavailable instead of waiting on every mirror URL
      if (isNetworkDownError(err)) break;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(`Failed to download Pokémon #${speciesId}`);
}

/**
 * Fetch a Pokémon image in real time and convert it into aesthetic ASCII art.
 */
export async function getPokemonAsciiAsync(
  speciesId: number,
  options: AsciiRenderOptions = {}
): Promise<string[]> {
  const img = await fetchPokemonImage(speciesId, options.isShiny === true);
  return imageToAscii(img, options);
}

/**
 * Resolve a Pokémon ID or name (checks local DB first, then live PokeAPI for all 1,025+ Pokémon).
 */
export async function resolvePokemonSpecies(
  query: string | number
): Promise<{ id: number; name: string }> {
  const raw = String(query).trim();
  if (/^\d+$/.test(raw)) {
    const id = parseInt(raw, 10);
    const local = POKEMON_DATABASE.find((p) => p.id === id);
    if (local) return { id: local.id, name: local.name };
    try {
      const buf = await httpGetBuffer(`https://pokeapi.co/api/v2/pokemon/${id}`, 5000);
      const json = JSON.parse(buf.toString('utf-8'));
      const capName = json.name
        ? json.name.charAt(0).toUpperCase() + json.name.slice(1)
        : `#${id}`;
      return { id, name: capName };
    } catch (_) {
      return { id, name: `Pokemon #${id}` };
    }
  }

  const lower = raw.toLowerCase();
  const local = POKEMON_DATABASE.find((p) => p.name.toLowerCase() === lower);
  if (local) return { id: local.id, name: local.name };

  const buf = await httpGetBuffer(
    `https://pokeapi.co/api/v2/pokemon/${encodeURIComponent(lower)}`,
    5000
  );
  const json = JSON.parse(buf.toString('utf-8'));
  const capName = json.name
    ? json.name.charAt(0).toUpperCase() + json.name.slice(1)
    : raw;
  return { id: json.id, name: capName };
}

export interface PokemonSearchInfo {
  id: number;
  name: string;
  types: string[];
  heightM: number | null;
  weightKg: number | null;
  abilities: string[];
  stats: {
    hp: number;
    attack: number;
    defense: number;
    spAttack: number | null;
    spDefense: number | null;
    speed: number;
  };
  rarity: string;
  description: string;
  source: 'pokeapi' | 'local';
}

function capitalizeWords(s: string): string {
  return s
    .split(/[-\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/**
 * Look up full Pokedex details for any Pokemon (1-1025+) via PokeAPI, with local catalog fallback when offline.
 */
export async function fetchPokemonInfo(query: string | number): Promise<PokemonSearchInfo> {
  const raw = String(query).trim();
  const lower = raw.toLowerCase();
  const isNumeric = /^\d+$/.test(raw);
  const local = isNumeric
    ? POKEMON_DATABASE.find((p) => p.id === parseInt(raw, 10))
    : POKEMON_DATABASE.find((p) => p.name.toLowerCase() === lower);

  const offline = process.env.POKECODE_OFFLINE === '1' || process.env.POKECODE_OFFLINE === 'true';
  if (offline) {
    if (!local) {
      throw new Error(`Offline mode enabled and "${raw}" is not in the local catalog.`);
    }
    return {
      id: local.id,
      name: local.name,
      types: local.types,
      heightM: null,
      weightKg: null,
      abilities: [],
      stats: {
        hp: local.baseStats.hp,
        attack: local.baseStats.attack,
        defense: local.baseStats.defense,
        spAttack: null,
        spDefense: null,
        speed: local.baseStats.speed
      },
      rarity: local.rarity,
      description: local.description,
      source: 'local'
    };
  }

  try {
    const endpoint = `https://pokeapi.co/api/v2/pokemon/${encodeURIComponent(lower)}`;
    const buf = await httpGetBuffer(endpoint, 4500);
    const data = JSON.parse(buf.toString('utf-8'));

    const statMap: Record<string, number> = {};
    for (const s of data.stats || []) {
      if (s?.stat?.name) statMap[s.stat.name] = s.base_stat;
    }

    let description = local?.description || '';
    let rarity = local?.rarity || 'STANDARD';
    try {
      const spBuf = await httpGetBuffer(`https://pokeapi.co/api/v2/pokemon-species/${data.id}`, 4000);
      const sp = JSON.parse(spBuf.toString('utf-8'));
      const flavor = (sp.flavor_text_entries || []).find(
        (e: any) => e?.language?.name === 'en' && e?.flavor_text
      );
      if (flavor) {
        description = String(flavor.flavor_text).replace(/[\f\n\r]+/g, ' ').replace(/\s+/g, ' ').trim();
      }
      if (!local) {
        if (sp.is_mythical) rarity = 'MYTHICAL';
        else if (sp.is_legendary) rarity = 'LEGENDARY';
        else if (typeof sp.capture_rate === 'number') {
          if (sp.capture_rate <= 45) rarity = 'RARE';
          else if (sp.capture_rate <= 120) rarity = 'UNCOMMON';
          else rarity = 'COMMON';
        }
      }
    } catch (_) {
      // Optional species metadata failed; keep core Pokemon stats
    }

    return {
      id: data.id,
      name: local?.name || capitalizeWords(data.name || raw),
      types: (data.types || []).map((t: any) => capitalizeWords(t?.type?.name || '')).filter(Boolean),
      heightM: typeof data.height === 'number' ? data.height / 10 : null,
      weightKg: typeof data.weight === 'number' ? data.weight / 10 : null,
      abilities: (data.abilities || [])
        .map((a: any) => {
          const n = capitalizeWords(a?.ability?.name || '');
          return a?.is_hidden ? `${n} (Hidden)` : n;
        })
        .filter(Boolean),
      stats: {
        hp: statMap['hp'] ?? local?.baseStats.hp ?? 0,
        attack: statMap['attack'] ?? local?.baseStats.attack ?? 0,
        defense: statMap['defense'] ?? local?.baseStats.defense ?? 0,
        spAttack: statMap['special-attack'] ?? null,
        spDefense: statMap['special-defense'] ?? null,
        speed: statMap['speed'] ?? local?.baseStats.speed ?? 0
      },
      rarity,
      description,
      source: 'pokeapi'
    };
  } catch (err) {
    if (local) {
      return {
        id: local.id,
        name: local.name,
        types: local.types,
        heightM: null,
        weightKg: null,
        abilities: [],
        stats: {
          hp: local.baseStats.hp,
          attack: local.baseStats.attack,
          defense: local.baseStats.defense,
          spAttack: null,
          spDefense: null,
          speed: local.baseStats.speed
        },
        rarity: local.rarity,
        description: local.description,
        source: 'local'
      };
    }
    throw err;
  }
}

/**
 * Compute visible terminal character width ignoring ANSI escape sequences.
 */
export function visibleLength(s: string): number {
  return s.replace(/\x1b\[[0-9;]*m/g, '').length;
}
