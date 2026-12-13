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
      setModelStatus('加载中', 'loading');
      fetch('/api/llm/load', { method: 'POST' })
        .then(() => {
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
        })
        .catch(() => {});
    } catch {
      setModelStatus('离线', 'error');
    }
  }

  async function executeAction(action, meta = {}) {
    try {
      if (window.CompactLab && window.CompactLab.state.view !== 'lab') {
        window.CompactLab.setView('lab');
      }
      const result = await window.CompactLab.compressForAction(action, meta);
      const change = result.ratio * 100;
      const changeText = Math.abs(change) < 0.05
        ? '0.0%'
        : `${change > 0 ? '-' : '+'}${Math.abs(change).toFixed(1)}%`;
      const applied = result._applied;
      let paramLine = '';
      if (applied) {
        const parts = [applied.formatLabel].concat(
          (applied.details || []).map((d) => (d.tag ? `${d.text}（${d.tag}）` : d.text))
        );
        paramLine = parts.join(' · ');
      }
      const summary = [
        `${sizeText(result.original_size)} → ${sizeText(result.output_size)} (${changeText})`,
        result.psnr !== undefined && result.psnr !== null ? `PSNR ${result.psnr} dB` : '',
        result.snr !== undefined && result.snr !== null ? `SNR ${result.snr} dB` : '',
        result.lossless ? '无损' : '',
      ].filter(Boolean).join(' · ');

      const msgDiv = append('', 'bot');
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
      append(`执行失败：${err.message || err}`, 'bot');
    }
  }

  function appendActionButton(msgDiv, action, label, meta = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ai-apply-btn';
    btn.textContent = label || `应用 ${String(action.format).toUpperCase()}`;
    btn.addEventListener('click', () => {
      if (chatting || (window.CompactLab && window.CompactLab.state.busy)) return;
      executeAction(action, meta);
    });
    msgDiv.append(btn);
    body.scrollTop = body.scrollHeight;
  }

  async function runDiagnosticFlow(userPrompt) {
    if (chatting) return;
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
        executeAction(pickedAction, meta);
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
      pending.remove();
      let botDiv = null;
      if (data.reply) {
        botDiv = append(data.reply, 'bot');
        history.push({ role: 'assistant', content: data.reply });
      } else if (!data.action) {
        botDiv = append('没听明白，换个说法试试。', 'bot');
      }
      if (data.suggested_action && botDiv) {
        const meta = data.suggested_meta || {};
        appendActionButton(botDiv, data.suggested_action, data.suggested_label, meta);
      }
      if (data.action) {
        await executeAction(data.action);
      }
    } catch (err) {
      pending.remove();
      append(`暂不可用：${err.message || err}`, 'bot');
    } finally {
      chatting = false;
    }
  }

  async function uploadRecording(blob) {
    const hint = append('识别中…', 'sys');
    try {
      const form = new FormData();
      const ext = blob.type.includes('wav') ? 'wav' : 'webm';
      form.append('audio', blob, `record.${ext}`);
      const res = await fetch('/api/asr', { method: 'POST', body: form });
      const data = await res.json();
      hint.remove();
      if (!res.ok) throw new Error(data.error || '识别失败');
      const text = (data.text || '').trim();
      if (!text) {
        append('未识别到语音。', 'sys');
        return;
      }
      input.value = text;
      send();
    } catch (err) {
      hint.remove();
      append(`识别失败：${err.message || err}`, 'bot');
    }
  }

  async function startRecording() {
    if (starting) return;
    starting = true;
    micBtn.disabled = true;
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
      const mime = candidates.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
      const current = new MediaRecorder(mediaStream, mime ? { mimeType: mime } : undefined);
      recorder = current;
      chunks = [];
      current.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      current.onstop = () => {
        mediaStream.getTracks().forEach((track) => track.stop());
        mediaStream = null;
        const blob = new Blob(chunks, { type: current.mimeType || 'audio/webm' });
        if (blob.size > 1200) uploadRecording(blob);
      };
      current.start();
      recording = true;
      micBtn.classList.add('is-recording');
      micBtn.title = '停止录音';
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

  sendBtn.addEventListener('click', send);
  if (suggestions) {
    suggestions.addEventListener('click', (e) => {
      const btn = e.target.closest('.ai-chip');
      if (!btn || chatting) return;
      input.value = btn.dataset.prompt || btn.textContent;
      send();
    });
  }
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
    ask(promptText) {
      if (drawer.hidden) open(false);
      if (chatting) return;
      input.value = promptText;
      send();
    },
  };
})();
