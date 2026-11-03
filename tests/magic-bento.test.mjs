import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  THEMES,
  DEFAULT_ITEMS,
  VISUALS,
  mountMagicBento,
  attachMagicBento
} from '../public_html/assets/magic-bento.js';

test('MagicBento themes contain all required design tokens', () => {
  assert.ok(THEMES.dark, 'dark theme exists');
  assert.ok(THEMES.light, 'light theme exists');
  const requiredTokens = [
    '--mb-surface',
    '--mb-edge',
    '--mb-highlight',
    '--mb-shadow',
    '--mb-tile',
    '--mb-tile-edge',
    '--mb-tile-highlight',
    '--mb-tile-shadow',
    '--mb-well',
    '--mb-well-edge',
    '--mb-ink',
    '--mb-muted',
    '--mb-faint',
    '--mb-line',
    '--mb-secondary',
    '--mb-secondary-ink',
    '--mb-cursor-stroke',
    '--mb-ring',
    '--mb-focus',
    '--mb-glow-alpha',
    '--mb-spot-alpha'
  ];
  for (const token of requiredTokens) {
    assert.ok(token in THEMES.dark, `dark theme has ${token}`);
    assert.ok(token in THEMES.light, `light theme has ${token}`);
  }
});

test('MagicBento has 6 default items matching React Bits specifications', () => {
  assert.equal(DEFAULT_ITEMS.length, 6);
  const titles = DEFAULT_ITEMS.map(i => i.title);
  assert.deepEqual(titles, [
    'Analytics',
    'Dashboard',
    'Collaboration',
    'Automation',
    'Integration',
    'Security'
  ]);
});

test('MagicBento provides built-in visual renderers for all 6 card types', () => {
  const visualKeys = ['analytics', 'dashboard', 'collaboration', 'automation', 'integration', 'security'];
  for (const key of visualKeys) {
    assert.equal(typeof VISUALS[key], 'function', `VISUALS.${key} is a function`);
  }
});

test('mountMagicBento and attachMagicBento are exported functions', () => {
  assert.equal(typeof mountMagicBento, 'function');
  assert.equal(typeof attachMagicBento, 'function');
});
