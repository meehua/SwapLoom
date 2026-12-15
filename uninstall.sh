#!/system/bin/sh
# Module removal: release active loop swap, remove swapfile and state directory.
MODDIR=${0%/*}
sh "$MODDIR/swaploom" uninstall
