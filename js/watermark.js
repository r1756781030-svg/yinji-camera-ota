(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;
  const state = YinjiApp.state;
  const { getActiveDate, formatDateParts } = YinjiApp.time;

  const FONT_SANS = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", "Microsoft YaHei", sans-serif';
  const FONT_DIN = '"YinjiDIN", "DIN Alternate", "Avenir Next Condensed", "Helvetica Neue", Arial, sans-serif';

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  function setShadow(c, u, strong = false) {
    c.shadowColor = strong ? 'rgba(0,0,0,0.82)' : 'rgba(0,0,0,0.56)';
    c.shadowBlur = (strong ? 10 : 6.5) * u;
    c.shadowOffsetX = 0;
    c.shadowOffsetY = 1.4 * u;
  }

  function clearShadow(c) {
    c.shadowColor = 'transparent';
    c.shadowBlur = 0;
    c.shadowOffsetX = 0;
    c.shadowOffsetY = 0;
  }

  function parseRows() {
    return state.rowsText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 6)
      .map((line) => {
        const idx = line.indexOf(':') > -1 ? line.indexOf(':') : line.indexOf('：');
        if (idx > -1) return { k: line.slice(0, idx).trim(), v: line.slice(idx + 1).trim() };
        return { k: '备注', v: line };
      });
  }

  /**
   * 经典高精大时间渲染：
   * 采用本地 YinjiDIN 纤细无衬线数字，并对冒号(:)与视频圆点(.)做光学居中微调，
   * 确保不同平台像素对齐且在亮背景下有清晰锐度微描边。
   */
  function measureClassicTime(c, u, p) {
    const timeF = Math.round(62 * u);
    c.font = `500 ${timeF}px ${FONT_DIN}`;
    const wH = c.measureText(p.h).width;
    const wM = c.measureText(p.m).width;
    const sepW = state.timeSep === '.' ? 13 * u : 16 * u;
    let totalW = wH + sepW + wM;
    let secColonW = 0;
    if (state.secStyle === 'colon') {
      secColonW = 15 * u + c.measureText(p.s).width;
      totalW += secColonW;
    }
    return { timeF, wH, wM, sepW, totalW };
  }

  function drawClassicTime(c, u, p, tm, baseLineY) {
    c.font = `500 ${tm.timeF}px ${FONT_DIN}`;
    c.textBaseline = 'alphabetic';
    c.lineJoin = 'round';
    c.lineWidth = 1.0 * u;
    c.strokeStyle = 'rgba(0,0,0,0.26)';
    c.fillStyle = '#ffffff';

    let x = 0;
    // 小时 HH
    c.strokeText(p.h, x, baseLineY);
    c.fillText(p.h, x, baseLineY);
    x += tm.wH;

    // 光学居中分隔符：冒号(:)或视频经典圆点(.)
    const centerX = x + tm.sepW / 2;
    const capH = 44 * u;
    const midY = baseLineY - capH * 0.5;
    const drawDot = (cx, cy, r) => {
      c.beginPath();
      c.arc(cx, cy, r, 0, Math.PI * 2);
      c.stroke();
      c.fill();
    };

    if (state.timeSep === '.') {
      drawDot(centerX, baseLineY - capH * 0.14, 3.0 * u);
    } else {
      const r = 2.7 * u;
      drawDot(centerX, midY - 8 * u, r);
      drawDot(centerX, midY + 8 * u, r);
    }
    x += tm.sepW;

    // 分钟 MM
    c.strokeText(p.m, x, baseLineY);
    c.fillText(p.m, x, baseLineY);
    x += tm.wM;

    // 冒号拼接秒数 :SS
    if (state.secStyle === 'colon') {
      const r = 2.6 * u;
      const sx = x + 7.5 * u;
      drawDot(sx, midY - 7.5 * u, r);
      drawDot(sx, midY + 7.5 * u, r);
      x += 15 * u;
      c.strokeText(p.s, x, baseLineY);
      c.fillText(p.s, x, baseLineY);
    }
  }

  function wrapLocLines(c, text, maxW) {
    const raw = String(text || '').trim();
    if (!raw) return [''];
    if (c.measureText(raw).width <= maxW) return [raw];
    const lines = [];
    let cur = '';
    for (const ch of raw) {
      if (cur && c.measureText(cur + ch).width > maxW) {
        lines.push(cur);
        cur = ch;
        if (lines.length >= 2) break;
      } else {
        cur += ch;
      }
    }
    if (lines.length < 2 && cur) {
      lines.push(cur);
    } else if (lines.length === 2 && cur) {
      let second = lines[1];
      while (second.length > 1 && c.measureText(second + '…').width > maxW) {
        second = second.slice(0, -1);
      }
      lines[1] = second + '…';
    }
    return lines;
  }

  function measureTemplate(c, u, p) {
    if (YinjiApp.watermarkPack) {
      const packed = YinjiApp.watermarkPack.measurePackTemplate(state.template, c, u, p);
      if (packed) return packed;
    }
    if (state.template === 'classic' || state.template === 'minimal') {
      const tm = measureClassicTime(c, u, p);
      const secBoxW = state.secStyle === 'box' || state.secStyle === 'border' || state.secStyle === 'solid' ? 30 * u : 0;
      const metaF = Math.round(18.5 * u);
      c.font = `500 ${metaF}px ${FONT_SANS}`;
      const line1W = c.measureText(p.dateStr).width;
      const line2W = c.measureText(`${p.wk}  ${state.weather}`).width;
      const barGap = state.template === 'classic' ? 24 * u : 12 * u;
      const topW = tm.totalW + secBoxW + barGap + Math.max(line1W, line2W);
      const locF = Math.round(20 * u);
      c.font = `500 ${locF}px ${FONT_SANS}`;
      // 自动避让右下角防伪角标，超长地点优雅双行折行不溢出画面
      const maxLocW = (state.showBadge ? 445 : 615) * u;
      const locLines = wrapLocLines(c, state.location, maxLocW);
      const locW = locLines.reduce((mx, ln) => Math.max(mx, c.measureText(ln).width), 0);
      const extraH = locLines.length > 1 ? 26 * u : 0;
      const padExtra = state.highContrastBg ? 22 * u : 8 * u;
      return {
        w: Math.max(topW, locW) + padExtra,
        h: (state.highContrastBg ? 108 : 96) * u + extraH,
        tm,
        secBoxW,
        locLines
      };
    }
    if (state.template === 'logistics') {
      const rows = parseRows();
      return { w: 444 * u, h: (112 + rows.length * 31) * u, rows };
    }
    if (state.template === 'survey') {
      return { w: 468 * u, h: 176 * u };
    }
    return { w: 420 * u, h: 130 * u };
  }

  function renderTemplateBody(c, u, p, b, dateObj) {
    if (YinjiApp.watermarkPack && YinjiApp.watermarkPack.renderPackTemplate(state.template, c, u, p, b, dateObj)) {
      return;
    }
    if (state.template === 'classic' || state.template === 'minimal') {
      const ox = state.highContrastBg ? 12 * u : 0;
      const oy = state.highContrastBg ? 8 * u : 0;

      // 亮背景可选高对比半透明底托，避免白墙/雪地过曝看不清文字
      if (state.highContrastBg) {
        clearShadow(c);
        const grad = c.createLinearGradient(0, 0, b.w, 0);
        grad.addColorStop(0, 'rgba(9, 14, 26, 0.72)');
        grad.addColorStop(1, 'rgba(9, 14, 26, 0.42)');
        roundRect(c, 0, 0, b.w, b.h, 12 * u);
        c.fillStyle = grad;
        c.fill();
        c.lineWidth = 1 * u;
        c.strokeStyle = 'rgba(255,255,255,0.16)';
        c.stroke();
      }

      c.save();
      c.translate(ox, oy);

      const metaF = Math.round(18.5 * u);
      const locF = Math.round(20 * u);
      const baseLineY = 53 * u;

      setShadow(c, u, state.template === 'minimal');
      drawClassicTime(c, u, p, b.tm, baseLineY);

      let cursorX = b.tm.totalW + 6 * u;

      // 动态走秒细框 [34]（默认 1:1 复刻原版柔和灰底圆角，保留白框与暗底可选）
      if (state.secStyle === 'box' || state.secStyle === 'border' || state.secStyle === 'solid') {
        const bw = 24 * u;
        const bh = 21 * u;
        const by = baseLineY - bh - 1 * u;
        clearShadow(c);
        roundRect(c, cursorX, by, bw, bh, 3.8 * u);
        if (state.secStyle === 'box') {
          c.fillStyle = 'rgba(110, 110, 116, 0.72)';
          c.fill();
        } else if (state.secStyle === 'solid') {
          c.fillStyle = 'rgba(11, 18, 32, 0.86)';
          c.fill();
          c.lineWidth = 1.3 * u;
          c.strokeStyle = 'rgba(255,255,255,0.92)';
          c.stroke();
        } else {
          c.fillStyle = 'rgba(0, 0, 0, 0.28)';
          c.fill();
          c.lineWidth = 1.4 * u;
          c.strokeStyle = 'rgba(255,255,255,0.94)';
          c.stroke();
        }

        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(14.5 * u)}px ${FONT_DIN}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(p.s, cursorX + bw / 2, by + bh / 2 + 0.5 * u);
        c.textAlign = 'left';
        cursorX += bw + 9 * u;
      } else {
        cursorX += 7 * u;
      }

      // 经典琥珀黄竖线 (#F6C142)
      if (state.template === 'classic') {
        setShadow(c, u, false);
        c.fillStyle = state.accent;
        roundRect(c, cursorX, 9 * u, 3.6 * u, 45 * u, 1.8 * u);
        c.fill();
        cursorX += 11.5 * u;
      } else {
        cursorX += 5 * u;
      }

      // 日期 + 星期天气（顶部/底部与大时间光学齐平）
      setShadow(c, u, state.template === 'minimal');
      c.lineWidth = 0.8 * u;
      c.strokeStyle = 'rgba(0,0,0,0.24)';
      c.fillStyle = '#ffffff';
      c.font = `500 ${metaF}px ${FONT_DIN}, ${FONT_SANS}`;
      c.textBaseline = 'top';
      c.strokeText(p.dateStr, cursorX, 9 * u);
      c.fillText(p.dateStr, cursorX, 9 * u);

      c.font = `500 ${metaF}px ${FONT_SANS}`;
      c.strokeText(`${p.wk}  ${state.weather}`, cursorX, 34 * u);
      c.fillText(`${p.wk}  ${state.weather}`, cursorX, 34 * u);

      // 地点主行（超长地址自动双行优雅折行，绝不溢出画面或撞到右下角标）
      c.font = `500 ${locF}px ${FONT_SANS}`;
      c.lineWidth = 0.85 * u;
      const locLines = b.locLines || [state.location];
      locLines.forEach((ln, idx) => {
        const ly = (67 + idx * 26) * u;
        c.strokeText(ln, 0, ly);
        c.fillText(ln, 0, ly);
      });

      clearShadow(c);
      c.restore();
      return;
    }

    if (state.template === 'attendance') {
      const w = b.w;
      const h = b.h;
      roundRect(c, 0, 0, w, h, 14 * u);
      c.fillStyle = 'rgba(15, 23, 42, 0.82)';
      c.fill();
      c.lineWidth = 1.5 * u;
      c.strokeStyle = 'rgba(255,255,255,0.24)';
      c.stroke();

      c.save();
      roundRect(c, 0, 0, w, 40 * u, 14 * u);
      c.clip();
      c.fillStyle = '#2563eb';
      c.fillRect(0, 0, w, 40 * u);
      c.restore();

      c.fillStyle = '#fff';
      c.font = `700 ${Math.round(19 * u)}px ${FONT_SANS}`;
      c.textBaseline = 'middle';
      c.fillText('● 考勤打卡 · 时间真实', 16 * u, 20 * u);

      c.font = `600 ${Math.round(48 * u)}px ${FONT_DIN}`;
      c.fillText(p.hmsStr, 16 * u, 74 * u);

      c.font = `600 ${Math.round(18 * u)}px ${FONT_SANS}`;
      c.fillStyle = '#cbd5e1';
      c.fillText(`${p.dateStr}  ${p.wk}  ${state.weather}`, 196 * u, 74 * u);

      c.fillStyle = '#fff';
      c.font = `500 ${Math.round(18 * u)}px ${FONT_SANS}`;
      c.fillText(`📍 ${state.location}`, 16 * u, 117 * u);
      c.fillStyle = '#93c5fd';
      c.fillText(`👤 打卡人：${state.person}`, 16 * u, 144 * u);
      return;
    }

    if (state.template === 'engineering' || state.template === 'logistics') {
      const w = b.w;
      const h = b.h;
      const isLog = state.template === 'logistics';
      roundRect(c, 0, 0, w, h, 10 * u);
      c.fillStyle = 'rgba(12, 18, 30, 0.84)';
      c.fill();
      c.lineWidth = 1.5 * u;
      c.strokeStyle = isLog ? state.accent : 'rgba(255,255,255,0.28)';
      c.stroke();

      c.save();
      roundRect(c, 0, 0, w, 42 * u, 10 * u);
      c.clip();
      c.fillStyle = isLog ? state.accent : '#1d4ed8';
      c.fillRect(0, 0, w, 42 * u);
      c.restore();

      c.fillStyle = isLog ? '#111827' : '#ffffff';
      c.font = `800 ${Math.round(20 * u)}px ${FONT_SANS}`;
      c.textBaseline = 'middle';
      c.fillText(isLog ? `📦 ${state.title}` : `🛠️ ${state.title}`, 14 * u, 21 * u);

      c.fillStyle = '#ffffff';
      c.font = `600 ${Math.round(22 * u)}px ${FONT_DIN}`;
      c.fillText(`${p.dateStr}  ${p.hmsStr}  ${p.wk}`, 14 * u, 64 * u);
      c.font = `500 ${Math.round(17 * u)}px ${FONT_SANS}`;
      c.fillStyle = '#e2e8f0';
      c.fillText(`地点：${state.location}`, 14 * u, 92 * u);

      c.strokeStyle = 'rgba(255,255,255,0.18)';
      c.beginPath();
      c.moveTo(12 * u, 108 * u);
      c.lineTo(w - 12 * u, 108 * u);
      c.stroke();

      let ry = 127 * u;
      b.rows.forEach((r) => {
        c.fillStyle = state.accent;
        c.font = `700 ${Math.round(16 * u)}px ${FONT_SANS}`;
        c.fillText(`${r.k}：`, 14 * u, ry);
        const kw = c.measureText(`${r.k}：`).width;
        c.fillStyle = '#ffffff';
        c.font = `500 ${Math.round(16 * u)}px ${FONT_SANS}`;
        c.fillText(r.v, 14 * u + kw, ry);
        ry += 30 * u;
      });
      return;
    }

    if (state.template === 'duty') {
      const w = b.w;
      const h = b.h;
      roundRect(c, 0, 0, w, h, 10 * u);
      c.fillStyle = 'rgba(10, 15, 28, 0.86)';
      c.fill();
      c.lineWidth = 1.6 * u;
      c.strokeStyle = 'rgba(239, 68, 68, 0.72)';
      c.stroke();

      // 红蓝执勤警示标头
      c.save();
      roundRect(c, 0, 0, w, 40 * u, 10 * u);
      c.clip();
      const grad = c.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, '#dc2626');
      grad.addColorStop(0.55, '#1d4ed8');
      grad.addColorStop(1, '#0f172a');
      c.fillStyle = grad;
      c.fillRect(0, 0, w, 40 * u);
      c.restore();

      c.fillStyle = '#ffffff';
      c.font = `800 ${Math.round(19 * u)}px ${FONT_SANS}`;
      c.textBaseline = 'middle';
      c.fillText(`🛡️ 执勤取证 · ${state.title}`, 14 * u, 20 * u);

      c.font = `600 ${Math.round(32 * u)}px ${FONT_DIN}`;
      c.fillStyle = '#fde047';
      c.fillText(`${p.dateStr}  ${p.hmsStr}`, 14 * u, 68 * u);
      c.font = `600 ${Math.round(16 * u)}px ${FONT_SANS}`;
      c.fillStyle = '#cbd5e1';
      c.fillText(`${p.wk}  ${state.weather}`, 265 * u, 68 * u);

      c.fillStyle = '#ffffff';
      c.font = `500 ${Math.round(16.5 * u)}px ${FONT_SANS}`;
      c.fillText(`📍 ${state.location}`, 14 * u, 100 * u);
      c.fillStyle = '#93c5fd';
      c.fillText(`🛰️ ${state.coord}  |  执勤人：${state.person}`, 14 * u, 126 * u);

      let ry = 154 * u;
      b.rows.forEach((r) => {
        c.fillStyle = '#f87171';
        c.font = `700 ${Math.round(15 * u)}px ${FONT_SANS}`;
        c.fillText(`${r.k}：`, 14 * u, ry);
        const kw = c.measureText(`${r.k}：`).width;
        c.fillStyle = '#f8fafc';
        c.font = `500 ${Math.round(15 * u)}px ${FONT_SANS}`;
        c.fillText(r.v, 14 * u + kw, ry);
        ry += 27 * u;
      });
      return;
    }

    if (state.template === 'survey') {
      const w = b.w;
      const h = b.h;
      roundRect(c, 0, 0, w, h, 12 * u);
      c.fillStyle = 'rgba(10, 18, 28, 0.84)';
      c.fill();
      c.strokeStyle = 'rgba(34, 197, 94, 0.65)';
      c.lineWidth = 1.6 * u;
      c.stroke();

      // 左侧矢量罗盘
      const cx = 48 * u;
      const cy = 58 * u;
      const cr = 28 * u;
      c.beginPath();
      c.arc(cx, cy, cr, 0, Math.PI * 2);
      c.strokeStyle = '#22c55e';
      c.lineWidth = 2 * u;
      c.stroke();
      c.beginPath();
      c.moveTo(cx, cy - cr + 5 * u);
      c.lineTo(cx - 6 * u, cy + 4 * u);
      c.lineTo(cx + 6 * u, cy + 4 * u);
      c.closePath();
      c.fillStyle = '#ef4444';
      c.fill();
      c.fillStyle = '#fff';
      c.font = `600 ${Math.round(12 * u)}px ${FONT_DIN}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('N', cx, cy - cr - 9 * u);
      c.fillStyle = '#86efac';
      c.fillText(`北偏东 ${state.azimuthDeg || 24}°`, cx, cy + cr + 12 * u);
      c.textAlign = 'left';

      // 右上角微缩矢量卫星定位图框
      const mx = w - 82 * u;
      const my = 14 * u;
      const ms = 66 * u;
      roundRect(c, mx, my, ms, ms, 8 * u);
      c.fillStyle = 'rgba(20, 48, 42, 0.9)';
      c.fill();
      c.strokeStyle = 'rgba(74, 222, 128, 0.55)';
      c.lineWidth = 1.2 * u;
      c.stroke();
      c.strokeStyle = 'rgba(74, 222, 128, 0.25)';
      c.lineWidth = 1 * u;
      for (let g = 1; g <= 3; g++) {
        c.beginPath();
        c.moveTo(mx + (ms * g) / 4, my);
        c.lineTo(mx + (ms * g) / 4, my + ms);
        c.moveTo(mx, my + (ms * g) / 4);
        c.lineTo(mx + ms, my + (ms * g) / 4);
        c.stroke();
      }
      c.beginPath();
      c.arc(mx + ms / 2, my + ms / 2, 12 * u, 0, Math.PI * 2);
      c.fillStyle = 'rgba(34, 197, 94, 0.25)';
      c.fill();
      c.beginPath();
      c.arc(mx + ms / 2, my + ms / 2, 4 * u, 0, Math.PI * 2);
      c.fillStyle = '#4ade80';
      c.fill();

      c.fillStyle = '#4ade80';
      c.font = `600 ${Math.round(28 * u)}px ${FONT_DIN}`;
      c.fillText(`${p.dateStr}  ${p.hmsStr}`, 94 * u, 36 * u);

      c.fillStyle = '#ffffff';
      c.font = `500 ${Math.round(17 * u)}px ${FONT_DIN}`;
      c.fillText(`经纬海拔：${state.coord}`, 94 * u, 68 * u);

      c.fillStyle = '#e2e8f0';
      c.font = `500 ${Math.round(17 * u)}px ${FONT_SANS}`;
      c.fillText(`📍 ${state.location}`, 16 * u, 122 * u);
      c.fillStyle = '#94a3b8';
      c.fillText(`🌤 ${state.weather}  |  记录人：${state.person}`, 16 * u, 152 * u);
    }
  }

  function drawCornerBadge(c, W, H, u, padX, padY) {
    c.save();
    setShadow(c, u, false);
    const rx = W - padX;
    const by = H - padY;

    if (state.logoImg) {
      const lh = 34 * u;
      const lw = (state.logoImg.width / state.logoImg.height) * lh;
      c.drawImage(state.logoImg, rx - lw, by - 78 * u - lh, lw, lh);
    }

    // 底部 14 位防伪码（YinjiDIN 纤细等宽观感）
    c.textAlign = 'right';
    c.textBaseline = 'alphabetic';
    c.fillStyle = 'rgba(255,255,255,0.92)';
    c.font = `500 ${Math.round(14.5 * u)}px ${FONT_DIN}`;
    c.fillText(`防伪 ${state.antiCode}`, rx, by);

    // 中行：「相机」+ 白色圆角胶囊 [真实可验]
    const pillW = 68 * u;
    const pillH = 21 * u;
    const pillY = by - 39 * u;
    clearShadow(c);
    roundRect(c, rx - pillW, pillY, pillW, pillH, 3.2 * u);
    c.fillStyle = 'rgba(255,255,255,0.90)';
    c.fill();
    c.fillStyle = '#111827';
    c.font = `800 ${Math.round(13.5 * u)}px ${FONT_SANS}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('真实可验', rx - pillW / 2, pillY + pillH / 2 + 0.5 * u);

    setShadow(c, u, false);
    c.fillStyle = '#ffffff';
    c.font = `800 ${Math.round(18 * u)}px ${FONT_SANS}`;
    c.textAlign = 'right';
    c.textBaseline = 'middle';
    c.fillText('相机', rx - pillW - 6 * u, pillY + pillH / 2);

    // 顶行：品牌主标题
    c.font = `800 ${Math.round(23.5 * u)}px ${FONT_SANS}`;
    c.textBaseline = 'alphabetic';
    c.fillText(state.badgeBrand || '锐印水印', rx, pillY - 6 * u);

    c.restore();
  }

  function drawWatermarkOnContext(c, W, H, customDate) {
    const d = customDate || getActiveDate();
    const p = formatDateParts(d);
    const shortSide = Math.min(W, H);
    const u = (shortSide / 720) * state.scale;

    c.save();
    c.globalAlpha = state.alpha;

    const padX = Math.round(W * 0.036);
    const padY = Math.round(H * 0.036);
    const block = measureTemplate(c, u, p);

    let bx = state.posX * W;
    let by = state.posY * H;

    if (state.posX < 0.34) bx = Math.max(padX, state.posX * W);
    else if (state.posX > 0.66) bx = Math.min(W - padX - block.w, state.posX * W - block.w);
    else bx = Math.max(padX, Math.min(W - padX - block.w, state.posX * W - block.w / 2));

    if (state.posY < 0.34) by = Math.max(padY, state.posY * H);
    else if (state.posY > 0.66) by = Math.min(H - padY - block.h, state.posY * H - block.h);
    else by = Math.max(padY, Math.min(H - padY - block.h, state.posY * H - block.h / 2));

    const angle = YinjiApp.settingsApi ? YinjiApp.settingsApi.getEffectiveWatermarkAngle() : 0;

    c.save();
    if (angle === -90) {
      // 手机逆时针横握（顶部朝左）：以横向画面视角看，左下角位于竖屏右下沿，向上排布
      c.translate(W - padX - block.h, H - padY);
      c.rotate(-Math.PI / 2);
      renderTemplateBody(c, u, p, block, d);
    } else if (angle === 90) {
      // 手机顺时针横握（顶部朝右）：以横向画面视角看，左下角位于竖屏左上沿，向下排布
      c.translate(padX + block.h, padY);
      c.rotate(Math.PI / 2);
      renderTemplateBody(c, u, p, block, d);
    } else {
      c.translate(bx, by);
      renderTemplateBody(c, u, p, block, d);
    }
    c.restore();

    // 仅当当前模板未内置渲染 note 字段时，才在左上角叠加醒目红框备注，避免同一句话重复显示两遍
    const BUILTIN_NOTE_TPLS = ['highlight', 'stopwatch', 'custom_title', 'strive', 'digital_clock', 'baby_growth'];
    if (state.note.trim() && !BUILTIN_NOTE_TPLS.includes(state.template)) {
      c.save();
      const nf = Math.round(22 * u);
      c.font = `700 ${nf}px ${FONT_SANS}`;
      const rawNote = state.note.trim();
      const maxNoteW = W - padX * 2 - 28 * u;
      let noteShow = rawNote;
      while (noteShow.length > 1 && c.measureText(noteShow).width > maxNoteW) {
        noteShow = noteShow.slice(0, -1);
      }
      if (noteShow !== rawNote) noteShow += '…';
      const tw = c.measureText(noteShow).width;
      const nx = padX;
      const ny = padY;
      c.fillStyle = 'rgba(239, 68, 68, 0.88)';
      roundRect(c, nx, ny, tw + 24 * u, nf + 16 * u, 8 * u);
      c.fill();
      c.fillStyle = '#ffffff';
      c.textBaseline = 'middle';
      c.fillText(noteShow, nx + 12 * u, ny + (nf + 16 * u) / 2);
      c.restore();
    }

    if (state.showBadge) {
      const badgeW = 196 * u;
      const badgeH = (state.logoImg ? 132 : 96) * u;
      if (angle === -90) {
        c.save();
        c.translate(W, 0);
        c.rotate(-Math.PI / 2);
        drawCornerBadge(c, H, W, u, padY, padX);
        c.restore();
        state.lastBadgeBox = { x: W - padX - badgeH, y: padY, w: badgeH, h: badgeW };
      } else if (angle === 90) {
        c.save();
        c.translate(0, H);
        c.rotate(Math.PI / 2);
        drawCornerBadge(c, H, W, u, padY, padX);
        c.restore();
        state.lastBadgeBox = { x: padX, y: H - padY - badgeW, w: badgeH, h: badgeW };
      } else {
        drawCornerBadge(c, W, H, u, padX, padY);
        state.lastBadgeBox = { x: W - padX - badgeW, y: H - padY - badgeH, w: badgeW, h: badgeH };
      }
    } else {
      state.lastBadgeBox = null;
    }

    c.restore();
    if (angle === -90) return { x: W - padX - block.h, y: H - padY - block.w, w: block.h, h: block.w };
    if (angle === 90) return { x: padX, y: padY, w: block.h, h: block.w };
    return { x: bx, y: by, w: block.w, h: block.h };
  }

  /**
   * 渲染单张水印模板可视化预览图（100% 离线实时 Canvas 矢量渲染，与实拍效果完全一致）
   */
  const PREVIEW_BG_THEMES = {
    classic: ['#334155', '#1e293b', '#64748b'],
    attendance: ['#1e3a5f', '#0f172a', '#3b82f6'],
    engineering: ['#273244', '#111827', '#f59e0b'],
    survey: ['#12352c', '#091a16', '#22c55e'],
    logistics: ['#3b2f1e', '#17151a', '#f6c142'],
    duty: ['#262344', '#0f172a', '#ef4444'],
    minimal: ['#475569', '#1e293b', '#94a3b8']
  };

  function renderTemplatePreviewCanvas(canvas, tplId) {
    if (!canvas) return;
    const W = 440;
    const H = 250;
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    const c = canvas.getContext('2d');
    c.save();

    // 模板库经典中性灰蓝实拍底板（白字、黄标、白卡、液晶表皆高度清晰）
    const bg = c.createLinearGradient(0, 0, W, H);
    if (tplId === 'classic' || tplId === 'highlight') {
      bg.addColorStop(0, '#5a616b');
      bg.addColorStop(1, '#3f4650');
    } else {
      bg.addColorStop(0, '#7c848f');
      bg.addColorStop(1, '#68707b');
    }
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);

    // 工程水印底栏横幅：按原版示意在上方绘制虚线「图片区」框
    if (tplId === 'eng_banner') {
      c.save();
      c.strokeStyle = 'rgba(255,255,255,0.45)';
      c.lineWidth = 2;
      c.setLineDash([8, 6]);
      c.strokeRect(18, 16, W - 36, 108);
      c.setLineDash([]);
      c.fillStyle = 'rgba(255,255,255,0.75)';
      c.font = `700 22px ${FONT_SANS}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('图片区', W / 2, 70);
      c.restore();
    }

    // 2. 用真实水印渲染器按比例居中绘制该模板
    const prevTpl = state.template;
    const prevHighBg = state.highContrastBg;
    try {
      state.template = tplId;
      if (tplId === 'classic' || tplId === 'minimal') state.highContrastBg = prevHighBg;
      const nowDate = getActiveDate();
      const p = formatDateParts(nowDate);
      const baseBlock = measureTemplate(c, 1.0, p);
      const padX = tplId === 'eng_banner' ? 14 : 24;
      const padY = tplId === 'eng_banner' ? 12 : 20;
      const availH = tplId === 'eng_banner' ? 110 : (H - padY * 2);
      const fitScale = Math.min((W - padX * 2) / Math.max(1, baseBlock.w), availH / Math.max(1, baseBlock.h), 1.08);
      const scaledW = baseBlock.w * fitScale;
      const scaledH = baseBlock.h * fitScale;
      const ox = (W - scaledW) / 2;
      const oy = tplId === 'eng_banner' ? (H - scaledH - 12) : ((H - scaledH) / 2);

      c.translate(ox, oy);
      c.scale(fitScale, fitScale);
      renderTemplateBody(c, 1.0, p, baseBlock, nowDate);
    } finally {
      state.template = prevTpl;
      state.highContrastBg = prevHighBg;
    }

    c.restore();
  }

  YinjiApp.watermark = {
    roundRect,
    parseRows,
    drawWatermarkOnContext,
    renderTemplatePreviewCanvas
  };
})(window);
