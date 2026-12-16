# AGENTS.md — SwapLoom 协作指南

本文件面向参与本仓库的 AI 代理与协作者。修改代码前请先读完，尤其是「硬约束」部分。

## 项目概览

- **SwapLoom** 是 Android root 模块（APatch / KernelSU / Magisk 兼容），统一管理 ZRAM 与 Swap。
- 模块 ID 固定为 `swaploom`；仓库名 `meehua/SwapLoom`，发布包由 `scripts/build.py` 生成。
- 后端是纯 POSIX shell（BusyBox `ash` / Android `mksh` 兼容）：`swaploom` 单文件负责 init / boot / uninstall / logs / api。
- 前端是零构建的原生 HTML/CSS/JS（`webroot/`），由管理器 WebView 通过 `ksu.exec` 桥接调用后端。
- 版本：`vX.Y.Z`；`versionCode = major*10000 + minor*100 + patch`（`v1.0.0` → `10000`）。

## 目录速查

| 路径 | 说明 |
| --- | --- |
| `module.prop` | 模块元信息（id / name / version / versionCode / updateJson / 图标） |
| `customize.sh` | 安装时设置脚本权限、初始化配置 |
| `service.sh` / `uninstall.sh` | 开机自动应用 / 卸载清理 |
| `swaploom` | 后端主程序与全部 API |
| `webroot/` | WebUI：`index.html`、`style.css`、`app.js`、`favicon.svg` |
| `update.json` | root 管理器更新清单（Magisk / KernelSU / APatch 标准格式），必须与 `module.prop` 同步 |
| `scripts/build.py` | 校验 + 确定性打包 + 生成 checksum 与 release notes |
| `tests/webui/` | stub 桥接 + Playwright 交互/截图测试 |
| `.github/workflows/release.yml` | 推送 `v*` tag 后校验、构建并发布 Release |

## 硬约束（不要回退）

### 持久化与路径

- 持久化数据只在 `/data/adb/swaploom/`（可用 `SWAPLOOM_DATA` 环境变量覆盖，仅测试用）。
  模块目录 `/data/adb/modules/swaploom/` 在升级时会被整体替换，**不要把配置、交换文件、日志写进模块目录**。
- 数据目录权限 `0700`；`config.conf`、`loop.state` 使用「临时文件 → `mv`」原子写入且 `0600`。
- WebUI 调用后端的路径固定为 `sh /data/adb/modules/swaploom/swaploom ...`；不要改成相对路径或 `$MODDIR` 变量。
- 不要手动 `chmod`/`chcon` `webroot/`；管理器会自动设置 WebUI 权限与 SELinux 上下文。
- 不要在 `customize.sh` 里写「模块目录挂载/镜像」之类的持久化 trick；数据与代码分离就是本项目的持久化契约。

### Shell 后端（最容易踩坑）

- 只用 POSIX shell 语法 + 系统自带工具（`sc_find_tool` / `sc_run_tool` / `SC_BB` 回退）。不要引入 bash 数组、`[[ ]]`、`local` 依赖或外部包。
- **Android `mksh` 的 `$(( ))` 是 32 位算术**：不要直接算字节数（`size_mb * 1048576` 会溢出）。
  用 `sc_mb_to_bytes`（awk）或字符串比较；`sc_parse_range` 已限制不超过 9 位。
- **锁用原子 `mkdir "$LOCK_DIR"`**（`$DATA_DIR/.lock.d` + `pid` + `trap` 清理 + 陈旧锁回收）。
  Toybox/BusyBox `flock` 不支持 `-w`，且 `mksh` 的 `exec 9>file` 对子进程带 CLOEXEC——不要改回 `flock` 方案。
- ZRAM sysfs 兼容性：
  - `mem_limit` 在部分内核只写（`0200`）：写用 `echo`（不要用 `printf`，会报 EINVAL 噪声），读用 `sc_zram_mem_limit`（`mm_stat` 第 4 字段）。
  - `reset` 也用 `echo 1`，并用 `disksize` 回读验证；失败才回退 `hot_remove` + `hot_add`。
  - `comp_algorithm` 用 `tr -d '[]'` + shell 循环解析（BusyBox awk 与 Toybox awk 对 `/[\[\]]/` 行为不同）；分词前先 `set -f`，
    防止 `[zstd]` 被 glob 展开。已用 `sc_zram_*` 封装，优先复用。
- 所有 API 参数先校验范围/格式再使用；失败返回 `ok=0` + `message=...`；成功返回 `ok=1`。`emit_ok` 支持多行附加字段。
- `cmd_api` 中的写操作与后台 worker 内的操作都在全局锁内执行；`status` / `job_status` / `job_start` 必须快速返回、
  不占全局锁，保证耗时任务期间 WebUI 仍可轮询状态。模块不发起网络请求，不要在网络 I/O 期间持锁。
- 后台任务用一次性脱离进程（`__job` + `job.state` / `job.out` / `job.err` + `.job.d/pid` 存活标记），只允许
  `zram_apply`、`zram_compact`、`zram_release`、`loop_apply`、`loop_purge`；同一时间只允许一个任务。
  子进程必须重定向 stdin/stdout/stderr，避免阻塞管理器的 exec 管道；任务结束必须原子写入成功/失败状态。
- APatch 的 `ksu.exec` 是同步调用，WebUI 不要直接 `apiCall` 长时间操作；耗时操作一律走 `job_start` + `job_status` 轮询。
- `boot` 必须幂等：配置与目标一致时不重复 `swapoff`/重建交换文件；失败要写 `boot-status` 并保留可用状态。
- 不引入常驻守护进程、定时任务或后台循环；仅允许一次性后台任务进程处理耗时操作，开机一次性应用即可。

### WebUI

- 无构建步骤、无外部资源：不引用 CDN 字体/图标/脚本；所有图标在 `index.html` 的 SVG sprite 内。
- CSP 为 `connect-src 'none'`；WebUI 自身不发网络请求，网络访问统一由后端 API 完成。
- 动态数据渲染必须经 `esc()` 转义；主题只用 CSS 变量（`:root` 与 `:root[data-theme="dark"]`），同时检查浅色/深色。
- 修改表单/按钮/状态渲染时同步维护 `syncButtons()`、`renderAll()`、`populateForms()`、`initBridge()` 以及 `tests/webui/stub.js`。
- 破坏性操作（释放 ZRAM、停用/删除 Loop Swap、触发 `swapoff` 的重配置）必须保留二次确认弹窗。
- WebUI 不实现更新检查、不发起网络请求；模块更新完全由 root 管理器读取 `module.prop` 的 `updateJson` 处理。
- 修改 `syncButtons()` / 任务流程时同步更新 `tests/webui/stub.js` 的 `job_start` / `job_status` 模拟与 `interact.mjs` 用例。

### 模块更新（交给 root 管理器）

- `module.prop` 的 `updateJson` 固定为 `https://raw.githubusercontent.com/meehua/SwapLoom/main/update.json`。
- `update.json` 使用 Magisk / KernelSU / APatch 通用字段，且只允许这四项：
  `version`、`versionCode`、`zipUrl`、`changelog`。
  `version` / `versionCode` 必须与 `module.prop` 一致；`zipUrl` 必须指向对应 tag 的 Release zip 资产
  （`releases/download/<tag>/swaploom-<tag>.zip`）；`changelog` 必须指向同一 tag 的 Release 附件
  `releases/download/<tag>/release-notes.md`（仅该版本 CHANGELOG 段落）。
  `scripts/build.py` 会逐项校验，不一致直接失败。
- 不要将 `changelog` 指向整份 `CHANGELOG.md` 或可变的 main 文件：管理器会把该 URL 原文展示在更新弹窗里，
  必须只给当前版本的说明，并由 tag 固定为不可变快照。
- 不要在 WebUI 或 `swaploom` 里重新实现检查更新、下载或安装逻辑；检测、下载、安装与重启提示都交给管理器。
  模块本身不发起网络请求，也不得新增自动下载 / 静默安装能力。
- 管理器只把 `update.json` 中更大的 `versionCode` 视为可用更新；发版时必须同步更新
  `module.prop`、`update.json`、`CHANGELOG.md` 后再打 tag。
- APatch 对带 `update` 标记（已安装更新待重启）的模块会跳过 `checkModuleUpdate`；安装/升级后需重启再验证更新提示。
- 仓库尚未创建或 Release 未发布时，管理器查询 `update.json` 失败属于预期，不要为此放宽校验。

## 测试与验证

```bash
# 语法
bash -n swaploom customize.sh service.sh uninstall.sh
node --check webroot/app.js tests/webui/stub.js
python -m py_compile scripts/build.py

# WebUI 回归（需要 Playwright；本机无 node_modules 时用 NODE_PATH 指向已有安装）
npm install
npm run test:webui        # 全部断言应通过，最后输出 RESULT pass=N fail=0
npm run shots:webui       # 截图到 tests/webui/shots/（忽略提交）

# 构建校验
python scripts/build.py --tag v1.0.2
```

真机测试（有 adb + 已 root 的 APatch/KernelSU 设备时）：

- 先只读确认环境与旧模块状态：`cat /proc/swaps`、`ls /data/adb/modules/`、`which curl`、`cat /sys/block/zram0/comp_algorithm`。
- 不要与其他 ZRAM/Swap 控制器（如 `scene_swap_controller`）同时启用；切换前先停用旧模块并重启。
- 安装用 `apd module install <zip>`（APatch）或管理器界面；安装后重启，检查 `/data/adb/swaploom/boot-status`、`/proc/swaps`。
- 真机上的破坏性操作（释放、停用、删除交换文件、重配置）需谨慎，测试前确认交换文件可重建、内存充足。
- 验证 WebUI 可用 `am start -n me.bmax.apatch/me.bmax.apatch.ui.WebUIActivity --es id swaploom --es name SwapLoom` 启动。

## 发布检查清单

1. 同步更新 `module.prop`（`version` / `versionCode` / `updateJson`）、`update.json`（`version` / `versionCode` / `zipUrl` / `changelog`）、`CHANGELOG.md` 对应版本段落。
2. 运行 `python scripts/build.py --tag vX.Y.Z`，确认 zip 文件权限为 0755（`swaploom` 与 `*.sh`）/ 0644（其余）。
3. 提交并打 tag：`git tag -a vX.Y.Z -m "SwapLoom vX.Y.Z"`，推送 main 与 tag 触发 `.github/workflows/release.yml`。
4. 确认 Release 产出：`swaploom-vX.Y.Z.zip`、`.sha256`、`update.json`、`release-notes.md`；确认 GitHub 上 main 分支的 `update.json` 已是新版本，设备端在管理器模块页刷新即可检测到更新。

## 风格

- 最小化 diff，避免无意义重构/格式化噪音；按功能拆分提交（后端 → 前端 → 文档/工作流）。
- 不提交 `dist/`、`tests/webui/shots/`、`node_modules/`、`__pycache__/`、日志或本机路径。
- 脚本/代码内字符串使用 ASCII 直引号；用户可见文案以简洁中文为主。
