/**
 * 生成 Windows 安装包图标（build/icon.ico + build/icon.png）。
 *
 * 为什么自己画：
 * - 仓库里没有设计源文件，图标必须可复现、可审计，而不是找一张来路不明的图片；
 * - 图形只用品牌色 #3E6BE0 的圆角方块 + 白色 “A” 字标，与界面左上角 logo 一致；
 * - ICO 内嵌多尺寸 PNG（16–256），Windows 资源管理器/任务栏/安装器都能取到合适尺寸。
 *
 * 实现：纯 Node（zlib + 手写 PNG/ICO 容器），不引入 sharp/canvas 等原生依赖。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import zlib from 'node:zlib';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'build');

/** 32 位 RGBA 像素缓冲。 */
function createCanvas(size) {
  return { size, data: new Uint8Array(size * size * 4) };
}

const setPx = (cv, x, y, r, g, b, a) => {
  if (x < 0 || y < 0 || x >= cv.size || y >= cv.size) return;
  const i = (y * cv.size + x) * 4;
  cv.data[i] = r;
  cv.data[i + 1] = g;
  cv.data[i + 2] = b;
  cv.data[i + 3] = a;
};

/** 点到线段的距离，用于绘制有厚度的“A”笔画。 */
function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** 圆角矩形的 signed distance，用于抗锯齿与圆角。 */
function roundRectDistance(px, py, x, y, w, h, r) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const qx = Math.abs(px - cx) - (w / 2 - r);
  const qy = Math.abs(py - cy) - (h / 2 - r);
  const ax = Math.max(qx, 0);
  const ay = Math.max(qy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r;
}

/**
 * 绘制图标：品牌蓝圆角方块 + 白色“A”。
 * 用 4x 超采样做抗锯齿，保证 16px 下仍可辨认。
 */
function drawIcon(size) {
  const cv = createCanvas(size);
  const S = size;
  const pad = S * 0.06;
  const radius = S * 0.22;
  const stroke = Math.max(1.1, S * 0.085);

  // 笔画坐标（相对 0..1）：顶点、左底、右底、横杠。
  const apex = { x: 0.5, y: 0.235 };
  const left = { x: 0.255, y: 0.775 };
  const right = { x: 0.745, y: 0.775 };
  const bar = { x1: 0.368, y1: 0.575, x2: 0.632, y2: 0.575 };

  const SS = 4;
  for (let py = 0; py < S; py += 1) {
    for (let px = 0; px < S; px += 1) {
      let bg = 0;
      let fg = 0;
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const x = px + (sx + 0.5) / SS;
          const y = py + (sy + 0.5) / SS;
          const d = roundRectDistance(x, y, pad, pad, S - pad * 2, S - pad * 2, radius);
          if (d <= 0) bg += 1;
          const nx = x / S;
          const ny = y / S;
          const onA =
            distToSegment(nx, ny, apex.x, apex.y, left.x, left.y) <= stroke / S / 2 ||
            distToSegment(nx, ny, apex.x, apex.y, right.x, right.y) <= stroke / S / 2 ||
            distToSegment(nx, ny, bar.x1, bar.y1, bar.x2, bar.y2) <= stroke / S / 2;
          if (onA) fg += 1;
        }
      }
      const total = SS * SS;
      const bgA = bg / total;
      const fgA = Math.min(fg / total, bgA);
      // 品牌蓝 #3E6BE0，顶部略亮形成微渐变。
      const t = py / S;
      const r = Math.round(62 + (109 - 62) * (1 - t) * 0.35);
      const g = Math.round(107 + (141 - 107) * (1 - t) * 0.35);
      const b = Math.round(224 + (245 - 224) * (1 - t) * 0.35);
      const a = Math.round(bgA * 255);
      // 白色 A 覆盖在蓝底上；边缘按覆盖率混合。
      const mix = bgA > 0 ? fgA / bgA : 0;
      setPx(
        cv,
        px,
        py,
        Math.round(r + (255 - r) * mix),
        Math.round(g + (255 - g) * mix),
        Math.round(b + (255 - b) * mix),
        a,
      );
    }
  }
  return cv;
}

function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i += 1) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

/** RGB/RGBA → PNG（只用 filter 0，图标体积很小）。 */
function encodePng(cv) {
  const { size, data } = cv;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0;
    Buffer.from(data.buffer, data.byteOffset + y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** ICO 容器：每个尺寸内嵌一张 PNG（Vista+ 支持）。 */
function encodeIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICON
  header.writeUInt16LE(images.length, 4);
  const entries = Buffer.alloc(16 * images.length);
  let offset = 6 + 16 * images.length;
  images.forEach((img, i) => {
    const at = i * 16;
    entries[at] = img.size >= 256 ? 0 : img.size;
    entries[at + 1] = img.size >= 256 ? 0 : img.size;
    entries[at + 2] = 0;
    entries[at + 3] = 0;
    entries.writeUInt16LE(1, at + 4);
    entries.writeUInt16LE(32, at + 6);
    entries.writeUInt32LE(img.png.length, at + 8);
    entries.writeUInt32LE(offset, at + 12);
    offset += img.png.length;
  });
  return Buffer.concat([header, entries, ...images.map((i) => i.png)]);
}

const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = sizes.map((size) => ({ size, png: encodePng(drawIcon(size)) }));
await mkdir(OUT, { recursive: true });
await writeFile(path.join(OUT, 'icon.ico'), encodeIco(images));
await writeFile(path.join(OUT, 'icon.png'), images[images.length - 1].png);
console.log(`icon.ico / icon.png written (${sizes.join(', ')}px)`);
