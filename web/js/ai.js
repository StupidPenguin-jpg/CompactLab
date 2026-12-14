// AI 学伴：默认常驻侧栏（可折叠）+ 本地 Qwen 对话 + 语音识别 + 极简选档诊断
(() => {
  const $ = (sel) => document.querySelector(sel);
  const appEl = $('.app');
  const drawer = $('#aiDrawer');
  const openBtn = $('#aiBtn');
  const closeBtn = $('#aiCloseBtn');
  const clearBtn = $('#aiClearBtn');
  const quickScanBtn = $('#aiQuickScanBtn');
  const input = $('#aiInput');
  const sendBtn = $('#aiSendBtn');
  const body = $('#aiBody');
  const micBtn = $('#micBtn');
  const statusEl = $('#aiStatus');
  const suggestions = $('#aiSuggestions');
  const welcomeMsg = $('#aiWelcomeMsg');
  if (!drawer) return;

  const history = [];
  let recording = false;
  let recorder = null;
  let mediaStream = null;
  let chunks = [];
  let recordTimer = null;
  let chatting = false;
  let starting = false;
  let pollTimer = null;

  const sizeText = (bytes) => (window.CompactLab ? window.CompactLab.formatSize(bytes) : `${bytes} B`);

  function append(text, who = 'bot') {
    const div = document.createElement('div');
    div.className = `ai-msg ai-msg-${who}`;
    if (text) {
      const p = document.createElement('p');
      p.textContent = text;
      div.append(p);
    }
    body.append(div);
    body.scrollTop = body.scrollHeight;
    return div;
  }

  function context() {
    const state = window.CompactLab ? window.CompactLab.state : {};
    const file = state.file;
    const result = state.result;
    const bench = state.benchmark;
    return {
      kind: state.kind,
      format: state.format,
      params: window.CompactLab && window.CompactLab.currentParamValues ? window.CompactLab.currentParamValues() : null,
      file: file ? { name: file.name, kind: file.kind, size: file.size, info: file.info } : null,
      result: result ? {
        output_size: result.output_size,
        ratio: result.ratio,
        psnr: result.psnr,
        ssim: result.ssim,
        snr: result.snr,
        lossless: result.lossless,
        elapsed_ms: result.elapsed_ms,
      } : null,
      benchmark: bench ? {
        source: bench.source,
        kind: bench.kind,
        items: bench.items,
      } : null,
    };
  }

  function setModelStatus(label, state) {
    if (!statusEl) return;
    statusEl.title = `本地模型：${label}`;
    statusEl.dataset.state = state || '';
  }

  async function warmModel() {
    try {
      const res = await fetch('/api/llm/status');
      const data = await res.json();
      if (data.loaded) {
        setModelStatus('已就绪', 'ready');
        return;
      }
      if (data.available === false) {
        setModelStatus('轻量知识库模式（未下载大模型权重）', 'fallback');
        return;
      }
      setModelStatus('加载中', 'loading');
      const startPoll = () => {
        clearInterval(pollTimer);
        pollTimer = setInterval(async () => {
          try {
            const s = await (await fetch('/api/llm/status')).json();
            if (s.loaded) {
              setModelStatus('已就绪', 'ready');
              clearInterval(pollTimer);
            } else if (s.status === 'error') {
              setModelStatus('未就绪', 'error');
              clearInterval(pollTimer);
            }
          } catch {
            clearInterval(pollTimer);
          }
        }, 1500);
      };
      if (data.status === 'loading') {
        startPoll();
      } else {
        fetch('/api/llm/load', { method: 'POST' }).then(startPoll).catch(() => {});
      }
    } catch {
      setModelStatus('离线', 'error');
    }
  }

  function formatAppliedLine(applied) {
    if (!applied) return '';
    const parts = [applied.formatLabel].concat(
      (applied.details || []).map((d) => (d.tag ? `${d.text}（${d.tag}）` : d.text))
    );
    return parts.join(' · ');
  }

  function applySuggestionOnly(action, meta = {}) {
    try {
      if (window.CompactLab && window.CompactLab.state.view !== 'lab') {
        window.CompactLab.setView('lab');
      }
      const applied = window.CompactLab.applyActionParams(action, { ...meta, highlightStart: true });
      const paramLine = formatAppliedLine(applied);
      const msgDiv = append('', 'bot');
      if (paramLine) {
        const pParams = document.createElement('p');
        pParams.className = 'ai-msg-params';
        pParams.textContent = paramLine;
        msgDiv.append(pParams);
      }
      const pHint = document.createElement('p');
      pHint.textContent = '已填入参数面板，点击「压缩」按钮即可开始。';
      msgDiv.append(pHint);
      body.scrollTop = body.scrollHeight;
      if (window.CompactLab) window.CompactLab.toast('参数已填入，点击「压缩」开始');
      history.push({ role: 'assistant', content: `${paramLine}\n已填入参数面板，等待手动压缩。` });
    } catch (err) {
      append(`填入参数失败：${err.message || err}`, 'bot');
    }
  }

  async function executeAction(action, meta = {}, targetDiv = null, preface = '') {
    const msgDiv = targetDiv || append('压缩中…', 'bot');
    if (targetDiv) {
      msgDiv.replaceChildren();
      const p = document.createElement('p');
      p.textContent = '压缩中…';
      msgDiv.append(p);
    }
    try {
      if (window.CompactLab && window.CompactLab.state.view !== 'lab') {
        window.CompactLab.setView('lab');
      }
      const result = await window.CompactLab.compressForAction(action, meta);
      const change = result.ratio * 100;
      const changeText = Math.abs(change) < 0.05
        ? '0.0%'
        : `${change > 0 ? '-' : '+'}${Math.abs(change).toFixed(1)}%`;
      const paramLine = formatAppliedLine(result._applied);
      const summary = [
        `${sizeText(result.original_size)} → ${sizeText(result.output_size)} (${changeText})`,
        result.psnr !== undefined && result.psnr !== null ? `PSNR ${result.psnr} dB` : '',
        result.snr !== undefined && result.snr !== null ? `SNR ${result.snr} dB` : '',
        result.lossless ? '无损' : '',
      ].filter(Boolean).join(' · ');

      msgDiv.replaceChildren();
      delete msgDiv.dataset.pending;
      if (preface) {
        const pPre = document.createElement('p');
        pPre.textContent = preface;
        msgDiv.append(pPre);
      }
      if (paramLine) {
        const pParams = document.createElement('p');
        pParams.className = 'ai-msg-params';
        pParams.textContent = paramLine;
        msgDiv.append(pParams);
      }
      const pRes = document.createElement('p');
      pRes.textContent = summary;
      msgDiv.append(pRes);
      body.scrollTop = body.scrollHeight;
      history.push({ role: 'assistant', content: paramLine ? `${paramLine}\n${summary}` : summary });
    } catch (err) {
      msgDiv.replaceChildren();
      delete msgDiv.dataset.pending;
      const pErr = document.createElement('p');
      pErr.textContent = `执行失败：${err.message || err}`;
      msgDiv.append(pErr);
      body.scrollTop = body.scrollHeight;
    }
  }

  function appendActionButton(msgDiv, action, label, meta = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ai-apply-btn';
    btn.textContent = label || `填入 ${String(action.format).toUpperCase()}`;
    btn.addEventListener('click', () => {
      if (chatting || (window.CompactLab && window.CompactLab.state.busy)) return;
      applySuggestionOnly(action, meta);
    });
    msgDiv.append(btn);
    body.scrollTop = body.scrollHeight;
  }

  async function runDiagnosticFlow(userPrompt) {
    if (chatting || (window.CompactLab && window.CompactLab.state.busy)) return;
    chatting = true;
    if (userPrompt) {
      append(userPrompt, 'user');
      history.push({ role: 'user', content: userPrompt });
    }
    const pending = append('扫描中…', 'bot');
    pending.dataset.pending = '1';

    try {
      if (window.CompactLab && window.CompactLab.state.view !== 'lab') {
        window.CompactLab.setView('lab');
      }
      const data = await window.CompactLabBenchmark.run();
      pending.remove();
      if (!data) {
        append('扫描失败。', 'bot');
        return;
      }
      const botDiv = append('', 'bot');
      botDiv.classList.add('has-card');
      const diagCard = window.CompactLabBenchmark.buildDiagnosticCard(data, (pickedAction, _item, meta) => {
        if (chatting || (window.CompactLab && window.CompactLab.state.busy)) return;
        applySuggestionOnly(pickedAction, meta);
      });
      botDiv.append(diagCard);
      body.scrollTop = body.scrollHeight;
      history.push({ role: 'assistant', content: window.CompactLabBenchmark.buildSummaryText(data) });
    } catch (err) {
      pending.remove();
      append(`扫描失败：${err.message || err}`, 'bot');
    } finally {
      chatting = false;
    }
  }

  async function send() {
    const text = input.value.trim();
    if (!text || chatting) return;
    input.value = '';

    const wantsScan = /(扫描|扫一遍|扫一下|参数扫描|测一下.*档|所有档位|各档位|全档位|对比.*档位|推荐.*档位|档位.*推荐)/.test(text);
    if (wantsScan && window.CompactLabBenchmark) {
      await runDiagnosticFlow(text);
      return;
    }

    chatting = true;
    append(text, 'user');
    history.push({ role: 'user', content: text });
    const pending = append('思考中…', 'bot');
    pending.dataset.pending = '1';

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: history.slice(-10), context: context() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '请求失败');

      if (data.action) {
        const replyClean = (data.reply || '').trim();
        const isBoilerplate = !replyClean || /^好的[，,]?\s*正在按你的要求压缩[。.]?$/.test(replyClean);
        await executeAction(data.action, { source: 'chat' }, pending, isBoilerplate ? '' : replyClean);
        return;
      }

      pending.remove();
      let botDiv = null;
      if (data.reply) {
        botDiv = append(data.reply, 'bot');
        history.push({ role: 'assistant', content: data.reply });
      } else {
        botDiv = append('没听明白，换个说法试试。', 'bot');
      }
      if (data.suggested_action && botDiv) {
        const meta = data.suggested_meta || {};
        appendActionButton(botDiv, data.suggested_action, data.suggested_label, meta);
      }
    } catch (err) {
      pending.remove();
      append(`暂不可用：${err.message || err}`, 'bot');
    } finally {
      chatting = false;
    }
  }

  const defaultPlaceholder = input ? input.placeholder : '提问或指令…';

  async function uploadRecording(blob) {
    const hint = append('语音识别中…', 'sys');
    micBtn.disabled = true;
    try {
      const form = new FormData();
      const mime = (blob.type || '').toLowerCase();
      const ext = mime.includes('wav') ? 'wav' : (mime.includes('ogg') ? 'ogg' : 'webm');
      form.append('audio', blob, `record.${ext}`);
      const res = await fetch('/api/asr', { method: 'POST', body: form });
      const data = await res.json();
      hint.remove();
      if (!res.ok) throw new Error(data.error || '识别失败');
      const text = (data.text || '').trim();
      if (!text) {
        append('未识别到清晰语音，请靠近麦克风重试。', 'sys');
        return;
      }
      input.value = text;
      send();
    } catch (err) {
      hint.remove();
      append(`识别失败：${err.message || err}`, 'bot');
    } finally {
      micBtn.disabled = false;
    }
  }

  async function startRecording() {
    if (starting || recording) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      append('当前环境不支持麦克风录音。', 'bot');
      return;
    }
    starting = true;
    micBtn.disabled = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      mediaStream = stream;
      const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
      const mime = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const current = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recorder = current;
      chunks = [];
      current.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      current.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (mediaStream === stream) mediaStream = null;
        const blob = new Blob(chunks, { type: current.mimeType || mime || 'audio/webm' });
        if (blob.size <= 400) {
          append('录音时间太短，请说完话后再点停止。', 'sys');
          return;
        }
        uploadRecording(blob);
      };
      current.start(250);
      recording = true;
      micBtn.classList.add('is-recording');
      micBtn.title = '点击停止录音';
      input.placeholder = '录音中，说完后再次点击麦克风结束…';
      recordTimer = setTimeout(() => stopRecording(), 15000);
    } catch (err) {
      if (mediaStream) {
        mediaStream.getTracks().forEach((track) => track.stop());
        mediaStream = null;
      }
      append(`麦克风不可用：${err.message || err}`, 'bot');
    } finally {
      starting = false;
      micBtn.disabled = false;
    }
  }

  function stopRecording() {
    clearTimeout(recordTimer);
    recordTimer = null;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    recorder = null;
    recording = false;
    micBtn.classList.remove('is-recording');
    micBtn.title = '语音输入';
    input.placeholder = defaultPlaceholder;
  }

  function open(focusInput = true) {
    drawer.hidden = false;
    openBtn.classList.add('is-active');
    openBtn.setAttribute('aria-expanded', 'true');
    if (appEl) appEl.classList.add('has-ai');
    if (focusInput) setTimeout(() => input.focus(), 40);
    warmModel();
  }

  function close() {
    if (recording) stopRecording();
    drawer.hidden = true;
    openBtn.classList.remove('is-active');
    openBtn.setAttribute('aria-expanded', 'false');
    if (appEl) appEl.classList.remove('has-ai');
  }

  openBtn.addEventListener('click', () => {
    if (drawer.hidden) open(true);
    else close();
  });
  closeBtn.addEventListener('click', close);

  if (quickScanBtn) {
    quickScanBtn.addEventListener('click', () => {
      if (drawer.hidden) open(false);
      runDiagnosticFlow('');
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      if (chatting) return;
      history.length = 0;
      const keep = [];
      if (welcomeMsg) keep.push(welcomeMsg);
      if (suggestions) keep.push(suggestions);
      body.replaceChildren(...keep);
    });
  }

  function syncSuggestions() {
    if (!suggestions) return;
    const lab = window.CompactLab ? window.CompactLab.state : {};
    const kind = lab.kind || 'image';
    const hasFile = Boolean(lab.file);
    let chips;
    if (!hasFile) {
      chips = [
        { label: '载入示例试试', special: 'sample' },
        { label: '无损 vs 有损', prompt: '无损压缩和有损压缩有什么区别？' },
        { label: '为何压完变大', prompt: '为什么有时候压缩后反而变大了？' },
      ];
    } else if (kind === 'audio') {
      chips = [
        { label: '压成 128k MP3', prompt: '把当前文件压成码率 128 的 MP3' },
        { label: 'FLAC vs MP3', prompt: 'FLAC 和 MP3 有什么区别？' },
        { label: '什么是 SNR', prompt: '音频压缩里的 SNR 是什么意思？' },
      ];
    } else if (kind === 'video') {
      chips = [
        { label: '压成 CRF 28', prompt: '把当前文件压成 CRF 28 的 H.264' },
        { label: 'H.264 vs H.265', prompt: 'H.264 和 H.265 有什么区别？' },
        { label: '为何压完变大', prompt: '为什么有时候压缩后反而变大了？' },
      ];
    } else {
      chips = [
        { label: '压成 Q80 JPEG', prompt: '把当前文件压成质量 80 的 JPEG' },
        { label: '无损 vs 有损', prompt: '无损压缩和有损压缩有什么区别？' },
        { label: '为何压完变大', prompt: '为什么有时候压缩后反而变大了？' },
      ];
    }
    suggestions.replaceChildren();
    chips.forEach((item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ai-chip';
      btn.textContent = item.label;
      if (item.special) btn.dataset.special = item.special;
      if (item.prompt) btn.dataset.prompt = item.prompt;
      suggestions.append(btn);
    });
  }

  sendBtn.addEventListener('click', send);
  if (suggestions) {
    suggestions.addEventListener('click', async (e) => {
      const btn = e.target.closest('.ai-chip');
      if (!btn || chatting) return;
      if (btn.dataset.special === 'sample') {
        if (window.CompactLab) {
          if (window.CompactLab.state.view !== 'lab') window.CompactLab.setView('lab');
          await window.CompactLab.loadSample();
        }
        return;
      }
      input.value = btn.dataset.prompt || btn.textContent;
      send();
    });
  }
  window.addEventListener('compactlab:filechange', syncSuggestions);
  syncSuggestions();
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); send(); }
  });
  micBtn.addEventListener('click', () => {
    if (recording) stopRecording();
    else startRecording();
  });

  if (window.innerWidth > 980) {
    open(false);
  } else {
    close();
  }

  window.CompactLabAI = {
    open: () => open(true),
    close,
    scan() {
      if (drawer.hidden) open(false);
      runDiagnosticFlow('');
    },
    ask(promptText) {
      if (drawer.hidden) open(false);
      if (chatting) return;
      input.value = promptText;
      send();
    },
  };
})();
