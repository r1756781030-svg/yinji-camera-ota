(function (global) {
  'use strict';

  const YinjiApp = global.YinjiApp;
  const { $, showToast } = YinjiApp;
  const state = YinjiApp.state;
  const { TEMPLATES } = YinjiApp.config;

  const DB_NAME = 'RuiYinArchiveDB';
  const DB_VERSION = 1;
  const STORE_NAME = 'records';
  const MAX_ACTIVE = 40;
  const MAX_TRASH = 20;

  let dbPromise = null;
  let memoryFallback = [];
  let currentTab = 'active'; // active | trash

  function openDb() {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === 'undefined') {
      return Promise.resolve(null);
    }
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (ev) => {
          const db = ev.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            store.createIndex('createdAt', 'createdAt', { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return dbPromise;
  }

  function makeThumbFromDataUrl(dataUrl, maxEdge = 260) {
    return new Promise((resolve) => {
      if (!dataUrl || !String(dataUrl).startsWith('data:image/')) {
        resolve('');
        return;
      }
      const im = new Image();
      im.onload = () => {
        try {
          const r = Math.min(1, maxEdge / Math.max(im.width || 1, im.height || 1));
          const c = document.createElement('canvas');
          c.width = Math.max(40, Math.round(im.width * r));
          c.height = Math.max(40, Math.round(im.height * r));
          c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.72));
        } catch {
          resolve('');
        }
      };
      im.onerror = () => resolve('');
      im.src = dataUrl;
    });
  }

  function makeThumbFromBlob(blob, maxEdge = 260) {
    return new Promise((resolve) => {
      if (!blob || !String(blob.type || '').startsWith('image/')) {
        resolve('');
        return;
      }
      const reader = new FileReader();
      reader.onloadend = async () => {
        resolve(await makeThumbFromDataUrl(String(reader.result || ''), maxEdge));
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(blob);
    });
  }

  async function listAllRaw() {
    const db = await openDb();
    if (!db) return memoryFallback.slice().sort((a, b) => b.createdAt - a.createdAt);
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => {
          const arr = Array.isArray(req.result) ? req.result : [];
          arr.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
          resolve(arr);
        };
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  }

  async function putRecordRaw(rec) {
    const db = await openDb();
    if (!db) {
      memoryFallback = [rec, ...memoryFallback.filter((x) => x.id !== rec.id)];
      return;
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(rec);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async function deleteRecordRaw(id) {
    const db = await openDb();
    if (!db) {
      memoryFallback = memoryFallback.filter((x) => x.id !== id);
      return;
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async function pruneOverflow() {
    const all = await listAllRaw();
    const actives = all.filter((x) => !x.deleted);
    const trashes = all.filter((x) => x.deleted);
    for (let i = MAX_ACTIVE; i < actives.length; i++) {
      await deleteRecordRaw(actives[i].id);
    }
    for (let i = MAX_TRASH; i < trashes.length; i++) {
      await deleteRecordRaw(trashes[i].id);
    }
  }

  /**
   * 静默记录一次拍摄/导出档案（用于个人本地空间回看与参数复用）
   */
  async function addRecord(info = {}) {
    try {
      let thumb = info.thumbDataUrl || '';
      if (!thumb && info.blob) {
        thumb = await makeThumbFromBlob(info.blob, 260);
      } else if (thumb && thumb.length > 42000) {
        thumb = await makeThumbFromDataUrl(thumb, 260);
      }
      const tpl = TEMPLATES.find((t) => t.id === (info.template || state.template));
      const rec = {
        id: `ry_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        kind: info.kind || 'photo', // photo | video | collage | pdf | csv
        fileName: info.fileName || '水印记录',
        createdAt: Date.now(),
        template: info.template || state.template || 'classic',
        templateName: tpl ? tpl.name : (info.template || state.template || '时间地点天气'),
        location: info.location !== undefined ? info.location : (state.location || ''),
        weather: info.weather !== undefined ? info.weather : (state.weather || ''),
        person: info.person !== undefined ? info.person : (state.person || ''),
        title: info.title !== undefined ? info.title : (state.title || ''),
        note: info.note !== undefined ? info.note : (state.note || ''),
        coord: info.coord !== undefined ? info.coord : (state.coord || ''),
        thumb,
        deleted: false
      };
      await putRecordRaw(rec);
      await pruneOverflow();
      return rec;
    } catch {
      return null;
    }
  }

  async function softDelete(id) {
    const all = await listAllRaw();
    const rec = all.find((x) => x.id === id);
    if (!rec) return;
    rec.deleted = true;
    rec.deletedAt = Date.now();
    await putRecordRaw(rec);
  }

  async function restoreRecord(id) {
    const all = await listAllRaw();
    const rec = all.find((x) => x.id === id);
    if (!rec) return;
    rec.deleted = false;
    delete rec.deletedAt;
    await putRecordRaw(rec);
  }

  async function emptyTrash() {
    const all = await listAllRaw();
    const trashes = all.filter((x) => x.deleted);
    for (const item of trashes) {
      await deleteRecordRaw(item.id);
    }
  }

  function kindBadgeLabel(kind) {
    if (kind === 'video') return '🎬 视频';
    if (kind === 'collage') return '🧩 拼图';
    if (kind === 'pdf') return '📄 PDF';
    if (kind === 'csv') return '📊 台账';
    return '📸 照片';
  }

  function formatShortTime(ts) {
    const d = new Date(ts || Date.now());
    const p2 = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
  }

  async function renderArchiveModal() {
    const listEl = $('archiveList');
    if (!listEl) return;
    const all = await listAllRaw();
    const actives = all.filter((x) => !x.deleted);
    const trashes = all.filter((x) => x.deleted);

    const tabActive = $('tabArchiveActive');
    const tabTrash = $('tabArchiveTrash');
    const emptyBtn = $('btnEmptyArchiveTrash');
    if (tabActive) {
      tabActive.classList.toggle('active', currentTab === 'active');
      tabActive.textContent = `📸 个人空间 (${actives.length})`;
    }
    if (tabTrash) {
      tabTrash.classList.toggle('active', currentTab === 'trash');
      tabTrash.textContent = `🗑️ 最近删除 (${trashes.length})`;
    }
    if (emptyBtn) emptyBtn.style.display = currentTab === 'trash' && trashes.length ? 'inline-flex' : 'none';

    const items = currentTab === 'trash' ? trashes : actives;
    listEl.innerHTML = '';
    if (!items.length) {
      listEl.innerHTML = currentTab === 'trash'
        ? '<div class="archive-empty">最近删除回收站为空</div>'
        : '<div class="archive-empty">暂无拍摄档案，拍照/录像/导出后将自动在此留档，支持一键复用历史地点与模板</div>';
      return;
    }

    items.forEach((rec) => {
      const card = document.createElement('div');
      card.className = 'archive-card';

      const thumbBox = document.createElement('div');
      thumbBox.className = 'archive-thumb';
      if (rec.thumb) {
        const im = document.createElement('img');
        im.src = rec.thumb;
        im.alt = '';
        thumbBox.appendChild(im);
      } else {
        thumbBox.textContent = kindBadgeLabel(rec.kind).split(' ')[0];
      }

      const meta = document.createElement('div');
      meta.className = 'archive-meta';
      const top = document.createElement('div');
      top.className = 'archive-top';
      top.textContent = `${kindBadgeLabel(rec.kind)} · ${rec.templateName || rec.template}`;
      const locLine = document.createElement('div');
      locLine.className = 'archive-loc';
      locLine.textContent = `📍 ${rec.location || '未记录地点'}${rec.weather ? ' · ' + rec.weather : ''}`;
      const timeLine = document.createElement('div');
      timeLine.className = 'archive-time';
      timeLine.textContent = `${formatShortTime(rec.createdAt)} · ${rec.fileName}`;

      const ops = document.createElement('div');
      ops.className = 'archive-ops';

      if (currentTab === 'active') {
        const reuseBtn = document.createElement('button');
        reuseBtn.className = 'mini-btn';
        reuseBtn.style.background = 'var(--primary)';
        reuseBtn.textContent = '♻️ 复用地点与模板';
        reuseBtn.onclick = () => {
          state.template = rec.template || state.template;
          if (rec.location) state.location = rec.location;
          if (rec.weather) state.weather = rec.weather;
          if (rec.person) state.person = rec.person;
          if (rec.title) state.title = rec.title;
          state.note = rec.note || '';
          if (rec.coord) state.coord = rec.coord;
          if (YinjiApp.syncWatermarkFormFromState) YinjiApp.syncWatermarkFormFromState();
          if (YinjiApp.storage) YinjiApp.storage.saveWatermarkState(true);
          if ($('archiveModal')) $('archiveModal').classList.remove('show');
          showToast(`♻️ 已复用「${rec.templateName}」与地点配置`, 2200);
        };

        const delBtn = document.createElement('button');
        delBtn.className = 'mini-btn';
        delBtn.style.cssText = 'background:rgba(239,68,68,0.18);color:#fca5a5;';
        delBtn.textContent = '删除';
        delBtn.onclick = async () => {
          await softDelete(rec.id);
          renderArchiveModal();
          showToast('已移入最近删除回收站', 1500);
        };
        ops.appendChild(reuseBtn);
        ops.appendChild(delBtn);
      } else {
        const restoreBtn = document.createElement('button');
        restoreBtn.className = 'mini-btn';
        restoreBtn.style.cssText = 'background:rgba(34,197,94,0.22);color:#86efac;';
        restoreBtn.textContent = '↩ 恢复';
        restoreBtn.onclick = async () => {
          await restoreRecord(rec.id);
          renderArchiveModal();
          showToast('已恢复至个人空间', 1500);
        };

        const purgeBtn = document.createElement('button');
        purgeBtn.className = 'mini-btn';
        purgeBtn.style.cssText = 'background:rgba(239,68,68,0.2);color:#fca5a5;';
        purgeBtn.textContent = '彻底清除';
        purgeBtn.onclick = async () => {
          await deleteRecordRaw(rec.id);
          renderArchiveModal();
        };
        ops.appendChild(restoreBtn);
        ops.appendChild(purgeBtn);
      }

      meta.appendChild(top);
      meta.appendChild(locLine);
      meta.appendChild(timeLine);
      meta.appendChild(ops);

      card.appendChild(thumbBox);
      card.appendChild(meta);
      listEl.appendChild(card);
    });
  }

  function openArchiveModal() {
    currentTab = 'active';
    const m = $('archiveModal');
    if (m) m.classList.add('show');
    renderArchiveModal();
  }

  function init() {
    if ($('btnOpenArchiveFromSettings')) {
      $('btnOpenArchiveFromSettings').onclick = () => {
        if ($('settingsPage')) $('settingsPage').classList.remove('show');
        openArchiveModal();
      };
    }
    if ($('btnCloseArchive')) {
      $('btnCloseArchive').onclick = () => {
        if ($('archiveModal')) $('archiveModal').classList.remove('show');
      };
    }
    if ($('archiveModal')) {
      $('archiveModal').addEventListener('click', (e) => {
        if (e.target === $('archiveModal')) $('archiveModal').classList.remove('show');
      });
    }
    if ($('tabArchiveActive')) {
      $('tabArchiveActive').onclick = () => { currentTab = 'active'; renderArchiveModal(); };
    }
    if ($('tabArchiveTrash')) {
      $('tabArchiveTrash').onclick = () => { currentTab = 'trash'; renderArchiveModal(); };
    }
    if ($('btnEmptyArchiveTrash')) {
      $('btnEmptyArchiveTrash').onclick = async () => {
        await emptyTrash();
        renderArchiveModal();
        showToast('已清空最近删除回收站');
      };
    }
  }

  YinjiApp.archiveDB = {
    addRecord,
    listAllRaw,
    softDelete,
    restoreRecord,
    emptyTrash,
    openArchiveModal,
    renderArchiveModal,
    init
  };
})(window);
