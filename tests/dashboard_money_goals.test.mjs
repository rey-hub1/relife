import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read = name => readFileSync(new URL(`../public_html/assets/${name}`, import.meta.url), 'utf8');
function setup() {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, {hidden: false, innerHTML: '', setAttribute(name, value) {this[name] = value;}});
    return nodes.get(id);
  };
  const context = vm.createContext({window: {}, document: {getElementById: get}, Intl, Date});
  vm.runInContext(read('html-escape.js'), context);
  vm.runInContext(read('goal-progress.js'), context);
  context.LifeGoalProgress = context.window.LifeGoalProgress;
  vm.runInContext(read('dashboard.js').replace(/^import .*;\n/gm, '').replace(/export (async )?function/g, '$1function'), context);
  const render = (goals, finance = null, loading = false) => {
    context.goals = goals; context.finance = finance; context.loading = loading;
    vm.runInContext('renderMoneyGoals(goals, finance, loading)', context);
    return get('money-goal-cards').innerHTML;
  };
  return {get, render};
}
const goal = (kind = 'balance', extra = {}) => ({id: kind, title: `Goal ${kind}`, progressSource: 'money', moneyProgress: {kind, target: 10000000}, ...extra});
const finance = {total: 2500000, income: 5000000, weekIncome: 1000000};

test('Finance cards are conditional and ignore archived or non-money goals', () => {
  const {get, render} = setup();
  render([goal() ], finance); assert.equal(get('dashboard-money-goals').hidden, false);
  assert.equal(render([{title:'Regular', progressSource:'checklist'}, goal('balance', {status:'archived'})]), '');
  assert.equal(get('dashboard-money-goals').hidden, true);
});

test('each Finance card uses its matching amount, target, remaining and detail link', () => {
  const {render} = setup();
  const html = render([goal('balance',{deadline:'2027-01-01'}), goal('monthly'), goal('weekly')], finance);
  assert.equal((html.match(/<article/g)||[]).length, 3);
  for (const percent of [25,50,10]) assert.ok(html.includes(`aria-valuenow="${percent}"`));
  for (const amount of ['2.500.000','5.000.000','1.000.000','7.500.000','9.000.000','10.000.000']) assert.ok(html.includes(amount));
  assert.match(html, /Due Jan 1, 2027|Due 1 Jan 2027/);
  assert.match(html, /data-money-goal="balance"/);
});

test('missing Finance stays unavailable; known zero and reached targets remain distinct', () => {
  const {get,render} = setup();
  let html = render([goal()]);
  assert.match(html,/Finance unavailable/); assert.doesNotMatch(html,/aria-valuenow|0% reached/);
  html = render([goal()], null, true);
  assert.match(html,/Loading Finance/); assert.equal(get('dashboard-money-goals')['aria-busy'],'true');
  html = render([goal()], {...finance,total:0});
  assert.match(html,/aria-valuenow="0"/); assert.doesNotMatch(html,/Finance unavailable/);
  html = render([goal()], {...finance,total:12000000});
  assert.match(html,/Target reached/); assert.match(html,/is-complete/); assert.match(html,/aria-valuenow="100"/);
  html = render([goal()], {...finance,total:-100});
  assert.match(html,/10.000.100.*to go/);
});

test('stored goal titles and identifiers cannot inject HTML', () => {
  const {render} = setup();
  const html = render([goal('balance',{title:'<img src=x onerror=alert(1)>',id:'" onclick="bad()'})],finance);
  assert.doesNotMatch(html, /<img|data-money-goal="" onclick=/);
  assert.match(html,/&lt;img/); assert.match(html,/data-money-goal="&quot;/);
});
