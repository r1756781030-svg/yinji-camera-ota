(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;
  const { $, showToast } = YinjiApp;
  const state = YinjiApp.state;
  const { formatDateParts, pad2 } = YinjiApp.time;
  const { roundRect } = YinjiApp.watermark;

  // ---------- 批量加字 & 批量加水印专业配置状态 ----------
  const batch = (YinjiApp.batch = {
    // 1. 批量加水印配置
    wmEnabled: true,
    timeMode: 'natural', // natural(自然随机流动) | fixed_step(固定间隔) | range_spread(起止区间分布) | same_time(统一时间) | file_mtime(原图时间)
    stepValue: 1,
    stepUnit: 'min', // sec | min | hour
    naturalMin: 18,
    naturalMax: 75,
    naturalUnit: 'sec', // sec | min
    rangeDurationMin: 30, // 起止模式总跨度(分钟)
    naturalSeed: 1, // 点击「重新随机」递增
    photoOffsetsMs: [], // 缓存每次生成的每张相对偏移量(毫秒)
    // 2. 批量加文字配置
    textEnabled: false,
    textMode: 'same', // same(全部统一，支持变量) | per_photo(逐张独立文字)
    textGlobal: '现场实拍 #{n}/{total}',
    textStyle: 'pill', // shadow | stroke | pill | red_tag | blue_tag | bottom_bar
    textFont: 'sans', // sans | din | serif | mono
    textColor: '#ffffff',
    textSize: 1.0, // 0.5 ~ 2.2
    textAlpha: 0.96, // 0.2 ~ 1.0
    textAlign: 'left', // left | center | right
    textPosX: 0.04,
    textPosY: 0.06,
    lastTextBox: null
  });

  const FONT_MAP = {
    sans: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", "Microsoft YaHei", sans-serif',
    din: '"YinjiDIN", "DIN Alternate", "Helvetica Neue", Arial, sans-serif',
    serif: '"Songti SC", "STSong", "SimSun", Georgia, serif',
    mono: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace'
  };

  // 可复现伪随机（保证预览与最终导出的每一张时间戳 100% 完全一致！）
  function seededRandom(seed) {
    let s = (seed >>> 0) || 1;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function unitToMs(unit) {
    if (unit === 'hour') return 3600 * 1000;
    if (unit === 'min') return 60 * 1000;
    return 1000;
  }

  /**
   * 重新计算每张照片的时间偏移表（支持 5 种专业时间驱动模式）
   */
  function rebuildTimeline(regenerateRandom = false) {
    if (regenerateRandom) {
      batch.naturalSeed = (batch.naturalSeed + 1) % 999999 || 1;
    }
    const n = state.photos.length;
    const offsets = [];
    if (n === 0) {
      batch.photoOffsetsMs = [];
      return;
    }

    const rand = seededRandom(batch.naturalSeed * 97 + n * 13);

    if (batch.timeMode === 'same_time') {
      for (let i = 0; i < n; i++) offsets.push(0);
    } else if (batch.timeMode === 'fixed_step') {
      const stepMs = Math.max(0, Number(batch.stepValue || 0)) * unitToMs(batch.stepUnit);
      for (let i = 0; i < n; i++) offsets.push(Math.round(i * stepMs));
    } else if (batch.timeMode === 'natural') {
      // 自然随机流动：第 1 张在基准时间附近带 0~7 秒微偏移，后续每张按 [min, max] 区间自然随机递增
      const uMs = unitToMs(batch.naturalUnit);
      const lo = Math.max(1, Math.min(Number(batch.naturalMin || 10), Number(batch.naturalMax || 60)));
      const hi = Math.max(lo, Number(batch.naturalMax || 60));
      let acc = Math.round(rand() * 5000);
      offsets.push(acc);
      for (let i = 1; i < n; i++) {
        const span = lo + rand() * (hi - lo);
        // 加入轻微秒级尾数抖动，避免整分整秒
        const jitterMs = batch.naturalUnit === 'min' ? Math.round((rand() - 0.5) * 18000) : Math.round(rand() * 900);
        acc += Math.max(1000, Math.round(span * uMs + jitterMs));
        offsets.push(acc);
      }
    } else if (batch.timeMode === 'range_spread') {
      const totalMs = Math.max(1, Number(batch.rangeDurationMin || 30)) * 60 * 1000;
      if (n === 1) {
        offsets.push(0);
      } else {
        const avg = totalMs / (n - 1);
        offsets.push(0);
        for (let i = 1; i < n - 1; i++) {
          const jitter = (rand() - 0.5) * avg * 0.42;
          const prev = offsets[i - 1] + 1000;
          offsets.push(Math.max(prev, Math.round(i * avg + jitter)));
        }
        offsets.push(Math.max(offsets[n - 2] + 1000, totalMs));
      }
    } else if (batch.timeMode === 'file_mtime') {
      for (let i = 0; i < n; i++) {
        const p = state.photos[i];
        if (p && p.lastModified) {
          offsets.push(p.lastModified - state.baseEpochMs);
        } else {
          offsets.push(i * 60000);
        }
      }
    }

    batch.photoOffsetsMs = offsets;
  }

  /**
   * 获取第 idx 张照片的最终精确时间（优先采用单张手工微调时间，否则使用时间轴计算结果）
   */
  function getPhotoDate(idx) {
    const p = state.photos[idx];
    if (p && typeof p.customEpochMs === 'number' && !isNaN(p.customEpochMs)) {
      return new Date(p.customEpochMs);
    }
    if (batch.photoOffsetsMs.length !== state.photos.length) {
      rebuildTimeline(false);
    }
    const off = batch.photoOffsetsMs[idx] || 0;
    return new Date(state.baseEpochMs + off);
  }

  /**
   * 解析第 idx 张照片应显示的文字（支持 {n}、{total}、{date}、{time}、{loc} 动态变量）
   */
  function getPhotoText(idx, dateObj) {
    const p = state.photos[idx];
    let raw = '';
    if (batch.textMode === 'per_photo') {
      raw = (p && typeof p.customText === 'string' && p.customText.trim() !== '')
        ? p.customText
        : '';
    } else {
      raw = batch.textGlobal || '';
    }
    if (!raw.trim()) return '';
    const d = formatDateParts(dateObj || getPhotoDate(idx));
    return raw
      .replace(/\{n\}/gi, String(idx + 1))
      .replace(/\{total\}/gi, String(Math.max(1, state.photos.length)))
      .replace(/\{date\}/gi, d.dateStr)
      .replace(/\{time\}/gi, `${d.h}:${d.m}:${d.s}`)
      .replace(/\{loc\}/gi, state.location || '');
  }

  /**
   * 多行自动折行工具
   */
  function wrapLines(c, text, maxW) {
    const paragraphs = String(text || '').split(/\r?\n/);
    const lines = [];
    paragraphs.forEach((para) => {
      if (!para) {
        lines.push('');
        return;
      }
      let cur = '';
      for (const ch of para) {
        const next = cur + ch;
        if (cur && c.measureText(next).width > maxW) {
          lines.push(cur);
          cur = ch;
        } else {
          cur = next;
        }
      }
      if (cur) lines.push(cur);
    });
    return lines.length ? lines : [''];
  }

  /**
   * 在画布上绘制批量文字叠加层（返回命中框 {x,y,w,h} 供手指直接拖拽定位）
   */
  function drawBatchTextOnContext(c, W, H, photoIdx, dateObj) {
    if (!batch.textEnabled) {
      batch.lastTextBox = null;
      return null;
    }
    const text = getPhotoText(photoIdx, dateObj);
    if (!text) {
      batch.lastTextBox = null;
      return null;
    }

    const shortSide = Math.min(W, H);
    const u = shortSide / 720;
    const fontSize = Math.round(30 * u * Math.max(0.5, Math.min(2.2, batch.textSize || 1.0)));
    const lineHeight = Math.round(fontSize * 1.32);
    const fontFamily = FONT_MAP[batch.textFont] || FONT_MAP.sans;
    const fontWeight = batch.textFont === 'serif' ? '700' : '800';

    c.save();
    c.globalAlpha = Math.max(0.2, Math.min(1.0, batch.textAlpha || 0.96));
    c.font = `${fontWeight} ${fontSize}px ${fontFamily}`;

    const padMarginX = Math.round(W * 0.04);
    const padMarginY = Math.round(H * 0.036);
    const innerPadX = Math.round(fontSize * 0.62);
    const innerPadY = Math.round(fontSize * 0.42);
    const isBottomBar = batch.textStyle === 'bottom_bar';
    const maxTextW = isBottomBar ? (W - innerPadX * 2) : Math.max(120 * u, W - padMarginX * 2 - innerPadX * 2);

    const lines = wrapLines(c, text, maxTextW);
    let widest = 0;
    lines.forEach((ln) => { widest = Math.max(widest, c.measureText(ln).width); });

    const boxW = isBottomBar ? W : Math.min(W - padMarginX * 2, widest + innerPadX * 2);
    const boxH = lines.length * lineHeight + innerPadY * 2;

    let bx = 0;
    let by = 0;
    if (isBottomBar) {
      bx = 0;
      by = H - boxH;
    } else {
      const px = batch.textPosX;
      const py = batch.textPosY;
      if (px < 0.34) bx = Math.max(padMarginX, px * W);
      else if (px > 0.66) bx = Math.min(W - padMarginX - boxW, px * W - boxW);
      else bx = Math.max(padMarginX, Math.min(W - padMarginX - boxW, px * W - boxW / 2));

      if (py < 0.34) by = Math.max(padMarginY, py * H);
      else if (py > 0.66) by = Math.min(H - padMarginY - boxH, py * H - boxH);
      else by = Math.max(padMarginY, Math.min(H - padMarginY - boxH, py * H - boxH / 2));
    }

    // 绘制底框
    if (batch.textStyle === 'bottom_bar') {
      c.fillStyle = 'rgba(10, 15, 28, 0.80)';
      c.fillRect(bx, by, boxW, boxH);
      c.fillStyle = 'rgba(246, 193, 66, 0.9)';
      c.fillRect(bx, by, boxW, Math.max(2, Math.round(3 * u)));
    } else if (batch.textStyle === 'pill') {
      roundRect(c, bx, by, boxW, boxH, 10 * u);
      c.fillStyle = 'rgba(15, 23, 42, 0.72)';
      c.fill();
      c.strokeStyle = 'rgba(255, 255, 255, 0.20)';
      c.lineWidth = Math.max(1, 1.2 * u);
      c.stroke();
    } else if (batch.textStyle === 'red_tag') {
      roundRect(c, bx, by, boxW, boxH, 9 * u);
      c.fillStyle = 'rgba(220, 38, 38, 0.92)';
      c.fill();
    } else if (batch.textStyle === 'blue_tag') {
      roundRect(c, bx, by, boxW, boxH, 9 * u);
      c.fillStyle = 'rgba(37, 99, 235, 0.92)';
      c.fill();
    }

    // 绘制逐行文字
    c.textBaseline = 'middle';
    const align = isBottomBar ? (batch.textAlign || 'center') : (batch.textAlign || 'left');
    c.textAlign = align;

    let textAnchorX = bx + innerPadX;
    if (align === 'center') textAnchorX = bx + boxW / 2;
    else if (align === 'right') textAnchorX = bx + boxW - innerPadX;

    if (batch.textStyle === 'shadow' || batch.textStyle === 'stroke') {
      c.shadowColor = 'rgba(0, 0, 0, 0.82)';
      c.shadowBlur = 7 * u;
      c.shadowOffsetX = 0;
      c.shadowOffsetY = 1.6 * u;
    }

    lines.forEach((ln, i) => {
      const ly = by + innerPadY + i * lineHeight + lineHeight / 2;
      if (batch.textStyle === 'stroke') {
        c.lineJoin = 'round';
        c.lineWidth = Math.max(3, fontSize * 0.16);
        c.strokeStyle = '#0f172a';
        c.strokeText(ln, textAnchorX, ly);
      }
      c.fillStyle = batch.textColor || '#ffffff';
      c.fillText(ln, textAnchorX, ly);
    });

    c.restore();
    const box = { x: bx, y: by, w: boxW, h: boxH };
    batch.lastTextBox = box;
    return box;
  }

  function isHitBatchText(cx, cy) {
    const box = batch.lastTextBox;
    if (!box || !batch.textEnabled || state.mode !== 'photo') return false;
    const pad = 16;
    return cx >= box.x - pad && cx <= box.x + box.w + pad && cy >= box.y - pad && cy <= box.y + box.h + pad;
  }

  // ---------- 渲染每张照片的批量时间预览与逐张微调列表 ----------
  function renderTimelineList() {
    const listEl = $('batchTimelineList');
    const summaryEl = $('batchSummaryText');
    if (!listEl) return;

    const n = state.photos.length;
    if (summaryEl) {
      if (!n) {
        summaryEl.textContent = '尚未导入照片 · 请先点击「选照片」导入多张图片';
      } else {
        const first = formatDateParts(getPhotoDate(0));
        const last = formatDateParts(getPhotoDate(n - 1));
        summaryEl.textContent = `共 ${n} 张 · 时间范围 ${first.h}:${first.m}:${first.s} → ${last.h}:${last.m}:${last.s}`;
      }
    }

    if (!n) {
      listEl.innerHTML = '<div style="font-size:12px;color:var(--muted);text-align:center;padding:12px 0;">导入照片后，这里会列出每一张的精确时间戳，可单独微调。</div>';
      return;
    }

    listEl.innerHTML = '';
    state.photos.forEach((p, idx) => {
      const d = getPhotoDate(idx);
      const dp = formatDateParts(d);
      const row = document.createElement('div');
      row.className = 'batch-tl-row' + (idx === state.photoIdx ? ' active' : '');
      row.innerHTML = `
        <img src="${p.url}" class="batch-tl-thumb" alt="" />
        <div class="batch-tl-info">
          <div class="batch-tl-top">
            <span class="batch-tl-idx">#${idx + 1}</span>
            <span class="batch-tl-time">${dp.dateStr} ${dp.h}:${dp.m}:${dp.s}</span>
            ${typeof p.customEpochMs === 'number' ? '<span class="badge-pro">已微调</span>' : ''}
          </div>
          <div class="batch-tl-sub">${batch.textEnabled ? ('✍️ ' + (getPhotoText(idx, d).slice(0, 18) || '无文字')) : (p.name || '相册图片')}</div>
        </div>
        <div class="batch-tl-ops">
          <button class="mini-btn" data-tshift="${idx}" data-delta="-30">-30s</button>
          <button class="mini-btn" data-tshift="${idx}" data-delta="30">+30s</button>
          <button class="mini-btn" data-tshift="${idx}" data-delta="60">+1分</button>
        </div>`;

      row.onclick = (e) => {
        if (e.target && e.target.closest && e.target.closest('[data-tshift]')) return;
        state.photoIdx = idx;
        if (YinjiApp.media && YinjiApp.media.renderPhotoStrip) YinjiApp.media.renderPhotoStrip();
        renderTimelineList();
        syncPerPhotoTextInput();
      };
      listEl.appendChild(row);
    });

    listEl.querySelectorAll('[data-tshift]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const idx = parseInt(b.dataset.tshift, 10);
        const deltaSec = parseInt(b.dataset.delta, 10);
        const cur = getPhotoDate(idx).getTime();
        state.photos[idx].customEpochMs = cur + deltaSec * 1000;
        renderTimelineList();
        if (YinjiApp.media && YinjiApp.media.renderPhotoStrip) YinjiApp.media.renderPhotoStrip();
      };
    });
  }

  function syncPerPhotoTextInput() {
    const inp = $('inpPerPhotoText');
    const lbl = $('lblCurPhotoTextIdx');
    if (!inp) return;
    const n = state.photos.length;
    if (!n) {
      if (lbl) lbl.textContent = '当前照片独立文字（尚未导入）';
      inp.value = '';
      return;
    }
    const cur = state.photos[state.photoIdx];
    if (lbl) lbl.textContent = `第 ${state.photoIdx + 1}/${n} 张专属文字`;
    inp.value = (cur && cur.customText) || '';
  }

  const BATCH_PERSIST_KEYS = [
    'wmEnabled', 'timeMode', 'stepValue', 'stepUnit',
    'naturalMin', 'naturalMax', 'naturalUnit', 'rangeDurationMin',
    'textEnabled', 'textMode', 'textGlobal', 'textStyle', 'textFont',
    'textColor', 'textSize', 'textAlpha', 'textAlign', 'textPosX', 'textPosY'
  ];

  // 启动即恢复上次保存的批量加字与批量水印常用配置
  (function restoreBatchDefaults() {
    const saved = YinjiApp.storage && YinjiApp.storage.loadBatchState ? YinjiApp.storage.loadBatchState() : null;
    if (!saved || typeof saved !== 'object') return;
    BATCH_PERSIST_KEYS.forEach((k) => {
      if (Object.prototype.hasOwnProperty.call(saved, k) && saved[k] !== undefined && saved[k] !== null) {
        batch[k] = saved[k];
      }
    });
  })();

  function persistBatch() {
    if (!YinjiApp.storage || !YinjiApp.storage.saveBatchState) return;
    const out = {};
    BATCH_PERSIST_KEYS.forEach((k) => { out[k] = batch[k]; });
    YinjiApp.storage.saveBatchState(out);
  }

  function syncBatchUI() {
    const btnText = $('btnOpenBatchText');
    const btnWm = $('btnOpenBatchWm');
    const btnExport = $('btnExportPhotos');
    if (btnText) btnText.classList.toggle('active-tool', batch.textEnabled);
    if (btnWm) btnWm.classList.toggle('active-tool', batch.wmEnabled);
    if (btnExport) {
      const n = state.photos.length;
      btnExport.textContent = n > 0 ? `💾 批量保存(${n}张)` : '💾 批量导出';
    }

    // 切换时间模式专属参数行显示
    const rowFixed = $('rowBatchFixedStep');
    const rowNatural = $('rowBatchNatural');
    const rowRange = $('rowBatchRange');
    if (rowFixed) rowFixed.style.display = batch.timeMode === 'fixed_step' ? 'grid' : 'none';
    if (rowNatural) rowNatural.style.display = batch.timeMode === 'natural' ? 'flex' : 'none';
    if (rowRange) rowRange.style.display = batch.timeMode === 'range_spread' ? 'flex' : 'none';

    const rowSame = $('paneTextSame');
    const rowPer = $('paneTextPerPhoto');
    if (rowSame) rowSame.style.display = batch.textMode === 'same' ? 'flex' : 'none';
    if (rowPer) rowPer.style.display = batch.textMode === 'per_photo' ? 'flex' : 'none';

    renderTimelineList();
    syncPerPhotoTextInput();
    persistBatch();
  }

  function openBatchDrawer(tabId) {
    const drawer = $('batchDrawer');
    if (!drawer) return;
    drawer.classList.add('show');
    if (tabId === 'paneBatchText' && !batch.textEnabled) {
      batch.textEnabled = true;
      if ($('chkBatchTextEnable')) $('chkBatchTextEnable').checked = true;
    }
    if (tabId) {
      drawer.querySelectorAll('[data-batch-pane]').forEach((b) => b.classList.toggle('active', b.dataset.batchPane === tabId));
      drawer.querySelectorAll('.batch-pane').forEach((p) => p.classList.toggle('active', p.id === tabId));
    }
    rebuildTimeline(false);
    syncBatchUI();
  }

  /**
   * 绑定批量加字与批量加水印全部控件事件
   */
  function init() {
    const drawer = $('batchDrawer');
    if (!drawer) return;

    if ($('btnOpenBatchText')) $('btnOpenBatchText').onclick = () => openBatchDrawer('paneBatchText');
    if ($('btnOpenBatchWm')) $('btnOpenBatchWm').onclick = () => openBatchDrawer('paneBatchWm');
    if ($('btnCloseBatchDrawer')) $('btnCloseBatchDrawer').onclick = () => drawer.classList.remove('show');
    drawer.addEventListener('click', (e) => {
      if (e.target === drawer) drawer.classList.remove('show');
    });

    drawer.querySelectorAll('[data-batch-pane]').forEach((b) => {
      b.onclick = () => openBatchDrawer(b.dataset.batchPane);
    });

    // --- 批量水印时间控制 ---
    if ($('chkBatchWmEnable')) {
      $('chkBatchWmEnable').checked = batch.wmEnabled;
      $('chkBatchWmEnable').onchange = (e) => {
        batch.wmEnabled = e.target.checked;
        syncBatchUI();
      };
    }

    if ($('selBatchTimeMode')) {
      $('selBatchTimeMode').value = batch.timeMode;
      $('selBatchTimeMode').onchange = (e) => {
        batch.timeMode = e.target.value;
        // 切模式时清空单张手工偏移，让新策略立刻全量生效
        state.photos.forEach((p) => { delete p.customEpochMs; });
        rebuildTimeline(false);
        syncBatchUI();
        if (YinjiApp.media && YinjiApp.media.renderPhotoStrip) YinjiApp.media.renderPhotoStrip();
      };
    }

    if ($('inpFixedStepVal')) {
      $('inpFixedStepVal').value = batch.stepValue;
      $('inpFixedStepVal').oninput = (e) => {
        batch.stepValue = Math.max(0, parseFloat(e.target.value || '0'));
        rebuildTimeline(false);
        syncBatchUI();
        if (YinjiApp.media && YinjiApp.media.renderPhotoStrip) YinjiApp.media.renderPhotoStrip();
      };
    }
    if ($('selFixedStepUnit')) {
      $('selFixedStepUnit').value = batch.stepUnit;
      $('selFixedStepUnit').onchange = (e) => {
        batch.stepUnit = e.target.value;
        rebuildTimeline(false);
        syncBatchUI();
        if (YinjiApp.media && YinjiApp.media.renderPhotoStrip) YinjiApp.media.renderPhotoStrip();
      };
    }

    if ($('inpNatMin')) {
      $('inpNatMin').value = batch.naturalMin;
      $('inpNatMin').oninput = (e) => {
        batch.naturalMin = Math.max(1, parseInt(e.target.value || '10', 10));
        rebuildTimeline(false);
        syncBatchUI();
        if (YinjiApp.media && YinjiApp.media.renderPhotoStrip) YinjiApp.media.renderPhotoStrip();
      };
    }
    if ($('inpNatMax')) {
      $('inpNatMax').value = batch.naturalMax;
      $('inpNatMax').oninput = (e) => {
        batch.naturalMax = Math.max(1, parseInt(e.target.value || '60', 10));
        rebuildTimeline(false);
        syncBatchUI();
        if (YinjiApp.media && YinjiApp.media.renderPhotoStrip) YinjiApp.media.renderPhotoStrip();
      };
    }
    if ($('selNatUnit')) {
      $('selNatUnit').value = batch.naturalUnit;
      $('selNatUnit').onchange = (e) => {
        batch.naturalUnit = e.target.value;
        rebuildTimeline(false);
        syncBatchUI();
        if (YinjiApp.media && YinjiApp.media.renderPhotoStrip) YinjiApp.media.renderPhotoStrip();
      };
    }
    if ($('btnRerollNatural')) {
      $('btnRerollNatural').onclick = () => {
        state.photos.forEach((p) => { delete p.customEpochMs; });
        rebuildTimeline(true);
        syncBatchUI();
        if (YinjiApp.media && YinjiApp.media.renderPhotoStrip) YinjiApp.media.renderPhotoStrip();
        showToast('🎲 已重新生成自然流动时间序列');
      };
    }
    if ($('inpRangeDurMin')) {
      $('inpRangeDurMin').value = batch.rangeDurationMin;
      $('inpRangeDurMin').oninput = (e) => {
        batch.rangeDurationMin = Math.max(1, parseInt(e.target.value || '30', 10));
        rebuildTimeline(false);
        syncBatchUI();
        if (YinjiApp.media && YinjiApp.media.renderPhotoStrip) YinjiApp.media.renderPhotoStrip();
      };
    }
    if ($('btnBatchPickTpl')) {
      $('btnBatchPickTpl').onclick = () => {
        drawer.classList.remove('show');
        if (YinjiApp.openWmDrawer) YinjiApp.openWmDrawer('paneTpl');
      };
    }
    if ($('btnBatchPickBaseTime')) {
      $('btnBatchPickBaseTime').onclick = () => {
        drawer.classList.remove('show');
        if ($('btnOpenTimeModal')) $('btnOpenTimeModal').click();
      };
    }

    // --- 批量加文字控制 ---
    if ($('chkBatchTextEnable')) {
      $('chkBatchTextEnable').checked = batch.textEnabled;
      $('chkBatchTextEnable').onchange = (e) => {
        batch.textEnabled = e.target.checked;
        syncBatchUI();
      };
    }

    drawer.querySelectorAll('[data-text-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.textMode === batch.textMode);
      b.onclick = () => {
        batch.textMode = b.dataset.textMode;
        drawer.querySelectorAll('[data-text-mode]').forEach((x) => x.classList.toggle('active', x === b));
        syncBatchUI();
      };
    });

    if ($('inpBatchTextGlobal')) {
      $('inpBatchTextGlobal').value = batch.textGlobal;
      $('inpBatchTextGlobal').oninput = (e) => {
        batch.textGlobal = e.target.value;
        if (!batch.textEnabled && batch.textGlobal.trim()) {
          batch.textEnabled = true;
          if ($('chkBatchTextEnable')) $('chkBatchTextEnable').checked = true;
        }
        syncBatchUI();
      };
    }

    // 快捷变量插入按钮 ({n}, {total}, {date}, {time}, {loc})
    drawer.querySelectorAll('[data-insert-var]').forEach((b) => {
      b.onclick = () => {
        const inp = $('inpBatchTextGlobal');
        if (!inp) return;
        inp.value = (inp.value || '') + b.dataset.insertVar;
        batch.textGlobal = inp.value;
        batch.textEnabled = true;
        if ($('chkBatchTextEnable')) $('chkBatchTextEnable').checked = true;
        syncBatchUI();
      };
    });

    if ($('inpPerPhotoText')) {
      $('inpPerPhotoText').oninput = (e) => {
        if (!state.photos.length) return;
        state.photos[state.photoIdx].customText = e.target.value;
        batch.textEnabled = true;
        if ($('chkBatchTextEnable')) $('chkBatchTextEnable').checked = true;
        renderTimelineList();
      };
    }

    if ($('btnApplyMultiLines')) {
      $('btnApplyMultiLines').onclick = () => {
        const raw = ($('inpBatchMultiLines') && $('inpBatchMultiLines').value) || '';
        const lines = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        if (!lines.length) {
          showToast('请先在上方每行输入一条文字');
          return;
        }
        if (!state.photos.length) {
          showToast('请先导入照片再分配文字');
          return;
        }
        state.photos.forEach((p, idx) => {
          p.customText = lines[idx % lines.length];
        });
        batch.textMode = 'per_photo';
        batch.textEnabled = true;
        if ($('chkBatchTextEnable')) $('chkBatchTextEnable').checked = true;
        syncBatchUI();
        showToast(`✅ 已将 ${lines.length} 行文字按顺序分配到 ${state.photos.length} 张照片`);
      };
    }

    drawer.querySelectorAll('[data-tstyle]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tstyle === batch.textStyle);
      b.onclick = () => {
        batch.textStyle = b.dataset.tstyle;
        drawer.querySelectorAll('[data-tstyle]').forEach((x) => x.classList.toggle('active', x === b));
        persistBatch();
      };
    });

    if ($('selBatchTextFont')) {
      $('selBatchTextFont').value = batch.textFont;
      $('selBatchTextFont').onchange = (e) => { batch.textFont = e.target.value; persistBatch(); };
    }
    if ($('selBatchTextAlign')) {
      $('selBatchTextAlign').value = batch.textAlign;
      $('selBatchTextAlign').onchange = (e) => { batch.textAlign = e.target.value; persistBatch(); };
    }

    drawer.querySelectorAll('[data-tcolor]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tcolor === batch.textColor);
      b.onclick = () => {
        batch.textColor = b.dataset.tcolor;
        if ($('inpBatchTextColor')) $('inpBatchTextColor').value = batch.textColor;
        drawer.querySelectorAll('[data-tcolor]').forEach((x) => x.classList.toggle('active', x === b));
        persistBatch();
      };
    });
    if ($('inpBatchTextColor')) {
      $('inpBatchTextColor').value = batch.textColor;
      $('inpBatchTextColor').oninput = (e) => { batch.textColor = e.target.value; persistBatch(); };
    }

    if ($('rngBatchTextSize')) {
      const szPct = Math.round((batch.textSize || 1) * 100);
      $('rngBatchTextSize').value = szPct;
      if ($('lblBatchTextSize')) $('lblBatchTextSize').textContent = `${szPct}%`;
      $('rngBatchTextSize').oninput = (e) => {
        batch.textSize = parseInt(e.target.value, 10) / 100;
        if ($('lblBatchTextSize')) $('lblBatchTextSize').textContent = `${e.target.value}%`;
        persistBatch();
      };
    }
    if ($('rngBatchTextAlpha')) {
      const alPct = Math.round((batch.textAlpha || 0.96) * 100);
      $('rngBatchTextAlpha').value = alPct;
      if ($('lblBatchTextAlpha')) $('lblBatchTextAlpha').textContent = `${alPct}%`;
      $('rngBatchTextAlpha').oninput = (e) => {
        batch.textAlpha = parseInt(e.target.value, 10) / 100;
        if ($('lblBatchTextAlpha')) $('lblBatchTextAlpha').textContent = `${e.target.value}%`;
        persistBatch();
      };
    }

    const POS_MAP = YinjiApp.config.POS_MAP;
    drawer.querySelectorAll('[data-tpos]').forEach((b) => {
      b.onclick = () => {
        drawer.querySelectorAll('[data-tpos]').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        const coords = POS_MAP[b.dataset.tpos];
        if (coords) {
          batch.textPosX = coords[0];
          batch.textPosY = coords[1];
          persistBatch();
        }
      };
    });

    if ($('btnBatchRunExport')) {
      $('btnBatchRunExport').onclick = () => {
        drawer.classList.remove('show');
        if (YinjiApp.media && YinjiApp.media.exportAllPhotos) YinjiApp.media.exportAllPhotos();
      };
    }

    syncBatchUI();
  }

  batch.rebuildTimeline = rebuildTimeline;
  batch.getPhotoDate = getPhotoDate;
  batch.getPhotoText = getPhotoText;
  batch.drawBatchTextOnContext = drawBatchTextOnContext;
  batch.isHitBatchText = isHitBatchText;
  batch.renderTimelineList = renderTimelineList;
  batch.syncPerPhotoTextInput = syncPerPhotoTextInput;
  batch.syncBatchUI = syncBatchUI;
  batch.openBatchDrawer = openBatchDrawer;
  batch.init = init;
})(window);
