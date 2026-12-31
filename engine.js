/* =========================================================
 * engine.js — 搜尋引擎（純函式，不操作畫面，方便單獨測試）
 * =======================================================*/
(function (root) {
  'use strict';
  const DATA = typeof require === 'function' && typeof module !== 'undefined' ? require('./data.js') : root.VDB_DATA;

  const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
  const norm = (a) => Math.sqrt(dot(a, a));

  /* Cosine Similarity = (A · B) / (‖A‖ × ‖B‖)
   * 零向量沒有方向，相似度未定義，回傳 null。 */
  function cosine(a, b) {
    if (a.length !== b.length) throw new Error('向量維度必須相同');
    const na = norm(a), nb = norm(b);
    if (na === 0 || nb === 0) return null;
    return dot(a, b) / (na * nb);
  }

  /* 模擬 Embedding：找出查詢中的詞彙，將人工權重相加。
   * 長詞優先比對，避免「果汁」又被其他短詞重複計算。 */
  function embed(query) {
    let rest = String(query).toLowerCase();
    const vector = new Array(DATA.DIMENSIONS.length).fill(0);
    const matched = [];
    Object.keys(DATA.LEXICON)
      .sort((a, b) => b.length - a.length)
      .forEach((word) => {
        if (!rest.includes(word)) return;
        matched.push(word);
        DATA.LEXICON[word].forEach((v, i) => { vector[i] += v; });
        rest = rest.split(word).join(' ');
      });
    return { vector, matched };
  }

  /* 關鍵字搜尋用的簡易中文斷詞：移除常見虛詞後，取雙字詞（bigram） */
  const STOP = ['我想要', '我想找', '我想', '請問', '幫我', '推薦', '有沒有', '有什麼', '一些', '一下', '哪裡', '什麼', '怎麼', '如何', '可以', '適合', '找', '的', '了', '嗎', '呢', '我', '要', '想', '和', '與', '跟'];
  function tokenize(query) {
    let s = String(query).toLowerCase();
    STOP.forEach((w) => { s = s.split(w).join(' '); });
    const terms = new Set();
    (s.match(/[a-z0-9]+|[\u4e00-\u9fff]+/g) || []).forEach((seg) => {
      if (/^[a-z0-9]+$/.test(seg) || seg.length <= 2) terms.add(seg);
      else for (let i = 0; i < seg.length - 1; i++) terms.add(seg.slice(i, i + 2));
    });
    return [...terms];
  }

  /* 傳統關鍵字搜尋：分數 = 命中詞數 / 查詢詞數 */
  function keywordSearch(query, { category = 'all', k = 5 } = {}) {
    const terms = tokenize(query);
    return DATA.DOCS
      .filter((doc) => category === 'all' || doc.metadata.category === category)
      .map((doc) => {
        const text = doc.text.toLowerCase();
        const hits = terms.filter((t) => text.includes(t));
        return { doc, hits, score: terms.length ? hits.length / terms.length : 0 };
      })
      .filter((r) => r.hits.length > 0)
      .sort((a, b) => b.score - a.score || a.doc.id.localeCompare(b.doc.id))
      .slice(0, k);
  }

  /* 向量相似度搜尋（暴力法：與每一筆比較，屬於精確的最近鄰搜尋） */
  function searchByVector(vector, { category = 'all', k = 5, exclude = [] } = {}) {
    if (norm(vector) === 0) return [];
    return DATA.DOCS
      .filter((doc) => (category === 'all' || doc.metadata.category === category) && !exclude.includes(doc.id))
      .map((doc) => ({ doc, score: cosine(vector, doc.vector) }))
      .sort((a, b) => b.score - a.score || a.doc.id.localeCompare(b.doc.id))
      .slice(0, k);
  }
  const vectorSearch = (query, opts) => searchByVector(embed(query).vector, opts);

  root.VDB_ENGINE = { dot, norm, cosine, embed, tokenize, keywordSearch, vectorSearch, searchByVector };
  if (typeof module !== 'undefined') module.exports = root.VDB_ENGINE;
})(typeof window !== 'undefined' ? window : globalThis);
