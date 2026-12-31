/* =========================================================
 * script.js — 畫面互動（原生 JavaScript，無外部套件）
 * =======================================================*/
(() => {
  'use strict';
  const { DIMENSIONS, CATEGORIES, DOCS } = window.VDB_DATA;
  const E = window.VDB_ENGINE;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fmt = (v) => v.toFixed(3);
  const vecText = (v) => '[' + v.map((x) => x.toFixed(2)).join(', ') + ']';
  const el = (tag, props = {}, ...kids) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids);
    return node;
  };

  const FX = window.VDB_FX;
  // 平滑捲動（Lenis）；使用者偏好減少動態時停用
  if (window.VDB_VENDOR && !reduced) {
    const lenis = new window.VDB_VENDOR.Lenis({ autoRaf: true, lerp: .085, anchors: true });
    window.vdbLenis = lenis;
  }

  /* ---------- 捲動：進場動畫、進度條、導覽列 ---------- */
  const typedText = '我想找一些好吃的水果';
  let typing = false;
  function typeInput() {
    if (typing) return;
    typing = true;
    const out = $('#typed');
    if (reduced) { out.textContent = typedText; return; }
    let i = 0;
    const tick = () => {
      out.textContent = typedText.slice(0, ++i);
      if (i < typedText.length) setTimeout(tick, 130);
    };
    tick();
  }
  const io = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (!e.isIntersecting) return;
    e.target.classList.add('in');
    if ($('#typed', e.target)) typeInput();
    io.unobserve(e.target);
  }), { threshold: 0.12 });
  $$('.reveal').forEach((n) => io.observe(n));

  const sections = $$('main > section'), navLinks = $$('.topbar nav a');
  let ticking = false;
  function onScroll() {
    ticking = false;
    const max = document.documentElement.scrollHeight - innerHeight;
    $('#progress').style.transform = `scaleX(${max > 0 ? scrollY / max : 0})`;
    let current = sections[0].id;
    sections.forEach((s) => { if (s.getBoundingClientRect().top < innerHeight * 0.45) current = s.id; });
    navLinks.forEach((a) => a.setAttribute('aria-current', String(a.hash === '#' + current)));
  }
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  addEventListener('resize', onScroll);
  onScroll();

  if (FX) FX.stage();

  /* ---------- 02 比較 ---------- */
  $('#runCompare').addEventListener('click', () => {
    const q = typedText;
    const fill = (list, rows, label) => list.replaceChildren(...rows.map((r, i) => {
      const li = el('li', {}, el('span', { textContent: r.doc.text }), el('b', { textContent: label(r) }));
      li.style.animationDelay = i * .12 + 's';
      if (r.doc.metadata.category !== '水果') li.className = 'off';
      return li;
    }));
    fill($('#cmpKw'), E.keywordSearch(q), (r) => '命中 ' + r.hits.join('、'));
    fill($('#cmpVec'), E.vectorSearch(q), (r) => fmt(r.score));
    $('#cmpNote').textContent = '左邊命中「好吃」「水果」字面，因此找到牛肉麵與水果刀，卻漏掉沒寫出這兩個詞的芒果、草莓；右邊依示範向量的方向找到多種水果。真實系統常把兩者合併成「混合搜尋」。';
    $('#runCompare').textContent = '重新比較';
  });

  /* ---------- 03 流程圖示 ---------- */
  (() => {
    const q = E.embed('香甜的芒果').vector, max = Math.max(...q);
    const unit = q.map((v) => v / max);
    $('#embedBars').replaceChildren(...unit.map((v, i) => {
      const bar = el('i'); bar.style.setProperty('--h', Math.max(3, v * 76) + 'px');
      return el('span', {}, bar, DIMENSIONS[i]);
    }));
    $('#embedVec').textContent = vecText(unit) + '（8 維示範值）';
    $('#miniRank').replaceChildren(...E.vectorSearch('香甜的芒果', { k: 3 }).map((r) =>
      el('li', {}, el('span', { textContent: r.doc.text }), el('b', { textContent: fmt(r.score) }))));

    const slider = $('#angle');
    const update = () => {
      const deg = Number(slider.value), a = deg * Math.PI / 180, L = 135;
      const x = 40 + L * Math.cos(a), y = 150 - L * Math.sin(a);
      $('#vb').setAttribute('x2', x); $('#vb').setAttribute('y2', y);
      $('#vbLabel').setAttribute('x', x + 4); $('#vbLabel').setAttribute('y', Math.max(12, y - 4));
      $('#arc').setAttribute('d', `M80 150 A40 40 0 0 0 ${40 + 40 * Math.cos(a)} ${150 - 40 * Math.sin(a)}`);
      $('#angleOut').textContent = deg + '°';
      $('#cosOut').textContent = fmt(Math.abs(Math.cos(a)));
    };
    slider.addEventListener('input', update); update();
  })();

  /* ---------- 04 搜尋實驗室 ---------- */
  const lab = { mode: 'vector', category: 'all', query: '', results: [], qvec: null, selected: null };

  // 3D 投影：每個維度指定一個空間錨點，資料位置 = 以向量分量平方加權的平均
  const ANCHORS = [[-1,.6,.5],[-.7,-.7,.7],[-1,-.2,-.6],[1,.5,.2],[.3,-1,-.3],[.2,.1,1],[.6,-.5,.7],[.6,.6,-.9]];
  const project3 = (v) => {
    const p = [0, 0, 0]; let sum = 0;
    v.forEach((x, i) => { const w = x * x * x; sum += w; for (let k = 0; k < 3; k++) p[k] += w * ANCHORS[i][k]; });
    return sum ? p.map((c) => c / sum) : p;
  };
  const points = DOCS.map((doc, i) => {
    const p = project3(doc.vector);
    // 固定的微小偏移，避免點重疊
    return { doc, p: p.map((c, k) => c + Math.sin((i + 1) * (k + 3) * 1.7) * .17) };
  });

  const canvas = $('#space');
  const showTip = (doc) => {
    const tip = $('#tip'); tip.hidden = !doc;
    if (doc) tip.textContent = `${doc.id}｜${doc.metadata.category}｜${doc.text}`;
  };
  const space = FX ? FX.vectorSpace(canvas, $('#tags'), points, showTip) : { update() {}, rotate() {} };
  canvas.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-.15, 0], ArrowRight: [.15, 0], ArrowUp: [0, .12], ArrowDown: [0, -.12] }[e.key];
    if (!step) return;
    e.preventDefault(); space.rotate(...step);
  });

  function showCalc(r) {
    const box = $('#calc');
    if (!r || lab.mode !== 'vector') {
      box.replaceChildren(el('p', { textContent: lab.mode === 'keyword' ? '關鍵字模式比對字詞，不計算向量。分數 = 命中詞數 ÷ 查詢詞數。' : '尚無可計算的結果。' }));
      return;
    }
    const a = lab.qvec, b = r.doc.vector;
    const table = el('table');
    const row = (head, cells) => el('tr', {}, el('th', { scope: 'row', textContent: head }), ...cells.map((c) => el('td', { textContent: c })));
    table.append(row('維度', DIMENSIONS), row('A 查詢', a.map((v) => v.toFixed(2))), row('B ' + r.doc.id, b.map((v) => v.toFixed(2))), row('Aᵢ×Bᵢ', a.map((v, i) => (v * b[i]).toFixed(3))));
    const d = E.dot(a, b), na = E.norm(a), nb = E.norm(b);
    box.replaceChildren(table,
      el('p', { textContent: `A·B = ${d.toFixed(4)}　‖A‖ = ${na.toFixed(4)}　‖B‖ = ${nb.toFixed(4)}` }),
      el('p', { textContent: `cos θ = ${d.toFixed(4)} ÷ (${na.toFixed(4)} × ${nb.toFixed(4)}) = ${(d / (na * nb)).toFixed(4)}` }));
  }

  function renderResults() {
    const list = $('#results');
    $('#modeName').textContent = lab.mode === 'vector' ? 'Cosine Similarity' : '關鍵字比對';
    if (!lab.results.length) {
      const msg = lab.mode === 'keyword'
        ? '沒有任何資料包含這些關鍵字。可切換到向量模式比較。'
        : '示範詞典無法辨識這句話，因此不產生向量（零向量無法計算 Cosine）。試試：水果、飲料、旅遊、寵物、程式、運動。真實的 Embedding 模型沒有這種詞典限制。';
      list.replaceChildren(el('li', { className: 'empty-msg', textContent: msg }));
    } else {
      list.replaceChildren(...lab.results.map((r, i) => {
        const vector = lab.mode === 'vector';
        const bar = el('i'); bar.style.setProperty('--w', r.score * 100 + '%');
        const score = el('span', { className: 'r-score', textContent: vector ? '0.000' : `${r.hits.length}/${lab.terms.length}` });
        if (vector) countUp(score, r.score);
        const body = el(vector ? 'button' : 'div', { className: 'row' },
          el('span', { className: 'r-top' }, el('span', {}, el('em', { textContent: '#' + (i + 1) }), r.doc.text), score),
          el('span', { className: 'r-meta', textContent: `${r.doc.id} · ${r.doc.metadata.category}` + (vector ? '' : ` · 命中：${r.hits.join('、')}`) }),
          el('span', { className: 'bar' }, bar));
        if (vector) {
          body.type = 'button';
          body.setAttribute('aria-pressed', String(i === 0));
          body.addEventListener('click', () => {
            $$('button', list).forEach((x) => x.setAttribute('aria-pressed', String(x === body)));
            showCalc(r);
            showTip(r.doc);
          });
        }
        const li = el('li', {}, body); li.style.animationDelay = i * .09 + 's';
        return li;
      }));
    }
    showCalc(lab.results[0]);
    $('#status').textContent = `${$('#modeName').textContent}：找到 ${lab.results.length} 筆` + (lab.results[0] ? `，第一名是${lab.results[0].doc.text}` : '');
  }

  function countUp(node, target) {
    if (reduced) { node.textContent = fmt(target); return; }
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, Math.max(0, (t - t0) / 800));
      node.textContent = fmt(target * k);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function runSearch() {
    lab.query = $('#q').value.trim();
    const opts = { category: lab.category };
    const trace = [];
    showTip(null);
    if (!lab.query) {
      lab.results = []; space.update([], null, lab.category);
      $('#trace').replaceChildren(el('li', { textContent: '請先輸入要搜尋的內容。' }));
      $('#results').replaceChildren(); showCalc(null);
      return;
    }
    const scope = DOCS.filter((d) => lab.category === 'all' || d.metadata.category === lab.category).length;
    if (lab.mode === 'vector') {
      const { vector, matched } = E.embed(lab.query);
      lab.qvec = vector;
      lab.results = E.searchByVector(vector, opts);
      trace.push(['① 詞典比對', matched.length ? matched.join('、') : '沒有認得的詞']);
      trace.push(['② 模擬查詢向量', vecText(vector)]);
      trace.push(['③ Metadata 篩選', `${scope} 筆候選`]);
      trace.push(['④ 計算並排序', E.norm(vector) ? `逐筆計算 ${scope} 次 Cosine Similarity，取前 ${lab.results.length} 筆` : '零向量，略過']);
    } else {
      lab.terms = E.tokenize(lab.query);
      lab.results = E.keywordSearch(lab.query, opts);
      trace.push(['① 斷詞', lab.terms.join('、') || '沒有可用的詞']);
      trace.push(['② Metadata 篩選', `${scope} 筆候選`]);
      trace.push(['③ 字詞比對', `${lab.results.length} 筆顯示（最多 5 筆）`]);
    }
    $('#trace').replaceChildren(...trace.map(([k, v], i) => {
      const li = el('li', {}, el('b', { textContent: k }), v); li.style.animationDelay = i * .15 + 's'; return li;
    }));
    renderResults();
    space.update(lab.results, lab.mode === 'vector' && E.norm(lab.qvec) ? project3(lab.qvec) : null, lab.category);
  }

  $('#searchForm').addEventListener('submit', (e) => { e.preventDefault(); runSearch(); });
  $$('.chips [data-q]').forEach((b) => b.addEventListener('click', () => { $('#q').value = b.dataset.q; runSearch(); }));
  $$('.seg button').forEach((b) => b.addEventListener('click', () => {
    lab.mode = b.dataset.mode;
    $$('.seg button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    runSearch();
  }));
  Object.entries(CATEGORIES).forEach(([name, color]) => {
    $('#category').append(el('option', { value: name, textContent: name }));
    const li = el('li', { textContent: name }); li.style.setProperty('--c', color); $('#legend').append(li);
  });
  $('#category').addEventListener('change', (e) => { lab.category = e.target.value; runSearch(); });
  $('#dataTable').append(
    el('thead', {}, el('tr', {}, ...['ID', '原始文字', '分類', '示範向量（' + DIMENSIONS.join('/') + '）'].map((t) => el('th', { textContent: t })))),
    el('tbody', {}, ...DOCS.map((d) => el('tr', {}, ...[d.id, d.text, d.metadata.category, vecText(d.vector)].map((t) => el('td', { textContent: t }))))));
  runSearch();

  /* ---------- 05 應用：分頁（支援鍵盤左右鍵） ---------- */
  const tabs = $$('[role="tab"]');
  const selectTab = (tab) => tabs.forEach((t) => {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $('#' + t.getAttribute('aria-controls')).hidden = !on;
  });
  tabs.forEach((t, i) => {
    t.type = 'button';
    t.addEventListener('click', () => selectTab(t));
    t.addEventListener('keydown', (e) => {
      const move = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!move) return;
      const next = tabs[(i + move + tabs.length) % tabs.length];
      next.focus(); selectTab(next);
    });
  });

  /* RAG */
  const RAG = [
    ['文件切塊（Chunking）', '把長文件切成適當大小的段落，並記錄來源等 Metadata。', '段落 1：「期末專題需於第 18 週繳交。」\n段落 2：「分組人數上限為 4 人。」\nmetadata: { source: "課程大綱（虛構範例）" }'],
    ['Embedding', 'Embedding 模型把每個段落轉成向量。', '段落 1 → [0.12, -0.40, 0.88, …]\n段落 2 → [0.55,  0.07, -0.21, …]\n（示意數字）'],
    ['Vector Database', '儲存向量、原文與 Metadata，並建立索引（例如 HNSW）。', 'insert(id, vector, text, metadata)'],
    ['使用者問題', '問題用同一個 Embedding 模型轉成向量。', '「專題什麼時候要交？」 → [0.10, -0.38, 0.90, …]'],
    ['Semantic Search', '找出與問題向量最接近的段落；可加上權限、日期等篩選。', 'Top-1：段落 1（來源：課程大綱）'],
    ['LLM', '把問題和檢索到的段落組成提示詞。生成答案的是 LLM，不是向量資料庫。', '請只根據以下資料回答，沒有答案就說不知道。\n資料：期末專題需於第 18 週繳交。\n問題：專題什麼時候要交？'],
    ['AI Answer', '回覆答案並附上來源，方便使用者查證。檢索錯了，答案也可能跟著錯。', '「期末專題需在第 18 週繳交。」（來源：課程大綱）']
  ];
  const ragButtons = $$('[data-rag]');
  let ragTimer = 0;
  const showRag = (i) => {
    ragButtons.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.rag) === i)));
    $('#ragTitle').textContent = `${i + 1}. ${RAG[i][0]}`;
    $('#ragText').textContent = RAG[i][1];
    $('#ragCode').textContent = RAG[i][2];
  };
  ragButtons.forEach((b) => b.addEventListener('click', () => { clearInterval(ragTimer); showRag(Number(b.dataset.rag)); }));
  $('#ragPlay').addEventListener('click', () => {
    clearInterval(ragTimer);
    let i = 0; showRag(0);
    ragTimer = setInterval(() => { showRag(++i); if (i >= RAG.length - 1) clearInterval(ragTimer); }, 1800);
  });
  showRag(0);

  /* 客服對話（固定腳本） */
  const BOT = [
    ['我買的東西怎麼還沒到？', '檢索命中：〈物流配送進度查詢〉', '您可以到「我的訂單」查看物流狀態。若超過預計到貨日仍未收到，請提供訂單編號。'],
    ['我想把錢拿回來', '檢索命中：〈退款與退貨申請流程〉', '了解，您想申請退款。請在訂單頁點選「申請退貨／退款」並選擇原因。'],
    ['你們老闆是什麼星座？', '相似度低於門檻：知識庫沒有相關條目', '這個問題我沒有可靠的資料，需要的話可以為您轉接真人客服。']
  ];
  let botRun = 0;
  $$('[data-bot]').forEach((b) => b.addEventListener('click', () => {
    const [q, sys, a] = BOT[Number(b.dataset.bot)], run = ++botRun, chat = $('#chat');
    chat.replaceChildren(el('p', { className: 'me', textContent: q }));
    [['sys', sys], ['bot', a]].forEach(([c, t], i) => setTimeout(() => {
      if (run === botRun) chat.append(el('p', { className: c, textContent: t }));
    }, reduced ? 0 : 600 * (i + 1)));
  }));

  /* 推薦系統：平均向量 → Cosine 排序 */
  const likeIds = ['D01', 'D07', 'D12', 'D16', 'D18', 'D20'];
  function recommend() {
    const chosen = $$('#likes input:checked').map((c) => DOCS.find((d) => d.id === c.value));
    const list = $('#recList');
    if (!chosen.length) { list.replaceChildren(el('li', { textContent: '請至少勾選一項。' })); return; }
    const avg = DIMENSIONS.map((_, i) => chosen.reduce((s, d) => s + d.vector[i], 0) / chosen.length);
    list.replaceChildren(...E.searchByVector(avg, { k: 3, exclude: chosen.map((d) => d.id) }).map((r) =>
      el('li', {}, el('span', { textContent: r.doc.text }), el('b', { textContent: fmt(r.score) }))));
  }
  likeIds.forEach((id, i) => {
    const doc = DOCS.find((d) => d.id === id);
    const box = el('input', { type: 'checkbox', value: id, checked: i === 0 });
    box.addEventListener('change', recommend);
    $('#likes').append(el('label', {}, box, doc.text));
  });
  recommend();

  /* 圖片搜尋：用程式繪圖，再讀取像素做顏色直方圖 */
  const IMAGES = [
    ['夕陽', '#ff7a45', '#7b2d6b', '#ffd166'], ['橘子', '#ffd9a0', '#ffb45c', '#ff7a1a'],
    ['海洋', '#8fd3ff', '#0b4f9c', '#ffffff'], ['藍色星球', '#050a2a', '#10245e', '#3b82ff'],
    ['森林', '#bde8c0', '#14532d', '#2f9e5b'], ['葉子', '#e9f7d5', '#7cc576', '#1f7a3f'],
    ['紫夜', '#1a0b3b', '#5b2a9d', '#d8b4fe'], ['花火', '#14061f', '#7b2d6b', '#ff7a45']
  ];
  const images = IMAGES.map(([name, top, bottom, spot], n) => {
    const c = el('canvas', { width: 80, height: 80 }), g = c.getContext('2d', { willReadFrequently: true });
    const grad = g.createLinearGradient(0, 0, 0, 80);
    grad.addColorStop(0, top); grad.addColorStop(1, bottom);
    g.fillStyle = grad; g.fillRect(0, 0, 80, 80);
    g.fillStyle = spot; g.beginPath(); g.arc(30 + (n * 7) % 26, 34 + (n * 11) % 18, 17, 0, 6.29); g.fill();
    // 特徵向量：RGB 各分 3 級，共 27 維
    const data = g.getImageData(0, 0, 80, 80).data, hist = new Array(27).fill(0);
    for (let i = 0; i < data.length; i += 4) {
      const q = (v) => Math.min(2, Math.floor(v / 86));
      hist[q(data[i]) * 9 + q(data[i + 1]) * 3 + q(data[i + 2])]++;
    }
    c.setAttribute('aria-hidden', 'true');
    return { name, canvas: c, vector: hist };
  });
  const copy = (src) => {
    const c = el('canvas', { width: 80, height: 80 });
    c.getContext('2d').drawImage(src, 0, 0);
    c.setAttribute('aria-hidden', 'true');
    return c;
  };
  images.forEach((img, i) => {
    const b = el('button', { type: 'button' }, img.canvas, img.name);
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => {
      $$('#gallery button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      const rank = images.filter((_, j) => j !== i).map((o) => ({ o, s: E.cosine(img.vector, o.vector) })).sort((x, y) => y.s - x.s).slice(0, 3);
      $('#imgLabel').textContent = `與「${img.name}」最相似（Cosine Similarity）`;
      $('#imgRank').replaceChildren(...rank.map((r) => el('li', {}, copy(r.o.canvas), `${r.o.name} ${fmt(r.s)}`)));
    });
    $('#gallery').append(b);
  });
  $('#gallery button').click();

  /* 程式碼搜尋：示範向量 [排序, 去重, 驗證] */
  const CODE = [
    { v: [.97, .15, .02], c: 'const arrange = (xs) =>\n  [...xs].sort((a, b) => a - b);' },
    { v: [.12, .98, .03], c: 'const uniq = (xs) =>\n  [...new Set(xs)];' },
    { v: [.02, .05, .99], c: 'const chk = (s) =>\n  /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(s);' }
  ];
  const CODE_Q = [[1, .1, 0], [.1, 1, 0], [0, .05, 1]];
  const codeButtons = $$('[data-code]');
  codeButtons.forEach((b) => b.addEventListener('click', () => {
    const q = CODE_Q[Number(b.dataset.code)];
    codeButtons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    $('#codeRank').replaceChildren(...CODE.map((s) => ({ s, score: E.cosine(q, s.v) })).sort((a, z) => z.score - a.score)
      .map((r) => el('div', {}, el('b', { textContent: fmt(r.score) }), el('pre', {}, el('code', { textContent: r.s.c })))));
  }));
  codeButtons[0].click();

  /* ---------- 06 HNSW 簡化示範 ---------- */
  (() => {
    // 固定亂數種子，讓每次開啟的圖相同
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const nodes = Array.from({ length: 34 }, (_, i) => ({ x: .05 + ((i % 7) + rnd() * .8) / 7.8 * .9, y: .08 + (Math.floor(i / 7) + rnd() * .8) / 5 * .84 }));
    const order = nodes.map((_, i) => i).sort(() => rnd() - .5);
    const layers = [order.slice(0, 4), order.slice(0, 12), order.slice()]; // 上 → 下
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const graphs = layers.map((ids, L) => {
      const adj = new Map(ids.map((i) => [i, new Set()]));
      const M = L === 0 ? 2 : 3;
      ids.forEach((i) => ids.filter((j) => j !== i).sort((a, b) => dist(nodes[i], nodes[a]) - dist(nodes[i], nodes[b])).slice(0, M)
        .forEach((j) => { adj.get(i).add(j); adj.get(j).add(i); }));
      return adj;
    });
    let query = { x: .82, y: .7 }, path = [];
    const view = FX ? FX.hnsw($('#hnswCanvas'), nodes, graphs) : { show() {} };

    function search() {
      let cur = layers[0][0];
      path = [{ L: 0, i: cur }];
      const log = [];
      graphs.forEach((adj, L) => {
        if (L) path.push({ L, i: cur });
        let hops = 0;
        for (;;) {
          let best = cur;
          adj.get(cur).forEach((j) => { if (dist(nodes[j], query) < dist(nodes[best], query)) best = j; });
          if (best === cur) break;
          cur = best; hops++; path.push({ L, i: cur });
        }
        log.push(`第 ${2 - L} 層：移動 ${hops} 步，停在節點 ${cur}`);
      });
      const truth = nodes.map((n, i) => i).sort((a, b) => dist(nodes[a], query) - dist(nodes[b], query))[0];
      log.push(truth === cur ? '與逐筆比對的最近點相同 ✓' : `逐筆比對的最近點是 ${truth}：這就是「近似」搜尋可能漏掉的情況`);
      $('#hnswLog').replaceChildren(...log.flatMap((t) => [t, el('br')]));
      view.show(path, query);
    }

    // 進入畫面時才開始播放
    new IntersectionObserver(([e], obs) => { if (e.isIntersecting) { view.show(path, query); obs.disconnect(); } }, { threshold: .4 }).observe($('#hnswCanvas'));
    search();
    $('#hnswRun').addEventListener('click', () => {
      query = { x: .08 + Math.random() * .84, y: .1 + Math.random() * .8 };
      search();
    });
  })();
})();
