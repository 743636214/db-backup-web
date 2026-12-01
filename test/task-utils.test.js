const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureBackupDirectory, nextExecution, buildSchedulePlan } = require('../task-utils');

test('creates missing parent directories, reuses an existing directory and rejects a file', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-directory-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const nested = path.join(root, 'customer', 'daily');
  assert.equal(ensureBackupDirectory(` ${nested} `), nested);
  assert.ok(fs.statSync(nested).isDirectory());
  fs.writeFileSync(path.join(nested, 'keep.sql'), 'existing backup');
  ensureBackupDirectory(nested);
  assert.equal(fs.readFileSync(path.join(nested, 'keep.sql'), 'utf8'), 'existing backup');
  assert.throws(() => ensureBackupDirectory(path.join(nested, 'keep.sql')), /路径已被文件占用/);
  assert.throws(() => ensureBackupDirectory('  '), /请填写备份目录/);
});

test('daily schedules spread across midnight-to-morning by default and support crossing midnight', () => {
  const tasks = Array.from({ length: 4 }, (_, index) => ({ id: String(index), enabled: true, scheduleType: 'daily', dailyTime: '12:00' }));
  const plan = buildSchedulePlan(tasks);
  assert.deepEqual(plan.map(task => task.dailyTime), ['00:00', '02:00', '04:00', '06:00']);
  assert.deepEqual(tasks.map(task => task.dailyTime), ['12:00', '12:00', '12:00', '12:00']);
  assert.deepEqual(buildSchedulePlan(tasks, { startTime: '22:00', endTime: '02:00' }).map(task => task.dailyTime), ['22:00', '23:00', '00:00', '01:00']);
  assert.throws(() => buildSchedulePlan(tasks, { startTime: '00:00', endTime: '00:02' }), /超过时间窗口/);
  assert.throws(() => buildSchedulePlan(tasks, { startTime: '00:00', endTime: '00:00' }), /不能相同/);
});

test('interval tasks retain frequency, have distinct persistent phases and prioritize the morning window', () => {
  const tasks = Array.from({ length: 4 }, (_, index) => ({ id: String(index), enabled: index !== 3, scheduleType: 'interval', intervalMinutes: 1440 }));
  const now = new Date(2026, 11, 1, 9).getTime();
  const plan = buildSchedulePlan(tasks, {}, now);
  assert.deepEqual(plan.map(task => new Date(task.intervalAnchorAt).getHours()), [0, 2, 4, 6]);
  assert.equal(plan[3].nextRunAt, null);
  for (const item of plan) {
    assert.equal(item.intervalMinutes, 1440);
    const first = nextExecution(item, now);
    assert.ok(first > now && first <= now + 1440 * 60_000);
    assert.equal(nextExecution(item, first), first + 1440 * 60_000);
    assert.equal(nextExecution(item, now, now + 123_456), first);
  }
  assert.equal(new Set(buildSchedulePlan(tasks, {}, now + 10_000).map(task => task.intervalAnchorAt)).size, 4);
  assert.deepEqual(buildSchedulePlan(tasks, {}, now).map(task => task.intervalAnchorAt), buildSchedulePlan(tasks, {}, now + 86400_000).map(task => task.intervalAnchorAt));
});

test('daily next execution advances to tomorrow after the scheduled minute', () => {
  const now = new Date(2026, 11, 1, 8, 0).getTime();
  assert.equal(nextExecution({ scheduleType: 'daily', dailyTime: '02:00' }, now), new Date(2026, 11, 2, 2).getTime());
});
