/**
 * 3D 專利知識圖譜資料建構與語意關聯分析工具 (3D Knowledge Graph Utilities)
 * 負責從專利清單中萃取 Nodes（專利節點）、Groups（依心智圖階層分群），
 * 並結合心智圖多維度標籤與中英文文本 TF-IDF 語意相似度計算 Links（關聯強度百分比）。
 */

import { findFieldKeyCaseInsensitive, getPatentPubNumber } from './patentUtils';

// 日間 / 夜間模式高對比群組色盤 (夜間模式採用亮麗霓虹色系)
const DARK_GROUP_PALETTE = [
  '#00f5ff', // Electric Neon Cyan
  '#ff2a85', // Neon Magenta Pink
  '#39ff14', // Laser Neon Green
  '#ffe600', // Cyber Neon Yellow
  '#b537f2', // Electric Neon Purple
  '#ff6b00', // Neon Blaze Orange
  '#00ffa3', // Neon Mint
  '#2979ff', // Electric Plasma Blue
  '#ff4d6d', // Neon Coral Red
  '#c8ff00', // Acid Neon Lime
  '#00d4ff', // Bright Aqua Glow
  '#f72585'  // Hyper Pink
];

// 日間模式群組色盤 (亮度調整於原深色系與夜間霓虹色系之間，兼具高辨識度與明亮霓虹感)
const LIGHT_GROUP_PALETTE = [
  '#00bae8', // Bright Sky Cyan (between #0284c7 & #00f5ff)
  '#9b5de5', // Bright Violet (between #7c3aed & #b537f2)
  '#10d478', // Bright Emerald (between #059669 & #39ff14)
  '#f5ae00', // Bright Golden Amber (between #d97706 & #ffe600)
  '#f43f8e', // Bright Magenta Pink (between #db2777 & #ff2a85)
  '#ff6d1a', // Bright Neon Orange (between #ea580c & #ff6b00)
  '#14d49e', // Bright Mint Teal (between #0d9488 & #00ffa3)
  '#3b82f6', // Bright Plasma Blue (between #2563eb & #2979ff)
  '#b44cf2', // Bright Electric Purple (between #9333ea & #b537f2)
  '#f43f5e', // Bright Coral Red (between #dc2626 & #ff4d6d)
  '#9be014', // Bright Lime Green (between #65a30d & #c8ff00)
  '#e838b5'  // Bright Fuchsia Pink (between #c026d3 & #f72585)
];

const TITLE_CANDIDATES = [
  'Title', 'title', 'Patent Title', '專利名稱', '發明名稱', '名稱', '標題', 'Title (Translated)(English)'
];

const ABSTRACT_CANDIDATES = [
  'Abstract', 'abstract', 'Patent Abstract', '專利摘要', '摘要', 'Abstract (Translated)(English)'
];

const ASSIGNEE_CANDIDATES = [
  'Optimized Assignee', 'Assignee/Applicant', 'Assignee', 'Applicant', '專利權人', '申請人'
];

const DATE_CANDIDATES = [
  'Application Date', 'application date', '申請日', '申請日期', 'app_date', 'application_date',
  'Publication Date', '公開日', '公告日'
];

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'for', 'on', 'with', 'by', 'as', 'at', 'from',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'that', 'this', 'which', 'it', 'its', 'such',
  'method', 'apparatus', 'device', 'system', 'comprising', 'including', 'wherein', 'thereof',
  '一種', '以及', '進行', '透過', '用於', '具有', '包括', '包含', '提供', '利用', '本發明', '該'
]);

/**
 * 解析多值分類欄位字串為陣列
 */
export const parseCategoryValues = (rawVal, showOtherCategories = true) => {
  let values = [];
  if (!rawVal || (Array.isArray(rawVal) && rawVal.length === 0)) {
    values = ['其他'];
  } else if (typeof rawVal === 'string') {
    if (rawVal.includes(',') || rawVal.includes('、')) {
      values = rawVal.split(/[,、]/).map(s => s.trim()).filter(Boolean);
    } else {
      const trimmed = rawVal.trim();
      values = trimmed ? [trimmed] : ['其他'];
    }
  } else if (Array.isArray(rawVal)) {
    values = rawVal.map(v => String(v).trim()).filter(Boolean);
  } else {
    values = [String(rawVal).trim()];
  }

  values = [...new Set(values)];
  if (!showOtherCategories) {
    values = values.filter(v => v !== '其他');
  }
  return values;
};

/**
 * 中英文混合分詞 (英文單詞 + 中文 2-gram) 用於輕量級語意 TF-IDF 計算
 */
const tokenizeBilingual = (text) => {
  if (!text || typeof text !== 'string') return [];
  const lower = text.toLowerCase();
  const tokens = [];

  // 1. 英文 / 數字詞彙 (長度 >= 2)
  const enMatches = lower.match(/[a-z0-9]{2,}/g);
  if (enMatches) {
    for (const w of enMatches) {
      if (!STOP_WORDS.has(w)) tokens.push(w);
    }
  }

  // 2. 中文連續字元序列切出 2-gram
  const zhSegments = lower.match(/[\u4e00-\u9fff]{2,}/g);
  if (zhSegments) {
    for (const seg of zhSegments) {
      if (seg.length === 2) {
        if (!STOP_WORDS.has(seg)) tokens.push(seg);
      } else {
        for (let i = 0; i < seg.length - 1; i++) {
          const bigram = seg.slice(i, i + 2);
          if (!STOP_WORDS.has(bigram)) tokens.push(bigram);
        }
      }
    }
  }

  return tokens;
};

/**
 * 截斷過長標題以利 3D 空間懸浮閱讀
 */
export const truncateLabel = (text, maxLen = 22) => {
  if (!text) return '';
  const str = String(text).trim();
  if (str.length <= maxLen) return str;
  return `${str.slice(0, maxLen)}…`;
};

/**
 * 建構 3D 知識圖譜資料 (Nodes, Links, Groups)
 *
 * @param {Array} patentsArray - 專利資料陣列 (不對母體去重，完整保留心智圖特徵)
 * @param {Array} levelHierarchy - 左側心智圖階層順序陣列
 * @param {Object} options - 設定選項 { theme, showOtherCategories, minScorePct, maxLinksPerNode }
 * @returns {{ nodes: Array, links: Array, groups: Array }}
 */
export const buildForceGraphData = (patentsArray, levelHierarchy = [], options = {}) => {
  const {
    theme = 'dark',
    showOtherCategories = true,
    minScorePct = 18,
    maxLinksPerNode = 6
  } = options;

  if (!Array.isArray(patentsArray) || patentsArray.length === 0) {
    return { nodes: [], links: [], groups: [] };
  }

  const sample = patentsArray[0] || {};
  const titleKey = findFieldKeyCaseInsensitive(sample, TITLE_CANDIDATES);
  const abstractKey = findFieldKeyCaseInsensitive(sample, ABSTRACT_CANDIDATES);
  const assigneeKey = findFieldKeyCaseInsensitive(sample, ASSIGNEE_CANDIDATES);
  const dateKey = findFieldKeyCaseInsensitive(sample, DATE_CANDIDATES);

  const palette = theme === 'dark' ? DARK_GROUP_PALETTE : LIGHT_GROUP_PALETTE;

  // 1. 決定群組依據 (左側心智圖階層順序的第一層)
  const primaryLevelKey = levelHierarchy?.[0]?.key || '應用領域';

  // 2. 建構 Nodes 與文本 Tokens
  const groupSet = new Map(); // groupName -> { name, count, color }
  const nodes = [];
  const docTokenMaps = []; // 用於 TF-IDF 計算
  const dfMap = new Map(); // Document Frequency

  patentsArray.forEach((patent, idx) => {
    const pubNo = getPatentPubNumber(patent) || `PAT-${idx + 1}`;
    const rawTitle = (titleKey && patent[titleKey]) ? String(patent[titleKey]).trim() : '';
    const aiBrief = patent['AI技術簡述'] ? String(patent['AI技術簡述']).trim() : '';
    const techMeans = patent['技術特徵手段'] ? String(patent['技術特徵手段']).trim() : '';
    const techEffect = patent['解決的技術問題或技術效益'] ? String(patent['解決的技術問題或技術效益']).trim() : '';
    const rawAbstract = (abstractKey && patent[abstractKey]) ? String(patent[abstractKey]).trim() : '';
    const assignee = (assigneeKey && patent[assigneeKey]) ? String(patent[assigneeKey]).trim() : '';
    const dateVal = (dateKey && patent[dateKey]) ? String(patent[dateKey]).trim() : '';

    // 節點標題優先採用「專利標題」，若無則回退 AI技術簡述 或 公開號
    const fullTitle = rawTitle || aiBrief || pubNo;
    const summaryText = rawAbstract || aiBrief || techMeans || '暫無摘要內容';

    // 依左側階層順序收集分類特徵 (預先過濾 '其他' 並建立 Set 供加速比對)
    const hierarchyTags = [];
    const tagSetByLevel = new Map();
    const cleanTagSetByLevel = new Map();

    levelHierarchy.forEach((lvl) => {
      const vals = parseCategoryValues(patent[lvl.key], showOtherCategories);
      tagSetByLevel.set(lvl.key, vals);
      const cleanSet = new Set();
      vals.forEach((v) => {
        if (v && v !== '其他') {
          hierarchyTags.push({ levelKey: lvl.key, levelName: lvl.name, value: v });
          cleanSet.add(v);
        }
      });
      cleanTagSetByLevel.set(lvl.key, cleanSet);
    });

    const primaryVals = tagSetByLevel.get(primaryLevelKey) || ['其他'];
    const groupName = primaryVals[0] || '其他';

    if (!groupSet.has(groupName)) {
      const groupIndex = groupSet.size;
      const color = palette[groupIndex % palette.length];
      groupSet.set(groupName, { name: groupName, count: 0, color, groupIndex });
    }
    const groupMeta = groupSet.get(groupName);
    groupMeta.count += 1;

    // 節點旁懸浮文字：以專利標題為主體 (過長截斷)
    const floatingLabel = truncateLabel(fullTitle, 20);

    // 組合語意分析文本
    const semanticCorpus = [
      fullTitle,
      rawAbstract,
      aiBrief,
      techMeans,
      techEffect,
      hierarchyTags.map(t => t.value).join(' ')
    ].filter(Boolean).join(' ');

    const tokens = tokenizeBilingual(semanticCorpus);
    const tfMap = new Map();
    tokens.forEach((t) => {
      tfMap.set(t, (tfMap.get(t) || 0) + 1);
    });
    tfMap.forEach((_, term) => {
      dfMap.set(term, (dfMap.get(term) || 0) + 1);
    });
    docTokenMaps.push(tfMap);

    nodes.push({
      id: `${pubNo}__${idx}`,
      pubNo,
      title: fullTitle,
      floatingLabel,
      summary: summaryText,
      aiBrief,
      techMeans,
      techEffect,
      assignee,
      date: dateVal,
      group: groupName,
      groupIndex: groupMeta.groupIndex,
      color: groupMeta.color,
      hierarchyTags,
      tagSetByLevel,
      cleanTagSetByLevel,
      val: 4, // 基礎節點尺寸，後續依連線數調整
      degree: 0
    });
  });

  // 3. 計算每個文件的正規化 TF-IDF 向量，並建立倒排索引以跳過無關配對
  const numDocs = nodes.length;
  const maxTermDf = Math.max(2, Math.floor(numDocs * 0.45));
  const postings = new Map(); // key -> Array<docIdx>

  const addPosting = (key, docIdx) => {
    let list = postings.get(key);
    if (!list) {
      list = [];
      postings.set(key, list);
    }
    list.push(docIdx);
  };

  const tfidfVectors = docTokenMaps.map((tfMap, docIdx) => {
    const vec = new Map();
    let normSq = 0;
    tfMap.forEach((tf, term) => {
      const df = dfMap.get(term) || 1;
      const idf = Math.log((numDocs + 1) / (df + 1)) + 1;
      const weight = tf * idf;
      vec.set(term, weight);
      normSq += weight * weight;
      if (df <= maxTermDf) {
        addPosting(`t:${term}`, docIdx);
      }
    });
    return { vec, norm: Math.sqrt(normSq) || 1 };
  });

  nodes.forEach((node, docIdx) => {
    node.cleanTagSetByLevel.forEach((cleanSet, lvlKey) => {
      cleanSet.forEach((val) => {
        addPosting(`g:${lvlKey}:${val}`, docIdx);
      });
    });
  });

  // 4. 透過倒排索引找出候選配對，計算語意關聯強度 (分類維度權重 60% + 文本語意 TF-IDF 40%)
  const levelWeights = new Map();
  const totalLevels = Math.max(levelHierarchy.length, 1);
  levelHierarchy.forEach((lvl, i) => {
    // 依左側心智圖階層順序給予遞減權重（越上層權重越高）
    levelWeights.set(lvl.key, totalLevels - i);
  });
  const totalLevelWeightSum = Array.from(levelWeights.values()).reduce((a, b) => a + b, 0) || 1;

  const candidateLinksByNode = Array.from({ length: numDocs }, () => []);
  const candidateNeighbors = Array.from({ length: numDocs }, () => new Set());

  postings.forEach((docList) => {
    if (docList.length < 2) return;
    for (let a = 0; a < docList.length; a++) {
      const i = docList[a];
      for (let b = a + 1; b < docList.length; b++) {
        const j = docList[b];
        if (i < j) candidateNeighbors[i].add(j);
        else if (j < i) candidateNeighbors[j].add(i);
      }
    }
  });

  for (let i = 0; i < numDocs; i++) {
    const nodeA = nodes[i];
    const vecA = tfidfVectors[i];
    const neighbors = candidateNeighbors[i];

    neighbors.forEach((j) => {
      const nodeB = nodes[j];

      // (A) 分類階層標籤加權相似度
      let taxonomyScore = 0;
      const sharedTopics = [];

      levelHierarchy.forEach((lvl) => {
        const setA = nodeA.cleanTagSetByLevel.get(lvl.key);
        const setB = nodeB.cleanTagSetByLevel.get(lvl.key);

        if (setA && setB && setA.size > 0 && setB.size > 0) {
          let intersection = 0;
          setA.forEach((v) => {
            if (setB.has(v)) {
              intersection += 1;
              sharedTopics.push(`${lvl.name}: ${v}`);
            }
          });
          if (intersection > 0) {
            const union = setA.size + setB.size - intersection;
            const jaccard = intersection / union;
            taxonomyScore += jaccard * (levelWeights.get(lvl.key) || 1);
          }
        }
      });
      const normTaxonomyScore = taxonomyScore / totalLevelWeightSum;

      // (B) 文本語意 TF-IDF 餘弦相似度
      const vecB = tfidfVectors[j];
      let dot = 0;
      const smaller = vecA.vec.size <= vecB.vec.size ? vecA.vec : vecB.vec;
      const larger = vecA.vec.size <= vecB.vec.size ? vecB.vec : vecA.vec;
      smaller.forEach((wA, term) => {
        const wB = larger.get(term);
        if (wB) dot += wA * wB;
      });
      const cosineSim = dot / (vecA.norm * vecB.norm);

      // (C) 綜合關聯度百分比 (0 ~ 100)
      const combined = normTaxonomyScore * 0.6 + cosineSim * 0.4;
      const scorePct = Math.min(99, Math.round(combined * 100));

      if (scorePct >= minScorePct) {
        const linkObj = {
          source: nodeA.id,
          target: nodeB.id,
          scorePct,
          strength: combined,
          sharedTopics: [...new Set(sharedTopics)].slice(0, 4)
        };
        candidateLinksByNode[i].push({ idx: j, link: linkObj });
        candidateLinksByNode[j].push({ idx: i, link: linkObj });
      }
    });
  }

  // 5. 每個節點僅保留前 maxLinksPerNode 條最強關聯連線（同時保留雙向去重），確保圖譜清晰不雜亂
  const selectedLinkKeys = new Set();
  const links = [];

  candidateLinksByNode.forEach((neighbors) => {
    neighbors.sort((a, b) => b.link.scorePct - a.link.scorePct);
    const topNeighbors = neighbors.slice(0, maxLinksPerNode);
    topNeighbors.forEach(({ link }) => {
      const key = `${link.source}__${link.target}`;
      if (!selectedLinkKeys.has(key)) {
        selectedLinkKeys.add(key);
        links.push(link);
      }
    });
  });

  // 6. 更新節點連線數 (degree) 與視覺大小 (val)
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  links.forEach((l) => {
    const s = nodeMap.get(l.source);
    const t = nodeMap.get(l.target);
    if (s) s.degree += 1;
    if (t) t.degree += 1;
  });

  nodes.forEach((n) => {
    n.val = 3 + Math.min(10, n.degree * 1.1);
  });

  return {
    nodes,
    links,
    groups: Array.from(groupSet.values())
  };
};

/**
 * 依主題快速套用群組與節點顏色 (不重算 TF-IDF 語意網路，保持 3D 物理座標不重置)
 */
export const applyGraphThemeColors = (graphData, theme = 'dark') => {
  if (!graphData || !graphData.nodes) return graphData;
  const palette = theme === 'dark' ? DARK_GROUP_PALETTE : LIGHT_GROUP_PALETTE;
  const groups = (graphData.groups || []).map((g, idx) => ({
    ...g,
    color: palette[(g.groupIndex ?? idx) % palette.length]
  }));
  const groupColorMap = new Map(groups.map(g => [g.name, g.color]));
  graphData.nodes.forEach((n) => {
    n.color = groupColorMap.get(n.group) || palette[0];
  });
  return {
    nodes: graphData.nodes,
    links: graphData.links,
    groups
  };
};

