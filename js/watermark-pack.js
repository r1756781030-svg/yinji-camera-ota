(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;
  const state = YinjiApp.state;

  const FONT_SANS = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", "Microsoft YaHei", sans-serif';
  const FONT_DIN = '"YinjiDIN", "DIN Alternate", "Avenir Next Condensed", "Helvetica Neue", Arial, sans-serif';

  function roundRect(c, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + rr, y);
    c.arcTo(x + w, y, x + w, y + h, rr);
    c.arcTo(x + w, y + h, x, y + h, rr);
    c.arcTo(x, y + h, x, y, rr);
    c.arcTo(x, y, x + w, y, rr);
    c.closePath();
  }

  function setShadow(c, u, strong = false) {
    c.shadowColor = strong ? 'rgba(0,0,0,0.82)' : 'rgba(0,0,0,0.52)';
    c.shadowBlur = (strong ? 9 : 6) * u;
    c.shadowOffsetX = 0;
    c.shadowOffsetY = 1.4 * u;
  }

  function clearShadow(c) {
    c.shadowColor = 'transparent';
    c.shadowBlur = 0;
    c.shadowOffsetX = 0;
    c.shadowOffsetY = 0;
  }

  function clipText(c, text, maxW) {
    const s = String(text || '');
    if (!maxW || c.measureText(s).width <= maxW) return s;
    let out = s;
    while (out.length > 1 && c.measureText(out + '…').width > maxW) {
      out = out.slice(0, -1);
    }
    return out + '…';
  }

  function getDotDate(p) {
    return `${p.y}.${p.mo}.${p.da}`;
  }

  function getHm(p) {
    return `${p.h}:${p.m}`;
  }

  function getPeriodLabel(p) {
    const h = parseInt(p.h, 10) || 0;
    if (h < 6) return '凌晨';
    if (h < 9) return '早晨';
    if (h < 12) return '上午';
    if (h < 14) return '中午';
    if (h < 18) return '下午';
    if (h < 20) return '傍晚';
    return '晚上';
  }

  function parseRows() {
    return (state.rowsText || '')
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

  function extractLatLng() {
    const txt = state.coord || '39.9087°N, 116.4551°E · 42m';
    const parts = txt.split(/[·,|]/).map((s) => s.trim()).filter(Boolean);
    const lat = parts[0] || '39.9087°N';
    const lng = parts[1] || '116.4551°E';
    const alt = parts[2] || '42m';
    return { lat, lng, alt };
  }

  function getLunarLabels(dateObj) {
    try {
      const fmt = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', {
        year: 'numeric',
        month: 'long',
        day: 'numeric'
      });
      const parts = fmt.formatToParts(dateObj || new Date());
      const yr = (parts.find((x) => x.type === 'yearName') || {}).value || '丁未';
      const mo = (parts.find((x) => x.type === 'month') || {}).value || '冬月';
      const da = parseInt((parts.find((x) => x.type === 'day') || {}).value || '1', 10);
      const cnDays = [
        '', '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
        '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
        '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'
      ];
      return {
        lunarMD: `${mo}${cnDays[da] || ('初' + da)}`,
        lunarYear: `${yr}年`
      };
    } catch {
      return { lunarMD: '农历吉日', lunarYear: '今日宜拍' };
    }
  }

  // ---------- 通用矢量小图标绘制工具 ----------
  // 真实 7 段液晶数码管数字（秒表水印 / 电子时钟水印）
  const SEG_MAP = {
    '0': [1, 1, 1, 1, 1, 1, 0],
    '1': [0, 1, 1, 0, 0, 0, 0],
    '2': [1, 1, 0, 1, 1, 0, 1],
    '3': [1, 1, 1, 1, 0, 0, 1],
    '4': [0, 1, 1, 0, 0, 1, 1],
    '5': [1, 0, 1, 1, 0, 1, 1],
    '6': [1, 0, 1, 1, 1, 1, 1],
    '7': [1, 1, 1, 0, 0, 0, 0],
    '8': [1, 1, 1, 1, 1, 1, 1],
    '9': [1, 1, 1, 1, 0, 1, 1]
  };

  function drawSevenSegDigit(c, ch, x, y, w, h, t, onColor, offColor) {
    const segs = SEG_MAP[ch] || [0, 0, 0, 0, 0, 0, 0];
    const halfH = h / 2;
    const g = t * 0.35;
    const rects = [
      [x + t, y, w - 2 * t, t],                           // a top
      [x + w - t, y + t, t, halfH - t - g],               // b top-right
      [x + w - t, y + halfH + g, t, halfH - t - g],       // c bot-right
      [x + t, y + h - t, w - 2 * t, t],                   // d bottom
      [x, y + halfH + g, t, halfH - t - g],               // e bot-left
      [x, y + t, t, halfH - t - g],                       // f top-left
      [x + t, y + halfH - t / 2, w - 2 * t, t]            // g middle
    ];
    for (let i = 0; i < 7; i++) {
      const col = segs[i] ? onColor : offColor;
      if (!col) continue;
      c.fillStyle = col;
      const [rx, ry, rw, rh] = rects[i];
      roundRect(c, rx, ry, Math.max(1, rw), Math.max(1, rh), t * 0.4);
      c.fill();
    }
  }

  function drawSevenSegClock(c, str, x, y, digitW, digitH, t, onColor, offColor) {
    let cx = x;
    const gap = digitW * 0.28;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === ':') {
        const r = Math.max(1.8, t * 0.58);
        c.fillStyle = onColor;
        c.beginPath();
        c.arc(cx + gap * 0.5, y + digitH * 0.32, r, 0, Math.PI * 2);
        c.fill();
        c.beginPath();
        c.arc(cx + gap * 0.5, y + digitH * 0.68, r, 0, Math.PI * 2);
        c.fill();
        cx += gap * 1.45;
      } else {
        drawSevenSegDigit(c, ch, cx, y, digitW, digitH, t, onColor, offColor);
        cx += digitW + gap;
      }
    }
  }

  function drawPinIcon(c, cx, cy, r, color, strokeOnly = true, lineW = 2.4) {
    c.save();
    c.beginPath();
    c.arc(cx, cy - r * 0.15, r, Math.PI * 0.82, Math.PI * 2.18, false);
    c.lineTo(cx, cy + r * 1.45);
    c.closePath();
    if (strokeOnly) {
      c.strokeStyle = color;
      c.lineWidth = lineW;
      c.lineJoin = 'round';
      c.stroke();
    } else {
      c.fillStyle = color;
      c.fill();
    }
    c.beginPath();
    c.arc(cx, cy - r * 0.15, r * 0.36, 0, Math.PI * 2);
    if (strokeOnly) {
      c.strokeStyle = color;
      c.lineWidth = lineW * 0.85;
      c.stroke();
    } else {
      c.fillStyle = '#ffffff';
      c.fill();
    }
    c.restore();
  }

  function drawClockIcon(c, cx, cy, r, color, lineW = 3) {
    c.save();
    c.strokeStyle = color;
    c.lineWidth = lineW;
    c.lineCap = 'round';
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.stroke();
    c.beginPath();
    c.moveTo(cx, cy);
    c.lineTo(cx, cy - r * 0.55);
    c.moveTo(cx, cy);
    c.lineTo(cx + r * 0.42, cy + r * 0.18);
    c.stroke();
    c.restore();
  }

  function drawSunIcon(c, cx, cy, r, color, withFace = false, lineW = 2.4) {
    c.save();
    c.strokeStyle = color;
    c.fillStyle = color;
    c.lineWidth = lineW;
    c.lineCap = 'round';
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * (r * 1.32), cy + Math.sin(a) * (r * 1.32));
      c.lineTo(cx + Math.cos(a) * (r * 1.72), cy + Math.sin(a) * (r * 1.72));
      c.stroke();
    }
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.stroke();
    if (withFace) {
      c.beginPath();
      c.arc(cx - r * 0.34, cy - r * 0.14, r * 0.11, 0, Math.PI * 2);
      c.fill();
      c.beginPath();
      c.arc(cx + r * 0.34, cy - r * 0.14, r * 0.11, 0, Math.PI * 2);
      c.fill();
      c.beginPath();
      c.arc(cx, cy + r * 0.04, r * 0.36, Math.PI * 0.15, Math.PI * 0.85);
      c.stroke();
    }
    c.restore();
  }

  function drawCrownIcon(c, x, y, w, h, color) {
    c.save();
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(x, y + h);
    c.lineTo(x + w * 0.08, y + h * 0.25);
    c.lineTo(x + w * 0.34, y + h * 0.62);
    c.lineTo(x + w * 0.5, y);
    c.lineTo(x + w * 0.66, y + h * 0.62);
    c.lineTo(x + w * 0.92, y + h * 0.25);
    c.lineTo(x + w, y + h);
    c.closePath();
    c.fill();
    c.restore();
  }

  function drawMiniMap(c, x, y, w, h, u) {
    c.save();
    roundRect(c, x, y, w, h, 10 * u);
    c.fillStyle = '#edf2f7';
    c.fill();
    c.clip();

    // 绿地与水系色块
    c.fillStyle = '#d1fae5';
    c.fillRect(x, y, w * 0.42, h * 0.38);
    c.fillStyle = '#dbeafe';
    c.fillRect(x + w * 0.65, y + h * 0.58, w * 0.38, h * 0.42);

    // 道路网格
    c.strokeStyle = '#ffffff';
    c.lineWidth = 4.5 * u;
    c.beginPath();
    c.moveTo(x - 4 * u, y + h * 0.45); c.lineTo(x + w + 4 * u, y + h * 0.36);
    c.moveTo(x + w * 0.38, y - 4 * u); c.lineTo(x + w * 0.52, y + h + 4 * u);
    c.stroke();

    c.strokeStyle = '#fde68a';
    c.lineWidth = 3 * u;
    c.beginPath();
    c.moveTo(x, y + h * 0.72); c.lineTo(x + w, y + h * 0.66);
    c.stroke();

    // 蓝色定位针
    drawPinIcon(c, x + w * 0.5, y + h * 0.42, 11 * u, '#2563eb', false);
    c.fillStyle = '#334155';
    c.font = `600 ${Math.round(10 * u)}px ${FONT_SANS}`;
    c.textAlign = 'center';
    c.textBaseline = 'bottom';
    c.fillText('定位点', x + w * 0.5, y + h - 5 * u);
    c.restore();

    roundRect(c, x, y, w, h, 10 * u);
    c.strokeStyle = 'rgba(255,255,255,0.88)';
    c.lineWidth = 2 * u;
    c.stroke();
  }

  // ---------- 32 套扩展模板尺寸测算 + 1:1 矢量渲染 ----------
  function measurePackTemplate(tplId, c, u, p) {
    switch (tplId) {
      case 'attendance': return { w: 286 * u, h: 122 * u };
      case 'engineering': {
        const rows = parseRows().slice(0, 4);
        const extra = Math.max(0, rows.length - 1) * 26;
        return { w: 364 * u, h: (146 + extra) * u };
      }
      case 'custom_bar': return { w: 332 * u, h: 132 * u };
      case 'duty': return { w: 356 * u, h: 152 * u };
      case 'stopwatch': return { w: 332 * u, h: 142 * u };
      case 'attendance_map': return { w: 392 * u, h: 118 * u };
      case 'work_record': {
        const rows = parseRows().slice(0, 4);
        const extra = Math.max(0, rows.length - 2) * 28;
        return { w: 364 * u, h: (150 + extra) * u };
      }
      case 'highlight': return { w: 386 * u, h: 136 * u };
      case 'eng_banner': return { w: 460 * u, h: 98 * u };
      case 'property': return { w: 348 * u, h: 152 * u };
      case 'plate': return { w: 320 * u, h: 142 * u };
      case 'people_count': return { w: 316 * u, h: 144 * u };
      case 'sanitation': return { w: 348 * u, h: 150 * u };
      case 'rebar_count': return { w: 326 * u, h: 162 * u };
      case 'big_time': return { w: 330 * u, h: 146 * u };
      case 'street_coord': return { w: 350 * u, h: 132 * u };
      case 'pure_time': return { w: 310 * u, h: 100 * u };
      case 'brand_gold': return { w: 368 * u, h: 146 * u };
      case 'small_time': return { w: 376 * u, h: 86 * u };
      case 'custom_title': return { w: 346 * u, h: 126 * u };
      case 'strive': return { w: 334 * u, h: 158 * u };
      case 'grid_mgmt': return { w: 336 * u, h: 154 * u };
      case 'power_grid': return { w: 372 * u, h: 138 * u };
      case 'digital_clock': return { w: 336 * u, h: 148 * u };
      case 'pure_date': return { w: 296 * u, h: 118 * u };
      case 'date_loc': return { w: 348 * u, h: 92 * u };
      case 'daily_mood': return { w: 268 * u, h: 142 * u };
      case 'calendar': return { w: 290 * u, h: 124 * u };
      case 'baby_age': return { w: 340 * u, h: 96 * u };
      case 'baby_days': return { w: 348 * u, h: 116 * u };
      case 'baby_growth': return { w: 312 * u, h: 158 * u };
      case 'baby_diary': return { w: 296 * u, h: 158 * u };
      default: return null;
    }
  }

  function renderPackTemplate(tplId, c, u, p, b, dateObj) {
    const w = b.w;
    const h = b.h;
    const dotDate = getDotDate(p);
    const hm = getHm(p);
    const loc = state.location || '北京市朝阳区 · 建国门外大街';
    const rows = parseRows();
    const coordParts = extractLatLng();

    switch (tplId) {
      // 2. 考勤打卡（黄底打卡 + 白底蓝字时间 + 左侧黄竖线 + 时间地点不可修改）
      case 'attendance': {
        clearShadow(c);
        // 顶部黄白双拼胶囊
        roundRect(c, 0, 0, 212 * u, 48 * u, 8 * u);
        c.fillStyle = '#ffffff';
        c.fill();
        c.save();
        roundRect(c, 0, 0, 212 * u, 48 * u, 8 * u);
        c.clip();
        c.fillStyle = '#f6c142';
        c.fillRect(0, 0, 86 * u, 48 * u);
        c.restore();

        c.fillStyle = '#1f2937';
        c.font = `900 ${Math.round(28 * u)}px ${FONT_SANS}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('打卡', 43 * u, 25 * u);

        c.fillStyle = '#1d4ed8';
        c.font = `700 ${Math.round(35 * u)}px ${FONT_DIN}`;
        c.fillText(hm, 149 * u, 25 * u);
        c.textAlign = 'left';

        // 左侧黄竖线
        c.fillStyle = '#f6c142';
        roundRect(c, 2 * u, 58 * u, 5 * u, 58 * u, 2.5 * u);
        c.fill();

        // 深灰半透「时间地点不可修改」条
        roundRect(c, 16 * u, 58 * u, 232 * u, 28 * u, 5 * u);
        c.fillStyle = 'rgba(15, 23, 42, 0.56)';
        c.fill();
        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(17 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'middle';
        c.fillText('时间地点不可修改', 26 * u, 72 * u);

        // 日期 + 星期
        setShadow(c, u);
        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(20 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText(`${dotDate}  ${p.wk}`, 16 * u, 94 * u);
        clearShadow(c);
        return true;
      }

      // 3. 工程水印（蓝顶「● 工程记录」+ 白色内容卡）
      case 'engineering': {
        clearShadow(c);
        roundRect(c, 0, 0, w, h, 8 * u);
        c.fillStyle = 'rgba(255, 255, 255, 0.94)';
        c.fill();
        c.save();
        roundRect(c, 0, 0, w, h, 8 * u);
        c.clip();
        c.fillStyle = '#2563eb';
        c.fillRect(0, 0, w, 40 * u);
        c.restore();

        c.fillStyle = '#facc15';
        c.beginPath();
        c.arc(20 * u, 20 * u, 4.5 * u, 0, Math.PI * 2);
        c.fill();

        c.fillStyle = '#ffffff';
        c.font = `800 ${Math.round(21 * u)}px ${FONT_SANS}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('工程记录', w / 2, 20 * u);
        c.textAlign = 'left';

        const engRows = rows.length ? rows.slice(0, 4).map((r) => `${r.k}：${r.v}`) : [`施工内容：${state.title}`];
        c.fillStyle = '#111827';
        c.font = `700 ${Math.round(16 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'top';
        let ey = 52 * u;
        engRows.forEach((line) => {
          c.fillText(clipText(c, line, w - 24 * u), 12 * u, ey);
          ey += 26 * u;
        });
        c.fillText(`拍摄时间：${dotDate} ${hm}`, 12 * u, ey + 2 * u);
        c.fillStyle = '#334155';
        c.font = `600 ${Math.round(14.5 * u)}px ${FONT_SANS}`;
        c.fillText(clipText(c, `经纬度：${coordParts.lat} ${coordParts.lng} · ${state.weather}`, w - 24 * u), 12 * u, ey + 30 * u);
        return true;
      }

      // 4. 自定义水印（顶部自定义标题 + 黄竖线 + 深底经纬条 + 日期地点）
      case 'custom_bar': {
        setShadow(c, u);
        c.fillStyle = '#ffffff';
        c.font = `800 ${Math.round(24 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText(clipText(c, state.title || '自定义标题...', w - 8 * u), 0, 0);

        clearShadow(c);
        c.fillStyle = '#f6c142';
        roundRect(c, 2 * u, 36 * u, 4.5 * u, 92 * u, 2.2 * u);
        c.fill();

        roundRect(c, 15 * u, 36 * u, w - 20 * u, 30 * u, 5 * u);
        c.fillStyle = 'rgba(15, 23, 42, 0.56)';
        c.fill();
        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(15.5 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'middle';
        c.fillText(clipText(c, `${coordParts.lat} · ${state.weather} · ${coordParts.alt}`, w - 36 * u), 24 * u, 51 * u);

        setShadow(c, u);
        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(18.5 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText(`${dotDate}  ${hm}`, 16 * u, 74 * u);
        c.font = `500 ${Math.round(18 * u)}px ${FONT_SANS}`;
        c.fillText(clipText(c, loc, w - 20 * u), 16 * u, 102 * u);
        clearShadow(c);
        return true;
      }

      // 5. 执勤水印（蓝底卡片 + 黄白「执勤巡逻」+ 框「工作内容」+ 大白时间 + 红点地点）
      case 'duty': {
        clearShadow(c);
        roundRect(c, 0, 0, w, h, 10 * u);
        const grad = c.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, '#312e81');
        grad.addColorStop(1, '#2563eb');
        c.fillStyle = grad;
        c.fill();

        // 黄白「执勤巡逻」徽章
        roundRect(c, 12 * u, 12 * u, 158 * u, 40 * u, 7 * u);
        c.fillStyle = '#fef08a';
        c.fill();
        c.fillStyle = '#1e1b4b';
        c.font = `900 ${Math.round(25 * u)}px ${FONT_SANS}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('执勤巡逻', 91 * u, 33 * u);
        c.textAlign = 'left';

        // 右侧白框「工作内容」
        roundRect(c, 180 * u, 16 * u, w - 194 * u, 32 * u, 5 * u);
        c.strokeStyle = 'rgba(255,255,255,0.75)';
        c.lineWidth = 1.6 * u;
        c.stroke();
        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(15 * u)}px ${FONT_SANS}`;
        c.textAlign = 'center';
        c.fillText(clipText(c, state.person || '工作内容', w - 204 * u), 180 * u + (w - 194 * u) / 2, 32 * u);
        c.textAlign = 'left';

        // 白线分隔
        c.strokeStyle = 'rgba(255,255,255,0.28)';
        c.lineWidth = 1.2 * u;
        c.beginPath();
        c.moveTo(12 * u, 62 * u); c.lineTo(w - 12 * u, 62 * u);
        c.stroke();

        // 大白时间 + 中文日期
        c.fillStyle = '#ffffff';
        c.font = `700 ${Math.round(42 * u)}px ${FONT_DIN}`;
        c.textBaseline = 'top';
        c.fillText(hm, 14 * u, 68 * u);
        c.font = `600 ${Math.round(19 * u)}px ${FONT_SANS}`;
        c.fillText(`${p.y}年${p.mo}月${p.da}日`, 122 * u, 80 * u);

        // 红点地点
        c.fillStyle = '#ef4444';
        c.beginPath();
        c.arc(20 * u, 128 * u, 5 * u, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#ffffff';
        c.font = `500 ${Math.round(17 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'middle';
        c.fillText(clipText(c, loc, w - 42 * u), 32 * u, 128 * u);
        return true;
      }

      // 6. 秒表水印（黑色复古液晶七段电子表 + 双黄短横线文字）
      case 'stopwatch': {
        clearShadow(c);
        roundRect(c, 0, 0, w, 84 * u, 10 * u);
        c.fillStyle = 'rgba(17, 24, 39, 0.92)';
        c.fill();
        c.strokeStyle = 'rgba(255,255,255,0.18)';
        c.lineWidth = 1.4 * u;
        c.stroke();

        c.fillStyle = '#e5e7eb';
        c.font = `500 ${Math.round(14 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.textAlign = 'center';
        c.textBaseline = 'top';
        c.fillText(`${dotDate}  ${p.wk}`, w / 2, 7 * u);
        c.textAlign = 'left';

        // 真实 7 段液晶数字 HH:MM:SS
        drawSevenSegClock(c, `${p.h}:${p.m}:${p.s}`, 24 * u, 28 * u, 26 * u, 44 * u, 4.4 * u, '#f8fafc', 'rgba(255,255,255,0.08)');

        // 下方两条黄短线明细
        setShadow(c, u);
        c.fillStyle = '#facc15';
        roundRect(c, 10 * u, 100 * u, 16 * u, 5 * u, 2.5 * u); c.fill();
        roundRect(c, 10 * u, 124 * u, 16 * u, 5 * u, 2.5 * u); c.fill();
        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(16 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'middle';
        c.fillText(clipText(c, state.note || state.title || '自定义文字...', w - 40 * u), 34 * u, 103 * u);
        c.fillText(clipText(c, loc, w - 40 * u), 34 * u, 127 * u);
        clearShadow(c);
        return true;
      }

      // 7. 考勤打卡(地图)（左打卡黄标 + 地点日期 + 右圆角小地图）
      case 'attendance_map': {
        clearShadow(c);
        roundRect(c, 0, 4 * u, 198 * u, 44 * u, 7 * u);
        c.fillStyle = '#ffffff';
        c.fill();
        c.save();
        roundRect(c, 0, 4 * u, 198 * u, 44 * u, 7 * u);
        c.clip();
        c.fillStyle = '#f6c142';
        c.fillRect(0, 4 * u, 80 * u, 44 * u);
        c.restore();

        c.fillStyle = '#1f2937';
        c.font = `900 ${Math.round(25 * u)}px ${FONT_SANS}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('打卡', 40 * u, 26 * u);
        c.fillStyle = '#1d4ed8';
        c.font = `700 ${Math.round(33 * u)}px ${FONT_DIN}`;
        c.fillText(hm, 139 * u, 26 * u);
        c.textAlign = 'left';

        c.fillStyle = '#f6c142';
        roundRect(c, 2 * u, 58 * u, 4.5 * u, 52 * u, 2.2 * u);
        c.fill();

        setShadow(c, u);
        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(17 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText(clipText(c, loc, 250 * u), 14 * u, 58 * u);
        c.font = `600 ${Math.round(17.5 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.fillText(`${dotDate}  ${p.wk}`, 14 * u, 86 * u);
        clearShadow(c);

        drawMiniMap(c, w - 112 * u, 2 * u, 110 * u, 110 * u, u);
        return true;
      }

      // 8. 工作记录（深蓝顶栏「工作记录」+ 白色内容表）
      case 'work_record': {
        clearShadow(c);
        roundRect(c, 0, 0, w, h, 8 * u);
        c.fillStyle = 'rgba(255, 255, 255, 0.95)';
        c.fill();
        c.save();
        roundRect(c, 0, 0, w, h, 8 * u);
        c.clip();
        c.fillStyle = '#374a8a';
        c.fillRect(0, 0, w, 40 * u);
        c.restore();

        c.fillStyle = '#ffffff';
        c.font = `800 ${Math.round(21 * u)}px ${FONT_SANS}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('工作记录', w / 2, 20 * u);
        c.textAlign = 'left';

        const wrRows = rows.length
          ? rows.slice(0, 4).map((r) => `${r.k}：${r.v}`)
          : ['工作区域：现场作业区', `工作内容：${state.title}`];
        c.fillStyle = '#1f2937';
        c.font = `600 ${Math.round(16 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'top';
        let wy = 52 * u;
        wrRows.forEach((line) => {
          c.fillText(clipText(c, line, w - 24 * u), 14 * u, wy);
          wy += 28 * u;
        });
        c.fillText(`拍摄时间：${dotDate} ${hm}`, 14 * u, wy + 2 * u);
        return true;
      }

      // 9. 高亮水印（经典时间地点 + 底部亮黄黑字备注高亮条）
      case 'highlight': {
        setShadow(c, u);
        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(54 * u)}px ${FONT_DIN}`;
        c.textBaseline = 'top';
        c.fillText(hm, 0, 0);
        const tw = c.measureText(hm).width;

        clearShadow(c);
        c.fillStyle = '#f6c142';
        roundRect(c, tw + 10 * u, 6 * u, 4 * u, 44 * u, 2 * u);
        c.fill();

        setShadow(c, u);
        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(18 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.fillText(p.dateStr, tw + 24 * u, 6 * u);
        c.font = `500 ${Math.round(18 * u)}px ${FONT_SANS}`;
        c.fillText(`${p.wk}  ${state.weather}`, tw + 24 * u, 30 * u);

        c.font = `500 ${Math.round(18.5 * u)}px ${FONT_SANS}`;
        c.fillText(clipText(c, loc, w - 6 * u), 0, 62 * u);

        // 醒目高亮备注黄条
        clearShadow(c);
        roundRect(c, 0, 94 * u, w, 36 * u, 6 * u);
        c.fillStyle = 'rgba(246, 193, 66, 0.94)';
        c.fill();
        c.fillStyle = '#111827';
        c.font = `800 ${Math.round(17.5 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'middle';
        c.fillText(clipText(c, `备注：${state.note || state.title || '现场实拍已核验'}`, w - 20 * u), 10 * u, 112 * u);
        return true;
      }

      // 10. 工程水印-底栏横幅（白底宽卡 + 蓝色「工程记录」横带 + 双列时间/地点）
      case 'eng_banner': {
        clearShadow(c);
        roundRect(c, 0, 0, w, h, 6 * u);
        c.fillStyle = 'rgba(255, 255, 255, 0.95)';
        c.fill();
        c.save();
        roundRect(c, 0, 0, w, h, 6 * u);
        c.clip();
        c.fillStyle = '#2563eb';
        c.fillRect(0, 0, w, 36 * u);
        c.restore();

        c.fillStyle = '#ffffff';
        c.font = `800 ${Math.round(19 * u)}px ${FONT_SANS}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(`工程记录 · ${clipText(c, state.title, 220 * u)}`, w / 2, 18 * u);
        c.textAlign = 'left';

        c.strokeStyle = '#cbd5e1';
        c.lineWidth = 1.2 * u;
        c.beginPath();
        c.moveTo(w * 0.48, 44 * u); c.lineTo(w * 0.48, h - 10 * u);
        c.stroke();

        c.fillStyle = '#111827';
        c.font = `700 ${Math.round(15 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'middle';
        c.fillText(`拍摄时间：${dotDate} ${hm}`, 12 * u, 67 * u);
        c.fillText(clipText(c, `地点：${loc}`, w * 0.48 - 14 * u), w * 0.5, 67 * u);
        return true;
      }

      // 11. 物业水印（左白物业管理 + 右红高品质服务五星 + 下青绿底时段大时间）
      case 'property': {
        clearShadow(c);
        roundRect(c, 0, 0, w, h, 10 * u);
        c.fillStyle = '#0d9488';
        c.fill();
        c.save();
        roundRect(c, 0, 0, w, h, 10 * u);
        c.clip();

        // 顶部左白右红双拼
        c.fillStyle = '#ffffff';
        c.fillRect(0, 0, w * 0.54, 64 * u);
        c.fillStyle = '#dc2626';
        c.fillRect(w * 0.54, 0, w * 0.46, 64 * u);
        c.restore();

        c.fillStyle = '#1e293b';
        c.font = `900 ${Math.round(23 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText('物业管理', 14 * u, 10 * u);
        c.fillStyle = '#2563eb';
        c.font = `700 ${Math.round(12.5 * u)}px ${FONT_SANS}`;
        c.fillText('7×24 全天候守护', 14 * u, 40 * u);

        c.fillStyle = '#ffffff';
        c.font = `800 ${Math.round(19 * u)}px ${FONT_SANS}`;
        c.textAlign = 'center';
        c.fillText('高品质服务', w * 0.77, 13 * u);
        c.fillStyle = '#fde047';
        c.font = `700 ${Math.round(15 * u)}px ${FONT_SANS}`;
        c.fillText('★★★★★', w * 0.77, 39 * u);
        c.textAlign = 'left';

        // 青绿时段 + 大时间
        c.fillStyle = '#ffffff';
        c.font = `800 ${Math.round(30 * u)}px ${FONT_SANS}`;
        c.fillText(`${getPeriodLabel(p)}  |`, 18 * u, 74 * u);
        c.font = `700 ${Math.round(36 * u)}px ${FONT_DIN}`;
        c.fillText(hm, 138 * u, 71 * u);

        c.fillStyle = 'rgba(255,255,255,0.92)';
        c.font = `500 ${Math.round(15.5 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.fillText(`${p.dateStr}  ${p.wk}  ${state.weather}`, 18 * u, 120 * u);
        return true;
      }

      // 12. 自动识别车牌号（蓝底双白边中国标准车牌框 + 时间地点）
      case 'plate': {
        clearShadow(c);
        const pw = 292 * u;
        const ph = 72 * u;
        roundRect(c, 0, 0, pw, ph, 10 * u);
        c.fillStyle = '#1d4ed8';
        c.fill();
        roundRect(c, 4 * u, 4 * u, pw - 8 * u, ph - 8 * u, 7 * u);
        c.strokeStyle = '#ffffff';
        c.lineWidth = 2.6 * u;
        c.stroke();

        // 四个铆钉点
        c.fillStyle = '#ffffff';
        [56 * u, pw - 56 * u].forEach((rx) => {
          [13 * u, ph - 13 * u].forEach((ry) => {
            c.beginPath(); c.arc(rx, ry, 2.2 * u, 0, Math.PI * 2); c.fill();
          });
        });

        c.fillStyle = '#ffffff';
        c.font = `800 ${Math.round(36 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(state.plateNo || '京A·88888', pw / 2, ph / 2 + 1 * u);
        c.textAlign = 'left';

        setShadow(c, u);
        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(18 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText(`时间：${dotDate} ${hm}`, 4 * u, 84 * u);
        c.font = `500 ${Math.round(17.5 * u)}px ${FONT_SANS}`;
        c.fillText(clipText(c, `地点：${loc}`, w - 8 * u), 4 * u, 112 * u);
        clearShadow(c);
        return true;
      }

      // 13. 自动识别人数（深卡 + 扫描角框 + 黄字大数字 + 时间地点）
      case 'people_count': {
        clearShadow(c);
        roundRect(c, 0, 0, 276 * u, 72 * u, 10 * u);
        c.fillStyle = 'rgba(15, 23, 42, 0.72)';
        c.fill();
        c.strokeStyle = 'rgba(255,255,255,0.22)';
        c.lineWidth = 1.4 * u;
        c.stroke();

        // 顶部黄扫描框微图标
        c.strokeStyle = '#facc15';
        c.lineWidth = 2 * u;
        c.strokeRect(18 * u, 11 * u, 18 * u, 15 * u);
        c.fillStyle = '#e2e8f0';
        c.font = `600 ${Math.round(18 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'bottom';
        c.fillText('已识别到', 18 * u, 58 * u);

        c.fillStyle = '#facc15';
        c.font = `800 ${Math.round(48 * u)}px ${FONT_DIN}`;
        c.fillText(String(state.countVal || '15'), 102 * u, 60 * u);
        const nw = c.measureText(String(state.countVal || '15')).width;

        c.fillStyle = '#ffffff';
        c.font = `700 ${Math.round(22 * u)}px ${FONT_SANS}`;
        c.fillText('人', 108 * u + nw, 58 * u);

        setShadow(c, u);
        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(18 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText(`${dotDate}  ${hm}`, 4 * u, 84 * u);
        c.font = `500 ${Math.round(17.5 * u)}px ${FONT_SANS}`;
        c.fillText(clipText(c, loc, w - 8 * u), 4 * u, 112 * u);
        clearShadow(c);
        return true;
      }

      // 14. 环卫水印（红橙文明环卫顶条 + 橙底时段大时间 + 日期天气）
      case 'sanitation': {
        clearShadow(c);
        roundRect(c, 0, 0, w, h, 10 * u);
        const grad = c.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, '#ea580c');
        grad.addColorStop(1, '#f97316');
        c.fillStyle = grad;
        c.fill();
        c.save();
        roundRect(c, 0, 0, w, h, 10 * u);
        c.clip();
        c.fillStyle = '#ef4444';
        c.fillRect(0, 0, w, 46 * u);
        c.restore();

        c.fillStyle = '#fde047';
        c.font = `800 ${Math.round(17.5 * u)}px ${FONT_SANS}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('✦ 整洁环境卫生，共建人民城市', w / 2, 23 * u);
        c.textAlign = 'left';

        c.fillStyle = '#ffffff';
        c.font = `800 ${Math.round(32 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText(`${getPeriodLabel(p)}  |`, 22 * u, 60 * u);
        c.font = `700 ${Math.round(38 * u)}px ${FONT_DIN}`;
        c.fillText(hm, 146 * u, 57 * u);

        c.fillStyle = 'rgba(255,255,255,0.94)';
        c.font = `600 ${Math.round(16 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.fillText(`${p.dateStr}  ${p.wk}  ${state.weather}`, 22 * u, 114 * u);
        return true;
      }

      // 15. 自动数钢筋（蓝卡 + 绿标自动数钢筋 + 大支数 + 牌号规格白表 + 拍摄时间）
      case 'rebar_count': {
        clearShadow(c);
        roundRect(c, 0, 0, w, h, 10 * u);
        c.fillStyle = '#2563eb';
        c.fill();

        roundRect(c, 12 * u, 12 * u, 132 * u, 36 * u, 6 * u);
        c.fillStyle = '#22c55e';
        c.fill();
        c.fillStyle = '#ffffff';
        c.font = `800 ${Math.round(19 * u)}px ${FONT_SANS}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('自动数钢筋', 78 * u, 30 * u);
        c.textAlign = 'left';

        c.fillStyle = '#ffffff';
        c.font = `800 ${Math.round(42 * u)}px ${FONT_DIN}`;
        c.fillText(String(state.rebarCount || '100'), 156 * u, 32 * u);
        const rw = c.measureText(String(state.rebarCount || '100')).width;
        c.font = `700 ${Math.round(20 * u)}px ${FONT_SANS}`;
        c.fillText('支', 162 * u + rw, 35 * u);

        // 白色牌号/规格表
        roundRect(c, 10 * u, 58 * u, w - 20 * u, 64 * u, 6 * u);
        c.fillStyle = '#ffffff';
        c.fill();
        c.strokeStyle = '#e2e8f0';
        c.lineWidth = 1.2 * u;
        c.beginPath();
        c.moveTo(10 * u, 90 * u); c.lineTo(w - 10 * u, 90 * u);
        c.stroke();

        const r0 = rows[0] ? `${rows[0].k}：${rows[0].v}` : '牌  号：HRB400E';
        const r1 = rows[1] ? `${rows[1].k}：${rows[1].v}` : '规  格：Φ16 / 9m';
        c.fillStyle = '#1e293b';
        c.font = `600 ${Math.round(15 * u)}px ${FONT_SANS}`;
        c.fillText(clipText(c, r0, w - 36 * u), 20 * u, 74 * u);
        c.fillText(clipText(c, r1, w - 36 * u), 20 * u, 106 * u);

        c.fillStyle = 'rgba(255,255,255,0.94)';
        c.font = `600 ${Math.round(14.5 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.fillText(`拍摄时间：${dotDate} ${hm}`, 14 * u, 142 * u);
        return true;
      }

      // 16. 大时刻水印（居中超大纤细时间 + 亮黄冒号 + 日期星期 + 地点）
      case 'big_time': {
        setShadow(c, u, true);
        c.font = `500 ${Math.round(74 * u)}px ${FONT_DIN}`;
        c.textBaseline = 'top';
        const wh = c.measureText(p.h).width;
        const wm = c.measureText(p.m).width;
        const sep = 22 * u;
        const startX = (w - (wh + sep + wm)) / 2;

        c.fillStyle = '#ffffff';
        c.fillText(p.h, startX, 0);
        c.fillText(p.m, startX + wh + sep, 0);

        // 标志性亮黄冒号（独立路径防连线）
        const cx = startX + wh + sep / 2;
        c.fillStyle = '#facc15';
        c.beginPath(); c.arc(cx, 25 * u, 4.2 * u, 0, Math.PI * 2); c.fill();
        c.beginPath(); c.arc(cx, 48 * u, 4.2 * u, 0, Math.PI * 2); c.fill();

        c.fillStyle = '#ffffff';
        c.textAlign = 'center';
        c.font = `600 ${Math.round(21 * u)}px ${FONT_SANS}`;
        c.fillText(`${p.y}年${parseInt(p.mo, 10)}月${parseInt(p.da, 10)}日  ${p.wk}`, w / 2, 82 * u);
        c.font = `500 ${Math.round(17.5 * u)}px ${FONT_SANS}`;
        c.fillText(clipText(c, loc, w - 12 * u), w / 2, 114 * u);
        c.textAlign = 'left';
        clearShadow(c);
        return true;
      }

      // 17. 街道经纬水印（超大半透明「现场拍照」+ 经纬度 + 精确时间）
      case 'street_coord': {
        setShadow(c, u);
        c.fillStyle = 'rgba(255, 255, 255, 0.78)';
        c.font = `900 ${Math.round(52 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText('现场拍照', 0, 0);

        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(17.5 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.fillText(`经纬：${coordParts.lat}  ${coordParts.lng}`, 4 * u, 68 * u);
        c.fillText(`时间：${p.dateStr} ${p.hmsStr}`, 4 * u, 98 * u);
        clearShadow(c);
        return true;
      }

      // 18. 纯时间水印（左侧极简白色圆形时钟图标 + 右侧大时间 + 日期）
      case 'pure_time': {
        setShadow(c, u);
        drawClockIcon(c, 36 * u, 48 * u, 30 * u, '#ffffff', 4 * u);

        c.fillStyle = '#ffffff';
        c.font = `700 ${Math.round(44 * u)}px ${FONT_DIN}`;
        c.textBaseline = 'top';
        c.fillText(hm, 82 * u, 6 * u);

        c.font = `700 ${Math.round(28 * u)}px ${FONT_DIN}`;
        c.fillText(dotDate, 82 * u, 56 * u);
        clearShadow(c);
        return true;
      }

      // 19. 品牌水印（顶部「品牌宣传·防盗」+ 金色拉丝渐变横幅联系方式 + 时间地点）
      case 'brand_gold': {
        setShadow(c, u);
        c.fillStyle = '#ffffff';
        c.font = `800 ${Math.round(24 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText(`${state.badgeBrand || '品牌宣传'} · 防盗`, 6 * u, 0);

        clearShadow(c);
        roundRect(c, 0, 36 * u, w, 40 * u, 6 * u);
        const gold = c.createLinearGradient(0, 36 * u, w, 76 * u);
        gold.addColorStop(0, '#a16207');
        gold.addColorStop(0.35, '#facc15');
        gold.addColorStop(0.65, '#fef08a');
        gold.addColorStop(1, '#b45309');
        c.fillStyle = gold;
        c.fill();

        c.fillStyle = '#1c1917';
        c.font = `800 ${Math.round(18.5 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'middle';
        c.fillText(clipText(c, `联系方式：${state.contactPhone || '186****8888'}`, w - 28 * u), 14 * u, 56 * u);

        setShadow(c, u);
        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(16.5 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText(`时间：${dotDate} ${hm}`, 6 * u, 88 * u);
        c.font = `500 ${Math.round(16.5 * u)}px ${FONT_SANS}`;
        c.fillText(clipText(c, `地点：${loc}`, w - 12 * u), 6 * u, 114 * u);
        clearShadow(c);
        return true;
      }

      // 20. 小时刻水印（左大白时间 + 下短黄线 + 右侧两行日期地点）
      case 'small_time': {
        setShadow(c, u);
        c.fillStyle = '#ffffff';
        c.font = `700 ${Math.round(52 * u)}px ${FONT_DIN}`;
        c.textBaseline = 'top';
        c.fillText(hm, 0, 4 * u);
        const tw = c.measureText(hm).width;

        clearShadow(c);
        c.fillStyle = '#facc15';
        roundRect(c, tw * 0.35, 66 * u, tw * 0.55, 5 * u, 2.5 * u);
        c.fill();

        setShadow(c, u);
        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(19 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.fillText(`${p.mo}.${p.da}  ${p.wk}`, tw + 18 * u, 10 * u);
        c.font = `500 ${Math.round(17.5 * u)}px ${FONT_SANS}`;
        c.fillText(clipText(c, loc, w - tw - 22 * u), tw + 18 * u, 40 * u);
        clearShadow(c);
        return true;
      }

      // 21. 自定义标题（金色双引号自定义大标题 + 白色空心定位标 + 日期地点）
      case 'custom_title': {
        setShadow(c, u);
        c.fillStyle = '#facc15';
        c.font = `900 ${Math.round(32 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText('“', 0, -4 * u);

        c.fillStyle = '#ffffff';
        c.font = `800 ${Math.round(27 * u)}px ${FONT_SANS}`;
        const titleTxt = clipText(c, state.note || state.title || '自定义文字...', w - 58 * u);
        c.fillText(titleTxt, 26 * u, 4 * u);
        const tw = c.measureText(titleTxt).width;

        c.fillStyle = '#facc15';
        c.font = `900 ${Math.round(32 * u)}px ${FONT_SANS}`;
        c.fillText('”', 32 * u + tw, -4 * u);

        drawPinIcon(c, 22 * u, 74 * u, 14 * u, '#ffffff', true, 2.8 * u);

        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(19 * u)}px ${FONT_DIN}`;
        c.fillText(`${hm}   ${dotDate}`, 50 * u, 54 * u);
        c.font = `500 ${Math.round(18 * u)}px ${FONT_SANS}`;
        c.fillText(clipText(c, loc, w - 56 * u), 50 * u, 84 * u);
        clearShadow(c);
        return true;
      }

      // 22. 奋斗水印（顶黄字「奋斗」+ 单位名称 + 蓝底「努力工作」标 + 白底时间地点卡）
      case 'strive': {
        setShadow(c, u);
        c.fillStyle = '#facc15';
        c.font = `900 italic ${Math.round(38 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText('奋斗', 8 * u, 0);
        c.fillStyle = 'rgba(255,255,255,0.9)';
        c.font = `600 ${Math.round(16 * u)}px ${FONT_SANS}`;
        c.fillText(`|  ${clipText(c, state.person || '实干担当', 170 * u)}`, 104 * u, 16 * u);

        clearShadow(c);
        roundRect(c, 0, 48 * u, w, 106 * u, 8 * u);
        c.fillStyle = 'rgba(255, 255, 255, 0.95)';
        c.fill();
        c.save();
        roundRect(c, 0, 48 * u, w, 106 * u, 8 * u);
        c.clip();
        c.fillStyle = '#1d4ed8';
        c.fillRect(0, 48 * u, w, 38 * u);
        c.restore();

        c.fillStyle = '#ffffff';
        c.font = `800 ${Math.round(21 * u)}px ${FONT_SANS}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(clipText(c, state.note || '努力工作 · 不负韶华', w - 24 * u), w / 2, 67 * u);
        c.textAlign = 'left';

        c.fillStyle = '#1e293b';
        c.font = `600 ${Math.round(15.5 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText(`时间：${dotDate} ${hm}`, 14 * u, 96 * u);
        c.font = `500 ${Math.round(15.5 * u)}px ${FONT_SANS}`;
        c.fillText(clipText(c, `地点：${loc}`, w - 28 * u), 14 * u, 124 * u);
        return true;
      }

      // 23. 网格化管理（深蓝「★ 科学防控·齐心协力 / 健康监测」+ 白色网格员卡）
      case 'grid_mgmt': {
        clearShadow(c);
        roundRect(c, 0, 0, w, h, 8 * u);
        c.fillStyle = 'rgba(255, 255, 255, 0.95)';
        c.fill();
        c.save();
        roundRect(c, 0, 0, w, h, 8 * u);
        c.clip();
        c.fillStyle = '#1d4ed8';
        c.fillRect(0, 0, w, 86 * u);
        c.restore();

        c.fillStyle = '#fde047';
        c.font = `700 ${Math.round(13.5 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText('★ 科学管理 · 齐心协力', 14 * u, 10 * u);

        c.fillStyle = '#ffffff';
        c.font = `900 ${Math.round(28 * u)}px ${FONT_SANS}`;
        c.fillText(clipText(c, state.title || '网格巡查监测', w - 28 * u), 14 * u, 30 * u);
        c.font = `600 ${Math.round(14.5 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.fillText(`${dotDate}  ${p.wk}  ${hm}`, 14 * u, 64 * u);

        c.fillStyle = '#1e293b';
        c.font = `600 ${Math.round(15 * u)}px ${FONT_SANS}`;
        c.fillText(clipText(c, `工作纪实：${rows[0] ? rows[0].v : loc}`, w - 28 * u), 14 * u, 98 * u);
        c.fillText(clipText(c, `网格员：${state.person || '值班网格员'}`, w - 28 * u), 14 * u, 124 * u);
        return true;
      }

      // 24. 电网水印（国家电网规范白底双细线灰框卡片）
      case 'power_grid': {
        clearShadow(c);
        roundRect(c, 0, 0, w, h, 4 * u);
        c.fillStyle = 'rgba(255, 255, 255, 0.94)';
        c.fill();
        c.strokeStyle = '#64748b';
        c.lineWidth = 2 * u;
        c.stroke();

        c.strokeStyle = '#94a3b8';
        c.lineWidth = 1.2 * u;
        c.strokeRect(7 * u, 7 * u, w - 14 * u, h - 14 * u);

        c.fillStyle = '#0f172a';
        c.font = `700 ${Math.round(16.5 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText(clipText(c, `工程名称：${state.title || '变电站现场工程'}`, w - 32 * u), 18 * u, 22 * u);
        c.fillText(clipText(c, `施工部位：${rows[0] ? rows[0].v : loc}`, w - 32 * u), 18 * u, 58 * u);
        c.fillText(`拍摄时间：${dotDate} ${hm}`, 18 * u, 94 * u);
        return true;
      }

      // 25. 电子时钟水印（复古银灰边框 + 浅灰 LCD 液晶数码管 + 下方文字地点）
      case 'digital_clock': {
        clearShadow(c);
        roundRect(c, 0, 0, w, 90 * u, 12 * u);
        c.fillStyle = '#94a3b8';
        c.fill();
        roundRect(c, 6 * u, 6 * u, w - 12 * u, 78 * u, 8 * u);
        c.fillStyle = '#d1d5db';
        c.fill();

        c.fillStyle = '#1f2937';
        c.font = `600 ${Math.round(13.5 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.textAlign = 'center';
        c.textBaseline = 'top';
        c.fillText(`${dotDate}  ${p.wk}`, w / 2, 10 * u);
        c.textAlign = 'left';

        drawSevenSegClock(c, `${p.h}:${p.m}:${p.s}`, 24 * u, 30 * u, 26 * u, 44 * u, 4.4 * u, '#1e293b', 'rgba(30,41,59,0.10)');

        setShadow(c, u);
        c.fillStyle = '#ffffff';
        c.font = `700 ${Math.round(16.5 * u)}px ${FONT_SANS}`;
        c.fillText(`“ ${clipText(c, state.note || state.title || '自定义文字...', w - 40 * u)} ”`, 6 * u, 98 * u);
        drawPinIcon(c, 14 * u, 133 * u, 6.5 * u, '#ffffff', false);
        c.font = `500 ${Math.round(15.5 * u)}px ${FONT_SANS}`;
        c.fillText(clipText(c, loc, w - 34 * u), 28 * u, 124 * u);
        clearShadow(c);
        return true;
      }

      // 26. 纯日期水印（左上右下黄色直角取景框 + 超大粗体月日与年份星期）
      case 'pure_date': {
        setShadow(c, u);
        // 左上 & 右下黄色直角装饰
        c.strokeStyle = '#facc15';
        c.lineWidth = 4.5 * u;
        c.lineCap = 'square';
        c.beginPath();
        c.moveTo(4 * u, 28 * u); c.lineTo(4 * u, 4 * u); c.lineTo(28 * u, 4 * u);
        c.moveTo(w - 28 * u, h - 4 * u); c.lineTo(w - 4 * u, h - 4 * u); c.lineTo(w - 4 * u, h - 28 * u);
        c.stroke();

        c.fillStyle = '#ffffff';
        c.textAlign = 'center';
        c.textBaseline = 'top';
        c.font = `900 ${Math.round(48 * u)}px ${FONT_SANS}`;
        c.fillText(`${parseInt(p.mo, 10)}月${parseInt(p.da, 10)}日`, w / 2, 16 * u);
        c.font = `800 ${Math.round(25 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.fillText(`${p.y}  ${p.wk}`, w / 2, 74 * u);
        c.textAlign = 'left';
        clearShadow(c);
        return true;
      }

      // 27. 日期地点水印（左黄色空心水滴定位标 + 右日期与地点）
      case 'date_loc': {
        setShadow(c, u);
        drawPinIcon(c, 26 * u, 44 * u, 19 * u, '#facc15', true, 3.6 * u);

        c.fillStyle = '#ffffff';
        c.font = `800 ${Math.round(36 * u)}px ${FONT_DIN}`;
        c.textBaseline = 'top';
        c.fillText(dotDate, 62 * u, 10 * u);

        c.font = `600 ${Math.round(20 * u)}px ${FONT_SANS}`;
        c.fillText(clipText(c, loc, w - 66 * u), 62 * u, 54 * u);
        clearShadow(c);
        return true;
      }

      // 28. 每日心情水印（顶部手绘可爱黄色小太阳 + 居中星期 + 细线 + 日期时间）
      case 'daily_mood': {
        setShadow(c, u);
        drawSunIcon(c, w / 2, 34 * u, 18 * u, '#facc15', false, 3.2 * u);

        c.fillStyle = '#ffffff';
        c.textAlign = 'center';
        c.textBaseline = 'top';
        c.font = `800 ${Math.round(28 * u)}px ${FONT_SANS}`;
        c.fillText(p.wk, w / 2, 74 * u);

        c.strokeStyle = 'rgba(255,255,255,0.68)';
        c.lineWidth = 1.6 * u;
        c.beginPath();
        c.moveTo(w * 0.22, 110 * u); c.lineTo(w * 0.78, 110 * u);
        c.stroke();

        c.font = `600 ${Math.round(16.5 * u)}px ${FONT_DIN}`;
        c.fillText(`${dotDate}  ${hm}`, w / 2, 118 * u);
        c.textAlign = 'left';
        clearShadow(c);
        return true;
      }

      // 29. 日历水印（红顶白底撕页台历 + 大红数字 + 农历干支）
      case 'calendar': {
        clearShadow(c);
        roundRect(c, 0, 0, w, h, 10 * u);
        c.fillStyle = '#ffffff';
        c.fill();
        c.save();
        roundRect(c, 0, 0, w, h, 10 * u);
        c.clip();
        c.fillStyle = '#dc2626';
        c.fillRect(0, 0, w, 34 * u);
        c.restore();

        c.fillStyle = '#ffffff';
        c.font = `700 ${Math.round(16.5 * u)}px ${FONT_SANS}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(`${p.y}年${parseInt(p.mo, 10)}月`, w / 2, 17 * u);
        c.textAlign = 'left';

        // 左大红日期数字
        c.fillStyle = '#dc2626';
        c.font = `800 ${Math.round(62 * u)}px ${FONT_DIN}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(p.da, 76 * u, 82 * u);

        // 竖分割线
        c.strokeStyle = '#fecaca';
        c.lineWidth = 1.6 * u;
        c.beginPath();
        c.moveTo(142 * u, 48 * u); c.lineTo(142 * u, h - 14 * u);
        c.stroke();

        // 右侧农历与星期
        const lunar = getLunarLabels(dateObj);
        c.textAlign = 'left';
        c.fillStyle = '#dc2626';
        c.font = `700 ${Math.round(21 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText(lunar.lunarMD, 158 * u, 50 * u);
        c.fillStyle = '#64748b';
        c.font = `600 ${Math.round(16 * u)}px ${FONT_SANS}`;
        c.fillText(`${lunar.lunarYear} ${p.wk}`, 158 * u, 82 * u);
        return true;
      }

      // 30. 宝宝年龄水印（左侧笑脸小太阳 + 右侧宝贝月龄 + 日期）
      case 'baby_age': {
        setShadow(c, u);
        drawSunIcon(c, 34 * u, 46 * u, 20 * u, '#fde047', true, 2.8 * u);

        c.fillStyle = '#ffffff';
        c.font = `800 ${Math.round(30 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText(clipText(c, state.babyName || '宝贝 · 3个月', w - 82 * u), 76 * u, 10 * u);

        c.font = `600 ${Math.round(21 * u)}px ${FONT_DIN}`;
        c.fillText(dotDate, 76 * u, 54 * u);
        clearShadow(c);
        return true;
      }

      // 31. 宝宝出生天数（左上金色小皇冠 + 宝贝出生第N天 + 日期）
      case 'baby_days': {
        setShadow(c, u);
        drawCrownIcon(c, 6 * u, 4 * u, 36 * u, 24 * u, '#facc15');

        c.fillStyle = '#ffffff';
        c.font = `800 ${Math.round(29 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText(clipText(c, `宝贝 · 出生第${state.babyDays || '100'}天`, w - 32 * u), 24 * u, 30 * u);

        c.font = `700 ${Math.round(22 * u)}px ${FONT_DIN}`;
        c.fillText(dotDate, 24 * u, 74 * u);
        clearShadow(c);
        return true;
      }

      // 32. 宝宝成长记录（顶居中日期星期 + 大字宝贝月龄 + 磨砂成长卡片）
      case 'baby_growth': {
        setShadow(c, u);
        c.fillStyle = '#ffffff';
        c.textAlign = 'center';
        c.textBaseline = 'top';
        c.font = `600 ${Math.round(14.5 * u)}px ${FONT_DIN}, ${FONT_SANS}`;
        c.fillText(`${dotDate}  ${p.wk}`, w / 2, 0);

        c.font = `800 ${Math.round(28 * u)}px ${FONT_SANS}`;
        c.fillText(clipText(c, state.babyName || '宝贝 · 3个月', w - 16 * u), w / 2, 22 * u);
        c.textAlign = 'left';

        clearShadow(c);
        roundRect(c, 18 * u, 62 * u, w - 36 * u, 92 * u, 12 * u);
        c.fillStyle = 'rgba(255, 255, 255, 0.24)';
        c.fill();
        c.strokeStyle = 'rgba(255,255,255,0.45)';
        c.lineWidth = 1.2 * u;
        c.stroke();

        c.fillStyle = '#ffffff';
        c.font = `600 ${Math.round(15 * u)}px ${FONT_SANS}`;
        c.fillText(`🌟 ${state.babyZodiac || '摩羯宝宝'}`, 34 * u, 74 * u);
        c.fillText(`☀️ ${state.weather}`, 34 * u, 100 * u);
        c.fillText(`✎ ${clipText(c, state.note || '记录成长的每一天', w - 82 * u)}`, 34 * u, 126 * u);
        return true;
      }

      // 33. 宝宝日记水印（顶居中黄贴纸「童年时光」+ 圆角便签卡）
      case 'baby_diary': {
        clearShadow(c);
        roundRect(c, 8 * u, 20 * u, w - 16 * u, h - 24 * u, 12 * u);
        c.fillStyle = 'rgba(241, 245, 249, 0.90)';
        c.fill();
        c.strokeStyle = 'rgba(255,255,255,0.9)';
        c.lineWidth = 1.5 * u;
        c.stroke();

        // 顶贴纸「童年时光」
        roundRect(c, w * 0.22, 0, w * 0.56, 36 * u, 8 * u);
        c.fillStyle = '#facc15';
        c.fill();
        c.fillStyle = '#1f2937';
        c.font = `900 ${Math.round(19 * u)}px ${FONT_SANS}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('童年时光', w / 2, 18 * u);
        c.textAlign = 'left';

        c.fillStyle = '#334155';
        c.font = `600 ${Math.round(15 * u)}px ${FONT_SANS}`;
        c.textBaseline = 'top';
        c.fillText(`👶 ${state.babyName || '宝贝 · 3个月'}`, 26 * u, 48 * u);
        c.fillText(`✨ ${state.babyZodiac || '摩羯宝宝'}`, 26 * u, 74 * u);
        c.fillText(`🌤 ${state.weather}`, 26 * u, 100 * u);
        c.fillText(`🕒 ${dotDate} ${hm}`, 26 * u, 126 * u);
        return true;
      }

      default:
        return false;
    }
  }

  YinjiApp.watermarkPack = {
    measurePackTemplate,
    renderPackTemplate
  };
})(window);
