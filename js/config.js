(function (global) {
  'use strict';

  const YinjiApp = (global.YinjiApp = global.YinjiApp || {});

  // 当前前端版本元数据（每次热更新发布时由 scripts/bump-version.js 与 version.json 同步更新）
  YinjiApp.config = {
    APP_VERSION: '2.9.4',
    APP_BUILD: 2027010203,
    RELEASE_DATE: '2027-01-02',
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
    TEMPLATE_CATEGORIES: [
      { id: 'all', name: '全部(35)' },
      { id: 'fav', name: '⭐ 收藏' },
      { id: 'general', name: '通用' },
      { id: 'work', name: '考勤打卡' },
      { id: 'engineering', name: '工程物业' },
      { id: 'industry', name: '执勤行业' },
      { id: 'time', name: '时刻日期' },
      { id: 'baby', name: '宝宝成长' }
    ],
    // 每套模板最核心的动态编辑字段映射（打开编辑页自动置顶突出，减少翻找）
    TEMPLATE_CORE_FIELDS: {
      classic: ['location', 'weather', 'note'],
      attendance: ['location', 'person'],
      attendance_map: ['location', 'person'],
      engineering: ['title', 'rowsText', 'coord', 'weather'],
      eng_banner: ['title', 'location'],
      work_record: ['rowsText', 'title'],
      custom_bar: ['title', 'coord', 'weather', 'location'],
      duty: ['person', 'location'],
      stopwatch: ['note', 'title', 'location'],
      highlight: ['location', 'weather', 'note'],
      property: ['weather', 'location'],
      plate: ['plateNo', 'location'],
      people_count: ['countVal', 'location'],
      sanitation: ['weather', 'location'],
      rebar_count: ['rebarCount', 'rowsText'],
      big_time: ['location'],
      street_coord: ['coord'],
      pure_time: ['note'],
      brand_gold: ['contactPhone', 'location'],
      small_time: ['location'],
      custom_title: ['note', 'title', 'location'],
      strive: ['person', 'note', 'location'],
      grid_mgmt: ['title', 'rowsText', 'person'],
      power_grid: ['title', 'rowsText'],
      digital_clock: ['note', 'title', 'location'],
      pure_date: ['note'],
      date_loc: ['location'],
      daily_mood: ['note'],
      calendar: ['note'],
      baby_age: ['babyName'],
      baby_days: ['babyDays'],
      baby_growth: ['babyName', 'babyZodiac', 'weather', 'note'],
      baby_diary: ['babyName', 'babyZodiac', 'weather'],
      survey: ['coord', 'location', 'title'],
      logistics: ['title', 'rowsText', 'location']
    },
    TEMPLATES: [
      { id: 'classic', name: '时间地点天气', cat: 'general', tag: '1:1原版', featured: false, desc: '纤细DIN大时间 + 走秒框 + 琥珀竖线' },
      { id: 'attendance', name: '考勤打卡', cat: 'work', tag: '不可修改', featured: false, desc: '黄底打卡胶囊 + 蓝字大时间 + 防篡改条' },
      { id: 'engineering', name: '工程水印', cat: 'engineering', tag: '工程记录', featured: false, desc: '蓝顶白卡工程记录表 + 经纬海拔方位角' },
      { id: 'custom_bar', name: '自定义水印', cat: 'general', tag: '自由标题', featured: false, desc: '自定义标题 + 黄竖线 + 经纬天气海拔条' },
      { id: 'duty', name: '执勤水印', cat: 'industry', tag: '执勤巡逻', featured: false, desc: '蓝底黄标执勤巡逻卡 + 工作内容 + 红点地点' },
      { id: 'stopwatch', name: '秒表水印', cat: 'time', tag: '电子表', featured: true, desc: '黑底液晶七段电子秒表 + 双黄标明细' },
      { id: 'attendance_map', name: '考勤打卡(地图)', cat: 'work', tag: '带微缩图', featured: false, desc: '打卡黄标 + 右侧定位小地图卡片' },
      { id: 'work_record', name: '工作记录', cat: 'work', tag: '表格清单', featured: true, desc: '深蓝顶栏工作记录单 + 区域/内容/时间' },
      { id: 'highlight', name: '高亮水印', cat: 'general', tag: '黄条醒目', featured: false, desc: '经典时间地点 + 底部亮黄高对比备注条' },
      { id: 'eng_banner', name: '工程水印-底栏', cat: 'engineering', tag: '通栏规范', featured: true, desc: '底部全宽白底工程记录横幅条' },
      { id: 'property', name: '物业水印', cat: 'engineering', tag: '品质服务', featured: false, desc: '7×24物业管理红白双标 + 青绿时段大时间' },
      { id: 'plate', name: '自动识别车牌号', cat: 'industry', tag: '车牌框', featured: false, desc: '标准中国蓝底白字车牌号框 + 时间地点' },
      { id: 'people_count', name: '自动识别人数', cat: 'industry', tag: '人数统计', featured: false, desc: '扫描框图标 + 醒目黄字识别人数统计' },
      { id: 'sanitation', name: '环卫水印', cat: 'industry', tag: '环卫保洁', featured: true, desc: '红橙文明环卫标语栏 + 橙底时段时间' },
      { id: 'rebar_count', name: '自动数钢筋', cat: 'engineering', tag: '智能计数', featured: false, desc: '绿标自动数钢筋支数 + 牌号规格表格' },
      { id: 'big_time', name: '大时刻水印', cat: 'time', tag: '居中大字', featured: true, desc: '居中超大纤细时间 + 黄冒号 + 日期地点' },
      { id: 'street_coord', name: '街道经纬水印', cat: 'engineering', tag: '现场拍照', featured: false, desc: '超大半透明「现场拍照」+ 经度纬度时间' },
      { id: 'pure_time', name: '纯时间水印', cat: 'time', tag: '极简时钟', featured: false, desc: '简洁白色时钟图标 + 大时间与日期' },
      { id: 'brand_gold', name: '品牌水印', cat: 'general', tag: '宣传防盗', featured: true, desc: '品牌宣传防盗 + 鎏金渐变联系方式横幅' },
      { id: 'small_time', name: '小时刻水印', cat: 'time', tag: '精致小巧', featured: false, desc: '左侧大时间黄底线 + 右侧日期地点双行' },
      { id: 'custom_title', name: '自定义标题', cat: 'general', tag: '双引号', featured: false, desc: '金色双引号自定义大标题 + 定位图标' },
      { id: 'strive', name: '奋斗水印', cat: 'work', tag: '团队励志', featured: true, desc: '黄字「奋斗」标 + 蓝底努力工作 + 白卡' },
      { id: 'grid_mgmt', name: '网格化管理', cat: 'industry', tag: '社区治理', featured: false, desc: '深蓝科学防控头 + 白色网格员工作纪实' },
      { id: 'power_grid', name: '电网水印', cat: 'engineering', tag: '国网规范', featured: true, desc: '白底双线边框电网工程施工记录规范牌' },
      { id: 'digital_clock', name: '电子时钟水印', cat: 'time', tag: 'LCD液晶', featured: false, desc: '复古银框浅灰LCD液晶电子时钟 + 地点' },
      { id: 'pure_date', name: '纯日期水印', cat: 'time', tag: '角框日期', featured: false, desc: '黄直角取景框 + 粗体月日与年份星期' },
      { id: 'date_loc', name: '日期地点水印', cat: 'time', tag: '定位标', featured: false, desc: '黄边定位水滴图标 + 日期与中文地点' },
      { id: 'daily_mood', name: '每日心情水印', cat: 'time', tag: '小太阳', featured: true, desc: '手绘可爱黄色小太阳 + 星期与日期时间' },
      { id: 'calendar', name: '日历水印', cat: 'time', tag: '农历台历', featured: false, desc: '红顶白底撕页台历 + 大号日期与农历' },
      { id: 'baby_age', name: '宝宝年龄水印', cat: 'baby', tag: '笑脸太阳', featured: true, desc: '可爱笑脸小太阳 + 宝贝月龄 + 记录日期' },
      { id: 'baby_days', name: '宝宝出生天数', cat: 'baby', tag: '小皇冠', featured: false, desc: '金色小皇冠 + 宝贝出生第N天 + 日期' },
      { id: 'baby_growth', name: '宝宝成长记录', cat: 'baby', tag: '成长卡', featured: true, desc: '居中宝贝月龄 + 磨砂成长星座天气卡片' },
      { id: 'baby_diary', name: '宝宝日记水印', cat: 'baby', tag: '童年时光', featured: false, desc: '黄贴纸「童年时光」+ 便签风宝宝成长日记' },
      { id: 'survey', name: '经纬度勘察', cat: 'engineering', tag: '卫星罗盘', featured: false, desc: '坐标海拔 + 方位罗盘 + 微缩卫星网格' },
      { id: 'logistics', name: '物流巡检', cat: 'industry', tag: '站点专版', featured: false, desc: '醒目站点条 + 班次明细 + 条码巡检' }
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
