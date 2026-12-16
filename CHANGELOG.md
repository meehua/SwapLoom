# Changelog

本项目的重要变更记录在此处。版本号与 Git tag（`vX.Y.Z`）保持一致，
`module.prop` 的 `versionCode` 按 `major*10000 + minor*100 + patch` 计算。

## [v1.0.2] - 2026-12-16

### Fixed

- 修复在已配置状态下修改配置并保存时 WebUI 长时间无响应的问题：`zram_apply`、`zram_compact`、
  `zram_release`、`loop_apply`、`loop_purge` 改为后台任务（`job_start` / `job_status`）。
  APatch 的 `ksu.exec` 是同步调用，现在会立即返回，页面顶部显示进度与已用时间，
  期间仍可切换页面、刷新状态，完成后自动刷新结果；重新打开 WebUI 会接续仍在运行的任务。
- `status` / `job_status` 查询不再占用全局操作锁；后台任务输出与状态写入数据目录（`0600`）。

## [v1.0.1] - 2026-12-16

### Removed

- 移除模块 Action 按钮（删除 `action.sh` 与 `module.prop` 中的 `actionIcon`）：
  APatch 执行时日志窗口会随脚本结束立即关闭，内容不可读；该动作只是重复开机自动应用，
  且与 WebUI 的应用/维护操作重叠，移除后避免误导。

## [v1.0.0] - 2026-12-16

### Added

- SwapLoom 模块（id `swaploom`）：统一管理 ZRAM 与 Swap，兼容 APatch / KernelSU / Magisk。
- Swap 优先映射到空闲 loop 设备，无可用 loop 或挂载失败时才回退直接交换文件，并在 WebUI 中明确标注。
- ZRAM 配置：容量、压缩算法、优先级、`mem_limit`，以及手动「压缩整理」与「释放」维护操作。
- 幂等应用与开机自动恢复（`service.sh`），配置、交换文件与日志独立保存在 `/data/adb/swaploom`。
- 离线 WebUI：概览 / ZRAM / Swap / 设置四页，自适应浅色与深色主题，危险操作二次确认。
- 管理器原生更新：`module.prop` 声明 `updateJson`，`update.json` 采用 Magisk / KernelSU / APatch 通用格式，
  由 root 管理器在模块页检测新版本并按 `zipUrl` 下载安装；`changelog` 指向该版本 Release 附带的
  `release-notes.md`（仅当前版本说明）。
- 发布工作流：推送 `v*` tag 后由 GitHub Actions 校验版本、生成可复现的模块 zip、发布说明与校验和。

### Security

- 配置与状态使用原子写入和 `0600` 权限；并发操作使用原子目录锁。
- 模块与 WebUI 不发起任何网络请求，更新检测与下载完全交由 root 管理器处理。
