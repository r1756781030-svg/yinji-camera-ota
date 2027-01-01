(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;
  const { $, showToast } = YinjiApp;
  const cfg = YinjiApp.config;
  const { STORAGE_KEYS } = cfg;

  let lastCheckAt = 0;
  let pendingManifest = null;
  let pendingBaseUrl = '';

  function normalizeBaseUrl(raw) {
    const val = (raw || '').trim();
    if (!val) return '';
    return val.replace(/\/+$/, '');
  }

  function isWebRemoteOrigin() {
    const proto = global.location.protocol;
    const host = global.location.hostname;
    if (proto !== 'https:' && proto !== 'http:') return false;
    // Capacitor Android 默认使用 https://localhost，视为本地内置壳
    if (host === 'localhost' || host === '127.0.0.1') return false;
    return true;
  }

  function getSavedRemoteUrl() {
    try {
      return normalizeBaseUrl(localStorage.getItem(STORAGE_KEYS.HOT_UPDATE_URL) || '');
    } catch {
      return '';
    }
  }

  function setSavedRemoteUrl(url) {
    const clean = normalizeBaseUrl(url);
    if (clean && !/^https?:\/\/.+/i.test(clean)) {
      showToast('请输入以 https:// 开头的有效托管域名');
      return false;
    }
    try {
      if (clean) localStorage.setItem(STORAGE_KEYS.HOT_UPDATE_URL, clean);
      else localStorage.removeItem(STORAGE_KEYS.HOT_UPDATE_URL);
    } catch {}
    syncStatusUI();
    return true;
  }

  function resolveUpdateBaseUrl() {
    const saved = getSavedRemoteUrl();
    if (saved) return saved;
    if (cfg.DEFAULT_HOT_UPDATE_URL) return normalizeBaseUrl(cfg.DEFAULT_HOT_UPDATE_URL);
    if (isWebRemoteOrigin()) {
      try {
        return normalizeBaseUrl(new URL('./', global.location.href).href);
      } catch {
        return normalizeBaseUrl(global.location.origin);
      }
    }
    return '';
  }

  function compareSemver(a, b) {
    const pa = String(a || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
    }
    return 0;
  }

  function isNewerManifest(remote) {
    if (!remote) return false;
    const remoteBuild = Number(remote.build || 0);
    const localBuild = Number(cfg.APP_BUILD || 0);
    if (remoteBuild > localBuild) return true;
    return compareSemver(remote.version, cfg.APP_VERSION) > 0;
  }

  function syncStatusUI(statusText) {
    const pill = $('btnVersionPill');
    const verLabel = $('lblCurrentVersion');
    const statusEl = $('lblUpdateStatus');
    const inpUrl = $('inpHotUpdateUrl');

    if (pill) {
      pill.innerHTML = `VIP<span class="vip-ver-dot"></span>`;
      pill.classList.toggle('has-update', Boolean(pendingManifest));
    }
    const menuDot = $('menuBadgeDot');
    if (menuDot) {
      menuDot.classList.toggle('show', Boolean(pendingManifest));
      menuDot.textContent = pendingManifest ? '1' : '';
    }
    if (verLabel) {
      verLabel.textContent = `v${cfg.APP_VERSION} (Build ${cfg.APP_BUILD})`;
    }
    if (inpUrl && document.activeElement !== inpUrl) {
      inpUrl.value = getSavedRemoteUrl() || cfg.DEFAULT_HOT_UPDATE_URL || '';
    }
    if (statusEl) {
      if (statusText) {
        statusEl.textContent = statusText;
      } else if (pendingManifest) {
        statusEl.textContent = `发现新版本 v${pendingManifest.version}，点击上方版本号或下方按钮立即升级`;
      } else {
        const base = resolveUpdateBaseUrl();
        statusEl.textContent = base
          ? `已接入热更新源：${base}`
          : '当前为离线内置版本，填写 Cloudflare/Vercel 域名后即可启用实时热更新';
      }
    }
  }

  function showUpdateModal(manifest, baseUrl) {
    pendingManifest = manifest;
    pendingBaseUrl = baseUrl;
    syncStatusUI();

    $('updCurVer').textContent = `v${cfg.APP_VERSION}`;
    $('updNewVer').textContent = `v${manifest.version}`;
    $('updMeta').textContent = `构建号 ${manifest.build || '-'} · 发布日期 ${manifest.releaseDate || '-'}`;

    const list = $('updNotes');
    list.innerHTML = '';
    const notes = Array.isArray(manifest.notes) && manifest.notes.length
      ? manifest.notes
      : ['优化水印细节与系统稳定性'];
    notes.forEach((line) => {
      const li = document.createElement('li');
      li.textContent = line;
      list.appendChild(li);
    });

    const btnLater = $('btnUpdateLater');
    if (btnLater) {
      btnLater.style.display = manifest.forceUpdate ? 'none' : 'inline-flex';
    }
    $('updateModal').classList.add('show');
  }

  async function applyUpdate() {
    const targetBuild = (pendingManifest && pendingManifest.build) || Date.now();
    const base = pendingBaseUrl || resolveUpdateBaseUrl();
    showToast('正在清理缓存并拉取最新版本...');

    // 清理可能存在的 Service Worker / CacheStorage 缓存
    try {
      if ('caches' in global) {
        const keys = await global.caches.keys();
        await Promise.all(keys.map((k) => global.caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => {})));
      }
    } catch {}

    try {
      sessionStorage.removeItem(STORAGE_KEYS.DISMISSED_BUILD);
    } catch {}

    // 绕过 WebView / Safari 缓存强制跳转到带版本戳的新入口
    if (base) {
      global.location.replace(`${base}/index.html?v=${encodeURIComponent(targetBuild)}&_ts=${Date.now()}`);
    } else {
      const url = new URL(global.location.href);
      url.searchParams.set('v', String(targetBuild));
      url.searchParams.set('_ts', String(Date.now()));
      global.location.replace(url.toString());
    }
  }

  async function checkForUpdate(options = {}) {
    const { manual = false, force = false } = options;
    const now = Date.now();
    if (!manual && !force && now - lastCheckAt < cfg.CHECK_THROTTLE_MS) return null;
    lastCheckAt = now;

    const base = resolveUpdateBaseUrl();
    if (!base) {
      if (manual) {
        showToast('请先在「高级/预设」中填写热更新托管域名');
      }
      syncStatusUI();
      return null;
    }

    if (manual) syncStatusUI('正在连接云端检查最新版本...');

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), cfg.CHECK_TIMEOUT_MS) : null;

    try {
      const manifestUrl = `${base}/version.json?t=${Date.now()}&r=${Math.random().toString(36).slice(2, 8)}`;
      const res = await fetch(manifestUrl, {
        method: 'GET',
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache'
        },
        signal: controller ? controller.signal : undefined
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const remote = await res.json();

      if (isNewerManifest(remote)) {
        pendingManifest = remote;
        pendingBaseUrl = base;
        syncStatusUI();

        const dismissed = sessionStorage.getItem(STORAGE_KEYS.DISMISSED_BUILD);
        if (manual || remote.forceUpdate || String(dismissed) !== String(remote.build)) {
          showUpdateModal(remote, base);
        }
        return remote;
      }

      pendingManifest = null;
      syncStatusUI(`已是最新版本 v${cfg.APP_VERSION}（检测时间 ${new Date().toLocaleTimeString()}）`);
      if (manual) showToast(`当前已是最新版本 v${cfg.APP_VERSION}`);
      return null;
    } catch (err) {
      syncStatusUI(`检查更新暂不可用（离线模式正常使用）`);
      if (manual) showToast('检查更新失败，请确认网络或托管域名可访问');
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function init() {
    syncStatusUI();

    const pill = $('btnVersionPill');
    if (pill) {
      pill.onclick = () => {
        if (pendingManifest) {
          showUpdateModal(pendingManifest, pendingBaseUrl);
        } else if ($('settingsPage')) {
          $('settingsPage').classList.add('show');
          if (YinjiApp.syncNativePreviewBounds) YinjiApp.syncNativePreviewBounds(false);
          const sec = $('otaSection');
          if (sec) setTimeout(() => sec.scrollIntoView({ behavior: 'smooth' }), 80);
        } else {
          checkForUpdate({ manual: true });
        }
      };
    }

    const btnManual = $('btnCheckUpdate');
    if (btnManual) btnManual.onclick = () => checkForUpdate({ manual: true });

    const btnSaveUrl = $('btnSaveHotUpdateUrl');
    if (btnSaveUrl) {
      btnSaveUrl.onclick = () => {
        const val = $('inpHotUpdateUrl').value;
        if (setSavedRemoteUrl(val)) {
          showToast(val.trim() ? '热更新地址已保存，正在检查更新...' : '已恢复默认热更新配置');
          checkForUpdate({ manual: true });
        }
      };
    }

    const btnNow = $('btnUpdateNow');
    if (btnNow) btnNow.onclick = applyUpdate;

    const btnLater = $('btnUpdateLater');
    if (btnLater) {
      btnLater.onclick = () => {
        if (pendingManifest && pendingManifest.build) {
          try {
            sessionStorage.setItem(STORAGE_KEYS.DISMISSED_BUILD, String(pendingManifest.build));
          } catch {}
        }
        $('updateModal').classList.remove('show');
      };
    }

    // 启动后非阻塞检查一次
    setTimeout(() => checkForUpdate({ manual: false, force: true }), 1200);

    // 切回前台自动检查（Safari PWA / WebView / 浏览器通用）
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        checkForUpdate({ manual: false });
      }
    });
    global.addEventListener('focus', () => checkForUpdate({ manual: false }));

    // Capacitor 原生 App 切回前台事件监听
    try {
      const capApp = global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.App;
      if (capApp && typeof capApp.addListener === 'function') {
        capApp.addListener('appStateChange', (appState) => {
          if (appState && appState.isActive) {
            checkForUpdate({ manual: false });
          }
        });
      }
    } catch {}
  }

  YinjiApp.updater = {
    init,
    checkForUpdate,
    applyUpdate,
    resolveUpdateBaseUrl,
    setSavedRemoteUrl
  };
})(window);
