// 参数扫描引擎：极简双轴曲线 + 全档位应用表 + CSV 导出
(() => {
  const KIND_LABEL = { image: '图片', audio: '音频', video: '视频' };
  const cacheByFileId = new Map();
  let running = false;

  const sizeText = (bytes) => (window.CompactLab ? window.CompactLab.formatSize(bytes) : `${bytes} B`);
  const toast = (msg) => { if (window.CompactLab) window.CompactLab.toast(msg); };
  const changeText = (ratio) => {
    const pct = Math.abs(ratio * 100);
    if (pct < 0.05) return '0.0%';
    return `${ratio >= 0 ? '-' : '+'}${pct.toFixed(1)}%`;
  };

  function qualityKey(item) {
    if (item && item.snr !== undefined) return 'snr';
    return 'psnr';
  }

  function fixedMetaForKind(kind) {
    if (kind === 'image') {
      return { text: 'JPEG · 色度 4:2:0', fixedKeys: ['subsampling'] };
    }
    if (kind === 'audio') {
      return { text: 'MP3 编码', fixedKeys: [] };
    }
    return { text: 'H.264 · 快速预设 · 原分辨率', fixedKeys: ['preset', 'scale'] };
  }

  function actionFromItem(kind, item) {
    if (kind === 'image') return { action: 'compress', format: 'jpeg', quality: item.param, subsampling: 2 };
    if (kind === 'audio') return { action: 'compress', format: 'mp3', bitrate: item.param };
    return { action: 'compress', format: 'h264', crf: item.param, preset: 'veryfast', scale: 'original' };
  }

  function pickRecommended(data) {
    const items = data.items || [];
    if (!items.length) return -1;
    let bestIdx = -1;
    let bestScore = -Infinity;
    const qKey = qualityKey(items[0]);
    items.forEach((item, idx) => {
      if (item.ratio <= 0) return;
      const q = item[qKey] ?? 0;
      const ssimBonus = item.ssim ? item.ssim * 20 : 0;
      const score = q + ssimBonus + Math.min(item.ratio, 0.7) * 12;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }

  function buildSummaryText(data) {
    const items = data.items || [];
    const recIdx = pickRecommended(data);
    const rec = recIdx >= 0 ? items[recIdx] : items[0];
    return `${data.source || KIND_LABEL[data.kind]} · 推荐 ${rec ? rec.label : ''}`;
  }

  function drawChartToCanvas(canvas, data) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#f2f1ec';
    ctx.fillRect(0, 0, W, H);

    const items = data.items || [];
    if (!items.length) return;
    const qKey = qualityKey(items[0]);
    const qLabel = qKey === 'snr' ? 'SNR (dB)' : 'PSNR (dB)';
    const pad = { left: 56, right: 50, top: 34, bottom: 30 };
    const iw = W - pad.left - pad.right;
    const ih = H - pad.top - pad.bottom;

    const changes = items.map((i) => -i.ratio * 100);
    let rMin = Math.min(-100, ...changes);
    let rMax = Math.max(0, ...changes);
    const rPad = Math.max(8, (rMax - rMin) * 0.12);
    rMin -= rPad * 0.35;
    rMax += rPad;

    const qualities = items.map((i) => i[qKey]).filter((v) => v !== null && v !== undefined);
    let qMin = qualities.length ? Math.min(...qualities) : 0;
    let qMax = qualities.length ? Math.max(...qualities) : 1;
    const qPad = Math.max(2, (qMax - qMin) * 0.18);
    qMin = Math.max(0, qMin - qPad);
    qMax += qPad;

    const x = (i) => pad.left + (items.length <= 1 ? iw / 2 : (i / (items.length - 1)) * iw);
    const yRatio = (v) => pad.top + ih - ((v - rMin) / (rMax - rMin)) * ih;
    const yQuality = (v) => pad.top + ih - ((v - qMin) / (qMax - qMin)) * ih;

    const ACCENT = '#c42832';
    const INK = '#181a1f';

    ctx.strokeStyle = 'rgba(24, 26, 31, 0.08)';
    ctx.font = '11px Consolas, "Microsoft YaHei UI"';
    for (let i = 0; i <= 3; i += 1) {
      const y = pad.top + (ih / 3) * i;
      ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(W - pad.right, y); ctx.stroke();

      const rv = rMax - ((rMax - rMin) / 3) * i;
      ctx.fillStyle = ACCENT;
      ctx.textAlign = 'right';
      ctx.fillText(`${rv > 0 ? '+' : ''}${Math.round(rv)}%`, pad.left - 7, y + 4);

      const qv = qMax - ((qMax - qMin) / 3) * i;
      ctx.fillStyle = INK;
      ctx.textAlign = 'left';
      ctx.fillText(qv.toFixed(0), W - pad.right + 7, y + 4);
    }

    if (rMin < 0 && rMax > 0) {
      const yZero = yRatio(0);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(24, 26, 31, 0.28)';
      ctx.beginPath(); ctx.moveTo(pad.left, yZero); ctx.lineTo(W - pad.right, yZero); ctx.stroke();
      ctx.restore();
    }

    ctx.fillStyle = '#5a5f68';
    ctx.textAlign = 'center';
    items.forEach((item, i) => ctx.fillText(item.label, x(i), H - 10));

    ctx.font = '11px "Microsoft YaHei UI", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = ACCENT;
    ctx.fillText('● 体积变化', pad.left, 19);
    ctx.textAlign = 'right';
    ctx.fillStyle = INK;
    ctx.fillText(`● ${qLabel}`, W - pad.right, 19);

    const drawSeries = (values, color, yFn) => {
      ctx.beginPath();
      let started = false;
      values.forEach((v, i) => {
        const py = v === null || v === undefined ? null : yFn(v);
        if (py === null) return;
        if (!started) { ctx.moveTo(x(i), py); started = true; }
        else ctx.lineTo(x(i), py);
      });
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.1;
      ctx.stroke();

      values.forEach((v, i) => {
        if (v === null || v === undefined) return;
        ctx.beginPath();
        ctx.arc(x(i), yFn(v), 3.3, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      });
    };

    drawSeries(changes, ACCENT, yRatio);
    drawSeries(items.map((i) => i[qKey]), INK, yQuality);
  }

  function exportCsv(data) {
    if (!data || !data.items || !data.items.length) return;
    const items = data.items;
    const qKey = qualityKey(items[0]);
    const header = ['参数', '输出体积(Byte)', '体积变化(%)', qKey === 'snr' ? 'SNR(dB)' : 'PSNR(dB)', qKey === 'psnr' ? 'SSIM' : '码率(kbps)', '耗时(ms)'];
    const lines = [header.join(',')];
    items.forEach((item) => {
      const signed = item.ratio >= 0 ? -item.ratio * 100 : Math.abs(item.ratio) * 100;
      lines.push([
        item.label,
        item.output_size,
        signed.toFixed(2),
        item[qKey] === null || item[qKey] === undefined ? '' : item[qKey],
        qKey === 'psnr' ? (item.ssim ?? '') : (item.bitrate ?? ''),
        Math.round(item.elapsed_ms),
      ].join(','));
    });
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `compactlab_${data.kind}_benchmark.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast('CSV 已导出');
  }

  function buildDiagnosticCard(data, onApply) {
    const card = document.createElement('div');
    card.className = 'ai-diag-card';
    const items = data.items || [];
    if (!items.length) return card;

    const qKey = qualityKey(items[0]);
    const recIdx = pickRecommended(data);

    // 1. 极简顶栏：文件名 + CSV 导出
    const head = document.createElement('div');
    head.className = 'ai-diag-head';
    const title = document.createElement('strong');
    title.textContent = data.source || KIND_LABEL[data.kind];
    const csvBtn = document.createElement('button');
    csvBtn.type = 'button';
    csvBtn.className = 'link-btn';
    csvBtn.textContent = '导出 CSV';
    csvBtn.addEventListener('click', () => exportCsv(data));
    head.append(title, csvBtn);
    card.append(head);

    // 1.5 显式标出表中未展开的固定选项（避免暗改默认参数）
    const fixedInfo = fixedMetaForKind(data.kind);
    const fixedBar = document.createElement('div');
    fixedBar.className = 'ai-diag-fixed';
    const fixedLabel = document.createElement('b');
    fixedLabel.textContent = '固定项';
    const fixedVal = document.createElement('span');
    fixedVal.textContent = fixedInfo.text;
    fixedBar.append(fixedLabel, fixedVal);
    card.append(fixedBar);

    // 2. 干净无重叠的双轴趋势图
    const canvas = document.createElement('canvas');
    canvas.className = 'ai-diag-canvas';
    canvas.width = 680;
    canvas.height = 230;
    drawChartToCanvas(canvas, data);
    card.append(canvas);

    // 3. 单行紧凑选档表（推荐行用炭黑强调按钮，无双重标签）
    const tableWrap = document.createElement('div');
    tableWrap.className = 'ai-inline-table';
    const table = document.createElement('table');
    table.className = 'compact-bench-table';
    const thead = document.createElement('thead');
    const tr = document.createElement('tr');
    ['档位', '体积', qKey === 'snr' ? 'SNR' : 'PSNR', ''].forEach((h) => {
      const th = document.createElement('th');
      th.textContent = h;
      tr.append(th);
    });
    thead.append(tr);

    const tbody = document.createElement('tbody');
    items.forEach((item, idx) => {
      const row = document.createElement('tr');
      const isRec = idx === recIdx;
      if (isRec) row.className = 'is-rec';
      row.title = [
        sizeText(item.output_size),
        item.ssim !== undefined && item.ssim !== null ? `SSIM ${Number(item.ssim).toFixed(4)}` : '',
        item.bitrate ? `${item.bitrate} kbps` : '',
        `${Math.round(item.elapsed_ms)} ms`,
      ].filter(Boolean).join(' · ');

      const tdLabel = document.createElement('td');
      tdLabel.textContent = item.label;

      const tdDelta = document.createElement('td');
      tdDelta.textContent = `${sizeText(item.output_size)} (${changeText(item.ratio)})`;
      if (item.ratio > 0.0005) tdDelta.className = 'delta-down';
      else if (item.ratio < -0.0005) tdDelta.className = 'delta-up';

      const tdQ = document.createElement('td');
      const q = item[qKey];
      tdQ.textContent = q === null || q === undefined ? '—' : `${Number(q).toFixed(1)} dB`;

      const tdAct = document.createElement('td');
      const applyBtn = document.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = 'table-apply-btn' + (isRec ? ' is-rec' : '');
      applyBtn.textContent = isRec ? '推荐 · 应用' : '应用';
      applyBtn.addEventListener('click', () => {
        if (window.CompactLab && data._file && (!window.CompactLab.state.file || window.CompactLab.state.file.id !== data._file.id)) {
          window.CompactLab.setExternalFile(data._file);
        }
        const action = actionFromItem(data.kind, item);
        if (onApply) onApply(action, item, { source: 'benchmark', fixedKeys: fixedInfo.fixedKeys });
      });
      tdAct.append(applyBtn);

      row.append(tdLabel, tdDelta, tdQ, tdAct);
      tbody.append(row);
    });
    table.append(thead, tbody);
    tableWrap.append(table);
    card.append(tableWrap);

    return card;
  }

  async function ensureFile() {
    const lab = window.CompactLab;
    if (!lab) throw new Error('实验台未就绪');
    if (lab.state.file) return lab.state.file;
    const kind = lab.state.kind || 'image';
    const res = await fetch(`/api/sample/${kind}`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '示例载入失败');
    lab.setExternalFile(data.file);
    return data.file;
  }

  async function run(forceRefresh = false) {
    if (running) return window.CompactLab ? window.CompactLab.state.benchmark : null;
    running = true;
    try {
      const file = await ensureFile();
      if (!forceRefresh && cacheByFileId.has(file.id)) {
        const cached = cacheByFileId.get(file.id);
        if (window.CompactLab) window.CompactLab.state.benchmark = cached;
        return cached;
      }
      const res = await fetch('/api/benchmark', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_id: file.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '批量扫描失败');
      data.file_id = file.id;
      data._file = file;
      cacheByFileId.set(file.id, data);
      if (cacheByFileId.size > 20) {
        const oldestKey = cacheByFileId.keys().next().value;
        cacheByFileId.delete(oldestKey);
      }
      if (window.CompactLab) window.CompactLab.state.benchmark = data;
      return data;
    } finally {
      running = false;
    }
  }

  window.addEventListener('compactlab:filechange', (e) => {
    const file = (e.detail || {}).file;
    if (!window.CompactLab) return;
    window.CompactLab.state.benchmark = file && cacheByFileId.has(file.id) ? cacheByFileId.get(file.id) : null;
  });

  window.CompactLabBenchmark = {
    run,
    buildSummaryText,
    buildDiagnosticCard,
    exportCsv,
  };
})();
