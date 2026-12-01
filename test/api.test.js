const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { once } = require('node:events');

test('task API creates and rechecks directories, defaults retention, reveals passwords on demand and applies previewed schedules', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'db-backup-api-'));
  let persisted = [];
  const database = {
    initialize: async () => {}, loadState: async () => ({ tasks: persisted, runs: [] }),
    saveTasks: async tasks => { persisted = JSON.parse(JSON.stringify(tasks)); }, saveRuns: async () => {}, close: async () => {},
  };
  const timers = new Set();
  const module = { exports: {} };
  const project = path.resolve(__dirname, '..');
  const context = {
    require: name => name === './db' ? database : name === './task-utils' ? require('../task-utils') : require(name),
    module, __dirname: project, Buffer, URL, console: { log() {}, error() {} },
    process: { env: { DATA_DIR: path.join(root, 'data'), HOST: '127.0.0.1', PORT: '0' } },
    setTimeout: (fn, delay) => { const timer = setTimeout(fn, delay); timers.add(timer); return timer; }, clearTimeout,
  };
  vm.runInNewContext(fs.readFileSync(path.join(project, 'server.js'), 'utf8'), context, { filename: 'server.js' });
  const { server, start } = module.exports;
  t.after(async () => { for (const timer of timers) clearTimeout(timer); await new Promise(resolve => server.close(resolve)); fs.rmSync(root, { recursive: true, force: true }); });
  const listening = once(server, 'listening');
  await start(); await listening;
  const api = async (endpoint, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${endpoint}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { code: response.status, headers: response.headers, data: await response.json() };
  };
  const makeTask = (name, extras = {}) => ({ name, dbType: 'mysql', host: '127.0.0.1', port: 1, database: 'fixture', username: 'fixture', password: 'fixture-password', backupDir: path.join(root, name, 'nested'), scheduleType: 'daily', dailyTime: '12:00', enabled: false, ...extras });
  const created = await api('/api/tasks', makeTask('daily-1'));
  assert.equal(created.code, 201);
  assert.equal(created.data.retentionDays, 7);
  assert.ok(fs.statSync(created.data.backupDir).isDirectory());
  assert.equal(created.data.password, undefined);
  const id = created.data.id;
  const secret = await api(`/api/tasks/${id}/password`, {});
  assert.equal(secret.data.password, 'fixture-password');
  assert.equal(secret.headers.get('cache-control'), 'no-store');
  assert.equal((await api('/api/state')).data.tasks[0].password, undefined);
  fs.rmSync(created.data.backupDir, { recursive: true });
  const run = await api(`/api/tasks/${id}/run`, {});
  assert.equal(run.code, 200);
  assert.ok(fs.statSync(created.data.backupDir).isDirectory(), 'manual backup recreates a deleted folder before running a client');
  assert.ok(!run.data.message.includes('备份目录不可用'));
  const moved = path.join(root, 'edited', 'nested');
  assert.equal((await api(`/api/tasks/${id}`, { backupDir: moved }, 'PUT')).code, 200);
  assert.ok(fs.statSync(moved).isDirectory());
  const occupied = path.join(root, 'file'); fs.writeFileSync(occupied, 'keep');
  assert.equal((await api(`/api/tasks/${id}`, { backupDir: occupied }, 'PUT')).code, 400);
  assert.equal((await api('/api/state')).data.tasks[0].backupDir, moved);
  assert.equal((await api('/api/tasks', makeTask('daily-2', { retentionDays: 0 }))).data.retentionDays, 0);
  await api('/api/tasks', makeTask('interval-1', { scheduleType: 'interval', intervalMinutes: 60 }));
  await api('/api/tasks', makeTask('interval-2', { scheduleType: 'interval', intervalMinutes: 60 }));
  const before = structuredClone(persisted);
  const preview = await api('/api/tasks/rebalance', {});
  assert.equal(preview.data.plan.length, 4);
  assert.deepEqual(persisted, before, 'preview does not persist changes');
  assert.equal((await api('/api/tasks/rebalance', { apply: true, fingerprint: 'stale' })).code, 409);
  assert.equal((await api('/api/tasks/rebalance', { apply: true, fingerprint: preview.data.fingerprint, startTime: '01:00' })).code, 409, 'changed window needs a new preview');
  const applied = await api('/api/tasks/rebalance', { apply: true, fingerprint: preview.data.fingerprint });
  assert.equal(applied.data.applied, true);
  assert.deepEqual(persisted.filter(task => task.scheduleType === 'daily').map(task => task.dailyTime), ['00:00', '04:00']);
  assert.equal(new Set(persisted.filter(task => task.scheduleType === 'interval').map(task => task.intervalAnchorAt)).size, 2);
  assert.ok(persisted.every(task => !task.enabled));
  assert.equal(persisted.find(task => task.id === id).password, 'fixture-password');
});
