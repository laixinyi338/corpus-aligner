'use strict';

/* =========================================================================
 * 平行语料对齐标注工具 —— 核心逻辑
 * 全部使用原生 JavaScript，无任何第三方依赖。
 * 核心算法部分为纯函数，末尾通过 module.exports 暴露，便于用 Node 单测。
 * ========================================================================= */

/* -------------------------------------------------------------------------
 * 一、核心算法（纯函数）
 * ----------------------------------------------------------------------- */

/**
 * 将一段文本按句末标点切分为句子数组。
 * 处理规则：
 *   1. 先按空行分段；
 *   2. 中文标点（。！？；等）直接切分；
 *   3. 英文句点仅在「行尾」或「句点 + 空格 + 大写字母」处切分，
 *      避免把小数 3.14、缩写 Dr. Smith 误切开。
 * @param {string} text
 * @returns {string[]}
 */
function splitSentences(text) {
  const result = [];
  if (!text) return result;

  // 常见缩写白名单：这些词后面的句点不视为句末
  const ABBREV = ['dr', 'mr', 'mrs', 'ms', 'prof', 'sr', 'jr', 'inc', 'ltd', 'co',
                  'corp', 'vs', 'etc', 'no', 'fig', 'e.g', 'i.e', 'st', 'approx'];

  text.split(/\n+/).forEach(function (line) {
    line = line.trim();
    if (!line) return;

    const chars = Array.from(line);
    let buf = '';
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      buf += c;

      // 中文句末标点：直接切
      if ('。！？!?；;…'.indexOf(c) !== -1) {
        result.push(buf.trim());
        buf = '';
        continue;
      }

      // 英文句点：需判断是否为句末
      if (c === '.') {
        const next = chars[i + 1];
        const next2 = chars[i + 2];
        const atEnd = (next === undefined);
        const beforeCapital = next && /\s/.test(next) && next2 && /[A-Z"'(]/.test(next2);
        const m = buf.match(/([A-Za-z]+(?:\.[A-Za-z]+)*)\.$/);
        const isAbbrev = m && ABBREV.indexOf(m[1].toLowerCase()) !== -1;
        // 数字之间（如 3.14）已在 atEnd/beforeCapital 判断中排除
        if ((atEnd || beforeCapital) && !isAbbrev) {
          result.push(buf.trim());
          buf = '';
        }
      }
    }
    if (buf.trim()) result.push(buf.trim());
  });

  return result.filter(function (s) { return s.length > 0; });
}

/**
 * 提取文本中的全部数字，用 "|" 连接成锚点串。
 * 双语对齐中数字是极强的对应信号（年份、金额、编号等）。
 * @param {string} s
 * @returns {string}
 */
function extractNumbers(s) {
  const nums = s.match(/\d+(?:[.,]\d+)*/g) || [];
  return nums.join('|');
}

/**
 * 计算文本的「信息量单位」，使中英文长度可比较。
 * 经验值：1 个英文单词 ≈ 1.7 个汉字的信息量。
 * @param {string} s
 * @returns {number}
 */
function infoUnits(s) {
  const cn = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const en = (s.match(/[A-Za-z][A-Za-z'-]*/g) || []).length;
  const digits = (s.match(/\d+/g) || []).length;
  return cn + en * 1.7 + digits * 1.2;
}

/**
 * 计算一段源语与一段目标语构成对齐对的匹配分数，分数越高越可能对齐。
 * 打分依据：
 *   - 数字锚点完全一致：强加分（+8）；一边有数一边无数：扣分；
 *   - 信息量比例接近 1：加分；偏离越大扣分越多。
 * @param {string} srcText
 * @param {string} tgtText
 * @returns {number}
 */
function pairScore(srcText, tgtText) {
  let score = 0;

  const sn = extractNumbers(srcText);
  const tn = extractNumbers(tgtText);
  if (sn && tn) {
    score += (sn === tn) ? 8 : -1.5;
  } else if (sn || tn) {
    score -= 1.0;
  }

  const si = infoUnits(srcText);
  const ti = infoUnits(tgtText);
  if (si > 0 && ti > 0) {
    const logRatio = Math.log(si / ti);
    score -= Math.abs(logRatio) * 2.2;
  }

  return score;
}

/**
 * 动态规划求最佳对齐。
 * 允许 1:1、1:2、2:1、1:0（源句无译文）、0:1（译文无源句）五种关系。
 * @param {string[]} src 源语句子数组
 * @param {string[]} tgt 目标语句子数组
 * @returns {Array<{src:number[], tgt:number[]}>} 对齐对（下标数组）
 */
function alignSentences(src, tgt) {
  const m = src.length;
  const n = tgt.length;
  const NEG = -1e9;
  const GAP = -1.6;          // 无对应句子的惩罚
  const MERGE_BONUS = 0.25;  // 轻微鼓励合并，使 1:2 / 2:1 在合理时触发

  const dp = [];
  const choice = [];
  for (let i = 0; i <= m; i++) {
    dp.push(new Array(n + 1).fill(NEG));
    choice.push(new Array(n + 1).fill(null));
  }
  dp[0][0] = 0;

  for (let i = 0; i <= m; i++) {
    for (let j = 0; j <= n; j++) {
      if (i === 0 && j === 0) continue;
      let best = NEG;
      let bestChoice = null;

      if (i >= 1 && j >= 1 && dp[i - 1][j - 1] > NEG) {
        const v = dp[i - 1][j - 1] + pairScore(src[i - 1], tgt[j - 1]);
        if (v > best) { best = v; bestChoice = '11'; }
      }
      if (i >= 1 && dp[i - 1][j] > NEG) {
        const v = dp[i - 1][j] + GAP;
        if (v > best) { best = v; bestChoice = '10'; }
      }
      if (j >= 1 && dp[i][j - 1] > NEG) {
        const v = dp[i][j - 1] + GAP;
        if (v > best) { best = v; bestChoice = '01'; }
      }
      if (i >= 2 && j >= 1 && dp[i - 2][j - 1] > NEG) {
        const v = dp[i - 2][j - 1] + pairScore(src[i - 2] + ' ' + src[i - 1], tgt[j - 1]) + MERGE_BONUS;
        if (v > best) { best = v; bestChoice = '21'; }
      }
      if (i >= 1 && j >= 2 && dp[i - 1][j - 2] > NEG) {
        const v = dp[i - 1][j - 2] + pairScore(src[i - 1], tgt[j - 2] + ' ' + tgt[j - 1]) + MERGE_BONUS;
        if (v > best) { best = v; bestChoice = '12'; }
      }

      dp[i][j] = best;
      choice[i][j] = bestChoice;
    }
  }

  // 回溯路径
  const pairs = [];
  let i = m, j = n;
  while (i > 0 || j > 0) {
    const c = choice[i][j];
    if (c === '11') {
      pairs.unshift({ src: [i - 1], tgt: [j - 1] }); i--; j--;
    } else if (c === '10') {
      pairs.unshift({ src: [i - 1], tgt: [] }); i--;
    } else if (c === '01') {
      pairs.unshift({ src: [], tgt: [j - 1] }); j--;
    } else if (c === '21') {
      pairs.unshift({ src: [i - 2, i - 1], tgt: [j - 1] }); i -= 2; j--;
    } else if (c === '12') {
      pairs.unshift({ src: [i - 1], tgt: [j - 2, j - 1] }); i--; j -= 2;
    } else {
      // 兜底：避免死循环
      if (i > 0) { pairs.unshift({ src: [i - 1], tgt: [] }); i--; }
      else { pairs.unshift({ src: [], tgt: [j - 1] }); j--; }
    }
  }
  return pairs;
}

/** 粗略检测文本主要语言，用于生成 TMX 的 xml:lang 属性 */
function detectLang(text) {
  const cn = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const jp = (text.match(/[\u3040-\u30ff]/g) || []).length;
  const total = text.replace(/\s/g, '').length || 1;
  if (jp / total > 0.15) return 'ja-JP';
  if (cn / total > 0.25) return 'zh-CN';
  return 'en-US';
}

/* -------------------------------------------------------------------------
 * 二、示例数据（含 1:2 与 2:1 复杂对齐，用于演示算法能力）
 * ----------------------------------------------------------------------- */
const SAMPLE_SRC = [
  '人工智能正在深刻改变翻译行业。',
  '机器翻译的质量在过去十年中显著提升。',
  '然而，完全依赖机器翻译仍然存在风险。',
  '因此，译后编辑成为不可或缺的环节。',
  '译员需要掌握相关技术工具，包括计算机辅助翻译工具和术语数据库。',
  '术语管理和语料库建设尤为重要。',
  '未来的翻译人才应具备复合能力。',
  '这已成为行业共识。'
].join('\n');

const SAMPLE_TGT = [
  'Artificial intelligence is profoundly transforming the translation industry.',
  'The quality of machine translation has improved significantly over the past decade.',
  'However, relying solely on machine translation still carries risks.',
  'Therefore, post-editing has become an indispensable step.',
  'Translators need to master relevant technical tools.',
  'This includes CAT tools and terminology databases.',
  'Terminology management and corpus building are particularly important, and future translators should possess interdisciplinary competencies.',
  'This has become an industry consensus.'
].join('\n');

/* -------------------------------------------------------------------------
 * 三、应用状态与 DOM 操作
 * ----------------------------------------------------------------------- */
let pairs = [];                 // 当前对齐结果：[{src:string[], tgt:string[]}, ...]
let srcSentences = [];          // 原始切分结果，供「重新对齐」使用
let tgtSentences = [];
let dragIndex = null;

const $ = function (id) { return document.getElementById(id); };

function setStat(msg) { $('stat').textContent = msg; }

/** 执行切分 + 对齐，并渲染结果 */
function runAlign() {
  const srcRaw = $('srcText').value.trim();
  const tgtRaw = $('tgtText').value.trim();

  if (!srcRaw || !tgtRaw) {
    setStat('请先输入原文和译文');
    return;
  }

  srcSentences = splitSentences(srcRaw);
  tgtSentences = splitSentences(tgtRaw);

  const result = alignSentences(srcSentences, tgtSentences);
  pairs = result.map(function (p) {
    return {
      src: p.src.map(function (k) { return srcSentences[k]; }),
      tgt: p.tgt.map(function (k) { return tgtSentences[k]; })
    };
  });

  const multi = pairs.filter(function (p) { return p.src.length > 1 || p.tgt.length > 1; }).length;
  render();
  setStat('切分：原文 ' + srcSentences.length + ' 句 / 译文 ' + tgtSentences.length +
          ' 句；对齐 ' + pairs.length + ' 组（其中复杂对齐 ' + multi + ' 组）');
}

/** 渲染对齐结果表格 */
function render() {
  const area = $('resultArea');
  if (!pairs.length) {
    area.innerHTML = '<div class="empty-state">点击「自动对齐」后，结果将显示在这里。</div>';
    return;
  }

  const aligned = pairs.filter(function (p) { return p.src.length && p.tgt.length; }).length;
  let html = '<div class="summary">共 <b>' + pairs.length + '</b> 组对齐单元，其中双语齐全 <b>' +
             aligned + '</b> 组，单语单元 <b>' + (pairs.length - aligned) + '</b> 组。</div>';

  pairs.forEach(function (p, idx) {
    const multiClass = (p.src.length > 1 || p.tgt.length > 1 || !p.src.length || !p.tgt.length) ? ' multi' : '';
    const tagText = p.src.length > 1 ? (p.src.length + ':1') :
                    p.tgt.length > 1 ? ('1:' + p.tgt.length) :
                    (!p.src.length || !p.tgt.length) ? '单语' : '1:1';

    html += '<div class="pair-row" draggable="true" data-index="' + idx + '">' +
      '<div class="row-head">' +
        '<span class="handle" title="拖动排序">⠿</span>' +
        '<span class="row-id">#' + (idx + 1) + '</span>' +
        '<span class="tag' + multiClass + '">' + tagText + '</span>' +
        '<div class="row-actions">' +
          '<button class="icon-btn" data-act="up" title="上移">↑</button>' +
          '<button class="icon-btn" data-act="down" title="下移">↓</button>' +
          '<button class="icon-btn" data-act="merge" title="与下一行合并">合并↓</button>' +
          '<button class="icon-btn" data-act="split" title="拆分为多行">拆分</button>' +
          '<button class="icon-btn danger" data-act="del" title="删除本行">删除</button>' +
        '</div>' +
      '</div>' +
      '<div class="row-body">' +
        '<div class="cell"><span class="cell-label">原文</span>' +
          '<textarea data-field="src" spellcheck="false">' + escapeHtml(p.src.join('\n')) + '</textarea></div>' +
        '<div class="cell"><span class="cell-label">译文</span>' +
          '<textarea data-field="tgt" spellcheck="false">' + escapeHtml(p.tgt.join('\n')) + '</textarea></div>' +
      '</div>' +
    '</div>';
  });

  area.innerHTML = html;
  bindRowEvents();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

/** 绑定行内按钮、文本编辑与拖拽事件 */
function bindRowEvents() {
  const rows = Array.from(document.querySelectorAll('.pair-row'));

  rows.forEach(function (row) {
    const idx = Number(row.dataset.index);

    // 行内操作按钮
    row.querySelectorAll('.icon-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const act = btn.dataset.act;
        if (act === 'up' && idx > 0) {
          [pairs[idx - 1], pairs[idx]] = [pairs[idx], pairs[idx - 1]];
        } else if (act === 'down' && idx < pairs.length - 1) {
          [pairs[idx + 1], pairs[idx]] = [pairs[idx], pairs[idx + 1]];
        } else if (act === 'merge' && idx < pairs.length - 1) {
          const next = pairs[idx + 1];
          pairs[idx].src = pairs[idx].src.concat(next.src);
          pairs[idx].tgt = pairs[idx].tgt.concat(next.tgt);
          pairs.splice(idx + 1, 1);
        } else if (act === 'split') {
          const srcArr = pairs[idx].src.length ? pairs[idx].src : [''];
          const tgtArr = pairs[idx].tgt;
          const expanded = srcArr.map(function (s, k) {
            return { src: [s], tgt: k === 0 ? tgtArr.slice() : [] };
          });
          pairs.splice(idx, 1, ...expanded);
        } else if (act === 'del') {
          pairs.splice(idx, 1);
        } else {
          return;
        }
        render();
      });
    });

    // 文本框编辑：只在 change 时同步数据，避免输入过程中重渲染导致失焦
    row.querySelectorAll('textarea').forEach(function (ta) {
      ta.addEventListener('change', function () {
        const field = ta.dataset.field;
        pairs[idx][field] = ta.value.split('\n').map(function (s) { return s.trim(); })
                              .filter(function (s) { return s.length > 0; });
        render();
      });
    });

    // HTML5 拖拽排序
    row.addEventListener('dragstart', function (e) {
      dragIndex = idx;
      row.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
    });
    row.addEventListener('dragend', function () {
      row.classList.remove('dragging');
      document.querySelectorAll('.pair-row').forEach(function (r) { r.classList.remove('drop-target'); });
      dragIndex = null;
    });
    row.addEventListener('dragover', function (e) {
      e.preventDefault();
      row.classList.add('drop-target');
      e.dataTransfer.dropEffect = 'move';
    });
    row.addEventListener('dragleave', function () { row.classList.remove('drop-target'); });
    row.addEventListener('drop', function (e) {
      e.preventDefault();
      row.classList.remove('drop-target');
      if (dragIndex === null || dragIndex === idx) return;
      const moved = pairs.splice(dragIndex, 1)[0];
      pairs.splice(idx, 0, moved);
      render();
    });
  });
}

/* -------------------------------------------------------------------------
 * 四、导出功能
 * ----------------------------------------------------------------------- */

function escapeXml(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c];
  });
}

function buildTSV() {
  const head = 'source\ttarget\n';
  return head + pairs.map(function (p) {
    return p.src.join(' ') + '\t' + p.tgt.join(' ');
  }).join('\n') + '\n';
}

function buildJSON() {
  const data = pairs.map(function (p) {
    return { source: p.src, target: p.tgt };
  });
  return JSON.stringify(data, null, 2);
}

function buildTMX() {
  const srcRaw = $('srcText').value;
  const tgtRaw = $('tgtText').value;
  const sl = $('srcLang').value || detectLang(srcRaw);
  const tl = $('tgtLang').value || detectLang(tgtRaw);

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<tmx version="1.4">\n';
  xml += '  <header creationtool="Parallel Corpus Aligner" creationtoolversion="1.0" ' +
         'segtype="sentence" o-tmf="PlainText" adminlang="en-US" ' +
         'srclang="' + escapeXml(sl) + '" datatype="PlainText"/>\n';
  xml += '  <body>\n';
  pairs.forEach(function (p) {
    if (!p.src.length && !p.tgt.length) return;
    xml += '    <tu>\n';
    xml += '      <tuv xml:lang="' + escapeXml(sl) + '"><seg>' + escapeXml(p.src.join(' ')) + '</seg></tuv>\n';
    xml += '      <tuv xml:lang="' + escapeXml(tl) + '"><seg>' + escapeXml(p.tgt.join(' ')) + '</seg></tuv>\n';
    xml += '    </tu>\n';
  });
  xml += '  </body>\n</tmx>\n';
  return xml;
}

function download(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
}

/* -------------------------------------------------------------------------
 * 五、初始化事件
 * ----------------------------------------------------------------------- */
if (typeof document !== 'undefined') {
document.addEventListener('DOMContentLoaded', function () {
  $('btnSample').addEventListener('click', function () {
    $('srcText').value = SAMPLE_SRC;
    $('tgtText').value = SAMPLE_TGT;
    $('srcLang').value = 'zh-CN';
    $('tgtLang').value = 'en-US';
    setStat('示例已载入，点击「自动对齐」查看效果');
  });

  $('btnAlign').addEventListener('click', runAlign);

  $('btnClear').addEventListener('click', function () {
    $('srcText').value = '';
    $('tgtText').value = '';
    pairs = [];
    srcSentences = [];
    tgtSentences = [];
    render();
    setStat('已清空');
  });

  document.querySelectorAll('[data-export]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (!pairs.length) {
        setStat('请先完成对齐，再导出');
        return;
      }
      const type = btn.dataset.export;
      if (type === 'tsv') download('aligned-corpus.tsv', buildTSV(), 'text/tab-separated-values;charset=utf-8');
      else if (type === 'json') download('aligned-corpus.json', buildJSON(), 'application/json;charset=utf-8');
      else if (type === 'tmx') download('aligned-corpus.tmx', buildTMX(), 'application/xml;charset=utf-8');
      setStat('已导出 ' + type.toUpperCase() + ' 文件');
    });
  });
});
}

/* 便于在 Node 环境中对核心算法做单元测试 */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { splitSentences, extractNumbers, infoUnits, pairScore, alignSentences, detectLang };
}
