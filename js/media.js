(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;
  const { $, showToast } = YinjiApp;
  const { VIDEO_BITRATE_LIVE, VIDEO_BITRATE_EXPORT, AUDIO_BITRATE } = YinjiApp.config;
  const state = YinjiApp.state;
  const { getActiveDate, formatDateParts, syncTimeDock } = YinjiApp.time;
  const { drawWatermarkOnContext } = YinjiApp.watermark;

  function showCamFallback(title, msg) {
    $('camFallbackTitle').textContent = title;
    $('camFallbackMsg').textContent = msg;
    $('camFallback').classList.add('show');
  }

  function attachCameraStream(stream) {
    const camVideo = $('camVideo');
    state.camStream = stream;
    camVideo.srcObject = stream;
    // 初始化硬件镜头变焦能力，并确保启动即复位到真实 1.0x 视野
    try {
      const track = stream.getVideoTracks && stream.getVideoTracks()[0];
      if (track && typeof track.getCapabilities === 'function') {
        const caps = track.getCapabilities();
        if (caps && caps.zoom && typeof caps.zoom.min === 'number') {
          const initZoom = Math.max(caps.zoom.min, Math.min(caps.zoom.max, state.zoomLevel || 1.0));
          track.applyConstraints({ advanced: [{ zoom: initZoom }] }).catch(() => {});
        }
      }
    } catch {}
    camVideo.onloadedmetadata = () => {
      camVideo.play().catch(() => {});
      state.camReady = true;
      $('camFallback').classList.remove('show');
      if (YinjiApp.settingsApi) YinjiApp.settingsApi.startVoiceListener();
    };
  }

  function setNativeCamCss(active) {
    document.documentElement.classList.toggle('native-cam-active', active);
    document.body.classList.toggle('native-cam-active', active);
  }

  function syncNativePreviewBounds(visible = true) {
    if (!YinjiApp.nativeCam || !YinjiApp.nativeCam.isActive()) return;
    const shell = $('canvasShell');
    if (!shell) return;
    const rect = shell.getBoundingClientRect();
    setNativeCamCss(visible);
    YinjiApp.nativeCam.setPreviewBounds({
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
      dpr: global.devicePixelRatio || 1,
      visible
    }).catch(() => {});
  }
  YinjiApp.syncNativePreviewBounds = syncNativePreviewBounds;

  function renderTransparentWatermarkBase64(width, height) {
    const off = document.createElement('canvas');
    off.width = width;
    off.height = height;
    const octx = off.getContext('2d', { alpha: true });
    octx.clearRect(0, 0, width, height);
    drawWatermarkOnContext(octx, width, height);
    const dataUrl = off.toDataURL('image/png');
    const idx = dataUrl.indexOf(',');
    return idx > -1 ? dataUrl.slice(idx + 1) : dataUrl;
  }

  function stopCamera() {
    if (state.isRecording) stopLiveRecording();
    if (YinjiApp.nativeCam && YinjiApp.nativeCam.isActive()) {
      setNativeCamCss(false);
      YinjiApp.nativeCam.setPreviewVisible(false).catch(() => {});
    }
    if (state.camStream) {
      state.camStream.getTracks().forEach((t) => t.stop());
      state.camStream = null;
    }
    state.camReady = false;
  }

  async function pickPrimaryBackDeviceId() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return null;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const vids = devices.filter((d) => d.kind === 'videoinput');
      if (!vids.length) return null;
      const backList = vids.filter((d) => /back|rear|environment|后置/i.test(d.label || ''));
      const main0 = backList.find((d) => /\b0\b|camera2\s*0/i.test(d.label || ''));
      if (main0 && main0.deviceId) return main0.deviceId;
      if (backList.length > 0 && backList[0].deviceId) return backList[0].deviceId;
    } catch {}
    return null;
  }

  async function startCamera() {
    stopCamera();
    $('camFallback').classList.remove('show');

    // 优先启用 Android 原生 CameraX 硬件相机（真 1x 视野 / 真 0.6x 超广角 / 真对焦 / 真 4K）
    if (YinjiApp.nativeCam && (await YinjiApp.nativeCam.probe())) {
      try {
        const res = await YinjiApp.nativeCam.startPreview(state.facingMode === 'user' ? 'front' : 'back');
        state.nativeZoomMin = (res && typeof res.minZoom === 'number') ? res.minZoom : 0.6;
        state.nativeZoomMax = (res && typeof res.maxZoom === 'number') ? res.maxZoom : 5.0;
        state.camReady = true;
        setNativeCamCss(true);
        setTimeout(() => syncNativePreviewBounds(true), 40);
        setTimeout(() => syncNativePreviewBounds(true), 240);
        return;
      } catch (err) {
        showCamFallback('原生相机启动失败', (err && err.message) || '请允许相机权限后重试');
        return;
      }
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showCamFallback(
        '当前容器不支持网页实时摄像头',
        '请安装打包后的 App 或在手机 Safari HTTPS 下打开，或直接点击下方调用系统原相机。'
      );
      return;
    }

    // 关键修复：使用 resizeMode: 'none' 禁止 Chromium 强行裁切传感器，优先获取原生未裁切 4:3 全视野！
    const videoConstraints = {
      width: { ideal: 1280 },
      height: { ideal: 960 },
      resizeMode: 'none'
    };

    if (state.facingMode === 'environment') {
      const primaryId = await pickPrimaryBackDeviceId();
      if (primaryId) {
        videoConstraints.deviceId = { exact: primaryId };
      } else {
        videoConstraints.facingMode = { ideal: 'environment' };
      }
    } else {
      videoConstraints.facingMode = { ideal: 'user' };
    }

    const tryOpen = async (vCons, withAudio) =>
      navigator.mediaDevices.getUserMedia({ video: vCons, audio: withAudio });

    try {
      const stream = await tryOpen(videoConstraints, true);
      attachCameraStream(stream);
    } catch {
      // 某些机型不支持 resizeMode 或 exact deviceId，自动降级为标准 4:3 约束
      const fallbackVideo = {
        facingMode: { ideal: state.facingMode },
        width: { ideal: 1280 },
        height: { ideal: 960 }
      };
      try {
        const stream = await tryOpen(fallbackVideo, true);
        attachCameraStream(stream);
      } catch {
        try {
          const stream = await tryOpen(fallbackVideo, false);
          attachCameraStream(stream);
          showToast('麦克风未授权，已切换为静音实拍');
        } catch (e2) {
          showCamFallback(
            '无法开启实时摄像头',
            `${e2.name || '权限受限'}：可检查手机相机权限，或直接点下方调用系统原相机拍摄。`
          );
        }
      }
    }
  }

  /**
   * 仅作不支持 WebCodecs 的极老旧浏览器兜底（绝不选用安卓 Chromium 有缺陷的碎片化 video/mp4）
   */
  function pickFallbackWebmMime() {
    const types = [
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9,opus',
      'video/webm'
    ];
    for (const t of types) {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) return t;
    }
    return '';
  }

  /**
   * 关键修复：将安卓麦克风原始音轨通过 WebAudio 重新生成从 0.000s 起算的音轨！
   * 彻底杜绝 Android HAL 开机时钟（如 419:57:08）与画布 0s 时钟错位导致的黑屏/400小时时长异常。
   */
  function createZeroBasedMicStream(camStream) {
    if (!camStream) return null;
    const rawTracks = camStream.getAudioTracks();
    if (!rawTracks || !rawTracks.length) return null;
    try {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return null;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const audioOnly = new MediaStream(rawTracks);
      const src = ctx.createMediaStreamSource(audioOnly);
      const dest = ctx.createMediaStreamDestination();
      src.connect(dest);
      return { ctx, stream: dest.stream };
    } catch {
      return null;
    }
  }

  /**
   * 兼容 iOS WKWebView 的视频原声音轨提取：
   * 优先 captureStream()，iOS 不支持时自动走 AudioContext.createMediaElementSource 桥接音轨。
   */
  function attachVideoAudioTrack(videoEl, outStream) {
    try {
      const cap = videoEl.captureStream
        ? videoEl.captureStream()
        : videoEl.mozCaptureStream
          ? videoEl.mozCaptureStream()
          : null;
      if (cap && cap.getAudioTracks().length > 0) {
        cap.getAudioTracks().forEach((t) => outStream.addTrack(t));
        return true;
      }
    } catch {}

    // iOS Safari / WKWebView 兜底：通过 WebAudio 复用同一个 MediaElementSource 提取原声
    try {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return false;
      if (!videoEl._yinjiAudioGraph) {
        const ctx = new AudioCtx();
        const source = ctx.createMediaElementSource(videoEl);
        const dest = ctx.createMediaStreamDestination();
        const monitorGain = ctx.createGain();
        monitorGain.gain.value = 0.001; // 避免导出过程手机外放过响同时保持音频管线活跃
        source.connect(dest);
        source.connect(monitorGain);
        monitorGain.connect(ctx.destination);
        videoEl._yinjiAudioGraph = { ctx, source, dest, monitorGain };
      }
      const graph = videoEl._yinjiAudioGraph;
      if (graph.ctx.state === 'suspended') {
        graph.ctx.resume().catch(() => {});
      }
      const tracks = graph.dest.stream.getAudioTracks();
      if (tracks.length > 0) {
        tracks.forEach((t) => outStream.addTrack(t));
        return true;
      }
    } catch (err) {
      console.warn('WebAudio 原声桥接失败，降级为无声导出：', err);
    }
    return false;
  }

  let nativeRecOverlayTimer = null;

  async function startLiveRecording() {
    if (!state.camReady) {
      showToast('请先开启摄像头');
      return;
    }
    if (state.isRecording) return;

    const mainCanvas = $('mainCanvas');
    if (mainCanvas.width % 2 !== 0) mainCanvas.width = Math.floor(mainCanvas.width / 2) * 2;
    if (mainCanvas.height % 2 !== 0) mainCanvas.height = Math.floor(mainCanvas.height / 2) * 2;
    // 录像期间锁定画布输出尺寸，防止手机短暂晃动/横竖屏微抖引起编码器尺寸跳变或拉伸
    state.recLockedCanvasSize = { w: mainCanvas.width, h: mainCanvas.height };

    // 通道 1：Android 原生 CameraX + MediaCodec/MediaMuxer 标准 MP4 录像（真 1x/0.6x 视野 + 录中实时热改水印）
    if (YinjiApp.nativeCam && YinjiApp.nativeCam.isActive()) {
      try {
        const ts = formatDateParts(getActiveDate());
        const fname = `水印实拍_${ts.dateStr.replace(/-/g, '')}_${ts.h}${ts.m}${ts.s}.mp4`;
        const initPng = renderTransparentWatermarkBase64(mainCanvas.width, mainCanvas.height);
        await YinjiApp.nativeCam.updateWatermarkOverlay(initPng);
        const res = await YinjiApp.nativeCam.startVideoRecording(fname);
        state.isRecording = true;
        state.nativeRecording = true;
        state.recStartMs = Date.now();
        $('recBadge').classList.add('show');
        const shutter = $('btnMainShutter');
        if (shutter) shutter.classList.add('recording');

        // 每 330ms 将最新动态秒数/热改时间同步给原生录像叠加层
        clearInterval(nativeRecOverlayTimer);
        nativeRecOverlayTimer = setInterval(() => {
          if (!state.isRecording || !state.nativeRecording) return;
          try {
            const b64 = renderTransparentWatermarkBase64(mainCanvas.width, mainCanvas.height);
            YinjiApp.nativeCam.updateWatermarkOverlay(b64).catch(() => {});
          } catch {}
        }, 330);

        showToast(res && res.hasAudio ? '🔴 原生高清 MP4 录像中（含录音）' : '🔴 原生高清 MP4 录像中');
        return;
      } catch (err) {
        showToast('启动原生录像失败：' + ((err && err.message) || err));
        return;
      }
    }

    state.mp4Session = null;
    state.mediaRecorder = null;
    state.recChunks = [];

    // 优先使用 WebCodecs 硬件编码 + 标准 Fast-Start MP4 封装（彻底消灭 419 小时异常时长与小米相册黑屏！）
    if (YinjiApp.mp4Recorder && YinjiApp.mp4Recorder.isSupported()) {
      try {
        state.mp4Session = await YinjiApp.mp4Recorder.createSession({
          canvas: mainCanvas,
          audioStream: state.camStream,
          fps: 30,
          videoBitrate: VIDEO_BITRATE_LIVE,
          autoCapture: true
        });
        state.isRecording = true;
        state.recStartMs = Date.now();
        $('recBadge').classList.add('show');
        const shutter = $('btnMainShutter');
        if (shutter) shutter.classList.add('recording');
        showToast(
          state.mp4Session.hasAudio
            ? '🔴 标准 MP4 录像中（含录音）· 录中也可点改时间'
            : '🔴 标准 MP4 录像中 · 录中也可点改时间'
        );
        return;
      } catch (err) {
        console.warn('WebCodecs MP4 初始化失败，降级为 MediaRecorder：', err);
        state.mp4Session = null;
      }
    }

    // 极少数老机型降级：使用 WebM + WebAudio 0 秒时钟对齐
    const mime = pickFallbackWebmMime();
    const canvasStream = mainCanvas.captureStream(30);
    if (state.recAudioBridge && state.recAudioBridge.ctx) {
      state.recAudioBridge.ctx.close().catch(() => {});
    }
    state.recAudioBridge = createZeroBasedMicStream(state.camStream);
    if (state.recAudioBridge && state.recAudioBridge.stream) {
      state.recAudioBridge.stream.getAudioTracks().forEach((track) => canvasStream.addTrack(track));
    }

    const opts = { videoBitsPerSecond: VIDEO_BITRATE_LIVE, audioBitsPerSecond: AUDIO_BITRATE };
    if (mime) opts.mimeType = mime;

    try {
      state.mediaRecorder = new MediaRecorder(canvasStream, opts);
    } catch {
      state.mediaRecorder = new MediaRecorder(canvasStream);
    }
    state.mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) state.recChunks.push(ev.data);
    };
    state.mediaRecorder.onstop = () => {
      if (state.recAudioBridge && state.recAudioBridge.ctx) {
        state.recAudioBridge.ctx.close().catch(() => {});
        state.recAudioBridge = null;
      }
      const actualMime = state.mediaRecorder.mimeType || mime || 'video/webm';
      const ext = actualMime.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(state.recChunks, { type: actualMime });
      handleRecordedVideoBlob(blob, ext);
    };

    state.mediaRecorder.start();
    state.isRecording = true;
    state.recStartMs = Date.now();
    $('recBadge').classList.add('show');
    const shutter = $('btnMainShutter');
    if (shutter) shutter.classList.add('recording');
    showToast('开始录像！录中点「改时间」可实时热改水印');
  }

  function handleRecordedVideoBlob(blob, ext) {
    const ts = formatDateParts(getActiveDate());
    const fname = `水印实拍_${ts.dateStr.replace(/-/g, '')}_${ts.h}${ts.m}${ts.s}.${ext}`;
    const s = (YinjiApp.settingsApi && YinjiApp.settingsApi.settings) || {};
    state.lastBlob = blob;
    state.lastFileName = fname;
    state.lastMediaType = 'video';
    if (!s.confirmAfterCapture && YinjiApp.native && YinjiApp.native.isNative()) {
      YinjiApp.native.saveBlobToGallery(blob, fname, 'video', { silent: false });
    } else {
      openResultModal('video', blob, fname, '标准高清 MP4 视频已生成');
    }
  }

  async function stopLiveRecording() {
    state.isRecording = false;
    state.recLockedCanvasSize = null;
    $('recBadge').classList.remove('show');
    const shutter = $('btnMainShutter');
    if (shutter) shutter.classList.remove('recording');

    if (state.nativeRecording && YinjiApp.nativeCam) {
      state.nativeRecording = false;
      clearInterval(nativeRecOverlayTimer);
      nativeRecOverlayTimer = null;
      showToast('正在封装并保存原生 MP4 视频...');
      try {
        const res = await YinjiApp.nativeCam.stopVideoRecording();
        const kb = Math.max(1, Math.round(((res && res.bytes) || 0) / 1024));
        if (YinjiApp.archiveDB) {
          YinjiApp.archiveDB.addRecord({
            kind: 'video',
            fileName: (res && res.displayPath) || '原生实拍视频.mp4'
          });
        }
        showToast(`✅ 视频已存相册：${(res && res.displayPath) || 'DCIM/YinjiCamera'}（${kb} KB）`, 3600);
      } catch (err) {
        showToast('保存录像失败：' + ((err && err.message) || err), 3500);
      }
      return;
    }

    if (state.mp4Session) {
      const session = state.mp4Session;
      state.mp4Session = null;
      showToast('正在封装标准 MP4 视频...');
      try {
        const blob = await session.stop();
        if (blob && blob.size > 0) {
          handleRecordedVideoBlob(blob, 'mp4');
        } else {
          showToast('⚠️ 录像时长过短，未生成视频');
        }
      } catch (err) {
        showToast('视频封装失败：' + ((err && err.message) || err));
      }
      return;
    }

    if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
      state.mediaRecorder.stop();
    }
    if (state.rawRecorder && state.rawRecorder.state !== 'inactive') {
      try { state.rawRecorder.stop(); } catch {}
    }
  }

  let isSnapping = false;

  function dataUrlToBlob(dataUrl) {
    try {
      const parts = dataUrl.split(',');
      const mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/jpeg';
      const bin = atob(parts[1] || '');
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return new Blob([u8], { type: mime });
    } catch {
      return null;
    }
  }

  function loadCanvasFromDataUrl(dataUrl) {
    return new Promise((resolve) => {
      const im = new Image();
      im.onload = () => {
        const c = document.createElement('canvas');
        c.width = im.width;
        c.height = im.height;
        c.getContext('2d').drawImage(im, 0, 0);
        resolve(c);
      };
      im.onerror = () => resolve(null);
      im.src = dataUrl;
    });
  }

  async function snapLivePhoto() {
    if (!state.camReady) {
      showToast('请先开启摄像头');
      return;
    }
    if (isSnapping) return;
    isSnapping = true;
    try {
      await snapLivePhotoInner();
    } finally {
      isSnapping = false;
    }
  }

  async function snapLivePhotoInner() {
    const s = (YinjiApp.settingsApi && YinjiApp.settingsApi.settings) || {};

    // 拍照防抖：短暂停顿稳定画面
    if (s.antiShake) {
      await new Promise((r) => setTimeout(r, 180));
    }

    // 拍摄时刷新定位（后台非阻塞，避免卡住快门）
    if (s.refreshLocOnSnap && s.locMode !== 'locked' && YinjiApp.triggerSilentLocationRefresh) {
      YinjiApp.triggerSilentLocationRefresh();
    }

    // 拍照快门音效与闪白反馈
    if (YinjiApp.settingsApi) YinjiApp.settingsApi.playShutterSound();
    const flashEl = $('shutterFlash');
    if (flashEl) {
      flashEl.classList.add('blink');
      setTimeout(() => flashEl.classList.remove('blink'), 110);
    }

    const mainCanvas = $('mainCanvas');
    const aspect = (mainCanvas.height || 1280) / (mainCanvas.width || 720);
    const resMap = { '3840x2160': 3840, '2560x1440': 2560, '1920x1080': 1920, '1280x720': 1280 };

    // 通道 1：Android 原生 CameraX 硬件 4K 拍照 + 1:1 透明矢量水印合成直存相册
    if (YinjiApp.nativeCam && YinjiApp.nativeCam.isActive()) {
      try {
        const p = formatDateParts(getActiveDate());
        const fname = `水印拍照_${p.dateStr.replace(/-/g, '')}_${p.h}${p.m}${p.s}.jpg`;
        const wmW = 1080;
        const wmH = Math.round(wmW * aspect);
        const wmBase64 = renderTransparentWatermarkBase64(wmW, wmH);
        showToast('正在合成原厂高清水印照...');
        const liveColActive = Boolean(YinjiApp.collageStudio && YinjiApp.collageStudio.liveActive);
        const needPreviewBack = liveColActive || Boolean(s.confirmAfterCapture) || true;
        const res = await YinjiApp.nativeCam.takePhotoWithWatermark({
          fileName: fname,
          watermarkPngBase64: wmBase64,
          saveRawOrig: Boolean(s.saveOrigPhoto),
          selfieMirror: Boolean(s.selfieMirror),
          autoSave: !s.confirmAfterCapture,
          returnImageDataUrl: needPreviewBack,
          maxLongEdge: resMap[s.photoRes] || 2560,
          targetAspect: (mainCanvas.width || 720) / (mainCanvas.height || 1280)
        });
        const bestDataUrl = (res && (res.collageDataUrl || res.thumbDataUrl)) || '';
        if (res && res.thumbDataUrl) {
          const thumb = $('lastThumbImg');
          const ph = $('lastThumbPlaceholder');
          if (thumb) {
            thumb.src = res.thumbDataUrl;
            thumb.classList.add('has-src');
            if (ph) ph.style.display = 'none';
          }
        }
        // 同步写入最近成片缓存，确保点击左下角缩略图可立即回看/分享/快速加字！
        if (bestDataUrl) {
          const previewBlob = dataUrlToBlob(bestDataUrl);
          if (previewBlob) {
            state.lastBlob = previewBlob;
            state.lastFileName = fname;
            state.lastMediaType = 'image';
          }
          if (YinjiApp.archiveDB) {
            YinjiApp.archiveDB.addRecord({ kind: 'photo', fileName: fname, thumbDataUrl: (res && res.thumbDataUrl) || bestDataUrl });
          }
          if (s.confirmAfterCapture && !liveColActive) {
            state.lastPhotoCanvas = await loadCanvasFromDataUrl(bestDataUrl);
            if (previewBlob) {
              openResultModal('image', previewBlob, fname, '拍摄后确认 · 可快速加字标注');
            }
            return;
          }
        }
        if (liveColActive && bestDataUrl) {
          YinjiApp.collageStudio.addLiveShot(bestDataUrl, {
            dateMs: getActiveDate().getTime(),
            location: state.location,
            note: state.note || state.title
          });
        } else {
          const kb = Math.max(1, Math.round(((res && res.bytes) || 0) / 1024));
          showToast(`✅ 原厂高清照已存相册：${(res && res.displayPath) || fname}（${kb} KB）`, 3200);
        }
      } catch (err) {
        showToast('原生拍照失败：' + ((err && err.message) || err), 3500);
      }
      return;
    }

    const camVideo = $('camVideo');
    const webResMap = { '3840x2160': 2160, '2560x1440': 1440, '1920x1080': 1080, '1280x720': 720 };
    const outW = webResMap[s.photoRes] || 1440;
    const outH = Math.round(outW * aspect);
    const off = document.createElement('canvas');
    off.width = outW;
    off.height = outH;
    const octx = off.getContext('2d');
    octx.fillStyle = '#000';
    octx.fillRect(0, 0, outW, outH);
    if (YinjiApp.drawCameraWithZoom) {
      YinjiApp.drawCameraWithZoom(octx, camVideo, outW, outH, state.zoomLevel || 1.0);
    } else {
      octx.drawImage(camVideo, 0, 0, outW, outH);
    }

    // VIP 功能：保存无水印原片
    if (s.saveOrigPhoto) {
      off.toBlob(
        (b) => {
          if (b) YinjiApp.native.saveBlobToGallery(b, `原片_${Date.now()}.jpg`, 'image', { silent: true });
        },
        'image/jpeg',
        s.antiShake ? 0.92 : 0.96
      );
    }
    drawWatermarkOnContext(octx, outW, outH);
    off.toBlob(
      async (blob) => {
        if (!blob) return;
        const p = formatDateParts(getActiveDate());
        const fname = `水印拍照_${p.dateStr.replace(/-/g, '')}_${p.h}${p.m}${p.s}.jpg`;
        state.lastBlob = blob;
        state.lastFileName = fname;
        state.lastMediaType = 'image';
        state.lastPhotoCanvas = off;

        // 实时更新左下角相册缩略图
        const url = URL.createObjectURL(blob);
        if (YinjiApp.archiveDB) {
          YinjiApp.archiveDB.addRecord({ kind: 'photo', fileName: fname, blob });
        }
        const thumb = $('lastThumbImg');
        const ph = $('lastThumbPlaceholder');
        if (thumb) {
          thumb.src = url;
          thumb.classList.add('has-src');
          if (ph) ph.style.display = 'none';
        }

        // 若开启「边拍边拼」，自动收入实时拼图槽
        if (YinjiApp.collageStudio && YinjiApp.collageStudio.liveActive) {
          YinjiApp.collageStudio.addLiveShot(off.toDataURL('image/jpeg', 0.92), {
            dateMs: getActiveDate().getTime(),
            location: state.location,
            note: state.note || state.title
          });
        }

        // 关闭「拍摄后手动确认」时：像真实相机一样直接静默入相册！开启时弹出确认与快速加字窗
        if (!s.confirmAfterCapture && YinjiApp.native && YinjiApp.native.isNative()) {
          await YinjiApp.native.saveBlobToGallery(blob, fname, 'image', { silent: Boolean(YinjiApp.collageStudio && YinjiApp.collageStudio.liveActive) });
        } else if (!(YinjiApp.collageStudio && YinjiApp.collageStudio.liveActive)) {
          openResultModal('image', blob, fname, '拍摄后确认 · 可快速加字标注');
        }
      },
      'image/jpeg',
      s.antiShake ? 0.92 : 0.96
    );
  }

  function loadVideoFile(file) {
    if (!file) return;
    const srcVideo = $('srcVideo');
    const url = URL.createObjectURL(file);
    srcVideo.src = url;
    srcVideo.load();
    srcVideo.onloadedmetadata = () => {
      state.vidLoaded = true;
      $('vidSeek').max = srcVideo.duration || 10;
      $('vidDurSec').textContent = `${(srcVideo.duration || 0).toFixed(1)}s`;
      // 导入即定位 0.05s 强制解码首帧，防止预览黑屏
      srcVideo.currentTime = Math.min(0.05, (srcVideo.duration || 1) / 2);
      syncTimeDock();
      showToast('视频已载入，可拖动进度条核对每一秒水印');
    };
  }

  async function exportWatermarkedVideo() {
    if (!state.vidLoaded) {
      showToast('请先导入一段本地视频');
      return;
    }
    if (state.isExporting) return;
    const srcVideo = $('srcVideo');
    state.isExporting = true;

    // 必须在用户点击同步上下文内提前解锁 WebAudio，确保 iOS 1x 导出保留原声
    if (!state.vidExportFast && srcVideo._yinjiAudioGraph && srcVideo._yinjiAudioGraph.ctx.state === 'suspended') {
      srcVideo._yinjiAudioGraph.ctx.resume().catch(() => {});
    }

    const modal = $('exportModal');
    modal.classList.add('show');
    $('exportTitle').textContent = '正在高清烧录水印视频...';
    $('exportProgressArea').style.display = 'flex';
    $('exportResultArea').style.display = 'none';
    $('exportFill').style.width = '0%';
    $('exportPct').textContent = '0%';
    $('exportStatus').textContent = '首帧解码与超清画布初始化中...';

    const vw = srcVideo.videoWidth || 720;
    const vh = srcVideo.videoHeight || 1280;
    // 短边不足 720p 超采样放大，长边上限 1920px
    const shortSide = Math.min(vw, vh);
    const longSide = Math.max(vw, vh);
    let scaleFactor = 1;
    if (shortSide < 720) scaleFactor = 720 / shortSide;
    if (longSide * scaleFactor > 1920) scaleFactor = 1920 / longSide;

    const ew = Math.round((vw * scaleFactor) / 2) * 2;
    const eh = Math.round((vh * scaleFactor) / 2) * 2;

    const expCanvas = document.createElement('canvas');
    expCanvas.width = ew;
    expCanvas.height = eh;
    const ectx = expCanvas.getContext('2d', { alpha: false });

    // 首帧防黑屏：seek 到 0.01s 并等待 seeked 解码完成（加 1.5s 超时防异常编码视频卡死在 0%）
    srcVideo.pause();
    srcVideo.muted = state.vidExportFast;
    srcVideo.playbackRate = state.vidExportFast ? 2.0 : 1.0;

    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(seekTimer);
        srcVideo.removeEventListener('seeked', done);
        resolve();
      };
      const seekTimer = setTimeout(done, 1500);
      srcVideo.addEventListener('seeked', done);
      srcVideo.currentTime = 0.01;
    });

    ectx.drawImage(srcVideo, 0, 0, ew, eh);
    drawWatermarkOnContext(ectx, ew, eh, new Date(state.baseEpochMs));

    const dur = srcVideo.duration || 1;
    const exportStartMs = Date.now();

    // 优先使用 WebCodecs + Mp4Muxer 烧录标准可播 MP4（精准时长 + 手机相册 100% 兼容）
    if (YinjiApp.mp4Recorder && YinjiApp.mp4Recorder.isSupported()) {
      try {
        let audioSrcStream = null;
        if (!state.vidExportFast) {
          const tmpStream = new MediaStream();
          if (attachVideoAudioTrack(srcVideo, tmpStream)) audioSrcStream = tmpStream;
        }
        const session = await YinjiApp.mp4Recorder.createSession({
          canvas: expCanvas,
          audioStream: audioSrcStream,
          fps: 30,
          videoBitrate: VIDEO_BITRATE_EXPORT,
          autoCapture: false
        });

        session.encodeFrameAt(0, 33333);
        $('exportStatus').textContent = state.vidExportFast
          ? `标准 MP4 2x 烧录中 (${ew}×${eh})...`
          : `标准 MP4 1x ${session.hasAudio ? '原声' : '高清'}烧录中 (${ew}×${eh})...`;

        let rafId = null;
        const donePromise = new Promise((resolve) => {
          srcVideo.onended = () => {
            cancelAnimationFrame(rafId);
            ectx.drawImage(srcVideo, 0, 0, ew, eh);
            const endDate = new Date(state.baseEpochMs + (state.dynamicTime ? Math.floor(dur * 1000) : 0));
            drawWatermarkOnContext(ectx, ew, eh, endDate);
            session.encodeFrameAt(Math.round(dur * 1000000), 33333);
            resolve();
          };
        });

        function pumpMp4() {
          if (srcVideo.ended || !state.isExporting) return;
          ectx.drawImage(srcVideo, 0, 0, ew, eh);
          const curT = srcVideo.currentTime || 0;
          const frameDate = new Date(state.baseEpochMs + (state.dynamicTime ? Math.floor(curT * 1000) : 0));
          drawWatermarkOnContext(ectx, ew, eh, frameDate);
          session.encodeFrameAt(Math.round(curT * 1000000), 33333);
          const pct = Math.min(99, Math.round((curT / dur) * 100));
          $('exportFill').style.width = `${pct}%`;
          $('exportPct').textContent = `${pct}%`;
          if (curT > 0.6 && pct > 3) {
            const elapsedSec = (Date.now() - exportStartMs) / 1000;
            const eta = Math.max(1, Math.round((elapsedSec / curT) * Math.max(0, dur - curT)));
            $('exportStatus').textContent = `标准 MP4 烧录中 (${ew}×${eh}) · 预计还剩 ${eta}s`;
          }
          rafId = requestAnimationFrame(pumpMp4);
        }

        await srcVideo.play();
        pumpMp4();
        await donePromise;
        $('exportStatus').textContent = '正在写入标准 MP4 索引...';
        const blob = await session.stop();
        state.isExporting = false;
        srcVideo.playbackRate = 1.0;
        srcVideo.muted = false;
        const p = formatDateParts(new Date(state.baseEpochMs));
        const outVidName = `水印视频_${p.dateStr.replace(/-/g, '')}_${p.h}${p.m}${p.s}.mp4`;
        if (YinjiApp.archiveDB) {
          YinjiApp.archiveDB.addRecord({ kind: 'video', fileName: outVidName });
        }
        openResultModal(
          'video',
          blob,
          outVidName,
          '标准高清 MP4 视频烧录完成'
        );
        return;
      } catch (err) {
        console.warn('WebCodecs 视频导出异常，降级为 MediaRecorder：', err);
      }
    }

    const outStream = expCanvas.captureStream(30);
    let hasAudio = false;
    if (!state.vidExportFast) {
      hasAudio = attachVideoAudioTrack(srcVideo, outStream);
    }

    const mime = pickFallbackWebmMime();
    const opts = {
      videoBitsPerSecond: VIDEO_BITRATE_EXPORT,
      audioBitsPerSecond: AUDIO_BITRATE
    };
    if (mime) opts.mimeType = mime;

    let recorder;
    try {
      recorder = new MediaRecorder(outStream, opts);
    } catch {
      recorder = new MediaRecorder(outStream);
    }

    const chunks = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const finished = new Promise((resolve) => {
      recorder.onstop = () => {
        const actualMime = recorder.mimeType || mime || 'video/webm';
        const ext = actualMime.includes('mp4') ? 'mp4' : 'webm';
        resolve({ blob: new Blob(chunks, { type: actualMime }), ext });
      };
    });

    recorder.start();
    $('exportStatus').textContent = state.vidExportFast
      ? `2x 极速烧录中 (${ew}×${eh})...`
      : `1x ${hasAudio ? '原声保留' : '画面'}烧录中 (${ew}×${eh})...`;

    let rafId = null;
    function pump() {
      if (srcVideo.ended || !state.isExporting) return;
      ectx.drawImage(srcVideo, 0, 0, ew, eh);
      const frameDate = new Date(
        state.baseEpochMs + (state.dynamicTime ? Math.floor(srcVideo.currentTime * 1000) : 0)
      );
      drawWatermarkOnContext(ectx, ew, eh, frameDate);
      const pct = Math.min(99, Math.round((srcVideo.currentTime / dur) * 100));
      $('exportFill').style.width = `${pct}%`;
      $('exportPct').textContent = `${pct}%`;
      rafId = requestAnimationFrame(pump);
    }

    srcVideo.onended = () => {
      cancelAnimationFrame(rafId);
      ectx.drawImage(srcVideo, 0, 0, ew, eh);
      const endDate = new Date(state.baseEpochMs + (state.dynamicTime ? Math.floor(dur * 1000) : 0));
      drawWatermarkOnContext(ectx, ew, eh, endDate);
      setTimeout(() => {
        if (recorder.state !== 'inactive') recorder.stop();
      }, 180);
    };

    try {
      await srcVideo.play();
      pump();
      const { blob, ext } = await finished;
      state.isExporting = false;
      srcVideo.playbackRate = 1.0;
      srcVideo.muted = false;
      const p = formatDateParts(new Date(state.baseEpochMs));
      openResultModal(
        'video',
        blob,
        `水印视频_${p.dateStr.replace(/-/g, '')}_${p.h}${p.m}${p.s}.${ext}`,
        '高清视频烧录完成'
      );
    } catch (err) {
      state.isExporting = false;
      showToast('导出中断：' + err.message);
      modal.classList.remove('show');
    }
  }

  function loadPhotoFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    let loadedCount = 0;
    const batchItems = new Array(files.length);

    files.forEach((file, i) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          batchItems[i] = {
            name: file.name,
            lastModified: file.lastModified || Date.now(),
            img,
            url: reader.result,
            customText: ''
          };
          loadedCount++;
          if (loadedCount === files.length) {
            batchItems.filter(Boolean).forEach((item) => state.photos.push(item));
            if (state.photoIdx >= state.photos.length) state.photoIdx = 0;
            if (YinjiApp.batch) {
              YinjiApp.batch.rebuildTimeline(false);
              YinjiApp.batch.syncBatchUI();
            }
            renderPhotoStrip();
            showToast(`✅ 已导入 ${files.length} 张照片（当前共 ${state.photos.length} 张）`);
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function renderPhotoStrip() {
    const strip = $('photoStrip');
    if (!state.photos.length) {
      strip.style.display = 'none';
      if (YinjiApp.batch) YinjiApp.batch.syncBatchUI();
      return;
    }
    strip.style.display = 'flex';
    strip.innerHTML = '';
    state.photos.forEach((p, idx) => {
      const card = document.createElement('div');
      card.className = 'photo-thumb-card' + (idx === state.photoIdx ? ' active' : '');
      const dt = YinjiApp.batch ? YinjiApp.batch.getPhotoDate(idx) : new Date(state.baseEpochMs);
      const dp = formatDateParts(dt);
      card.innerHTML = `
        <img src="${p.url}" alt="" />
        <span class="photo-thumb-idx">#${idx + 1}</span>
        <button class="photo-thumb-del" data-del-photo="${idx}" aria-label="移除照片">×</button>
        <div class="photo-thumb-foot">
          ${idx === state.photoIdx && idx > 0 ? `<button class="photo-mv-btn" data-mv-photo="${idx}" data-dir="-1">◀</button>` : ''}
          <span class="photo-thumb-time">${dp.h}:${dp.m}:${dp.s}</span>
          ${idx === state.photoIdx && idx < state.photos.length - 1 ? `<button class="photo-mv-btn" data-mv-photo="${idx}" data-dir="1">▶</button>` : ''}
        </div>`;
      card.onclick = (e) => {
        if (e.target && e.target.closest && (e.target.closest('[data-del-photo]') || e.target.closest('[data-mv-photo]'))) return;
        state.photoIdx = idx;
        renderPhotoStrip();
        if (YinjiApp.batch) {
          YinjiApp.batch.syncPerPhotoTextInput();
          YinjiApp.batch.renderTimelineList();
        }
      };
      strip.appendChild(card);
    });

    strip.querySelectorAll('[data-mv-photo]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const i = parseInt(btn.dataset.mvPhoto, 10);
        const dir = parseInt(btn.dataset.dir, 10);
        const target = i + dir;
        if (target < 0 || target >= state.photos.length) return;
        const tmp = state.photos[i];
        state.photos[i] = state.photos[target];
        state.photos[target] = tmp;
        state.photoIdx = target;
        if (YinjiApp.batch) {
          YinjiApp.batch.rebuildTimeline(false);
          YinjiApp.batch.syncBatchUI();
        }
        renderPhotoStrip();
      };
    });

    strip.querySelectorAll('[data-del-photo]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const delIdx = parseInt(btn.dataset.delPhoto, 10);
        state.photos.splice(delIdx, 1);
        if (state.photoIdx >= state.photos.length) {
          state.photoIdx = Math.max(0, state.photos.length - 1);
        }
        if (YinjiApp.batch) {
          YinjiApp.batch.rebuildTimeline(false);
          YinjiApp.batch.syncBatchUI();
        }
        renderPhotoStrip();
      };
    });

    if (YinjiApp.batch) YinjiApp.batch.syncBatchUI();
    if (YinjiApp.annotateStudio) YinjiApp.annotateStudio.syncUI();
  }

  function renderSinglePhotoToBlob(p, idx, quality = 0.95) {
    const batch = YinjiApp.batch;
    const dt = batch ? batch.getPhotoDate(idx) : new Date(state.baseEpochMs);
    let off;
    if (YinjiApp.annotateStudio && typeof YinjiApp.annotateStudio.renderProcessedPhotoCanvas === 'function') {
      off = YinjiApp.annotateStudio.renderProcessedPhotoCanvas(p, idx, dt, 0);
    }
    if (!off) {
      off = document.createElement('canvas');
      off.width = p.img.width;
      off.height = p.img.height;
      const octx = off.getContext('2d');
      octx.drawImage(p.img, 0, 0);
      if (!batch || batch.wmEnabled) {
        drawWatermarkOnContext(octx, off.width, off.height, dt);
      }
      if (batch && batch.textEnabled) {
        batch.drawBatchTextOnContext(octx, off.width, off.height, idx, dt);
      }
    }
    return new Promise((resolve) => {
      off.toBlob((blob) => resolve({ blob, dt }), 'image/jpeg', quality);
    });
  }

  async function exportAllPhotos() {
    if (!state.photos.length) {
      showToast('请先点击「选照片」导入图片');
      return;
    }
    const batch = YinjiApp.batch;
    const hasCustomEdits = state.photos.some((p) => (p.strokes && p.strokes.length) || (p.cropRatio && p.cropRatio !== 'orig') || p.enhance);
    if (batch && !batch.wmEnabled && !batch.textEnabled && !hasCustomEdits) {
      showToast('请至少开启「批量加文字」「批量加水印」或进行标注/裁剪');
      return;
    }
    if (batch) batch.rebuildTimeline(false);

    if (state.photos.length === 1) {
      const { blob, dt } = await renderSinglePhotoToBlob(state.photos[0], 0, 0.96);
      if (!blob) return;
      const d = formatDateParts(dt);
      openResultModal(
        'image',
        blob,
        `印记成片_${d.dateStr.replace(/-/g, '')}_${d.h}${d.m}${d.s}.jpg`,
        '原分辨率无损成片已生成'
      );
      return;
    }

    const total = state.photos.length;
    const modal = $('exportModal');
    modal.classList.add('show');
    $('exportTitle').textContent = `正在批量无损处理（共 ${total} 张）`;
    $('exportProgressArea').style.display = 'flex';
    $('exportResultArea').style.display = 'none';
    $('exportFill').style.width = '0%';
    $('exportPct').textContent = '0%';
    $('exportStatus').textContent = '准备原分辨率画布...';

    let okCount = 0;
    let lastBlob = null;
    let lastName = '';

    for (let i = 0; i < total; i++) {
      const pct = Math.round(((i + 0.3) / total) * 100);
      $('exportFill').style.width = `${pct}%`;
      $('exportPct').textContent = `${pct}%`;
      $('exportStatus').textContent = `正在烧录并保存第 ${i + 1} / ${total} 张...`;

      const { blob, dt } = await renderSinglePhotoToBlob(state.photos[i], i, 0.95);
      if (blob) {
        const dp = formatDateParts(dt);
        const fname = `印记批量_${String(i + 1).padStart(2, '0')}_${dp.dateStr.replace(/-/g, '')}_${dp.h}${dp.m}${dp.s}.jpg`;
        let res = await YinjiApp.native.saveBlobToGallery(blob, fname, 'image', { silent: true });
        // 单张保存偶发失败时自动重试 1 次，提高大批量导出成功率
        if (!res || !res.ok) {
          await new Promise((r) => setTimeout(r, 220));
          res = await YinjiApp.native.saveBlobToGallery(blob, fname, 'image', { silent: true });
        }
        if (res && res.ok) okCount++;
        lastBlob = blob;
        lastName = fname;
      }
      const donePct = Math.round(((i + 1) / total) * 100);
      $('exportFill').style.width = `${donePct}%`;
      $('exportPct').textContent = `${donePct}%`;
    }

    if (lastBlob) {
      openResultModal(
        'image',
        lastBlob,
        lastName,
        `✅ 批量完成！已保存 ${okCount}/${total} 张至手机相册`
      );
      if (YinjiApp.native && YinjiApp.native.setSaveStatus) {
        YinjiApp.native.setSaveStatus(
          `✅ 全部 ${okCount}/${total} 张已按各自时间戳写入 DCIM/YinjiCamera（下方为最后一张预览）`,
          '#86efac'
        );
      }
    } else {
      modal.classList.remove('show');
    }
    showToast(`✅ 已批量保存 ${okCount}/${total} 张无损成片到相册`, 3600);
  }

  function addPickedPhotoItems(items) {
    if (!items || !items.length) return;
    let loadedCount = 0;
    const ready = new Array(items.length);
    items.forEach((it, i) => {
      const img = new Image();
      img.onload = () => {
        ready[i] = {
          name: it.name || `photo_${i + 1}.jpg`,
          lastModified: it.lastModified || Date.now(),
          img,
          url: it.url,
          customText: ''
        };
        loadedCount++;
        if (loadedCount === items.length) {
          ready.filter(Boolean).forEach((x) => state.photos.push(x));
          if (state.photoIdx >= state.photos.length) state.photoIdx = 0;
          if (YinjiApp.batch) {
            YinjiApp.batch.rebuildTimeline(false);
            YinjiApp.batch.syncBatchUI();
          }
          renderPhotoStrip();
          showToast(`✅ 已一次导入 ${items.length} 张照片（当前共 ${state.photos.length} 张）`);
        }
      };
      img.onerror = () => {
        loadedCount++;
      };
      img.src = it.url;
    });
  }

  function makeCollage() {
    if (YinjiApp.collageStudio && YinjiApp.collageStudio.buildCollageFromItems) {
      YinjiApp.collageStudio.buildCollageFromItems(state.photos, {
        alreadyWatermarked: false,
        layout: YinjiApp.collageStudio.layout
      });
      return;
    }
    showToast('拼图引擎未初始化');
  }

  let lastResultObjectUrl = '';

  function openResultModal(type, blob, fileName, title, extra = {}) {
    if (lastResultObjectUrl) {
      try { URL.revokeObjectURL(lastResultObjectUrl); } catch {}
      lastResultObjectUrl = '';
    }
    state.lastBlob = blob;
    state.lastFileName = fileName;
    state.lastMediaType = type;
    const modal = $('exportModal');
    modal.classList.add('show');
    $('exportTitle').textContent = title;
    $('exportProgressArea').style.display = 'none';
    $('exportResultArea').style.display = 'flex';

    const btnSave = $('btnShareResult');
    const btnShare = $('btnDownloadResult');
    const docCard = $('resultDocCard');
    if (YinjiApp.native && YinjiApp.native.setSaveStatus) {
      YinjiApp.native.setSaveStatus('', '');
    }
    if (type === 'document') {
      if (btnSave) btnSave.textContent = YinjiApp.native.isNative() ? '💾 保存到手机下载' : '💾 下载文档';
      if (btnShare) btnShare.textContent = YinjiApp.native.isNative() ? '📤 发微信 / WPS打开' : '⬇️ 另存为文档';
    } else {
      if (btnSave) {
        btnSave.textContent = YinjiApp.native.isNative() ? '📲 保存到手机相册' : '💾 保存 / 下载';
      }
      if (btnShare) {
        btnShare.textContent = YinjiApp.native.isNative() ? '📤 分享到微信/其他' : '⬇️ 直接下载文件';
      }
    }

    const url = URL.createObjectURL(blob);
    lastResultObjectUrl = url;
    const rv = $('resultVideo');
    const ri = $('resultImg');
    const qaRow = $('quickAnnotateRow');
    if (qaRow) qaRow.style.display = type === 'image' ? 'flex' : 'none';
    if ($('inpQuickAnnotate')) $('inpQuickAnnotate').value = '';

    if (type === 'document') {
      rv.style.display = 'none';
      rv.pause();
      if (extra && extra.previewDataUrl) {
        ri.style.display = 'block';
        ri.src = extra.previewDataUrl;
      } else {
        ri.style.display = 'none';
      }
      if (docCard) {
        const kb = Math.max(1, Math.round((blob.size || 0) / 1024));
        docCard.style.display = 'flex';
        docCard.innerHTML = `<div style="font-weight:800;font-size:13px;color:#fff;">${extra.docKind || '离线文档'} · ${fileName}</div>` +
          `<div style="font-size:11.5px;color:#93c5fd;">体积 ${kb} KB${extra.docSummary ? ' · ' + extra.docSummary : ''}</div>`;
      }
    } else if (type === 'video') {
      if (docCard) docCard.style.display = 'none';
      ri.style.display = 'none';
      rv.style.display = 'block';
      rv.src = url;
    } else {
      if (docCard) docCard.style.display = 'none';
      rv.style.display = 'none';
      rv.pause();
      ri.style.display = 'block';
      ri.src = url;
      const thumb = $('lastThumbImg');
      const ph = $('lastThumbPlaceholder');
      if (thumb) {
        thumb.src = url;
        thumb.classList.add('has-src');
        if (ph) ph.style.display = 'none';
      }
    }
  }

  function triggerDownload(blob, fileName) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function shareOrSaveResult() {
    if (!state.lastBlob) return;
    if (state.lastMediaType === 'document') {
      await YinjiApp.native.saveDocumentFile(state.lastBlob, state.lastFileName, { preferShare: false });
      return;
    }
    await YinjiApp.native.saveBlobToGallery(
      state.lastBlob,
      state.lastFileName,
      state.lastMediaType || 'image',
      { silent: false }
    );
  }

  YinjiApp.media = {
    startCamera,
    stopCamera,
    startLiveRecording,
    stopLiveRecording,
    snapLivePhoto,
    loadVideoFile,
    exportWatermarkedVideo,
    loadPhotoFiles,
    addPickedPhotoItems,
    renderPhotoStrip,
    exportAllPhotos,
    makeCollage,
    openResultModal,
    triggerDownload,
    shareOrSaveResult
  };
})(window);
