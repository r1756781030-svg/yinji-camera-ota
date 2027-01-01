(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;
  const { $, showToast } = YinjiApp;
  const state = YinjiApp.state;

  const SETTINGS_KEY = 'yinji_settings_v2';
  const LAST_NAV_KEY = 'yinji_last_nav_v1';

  const DEFAULT_SETTINGS = {
    photoRes: '3840x2160',      // 3840x2160 | 2560x1440 | 1920x1080 | 1280x720
    antiShake: false,           // 拍照防抖
    confirmAfterCapture: false, // 拍摄后手动确认（关=拍照直存相册，开=弹窗确认/加字）
    saveOrigPhoto: false,       // 保存无水印照片
    saveOrigVideo: false,       // 保存无水印视频
    voiceCapture: false,        // 声控拍照
    longPressVideo: true,       // 长按拍视频
    screenOptimize: false,      // 电子屏拍摄优化
    selfieMirror: true,         // 自拍镜像
    refreshLocOnSnap: true,     // 拍摄时刷新定位
    guideMode: 'none',          // none | grid | margin | cross
    shutterSound: false,        // 拍照声音
    wmOrientation: 'auto',      // auto | portrait | landscape-left | landscape-right
    pushNotify: false,          // 接受推送通知（新版本热更弹窗提醒）
    clipboardAccess: false,     // 允许访问剪贴板
    locMode: 'system',          // system | offline | locked
    restoreLastPage: true       // 默认启动上次页面
  };

  const RES_OPTIONS = [
    { val: '3840x2160', label: '当前机型推荐：3840x2160，约2.56MB' },
    { val: '2560x1440', label: '2K 高清：2560x1440，约1.45MB' },
    { val: '1920x1080', label: '1080P 标准：1920x1080，约0.85MB' },
    { val: '1280x720', label: '720P 省空间：1280x720，约0.42MB' }
  ];

  const GUIDE_LABELS = { none: '无', grid: '九宫格', margin: '安全边距', cross: '十字中心' };
  const ORIENT_LABELS = { auto: '自动', portrait: '竖屏锁定', 'landscape-left': '横屏左转', 'landscape-right': '横屏右转' };
  const LOC_LABELS = { system: '系统定位', offline: '离线城市', locked: '锁定当前地点' };

  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      return Object.assign({}, DEFAULT_SETTINGS, saved);
    } catch {
      return Object.assign({}, DEFAULT_SETTINGS);
    }
  }

  const settings = loadSettings();
  state.settings = settings;
  state.detectedAngle = 0; // 自动重力感应角度: 0 | 90 | -90

  function persist() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {}
    syncUI();
  }

  function getLastNav() {
    try {
      return localStorage.getItem(LAST_NAV_KEY) || 'videoCam';
    } catch {
      return 'videoCam';
    }
  }

  function saveLastNav(nav) {
    try {
      localStorage.setItem(LAST_NAV_KEY, nav);
    } catch {}
  }

  // ---------- 合成清脆拍照快门音（零外部音频文件，100% 离线） ----------
  function playShutterSound() {
    if (!settings.shutterSound) return;
    try {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1150, now);
      osc.frequency.exponentialRampToValueAtTime(180, now + 0.06);
      gain.gain.setValueAtTime(0.28, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.075);
      setTimeout(() => ctx.close().catch(() => {}), 200);
    } catch {}
  }

  // ---------- 声控拍照监听（基于麦克风实时音量峰值触发） ----------
  let voiceCtx = null;
  let voiceRaf = null;
  let lastVoiceSnapAt = 0;

  function stopVoiceListener() {
    if (voiceRaf) {
      cancelAnimationFrame(voiceRaf);
      voiceRaf = null;
    }
    if (voiceCtx) {
      voiceCtx.close().catch(() => {});
      voiceCtx = null;
    }
  }

  function startVoiceListener() {
    stopVoiceListener();
    if (!settings.voiceCapture) return;
    if (!state.camStream || !state.camStream.getAudioTracks || !state.camStream.getAudioTracks().length) {
      return;
    }
    try {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return;
      voiceCtx = new AudioCtx();
      const src = voiceCtx.createMediaStreamSource(state.camStream);
      const analyser = voiceCtx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      const buf = new Uint8Array(analyser.frequencyBinCount);

      const loop = () => {
        if (!settings.voiceCapture || !voiceCtx) return;
        analyser.getByteTimeDomainData(buf);
        let peak = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = Math.abs(buf[i] - 128) / 128;
          if (v > peak) peak = v;
        }
        const now = Date.now();
        if (peak > 0.42 && now - lastVoiceSnapAt > 2600 && state.mode === 'camera' && !state.isRecording) {
          lastVoiceSnapAt = now;
          showToast('🎙️ 声控触发拍照');
          if (YinjiApp.media && YinjiApp.media.snapLivePhoto) {
            YinjiApp.media.snapLivePhoto();
          }
        }
        voiceRaf = requestAnimationFrame(loop);
      };
      loop();
    } catch {}
  }

  // ---------- 水印方向重力感应（优先接收 Android 原生硬件加速度计事件 + 浏览器兜底） ----------
  function initOrientationSensor() {
    global.addEventListener('yinji-orientation', (ev) => {
      const ang = ev && typeof ev.angle === 'number' ? ev.angle : (ev && ev.detail && ev.detail.angle);
      if (typeof ang === 'number') {
        state.detectedAngle = ang;
      }
    });
    global.addEventListener('deviceorientation', (ev) => {
      if (typeof ev.gamma !== 'number' || typeof ev.beta !== 'number') return;
      if (Math.abs(ev.gamma) > 48 && Math.abs(ev.beta) < 45) {
        state.detectedAngle = ev.gamma > 0 ? -90 : 90;
      } else if (Math.abs(ev.beta) > 35 && Math.abs(ev.gamma) < 35) {
        state.detectedAngle = 0;
      }
    });
  }

  function getEffectiveWatermarkAngle() {
    if (settings.wmOrientation === 'portrait') return 0;
    if (settings.wmOrientation === 'landscape-left') return -90;
    if (settings.wmOrientation === 'landscape-right') return 90;
    return state.detectedAngle || 0;
  }

  // ---------- 绑定设置页全部 24 项控件 ----------
  function syncUI() {
    const resObj = RES_OPTIONS.find((x) => x.val === settings.photoRes) || RES_OPTIONS[0];
    if ($('lblSetPhotoRes')) $('lblSetPhotoRes').textContent = resObj.label;
    if ($('lblSetGuide')) $('lblSetGuide').textContent = GUIDE_LABELS[settings.guideMode] || '无';
    if ($('lblSetOrient')) $('lblSetOrient').textContent = ORIENT_LABELS[settings.wmOrientation] || '自动';
    if ($('lblSetLocMode')) $('lblSetLocMode').textContent = LOC_LABELS[settings.locMode] || '系统定位';

    const toggleMap = [
      ['swAntiShake', 'antiShake'],
      ['swConfirmAfter', 'confirmAfterCapture'],
      ['swSaveOrigPhoto', 'saveOrigPhoto'],
      ['swSaveOrigVideo', 'saveOrigVideo'],
      ['swVoiceCapture', 'voiceCapture'],
      ['swLongPressVideo', 'longPressVideo'],
      ['swScreenOpt', 'screenOptimize'],
      ['swSelfieMirror', 'selfieMirror'],
      ['swRefreshLoc', 'refreshLocOnSnap'],
      ['swShutterSound', 'shutterSound'],
      ['swPushNotify', 'pushNotify'],
      ['swClipboard', 'clipboardAccess'],
      ['swRestoreLastPage', 'restoreLastPage']
    ];
    toggleMap.forEach(([id, key]) => {
      const el = $(id);
      if (el) el.checked = Boolean(settings[key]);
    });
  }

  function cycleOption(list, current) {
    const idx = list.indexOf(current);
    return list[(idx + 1) % list.length];
  }

  function init() {
    syncUI();
    initOrientationSensor();

    const bindToggle = (id, key, onChange) => {
      const el = $(id);
      if (!el) return;
      el.onchange = (e) => {
        settings[key] = e.target.checked;
        persist();
        if (onChange) onChange(settings[key]);
      };
    };

    bindToggle('swAntiShake', 'antiShake', (v) => showToast(v ? '已开启拍照防抖' : '已关闭拍照防抖'));
    bindToggle('swConfirmAfter', 'confirmAfterCapture', (v) =>
      showToast(v ? '拍照后将弹出确认与标注窗' : '拍照后将直接静默保存到相册')
    );
    bindToggle('swSaveOrigPhoto', 'saveOrigPhoto', (v) =>
      showToast(v ? '拍照将同时保存有水印+无水印2张' : '仅保存带水印照片')
    );
    bindToggle('swSaveOrigVideo', 'saveOrigVideo', (v) =>
      showToast(v ? '录像将同时保留无水印原视频' : '仅保存带水印视频')
    );
    bindToggle('swVoiceCapture', 'voiceCapture', (v) => {
      if (v) {
        startVoiceListener();
        showToast('🎙️ 声控拍照已开启（大声喊“拍照/茄子”或拍手即可拍摄）');
      } else {
        stopVoiceListener();
        showToast('已关闭声控拍照');
      }
    });
    bindToggle('swLongPressVideo', 'longPressVideo', (v) =>
      showToast(v ? '照片模式下长按快门可直接录像' : '已关闭长按拍视频')
    );
    bindToggle('swScreenOpt', 'screenOptimize', (v) =>
      showToast(v ? '已开启电子屏防摩尔纹优化' : '已关闭电子屏优化')
    );
    bindToggle('swSelfieMirror', 'selfieMirror');
    bindToggle('swRefreshLoc', 'refreshLocOnSnap');
    bindToggle('swShutterSound', 'shutterSound', (v) => { if (v) playShutterSound(); });
    bindToggle('swPushNotify', 'pushNotify', (v) =>
      showToast(v ? '已开启新版本热更新推送提醒' : '已设为静默检查更新')
    );
    bindToggle('swClipboard', 'clipboardAccess', async (v) => {
      if (v && navigator.clipboard && navigator.clipboard.readText) {
        try {
          const txt = (await navigator.clipboard.readText()).trim();
          if (txt && txt.length < 40) showToast(`已授权剪贴板：读取到「${txt}」`);
          else showToast('已允许访问剪贴板');
          return;
        } catch {}
      }
      showToast(v ? '已允许访问剪贴板' : '已禁止访问剪贴板');
    });
    bindToggle('swRestoreLastPage', 'restoreLastPage');

    // 行级点击项
    if ($('rowPhotoRes')) {
      $('rowPhotoRes').onclick = () => {
        settings.photoRes = cycleOption(RES_OPTIONS.map((x) => x.val), settings.photoRes);
        persist();
        const cur = RES_OPTIONS.find((x) => x.val === settings.photoRes);
        showToast(`照片分辨率：${cur ? cur.val : settings.photoRes}`);
      };
    }
    if ($('rowCornerWm')) {
      $('rowCornerWm').onclick = () => {
        $('settingsPage').classList.remove('show');
        if (YinjiApp.openWmDrawer) YinjiApp.openWmDrawer('paneStyle');
      };
    }
    if ($('rowGuideLine')) {
      $('rowGuideLine').onclick = () => {
        settings.guideMode = cycleOption(['none', 'grid', 'margin', 'cross'], settings.guideMode);
        persist();
        showToast(`拍摄参考线：${GUIDE_LABELS[settings.guideMode]}`);
      };
    }
    if ($('rowWmOrient')) {
      $('rowWmOrient').onclick = () => {
        settings.wmOrientation = cycleOption(['auto', 'portrait', 'landscape-left', 'landscape-right'], settings.wmOrientation);
        persist();
        showToast(`水印方向：${ORIENT_LABELS[settings.wmOrientation]}`);
      };
    }
    if ($('rowLocSetting')) {
      $('rowLocSetting').onclick = () => {
        settings.locMode = cycleOption(['system', 'offline', 'locked'], settings.locMode);
        persist();
        showToast(`定位设置：${LOC_LABELS[settings.locMode]}`);
      };
    }
    if ($('rowSavePath')) {
      $('rowSavePath').onclick = () => {
        showToast('保存路径：系统相册 / DCIM / YinjiCamera（安卓 10~15 免授权直存）', 3200);
      };
    }
    if ($('rowPermissions')) {
      $('rowPermissions').onclick = () => {
        const camOk = state.camReady ? '已授权' : '待开启';
        const nativeOk = YinjiApp.native && YinjiApp.native.isNative() ? '原生通道正常' : '浏览器模式';
        showToast(`相机：${camOk} ｜ 相册与定位：${nativeOk}`, 3200);
      };
    }
    if ($('rowShareFriend')) {
      $('rowShareFriend').onclick = () => {
        const url = YinjiApp.config.DEFAULT_HOT_UPDATE_URL || global.location.href;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).catch(() => {});
        }
        showToast('已复制应用分享链接，可直接发给好友打开', 2800);
      };
    }
    if ($('rowRateApp')) {
      $('rowRateApp').onclick = () => showToast('感谢支持印记水印相机 Pro！');
    }
    if ($('rowSatisfaction')) {
      $('rowSatisfaction').onclick = () => showToast('您的使用反馈已记录，后续将通过热更新持续优化');
    }
    if ($('rowSurvey')) {
      $('rowSurvey').onclick = () => showToast('需要新增模板或功能可直接向开发助手提需求');
    }
  }

  YinjiApp.settingsApi = {
    settings,
    init,
    syncUI,
    getLastNav,
    saveLastNav,
    playShutterSound,
    startVoiceListener,
    stopVoiceListener,
    getEffectiveWatermarkAngle
  };
})(window);
