(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;
  const { $, showToast } = YinjiApp;
  const state = YinjiApp.state;
  const { formatDateParts } = YinjiApp.time;
  const { drawWatermarkOnContext, roundRect } = YinjiApp.watermark;

  const LAYOUTS = [
    { id: 'grid2', name: '2格对比', target: 2 },
    { id: 'grid4', name: '4宫格', target: 4 },
    { id: 'grid6', name: '6宫格', target: 6 },
    { id: 'grid9', name: '9宫格', target: 9 },
    { id: 'long_v', name: '竖向长图', target: 4 },
    { id: 'left_right', name: '左图右字', target: 3 }
  ];

  const studio = (YinjiApp.collageStudio = {
    liveActive: false,
    layout: 'grid4',
    theme: 'light', // light(白底汇报风) | dark(深色高级风)
    showCellCaption: true, // 是否在拼图每格下方附带「图N · 时间 · 说明」工程汇报条
    liveShots: [] // [{ url, img, dateMs, location, note }]
  });

  function getCurrentLayoutMeta() {
    return LAYOUTS.find((x) => x.id === studio.layout) || LAYOUTS[1];
  }

  function loadImg(url) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('加载拼图照片失败'));
      im.src = url;
    });
  }

  function renderLiveTray() {
    const tray = $('liveCollageTray');
    const toggleBtn = $('btnToggleLiveCollage');
    if (toggleBtn) {
      toggleBtn.classList.toggle('active', studio.liveActive);
      toggleBtn.textContent = studio.liveActive ? '🧩 边拍边拼中' : '🧩 边拍边拼';
    }
    if (!tray) return;

    const showTray = studio.liveActive && state.mode === 'camera';
    tray.classList.toggle('show', showTray);
    if (YinjiApp.syncNativePreviewBounds && state.mode === 'camera') {
      setTimeout(() => YinjiApp.syncNativePreviewBounds(true), 60);
    }
    if (!showTray) return;

    const meta = getCurrentLayoutMeta();
    const count = studio.liveShots.length;
    const lbl = $('lblLiveCollageCount');
    if (lbl) lbl.textContent = `已拍 ${count}/${meta.target} 张`;

    const buildBtn = $('btnLiveCollageBuild');
    if (buildBtn) {
      buildBtn.disabled = count < 2;
      buildBtn.textContent = count >= meta.target ? `⚡ 立即拼图(${count}张)` : `⚡ 拼图(${count}/${meta.target})`;
    }

    const slotsEl = $('liveCollageSlots');
    if (!slotsEl) return;
    slotsEl.innerHTML = '';

    const totalSlots = Math.max(meta.target, count);
    for (let i = 0; i < totalSlots; i++) {
      const shot = studio.liveShots[i];
      const slot = document.createElement('div');
      slot.className = 'lc-slot' + (shot ? ' filled' : '');
      if (shot) {
        slot.innerHTML = `
          <img src="${shot.url}" alt="" />
          <span class="lc-slot-idx">#${i + 1}</span>
          <button class="lc-slot-del" data-lc-del="${i}" aria-label="删除">×</button>`;
      } else {
        slot.innerHTML = `<span class="lc-slot-empty">+${i + 1}</span>`;
      }
      slotsEl.appendChild(slot);
    }

    slotsEl.querySelectorAll('[data-lc-del]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const idx = parseInt(b.dataset.lcDel, 10);
        studio.liveShots.splice(idx, 1);
        renderLiveTray();
      };
    });
  }

  function setLiveActive(active, switchToPhotoCam = true) {
    studio.liveActive = Boolean(active);
    if (studio.liveActive && switchToPhotoCam && YinjiApp.setNav) {
      if (state.mode !== 'camera' || state.cameraAction !== 'photo') {
        YinjiApp.setNav('photoCam');
      }
    }
    renderLiveTray();
    if (studio.liveActive) {
      const meta = getCurrentLayoutMeta();
      showToast(`🧩 已开启「边拍边拼」(${meta.name})：连续按快门即可自动入槽拼图`, 2800);
    }
  }

  async function addLiveShot(dataUrl, metaInfo = {}) {
    if (!studio.liveActive || !dataUrl) return;
    try {
      const img = await loadImg(dataUrl);
      studio.liveShots.push({
        url: dataUrl,
        img,
        dateMs: metaInfo.dateMs || Date.now(),
        location: metaInfo.location || state.location || '',
        note: metaInfo.note || state.note || state.title || ''
      });
      renderLiveTray();

      const meta = getCurrentLayoutMeta();
      const count = studio.liveShots.length;
      if (count === meta.target) {
        showToast(`🎉 已拍满 ${count}/${meta.target} 张，正在自动合成高清拼图...`, 2200);
        setTimeout(() => {
          buildCollageFromItems(studio.liveShots, { alreadyWatermarked: true, layout: studio.layout });
        }, 320);
      } else {
        showToast(`🧩 已收入边拍边拼第 ${count}/${meta.target} 张`, 1500);
      }
    } catch {}
  }

  function drawContainImg(c, img, x, y, w, h, bg = '#0f172a') {
    const ir = img.width / img.height;
    const tr = w / h;
    let dw = w;
    let dh = h;
    let dx = x;
    let dy = y;
    if (ir > tr) {
      dh = w / ir;
      dy = y + (h - dh) / 2;
    } else {
      dw = h * ir;
      dx = x + (w - dw) / 2;
    }
    c.fillStyle = bg;
    c.fillRect(x, y, w, h);
    c.drawImage(img, 0, 0, img.width, img.height, dx, dy, dw, dh);
  }

  function wrapSimple(c, txt, maxW) {
    const out = [];
    let cur = '';
    for (const ch of String(txt || '')) {
      if (cur && c.measureText(cur + ch).width > maxW) {
        out.push(cur);
        cur = ch;
      } else {
        cur += ch;
      }
    }
    if (cur) out.push(cur);
    return out;
  }

  /**
   * 专业多布局高清拼图生成器（严格零裁切保护水印 + 自适应原图比例 + 6 大布局）
   */
  function buildCollageFromItems(items, options = {}) {
    if (!items || items.length < 2) {
      showToast('拼图至少需要 2 张照片');
      return;
    }
    const layout = options.layout || studio.layout || 'grid4';
    const alreadyWatermarked = Boolean(options.alreadyWatermarked);
    const isLight = studio.theme !== 'dark';
    const bgCol = isLight ? '#f8fafc' : '#0f172a';
    const cardCol = isLight ? '#ffffff' : '#1e293b';
    const titleCol = isLight ? '#0f172a' : '#ffffff';
    const subCol = isLight ? '#475569' : '#94a3b8';

    const titleText = ($('inpCollageTitle') && $('inpCollageTitle').value) || '现场工作汇报拼图';
    const dpHeader = formatDateParts(new Date(items[0].dateMs || state.baseEpochMs));
    const headerSub = `${dpHeader.dateStr} ${dpHeader.wk} · ${state.location} · 共 ${items.length} 张`;
    const batch = YinjiApp.batch;

    const gap = 22;
    const headerH = 122;
    let W = 1480;
    let H = 1480;

    const c = document.createElement('canvas');
    let cx;

    const drawHeader = () => {
      cx.fillStyle = bgCol;
      cx.fillRect(0, 0, W, H);
      cx.fillStyle = '#2563eb';
      cx.fillRect(0, 0, W, 10);

      cx.fillStyle = titleCol;
      cx.font = '800 42px -apple-system, "PingFang SC", sans-serif';
      cx.textBaseline = 'top';
      cx.fillText(titleText, gap + 6, 26);

      cx.fillStyle = subCol;
      cx.font = '500 22px -apple-system, "PingFang SC", sans-serif';
      cx.fillText(headerSub, gap + 6, 80);
    };

    // 关键修复：永远使用完整原图比例(contain/keepAspect)，并同步渲染裁剪与现场标注，彻底杜绝裁切水印！
    const drawItemIntoSub = (item, idx, sw, sh, keepAspect = false) => {
      const sub = document.createElement('canvas');
      sub.width = sw;
      sub.height = sh;
      const sc = sub.getContext('2d');
      if (!alreadyWatermarked && YinjiApp.annotateStudio) {
        // 先产出带裁剪与现场标注的中间画布，再按比例放入格子
        const baseSz = YinjiApp.annotateStudio.getPhotoCropSize(item, Math.max(sw, sh, 1080));
        const baseCv = document.createElement('canvas');
        baseCv.width = baseSz.cw;
        baseCv.height = baseSz.ch;
        YinjiApp.annotateStudio.drawCroppedPhotoAndStrokes(baseCv.getContext('2d'), item, baseSz.cw, baseSz.ch);
        if (keepAspect) {
          sc.drawImage(baseCv, 0, 0, sw, sh);
        } else {
          drawContainImg(sc, baseCv, 0, 0, sw, sh, isLight ? '#e2e8f0' : '#0f172a');
        }
      } else if (keepAspect) {
        sc.drawImage(item.img, 0, 0, sw, sh);
      } else {
        drawContainImg(sc, item.img, 0, 0, sw, sh, isLight ? '#e2e8f0' : '#0f172a');
      }
      if (!alreadyWatermarked) {
        const dt = batch ? batch.getPhotoDate(idx) : new Date(item.dateMs || state.baseEpochMs);
        if (!batch || batch.wmEnabled) drawWatermarkOnContext(sc, sw, sh, dt);
        if (batch && batch.textEnabled) batch.drawBatchTextOnContext(sc, sw, sh, idx, dt);
      }
      return sub;
    };

    const drawCellCaptionStrip = (item, idx, x, y, w, capH) => {
      const dt = (!alreadyWatermarked && batch) ? batch.getPhotoDate(idx) : new Date(item.dateMs || state.baseEpochMs);
      const dp = formatDateParts(dt);
      const noteTxt = (!alreadyWatermarked && batch && batch.textEnabled)
        ? batch.getPhotoText(idx, dt)
        : (item.customText || item.note || state.note || item.location || state.location || '');

      cx.fillStyle = cardCol;
      cx.fillRect(x, y, w, capH);

      roundRect(cx, x + 10, y + 10, 62, 26, 13);
      cx.fillStyle = '#2563eb';
      cx.fill();
      cx.fillStyle = '#ffffff';
      cx.font = '800 15px -apple-system, sans-serif';
      cx.textAlign = 'center';
      cx.textBaseline = 'middle';
      cx.fillText(`图 ${idx + 1}`, x + 41, y + 23);
      cx.textAlign = 'left';

      cx.fillStyle = titleCol;
      cx.font = '700 18px "YinjiDIN", -apple-system, sans-serif';
      cx.textBaseline = 'middle';
      cx.fillText(`${dp.h}:${dp.m}:${dp.s}`, x + 80, y + 23);

      cx.fillStyle = subCol;
      cx.font = '500 16px -apple-system, "PingFang SC", sans-serif';
      const rightTxt = wrapSimple(cx, noteTxt, Math.max(80, w - 180))[0] || '';
      cx.fillText(rightTxt, x + 166, y + 23);
    };

    if (layout === 'long_v') {
      // 竖向无缝高清长图（按原图真实比例零裁切）
      W = 1080;
      const innerW = W - gap * 2;
      const heights = items.map((it) => Math.max(320, Math.min(1920, Math.round(innerW * (it.img.height / it.img.width)))));
      H = headerH + gap + heights.reduce((a, b) => a + b + gap, 0);
      c.width = W;
      c.height = H;
      cx = c.getContext('2d');
      drawHeader();

      let curY = headerH + gap;
      items.forEach((it, idx) => {
        const ih = heights[idx];
        const sub = drawItemIntoSub(it, idx, innerW, ih, true);
        cx.save();
        roundRect(cx, gap, curY, innerW, ih, 14);
        cx.clip();
        cx.drawImage(sub, gap, curY);
        cx.restore();
        curY += ih + gap;
      });
    } else if (layout === 'left_right') {
      // 左图右字专业工程汇报卡（左图按首张比例自适应，绝不裁切水印）
      W = 1280;
      const imgW = 560;
      const firstRatio = Math.max(0.6, Math.min(1.5, items[0].img.height / Math.max(1, items[0].img.width)));
      const rowH = Math.max(420, Math.min(760, Math.round(imgW * firstRatio) + 24));
      H = headerH + gap + items.length * (rowH + gap);
      c.width = W;
      c.height = H;
      cx = c.getContext('2d');
      drawHeader();

      items.forEach((it, idx) => {
        const y = headerH + gap + idx * (rowH + gap);
        roundRect(cx, gap, y, W - gap * 2, rowH, 16);
        cx.fillStyle = cardCol;
        cx.fill();
        cx.strokeStyle = isLight ? '#e2e8f0' : 'rgba(255,255,255,0.12)';
        cx.lineWidth = 2;
        cx.stroke();

        const sub = drawItemIntoSub(it, idx, imgW, rowH - 24, false);
        cx.save();
        roundRect(cx, gap + 12, y + 12, imgW, rowH - 24, 12);
        cx.clip();
        cx.drawImage(sub, gap + 12, y + 12);
        cx.restore();

        // 右侧信息栏
        const rx = gap + imgW + 34;
        const maxInfoW = W - gap * 2 - imgW - 56;
        const dt = (!alreadyWatermarked && batch) ? batch.getPhotoDate(idx) : new Date(it.dateMs || state.baseEpochMs);
        const dp = formatDateParts(dt);
        const noteTxt = (!alreadyWatermarked && batch && batch.textEnabled)
          ? batch.getPhotoText(idx, dt)
          : (it.note || state.note || state.title || '现场核验记录');

        roundRect(cx, rx, y + 26, 98, 38, 19);
        cx.fillStyle = '#2563eb';
        cx.fill();
        cx.fillStyle = '#ffffff';
        cx.font = '800 22px -apple-system, sans-serif';
        cx.textAlign = 'center';
        cx.textBaseline = 'middle';
        cx.fillText(`记录 #${idx + 1}`, rx + 49, y + 45);
        cx.textAlign = 'left';

        cx.fillStyle = titleCol;
        cx.font = '700 28px "YinjiDIN", -apple-system, sans-serif';
        cx.textBaseline = 'top';
        cx.fillText(`🕒 ${dp.dateStr} ${dp.h}:${dp.m}:${dp.s}`, rx, y + 84);

        cx.fillStyle = subCol;
        cx.font = '600 23px -apple-system, "PingFang SC", sans-serif';
        const locLines = wrapSimple(cx, `📍 ${it.location || state.location}`, maxInfoW).slice(0, 2);
        locLines.forEach((ln, li) => cx.fillText(ln, rx, y + 132 + li * 34));

        cx.fillStyle = isLight ? '#1e293b' : '#e2e8f0';
        cx.font = '600 24px -apple-system, "PingFang SC", sans-serif';
        const noteLines = wrapSimple(cx, `📝 ${noteTxt}`, maxInfoW).slice(0, 5);
        noteLines.forEach((ln, li) => cx.fillText(ln, rx, y + 220 + li * 36));
      });
    } else {
      // 2 / 4 / 6 / 9 宫格：按首张照片真实纵横比动态计算格子高度，100% 完整展示整图与四边水印！
      const cols = layout === 'grid9' ? 3 : 2;
      const rows = Math.ceil(items.length / cols);
      const cellW = cols === 3 ? 560 : 760;
      const firstCrop = (!alreadyWatermarked && YinjiApp.annotateStudio)
        ? YinjiApp.annotateStudio.getCropRect(items[0].img.width, items[0].img.height, items[0].cropRatio || 'orig')
        : { sw: items[0].img.width, sh: items[0].img.height };
      const imgAspect = firstCrop.sh / Math.max(1, firstCrop.sw);
      const imgCellH = Math.max(420, Math.min(1380, Math.round(cellW * imgAspect)));
      const capH = studio.showCellCaption ? 46 : 0;
      const cellH = imgCellH + capH;
      W = cols * cellW + (cols + 1) * gap;
      H = headerH + rows * cellH + (rows + 1) * gap;
      c.width = W;
      c.height = H;
      cx = c.getContext('2d');
      drawHeader();

      items.forEach((it, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = gap + col * (cellW + gap);
        const y = headerH + gap + row * (cellH + gap);
        const itCrop = (!alreadyWatermarked && YinjiApp.annotateStudio)
          ? YinjiApp.annotateStudio.getCropRect(it.img.width, it.img.height, it.cropRatio || 'orig')
          : { sw: it.img.width, sh: it.img.height };
        const curRatio = itCrop.sh / Math.max(1, itCrop.sw);
        const sameAspect = Math.abs(curRatio - (imgCellH / cellW)) < 0.04;
        const sub = drawItemIntoSub(it, idx, cellW, imgCellH, sameAspect);
        cx.save();
        roundRect(cx, x, y, cellW, cellH, 12);
        cx.clip();
        cx.drawImage(sub, x, y);
        if (capH > 0) drawCellCaptionStrip(it, idx, x, y + imgCellH, cellW, capH);
        cx.restore();
      });
    }

    c.toBlob(
      (blob) => {
        if (!blob) return;
        const fname = `汇报拼图_${dpHeader.dateStr.replace(/-/g, '')}_${dpHeader.h}${dpHeader.m}.jpg`;
        if (YinjiApp.archiveDB) {
          YinjiApp.archiveDB.addRecord({ kind: 'collage', fileName: fname, blob });
        }
        if (YinjiApp.media && YinjiApp.media.openResultModal) {
          YinjiApp.media.openResultModal('image', blob, fname, `高清汇报拼图已生成（共 ${items.length} 张）`);
        }
      },
      'image/jpeg',
      0.95
    );
  }

  function init() {
    const saved = YinjiApp.storage && YinjiApp.storage.loadBatchState ? YinjiApp.storage.loadBatchState() : null;
    if (saved && saved.collageLayout) studio.layout = saved.collageLayout;
    if (saved && saved.collageTheme) studio.theme = saved.collageTheme;

    const btnTheme = $('btnToggleCollageTheme');
    const syncThemeBtn = () => {
      if (btnTheme) {
        btnTheme.textContent = studio.theme === 'dark' ? '🌙' : '☀️';
        btnTheme.title = studio.theme === 'dark' ? '深色拼图底板（点击切白底）' : '白底公文拼图（点击切深色）';
      }
    };
    syncThemeBtn();
    if (btnTheme) {
      btnTheme.onclick = () => {
        studio.theme = studio.theme === 'dark' ? 'light' : 'dark';
        syncThemeBtn();
        if (YinjiApp.storage) YinjiApp.storage.saveBatchState({ collageTheme: studio.theme });
        showToast(studio.theme === 'dark' ? '拼图已切至：🌙 深色高级风' : '拼图已切至：☀️ 白底公文汇报风', 1500);
      };
    }

    if ($('btnToggleLiveCollage')) {
      $('btnToggleLiveCollage').onclick = () => setLiveActive(!studio.liveActive, true);
    }
    if ($('btnStartLiveCollageFromPhoto')) {
      $('btnStartLiveCollageFromPhoto').onclick = () => setLiveActive(true, true);
    }
    if ($('selLiveCollageLayout')) {
      $('selLiveCollageLayout').value = studio.layout;
      $('selLiveCollageLayout').onchange = (e) => {
        studio.layout = e.target.value;
        if ($('selPhotoCollageLayout')) $('selPhotoCollageLayout').value = studio.layout;
        if (YinjiApp.storage) YinjiApp.storage.saveBatchState({ collageLayout: studio.layout });
        renderLiveTray();
      };
    }
    if ($('selPhotoCollageLayout')) {
      $('selPhotoCollageLayout').value = studio.layout;
      $('selPhotoCollageLayout').onchange = (e) => {
        studio.layout = e.target.value;
        if ($('selLiveCollageLayout')) $('selLiveCollageLayout').value = studio.layout;
        if (YinjiApp.storage) YinjiApp.storage.saveBatchState({ collageLayout: studio.layout });
        renderLiveTray();
      };
    }
    if ($('btnLiveCollageClear')) {
      $('btnLiveCollageClear').onclick = () => {
        studio.liveShots = [];
        renderLiveTray();
        showToast('已清空边拍边拼槽位');
      };
    }
    if ($('btnLiveCollageClose')) {
      $('btnLiveCollageClose').onclick = () => setLiveActive(false, false);
    }
    if ($('btnLiveCollageBuild')) {
      $('btnLiveCollageBuild').onclick = () => {
        if (studio.liveShots.length < 2) {
          showToast('请至少连续拍摄 2 张后再合成拼图');
          return;
        }
        buildCollageFromItems(studio.liveShots, { alreadyWatermarked: true, layout: studio.layout });
      };
    }
    renderLiveTray();
  }

  studio.init = init;
  studio.renderLiveTray = renderLiveTray;
  studio.setLiveActive = setLiveActive;
  studio.addLiveShot = addLiveShot;
  studio.buildCollageFromItems = buildCollageFromItems;
})(window);
