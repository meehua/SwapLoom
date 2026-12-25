// Local test stub simulating APatch's ksu.exec bridge + backend replies.
// Loaded through Playwright addInitScript. Scenario is read from ?scenario=...
(function () {
  'use strict';
  var MB = 1024 * 1024;
  var qs = {};
  try {
    (location.search || '').replace(/^\?/, '').split('&').forEach(function (p) {
      var kv = p.split('=');
      if (kv[0]) qs[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
    });
  } catch (e) {}
  var scenario = qs.scenario || 'full';
  var failNext = null;
  var job = null;
  var jobHold = 0;
  var JOB_ACTIONS = ['zram_apply', 'zram_compact', 'zram_release', 'loop_apply', 'loop_purge'];

  function parseOut(text) {
    var out = {};
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var i = line.indexOf('=');
      if (i > 0) out[line.slice(0, i)] = line.slice(i + 1);
    });
    return out;
  }

  var state = {
    version: 'v1.0.0', versionCode: 10000,
    auto: 1, swap: 100,
    zEnabled: scenario === 'empty' ? 0 : 1, zDev: 0, zSize: 6144, zAlgo: 'lz4', zPrio: 100, zMemLimit: 0,
    zRuntimeAlgo: 'lz4', zRuntimePrio: 100, zRuntimeMemLimit: 0,
    lEnabled: scenario === 'empty' ? 0 : 1, lSize: 2048, lPrio: 10, lRuntimePrio: 10,
    path: '/data/adb/swaploom/swapfile.img',
    zExists: scenario !== 'empty', zActive: scenario !== 'empty',
    zDisksize: 6144 * MB, zSwapUsed: scenario === 'empty' ? 0 : 1734 * MB,
    zOrig: 412 * MB, zCompr: 148 * MB, zMemUsed: 151 * MB, zMemMax: 204 * MB, zSame: 18211, zCompacted: 9216,
    zBacking: 'none',
    fileExists: scenario !== 'empty', fileBytes: 2048 * MB,
    lAttached: scenario === 'full', lActive: scenario !== 'empty',
    lMode: scenario === 'empty' ? 'none' : (scenario === 'full' ? 'loop' : 'direct'),
    lDev: scenario === 'full' ? '/dev/block/loop32' : '',
    lSwapUsed: scenario === 'empty' ? 0 : 386 * MB,
    runtimeSwap: scenario === 'empty' ? 60 : 100,
    bootStatus: scenario === 'empty' ? '' : 'OK · 12-16 11:42 · ZRAM 6144MB lz4 · Loop 2048MB',
    devices: 'zram0'
  };

  function statusKV() {
    var memTotal = 7822000, memAvail = 3140000, memFree = 1280000;
    var swapTotal = 0, swapFree = 0, swapCached = 0;
    var swaps = '';
    if (state.zActive) {
      var tot = state.zDisksize / 1024;
      swapTotal += tot; swapFree += tot - state.zSwapUsed / 1024; swapCached += 148 * 1024;
      swaps += '\/dev/block/zram0|partition|' + tot + '|' + (state.zSwapUsed / 1024) + '|' + state.zRuntimePrio + ';';
    }
    if (state.lActive) {
      swapTotal += 2048 * 1024; swapFree += 2048 * 1024 - state.lSwapUsed / 1024; swapCached += 0;
      var dev = state.lMode === 'loop' ? state.lDev : state.path;
      swaps += dev + '|file|' + (state.fileBytes / 1024) + '|' + (state.lSwapUsed / 1024) + '|' + state.lRuntimePrio + ';';
    }
    var out = {
      ok: 1, module_version: state.version, module_version_code: state.versionCode,
      framework: 'APatch', android: '13', kernel: '4.19.325-cip123-st12-perf+', arch: 'aarch64', device: 'M2105K81AC', uid: 0,
      data_dir: '/data/adb/swaploom',
      mem_total_kb: memTotal, mem_available_kb: memAvail, mem_free_kb: memFree,
      swap_total_kb: swapTotal, swap_free_kb: swapFree, swap_cached_kb: swapCached,
      runtime_swappiness: state.runtimeSwap,
      cfg_auto_apply: state.auto, cfg_swappiness: state.swap,
      cfg_zram_enabled: state.zEnabled, cfg_zram_dev: state.zDev, cfg_zram_size_mb: state.zSize, cfg_zram_algo: state.zAlgo,
      cfg_zram_priority: state.zPrio, cfg_zram_mem_limit_mb: state.zMemLimit,
      cfg_loop_enabled: state.lEnabled, cfg_loop_size_mb: state.lSize, cfg_loop_priority: state.lPrio, cfg_loop_path: state.path,
      cap_zram: 1, cap_zram_control: 1, cap_zram_compact: 1, cap_zram_mem_limit: 1, cap_loop: 1,
      zram_devices: state.devices, zram_dev: 0, zram_exists: state.zExists ? 1 : 0, zram_node: state.zExists ? '/dev/block/zram0' : '',
      zram_disksize_bytes: state.zExists ? state.zDisksize : 0, zram_algo: state.zExists ? state.zRuntimeAlgo : '',
      zram_algos: state.zExists ? 'lzo|lzo-rle|lz4|lz4hc|deflate|842|zstd' : '',
      zram_active: state.zActive ? 1 : 0,
      zram_swap_total_kb: state.zActive ? state.zDisksize / 1024 : 0,
      zram_swap_used_kb: state.zActive ? state.zSwapUsed / 1024 : 0,
      zram_swap_priority: state.zActive ? state.zRuntimePrio : -1,
      zram_orig_bytes: state.zExists ? state.zOrig : 0, zram_compr_bytes: state.zExists ? state.zCompr : 0,
      zram_mem_used_bytes: state.zExists ? state.zMemUsed : 0, zram_mem_limit_bytes: state.zExists ? state.zRuntimeMemLimit * MB : 0,
      zram_mem_used_max_bytes: state.zExists ? state.zMemMax : 0, zram_same_pages: state.zExists ? state.zSame : 0,
      zram_pages_compacted: state.zExists ? state.zCompacted : 0, zram_backing_dev: state.zBacking,
      loop_path: state.path, loop_file_exists: state.fileExists ? 1 : 0, loop_file_bytes: state.fileExists ? state.fileBytes : 0,
      loop_active: state.lActive ? 1 : 0, loop_mode: state.lMode, loop_device: state.lDev, loop_attached: state.lAttached ? 1 : 0,
      loop_swap_total_kb: state.lActive ? state.fileBytes / 1024 : 0, loop_swap_used_kb: state.lActive ? state.lSwapUsed / 1024 : 0,
      loop_swap_priority: state.lActive ? state.lRuntimePrio : -1,
      swaps: swaps, data_avail_kb: 72 * 1024 * 1024,
      boot_status: state.bootStatus, last_log: '[12-16 11:42:07] ZRAM 应用完成：6144MB lz4 prio=100'
    };
    var lines = [];
    Object.keys(out).forEach(function (k) { lines.push(k + '=' + out[k]); });
    return lines.join('\n');
  }

  var logs = [
    '[12-16 11:42:01] boot: 开始应用配置 (auto_apply=1)',
    '[12-16 11:42:02] swappiness: 60 -> 100',
    '[12-16 11:42:03] zram: reset /dev/block/zram0',
    '[12-16 11:42:03] zram: comp_algorithm=lz4 disksize=6442450944',
    '[12-16 11:42:04] zram: mkswap + swapon prio=100 OK',
    '[12-16 11:42:05] loop: 交换文件已存在，大小匹配 2147483648',
    '[12-16 11:42:05] loop: losetup -f -> /dev/block/loop32',
    '[12-16 11:42:06] loop: swapon /dev/block/loop32 prio=10 OK',
    '[12-16 11:42:07] ZRAM 应用完成：6144MB lz4 prio=100',
    '---',
    '[12-16 11:46:12] zram: compact 完成，pages_compacted=9216',
    '[12-16 11:46:40] status: 已刷新'
  ].join('\n');

  function reply(kv) {
    var lines = [];
    Object.keys(kv).forEach(function (k) { lines.push(k + '=' + kv[k]); });
    return lines.join('\n');
  }

  function runApiAction(act, args) {
    if (failNext === act) { failNext = null; return { code: 1, stdout: reply({ ok: 0, message: '模拟失败：' + act + ' 被拒绝' }), stderr: '' }; }
    if (act === 'status') return { code: 0, stdout: statusKV(), stderr: '' };
    if (act === 'zram_compact') {
      state.zCompacted += 2048;
      return { code: 0, stdout: reply({ ok: 1, message: 'ZRAM 压缩整理已完成' }), stderr: '' };
    }
    if (act === 'zram_release') {
      state.zActive = false; state.zDisksize = 0; state.zOrig = 0; state.zCompr = 0; state.zMemUsed = 0; state.zSame = 0; state.zSwapUsed = 0;
      return { code: 0, stdout: reply({ ok: 1, message: '已释放 zram0：数据已换回内存，设备已重置' }), stderr: '' };
    }
    if (act === 'loop_purge') {
      state.lActive = false; state.fileExists = false; state.lAttached = false; state.lMac = 0; state.lDev = ''; state.lSwapUsed = 0;
      return { code: 0, stdout: reply({ ok: 1, message: '已停止 Loop Swap 并删除交换文件' }), stderr: '' };
    }
    if (act === 'zram_save') {
      var zsaveSize = parseInt(args[0], 10), zsaveAlgo = args[1], zsavePrio = parseInt(args[2], 10), zsaveMem = parseInt(args[3], 10), zsaveEn = parseInt(args[4], 10);
      state.zEnabled = zsaveEn; state.zSize = zsaveSize; state.zAlgo = zsaveAlgo || state.zAlgo;
      state.zPrio = isFinite(zsavePrio) ? zsavePrio : state.zPrio; state.zMemLimit = isFinite(zsaveMem) ? zsaveMem : 0;
      return { code: 0, stdout: reply({ ok: 1, message: 'ZRAM 配置已保存，' + (state.auto ? '重启后自动应用' : '但开机自动应用已关闭') + '；当前运行状态未改动', restart_required: 1, auto_apply: state.auto }), stderr: '' };
    }
    if (act === 'zram_apply') {
      var size = parseInt(args[0], 10), algo = args[1], prio = parseInt(args[2], 10), mem = parseInt(args[3], 10), en = parseInt(args[4], 10);
      state.zEnabled = en; state.zSize = size; state.zAlgo = algo || state.zAlgo;
      state.zPrio = isFinite(prio) ? prio : state.zPrio; state.zMemLimit = isFinite(mem) ? mem : 0;
      if (en === 0) {
        state.zActive = false; state.zDisksize = 0; state.zSwapUsed = 0;
        return { code: 0, stdout: reply({ ok: 1, message: 'ZRAM 已停用' }), stderr: '' };
      }
      state.zRuntimeAlgo = state.zAlgo; state.zRuntimePrio = state.zPrio; state.zRuntimeMemLimit = state.zMemLimit;
      state.zDisksize = size * MB; state.zExists = true; state.zActive = true;
      return { code: 0, stdout: reply({ ok: 1, message: 'ZRAM 已应用：' + size + 'MB ' + state.zAlgo }), stderr: '' };
    }
    if (act === 'loop_save') {
      var lsaveSize = parseInt(args[0], 10), lsavePrio = parseInt(args[1], 10), lsaveEn = parseInt(args[2], 10);
      state.lEnabled = lsaveEn; state.lSize = lsaveSize;
      state.lPrio = isFinite(lsavePrio) ? lsavePrio : state.lPrio;
      return { code: 0, stdout: reply({ ok: 1, message: 'Loop Swap 配置已保存，' + (state.auto ? '重启后自动应用' : '但开机自动应用已关闭') + '；当前运行状态未改动', restart_required: 1, auto_apply: state.auto }), stderr: '' };
    }
    if (act === 'loop_apply') {
      var lsize = parseInt(args[0], 10), lprio = parseInt(args[1], 10), len = parseInt(args[2], 10);
      state.lEnabled = len; state.lSize = lsize; state.lPrio = isFinite(lprio) ? lprio : state.lPrio;
      if (len === 0) {
        state.lActive = false; state.lAttached = false; state.lDev = ''; state.lMode = 'none'; state.lSwapUsed = 0;
        return { code: 0, stdout: reply({ ok: 1, message: 'Loop Swap 已停用（交换文件保留）' }), stderr: '' };
      }
      state.lRuntimePrio = state.lPrio;
      state.lActive = true; state.fileExists = true; state.lAttached = true; state.lDev = '/dev/block/loop32'; state.lMode = 'loop'; state.fileBytes = lsize * MB;
      return { code: 0, stdout: reply({ ok: 1, message: 'Loop Swap 已应用：' + lsize + 'MB → /dev/block/loop32' }), stderr: '' };
    }
    if (act === 'settings_save') {
      state.auto = parseInt(args[0], 10); state.swap = parseInt(args[1], 10); state.runtimeSwap = state.swap;
      return { code: 0, stdout: reply({ ok: 1, message: '设置已保存' + (state.auto ? '，开机自动应用已开启' : '') }), stderr: '' };
    }
    return { code: 1, stdout: reply({ ok: 0, message: '未知操作: ' + act }), stderr: '' };
  }

  function handle(cmd) {
    var m = /api\s+([a-z_]+)(?:\s+(.*))?$/.exec(cmd);
    if (/swaploom\s+logs\s*$/.test(cmd)) {
      return { code: 0, stdout: logs, stderr: '' };
    }
    if (!m) return { code: 1, stdout: '', stderr: 'unknown command' };
    var act = m[1];
    var args = (m[2] || '').trim().split(/\s+/).filter(Boolean);

    if (act === 'job_start') {
      var jobAct = args[0] || '';
      if (JOB_ACTIONS.indexOf(jobAct) < 0) {
        return { code: 1, stdout: reply({ ok: 0, message: '不支持的后台操作: ' + (jobAct || '空') }), stderr: '' };
      }
      if (job && job.state === 'running') {
        return { code: 1, stdout: reply({ ok: 0, message: '另一个耗时操作正在进行，请等待完成' }), stderr: '' };
      }
      var started = Math.floor(Date.now() / 1000);
      job = { action: jobAct, args: args.slice(1), state: 'running', startedAt: started, hold: jobHold, ok: 0, message: '', rc: 0 };
      return { code: 0, stdout: reply({ ok: 1, message: '已开始处理', job_state: 'running', job_action: jobAct, job_started: started }), stderr: '' };
    }

    if (act === 'job_status') {
      if (!job) return { code: 0, stdout: reply({ ok: 1, message: '当前没有后台任务', job_state: 'idle' }), stderr: '' };
      if (job.state === 'running') {
        if (job.hold > 0) {
          job.hold--;
          return { code: 0, stdout: reply({
            ok: 1, message: '正在处理…', job_state: 'running', job_ok: 0,
            job_action: job.action, job_started: job.startedAt, job_elapsed: 1
          }), stderr: '' };
        }
        var res = runApiAction(job.action, job.args);
        var kv = parseOut(res.stdout);
        var ok = res.code === 0 && kv.ok === '1';
        job.state = ok ? 'success' : 'error';
        job.ok = ok ? 1 : 0;
        job.rc = res.code;
        job.message = kv.message || res.stderr || (ok ? '操作完成' : '操作失败');
      }
      return { code: 0, stdout: reply({
        ok: 1, message: job.message, job_state: job.state, job_ok: job.ok,
        job_action: job.action, job_started: job.startedAt, job_finished: job.startedAt + 1,
        job_elapsed: 1, job_rc: job.rc
      }), stderr: '' };
    }

    return runApiAction(act, args);
  }

  window.ksu = {
    exec: function (cmd, optionsJson, callbackName) {
      setTimeout(function () {
        var res;
        try { res = handle(String(cmd)); } catch (e) { res = { code: 1, stdout: '', stderr: String(e) }; }
        var cb = window[callbackName];
        if (typeof cb === 'function') cb(res.code, res.stdout, res.stderr);
      }, qs.fast ? 5 : 80);
      return undefined;
    },
    toast: function (msg) { console.log('[ksu.toast]', msg); }
  };
  window.__stub = {
    failNext: function (a) { failNext = a; },
    holdJob: function (n) { jobHold = n; },
    state: state
  };
})();
