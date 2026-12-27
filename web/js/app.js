// CompactLab 前端主逻辑：视图切换、上传、压缩、结果展示
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const state = {
  view: 'lesson',
  kind: 'image',
  file: null,
  format: 'jpeg',
  goal: 'balanced',
  planMode: 'auto',
  planNote: '',
  result: null,
  benchmark: null,
  busy: false,
  progressTimer: null,
};

const KIND_CONFIG = {
  image: {
    label: '图片',
    accept: '.jpg,.jpeg,.png,.webp,.bmp,.tif,.tiff',
    formats: ['jpeg', 'png', 'webp'],
    dropTitle: '拖入图片',
  },
  audio: {
    label: '音频',
    accept: '.wav,.flac,.mp3,.ogg,.oga,.m4a,.aac',
    formats: ['mp3', 'flac', 'ogg', 'wav'],
    dropTitle: '拖入音频',
  },
  video: {
    label: '视频',
    accept: '.mp4,.mov,.mkv,.avi,.webm,.m4v',
    formats: ['h264', 'h265'],
    dropTitle: '拖入视频',
  },
};

const els = {
  serverStatus: $('#serverStatus'),
  statusText: $('#statusText'),
  cacheBtn: $('#cacheBtn'),
  dropzone: $('#dropzone'),
  dropTitle: $('#dropTitle'),
  dropHint: $('#dropHint'),
  dropSampleBtn: $('#dropSampleBtn'),
  fileInput: $('#fileInput'),
  sourceChip: $('#sourceChip'),
  fileName: $('#fileName'),
  fileMeta: $('#fileMeta'),
  clearBtn: $('#clearBtn'),
  sampleBtn: $('#sampleBtn'),
  preview: $('#preview'),
  imagePreview: $('#imagePreview'),
  previewImage: $('#previewImage'),
  controls: $('#controls'),
  goalBar: $('#goalBar'),
  planSummary: $('#planSummary'),
  planSpec: $('#planSpec'),
  planBadge: $('#planBadge'),
  planNote: $('#planNote'),
  advDetails: $('#advDetails'),
  formatPills: $('#formatPills'),
  paramArea: $('#paramArea'),
  abToolbar: $('#abToolbar'),
  abZoomIn: $('#abZoomIn'),
  abZoomOut: $('#abZoomOut'),
  abZoomReset: $('#abZoomReset'),
  startBtn: $('#startBtn'),
  downloadBtn: $('#downloadBtn'),
  panelScanBtn: $('#panelScanBtn'),
  progressArea: $('#progressArea'),
  progressLabel: $('#progressLabel'),
  progressPct: $('#progressPct'),
  progressFill: $('#progressFill'),
  abView: $('#abView'),
  audioView: $('#audioView'),
  videoView: $('#videoView'),
  abOriginal: $('#abOriginal'),
  abCompressed: $('#abCompressed'),
  abClip: $('#abClip'),
  abLine: $('#abLine'),
  abRange: $('#abRange'),
  audioOriginal: $('#audioOriginal'),
  audioCompressed: $('#audioCompressed'),
  audioOutBox: $('#audioOutBox'),
  waveCanvas: $('#waveCanvas'),
  videoOriginal: $('#videoOriginal'),
  videoCompressed: $('#videoCompressed'),
  videoOutBox: $('#videoOutBox'),
  videoNote: $('#videoNote'),
  statOriginal: $('#statOriginal'),
  statOutput: $('#statOutput'),
  statRatio: $('#statRatio'),
  statPsnr: $('#statPsnr'),
  statSsim: $('#statSsim'),
  statTime: $('#statTime'),
  statPsnrLabel: $('#statPsnrLabel'),
  statSsimLabel: $('#statSsimLabel'),
  statPsnrHelp: $('#statPsnrHelp'),
  statSsimHelp: $('#statSsimHelp'),
  statsStrip: $('#statsStrip'),
  helpPopover: $('#helpPopover'),
  toast: $('#toast'),
};

/* ---------------- 工具 ---------------- */

function formatSize(bytes) {
  if (bytes === null || bytes === undefined) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i += 1; }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[i]}`;
}

function formatDuration(sec) {
  if (!sec && sec !== 0) return '';
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return m > 0 ? `${m}分${r.toFixed(1)}秒` : `${r.toFixed(1)}秒`;
}

function toast(message) {
  els.toast.textContent = message;
  els.toast.classList.add('is-show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => els.toast.classList.remove('is-show'), 2400);
}

function notifyFileChange() {
  window.dispatchEvent(new CustomEvent('compactlab:filechange', {
    detail: { kind: state.kind, file: state.file },
  }));
}

/* ---------------- 服务状态 ---------------- */

async function checkHealth() {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) throw new Error('health');
    els.serverStatus.hidden = true;
    els.serverStatus.classList.add('is-ok');
    els.serverStatus.classList.remove('is-error');
    return true;
  } catch {
    els.serverStatus.hidden = false;
    els.serverStatus.classList.add('is-error');
    els.serverStatus.classList.remove('is-ok');
    els.serverStatus.title = '后端未连接';
    els.statusText.textContent = '离线';
    return false;
  }
}

async function clearCache() {
  if (state.busy) return;
  try {
    const keep = state.result && state.result.output_name ? state.result.output_name : '';
    const q = keep ? `?keep_output=${encodeURIComponent(keep)}` : '';
    const statsRes = await fetch(`/api/cache/stats${q}`);
    const stats = await statsRes.json();
    if (!statsRes.ok) throw new Error(stats.error || '读取缓存信息失败');
    if (!stats.count) {
      toast('当前没有可清理的历史缓存');
      return;
    }
    const ok = window.confirm(
      `清理 ${stats.count} 个历史缓存文件（共 ${formatSize(stats.bytes)}）？\n不会影响示例文件和当前正在查看的素材。`
    );
    if (!ok) return;
    const res = await fetch('/api/cache/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keep_output: keep || null }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '清理失败');
    toast(`已清理 ${data.deleted} 个缓存文件，释放 ${formatSize(data.freed_bytes)}`);
  } catch (err) {
    toast(err.message || '清理缓存失败');
  }
}

/* ---------------- 视图 ---------------- */

function setView(view) {
  state.view = view;
  if (view !== 'lesson') {
    const lv = $('#lessonVideo');
    if (lv && !lv.paused) lv.pause();
  }
  if (view !== 'lab') {
    [els.audioOriginal, els.audioCompressed, els.videoOriginal, els.videoCompressed].forEach((m) => {
      if (m && !m.paused) {
        try { m.pause(); } catch {}
      }
    });
  }
  $$('.tab').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.view === view));
  $$('.view').forEach((section) => { section.hidden = section.id !== `view-${view}`; });
  const content = $('.content');
  if (content) content.scrollTop = 0;
}

/* ---------------- 媒体类型 ---------------- */

function updateDropHint(kind) {
  if (!els.dropHint) return;
  els.dropHint.textContent = kind === 'image' ? '或点击选择 · 支持 Ctrl+V 粘贴截图' : '或点击选择本地文件';
}

function setKind(kind) {
  if (state.busy) return;
  state.kind = kind;
  state.file = null;
  state.result = null;
  state.goal = 'balanced';
  state.planMode = 'auto';

  $$('#kindPills .seg').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.kind === kind));
  els.dropTitle.textContent = KIND_CONFIG[kind].dropTitle;
  updateDropHint(kind);
  els.fileInput.accept = KIND_CONFIG[kind].accept;

  setStatLabels();
  resetPreview();
  applyGoal('balanced', { force: true });
  updateStartState();
  notifyFileChange();
}

/* ---------------- 文件 ---------------- */

function fileMetaText(file) {
  const info = file.info || {};
  const bits = [formatSize(file.size)];
  if (info.width && info.height) bits.push(`${info.width} × ${info.height}`);
  if (info.duration) bits.push(formatDuration(info.duration));
  if (info.sample_rate) bits.push(`${info.sample_rate} Hz`);
  return bits.join(' · ');
}

function renderFile() {
  const file = state.file;
  if (!file) {
    els.sourceChip.hidden = true;
    return;
  }
  els.sourceChip.hidden = false;
  els.statsStrip.hidden = false;
  els.fileName.textContent = file.name;
  els.fileMeta.textContent = fileMetaText(file);
  els.statOriginal.textContent = formatSize(file.size);
  showOriginalPreview(file);
}

function showOriginalPreview(file) {
  els.dropzone.hidden = true;
  els.preview.hidden = false;
  els.controls.hidden = false;

  els.imagePreview.hidden = true;
  els.abView.hidden = true;
  els.audioView.hidden = true;
  els.videoView.hidden = true;
  els.audioOutBox.hidden = true;
  els.videoOutBox.hidden = true;
  els.videoNote.hidden = true;

  if (file.kind === 'image') {
    els.imagePreview.hidden = false;
    els.previewImage.src = file.url;
  } else if (file.kind === 'audio') {
    els.audioView.hidden = false;
    els.audioOriginal.src = file.url;
    els.audioCompressed.removeAttribute('src');
    drawWaveform([], []);
  } else {
    els.videoView.hidden = false;
    els.videoOriginal.src = file.url;
    els.videoCompressed.removeAttribute('src');
    els.videoNote.hidden = true;
  }
}

function detectFileKind(file) {
  if (!file) return null;
  const name = (file.name || '').toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot) : '';
  if (ext) {
    for (const [k, cfg] of Object.entries(KIND_CONFIG)) {
      const allowed = cfg.accept.split(',').map((s) => s.trim().toLowerCase());
      if (allowed.includes(ext)) return k;
    }
  }
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  return null;
}

async function uploadFile(file) {
  if (!file || state.busy) return;
  const detectedKind = detectFileKind(file);
  if (!detectedKind) {
    toast('暂不支持该文件格式，请拖入常见图片、音频或视频文件');
    return;
  }
  setBusy(true, '正在读取文件…');
  try {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/upload', { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '上传失败');
    if (state.view !== 'lab') setView('lab');
    setExternalFile(data.file);
  } catch (err) {
    toast(err.message || '上传失败');
  } finally {
    setBusy(false);
  }
}

async function loadSample() {
  if (state.busy) return;
  els.sampleBtn.disabled = true;
  if (els.dropSampleBtn) els.dropSampleBtn.disabled = true;
  try {
    const res = await fetch(`/api/sample/${state.kind}`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '示例载入失败');
    setExternalFile(data.file);
  } catch (err) {
    toast(err.message || '示例载入失败');
  } finally {
    els.sampleBtn.disabled = false;
    if (els.dropSampleBtn) els.dropSampleBtn.disabled = false;
  }
}

function setExternalFile(file) {
  const kindChanged = state.kind !== file.kind;
  state.kind = file.kind;
  state.file = file;
  state.result = null;
  $$('#kindPills .seg').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.kind === file.kind));
  els.dropTitle.textContent = KIND_CONFIG[file.kind].dropTitle;
  updateDropHint(file.kind);
  els.fileInput.accept = KIND_CONFIG[file.kind].accept;
  setStatLabels();
  resetStats();
  if (kindChanged || state.planMode !== 'custom') {
    state.planMode = 'auto';
    applyGoal(kindChanged ? 'balanced' : (state.goal || 'balanced'), { force: true });
  } else {
    renderGoals();
    renderFormats();
    updatePlanSummary();
  }
  renderFile();
  updateStartState();
  notifyFileChange();
}

function clearFile() {
  if (state.busy) return;
  state.file = null;
  state.result = null;
  resetPreview();
  updateStartState();
  notifyFileChange();
}

/* ---------------- 参数 ---------------- */

const PARAM_DEFS = {
  jpeg: [
    { key: 'quality', label: '质量', type: 'range', min: 1, max: 100, value: 85, help: '数值越高画质越接近原图，体积也越大；日常常用 75–85' },
    { key: 'subsampling', label: '色度抽样', type: 'select', value: 2, help: '4:2:0 省体积适合照片；4:4:4 保留完整颜色，适合截图和彩色小字', options: [
      { value: 2, label: '4:2:0' }, { value: 1, label: '4:2:2' }, { value: 0, label: '4:4:4' },
    ] },
  ],
  png: [
    { key: 'compress_level', label: '压缩级别', type: 'range', min: 0, max: 9, value: 6, help: '只影响压缩耗力和体积，真彩模式下始终 100% 无损' },
    { key: 'palette_colors', label: '调色板', type: 'select', value: 0, help: '真彩为完全无损；限制颜色数可大幅瘦身但会引入有损误差', options: [
      { value: 0, label: '真彩' }, { value: 256, label: '256 色' }, { value: 128, label: '128 色' }, { value: 64, label: '64 色' },
    ] },
  ],
  webp: [
    { key: 'quality', label: '质量', type: 'range', min: 1, max: 100, value: 85, help: '有损模式控制画质；勾选无损后改为控制压缩力度' },
    { key: 'method', label: '强度', type: 'range', min: 0, max: 6, value: 4, help: '数值越高压缩越精细、体积略小，耗时也更长' },
    { key: 'lossless', label: '无损', type: 'check', value: false, help: '勾选后像素 100% 无损还原' },
  ],
  mp3: [
    { key: 'bitrate', label: '码率', type: 'select', value: 128, help: '码率越高保留的高频细节越多；128k 适合日常，320k 接近无损', options: [
      { value: 64, label: '64 kbps' }, { value: 96, label: '96 kbps' }, { value: 128, label: '128 kbps' },
      { value: 192, label: '192 kbps' }, { value: 320, label: '320 kbps' },
    ] },
  ],
  flac: [{ key: 'compression_level', label: '压缩级别', type: 'range', min: 0, max: 8, value: 5, help: '只影响编码耗时与体积，音质始终 100% 无损' }],
  ogg: [{ key: 'quality', label: '质量', type: 'range', min: 0, max: 10, value: 5, help: 'Vorbis 质量等级，数值越高音质越好、体积越大' }],
  wav: [],
  h264: [
    { key: 'crf', label: 'CRF', type: 'range', min: 0, max: 51, value: 28, help: '数值越小画质越高、体积越大；日常常用 23–28' },
    { key: 'preset', label: '预设', type: 'select', value: 'medium', help: '编码速度越慢（选“更小”），同画质下文件体积越小', options: [
      { value: 'veryfast', label: '快速' }, { value: 'medium', label: '均衡' }, { value: 'slow', label: '更小' },
    ] },
    { key: 'scale', label: '分辨率', type: 'select', value: 'original', help: '降低分辨率可显著缩小体积', options: [
      { value: 'original', label: '原始' }, { value: '1920', label: '1080p' }, { value: '1280', label: '720p' }, { value: '854', label: '480p' },
    ] },
  ],
  h265: [
    { key: 'crf', label: 'CRF', type: 'range', min: 0, max: 51, value: 30, help: '数值越小画质越高、体积越大；H.265 同画质比 H.264 更省体积' },
    { key: 'preset', label: '预设', type: 'select', value: 'medium', help: '编码速度越慢（选“更小”），同画质下文件体积越小', options: [
      { value: 'veryfast', label: '快速' }, { value: 'medium', label: '均衡' }, { value: 'slow', label: '更小' },
    ] },
    { key: 'scale', label: '分辨率', type: 'select', value: 'original', help: '降低分辨率可显著缩小体积', options: [
      { value: 'original', label: '原始' }, { value: '1920', label: '1080p' }, { value: '1280', label: '720p' }, { value: '854', label: '480p' },
    ] },
  ],
};

const GOAL_LIST = {
  image: [
    { key: 'compact', label: '尽量小' },
    { key: 'balanced', label: '均衡' },
    { key: 'high', label: '尽量清晰' },
    { key: 'lossless', label: '完全无损' },
  ],
  audio: [
    { key: 'compact', label: '尽量小' },
    { key: 'balanced', label: '均衡' },
    { key: 'high', label: '尽量清晰' },
    { key: 'lossless', label: '完全无损' },
  ],
  video: [
    { key: 'compact', label: '尽量小' },
    { key: 'balanced', label: '均衡' },
    { key: 'high', label: '尽量清晰' },
  ],
};

function resolveGoal(kind, goalKey, file) {
  if (kind === 'image') {
    const info = (file && file.info) || {};
    const mode = String(info.mode || '').toUpperCase();
    const srcFmt = String(info.format || '').toUpperCase();
    const hasAlpha = mode.includes('A') || mode === 'P';
    if (goalKey === 'compact') {
      return { format: 'jpeg', params: { quality: 45, subsampling: 2 }, note: '优先压小体积，适合快速预览与传输' };
    }
    if (goalKey === 'high') {
      return { format: 'jpeg', params: { quality: 95, subsampling: 0 }, note: '4:4:4 保留全部颜色细节，细字与边缘更锐利' };
    }
    if (goalKey === 'lossless') {
      return { format: 'png', params: { compress_level: 6, palette_colors: 0 }, note: '像素 100% 无损还原，体积通常较大' };
    }
    if (hasAlpha) {
      return { format: 'webp', params: { quality: 85, method: 4, lossless: false }, note: '检测到透明通道，自动选 WebP 保留透明' };
    }
    if (srcFmt === 'PNG') {
      return { format: 'jpeg', params: { quality: 85, subsampling: 0 }, note: '原图为 PNG，保留 4:4:4 避免文字或线条发糊' };
    }
    return { format: 'jpeg', params: { quality: 82, subsampling: 2 }, note: '常规照片，4:2:0 省体积且肉眼几乎无感' };
  }
  if (kind === 'audio') {
    if (goalKey === 'compact') return { format: 'mp3', params: { bitrate: 64 }, note: '语音清晰够用，文件体积最小' };
    if (goalKey === 'high') return { format: 'mp3', params: { bitrate: 320 }, note: '高码率有损，听感接近无损' };
    if (goalKey === 'lossless') return { format: 'flac', params: { compression_level: 5 }, note: '无损压缩，解码后与原音频逐点一致' };
    return { format: 'mp3', params: { bitrate: 128 }, note: '日常听感与文件体积较平衡' };
  }
  if (goalKey === 'compact') {
    return { format: 'h264', params: { crf: 34, preset: 'veryfast', scale: '854' }, note: '降至 480p 并提高 CRF，大幅缩小体积' };
  }
  if (goalKey === 'high') {
    return { format: 'h264', params: { crf: 18, preset: 'slow', scale: 'original' }, note: '低 CRF 保留更多动态与纹理细节' };
  }
  return { format: 'h264', params: { crf: 26, preset: 'medium', scale: 'original' }, note: '保持原分辨率，画质与体积较平衡' };
}

function formatNameLabel(fmt) {
  const f = String(fmt || '').toLowerCase();
  if (f === 'h264') return 'H.264';
  if (f === 'h265') return 'H.265';
  return f.toUpperCase();
}

function formatParamPart(fmt, key, value, allParams = {}) {
  const f = String(fmt || '').toLowerCase();
  if (f === 'jpeg') {
    if (key === 'quality') return `质量\u00A0${value}`;
    if (key === 'subsampling') {
      const map = { '0': '4:4:4', '1': '4:2:2', '2': '4:2:0' };
      return `色度\u00A0${map[String(value)] || value}`;
    }
  } else if (f === 'png') {
    if (key === 'compress_level') return `级别\u00A0${value}`;
    if (key === 'palette_colors') return Number(value) > 0 ? `${value}\u00A0色` : '真彩';
  } else if (f === 'webp') {
    if (key === 'quality') return `${allParams.lossless ? '力度' : '质量'}\u00A0${value}`;
    if (key === 'method') return `强度\u00A0${value}`;
    if (key === 'lossless') return value ? '无损' : '有损';
  } else if (f === 'mp3') {
    if (key === 'bitrate') return `${value}\u00A0kbps`;
  } else if (f === 'flac') {
    if (key === 'compression_level') return `级别\u00A0${value}`;
  } else if (f === 'ogg') {
    if (key === 'quality') return `质量\u00A0${value}`;
  } else if (f === 'h264' || f === 'h265') {
    if (key === 'crf') return `CRF\u00A0${value}`;
    if (key === 'preset') {
      const map = { veryfast: '快速', medium: '均衡', slow: '更小' };
      return `预设\u00A0${map[String(value)] || value}`;
    }
    if (key === 'scale') {
      const map = { original: '原分辨率', '1920': '1080p', '1280': '720p', '854': '480p' };
      return map[String(value)] || String(value);
    }
  }
  return `${key}\u00A0${value}`;
}

function describeActivePlan() {
  const params = currentParamValues();
  const defs = PARAM_DEFS[state.format] || [];
  const parts = [formatNameLabel(state.format)];
  if (!defs.length) {
    if (state.format === 'wav') parts.push('PCM 无压缩');
  } else {
    defs.forEach((def) => {
      parts.push(formatParamPart(state.format, def.key, params[def.key], params));
    });
  }
  return parts.join(' · ');
}

function updatePlanSummary() {
  if (!els.planSummary) return;
  els.planSpec.textContent = describeActivePlan();
  const badgeMap = { auto: '自动', custom: '自定义', ai: 'AI 托管' };
  els.planBadge.textContent = badgeMap[state.planMode] || '自动';
  els.planSummary.classList.toggle('is-ai', state.planMode === 'ai');
  els.planNote.textContent = state.planNote || '';
}

function renderGoals() {
  if (!els.goalBar) return;
  const list = GOAL_LIST[state.kind] || [];
  els.goalBar.classList.toggle('is-three', list.length === 3);
  els.goalBar.replaceChildren();
  list.forEach((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'goal-btn' + (state.planMode === 'auto' && state.goal === item.key ? ' is-active' : '');
    btn.dataset.goal = item.key;
    btn.textContent = item.label;
    els.goalBar.append(btn);
  });
}

let syncingParams = false;

function setParamInputs(values) {
  syncingParams = true;
  try {
    Object.entries(values || {}).forEach(([key, value]) => {
      if (key === 'action' || key === 'format') return;
      const input = els.paramArea.querySelector(`[data-key="${key}"]`);
      if (!input) return;
      if (input.type === 'checkbox') input.checked = Boolean(value);
      else input.value = value;
      input.dispatchEvent(new Event('input'));
    });
  } finally {
    syncingParams = false;
  }
}

function applyGoal(goalKey, opts = {}) {
  if (state.busy && !opts.force) return;
  const list = GOAL_LIST[state.kind] || [];
  const valid = list.some((g) => g.key === goalKey) ? goalKey : 'balanced';
  const plan = resolveGoal(state.kind, valid, state.file);
  state.goal = valid;
  state.planMode = 'auto';
  state.planNote = plan.note;
  state.format = plan.format;

  renderGoals();
  renderFormats();
  renderParams();
  setParamInputs(plan.params);
  updatePlanSummary();
}

function currentParamValues() {
  const values = {};
  els.paramArea.querySelectorAll('[data-key]').forEach((input) => {
    const key = input.dataset.key;
    if (input.type === 'checkbox') values[key] = input.checked;
    else if (input.type === 'range' || input.type === 'number') values[key] = Number(input.value);
    else values[key] = input.value;
  });
  return values;
}

function markCustomPlan() {
  state.goal = null;
  state.planMode = 'custom';
  state.planNote = '已手动调整专业参数';
  renderGoals();
  updatePlanSummary();
}

function renderFormats() {
  els.formatPills.replaceChildren();
  KIND_CONFIG[state.kind].formats.forEach((fmt) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pill' + (fmt === state.format ? ' is-active' : '');
    btn.textContent = fmt.toUpperCase();
    btn.addEventListener('click', () => {
      if (state.busy || state.format === fmt) return;
      state.format = fmt;
      renderFormats();
      renderParams();
      markCustomPlan();
    });
    els.formatPills.append(btn);
  });
}

function makeHelpButton(text) {
  const help = document.createElement('button');
  help.type = 'button';
  help.className = 'param-help';
  help.textContent = '?';
  help.dataset.tip = text;
  help.setAttribute('aria-label', '参数说明');
  return help;
}

function makeParamLabel(def) {
  const wrap = document.createElement('span');
  wrap.className = 'param-label-wrap';
  const label = document.createElement('span');
  label.className = 'control-label';
  label.textContent = def.label;
  wrap.append(label);
  if (def.help) {
    wrap.append(makeHelpButton(def.help));
  }
  return { wrap, label };
}

function renderParams() {
  const defs = PARAM_DEFS[state.format] || [];
  els.paramArea.replaceChildren();
  if (!defs.length) {
    const empty = document.createElement('p');
    empty.className = 'control-label';
    empty.textContent = '无需额外参数';
    els.paramArea.append(empty);
    return;
  }
  defs.forEach((def) => {
    if (def.type === 'range') {
      const row = document.createElement('div');
      row.className = 'param-row';
      const { wrap } = makeParamLabel(def);
      const input = document.createElement('input');
      input.type = 'range';
      input.min = def.min;
      input.max = def.max;
      input.value = def.value;
      input.dataset.key = def.key;
      const value = document.createElement('span');
      value.className = 'param-value';
      value.textContent = def.value;
      input.addEventListener('input', () => { value.textContent = input.value; });
      row.append(wrap, input, value);
      els.paramArea.append(row);
    } else if (def.type === 'select') {
      const row = document.createElement('div');
      row.className = 'param-row';
      const { wrap } = makeParamLabel(def);
      const select = document.createElement('select');
      select.dataset.key = def.key;
      def.options.forEach((opt) => {
        const option = document.createElement('option');
        option.value = opt.value;
        option.textContent = opt.label;
        if (String(opt.value) === String(def.value)) option.selected = true;
        select.append(option);
      });
      row.append(wrap, select);
      select.style.gridColumn = '2 / 4';
      els.paramArea.append(row);
    } else if (def.type === 'check') {
      const row = document.createElement('label');
      row.className = 'check-row';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.key = def.key;
      input.checked = !!def.value;
      const text = document.createElement('span');
      text.textContent = def.label;
      if (state.format === 'webp' && def.key === 'lossless') {
        const syncLosslessLabel = () => {
          const qInput = els.paramArea.querySelector('[data-key="quality"]');
          const qWrap = qInput && qInput.previousElementSibling;
          const qLabel = qWrap && qWrap.querySelector('.control-label');
          if (qLabel) {
            qLabel.textContent = input.checked ? '压缩力度' : '质量';
            qLabel.title = input.checked ? '无损模式下仅影响体积与耗时，画质始终 100% 无损' : '';
          }
        };
        input.addEventListener('change', syncLosslessLabel);
        input.addEventListener('input', syncLosslessLabel);
      }
      row.append(input, text);
      if (def.help) {
        row.append(makeHelpButton(def.help));
      }
      els.paramArea.append(row);
    }
  });
}

/* ---------------- 预览 ---------------- */

function resetStats() {
  els.statOutput.textContent = '—';
  els.statRatio.textContent = '—';
  els.statPsnr.textContent = '—';
  els.statSsim.textContent = '—';
  els.statTime.textContent = '—';
  if (els.downloadBtn) {
    els.downloadBtn.hidden = true;
    els.downloadBtn.removeAttribute('href');
  }
}

function resetPreview() {
  els.dropzone.hidden = false;
  els.preview.hidden = true;
  els.controls.hidden = true;
  els.sourceChip.hidden = true;
  els.statsStrip.hidden = true;
  els.imagePreview.hidden = true;
  els.abView.hidden = true;
  els.audioView.hidden = true;
  els.videoView.hidden = true;
  [els.audioOriginal, els.audioCompressed, els.videoOriginal, els.videoCompressed].forEach((m) => {
    if (m && !m.paused) {
      try { m.pause(); } catch {}
    }
  });
  els.previewImage.removeAttribute('src');
  els.abOriginal.removeAttribute('src');
  els.abCompressed.removeAttribute('src');
  els.audioOriginal.removeAttribute('src');
  els.audioCompressed.removeAttribute('src');
  els.videoOriginal.removeAttribute('src');
  els.videoCompressed.removeAttribute('src');
  els.abRange.value = 50;
  updateAb(50);
  resetAbZoom();
  els.statOriginal.textContent = '—';
  resetStats();
}

let abZoom = 1;
let abPanX = 0;
let abPanY = 0;

function clampAbPan() {
  if (abZoom <= 1) {
    abPanX = 0;
    abPanY = 0;
    return;
  }
  const rect = els.abView.getBoundingClientRect();
  const isSide = els.abView.classList.contains('is-side');
  const paneW = isSide ? rect.width / 2 : rect.width;
  const paneH = rect.height;
  const maxX = Math.max(0, ((abZoom - 1) * paneW) / 2);
  const maxY = Math.max(0, ((abZoom - 1) * paneH) / 2);
  abPanX = Math.max(-maxX, Math.min(maxX, abPanX));
  abPanY = Math.max(-maxY, Math.min(maxY, abPanY));
}

function applyAbTransform() {
  clampAbPan();
  const tf = abZoom > 1 ? `translate(${abPanX.toFixed(1)}px, ${abPanY.toFixed(1)}px) scale(${abZoom.toFixed(3)})` : '';
  els.abOriginal.style.transform = tf;
  els.abCompressed.style.transform = tf;
  els.abView.classList.toggle('is-zoomed', abZoom > 1);
  if (els.abZoomReset) els.abZoomReset.textContent = `${Math.round(abZoom * 100)}%`;
}

function resetAbZoom() {
  abZoom = 1;
  abPanX = 0;
  abPanY = 0;
  applyAbTransform();
}

function setAbZoom(nextZoom, clientX = null, clientY = null) {
  const clamped = Math.max(1, Math.min(6, nextZoom));
  if (clamped === 1) {
    resetAbZoom();
    return;
  }
  if (clientX !== null && clientY !== null) {
    const rect = els.abView.getBoundingClientRect();
    const isSide = els.abView.classList.contains('is-side');
    const inRight = isSide && (clientX - rect.left) > rect.width / 2;
    const cx = isSide
      ? (inRight ? rect.left + rect.width * 0.75 : rect.left + rect.width * 0.25)
      : (rect.left + rect.width / 2);
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const ratio = clamped / abZoom;
    abPanX = dx - (dx - abPanX) * ratio;
    abPanY = dy - (dy - abPanY) * ratio;
  }
  abZoom = clamped;
  applyAbTransform();
}

function updateAb(value) {
  els.abClip.style.clipPath = `inset(0 0 0 ${value}%)`;
  els.abLine.style.left = `${value}%`;
}

function showImagePreview(result) {
  els.imagePreview.hidden = true;
  els.audioView.hidden = true;
  els.videoView.hidden = true;
  els.abView.hidden = false;
  els.abOriginal.src = state.file.url;
  els.abCompressed.src = result.output_url;
  els.abRange.value = 50;
  updateAb(50);
  resetAbZoom();
}

function showAudioPreview(result) {
  els.imagePreview.hidden = true;
  els.abView.hidden = true;
  els.videoView.hidden = true;
  els.audioView.hidden = false;
  els.audioOutBox.hidden = false;
  els.audioOriginal.src = state.file.url;
  els.audioCompressed.src = result.output_url;
  drawWaveform(result.waveform || [], result.waveform_out || []);
}

function showVideoPreview(result) {
  els.imagePreview.hidden = true;
  els.abView.hidden = true;
  els.audioView.hidden = true;
  els.videoView.hidden = false;
  els.videoOutBox.hidden = false;
  els.videoOriginal.src = state.file.url;
  els.videoCompressed.src = result.output_url;
  const msg = result.note || (state.format === 'h265' ? 'H.265 播放需系统 HEVC 扩展支持' : '');
  els.videoNote.hidden = !msg;
  els.videoNote.textContent = msg;
}

function drawWaveform(points, pointsOut) {
  const canvas = els.waveCanvas;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#f2f1ec';
  ctx.fillRect(0, 0, w, h);
  if (!points.length) {
    ctx.fillStyle = '#888d96';
    ctx.font = '12px "Microsoft YaHei UI", Consolas, sans-serif';
    ctx.fillText('压缩后显示波形', 16, 26);
    return;
  }
  const mid = h / 2;
  ctx.strokeStyle = 'rgba(24, 26, 31, 0.07)';
  for (let i = 1; i < 8; i += 1) {
    const x = (i / 8) * w;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(w, mid); ctx.strokeStyle = 'rgba(24, 26, 31, 0.16)'; ctx.stroke();

  const drawSeries = (data, color, width) => {
    if (!data.length) return;
    ctx.beginPath();
    data.forEach((p, i) => {
      const x = (i / Math.max(1, data.length - 1)) * w;
      const y = mid - p * (h * 0.42);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    for (let i = data.length - 1; i >= 0; i -= 1) {
      const x = (i / Math.max(1, data.length - 1)) * w;
      const y = mid + data[i] * (h * 0.42);
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  };
  drawSeries(points, 'rgba(24, 26, 31, 0.36)', 1);
  drawSeries(pointsOut, 'rgba(196, 40, 50, 0.86)', 1.2);

  ctx.font = '11px "Microsoft YaHei UI", Consolas, sans-serif';
  ctx.fillStyle = '#5a5f68';
  ctx.fillText('● 原始', 12, 18);
  ctx.fillStyle = '#c42832';
  ctx.fillText('● 压缩后', 64, 18);
}

/* ---------------- 压缩 ---------------- */

function setBusy(busy, label) {
  state.busy = busy;
  els.startBtn.disabled = busy || !state.file;
  if (busy) {
    els.progressArea.hidden = false;
    els.progressLabel.textContent = label || '正在处理…';
    setProgress(0);
  } else {
    els.progressArea.hidden = true;
  }
  updateStartState();
}

function setProgress(value) {
  const pct = Math.max(0, Math.min(100, value));
  els.progressFill.style.width = `${pct}%`;
  els.progressPct.textContent = `${Math.round(pct)}%`;
}

function startElapsedProgress(label) {
  const started = performance.now();
  clearInterval(state.progressTimer);
  els.progressArea.classList.add('is-indeterminate');
  els.progressPct.textContent = '';
  const tick = () => {
    const seconds = (performance.now() - started) / 1000;
    els.progressLabel.textContent = `${label} ${seconds.toFixed(1)}s`;
  };
  tick();
  state.progressTimer = setInterval(tick, 200);
}

function stopElapsedProgress() {
  clearInterval(state.progressTimer);
  state.progressTimer = null;
  els.progressArea.classList.remove('is-indeterminate');
}

function updateStartState() {
  els.startBtn.disabled = state.busy || !state.file;
  els.startBtn.textContent = state.busy ? '处理中' : (state.result ? '重新压缩' : '压缩');
  if (els.panelScanBtn) els.panelScanBtn.disabled = state.busy || !state.file;
}

function setStatLabels() {
  if (state.kind === 'audio') {
    els.statPsnrLabel.textContent = 'SNR';
    els.statSsimLabel.textContent = '校验';
    if (els.statPsnrHelp) els.statPsnrHelp.dataset.tip = '信噪比（dB），数值越大音质越保真；一般 20 dB 以上听感较干净';
    if (els.statSsimHelp) els.statSsimHelp.dataset.tip = '无损表示解码后采样与原音频逐点一致；有损表示舍弃了人耳不敏感的频段';
  } else {
    els.statPsnrLabel.textContent = 'PSNR';
    els.statSsimLabel.textContent = 'SSIM';
    if (els.statPsnrHelp) els.statPsnrHelp.dataset.tip = '峰值信噪比（dB），数值越大越接近原图；40 dB 以上肉眼基本看不出差别';
    if (els.statSsimHelp) els.statSsimHelp.dataset.tip = '结构相似性（0–1），越接近 1 轮廓与质感越像原图；0.98 以上很稳';
  }
}

async function startCompression() {
  if (!state.file || state.busy) return;
  const params = currentParamValues();
  setBusy(true, state.kind === 'video' ? '正在编码视频…' : '正在压缩…');
  if (state.kind !== 'video') startElapsedProgress('正在压缩');
  try {
    if (state.kind === 'video') {
      return await runVideoJob(params);
    }
    const res = await fetch('/api/compress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_id: state.file.id, format: state.format, ...params }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '压缩失败');
    const result = data.result;
    state.result = result;
    stopElapsedProgress();
    setProgress(100);
    els.progressLabel.textContent = '完成';
    renderResult(result);
    return result;
  } catch (err) {
    stopElapsedProgress();
    els.progressArea.hidden = true;
    toast(err.message || '压缩失败');
    throw err;
  } finally {
    setBusy(false);
    updateStartState();
  }
}

async function runVideoJob(params) {
  const res = await fetch('/api/jobs/video', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_id: state.file.id, format: state.format, ...params }),
  });
  const created = await res.json();
  if (!res.ok) throw new Error(created.error || '无法创建视频任务');
  const jobId = created.job_id;
  const deadline = Date.now() + 10 * 60 * 1000;

  for (;;) {
    if (Date.now() > deadline) throw new Error('视频编码超时，请降低分辨率或缩短视频');
    await new Promise((r) => setTimeout(r, 260));
    const poll = await fetch(`/api/jobs/${jobId}`);
    const data = await poll.json();
    if (!poll.ok) throw new Error(data.error || '任务状态读取失败');
    if (data.status === 'running' || data.status === 'queued') {
      setProgress((data.progress || 0) * 100);
      els.progressLabel.textContent = `正在编码视频… ${Math.round((data.progress || 0) * 100)}%`;
      continue;
    }
    if (data.status === 'error') throw new Error(data.error || '视频编码失败');
    if (data.status === 'done') {
      setProgress(100);
      els.progressLabel.textContent = '完成';
      state.result = data.result;
      renderResult(data.result);
      return data.result;
    }
  }
}

function renderResult(result) {
  const change = result.ratio * 100;
  els.statOutput.textContent = formatSize(result.output_size);
  if (Math.abs(change) < 0.05) {
    els.statRatio.textContent = '0.0%';
  } else {
    els.statRatio.textContent = `${change > 0 ? '-' : '+'}${Math.abs(change).toFixed(1)}%`;
  }
  els.statRatio.title = '负值表示体积减少，正值表示体积增加';
  els.statTime.textContent = result.elapsed_ms ? `${Math.round(result.elapsed_ms)} ms` : '—';
  if (els.downloadBtn && result.output_url) {
    els.downloadBtn.href = result.output_url;
    els.downloadBtn.download = result.download_name || result.output_name || 'compressed';
    els.downloadBtn.hidden = false;
  }

  if (state.kind === 'audio') {
    els.statPsnr.textContent = result.snr === null || result.snr === undefined ? '无损' : `${Number(result.snr).toFixed(1)} dB`;
    els.statSsim.textContent = result.lossless ? '无损' : '有损';
    showAudioPreview(result);
  } else if (state.kind === 'video') {
    els.statPsnr.textContent = result.psnr === null || result.psnr === undefined ? '—' : `${Number(result.psnr).toFixed(2)} dB`;
    els.statSsim.textContent = result.ssim === null || result.ssim === undefined ? '—' : Number(result.ssim).toFixed(4);
    showVideoPreview(result);
  } else {
    els.statPsnr.textContent = result.psnr === null || result.psnr === undefined ? '无损' : `${Number(result.psnr).toFixed(2)} dB`;
    els.statSsim.textContent = result.ssim === null || result.ssim === undefined ? '1.0000' : Number(result.ssim).toFixed(4);
    showImagePreview(result);
  }
}

function applyActionParams(action, meta = {}) {
  if (!state.file) throw new Error('请先载入文件');
  if (!KIND_CONFIG[state.kind].formats.includes(action.format)) {
    throw new Error(`当前载入的是${KIND_CONFIG[state.kind].label}，不能输出 ${action.format}`);
  }
  const prevFormat = state.format;
  const sameFormat = prevFormat === action.format;
  const fixedSet = new Set(meta.fixedKeys || []);
  const actionKeys = new Set(
    Object.keys(action).filter((k) => k !== 'action' && k !== 'format')
  );

  if (!sameFormat) {
    state.format = action.format;
    renderFormats();
    renderParams();
  } else {
    renderFormats();
  }

  setParamInputs(action);

  const finalParams = currentParamValues();
  const defs = PARAM_DEFS[state.format] || [];
  const details = defs.map((def) => {
    const val = finalParams[def.key];
    let tag = '';
    if (fixedSet.has(def.key)) tag = '扫描固定';
    else if (!actionKeys.has(def.key)) tag = sameFormat ? '沿用' : '默认';
    return {
      key: def.key,
      text: formatParamPart(state.format, def.key, val, finalParams),
      tag,
    };
  });

  const tagged = details.filter((d) => d.tag).map((d) => `${d.text}（${d.tag}）`);
  const prefix = meta.source === 'benchmark' ? '扫描应用' : 'AI 指令';
  state.goal = null;
  state.planMode = 'ai';
  state.planNote = tagged.length ? `${prefix} · ${tagged.join('、')}` : (meta.source === 'benchmark' ? '来自扫描选档' : '由 AI 按指令设定');
  renderGoals();
  updatePlanSummary();

  if (meta.highlightStart && els.startBtn) {
    els.startBtn.classList.remove('is-attention');
    void els.startBtn.offsetWidth;
    els.startBtn.classList.add('is-attention');
  }

  return {
    format: state.format,
    formatLabel: formatNameLabel(state.format),
    params: finalParams,
    details,
    source: meta.source || 'chat',
  };
}

async function compressForAction(action, meta = {}) {
  const applied = applyActionParams(action, meta);
  const result = await startCompression();
  return { ...result, _applied: applied };
}

/* ---------------- 事件 ---------------- */

$$('.tab').forEach((btn) => btn.addEventListener('click', () => setView(btn.dataset.view)));
$$('[data-goto]').forEach((btn) => btn.addEventListener('click', () => {
  const targetView = btn.dataset.goto;
  const targetKind = btn.dataset.kind;
  const targetGoal = btn.dataset.goal;
  const targetFormat = btn.dataset.format;
  if (targetKind && KIND_CONFIG[targetKind] && !state.busy && state.kind !== targetKind) {
    setKind(targetKind);
  }
  if (targetGoal && !state.busy) {
    applyGoal(targetGoal);
  } else if (targetFormat && KIND_CONFIG[state.kind].formats.includes(targetFormat) && !state.busy) {
    state.format = targetFormat;
    renderFormats();
    renderParams();
    markCustomPlan();
  }
  setView(targetView);
  if (btn.dataset.openBench && window.CompactLabAI) {
    window.CompactLabAI.ask('帮我扫描所有档位并推荐最合适的参数');
  }
}));
$$('#kindPills .seg').forEach((btn) => btn.addEventListener('click', () => setKind(btn.dataset.kind)));
if (els.goalBar) {
  els.goalBar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-goal]');
    if (btn) applyGoal(btn.dataset.goal);
  });
}
els.paramArea.addEventListener('input', () => {
  if (!syncingParams) markCustomPlan();
});
els.paramArea.addEventListener('change', () => {
  if (!syncingParams) markCustomPlan();
});
if (els.abToolbar) {
  els.abToolbar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ab-mode]');
    if (!btn) return;
    const isSide = btn.dataset.abMode === 'side';
    els.abView.classList.toggle('is-side', isSide);
    els.abToolbar.querySelectorAll('.ab-mode-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
    applyAbTransform();
  });
}
if (els.abZoomIn) els.abZoomIn.addEventListener('click', () => setAbZoom(abZoom < 1.5 ? 1.5 : abZoom * 1.5));
if (els.abZoomOut) els.abZoomOut.addEventListener('click', () => setAbZoom(abZoom <= 1.25 ? 1 : abZoom / 1.5));
if (els.abZoomReset) els.abZoomReset.addEventListener('click', resetAbZoom);

if (els.dropSampleBtn) {
  els.dropSampleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    loadSample();
  });
}
if (els.cacheBtn) {
  els.cacheBtn.addEventListener('click', clearCache);
}

els.dropzone.addEventListener('click', (e) => {
  if (e.target.closest('button')) return;
  els.fileInput.click();
});
els.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); els.fileInput.click(); }
});
els.fileInput.addEventListener('change', () => {
  const file = els.fileInput.files[0];
  els.fileInput.value = '';
  uploadFile(file);
});
function hasDraggedFiles(e) {
  const dt = e.dataTransfer;
  if (!dt) return false;
  if (dt.types && Array.from(dt.types).includes('Files')) return true;
  if (dt.items && Array.from(dt.items).some((it) => it.kind === 'file')) return true;
  return Boolean(dt.files && dt.files.length > 0);
}

let dragDepth = 0;
function clearDragState() {
  dragDepth = 0;
  document.body.classList.remove('is-file-dragging');
  els.dropzone.classList.remove('is-dragover');
}

window.addEventListener('dragenter', (e) => {
  if (!hasDraggedFiles(e)) return;
  e.preventDefault();
  dragDepth += 1;
  els.dropzone.classList.add('is-dragover');
  if (els.dropzone.hidden || state.view !== 'lab') {
    document.body.classList.add('is-file-dragging');
  }
});

window.addEventListener('dragover', (e) => {
  if (!hasDraggedFiles(e)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  els.dropzone.classList.add('is-dragover');
  if (els.dropzone.hidden || state.view !== 'lab') {
    document.body.classList.add('is-file-dragging');
  }
});

window.addEventListener('dragleave', (e) => {
  if (dragDepth <= 0) return;
  dragDepth -= 1;
  if (dragDepth === 0 || (e.clientX <= 0 && e.clientY <= 0)) {
    clearDragState();
  }
});

window.addEventListener('drop', (e) => {
  if (!hasDraggedFiles(e)) return;
  e.preventDefault();
  clearDragState();
  const dt = e.dataTransfer;
  let file = dt && dt.files && dt.files[0];
  if (!file && dt && dt.items) {
    for (const item of dt.items) {
      if (item.kind === 'file') {
        file = item.getAsFile();
        if (file) break;
      }
    }
  }
  if (file) uploadFile(file);
});

window.addEventListener('dragend', clearDragState);
window.addEventListener('blur', clearDragState);

// 支持 Ctrl+V 直接粘贴剪贴板截图
window.addEventListener('paste', (e) => {
  if (state.busy) return;
  const items = e.clipboardData && e.clipboardData.items;
  if (!items) return;
  let imageFile = null;
  for (const item of items) {
    if (item.kind === 'file' && item.type && item.type.startsWith('image/')) {
      imageFile = item.getAsFile();
      break;
    }
  }
  if (!imageFile) return;
  e.preventDefault();
  const ext = (imageFile.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const rawName = imageFile.name && imageFile.name !== 'image.png' ? imageFile.name : `截图_${stamp}.${ext}`;
  const named = new File([imageFile], rawName, { type: imageFile.type || 'image/png' });
  if (state.view !== 'lab') setView('lab');
  if (state.kind !== 'image') setKind('image');
  uploadFile(named);
});

els.clearBtn.addEventListener('click', clearFile);
els.sampleBtn.addEventListener('click', loadSample);
els.startBtn.addEventListener('click', () => { startCompression().catch(() => {}); });
if (els.panelScanBtn) {
  els.panelScanBtn.addEventListener('click', () => {
    if (state.busy || !state.file || !window.CompactLabAI) return;
    window.CompactLabAI.scan();
  });
}
els.abRange.addEventListener('input', () => updateAb(Number(els.abRange.value)));

let abDragging = false;
let abPanning = false;
let abPanStartX = 0;
let abPanStartY = 0;
let abPanOrigX = 0;
let abPanOrigY = 0;

function updateAbFromClientX(clientX) {
  const rect = els.abView.getBoundingClientRect();
  if (!rect.width) return;
  const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
  els.abRange.value = String(Math.round(pct));
  updateAb(pct);
}
els.abView.addEventListener('wheel', (e) => {
  if (e.target.closest('.ab-toolbar')) return;
  e.preventDefault();
  const factor = e.deltaY < 0 ? 1.25 : 0.8;
  setAbZoom(abZoom * factor, e.clientX, e.clientY);
}, { passive: false });
els.abView.addEventListener('dblclick', (e) => {
  if (e.target.closest('.ab-toolbar')) return;
  resetAbZoom();
});
els.abView.addEventListener('contextmenu', (e) => {
  if (abZoom > 1) e.preventDefault();
});
els.abView.addEventListener('pointerdown', (e) => {
  if (e.target.closest('.ab-toolbar')) return;
  const isSide = els.abView.classList.contains('is-side');
  const wantsPan = abZoom > 1 && (isSide || e.button === 1 || e.button === 2 || e.shiftKey);
  if (wantsPan) {
    e.preventDefault();
    abPanning = true;
    abPanStartX = e.clientX;
    abPanStartY = e.clientY;
    abPanOrigX = abPanX;
    abPanOrigY = abPanY;
    els.abView.classList.add('is-panning');
    els.abView.setPointerCapture(e.pointerId);
    return;
  }
  if (isSide || e.button !== 0) return;
  abDragging = true;
  els.abView.setPointerCapture(e.pointerId);
  updateAbFromClientX(e.clientX);
});
els.abView.addEventListener('pointermove', (e) => {
  if (abPanning) {
    abPanX = abPanOrigX + (e.clientX - abPanStartX);
    abPanY = abPanOrigY + (e.clientY - abPanStartY);
    applyAbTransform();
    return;
  }
  if (!abDragging) return;
  updateAbFromClientX(e.clientX);
});
['pointerup', 'pointercancel'].forEach((ev) => {
  els.abView.addEventListener(ev, () => {
    abDragging = false;
    abPanning = false;
    els.abView.classList.remove('is-panning');
  });
});

/* ---------------- 问号气泡提示（支持点击与悬停） ---------------- */

let activeHelpBtn = null;
let pinnedHelpBtn = null;

function hideHelpPopover() {
  if (!els.helpPopover) return;
  els.helpPopover.hidden = true;
  if (activeHelpBtn) activeHelpBtn.classList.remove('is-open');
  activeHelpBtn = null;
  pinnedHelpBtn = null;
}

function showHelpPopover(btn, pin = false) {
  if (!els.helpPopover || !btn || !btn.dataset.tip) return;
  if (activeHelpBtn && activeHelpBtn !== btn) activeHelpBtn.classList.remove('is-open');
  activeHelpBtn = btn;
  if (pin) pinnedHelpBtn = btn;
  btn.classList.add('is-open');

  els.helpPopover.textContent = btn.dataset.tip;
  els.helpPopover.hidden = false;
  const r = btn.getBoundingClientRect();
  const pr = els.helpPopover.getBoundingClientRect();
  let left = r.left + r.width / 2 - pr.width / 2;
  left = Math.max(12, Math.min(window.innerWidth - pr.width - 12, left));
  let top = r.top - pr.height - 8;
  if (top < 12) top = r.bottom + 8;
  els.helpPopover.style.left = `${Math.round(left)}px`;
  els.helpPopover.style.top = `${Math.round(top)}px`;
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('.param-help');
  if (btn) {
    e.preventDefault();
    e.stopPropagation();
    if (pinnedHelpBtn === btn && !els.helpPopover.hidden) {
      hideHelpPopover();
    } else {
      showHelpPopover(btn, true);
    }
    return;
  }
  if (activeHelpBtn) hideHelpPopover();
});

document.addEventListener('pointerover', (e) => {
  const btn = e.target.closest('.param-help');
  if (!btn || pinnedHelpBtn) return;
  showHelpPopover(btn, false);
});

document.addEventListener('pointerout', (e) => {
  const btn = e.target.closest('.param-help');
  if (!btn || pinnedHelpBtn) return;
  hideHelpPopover();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && activeHelpBtn) hideHelpPopover();
});
window.addEventListener('scroll', hideHelpPopover, true);
window.addEventListener('resize', hideHelpPopover);

/* ---------------- 桌面端原生拖放桥接 ---------------- */

function setNativeDragging(active) {
  if (active) {
    els.dropzone.classList.add('is-dragover');
    if (els.dropzone.hidden || state.view !== 'lab') {
      document.body.classList.add('is-file-dragging');
    }
  } else {
    clearDragState();
  }
}

function setNativeBusy(busy) {
  setBusy(Boolean(busy), '正在读取文件…');
}

function handleNativeDrop(data) {
  clearDragState();
  setBusy(false);
  if (!data || !data.ok || !data.file) {
    toast((data && data.error) || '拖入文件失败');
    return;
  }
  if (state.view !== 'lab') setView('lab');
  setExternalFile(data.file);
}

/* ---------------- 启动 ---------------- */

window.CompactLab = {
  state,
  toast,
  setView,
  formatSize,
  loadSample,
  applyActionParams,
  compressForAction,
  currentParamValues,
  checkHealth,
  els,
  setExternalFile,
  setNativeDragging,
  setNativeBusy,
  handleNativeDrop,
};

async function init() {
  setKind('image');
  setView('lesson');
  await checkHealth();
  setInterval(() => {
    if (!document.hidden) checkHealth();
  }, 20000);
}

init();
