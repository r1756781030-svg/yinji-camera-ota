(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;
  const { $ } = YinjiApp;
  const { WEEKDAYS } = YinjiApp.config;
  const state = YinjiApp.state;

  function pad2(n) {
    return String(Math.floor(Math.abs(n))).padStart(2, '0');
  }

  function getActiveDate(offsetSec = 0) {
    const srcVideo = $('srcVideo');
    let ms = state.baseEpochMs;
    if (state.dynamicTime) {
      if (state.mode === 'video' && state.vidLoaded && srcVideo) {
        ms += Math.floor((srcVideo.currentTime || 0) * 1000);
      } else if (state.mode === 'camera') {
        ms += Date.now() - state.anchorWallMs;
      }
    }
    ms += Math.floor(offsetSec * 1000);
    return new Date(ms);
  }

  function formatDateParts(d) {
    const y = d.getFullYear();
    const mo = pad2(d.getMonth() + 1);
    const da = pad2(d.getDate());
    const h = pad2(d.getHours());
    const m = pad2(d.getMinutes());
    const s = pad2(d.getSeconds());
    const wk = state.weekdayOverride || WEEKDAYS[d.getDay()];
    return {
      dateStr: `${y}-${mo}-${da}`,
      hmStr: `${h}${state.timeSep}${m}`,
      hmsStr: `${h}:${m}:${s}`,
      y: String(y),
      mo,
      da,
      h, m, s, wk
    };
  }

  let lastDockText = '';
  let lastModeText = '';

  function syncTimeDock() {
    const d = getActiveDate();
    const p = formatDateParts(d);
    const dockVal = $('timeDockVal');
    const dockMode = $('timeDockMode');
    const nextDock = `${p.hmsStr} 改时间`;
    if (dockVal && nextDock !== lastDockText) {
      dockVal.textContent = nextDock;
      lastDockText = nextDock;
    }
    if (dockMode) {
      const nextMode = state.dynamicTime
        ? (state.isRecording ? '🔴 录像进行中 · 修改后下一帧实时生效' : '⏱️ 动态走秒 · 录中也可随时修改')
        : '🔒 已锁定固定时间 · 点下方按钮微调';
      if (nextMode !== lastModeText) {
        dockMode.textContent = nextMode;
        lastModeText = nextMode;
      }
    }

    const srcVideo = $('srcVideo');
    if (state.mode === 'video' && state.vidLoaded && srcVideo) {
      const dur = srcVideo.duration || 0;
      const startD = new Date(state.baseEpochMs);
      const endD = new Date(state.baseEpochMs + (state.dynamicTime ? Math.floor(dur * 1000) : 0));
      $('panoStart').textContent = formatDateParts(startD).hmsStr;
      $('panoCurr').textContent = p.hmsStr;
      $('panoEnd').textContent = formatDateParts(endD).hmsStr;
    }
  }

  function syncTimeModalUI() {
    const d = new Date(state.baseEpochMs);
    $('inpDate').value = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    $('selWeekday').value = state.weekdayOverride || WEEKDAYS[d.getDay()];
    $('valH').textContent = pad2(d.getHours());
    $('valM').textContent = pad2(d.getMinutes());
    $('valS').textContent = pad2(d.getSeconds());
    $('chkDynamicTime').checked = state.dynamicTime;
  }

  function shiftBaseTime(deltaSec) {
    // 录像中进行实时热改时间时，先锚定当前已流逝的毫秒再叠加偏移，确保无缝衔接
    if (state.mode === 'camera' && state.dynamicTime) {
      const elapsed = Date.now() - state.anchorWallMs;
      state.baseEpochMs = state.baseEpochMs + elapsed + deltaSec * 1000;
      state.anchorWallMs = Date.now();
    } else {
      state.baseEpochMs += deltaSec * 1000;
    }
    state.weekdayOverride = null;
    syncTimeModalUI();
    syncTimeDock();
  }

  YinjiApp.time = {
    pad2,
    getActiveDate,
    formatDateParts,
    syncTimeDock,
    syncTimeModalUI,
    shiftBaseTime
  };
})(window);
