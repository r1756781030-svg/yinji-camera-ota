(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;
  const { $, showToast } = YinjiApp;
  const { TEMPLATES, POS_MAP } = YinjiApp.config;
  const state = YinjiApp.state;
  const settingsApi = YinjiApp.settingsApi;
  const settings = settingsApi.settings;
  const { pad2, syncTimeDock, syncTimeModalUI, shiftBaseTime } = YinjiApp.time;
  const { drawWatermarkOnContext } = YinjiApp.watermark;
  const media = YinjiApp.media;

  const mainCanvas = $('mainCanvas');
  const ctx = mainCanvas.getContext('2d', { alpha: true });
  const camVideo = $('camVideo');
  const srcVideo = $('srcVideo');
  const cameraApp = $('cameraApp');

  let flashOn = false;
  let hwZoomSupported = false;
  let hwZoomMin = 1.0;
  let hwZoomMax = 1.0;

  function applyHardwareZoomIfAvailable(targetZoom) {
    const track = state.camStream && state.camStream.getVideoTracks && state.camStream.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== 'function') {
      hwZoomSupported = false;
      return 1.0;
    }
    try {
      const caps = track.getCapabilities();
      if (caps && caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number' && caps.zoom.max > caps.zoom.min) {
        hwZoomSupported = true;
        hwZoomMin = caps.zoom.min;
        hwZoomMax = caps.zoom.max;
        const hwTarget = Math.max(hwZoomMin, Math.min(hwZoomMax, targetZoom));
        track.applyConstraints({ advanced: [{ zoom: hwTarget }] }).catch(() => {});
        return targetZoom / hwTarget;
      }
    } catch {}
    hwZoomSupported = false;
    return targetZoom;
  }

  function drawCameraWithZoom(targetCtx, videoEl, cw, ch, zoomVal) {
    const sw = videoEl.videoWidth || 720;
    const sh = videoEl.videoHeight || 1280;
    const z = Math.max(0.6, Math.min(5.0, Number(zoomVal || 1.0)));

    // 关键修正：1.0x 严格使用完整无裁切自然视野（scaleContain，彻底杜绝任何额外数字放大！）
    const scaleContain = Math.min(cw / sw, ch / sh);
    const scaleCover = Math.max(cw / sw, ch / sh);
    // 仅当视频比例与画布极其接近（差异 < 8%）时才轻微铺满，否则保持 100% 原始宽广视野不裁切
    const baseScale = scaleCover <= scaleContain * 1.08 ? scaleCover : scaleContain;

    let drawScale;
    if (z < 1.0) {
      // 若硬件镜头支持真广角(<1.0x)，硬件已拉宽视野，画布保持 1:1；否则缩至 0.92 完整宽幅
      drawScale = hwZoomSupported && hwZoomMin < 1.0 ? baseScale : scaleContain;
    } else {
      const digitalFactor = hwZoomSupported ? Math.max(1.0, z / Math.max(1.0, hwZoomMax)) : z;
      drawScale = baseScale * digitalFactor;
    }

    const dw = sw * drawScale;
    const dh = sh * drawScale;
    const dx = (cw - dw) / 2;
    const dy = (ch - dh) / 2;

    targetCtx.save();
    targetCtx.fillStyle = '#000000';
    targetCtx.fillRect(0, 0, cw, ch);

    // 电子屏拍摄优化：轻度平滑去摩尔纹与对比增强
    if (settings.screenOptimize) {
      targetCtx.filter = 'contrast(1.06) saturate(1.04) blur(0.35px)';
    }

    // 自拍镜像：前置摄像头水平镜像人像，但水印文字保持正向可读
    if (state.facingMode === 'user' && settings.selfieMirror) {
      targetCtx.translate(cw, 0);
      targetCtx.scale(-1, 1);
    }

    targetCtx.drawImage(videoEl, 0, 0, sw, sh, dx, dy, dw, dh);
    targetCtx.restore();
  }
  YinjiApp.drawCameraWithZoom = drawCameraWithZoom;

  // ---------- 拍摄参考线绘制（无 / 九宫格 / 安全边距 / 十字中心） ----------
  function drawGuideOverlay(c, cw, ch) {
    const mode = settings.guideMode || 'none';
    if (mode === 'none') return;
    c.save();
    c.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    c.lineWidth = 1.5;
    if (mode === 'grid') {
      c.beginPath();
      c.moveTo(cw / 3, 0); c.lineTo(cw / 3, ch);
      c.moveTo((cw * 2) / 3, 0); c.lineTo((cw * 2) / 3, ch);
      c.moveTo(0, ch / 3); c.lineTo(cw, ch / 3);
      c.moveTo(0, (ch * 2) / 3); c.lineTo(cw, (ch * 2) / 3);
      c.stroke();
    } else if (mode === 'margin') {
      const mx = cw * 0.04;
      const my = ch * 0.04;
      c.strokeStyle = 'rgba(56, 189, 248, 0.78)';
      c.setLineDash([8, 6]);
      c.strokeRect(mx, my, cw - mx * 2, ch - my * 2);
      c.setLineDash([]);
    } else if (mode === 'cross') {
      const cx = cw / 2;
      const cy = ch / 2;
      c.beginPath();
      c.moveTo(cx - 28, cy); c.lineTo(cx + 28, cy);
      c.moveTo(cx, cy - 28); c.lineTo(cx, cy + 28);
      c.stroke();
    }
    c.restore();
  }

  // ---------- 主渲染循环 ----------
  function renderFrame() {
    syncTimeDock();

    const shell = $('canvasShell');
    let src = null;
    let cw = 720;
    let ch = 1280;

    if (state.mode === 'camera') {
      if (state.isRecording && state.recLockedCanvasSize) {
        cw = state.recLockedCanvasSize.w;
        ch = state.recLockedCanvasSize.h;
      } else {
        const rw = (shell && shell.clientWidth) || 390;
        const rh = (shell && shell.clientHeight) || 640;
        cw = 720;
        // 强制偶数高度，严格满足安卓 H.264 YUV420 硬件编码规范
        ch = Math.max(460, Math.round((cw * (rh / rw)) / 2) * 2);
      }
      if (state.camReady && camVideo.videoWidth > 0) src = camVideo;
    } else if (state.mode === 'video') {
      if (state.vidLoaded && srcVideo.videoWidth > 0) {
        src = srcVideo;
        const maxEdge = 1280;
        const r = Math.min(1, maxEdge / Math.max(srcVideo.videoWidth, srcVideo.videoHeight));
        cw = Math.max(360, Math.round((srcVideo.videoWidth * r) / 2) * 2);
        ch = Math.max(360, Math.round((srcVideo.videoHeight * r) / 2) * 2);
      }
    } else if (state.mode === 'photo') {
      const p = state.photos[state.photoIdx];
      if (p) {
        src = p.img;
        if (YinjiApp.annotateStudio) {
          const sz = YinjiApp.annotateStudio.getPhotoCropSize(p, 1280);
          cw = sz.cw;
          ch = sz.ch;
        } else {
          const maxEdge = 1280;
          const r = Math.min(1, maxEdge / Math.max(p.img.width, p.img.height));
          cw = Math.max(360, Math.round(p.img.width * r));
          ch = Math.max(360, Math.round(p.img.height * r));
        }
      } else {
        cw = 720;
        ch = 960;
      }
    }

    if (mainCanvas.width !== cw || mainCanvas.height !== ch) {
      mainCanvas.width = cw;
      mainCanvas.height = ch;
    }

    ctx.save();
    if (state.mode === 'camera' && YinjiApp.nativeCam && YinjiApp.nativeCam.isActive()) {
      // 原生 CameraX 透底模式：清空画布保持 100% 透明，只在上层绘制清爽矢量水印与参考线
      ctx.clearRect(0, 0, cw, ch);
    } else if (src) {
      if (state.mode === 'camera') {
        drawCameraWithZoom(ctx, src, cw, ch, state.zoomLevel || 1.0);
      } else if (state.mode === 'photo' && YinjiApp.annotateStudio && state.photos[state.photoIdx]) {
        YinjiApp.annotateStudio.drawCroppedPhotoAndStrokes(ctx, state.photos[state.photoIdx], cw, ch);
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
      ctx.font = `600 ${Math.round(cw * 0.04)}px -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      const tip = state.mode === 'video'
        ? '点击上方「导入视频加水印」载入视频'
        : state.mode === 'photo'
          ? '点击下方「选照片」导入图片或生成拼图'
          : '正在启动摄像头取景...';
      ctx.fillText(tip, cw / 2, ch * 0.44);
      ctx.textAlign = 'left';
    }

    drawGuideOverlay(ctx, cw, ch);
    if (state.mode === 'photo') {
      const batch = YinjiApp.batch;
      const photoDate = batch ? batch.getPhotoDate(state.photoIdx) : new Date(state.baseEpochMs);
      if (!batch || batch.wmEnabled) {
        state.lastWmBox = drawWatermarkOnContext(ctx, cw, ch, photoDate);
      } else {
        state.lastWmBox = null;
      }
      if (batch) {
        batch.drawBatchTextOnContext(ctx, cw, ch, state.photoIdx, photoDate);
      }
    } else {
      state.lastWmBox = drawWatermarkOnContext(ctx, cw, ch);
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

  // ---------- 精准命中水印才可拖拽 + 双指捏合缩放 ----------
  let draggingWm = false;
  let dragMoved = false;
  let dragStartClientX = 0;
  let dragStartClientY = 0;
  let dragStartCanvasX = 0;
  let dragStartCanvasY = 0;
  let dragOrigPosX = 0.04;
  let dragOrigPosY = 0.96;

  function clientToCanvasPoint(clientX, clientY) {
    const rect = mainCanvas.getBoundingClientRect();
    const cw = mainCanvas.width || 720;
    const ch = mainCanvas.height || 1280;
    const scale = Math.min(rect.width / cw, rect.height / ch);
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
    const pad = 18;
    return (
      cx >= box.x - pad &&
      cx <= box.x + box.w + pad &&
      cy >= box.y - pad &&
      cy <= box.y + box.h + pad
    );
  }

  function isHitBadge(cx, cy) {
    const box = state.lastBadgeBox;
    if (!box || !state.showBadge) return false;
    const pad = 16;
    return (
      cx >= box.x - pad &&
      cx <= box.x + box.w + pad &&
      cy >= box.y - pad &&
      cy <= box.y + box.h + pad
    );
  }

  const activePointers = new Map();
  let pinchStartDist = 0;
  let pinchStartZoom = 1.0;

  let zoomPillTimer = null;
  function setZoomLevel(nextZoom, showHud = true) {
    const minZ = (YinjiApp.nativeCam && YinjiApp.nativeCam.isActive() && typeof state.nativeZoomMin === 'number')
      ? Math.min(0.6, state.nativeZoomMin)
      : 0.6;
    const maxZ = (YinjiApp.nativeCam && YinjiApp.nativeCam.isActive() && typeof state.nativeZoomMax === 'number')
      ? Math.min(8.0, state.nativeZoomMax)
      : 5.0;
    const clamped = Math.max(minZ, Math.min(maxZ, Math.round(nextZoom * 20) / 20));
    state.zoomLevel = clamped;
    if (YinjiApp.nativeCam && YinjiApp.nativeCam.isActive()) {
      YinjiApp.nativeCam.setZoom(clamped).catch(() => {});
    } else {
      applyHardwareZoomIfAvailable(clamped);
    }
    syncZoomUI();

    if (showHud) {
      const pill = $('zoomHudPill');
      if (pill) {
        pill.textContent = clamped < 0.98 ? `${clamped.toFixed(1)}x 广角` : `${clamped.toFixed(1)}x`;
        pill.classList.add('show');
        clearTimeout(zoomPillTimer);
        zoomPillTimer = setTimeout(() => pill.classList.remove('show'), 950);
      }
    }
  }

  let focusRingTimer = null;
  function showFocusRingAndTrigger(clientX, clientY) {
    if (!YinjiApp.nativeCam || !YinjiApp.nativeCam.isActive() || state.mode !== 'camera') return;
    const shell = $('canvasShell');
    const ring = $('focusRing');
    if (!shell) return;
    const rect = shell.getBoundingClientRect();
    const nx = Math.max(0.05, Math.min(0.95, (clientX - rect.left) / rect.width));
    const ny = Math.max(0.05, Math.min(0.95, (clientY - rect.top) / rect.height));
    YinjiApp.nativeCam.focusAt(nx, ny).catch(() => {});
    if (ring) {
      ring.style.left = `${clientX - rect.left}px`;
      ring.style.top = `${clientY - rect.top}px`;
      ring.classList.add('show');
      clearTimeout(focusRingTimer);
      focusRingTimer = setTimeout(() => ring.classList.remove('show'), 700);
    }
  }

  let wmTapPointerId = null;
  let wmTapStartMs = 0;
  let draggingText = false;
  let textTapPointerId = null;
  let badgeTapPointerId = null;
  let badgeTapStartPt = null;
  let dragOrigTextPosX = 0.04;
  let dragOrigTextPosY = 0.06;

  mainCanvas.addEventListener('pointerdown', (e) => {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size >= 2) {
      draggingWm = false;
      draggingText = false;
      wmTapPointerId = null;
      textTapPointerId = null;
      badgeTapPointerId = null;
      const pts = Array.from(activePointers.values());
      pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      pinchStartZoom = state.zoomLevel || 1.0;
      return;
    }

    const pt = clientToCanvasPoint(e.clientX, e.clientY);

    // 照片编辑模式下若开启了「现场标注画笔」（红框/箭头/画笔/马赛克），优先进入绘制
    if (YinjiApp.annotateStudio && YinjiApp.annotateStudio.isDrawingActive()) {
      YinjiApp.annotateStudio.beginStroke(pt.cx / Math.max(1, pt.cw), pt.cy / Math.max(1, pt.ch));
      return;
    }

    // 照片编辑模式下优先检测是否点中「批量文字块」（支持自由拖动 + 单击直接改字）
    if (state.mode === 'photo' && YinjiApp.batch && YinjiApp.batch.isHitBatchText(pt.cx, pt.cy)) {
      draggingText = true;
      draggingWm = false;
      dragMoved = false;
      textTapPointerId = e.pointerId;
      badgeTapPointerId = null;
      wmTapStartMs = Date.now();
      dragStartClientX = e.clientX;
      dragStartClientY = e.clientY;
      dragStartCanvasX = pt.cx;
      dragStartCanvasY = pt.cy;
      dragOrigTextPosX = YinjiApp.batch.textPosX;
      dragOrigTextPosY = YinjiApp.batch.textPosY;
      return;
    }

    // 优先检测是否点击右下角「锐印水印」官方角标 → 直接跳转角标与 Logo 编辑页
    if (isHitBadge(pt.cx, pt.cy)) {
      draggingWm = false;
      draggingText = false;
      wmTapPointerId = null;
      textTapPointerId = null;
      badgeTapPointerId = e.pointerId;
      badgeTapStartPt = { x: e.clientX, y: e.clientY };
      wmTapStartMs = Date.now();
      return;
    }

    if (!isHitWatermark(pt.cx, pt.cy)) {
      draggingWm = false;
      draggingText = false;
      wmTapPointerId = null;
      textTapPointerId = null;
      badgeTapPointerId = null;
      showFocusRingAndTrigger(e.clientX, e.clientY);
      return;
    }

    draggingWm = true;
    draggingText = false;
    dragMoved = false;
    wmTapPointerId = e.pointerId;
    badgeTapPointerId = null;
    wmTapStartMs = Date.now();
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
      if (pinchStartDist > 0) setZoomLevel(pinchStartZoom * (dist / pinchStartDist), true);
      return;
    }

    if (YinjiApp.annotateStudio && YinjiApp.annotateStudio.activeStroke) {
      const pt = clientToCanvasPoint(e.clientX, e.clientY);
      YinjiApp.annotateStudio.moveStroke(pt.cx / Math.max(1, pt.cw), pt.cy / Math.max(1, pt.ch));
      return;
    }

    if (!draggingWm && !draggingText) return;
    if (!dragMoved && Math.hypot(e.clientX - dragStartClientX, e.clientY - dragStartClientY) < 9) return;
    dragMoved = true;
    const pt = clientToCanvasPoint(e.clientX, e.clientY);
    const dx = (pt.cx - dragStartCanvasX) / pt.cw;
    const dy = (pt.cy - dragStartCanvasY) / pt.ch;
    if (draggingText && YinjiApp.batch) {
      YinjiApp.batch.textPosX = Math.max(0.02, Math.min(0.98, dragOrigTextPosX + dx));
      YinjiApp.batch.textPosY = Math.max(0.02, Math.min(0.98, dragOrigTextPosY + dy));
      YinjiApp.storage.saveBatchState({ textPosX: YinjiApp.batch.textPosX, textPosY: YinjiApp.batch.textPosY });
    } else if (draggingWm) {
      state.posX = Math.max(0.02, Math.min(0.98, dragOrigPosX + dx));
      state.posY = Math.max(0.04, Math.min(0.98, dragOrigPosY + dy));
      state.posPreset = 'custom';
      YinjiApp.storage.saveWatermarkState();
    }
  });

  function endPointer(e) {
    if (YinjiApp.annotateStudio && YinjiApp.annotateStudio.activeStroke) {
      YinjiApp.annotateStudio.finishStroke();
      activePointers.delete(e.pointerId);
      return;
    }

    const isBadgeQuickTap =
      e.type === 'pointerup' &&
      e.pointerId === badgeTapPointerId &&
      badgeTapStartPt &&
      Math.hypot(e.clientX - badgeTapStartPt.x, e.clientY - badgeTapStartPt.y) < 12 &&
      Date.now() - wmTapStartMs < 550;

    const isTextQuickTap =
      e.type === 'pointerup' &&
      draggingText &&
      !dragMoved &&
      e.pointerId === textTapPointerId &&
      Date.now() - wmTapStartMs < 550;

    const isWmQuickTap =
      e.type === 'pointerup' &&
      draggingWm &&
      !dragMoved &&
      e.pointerId === wmTapPointerId &&
      Date.now() - wmTapStartMs < 550;

    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) pinchStartDist = 0;
    draggingWm = false;
    draggingText = false;
    wmTapPointerId = null;
    textTapPointerId = null;
    badgeTapPointerId = null;
    badgeTapStartPt = null;

    if (isBadgeQuickTap) {
      openWmDrawer('paneStyle');
      setTimeout(() => {
        const logoBtn = $('btnUploadLogo');
        if (logoBtn && typeof logoBtn.scrollIntoView === 'function') {
          logoBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 60);
      showToast('已进入角标与 Logo 编辑', 1600);
      return;
    }

    if (isTextQuickTap && YinjiApp.batch) {
      YinjiApp.batch.openBatchDrawer('paneBatchText');
      return;
    }

    // 单击取景器里的水印本体 → 自动进入水印编辑页面（拖动则只移动位置不弹窗）
    if (isWmQuickTap) {
      openWmDrawer('paneContent');
    }
  }
  global.addEventListener('pointerup', endPointer);
  global.addEventListener('pointercancel', endPointer);

  // ---------- 底部四栏导航（严格复刻图1视频模式 vs 图2照片纯白底栏模式） ----------
  function setNav(nav) {
    settingsApi.saveLastNav(nav);
    document.querySelectorAll('.bottom-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.nav === nav);
    });

    const videoBar = $('videoBar');
    const photoBar = $('photoBar');
    const btnImportVid = $('btnImportLocalVideo');
    const btnBackLive = $('btnBackToLive');
    const btnLiveCol = $('btnToggleLiveCollage');
    const rightRail = $('rightRail');

    if (nav === 'videoCam') {
      const wasCamera = state.mode === 'camera';
      state.mode = 'camera';
      state.cameraAction = 'video';
      cameraApp.classList.remove('mode-photo-sheet');
      videoBar.classList.remove('show');
      photoBar.classList.remove('show');
      btnImportVid.style.display = 'inline-flex';
      btnBackLive.style.display = 'none';
      if (btnLiveCol) btnLiveCol.style.display = 'inline-flex';
      rightRail.style.display = 'flex';
      srcVideo.pause();
      if (!wasCamera) media.startCamera();
      if (YinjiApp.collageStudio) YinjiApp.collageStudio.renderLiveTray();
      if (YinjiApp.annotateStudio) YinjiApp.annotateStudio.syncUI();
      return;
    }

    if (nav === 'photoCam') {
      const wasCamera = state.mode === 'camera';
      state.mode = 'camera';
      state.cameraAction = 'photo';
      cameraApp.classList.add('mode-photo-sheet');
      videoBar.classList.remove('show');
      photoBar.classList.remove('show');
      btnImportVid.style.display = 'none';
      btnBackLive.style.display = 'none';
      if (btnLiveCol) btnLiveCol.style.display = 'inline-flex';
      rightRail.style.display = 'flex';
      srcVideo.pause();
      if (!wasCamera) media.startCamera();
      if (YinjiApp.collageStudio) YinjiApp.collageStudio.renderLiveTray();
      if (YinjiApp.annotateStudio) YinjiApp.annotateStudio.syncUI();
      return;
    }

    if (nav === 'photoEdit' || nav === 'collage') {
      state.mode = 'photo';
      cameraApp.classList.add('mode-photo-sheet');
      videoBar.classList.remove('show');
      photoBar.classList.add('show');
      btnImportVid.style.display = 'none';
      btnBackLive.style.display = 'inline-flex';
      if (btnLiveCol) btnLiveCol.style.display = 'none';
      rightRail.style.display = 'none';
      media.stopCamera();
      $('camFallback').classList.remove('show');
      if (YinjiApp.collageStudio) YinjiApp.collageStudio.renderLiveTray();
      if (YinjiApp.annotateStudio) YinjiApp.annotateStudio.syncUI();
      if (!state.photos.length) {
        showToast(nav === 'collage' ? '点「📂 多选照片」或「📸 边拍边拼」现拍现拼' : '点「📂 多选照片」一次选多张批量加字/加水印');
      }
    }
  }
  YinjiApp.setNav = setNav;

  function enterImportedVideoMode() {
    state.mode = 'video';
    cameraApp.classList.remove('mode-photo-sheet');
    $('videoBar').classList.add('show');
    if ($('btnToggleLiveCollage')) $('btnToggleLiveCollage').style.display = 'none';
    if (YinjiApp.collageStudio) YinjiApp.collageStudio.renderLiveTray();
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

  // ---------- 抽屉与全屏设置页 ----------
  function openWmDrawer(targetPane) {
    $('wmDrawer').classList.add('show');
    if (targetPane) {
      document.querySelectorAll('.sub-tab').forEach((b) => b.classList.toggle('active', b.dataset.pane === targetPane));
      document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('active', p.id === targetPane));
    }
    updateContextFieldsForTemplate();
    refreshTemplatePreviews();
  }
  YinjiApp.openWmDrawer = openWmDrawer;

  $('btnOpenWmDrawer').onclick = () => openWmDrawer('paneTpl');
  $('btnQuickContent').onclick = () => openWmDrawer('paneContent');
  $('btnCloseWmDrawer').onclick = () => $('wmDrawer').classList.remove('show');

  $('btnOpenMenu').onclick = () => {
    $('settingsPage').classList.add('show');
    if (YinjiApp.syncNativePreviewBounds) YinjiApp.syncNativePreviewBounds(false);
  };
  $('btnCloseSettings').onclick = () => {
    $('settingsPage').classList.remove('show');
    if (YinjiApp.syncNativePreviewBounds && state.mode === 'camera') {
      setTimeout(() => YinjiApp.syncNativePreviewBounds(true), 40);
    }
  };
  $('btnTopVerify').onclick = () => {
    showToast(`🛡️ 防伪码 ${state.antiCode} · 时间真实可验`);
    openWmDrawer('paneStyle');
  };

  ['wmDrawer', 'timeModal'].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('click', (e) => { if (e.target === el) el.classList.remove('show'); });
  });

  document.querySelectorAll('.sub-tab').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('.sub-tab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(btn.dataset.pane).classList.add('active');
      if (btn.dataset.pane === 'paneTpl') refreshTemplatePreviews();
    };
  });

  // ---------- 闪光灯 ----------
  $('btnFlashToggle').onclick = async () => {
    flashOn = !flashOn;
    const slash = $('flashSlash');
    if (slash) slash.style.display = flashOn ? 'none' : 'block';
    if (YinjiApp.nativeCam && YinjiApp.nativeCam.isActive()) {
      try {
        const res = await YinjiApp.nativeCam.setTorch(flashOn);
        showToast(res && res.ok ? (flashOn ? '🔦 已开启硬件补光灯' : '已关闭补光灯') : '当前镜头无硬件闪光灯');
        return;
      } catch {}
    }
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

  // ---------- 变焦栏（支持视频竖滑 & 照片横滑连续无级缩放 0.6x~5.0x） ----------
  function syncZoomUI() {
    const z = Number(state.zoomLevel || 1.0);
    const isHigh = z >= 1.5;
    const isWide = z < 0.92;
    const b2 = $('btnZoom2x');
    const b1 = $('btnZoom1x');
    const bw = $('btnCamRatio');
    b2.classList.toggle('active', isHigh);
    b1.classList.toggle('active', !isHigh && !isWide);
    bw.classList.toggle('active', isWide);
    b2.textContent = isHigh ? `${z.toFixed(1)}x` : '2';
    b1.textContent = !isHigh && !isWide ? (Math.abs(z - 1.0) > 0.04 ? `${z.toFixed(1)}x` : '1x') : '1';
    bw.textContent = isWide ? `${z.toFixed(1)}x` : '广角';
  }

  let zoomSlideActive = false;
  let zoomSlideMoved = false;
  let zoomStartX = 0;
  let zoomStartY = 0;
  let zoomStartVal = 1.0;

  const zoomZone = $('zoomTouchZone');
  if (zoomZone) {
    zoomZone.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      zoomSlideActive = true;
      zoomSlideMoved = false;
      zoomStartX = e.clientX;
      zoomStartY = e.clientY;
      zoomStartVal = Number(state.zoomLevel || 1.0);
      if (zoomZone.setPointerCapture) {
        try { zoomZone.setPointerCapture(e.pointerId); } catch {}
      }
    });
    zoomZone.addEventListener('pointermove', (e) => {
      if (!zoomSlideActive) return;
      e.stopPropagation();
      // 视频模式与照片模式现在统一在右侧竖排，均为「上滑放大、下滑缩小」
      const delta = zoomStartY - e.clientY;
      if (!zoomSlideMoved && Math.abs(delta) < 5) return;
      zoomSlideMoved = true;
      setZoomLevel(zoomStartVal + delta / 50, true);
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
  $('btnCamRatio').onclick = (e) => {
    e.stopPropagation();
    if (zoomSlideMoved) { zoomSlideMoved = false; return; }
    setZoomLevel(0.6, true);
  };

  // ---------- 主快门（支持照片模式下「长按拍视频」） ----------
  const shutterBtn = $('btnMainShutter');
  let longPressTimer = null;
  let longPressStartedRec = false;

  shutterBtn.addEventListener('pointerdown', (e) => {
    longPressStartedRec = false;
    if (state.mode === 'camera' && state.cameraAction === 'photo' && settings.longPressVideo && !state.isRecording) {
      longPressTimer = setTimeout(() => {
        longPressStartedRec = true;
        media.startLiveRecording();
      }, 360);
    }
  });

  function finishShutterPress() {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    if (longPressStartedRec) {
      longPressStartedRec = false;
      if (state.isRecording) media.stopLiveRecording();
      return;
    }
    if (state.mode === 'video') {
      media.exportWatermarkedVideo();
      return;
    }
    if (state.mode === 'photo') {
      if (!state.photos.length) $('filePhotos').click();
      else media.exportAllPhotos();
      return;
    }
    if (state.cameraAction === 'video') {
      state.isRecording ? media.stopLiveRecording() : media.startLiveRecording();
    } else {
      media.snapLivePhoto();
    }
  }

  shutterBtn.addEventListener('pointerup', finishShutterPress);
  shutterBtn.addEventListener('pointercancel', () => {
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
    if (longPressStartedRec && state.isRecording) media.stopLiveRecording();
    longPressStartedRec = false;
  });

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

  // ---------- 拍摄后快速加字标注 ----------
  if ($('btnApplyQuickAnnotate')) {
    $('btnApplyQuickAnnotate').onclick = () => {
      const txt = ($('inpQuickAnnotate').value || '').trim();
      if (!txt || !state.lastPhotoCanvas) {
        showToast('请输入要叠加的标注文字');
        return;
      }
      const c = state.lastPhotoCanvas;
      const cx = c.getContext('2d');
      const fs = Math.round(c.width * 0.042);
      cx.save();
      cx.font = `700 ${fs}px -apple-system, "PingFang SC", sans-serif`;
      const tw = cx.measureText(txt).width;
      const pad = Math.round(fs * 0.55);
      const x = Math.round(c.width * 0.04);
      const y = Math.round(c.height * 0.05);
      cx.fillStyle = 'rgba(239, 68, 68, 0.9)';
      YinjiApp.watermark.roundRect(cx, x, y, tw + pad * 2, fs + pad * 1.3, 10);
      cx.fill();
      cx.fillStyle = '#ffffff';
      cx.textBaseline = 'middle';
      cx.fillText(txt, x + pad, y + (fs + pad * 1.3) / 2);
      cx.restore();
      c.toBlob((blob) => {
        if (!blob) return;
        state.lastBlob = blob;
        $('resultImg').src = URL.createObjectURL(blob);
        showToast('✅ 已叠加文字标注，点击保存即可入相册');
      }, 'image/jpeg', 0.96);
    };
  }

  // ---------- 35 套模板可视化预览图卡片 + 星标收藏 + 搜索分类 + 智能上下文表单 ----------
  let activeTplCat = 'all';
  let tplSearchQuery = '';
  let showAllContentFields = false;

  function updateContextFieldsForTemplate() {
    const pane = $('paneContent');
    if (!pane) return;
    const tpl = TEMPLATES.find((t) => t.id === state.template);
    const coreMap = YinjiApp.config.TEMPLATE_CORE_FIELDS || {};
    const coreKeys = coreMap[state.template] || ['location', 'weather', 'note'];

    const hintEl = $('lblTplFieldHint');
    if (hintEl) {
      hintEl.textContent = `当前《${tpl ? tpl.name : state.template}》· 核心字段已自动置顶`;
    }
    const toggleBtn = $('btnToggleMoreFields');
    if (toggleBtn) {
      toggleBtn.textContent = showAllContentFields ? '仅看当前模板字段' : '展开全部字段';
    }

    // 扫描顶层字段块（.field 或 .field-row）按是否属于当前模板动态排序与显隐
    const blocks = Array.from(pane.children).filter((el) => el.id !== 'tplFieldBanner');
    const coreBlocks = [];
    const otherBlocks = [];

    blocks.forEach((el) => {
      const fkey = el.dataset.fkey || el.dataset.frow || '';
      const keys = fkey.split(',').map((s) => s.trim()).filter(Boolean);
      const isCore = keys.some((k) => coreKeys.includes(k));
      if (isCore) {
        el.style.display = '';
        el.classList.add('field-core-focus');
        coreBlocks.push(el);
      } else {
        el.classList.remove('field-core-focus');
        el.style.display = showAllContentFields ? '' : 'none';
        otherBlocks.push(el);
      }
    });

    // 把核心字段排到 banner 紧下方，非核心字段排在后面
    [...coreBlocks, ...otherBlocks].forEach((el) => pane.appendChild(el));
  }

  if ($('btnToggleMoreFields')) {
    $('btnToggleMoreFields').onclick = () => {
      showAllContentFields = !showAllContentFields;
      updateContextFieldsForTemplate();
    };
  }

  function refreshTemplatePreviews() {
    if (!YinjiApp.watermark || !YinjiApp.watermark.renderTemplatePreviewCanvas) return;
    document.querySelectorAll('.tpl-preview-canvas[data-tpl]').forEach((cv) => {
      YinjiApp.watermark.renderTemplatePreviewCanvas(cv, cv.dataset.tpl);
    });
  }

  function buildTemplateCategories() {
    const bar = $('tplCatBar');
    if (!bar || !YinjiApp.config.TEMPLATE_CATEGORIES) return;
    const favCount = (YinjiApp.storage && YinjiApp.storage.getFavTemplates) ? YinjiApp.storage.getFavTemplates().length : 0;
    bar.innerHTML = '';
    YinjiApp.config.TEMPLATE_CATEGORIES.forEach((cat) => {
      const chip = document.createElement('button');
      chip.className = 'tpl-cat-chip' + (activeTplCat === cat.id ? ' active' : '');
      chip.textContent = cat.id === 'fav' ? `⭐ 收藏(${favCount})` : cat.name;
      chip.onclick = () => {
        activeTplCat = cat.id;
        buildTemplateCategories();
        buildTemplateCards();
      };
      bar.appendChild(chip);
    });
  }

  function buildTemplateCards() {
    const grid = $('tplGrid');
    grid.innerHTML = '';
    const favs = (YinjiApp.storage && YinjiApp.storage.getFavTemplates) ? YinjiApp.storage.getFavTemplates() : [];
    const q = (tplSearchQuery || '').trim().toLowerCase();
    const list = TEMPLATES.filter((t) => {
      if (activeTplCat === 'fav' && !favs.includes(t.id)) return false;
      if (activeTplCat !== 'all' && activeTplCat !== 'fav' && t.cat !== activeTplCat) return false;
      if (q && !`${t.name} ${t.tag || ''} ${t.desc || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });

    if (!list.length) {
      grid.innerHTML = activeTplCat === 'fav'
        ? '<div style="grid-column:1/-1;text-align:center;color:var(--muted);padding:24px 0;font-size:13px;">暂无收藏模板，点模板右上角 ☆ 即可加入常用收藏</div>'
        : '<div style="grid-column:1/-1;text-align:center;color:var(--muted);padding:24px 0;font-size:13px;">未找到匹配的水印模板，换个关键词试试</div>';
      return;
    }

    list.forEach((t) => {
      const isFav = favs.includes(t.id);
      const btn = document.createElement('button');
      btn.className = 'tpl-item' + (state.template === t.id ? ' active' : '');
      btn.innerHTML = `
        <div class="tpl-preview-box">
          <canvas class="tpl-preview-canvas" data-tpl="${t.id}"></canvas>
          <span class="tpl-fav-btn${isFav ? ' is-fav' : ''}" data-fav-tpl="${t.id}" title="${isFav ? '取消收藏' : '收藏常用模板'}">${isFav ? '★' : '☆'}</span>
          ${t.featured ? '<span class="tpl-featured-tag">精选模板</span>' : ''}
          <div class="tpl-edit-overlay">
            <span class="tpl-edit-pill" data-edit-tpl="${t.id}">✎ 编辑</span>
          </div>
        </div>
        <div class="tpl-title">
          <span class="tpl-name">${t.name}</span>
        </div>`;
      btn.onclick = (ev) => {
        const favClick = ev.target && ev.target.closest && ev.target.closest('[data-fav-tpl]');
        if (favClick) {
          ev.stopPropagation();
          const res = YinjiApp.storage.toggleFavTemplate(t.id);
          buildTemplateCategories();
          buildTemplateCards();
          showToast(res.fav ? `⭐ 已收藏「${t.name}」` : `已取消收藏「${t.name}」`, 1400);
          return;
        }
        const isEditClick = ev.target && ev.target.closest && ev.target.closest('[data-edit-tpl]');
        if (isEditClick || state.template === t.id) {
          openWmDrawer('paneContent');
          return;
        }
        state.template = t.id;
        YinjiApp.storage.saveWatermarkState();
        updateContextFieldsForTemplate();
        document.querySelectorAll('.tpl-item').forEach((el) => el.classList.remove('active'));
        btn.classList.add('active');
        showToast(`已切换：${t.name}（再点进入编辑）`, 1600);
      };
      grid.appendChild(btn);
    });
    refreshTemplatePreviews();
  }

  if ($('inpSearchTpl')) {
    $('inpSearchTpl').oninput = (e) => {
      tplSearchQuery = e.target.value || '';
      buildTemplateCards();
    };
  }
  // 启动时将本地自动记忆的水印参数全部回填到表单控件
  function syncWatermarkFormFromState() {
    const setVal = (id, v) => { if ($(id) && v !== undefined && v !== null) $(id).value = v; };
    setVal('selTimeSep', state.timeSep);
    setVal('selSecStyle', state.secStyle);
    setVal('inpLocation', state.location);
    setVal('inpWeather', state.weather);
    setVal('inpPerson', state.person);
    setVal('inpTitle', state.title);
    setVal('inpCoord', state.coord);
    setVal('inpRows', state.rowsText);
    setVal('inpNote', state.note);
    setVal('inpPlateNo', state.plateNo);
    setVal('inpCountVal', state.countVal);
    setVal('inpRebarCount', state.rebarCount);
    setVal('inpContactPhone', state.contactPhone);
    setVal('inpBabyName', state.babyName);
    setVal('inpBabyDays', state.babyDays);
    setVal('inpBabyZodiac', state.babyZodiac);
    setVal('inpAccent', state.accent);
    setVal('inpBadgeBrand', state.badgeBrand);
    setVal('inpAntiCode', state.antiCode);
    setVal('inpCollageTitle', state.collageTitle);
    if ($('chkShowBadge')) $('chkShowBadge').checked = Boolean(state.showBadge);
    if ($('chkHighContrast')) $('chkHighContrast').checked = Boolean(state.highContrastBg);
    const scalePct = Math.round((state.scale || 1) * 100);
    const alphaPct = Math.round((state.alpha || 1) * 100);
    if ($('rngScale')) $('rngScale').value = scalePct;
    if ($('lblScale')) $('lblScale').textContent = scalePct + '%';
    if ($('rngAlpha')) $('rngAlpha').value = alphaPct;
    if ($('lblAlpha')) $('lblAlpha').textContent = alphaPct + '%';
    document.querySelectorAll('.pos-btn[data-pos]').forEach((b) => {
      b.classList.toggle('active', b.dataset.pos === state.posPreset);
    });
  }
  YinjiApp.syncWatermarkFormFromState = () => {
    syncWatermarkFormFromState();
    updateContextFieldsForTemplate();
    buildTemplateCards();
  };
  syncWatermarkFormFromState();
  updateContextFieldsForTemplate();
  buildTemplateCategories();
  buildTemplateCards();

  const rememberWm = () => YinjiApp.storage.saveWatermarkState();
  $('selTimeSep').onchange = (e) => { state.timeSep = e.target.value; rememberWm(); refreshTemplatePreviews(); };
  $('selSecStyle').onchange = (e) => { state.secStyle = e.target.value; rememberWm(); refreshTemplatePreviews(); };
  $('inpLocation').oninput = (e) => { state.location = e.target.value; rememberWm(); };
  $('inpWeather').oninput = (e) => { state.weather = e.target.value; rememberWm(); };
  $('inpPerson').oninput = (e) => { state.person = e.target.value; rememberWm(); };
  $('inpTitle').oninput = (e) => { state.title = e.target.value; rememberWm(); };
  $('inpCoord').oninput = (e) => { state.coord = e.target.value; rememberWm(); };
  $('inpRows').oninput = (e) => { state.rowsText = e.target.value; rememberWm(); };
  $('inpNote').oninput = (e) => { state.note = e.target.value; rememberWm(); };
  if ($('inpPlateNo')) $('inpPlateNo').oninput = (e) => { state.plateNo = e.target.value; rememberWm(); };
  if ($('inpCountVal')) $('inpCountVal').oninput = (e) => { state.countVal = e.target.value; rememberWm(); };
  if ($('inpRebarCount')) $('inpRebarCount').oninput = (e) => { state.rebarCount = e.target.value; rememberWm(); };
  if ($('inpContactPhone')) $('inpContactPhone').oninput = (e) => { state.contactPhone = e.target.value; rememberWm(); };
  if ($('inpBabyName')) $('inpBabyName').oninput = (e) => { state.babyName = e.target.value; rememberWm(); };
  if ($('inpBabyDays')) $('inpBabyDays').oninput = (e) => { state.babyDays = e.target.value; rememberWm(); };
  if ($('inpBabyZodiac')) $('inpBabyZodiac').oninput = (e) => { state.babyZodiac = e.target.value; rememberWm(); };
  if ($('inpCollageTitle')) $('inpCollageTitle').oninput = (e) => { state.collageTitle = e.target.value; rememberWm(); };
  $('inpAccent').oninput = (e) => { state.accent = e.target.value; rememberWm(); };
  $('inpBadgeBrand').oninput = (e) => { state.badgeBrand = e.target.value; rememberWm(); };
  $('inpAntiCode').oninput = (e) => { state.antiCode = e.target.value; rememberWm(); };
  $('chkShowBadge').onchange = (e) => { state.showBadge = e.target.checked; rememberWm(); };
  $('chkHighContrast').onchange = (e) => { state.highContrastBg = e.target.checked; rememberWm(); };
  $('rngScale').oninput = (e) => {
    state.scale = e.target.value / 100;
    $('lblScale').textContent = e.target.value + '%';
    rememberWm();
  };
  $('rngAlpha').oninput = (e) => {
    state.alpha = e.target.value / 100;
    $('lblAlpha').textContent = e.target.value + '%';
    rememberWm();
  };

  document.querySelectorAll('.pos-btn[data-pos]').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('.pos-btn[data-pos]').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      const [x, y] = POS_MAP[b.dataset.pos];
      state.posPreset = b.dataset.pos;
      state.posX = x;
      state.posY = y;
      rememberWm();
    };
  });

  if ($('btnResetWmLayout')) {
    $('btnResetWmLayout').onclick = () => {
      state.posPreset = 'bl';
      state.posX = POS_MAP.bl[0];
      state.posY = POS_MAP.bl[1];
      state.scale = 1.0;
      state.alpha = 1.0;
      syncWatermarkFormFromState();
      rememberWm();
      showToast('↺ 已恢复默认左下角位置、100% 大小与透明度', 1800);
    };
  }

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

  // 照片与批量处理 / 拼图（优先调起 Android 13+ 原生多选照片墙，一次勾选最多 50 张！）
  $('btnPickPhotos').onclick = async () => {
    if (YinjiApp.native && YinjiApp.native.pickMultiplePhotosNative) {
      try {
        const res = await YinjiApp.native.pickMultiplePhotosNative(50);
        if (res && res.supported) {
          if (!res.cancelled && res.items && res.items.length) {
            media.addPickedPhotoItems(res.items);
          }
          return;
        }
      } catch (err) {
        showToast('调起原生多选相册失败，已切换系统选择器');
      }
    }
    if (YinjiApp.native && YinjiApp.native.isNative()) {
      showToast('💡 长按第一张图可连选多张（覆盖装 v2.3 APK 可直接点勾选 50 张）', 3200);
    }
    $('filePhotos').click();
  };
  $('filePhotos').onchange = (e) => {
    media.loadPhotoFiles(e.target.files);
    e.target.value = '';
  };
  if ($('btnClearPhotos')) {
    $('btnClearPhotos').onclick = () => {
      if (!state.photos.length) return;
      state.photos = [];
      state.photoIdx = 0;
      media.renderPhotoStrip();
      if (YinjiApp.batch) {
        YinjiApp.batch.rebuildTimeline(false);
        YinjiApp.batch.syncBatchUI();
      }
      showToast('已清空全部照片');
    };
  }
  $('btnExportPhotos').onclick = media.exportAllPhotos;
  $('btnMakeCollage').onclick = media.makeCollage;
  if ($('btnExportPdfReport')) {
    $('btnExportPdfReport').onclick = () => {
      const perPage = parseInt(($('selPdfPerPage') && $('selPdfPerPage').value) || '4', 10) || 4;
      if (YinjiApp.reportExporter) YinjiApp.reportExporter.exportPdfReport(perPage);
    };
  }
  if ($('btnExportExcelCsv')) {
    $('btnExportExcelCsv').onclick = () => {
      if (YinjiApp.reportExporter) YinjiApp.reportExporter.exportExcelCsv();
    };
  }

  // 导出弹窗按钮
  $('btnShareResult').onclick = media.shareOrSaveResult;
  $('btnDownloadResult').onclick = async () => {
    if (!state.lastBlob) return;
    if (state.lastMediaType === 'document') {
      await YinjiApp.native.saveDocumentFile(state.lastBlob, state.lastFileName, { preferShare: true });
      return;
    }
    await YinjiApp.native.shareBlobNative(
      state.lastBlob,
      state.lastFileName,
      state.lastMediaType || 'image'
    );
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
        YinjiApp.storage.saveLogoImage(im);
        showToast('自定义 Logo 已加载并记住');
      };
      im.src = r.result;
    };
    r.readAsDataURL(f);
  };
  $('btnClearLogo').onclick = () => {
    state.logoImg = null;
    YinjiApp.storage.clearLogoImage();
    showToast('已清除 Logo');
  };
  $('btnGenCode').onclick = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let s = '';
    for (let i = 0; i < 14; i++) s += chars[Math.floor(Math.random() * chars.length)];
    state.antiCode = s;
    $('inpAntiCode').value = s;
    YinjiApp.storage.saveWatermarkState();
  };

  // ---------- 常用地点胶囊快选与管理 ----------
  function renderLocationHistory() {
    const bar = $('locHistoryBar');
    if (!bar || !YinjiApp.storage || !YinjiApp.storage.getLocHistory) return;
    const list = YinjiApp.storage.getLocHistory();
    bar.innerHTML = '';
    if (!list.length) {
      bar.style.display = 'none';
      return;
    }
    bar.style.display = 'flex';
    list.forEach((addr) => {
      const chip = document.createElement('div');
      chip.className = 'loc-hist-chip';
      const txt = document.createElement('span');
      txt.textContent = addr;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'loc-hist-del';
      del.textContent = '×';
      del.title = '移除该常用地点';
      del.onclick = (e) => {
        e.stopPropagation();
        YinjiApp.storage.removeLocHistory(addr);
        renderLocationHistory();
      };
      chip.onclick = () => {
        state.location = addr;
        if ($('inpLocation')) $('inpLocation').value = addr;
        YinjiApp.storage.saveWatermarkState();
        showToast(`📍 已切换地点：${addr}`, 1800);
      };
      chip.appendChild(txt);
      chip.appendChild(del);
      bar.appendChild(chip);
    });
  }

  if ($('btnPinLocation')) {
    $('btnPinLocation').onclick = () => {
      const val = ($('inpLocation') ? $('inpLocation').value : state.location || '').trim();
      if (!val) {
        showToast('请先输入地点名称');
        return;
      }
      YinjiApp.storage.addLocHistory(val);
      renderLocationHistory();
      showToast('📌 已存入常用地点，点击即可秒切', 1800);
    };
  }

  // ---------- 实时定位与静默刷新 ----------
  let lastLocAt = 0;
  async function triggerRealLocation(silent = false) {
    if (settings.locMode === 'locked') {
      if (!silent) showToast('当前已在设置中锁定地点，如需更新请切换定位设置');
      return;
    }
    const btn = $('btnGetGPS');
    const railBtn = $('btnQuickLocate');
    const hint = $('locStatusHint');
    if (!silent) {
      if (btn) { btn.textContent = '📡 定位中...'; btn.disabled = true; }
      if (railBtn) railBtn.classList.add('spinning');
      if (hint) {
        hint.style.display = 'block';
        hint.style.color = '#93c5fd';
        hint.textContent = '正在获取手机坐标并解析中文地名...';
      }
      showToast('正在定位并解析当前中文地点...');
    }
    try {
      const loc = await YinjiApp.native.getCurrentLocation();
      lastLocAt = Date.now();
      const latStr = `${Math.abs(loc.latitude).toFixed(4)}°${loc.latitude >= 0 ? 'N' : 'S'}`;
      const lngStr = `${Math.abs(loc.longitude).toFixed(4)}°${loc.longitude >= 0 ? 'E' : 'W'}`;
      const altStr = loc.altitude !== null && loc.altitude !== 0 ? `${Math.round(loc.altitude)}m` : '20m';
      state.coord = `${latStr}, ${lngStr} · ${altStr}`;
      $('inpCoord').value = state.coord;

      state.location = loc.address;
      $('inpLocation').value = loc.address;
      if (loc.weather) {
        state.weather = loc.weather;
        if ($('inpWeather')) $('inpWeather').value = loc.weather;
      }
      YinjiApp.storage.addLocHistory(loc.address);
      renderLocationHistory();
      YinjiApp.storage.saveWatermarkState();
      if (hint) {
        hint.style.color = '#86efac';
        hint.textContent = `✅ 已更新（${loc.source || '定位'}）：${loc.address}${loc.weather ? ' · ' + loc.weather : ''}`;
      }
      if (!silent) showToast(`📍 ${loc.address}${loc.weather ? ' · ' + loc.weather : ''}`, 3200);
    } catch (err) {
      if (!silent) {
        const msg = (err && err.message) || '定位失败，请检查系统定位开关与权限';
        if (hint) {
          hint.style.color = '#fca5a5';
          hint.textContent = `⚠️ ${msg}`;
        }
        showToast(`⚠️ ${msg}`, 3600);
      }
    } finally {
      if (btn) { btn.textContent = '📍 实时定位+天气'; btn.disabled = false; }
      if (railBtn) railBtn.classList.remove('spinning');
    }
  }
  YinjiApp.triggerSilentLocationRefresh = () => {
    if (Date.now() - lastLocAt > 60000) triggerRealLocation(true);
  };
  $('btnGetGPS').onclick = () => triggerRealLocation(false);
  $('btnQuickLocate').onclick = () => triggerRealLocation(false);

  // ---------- 改时间弹窗 ----------
  $('btnOpenTimeModal').onclick = () => {
    if (state.mode === 'camera' && state.dynamicTime) {
      state.baseEpochMs += Date.now() - state.anchorWallMs;
      state.anchorWallMs = Date.now();
    }
    syncTimeModalUI();
    $('timeModal').classList.add('show');
  };
  $('btnCloseTimeModal').onclick = () => {
    $('timeModal').classList.remove('show');
    if (state.mode === 'photo') {
      if (YinjiApp.batch) YinjiApp.batch.rebuildTimeline(false);
      media.renderPhotoStrip();
    }
  };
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
      list.innerHTML = '<div style="font-size:12px;color:#9ca3af;">暂无预设，点击右上角「存当前为预设」可一键保存模板与地点。</div>';
      return;
    }
    list.innerHTML = '';
    presets.forEach((pr, idx) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;background:#f5f6f8;border-radius:8px;padding:8px 10px;gap:8px;';
      row.innerHTML = `<span style="font-size:13px;color:#1f2937;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${pr.name}</span>
        <div style="display:flex;gap:6px;flex-shrink:0;">
          <button class="mini-btn" data-load="${idx}" style="background:var(--primary);">应用</button>
          <button class="mini-btn" data-del="${idx}" style="background:#fee2e2;color:#dc2626;">删</button>
        </div>`;
      list.appendChild(row);
    });
    list.querySelectorAll('[data-load]').forEach((b) => {
      b.onclick = () => {
        const pr = YinjiApp.storage.getPresets()[b.dataset.load];
        if (!pr) return;
        Object.assign(state, pr.data);
        syncWatermarkFormFromState();
        YinjiApp.storage.saveWatermarkState(true);
        buildTemplateCards();
        showToast('已应用预设：' + pr.name);
        $('settingsPage').classList.remove('show');
      };
    });
    list.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = () => {
        const arr = YinjiApp.storage.getPresets();
        arr.splice(b.dataset.del, 1);
        YinjiApp.storage.savePresets(arr);
        renderPresets();
  renderLocationHistory();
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

  // ---------- 个人配置一键备份与换机导入恢复 ----------
  if ($('btnBackupConfig')) {
    $('btnBackupConfig').onclick = async () => {
      try {
        const jsonText = YinjiApp.storage.exportAllConfigJson();
        const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
        const dp = YinjiApp.time.formatDateParts(new Date());
        const fname = `锐印配置备份_${dp.dateStr.replace(/-/g, '')}_${dp.h}${dp.m}.json`;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(jsonText).catch(() => {});
        }
        if (YinjiApp.media && YinjiApp.media.openResultModal) {
          YinjiApp.media.openResultModal(
            'document',
            blob,
            fname,
            '📦 个人全部配置已打包备份',
            { docKind: '配置备份 (JSON)', docSummary: '已同步复制到剪贴板 · 可发微信给自己或同事一键导入' }
          );
        }
      } catch (err) {
        showToast('备份配置失败：' + ((err && err.message) || err));
      }
    };
  }
  if ($('btnRestoreConfig')) {
    $('btnRestoreConfig').onclick = () => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.json,application/json,text/plain';
      inp.onchange = (ev) => {
        const f = ev.target.files && ev.target.files[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = () => {
          try {
            YinjiApp.storage.importAllConfigJson(String(r.result || ''));
            if (YinjiApp.syncWatermarkFormFromState) YinjiApp.syncWatermarkFormFromState();
            renderPresets();
            renderLocationHistory();
            buildTemplateCategories();
            buildTemplateCards();
            showToast('✅ 已成功恢复全部模板、常用地点、收藏与预设！', 2800);
          } catch (err) {
            showToast('⚠️ 导入失败：' + ((err && err.message) || '配置文件无效'), 3200);
          }
        };
        r.readAsText(f);
      };
      inp.click();
    };
  }

  // ---------- 启动初始化 ----------
  settingsApi.init();
  if (YinjiApp.batch && YinjiApp.batch.init) YinjiApp.batch.init();
  if (YinjiApp.collageStudio && YinjiApp.collageStudio.init) YinjiApp.collageStudio.init();
  if (YinjiApp.annotateStudio && YinjiApp.annotateStudio.init) YinjiApp.annotateStudio.init();
  if (YinjiApp.archiveDB && YinjiApp.archiveDB.init) YinjiApp.archiveDB.init();
  renderPresets();
  renderLocationHistory();

  const runtimeEl = $('lblRuntimeEnv');
  if (runtimeEl && YinjiApp.native) {
    runtimeEl.textContent = YinjiApp.native.getRuntimeLabel();
  }

  if (document.fonts && typeof document.fonts.load === 'function') {
    Promise.all([
      document.fonts.load('500 62px "YinjiDIN"'),
      document.fonts.load('600 22px "YinjiDIN"')
    ]).then(() => refreshTemplatePreviews()).catch(() => {});
  }

  global.addEventListener('resize', () => {
    if (YinjiApp.syncNativePreviewBounds && state.mode === 'camera') {
      YinjiApp.syncNativePreviewBounds(true);
    }
  });

  // ---------- Android 系统侧滑/返回键逐层关闭设置页与弹窗 ----------
  let lastBackHandledAt = 0;
  let lastExitPromptAt = 0;

  function closeSettingsPage() {
    const sp = $('settingsPage');
    if (sp) sp.classList.remove('show');
    if (YinjiApp.syncNativePreviewBounds && state.mode === 'camera') {
      setTimeout(() => YinjiApp.syncNativePreviewBounds(true), 40);
    }
  }

  function handleSystemBack() {
    const now = Date.now();
    if (now - lastBackHandledAt < 150) return;
    lastBackHandledAt = now;

    // 按视觉层级从最顶层弹窗开始逐层返回
    if ($('updateModal') && $('updateModal').classList.contains('show')) {
      $('updateModal').classList.remove('show');
      return;
    }
    if ($('archiveModal') && $('archiveModal').classList.contains('show')) {
      $('archiveModal').classList.remove('show');
      return;
    }
    if ($('exportModal') && $('exportModal').classList.contains('show')) {
      state.isExporting = false;
      $('resultVideo').pause();
      $('exportModal').classList.remove('show');
      return;
    }
    if ($('timeModal') && $('timeModal').classList.contains('show')) {
      $('timeModal').classList.remove('show');
      if (state.mode === 'photo') {
        if (YinjiApp.batch) YinjiApp.batch.rebuildTimeline(false);
        media.renderPhotoStrip();
      }
      return;
    }
    if ($('batchDrawer') && $('batchDrawer').classList.contains('show')) {
      $('batchDrawer').classList.remove('show');
      return;
    }
    if ($('wmDrawer') && $('wmDrawer').classList.contains('show')) {
      $('wmDrawer').classList.remove('show');
      return;
    }
    if ($('settingsPage') && $('settingsPage').classList.contains('show')) {
      closeSettingsPage();
      return;
    }
    // 非实拍页（照片编辑/拼图/导入视频）按返回一键回到相机取景
    if (state.mode === 'video' || state.mode === 'photo') {
      setNav(state.cameraAction === 'photo' ? 'photoCam' : 'videoCam');
      return;
    }
    // 开启着「边拍边拼」槽位时按返回先收起槽位
    if (YinjiApp.collageStudio && YinjiApp.collageStudio.liveActive) {
      YinjiApp.collageStudio.setLiveActive(false, false);
      return;
    }

    // 主取景页：2 秒内连按两次返回键退出应用（标准原生安卓体验）
    if (now - lastExitPromptAt < 2000) {
      const cap = global.Capacitor;
      const appPlug = cap && cap.Plugins && cap.Plugins.App;
      if (appPlug && typeof appPlug.exitApp === 'function') {
        appPlug.exitApp();
      } else if (cap && typeof cap.nativePromise === 'function') {
        cap.nativePromise('App', 'exitApp', {}).catch(() => {});
      }
      return;
    }
    lastExitPromptAt = now;
    showToast('再滑一次返回退出锐印相机', 1800);
  }

  function registerAndroidBackHandler() {
    const cap = global.Capacitor;
    try {
      const appPlug = cap && cap.Plugins && cap.Plugins.App;
      if (appPlug && typeof appPlug.addListener === 'function') {
        appPlug.addListener('backButton', () => handleSystemBack());
      } else if (cap && typeof cap.registerPlugin === 'function') {
        const dynApp = cap.registerPlugin('App');
        if (dynApp && typeof dynApp.addListener === 'function') {
          dynApp.addListener('backButton', () => handleSystemBack());
        }
      }
    } catch {}
    document.addEventListener('backbutton', (e) => {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      handleSystemBack();
    });
  }

  registerAndroidBackHandler();

  global.addEventListener('pagehide', () => YinjiApp.storage.saveWatermarkState(true));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') YinjiApp.storage.saveWatermarkState(true);
  });

  // 根据「默认启动上次页面」恢复上次停留在视频或照片页
  const initialNav = settings.restoreLastPage ? settingsApi.getLastNav() : 'videoCam';
  setNav(initialNav === 'photoCam' ? 'photoCam' : 'videoCam');

  YinjiApp.updater.init();
  media.startCamera();
  requestAnimationFrame(renderFrame);
})(window);
