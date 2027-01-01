(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;
  const { $, showToast } = YinjiApp;
  const state = YinjiApp.state;

  const MAX_HISTORY = 10;

  const NUM_FONTS = [
    { id: 'din', name: 'DIN纤细', family: '"YinjiDIN", "DIN Alternate", "Helvetica Neue", Arial, sans-serif' },
    { id: 'sans', name: '现代黑体', family: '-apple-system, BlinkMacSystemFont, "Helvetica Neue", "Roboto", "PingFang SC", sans-serif' },
    { id: 'bold', name: '粗黑海报', family: '"Arial Black", "Impact", "PingFang SC", sans-serif' },
    { id: 'mono', name: '等宽编号', family: 'ui-monospace, "Roboto Mono", "SFMono-Regular", Menlo, Consolas, monospace' },
    { id: 'serif', name: '公文衬线', family: 'Georgia, "Times New Roman", "Songti SC", serif' },
    { id: 'round', name: '圆润柔和', family: '"Trebuchet MS", "Verdana", "PingFang SC", sans-serif' },
    { id: 'lcd', name: '7段液晶', family: 'monospace' }
  ];

  const studio = (YinjiApp.eraserStudio = {
    open: false,
    tool: 'brush', // brush(画笔涂抹) | rect(框选整块消除) | clone(仿制印章) | numedit(框选智能改数字)
    mode: 'smart', // smart(智能纹理修补) | smooth(柔和渐变平滑)
    brushSize: 34, // 屏幕像素直径对应的画布基准半径
    comparing: false,
    processing: false,
    // 画布与历史栈
    origImg: null,
    workCanvas: null, // 全分辨率工作画布
    maskCanvas: null, // 与 workCanvas 同分辨率的涂抹蒙版
    history: [], // ImageData 快照用于撤销
    // 视图缩放与平移
    viewScale: 1,
    viewPanX: 0,
    viewPanY: 0,
    // 框选状态
    rectStart: null,
    rectCur: null,
    // 仿制印章状态
    cloneSource: null, // { x, y }
    cloneOffset: null, // { dx, dy }
    // 智能原位改数字状态（非破坏性实时精调）
    numEdit: {
      active: false,
      backupSnap: null,
      text: '18:30',
      x: 0,
      y: 0,
      fontId: 'din',
      fontSize: 56,
      weight: 500,
      stretchX: 100, // 宽窄比 60~140 (%)
      letterSpacing: 0, // 字间距 px
      rotateDeg: 0, // 倾斜/旋转 -15~+15 度
      color: '#ffffff',
      alpha: 0.96,
      blur: 0.3, // 匹配原图轻柔化 0~2.0 px
      shadow: 0.45, // 阴影深度 0~1.0
      grain: 18 // 照片颗粒噪点融合 0~100
    }
  });

  let dispCanvas = null;
  let dispCtx = null;

  function ensureWorkCanvases(w, h) {
    if (!studio.workCanvas) studio.workCanvas = document.createElement('canvas');
    if (!studio.maskCanvas) studio.maskCanvas = document.createElement('canvas');
    studio.workCanvas.width = w;
    studio.workCanvas.height = h;
    studio.maskCanvas.width = w;
    studio.maskCanvas.height = h;
    studio.maskCanvas.getContext('2d').clearRect(0, 0, w, h);
  }

  function pushHistory() {
    if (!studio.workCanvas) return;
    const ctx = studio.workCanvas.getContext('2d');
    const snap = ctx.getImageData(0, 0, studio.workCanvas.width, studio.workCanvas.height);
    studio.history.push(snap);
    if (studio.history.length > MAX_HISTORY) studio.history.shift();
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    const btnUndo = $('btnEraserUndo');
    const btnReset = $('btnEraserReset');
    if (btnUndo) btnUndo.disabled = studio.history.length <= 1;
    if (btnReset) btnReset.disabled = studio.history.length <= 1;
  }

  function fitViewToStage() {
    if (!dispCanvas || !studio.workCanvas) return;
    const parent = dispCanvas.parentElement;
    if (!parent) return;
    const pw = parent.clientWidth || 360;
    const ph = parent.clientHeight || 480;
    const dpr = Math.min(2, global.devicePixelRatio || 1);
    dispCanvas.width = Math.round(pw * dpr);
    dispCanvas.height = Math.round(ph * dpr);
    studio.viewScale = 1;
    studio.viewPanX = 0;
    studio.viewPanY = 0;
    renderDisplay();
  }

  function getImageTransform() {
    const dw = dispCanvas.width;
    const dh = dispCanvas.height;
    const iw = studio.workCanvas.width;
    const ih = studio.workCanvas.height;
    const baseScale = Math.min((dw * 0.96) / iw, (dh * 0.96) / ih);
    const scale = baseScale * studio.viewScale;
    const drawW = iw * scale;
    const drawH = ih * scale;
    const ox = (dw - drawW) / 2 + studio.viewPanX;
    const oy = (dh - drawH) / 2 + studio.viewPanY;
    return { scale, baseScale, ox, oy, drawW, drawH };
  }

  function clientToImagePt(clientX, clientY) {
    const rect = dispCanvas.getBoundingClientRect();
    const dprX = dispCanvas.width / Math.max(1, rect.width);
    const dprY = dispCanvas.height / Math.max(1, rect.height);
    const cx = (clientX - rect.left) * dprX;
    const cy = (clientY - rect.top) * dprY;
    const tr = getImageTransform();
    return {
      x: (cx - tr.ox) / tr.scale,
      y: (cy - tr.oy) / tr.scale,
      scale: tr.scale
    };
  }

  function renderDisplay() {
    if (!dispCanvas || !dispCtx || !studio.workCanvas) return;
    const dw = dispCanvas.width;
    const dh = dispCanvas.height;
    dispCtx.save();
    dispCtx.fillStyle = '#090d16';
    dispCtx.fillRect(0, 0, dw, dh);

    const tr = getImageTransform();
    // 绘制当前图（或长按对比原图）
    if (studio.comparing && studio.origImg) {
      dispCtx.drawImage(studio.origImg, tr.ox, tr.oy, tr.drawW, tr.drawH);
    } else {
      dispCtx.drawImage(studio.workCanvas, tr.ox, tr.oy, tr.drawW, tr.drawH);
      // 叠加红色半透明涂抹选区
      dispCtx.save();
      dispCtx.globalAlpha = 0.52;
      dispCtx.drawImage(studio.maskCanvas, tr.ox, tr.oy, tr.drawW, tr.drawH);
      dispCtx.restore();
    }

    // 框选预览虚线框（支持「框选整块消除」与「框选智能改数字」）
    if ((studio.tool === 'rect' || studio.tool === 'numedit') && studio.rectStart && studio.rectCur) {
      const rx = Math.min(studio.rectStart.x, studio.rectCur.x) * tr.scale + tr.ox;
      const ry = Math.min(studio.rectStart.y, studio.rectCur.y) * tr.scale + tr.oy;
      const rw = Math.abs(studio.rectCur.x - studio.rectStart.x) * tr.scale;
      const rh = Math.abs(studio.rectCur.y - studio.rectStart.y) * tr.scale;
      dispCtx.fillStyle = studio.tool === 'numedit' ? 'rgba(59, 130, 246, 0.28)' : 'rgba(239, 68, 68, 0.32)';
      dispCtx.fillRect(rx, ry, rw, rh);
      dispCtx.strokeStyle = studio.tool === 'numedit' ? '#38bdf8' : '#facc15';
      dispCtx.lineWidth = 3;
      dispCtx.setLineDash([10, 6]);
      dispCtx.strokeRect(rx, ry, rw, rh);
      dispCtx.setLineDash([]);
    }

    // 实时预览「智能原位改数字」浮层（非破坏性，支持单指拖动 1px 精准对齐）
    if (studio.numEdit.active && !studio.comparing) {
      dispCtx.save();
      dispCtx.translate(tr.ox, tr.oy);
      dispCtx.scale(tr.scale, tr.scale);
      drawNumberOverlay(dispCtx, studio.numEdit, true);
      dispCtx.restore();
    }

    // 仿制印章取样十字准星
    if (studio.tool === 'clone' && studio.cloneSource && !studio.comparing) {
      const sx = studio.cloneSource.x * tr.scale + tr.ox;
      const sy = studio.cloneSource.y * tr.scale + tr.oy;
      dispCtx.strokeStyle = '#22c55e';
      dispCtx.lineWidth = 3;
      dispCtx.beginPath();
      dispCtx.arc(sx, sy, 16, 0, Math.PI * 2);
      dispCtx.moveTo(sx - 24, sy); dispCtx.lineTo(sx + 24, sy);
      dispCtx.moveTo(sx, sy - 24); dispCtx.lineTo(sx, sy + 24);
      dispCtx.stroke();
    }

    dispCtx.restore();
  }

  /**
   * 核心离线智能纹理去水印算法（ROI 全分辨率局部处理，速度极快且零画质损失）：
   * 1) 距离洋葱皮由外向内快速初始化（消除大块黑洞）；
   * 2) SOR 超松弛调和扩散（无缝还原光照与色彩渐变）；
   * 3) 周围环带高频纹理残差迁移（还原真实照片颗粒/墙纹/木纹，告别涂抹糊感）；
   * 4) 边缘 2px 软羽化无缝融合。
   */
  function runSmartInpaint(roiX, roiY, roiW, roiH, maskAlphaBuf) {
    const wCtx = studio.workCanvas.getContext('2d');
    const imgData = wCtx.getImageData(roiX, roiY, roiW, roiH);
    const data = imgData.data;
    const total = roiW * roiH;

    // 1. 构造二值蒙版 (1 = 待消除区域, 0 = 完好原像素)
    const isMasked = new Uint8Array(total);
    let maskCount = 0;
    for (let i = 0; i < total; i++) {
      if (maskAlphaBuf[i * 4 + 3] > 28) {
        isMasked[i] = 1;
        maskCount++;
      }
    }
    if (maskCount === 0) return false;

    // 稍微向外膨胀 1px 吃掉水印文字边缘抗锯齿白边/黑边
    const dilated = new Uint8Array(isMasked);
    for (let y = 1; y < roiH - 1; y++) {
      const row = y * roiW;
      for (let x = 1; x < roiW - 1; x++) {
        const idx = row + x;
        if (!isMasked[idx]) {
          if (isMasked[idx - 1] || isMasked[idx + 1] || isMasked[idx - roiW] || isMasked[idx + roiW]) {
            dilated[idx] = 1;
          }
        }
      }
    }

    const R = new Float32Array(total);
    const G = new Float32Array(total);
    const B = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      R[i] = data[i * 4];
      G[i] = data[i * 4 + 1];
      B[i] = data[i * 4 + 2];
    }

    // 2. 洋葱皮由外向内层级初始化（BFS peel）：保证大区域中心也能迅速得到正确底色
    const filled = new Uint8Array(total);
    const queue = [];
    const distMap = new Int16Array(total);
    for (let i = 0; i < total; i++) {
      if (!dilated[i]) {
        filled[i] = 1;
        distMap[i] = 0;
      } else {
        distMap[i] = -1;
      }
    }

    const dirs8 = [-1, 1, -roiW, roiW, -roiW - 1, -roiW + 1, roiW - 1, roiW + 1];
    const w8 = [1.0, 1.0, 1.0, 1.0, 0.7, 0.7, 0.7, 0.7];

    // 找到初始边界待填像素
    let frontier = [];
    for (let y = 1; y < roiH - 1; y++) {
      const row = y * roiW;
      for (let x = 1; x < roiW - 1; x++) {
        const idx = row + x;
        if (dilated[idx] && (!dilated[idx - 1] || !dilated[idx + 1] || !dilated[idx - roiW] || !dilated[idx + roiW])) {
          frontier.push(idx);
          distMap[idx] = 1;
        }
      }
    }

    let layer = 1;
    while (frontier.length > 0 && layer < 500) {
      const nextFrontier = [];
      for (let k = 0; k < frontier.length; k++) {
        const idx = frontier[k];
        let sr = 0, sg = 0, sb = 0, sw = 0;
        for (let d = 0; d < 8; d++) {
          const nb = idx + dirs8[d];
          if (nb >= 0 && nb < total && filled[nb]) {
            const wt = w8[d];
            sr += R[nb] * wt;
            sg += G[nb] * wt;
            sb += B[nb] * wt;
            sw += wt;
          }
        }
        if (sw > 0) {
          R[idx] = sr / sw;
          G[idx] = sg / sw;
          B[idx] = sb / sw;
        }
      }
      for (let k = 0; k < frontier.length; k++) {
        const idx = frontier[k];
        filled[idx] = 1;
        queue.push(idx);
      }
      for (let k = 0; k < frontier.length; k++) {
        const idx = frontier[k];
        const x = idx % roiW;
        const y = (idx - x) / roiW;
        const nbs = [];
        if (x > 1) nbs.push(idx - 1);
        if (x < roiW - 2) nbs.push(idx + 1);
        if (y > 1) nbs.push(idx - roiW);
        if (y < roiH - 2) nbs.push(idx + roiW);
        for (let j = 0; j < nbs.length; j++) {
          const nb = nbs[j];
          if (dilated[nb] && distMap[nb] === -1) {
            distMap[nb] = layer + 1;
            nextFrontier.push(nb);
          }
        }
      }
      frontier = nextFrontier;
      layer++;
    }

    // 3. SOR 超松弛调和扩散（28 轮极速收敛，自然还原连续光影与渐变背景）
    const omega = 1.62;
    const iters = Math.min(36, Math.max(18, Math.round(layer * 1.1)));
    for (let it = 0; it < iters; it++) {
      for (let k = 0; k < queue.length; k++) {
        const idx = queue[k];
        const avgR = 0.25 * (R[idx - 1] + R[idx + 1] + R[idx - roiW] + R[idx + roiW]);
        const avgG = 0.25 * (G[idx - 1] + G[idx + 1] + G[idx - roiW] + G[idx + roiW]);
        const avgB = 0.25 * (B[idx - 1] + B[idx + 1] + B[idx - roiW] + B[idx + roiW]);
        R[idx] = R[idx] + omega * (avgR - R[idx]);
        G[idx] = G[idx] + omega * (avgG - G[idx]);
        B[idx] = B[idx] + omega * (avgB - B[idx]);
      }
    }

    // 4. 智能纹理颗粒还原（仅在「智能纹理修补」模式启用：从外围已知环带提取真实纹理残差融合回修补区）
    if (studio.mode === 'smart') {
      // 收集外围完好环带（距离蒙版 2~18px）的纹理高频残差（像素值 - 局部3x3均值）
      const ringSamples = [];
      for (let y = 2; y < roiH - 2; y++) {
        const row = y * roiW;
        for (let x = 2; x < roiW - 2; x++) {
          const idx = row + x;
          if (!dilated[idx]) {
            const locAvgR = 0.2 * (R[idx] + R[idx - 1] + R[idx + 1] + R[idx - roiW] + R[idx + roiW]);
            const locAvgG = 0.2 * (G[idx] + G[idx - 1] + G[idx + 1] + G[idx - roiW] + G[idx + roiW]);
            const locAvgB = 0.2 * (B[idx] + B[idx - 1] + B[idx + 1] + B[idx - roiW] + B[idx + roiW]);
            ringSamples.push([
              R[idx] - locAvgR,
              G[idx] - locAvgG,
              B[idx] - locAvgB
            ]);
          }
        }
      }

      if (ringSamples.length > 16) {
        let seed = (roiX * 73856093 ^ roiY * 19349663 ^ queue.length * 83492791) >>> 0;
        for (let k = 0; k < queue.length; k++) {
          const idx = queue[k];
          seed = (seed * 1664525 + 1013904223) >>> 0;
          const s = ringSamples[seed % ringSamples.length];
          // 柔和 68% 融合真实颗粒残差，消除塑料糊感同时不引入杂色
          R[idx] += s[0] * 0.68;
          G[idx] += s[1] * 0.68;
          B[idx] += s[2] * 0.68;
        }
      }
    }

    // 5. 写回结果（仅修改蒙版内像素，未涂抹区 100% 保持原图无损）
    for (let k = 0; k < queue.length; k++) {
      const idx = queue[k];
      data[idx * 4] = Math.max(0, Math.min(255, Math.round(R[idx])));
      data[idx * 4 + 1] = Math.max(0, Math.min(255, Math.round(G[idx])));
      data[idx * 4 + 2] = Math.max(0, Math.min(255, Math.round(B[idx])));
      data[idx * 4 + 3] = 255;
    }

    wCtx.putImageData(imgData, roiX, roiY);
    return true;
  }

  function applyMaskRemoval() {
    if (!studio.maskCanvas || !studio.workCanvas || studio.processing) return;
    const mw = studio.maskCanvas.width;
    const mh = studio.maskCanvas.height;
    const mCtx = studio.maskCanvas.getContext('2d');
    const fullMask = mCtx.getImageData(0, 0, mw, mh).data;

    // 计算蒙版紧致外接矩形 (Bounding Box)
    let minX = mw, minY = mh, maxX = -1, maxY = -1;
    for (let y = 0; y < mh; y++) {
      const row = y * mw;
      for (let x = 0; x < mw; x++) {
        if (fullMask[(row + x) * 4 + 3] > 28) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return;

    studio.processing = true;
    const pad = 28;
    const rx = Math.max(0, minX - pad);
    const ry = Math.max(0, minY - pad);
    const rx2 = Math.min(mw, maxX + pad + 1);
    const ry2 = Math.min(mh, maxY + pad + 1);
    const rw = rx2 - rx;
    const rh = ry2 - ry;

    const roiMask = mCtx.getImageData(rx, ry, rw, rh).data;
    const ok = runSmartInpaint(rx, ry, rw, rh, roiMask);
    mCtx.clearRect(0, 0, mw, mh);
    studio.processing = false;

    if (ok) {
      pushHistory();
      renderDisplay();
    }
  }

  function paintMaskStroke(x0, y0, x1, y1, imgRadius) {
    const mCtx = studio.maskCanvas.getContext('2d');
    mCtx.save();
    mCtx.strokeStyle = '#ef4444';
    mCtx.fillStyle = '#ef4444';
    mCtx.lineWidth = Math.max(4, imgRadius * 2);
    mCtx.lineCap = 'round';
    mCtx.lineJoin = 'round';
    mCtx.beginPath();
    mCtx.moveTo(x0, y0);
    mCtx.lineTo(x1, y1);
    mCtx.stroke();
    mCtx.restore();
  }

  function stampClonePoint(tx, ty, radius) {
    if (!studio.cloneSource || !studio.cloneOffset || !studio.workCanvas) return;
    const sx = tx + studio.cloneOffset.dx;
    const sy = ty + studio.cloneOffset.dy;
    const r = Math.max(6, Math.round(radius));
    const wCtx = studio.workCanvas.getContext('2d');

    // 用径向软羽化临时圆刷把取样点纹理无痕克隆到目标点
    const patch = document.createElement('canvas');
    patch.width = r * 2;
    patch.height = r * 2;
    const pctx = patch.getContext('2d');
    pctx.drawImage(studio.workCanvas, sx - r, sy - r, r * 2, r * 2, 0, 0, r * 2, r * 2);
    pctx.globalCompositeOperation = 'destination-in';
    const grad = pctx.createRadialGradient(r, r, r * 0.25, r, r, r);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    pctx.fillStyle = grad;
    pctx.fillRect(0, 0, r * 2, r * 2);

    wCtx.drawImage(patch, tx - r, ty - r);
    // 实时同步移动准星位置方便观察取样来源
    studio.cloneSource = { x: sx, y: sy };
  }

  // ---------- 离线智能数字像素特征分析 + 7套数字字体融合渲染 ----------
  function rgbToHex(r, g, b) {
    const h = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    return `#${h(r)}${h(g)}${h(b)}`;
  }

  const LCD_SEGS = {
    '0': [1, 1, 1, 1, 1, 1, 0], '1': [0, 1, 1, 0, 0, 0, 0], '2': [1, 1, 0, 1, 1, 0, 1],
    '3': [1, 1, 1, 1, 0, 0, 1], '4': [0, 1, 1, 0, 0, 1, 1], '5': [1, 0, 1, 1, 0, 1, 1],
    '6': [1, 0, 1, 1, 1, 1, 1], '7': [1, 1, 1, 0, 0, 0, 0], '8': [1, 1, 1, 1, 1, 1, 1],
    '9': [1, 1, 1, 1, 0, 1, 1], '-': [0, 0, 0, 0, 0, 0, 1]
  };

  function drawLcdString(c, str, size, color, spacing) {
    const dh = size * 0.78;
    const dw = dh * 0.54;
    const t = Math.max(2, dh * 0.11);
    const gap = dw * 0.24 + spacing;

    // 测总宽以便严格居中绘制
    let totalW = 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === ':' || ch === '.') totalW += t * 2.2 + gap * 0.6;
      else if (ch === ' ') totalW += dw * 0.55;
      else totalW += dw + gap;
    }
    if (totalW > 0) totalW -= gap;

    let x = -totalW / 2;
    const y = -dh / 2;
    c.fillStyle = color;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === ':') {
        const r = Math.max(1.5, t * 0.55);
        c.beginPath(); c.arc(x + t, y + dh * 0.32, r, 0, Math.PI * 2); c.fill();
        c.beginPath(); c.arc(x + t, y + dh * 0.68, r, 0, Math.PI * 2); c.fill();
        x += t * 2.2 + gap * 0.6;
      } else if (ch === '.') {
        const r = Math.max(1.5, t * 0.58);
        c.beginPath(); c.arc(x + t, y + dh - r, r, 0, Math.PI * 2); c.fill();
        x += t * 2.2 + gap * 0.6;
      } else if (ch === ' ') {
        x += dw * 0.55;
      } else {
        const segs = LCD_SEGS[ch];
        if (segs) {
          const hh = dh / 2;
          const g = t * 0.32;
          const rects = [
            [x + t, y, dw - 2 * t, t],
            [x + dw - t, y + t, t, hh - t - g],
            [x + dw - t, y + hh + g, t, hh - t - g],
            [x + t, y + dh - t, dw - 2 * t, t],
            [x, y + hh + g, t, hh - t - g],
            [x, y + t, t, hh - t - g],
            [x + t, y + hh - t / 2, dw - 2 * t, t]
          ];
          for (let s = 0; s < 7; s++) {
            if (!segs[s]) continue;
            const [rx, ry, rw, rh] = rects[s];
            c.fillRect(rx, ry, Math.max(1, rw), Math.max(1, rh));
          }
        }
        x += dw + gap;
      }
    }
    return { w: Math.max(24, totalW), h: dh };
  }

  /**
   * 渲染高拟真数字覆盖层（支持宽窄比/字距/旋转/柔化/阴影/原图颗粒噪点融合）
   */
  function drawNumberOverlay(ctx, cfg, showGuideBox = false) {
    const text = String(cfg.text || '');
    if (!text) return;
    const fontMeta = NUM_FONTS.find((f) => f.id === cfg.fontId) || NUM_FONTS[0];
    const sz = Math.max(10, Number(cfg.fontSize || 48));
    const sx = Math.max(0.5, Math.min(1.6, Number(cfg.stretchX || 100) / 100));
    const spacing = Number(cfg.letterSpacing || 0);
    const rad = (Number(cfg.rotateDeg || 0) * Math.PI) / 180;

    // 使用局部离屏画布渲染再合成，确保微柔化模糊 + 传感器颗粒噪点只作用于文字本身！
    const pad = Math.max(28, Math.round(sz * 0.7));
    const measC = document.createElement('canvas').getContext('2d');
    measC.font = `${cfg.weight || 500} ${sz}px ${fontMeta.family}`;
    let estW = measC.measureText(text).width + Math.abs(spacing) * text.length + sz;
    if (cfg.fontId === 'lcd') estW = text.length * sz * 0.7 + Math.abs(spacing) * text.length + sz;
    const offW = Math.max(64, Math.ceil(estW * sx + pad * 2));
    const offH = Math.max(48, Math.ceil(sz * 1.6 + pad * 2));

    const off = document.createElement('canvas');
    off.width = offW;
    off.height = offH;
    const oc = off.getContext('2d');

    oc.save();
    oc.translate(offW / 2, offH / 2);
    oc.scale(sx, 1);

    if (cfg.blur > 0.05) {
      oc.filter = `blur(${cfg.blur.toFixed(2)}px)`;
    }
    if (cfg.shadow > 0.02) {
      oc.shadowColor = `rgba(0, 0, 0, ${Math.min(0.95, cfg.shadow).toFixed(2)})`;
      oc.shadowBlur = Math.max(2, sz * 0.14);
      oc.shadowOffsetX = 0;
      oc.shadowOffsetY = Math.max(1, sz * 0.03);
    }

    let boxW = estW;
    let boxH = sz * 0.9;

    if (cfg.fontId === 'lcd') {
      const dim = drawLcdString(oc, text, sz, cfg.color || '#ffffff', spacing);
      boxW = dim.w * sx;
      boxH = dim.h;
    } else {
      oc.font = `${cfg.weight || 500} ${sz}px ${fontMeta.family}`;
      oc.fillStyle = cfg.color || '#ffffff';
      oc.textBaseline = 'middle';
      oc.textAlign = 'left';

      if (Math.abs(spacing) < 0.1) {
        const tw = oc.measureText(text).width;
        oc.fillText(text, -tw / 2, 0);
        boxW = tw * sx;
      } else {
        const chars = Array.from(text);
        const widths = chars.map((ch) => oc.measureText(ch).width);
        const totalW = widths.reduce((a, b) => a + b, 0) + spacing * Math.max(0, chars.length - 1);
        let cx = -totalW / 2;
        chars.forEach((ch, idx) => {
          oc.fillText(ch, cx, 0);
          cx += widths[idx] + spacing;
        });
        boxW = totalW * sx;
      }
    }
    oc.restore();

    // 真实照片颗粒噪点融合（消除新数字“太干净一眼假”的违和感）
    const grainAmt = Number(cfg.grain || 0);
    if (grainAmt > 2) {
      const id = oc.getImageData(0, 0, offW, offH);
      const d = id.data;
      const strength = grainAmt * 0.45;
      let seed = (Math.round(cfg.x) * 31 + Math.round(cfg.y) * 17 + text.length * 131) >>> 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] > 20) {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          const n = (((seed >>> 16) & 255) / 255 - 0.5) * strength;
          d[i] = Math.max(0, Math.min(255, d[i] + n));
          d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
          d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
        }
      }
      oc.putImageData(id, 0, 0);
    }

    ctx.save();
    ctx.translate(cfg.x, cfg.y);
    if (Math.abs(rad) > 0.001) ctx.rotate(rad);
    ctx.globalAlpha = Math.max(0.15, Math.min(1, Number(cfg.alpha || 0.96)));
    ctx.drawImage(off, -offW / 2, -offH / 2);

    if (showGuideBox) {
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = Math.max(1.5, sz * 0.035);
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(-boxW / 2 - 6, -boxH / 2 - 5, boxW + 12, boxH + 10);
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  /**
   * 对框选区域执行像素级数字样式检测：
   * 自动分析前景色、真实字高字号、笔画粗细、瘦长比、阴影及背景颗粒度，并自动擦除原数字
   */
  function startSmartNumberEdit(bx, by, bw, bh) {
    if (!studio.workCanvas) return;
    const W = studio.workCanvas.width;
    const H = studio.workCanvas.height;
    const x0 = Math.max(0, Math.floor(bx));
    const y0 = Math.max(0, Math.floor(by));
    const x1 = Math.min(W, Math.ceil(bx + bw));
    const y1 = Math.min(H, Math.ceil(by + bh));
    const rw = x1 - x0;
    const rh = y1 - y0;
    if (rw < 8 || rh < 8) return;

    const wCtx = studio.workCanvas.getContext('2d');
    // 1. 备份完整画面用于「取消」无损回退
    studio.numEdit.backupSnap = wCtx.getImageData(0, 0, W, H);

    // 2. 采样框外 6px 环带估算背景均色与颗粒度
    const ringPad = 6;
    const rx0 = Math.max(0, x0 - ringPad);
    const ry0 = Math.max(0, y0 - ringPad);
    const rx1 = Math.min(W, x1 + ringPad);
    const ry1 = Math.min(H, y1 + ringPad);
    const ringW = rx1 - rx0;
    const ringH = ry1 - ry0;
    const sampleData = wCtx.getImageData(rx0, ry0, ringW, ringH).data;

    let bgR = 0, bgG = 0, bgB = 0, bgN = 0;
    const bgLumas = [];
    for (let py = 0; py < ringH; py++) {
      for (let px = 0; px < ringW; px++) {
        const gx = rx0 + px;
        const gy = ry0 + py;
        if (gx < x0 || gx >= x1 || gy < y0 || gy >= y1) {
          const i = (py * ringW + px) * 4;
          const r = sampleData[i], g = sampleData[i + 1], b = sampleData[i + 2];
          bgR += r; bgG += g; bgB += b; bgN++;
          bgLumas.push(0.299 * r + 0.587 * g + 0.114 * b);
        }
      }
    }
    if (bgN > 0) { bgR /= bgN; bgG /= bgN; bgB /= bgN; }
    const bgLuma = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
    let varSum = 0;
    bgLumas.forEach((l) => { varSum += (l - bgLuma) * (l - bgLuma); });
    const bgNoiseStd = bgLumas.length ? Math.sqrt(varSum / bgLumas.length) : 8;

    // 3. 在框内分离前景数字像素（按与背景色差最大者聚类）
    const boxData = wCtx.getImageData(x0, y0, rw, rh).data;
    let maxDist = 0;
    const dists = new Float32Array(rw * rh);
    for (let i = 0; i < rw * rh; i++) {
      const dr = boxData[i * 4] - bgR;
      const dg = boxData[i * 4 + 1] - bgG;
      const db = boxData[i * 4 + 2] - bgB;
      const d = Math.abs(dr) + Math.abs(dg) + Math.abs(db);
      dists[i] = d;
      if (d > maxDist) maxDist = d;
    }

    const thresh = Math.max(46, maxDist * 0.44);
    let fgR = 0, fgG = 0, fgB = 0, fgN = 0;
    let fgMinX = rw, fgMaxX = 0, fgMinY = rh, fgMaxY = 0;
    const colHits = new Uint16Array(rw);

    for (let py = 0; py < rh; py++) {
      for (let px = 0; px < rw; px++) {
        const idx = py * rw + px;
        if (dists[idx] >= thresh) {
          fgR += boxData[idx * 4];
          fgG += boxData[idx * 4 + 1];
          fgB += boxData[idx * 4 + 2];
          fgN++;
          if (px < fgMinX) fgMinX = px;
          if (px > fgMaxX) fgMaxX = px;
          if (py < fgMinY) fgMinY = py;
          if (py > fgMaxY) fgMaxY = py;
          colHits[px]++;
        }
      }
    }

    // 4. 推算真实字色、字号、中心坐标、字形家族与质感参数
    let detectedColor = '#ffffff';
    let glyphW = rw * 0.8;
    let glyphH = rh * 0.72;
    let cx = x0 + rw / 2;
    let cy = y0 + rh / 2;
    let detectedFont = 'din';
    let detectedWeight = 500;
    let detectedStretch = 100;

    if (fgN > 10) {
      fgR /= fgN; fgG /= fgN; fgB /= fgN;
      detectedColor = rgbToHex(fgR, fgG, fgB);
      glyphW = Math.max(8, fgMaxX - fgMinX + 1);
      glyphH = Math.max(10, fgMaxY - fgMinY + 1);
      cx = x0 + (fgMinX + fgMaxX) / 2;
      cy = y0 + (fgMinY + fgMaxY) / 2;

      // 统计独立数字连通列块数，估算单字宽高比与填充密度
      let segs = 0;
      let inSeg = false;
      for (let px = fgMinX; px <= fgMaxX; px++) {
        const hasPx = colHits[px] > 0;
        if (hasPx && !inSeg) { segs++; inSeg = true; }
        else if (!hasPx) inSeg = false;
      }
      const charCount = Math.max(1, segs);
      const avgCharRatio = (glyphW / charCount) / Math.max(1, glyphH);
      const fillDensity = fgN / Math.max(1, glyphW * glyphH);

      if (avgCharRatio < 0.54) {
        detectedFont = 'din';
        detectedWeight = fillDensity > 0.36 ? 600 : 500;
        detectedStretch = Math.round(Math.max(76, Math.min(112, (avgCharRatio / 0.45) * 100)));
      } else if (fillDensity > 0.44) {
        detectedFont = 'bold';
        detectedWeight = 800;
      } else if (avgCharRatio > 0.74) {
        detectedFont = 'mono';
        detectedWeight = 600;
      } else {
        detectedFont = 'sans';
        detectedWeight = fillDensity > 0.34 ? 700 : 500;
      }
    }

    const fgLuma = fgN > 10 ? (0.299 * fgR + 0.587 * fgG + 0.114 * fgB) : 255;
    const needShadow = fgLuma > 180 && bgLuma > 85 ? 0.52 : (fgLuma > 180 ? 0.28 : 0);

    // 5. 自动擦除框内原数字（不入历史栈，等用户点「确认写入」统一入栈）
    const pad = 26;
    const ix0 = Math.max(0, x0 - pad);
    const iy0 = Math.max(0, y0 - pad);
    const ix1 = Math.min(W, x1 + pad);
    const iy1 = Math.min(H, y1 + pad);
    const irw = ix1 - ix0;
    const irh = iy1 - iy0;
    const mCtx = studio.maskCanvas.getContext('2d');
    mCtx.clearRect(0, 0, W, H);
    mCtx.fillStyle = '#ef4444';
    mCtx.fillRect(x0, y0, rw, rh);
    const roiMask = mCtx.getImageData(ix0, iy0, irw, irh).data;
    runSmartInpaint(ix0, iy0, irw, irh, roiMask);
    mCtx.clearRect(0, 0, W, H);

    // 6. 写入自动检测到的参数并打开精调栏
    const ne = studio.numEdit;
    ne.active = true;
    ne.x = cx;
    ne.y = cy;
    ne.fontId = detectedFont;
    ne.fontSize = Math.max(14, Math.min(260, Math.round(glyphH / 0.72)));
    ne.weight = detectedWeight;
    ne.stretchX = detectedStretch;
    ne.letterSpacing = 0;
    ne.rotateDeg = 0;
    ne.color = detectedColor;
    ne.alpha = 0.96;
    ne.blur = 0.3;
    ne.shadow = needShadow;
    ne.grain = Math.min(60, Math.max(6, Math.round(bgNoiseStd * 1.4)));

    syncNumEditPanelUI();
    renderDisplay();
    const fMeta = NUM_FONTS.find((f) => f.id === ne.fontId);
    showToast(`🔍 已自动识别：${fMeta ? fMeta.name : ne.fontId} · ${ne.fontSize}px · ${ne.color}，直接改字或拖位置`, 3200);
  }

  function syncNumEditPanelUI() {
    const panel = $('numEditPanel');
    const mainBar = $('eraserMainControls');
    const ne = studio.numEdit;
    if (panel) panel.style.display = ne.active ? 'flex' : 'none';
    if (mainBar) mainBar.style.display = ne.active ? 'none' : 'flex';
    if (!ne.active) return;

    if ($('inpNumEditText')) $('inpNumEditText').value = ne.text;
    if ($('inpNumEditColor')) $('inpNumEditColor').value = ne.color;
    if ($('rngNumSize')) $('rngNumSize').value = ne.fontSize;
    if ($('lblNumSize')) $('lblNumSize').textContent = `${ne.fontSize}px`;
    if ($('rngNumStretch')) $('rngNumStretch').value = ne.stretchX;
    if ($('lblNumStretch')) $('lblNumStretch').textContent = `${ne.stretchX}%`;
    if ($('rngNumSpacing')) $('rngNumSpacing').value = ne.letterSpacing;
    if ($('lblNumSpacing')) $('lblNumSpacing').textContent = `${ne.letterSpacing}px`;
    if ($('rngNumRotate')) $('rngNumRotate').value = ne.rotateDeg;
    if ($('lblNumRotate')) $('lblNumRotate').textContent = `${ne.rotateDeg}°`;
    if ($('rngNumBlur')) $('rngNumBlur').value = Math.round(ne.blur * 10);
    if ($('lblNumBlur')) $('lblNumBlur').textContent = `${ne.blur.toFixed(1)}`;
    if ($('rngNumGrain')) $('rngNumGrain').value = ne.grain;
    if ($('lblNumGrain')) $('lblNumGrain').textContent = `${ne.grain}`;
    if ($('rngNumAlpha')) $('rngNumAlpha').value = Math.round(ne.alpha * 100);
    if ($('lblNumAlpha')) $('lblNumAlpha').textContent = `${Math.round(ne.alpha * 100)}%`;
    if ($('selNumWeight')) $('selNumWeight').value = String(ne.weight);

    document.querySelectorAll('.num-font-chip').forEach((b) => {
      b.classList.toggle('active', b.dataset.numFont === ne.fontId);
    });
  }

  function commitNumberEdit() {
    if (!studio.numEdit.active || !studio.workCanvas) return;
    const wCtx = studio.workCanvas.getContext('2d');
    drawNumberOverlay(wCtx, studio.numEdit, false);
    studio.numEdit.active = false;
    studio.numEdit.backupSnap = null;
    pushHistory();
    syncNumEditPanelUI();
    renderDisplay();
    showToast('✅ 新数字已融合写入照片（可继续框选下一处或直接保存）', 2400);
  }

  function cancelNumberEdit() {
    if (!studio.numEdit.active || !studio.workCanvas) return;
    if (studio.numEdit.backupSnap) {
      studio.workCanvas.getContext('2d').putImageData(studio.numEdit.backupSnap, 0, 0);
    }
    studio.numEdit.active = false;
    studio.numEdit.backupSnap = null;
    syncNumEditPanelUI();
    renderDisplay();
  }

  // ---------- 触摸手势（单指涂抹/框选/克隆 + 双指缩放/平移） ----------
  const pointers = new Map();
  let painting = false;
  let lastImgPt = null;
  let pinchStartDist = 0;
  let pinchStartScale = 1;
  let pinchStartMid = null;
  let pinchStartPan = null;
  let cloneDirty = false;

  function bindCanvasEvents() {
    if (!dispCanvas) return;

    dispCanvas.addEventListener('pointerdown', (e) => {
      if (!studio.open || !studio.workCanvas) return;
      e.preventDefault();
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (dispCanvas.setPointerCapture) {
        try { dispCanvas.setPointerCapture(e.pointerId); } catch {}
      }

      if (pointers.size >= 2) {
        painting = false;
        studio.rectStart = null;
        studio.rectCur = null;
        const pts = Array.from(pointers.values());
        pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        pinchStartScale = studio.viewScale;
        pinchStartMid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        pinchStartPan = { x: studio.viewPanX, y: studio.viewPanY };
        return;
      }

      const pt = clientToImagePt(e.clientX, e.clientY);

      // 若正在精调「改数字」：单指直接拖动新数字做 1px 精准对齐！
      if (studio.numEdit.active) {
        painting = true;
        lastImgPt = pt;
        return;
      }

      if (studio.tool === 'rect' || studio.tool === 'numedit') {
        painting = true;
        studio.rectStart = { x: pt.x, y: pt.y };
        studio.rectCur = { x: pt.x, y: pt.y };
        renderDisplay();
        return;
      }

      if (studio.tool === 'clone') {
        if (!studio.cloneSource) {
          studio.cloneSource = { x: pt.x, y: pt.y };
          renderDisplay();
          showToast('🎯 取样点已锁定！现在涂抹水印即可无痕覆盖', 2000);
          return;
        }
        painting = true;
        cloneDirty = true;
        studio.cloneOffset = { dx: studio.cloneSource.x - pt.x, dy: studio.cloneSource.y - pt.y };
        const imgR = (studio.brushSize / 2) / Math.max(0.15, pt.scale) * (global.devicePixelRatio || 1);
        stampClonePoint(pt.x, pt.y, imgR);
        lastImgPt = pt;
        renderDisplay();
        return;
      }

      // 默认：画笔涂抹消除
      painting = true;
      lastImgPt = pt;
      const imgR = (studio.brushSize / 2) / Math.max(0.15, pt.scale) * (global.devicePixelRatio || 1);
      paintMaskStroke(pt.x, pt.y, pt.x + 0.1, pt.y + 0.1, imgR);
      renderDisplay();
    });

    dispCanvas.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      e.preventDefault();
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size >= 2 && pinchStartMid && pinchStartPan) {
        const pts = Array.from(pointers.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        const dpr = Math.min(2, global.devicePixelRatio || 1);
        studio.viewScale = Math.max(1, Math.min(5, pinchStartScale * (dist / pinchStartDist)));
        studio.viewPanX = pinchStartPan.x + (mid.x - pinchStartMid.x) * dpr;
        studio.viewPanY = pinchStartPan.y + (mid.y - pinchStartMid.y) * dpr;
        renderDisplay();
        return;
      }

      if (!painting) return;
      const pt = clientToImagePt(e.clientX, e.clientY);

      if (studio.numEdit.active) {
        if (lastImgPt) {
          studio.numEdit.x += pt.x - lastImgPt.x;
          studio.numEdit.y += pt.y - lastImgPt.y;
          renderDisplay();
        }
        lastImgPt = pt;
        return;
      }

      if (studio.tool === 'rect' || studio.tool === 'numedit') {
        studio.rectCur = { x: pt.x, y: pt.y };
        renderDisplay();
        return;
      }

      const imgR = (studio.brushSize / 2) / Math.max(0.15, pt.scale) * (global.devicePixelRatio || 1);
      if (studio.tool === 'clone') {
        if (lastImgPt) {
          const dist = Math.hypot(pt.x - lastImgPt.x, pt.y - lastImgPt.y);
          const step = Math.max(2, imgR * 0.35);
          const steps = Math.max(1, Math.ceil(dist / step));
          for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            stampClonePoint(
              lastImgPt.x + (pt.x - lastImgPt.x) * t,
              lastImgPt.y + (pt.y - lastImgPt.y) * t,
              imgR
            );
          }
        }
        lastImgPt = pt;
        renderDisplay();
        return;
      }

      if (lastImgPt) {
        paintMaskStroke(lastImgPt.x, lastImgPt.y, pt.x, pt.y, imgR);
      }
      lastImgPt = pt;
      renderDisplay();
    });

    const endTouch = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) {
        pinchStartDist = 0;
        pinchStartMid = null;
      }
      if (!painting) return;
      painting = false;
      lastImgPt = null;

      if (studio.numEdit.active) {
        renderDisplay();
        return;
      }

      if ((studio.tool === 'rect' || studio.tool === 'numedit') && studio.rectStart && studio.rectCur) {
        const x = Math.min(studio.rectStart.x, studio.rectCur.x);
        const y = Math.min(studio.rectStart.y, studio.rectCur.y);
        const w = Math.abs(studio.rectCur.x - studio.rectStart.x);
        const h = Math.abs(studio.rectCur.y - studio.rectStart.y);
        studio.rectStart = null;
        studio.rectCur = null;
        if (w > 6 && h > 6) {
          if (studio.tool === 'numedit') {
            startSmartNumberEdit(x, y, w, h);
          } else {
            const mCtx = studio.maskCanvas.getContext('2d');
            mCtx.fillStyle = '#ef4444';
            mCtx.fillRect(x, y, w, h);
            applyMaskRemoval();
          }
        } else {
          renderDisplay();
        }
        return;
      }

      if (studio.tool === 'clone') {
        if (cloneDirty) {
          cloneDirty = false;
          pushHistory();
          renderDisplay();
        }
        return;
      }

      // 画笔松手瞬间自动执行智能消除（所涂即所得！）
      applyMaskRemoval();
    };

    dispCanvas.addEventListener('pointerup', endTouch);
    dispCanvas.addEventListener('pointercancel', endTouch);
  }

  function loadImageIntoEraser(img) {
    if (!img || !img.width) return;
    studio.origImg = img;
    // 保留高清晰度上限 2400px，兼顾原图锐度与手机瞬时处理速度
    const maxEdge = 2400;
    const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
    const w = Math.max(64, Math.round(img.width * scale));
    const h = Math.max(64, Math.round(img.height * scale));
    ensureWorkCanvases(w, h);
    const wCtx = studio.workCanvas.getContext('2d');
    wCtx.drawImage(img, 0, 0, w, h);
    studio.history = [];
    studio.cloneSource = null;
    pushHistory();
    fitViewToStage();
  }

  function openWithCurrentPhoto() {
    const modal = $('eraserModal');
    if (!modal) return;
    const cur = state.photos[state.photoIdx];
    if (!cur || !cur.img) {
      showToast('请先选择一张需要去水印的照片');
      if ($('fileEraserPick')) $('fileEraserPick').click();
      return;
    }
    studio.open = true;
    modal.classList.add('show');
    if (YinjiApp.syncNativePreviewBounds) YinjiApp.syncNativePreviewBounds(false);
    setTimeout(() => loadImageIntoEraser(cur.img), 30);
  }

  function openWithFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        // 同时加入照片列表方便应用后直接换新水印
        state.photos.push({
          name: file.name,
          lastModified: file.lastModified || Date.now(),
          img,
          url: reader.result,
          customText: ''
        });
        state.photoIdx = state.photos.length - 1;
        if (YinjiApp.media && YinjiApp.media.renderPhotoStrip) YinjiApp.media.renderPhotoStrip();
        openWithCurrentPhoto();
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function close() {
    if (studio.numEdit.active) cancelNumberEdit();
    const modal = $('eraserModal');
    if (modal) modal.classList.remove('show');
    studio.open = false;
    studio.comparing = false;
    if (YinjiApp.syncNativePreviewBounds && state.mode === 'camera') {
      setTimeout(() => YinjiApp.syncNativePreviewBounds(true), 40);
    }
  }

  function setTool(t) {
    if (studio.numEdit.active) cancelNumberEdit();
    studio.tool = t;
    if (t === 'clone') studio.cloneSource = null;
    document.querySelectorAll('[data-eraser-tool]').forEach((b) => {
      b.classList.toggle('active', b.dataset.eraserTool === t);
    });
    const tipEl = $('eraserTipText');
    if (tipEl) {
      if (t === 'brush') tipEl.textContent = '🖌️ 手指涂抹旧水印松手自动消除 · 双指可放大精修';
      else if (t === 'rect') tipEl.textContent = '⬜ 手指一拉框住整个角落水印，松手整块智能抹平';
      else if (t === 'numedit') tipEl.textContent = '🔢 框住要改的数字：自动吸色测字号配字体，原位无痕替换';
      else tipEl.textContent = '🎯 先点一下旁边干净区域定取样点，再涂抹水印无痕覆盖';
    }
    const btnRepick = $('btnCloneRepick');
    if (btnRepick) btnRepick.style.display = t === 'clone' ? 'inline-flex' : 'none';
    renderDisplay();
  }

  function init() {
    dispCanvas = $('eraserCanvas');
    if (!dispCanvas) return;
    dispCtx = dispCanvas.getContext('2d');
    bindCanvasEvents();

    if ($('btnOpenEraser')) $('btnOpenEraser').onclick = openWithCurrentPhoto;
    if ($('btnCloseEraser')) $('btnCloseEraser').onclick = close;
    if ($('fileEraserPick')) {
      $('fileEraserPick').onchange = (e) => {
        if (e.target.files && e.target.files[0]) openWithFile(e.target.files[0]);
        e.target.value = '';
      };
    }

    document.querySelectorAll('[data-eraser-tool]').forEach((b) => {
      b.onclick = () => setTool(b.dataset.eraserTool);
    });

    if ($('btnCloneRepick')) {
      $('btnCloneRepick').onclick = () => {
        studio.cloneSource = null;
        renderDisplay();
        showToast('请点击画面中干净背景重新设定取样点');
      };
    }

    if ($('selEraserMode')) {
      $('selEraserMode').onchange = (e) => {
        studio.mode = e.target.value;
        showToast(studio.mode === 'smart' ? '已切至：智能纹理修补（保留照片质感）' : '已切至：柔和渐变平滑（适合纯色天空/墙面）');
      };
    }

    if ($('rngEraserSize')) {
      $('rngEraserSize').oninput = (e) => {
        studio.brushSize = parseInt(e.target.value, 10);
        if ($('lblEraserSize')) $('lblEraserSize').textContent = `${studio.brushSize}px`;
      };
    }

    if ($('btnEraserUndo')) {
      $('btnEraserUndo').onclick = () => {
        if (studio.history.length <= 1) return;
        studio.history.pop();
        const prev = studio.history[studio.history.length - 1];
        studio.workCanvas.getContext('2d').putImageData(prev, 0, 0);
        updateHistoryButtons();
        renderDisplay();
        showToast('已撤销上一步');
      };
    }

    if ($('btnEraserReset')) {
      $('btnEraserReset').onclick = () => {
        if (!studio.history.length) return;
        const first = studio.history[0];
        studio.history = [first];
        studio.workCanvas.getContext('2d').putImageData(first, 0, 0);
        studio.cloneSource = null;
        updateHistoryButtons();
        fitViewToStage();
        showToast('已还原到原图');
      };
    }

    // 长按对比原图
    const btnCmp = $('btnEraserCompare');
    if (btnCmp) {
      const startCmp = (e) => { e.preventDefault(); studio.comparing = true; renderDisplay(); };
      const endCmp = () => { if (studio.comparing) { studio.comparing = false; renderDisplay(); } };
      btnCmp.addEventListener('pointerdown', startCmp);
      btnCmp.addEventListener('pointerup', endCmp);
      btnCmp.addEventListener('pointercancel', endCmp);
      btnCmp.addEventListener('pointerleave', endCmp);
    }

    // 保存去水印纯净图直存相册
    if ($('btnEraserSaveOnly')) {
      $('btnEraserSaveOnly').onclick = () => {
        if (!studio.workCanvas) return;
        studio.workCanvas.toBlob(async (blob) => {
          if (!blob) return;
          const fname = `锐印去水印_${Date.now()}.jpg`;
          await YinjiApp.native.saveBlobToGallery(blob, fname, 'image', { silent: false });
        }, 'image/jpeg', 0.96);
      };
    }

    // 应用回照片编辑（去旧水印 → 立刻换上新水印/新文字/拼图！）
    if ($('btnEraserApply')) {
      $('btnEraserApply').onclick = () => {
        if (!studio.workCanvas || !state.photos[state.photoIdx]) return;
        const dataUrl = studio.workCanvas.toDataURL('image/jpeg', 0.96);
        const nextImg = new Image();
        nextImg.onload = () => {
          state.photos[state.photoIdx].img = nextImg;
          state.photos[state.photoIdx].url = dataUrl;
          if (YinjiApp.media && YinjiApp.media.renderPhotoStrip) YinjiApp.media.renderPhotoStrip();
          close();
          showToast('✅ 已应用去水印后的干净照片！现在可直接换新水印或导出', 2800);
        };
        nextImg.src = dataUrl;
      };
    }

    // 渲染 7 套数字字体样本选择条并绑定「改数字」精调面板事件
    const fontBar = $('numFontBar');
    if (fontBar) {
      fontBar.innerHTML = '';
      NUM_FONTS.forEach((f) => {
        const chip = document.createElement('button');
        chip.className = 'num-font-chip';
        chip.dataset.numFont = f.id;
        chip.innerHTML = `<span class="num-font-sample" style="font-family:${f.family.replace(/"/g, "'")};">18:30</span><span class="num-font-name">${f.name}</span>`;
        chip.onclick = () => {
          studio.numEdit.fontId = f.id;
          syncNumEditPanelUI();
          renderDisplay();
        };
        fontBar.appendChild(chip);
      });
    }

    if ($('inpNumEditText')) {
      $('inpNumEditText').oninput = (e) => { studio.numEdit.text = e.target.value; renderDisplay(); };
    }
    if ($('inpNumEditColor')) {
      $('inpNumEditColor').oninput = (e) => { studio.numEdit.color = e.target.value; renderDisplay(); };
    }
    if ($('selNumWeight')) {
      $('selNumWeight').onchange = (e) => { studio.numEdit.weight = parseInt(e.target.value, 10); renderDisplay(); };
    }
    if ($('btnNumSizeDec')) {
      $('btnNumSizeDec').onclick = () => {
        studio.numEdit.fontSize = Math.max(12, studio.numEdit.fontSize - 1);
        syncNumEditPanelUI();
        renderDisplay();
      };
    }
    if ($('btnNumSizeInc')) {
      $('btnNumSizeInc').onclick = () => {
        studio.numEdit.fontSize = Math.min(260, studio.numEdit.fontSize + 1);
        syncNumEditPanelUI();
        renderDisplay();
      };
    }
    if ($('rngNumSize')) {
      $('rngNumSize').oninput = (e) => {
        studio.numEdit.fontSize = parseInt(e.target.value, 10);
        if ($('lblNumSize')) $('lblNumSize').textContent = `${studio.numEdit.fontSize}px`;
        renderDisplay();
      };
    }
    if ($('rngNumStretch')) {
      $('rngNumStretch').oninput = (e) => {
        studio.numEdit.stretchX = parseInt(e.target.value, 10);
        if ($('lblNumStretch')) $('lblNumStretch').textContent = `${studio.numEdit.stretchX}%`;
        renderDisplay();
      };
    }
    if ($('rngNumSpacing')) {
      $('rngNumSpacing').oninput = (e) => {
        studio.numEdit.letterSpacing = parseInt(e.target.value, 10);
        if ($('lblNumSpacing')) $('lblNumSpacing').textContent = `${studio.numEdit.letterSpacing}px`;
        renderDisplay();
      };
    }
    if ($('rngNumRotate')) {
      $('rngNumRotate').oninput = (e) => {
        studio.numEdit.rotateDeg = parseFloat(e.target.value);
        if ($('lblNumRotate')) $('lblNumRotate').textContent = `${studio.numEdit.rotateDeg}°`;
        renderDisplay();
      };
    }
    if ($('rngNumBlur')) {
      $('rngNumBlur').oninput = (e) => {
        studio.numEdit.blur = parseInt(e.target.value, 10) / 10;
        if ($('lblNumBlur')) $('lblNumBlur').textContent = `${studio.numEdit.blur.toFixed(1)}`;
        renderDisplay();
      };
    }
    if ($('rngNumGrain')) {
      $('rngNumGrain').oninput = (e) => {
        studio.numEdit.grain = parseInt(e.target.value, 10);
        if ($('lblNumGrain')) $('lblNumGrain').textContent = `${studio.numEdit.grain}`;
        renderDisplay();
      };
    }
    if ($('rngNumAlpha')) {
      $('rngNumAlpha').oninput = (e) => {
        studio.numEdit.alpha = parseInt(e.target.value, 10) / 100;
        if ($('lblNumAlpha')) $('lblNumAlpha').textContent = `${e.target.value}%`;
        renderDisplay();
      };
    }
    if ($('btnNumEditCancel')) $('btnNumEditCancel').onclick = cancelNumberEdit;
    if ($('btnNumEditCommit')) $('btnNumEditCommit').onclick = commitNumberEdit;

    global.addEventListener('resize', () => {
      if (studio.open) fitViewToStage();
    });
  }

  studio.init = init;
  studio.openWithCurrentPhoto = openWithCurrentPhoto;
  studio.close = close;
})(window);
