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

  let flashOn = false;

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
    if (src) {
      const z = state.mode === 'camera' ? Math.max(1, Number(state.zoomLevel || 1)) : 1;
      if (z > 1.01) {
        const cropW = sw / z;
        const cropH = sh / z;
        ctx.drawImage(src, (sw - cropW) / 2, (sh - cropH) / 2, cropW, cropH, 0, 0, cw, ch);
      } else {
        ctx.drawImage(src, 0, 0, cw, ch);
      }
    } else {
      const g = ctx.createLinearGradient(0, 0, cw, ch);
      g.addColorStop(0, '#1f2937');
      g.addColorStop(1, '#0b0f19');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = 'rgba(255,255,255,0.36)';
      ctx.font = `600 ${Math.round(cw * 0.042)}px -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      const tip = state.mode === 'video'
        ? '点击上方「导入视频加水印」载入视频'
        : state.mode === 'photo'
          ? '点击下方「选照片」导入图片或生成拼图'
          : '正在启动摄像头取景...';
      ctx.fillText(tip, cw / 2, ch * 0.42);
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

  // ---------- 精准命中水印才可拖拽（空白处滑动绝不移动水印）+ 双指捏合缩放 ----------
  let draggingWm = false;
  let dragMoved = false;
  let dragStartClientX = 0;
  let dragStartClientY = 0;
  let dragStartCanvasX = 0;
  let dragStartCanvasY = 0;
  let dragOrigPosX = 0.04;
  let dragOrigPosY = 0.96;

  // 将屏幕触摸坐标精准映射到 mainCanvas 内部坐标（兼容 object-fit: cover 与 contain）
  function clientToCanvasPoint(clientX, clientY) {
    const rect = mainCanvas.getBoundingClientRect();
    const cw = mainCanvas.width || 720;
    const ch = mainCanvas.height || 1280;
    const isContain = mainCanvas.classList.contains('contain-mode');
    const scale = isContain
      ? Math.min(rect.width / cw, rect.height / ch)
      : Math.max(rect.width / cw, rect.height / ch);
    const drawnW = cw * scale;
    const drawnH = ch * scale;
    const offsetX = (rect.width - drawnW) / 2;
    const offsetY = (rect.height - drawnH) / 2;
    const cx = (clientX - rect.left - offsetX) / scale;
    const cy = (clientY - rect.top - offsetY) / scale;
    return { cx, cy, cw, ch };
  }

  function isHitWatermark(cx, cy) {
    const box = state.lastWmBox;
    if (!box) return false;
    const pad = 20; // 适度放大命中边缘方便单指抓起，但绝不影响画布其他区域
    return (
      cx >= box.x - pad &&
      cx <= box.x + box.w + pad &&
      cy >= box.y - pad &&
      cy <= box.y + box.h + pad
    );
  }

  // 双指捏合缩放追踪
  const activePointers = new Map();
  let pinchStartDist = 0;
  let pinchStartZoom = 1.0;

  let zoomPillTimer = null;
  function setZoomLevel(nextZoom, showHud = true) {
    const clamped = Math.max(1.0, Math.min(5.0, Math.round(nextZoom * 20) / 20));
    state.zoomLevel = clamped;
    syncZoomUI();

    if (showHud) {
      const pill = $('zoomHudPill');
      if (pill) {
        pill.textContent = `${clamped.toFixed(1)}x`;
        pill.classList.add('show');
        clearTimeout(zoomPillTimer);
        zoomPillTimer = setTimeout(() => pill.classList.remove('show'), 900);
      }
    }
  }

  mainCanvas.addEventListener('pointerdown', (e) => {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // 双指进入捏合缩放，立刻取消任何水印拖拽
    if (activePointers.size >= 2) {
      draggingWm = false;
      const pts = Array.from(activePointers.values());
      pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      pinchStartZoom = state.zoomLevel || 1.0;
      return;
    }

    const pt = clientToCanvasPoint(e.clientX, e.clientY);
    if (!isHitWatermark(pt.cx, pt.cy)) {
      draggingWm = false;
      return;
    }

    draggingWm = true;
    dragMoved = false;
    dragStartClientX = e.clientX;
    dragStartClientY = e.clientY;
    dragStartCanvasX = pt.cx;
    dragStartCanvasY = pt.cy;
    dragOrigPosX = state.posX;
    dragOrigPosY = state.posY;
  });

  global.addEventListener('pointermove', (e) => {
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (activePointers.size >= 2 && state.mode === 'camera') {
      const pts = Array.from(activePointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (pinchStartDist > 0) {
        setZoomLevel(pinchStartZoom * (dist / pinchStartDist), true);
      }
      return;
    }

    if (!draggingWm) return;
    if (!dragMoved && Math.hypot(e.clientX - dragStartClientX, e.clientY - dragStartClientY) < 6) {
      return;
    }
    dragMoved = true;
    const pt = clientToCanvasPoint(e.clientX, e.clientY);
    const dx = (pt.cx - dragStartCanvasX) / pt.cw;
    const dy = (pt.cy - dragStartCanvasY) / pt.ch;
    state.posX = Math.max(0.02, Math.min(0.98, dragOrigPosX + dx));
    state.posY = Math.max(0.04, Math.min(0.98, dragOrigPosY + dy));
  });

  function endPointer(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) pinchStartDist = 0;
    draggingWm = false;
  }
  global.addEventListener('pointerup', endPointer);
  global.addEventListener('pointercancel', endPointer);

  // ---------- 底部四栏导航（照片编辑 | 视频 | 照片 | 拼图汇报） ----------
  function setNav(nav) {
    document.querySelectorAll('.bottom-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.nav === nav);
    });

    const shutter = $('btnMainShutter');
    const videoBar = $('videoBar');
    const photoBar = $('photoBar');
    const btnImportVid = $('btnImportLocalVideo');
    const btnBackLive = $('btnBackToLive');
    const rightRail = $('rightRail');

    if (nav === 'videoCam') {
      const wasCamera = state.mode === 'camera';
      state.mode = 'camera';
      state.cameraAction = 'video';
      mainCanvas.classList.remove('contain-mode');
      shutter.classList.remove('photo-mode');
      videoBar.classList.remove('show');
      photoBar.classList.remove('show');
      btnImportVid.style.display = 'inline-flex';
      btnBackLive.style.display = 'none';
      rightRail.style.display = 'flex';
      srcVideo.pause();
      if (!wasCamera) media.startCamera();
      return;
    }

    if (nav === 'photoCam') {
      const wasCamera = state.mode === 'camera';
      state.mode = 'camera';
      state.cameraAction = 'photo';
      mainCanvas.classList.remove('contain-mode');
      shutter.classList.add('photo-mode');
      videoBar.classList.remove('show');
      photoBar.classList.remove('show');
      btnImportVid.style.display = 'none';
      btnBackLive.style.display = 'none';
      rightRail.style.display = 'flex';
      srcVideo.pause();
      if (!wasCamera) media.startCamera();
      return;
    }

    if (nav === 'photoEdit' || nav === 'collage') {
      state.mode = 'photo';
      mainCanvas.classList.add('contain-mode');
      shutter.classList.add('photo-mode');
      videoBar.classList.remove('show');
      photoBar.classList.add('show');
      btnImportVid.style.display = 'none';
      btnBackLive.style.display = 'inline-flex';
      rightRail.style.display = 'none';
      media.stopCamera();
      $('camFallback').classList.remove('show');
      if (!state.photos.length) {
        showToast(nav === 'collage' ? '请选择 2 张以上照片生成汇报拼图' : '请选择本地照片添加高清水印');
      }
    }
  }

  function enterImportedVideoMode() {
    state.mode = 'video';
    mainCanvas.classList.add('contain-mode');
    $('videoBar').classList.add('show');
    $('photoBar').classList.remove('show');
    $('btnImportLocalVideo').style.display = 'inline-flex';
    $('btnBackToLive').style.display = 'inline-flex';
    $('rightRail').style.display = 'none';
    media.stopCamera();
    $('camFallback').classList.remove('show');
  }

  document.querySelectorAll('.bottom-tab').forEach((btn) => {
    btn.onclick = () => setNav(btn.dataset.nav);
  });

  // ---------- 抽屉开关 ----------
  function openWmDrawer(targetPane) {
    $('wmDrawer').classList.add('show');
    if (targetPane) {
      document.querySelectorAll('.sub-tab').forEach((b) => b.classList.toggle('active', b.dataset.pane === targetPane));
      document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('active', p.id === targetPane));
    }
  }
  $('btnOpenWmDrawer').onclick = () => openWmDrawer('paneTpl');
  $('btnQuickContent').onclick = () => openWmDrawer('paneContent');
  $('btnCloseWmDrawer').onclick = () => $('wmDrawer').classList.remove('show');

  $('btnOpenMenu').onclick = () => $('menuDrawer').classList.add('show');
  $('btnCloseMenu').onclick = () => $('menuDrawer').classList.remove('show');
  $('btnTopVerify').onclick = () => {
    showToast(`🛡️ 防伪码 ${state.antiCode} · 时间真实可验（点击可自定义）`);
    openWmDrawer('paneStyle');
  };

  // 点击遮罩空白处关闭抽屉
  ['wmDrawer', 'menuDrawer', 'timeModal'].forEach((id) => {
    const el = $(id);
    if (el) {
      el.addEventListener('click', (e) => {
        if (e.target === el) el.classList.remove('show');
      });
    }
  });

  document.querySelectorAll('.sub-tab').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('.sub-tab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(btn.dataset.pane).classList.add('active');
    };
  });

  // ---------- 顶部闪光灯/补光灯 ----------
  $('btnFlashToggle').onclick = async () => {
    flashOn = !flashOn;
    const slash = $('flashSlash');
    if (slash) slash.style.display = flashOn ? 'none' : 'block';
    const track = state.camStream && state.camStream.getVideoTracks && state.camStream.getVideoTracks()[0];
    if (track && typeof track.applyConstraints === 'function') {
      try {
        await track.applyConstraints({ advanced: [{ torch: flashOn }] });
        showToast(flashOn ? '🔦 已开启补光灯' : '已关闭补光灯');
        return;
      } catch {}
    }
    showToast(flashOn ? '当前镜头不支持硬件常亮灯' : '已关闭闪光灯');
  };

  // ---------- 右侧悬浮栏：点击切换 1x/2x + 上下滑动平滑无级缩放（1.0x~5.0x） ----------
  function syncZoomUI() {
    const z = Number(state.zoomLevel || 1.0);
    const isHigh = z >= 1.5;
    const b2 = $('btnZoom2x');
    const b1 = $('btnZoom1x');
    b2.classList.toggle('active', isHigh);
    b1.classList.toggle('active', !isHigh);
    b2.textContent = isHigh ? `${z.toFixed(1)}x` : '2';
    b1.textContent = !isHigh ? (z > 1.04 ? `${z.toFixed(1)}x` : '1x') : '1';
  }

  let zoomSlideActive = false;
  let zoomSlideMoved = false;
  let zoomSlideStartY = 0;
  let zoomSlideStartVal = 1.0;

  const zoomZone = $('zoomTouchZone');
  if (zoomZone) {
    zoomZone.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      zoomSlideActive = true;
      zoomSlideMoved = false;
      zoomSlideStartY = e.clientY;
      zoomSlideStartVal = Number(state.zoomLevel || 1.0);
      if (zoomZone.setPointerCapture) {
        try { zoomZone.setPointerCapture(e.pointerId); } catch {}
      }
    });
    zoomZone.addEventListener('pointermove', (e) => {
      if (!zoomSlideActive) return;
      e.stopPropagation();
      const dy = zoomSlideStartY - e.clientY; // 向上滑 dy > 0 放大，向下滑 dy < 0 缩小
      if (!zoomSlideMoved && Math.abs(dy) < 6) return;
      zoomSlideMoved = true;
      setZoomLevel(zoomSlideStartVal + dy / 55, true);
    });
    const endZoomSlide = (e) => {
      if (!zoomSlideActive) return;
      e.stopPropagation();
      zoomSlideActive = false;
    };
    zoomZone.addEventListener('pointerup', endZoomSlide);
    zoomZone.addEventListener('pointercancel', endZoomSlide);
  }

  $('btnZoom2x').onclick = (e) => {
    e.stopPropagation();
    if (zoomSlideMoved) { zoomSlideMoved = false; return; }
    setZoomLevel(2.0, true);
  };
  $('btnZoom1x').onclick = (e) => {
    e.stopPropagation();
    if (zoomSlideMoved) { zoomSlideMoved = false; return; }
    setZoomLevel(1.0, true);
  };

  $('btnCamRatio').onclick = () => {
    const order = [
      { val: '9:16', label: '广角' },
      { val: '3:4', label: '3:4' },
      { val: '16:9', label: '16:9' }
    ];
    const idx = order.findIndex((x) => x.val === state.camRatio);
    const next = order[(idx + 1) % order.length];
    state.camRatio = next.val;
    $('btnCamRatio').textContent = next.label;
    if (state.mode === 'camera') media.startCamera();
    showToast(`已切换取景比例：${next.val}`);
  };

  // ---------- 主快门与相册缩略图 ----------
  $('btnMainShutter').onclick = () => {
    if (state.mode === 'video') {
      media.exportWatermarkedVideo();
      return;
    }
    if (state.mode === 'photo') {
      if (!state.photos.length) $('filePhotos').click();
      else media.exportAllPhotos();
      return;
    }
    // 实时相机模式
    if (state.cameraAction === 'video') {
      state.isRecording ? media.stopLiveRecording() : media.startLiveRecording();
    } else {
      media.snapLivePhoto();
    }
  };

  $('btnAlbumEntry').onclick = () => {
    if (state.lastBlob) {
      media.openResultModal(
        state.lastMediaType || 'image',
        state.lastBlob,
        state.lastFileName,
        '最近生成的水印文件'
      );
    } else {
      setNav('photoEdit');
      $('filePhotos').click();
    }
  };

  // ---------- 模板卡片与表单绑定 ----------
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
  $('chkHighContrast').onchange = (e) => { state.highContrastBg = e.target.checked; };
  $('chkGuide').onchange = (e) => { state.showGuide = e.target.checked; };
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

  // 镜头与媒体导入
  $('btnRetryCam').onclick = media.startCamera;
  $('btnFlipCam').onclick = () => {
    state.facingMode = state.facingMode === 'environment' ? 'user' : 'environment';
    if (state.mode === 'camera') media.startCamera();
  };
  $('btnNativePhoto').onclick = () => $('fileNativePhoto').click();
  $('fileNativePhoto').onchange = (e) => {
    if (e.target.files[0]) {
      setNav('photoEdit');
      media.loadPhotoFiles(e.target.files);
    }
  };

  $('btnImportLocalVideo').onclick = () => $('fileVideo').click();
  $('btnBackToLive').onclick = () => setNav('videoCam');
  $('fileVideo').onchange = (e) => {
    if (e.target.files[0]) {
      enterImportedVideoMode();
      media.loadVideoFile(e.target.files[0]);
    }
  };
  $('btnExportSpeed').onclick = () => {
    state.vidExportFast = !state.vidExportFast;
    $('btnExportSpeed').textContent = state.vidExportFast ? '⚡ 2x静音' : '🔊 1x原声';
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
  $('btnJumpEnd').onclick = () => { if (state.vidLoaded) srcVideo.currentTime = Math.max(0, (srcVideo.duration || 0) - 0.05); };
  $('btnJumpBack').onclick = () => { if (state.vidLoaded) srcVideo.currentTime = Math.max(0, srcVideo.currentTime - 1); };
  $('btnJumpFwd').onclick = () => { if (state.vidLoaded) srcVideo.currentTime = Math.min(srcVideo.duration || 0, srcVideo.currentTime + 1); };

  // 照片与拼图
  $('btnPickPhotos').onclick = () => $('filePhotos').click();
  $('filePhotos').onchange = (e) => media.loadPhotoFiles(e.target.files);
  $('btnExportPhotos').onclick = media.exportAllPhotos;
  $('btnMakeCollage').onclick = media.makeCollage;

  // 导出弹窗按钮
  $('btnShareResult').onclick = media.shareOrSaveResult;
  $('btnDownloadResult').onclick = async () => {
    if (state.lastBlob) {
      await YinjiApp.native.shareBlobNative(
        state.lastBlob,
        state.lastFileName,
        state.lastMediaType || 'image'
      );
    }
  };
  $('btnCloseExport').onclick = () => {
    state.isExporting = false;
    $('resultVideo').pause();
    $('exportModal').classList.remove('show');
  };

  // Logo & 防伪码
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

  // ---------- 统一实时定位触发（取景器右侧圆标 + 抽屉定位按钮共用） ----------
  async function triggerRealLocation() {
    const btn = $('btnGetGPS');
    const railBtn = $('btnQuickLocate');
    const hint = $('locStatusHint');
    if (btn) { btn.textContent = '📡 定位中...'; btn.disabled = true; }
    if (railBtn) railBtn.classList.add('spinning');
    if (hint) {
      hint.style.display = 'block';
      hint.style.color = '#93c5fd';
      hint.textContent = '正在获取手机坐标并解析中文地名...';
    }
    showToast('正在定位并解析当前中文地点...');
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
      showToast(`📍 ${loc.address}`, 3000);
    } catch (err) {
      const msg = (err && err.message) || '定位失败，请检查系统定位开关与权限';
      if (hint) {
        hint.style.color = '#fca5a5';
        hint.textContent = `⚠️ ${msg}`;
      }
      showToast(`⚠️ ${msg}`, 3600);
    } finally {
      if (btn) { btn.textContent = '📍 实时定位'; btn.disabled = false; }
      if (railBtn) railBtn.classList.remove('spinning');
    }
  }
  $('btnGetGPS').onclick = triggerRealLocation;
  $('btnQuickLocate').onclick = triggerRealLocation;

  // ---------- 改时间弹窗 ----------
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

  // ---------- 预设管理 ----------
  function renderPresets() {
    const list = $('presetList');
    const presets = YinjiApp.storage.getPresets();
    if (!presets.length) {
      list.innerHTML = '<div style="font-size:12px;color:var(--muted);">暂无预设，点击右上角「存当前为预设」可快速保存当前模板与地点。</div>';
      return;
    }
    list.innerHTML = '';
    presets.forEach((pr, idx) => {
      const row = document.createElement('div');
      row.className = 'switch-row';
      row.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${pr.name}</span>
        <div style="display:flex;gap:6px;">
          <button class="mini-btn" data-load="${idx}" style="background:var(--primary);">应用</button>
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
        $('menuDrawer').classList.remove('show');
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

  const runtimeEl = $('lblRuntimeEnv');
  if (runtimeEl && YinjiApp.native) {
    runtimeEl.textContent = YinjiApp.native.getRuntimeLabel();
  }

  if (document.fonts && typeof document.fonts.load === 'function') {
    Promise.all([
      document.fonts.load('500 80px "YinjiDIN"'),
      document.fonts.load('600 24px "YinjiDIN"')
    ]).catch(() => {});
  }

  YinjiApp.updater.init();
  media.startCamera();
  requestAnimationFrame(renderFrame);
})(window);
