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

  function drawCoverImg(c, img, x, y, w, h) {
    const ir = img.width / img.height;
    const tr = w / h;
    let sw = img.width;
    let sh = img.height;
    let sx = 0;
    let sy = 0;
    if (ir > tr) {
      sw = img.height * tr;
      sx = (img.width - sw) / 2;
    } else {
      sh = img.width / tr;
      sy = (img.height - sh) / 2;
    }
    c.drawImage(img, sx, sy, sw, sh, x, y, w, h);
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
   * 专业多布局高清拼图生成器（支持 2/4/6/9宫格、竖向长图、左图右字汇报卡）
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

    const gap = 20;
    const headerH = 122;
    let W = 1480;
    let H = 1480;

    const c = document.createElement('canvas');
    let cx;

    const drawHeader = () => {
      cx.fillStyle = bgCol;
      cx.fillRect(0, 0, W, H);
      // 顶部装饰蓝/琥珀条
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

    const drawItemIntoSub = (item, idx, sw, sh, keepAspect = false) => {
      const sub = document.createElement('canvas');
      sub.width = sw;
      sub.height = sh;
      const sc = sub.getContext('2d');
      if (keepAspect) {
        sc.drawImage(item.img, 0, 0, sw, sh);
      } else {
        drawCoverImg(sc, item.img, 0, 0, sw, sh);
      }
      if (!alreadyWatermarked) {
        const dt = batch ? batch.getPhotoDate(idx) : new Date(item.dateMs || state.baseEpochMs);
        if (!batch || batch.wmEnabled) drawWatermarkOnContext(sc, sw, sh, dt);
        if (batch && batch.textEnabled) batch.drawBatchTextOnContext(sc, sw, sh, idx, dt);
      }
      return sub;
    };

    if (layout === 'long_v') {
      // 竖向无缝高清长图（按原图比例零裁切！）
      W = 1080;
      const innerW = W - gap * 2;
      const heights = items.map((it) => Math.max(320, Math.min(1620, Math.round(innerW * (it.img.height / it.img.width)))));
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
      // 左图右字专业工程汇报卡
      W = 1280;
      const rowH = 420;
      const imgW = 620;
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

        // 编号胶囊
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
        const noteLines = wrapSimple(cx, `📝 ${noteTxt}`, maxInfoW).slice(0, 4);
        noteLines.forEach((ln, li) => cx.fillText(ln, rx, y + 220 + li * 36));
      });
    } else {
      // 2 / 4 / 6 / 9 宫格布局
      const cols = layout === 'grid9' ? 3 : 2;
      const rows = Math.ceil(items.length / cols);
      const cellW = cols === 3 ? 520 : 720;
      const cellH = layout === 'grid2' ? 920 : cellW;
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
        const sub = drawItemIntoSub(it, idx, cellW, cellH, false);
        cx.save();
        roundRect(cx, x, y, cellW, cellH, 12);
        cx.clip();
        cx.drawImage(sub, x, y);
        cx.restore();
      });
    }

    c.toBlob(
      (blob) => {
        if (!blob) return;
        const fname = `汇报拼图_${dpHeader.dateStr.replace(/-/g, '')}_${dpHeader.h}${dpHeader.m}.jpg`;
        if (YinjiApp.media && YinjiApp.media.openResultModal) {
          YinjiApp.media.openResultModal('image', blob, fname, `高清汇报拼图已生成（共 ${items.length} 张）`);
        }
      },
      'image/jpeg',
      0.95
    );
  }

  function init() {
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
        renderLiveTray();
      };
    }
    if ($('selPhotoCollageLayout')) {
      $('selPhotoCollageLayout').value = studio.layout;
      $('selPhotoCollageLayout').onchange = (e) => {
        studio.layout = e.target.value;
        if ($('selLiveCollageLayout')) $('selLiveCollageLayout').value = studio.layout;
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
