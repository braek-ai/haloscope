import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imageInfo, sniff } from '../lib/image-size.mjs';
import { imageProblems } from '../lib/rules.mjs';

function png(width, height) {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function jpeg(width, height) {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  const sof = Buffer.alloc(19);
  sof[0] = 0xff;
  sof[1] = 0xc0;
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof]);
}

function webpVp8x(width, height) {
  const buf = Buffer.alloc(30);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8X', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  buf.writeUIntLE(width - 1, 24, 3);
  buf.writeUIntLE(height - 1, 27, 3);
  return buf;
}

function webpVp8l(width, height) {
  const buf = Buffer.alloc(30);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8L', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  buf[20] = 0x2f;
  const w = width - 1;
  const h = height - 1;
  const bits = w | (h << 14);
  buf.writeUInt32LE(bits >>> 0, 21);
  return buf;
}

function webpVp8(width, height) {
  const buf = Buffer.alloc(30);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8 ', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  buf[23] = 0x9d;
  buf[24] = 0x01;
  buf[25] = 0x2a;
  buf.writeUInt16LE(width, 26);
  buf.writeUInt16LE(height, 28);
  return buf;
}

test('reads the size of PNG, JPEG and the three WebP kinds from the header', () => {
  assert.deepEqual(imageInfo(png(1376, 768)), { format: 'png', width: 1376, height: 768 });
  assert.deepEqual(imageInfo(jpeg(1600, 1000)), { format: 'jpeg', width: 1600, height: 1000 });
  assert.deepEqual(imageInfo(webpVp8x(1600, 900)), { format: 'webp', width: 1600, height: 900 });
  assert.deepEqual(imageInfo(webpVp8l(1280, 800)), { format: 'webp', width: 1280, height: 800 });
  assert.deepEqual(imageInfo(webpVp8(1200, 750)), { format: 'webp', width: 1200, height: 750 });
});

test('anything else is not an image we read', () => {
  assert.equal(sniff(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(imageInfo(Buffer.from('GIF89a')), null);
  assert.equal(imageInfo(Buffer.alloc(0)), null);
});

test('the extension must match the bytes', () => {
  assert.ok(imageProblems('cover.png', jpeg(1600, 1000))[0].includes('JPEG'));
  assert.deepEqual(imageProblems('cover.jpg', jpeg(1600, 1000)), []);
});

test('covers are landscape and at least 1200 px wide', () => {
  assert.deepEqual(imageProblems('cover.png', png(1376, 768)), []);
  assert.ok(imageProblems('cover.png', png(1000, 625)).length);
  assert.ok(imageProblems('cover.png', png(1200, 1600)).length);
  assert.ok(imageProblems('cover.png', png(3000, 1000)).length);
  assert.deepEqual(imageProblems('preview-1.png', png(1000, 1414)), []);
});

test('huge images are refused before anything decodes them', () => {
  assert.ok(imageProblems('cover.png', png(9000, 5000)).some((p) => p.includes('megapixels')));
  assert.ok(imageProblems('cover.png', Buffer.concat([png(1600, 1000), Buffer.alloc(3 * 1024 * 1024)])).some((p) => p.includes('3 MB')));
});
