/* Minimal self-contained Markdown renderer (no external dependencies) */
(function () {
  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // 行内格式：行内代码、粗体、斜体、删除线、链接
  function inline(s) {
    var text = esc(String(s).replace(/[\u0000-\u0002]/g, ''));
    var codes = [];
    text = text.replace(/`([^`\n]+)`/g, function (m, c) {
      codes.push('<code>' + c + '</code>');
      return '\u0000' + (codes.length - 1) + '\u0000';
    });
    var links = [];
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, label, url) {
      if (!/^(https?:\/\/|mailto:|#|\/)/i.test(url) || url.includes('\u0000')) return m;
      links.push('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>');
      return '\u0002' + (links.length - 1) + '\u0002';
    });
    var bolds = [];
    text = text.replace(/\*\*([^*\n]+)\*\*/g, function (m, b) {
      bolds.push('<strong>' + b + '</strong>');
      return '\u0001' + (bolds.length - 1) + '\u0001';
    });
    text = text.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    text = text.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    text = text.replace(/\u0001(\d+)\u0001/g, function (m, i) { return bolds[+i] || ''; });
    text = text.replace(/\u0002(\d+)\u0002/g, function (m, i) { return links[+i] || ''; });
    text = text.replace(/\u0000(\d+)\u0000/g, function (m, i) { return codes[+i] || ''; });
    return text;
  }

  // 块级解析：标题、分割线、引用、列表、围栏代码块、段落
  function renderBlock(lines) {
    var out = [];
    var i = 0;
    var n = lines.length;
    var isList = function (t) { return /^[-*+]\s+/.test(t); };
    var isNumList = function (t) { return /^\d+[.、)]\s+/.test(t); };
    var isHr = function (t) { return /^(-{3,}|\*{3,}|_{3,})$/.test(t.replace(/\s+/g, '')); };
    var isHeading = function (t) { return /^#{1,6}\s+/.test(t); };

    while (i < n) {
      var line = lines[i];
      var trimmed = line.trim();

      if (!trimmed) { i++; continue; }

      // 围栏代码块
      if (/^```/.test(trimmed)) {
        var buf = [];
        i++;
        while (i < n && !/^```/.test(lines[i].trim())) {
          buf.push(lines[i]);
          i++;
        }
        i++; // 跳过闭合围栏
        out.push('<pre><code>' + esc(buf.join('\n')) + '</code></pre>');
        continue;
      }

      // 标题
      var h = /^(#{1,6})\s+(.*)$/.exec(trimmed);
      if (h) {
        out.push('<h' + h[1].length + '>' + inline(h[2]) + '</h' + h[1].length + '>');
        i++;
        continue;
      }

      // 分割线
      if (isHr(trimmed)) {
        out.push('<hr>');
        i++;
        continue;
      }

      // 引用
      if (/^>/.test(trimmed)) {
        var quote = [];
        while (i < n && /^>/.test(lines[i].trim())) {
          quote.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        out.push('<blockquote>' + quote.map(inline).join('<br>') + '</blockquote>');
        continue;
      }

      // 无序列表
      if (isList(trimmed)) {
        var items = [];
        while (i < n && isList(lines[i].trim())) {
          items.push('<li>' + inline(lines[i].trim().replace(/^[-*+]\s+/, '')) + '</li>');
          i++;
        }
        out.push('<ul>' + items.join('') + '</ul>');
        continue;
      }

      // 有序列表
      if (isNumList(trimmed)) {
        var numItems = [];
        while (i < n && isNumList(lines[i].trim())) {
          numItems.push('<li>' + inline(lines[i].trim().replace(/^\d+[.、)]\s+/, '')) + '</li>');
          i++;
        }
        out.push('<ol>' + numItems.join('') + '</ol>');
        continue;
      }

      // 普通段落：合并连续的普通行
      var para = [trimmed];
      i++;
      while (i < n) {
        var t2 = lines[i].trim();
        if (!t2 || /^```/.test(t2) || isHeading(t2) || isHr(t2) ||
            /^>/.test(t2) || isList(t2) || isNumList(t2)) break;
        para.push(t2);
        i++;
      }
      out.push('<p>' + para.map(inline).join('<br>') + '</p>');
    }
    return out.join('\n');
  }

  window.renderMarkdown = function (md) {
    var text = String(md == null ? '' : md).replace(/\r\n?/g, '\n');
    return renderBlock(text.split('\n'));
  };
})();

/* Generation and inline result */
(function () {
  var input = document.getElementById('main-input');
  var fontToggle = document.getElementById('font-toggle');
  var themeToggle = document.getElementById('theme-toggle');
  var themeColor = document.querySelector('meta[name="theme-color"]');
  var masthead = document.querySelector('.masthead');
  var composer = document.querySelector('.composer');
  var panel = document.getElementById('output-panel');
  var article = document.getElementById('output-body');
  var status = document.getElementById('output-status');
  var actions = document.getElementById('output-actions');
  var copyStatus = document.getElementById('copy-status');
  var downloadButton = document.getElementById('btn-download');
  var downloadMenu = document.getElementById('download-menu');
  var sending = false;
  var generation = 0;

  // AI 接口：按顺序尝试，第一个失败会自动回落到下一个
  // 1) 腾讯云 SCF 函数 URL（国内直连，推荐主用）——部署后把地址换成你的函数 URL
  //    格式：https://<app-id>-<url-id>.<region>.tencentscf.com
  // 2) Cloudflare Worker（备用，境外访问不稳但作为兜底）
  var API_ENDPOINTS = [
    'https://1386465714-fp8grqdrpy.ap-beijing.tencentscf.com'
  ];
  var API_TIMEOUT = 120000; // 单个后端请求超时（毫秒）
  // 可选：与后端的 API_TOKEN 保持一致（防止陌生人直接调用）；留空则不发送
  var API_TOKEN = '';
  function askAI(message) {
    var headers = { 'Content-Type': 'application/json' };
    // 提示词已内嵌在后端（SCF / Worker）的 DEFAULT_PROMPT 里，前端不需要再传
    var body = { message: message };
    if (API_TOKEN) {
      headers['X-Api-Token'] = API_TOKEN;
      body.token = API_TOKEN;
    }
    var payload = JSON.stringify(body);

    function post(endpoint) {
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = controller ? setTimeout(function () { controller.abort(); }, API_TIMEOUT) : null;
      var opts = {
        method: 'POST',
        headers: headers,
        body: payload
      };
      if (controller) opts.signal = controller.signal;
      return fetch(endpoint, opts).then(function (resp) {
        if (timer) clearTimeout(timer);
        return resp.text().then(function (raw) {
          var data = null;
          try { data = JSON.parse(raw); } catch (e) { data = null; }
          if (!resp.ok) {
            var err = new Error((data && data.error) || ('API 请求失败: ' + resp.status));
            if (resp.status === 429) err.rateLimited = true;
            throw err;
          }
          if (!data) {
            var msg = raw.trim();
            throw new Error(msg ? ('接口返回非 JSON：' + msg.slice(0, 120)) : '接口返回为空');
          }
          var reply = data.reply;
          if (typeof reply !== 'string' || !reply.trim()) {
            throw new Error('API 返回缺少 reply 字段');
          }
          return reply;
        });
      }).catch(function (e) {
        if (timer) clearTimeout(timer);
        throw e;
      });
    }

    // 依次尝试每个后端，全部失败时把最后一个错误抛给调用方
    var pending = Promise.reject(new Error('无可用后端'));
    API_ENDPOINTS.forEach(function (endpoint) {
      pending = pending.catch(function () { return post(endpoint); });
    });
    return pending;
  }

  function showResult() {
    if (!panel.hidden) return;

    var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var mastheadTop = masthead.getBoundingClientRect().top;
    var composerTop = composer.getBoundingClientRect().top;
    panel.hidden = false;
    if (reduceMotion || typeof masthead.animate !== 'function') {
      masthead.hidden = true;
      return;
    }

    var distance = composerTop - composer.getBoundingClientRect().top;
    var mastheadOffset = mastheadTop - masthead.getBoundingClientRect().top;
    var from = 'translateY(' + distance + 'px)';
    var timing = { duration: 280, easing: 'ease-in-out' };

    composer.animate([{ transform: from }, { transform: 'translateY(0)' }], timing);
    panel.animate([
      { transform: from, opacity: 0 },
      { transform: 'translateY(0)', opacity: 1 }
    ], timing);
    var titleAnimation = masthead.animate([
      { transform: 'translateY(' + mastheadOffset + 'px)', opacity: 1 },
      { transform: 'translateY(' + (mastheadOffset - distance) + 'px)', opacity: 0 }
    ], { ...timing, fill: 'forwards' });
    titleAnimation.onfinish = function () {
      masthead.hidden = true;
      titleAnimation.cancel();
    };
  }

  async function send() {
    var text = input.value.trim();
    if (sending || !text) return;

    sending = true;
    generation++;
    showResult();
    input.value = '';

    panel.dataset.input = text;
    delete panel.dataset.reply;
    article.replaceChildren();
    article.hidden = true;
    actions.hidden = true;
    copyStatus.textContent = '';
    downloadMenu.hidden = true;
    downloadButton.setAttribute('aria-expanded', 'false');
    status.textContent = '正在生成，请等待30秒左右喵...';

    try {
      var reply = await askAI(text);
      panel.dataset.reply = reply;
      article.innerHTML = window.renderMarkdown(reply);
      status.textContent = '';
      article.hidden = false;
      actions.hidden = false;
    } catch (error) {
      status.textContent = error.rateLimited
        ? '请求太频繁了，请稍后再试喵。'
        : '请求失败：' + (error.message || '未知错误');
      if (!input.value) input.value = text;
    } finally {
      sending = false;
    }
  }

  fontToggle.addEventListener('click', function () {
    var enabled = document.documentElement.classList.toggle('noto-sans');
    fontToggle.setAttribute('aria-pressed', String(enabled));
  });

  themeToggle.addEventListener('click', function () {
    var root = document.documentElement;
    var enabled = root.classList.toggle('dark-mode');
    themeToggle.setAttribute('aria-pressed', String(enabled));
    themeColor.content = window.getComputedStyle(root).backgroundColor;
  });

  input.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter' || event.ctrlKey || event.metaKey ||
        event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    send();
  });

  document.getElementById('btn-copy').addEventListener('click', async function () {
    var currentGeneration = generation;
    var message;
    try {
      await navigator.clipboard.writeText(article.innerText.trim());
      message = '已复制';
    } catch {
      message = '复制失败，请手动选择正文复制';
    }
    if (generation === currentGeneration) copyStatus.textContent = message;
  });
})();

/* Download output result — TXT / MD / DOCX */
(function () {
  var outputBody = document.getElementById('output-body');
  var outputPanel = document.getElementById('output-panel');
  var btnDownload = document.getElementById('btn-download');
  var downloadMenu = document.getElementById('download-menu');
  if (!outputBody || !outputPanel || !btnDownload || !downloadMenu) return;

  function safeFileName(text) {
    var name = String(text || '').replace(/[\r\n\t]+/g, ' ')
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!name) name = '解读结果';
    if (name.length > 20) name = name.slice(0, 20);
    return name;
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  // 把原始 Markdown 粗略还原为纯文本（TXT / DOCX 下载用）
  function stripMarkdown(md) {
    return String(md)
      .replace(/```[\s\S]*?```/g, function (m) { return m.replace(/^```.*$/gm, '').trim(); })
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/^\s*[-*+]\s+/gm, '')
      .replace(/^\s*\d+[.、)]\s+/gm, '')
      .replace(/^\s*>\s?/gm, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/~~([^~]+)~~/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function downloadOutput(fmt) {
    var raw = outputPanel.dataset.reply || '';
    var plain = raw ? stripMarkdown(raw) : (outputBody.textContent || '');
    var text = (fmt === 'md' && raw) ? raw : plain;
    var base = safeFileName(outputPanel.dataset.input || plain);
    if (fmt === 'txt') {
      downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), base + '.txt');
    } else if (fmt === 'md') {
      downloadBlob(new Blob([text], { type: 'text/markdown;charset=utf-8' }), base + '.md');
    } else if (fmt === 'docx') {
      downloadBlob(makeDocxBlob(text), base + '.docx');
    }
  }

  function setDownloadMenu(open) {
    downloadMenu.hidden = !open;
    btnDownload.setAttribute('aria-expanded', String(open));
  }

  btnDownload.addEventListener('click', function () {
    setDownloadMenu(downloadMenu.hidden);
  });

  document.addEventListener('click', function (e) {
    if (!downloadMenu.hidden && !downloadMenu.contains(e.target) && e.target !== btnDownload) {
      setDownloadMenu(false);
    }
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && !downloadMenu.hidden) {
      setDownloadMenu(false);
      btnDownload.focus();
    }
  });

  downloadMenu.addEventListener('click', function (e) {
    var btn = e.target.closest('button');
    if (!btn || !btn.dataset.format) return;
    downloadOutput(btn.dataset.format);
    setDownloadMenu(false);
    btnDownload.focus();
  });

  /* ---- Minimal .docx generation (OOXML in a stored ZIP) ---- */
  function escXml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function documentXml(text) {
    var paras = String(text).split(/\n+/).map(function (p) { return p.trim(); }).filter(Boolean);
    if (!paras.length) paras = [' '];
    var body = paras.map(function (p) {
      return '<w:p><w:r><w:t>' + escXml(p) + '</w:t></w:r></w:p>';
    }).join('');
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      body +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>' +
      '</w:body></w:document>';
  }

  var CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';

  var RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  var crcTable = (function () {
    var t = [];
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(buf) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function buildZip(files) {
    var enc = new TextEncoder();
    var now = new Date();
    var dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    var dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    var names = Object.keys(files);
    var parts = [], central = [], offset = 0;

    names.forEach(function (name) {
      var content = typeof files[name] === 'string' ? enc.encode(files[name]) : files[name];
      var nameBytes = enc.encode(name);
      var crc = crc32(content);

      var local = new Uint8Array(30 + nameBytes.length + content.length);
      var dv = new DataView(local.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 0x0800, true);
      dv.setUint16(8, 0, true);
      dv.setUint16(10, dosTime, true);
      dv.setUint16(12, dosDate, true);
      dv.setUint32(14, crc, true);
      dv.setUint32(18, content.length, true);
      dv.setUint32(22, content.length, true);
      dv.setUint16(26, nameBytes.length, true);
      dv.setUint16(28, 0, true);
      local.set(nameBytes, 30);
      local.set(content, 30 + nameBytes.length);
      parts.push(local);

      var cen = new Uint8Array(46 + nameBytes.length);
      var cdv = new DataView(cen.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(8, 0x0800, true);
      cdv.setUint16(10, 0, true);
      cdv.setUint16(12, dosTime, true);
      cdv.setUint16(14, dosDate, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, content.length, true);
      cdv.setUint32(24, content.length, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint16(30, 0, true);
      cdv.setUint16(32, 0, true);
      cdv.setUint16(34, 0, true);
      cdv.setUint16(36, 0, true);
      cdv.setUint32(42, offset, true);
      cen.set(nameBytes, 46);
      central.push(cen);
      offset += local.length;
    });

    var centralOffset = offset;
    var centralSize = central.reduce(function (s, b) { return s + b.length; }, 0);
    var end = new Uint8Array(22);
    var edv = new DataView(end.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(8, names.length, true);
    edv.setUint16(10, names.length, true);
    edv.setUint32(12, centralSize, true);
    edv.setUint32(16, centralOffset, true);

    var all = new Uint8Array(centralOffset + centralSize + 22);
    var pos = 0;
    parts.forEach(function (p) { all.set(p, pos); pos += p.length; });
    central.forEach(function (p) { all.set(p, pos); pos += p.length; });
    all.set(end, pos);
    return all;
  }

  function makeDocxBlob(text) {
    var zip = buildZip({
      '[Content_Types].xml': CONTENT_TYPES,
      '_rels/.rels': RELS,
      'word/document.xml': documentXml(text)
    });
    return new Blob([zip], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    });
  }
})();

