import test from 'node:test';
import assert from 'node:assert/strict';

import { loadSettings, saveSettings } from '../src/game/storage.js';

test('graphics setting defaults to high and is sanitized on save', () => {
  assert.equal(loadSettings().graphics, 'high');

  saveSettings({ soundEnabled: true, hapticsEnabled: false, theme: 'emerald', graphics: 'low' });
  const saved = loadSettings();
  assert.equal(saved.graphics, 'low');
  assert.equal(saved.theme, 'emerald');
  assert.equal(saved.hapticsEnabled, false);

  saveSettings({ ...saved, graphics: 'ultra' });
  assert.equal(loadSettings().graphics, 'high');

  // Settings saved by older builds (no graphics key) keep working
  saveSettings({ soundEnabled: false, hapticsEnabled: true, theme: 'classic' });
  assert.equal(loadSettings().graphics, 'high');
});
