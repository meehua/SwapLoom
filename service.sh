#!/system/bin/sh
# late_start service: apply saved ZRAM and Loop Swap configuration.
MODDIR=${0%/*}
sh "$MODDIR/swaploom" boot
