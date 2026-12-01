# DB Backup Web

Node.js Web 控制台，用于配置远程 MySQL / PostgreSQL 数据库的定时备份。应用本身使用 Node.js `mysql2` 驱动直连 MySQL，保存任务、运行日志和运行状态；支持 Windows、Linux 原生运行及 Docker 部署。

## Docker 部署（Windows / Linux）

安装并启动 Docker Desktop（Windows）或 Docker Engine + Compose（Linux）。将 `.env.example` 复制为 `.env`，填写数据库连接信息后，在项目目录运行：

```sh
docker compose up -d --build
```

打开 <http://localhost:3080>。备份文件保存在项目目录 `backups`；任务中的备份目录填写 `/backups`。Docker 镜像包含 `mysqldump` 和 `pg_dump`。首次启动会创建应用数据库 `DB_NAME`（默认 `db_backup_web`）和所需数据表，数据库账号需要创建数据库及数据表的权限。

停止服务：`docker compose down`。升级代码后运行 `docker compose up -d --build` 重新构建。

Linux 首次启动如遇 `data` 或 `backups` 写入权限错误，请将目录所有权授予容器进程 UID 1000，或按本机 Docker 配置调整权限。

## Windows 原生运行

安装 Node.js 18 或更高版本，在 PowerShell 执行：

```powershell
cd E:\codes\db-backup-web
npm ci
Copy-Item .env.example .env
# 编辑 .env，填写数据库连接信息
node server.js
```

打开 <http://localhost:3080>。MySQL 任务需安装提供 `mysqldump` 的 MySQL 客户端；PostgreSQL 任务需安装提供 `pg_dump` 的客户端，并确保命令在 PATH 中。

## Linux 原生运行

安装 Node.js 18 或更高版本和数据库客户端。Debian / Ubuntu 示例：

```sh
sudo apt-get update
sudo apt-get install -y default-mysql-client postgresql-client
cd /path/to/db-backup-web
npm ci
cp .env.example .env
# 编辑 .env，填写数据库连接信息
node server.js
```

默认仅允许本机访问。需要从其他机器访问时，在 `.env` 设置 `HOST=0.0.0.0`，并先通过反向代理配置 HTTPS 与访问控制，再开放防火墙端口。每日任务使用服务器本地时区；部署前请设置系统时区或 `TZ` 环境变量。

## 数据库、备份文件和环境变量

- `.env` 中的 `DB_HOST`、`DB_PORT`、`DB_NAME`、`DB_USER`、`DB_PASSWORD` 用于 Node.js 直连应用数据库。
- `DB_NAME` 不填写时默认创建并使用 `db_backup_web`。首次启动会将旧 `data/tasks.json` 和 `data/runs.json` 导入数据库一次，原 JSON 文件保留不删除。
- 运行记录和日志保存在 MySQL 的 `backup_runs` 表；任务配置保存在 `backup_tasks` 表。
- `/api/backups` 按任务配置的备份目录列出文件；Web 的“已备份文件”页可下载。
- 备份目录需按实际运行环境填写：Windows 如 `D:\\db-backups`，Linux 如 `/var/backups/db`，Docker 填 `/backups`。
- `HOST` 默认 `127.0.0.1`（仅本机访问），`PORT` 默认 `3080`。每日计划按服务器本地时间触发。需要从其他机器访问时，可设置 `HOST=0.0.0.0`，并先为服务加上访问控制和 HTTPS。

数据库凭据保存在 `.env`，该文件已加入 `.gitignore`。建议给应用建立单独的 MySQL 用户，仅授予 `DB_NAME` 数据库的建表和读写权限；不要将 `.env` 提交到版本库。

## 任务目录、密码及时间重排

- 新建、编辑任务时会检查备份目录，并递归创建不存在的目录。立即备份和定时备份开始时也会重新检查，目录被删除后会自动重建。路径被文件占用、只读或没有写入权限时会显示原因。Docker 部署请填写持久化挂载内的路径，例如 `/backups/客户名`，文件保存在宿主机项目的 `backups` 目录。Compose 同时将这份存储映射到旧路径 `/opt/backups/db-backup-web`，兼容已有配置；建议每个任务使用独立子目录。
- 新建任务默认保留 7 天，仍可填写 0 关闭自动清理；已有任务的保留天数不自动修改。
- 编辑任务时点击密码框的眼睛按钮，可按需读取并显示已保存的密码，再次点击隐藏。任务列表接口仍不返回明文密码，密码接口禁止缓存；公网部署必须配置 HTTPS 和访问认证。
- 定时任务页的“一键重排时间”会先生成预览，点击“应用重排”后才保存。默认窗口为服务器本地时间 00:00–08:00，也支持自定义和跨午夜窗口。每日任务在窗口内均匀分布；间隔任务保持原频率并分散循环起点，重启后仍保留错开的相位，后续循环不限制在每日窗口内。停用任务保持停用；有任务正在执行时不能应用重排。长任务仍可能重叠。
- 列表显示已启用任务的下次执行时间。

运行目录、任务 API 和调度测试：`npm test`。测试使用临时目录和内存任务存储，不连接业务数据库。
