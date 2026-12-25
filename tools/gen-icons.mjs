import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function roundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function rot(px, py, cx, cy, deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const x = px - cx, y = py - cy;
  return [cx + x * c - y * s, cy + x * s + y * c];
}

// 3-peak Daifugo President crown SDF
function inCrown(x, y) {
  if (y < -0.24 || y > 0.24) return false;
  if (y > 0.12 && Math.abs(x) < 0.31) return true;
  if (y >= -0.06 && y <= 0.12) {
    const halfW = 0.29 + (y - 0.12) * -0.15;
    if (Math.abs(x) < halfW) return true;
  }
  if (Math.abs(x) < (y + 0.24) * 0.46 && y >= -0.24 && y <= 0.02) return true;
  if (Math.abs(x + 0.23) < (y + 0.16) * 0.44 && y >= -0.16 && y <= 0.04) return true;
  if (Math.abs(x - 0.23) < (y + 0.16) * 0.44 && y >= -0.16 && y <= 0.04) return true;
  if (Math.hypot(x, y + 0.23) < 0.055) return true;
  if (Math.hypot(x + 0.24, y + 0.16) < 0.048) return true;
  if (Math.hypot(x - 0.24, y + 0.16) < 0.048) return true;
  return false;
}

// Bold figure "8" SDF (iconic 8-Giri motif)
function inEight(x, y) {
  const topOuter = Math.hypot(x, y + 0.115) < 0.145;
  const topInner = Math.hypot(x, y + 0.115) < 0.07;
  const botOuter = Math.hypot(x, y - 0.125) < 0.165;
  const botInner = Math.hypot(x, y - 0.125) < 0.08;
  return (topOuter && !topInner) || (botOuter && !botInner);
}

function renderPNG(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const bg = [0x34, 0x57, 0x47];
  const bgDark = [0x20, 0x37, 0x2d];
  const cardBack = [0x24, 0x35, 0x43];
  const cardFront = [0xfb, 0xf9, 0xf4];
  const border = [0xc9, 0xc0, 0xae];
  const gold = [0xd4, 0x9b, 0x35];
  const crimson = [0xb8, 0x32, 0x27];
  const ink = [0x24, 0x22, 0x1e];

  const ss = 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const rad = Math.hypot(u - 0.5, v - 0.5);
          const t = Math.min(1, rad / 0.72);
          let col = [
            bg[0] + (bgDark[0] - bg[0]) * t * 0.58,
            bg[1] + (bgDark[1] - bg[1]) * t * 0.58,
            bg[2] + (bgDark[2] - bg[2]) * t * 0.58
          ];

          // Back tilted card (Revolution 3 / Spade motif dark slate)
          const [bx, by] = rot(u, v, 0.39, 0.53, -15);
          const dBack = roundedRect(bx, by, 0.39, 0.53, 0.21, 0.29, 0.042);
          if (dBack < 0) {
            col = dBack > -0.015 ? [0xe8, 0xe2, 0xd4] : cardBack;
            if (inEight((bx - 0.37) / 0.42, (by - 0.50) / 0.42)) {
              col = [0xe8, 0xe2, 0xd4];
            }
          }

          // Front upright card (Daifugo golden crown)
          const [fx, fy] = rot(u, v, 0.58, 0.49, 7);
          const dShadow = roundedRect(fx - 0.016, fy - 0.02, 0.58, 0.49, 0.22, 0.30, 0.042);
          if (dShadow < 0 && roundedRect(fx, fy, 0.58, 0.49, 0.22, 0.30, 0.042) >= 0) {
            col = [col[0] * 0.62, col[1] * 0.62, col[2] * 0.62];
          }
          const dFront = roundedRect(fx, fy, 0.58, 0.49, 0.22, 0.30, 0.042);
          if (dFront < 0) {
            col = dFront > -0.013 ? border : cardFront;
            const cpx = (fx - 0.58) / 0.44;
            const cpy = (fy - 0.49) / 0.44;
            if (inCrown(cpx, cpy)) col = cpy > 0.12 ? crimson : gold;
            // Corner revolution dots
            if (Math.hypot(fx - 0.44, fy - 0.27) < 0.028) col = ink;
            if (Math.hypot(fx - 0.72, fy - 0.71) < 0.028) col = ink;
          }

          rAcc += col[0]; gAcc += col[1]; bAcc += col[2];
        }
      }
      const off = y * (size * 3 + 1) + 1 + x * 3;
      raw[off] = Math.round(rAcc / (ss * ss));
      raw[off + 1] = Math.round(gAcc / (ss * ss));
      raw[off + 2] = Math.round(bAcc / (ss * ss));
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  writeFileSync(`icons/app-${n}.png`, renderPNG(n));
}
console.log('Generated icons: 180, 192, 512');
