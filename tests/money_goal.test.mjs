import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const context = {window: {}, Intl, Date, Number, Math};
runInNewContext(readFileSync(new URL('../public_html/assets/goal-progress.js', import.meta.url), 'utf8'), context);
const progress = context.window.LifeGoalProgress.result;
const goal = kind => ({progressSource:'money', moneyProgress:{kind, target:10000000}});
const finance = {total:1000000, income:2500000, weekIncome:500000};

test('money goals use the matching Finance amount', () => {
  assert.equal(progress(goal('balance'), null, finance).pct, 10);
  assert.equal(progress(goal('monthly'), null, finance).pct, 25);
  assert.equal(progress(goal('weekly'), null, finance).pct, 5);
  assert.equal(progress(goal('balance'), null, { ...finance, total: -100 }).pct, 0);
  assert.equal(progress(goal('balance'), null, { ...finance, total: 11000000 }).pct, 100);
});
test('unavailable Finance never looks like zero progress', () => {
  assert.equal(progress(goal('balance'), null, null).pct, null);
  assert.equal(progress(goal('weekly'), null, { ...finance, weekIncome: undefined }).pct, null);
});
