import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import createPlotlyComponent from 'react-plotly.js/factory';
import Plotly from 'plotly.js-dist-min';
import { TrendingUp, Users, FileText, Info, Sun, Moon, AlertTriangle, Sliders, RotateCcw, X, ArrowUp, ArrowDown, ArrowLeft, ArrowRight } from 'lucide-react';

const Plot = createPlotlyComponent(Plotly);

// Distinct vibrant color palette for yearly points (matches reference image style)
const POINT_COLORS = [
  '#e74c3c', '#e67e22', '#f39c12', '#27ae60', '#16a085',
  '#2980b9', '#8e44ad', '#2c3e50', '#d35400', '#c0392b',
  '#1abc9c', '#3498db', '#9b59b6', '#34495e', '#7f8c8d',
  '#b8860b', '#4682b4', '#008080', '#6b8e23', '#483d8b',
  '#d2691e', '#20b2aa', '#cd5c5c', '#5f9ea0', '#9932cc'
];

// Country priority list based on patent-list-processing skill: US > WO > EP > TW > CN > JP > KR
const COUNTRY_PRIORITY = {
  'US': 1, 'WO': 2, 'EP': 3, 'TW': 4, 'CN': 5, 'JP': 6, 'KR': 7
};

const extractCountryCode = (pubNumber) => {
  if (!pubNumber) return '';
  const match = String(pubNumber).trim().match(/^([A-Za-z]{2})/);
  return match ? match[1].toUpperCase() : '';
};

const extract4DigitYear = (dateVal) => {
  if (dateVal === undefined || dateVal === null) return null;
  const str = String(dateVal).trim();
  if (!str) return null;

  // 1. Check if numeric Excel serial date
  const num = Number(str);
  if (!isNaN(num) && num > 30000 && num < 70000) {
    try {
      const jsDate = new Date((num - 25569) * 86400 * 1000);
      const y = jsDate.getFullYear();
      if (y >= 1900 && y <= 2099) return y;
    } catch (e) { }
  }

  // 2. Match 4-digit year 19xx or 20xx
  const match = str.match(/(19\d{2}|20\d{2})/);
  if (match) return parseInt(match[1], 10);
  return null;
};

// Calculate assignee count for a single representative patent:
// Exclusively based on "Optimized Assignee" field by counting '|' occurrences + 1.
// If 0 '|' occurrences (or field is empty/unspecified), count is 1.
// Do NOT split by commas, semicolons, or ideographic commas.
const calculatePatentAssigneeCount = (rawVal) => {
  if (rawVal === undefined || rawVal === null) return 1;
  const str = String(rawVal).trim();
  if (!str) return 1;
  const pipeMatches = str.match(/\|/g);
  return (pipeMatches ? pipeMatches.length : 0) + 1;
};

// Requirement 1: Exclusively find "Optimized Assignee" column (case-insensitive)
const findOptimizedAssigneeKey = (patents) => {
  if (!patents || patents.length === 0) return null;
  for (let i = 0; i < Math.min(patents.length, 30); i++) {
    const p = patents[i];
    if (!p) continue;
    const keys = Object.keys(p);
    const matched = keys.find(k => {
      const norm = k.toLowerCase().replace(/[\s_\-]+/g, ' ').trim();
      return norm === 'optimized assignee' || norm.startsWith('optimized assignee');
    });
    if (matched) return matched;
  }
  return null;
};

const findFieldCaseInsensitive = (item, candidateKeys) => {
  if (!item) return undefined;
  const keys = Object.keys(item);
  for (const candidate of candidateKeys) {
    const candNorm = candidate.toLowerCase().trim();
    for (const k of keys) {
      if (k.toLowerCase().trim() === candNorm) {
        return item[k];
      }
    }
  }
  for (const candidate of candidateKeys) {
    const candNorm = candidate.toLowerCase().trim();
    for (const k of keys) {
      if (k.toLowerCase().trim().includes(candNorm)) {
        return item[k];
      }
    }
  }
  return undefined;
};

const LifeCycleChart = ({ treeData, onCaptureReady, authState }) => {
  const plotRef = useRef(null);
  // Theme state: 'light' or 'dark'
  const [theme, setTheme] = useState('light');

  // 方案 C: 手動調整年份標籤位移記錄 { [groupKey]: { ax: number, ay: number } }
  const [manualOffsets, setManualOffsets] = useState({});
  const [isAdjustModalOpen, setIsAdjustModalOpen] = useState(false);

  // Extract raw patents from treeData
  const rawPatents = useMemo(() => {
    if (!treeData) return [];
    if (Array.isArray(treeData.patents)) return treeData.patents;
    for (const key in treeData) {
      if (Array.isArray(treeData[key])) return treeData[key];
    }
    return [];
  }, [treeData]);

  // Consolidate into Representative Patents by Patent Family (Rule a: 專利家族案數為統計母體)
  const familyRepresentativePatents = useMemo(() => {
    if (!rawPatents || rawPatents.length === 0) return [];

    // Find family ID key
    const sample = rawPatents[0] || {};
    const familyKeyCandidate = Object.keys(sample).find(k => {
      const lower = k.toLowerCase().trim();
      return lower.includes('family') || lower.includes('家族');
    });

    // Find publication number key for country code priority
    const pubNumKeyCandidate = Object.keys(sample).find(k => {
      const lower = k.toLowerCase().trim();
      return lower.includes('publication number') || lower.includes('公開號') || lower.includes('專利號') || lower.includes('pub_no');
    });

    // Find publication date key for tie-breaking
    const pubDateKeyCandidate = Object.keys(sample).find(k => {
      const lower = k.toLowerCase().trim();
      return lower.includes('publication date') || lower.includes('公開日') || lower.includes('公告日') || lower.includes('pub_date');
    });

    if (!familyKeyCandidate) {
      // If no family ID column in dataset, each item represents 1 case
      return rawPatents;
    }

    const familyGroups = new Map();
    const noFamilyList = [];

    rawPatents.forEach((p) => {
      const rawFam = p[familyKeyCandidate];
      const famId = rawFam !== undefined && rawFam !== null ? String(rawFam).trim() : '';
      if (!famId || famId.toLowerCase() === 'nan' || famId === '-') {
        noFamilyList.push(p);
      } else {
        if (!familyGroups.has(famId)) {
          familyGroups.set(famId, []);
        }
        familyGroups.get(famId).push(p);
      }
    });

    const representatives = [...noFamilyList];

    familyGroups.forEach((group) => {
      if (group.length === 1) {
        representatives.push(group[0]);
        return;
      }

      // Sort by country priority (US > WO > EP > TW > CN > JP > KR), then by publication date desc
      const sorted = [...group].sort((a, b) => {
        const pubA = pubNumKeyCandidate ? String(a[pubNumKeyCandidate] || '') : '';
        const pubB = pubNumKeyCandidate ? String(b[pubNumKeyCandidate] || '') : '';
        const ccA = extractCountryCode(pubA);
        const ccB = extractCountryCode(pubB);

        const rankA = COUNTRY_PRIORITY[ccA] || 99;
        const rankB = COUNTRY_PRIORITY[ccB] || 99;
        if (rankA !== rankB) return rankA - rankB;

        // Tie-breaker: latest publication date
        const dateA = pubDateKeyCandidate ? (extract4DigitYear(a[pubDateKeyCandidate]) || 0) : 0;
        const dateB = pubDateKeyCandidate ? (extract4DigitYear(b[pubDateKeyCandidate]) || 0) : 0;
        return dateB - dateA;
      });

      representatives.push(sorted[0]);
    });

    return representatives;
  }, [rawPatents]);

  // Requirement 1: Exclusively find "Optimized Assignee" column in uploaded patents
  const optimizedAssigneeKey = useMemo(() => {
    return findOptimizedAssigneeKey(rawPatents);
  }, [rawPatents]);

  // Step 1 & Step 2: Compute Life Cycle Coordinates based on Optimized Assignee and INPADOC Family Representative Patents
  const lifeCycleData = useMemo(() => {
    if (!rawPatents || rawPatents.length === 0) {
      return { yearlyList: [], totalCases: 0, totalAssignees: 0, missingOptimizedAssignee: false };
    }

    // Requirement 1: If Optimized Assignee is missing, flag it so user is prompted to provide it
    if (!optimizedAssigneeKey) {
      return { yearlyList: [], totalCases: 0, totalAssignees: 0, missingOptimizedAssignee: true };
    }

    if (!familyRepresentativePatents || familyRepresentativePatents.length === 0) {
      return { yearlyList: [], totalCases: 0, totalAssignees: 0, missingOptimizedAssignee: false };
    }

    // Step 1: Group by Application Year
    const appDateCandidates = ['Application Date', 'application date', '申請日', '申請年', '申請日期', 'app_date', 'application_date'];

    const yearMap = new Map();
    let validPatentCount = 0;
    let totalAssigneeCount = 0;

    familyRepresentativePatents.forEach(p => {
      const appDateVal = findFieldCaseInsensitive(p, appDateCandidates);
      const year = extract4DigitYear(appDateVal);
      if (!year || year < 1900 || year > 2100) return;

      // Requirement 2 & 3: Only count '|' + 1 from Optimized Assignee, no comma/semicolon/dunhao splitting
      const rawAssignee = p[optimizedAssigneeKey];
      const assigneeCount = calculatePatentAssigneeCount(rawAssignee);

      if (!yearMap.has(year)) {
        yearMap.set(year, {
          assigneeCount: 0,
          caseCount: 0
        });
      }

      const entry = yearMap.get(year);
      entry.caseCount += 1;
      entry.assigneeCount += assigneeCount;
      totalAssigneeCount += assigneeCount;
      validPatentCount += 1;
    });

    // Sort by Year ascending
    const sortedYears = Array.from(yearMap.keys()).sort((a, b) => a - b);
    const n = sortedYears.length;

    if (n === 0) {
      return { yearlyList: [], totalCases: 0, totalAssignees: 0, missingOptimizedAssignee: false };
    }

    // Raw points (x1, y1)
    const rawPoints = sortedYears.map(year => {
      const entry = yearMap.get(year);
      return {
        year,
        x1: entry.assigneeCount, // 專利權人數 (累計總人次)
        y1: entry.caseCount       // 專利案數
      };
    });

    // Step 2: Moving Average Calculation according to exact requirements:
    // - Except first and last years, middle years x,y = 3-year moving average of (previous, current, next) x1, y1
    // - First year x,y = 2-year moving average of (first year, closest next year) x1, y1
    // - Last year x,y = 2-year moving average of (last year, closest previous year) x1, y1
    // Requirement 4: X值和Y值的移動平均，以現在的計算方式，最後無條件進位到整數 (Math.ceil)
    const smoothedPoints = rawPoints.map((pt, i) => {
      let xSmooth = pt.x1;
      let ySmooth = pt.y1;

      if (n === 1) {
        xSmooth = pt.x1;
        ySmooth = pt.y1;
      } else if (n === 2) {
        xSmooth = (rawPoints[0].x1 + rawPoints[1].x1) / 2;
        ySmooth = (rawPoints[0].y1 + rawPoints[1].y1) / 2;
      } else {
        if (i === 0) {
          // 第一申請年: 第一年與最接近後一年 x1, y1 之二年移動平均
          xSmooth = (rawPoints[0].x1 + rawPoints[1].x1) / 2;
          ySmooth = (rawPoints[0].y1 + rawPoints[1].y1) / 2;
        } else if (i === n - 1) {
          // 最後申請年: 最後一年與最接近前一年 x1, y1 之二年移動平均
          xSmooth = (rawPoints[n - 2].x1 + rawPoints[n - 1].x1) / 2;
          ySmooth = (rawPoints[n - 2].y1 + rawPoints[n - 1].y1) / 2;
        } else {
          // 中間申請年: 最接近前一年、當年與最接近後一年 x1, y1 之三年移動平均
          xSmooth = (rawPoints[i - 1].x1 + rawPoints[i].x1 + rawPoints[i + 1].x1) / 3;
          ySmooth = (rawPoints[i - 1].y1 + rawPoints[i].y1 + rawPoints[i + 1].y1) / 3;
        }
      }

      return {
        year: pt.year,
        x1: pt.x1,
        y1: pt.y1,
        x: Math.ceil(xSmooth), // 無條件進位至整數
        y: Math.ceil(ySmooth)  // 無條件進位至整數
      };
    });

    return {
      yearlyList: smoothedPoints,
      totalCases: validPatentCount,
      totalAssignees: totalAssigneeCount,
      missingOptimizedAssignee: false
    };
  }, [rawPatents, familyRepresentativePatents, optimizedAssigneeKey]);

  // Capture Image handler for PNG download (supports dark and light background)
  const captureImage = useCallback(async () => {
    try {
      const container = plotRef.current;
      if (!container) return;

      const plotDiv = container.querySelector('.js-plotly-plot') || container;
      const w = plotDiv.offsetWidth || 1200;
      // Requirement 3: Height increased to 150% (750 * 1.5 = 1125)
      const h = plotDiv.offsetHeight || 1125;

      const dataUrl = await Plotly.toImage(plotDiv, {
        format: 'png',
        scale: 2,
        width: w,
        height: h
      });

      const now = new Date();
      const timestamp = now.toISOString().replace(/[-:.]/g, '').replace('T', '_').slice(0, 15);
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `technology_lifecycle_${timestamp}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);

      if (authState?.session_id) {
        const base64Data = dataUrl.split(',')[1] || '';
        const padding = (base64Data.endsWith('==') ? 2 : base64Data.endsWith('=') ? 1 : 0);
        const fileSizeBytes = Math.floor((base64Data.length * 3) / 4) - padding;
        fetch('/api/usage/log-png', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session_id: authState.session_id, file_size_bytes: fileSizeBytes })
        }).catch(err => console.error('Failed to log PNG download', err));
      }
    } catch (err) {
      console.error('Failed to capture lifecycle chart image', err);
    }
  }, [authState]);

  useEffect(() => {
    if (onCaptureReady) {
      onCaptureReady(() => captureImage);
    }
  }, [captureImage, onCaptureReady]);

  const { yearlyList, totalCases, totalAssignees, missingOptimizedAssignee } = lifeCycleData;

  // 方案 B：依照 (x, y) 座標點分組，若有重疊年份則合併文字標籤
  const coordGroups = useMemo(() => {
    const map = new Map();
    if (!yearlyList || yearlyList.length === 0) return map;
    yearlyList.forEach((pt, idx) => {
      const key = `${pt.x},${pt.y}`;
      if (!map.has(key)) {
        map.set(key, []);
      }
      map.get(key).push(idx);
    });
    return map;
  }, [yearlyList]);

  // 各群組代表資料項目清單 (合併年份標籤、座標、代表色等)
  const groupItems = useMemo(() => {
    if (!yearlyList || yearlyList.length === 0) return [];
    const items = [];
    let groupIdx = 0;
    coordGroups.forEach((indices) => {
      const firstIdx = indices[0];
      const pt = yearlyList[firstIdx];
      const years = indices.map((i) => yearlyList[i].year);
      const yearsStr = years.join(', ');
      // 需求 2：每一組同 (x, y) 座標點統一賦予群組代表色，徹底解決多點重疊導致 marker 與引線顏色不一的問題
      const color = POINT_COLORS[groupIdx % POINT_COLORS.length];
      groupIdx++;
      items.push({
        groupKey: yearsStr,
        years,
        yearsStr,
        indices,
        x: pt.x,
        y: pt.y,
        color
      });
    });
    return items;
  }, [coordGroups, yearlyList]);

  // 位移微調與重設輔助函式
  const nudgeOffset = useCallback((groupKey, deltaX, deltaY) => {
    setManualOffsets((prev) => {
      const cur = prev[groupKey] || { ax: 0, ay: -24 };
      return {
        ...prev,
        [groupKey]: {
          ax: cur.ax + deltaX,
          ay: cur.ay + deltaY
        }
      };
    });
  }, []);

  const resetSingleOffset = useCallback((groupKey) => {
    setManualOffsets((prev) => {
      const next = { ...prev };
      delete next[groupKey];
      return next;
    });
  }, []);

  const resetAllOffsets = useCallback(() => {
    setManualOffsets({});
  }, []);

  const hasAnyOffset = useMemo(() => {
    return Object.values(manualOffsets).some(
      (off) => Math.abs(off.ax - 0) > 1 || Math.abs(off.ay - (-24)) > 1
    );
  }, [manualOffsets]);

  // 需求 3：短引線改為虛線之 DOM 輔助處理
  const applyDashedArrows = useCallback(() => {
    const container = plotRef.current;
    if (!container) return;
    const paths = container.querySelectorAll('.annotation-arrow-g path');
    paths.forEach((p) => {
      p.setAttribute('stroke-dasharray', '4, 3');
      p.style.strokeDasharray = '4px 3px';
    });
  }, []);

  // 方案 C：將年份標籤轉為 Plotly Layout Annotations，支援手動拖曳/微調與短引線
  const isDark = theme === 'dark';
  const yearAnnotations = useMemo(() => {
    const list = [];
    const defaultAx = 0;
    const defaultAy = -24;

    groupItems.forEach((item) => {
      const offset = manualOffsets[item.groupKey] || { ax: defaultAx, ay: defaultAy };
      // 判斷是否有位移 (偏離預設位置大於 1px 則視為有位移)
      const hasOffset = Math.abs(offset.ax - defaultAx) > 1 || Math.abs(offset.ay - defaultAy) > 1;

      // 需求 4：年份超過 3 個的標籤，寫到下一行，每行最多 3 個年份
      const chunks = [];
      for (let i = 0; i < item.years.length; i += 3) {
        chunks.push(item.years.slice(i, i + 3).join(', '));
      }
      const labelText = chunks.map(chunk => `<b>${chunk}</b>`).join('<br>');

      list.push({
        x: item.x,
        y: item.y,
        xref: 'x',
        yref: 'y',
        text: labelText,
        showarrow: true,
        // 需求 2：有位移才出現短引線，短引線顏色同 marker 顏色 (item.color)
        arrowcolor: hasOffset ? item.color : 'rgba(0, 0, 0, 0)',
        arrowwidth: hasOffset ? 1.6 : 0,
        arrowhead: 0, // 直線引線無大箭頭
        standoff: 7,  // 距離資料點圓心邊緣的間隙
        startstandoff: 0,
        ax: offset.ax,
        ay: offset.ay,
        axref: 'pixel',
        ayref: 'pixel',
        font: {
          family: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
          size: 13,
          color: isDark ? '#f8fafc' : '#1e293b'
        },
        // 需求 1：所有標籤不要有外框跟標籤底色(或設為透明)
        bgcolor: 'rgba(0, 0, 0, 0)',
        bordercolor: 'rgba(0, 0, 0, 0)',
        borderwidth: 0,
        borderpad: 0,
        captureevents: true,
        name: item.groupKey
      });
    });

    return list;
  }, [groupItems, manualOffsets, isDark]);

  // 1. 攔截 XMLSerializer.serializeToString，確保不論是照相機按鈕還是下載按鈕輸出 PNG 時，
  // 離屏重新渲染的 SVG 都能保留引線的虛線屬性 (stroke-dasharray) 與內嵌樣式
  useEffect(() => {
    if (typeof window === 'undefined' || !window.XMLSerializer) return;
    const origSerialize = window.XMLSerializer.prototype.serializeToString;

    window.XMLSerializer.prototype.serializeToString = function (node) {
      if (node && node.querySelectorAll) {
        try {
          const arrowPaths = node.querySelectorAll('.annotation-arrow-g path');
          if (arrowPaths && arrowPaths.length > 0) {
            arrowPaths.forEach((p) => {
              p.setAttribute('stroke-dasharray', '5, 4');
              p.style.setProperty('stroke-dasharray', '5px 4px', 'important');
            });

            if (!node.querySelector('style[data-arrow-dash]')) {
              const styleEl = document.createElementNS('http://www.w3.org/2000/svg', 'style');
              styleEl.setAttribute('data-arrow-dash', 'true');
              styleEl.textContent = '.annotation-arrow-g path { stroke-dasharray: 5px 4px !important; }';
              node.insertBefore(styleEl, node.firstChild);
            }
          }
        } catch (e) {
          console.warn('Error applying dashed arrows in XMLSerializer hook:', e);
        }
      }
      return origSerialize.call(this, node);
    };

    return () => {
      window.XMLSerializer.prototype.serializeToString = origSerialize;
    };
  }, []);

  // 2. 全局 MutationObserver 監聽 document.body 中的任何圖表與離屏元素，即時為引線注入虛線屬性
  useEffect(() => {
    if (typeof document === 'undefined') return;

    const applyDashesToAll = () => {
      const paths = document.querySelectorAll('.annotation-arrow-g path');
      paths.forEach((p) => {
        p.setAttribute('stroke-dasharray', '5, 4');
        p.style.setProperty('stroke-dasharray', '5px 4px', 'important');
      });

      const svgs = document.querySelectorAll('svg.main-svg');
      svgs.forEach((svg) => {
        if (!svg.querySelector('style[data-arrow-dash]')) {
          const s = document.createElementNS('http://www.w3.org/2000/svg', 'style');
          s.setAttribute('data-arrow-dash', 'true');
          s.textContent = '.annotation-arrow-g path { stroke-dasharray: 5px 4px !important; }';
          svg.insertBefore(s, svg.firstChild);
        }
      });
    };

    applyDashesToAll();

    const observer = new MutationObserver((mutations) => {
      let needsApply = false;
      for (const m of mutations) {
        if (m.addedNodes.length > 0) {
          needsApply = true;
          break;
        }
      }
      if (needsApply) {
        applyDashesToAll();
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
    };
  }, [yearAnnotations]);

  useEffect(() => {
    applyDashedArrows();
    const timer = setTimeout(applyDashedArrows, 80);
    return () => clearTimeout(timer);
  }, [yearAnnotations, applyDashedArrows]);

  // 滑鼠拖曳標籤 Relayout 處理
  const handleRelayout = useCallback(
    (e) => {
      if (!e) return;
      let changed = false;
      const updates = {};

      Object.keys(e).forEach((key) => {
        const match = key.match(/^annotations\[(\d+)\]\.(ax|ay)$/);
        if (match) {
          const idx = parseInt(match[1], 10);
          const prop = match[2];
          const val = Math.round(Number(e[key]));
          const item = groupItems[idx];
          if (item) {
            const k = item.groupKey;
            if (!updates[k]) {
              const cur = manualOffsets[k] || { ax: 0, ay: -24 };
              updates[k] = { ...cur };
            }
            updates[k][prop] = val;
            changed = true;
          }
        }
      });

      if (changed) {
        setManualOffsets((prev) => ({
          ...prev,
          ...updates
        }));
      }

      setTimeout(applyDashedArrows, 50);
    },
    [groupItems, manualOffsets, applyDashedArrows]
  );

  // Prepare Plotly data traces based on theme
  const plotlyData = useMemo(() => {
    if (!yearlyList || yearlyList.length === 0) return [];

    const xCoords = yearlyList.map(pt => pt.x);
    const yCoords = yearlyList.map(pt => pt.y);

    // 需求 2：解決多年份時 marker 顏色重疊問題
    // 該同座標群組內的所有 marker 一律賦予相同的代表色 (group.color)
    const colors = new Array(yearlyList.length);
    groupItems.forEach((group) => {
      group.indices.forEach((idx) => {
        colors[idx] = group.color;
      });
    });

    const hoverTexts = new Array(yearlyList.length);

    coordGroups.forEach((indices) => {
      if (indices.length === 1) {
        const i = indices[0];
        const pt = yearlyList[i];
        hoverTexts[i] =
          `<b>申請年：${pt.year}</b><br>` +
          `專利權人數 (移動平均): <b>${pt.x}</b> (原始: ${pt.x1})<br>` +
          `專利案數 (移動平均): <b>${pt.y}</b> (原始: ${pt.y1})`;
      } else {
        const yearsStr = indices.map(i => yearlyList[i].year).join(', ');
        const details = indices.map(i => {
          const pt = yearlyList[i];
          return `• ${pt.year}年 原始數據: 專利權人數 <b>${pt.x1}</b>, 專利案數 <b>${pt.y1}</b>`;
        }).join('<br>');

        const firstPt = yearlyList[indices[0]];
        const combinedHover =
          `<b>申請年：${yearsStr}</b><br>` +
          `專利權人數 (移動平均): <b>${firstPt.x}</b><br>` +
          `專利案數 (移動平均): <b>${firstPt.y}</b><br>` +
          `${details}`;

        indices.forEach(i => {
          hoverTexts[i] = combinedHover;
        });
      }
    });

    // Trace 1: The smooth spline line connecting points in order of application year
    const lineTrace = {
      type: 'scatter',
      mode: 'lines',
      x: xCoords,
      y: yCoords,
      line: {
        shape: 'spline',
        smoothing: 1.15,
        color: isDark ? '#38bdf8' : '#5B9BD5',
        width: 2.4
      },
      hoverinfo: 'skip',
      showlegend: false
    };

    // Trace 2: The distinct colored markers (年份標籤由 layout.annotations 呈現)
    const markerTrace = {
      type: 'scatter',
      mode: 'markers',
      x: xCoords,
      y: yCoords,
      marker: {
        size: 12,
        color: colors,
        line: {
          color: isDark ? '#0f172a' : '#ffffff',
          width: 1.8
        }
      },
      hovertext: hoverTexts,
      hovertemplate: '%{hovertext}<extra></extra>',
      showlegend: false
    };

    return [lineTrace, markerTrace];
  }, [yearlyList, coordGroups, isDark]);

  // Max bounds for axis layout with reasonable margin
  const maxX = useMemo(() => {
    if (!yearlyList.length) return 100;
    const maxVal = Math.max(...yearlyList.map(p => Math.max(p.x, p.x1)));
    return Math.ceil(maxVal * 1.1 / 10) * 10;
  }, [yearlyList]);

  const maxY = useMemo(() => {
    if (!yearlyList.length) return 100;
    const maxVal = Math.max(...yearlyList.map(p => Math.max(p.y, p.y1)));
    return Math.ceil(maxVal * 1.1 / 10) * 10;
  }, [yearlyList]);

  // Requirement 3: Y-axis height increased to 150% (height: 780px)
  const layout = useMemo(() => ({
    title: {
      text: '<b>專利技術生命週期圖</b>',
      font: {
        family: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang TC", "Microsoft JhengHei", sans-serif',
        size: 24,
        color: isDark ? '#f8fafc' : '#1e293b'
      },
      x: 0.5,
      y: 0.96
    },
    autosize: true,
    height: 780, // Requirement 3: 150% of original height (520px -> 780px)
    margin: { l: 85, r: 60, t: 80, b: 65 },
    paper_bgcolor: isDark ? '#0f172a' : '#ffffff',
    plot_bgcolor: isDark ? '#0f172a' : '#ffffff',
    annotations: yearAnnotations,
    plot_bgcolor: isDark ? '#0f172a' : '#ffffff',
    xaxis: {
      title: {
        text: '<b>專利權人數</b>',
        font: { size: 20, color: isDark ? '#f1f5f9' : '#334155' }
      },
      range: [0, maxX],
      zeroline: true,
      zerolinecolor: isDark ? 'rgba(255,255,255,0.25)' : '#cbd5e1',
      zerolinewidth: 1.5,
      gridcolor: isDark ? 'rgba(255,255,255,0.1)' : '#e2e8f0',
      gridwidth: 1,
      linecolor: isDark ? 'rgba(255,255,255,0.25)' : '#94a3b8',
      linewidth: 1,
      tickfont: { size: 14, color: isDark ? '#94a3b8' : '#475569' }
    },
    yaxis: {
      title: {
        text: '<b>專利案數</b>',
        font: { size: 20, color: isDark ? '#f1f5f9' : '#334155' }
      },
      range: [0, maxY],
      zeroline: true,
      zerolinecolor: isDark ? 'rgba(255,255,255,0.25)' : '#cbd5e1',
      zerolinewidth: 1.5,
      gridcolor: isDark ? 'rgba(255,255,255,0.1)' : '#e2e8f0',
      gridwidth: 1,
      linecolor: isDark ? 'rgba(255,255,255,0.25)' : '#94a3b8',
      linewidth: 1,
      tickfont: { size: 14, color: isDark ? '#94a3b8' : '#475569' }
    },
    hoverlabel: {
      bgcolor: isDark ? 'rgba(30, 41, 59, 0.95)' : 'rgba(15, 23, 42, 0.92)',
      bordercolor: 'rgba(56, 189, 248, 0.5)',
      font: { color: '#ffffff', size: 12 }
    }
  }), [maxX, maxY, isDark, yearAnnotations]);

  if (missingOptimizedAssignee) {
    return (
      <div style={{
        height: '100%',
        minHeight: '780px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: isDark ? '#0f172a' : '#ffffff',
        borderRadius: '1rem',
        padding: '2.5rem',
        color: isDark ? '#94a3b8' : '#64748b',
        gap: '1.25rem',
        border: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(226, 232, 240, 0.8)'}`,
        boxShadow: isDark ? '0 10px 30px rgba(0, 0, 0, 0.5)' : '0 4px 20px rgba(0, 0, 0, 0.05)',
      }}>
        <div style={{
          width: '64px',
          height: '64px',
          borderRadius: '50%',
          background: isDark ? 'rgba(245, 158, 11, 0.15)' : 'rgba(245, 158, 11, 0.1)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}>
          <AlertTriangle size={36} style={{ color: '#f59e0b' }} />
        </div>
        <h3 style={{ margin: 0, color: isDark ? '#f8fafc' : '#1e293b', fontSize: '1.25rem' }}>
          缺少「Optimized Assignee」專利權人欄位
        </h3>
        <p style={{ margin: 0, fontSize: '0.95rem', maxWidth: '540px', textAlign: 'left', lineHeight: '1.6' }}>
          專利技術生命週期圖中專利權人數僅依據「<strong>Optimized Assignee</strong>」欄位資料進行計算。<br />
          目前上傳的專利清單中未包含此欄位，請於專利清單中補齊「Optimized Assignee」欄位資料後重新分析匯入。
        </p>
        <div style={{
          marginTop: '0.5rem',
          padding: '0.9rem 1.4rem',
          borderRadius: '0.75rem',
          background: isDark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc',
          border: `1px dashed ${isDark ? '#475569' : '#cbd5e1'}`,
          fontSize: '0.88rem',
          color: isDark ? '#cbd5e1' : '#475569',
          textAlign: 'left',
          lineHeight: '1.65'
        }}>
          <div>📌 <strong>欄位規範與計算規則說明：</strong></div>
          <div style={{ marginTop: '0.35rem' }}>1. <strong>欄位名稱</strong>：必須包含 <code>Optimized Assignee</code> 欄位</div>
          <div>2. <strong>共同專利權人</strong>：以「<code>|</code>」符號分隔（例如：<code>公司A | 公司B</code>）</div>
          <div>3. <strong>家族代表案</strong>：同一 INPADOC Family ID 僅由代表案計算專利權人數</div>
        </div>
      </div>
    );
  }

  if (!yearlyList || yearlyList.length === 0) {
    return (
      <div style={{
        height: '100%',
        minHeight: '780px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: isDark ? '#0f172a' : '#ffffff',
        borderRadius: '1rem',
        padding: '2rem',
        color: isDark ? '#94a3b8' : '#64748b',
        gap: '1rem'
      }}>
        <Info size={40} style={{ color: '#0ea5e9' }} />
        <h3 style={{ margin: 0, color: isDark ? '#f8fafc' : '#1e293b' }}>無有效申請年資料</h3>
        <p style={{ margin: 0, fontSize: '0.9rem', maxWidth: '420px', textAlign: 'center' }}>
          技術生命週期圖需讀取專利清單中的「申請日 (Application Date)」欄位。請確認上傳檔案是否包含對應欄位資訊。
        </p>
      </div>
    );
  }

  return (
    <div
      ref={plotRef}
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        background: isDark ? '#0f172a' : '#ffffff',
        borderRadius: '1rem',
        overflow: 'hidden',
        boxShadow: isDark ? '0 10px 30px rgba(0, 0, 0, 0.5)' : '0 4px 20px rgba(0, 0, 0, 0.05)',
        border: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(226, 232, 240, 0.8)'}`,
        transition: 'background 0.25s ease'
      }}
    >
      {/* Top Meta Summary Pill with Requirement 2 Theme Toggle Button */}
      <div style={{
        padding: '0.75rem 1.5rem',
        background: isDark
          ? 'linear-gradient(90deg, #1e293b, #0f172a)'
          : 'linear-gradient(90deg, #ecd8fcff, #c6e8fcff)',
        borderBottom: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.1)' : '#e2e8f0'}`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '0.75rem'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: isDark ? '#38bdf8' : '#0369a1', fontSize: '0.88rem', fontWeight: 600 }}>
            <FileText size={16} />
            <span>統計母體：{totalCases} 專利家族案 (INPADOC Family)</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: isDark ? '#34d399' : '#047857', fontSize: '0.88rem', fontWeight: 600 }}>
            <Users size={16} />
            <span>累計專利權人數：{totalAssignees} 人次 (Optimized Assignee)</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: isDark ? '#a78bfa' : '#6366f1', fontSize: '0.88rem', fontWeight: 600 }}>
            <TrendingUp size={16} />
            <span>申請年份區間：{yearlyList[0]?.year} ~ {yearlyList[yearlyList.length - 1]?.year}（共 {yearlyList.length} 個年份）</span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          {/* 方案 C: 標籤手動微調與重設按鈕 */}
          <button
            title="微調年份標籤位置或以滑鼠直接在圖表拖曳"
            onClick={() => setIsAdjustModalOpen(true)}
            style={{
              background: isDark ? 'rgba(30, 41, 59, 0.85)' : 'rgba(255, 255, 255, 0.9)',
              border: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.15)' : '#cbd5e1'}`,
              color: isDark ? '#38bdf8' : '#0284c7',
              borderRadius: '2rem',
              padding: '0.35rem 0.85rem',
              fontSize: '0.82rem',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              gap: '0.35rem',
              cursor: 'pointer',
              transition: 'all 0.2s',
              boxShadow: '0 1px 3px rgba(0,0,0,0.06)'
            }}
          >
            <Sliders size={14} />
            <span>標籤微調{hasAnyOffset ? ' (已自訂)' : ''}</span>
          </button>

          {hasAnyOffset && (
            <button
              title="重設所有年份標籤至預設位置"
              onClick={resetAllOffsets}
              style={{
                background: isDark ? 'rgba(30, 41, 59, 0.85)' : 'rgba(255, 255, 255, 0.9)',
                border: `1px solid ${isDark ? 'rgba(239, 68, 68, 0.4)' : '#fca5a5'}`,
                color: '#ef4444',
                borderRadius: '2rem',
                padding: '0.35rem 0.85rem',
                fontSize: '0.82rem',
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                gap: '0.35rem',
                cursor: 'pointer',
                transition: 'all 0.2s',
                boxShadow: '0 1px 3px rgba(0,0,0,0.06)'
              }}
            >
              <RotateCcw size={14} />
              <span>重設位置</span>
            </button>
          )}

          {/* Requirement 2: Exactly matching Day/Night Theme toggle button as other charts */}
          <div style={{
            background: isDark ? 'rgba(30, 41, 59, 0.85)' : 'rgba(15, 23, 42, 0.75)',
            backdropFilter: 'blur(8px)',
            borderRadius: '2rem',
            padding: '3px',
            display: 'inline-flex',
            gap: '2px',
            border: '1px solid rgba(255,255,255,0.12)'
          }}>
            <button
              title="夜間模式"
              onClick={() => setTheme('dark')}
              style={{
                background: theme === 'dark' ? '#0ea5e9' : 'transparent',
                border: 'none',
                color: theme === 'dark' ? '#fcef7aff' : '#ffffffff',
                borderRadius: '50%',
                width: '28px',
                height: '28px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                transition: 'all 0.2s'
              }}
            >
              <Moon size={14} />
            </button>
            <button
              title="日間模式"
              onClick={() => setTheme('light')}
              style={{
                background: theme === 'light' ? '#0ea5e9' : 'transparent',
                border: 'none',
                color: theme === 'light' ? '#fcef7aff' : '#ffffffff',
                borderRadius: '50%',
                width: '28px',
                height: '28px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                transition: 'all 0.2s'
              }}
            >
              <Sun size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* Plotly Canvas Container - Requirement 3: Y-axis height increased to 150% (780px) */}
      <div style={{ minHeight: '780px', height: '780px', width: '100%', position: 'relative' }}>
        <style>{`
          .annotation-arrow-g path {
            stroke-dasharray: 4px 3px !important;
          }
        `}</style>
        <Plot
          data={plotlyData}
          layout={layout}
          onRelayout={handleRelayout}
          onAfterPlot={applyDashedArrows}
          useResizeHandler={true}
          style={{ width: '100%', height: '100%' }}
          config={{
            responsive: true,
            displayModeBar: true,
            displaylogo: false,
            modeBarButtonsToRemove: ['lasso2d', 'select2d'],
            toImageButtonOptions: {
              format: 'png',
              filename: `technology_lifecycle_chart_${isDark ? 'night' : 'day'}`,
              height: 780,
              width: 1200,
              scale: 2
            },
            edits: {
              annotationPosition: true,
              annotationTail: true,
              annotationText: false,
              axisTitleText: false,
              titleText: false
            }
          }}
        />
      </div>

      {/* 方案 C: 年份標籤手動微調彈跳視窗 */}
      {isAdjustModalOpen && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0, 0, 0, 0.55)',
            backdropFilter: 'blur(4px)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem'
          }}
          onClick={() => setIsAdjustModalOpen(false)}
        >
          <div
            style={{
              background: isDark ? '#1e293b' : '#ffffff',
              color: isDark ? '#f8fafc' : '#0f172a',
              borderRadius: '0.75rem',
              boxShadow: isDark
                ? '0 20px 40px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(255, 255, 255, 0.1)'
                : '0 20px 40px rgba(0, 0, 0, 0.15), 0 0 0 1px rgba(0, 0, 0, 0.08)',
              width: '100%',
              maxWidth: '680px',
              maxHeight: '85vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div
              style={{
                padding: '1rem 1.5rem',
                borderBottom: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.1)' : '#e2e8f0'}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Sliders size={20} style={{ color: '#0ea5e9' }} />
                <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700 }}>
                  年份標籤位置微調
                </h3>
              </div>
              <button
                onClick={() => setIsAdjustModalOpen(false)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: isDark ? '#94a3b8' : '#64748b',
                  cursor: 'pointer',
                  padding: '4px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: '4px'
                }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Note banner */}
            <div
              style={{
                padding: '0.75rem 1.5rem',
                background: isDark ? 'rgba(14, 165, 233, 0.1)' : '#f0f9ff',
                borderBottom: `1px solid ${isDark ? 'rgba(14, 165, 233, 0.2)' : '#bae6fd'}`,
                fontSize: '0.85rem',
                color: isDark ? '#7dd3fc' : '#0369a1',
                lineHeight: '1.5'
              }}
            >
              💡 <strong>操作提示</strong>：您可<strong>直接在圖表上用滑鼠拖曳標籤</strong>調整位置；亦可在下方針對個別年份進行像素步進微調。<strong>有位移的標籤會自動出現與資料點同色的短引線</strong>。
            </div>

            {/* Content List */}
            <div
              style={{
                padding: '1rem 1.5rem',
                overflowY: 'auto',
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                gap: '0.65rem'
              }}
            >
              {groupItems.map((item) => {
                const defaultAx = 0;
                const defaultAy = -24;
                const off = manualOffsets[item.groupKey] || { ax: defaultAx, ay: defaultAy };
                const hasOff = Math.abs(off.ax - defaultAx) > 1 || Math.abs(off.ay - defaultAy) > 1;

                const btnStyle = {
                  background: isDark ? '#334155' : '#ffffff',
                  border: `1px solid ${isDark ? '#475569' : '#cbd5e1'}`,
                  color: isDark ? '#f8fafc' : '#334155',
                  borderRadius: '0.35rem',
                  width: '28px',
                  height: '28px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  padding: 0
                };

                return (
                  <div
                    key={item.groupKey}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '0.75rem',
                      padding: '0.65rem 0.9rem',
                      borderRadius: '0.5rem',
                      background: isDark ? 'rgba(30, 41, 59, 0.6)' : '#f8fafc',
                      border: `1px solid ${hasOff ? item.color : (isDark ? 'rgba(255,255,255,0.08)' : '#e2e8f0')}`,
                      transition: 'all 0.2s'
                    }}
                  >
                    {/* Left: Indicator & Name */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flex: '1 1 220px', minWidth: '180px' }}>
                      <span
                        style={{
                          width: '12px',
                          height: '12px',
                          borderRadius: '50%',
                          background: item.color,
                          display: 'inline-block',
                          flexShrink: 0,
                          boxShadow: `0 0 6px ${item.color}88`
                        }}
                      />
                      <span style={{ fontWeight: 600, fontSize: '0.92rem', wordBreak: 'break-word' }}>
                        {item.yearsStr}
                      </span>
                      {hasOff ? (
                        <span
                          style={{
                            fontSize: '0.72rem',
                            padding: '2px 6px',
                            borderRadius: '4px',
                            background: `${item.color}22`,
                            color: item.color,
                            fontWeight: 600
                          }}
                        >
                          已位移(引線顯示)
                        </span>
                      ) : (
                        <span
                          style={{
                            fontSize: '0.72rem',
                            padding: '2px 6px',
                            borderRadius: '4px',
                            background: isDark ? '#334155' : '#e2e8f0',
                            color: isDark ? '#94a3b8' : '#64748b'
                          }}
                        >
                          預設位置(無引線)
                        </span>
                      )}
                    </div>

                    {/* Middle: Offset values badge */}
                    <div style={{ fontSize: '0.82rem', color: isDark ? '#94a3b8' : '#64748b', fontFamily: 'monospace' }}>
                      X: {off.ax > 0 ? `+${off.ax}` : off.ax}px, Y: {off.ay > 0 ? `+${off.ay}` : off.ay}px
                    </div>

                    {/* Right: Step Control Buttons */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                      <button
                        title="向左移動 5px"
                        onClick={() => nudgeOffset(item.groupKey, -5, 0)}
                        style={btnStyle}
                      >
                        <ArrowLeft size={13} />
                      </button>
                      <button
                        title="向右移動 5px"
                        onClick={() => nudgeOffset(item.groupKey, 5, 0)}
                        style={btnStyle}
                      >
                        <ArrowRight size={13} />
                      </button>
                      <button
                        title="向上移動 5px"
                        onClick={() => nudgeOffset(item.groupKey, 0, -5)}
                        style={btnStyle}
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        title="向下移動 5px"
                        onClick={() => nudgeOffset(item.groupKey, 0, 5)}
                        style={btnStyle}
                      >
                        <ArrowDown size={13} />
                      </button>

                      {hasOff && (
                        <button
                          title="重設此標籤至預設位置"
                          onClick={() => resetSingleOffset(item.groupKey)}
                          style={{
                            ...btnStyle,
                            color: '#ef4444',
                            borderColor: isDark ? 'rgba(239, 68, 68, 0.4)' : '#fca5a5',
                            marginLeft: '4px'
                          }}
                        >
                          <RotateCcw size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Footer */}
            <div
              style={{
                padding: '0.85rem 1.5rem',
                borderTop: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.1)' : '#e2e8f0'}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: isDark ? 'rgba(15, 23, 42, 0.5)' : '#f8fafc'
              }}
            >
              <button
                onClick={resetAllOffsets}
                disabled={!hasAnyOffset}
                style={{
                  background: 'transparent',
                  border: `1px solid ${hasAnyOffset ? (isDark ? '#ef4444' : '#dc2626') : (isDark ? '#475569' : '#cbd5e1')}`,
                  color: hasAnyOffset ? (isDark ? '#f87171' : '#dc2626') : (isDark ? '#64748b' : '#94a3b8'),
                  padding: '0.4rem 0.9rem',
                  borderRadius: '0.4rem',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  cursor: hasAnyOffset ? 'pointer' : 'not-allowed',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                  opacity: hasAnyOffset ? 1 : 0.6
                }}
              >
                <RotateCcw size={14} />
                <span>全部重設</span>
              </button>

              <button
                onClick={() => setIsAdjustModalOpen(false)}
                style={{
                  background: '#0ea5e9',
                  color: '#ffffff',
                  border: 'none',
                  padding: '0.45rem 1.2rem',
                  borderRadius: '0.4rem',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  boxShadow: '0 2px 4px rgba(14, 165, 233, 0.3)'
                }}
              >
                完成
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Collapsible/Compact Yearly Data Breakdown Accordion */}
      <details style={{
        padding: '0.6rem 1.5rem',
        background: isDark ? '#1e293b' : '#f8fafc',
        borderTop: `1px solid ${isDark ? 'rgba(255,255,255,0.1)' : '#e2e8f0'}`,
        fontSize: '0.95rem',
        color: isDark ? '#cbd5e1' : '#475569'
      }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600, color: isDark ? '#f1f5f9' : '#334155', userSelect: 'none' }}>
          檢視各申請年數據明細表（原始值 vs 移動平均值，整數進位）
        </summary>
        <div style={{ overflowX: 'auto', marginTop: '0.6rem', maxHeight: '200px', overflowY: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'center', fontSize: '0.9rem' }}>
            <thead style={{ position: 'sticky', top: 0, zIndex: 2 }}>
              <tr style={{ color: isDark ? '#f8fafc' : '#1e293b' }}>
                <th style={{ position: 'sticky', top: 0, zIndex: 2, background: isDark ? '#334155' : '#b3d1f8ff', padding: '0.45rem 0.6rem', border: `1px solid ${isDark ? '#475569' : '#cbd5e1'}`, boxShadow: isDark ? '0 1px 2px rgba(0,0,0,0.4)' : '0 1px 2px rgba(0,0,0,0.08)' }}>申請年</th>
                <th style={{ position: 'sticky', top: 0, zIndex: 2, background: isDark ? '#334155' : '#b3d1f8ff', padding: '0.45rem 0.6rem', border: `1px solid ${isDark ? '#475569' : '#cbd5e1'}`, boxShadow: isDark ? '0 1px 2px rgba(0,0,0,0.4)' : '0 1px 2px rgba(0,0,0,0.08)' }}>原始專利權人數 (x1)</th>
                <th style={{ position: 'sticky', top: 0, zIndex: 2, background: isDark ? '#334155' : '#b3d1f8ff', padding: '0.45rem 0.6rem', border: `1px solid ${isDark ? '#475569' : '#cbd5e1'}`, boxShadow: isDark ? '0 1px 2px rgba(0,0,0,0.4)' : '0 1px 2px rgba(0,0,0,0.08)' }}>原始專利案數 (y1)</th>
                <th style={{ position: 'sticky', top: 0, zIndex: 2, background: isDark ? '#334155' : '#b3d1f8ff', padding: '0.45rem 0.6rem', border: `1px solid ${isDark ? '#475569' : '#cbd5e1'}`, boxShadow: isDark ? '0 1px 2px rgba(0,0,0,0.4)' : '0 1px 2px rgba(0,0,0,0.08)' }}>X 座標 (移動平均整數)</th>
                <th style={{ position: 'sticky', top: 0, zIndex: 2, background: isDark ? '#334155' : '#b3d1f8ff', padding: '0.45rem 0.6rem', border: `1px solid ${isDark ? '#475569' : '#cbd5e1'}`, boxShadow: isDark ? '0 1px 2px rgba(0,0,0,0.4)' : '0 1px 2px rgba(0,0,0,0.08)' }}>Y 座標 (移動平均整數)</th>
              </tr>
            </thead>
            <tbody>
              {yearlyList.map(pt => (
                <tr key={pt.year} style={{ borderBottom: `1px solid ${isDark ? '#334155' : '#e2e8f0'}` }}>
                  <td style={{ padding: '0.35rem 0.6rem', border: `1px solid ${isDark ? '#334155' : '#e2e8f0'}`, fontWeight: 600 }}>{pt.year}</td>
                  <td style={{ padding: '0.35rem 0.6rem', border: `1px solid ${isDark ? '#334155' : '#e2e8f0'}` }}>{pt.x1}</td>
                  <td style={{ padding: '0.35rem 0.6rem', border: `1px solid ${isDark ? '#334155' : '#e2e8f0'}` }}>{pt.y1}</td>
                  <td style={{ padding: '0.35rem 0.6rem', border: `1px solid ${isDark ? '#334155' : '#e2e8f0'}`, color: isDark ? '#38bdf8' : '#0284c7', fontWeight: 600 }}>{pt.x}</td>
                  <td style={{ padding: '0.35rem 0.6rem', border: `1px solid ${isDark ? '#334155' : '#e2e8f0'}`, color: isDark ? '#38bdf8' : '#0284c7', fontWeight: 600 }}>{pt.y}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
};

export default LifeCycleChart;
