// 算法实验室：RLE / Huffman / LZ77 / 熵
(() => {
  const $ = (sel) => document.querySelector(sel);
  const els = {
    pills: $('#algoPills'),
    text: $('#algoText'),
    run: $('#algoRunBtn'),
    demo: $('#algoDemoBtn'),
    metrics: $('#algoMetrics'),
    result: $('#algoResult'),
    title: $('#algoTitle'),
    entropyBtn: $('#entropyFileBtn'),
    entropyInput: $('#entropyFileInput'),
  };
  if (!els.pills) return;

  const DEMOS = ['AAABBBCCCDDDDDDDDEEEE', 'ABABABABABABABAB', 'TOBEORNOTTOBEORTOBEORNOT', 'AAAAAAAABBBBBBBCCCCCDDDD'];
  let mode = 'rle';

  const fmt = (n, digits = 2) => Number(n).toFixed(digits);
  const pct = (a, b) => (b ? ((1 - a / b) * 100).toFixed(1) + '%' : '—');

  function chip(label, value) {
    const div = document.createElement('div');
    div.className = 'metric-chip';
    const span = document.createElement('span');
    span.textContent = label;
    const strong = document.createElement('strong');
    strong.textContent = value;
    div.append(span, strong);
    return div;
  }

  function setMetrics(items) {
    els.metrics.replaceChildren();
    items.forEach(([label, value]) => els.metrics.append(chip(label, value)));
  }

  function table(headers, rows) {
    const table = document.createElement('table');
    const thead = document.createElement('thead');
    const tr = document.createElement('tr');
    headers.forEach((h) => { const th = document.createElement('th'); th.textContent = h; tr.append(th); });
    thead.append(tr);
    const tbody = document.createElement('tbody');
    rows.forEach((row) => {
      const r = document.createElement('tr');
      row.forEach((cell) => { const td = document.createElement('td'); td.textContent = cell; r.append(td); });
      tbody.append(r);
    });
    table.append(thead, tbody);
    return table;
  }

  function pre(text) {
    const p = document.createElement('pre');
    p.textContent = text;
    return p;
  }

  /* ---------------- RLE ---------------- */

  function rleEncode(text) {
    const chars = Array.from(text);
    const runs = [];
    for (const ch of chars) {
      if (runs.length && runs[runs.length - 1].ch === ch) runs[runs.length - 1].count += 1;
      else runs.push({ ch, count: 1 });
    }
    const encoded = runs.map((r) => `${r.ch}${r.count}`).join('');
    return { runs, encoded, original: chars.length };
  }

  function rleDecode(encoded) {
    let out = '';
    const chars = Array.from(encoded);
    for (let i = 0; i < chars.length; i += 1) {
      const ch = chars[i];
      let digits = '';
      while (i + 1 < chars.length && /\d/.test(chars[i + 1])) { digits += chars[++i]; }
      const count = Math.min(1000, Number(digits || 1));
      out += ch.repeat(count);
      if (out.length > 4000) break;
    }
    return out;
  }

  function renderRle(text) {
    const { runs, encoded, original } = rleEncode(text);
    const hasDigits = /\d/.test(text);
    setMetrics([
      ['原始字符', original],
      ['游程数量', runs.length],
      ['编码长度', encoded.length],
      ['压缩率', pct(encoded.length, original)],
    ]);
    els.title.textContent = 'RLE 游程编码';
    els.result.replaceChildren();
    els.result.append(pre(`编码：${encoded.slice(0, 400)}${encoded.length > 400 ? '…' : ''}`));
    if (hasDigits) {
      els.result.append(pre('解码：输入包含数字字符，朴素“字符+数字”格式会产生歧义（工业实现通常会加转义或长度前缀）。'));
    } else {
      els.result.append(pre(`解码：${rleDecode(encoded).slice(0, 400)}`));
    }
    els.result.append(table(['#', '字符', '连续次数', '编码'], runs.slice(0, 40).map((r, i) => [i + 1, r.ch, r.count, `${r.ch}${r.count}`])));
    if (runs.length > 40) els.result.append(pre(`… 共 ${runs.length} 段，仅显示前 40 段`));
  }

  /* ---------------- Huffman ---------------- */

  function buildHuffman(text) {
    const counts = new Map();
    for (const ch of Array.from(text)) counts.set(ch, (counts.get(ch) || 0) + 1);
    if (!counts.size) return null;
    let id = 0;
    const nodes = Array.from(counts, ([ch, freq]) => ({ id: id++, ch, freq, left: null, right: null }));
    while (nodes.length > 1) {
      nodes.sort((a, b) => a.freq - b.freq || a.id - b.id);
      const left = nodes.shift();
      const right = nodes.shift();
      nodes.push({ id: id++, ch: null, freq: left.freq + right.freq, left, right });
    }
    const root = nodes[0];
    const codes = new Map();
    const walk = (node, code) => {
      if (node.ch !== null) { codes.set(node.ch, code || '0'); return; }
      walk(node.left, code + '0');
      walk(node.right, code + '1');
    };
    walk(root, '');
    return { root, codes, counts };
  }

  function renderHuffmanTree(root, codes) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const X_GAP = 60;
    const Y_GAP = 80;
    let leafIndex = 0;
    let maxDepth = 0;
    const layout = (node, depth) => {
      maxDepth = Math.max(maxDepth, depth);
      if (node.ch !== null) {
        node.x = leafIndex++ * X_GAP;
        node.y = depth * Y_GAP;
        return node.x;
      }
      const lx = layout(node.left, depth + 1);
      const rx = layout(node.right, depth + 1);
      node.x = (lx + rx) / 2;
      node.y = depth * Y_GAP;
      return node.x;
    };
    layout(root, 0);
    const leaves = leafIndex;
    const width = Math.max(520, leaves * X_GAP);
    const height = Math.max(220, (maxDepth + 1) * Y_GAP);
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'huffman-tree');
    svg.setAttribute('width', String(width + 60));
    svg.setAttribute('height', String(height + 60));
    svg.setAttribute('viewBox', `-30 -30 ${width + 60} ${height + 60}`);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');

    const drawEdge = (a, b, label) => {
      const line = document.createElementNS(svgNS, 'line');
      line.setAttribute('x1', a.x); line.setAttribute('y1', a.y);
      line.setAttribute('x2', b.x); line.setAttribute('y2', b.y);
      line.setAttribute('stroke', 'rgba(21,23,26,0.4)');
      line.setAttribute('stroke-width', '1.5');
      line.setAttribute('vector-effect', 'non-scaling-stroke');
      svg.append(line);
      const text = document.createElementNS(svgNS, 'text');
      text.setAttribute('x', (a.x + b.x) / 2);
      text.setAttribute('y', (a.y + b.y) / 2 - 5);
      text.setAttribute('font-size', '11');
      text.setAttribute('fill', '#5a5f68');
      text.setAttribute('font-family', 'Consolas');
      text.textContent = label;
      svg.append(text);
    };

    const drawNode = (node) => {
      if (node.ch === null) {
        if (node.left) drawEdge(node, node.left, '0');
        if (node.right) drawEdge(node, node.right, '1');
        const circle = document.createElementNS(svgNS, 'circle');
        circle.setAttribute('cx', node.x); circle.setAttribute('cy', node.y);
        circle.setAttribute('r', 12);
        circle.setAttribute('fill', '#f1f0eb');
        circle.setAttribute('stroke', 'rgba(21,23,26,0.45)');
        svg.append(circle);
        const freq = document.createElementNS(svgNS, 'text');
        freq.setAttribute('x', node.x); freq.setAttribute('y', node.y + 4);
        freq.setAttribute('text-anchor', 'middle');
        freq.setAttribute('font-size', '9');
        freq.setAttribute('fill', '#54585f');
        freq.textContent = node.freq;
        svg.append(freq);
        if (node.left) drawNode(node.left);
        if (node.right) drawNode(node.right);
      } else {
        const circle = document.createElementNS(svgNS, 'circle');
        circle.setAttribute('cx', node.x); circle.setAttribute('cy', node.y);
        circle.setAttribute('r', 15);
        circle.setAttribute('fill', '#faf9f6');
        circle.setAttribute('stroke', '#c42832');
        svg.append(circle);
        rectText(node.x, node.y - 1, node.ch === ' ' ? '␠' : node.ch, '#14161a', 13, 'middle');
        rectText(node.x, node.y + 22, `${node.freq}`, '#83888f', 9, 'middle');
      }

      function rectText(x, y, content, fill, size, anchor) {
        const t = document.createElementNS(svgNS, 'text');
        t.setAttribute('x', x); t.setAttribute('y', y + 4);
        t.setAttribute('text-anchor', anchor);
        t.setAttribute('font-size', String(size));
        t.setAttribute('font-family', 'Consolas, Microsoft YaHei UI');
        t.setAttribute('fill', fill);
        t.textContent = content;
        svg.append(t);
      }
    };
    drawNode(root);
    return svg;
  }

  function renderHuffman(text) {
    const built = buildHuffman(text);
    els.title.textContent = 'Huffman 编码';
    els.result.replaceChildren();
    if (!built) {
      els.result.append(pre('请输入至少一个字符'));
      setMetrics([['原始字符', 0]]);
      return;
    }
    const { root, codes, counts } = built;
    const total = Array.from(text).length;
    let bits = 0;
    counts.forEach((freq, ch) => { bits += freq * codes.get(ch).length; });
    let entropy = 0;
    counts.forEach((freq) => {
      const p = freq / total;
      entropy -= p * Math.log2(p);
    });
    const fixedBits = total * 8;
    setMetrics([
      ['字符种类', counts.size],
      ['总字符', total],
      ['熵', `${fmt(entropy)} bit`],
      ['平均码长', `${fmt(bits / total)} bit`],
      ['编码总长', `${bits} bit`],
      ['对比 8 bit', pct(bits, fixedBits)],
    ]);

    els.result.append(renderHuffmanTree(root, codes));
    const rows = Array.from(counts, ([ch, freq]) => [ch === ' ' ? '␠' : ch, freq, codes.get(ch), `${freq} × ${codes.get(ch).length}`])
      .sort((a, b) => b[1] - a[1]);
    els.result.append(table(['字符', '频次', 'Huffman 码', '位数'], rows));
    const encoded = Array.from(text).map((ch) => codes.get(ch)).join('');
    els.result.append(pre(`比特流：${encoded.slice(0, 240)}${encoded.length > 240 ? '…' : ''}`));
  }

  /* ---------------- LZ77 ---------------- */

  function lz77(text, windowSize = 6, lookahead = 8) {
    const chars = Array.from(text);
    const tokens = [];
    let i = 0;
    while (i < chars.length) {
      const start = Math.max(0, i - windowSize);
      const search = chars.slice(start, i);
      const maxLen = Math.min(lookahead, chars.length - i);
      let bestLen = 0;
      let bestOffset = 0;
      for (let len = maxLen; len > 0; len -= 1) {
        let found = -1;
        for (let pos = search.length - len; pos >= 0; pos -= 1) {
          let same = true;
          for (let k = 0; k < len; k += 1) {
            if (search[pos + k] !== chars[i + k]) { same = false; break; }
          }
          if (same) { found = pos; break; }
        }
        if (found >= 0) {
          bestLen = len;
          bestOffset = i - (start + found);
          break;
        }
      }
      if (bestLen > 0) {
        const nextIndex = i + bestLen;
        const next = nextIndex < chars.length ? chars[nextIndex] : '';
        tokens.push({ offset: bestOffset, length: bestLen, next });
        i = nextIndex + (next ? 1 : 0);
      } else {
        tokens.push({ offset: 0, length: 0, next: chars[i] });
        i += 1;
      }
    }
    return tokens;
  }

  function renderLz77(text) {
    const tokens = lz77(text);
    const chars = Array.from(text).length;
    setMetrics([
      ['原始字符', chars],
      ['Token 数', tokens.length],
      ['平均覆盖', `${fmt(chars / Math.max(1, tokens.length))} 字符`],
      ['Token 压缩率', pct(tokens.length * 3, chars)],
    ]);
    els.title.textContent = 'LZ77 滑动窗口（窗口 6 / 前瞻 8）';
    els.result.replaceChildren();
    els.result.append(table(['#', 'offset', 'length', 'next'], tokens.slice(0, 60).map((t, i) => [i + 1, t.offset, t.length, t.next || '∅'])));
    if (tokens.length > 60) els.result.append(pre(`… 共 ${tokens.length} 个 token，仅显示前 60 个`));
    const encoded = tokens.map((t) => `(${t.offset},${t.length},${t.next || '∅'})`).join('');
    els.result.append(pre(`Token 串：${encoded.slice(0, 400)}${encoded.length > 400 ? '…' : ''}`));
  }

  /* ---------------- 熵 ---------------- */

  function renderEntropy(text) {
    const chars = Array.from(text);
    const counts = new Map();
    chars.forEach((ch) => counts.set(ch, (counts.get(ch) || 0) + 1));
    let entropy = 0;
    counts.forEach((freq) => { const p = freq / chars.length; entropy -= p * Math.log2(p); });
    const idealBytes = (entropy * chars.length) / 8;
    const rawBytes = new TextEncoder().encode(text).length;
    setMetrics([
      ['字符数', chars.length],
      ['字节数', rawBytes],
      ['信息熵', `${fmt(entropy)} bit/字符`],
      ['理论最小', `${fmt(idealBytes, 1)} B`],
      ['原始体积', `${rawBytes} B`],
    ]);
    els.title.textContent = '信息熵';
    els.result.replaceChildren();
    const rows = Array.from(counts, ([ch, freq]) => [ch === ' ' ? '␠' : ch, freq, `${fmt((freq / chars.length) * 100, 1)}%`, `${fmt(-Math.log2(freq / chars.length))} bit`])
      .sort((a, b) => b[1] - a[1]).slice(0, 30);
    els.result.append(table(['字符', '频次', '概率', '信息量'], rows));
  }

  /* ---------------- 调度 ---------------- */

  async function renderFileEntropy(file) {
    const limit = 10 * 1024 * 1024;
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer.byteLength > limit ? buffer.slice(0, limit) : buffer);
    if (!bytes.length) throw new Error('文件为空');
    const counts = new Uint32Array(256);
    for (let i = 0; i < bytes.length; i += 1) counts[bytes[i]] += 1;

    let entropy = 0;
    for (let i = 0; i < 256; i += 1) {
      if (!counts[i]) continue;
      const p = counts[i] / bytes.length;
      entropy -= p * Math.log2(p);
    }
    const ideal = (entropy * bytes.length) / 8;
    els.title.textContent = '文件字节熵';
    setMetrics([
      ['采样字节', bytes.length],
      ['字节熵', `${fmt(entropy)} bit/B`],
      ['理论最小', `${fmt(ideal / 1024, 1)} KB`],
      ['压缩潜力', `${fmt((1 - ideal / bytes.length) * 100, 1)}%`],
    ]);

    const rows = [];
    for (let i = 0; i < 256; i += 1) {
      if (!counts[i]) continue;
      rows.push([`0x${i.toString(16).padStart(2, '0').toUpperCase()}`, counts[i], `${fmt((counts[i] / bytes.length) * 100, 2)}%`, `${fmt(-Math.log2(counts[i] / bytes.length))} bit`]);
    }
    rows.sort((a, b) => b[1] - a[1]);
    els.result.replaceChildren();
    els.result.append(pre(`${file.name} · ${rows.length} 种字节值`));
    els.result.append(table(['字节', '次数', '概率', '信息量'], rows.slice(0, 24)));
  }

  function run() {
    const text = els.text.value;
    if (!text) { els.result.replaceChildren(pre('请输入内容')); return; }
    if (mode === 'rle') renderRle(text);
    else if (mode === 'huffman') renderHuffman(text);
    else if (mode === 'lz77') renderLz77(text);
    else renderEntropy(text);
  }

  function updateEntropyButton() {
    els.entropyBtn.hidden = mode !== 'entropy';
  }

  els.pills.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg');
    if (!btn) return;
    mode = btn.dataset.algo;
    els.pills.querySelectorAll('.seg').forEach((p) => p.classList.toggle('is-active', p === btn));
    updateEntropyButton();
    run();
  });
  els.run.addEventListener('click', run);
  els.demo.addEventListener('click', () => {
    const current = els.text.value;
    const next = DEMOS[(DEMOS.indexOf(current) + 1) % DEMOS.length] || DEMOS[0];
    els.text.value = next;
    run();
  });
  els.text.addEventListener('input', () => { clearTimeout(els.text.timer); els.text.timer = setTimeout(run, 180); });
  els.entropyBtn.addEventListener('click', () => els.entropyInput.click());
  els.entropyInput.addEventListener('change', async () => {
    const file = els.entropyInput.files[0];
    els.entropyInput.value = '';
    if (!file) return;
    try {
      await renderFileEntropy(file);
    } catch (err) {
      els.result.replaceChildren(pre(`读取文件失败：${err.message || err}`));
    }
  });

  updateEntropyButton();
  run();
})();
