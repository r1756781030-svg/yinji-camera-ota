(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;
  const { STORAGE_KEYS } = YinjiApp.config;

  // 全局运行时状态
  YinjiApp.state = {
    mode: 'camera', // camera | video | photo
    cameraAction: 'video', // video(红心录视频) | photo(白心拍水印照)
    template: 'classic',
    baseEpochMs: Date.now(),
    anchorWallMs: Date.now(),
    dynamicTime: true,
    weekdayOverride: null,
    timeSep: ':',
    secStyle: 'box',
    location: '北京市朝阳区 · 建国门外大街',
    weather: '晴 18°C',
    person: '值班记录',
    title: '现场作业巡检记录',
    coord: '39.9087°N, 116.4551°E · 42m',
    rowsText: '作业区域:分拨操作区 A 线\n班次状态:正常运转 / 已核验\n责任部门:现场运营组\n备注说明:现场实拍留档',
    note: '',
    // 行业与生活扩展字段（供车牌/人数/钢筋/品牌/宝宝等专属模板动态调用）
    plateNo: '京A·88888',
    countVal: '15',
    rebarCount: '100',
    contactPhone: '186****8888',
    babyName: '宝贝 · 3个月',
    babyDays: '100',
    babyZodiac: '摩羯宝宝',
    posPreset: 'bl',
    posX: 0.04,
    posY: 0.96,
    scale: 1.0,
    alpha: 1.0,
    accent: '#f6c142',
    badgeBrand: '锐印水印',
    antiCode: 'HLTH4ELTRKPR3T',
    showBadge: true,
    highContrastBg: false,
    azimuthDeg: 24,
    logoImg: null,
    zoomLevel: 1.0,
    showGuide: false,
    // 实时相机
    facingMode: 'environment',
    camRatio: '9:16',
    camStream: null,
    camReady: false,
    isRecording: false,
    recStartMs: 0,
    mediaRecorder: null,
    recChunks: [],
    // 视频导入与导出
    vidLoaded: false,
    vidExportFast: false,
    isExporting: false,
    // 照片列表
    photos: [],
    photoIdx: 0,
    // 最近一次导出结果
    lastBlob: null,
    lastFileName: '',
    lastMediaType: 'image',
    lastWmBox: null,
    collageTitle: '现场工作汇报拼图'
  };

  // ---------- 常用默认更改自动记忆持久化（重启与热更新均自动保留！） ----------
  const WM_STATE_KEY = 'ruiyin_wm_state_v1';
  const WM_LOGO_KEY = 'ruiyin_wm_logo_v1';
  const BATCH_STATE_KEY = 'ruiyin_batch_state_v1';
  const LOC_HISTORY_KEY = 'ruiyin_loc_history_v1';
  const FAV_TPLS_KEY = 'ruiyin_fav_tpls_v1';

  const PERSIST_WM_FIELDS = [
    'template', 'timeSep', 'secStyle',
    'location', 'weather', 'person', 'title', 'coord', 'rowsText', 'note',
    'plateNo', 'countVal', 'rebarCount', 'contactPhone', 'babyName', 'babyDays', 'babyZodiac',
    'posPreset', 'posX', 'posY', 'scale', 'alpha', 'accent',
    'badgeBrand', 'antiCode', 'showBadge', 'highContrastBg', 'collageTitle'
  ];

  // 启动瞬间先恢复上次保存的所有常用水印更改
  try {
    const savedWm = JSON.parse(localStorage.getItem(WM_STATE_KEY) || 'null');
    if (savedWm && typeof savedWm === 'object') {
      PERSIST_WM_FIELDS.forEach((k) => {
        if (Object.prototype.hasOwnProperty.call(savedWm, k) && savedWm[k] !== undefined && savedWm[k] !== null) {
          YinjiApp.state[k] = savedWm[k];
        }
      });
    }
    const savedLogo = localStorage.getItem(WM_LOGO_KEY);
    if (savedLogo && savedLogo.startsWith('data:image/')) {
      const im = new Image();
      im.onload = () => { YinjiApp.state.logoImg = im; };
      im.src = savedLogo;
    }
  } catch {}

  let wmSaveTimer = null;
  function writeWmStateNow() {
    try {
      const out = {};
      PERSIST_WM_FIELDS.forEach((k) => { out[k] = YinjiApp.state[k]; });
      localStorage.setItem(WM_STATE_KEY, JSON.stringify(out));
    } catch {}
  }

  function saveWatermarkState(immediate = false) {
    if (immediate) {
      clearTimeout(wmSaveTimer);
      writeWmStateNow();
      return;
    }
    clearTimeout(wmSaveTimer);
    wmSaveTimer = setTimeout(writeWmStateNow, 180);
  }

  function saveLogoImage(imgEl) {
    if (!imgEl || !imgEl.width) return;
    try {
      // 压缩到最长边 360px 透明 PNG 存入本地，体积小、清晰不爆配额
      const maxEdge = 360;
      const r = Math.min(1, maxEdge / Math.max(imgEl.width, imgEl.height));
      const c = document.createElement('canvas');
      c.width = Math.max(16, Math.round(imgEl.width * r));
      c.height = Math.max(16, Math.round(imgEl.height * r));
      c.getContext('2d').drawImage(imgEl, 0, 0, c.width, c.height);
      localStorage.setItem(WM_LOGO_KEY, c.toDataURL('image/png'));
    } catch {}
  }

  function clearLogoImage() {
    try { localStorage.removeItem(WM_LOGO_KEY); } catch {}
  }

  function loadBatchState() {
    try {
      return JSON.parse(localStorage.getItem(BATCH_STATE_KEY) || 'null');
    } catch {
      return null;
    }
  }

  let batchSaveTimer = null;
  function saveBatchState(data, immediate = false) {
    const doWrite = () => {
      try {
        const prev = loadBatchState() || {};
        localStorage.setItem(BATCH_STATE_KEY, JSON.stringify(Object.assign(prev, data)));
      } catch {}
    };
    if (immediate) {
      clearTimeout(batchSaveTimer);
      doWrite();
      return;
    }
    clearTimeout(batchSaveTimer);
    batchSaveTimer = setTimeout(doWrite, 200);
  }

  // 本地预设与自动记忆持久化
  YinjiApp.storage = {
    getPresets() {
      try {
        return JSON.parse(localStorage.getItem(STORAGE_KEYS.PRESETS) || '[]');
      } catch {
        return [];
      }
    },
    savePresets(list) {
      localStorage.setItem(STORAGE_KEYS.PRESETS, JSON.stringify(list.slice(0, 12)));
    },
    saveWatermarkState,
    saveLogoImage,
    clearLogoImage,
    loadBatchState,
    saveBatchState,
    getLocHistory() {
      try {
        const arr = JSON.parse(localStorage.getItem(LOC_HISTORY_KEY) || '[]');
        return Array.isArray(arr) ? arr.slice(0, 8) : [];
      } catch {
        return [];
      }
    },
    addLocHistory(addr) {
      const clean = String(addr || '').trim();
      if (!clean) return [];
      const cur = this.getLocHistory().filter((x) => x !== clean);
      cur.unshift(clean);
      const next = cur.slice(0, 8);
      try { localStorage.setItem(LOC_HISTORY_KEY, JSON.stringify(next)); } catch {}
      return next;
    },
    removeLocHistory(addr) {
      const next = this.getLocHistory().filter((x) => x !== addr);
      try { localStorage.setItem(LOC_HISTORY_KEY, JSON.stringify(next)); } catch {}
      return next;
    },
    getFavTemplates() {
      try {
        const arr = JSON.parse(localStorage.getItem(FAV_TPLS_KEY) || '[]');
        return Array.isArray(arr) ? arr : [];
      } catch {
        return [];
      }
    },
    toggleFavTemplate(tplId) {
      if (!tplId) return { fav: false, list: [] };
      const cur = this.getFavTemplates();
      const exists = cur.includes(tplId);
      const next = exists ? cur.filter((x) => x !== tplId) : [tplId, ...cur];
      try { localStorage.setItem(FAV_TPLS_KEY, JSON.stringify(next)); } catch {}
      return { fav: !exists, list: next };
    },
    exportAllConfigJson() {
      const wm = {};
      PERSIST_WM_FIELDS.forEach((k) => { wm[k] = YinjiApp.state[k]; });
      return JSON.stringify({
        schema: 'ruiyin-config-v1',
        exportedAt: new Date().toISOString(),
        watermark: wm,
        presets: this.getPresets(),
        locHistory: this.getLocHistory(),
        favTemplates: this.getFavTemplates(),
        batch: loadBatchState() || {}
      }, null, 2);
    },
    importAllConfigJson(rawText) {
      const parsed = JSON.parse(String(rawText || '').trim());
      if (!parsed || parsed.schema !== 'ruiyin-config-v1') {
        throw new Error('配置格式不正确（需为锐印相机导出的配置备份）');
      }
      if (parsed.watermark && typeof parsed.watermark === 'object') {
        PERSIST_WM_FIELDS.forEach((k) => {
          if (Object.prototype.hasOwnProperty.call(parsed.watermark, k) && parsed.watermark[k] !== undefined && parsed.watermark[k] !== null) {
            YinjiApp.state[k] = parsed.watermark[k];
          }
        });
        saveWatermarkState(true);
      }
      if (Array.isArray(parsed.presets)) this.savePresets(parsed.presets);
      if (Array.isArray(parsed.locHistory)) {
        try { localStorage.setItem(LOC_HISTORY_KEY, JSON.stringify(parsed.locHistory.slice(0, 8))); } catch {}
      }
      if (Array.isArray(parsed.favTemplates)) {
        try { localStorage.setItem(FAV_TPLS_KEY, JSON.stringify(parsed.favTemplates)); } catch {}
      }
      if (parsed.batch && typeof parsed.batch === 'object') saveBatchState(parsed.batch, true);
      return true;
    }
  };
})(window);
