#!/system/bin/sh
# SwapLoom installer customization (APatch / KernelSU / Magisk).
# The webroot directory is intentionally left untouched: managers apply its
# permissions and SELinux context automatically.

[ -n "$MODPATH" ] || MODPATH=${0%/*}

command -v ui_print >/dev/null 2>&1 || ui_print() { printf '%s\n' "$1"; }
if ! command -v set_perm >/dev/null 2>&1; then
    set_perm() {
        chown "$2:$3" "$1" 2>/dev/null
        chmod "$4" "$1" 2>/dev/null
    }
fi

ui_print "- 安装 SwapLoom：ZRAM & Loop Swap 管理器"
ui_print "- 目标环境：Android API ${API:-?} / ${ARCH:-?}，内核 $(uname -r 2>/dev/null)"

for _f in swaploom service.sh action.sh uninstall.sh customize.sh; do
    [ -f "$MODPATH/$_f" ] && set_perm "$MODPATH/$_f" 0 0 0755
done
[ -f "$MODPATH/module.prop" ] && set_perm "$MODPATH/module.prop" 0 0 0644

_OUT=$(sh "$MODPATH/swaploom" init 2>&1)
_RC=$?
if [ "$_RC" -eq 0 ]; then
    ui_print "  $_OUT"
else
    ui_print "  ! 初始化配置失败：$_OUT"
fi

ui_print "- 配置与交换文件保存在 /data/adb/swaploom（模块升级不丢失）"
ui_print "- 请勿同时启用其他 ZRAM / Swap 控制器，避免相互覆盖"
ui_print "- 重启后自动生效；在模块页打开 WebUI 可随时调整"
