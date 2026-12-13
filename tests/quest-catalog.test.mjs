import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const core = fs.readFileSync(new URL('../js/core.js', import.meta.url), 'utf8');
const start = core.indexOf('const QUEST_TIERS = {');
const end = core.indexOf('/* v13: quest cooldown', start);
assert.ok(start >= 0 && end > start);
const ctx = vm.createContext({ DB: { quest: {} }, console });
vm.runInContext(core.slice(start, end) + '\nthis.catalog = QUEST_POOL;', ctx);
const pools = ctx.catalog;
const all = Object.values(pools).flat();
assert.equal(all.length, 200);
assert.equal(new Set(all.map(q => q.id)).size, 200);
assert.equal(new Set(all.map(q => q.text)).size, 200);
for (const [tier, pool] of Object.entries(pools)) {
  assert.equal(pool.length, 50, tier);
  assert.ok(pool.every(q => q.id.startsWith('new-') && q.text.length > 20 && q.durationMin >= 10 && q.icon));
}

// Upgrade an active legacy quest without charging the user or disturbing leave/history.
ctx.DB.quest = { current:{id:'e1'}, bags:{easy:['e2']}, leave:true, nextAt: 0, waitStart:0 };
assert.equal(vm.runInContext('migrateQuestCatalog()', ctx), true);
assert.equal(ctx.DB.quest.current, null);
assert.equal(ctx.DB.quest.leave, true);
assert.equal(ctx.DB.quest.catalogVersion, 2);
assert.deepEqual(Object.keys(ctx.DB.quest.bags), []);

// Force each tier; exercise two full bags and the boundary protection, with
// serialization in the middle simulating reload/backup restoration.
for (const tier of Object.keys(pools)) {
  vm.runInContext(`pickWeightedTier = () => '${tier}'`, ctx);
  ctx.DB.quest = { catalogVersion:2, bags:{}, recent:{} };
  const first = [];
  for (let i=0; i<50; i++) {
    vm.runInContext('generateQuest()', ctx);
    first.push(ctx.DB.quest.current.id);
    if (i === 20) ctx.DB.quest = JSON.parse(JSON.stringify(ctx.DB.quest));
  }
  assert.equal(new Set(first).size, 50, tier);
  const recent = new Set(first.slice(-25));
  const second = [];
  for (let i=0; i<50; i++) {
    vm.runInContext('generateQuest()', ctx);
    const id = ctx.DB.quest.current.id;
    if (i<25) assert.ok(!recent.has(id), `${tier}: early boundary repeat`);
    second.push(id);
  }
  assert.equal(new Set(second).size, 50, tier);
  ctx.DB.quest.bags[tier] = ['old-id'];
  vm.runInContext('generateQuest()', ctx);
  assert.ok(pools[tier].some(q => q.id === ctx.DB.quest.current.id), 'invalid saved bag self-heals');
}
assert.ok(!fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8').includes('motivationCounter'));
console.log('✅ 200 quest catalogue, migrations, persistence, full cycles and boundary protection');
