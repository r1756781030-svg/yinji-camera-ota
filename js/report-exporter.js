(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;
  const { $, showToast } = YinjiApp;
  const state = YinjiApp.state;
  const { TEMPLATES } = YinjiApp.config;
  const { formatDateParts } = YinjiApp.time;
  const { drawWatermarkOnContext, roundRect } = YinjiApp.watermark;

  /**
   * 纯前端零依赖标准 PDF 1.4 二进制编码器
   * 将一组高清 A4 JPEG 字节数组直接装入标准 PDF 页面流，兼容微信/WPS/Adobe/系统预览器且零中文乱码。
   */
  function buildPdfFromJpegPages(pages) {
    const encoder = new TextEncoder();
    const chunks = [];
    let byteOffset = 0;

    function pushBytes(u8) {
      chunks.push(u8);
      byteOffset += u8.length;
    }
    function pushStr(str) {
      pushBytes(encoder.encode(str));
    }

    // PDF 文件头 + 二进制标识行
    pushStr('%PDF-1.4\n');
    pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    // 对象编号分配：
    // 1 = Catalog, 2 = Pages
    // 每页 3 个对象：Page(3 + i*3), Image XObject(4 + i*3), Content Stream(5 + i*3)
    const totalObjs = 2 + pages.length * 3;
    const offsets = new Array(totalObjs + 1).fill(0);

    function startObj(id) {
      offsets[id] = byteOffset;
      pushStr(`${id} 0 obj\n`);
    }

    // 1. Catalog
    startObj(1);
    pushStr('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    // 2. Pages
    const kidsRef = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
    startObj(2);
    pushStr(`<< /Type /Pages /Kids [${kidsRef}] /Count ${pages.length} >>\nendobj\n`);

    // 3..N 每页内容（标准 A4：595.28 x 841.89 pt）
    const pageW = 595.28;
    const pageH = 841.89;

    pages.forEach((pg, i) => {
      const pageObjId = 3 + i * 3;
      const imgObjId = 4 + i * 3;
      const contentObjId = 5 + i * 3;
      const imgName = `Im${i + 1}`;

      startObj(pageObjId);
      pushStr(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] ` +
        `/Resources << /XObject << /${imgName} ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
      );

      startObj(imgObjId);
      pushStr(
        `<< /Type /XObject /Subtype /Image /Width ${pg.width} /Height ${pg.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpegBytes.length} >>\nstream\n`
      );
      pushBytes(pg.jpegBytes);
      pushStr('\nendstream\nendobj\n');

      const streamCmd = `q\n${pageW.toFixed(2)} 0 0 ${pageH.toFixed(2)} 0 0 cm\n/${imgName} Do\nQ\n`;
      const streamBytes = encoder.encode(streamCmd);
      startObj(contentObjId);
      pushStr(`<< /Length ${streamBytes.length} >>\nstream\n`);
      pushBytes(streamBytes);
      pushStr('endstream\nendobj\n');
    });

    // 交叉引用表 xref
    const xrefPos = byteOffset;
    pushStr(`xref\n0 ${totalObjs + 1}\n`);
    pushStr('0000000000 65535 f \n');
    for (let id = 1; id <= totalObjs; id++) {
      const off = String(offsets[id]).padStart(10, '0');
      pushStr(`${off} 00000 n \n`);
    }

    pushStr(
      `trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`
    );

    const out = new Uint8Array(byteOffset);
    let pos = 0;
    for (const part of chunks) {
      out.set(part, pos);
      pos += part.length;
    }
    return new Blob([out], { type: 'application/pdf' });
  }

  function dataUrlToUint8Array(dataUrl) {
    const idx = dataUrl.indexOf(',');
    const b64 = idx > -1 ? dataUrl.slice(idx + 1) : dataUrl;
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  function wrapLines(ctx, text, maxW, maxLines) {
    const out = [];
    let cur = '';
    for (const ch of String(text || '')) {
      if (ch === '\n') {
        out.push(cur);
        cur = '';
        if (out.length >= maxLines) return out;
        continue;
      }
      if (cur && ctx.measureText(cur + ch).width > maxW) {
        out.push(cur);
        cur = ch;
        if (out.length >= maxLines) {
          out[out.length - 1] = out[out.length - 1].slice(0, -1) + '…';
          return out;
        }
      } else {
        cur += ch;
      }
    }
    if (cur && out.length < maxLines) out.push(cur);
    return out;
  }

  function drawContain(ctx, img, x, y, w, h, bg) {
    const ir = img.width / Math.max(1, img.height);
    const tr = w / Math.max(1, h);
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
    ctx.fillStyle = bg || '#f1f5f9';
    ctx.fillRect(x, y, w, h);
    ctx.drawImage(img, 0, 0, img.width, img.height, dx, dy, dw, dh);
  }

  function getActivePhotoSource() {
    if (state.photos && state.photos.length) {
      return { items: state.photos, alreadyWatermarked: false };
    }
    if (YinjiApp.collageStudio && YinjiApp.collageStudio.liveShots && YinjiApp.collageStudio.liveShots.length) {
      return { items: YinjiApp.collageStudio.liveShots, alreadyWatermarked: true };
    }
    return { items: [], alreadyWatermarked: false };
  }

  function renderSinglePhotoForReport(item, idx, alreadyWatermarked) {
    const batch = YinjiApp.batch;
    const dt = (!alreadyWatermarked && batch)
      ? batch.getPhotoDate(idx)
      : new Date(item.dateMs || item.lastModified || state.baseEpochMs);

    if (alreadyWatermarked) {
      return { canvas: item.img, date: dt };
    }

    const maxEdge = 1280;
    const r = Math.min(1, maxEdge / Math.max(item.img.width, item.img.height));
    const cw = Math.max(360, Math.round(item.img.width * r));
    const ch = Math.max(360, Math.round(item.img.height * r));

    // 若阶段三智能裁剪模块已激活，则按裁剪比例渲染
    if (YinjiApp.annotateStudio && typeof YinjiApp.annotateStudio.renderProcessedPhotoCanvas === 'function') {
      const processed = YinjiApp.annotateStudio.renderProcessedPhotoCanvas(item, idx, dt, maxEdge);
      if (processed) return { canvas: processed, date: dt };
    }

    const sub = document.createElement('canvas');
    sub.width = cw;
    sub.height = ch;
    const sc = sub.getContext('2d');
    sc.drawImage(item.img, 0, 0, cw, ch);
    if (!batch || batch.wmEnabled) drawWatermarkOnContext(sc, cw, ch, dt);
    if (batch && batch.textEnabled) batch.drawBatchTextOnContext(sc, cw, ch, idx, dt);
    return { canvas: sub, date: dt };
  }

  /**
   * 导出 A4 标准高清 PDF 巡检/工作汇报报告
   * perPage: 2 (大图) | 4 (标准四格) | 6 (紧凑六格)
   */
  async function exportPdfReport(perPage = 4) {
    const { items, alreadyWatermarked } = getActivePhotoSource();
    if (!items.length) {
      showToast('请先在「照片编辑」选图或用「边拍边拼」拍几张照片');
      return;
    }

    const modal = $('exportModal');
    modal.classList.add('show');
    $('exportTitle').textContent = '正在生成 A4 专业 PDF 巡检报告...';
    $('exportProgressArea').style.display = 'flex';
    $('exportResultArea').style.display = 'none';
    $('exportFill').style.width = '5%';
    $('exportPct').textContent = '5%';
    $('exportStatus').textContent = `正在排版 ${items.length} 张高清照片（每页 ${perPage} 图）...`;

    const A4W = 1190;
    const A4H = 1684;
    const padX = 58;
    const headerH = 168;
    const footerH = 62;
    const gap = 24;

    const titleText = ($('inpCollageTitle') && $('inpCollageTitle').value.trim()) || state.title || '现场巡检工作汇报';
    const firstDt = (!alreadyWatermarked && YinjiApp.batch)
      ? YinjiApp.batch.getPhotoDate(0)
      : new Date(items[0].dateMs || state.baseEpochMs);
    const firstDp = formatDateParts(firstDt);
    const totalPages = Math.ceil(items.length / perPage);
    const cols = perPage === 2 ? 1 : 2;
    const rows = Math.ceil(perPage / cols);
    const contentW = A4W - padX * 2;
    const contentH = A4H - headerH - footerH - 26;
    const cellW = Math.floor((contentW - gap * (cols - 1)) / cols);
    const cellH = Math.floor((contentH - gap * (rows - 1)) / rows);

    const pdfPages = [];
    let firstPageDataUrl = '';
    const batch = YinjiApp.batch;

    for (let p = 0; p < totalPages; p++) {
      const c = document.createElement('canvas');
      c.width = A4W;
      c.height = A4H;
      const ctx = c.getContext('2d');

      // 白底公文纸张背景
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, A4W, A4H);
      // 顶部商务蓝装饰色带
      ctx.fillStyle = '#1d4ed8';
      ctx.fillRect(0, 0, A4W, 14);

      // 页眉标题与元信息
      ctx.fillStyle = '#0f172a';
      ctx.font = '800 40px -apple-system, "PingFang SC", sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText(titleText, padX, 34);

      ctx.fillStyle = '#475569';
      ctx.font = '500 21px -apple-system, "PingFang SC", sans-serif';
      const metaLine1 = `汇报日期：${firstDp.dateStr} ${firstDp.wk}    记录人：${state.person || '值班记录'}    照片总数：${items.length} 张`;
      const metaLine2 = `作业地点：${state.location || '现场实拍'}    天气：${state.weather || '-'}`;
      ctx.fillText(metaLine1, padX, 90);
      ctx.fillText(metaLine2, padX, 122);

      // 分割线
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(padX, headerH - 8);
      ctx.lineTo(A4W - padX, headerH - 8);
      ctx.stroke();

      // 渲染本页照片卡片
      const sliceStart = p * perPage;
      const sliceEnd = Math.min(items.length, sliceStart + perPage);
      for (let k = sliceStart; k < sliceEnd; k++) {
        const localIdx = k - sliceStart;
        const col = localIdx % cols;
        const row = Math.floor(localIdx / cols);
        const x = padX + col * (cellW + gap);
        const y = headerH + 8 + row * (cellH + gap);

        // 卡片底框
        roundRect(ctx, x, y, cellW, cellH, 12);
        ctx.fillStyle = '#f8fafc';
        ctx.fill();
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 2;
        ctx.stroke();

        const captionH = 74;
        const imgBoxX = x + 10;
        const imgBoxY = y + 10;
        const imgBoxW = cellW - 20;
        const imgBoxH = cellH - captionH - 14;

        const rendered = renderSinglePhotoForReport(items[k], k, alreadyWatermarked);
        ctx.save();
        roundRect(ctx, imgBoxX, imgBoxY, imgBoxW, imgBoxH, 8);
        ctx.clip();
        drawContain(ctx, rendered.canvas, imgBoxX, imgBoxY, imgBoxW, imgBoxH, '#e2e8f0');
        ctx.restore();

        // 卡片底部序号 + 时间 + 备注说明
        const dp = formatDateParts(rendered.date);
        const capY = imgBoxY + imgBoxH + 10;
        roundRect(ctx, x + 12, capY, 68, 28, 14);
        ctx.fillStyle = '#2563eb';
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 16px -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`图 ${k + 1}`, x + 46, capY + 14);
        ctx.textAlign = 'left';

        ctx.fillStyle = '#0f172a';
        ctx.font = '700 19px "YinjiDIN", -apple-system, sans-serif';
        ctx.textBaseline = 'top';
        ctx.fillText(`${dp.dateStr} ${dp.h}:${dp.m}:${dp.s}`, x + 88, capY + 4);

        const itemNote = (!alreadyWatermarked && batch && batch.textEnabled)
          ? batch.getPhotoText(k, rendered.date)
          : (items[k].customText || items[k].note || state.note || items[k].location || state.location);
        ctx.fillStyle = '#475569';
        ctx.font = '500 17px -apple-system, "PingFang SC", sans-serif';
        const noteLine = wrapLines(ctx, itemNote, cellW - 24, 1)[0] || '';
        ctx.fillText(noteLine, x + 12, capY + 34);

        const pct = Math.min(92, Math.round(((k + 1) / items.length) * 85) + 5);
        $('exportFill').style.width = `${pct}%`;
        $('exportPct').textContent = `${pct}%`;
        $('exportStatus').textContent = `正在排版第 ${k + 1}/${items.length} 张照片（第 ${p + 1}/${totalPages} 页）...`;
        await new Promise((r) => setTimeout(r, 12));
      }

      // 页脚
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(padX, A4H - footerH);
      ctx.lineTo(A4W - padX, A4H - footerH);
      ctx.stroke();

      ctx.fillStyle = '#94a3b8';
      ctx.font = '500 17px -apple-system, "PingFang SC", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(`锐印相机 · 离线自动生成 · 防伪核验码 ${state.antiCode || ''}`, padX, A4H - footerH / 2);
      ctx.textAlign = 'right';
      ctx.fillText(`第 ${p + 1} / ${totalPages} 页`, A4W - padX, A4H - footerH / 2);
      ctx.textAlign = 'left';

      const dataUrl = c.toDataURL('image/jpeg', 0.90);
      if (p === 0) firstPageDataUrl = dataUrl;
      pdfPages.push({ width: A4W, height: A4H, jpegBytes: dataUrlToUint8Array(dataUrl) });
      // 主动回收 A4 大画布显存，避免 30~50 张长报告在低配安卓机 OOM
      c.width = 1;
      c.height = 1;
    }

    $('exportFill').style.width = '96%';
    $('exportPct').textContent = '96%';
    $('exportStatus').textContent = '正在封装标准 A4 PDF 文档流...';
    await new Promise((r) => setTimeout(r, 20));

    const pdfBlob = buildPdfFromJpegPages(pdfPages);
    const fname = `巡检报告_${firstDp.dateStr.replace(/-/g, '')}_${firstDp.h}${firstDp.m}_${items.length}图.pdf`;
    $('exportFill').style.width = '100%';
    $('exportPct').textContent = '100%';
    if (YinjiApp.archiveDB) {
      YinjiApp.archiveDB.addRecord({ kind: 'pdf', fileName: fname, thumbDataUrl: firstPageDataUrl });
    }

    if (YinjiApp.media && YinjiApp.media.openResultModal) {
      YinjiApp.media.openResultModal(
        'document',
        pdfBlob,
        fname,
        `📄 A4 PDF 巡检报告已生成（共 ${totalPages} 页 / ${items.length} 图）`,
        { previewDataUrl: firstPageDataUrl, docKind: 'PDF 报告' }
      );
    }
  }

  function csvEscape(val) {
    const s = String(val == null ? '' : val).replace(/\r\n/g, ' ').replace(/\n/g, ' ');
    if (/[",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  }

  /**
   * 导出带 UTF-8 BOM 的 Excel/CSV 水印台账明细表
   */
  function exportExcelCsv() {
    const { items, alreadyWatermarked } = getActivePhotoSource();
    if (!items.length) {
      showToast('请先选择照片或使用边拍边拼拍摄后再导出台账');
      return;
    }

    const batch = YinjiApp.batch;
    const tplObj = TEMPLATES.find((t) => t.id === state.template);
    const tplName = tplObj ? tplObj.name : state.template;

    const header = [
      '序号', '照片文件名', '拍摄日期', '拍摄时间', '星期',
      '拍摄地点', '天气温度', '经纬度/海拔', '打卡/拍摄人',
      '标题/项目名', '水印模板', '单图备注/叠加字', '防伪码'
    ];
    const rows = [header.map(csvEscape).join(',')];

    items.forEach((it, idx) => {
      const dt = (!alreadyWatermarked && batch)
        ? batch.getPhotoDate(idx)
        : new Date(it.dateMs || it.lastModified || state.baseEpochMs);
      const dp = formatDateParts(dt);
      const noteText = (!alreadyWatermarked && batch && batch.textEnabled)
        ? batch.getPhotoText(idx, dt)
        : (it.customText || it.note || state.note || '');
      const line = [
        idx + 1,
        it.name || `photo_${idx + 1}.jpg`,
        dp.dateStr,
        `${dp.h}:${dp.m}:${dp.s}`,
        dp.wk,
        it.location || state.location || '',
        state.weather || '',
        state.coord || '',
        state.person || '',
        state.title || '',
        tplName,
        noteText,
        state.antiCode || ''
      ];
      rows.push(line.map(csvEscape).join(','));
    });

    const csvContent = '\uFEFF' + rows.join('\r\n') + '\r\n';
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    const nowDp = formatDateParts(new Date());
    const fname = `水印台账_${nowDp.dateStr.replace(/-/g, '')}_${nowDp.h}${nowDp.m}_${items.length}条.csv`;
    if (YinjiApp.archiveDB) {
      YinjiApp.archiveDB.addRecord({ kind: 'csv', fileName: fname });
    }

    if (YinjiApp.media && YinjiApp.media.openResultModal) {
      YinjiApp.media.openResultModal(
        'document',
        blob,
        fname,
        `📊 Excel/CSV 水印台账已生成（共 ${items.length} 条记录）`,
        {
          docKind: 'Excel 台账 (CSV)',
          docSummary: `共 ${items.length} 条水印拍摄记录 · UTF-8 防乱码 · 支持 WPS / Excel 直接打开`
        }
      );
    }
  }

  YinjiApp.reportExporter = {
    exportPdfReport,
    exportExcelCsv,
    buildPdfFromJpegPages
  };
})(window);
