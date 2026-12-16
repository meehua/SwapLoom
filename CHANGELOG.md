# Changelog

本项目的重要变更记录在此处。版本号与 Git tag（`vX.Y.Z`）保持一致，
`module.prop` 的 `versionCode` 按 `major*10000 + minor*100 + patch` 计算。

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
