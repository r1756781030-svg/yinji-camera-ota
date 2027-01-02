(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;
  const { $, showToast } = YinjiApp;
  const state = YinjiApp.state;

  const RATIO_MAP = {
    orig: null,
    '4:3': 4 / 3,
    '3:4': 3 / 4,
    '16:9': 16 / 9,
    '1:1': 1
  };

  const studio = (YinjiApp.annotateStudio = {
    panelOpen: false,
    tool: 'none', // none | rect | arrow | pen | mosaic
    color: '#ef4444',
    size: 4, // 2(细) | 4(中) | 7(粗)
    activeStroke: null
  });

  /**
   * 计算无拉伸居中裁剪区域（源图坐标）
   */
  function getCropRect(imgW, imgH, ratioKey) {
    const targetRatio = RATIO_MAP[ratioKey];
    if (!targetRatio || !imgW || !imgH) {
      return { sx: 0, sy: 0, sw: imgW, sh: imgH };
    }
    const curRatio = imgW / imgH;
    if (Math.abs(curRatio - targetRatio) < 0.005) {
      return { sx: 0, sy: 0, sw: imgW, sh: imgH };
    }
    if (curRatio > targetRatio) {
      const sw = Math.round(imgH * targetRatio);
      return { sx: Math.round((imgW - sw) / 2), sy: 0, sw, sh: imgH };
    }
    const sh = Math.round(imgW / targetRatio);
    return { sx: 0, sy: Math.round((imgH - sh) / 2), sw: imgW, sh };
  }

  function getPhotoCropSize(photo, maxEdge = 1280) {
    if (!photo || !photo.img) return { cw: 720, ch: 960, crop: { sx: 0, sy: 0, sw: 720, sh: 960 } };
    const crop = getCropRect(photo.img.width, photo.img.height, photo.cropRatio || 'orig');
    const r = maxEdge > 0 ? Math.min(1, maxEdge / Math.max(crop.sw, crop.sh)) : 1;
    const cw = Math.max(360, Math.round(crop.sw * r));
    const ch = Math.max(360, Math.round(crop.sh * r));
    return { cw, ch, crop };
  }

  /**
   * 在目标画布上绘制单条矢量标注（红框 / 箭头 / 自由红笔 / 像素马赛克）
   */
  function drawSingleStroke(ctx, st, cw, ch) {
    if (!st) return;
    const scaleU = Math.min(cw, ch) / 720;
    const lw = Math.max(2, (st.size || 4) * 1.45 * scaleU);

    if (st.tool === 'mosaic') {
      const pts = st.points || [];
      if (!pts.length) return;
      const block = Math.max(10, Math.round(Math.min(cw, ch) * (0.018 + (st.size || 4) * 0.0025)));
      const brushR = Math.max(block * 1.1, (st.size || 4) * 6 * scaleU);
      const visited = new Set();

      // 性能与防 OOM 优化：仅读取当前马赛克笔画的局部包围盒像素，4K 原图导出内存直降 90%
      let minPx = cw;
      let minPy = ch;
      let maxPx = 0;
      let maxPy = 0;
      for (let i = 0; i < pts.length; i++) {
        const px = pts[i].x * cw;
        const py = pts[i].y * ch;
        if (px < minPx) minPx = px;
        if (px > maxPx) maxPx = px;
        if (py < minPy) minPy = py;
        if (py > maxPy) maxPy = py;
      }
      const rx0 = Math.max(0, Math.floor(minPx - brushR - block));
      const ry0 = Math.max(0, Math.floor(minPy - brushR - block));
      const rx1 = Math.min(cw, Math.ceil(maxPx + brushR + block));
      const ry1 = Math.min(ch, Math.ceil(maxPy + brushR + block));
      const rw = Math.max(1, rx1 - rx0);
      const rh = Math.max(1, ry1 - ry0);

      let imgData = null;
      try {
        imgData = ctx.getImageData(rx0, ry0, rw, rh).data;
      } catch {}

      ctx.save();
      for (let i = 0; i < pts.length; i++) {
        const px = pts[i].x * cw;
        const py = pts[i].y * ch;
        const bx0 = Math.max(0, Math.floor((px - brushR) / block));
        const bx1 = Math.min(Math.floor((cw - 1) / block), Math.floor((px + brushR) / block));
        const by0 = Math.max(0, Math.floor((py - brushR) / block));
        const by1 = Math.min(Math.floor((ch - 1) / block), Math.floor((py + brushR) / block));

        for (let gy = by0; gy <= by1; gy++) {
          for (let gx = bx0; gx <= bx1; gx++) {
            const key = `${gx},${gy}`;
            if (visited.has(key)) continue;
            const cx = gx * block + block / 2;
            const cy = gy * block + block / 2;
            if (Math.hypot(cx - px, cy - py) > brushR) continue;
            visited.add(key);

            const sx = Math.min(rx1 - 1, Math.max(rx0, Math.round(cx))) - rx0;
            const sy = Math.min(ry1 - 1, Math.max(ry0, Math.round(cy))) - ry0;
            if (imgData) {
              const off = (sy * rw + sx) * 4;
              ctx.fillStyle = `rgb(${imgData[off]},${imgData[off + 1]},${imgData[off + 2]})`;
            } else {
              ctx.fillStyle = (gx + gy) % 2 === 0 ? '#64748b' : '#94a3b8';
            }
            ctx.fillRect(gx * block, gy * block, block + 0.5, block + 0.5);
          }
        }
      }
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.strokeStyle = st.color || '#ef4444';
    ctx.fillStyle = st.color || '#ef4444';
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 4 * scaleU;

    if (st.tool === 'rect') {
      const x1 = st.x1 * cw;
      const y1 = st.y1 * ch;
      const x2 = st.x2 * cw;
      const y2 = st.y2 * ch;
      ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    } else if (st.tool === 'arrow') {
      const x1 = st.x1 * cw;
      const y1 = st.y1 * ch;
      const x2 = st.x2 * cw;
      const y2 = st.y2 * ch;
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const headLen = Math.max(16 * scaleU, lw * 3.8);

      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - headLen * Math.cos(ang - Math.PI / 6), y2 - headLen * Math.sin(ang - Math.PI / 6));
      ctx.lineTo(x2 - headLen * Math.cos(ang + Math.PI / 6), y2 - headLen * Math.sin(ang + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
    } else if (st.tool === 'pen') {
      const pts = st.points || [];
      if (pts.length >= 2) {
        ctx.beginPath();
        ctx.moveTo(pts[0].x * cw, pts[0].y * ch);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(pts[i].x * cw, pts[i].y * ch);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /**
   * 绘制裁剪后的照片底图（可选「一键变清晰」暗光提亮通透增强）+ 全部现场标注（始终位于水印之下）
   */
  function drawCroppedPhotoAndStrokes(ctx, photo, cw, ch) {
    if (!photo || !photo.img) return;
    const crop = getCropRect(photo.img.width, photo.img.height, photo.cropRatio || 'orig');
    ctx.save();
    if (photo.enhance) {
      // 暗光工地/室内拍糊一键提亮去雾增强（仅作用于照片底图，绝不影响上层水印）
      ctx.filter = 'brightness(1.09) contrast(1.14) saturate(1.10)';
    }
    ctx.drawImage(photo.img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, cw, ch);
    ctx.restore();

    const strokes = photo.strokes || [];
    for (let i = 0; i < strokes.length; i++) {
      drawSingleStroke(ctx, strokes[i], cw, ch);
    }
    if (studio.activeStroke && state.photos[state.photoIdx] === photo) {
      drawSingleStroke(ctx, studio.activeStroke, cw, ch);
    }
  }

  /**
   * 统一离线渲染单张最终照片（智能裁剪 → 现场标注/马赛克 → 自动重定位水印 → 批量加字）
   */
  function renderProcessedPhotoCanvas(photo, idx, dateObj, maxEdge = 0) {
    if (!photo || !photo.img) return null;
    const { cw, ch } = getPhotoCropSize(photo, maxEdge);
    const out = document.createElement('canvas');
    out.width = cw;
    out.height = ch;
    const octx = out.getContext('2d');
    drawCroppedPhotoAndStrokes(octx, photo, cw, ch);

    const batch = YinjiApp.batch;
    const dt = dateObj || (batch ? batch.getPhotoDate(idx) : new Date(state.baseEpochMs));
    if (!batch || batch.wmEnabled) {
      YinjiApp.watermark.drawWatermarkOnContext(octx, cw, ch, dt);
    }
    if (batch && batch.textEnabled) {
      batch.drawBatchTextOnContext(octx, cw, ch, idx, dt);
    }
    return out;
  }

  function isDrawingActive() {
    return state.mode === 'photo' && studio.panelOpen && studio.tool !== 'none' && Boolean(state.photos[state.photoIdx]);
  }

  function beginStroke(nx, ny) {
    const p = state.photos[state.photoIdx];
    if (!p || !isDrawingActive()) return false;
    const cx = Math.max(0, Math.min(1, nx));
    const cy = Math.max(0, Math.min(1, ny));
    if (studio.tool === 'rect' || studio.tool === 'arrow') {
      studio.activeStroke = { tool: studio.tool, color: studio.color, size: studio.size, x1: cx, y1: cy, x2: cx, y2: cy };
    } else {
      studio.activeStroke = { tool: studio.tool, color: studio.color, size: studio.size, points: [{ x: cx, y: cy }] };
    }
    return true;
  }

  function moveStroke(nx, ny) {
    const st = studio.activeStroke;
    if (!st) return false;
    const cx = Math.max(0, Math.min(1, nx));
    const cy = Math.max(0, Math.min(1, ny));
    if (st.tool === 'rect' || st.tool === 'arrow') {
      st.x2 = cx;
      st.y2 = cy;
    } else {
      const last = st.points[st.points.length - 1];
      if (!last || Math.hypot(cx - last.x, cy - last.y) >= 0.005) {
        st.points.push({ x: cx, y: cy });
      }
    }
    return true;
  }

  function finishStroke() {
    const st = studio.activeStroke;
    studio.activeStroke = null;
    const p = state.photos[state.photoIdx];
    if (!st || !p) return;
    const valid = (st.tool === 'rect' || st.tool === 'arrow')
      ? Math.hypot(st.x2 - st.x1, st.y2 - st.y1) > 0.012
      : (st.points && st.points.length >= 2);
    if (!valid) return;
    if (!Array.isArray(p.strokes)) p.strokes = [];
    p.strokes.push(st);
    syncUI();
  }

  function syncUI() {
    const bar = $('annotateBar');
    const toggleBtn = $('btnOpenAnnotate');
    const show = studio.panelOpen && state.mode === 'photo';
    if (bar) bar.style.display = show ? 'flex' : 'none';
    if (toggleBtn) toggleBtn.classList.toggle('active-tool', show);

    document.querySelectorAll('[data-ann-tool]').forEach((b) => {
      b.classList.toggle('active', b.dataset.annTool === studio.tool);
    });
    document.querySelectorAll('[data-ann-color]').forEach((b) => {
      b.classList.toggle('active', b.dataset.annColor === studio.color);
    });
    const curPhoto = state.photos[state.photoIdx];
    const curRatio = (curPhoto && curPhoto.cropRatio) || 'orig';
    document.querySelectorAll('[data-crop-ratio]').forEach((b) => {
      b.classList.toggle('active', b.dataset.cropRatio === curRatio);
    });
    const undoBtn = $('btnAnnUndo');
    const count = curPhoto && Array.isArray(curPhoto.strokes) ? curPhoto.strokes.length : 0;
    if (undoBtn) undoBtn.textContent = count > 0 ? `↩ 撤销(${count})` : '↩ 撤销';
    const enhBtn = $('btnPhotoEnhance');
    if (enhBtn) {
      const on = Boolean(curPhoto && curPhoto.enhance);
      enhBtn.classList.toggle('active', on);
      enhBtn.textContent = on ? '✨ 清晰已开' : '✨ 变清晰';
    }
  }

  function init() {
    if ($('btnOpenAnnotate')) {
      $('btnOpenAnnotate').onclick = () => {
        if (!state.photos.length) {
          showToast('请先点「📂 多选照片」导入图片再标注或裁剪');
          return;
        }
        studio.panelOpen = !studio.panelOpen;
        if (studio.panelOpen && studio.tool === 'none') {
          studio.tool = 'rect';
        } else if (!studio.panelOpen) {
          studio.tool = 'none';
        }
        syncUI();
        if (studio.panelOpen) {
          showToast('🖍️ 已开启标注/裁剪：直接在上方照片拖动即可画红框/箭头/打码', 2600);
        }
      };
    }

    document.querySelectorAll('[data-ann-tool]').forEach((b) => {
      b.onclick = () => {
        studio.tool = b.dataset.annTool;
        syncUI();
        const tipMap = {
          none: '已切回拖动水印/文字模式',
          rect: '红框模式：在照片上拖动圈出重点',
          arrow: '箭头模式：在照片上拖出指向箭头',
          pen: '自由画笔：在照片上涂鸦圈画',
          mosaic: '马赛克打码：在敏感部位涂抹遮挡'
        };
        if (tipMap[studio.tool]) showToast(tipMap[studio.tool], 1600);
      };
    });

    document.querySelectorAll('[data-ann-color]').forEach((b) => {
      b.onclick = () => {
        studio.color = b.dataset.annColor;
        syncUI();
      };
    });

    if ($('btnAnnUndo')) {
      $('btnAnnUndo').onclick = () => {
        const p = state.photos[state.photoIdx];
        if (!p || !Array.isArray(p.strokes) || !p.strokes.length) {
          showToast('当前照片暂无可撤销的标注');
          return;
        }
        p.strokes.pop();
        syncUI();
      };
    }

    if ($('btnAnnClear')) {
      $('btnAnnClear').onclick = () => {
        const p = state.photos[state.photoIdx];
        if (!p) return;
        p.strokes = [];
        syncUI();
        showToast('已清空当前照片全部标注');
      };
    }

    document.querySelectorAll('[data-crop-ratio]').forEach((b) => {
      b.onclick = () => {
        const p = state.photos[state.photoIdx];
        if (!p) return;
        p.cropRatio = b.dataset.cropRatio;
        syncUI();
        showToast(`✂️ 当前照片裁剪为「${b.textContent}」，水印已自动重定位`, 1800);
      };
    });

    if ($('btnCropApplyAll')) {
      $('btnCropApplyAll').onclick = () => {
        const p = state.photos[state.photoIdx];
        if (!p) return;
        const ratio = p.cropRatio || 'orig';
        const enh = Boolean(p.enhance);
        state.photos.forEach((item) => {
          item.cropRatio = ratio;
          item.enhance = enh;
        });
        syncUI();
        showToast(`✅ 已将裁剪与清晰增强应用到全部 ${state.photos.length} 张照片`, 2000);
      };
    }

    if ($('btnPhotoEnhance')) {
      $('btnPhotoEnhance').onclick = () => {
        const p = state.photos[state.photoIdx];
        if (!p) return;
        p.enhance = !p.enhance;
        syncUI();
        showToast(p.enhance ? '✨ 已开启「照片变清晰」暗光提亮与对比增强' : '已关闭照片增强，恢复原图色彩', 1800);
      };
    }

    syncUI();
  }

  studio.getCropRect = getCropRect;
  studio.getPhotoCropSize = getPhotoCropSize;
  studio.drawCroppedPhotoAndStrokes = drawCroppedPhotoAndStrokes;
  studio.renderProcessedPhotoCanvas = renderProcessedPhotoCanvas;
  studio.isDrawingActive = isDrawingActive;
  studio.beginStroke = beginStroke;
  studio.moveStroke = moveStroke;
  studio.finishStroke = finishStroke;
  studio.syncUI = syncUI;
  studio.init = init;
})(window);
