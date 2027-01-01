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
    location: '青岛市城阳区 · 仲村小区1期南区',
    weather: '晴 -4°C',
    person: '值班记录',
    title: '现场作业巡检记录',
    coord: '36.2661°N, 120.3826°E · 24m',
    rowsText: '作业区域:分拨操作区 A 线\n班次状态:正常运转 / 已核验\n责任部门:现场运营组\n备注说明:现场实拍留档',
    note: '',
    // 行业与生活扩展字段（供车牌/人数/钢筋/品牌/宝宝等专属模板动态调用）
    plateNo: '鲁B·88888',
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
    badgeBrand: '今日水印',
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
    lastWmBox: null
  };

  // 本地预设持久化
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
    }
  };
})(window);
