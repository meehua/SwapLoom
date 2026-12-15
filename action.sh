#!/system/bin/sh
# Manager action button: immediately apply the saved configuration.
MODDIR=${0%/*}
sh "$MODDIR/swaploom" boot
_RC=$?
_STATE="${SWAPLOOM_DATA:-/data/adb/swaploom}/boot-status"
[ -f "$_STATE" ] && cat "$_STATE" 2>/dev/null
exit "$_RC"
