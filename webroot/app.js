(function () {
  'use strict';

  var CMD = 'sh /data/adb/modules/swaploom/swaploom';
  var MB = 1024 * 1024;
  var TABS = ['overview', 'zram', 'loop', 'settings'];
  var TAB_TITLES = { overview: '概览', zram: 'ZRAM', loop: 'Swap', settings: '设置' };
  var LS_THEME = 'swaploom.theme';
  var DEFAULT_LOOP_PATH = '/data/adb/swaploom/swapfile.img';

  var ALGO_HELP = {
    lz4: 'lz4：速度快、压缩比均衡，移动设备默认推荐。',
    zstd: 'zstd：压缩比更高，可换出更多内容，但 CPU 开销更大。',
    'lzo-rle': 'lzo-rle：老内核常见算法，速度快，压缩比一般。',
    lzo: 'lzo：兼容性最好，压缩比相对较低。',
    lz4hc: 'lz4hc：更高压缩比，但压缩速度较慢。',
    deflate: 'deflate：压缩比高，压缩速度较慢。',
    '842': '842：可使用硬件加速的压缩算法，取决于 SoC 与内核支持。',
    lzo1x: 'lzo1x：早期 LZO 变体，兼容老内核。'
  };

  // ---------------------------------------------------------------------------
  // DOM / formatting helpers
  // ---------------------------------------------------------------------------

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function toStr(v) { return v === undefined || v === null ? '' : String(v); }
  function num(v, fallback) {
    var n = Number(v);
    return isFinite(n) ? n : (fallback === undefined ? 0 : fallback);
  }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function trimFixed(n, digits) {
    var s = Number(n).toFixed(digits);
    return s.replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
  }
  function fmtBytes(bytes) {
    var b = Math.max(0, Number(bytes) || 0);
    if (b >= 1024 * 1024 * 1024) return trimFixed(b / (1024 * 1024 * 1024), 2) + ' GB';
    if (b >= 1024 * 1024) return trimFixed(b / (1024 * 1024), 1) + ' MB';
    if (b >= 1024) return trimFixed(b / 1024, 0) + ' KB';
    return Math.round(b) + ' B';
  }
  function fmtBytesFromKb(kb) { return fmtBytes(num(kb) * 1024); }
  function fmtInt(n) {
    var v = Math.round(Math.abs(Number(n) || 0));
    return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function fmtPct(p) {
    var v = Math.max(0, Number(p) || 0);
    if (v > 0 && v < 0.1) return '<0.1%';
    return trimFixed(v, 1) + '%';
  }
  function shortKernel(kernel) {
    var m = /^(\d+\.\d+)/.exec(String(kernel || ''));
    return m ? m[1] : String(kernel || '—');
  }
  function parseStrictInt(value) {
    var s = String(value === undefined || value === null ? '' : value).trim();
    if (!/^\d{1,6}$/.test(s)) return NaN;
    return parseInt(s, 10);
  }
  function parseKV(text) {
    var out = {};
    String(text || '').split(/\r?\n/).forEach(function (line) {
      line = line.replace(/\r$/, '');
      if (!line) return;
      var i = line.indexOf('=');
      if (i > 0) out[line.slice(0, i)] = line.slice(i + 1);
    });
    return out;
  }
  function lastLines(text) {
    return String(text || '').trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' ');
  }
  function setDisabled(sel, flag) {
    $$(sel).forEach(function (el) { el.disabled = !!flag; });
  }
  function setPill(el, info) {
    if (!el) return;
    el.className = 'pill ' + (info.cls || 'neutral');
    el.innerHTML = '<i class="dot"></i>' + esc(info.label);
  }

  // ---------------------------------------------------------------------------
  // WebUI bridge (APatch / KernelSU ksu, kernelsu SDK, WebUI X)
  // ---------------------------------------------------------------------------

  var bridge = null;
  var cbSeq = 0;

  function initBridge() {
    var ksu = window.ksu;
    if (ksu && typeof ksu.exec === 'function') {
      return {
        label: 'ksu · Root WebUI',
        shortLabel: 'ksu 桥接',
        exec: function (cmd, timeout) {
          return new Promise(function (resolve) {
            var settled = false;
            var name = '__swaploom_cb_' + (++cbSeq);
            var timer = setTimeout(function () {
              finish({ code: 124, stdout: '', stderr: 'timeout' });
            }, timeout || 45000);
            function cleanup() {
              clearTimeout(timer);
              try { delete window[name]; } catch (e) { window[name] = undefined; }
            }
            function finish(res) {
              if (settled) return;
              settled = true;
              cleanup();
              resolve(res);
            }
            window[name] = function (code, stdout, stderr) {
              finish({ code: num(code, 0), stdout: toStr(stdout), stderr: toStr(stderr) });
            };
            try {
              var ret = ksu.exec(cmd, '{}', name);
              if (typeof ret === 'string') {
                finish({ code: 0, stdout: ret, stderr: '' });
              } else if (ret && typeof ret.then === 'function') {
                ret.then(function (r) {
                  if (typeof r === 'string') finish({ code: 0, stdout: r, stderr: '' });
                  else if (r && typeof r === 'object') finish({ code: num(r.code !== undefined ? r.code : r.errno, 0), stdout: toStr(r.stdout), stderr: toStr(r.stderr) });
                  else finish({ code: 1, stdout: '', stderr: '无效的桥接返回值' });
                }).catch(function (e) {
                  finish({ code: 1, stdout: '', stderr: String((e && e.message) || e) });
                });
              }
              // Otherwise a callback is expected through the javascript: bridge.
            } catch (e) {
              finish({ code: 127, stdout: '', stderr: String((e && e.message) || e) });
            }
          });
        }
      };
    }

    var k = window.kernelsu;
    if (k && typeof k.exec === 'function') {
      return {
        label: 'kernelsu · SDK',
        shortLabel: 'kernelsu SDK',
        exec: function (cmd, timeout) {
          return new Promise(function (resolve) {
            var settled = false;
            var timer = setTimeout(function () { finish({ code: 124, stdout: '', stderr: 'timeout' }); }, timeout || 45000);
            function finish(res) {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              resolve(res);
            }
            try {
              Promise.resolve(k.exec(cmd)).then(function (r) {
                if (typeof r === 'string') finish({ code: 0, stdout: r, stderr: '' });
                else if (r && typeof r === 'object') finish({ code: num(r.code !== undefined ? r.code : r.errno, 0), stdout: toStr(r.stdout), stderr: toStr(r.stderr) });
                else finish({ code: 1, stdout: '', stderr: '无效的桥接返回值' });
              }).catch(function (e) {
                finish({ code: 1, stdout: '', stderr: String((e && e.message) || e) });
              });
            } catch (e) {
              finish({ code: 127, stdout: '', stderr: String((e && e.message) || e) });
            }
          });
        }
      };
    }

    return null;
  }

  async function apiCall(action, args, timeout) {
    if (!bridge) throw new Error('未检测到 Root WebUI 桥接');
    var safe = (args || []).map(function (a) {
      var s = String(a);
      if (!/^[A-Za-z0-9_.-]+$/.test(s)) throw new Error('参数包含非法字符');
      return s;
    });
    var cmd = CMD + ' api ' + action + (safe.length ? ' ' + safe.join(' ') : '');
    var res = await bridge.exec(cmd, timeout || 45000);
    if (res.code === 124) throw new Error('操作超时：命令可能仍在后台执行，稍后刷新查看结果');
    var kv = parseKV(res.stdout);
    if (kv.ok !== '1') {
      var msg = kv.message || lastLines(res.stderr) || lastLines(res.stdout) || ('命令执行失败（退出码 ' + res.code + '）');
      throw new Error(msg);
    }
    return kv;
  }

  // ---------------------------------------------------------------------------
  // State / model
  // ---------------------------------------------------------------------------

  var S = {
    kv: null, raw: null, model: null,
    tab: 'overview',
    busy: false,
    job: null,
    jobChecked: false,
    everLoaded: false,
    dirty: { zram: false, loop: false, settings: false },
    zramAlgo: 'lz4',
    logsLoadedAt: 0,
    logsLoading: false,
    timer: null,
    statusReqId: 0,
    themePref: 'auto'
  };

  function parseSwaps(raw) {
    var items = [];
    String(raw || '').split(';').forEach(function (part) {
      if (!part) return;
      var f = part.split('|');
      if (f.length < 5) return;
      items.push({
        dev: f[0],
        type: f[1],
        size: num(f[2]) * 1024,
        used: num(f[3]) * 1024,
        prio: num(f[4])
      });
    });
    return items;
  }

  function buildModel(kv) {
    var m = {
      kv: kv,
      version: kv.module_version || 'unknown',
      versionCode: kv.module_version_code || '0',
      framework: kv.framework || 'Unknown',
      android: kv.android || 'unknown',
      kernel: kv.kernel || 'unknown',
      arch: kv.arch || 'unknown',
      device: kv.device || 'unknown',
      uid: num(kv.uid, -1),
      dataDir: kv.data_dir || '/data/adb/swaploom',
      ramMb: num(kv.mem_total_kb) / 1024,
      memTotal: num(kv.mem_total_kb) * 1024,
      memAvail: num(kv.mem_available_kb) * 1024,
      memFree: num(kv.mem_free_kb) * 1024,
      swapTotal: num(kv.swap_total_kb) * 1024,
      swapFree: num(kv.swap_free_kb) * 1024,
      swapCached: num(kv.swap_cached_kb) * 1024,
      runtimeSwappiness: num(kv.runtime_swappiness, -1),
      cfg: {
        autoApply: num(kv.cfg_auto_apply),
        swappiness: num(kv.cfg_swappiness, 100),
        zramEnabled: num(kv.cfg_zram_enabled),
        zramDev: num(kv.cfg_zram_dev),
        zramSize: num(kv.cfg_zram_size_mb),
        zramAlgo: kv.cfg_zram_algo || 'lz4',
        zramPriority: num(kv.cfg_zram_priority),
        zramMemLimit: num(kv.cfg_zram_mem_limit_mb),
        loopEnabled: num(kv.cfg_loop_enabled),
        loopSize: num(kv.cfg_loop_size_mb),
        loopPriority: num(kv.cfg_loop_priority),
        path: kv.cfg_loop_path || DEFAULT_LOOP_PATH
      },
      caps: {
        zram: kv.cap_zram === '1',
        zramControl: kv.cap_zram_control === '1',
        compact: kv.cap_zram_compact === '1',
        memLimit: kv.cap_zram_mem_limit === '1',
        loop: kv.cap_loop === '1'
      },
      zram: {
        dev: num(kv.zram_dev),
        exists: kv.zram_exists === '1',
        node: kv.zram_node || '',
        disksize: num(kv.zram_disksize_bytes),
        algo: kv.zram_algo || '',
        algos: String(kv.zram_algos || '').split('|').filter(Boolean),
        active: kv.zram_active === '1',
        swapTotal: num(kv.zram_swap_total_kb) * 1024,
        swapUsed: num(kv.zram_swap_used_kb) * 1024,
        swapPrio: num(kv.zram_swap_priority, -1),
        orig: num(kv.zram_orig_bytes),
        compr: num(kv.zram_compr_bytes),
        memUsed: num(kv.zram_mem_used_bytes),
        memLimit: num(kv.zram_mem_limit_bytes),
        memMax: num(kv.zram_mem_used_max_bytes),
        samePages: num(kv.zram_same_pages),
        compacted: num(kv.zram_pages_compacted),
        backing: kv.zram_backing_dev || 'none'
      },
      loop: {
        path: kv.loop_path || DEFAULT_LOOP_PATH,
        fileExists: kv.loop_file_exists === '1',
        fileBytes: num(kv.loop_file_bytes),
        active: kv.loop_active === '1',
        mode: (kv.loop_mode === 'loop' || kv.loop_mode === 'direct') ? kv.loop_mode : 'none',
        device: kv.loop_device || '',
        attached: kv.loop_attached === '1',
        swapTotal: num(kv.loop_swap_total_kb) * 1024,
        swapUsed: num(kv.loop_swap_used_kb) * 1024,
        swapPrio: num(kv.loop_swap_priority, -1)
      },
      swaps: parseSwaps(kv.swaps),
      dataAvail: num(kv.data_avail_kb) * 1024,
      bootStatus: kv.boot_status || '',
      lastLog: kv.last_log || '',
      devices: String(kv.zram_devices || '').split('|').filter(Boolean)
    };
    m.memUsed = Math.max(0, m.memTotal - m.memAvail);

    m.swaps.forEach(function (s) {
      var base = s.dev.split('/').pop();
      if (/^zram\d+$/.test(base)) s.kind = 'zram';
      else if (/^loop\d+$/.test(base) || s.dev === m.loop.path) s.kind = 'loop';
      else s.kind = 'other';
      s.base = base;
      s.managed = (s.kind === 'zram' && base === 'zram' + m.zram.dev) ||
        (s.kind === 'loop' && ((m.loop.device && s.dev === m.loop.device) || s.dev === m.loop.path));
    });
    return m;
  }

  function zramStatus(m) {
    if (!m.zram.exists) return { label: m.cfg.zramEnabled ? '等待创建' : '已停用', cls: 'neutral' };
    if (m.zram.active) return { label: '运行中', cls: 'success' };
    if (m.zram.disksize > 0) return { label: '未挂载', cls: 'warn' };
    return { label: m.cfg.zramEnabled ? '已释放' : '已停用', cls: 'neutral' };
  }

  function loopStatus(m) {
    if (m.loop.active && m.loop.mode === 'loop') return { label: 'Loop 映射', cls: 'info' };
    if (m.loop.active && m.loop.mode === 'direct') return { label: '直接文件回退', cls: 'warn' };
    if (m.loop.attached) return { label: '已挂载未启用', cls: 'warn' };
    if (m.loop.fileExists) return { label: '已停用', cls: 'neutral' };
    return { label: m.cfg.loopEnabled ? '待创建' : '已停用', cls: 'neutral' };
  }

  // ---------------------------------------------------------------------------
  // Theme
  // ---------------------------------------------------------------------------

  var darkMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function readThemePref() {
    try {
      var v = localStorage.getItem(LS_THEME);
      return (v === 'light' || v === 'dark' || v === 'auto') ? v : 'auto';
    } catch (e) { return 'auto'; }
  }
  function applyTheme() {
    S.themePref = readThemePref();
    var dark = S.themePref === 'dark' || (S.themePref === 'auto' && darkMedia && darkMedia.matches);
    var eff = dark ? 'dark' : 'light';
    document.documentElement.dataset.theme = eff;
    var meta = $('#themeColorMeta');
    if (meta) meta.setAttribute('content', dark ? '#070d0b' : '#edf1ec');
    var use = $('#themeToggleIcon');
    if (use) use.setAttribute('href', dark ? '#i-sun' : '#i-moon');
    var tb = $('#themeToggle');
    if (tb) {
      var label = dark ? '切换到浅色主题' : '切换到深色主题';
      tb.setAttribute('aria-label', label);
      tb.setAttribute('title', label);
    }
    $$('#themeSeg [data-theme-choice]').forEach(function (btn) {
      var sel = btn.dataset.themeChoice === S.themePref;
      btn.classList.toggle('is-selected', sel);
      btn.setAttribute('aria-pressed', sel ? 'true' : 'false');
    });
    var help = $('#themeHelp');
    if (help) {
      if (S.themePref === 'auto') help.textContent = '跟随系统：当前为' + (dark ? '深色' : '浅色') + '模式。';
      else help.textContent = '已固定为' + (dark ? '深色' : '浅色') + '模式。';
    }
  }
  function setThemePref(pref) {
    try { localStorage.setItem(LS_THEME, pref); } catch (e) { /* ignore */ }
    applyTheme();
  }

  // ---------------------------------------------------------------------------
  // Toasts / confirm dialog
  // ---------------------------------------------------------------------------

  function toast(message, type, duration) {
    var wrap = $('#toasts');
    if (!wrap) return;
    type = type || 'info';
    var icon = type === 'success' ? 'i-check' : (type === 'error' || type === 'warn') ? 'i-alert' : 'i-info';
    while (wrap.children.length >= 4) wrap.removeChild(wrap.firstChild);
    var el = document.createElement('div');
    el.className = 'toast ' + type;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.innerHTML = '<svg class="icon"><use href="#' + icon + '"></use></svg>' +
      '<div class="toast-text"></div>' +
      '<button class="toast-close" type="button" aria-label="关闭提示"><svg class="icon"><use href="#i-x"></use></svg></button>';
    $('.toast-text', el).textContent = String(message || '');
    var timer = null;
    function dismiss() {
      if (timer) clearTimeout(timer);
      if (!el.parentNode) return;
      el.classList.add('is-leaving');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 240);
    }
    $('.toast-close', el).addEventListener('click', dismiss);
    wrap.appendChild(el);
    timer = setTimeout(dismiss, duration || (type === 'error' ? 6500 : 3800));
  }

  var modalState = null;
  var modalTimer = null;
  var modalLastFocus = null;

  function confirmDialog(opts) {
    return new Promise(function (resolve) {
      var backdrop = $('#modalBackdrop');
      if (modalState) {
        var prev = modalState;
        modalState = null;
        prev.resolve(false);
      }
      if (modalTimer) { clearTimeout(modalTimer); modalTimer = null; }
      modalState = { resolve: resolve };
      modalLastFocus = document.activeElement;

      $('#modalTitle').textContent = opts.title || '确认操作';
      $('#modalMessage').textContent = opts.message || '';
      var detail = $('#modalDetail');
      if (opts.detail) { detail.textContent = opts.detail; detail.hidden = false; }
      else { detail.hidden = true; detail.textContent = ''; }

      var danger = opts.tone === 'danger';
      var icon = $('#modalIcon');
      icon.className = 'modal-icon' + (danger ? ' danger' : (opts.tone === 'primary' ? '' : ''));
      icon.innerHTML = '<svg class="icon"><use href="#' + (danger ? 'i-alert' : 'i-info') + '"></use></svg>';
      var confirmBtn = $('#modalConfirm');
      confirmBtn.textContent = opts.confirmText || '确认';
      confirmBtn.className = 'btn ' + (danger ? 'danger' : 'primary');
      $('#modalCancel').textContent = opts.cancelText || '取消';

      backdrop.hidden = false;
      requestAnimationFrame(function () { backdrop.classList.add('is-open'); });
      setTimeout(function () {
        try { $('#modalCancel').focus({ preventScroll: true }); } catch (e) { $('#modalCancel').focus(); }
      }, 40);
    });
  }

  function settleModal(result) {
    var state = modalState;
    modalState = null;
    var backdrop = $('#modalBackdrop');
    backdrop.classList.remove('is-open');
    if (modalTimer) clearTimeout(modalTimer);
    modalTimer = setTimeout(function () {
      if (!modalState) backdrop.hidden = true;
    }, 220);
    if (state) state.resolve(result);
    if (modalLastFocus && modalLastFocus.focus) {
      var target = modalLastFocus;
      setTimeout(function () { try { target.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }, 30);
    }
  }

  // ---------------------------------------------------------------------------
  // Boot screen / tabs
  // ---------------------------------------------------------------------------

  function showBootLoading(message) {
    var el = $('#bootScreen');
    el.hidden = false;
    el.classList.remove('is-done', 'is-error');
    $('#bootTitle').textContent = message || '正在连接 SwapLoom…';
    $('#bootSub').textContent = '通过 Root WebUI 读取内核状态';
    $('#bootRetry').hidden = true;
    var use = $('.boot-logo use');
    if (use) use.setAttribute('href', '#i-layers');
  }
  function hideBoot() {
    var el = $('#bootScreen');
    if (!el || el.hidden || el.classList.contains('is-done')) return;
    el.classList.remove('is-error');
    el.classList.add('is-done');
    setTimeout(function () { if (el.classList.contains('is-done')) el.hidden = true; }, 360);
  }
  function showBootError(title, sub, canRetry) {
    var el = $('#bootScreen');
    el.hidden = false;
    el.classList.remove('is-done');
    el.classList.add('is-error');
    $('#bootTitle').textContent = title;
    $('#bootSub').textContent = sub;
    $('#bootRetry').hidden = !canRetry;
    var use = $('.boot-logo use');
    if (use) use.setAttribute('href', canRetry ? '#i-alert' : '#i-info');
  }

  function tabFromHash() {
    var h = String(location.hash || '').replace(/^#/, '');
    return TABS.indexOf(h) >= 0 ? h : 'overview';
  }

  function switchTab(tab, opts) {
    opts = opts || {};
    if (TABS.indexOf(tab) < 0) tab = 'overview';
    S.tab = tab;
    $$('.view').forEach(function (v) {
      var active = v.dataset.view === tab;
      v.classList.toggle('is-active', active);
      v.hidden = !active;
    });
    $$('.tab, .dock-item').forEach(function (btn) {
      var active = btn.dataset.tab === tab;
      btn.classList.toggle('is-active', active);
      if (active) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
    });
    document.title = 'SwapLoom · ' + (TAB_TITLES[tab] || tab);
    if (opts.updateHash !== false) {
      try { history.replaceState(null, '', '#' + tab); } catch (e) { /* file:// on old WebView */ }
    }
    if (!opts.noScroll) {
      try { window.scrollTo({ top: 0, behavior: opts.instant ? 'auto' : 'smooth' }); }
      catch (e) { window.scrollTo(0, 0); }
    }
    if (tab === 'settings' && (!S.logsLoadedAt || Date.now() - S.logsLoadedAt > 15000)) loadLogs();
  }

  // ---------------------------------------------------------------------------
  // Overview rendering
  // ---------------------------------------------------------------------------

  function statusBadge(info) {
    return '<span class="pill ' + info.cls + '"><i class="dot"></i>' + esc(info.label) + '</span>';
  }

  function swapRowHtml(s, m) {
    var ico = s.kind === 'zram' ? 'i-layers' : s.kind === 'loop' ? 'i-loop' : 'i-hard-drive';
    var tag = s.kind === 'zram' ? 'ZRAM' : s.kind === 'loop' ? 'LOOP' : 'SWAP';
    var fill = s.kind === 'zram' ? 'teal' : s.kind === 'loop' ? 'blue' : '';
    var type = s.type === 'partition' ? '分区' : s.type === 'file' ? '文件' : (s.type || '—');
    var sub = s.managed ? '由 SwapLoom 管理' : '内核现有 / 其他来源';
    var pct = s.size > 0 ? clamp(s.used / s.size * 100, 0, 100) : 0;
    return '<div class="swap-row">' +
      '<div class="swap-dev"><span class="swap-ico ' + s.kind + '"><svg class="icon"><use href="#' + ico + '"></use></svg></span>' +
      '<div class="swap-name"><b><span class="swap-path">' + esc(s.dev) + '</span><span class="mini-tag ' + s.kind + '">' + tag + '</span></b><small>' + esc(sub) + '</small></div></div>' +
      '<div class="swap-type">' + esc(type) + '</div>' +
      '<div class="swap-size"><b>' + esc(fmtBytes(s.used)) + '</b><small>/ ' + esc(fmtBytes(s.size)) + ' · ' + esc(fmtPct(pct)) + '</small>' +
      '<div class="bar"><span class="bar-fill ' + fill + '" style="width:' + pct.toFixed(1) + '%"></span></div></div>' +
      '<div class="swap-prio"><span class="prio-chip">P' + esc(s.prio) + '</span></div>' +
      '</div>';
  }

  function renderOverview() {
    var m = S.model;
    if (!m) return;
    var z = m.zram, lp = m.loop;
    var usedPct = m.memTotal > 0 ? clamp(m.memUsed / m.memTotal * 100, 0, 100) : 0;
    var C = 2 * Math.PI * 64;
    var dash = C * usedPct / 100;

    var groups = { zram: { size: 0, used: 0 }, loop: { size: 0, used: 0 }, other: { size: 0, used: 0 } };
    m.swaps.forEach(function (s) {
      var g = groups[s.kind] || groups.other;
      g.size += s.size; g.used += s.used;
    });
    var allSize = groups.zram.size + groups.loop.size + groups.other.size;
    var allUsed = groups.zram.used + groups.loop.used + groups.other.used;
    var swapPct = allSize > 0 ? clamp(allUsed / allSize * 100, 0, 100) : 0;

    var segZ = allSize > 0 ? groups.zram.used / allSize * 100 : 0;
    var segL = allSize > 0 ? groups.loop.used / allSize * 100 : 0;
    var segO = allSize > 0 ? groups.other.used / allSize * 100 : 0;

    var legend = '';
    if (allSize <= 0) {
      legend = '<div class="swap-empty">尚未启用交换空间。可在 ZRAM 或 SWAP 页完成配置，启用后这里会显示各区域的占用。</div>';
    } else {
      [['zram', 'ZRAM'], ['loop', 'Loop Swap']].forEach(function (pair) {
        var k = pair[0], g = groups[k];
        legend += '<div class="legend-row"><span class="legend-dot ' + k + '"></span><span class="name">' + pair[1] + '</span>' +
          '<span class="vals"><b>' + esc(fmtBytes(g.used)) + '</b> / ' + esc(fmtBytes(g.size)) + '</span></div>';
      });
      if (groups.other.size > 0) {
        legend += '<div class="legend-row"><span class="legend-dot other"></span><span class="name">其他 Swap</span>' +
          '<span class="vals"><b>' + esc(fmtBytes(groups.other.used)) + '</b> / ' + esc(fmtBytes(groups.other.size)) + '</span></div>';
      }
    }

    var zs = zramStatus(m), ls = loopStatus(m);
    var zActive = z.active;
    var zUsedBase = zActive ? z.swapUsed : 0;
    var zTotalBase = zActive ? z.swapTotal : 0;
    var zPct = zTotalBase > 0 ? clamp(zUsedBase / zTotalBase * 100, 0, 100) : 0;
    var zStatsReady = z.exists && z.orig > 0;
    var zRatio = (z.orig > 0 && z.compr > 0) ? trimFixed(z.orig / z.compr, 2) + '×' : '—';
    var zSaved = zStatsReady ? fmtBytes(Math.max(0, z.orig - z.memUsed)) : '—';
    var zMem = zStatsReady ? fmtBytes(z.memUsed) : '—';
    var canCompact = m.caps.compact && z.exists && z.disksize > 0;

    var lUsed = lp.active ? lp.swapUsed : 0;
    var lTotal = lp.active ? lp.swapTotal : (lp.fileExists ? lp.fileBytes : 0);
    var lPct = lTotal > 0 ? clamp(lUsed / lTotal * 100, 0, 100) : 0;
    var lMode = lp.active ? (lp.mode === 'loop' ? 'Loop 映射' : '直接文件') : '—';
    var lDev = lp.device ? lp.device.split('/').pop() : (lp.active && lp.mode === 'direct' ? '直接文件' : '—');
    var lPrio = lp.active ? String(lp.swapPrio) : '—';

    var bootAlert = '';
    if (m.bootStatus && /^失败/.test(m.bootStatus)) {
      bootAlert = '<div class="alert warn overview-alert" role="alert">' +
        '<svg class="icon"><use href="#i-alert"></use></svg>' +
        '<div><b>最近一次开机自动应用未完全成功</b><p>' + esc(m.bootStatus) + '</p></div>' +
        '<button class="btn ghost sm" type="button" data-action="open-logs">查看日志</button></div>';
    }

    var rows = m.swaps.map(function (s) { return swapRowHtml(s, m); }).join('');
    var swapsBody;
    if (rows) {
      swapsBody = '<div class="swap-list">' +
        '<div class="swap-row swap-head"><span>设备</span><span>类型</span><span>已用 / 总量</span><span class="swap-prio">优先级</span></div>' +
        rows + '</div>';
    } else {
      swapsBody = '<div class="empty"><span class="empty-ico"><svg class="icon"><use href="#i-swap"></use></svg></span>' +
        '<b>当前没有活动的 Swap 区域</b><p>启用 ZRAM 或 Loop Swap 后，内核会把交换区域列在这里。</p>' +
        '<div class="empty-actions"><button class="btn soft sm" type="button" data-tab="zram">配置 ZRAM</button>' +
        '<button class="btn ghost sm" type="button" data-tab="loop">配置 Loop Swap</button></div></div>';
    }

    var html =
      '<div class="view-head">' +
        '<div><p class="eyebrow">DASHBOARD</p><h1>内存交换总览</h1>' +
        '<p class="sub">实时读取内核 /proc 与 sysfs，查看内存、ZRAM 与 Loop Swap 的当前状态。</p></div>' +
        '<div class="head-chips">' +
          '<span class="head-chip"><svg class="icon"><use href="#i-shield"></use></svg>Root · uid ' + esc(m.uid) + '</span>' +
          '<span class="head-chip accent"><svg class="icon"><use href="#i-cpu"></use></svg>' + esc(m.framework) + '</span>' +
          '<span class="head-chip"><svg class="icon"><use href="#i-terminal"></use></svg>' + esc(bridge ? bridge.shortLabel : '未连接') + '</span>' +
        '</div>' +
      '</div>' +
      bootAlert +
      '<div class="overview-layout">' +
        '<section class="card memory-card" aria-label="物理内存">' +
          '<div class="hero-head"><span class="hero-eyebrow"><svg class="icon"><use href="#i-memory"></use></svg>DEVICE MEMORY</span>' +
          '<span class="hero-chip">Android ' + esc(m.android) + ' · 内核 ' + esc(shortKernel(m.kernel)) + '</span></div>' +
          '<div class="memory-body">' +
            '<div class="mem-ring">' +
              '<svg viewBox="0 0 160 160" aria-hidden="true"><defs><linearGradient id="memRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">' +
              '<stop offset="0%" stop-color="#a2f5d7"></stop><stop offset="100%" stop-color="#6fd0ff"></stop></linearGradient></defs>' +
              '<circle class="ring-track" cx="80" cy="80" r="64"></circle>' +
              '<circle class="ring-fill" cx="80" cy="80" r="64" stroke-dasharray="' + C.toFixed(2) + ' ' + C.toFixed(2) + '" stroke-dashoffset="' + (C - dash).toFixed(2) + '"></circle></svg>' +
              '<div class="mem-ring-center"><b>' + Math.round(usedPct) + '%</b><span>已用</span></div>' +
            '</div>' +
            '<div class="memory-copy">' +
              '<span class="label">物理内存 · 已用</span>' +
              '<div class="memory-main"><b>' + esc(fmtBytes(m.memUsed)) + '</b><span>/ ' + esc(fmtBytes(m.memTotal)) + '</span></div>' +
              '<div class="mem-chips"><span class="mem-chip"><i></i>可用 ' + esc(fmtBytes(m.memAvail)) + '</span>' +
              '<span class="mem-chip ghost"><i></i>空闲 ' + esc(fmtBytes(m.memFree)) + '</span></div>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '<section class="card swap-card" aria-label="交换空间">' +
          '<div class="card-head"><div class="card-title"><span class="icon-box blue"><svg class="icon"><use href="#i-swap"></use></svg></span>' +
          '<div><h2>交换空间</h2><p>ZRAM 与磁盘 Swap 的总体占用</p></div></div>' +
          '<span class="pill ' + (allSize > 0 ? 'success' : 'neutral') + '"><i class="dot"></i>' + (allSize > 0 ? '已启用' : '未启用') + '</span></div>' +
          '<div class="swap-total"><div class="big">' + esc(fmtBytes(allUsed)) + '<small>/ ' + esc(fmtBytes(allSize)) + '</small></div>' +
          '<span class="pct">' + esc(fmtPct(swapPct)) + '</span></div>' +
          '<div class="stack-bar" role="img" aria-label="Swap 已用 ' + esc(fmtBytes(allUsed)) + '，总量 ' + esc(fmtBytes(allSize)) + '">' +
            '<span class="seg zram" style="width:' + segZ.toFixed(2) + '%"></span>' +
            '<span class="seg loop" style="width:' + segL.toFixed(2) + '%"></span>' +
            '<span class="seg other" style="width:' + segO.toFixed(2) + '%"></span>' +
          '</div>' +
          '<div class="stack-legend">' + legend + '</div>' +
          '<div class="swap-foot"><button class="btn soft sm" type="button" data-tab="zram"><svg class="icon"><use href="#i-layers"></use></svg>ZRAM 设置</button>' +
          '<button class="btn ghost sm" type="button" data-tab="loop"><svg class="icon"><use href="#i-loop"></use></svg>Swap 设置</button></div>' +
        '</section>' +
        '<section class="card node-card" aria-label="ZRAM 摘要">' +
          '<div class="node-head"><span class="icon-box teal"><svg class="icon"><use href="#i-layers"></use></svg></span>' +
          '<div class="node-info"><div class="node-title-row"><h2>ZRAM</h2>' + statusBadge(zs) + '</div>' +
          '<span class="node-sub">zram' + esc(z.dev) + ' · ' + esc(z.exists ? (z.algo || m.cfg.zramAlgo) : (m.cfg.zramAlgo || '—')) + ' · 优先级 ' + esc(z.active ? z.swapPrio : m.cfg.zramPriority) + '</span></div></div>' +
          '<div class="node-metric"><b>' + esc(fmtBytes(zUsedBase)) + '</b><span>/ ' + esc(fmtBytes(zTotalBase)) + ' 已用</span></div>' +
          '<div class="bar"><span class="bar-fill teal" style="width:' + zPct.toFixed(1) + '%"></span></div>' +
          '<div class="node-stats">' +
            '<div class="node-stat"><span>压缩比</span><b>' + esc(zRatio) + '</b></div>' +
            '<div class="node-stat"><span>节省内存</span><b>' + esc(zSaved) + '</b></div>' +
            '<div class="node-stat"><span>实际占用</span><b>' + esc(zMem) + '</b></div>' +
          '</div>' +
          '<div class="node-foot"><button class="btn ghost sm" type="button" data-tab="zram">管理 ZRAM<svg class="icon"><use href="#i-chevron"></use></svg></button><span class="spacer"></span>' +
          '<button class="btn soft sm" type="button" data-action="zram-compact"' + ((S.busy || !canCompact) ? ' disabled' : '') + '><svg class="icon"><use href="#i-compress"></use></svg>压缩</button></div>' +
        '</section>' +
        '<section class="card node-card" aria-label="Loop Swap 摘要">' +
          '<div class="node-head"><span class="icon-box blue"><svg class="icon"><use href="#i-loop"></use></svg></span>' +
          '<div class="node-info"><div class="node-title-row"><h2>Loop Swap</h2>' + statusBadge(ls) + '</div>' +
          '<span class="node-sub">' + esc(lp.path) + '</span></div></div>' +
          '<div class="node-metric"><b>' + esc(fmtBytes(lUsed)) + '</b><span>/ ' + esc(fmtBytes(lTotal)) + ' 已用</span></div>' +
          '<div class="bar"><span class="bar-fill blue" style="width:' + lPct.toFixed(1) + '%"></span></div>' +
          '<div class="node-stats">' +
            '<div class="node-stat"><span>映射模式</span><b>' + esc(lMode) + '</b></div>' +
            '<div class="node-stat"><span>交换文件</span><b>' + (lp.fileExists ? esc(fmtBytes(lp.fileBytes)) : '未创建') + '</b></div>' +
            '<div class="node-stat"><span>优先级</span><b>' + esc(lPrio) + '</b></div>' +
          '</div>' +
          '<div class="node-foot"><button class="btn ghost sm" type="button" data-tab="loop">管理 Swap<svg class="icon"><use href="#i-chevron"></use></svg></button><span class="spacer"></span>' +
          '<span class="pill ' + (lp.active && lp.mode === 'loop' ? 'info' : 'neutral') + '"><i class="dot"></i>' + esc(lp.device ? lp.device.split('/').pop() : (lp.fileExists ? '文件已就绪' : '未创建')) + '</span></div>' +
        '</section>' +
      '</div>' +
      '<section class="card swaps-card" aria-label="活动 Swap 列表">' +
        '<div class="card-head"><div class="card-title"><span class="icon-box slate"><svg class="icon"><use href="#i-hard-drive"></use></svg></span>' +
        '<div><h2>活动 Swap 区域</h2><p>内核 /proc/swaps 的实时快照 · 优先级数值越大越先使用</p></div></div>' +
        '<span class="pill neutral"><i class="dot"></i>' + m.swaps.length + ' 个区域</span></div>' +
        swapsBody +
      '</section>';

    $('#overviewContent').innerHTML = html;
  }

  // ---------------------------------------------------------------------------
  // ZRAM page — dynamic info + form
  // ---------------------------------------------------------------------------

  function zramRangeMax(m) {
    var v = Math.ceil((m.ramMb * 2) / 256) * 256;
    return Math.max(4096, Math.min(16384, v));
  }

  function getZramPresets(m) {
    var bucket = Math.max(1024, Math.ceil(m.ramMb / 1024) * 1024);
    var vals = [0.25, 0.5, 0.75, 1].map(function (f) {
      return Math.max(512, Math.round(bucket * f / 256) * 256);
    });
    var uniq = [];
    vals.forEach(function (v) { if (uniq.indexOf(v) < 0) uniq.push(v); });
    return uniq;
  }

  function buildZramChips(m) {
    var pWrap = $('#zramPresetChips');
    var presets = getZramPresets(m);
    var psig = presets.join(',');
    if (pWrap.dataset.sig !== psig) {
      pWrap.innerHTML = presets.map(function (v) {
        return '<button class="chip" type="button" data-zsize="' + v + '">' + esc(fmtBytes(v * MB)) + '</button>';
      }).join('');
      pWrap.dataset.sig = psig;
    }
    var aWrap = $('#zramAlgoChips');
    var list = (m.zram.algos || []).slice();
    if (m.cfg.zramAlgo && list.indexOf(m.cfg.zramAlgo) < 0) list.push(m.cfg.zramAlgo);
    if (S.zramAlgo && list.indexOf(S.zramAlgo) < 0 && S.dirty.zram) list.push(S.zramAlgo);
    var asig = list.join(',');
    if (aWrap.dataset.sig !== asig) {
      aWrap.innerHTML = list.map(function (a) {
        return '<button class="chip" type="button" data-zalgo="' + esc(a) + '">' + esc(a) + '</button>';
      }).join('');
      aWrap.dataset.sig = asig;
    }
    if (!S.zramAlgo || list.indexOf(S.zramAlgo) < 0) S.zramAlgo = m.cfg.zramAlgo || list[0] || 'lz4';
  }

  function syncZramAlgoUI() {
    $$('#zramAlgoChips [data-zalgo]').forEach(function (chip) {
      var on = chip.dataset.zalgo === S.zramAlgo;
      chip.classList.toggle('is-selected', on);
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var help = $('#zramAlgoHelp');
    if (!help) return;
    var m = S.model;
    if (m && (!m.zram.exists && !m.zram.algos.length)) {
      help.textContent = '当前未检测到 zram 设备，暂无法读取可用算法；保留已保存的算法名称。';
    } else {
      help.textContent = ALGO_HELP[S.zramAlgo] || '仅列出当前内核支持的压缩算法；切换算法会重建 zram 设备。';
    }
  }

  function updateZramSizeUI() {
    var numEl = $('#zramSizeNum'), range = $('#zramSizeRange'), hint = $('#zramSizeHint');
    var m = S.model;
    var raw = numEl.value;
    var val = parseStrictInt(raw);
    var rmin = num('range.min', 512), rmax = num('range.max', 16384);
    var hasVal = isFinite(val);
    var clamped = hasVal ? clamp(val, rmin, rmax) : rmin;
    if (range.value !== String(clamped)) range.value = String(clamped);
    var fill = rmax > rmin ? ((clamped - rmin) / (rmax - rmin) * 100) : 0;
    range.style.setProperty('--fill', clamp(fill, 0, 100).toFixed(1) + '%');
    if (hint) {
      if (!hasVal) hint.textContent = '请输入容量';
      else if (m && m.ramMb > 0) hint.textContent = '约物理内存的 ' + Math.round(val / m.ramMb * 100) + '%';
      else hint.textContent = '—';
    }
    $$('#zramPresetChips [data-zsize]').forEach(function (chip) {
      var on = hasVal && num(chip.dataset.zsize) === val;
      chip.classList.toggle('is-selected', on);
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    range.setAttribute('aria-valuetext', fmtBytes(clamped * MB));
  }

  function readZramForm() {
    var m = S.model;
    var memOk = m && m.caps.memLimit;
    return {
      enabled: $('#zramEnabled').checked ? 1 : 0,
      size: parseStrictInt($('#zramSizeNum').value),
      algo: S.zramAlgo,
      prio: parseStrictInt($('#zramPrio').value),
      mem: memOk ? parseStrictInt($('#zramMemLimit').value) : 0,
      dev: m ? m.cfg.zramDev : 0
    };
  }

  function updateZramDirtyUI() {
    var m = S.model;
    if (!m) return;
    var f = readZramForm();
    var baseMem = m.caps.memLimit ? m.cfg.zramMemLimit : 0;
    var same = f.enabled === m.cfg.zramEnabled && f.size === m.cfg.zramSize && f.algo === m.cfg.zramAlgo &&
      f.prio === m.cfg.zramPriority && f.mem === baseMem;
    S.dirty.zram = !same;
    var badge = $('#zramDirty');
    if (badge) badge.hidden = same;
    syncButtons();
  }

  function populateZramForm(force) {
    var m = S.model;
    if (!m) return;
    if (S.dirty.zram && !force) return;
    var z = m.zram;
    $('#zramEnabled').checked = m.cfg.zramEnabled === 1;
    $('#zramSizeNum').value = String(m.cfg.zramSize);
    var range = $('#zramSizeRange');
    var rmax = zramRangeMax(m);
    range.min = '512';
    range.max = String(rmax);
    range.step = '256';
    $('#zramRangeMaxLabel').textContent = fmtBytes(rmax * MB);
    $('#zramPrio').value = String(m.cfg.zramPriority);
    var memOk = m.caps.memLimit;
    $('#zramAdvanced').hidden = !memOk;
    $('#zramMemLimit').value = memOk ? String(m.cfg.zramMemLimit) : '0';
    $('#zramMemLimit').disabled = !memOk;
    S.zramAlgo = m.cfg.zramAlgo;
    buildZramChips(m);
    ['#zramSizeNum', '#zramPrio', '#zramMemLimit'].forEach(function (sel) {
      var el = $(sel); if (el) el.classList.remove('is-invalid');
    });
    updateZramSizeUI();
    syncZramAlgoUI();
    S.dirty.zram = false;
    updateZramDirtyUI();
  }

  function validateZramForm() {
    var m = S.model;
    var f = readZramForm();
    var sizeEl = $('#zramSizeNum'), prioEl = $('#zramPrio'), memEl = $('#zramMemLimit');
    sizeEl.classList.remove('is-invalid'); prioEl.classList.remove('is-invalid'); memEl.classList.remove('is-invalid');
    if (!isFinite(f.size) || f.size < 64 || f.size > 65536) {
      sizeEl.classList.add('is-invalid'); sizeEl.focus();
      return { ok: false, error: 'ZRAM 容量需为 64–65536 MB 的整数' };
    }
    if (!f.algo || !/^[A-Za-z0-9_-]{1,24}$/.test(f.algo)) {
      return { ok: false, error: '请选择有效的压缩算法' };
    }
    if (!isFinite(f.prio) || f.prio < 0 || f.prio > 32767) {
      prioEl.classList.add('is-invalid'); prioEl.focus();
      return { ok: false, error: 'Swap 优先级需为 0–32767 的整数' };
    }
    if (m && m.caps.memLimit) {
      if (!isFinite(f.mem) || f.mem < 0 || f.mem > 65536) {
        memEl.classList.add('is-invalid');
        var adv = $('#zramAdvanced'); if (adv) adv.open = true;
        memEl.focus();
        return { ok: false, error: 'mem_limit 需为 0–65536 MB 的整数' };
      }
      if (f.mem > f.size) {
        memEl.classList.add('is-invalid');
        var adv2 = $('#zramAdvanced'); if (adv2) adv2.open = true;
        memEl.focus();
        return { ok: false, error: 'mem_limit 不能大于 ZRAM 容量' };
      }
    }
    return { ok: true, value: f };
  }

  function renderZramDynamic() {
    var m = S.model;
    if (!m) return;
    var z = m.zram;
    var zs = zramStatus(m);
    setPill($('#zramStatusPill'), zs);
    setPill($('#zramSnapState'), zs);

    var algo = z.exists ? (z.algo || '—') : (m.cfg.zramAlgo || '—');
    $('#zramSnapSub').textContent = z.exists
      ? ('zram' + z.dev + ' · ' + algo + (z.active ? ' · 优先级 ' + z.swapPrio : ' · 未挂载 Swap'))
      : ('zram' + z.dev + ' · 设备尚不存在');

    var base = z.active ? z.swapTotal : 0;
    var used = z.active ? z.swapUsed : 0;
    var pct = base > 0 ? clamp(used / base * 100, 0, 100) : 0;
    $('#zramUsedBig').textContent = fmtBytes(used);
    $('#zramTotalBig').textContent = '/ ' + fmtBytes(base);
    $('#zramUsedPct').textContent = fmtPct(pct);
    $('#zramUsedBar').style.width = pct.toFixed(1) + '%';
    var wrap = $('#zramBarWrap');
    wrap.setAttribute('aria-valuenow', String(Math.round(pct)));

    var ready = z.exists && z.orig > 0;
    $('#zramRatio').textContent = (z.orig > 0 && z.compr > 0) ? (trimFixed(z.orig / z.compr, 2) + '×') : '—';
    $('#zramSaved').textContent = ready ? fmtBytes(Math.max(0, z.orig - z.memUsed)) : '—';
    $('#zramOrig').textContent = ready ? fmtBytes(z.orig) : '—';
    $('#zramCompr').textContent = ready ? fmtBytes(z.compr) : '—';
    $('#zramMemUsed').textContent = ready ? fmtBytes(z.memUsed) : '—';
    $('#zramMemLimit').textContent = !z.exists ? '—' : (z.memLimit > 0 ? fmtBytes(z.memLimit) : (m.caps.memLimit ? '不限' : '不支持'));
    $('#zramSame').textContent = ready ? fmtInt(z.samePages) : '—';
    $('#zramCompacted').textContent = (z.exists && z.disksize > 0) ? fmtInt(z.compacted) : '—';

    var memHelp = $('#zramMemLimitHelp');
    if (memHelp) memHelp.textContent = m.caps.memLimit
      ? '0 表示不限制。设置后 zram 实际占用的物理内存不超过该值；更改会重建 zram。'
      : '当前内核不支持 mem_limit。';

    syncButtons();
  }

  // ---------------------------------------------------------------------------
  // Loop swap page — dynamic info + form
  // ---------------------------------------------------------------------------

  function loopRangeMax() { return 16384; }

  function buildLoopChips() {
    var wrap = $('#loopPresetChips');
    var presets = [1024, 2048, 4096, 8192];
    var sig = presets.join(',');
    if (wrap.dataset.sig !== sig) {
      wrap.innerHTML = presets.map(function (v) {
        return '<button class="chip" type="button" data-lsize="' + v + '">' + esc(fmtBytes(v * MB)) + '</button>';
      }).join('');
      wrap.dataset.sig = sig;
    }
  }

  function updateLoopSizeUI() {
    var numEl = $('#loopSizeNum'), range = $('#loopSizeRange');
    var raw = numEl.value;
    var val = parseStrictInt(raw);
    var rmin = num('range.min', 512), rmax = num('range.max', 16384);
    var hasVal = isFinite(val);
    var clamped = hasVal ? clamp(val, rmin, rmax) : rmin;
    if (range.value !== String(clamped)) range.value = String(clamped);
    var fill = ((clamped - rmin) / (rmax - rmin)) * 100;
    range.style.setProperty('--fill', clamp(fill, 0, 100).toFixed(1) + '%');
    range.setAttribute('aria-valuetext', fmtBytes(clamped * MB));
    $$('#loopPresetChips [data-lsize]').forEach(function (chip) {
      var on = hasVal && num(chip.dataset.lsize) === val;
      chip.classList.toggle('is-selected', on);
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function readLoopForm() {
    return {
      enabled: $('#loopEnabled').checked ? 1 : 0,
      size: parseStrictInt($('#loopSizeNum').value),
      prio: parseStrictInt($('#loopPrio').value)
    };
  }

  function updateLoopDirtyUI() {
    var m = S.model;
    if (!m) return;
    var f = readLoopForm();
    var same = f.enabled === m.cfg.loopEnabled && f.size === m.cfg.loopSize && f.prio === m.cfg.loopPriority;
    S.dirty.loop = !same;
    var badge = $('#loopDirty');
    if (badge) badge.hidden = same;
    syncButtons();
  }

  function populateLoopForm(force) {
    var m = S.model;
    if (!m) return;
    if (S.dirty.loop && !force) return;
    $('#loopEnabled').checked = m.cfg.loopEnabled === 1;
    $('#loopSizeNum').value = String(m.cfg.loopSize);
    var range = $('#loopSizeRange');
    var rmax = loopRangeMax();
    range.min = '512';
    range.max = String(rmax);
    range.step = '256';
    $('#loopRangeMaxLabel').textContent = fmtBytes(rmax * MB);
    $('#loopPrio').value = String(m.cfg.loopPriority);
    ['#loopSizeNum', '#loopPrio'].forEach(function (sel) {
      var el = $(sel); if (el) el.classList.remove('is-invalid');
    });
    buildLoopChips();
    updateLoopSizeUI();
    S.dirty.loop = false;
    updateLoopDirtyUI();
  }

  function validateLoopForm() {
    var f = readLoopForm();
    var sizeEl = $('#loopSizeNum'), prioEl = $('#loopPrio');
    sizeEl.classList.remove('is-invalid'); prioEl.classList.remove('is-invalid');
    if (!isFinite(f.size) || f.size < 64 || f.size > 65536) {
      sizeEl.classList.add('is-invalid'); sizeEl.focus();
      return { ok: false, error: '交换文件大小需为 64–65536 MB 的整数' };
    }
    if (!isFinite(f.prio) || f.prio < 0 || f.prio > 32767) {
      prioEl.classList.add('is-invalid'); prioEl.focus();
      return { ok: false, error: 'Swap 优先级需为 0–32767 的整数' };
    }
    return { ok: true, value: f };
  }

  function renderLoopDynamic() {
    var m = S.model;
    if (!m) return;
    var lp = m.loop;
    var ls = loopStatus(m);
    setPill($('#loopStatusPill'), ls);
    setPill($('#loopSnapState'), ls);

    var fileNode = $('#flowFile'), loopNode = $('#flowLoop'), swapNode = $('#flowSwap');
    var links = $$('#view-loop .flow-link');
    fileNode.className = 'flow-node';
    loopNode.className = 'flow-node is-loop';
    swapNode.className = 'flow-node';
    links.forEach(function (l) { l.className = 'flow-link'; });

    if (lp.active && lp.mode === 'loop') {
      fileNode.classList.add('is-active');
      loopNode.classList.add('is-active');
      swapNode.classList.add('is-active');
    } else if (lp.active && lp.mode === 'direct') {
      fileNode.classList.add('is-active');
      loopNode.classList.add('is-warn');
      swapNode.classList.add('is-active');
      links.forEach(function (l) { l.classList.add('is-warn'); });
    } else if (lp.attached) {
      fileNode.classList.add('is-active');
      loopNode.classList.add('is-active');
      swapNode.classList.add('is-muted');
      if (links[1]) links[1].classList.add('is-muted');
    } else {
      fileNode.classList.add('is-muted');
      loopNode.classList.add('is-muted');
      swapNode.classList.add('is-muted');
      links.forEach(function (l) { l.classList.add('is-muted'); });
    }

    $('#flowFileSub').textContent = lp.fileExists ? ('swapfile.img · ' + fmtBytes(lp.fileBytes)) : 'swapfile.img · 未创建';
    var loopBase = lp.device ? lp.device.split('/').pop() : '';
    if (lp.active && lp.mode === 'loop') $('#flowLoopSub').textContent = loopBase + ' · 已挂载';
    else if (lp.active && lp.mode === 'direct') $('#flowLoopSub').textContent = '未使用 · 已回退';
    else if (lp.attached) $('#flowLoopSub').textContent = (loopBase || 'loop') + ' · 未启用';
    else $('#flowLoopSub').textContent = '未分配';
    $('#flowSwapSub').textContent = lp.active ? ('优先级 ' + lp.swapPrio + ' · 已启用') : '未启用';

    $('#loopFallbackNote').hidden = !(lp.active && lp.mode === 'direct');

    var total = lp.active ? lp.swapTotal : 0;
    var used = lp.active ? lp.swapUsed : 0;
    var pct = total > 0 ? clamp(used / total * 100, 0, 100) : 0;
    $('#loopUsedBig').textContent = fmtBytes(used);
    $('#loopTotalBig').textContent = '/ ' + fmtBytes(total);
    $('#loopUsedPct').textContent = fmtPct(pct);
    $('#loopUsedBar').style.width = pct.toFixed(1) + '%';
    $('#loopBarWrap').setAttribute('aria-valuenow', String(Math.round(pct)));

    $('#loopStatFile').textContent = lp.fileExists ? fmtBytes(lp.fileBytes) : '未创建';
    $('#loopStatMode').textContent = lp.active ? (lp.mode === 'loop' ? 'Loop 映射' : '直接文件') : '—';
    $('#loopStatDev').textContent = lp.device ? lp.device.split('/').pop() : (lp.active && lp.mode === 'direct' ? '直接文件' : '—');
    $('#loopStatPrio').textContent = lp.active ? String(lp.swapPrio) : '—';
    $('#loopPathText').textContent = lp.path;
    $('#loopPathText').setAttribute('title', lp.path);

    syncButtons();
  }

  // ---------------------------------------------------------------------------
  // Settings page
  // ---------------------------------------------------------------------------

  function updateSwappinessUI() {
    var range = $('#swappinessRange');
    var v = clamp(parseStrictInt(range.value) || 0, 0, 100);
    if (range.value !== String(v)) range.value = String(v);
    range.style.setProperty('--fill', v + '%');
    $('#swappinessOut').textContent = String(v);
    range.setAttribute('aria-valuetext', 'swappiness ' + v);
    var m = S.model;
    var run = $('#swappinessRuntime');
    if (run) run.textContent = m && m.runtimeSwappiness >= 0 ? ('当前运行值 ' + m.runtimeSwappiness) : '当前运行值 —';
  }

  function readSettingsForm() {
    return {
      auto: $('#settingsAuto').checked ? 1 : 0,
      swap: parseStrictInt($('#swappinessRange').value)
    };
  }

  function updateSettingsDirtyUI() {
    var m = S.model;
    if (!m) return;
    var f = readSettingsForm();
    var same = f.auto === m.cfg.autoApply && f.swap === m.cfg.swappiness;
    S.dirty.settings = !same;
    var badge = $('#settingsDirty');
    if (badge) badge.hidden = same;
    syncButtons();
  }

  function populateSettingsForm(force) {
    var m = S.model;
    if (!m) return;
    if (S.dirty.settings && !force) return;
    $('#settingsAuto').checked = m.cfg.autoApply === 1;
    $('#swappinessRange').value = String(m.cfg.swappiness);
    updateSwappinessUI();
    S.dirty.settings = false;
    updateSettingsDirtyUI();
  }

  function renderSettingsInfo() {
    var m = S.model;
    if (!m) return;
    $('#infoVersion').textContent = m.version + ' (' + m.versionCode + ')';
    $('#infoFramework').textContent = m.framework;
    $('#infoKernel').textContent = m.kernel;
    $('#infoAndroid').textContent = 'Android ' + m.android;
    $('#infoArch').textContent = m.arch + ' / ' + m.device;
    $('#infoBridge').textContent = bridge ? bridge.label : '未连接';
    $('#infoDataDir').textContent = m.dataDir;
    $('#footerVersion').textContent = m.version;
    $('#footerRuntime').textContent = m.framework + ' · Linux ' + shortKernel(m.kernel) + ' · ' + m.arch;

    var caps = [
      ['zram 设备', m.caps.zram],
      ['hot_add 动态创建', m.caps.zramControl],
      ['compact 手动压缩', m.caps.compact],
      ['mem_limit 内存上限', m.caps.memLimit],
      ['loop 映射', m.caps.loop]
    ];
    $('#capRow').innerHTML = caps.map(function (c) {
      return '<span class="cap' + (c[1] ? '' : ' off') + '"><svg class="icon"><use href="#' + (c[1] ? 'i-check' : 'i-x') + '"></use></svg>' + esc(c[0]) + '</span>';
    }).join('');
  }

  // ---------------------------------------------------------------------------
  // Button state / forms population
  // ---------------------------------------------------------------------------

  function syncButtons() {
    var m = S.model, busy = S.busy || !!S.job;
    var z = m ? m.zram : null;
    var canCompact = !!(m && m.caps.compact && z.exists && z.disksize > 0);
    var canRelease = !!(m && z.exists && (z.active || z.disksize > 0));
    var canStop = !!(m && (m.loop.active || m.loop.attached));
    var canPurge = !!(m && m.loop.fileExists);

    $$('[data-action="zram-compact"]').forEach(function (b) { b.disabled = busy || !canCompact; });
    setDisabled('#zramReleaseBtn', busy || !canRelease);
    setDisabled('#loopStopBtn', busy || !canStop);
    setDisabled('#loopPurgeBtn', busy || !canPurge);

    setDisabled('#zramApplyBtn', busy);
    setDisabled('#zramResetBtn', busy || !S.dirty.zram);
    setDisabled('#loopApplyBtn', busy);
    setDisabled('#loopResetBtn', busy || !S.dirty.loop);
    setDisabled('#settingsSaveBtn', busy);
    setDisabled('#settingsResetBtn', busy || !S.dirty.settings);

    var mf = m && m.caps.memLimit;
    var compactBtn = $('#zramCompactBtn');
    if (compactBtn) compactBtn.title = canCompact ? '对 zram 执行 compact 碎片整理' : 'ZRAM 未初始化或内核不支持 compact';
    var rel = $('#zramReleaseBtn');
    if (rel) rel.title = canRelease ? 'swapoff 并重置 ZRAM 设备，清空占用' : 'ZRAM 当前没有可释放的占用';
    var stop = $('#loopStopBtn');
    if (stop) stop.title = canStop ? 'swapoff 并分离 loop 设备，保留交换文件' : '当前没有活动的 Loop Swap';
    var purge = $('#loopPurgeBtn');
    if (purge) purge.title = canPurge ? '停用并删除交换文件' : '交换文件尚未创建';
    void mf;
  }

  function populateForms(force) {
    populateZramForm(!!force);
    populateLoopForm(!!force);
    populateSettingsForm(!!force);
    renderZramDynamic();
    renderLoopDynamic();
    renderSettingsInfo();
  }

  function renderAll() {
    renderOverview();
    renderZramDynamic();
    renderLoopDynamic();
    renderSettingsInfo();
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  async function loadLogs(notifyError) {
    if (!bridge || S.logsLoading) return;
    S.logsLoading = true;
    var view = $('#logView');
    var btn = $('#logRefreshBtn');
    if (btn) btn.classList.add('is-loading');
    try {
      var res = await bridge.exec(CMD + ' logs', 20000);
      var text = toStr(res.stdout);
      if (res.stderr) text += (text && !/\n$/.test(text) ? '\n' : '') + toStr(res.stderr);
      if (!text.trim()) text = '暂无日志';
      view.textContent = text;
      view.scrollTop = view.scrollHeight;
      S.logsLoadedAt = Date.now();
    } catch (e) {
      view.textContent = '读取日志失败：' + String((e && e.message) || e);
      if (notifyError) toast('读取日志失败', 'error');
    } finally {
      S.logsLoading = false;
      if (btn) btn.classList.remove('is-loading');
    }
  }

  function copyLogs() {
    var text = $('#logView').textContent || '';
    if (!text.trim() || text === '切换到设置页后加载日志…') {
      toast('日志尚未加载或为空', 'warn');
      return;
    }
    function fallbackCopy() {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed'; ta.style.top = '-1000px'; ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, text.length);
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        toast(ok ? '日志已复制到剪贴板' : '复制失败，请手动选择日志文本', ok ? 'success' : 'warn');
      } catch (e) {
        toast('复制失败，请手动选择日志文本', 'warn');
      }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast('日志已复制到剪贴板', 'success');
      }).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  }

  async function runAction(fn, btn) {
    if (S.busy || S.job) return false;
    S.busy = true;
    document.body.classList.add('is-busy');
    if (btn) { btn.classList.add('is-loading'); btn.setAttribute('aria-busy', 'true'); }
    syncButtons();
    var ok = false;
    try {
      await fn();
      ok = true;
    } catch (err) {
      toast((err && err.message) ? err.message : String(err), 'error', 7000);
    } finally {
      S.busy = false;
      document.body.classList.remove('is-busy');
      if (btn) { btn.classList.remove('is-loading'); btn.removeAttribute('aria-busy'); }
      await loadStatus({ silent: true, force: true });
    }
    return ok;
  }

  function successToastFor(message, fallback) {
    var text = message || fallback;
    var warn = /回退|降级|失败/.test(text);
    toast(text, warn ? 'warn' : 'success', warn ? 6500 : 3800);
  }

  var JOB_LABELS = {
    zram_apply: '正在应用 ZRAM 配置',
    zram_compact: '正在压缩整理 ZRAM',
    zram_release: '正在释放 ZRAM 内容',
    loop_apply: '正在应用 Loop Swap 配置',
    loop_purge: '正在删除交换文件'
  };

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function updateJobNotice() {
    var el = $('#busyNotice'), txt = $('#busyNoticeText');
    if (!el || !txt || !S.job) return;
    var label = S.job.label || JOB_LABELS[S.job.action] || '正在处理';
    var secs = Math.max(0, Math.floor(Date.now() / 1000) - num(S.job.startedAt, 0));
    txt.textContent = label + (secs >= 1 ? ' · 已用时 ' + secs + 's' : '');
    el.hidden = false;
  }

  function hideJobNotice() {
    var el = $('#busyNotice');
    if (el) el.hidden = true;
  }

  async function waitJob() {
    var errCount = 0;
    for (;;) {
      if (!S.job) return null;
      updateJobNotice();
      var kv;
      try {
        kv = await apiCall('job_status', [], 10000);
        errCount = 0;
      } catch (e) {
        errCount++;
        if (errCount >= 4) throw e;
        await sleep(900);
        continue;
      }
      var st = kv.job_state || 'idle';
      if (st === 'success' || st === 'error') return kv;
      if (st === 'idle') return { job_ok: '0', message: '后台任务状态丢失，请刷新确认' };
      await sleep(800);
    }
  }

  async function watchJob(job, opts) {
    opts = opts || {};
    S.job = job;
    syncButtons();
    updateJobNotice();
    try {
      var kv = await waitJob();
      if (!kv) throw new Error('后台任务状态丢失，请刷新确认');
      if (kv.job_ok !== '1') throw new Error(kv.message || '操作失败');
      if (opts.onSuccess) {
        try { opts.onSuccess(kv); } catch (e) { /* ignore local callback errors */ }
      }
      S.job = null;
      hideJobNotice();
      successToastFor(kv.message, opts.fallback || '操作已完成');
      await loadStatus({ silent: true, force: true });
      return true;
    } catch (err) {
      S.job = null;
      hideJobNotice();
      toast((err && err.message) ? err.message : String(err), 'error', 7000);
      try { await loadStatus({ silent: true, force: true }); } catch (e) { /* ignore */ }
      return false;
    } finally {
      S.job = null;
      hideJobNotice();
      syncButtons();
    }
  }

  async function runJob(action, args, btn, opts) {
    opts = opts || {};
    if (S.busy || S.job) return false;
    S.busy = true;
    document.body.classList.add('is-busy');
    if (btn) { btn.classList.add('is-loading'); btn.setAttribute('aria-busy', 'true'); }
    syncButtons();
    var startKv = null;
    try {
      startKv = await apiCall('job_start', [action].concat(args || []), 15000);
    } catch (err) {
      toast((err && err.message) ? err.message : String(err), 'error', 7000);
    } finally {
      S.busy = false;
      document.body.classList.remove('is-busy');
      if (btn) { btn.classList.remove('is-loading'); btn.removeAttribute('aria-busy'); }
      syncButtons();
    }
    if (!startKv || startKv.job_state === 'idle') return false;
    var job = {
      action: action,
      startedAt: num(startKv.job_started, Math.floor(Date.now() / 1000)),
      label: opts.label || JOB_LABELS[action] || '正在处理'
    };
    return await watchJob(job, opts);
  }

  async function resumeJobIfAny() {
    if (S.job || S.busy || !bridge) return;
    try {
      var kv = await apiCall('job_status', [], 10000);
      if (kv.job_state !== 'running' || S.job) return;
      var action = kv.job_action || '';
      await watchJob({
        action: action,
        startedAt: num(kv.job_started, Math.floor(Date.now() / 1000)),
        label: JOB_LABELS[action] || '正在处理'
      }, { fallback: '操作已完成' });
    } catch (e) { /* status polling will retry on next refresh */ }
  }

  async function handleAction(action, btn) {
    if (S.busy || S.job) return;
    var m = S.model;
    if (!m) return;

    if (action === 'zram-compact') {
      await runJob('zram_compact', [], btn, { fallback: '已触发 ZRAM 压缩整理' });
      return;
    }

    if (action === 'zram-release') {
      var yes = await confirmDialog({
        title: '释放 ZRAM 内容？',
        message: '将 swapoff zram' + m.zram.dev + '，把其中的数据换回物理内存，然后重置设备、清空占用。配置会保持启用，下次开机或再次应用时自动恢复。',
        detail: '当前占用：' + fmtBytes(m.zram.swapUsed) + ' / ' + fmtBytes(m.zram.swapTotal || m.zram.disksize) +
          '\n如果物理内存不足以接纳这些页面，操作会失败并保持原状。',
        confirmText: '释放 ZRAM',
        tone: 'danger'
      });
      if (!yes) return;
      await runJob('zram_release', [], btn, { fallback: '已释放 ZRAM 内容' });
      return;
    }

    if (action === 'loop-stop') {
      var yesStop = await confirmDialog({
        title: '停用并释放 Loop Swap？',
        message: '将 swapoff 当前交换区域，把其中的数据换回内存，并分离 loop 设备。交换文件会保留在磁盘上，配置保存为停用。',
        detail: '交换文件：' + m.loop.path + '\n当前已用：' + fmtBytes(m.loop.swapUsed) + ' / ' + fmtBytes(m.loop.swapTotal) +
          (m.loop.device ? '\nLoop 设备：' + m.loop.device : '') + '\n分离成功后，该 loop 设备可供系统其他用途使用。',
        confirmText: '停用并释放',
        tone: 'danger'
      });
      if (!yesStop) return;
      var wasDirtyStop = S.dirty.loop;
      await runJob('loop_apply', [m.cfg.loopSize, m.cfg.loopPriority, 0], btn, {
        fallback: '已停用 Loop Swap',
        onSuccess: function () { if (!wasDirtyStop) S.dirty.loop = false; }
      });
      return;
    }

    if (action === 'loop-purge') {
      var yesPurge = await confirmDialog({
        title: '删除交换文件？',
        message: '将先停用并分离当前 Loop Swap，然后永久删除磁盘上的交换文件，并关闭 Loop Swap 的开机启用。此操作不可恢复。',
        detail: '文件：' + m.loop.path + '\n大小：' + (m.loop.fileExists ? fmtBytes(m.loop.fileBytes) : '未知或不存在') +
          '\n当前状态：' + (m.loop.active ? '正在使用' : '未处于活动 Swap') + '\n删除后存储空间会归还给 /data。',
        confirmText: '删除文件',
        tone: 'danger'
      });
      if (!yesPurge) return;
      var wasDirtyPurge = S.dirty.loop;
      await runJob('loop_purge', [], btn, {
        fallback: '已删除交换文件',
        onSuccess: function () { if (!wasDirtyPurge) S.dirty.loop = false; }
      });
      return;
    }

    if (action === 'open-logs') {
      switchTab('settings');
      loadLogs();
      setTimeout(function () {
        var el = $('#logView');
        if (el && el.scrollIntoView) {
          try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { el.scrollIntoView(); }
        }
      }, 80);
    }
  }

  async function onZramSubmit(e) {
    if (e) e.preventDefault();
    if (S.busy || S.job) return;
    var m = S.model;
    if (!m) return;
    var v = validateZramForm();
    if (!v.ok) { toast(v.error, 'warn', 4500); return; }
    var f = v.value;
    var curSize = Math.round(m.zram.disksize / MB);
    var curMem = Math.round(m.zram.memLimit / MB);
    var changedOnDevice = m.zram.active && (f.size !== curSize || f.algo !== m.zram.algo || f.prio !== m.zram.swapPrio || f.mem !== curMem);

    if (m.zram.active && !f.enabled) {
      var yesOff = await confirmDialog({
        title: '停用并释放 ZRAM？',
        message: '将 swapoff zram' + m.zram.dev + '，把数据换回物理内存，然后重置设备。配置会保存为“停用”，开机不再自动启用。',
        detail: '当前占用：' + fmtBytes(m.zram.swapUsed) + ' / ' + fmtBytes(m.zram.swapTotal) +
          '\n内存不足时 swapoff 可能失败，当前状态会保持不变。',
        confirmText: '停用并释放',
        tone: 'danger'
      });
      if (!yesOff) return;
    } else if (changedOnDevice) {
      var yesRe = await confirmDialog({
        title: '重新配置 ZRAM？',
        message: '容量、算法、优先级或 mem_limit 变化需要先重置 zram' + m.zram.dev + '。内核会先 swapoff，把已换出的页面收回内存，再按新配置重建。',
        detail: '当前：' + fmtBytes(m.zram.disksize) + ' / ' + m.zram.algo + ' / 优先级 ' + m.zram.swapPrio +
          '\n目标：' + fmtBytes(f.size * MB) + ' / ' + f.algo + ' / 优先级 ' + f.prio +
          '\n内存不足时 swapoff 可能失败，原配置与现有 ZRAM 会保持不变。',
        confirmText: '重新配置并应用',
        tone: 'primary'
      });
      if (!yesRe) return;
    }

    await runJob('zram_apply', [f.size, f.algo, f.prio, f.mem, f.enabled, f.dev], $('#zramApplyBtn'), {
      fallback: 'ZRAM 配置已应用',
      onSuccess: function () { S.dirty.zram = false; }
    });
  }

  async function onLoopSubmit(e) {
    if (e) e.preventDefault();
    if (S.busy || S.job) return;
    var m = S.model;
    if (!m) return;
    var v = validateLoopForm();
    if (!v.ok) { toast(v.error, 'warn', 4500); return; }
    var f = v.value;
    var fileMb = m.loop.fileExists ? Math.round(m.loop.fileBytes / MB) : 0;

    if (m.loop.active && !f.enabled) {
      var yesOff = await confirmDialog({
        title: '停用并释放 Loop Swap？',
        message: '将 swapoff 当前交换区域，把数据换回内存并分离 loop 设备。交换文件保留，配置保存为停用。',
        detail: '当前已用：' + fmtBytes(m.loop.swapUsed) + ' / ' + fmtBytes(m.loop.swapTotal) +
          '\n交换文件：' + m.loop.path + '\n内存不足时 swapoff 可能失败，当前状态会保持不变。',
        confirmText: '停用并释放',
        tone: 'danger'
      });
      if (!yesOff) return;
    } else if (m.loop.active && f.enabled && (f.size !== fileMb || f.prio !== m.loop.swapPrio)) {
      var yesRe = await confirmDialog({
        title: '重新配置 Loop Swap？',
        message: '尺寸或优先级变化需要先 swapoff 当前交换区域，再按新配置挂载；如果交换文件大小变化，会重新创建交换文件。',
        detail: '当前：' + fmtBytes(m.loop.fileBytes) + ' / 优先级 ' + m.loop.swapPrio + (m.loop.device ? ' @ ' + m.loop.device : '') +
          '\n目标：' + fmtBytes(f.size * MB) + ' / 优先级 ' + f.prio +
          '\nswapoff 期间数据会暂存回内存和其他 Swap，内存不足时可能失败并保持原状。',
        confirmText: '重新配置并应用',
        tone: 'primary'
      });
      if (!yesRe) return;
    }

    await runJob('loop_apply', [f.size, f.prio, f.enabled], $('#loopApplyBtn'), {
      fallback: 'Loop Swap 配置已应用',
      onSuccess: function () { S.dirty.loop = false; }
    });
  }

  async function onSettingsSubmit(e) {
    if (e) e.preventDefault();
    if (S.busy || S.job) return;
    var m = S.model;
    if (!m) return;
    var f = readSettingsForm();
    if (!isFinite(f.swap) || f.swap < 0 || f.swap > 100) {
      toast('swappiness 需为 0–100 的整数', 'warn');
      return;
    }
    var autoChanged = f.auto !== m.cfg.autoApply;
    await runAction(async function () {
      var kv = await apiCall('settings_save', [f.auto, f.swap], 30000);
      S.dirty.settings = false;
      var msg = kv.message || '设置已保存';
      if (autoChanged) msg += '；开机自动应用策略将在下次开机生效';
      successToastFor(msg, '设置已保存');
    }, $('#settingsSaveBtn'));
  }

  // ---------------------------------------------------------------------------
  // Status loading
  // ---------------------------------------------------------------------------

  async function loadStatus(opts) {
    opts = opts || {};
    if (!bridge) return;
    if (S.busy) return;
    var id = ++S.statusReqId;
    try {
      var kv = await apiCall('status', [], 30000);
      if (S.busy || id !== S.statusReqId) return;
      var raw = JSON.stringify(kv);
      var first = !S.everLoaded;
      if (!first && !opts.force && raw === S.raw) {
        if (!opts.silent) toast('状态已是最新', 'info', 1800);
        syncButtons();
        return;
      }
      S.kv = kv;
      S.raw = raw;
      S.model = buildModel(kv);
      renderAll();
      populateForms(false);
      if (first) {
        S.everLoaded = true;
        switchTab(S.tab, { updateHash: false, instant: true, noScroll: true });
        hideBoot();
        ensureTimer();
        if (!S.jobChecked) {
          S.jobChecked = true;
          resumeJobIfAny();
        }
      } else if (!opts.silent) {
        toast('状态已刷新', 'success', 1800);
      }
    } catch (err) {
      if (S.busy) return;
      var msg = (err && err.message) ? err.message : String(err);
      if (!S.everLoaded) {
        showBootError('读取设备状态失败', msg + '\n请确认已授予 Root 权限、模块已完整安装并重启，然后重试。', true);
      } else if (!opts.silent) {
        toast('刷新失败：' + msg, 'error');
      }
    } finally {
      syncButtons();
    }
  }

  function ensureTimer() {
    if (S.timer) return;
    S.timer = setInterval(function () {
      if (document.visibilityState === 'visible' && !S.busy && S.everLoaded) loadStatus({ silent: true });
    }, 12000);
  }

  async function manualRefresh() {
    var btn = $('#refreshBtn'), ic = btn ? btn.querySelector('.icon') : null;
    if (!S.everLoaded) {
      await initialLoad();
      return;
    }
    if (ic) ic.classList.add('is-spinning');
    try {
      await loadStatus({ force: true });
    } finally {
      if (ic) ic.classList.remove('is-spinning');
    }
  }

  async function initialLoad() {
    showBootLoading('正在连接 SwapLoom…');
    await loadStatus({ force: true });
  }

  // ---------------------------------------------------------------------------
  // Initialization
  // ---------------------------------------------------------------------------

  function setupListeners() {
    document.addEventListener('click', function (e) {
      var tabEl = e.target.closest('[data-tab]');
      if (tabEl) {
        e.preventDefault();
        switchTab(tabEl.dataset.tab);
        return;
      }
      var themeChoice = e.target.closest('[data-theme-choice]');
      if (themeChoice) {
        setThemePref(themeChoice.dataset.themeChoice);
        return;
      }
      var presetZ = e.target.closest('#zramPresetChips [data-zsize]');
      if (presetZ) {
        var zn = $('#zramSizeNum');
        zn.value = presetZ.dataset.zsize;
        zn.classList.remove('is-invalid');
        updateZramSizeUI();
        updateZramDirtyUI();
        return;
      }
      var algoZ = e.target.closest('#zramAlgoChips [data-zalgo]');
      if (algoZ) {
        S.zramAlgo = algoZ.dataset.zalgo;
        syncZramAlgoUI();
        updateZramDirtyUI();
        return;
      }
      var presetL = e.target.closest('#loopPresetChips [data-lsize]');
      if (presetL) {
        var ln = $('#loopSizeNum');
        ln.value = presetL.dataset.lsize;
        ln.classList.remove('is-invalid');
        updateLoopSizeUI();
        updateLoopDirtyUI();
        return;
      }
      var act = e.target.closest('[data-action]');
      if (act) {
        if (act.disabled) return;
        e.preventDefault();
        handleAction(act.dataset.action, act);
      }
    });

    var themeBtn = $('#themeToggle');
    if (themeBtn) {
      themeBtn.addEventListener('click', function () {
        var dark = document.documentElement.dataset.theme === 'dark';
        setThemePref(dark ? 'light' : 'dark');
      });
    }
    var refreshBtn = $('#refreshBtn');
    if (refreshBtn) refreshBtn.addEventListener('click', manualRefresh);
    var retryBtn = $('#bootRetry');
    if (retryBtn) retryBtn.addEventListener('click', initialLoad);

    // ZRAM form
    var zform = $('#zramForm');
    zform.addEventListener('submit', onZramSubmit);
    function onZramInput(e) {
      var t = e.target;
      if (!t || !t.matches) return;
      if (t.matches('input')) t.classList.remove('is-invalid');
      if (t.id === 'zramSizeRange') {
        var numEl = $('#zramSizeNum');
        numEl.value = t.value;
        numEl.classList.remove('is-invalid');
      }
      if (t.id === 'zramSizeNum' || t.id === 'zramSizeRange') updateZramSizeUI();
      updateZramDirtyUI();
    }
    zform.addEventListener('input', onZramInput);
    zform.addEventListener('change', onZramInput);
    var zReset = $('#zramResetBtn');
    if (zReset) zReset.addEventListener('click', function () { populateZramForm(true); });

    // Loop form
    var lform = $('#loopForm');
    lform.addEventListener('submit', onLoopSubmit);
    function onLoopInput(e) {
      var t = e.target;
      if (!t || !t.matches) return;
      if (t.matches('input')) t.classList.remove('is-invalid');
      if (t.id === 'loopSizeRange') {
        var numEl = $('#loopSizeNum');
        numEl.value = t.value;
        numEl.classList.remove('is-invalid');
      }
      if (t.id === 'loopSizeNum' || t.id === 'loopSizeRange') updateLoopSizeUI();
      updateLoopDirtyUI();
    }
    lform.addEventListener('input', onLoopInput);
    lform.addEventListener('change', onLoopInput);
    var lReset = $('#loopResetBtn');
    if (lReset) lReset.addEventListener('click', function () { populateLoopForm(true); });

    // Settings form
    var sform = $('#settingsForm');
    sform.addEventListener('submit', onSettingsSubmit);
    function onSettingsInput(e) {
      var t = e.target;
      if (!t || !t.matches) return;
      if (t.id === 'swappinessRange') updateSwappinessUI();
      updateSettingsDirtyUI();
    }
    sform.addEventListener('input', onSettingsInput);
    sform.addEventListener('change', onSettingsInput);
    var sReset = $('#settingsResetBtn');
    if (sReset) sReset.addEventListener('click', function () { populateSettingsForm(true); });

    // Logs
    var logRefresh = $('#logRefreshBtn');
    if (logRefresh) logRefresh.addEventListener('click', function () { loadLogs(true); });
    var logCopy = $('#logCopyBtn');
    if (logCopy) logCopy.addEventListener('click', copyLogs);

    // Modal
    var backdrop = $('#modalBackdrop');
    $('#modalCancel').addEventListener('click', function () { settleModal(false); });
    $('#modalConfirm').addEventListener('click', function () { settleModal(true); });
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) settleModal(false); });
    backdrop.addEventListener('keydown', function (e) {
      if (!modalState) return;
      if (e.key === 'Escape') { e.preventDefault(); settleModal(false); return; }
      if (e.key === 'Tab') {
        var items = $$('#modalBackdrop button:not([disabled])');
        if (!items.length) return;
        var idx = items.indexOf(document.activeElement);
        if (e.shiftKey) {
          e.preventDefault();
          items[(idx <= 0 ? items.length : idx) - 1].focus();
        } else {
          e.preventDefault();
          items[(idx + 1) % items.length].focus();
        }
      }
    });

    window.addEventListener('hashchange', function () {
      var t = tabFromHash();
      if (t !== S.tab) switchTab(t, { updateHash: false, noScroll: true });
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && S.everLoaded && !S.busy && bridge) loadStatus({ silent: true });
    });
    if (darkMedia) {
      var onScheme = function () { if (readThemePref() === 'auto') applyTheme(); };
      if (darkMedia.addEventListener) darkMedia.addEventListener('change', onScheme);
      else if (darkMedia.addListener) darkMedia.addListener(onScheme);
    }
  }

  function bootstrap() {
    applyTheme();
    setupListeners();
    bridge = initBridge();
    S.tab = tabFromHash();
    if (!bridge) {
      showBootError(
        '未检测到 Root WebUI 宿主',
        '请在 APatch / KernelSU 管理器的模块页中打开本模块 WebUI。\nMagisk 没有内置 WebUI，可配合 KsuWebUI、WebUI X 或 MMRL 打开。',
        false
      );
      return;
    }
    initialLoad();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootstrap);
  else bootstrap();
})();
