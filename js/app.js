(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;
  const { $, showToast } = YinjiApp;
  const { TEMPLATES, POS_MAP } = YinjiApp.config;
  const state = YinjiApp.state;
  const { pad2, syncTimeDock, syncTimeModalUI, shiftBaseTime } = YinjiApp.time;
  const { drawWatermarkOnContext } = YinjiApp.watermark;
  const media = YinjiApp.media;

  const mainCanvas = $('mainCanvas');
  const ctx = mainCanvas.getContext('2d', { alpha: false });
  const camVideo = $('camVideo');
  const srcVideo = $('srcVideo');

  // ---------- 主渲染循环 ----------
  function renderFrame() {
    syncTimeDock();

    let src = null;
    let sw = 720;
    let sh = 1280;
    if (state.mode === 'camera') {
      if (state.camReady && camVideo.videoWidth > 0) {
        src = camVideo;
        sw = camVideo.videoWidth;
        sh = camVideo.videoHeight;
      } else {
        if (state.camRatio === '16:9') { sw = 1280; sh = 720; }
        else if (state.camRatio === '3:4') { sw = 960; sh = 1280; }
        else { sw = 720; sh = 1280; }
      }
    } else if (state.mode === 'video') {
      if (state.vidLoaded && srcVideo.videoWidth > 0) {
        src = srcVideo;
        sw = srcVideo.videoWidth;
        sh = srcVideo.videoHeight;
      }
    } else if (state.mode === 'photo') {
      const p = state.photos[state.photoIdx];
      if (p) {
        src = p.img;
        sw = p.img.width;
        sh = p.img.height;
      } else {
        sw = 900;
        sh = 1200;
      }
    }

    const maxEdge = 1280;
    const ratio = Math.min(1, maxEdge / Math.max(sw, sh));
    const cw = Math.max(360, Math.round(sw * ratio));
    const ch = Math.max(360, Math.round(sh * ratio));
    if (mainCanvas.width !== cw || mainCanvas.height !== ch) {
      mainCanvas.width = cw;
      mainCanvas.height = ch;
    }

    ctx.save();
    if (state.zoom2x) {
      const zx = state.posX * cw;
      const zy = state.posY * ch;
      ctx.translate(cw / 2, ch / 2);
      ctx.scale(2.1, 2.1);
      ctx.translate(
        -Math.min(cw * 0.78, Math.max(cw * 0.22, zx)),
        -Math.min(ch * 0.85, Math.max(ch * 0.15, zy))
      );
    }

    if (src) {
      ctx.drawImage(src, 0, 0, cw, ch);
    } else {
      const g = ctx.createLinearGradient(0, 0, cw, ch);
      g.addColorStop(0, '#162033');
      g.addColorStop(1, '#0b101d');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.font = `600 ${Math.round(cw * 0.04)}px -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(
        state.mode === 'video' ? '点击下方「导入本地视频」开始预览' : '点击下方「导入照片」或直接实拍',
        cw / 2,
        ch * 0.44
      );
      ctx.textAlign = 'left';
    }

    state.lastWmBox = drawWatermarkOnContext(ctx, cw, ch);

    if (state.showGuide) {
      const mx = cw * 0.036;
      const my = ch * 0.036;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(mx, my, cw - mx * 2, ch - my * 2);
      ctx.setLineDash([]);
    }
    ctx.restore();

    if (state.isRecording) {
      const sec = Math.floor((Date.now() - state.recStartMs) / 1000);
      $('recTimer').textContent = `REC ${pad2(sec / 60)}:${pad2(sec % 60)}`;
    }
    if (state.mode === 'video' && state.vidLoaded && !srcVideo.paused) {
      $('vidSeek').value = srcVideo.currentTime;
      $('vidCurSec').textContent = `${srcVideo.currentTime.toFixed(1)}s`;
    }

    requestAnimationFrame(renderFrame);
  }

  // ---------- 画布拖拽水印 ----------
  let dragging = false;
  function pointerPos(e) {
    const rect = mainCanvas.getBoundingClientRect();
    const cx = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
    const cy = (e.touches ? e.touches[0].clientY : e.clientY) - rect.top;
    return {
      nx: Math.max(0.02, Math.min(0.98, cx / rect.width)),
      ny: Math.max(0.02, Math.min(0.98, cy / rect.height))
    };
  }
  mainCanvas.addEventListener('pointerdown', (e) => {
    if (state.zoom2x) return;
    dragging = true;
    const { nx, ny } = pointerPos(e);
    state.posX = nx;
    state.posY = ny;
  });
  global.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const { nx, ny } = pointerPos(e);
    state.posX = nx;
    state.posY = ny;
  });
  global.addEventListener('pointerup', () => {
    dragging = false;
  });

  // ---------- 模式切换与 UI 绑定 ----------
  function switchMode(mode) {
    state.mode = mode;
    document.querySelectorAll('.mode-tab').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    $('barCamera').style.display = mode === 'camera' ? 'flex' : 'none';
    $('barVideo').style.display = mode === 'video' ? 'flex' : 'none';
    $('barPhoto').style.display = mode === 'photo' ? 'flex' : 'none';
    $('videoBar').classList.toggle('show', mode === 'video');

    if (mode === 'camera') {
      srcVideo.pause();
      media.startCamera();
    } else {
      media.stopCamera();
      $('camFallback').classList.remove('show');
      if (mode === 'video') {
        state.timeSep = '.';
        $('selTimeSep').value = '.';
      } else {
        state.timeSep = ':';
        $('selTimeSep').value = ':';
      }
    }
  }

  document.querySelectorAll('.mode-tab').forEach((btn) => {
    btn.onclick = () => switchMode(btn.dataset.mode);
  });

  document.querySelectorAll('.sub-tab').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('.sub-tab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(btn.dataset.pane).classList.add('active');
    };
  });

  function buildTemplateCards() {
    const grid = $('tplGrid');
    grid.innerHTML = '';
    TEMPLATES.forEach((t) => {
      const btn = document.createElement('button');
      btn.className = 'tpl-item' + (state.template === t.id ? ' active' : '');
      btn.innerHTML = `<div class="tpl-title"><span>${t.name}</span><span class="badge-pro">${t.tag}</span></div><div class="tpl-desc">${t.desc}</div>`;
      btn.onclick = () => {
        state.template = t.id;
        buildTemplateCards();
      };
      grid.appendChild(btn);
    });
  }
  buildTemplateCards();

  // 表单双向绑定
  $('selTimeSep').onchange = (e) => { state.timeSep = e.target.value; };
  $('selSecStyle').onchange = (e) => { state.secStyle = e.target.value; };
  $('inpLocation').oninput = (e) => { state.location = e.target.value; };
  $('inpWeather').oninput = (e) => { state.weather = e.target.value; };
  $('inpPerson').oninput = (e) => { state.person = e.target.value; };
  $('inpTitle').oninput = (e) => { state.title = e.target.value; };
  $('inpCoord').oninput = (e) => { state.coord = e.target.value; };
  $('inpRows').oninput = (e) => { state.rowsText = e.target.value; };
  $('inpNote').oninput = (e) => { state.note = e.target.value; };
  $('inpAccent').oninput = (e) => { state.accent = e.target.value; };
  $('inpBadgeBrand').oninput = (e) => { state.badgeBrand = e.target.value; };
  $('inpAntiCode').oninput = (e) => { state.antiCode = e.target.value; };
  $('chkShowBadge').onchange = (e) => { state.showBadge = e.target.checked; };
  if ($('chkHighContrast')) {
    $('chkHighContrast').onchange = (e) => { state.highContrastBg = e.target.checked; };
  }
  $('rngScale').oninput = (e) => {
    state.scale = e.target.value / 100;
    $('lblScale').textContent = e.target.value + '%';
  };
  $('rngAlpha').oninput = (e) => {
    state.alpha = e.target.value / 100;
    $('lblAlpha').textContent = e.target.value + '%';
  };

  document.querySelectorAll('.pos-btn').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('.pos-btn').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      const [x, y] = POS_MAP[b.dataset.pos];
      state.posX = x;
      state.posY = y;
    };
  });

  $('btnZoom').onclick = () => {
    state.zoom2x = !state.zoom2x;
    $('btnZoom').classList.toggle('on', state.zoom2x);
  };
  $('btnGuide').onclick = () => {
    state.showGuide = !state.showGuide;
    $('btnGuide').classList.toggle('on', state.showGuide);
  };

  // 相机操作
  $('btnRetryCam').onclick = media.startCamera;
  $('btnFlipCam').onclick = () => {
    state.facingMode = state.facingMode === 'environment' ? 'user' : 'environment';
    media.startCamera();
  };
  $('btnCamRatio').onclick = () => {
    const order = ['9:16', '3:4', '16:9'];
    state.camRatio = order[(order.indexOf(state.camRatio) + 1) % order.length];
    $('btnCamRatio').textContent = '📐 ' + state.camRatio;
    media.startCamera();
  };
  $('btnSnapPhoto').onclick = media.snapLivePhoto;
  $('btnToggleRec').onclick = () => {
    state.isRecording ? media.stopLiveRecording() : media.startLiveRecording();
  };
  $('btnNativeRec').onclick = () => $('fileNativeRec').click();
  $('btnNativePhoto').onclick = () => $('fileNativePhoto').click();

  $('fileNativeRec').onchange = (e) => {
    if (e.target.files[0]) {
      switchMode('video');
      media.loadVideoFile(e.target.files[0]);
    }
  };
  $('fileNativePhoto').onchange = (e) => {
    if (e.target.files[0]) {
      switchMode('photo');
      media.loadPhotoFiles(e.target.files);
    }
  };

  // 视频操作
  $('btnPickVideo').onclick = () => $('fileVideo').click();
  $('fileVideo').onchange = (e) => media.loadVideoFile(e.target.files[0]);
  $('btnExportSpeed').onclick = () => {
    state.vidExportFast = !state.vidExportFast;
    $('btnExportSpeed').textContent = state.vidExportFast ? '⚡ 静音 2x' : '🔊 原声 1x';
  };
  $('btnExportVideo').onclick = media.exportWatermarkedVideo;
  $('btnVidPlay').onclick = () => {
    if (!state.vidLoaded) return;
    srcVideo.paused ? srcVideo.play() : srcVideo.pause();
  };
  $('vidSeek').oninput = (e) => {
    if (!state.vidLoaded) return;
    srcVideo.currentTime = parseFloat(e.target.value);
    $('vidCurSec').textContent = `${srcVideo.currentTime.toFixed(1)}s`;
  };
  $('btnJumpStart').onclick = () => { if (state.vidLoaded) srcVideo.currentTime = 0.01; };
  $('btnJumpMid').onclick = () => { if (state.vidLoaded) srcVideo.currentTime = (srcVideo.duration || 0) / 2; };
  $('btnJumpEnd').onclick = () => { if (state.vidLoaded) srcVideo.currentTime = Math.max(0, (srcVideo.duration || 0) - 0.05); };
  $('btnJumpBack').onclick = () => { if (state.vidLoaded) srcVideo.currentTime = Math.max(0, srcVideo.currentTime - 1); };
  $('btnJumpFwd').onclick = () => { if (state.vidLoaded) srcVideo.currentTime = Math.min(srcVideo.duration || 0, srcVideo.currentTime + 1); };

  // 照片操作
  $('btnPickPhotos').onclick = () => $('filePhotos').click();
  $('filePhotos').onchange = (e) => media.loadPhotoFiles(e.target.files);
  $('btnExportPhotos').onclick = media.exportAllPhotos;
  $('btnMakeCollage').onclick = media.makeCollage;

  // 导出结果弹窗
  $('btnDownloadResult').onclick = async () => {
    if (state.lastBlob) {
      await YinjiApp.native.shareBlobNative(
        state.lastBlob,
        state.lastFileName,
        state.lastMediaType || 'image'
      );
    }
  };
  $('btnShareResult').onclick = media.shareOrSaveResult;
  $('btnCloseExport').onclick = () => {
    state.isExporting = false;
    $('resultVideo').pause();
    $('exportModal').classList.remove('show');
  };

  // Logo / 防伪码 / GPS
  $('btnUploadLogo').onclick = () => $('fileLogo').click();
  $('fileLogo').onchange = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      const im = new Image();
      im.onload = () => {
        state.logoImg = im;
        showToast('自定义 Logo 已加载');
      };
      im.src = r.result;
    };
    r.readAsDataURL(f);
  };
  $('btnClearLogo').onclick = () => {
    state.logoImg = null;
    showToast('已清除 Logo');
  };
  $('btnGenCode').onclick = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let s = '';
    for (let i = 0; i < 14; i++) s += chars[Math.floor(Math.random() * chars.length)];
    state.antiCode = s;
    $('inpAntiCode').value = s;
  };
  $('btnGetGPS').onclick = async () => {
    const btn = $('btnGetGPS');
    const hint = $('locStatusHint');
    const oldText = btn.textContent;
    btn.textContent = '📡 定位中...';
    btn.disabled = true;
    if (hint) {
      hint.style.display = 'block';
      hint.style.color = '#93c5fd';
      hint.textContent = '正在获取手机坐标并解析中文地名...';
    }
    showToast('正在获取实时定位并解析中文地址...');
    try {
      const loc = await YinjiApp.native.getCurrentLocation();
      const latStr = `${Math.abs(loc.latitude).toFixed(4)}°${loc.latitude >= 0 ? 'N' : 'S'}`;
      const lngStr = `${Math.abs(loc.longitude).toFixed(4)}°${loc.longitude >= 0 ? 'E' : 'W'}`;
      const altStr = loc.altitude !== null && loc.altitude !== 0 ? `${Math.round(loc.altitude)}m` : '20m';
      state.coord = `${latStr}, ${lngStr} · ${altStr}`;
      $('inpCoord').value = state.coord;

      state.location = loc.address;
      $('inpLocation').value = loc.address;
      if (hint) {
        hint.style.color = '#86efac';
        hint.textContent = `✅ 已更新（${loc.source || '定位'}）：${loc.address}`;
      }
      showToast(`✅ 地点已更新：${loc.address}`, 3200);
    } catch (err) {
      const msg = (err && err.message) || '定位失败，请检查系统定位开关与权限';
      if (hint) {
        hint.style.color = '#fca5a5';
        hint.textContent = `⚠️ ${msg}`;
      }
      showToast(`⚠️ ${msg}`, 3600);
    } finally {
      btn.textContent = oldText;
      btn.disabled = false;
    }
  };

  // 时间校准弹窗
  $('btnOpenTimeModal').onclick = () => {
    if (state.mode === 'camera' && state.dynamicTime) {
      state.baseEpochMs += Date.now() - state.anchorWallMs;
      state.anchorWallMs = Date.now();
    }
    syncTimeModalUI();
    $('timeModal').classList.add('show');
  };
  $('btnCloseTimeModal').onclick = () => $('timeModal').classList.remove('show');
  $('chkDynamicTime').onchange = (e) => {
    state.dynamicTime = e.target.checked;
    state.anchorWallMs = Date.now();
  };
  $('inpDate').onchange = (e) => {
    const parts = e.target.value.split('-').map(Number);
    if (parts.length !== 3) return;
    const d = new Date(state.baseEpochMs);
    d.setFullYear(parts[0], parts[1] - 1, parts[2]);
    state.baseEpochMs = d.getTime();
    state.anchorWallMs = Date.now();
    state.weekdayOverride = null;
    syncTimeModalUI();
  };
  $('selWeekday').onchange = (e) => { state.weekdayOverride = e.target.value; };
  document.querySelectorAll('[data-step]').forEach((btn) => {
    btn.onclick = () => {
      const mult = btn.dataset.step === 'h' ? 3600 : btn.dataset.step === 'm' ? 60 : 1;
      shiftBaseTime(parseInt(btn.dataset.delta, 10) * mult);
    };
  });
  document.querySelectorAll('[data-offset]').forEach((btn) => {
    btn.onclick = () => shiftBaseTime(parseInt(btn.dataset.offset, 10));
  });
  $('btnSyncNow').onclick = () => {
    state.baseEpochMs = Date.now();
    state.anchorWallMs = Date.now();
    state.weekdayOverride = null;
    syncTimeModalUI();
    showToast('已同步至当前实时时间');
  };

  // 预设管理
  function renderPresets() {
    const list = $('presetList');
    const presets = YinjiApp.storage.getPresets();
    if (!presets.length) {
      list.innerHTML =
        '<div style="font-size:12px;color:var(--muted);">暂无预设，点击右上角「💾 存预设」可一键保存当前模板与地点。</div>';
      return;
    }
    list.innerHTML = '';
    presets.forEach((pr, idx) => {
      const row = document.createElement('div');
      row.className = 'switch-row';
      row.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${pr.name}</span>
        <div style="display:flex;gap:6px;">
          <button class="mini-btn" data-load="${idx}">应用</button>
          <button class="mini-btn" data-del="${idx}" style="color:#f87171;">删</button>
        </div>`;
      list.appendChild(row);
    });
    list.querySelectorAll('[data-load]').forEach((b) => {
      b.onclick = () => {
        const pr = YinjiApp.storage.getPresets()[b.dataset.load];
        if (!pr) return;
        Object.assign(state, pr.data);
        $('inpLocation').value = state.location;
        $('inpWeather').value = state.weather;
        $('inpPerson').value = state.person;
        $('inpTitle').value = state.title;
        $('inpRows').value = state.rowsText;
        $('inpBadgeBrand').value = state.badgeBrand;
        $('inpAccent').value = state.accent;
        buildTemplateCards();
        showToast('已应用预设：' + pr.name);
      };
    });
    list.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = () => {
        const arr = YinjiApp.storage.getPresets();
        arr.splice(b.dataset.del, 1);
        YinjiApp.storage.savePresets(arr);
        renderPresets();
      };
    });
  }

  $('btnQuickSavePreset').onclick = () => {
    const arr = YinjiApp.storage.getPresets();
    const tpl = TEMPLATES.find((t) => t.id === state.template);
    const name = `${tpl ? tpl.name : state.template} · ${state.location.slice(0, 10)}`;
    arr.unshift({
      name,
      data: {
        template: state.template,
        location: state.location,
        weather: state.weather,
        person: state.person,
        title: state.title,
        rowsText: state.rowsText,
        badgeBrand: state.badgeBrand,
        accent: state.accent,
        timeSep: state.timeSep,
        secStyle: state.secStyle
      }
    });
    YinjiApp.storage.savePresets(arr);
    renderPresets();
    showToast('当前水印预设已保存');
  };

  renderPresets();

  // 显示当前运行壳与相册能力状态
  const runtimeEl = $('lblRuntimeEnv');
  if (runtimeEl && YinjiApp.native) {
    runtimeEl.textContent = YinjiApp.native.getRuntimeLabel();
  }

  // 预加载本地 YinjiDIN 纤细数字字体，确保首帧即以 DIN 比例渲染
  if (document.fonts && typeof document.fonts.load === 'function') {
    Promise.all([
      document.fonts.load('500 76px "YinjiDIN"'),
      document.fonts.load('600 24px "YinjiDIN"')
    ]).catch(() => {});
  }

  // 初始化热更新检测与主循环
  YinjiApp.updater.init();
  media.startCamera();
  requestAnimationFrame(renderFrame);
})(window);
