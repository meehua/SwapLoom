# SwapLoom · ZRAM & Loop Swap

> 面向 Android（Linux 内核 4.x–6.x）的 root 模块，把 **ZRAM** 与 **Swap** 放进同一个清晰、安全的控制台。
> Swap 交换文件优先映射到空闲的 loop 设备再 `swapon`，没有可用 loop 时才回退直接交换文件。
> 支持 **APatch / KernelSU / Magisk**，内置离线 WebUI；模块更新沿用 root 管理器的原生更新检测。

模块 ID：`swaploom` · 仓库：<https://github.com/meehua/SwapLoom>

---

## 特性

- **Swap 优先 Loop 映射**：`fallocate` 创建交换文件 → 找空闲 loop 设备 → `losetup` 挂载 → `mkswap` / `swapon -p`；
  只有没有空闲 loop 或挂载失败时才回退直接 `swapon swapfile.img`，WebUI 会明确标出「直接文件回退」。
- **ZRAM 管理**：自定义容量（64 MB–64 GB，预设 2/3/4/6/8 GB）、压缩算法（按内核实际支持列出，如 `lz4` / `lzo-rle` / `zstd` 等）、
  优先级、`mem_limit`；提供手动 **压缩整理**（`compact`）与 **释放**（`swapoff` 后重置设备）。
- **幂等应用**：配置没变时不会反复重置 ZRAM 或重建交换文件；重启后由 `service.sh` 自动恢复上次保存的配置。
- **交换策略**：开关开机自动应用、调整 `swappiness`（同时写入运行值与持久配置）。
- **离线 WebUI**：Material 3 风格，平板 / 桌面左侧 Navigation Rail、手机底部导航；浅色 / 深色 / 跟随系统主题；
  原生 HTML/CSS/JS，无构建步骤、无外链字体/脚本，危险操作二次确认。
- **连续编辑与智能队列**：耗时任务期间仍可修改并提交配置；操作按顺序执行，同一分区尚未开始的旧提交会被最新配置替换。
- **免等待保存**：ZRAM / Loop Swap 支持「保存，重启生效」，只写配置、不执行 `swapoff`，下次开机按保存的配置直接应用。
- **管理器原生更新**：`module.prop` 提供标准 `updateJson`，APatch / KernelSU / Magisk 的模块页可直接检测新版本，并按 `zipUrl` 下载安装，无需 WebUI 再实现一套。
- **可复现构建**：`scripts/build.py` 生成权限正确、内容确定性的模块 zip，GitHub Actions 自动校验并发布。

## 兼容性

| 项目 | 支持范围 |
| --- | --- |
| Root 方案 | APatch（首选，原生 WebUI）、KernelSU（原生 WebUI）、Magisk（无内置 WebUI，配合 KsuWebUI / WebUI X / MMRL 打开） |
| 内核 | Linux 4.x / 5.x / 6.x；需要内核启用 `CONFIG_ZRAM` 才有 ZRAM 能力；缺少 `compact` 或 `mem_limit` 时 WebUI 自动禁用/隐藏对应项 |
| 架构 | arm64 / arm / x86_64 等，只要系统具备 `mkswap`、`swapon`、`swapoff`、`losetup` 等基础工具 |
| Android | 8.0+（API 26+，WebView 需支持 `async/await`）；Android 13 / 17 + 内核 4.19 真机实测通过 |

## 安装与升级

1. 从 [Releases](https://github.com/meehua/SwapLoom/releases) 下载 `swaploom-vX.Y.Z.zip`。
2. 在 APatch / KernelSU 管理器的「模块 → 安装」中刷入（Magisk 使用「从本地安装」）。
   也可以在拥有 root 的终端里执行（APatch）：`apd module install /path/to/swaploom-vX.Y.Z.zip`。
3. 安装脚本会按设备内存初始化 `/data/adb/swaploom/config.conf`，**重启后自动生效**。
4. 在管理器模块页打开 **WebUI** 调整参数，各分区的「应用」按钮会立即保存并生效。

> 升级模块直接刷入新 zip 即可：程序在 `/data/adb/modules/swaploom`，配置、交换文件和数据在 `/data/adb/swaploom`，升级不会丢配置与交换文件。

## WebUI

- **概览**：物理内存与全部 Swap 双摘要、ZRAM / Loop Swap 两张模块卡；其他来源 Swap 单独提示，不重复堆砌运行指标。
- **ZRAM**：当前运行状态、压缩比与实际占用；原始 / 压缩后数据、内存上限、same pages、已整理页等低频指标默认折叠；
  配置与手动维护分区展示，支持容量预设/滑块/输入、算法、优先级、`mem_limit`、还原 / 保存并应用 / 保存后重启生效。
- **Swap**：映射链路可视化（交换文件 → loop 设备 → 内核 Swap）、直接文件回退提醒；
  手动「停用」「删除交换文件」；配置表单（容量、优先级、还原 / 保存并应用 / 保存后重启生效）。
- **设置**：开机自动应用、`swappiness`、外观主题、模块与环境信息、内核能力探测、完整 Swap 诊断和运行日志。

破坏性操作（释放 ZRAM、停用 Loop Swap、删除交换文件）以及会触发 `swapoff` 的重配置都会先弹出确认并说明后果。
耗时的应用/重配置在后台执行：任务受理后立即显示「已开始」Toast，顶栏下方的状态条持续显示进度、用时与待执行数量；
完成后状态条消失并显示结果 Toast。期间可以切换页面、继续修改并提交其他配置；
操作会按提交顺序执行，同一分区尚未开始的旧配置任务会被最新提交替换，完成后自动刷新结果。
已启动的任务在重新打开 WebUI 后会接续显示；尚未开始的排队操作保存在当前页面中，请等队列清空后再关闭 WebUI。

如果只是想调整下次开机的配置，使用「保存，重启生效」即可：它不会 `swapoff`、不会重建当前设备，也不会打断正在使用的 Swap。
保存后若配置与运行状态不同，页面会显示提示；「开机自动应用」关闭时也会明确提醒重启不会自动应用。
横屏及竖屏下，任务状态条均位于顶栏下方并保留自身布局空间，不遮盖导航按钮或正文。

## 模块更新（由 root 管理器管理）

SwapLoom 不在 WebUI 里自己实现更新检测，而是遵循 Magisk / KernelSU / APatch 通用的模块更新约定：

- `module.prop` 声明 `updateJson=https://raw.githubusercontent.com/meehua/SwapLoom/main/update.json`；
- `update.json` 是标准更新清单：

  ```json
  {
    "version": "v1.0.0",
    "versionCode": 10000,
    "zipUrl": "https://github.com/meehua/SwapLoom/releases/download/v1.0.0/swaploom-v1.0.0.zip",
    "changelog": "https://github.com/meehua/SwapLoom/releases/download/v1.0.0/release-notes.md"
  }
  ```

  `changelog` 指向该版本 Release 的 `release-notes.md` 附件，只包含当前版本的变更说明（由 `CHANGELOG.md` 对应段落生成），
  不会把整份历史变更塞进更新弹窗；附件随 tag 固定，不会被后续版本的提交改写。

- 管理器读取已安装模块的 `versionCode`，与 `updateJson` 指向清单中的 `versionCode` 比较；远端更大时在模块页给出更新提示。
  用户确认后，由管理器下载 `zipUrl`、走标准模块安装流程并提示重启，升级不会影响 `/data/adb/swaploom` 的配置与交换文件。
- 检测频率与入口由管理器决定（手动刷新模块列表，或管理器自带的自动/定期检查）；安装前可展示 `changelog` 指向的更新日志，
  具体表现随管理器版本略有差异。
- WebUI 本身不发起任何网络请求，也不提供自动下载或静默安装。
- 设备需能访问 `raw.githubusercontent.com`（获取 `update.json`）与 `github.com`（下载 Release 包和 `release-notes.md`）；
  网络受限时更新检测会失败，可手动下载 Release zip 在管理器里刷入。
- 安装或更新模块后需按管理器提示重启；重启前模块目录带有 `update` 标记（`apd module list` 中 `update=true`），
  APatch 会跳过该模块的更新检查，这是管理器自身的行为。重启后标记清除，刷新模块页即可检测新版本。
- 仓库尚未创建或首个 Release 未发布时，管理器查询 `update.json` 会失败，这是预期行为。

## 工作原理与数据位置

持久化数据统一放在 **`/data/adb/swaploom/`**，与模块代码目录分离：

| 文件 | 作用 |
| --- | --- |
| `config.conf` | 持久化配置（开关、容量、算法、优先级、`mem_limit`、`swappiness`），权限 `0600` |
| `swapfile.img` | Loop Swap 交换文件（默认 2 GB，按 `/data` 可用空间自动取 1 GB / 2 GB 或关闭） |
| `loop.state` | 上次附着的 loop 设备记录，用于校验与清理 |
| `boot-status` | 最近一次开机/手动应用结果（WebUI 概览展示） |
| `swaploom.log` | 滚动运行日志（超过 256 KB 轮转，WebUI 读取最近 120 行） |
| `.lock.d/` | 原子目录锁（避免并发操作互相踩踏） |
| `job.state` / `job.out` / `job.err` | 最近一次后台耗时任务的状态与输出（用于 WebUI 轮询与排查） |

**为什么配置不会随模块升级丢失？**

- 模块管理器的「升级」会整体替换 `/data/adb/modules/<id>/`，所以代码、WebUI 都放在那里，而可变数据放在 `/data/adb/<id>/`；
- 配置采用 **临时文件 + `mv` 原子替换**，权限 `0600`；所有写入参数先校验再用，损坏或非法字段会被回退成安全默认值；
- 不同 root 方案都保证 `/data/adb` 在重启后保留，因此不依赖挂载镜像或 overlay 把配置文件「映射」到模块目录——
  这类挂载契约在各管理器/内核间行为并不一致，升级时也更容易出现旧文件覆盖新配置的问题。

**开机流程**（`service.sh` → `swaploom boot`，late_start 非阻塞执行）：
读取配置 → 写 `swappiness` → 应用 ZRAM（必要时重置设备，按目标参数 `mkswap` + `swapon -p`）
→ 应用 Loop Swap（容量相同则复用交换文件，`losetup -f` 附着 → `mkswap` + `swapon -p`；失败才回退直接文件）。

**ZRAM 重配置**会先 `swapoff` 再重置设备（优先写 `reset`，否则 `hot_remove` + `hot_add`）；
内存不足时可能失败，此时尽量保持原状态并返回原因。**释放**只清空 ZRAM 内容并重置设备，配置保持启用，再次应用或下次开机即可恢复。

## 关于手动压缩 / 释放与自动化的取舍

- 这两个操作定位为**低频维护工具**，只在 WebUI 手动触发：
  - **压缩整理**（`compact`）：在 ZRAM 长期运行、零散页较多时主动整理一次；收益有限且与内核版本相关，定时自动执行没有明显收益。
  - **释放**（`swapoff` + 重置）：把 ZRAM 里的数据换回内存，只有内存充足时才有意义；内存紧张时可能失败甚至触发 OOM，
    不适合自动、定时执行。
- 因此项目**不提供**定时自动压缩 / 自动释放，也不常驻后台守护进程；开机按配置应用（可关闭）已经覆盖了自动化需求。
- 如果你的内核不支持 `compact` 或 `mem_limit`，WebUI 会自动禁用对应按钮/输入并说明原因。

## 命令行

```sh
S=/data/adb/modules/swaploom/swaploom

sh $S api status                       # key=value 状态（WebUI 也通过它读取）
sh $S api zram_apply  <size_mb> <algo> <prio> <mem_limit_mb> <0|1> [dev]
sh $S api zram_save   <size_mb> <algo> <prio> <mem_limit_mb> <0|1> <dev>  # 仅保存，重启应用
sh $S api zram_compact                 # 手动压缩整理
sh $S api zram_release                 # 手动释放 ZRAM（swapoff + reset）
sh $S api loop_apply  <size_mb> <prio> <0|1>
sh $S api loop_save   <size_mb> <prio> <0|1>                         # 仅保存，重启应用
sh $S api loop_purge                   # 停用 Loop Swap 并删除交换文件
sh $S api settings_save <auto_apply 0|1> <swappiness 0-100>
sh $S api job_start <zram_apply|zram_compact|zram_release|loop_apply|loop_purge> [args...]
sh $S api job_status                   # 查询后台任务状态与结果

sh $S boot                             # 立即应用已保存配置
sh $S logs                             # 查看最近日志
sh $S init                             # 初始化配置（已有配置则保留）
```

所有 `api` 调用需要 root，成功返回 `ok=1`，失败返回 `ok=0` 与 `message=原因`。
`status`、`job_status` 与 `job_start` 快速返回、不占全局锁；实际写操作（包括后台 worker 内的操作）在全局锁内串行执行，
同一时间只允许一个后台耗时任务。WebUI 的耗时操作通过 `job_start` / `job_status` 执行，直接调用上面的同步 API 仍可用于脚本或排查。
模块本身不发起网络请求。

## 开发与测试

目录结构：

```
.
├── module.prop               # 模块元信息（id=swaploom，版本与图标）
├── customize.sh              # 安装时设置权限并初始化配置
├── service.sh                # late_start：开机自动应用
├── uninstall.sh              # 卸载清理
├── swaploom                  # 后端主程序（POSIX shell）
├── webroot/                  # WebUI（index.html / style.css / app.js / favicon.svg）
├── icon/icon.png             # 模块图标（由 assets/icon.svg 渲染）
├── assets/icon.svg           # 图标矢量源文件
├── scripts/
│   ├── build.py              # 校验元数据 + 生成确定性 zip 与发布说明
│   ├── playwright.mjs        # 测试/图标脚本共用的 Playwright 定位器
│   └── render-icon.mjs       # 渲染 icon/icon.png
├── tests/webui/              # 本地 WebUI 测试桩（stub.js / interact.mjs / shoot.mjs）
├── update.json               # root 管理器更新清单（version / versionCode / zipUrl / changelog）
├── CHANGELOG.md              # 版本变更记录（Release notes / release-notes.md 附件唯一来源）
├── AGENTS.md                 # 面向 AI / 协作者的仓库约束与操作指南
└── .github/workflows/release.yml
```

本地验证（Windows / macOS / Linux 通用，需要 Python 3 与 Node.js 18+）：

```bash
# 安装 WebUI 测试依赖（Playwright；已有环境可通过 NODE_PATH 复用）
npm install

# WebUI 交互回归与截图
npm run test:webui
npm run shots:webui          # 截图输出到 tests/webui/shots/（已 gitignore）

# 图标重新渲染（改了 assets/icon.svg 后）
npm run icon

# 构建并校验模块包（输出到 dist/，已 gitignore）
python scripts/build.py --tag v1.0.0
```

测试脚本默认寻找本机 Chrome / Edge / Chromium；也可用 `CHROME_PATH` 指定浏览器路径，或执行 `npx playwright install chromium` 使用 Playwright 自带浏览器。
`tests/webui/stub.js` 模拟 APatch 的 `ksu.exec` 桥接和后端应答，覆盖配置、释放、压缩、Loop 停用/删除、模态确认与主题流程。

## 发版流程

1. 同步更新三处元数据：
   - `module.prop`：`version=vX.Y.Z`、`versionCode=major*10000+minor*100+patch`（`updateJson` 保持不变）
   - `update.json`：`version`、`versionCode`、`zipUrl`（指向 `releases/download/vX.Y.Z/swaploom-vX.Y.Z.zip`）、`changelog`
   - `CHANGELOG.md`：新增 `## [vX.Y.Z] - YYYY-MM-DD` 段落
2. 本地校验并构建：

   ```bash
   python scripts/build.py --tag vX.Y.Z
   ```

3. 提交后打标签并推送：

   ```bash
   git add -A && git commit -m "chore(release): vX.Y.Z"
   git tag -a vX.Y.Z -m "SwapLoom vX.Y.Z"
   git push origin main --follow-tags
   ```

4. 推送 tag 后，GitHub Actions 的 **Release** 工作流会：做语法检查 → 运行 `build.py --tag` 校验版本/清单/变更日志 →
   构建 `swaploom-vX.Y.Z.zip`、`.sha256`、`release-notes.md` → 用 `gh release create` 发布 GitHub Release（附带 `update.json` 与 `release-notes.md`）。
5. 发布完成后，在 APatch / KernelSU / Magisk 模块页刷新，管理器读取 main 分支的 `update.json` 即可提示更新并下载安装。

首次上传到 GitHub 的步骤：

```bash
# 在 GitHub 创建空仓库 meehua/SwapLoom（不要勾选 README / .gitignore / License）
git remote add origin https://github.com/meehua/SwapLoom.git   # 已在本地仓库配置好，可省略
git push -u origin main
git push origin v1.0.0                                         # 触发首次 Release 工作流
```

## 注意事项

- **不要与其他 ZRAM / Swap 控制器（如 Scene 的 `scene_swap_controller`、其他 swap 模块）同时启用**，它们会互相 `swapoff` / 重置 ZRAM 造成冲突。
- 创建或回退交换文件会占用 `/data` 空间（默认 2 GB，创建时预留约 256 MB 余量）；空间不足时安装脚本会自动缩小或关闭 Loop Swap。
- 内存非常紧张时 `swapoff`（重配置、释放、停用）可能失败；失败不会破坏现有状态，先腾出内存再试。
  `swapoff` 必须真实回收已换出的页面，无法安全地“加速跳过”；不想等待时可改用「保存，重启生效」，它只保存配置，不改动当前 Swap。
- 改变 Loop Swap 容量/优先级或停用会先 `swapoff`；已换出页面较多时，内核可能需要数分钟才能把它们换回内存，
  期间任务在后台运行并在 WebUI 顶部显示进度，请等待完成且不要重启设备。
- 卸载模块会停用 Loop Swap、删除交换文件并清理 `/data/adb/swaploom`；ZRAM 不在卸载时强制停机，重启后由系统接管。
- Magisk 没有内置 WebUI 容器，可配合 KsuWebUI、WebUI X 或 MMRL 打开本模块的 `webroot/index.html`。

> AI生成
