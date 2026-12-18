import test from 'node:test';
import assert from 'node:assert/strict';

import { BLOCK_COLORS } from '../src/game/constants.js';
import {
  buildParticleAtlas,
  clamp01,
  hexToRgb,
  hslToRgb,
  installBlockSkins,
  mixHex,
  rgbToHex,
  rgbToHsl,
  shadeHex,
  toRgba,
} from '../src/game/blockSkins.js';

function luminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('hexToRgb parses 6- and 3-digit hex and rejects garbage', () => {
  assert.deepEqual(hexToRgb('#ff4b55'), { r: 255, g: 75, b: 85 });
  assert.deepEqual(hexToRgb('2CE680'), { r: 44, g: 230, b: 128 });
  assert.deepEqual(hexToRgb('#fff'), { r: 255, g: 255, b: 255 });
  assert.deepEqual(hexToRgb('not-a-color'), { r: 0, g: 0, b: 0 });
  assert.deepEqual(hexToRgb(undefined), { r: 0, g: 0, b: 0 });
});

test('rgbToHex clamps and zero-pads channels', () => {
  assert.equal(rgbToHex({ r: 255, g: 75, b: 85 }), '#ff4b55');
  assert.equal(rgbToHex({ r: 300, g: -20, b: 4.4 }), '#ff0004');
});

test('HSL conversion round-trips every block colour', () => {
  for (const { hex } of BLOCK_COLORS) {
    const back = rgbToHex(hslToRgb(rgbToHsl(hexToRgb(hex))));
    assert.equal(back, hex.toLowerCase());
  }
});

test('shadeHex darkens and lightens while keeping the hue family', () => {
  for (const { hex } of BLOCK_COLORS) {
    const darker = shadeHex(hex, -0.3);
    const lighter = shadeHex(hex, 0.12);
    assert.ok(luminance(darker) < luminance(hex), `${hex} should darken`);
    assert.ok(luminance(lighter) > luminance(hex), `${hex} should lighten`);

    const baseHue = rgbToHsl(hexToRgb(hex)).h;
    const darkHue = rgbToHsl(hexToRgb(darker)).h;
    const hueDelta = Math.min(Math.abs(baseHue - darkHue), 360 - Math.abs(baseHue - darkHue));
    assert.ok(hueDelta < 3, `${hex} hue drifted by ${hueDelta}`);
  }
  assert.equal(shadeHex('#808080', 1), '#ffffff');
  assert.equal(shadeHex('#808080', -1), '#000000');
});

test('mixHex, toRgba and clamp01 behave at the edges', () => {
  assert.equal(mixHex('#000000', '#ffffff', 0), '#000000');
  assert.equal(mixHex('#000000', '#ffffff', 1), '#ffffff');
  assert.equal(mixHex('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(mixHex('#000000', '#ffffff', 7), '#ffffff');
  assert.equal(toRgba('#ff4b55', 0.5), 'rgba(255, 75, 85, 0.5)');
  assert.equal(clamp01(-1), 0);
  assert.equal(clamp01(2), 1);
  assert.equal(clamp01(0.25), 0.25);
});

test('skin generators are safe to import and call without a DOM', async () => {
  assert.equal(typeof document, 'undefined');
  assert.equal(buildParticleAtlas(BLOCK_COLORS), null);
  assert.equal(await installBlockSkins(BLOCK_COLORS), false);
});
