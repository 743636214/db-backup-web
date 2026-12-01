const fs = require('fs');
const path = require('path');

function ensureBackupDirectory(value) {
  const directory = String(value || '').trim();
  if (!directory) throw new Error('请填写备份目录');
  const resolved = path.resolve(directory);
  try {
    fs.mkdirSync(resolved, { recursive: true });
    if (!fs.statSync(resolved).isDirectory()) throw Object.assign(new Error(), { code: 'ENOTDIR' });
    fs.accessSync(resolved, fs.constants.W_OK);
  } catch (error) {
    const reason = {
      EEXIST: '路径已被文件占用', ENOTDIR: '路径或上级路径不是目录',
      EACCES: '没有访问或写入权限', EPERM: '没有创建或写入权限', EROFS: '路径所在位置为只读',
    }[error.code] || error.message;
    throw new Error(`备份目录不可用：${resolved}（${reason}）。请填写服务可写的备份目录，例如 Docker 部署时使用 /backups/任务名。`);
  }
  return resolved;
}

function timeMinutes(value) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value || '')) throw new Error('时间格式应为 HH:mm');
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}

function nextExecution(task, now = Date.now(), fallbackAnchor = now) {
  if (task.scheduleType === 'daily') {
    const minutes = timeMinutes(task.dailyTime);
    const next = new Date(now);
    next.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
    if (next.getTime() <= now) next.setDate(next.getDate() + 1);
    return next.getTime();
  }
  const interval = Number(task.intervalMinutes) * 60_000;
  if (!Number.isFinite(interval) || interval < 60_000) throw new Error('间隔分钟数必须大于等于 1');
  const storedAnchor = Date.parse(task.intervalAnchorAt);
  const anchor = Number.isFinite(storedAnchor) ? storedAnchor : fallbackAnchor;
  const phase = ((now - anchor) % interval + interval) % interval;
  return now + interval - phase;
}

function buildSchedulePlan(tasks, { startTime = '00:00', endTime = '08:00' } = {}, now = Date.now()) {
  const start = timeMinutes(startTime);
  const end = timeMinutes(endTime);
  if (start === end) throw new Error('开始时间和结束时间不能相同');
  const windowMinutes = (end - start + 1440) % 1440;
  const daily = tasks.filter(task => task.scheduleType === 'daily');
  if (daily.length > windowMinutes) throw new Error('每日任务数超过时间窗口可分配的分钟数，请扩大时间窗口');
  const intervalGroups = new Map();
  for (const task of tasks.filter(item => item.scheduleType === 'interval')) {
    const interval = Number(task.intervalMinutes);
    if (!Number.isFinite(interval) || interval < 1) throw new Error('存在无效的间隔任务，请先修正任务配置');
    if (!intervalGroups.has(interval)) intervalGroups.set(interval, []);
    intervalGroups.get(interval).push(task);
  }
  const changes = new Map();
  daily.forEach((task, index) => {
    const minutes = (start + Math.floor(index * windowMinutes / daily.length)) % 1440;
    changes.set(task.id, { dailyTime: `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}` });
  });
  // A stable local-time epoch keeps interval phases unchanged across restarts and previews.
  const epoch = new Date(2020, 0, 1, Math.floor(start / 60), start % 60).getTime();
  for (const [minutes, group] of intervalGroups) {
    group.forEach((task, index) => {
      const offset = Math.floor(index * Math.min(minutes, windowMinutes) * 60_000 / group.length);
      changes.set(task.id, { intervalAnchorAt: new Date(epoch + offset).toISOString() });
    });
  }
  return tasks.map(task => {
    const change = changes.get(task.id) || {};
    return {
      id: task.id, name: task.name, enabled: task.enabled, scheduleType: task.scheduleType,
      intervalMinutes: task.intervalMinutes,
      previousDailyTime: task.dailyTime,
      ...change,
      nextRunAt: task.enabled ? new Date(nextExecution({ ...task, ...change }, now)).toISOString() : null,
    };
  });
}

module.exports = { ensureBackupDirectory, nextExecution, buildSchedulePlan };
