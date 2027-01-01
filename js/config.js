(function (global) {
  'use strict';

  const YinjiApp = (global.YinjiApp = global.YinjiApp || {});

  // 当前前端版本元数据（每次热更新发布时由 scripts/bump-version.js 与 version.json 同步更新）
  YinjiApp.config = {
    APP_VERSION: '1.5.2',
    APP_BUILD: 2027010110,
    RELEASE_DATE: '2027-01-01',
    // 默认云端热更新托管域名（已自动绑定您的 GitHub Pages 热更新分发站）
    DEFAULT_HOT_UPDATE_URL: 'https://r1756781030-svg.github.io/yinji-camera-ota',
    CHECK_THROTTLE_MS: 30000,
    CHECK_TIMEOUT_MS: 4500,
    VIDEO_BITRATE_LIVE: 10000000,
    VIDEO_BITRATE_EXPORT: 12000000,
    AUDIO_BITRATE: 128000,
    STORAGE_KEYS: {
      PRESETS: 'yinji_wm_presets_v1',
      HOT_UPDATE_URL: 'yinji_hot_update_url_v1',
      DISMISSED_BUILD: 'yinji_dismissed_build_v1',
      LAST_CHECK_INFO: 'yinji_last_check_info_v1'
    },
    WEEKDAYS: ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'],
    TEMPLATES: [
      { id: 'classic', name: '经典时间地点', tag: '1:1 复刻', desc: '纤细 DIN 大时间 + 动态秒框 + 琥珀竖线' },
      { id: 'attendance', name: '考勤打卡', tag: '时间真实', desc: '蓝底顶栏卡片 + 打卡人 + 核验标' },
      { id: 'engineering', name: '工程作业表', tag: '多行自定义', desc: '表格记录单 + 标题栏 + 4~6行字段' },
      { id: 'survey', name: '经纬度勘察', tag: '卫星罗盘', desc: '坐标海拔 + 方位罗盘 + 微缩卫星网格' },
      { id: 'logistics', name: '物流巡检', tag: '站点专版', desc: '醒目站点条 + 班次明细 + 条码风' },
      { id: 'duty', name: '执勤取证', tag: '执法留档', desc: '红蓝执勤标头 + 编号留痕 + 坐标校验' },
      { id: 'minimal', name: '极简纯字', tag: '清爽无框', desc: '无背景色块 + 锐度微描边光学阴影' }
    ],
    POS_MAP: {
      tl: [0.04, 0.05], tc: [0.5, 0.05], tr: [0.96, 0.05],
      ml: [0.04, 0.5],  mc: [0.5, 0.5],  mr: [0.96, 0.5],
      bl: [0.04, 0.94], bc: [0.5, 0.94], br: [0.96, 0.94]
    }
  };

  YinjiApp.$ = (id) => document.getElementById(id);

  let toastTimer = null;
  YinjiApp.showToast = function showToast(msg, duration = 2400) {
    const t = YinjiApp.$('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), duration);
  };
})(window);
