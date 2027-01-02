(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;
  const { $, showToast } = YinjiApp;

  const CHUNK_SIZE = 256 * 1024; // 256 KB 分片，彻底规避 Android WebView 单次桥接字符串上限

  // 离线中国主要城市兜底坐标库（即使完全无网也能更新城市名，不再卡在默认占位）
  const OFFLINE_CN_CITIES = [
    ['北京市', 39.9042, 116.4074], ['上海市', 31.2304, 121.4737], ['广州市', 23.1291, 113.2644],
    ['深圳市', 22.5431, 114.0579], ['杭州市', 30.2741, 120.1551], ['南京市', 32.0603, 118.7969],
    ['成都市', 30.5728, 104.0668], ['重庆市', 29.5630, 106.5516], ['武汉市', 30.5928, 114.3055],
    ['西安市', 34.3416, 108.9398], ['天津市', 39.0842, 117.2009], ['苏州市', 31.2989, 120.5853],
    ['青岛市', 36.0671, 120.3826], ['济南市', 36.6512, 117.1201], ['烟台市', 37.4638, 121.4479],
    ['潍坊市', 36.7069, 119.1618], ['临沂市', 35.1047, 118.3564], ['威海市', 37.5131, 122.1204],
    ['郑州市', 34.7466, 113.6253], ['长沙市', 28.2282, 112.9388], ['沈阳市', 41.8057, 123.4315],
    ['大连市', 38.9140, 121.6147], ['哈尔滨市', 45.8038, 126.5349], ['长春市', 43.8171, 125.3235],
    ['福州市', 26.0745, 119.2965], ['厦门市', 24.4798, 118.0894], ['合肥市', 31.8206, 117.2272],
    ['南昌市', 28.6820, 115.8579], ['昆明市', 25.0389, 102.7183], ['贵阳市', 26.6470, 106.6302],
    ['南宁市', 22.8170, 108.3665], ['海口市', 20.0440, 110.1999], ['石家庄市', 38.0428, 114.5149],
    ['太原市', 37.8706, 112.5489], ['呼和浩特市', 40.8426, 111.7492], ['兰州市', 36.0611, 103.8343],
    ['银川市', 38.4872, 106.2309], ['西宁市', 36.6171, 101.7782], ['乌鲁木齐市', 43.8256, 87.6168],
    ['宁波市', 29.8683, 121.5440], ['温州市', 27.9943, 120.6994], ['无锡市', 31.4912, 120.3119],
    ['佛山市', 23.0215, 113.1214], ['东莞市', 23.0207, 113.7518], ['珠海市', 22.2710, 113.5767]
  ];

  function getCap() {
    return global.Capacitor || null;
  }

  function isNative() {
    const cap = getCap();
    try {
      return Boolean(
        cap &&
        (
          (typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) ||
          typeof cap.nativePromise === 'function' && (global.androidBridge || (global.webkit && global.webkit.messageHandlers && global.webkit.messageHandlers.bridge))
        )
      );
    } catch {
      return false;
    }
  }

  function getPlatform() {
    const cap = getCap();
    try {
      if (cap && typeof cap.getPlatform === 'function') return cap.getPlatform();
    } catch {}
    if (global.androidBridge) return 'android';
    return 'web';
  }

  function getRuntimeLabel() {
    const p = getPlatform();
    if (p === 'android') return 'Android 原生壳 v3.0 · CameraX 相机 + 相册/文档直存 + 实时定位天气';
    if (p === 'ios') return 'iOS 原生壳';
    if (global.matchMedia && global.matchMedia('(display-mode: standalone)').matches) {
      return '主屏幕独立版 (PWA)';
    }
    return '浏览器模式';
  }

  /**
   * 统一调用 Capacitor 原生插件：直接走 nativePromise，彻底绕开 cap.Plugins 代理缺失隐患
   */
  function callNative(pluginName, methodName, options) {
    const cap = getCap();
    if (!cap) return Promise.reject(new Error('Capacitor 桥接未初始化'));
    if (typeof cap.nativePromise === 'function') {
      return cap.nativePromise(pluginName, methodName, options || {});
    }
    const plug = cap.Plugins && cap.Plugins[pluginName];
    if (plug && typeof plug[methodName] === 'function') {
      return plug[methodName](options || {});
    }
    return Promise.reject(new Error(`原生插件 ${pluginName}.${methodName} 不可用`));
  }

  function sliceToBase64(sliceBlob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const str = String(reader.result || '');
        const idx = str.indexOf(',');
        resolve(idx > -1 ? str.slice(idx + 1) : str);
      };
      reader.onerror = () => reject(reader.error || new Error('读取分片失败'));
      reader.readAsDataURL(sliceBlob);
    });
  }

  function setSaveStatus(text, color) {
    const el = $('exportSaveStatus');
    if (!el) return;
    el.style.display = text ? 'block' : 'none';
    el.textContent = text || '';
    if (color) el.style.color = color;
  }

  /**
   * 通过 256KB 分片将任意大小 Blob 传入原生临时文件
   */
  async function uploadBlobInChunks(blob, fileName, mediaType, onProgress) {
    const isVideo = mediaType === 'video';
    const rawMime = (blob.type || (isVideo ? 'video/mp4' : 'image/jpeg')).split(';')[0].trim();
    const mimeType = rawMime || (isVideo ? 'video/mp4' : 'image/jpeg');

    const { uploadId } = await callNative('YinjiGallery', 'beginUpload', {
      fileName,
      mimeType,
      isVideo
    });

    try {
      const total = blob.size || 1;
      let offset = 0;
      while (offset < total) {
        const end = Math.min(total, offset + CHUNK_SIZE);
        const b64 = await sliceToBase64(blob.slice(offset, end));
        await callNative('YinjiGallery', 'appendChunk', {
          uploadId,
          chunkBase64: b64
        });
        offset = end;
        if (onProgress) onProgress(Math.round((offset / total) * 100));
      }
      return uploadId;
    } catch (err) {
      callNative('YinjiGallery', 'abortUpload', { uploadId }).catch(() => {});
      throw err;
    }
  }

  /**
   * 1) 直接写入 Android 系统相册（DCIM/YinjiCamera），支持任意大小照片与高清视频
   */
  async function saveBlobToGallery(blob, fileName, mediaType = 'image', options = {}) {
    const { silent = false } = options;

    if (isNative()) {
      try {
        if (!silent) {
          setSaveStatus('正在写入手机相册 0%...', '#93c5fd');
          showToast('正在保存到手机相册...');
        }
        const uploadId = await uploadBlobInChunks(blob, fileName, mediaType, (pct) => {
          if (!silent) setSaveStatus(`正在写入手机相册 ${pct}%...`, '#93c5fd');
        });
        const res = await callNative('YinjiGallery', 'commitToGallery', { uploadId });
        const kb = Math.max(1, Math.round(((res && res.bytes) || blob.size || 0) / 1024));
        const pathText = (res && res.displayPath) || `DCIM/YinjiCamera/${fileName}`;
        if (!silent) {
          setSaveStatus(`✅ 已写入相册：${pathText}（${kb} KB）`, '#86efac');
          showToast(`✅ 已保存到相册：${pathText}`, 3500);
        }
        return { ok: true, mode: 'native-gallery', res };
      } catch (err) {
        const msg = (err && err.message) || String(err || '未知异常');
        if (!silent) {
          setSaveStatus(`❌ 保存失败：${msg}`, '#fca5a5');
          showToast(`保存失败：${msg}`, 4000);
        }
        return { ok: false, error: msg };
      }
    }

    // 纯浏览器模式降级：触发下载
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (!silent) showToast('已触发浏览器文件下载');
    return { ok: true, mode: 'download' };
  }

  /**
   * 2) 原生系统分享（通过自研 FileProvider 直接调起微信/QQ/钉钉等发送菜单）
   */
  async function shareBlobNative(blob, fileName, mediaType = 'image') {
    if (isNative()) {
      try {
        setSaveStatus('正在打包准备分享...', '#93c5fd');
        const uploadId = await uploadBlobInChunks(blob, fileName, mediaType, (pct) => {
          setSaveStatus(`正在准备分享 ${pct}%...`, '#93c5fd');
        });
        await callNative('YinjiGallery', 'shareUpload', { uploadId });
        setSaveStatus('已调起系统分享菜单', '#86efac');
        return { ok: true, mode: 'native-share' };
      } catch (err) {
        const msg = (err && err.message) || String(err || '分享失败');
        setSaveStatus(`分享失败：${msg}`, '#fca5a5');
        showToast(`分享失败：${msg}`, 3500);
        return { ok: false, error: msg };
      }
    }

    try {
      const file = new File([blob], fileName, { type: blob.type || (mediaType === 'video' ? 'video/mp4' : 'image/jpeg') });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: fileName });
        return { ok: true, mode: 'web-share' };
      }
    } catch {}
    return saveBlobToGallery(blob, fileName, mediaType);
  }

  /**
   * 3) 离线最近城市兜底（完全无网时也能给出准确所在城市名）
   */
  function nearestOfflineCity(lat, lng) {
    let bestName = '';
    let bestDist = Infinity;
    for (const [name, clat, clng] of OFFLINE_CN_CITIES) {
      const d = (lat - clat) * (lat - clat) + (lng - clng) * (lng - clng);
      if (d < bestDist) {
        bestDist = d;
        bestName = name;
      }
    }
    if (bestDist < 4.5 && bestName) {
      return `${bestName} · ${lat.toFixed(4)}°N, ${lng.toFixed(4)}°E`;
    }
    return `定位点 · ${lat.toFixed(4)}°N, ${lng.toFixed(4)}°E`;
  }

  async function reverseGeocodeWebFallback(lat, lng) {
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 4000) : null;
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1&accept-language=zh-CN`;
      const res = await fetch(url, { signal: controller ? controller.signal : undefined });
      if (timer) clearTimeout(timer);
      if (res.ok) {
        const d = await res.json();
        const a = d.address || {};
        const city = a.city || a.municipality || a.state || '';
        const detail = [a.city_district || a.county || a.district || '', a.suburb || a.town || '', a.road || '']
          .filter((x, i, arr) => x && x !== city && arr.indexOf(x) === i)
          .join('');
        if (city && detail) return `${city} · ${detail}`;
        if (city) return city;
      }
    } catch {}
    return '';
  }

  /**
   * 3.5) 免费免 Key 实时气象获取（Open-Meteo，3秒超时静默降级，绝不阻塞定位）
   */
  function wmoCodeToZh(code) {
    const c = Number(code);
    if (c === 0) return '晴';
    if (c === 1 || c === 2) return '多云';
    if (c === 3) return '阴';
    if (c === 45 || c === 48) return '雾';
    if ((c >= 51 && c <= 57) || c === 61 || c === 80) return '小雨';
    if (c === 63 || c === 81) return '中雨';
    if (c === 65 || c === 82 || c === 66 || c === 67) return '大雨';
    if ((c >= 71 && c <= 77) || c === 85 || c === 86) return '降雪';
    if (c >= 95) return '雷阵雨';
    return '多云';
  }

  async function fetchLiveWeather(lat, lng) {
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 3200) : null;
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(lat.toFixed(4))}&longitude=${encodeURIComponent(lng.toFixed(4))}&current=temperature_2m,weather_code&timezone=auto`;
      const res = await fetch(url, { signal: controller ? controller.signal : undefined });
      if (timer) clearTimeout(timer);
      if (!res.ok) return '';
      const d = await res.json();
      const cur = d && d.current;
      if (cur && typeof cur.temperature_2m === 'number') {
        const desc = wmoCodeToZh(cur.weather_code);
        return `${desc} ${Math.round(cur.temperature_2m)}°C`;
      }
    } catch {}
    return '';
  }

  /**
   * 4) 原生 Android 实时定位（直接 nativePromise 调用 + 4 源中文逆地理编码 + 实时天气同步）
   */
  async function getCurrentLocation() {
    if (isNative()) {
      const loc = await callNative('YinjiLocation', 'getLocation', {});
      const lat = Number(loc.latitude);
      const lng = Number(loc.longitude);
      const weatherPromise = fetchLiveWeather(lat, lng);
      let address = (loc.address || '').trim();
      let source = loc.geocodeSource || '原生';

      if (!address) {
        address = await reverseGeocodeWebFallback(lat, lng);
        if (address) source = '网页OSM';
      }
      if (!address) {
        address = nearestOfflineCity(lat, lng);
        source = '离线城市兜底';
      }
      const weather = await weatherPromise;

      return {
        latitude: lat,
        longitude: lng,
        altitude: loc.hasAltitude ? Number(loc.altitude) : null,
        accuracy: loc.accuracy ? Number(loc.accuracy) : null,
        address,
        weather,
        source,
        fromCache: Boolean(loc.fromCache)
      };
    }

    if (!navigator.geolocation) {
      throw new Error('当前设备不支持定位');
    }
    const getPos = (highAcc, timeout) =>
      new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: highAcc,
          timeout,
          maximumAge: 60000
        });
      });

    let pos;
    try {
      pos = await getPos(true, 5000);
    } catch {
      pos = await getPos(false, 7000);
    }
    const lat = pos.coords.latitude;
    const lng = pos.coords.longitude;
    const [addr, weather] = await Promise.all([
      reverseGeocodeWebFallback(lat, lng),
      fetchLiveWeather(lat, lng)
    ]);
    const address = addr || nearestOfflineCity(lat, lng);
    return {
      latitude: lat,
      longitude: lng,
      altitude: pos.coords.altitude,
      accuracy: pos.coords.accuracy,
      address,
      weather,
      source: '浏览器定位',
      fromCache: false
    };
  }

  // ---------- Android 原生 CameraX 硬件相机桥接（v2.0.0+ 自动启用，旧壳无感降级） ----------
  let nativeCamAvailable = null;

  async function probeNativeCamera() {
    if (!isNative()) return false;
    if (nativeCamAvailable !== null) return nativeCamAvailable;
    try {
      const res = await callNative('YinjiCamera', 'ping', {});
      nativeCamAvailable = Boolean(res && res.ok);
      if (nativeCamAvailable && typeof res.angle === 'number') {
        YinjiApp.state.detectedAngle = res.angle;
      }
      return nativeCamAvailable;
    } catch {
      nativeCamAvailable = false;
      return false;
    }
  }

  YinjiApp.nativeCam = {
    probe: probeNativeCamera,
    isActive: () => nativeCamAvailable === true,
    startPreview: (facing) => callNative('YinjiCamera', 'startPreview', { facing }),
    setPreviewBounds: (bounds) => callNative('YinjiCamera', 'setPreviewBounds', bounds),
    setPreviewVisible: (visible) => callNative('YinjiCamera', 'setPreviewVisible', { visible }),
    setZoom: (zoom) => callNative('YinjiCamera', 'setZoom', { zoom }),
    setTorch: (on) => callNative('YinjiCamera', 'setTorch', { on }),
    focusAt: (nx, ny) => callNative('YinjiCamera', 'focusAt', { nx, ny }),
    updateWatermarkOverlay: (pngBase64) => callNative('YinjiCamera', 'updateWatermarkOverlay', { pngBase64 }),
    takePhotoWithWatermark: (opts) => callNative('YinjiCamera', 'takePhotoWithWatermark', opts),
    startVideoRecording: (fileName) => callNative('YinjiCamera', 'startVideoRecording', { fileName }),
    stopVideoRecording: () => callNative('YinjiCamera', 'stopVideoRecording', {})
  };

  /**
   * 5) 原生 Android 13+ 一键勾选多图选择器（单次最多连选 50 张，逐张安全读入防内存溢出）
   */
  async function pickMultiplePhotosNative(max = 50) {
    if (!isNative()) return { supported: false };
    try {
      const res = await callNative('YinjiGallery', 'pickMultiplePhotos', { max });
      if (res && res.cancelled) return { supported: true, cancelled: true, items: [] };
      const metaList = (res && Array.isArray(res.photos)) ? res.photos : [];
      if (!metaList.length) return { supported: true, cancelled: false, items: [] };

      const items = [];
      for (let i = 0; i < metaList.length; i++) {
        const m = metaList[i];
        showToast(`正在导入第 ${i + 1}/${metaList.length} 张...`, 1200);
        try {
          const dataRes = await callNative('YinjiGallery', 'readPickedPhoto', { id: m.id });
          if (dataRes && dataRes.dataUrl) {
            items.push({
              name: m.name || `photo_${i + 1}.jpg`,
              lastModified: m.lastModified || Date.now(),
              url: dataRes.dataUrl
            });
          }
        } catch {}
      }
      return { supported: true, cancelled: false, items };
    } catch (err) {
      const msg = String((err && err.message) || err || '');
      // 仅当旧版 APK 未实现该方法时回退网页选择器
      if (/not implemented|unimplemented|method.*not found|does not exist/i.test(msg)) {
        return { supported: false };
      }
      throw err;
    }
  }

  /**
   * 2.5) 保存或分享离线文档（PDF 巡检报告 / Excel CSV 台账）
   * 优先调用原生 Download/RuiYinCamera 直存（v3.0+ APK），旧壳自动无缝回退系统分享面板（发微信/WPS/存本地）
   */
  async function saveDocumentFile(blob, fileName, options = {}) {
    const { preferShare = false } = options;
    if (isNative()) {
      try {
        setSaveStatus(preferShare ? '正在准备文档分享 0%...' : '正在保存文档到手机 0%...', '#93c5fd');
        const uploadId = await uploadBlobInChunks(blob, fileName, 'document', (pct) => {
          setSaveStatus(`${preferShare ? '正在准备分享' : '正在保存文档'} ${pct}%...`, '#93c5fd');
        });
        if (!preferShare) {
          try {
            const res = await callNative('YinjiGallery', 'saveDocument', { uploadId });
            const kb = Math.max(1, Math.round(((res && res.bytes) || blob.size || 0) / 1024));
            const pathText = (res && res.displayPath) || `Download/RuiYinCamera/${fileName}`;
            setSaveStatus(`✅ 已保存文档：${pathText}（${kb} KB）`, '#86efac');
            showToast(`✅ 文档已保存到：${pathText}`, 3400);
            return { ok: true, mode: 'native-doc', res };
          } catch (docErr) {
            const msg = String((docErr && docErr.message) || docErr || '');
            // 若旧版壳子尚未内置 saveDocument，无缝改走系统分享菜单（可直接保存或发送微信/WPS）
            if (!/not implemented|unimplemented|method.*not found|does not exist/i.test(msg)) {
              throw docErr;
            }
          }
        }
        await callNative('YinjiGallery', 'shareUpload', { uploadId });
        setSaveStatus('✅ 已调起系统分享/保存面板（可发微信、钉钉或用 WPS 打开）', '#86efac');
        return { ok: true, mode: 'native-doc-share' };
      } catch (err) {
        const msg = (err && err.message) || String(err || '文档导出失败');
        setSaveStatus(`❌ 文档操作失败：${msg}`, '#fca5a5');
        showToast(`文档操作失败：${msg}`, 3600);
        return { ok: false, error: msg };
      }
    }

    // 浏览器环境：直接下载
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setSaveStatus(`✅ 已触发下载：${fileName}`, '#86efac');
    showToast(`已下载：${fileName}`, 2400);
    return { ok: true, mode: 'download' };
  }

  YinjiApp.native = {
    isNative,
    getPlatform,
    getRuntimeLabel,
    callNative,
    setSaveStatus,
    saveBlobToGallery,
    shareBlobNative,
    saveDocumentFile,
    getCurrentLocation,
    pickMultiplePhotosNative
  };
})(window);
