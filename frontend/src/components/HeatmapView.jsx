import React, { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import createPlotlyComponent from 'react-plotly.js/factory';
import Plotly from 'plotly.js-dist-min';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  DragOverlay,
  useDroppable,
  useDraggable
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  verticalListSortingStrategy,
  useSortable
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, X as XIcon, Sun, Moon, Settings, ChevronRight, Sparkles } from 'lucide-react';
import HeatmapSettingsModal from './HeatmapSettingsModal';
import {
  isIpcSubgroupDimension,
  formatDimensionValue,
  formatComboLabel,
  isFormattedIpcCode
} from '../utils/ipcUtils';
import {
  isTaxonomyRelated,
  mergePatentsByAppAndPub,
  getPatentPubNumber
} from '../utils/patentUtils';

const Plot = createPlotlyComponent(Plotly);

// Base dimensions taxonomy
const BASE_DIMENSIONS = [
  { id: '技術1階', label: '技術1階', emoji: '🔧', isExcel: false },
  { id: '技術2階', label: '技術2階', emoji: '⚙️', isExcel: false },
  { id: '技術3階', label: '技術3階', emoji: '🔩', isExcel: false },
  { id: '功效節點', label: '功效節點', emoji: '⚡', isExcel: false },
  { id: '應用領域', label: '應用領域', emoji: '🎯', isExcel: false },
];

const BASE_DIMENSION_IDS = new Set(BASE_DIMENSIONS.map(d => d.id));

// Helper to check if a column is specifically excluded from Heatmap and Bubble Plot options
const isExcludedHeatmapColumn = (key) => {
  if (!key) return false;
  const k = String(key).trim().toLowerCase();
  const normalized = k.replace(/[\s\-_/]/g, '');

  // 規範：熱圖與氣泡圖的所有可選項目選單不要包含 "Assignee/Applicant" 與 "Assignee - Original - Country/Region"
  // （此兩欄位專用於專利申請國與專利所屬國分析）
  if (
    normalized === 'assigneeapplicant' ||
    normalized === 'applicantassignee' ||
    normalized === 'assigneeoriginalcountryregion' ||
    normalized === 'assigneeoriginalcountry'
  ) {
    return true;
  }
  if (
    k === 'assignee/applicant' ||
    k === 'assignee / applicant' ||
    k === 'applicant / assignee' ||
    k === 'applicant/assignee' ||
    k === 'assignee - original - country/region' ||
    k === 'assignee - original - country / region' ||
    k === 'assignee-original-country/region' ||
    k.includes('assignee/applicant') ||
    k.includes('assignee - original - country/region')
  ) {
    return true;
  }
  return false;
};

// Helper to check if a column is a required core column or system metadata
const isCoreRequiredColumn = (key) => {
  if (!key) return true;
  if (isExcludedHeatmapColumn(key)) return true;
  const k = String(key).trim().toLowerCase();

  // Exact system/metadata keys or short ambiguous names that should match strictly
  const exactCoreKeys = new Set([
    'id', '_id', '__rownum__', 'summary_title', 'mind_map_title',
    'title', 'abstract', 'use', 'novelty', 'advantage', 'claim', 'claims',
    '標題', '摘要', '用途', '優點', '新穎性', '主權項'
  ]);
  if (exactCoreKeys.has(k)) return true;

  // Specific substring matches for compound title/abstract/claim/DWPI/AI text or identifier columns
  const coreSubstrings = [
    '專利公開公告號', '公開號', '公開公告號', '專利號', '申請號', 'publication number', 'patent number', 'pub_no', 'patent_no',
    '專利名稱', 'title - dwpi', '標題 title',
    '專利摘要', 'abstract - dwpi', 'dwpi novelty', 'dwpi use', 'dwpi advantage',
    '申請專利範圍', '權利要求', 'first claim',
    'ai技術簡述', '技術特徵手段', '解決的技術問題或技術效益', '初篩結果'
  ];

  return coreSubstrings.some(sub => k === sub || k.includes(sub));
};

// Helper to extract all available fields (Base taxonomy + User-selected Excel extra columns, excluding core columns)
const getAvailableDimensions = (patents) => {
  const result = [...BASE_DIMENSIONS];
  if (!patents || patents.length === 0) return result;

  const excelKeys = new Set();
  patents.forEach(p => {
    Object.keys(p).forEach(rawKey => {
      const key = String(rawKey).trim();
      if (!BASE_DIMENSION_IDS.has(key) && !isCoreRequiredColumn(key) && !isExcludedHeatmapColumn(key)) {
        excelKeys.add(key);
      }
    });
  });

  excelKeys.forEach(key => {
    let emoji = '📊';
    const kLower = key.toLowerCase();
    if (kLower.includes('assignee') || kLower.includes('applicant') || key.includes('專利權人') || key.includes('權利人') || key.includes('申請人')) emoji = '🏢';
    else if (kLower.includes('date') || kLower.includes('year') || key.includes('年') || key.includes('日')) emoji = '📅';
    else if (kLower.includes('country') || key.includes('國')) emoji = '🌐';
    else if (kLower.includes('ipc') || kLower.includes('cpc') || key.includes('分類')) emoji = '🏷️';
    else if (kLower.includes('family') || key.includes('家族')) emoji = '👪';

    result.push({
      id: key,
      label: key,
      emoji: emoji,
      isExcel: true
    });
  });

  return result;
};

// Helper to check if field is date-related
const isDateField = (dim) => {
  if (!dim) return false;
  const d = String(dim).trim().toLowerCase();
  return d.includes('年') || d.includes('日') || d.includes('date') || d.includes('year');
};

const extractYearString = (rawVal, isDateCol) => {
  if (rawVal === undefined || rawVal === null) return null;
  const str = String(rawVal).trim();
  if (!str) return null;
  if (isDateCol) {
    // 1. Check if it's a numeric Excel serial date (e.g. 30000 to 70000)
    const num = Number(str);
    if (!isNaN(num) && num > 30000 && num < 70000) {
      try {
        const jsDate = new Date((num - 25569) * 86400 * 1000);
        const y = jsDate.getFullYear();
        if (y >= 1900 && y <= 2099) return String(y);
      } catch (e) {
        // fallback to regex
      }
    }

    // 2. Match 4-digit year like 19xx or 20xx anywhere in string (e.g. 20240729, 2024-07-29, 2024.0)
    const match = str.match(/(19\d{2}|20\d{2})/);
    if (match) return match[1];
  }
  return str;
};

// Ensure string labels are treated strictly as categories by Plotly Heatmap engine
const ensureCategoryString = (str) => {
  if (str === undefined || str === null) return '';
  const s = String(str).trim();
  if (!s) return '';
  // If string consists entirely of digits or digits with decimal (e.g. "2024", "2000", "2024.0"),
  // append zero-width space (\u200B) to force Plotly Heatmap to render as Category
  if (/^\d+(\.\d+)?$/.test(s)) {
    return `${s}\u200B`;
  }
  return s;
};

// Normalize a dimension value to an array of trimmed, non-empty strings (Requirement a & b)
const normalizeDimensionValue = (p, dim) => {
  if (!p || !dim) return [];
  let val = p[dim];

  // Fallbacks for common aliases
  if (val === undefined || val === null || String(val).trim() === '') {
    if (dim === 'Optimized Assignee') val = p['專利權人'] || p['權利人'] || p['申請人'];
    else if (dim === '申請年' || dim === '申請日' || String(dim).toLowerCase().includes('application date')) {
      val = p['Application Date'] || p['application date'] || p['申請年'] || p['申請日'];
    } else if (dim === '國別') {
      val = p['國別'] || p['公開國'] || p['權利國別'];
    }
  }

  if (val === undefined || val === null || String(val).trim() === '') return [];

  const isDateCol = isDateField(dim);
  let resultStrings = [];

  if (typeof val === 'string') {
    if (val.includes(',') || val.includes('、')) {
      resultStrings = val.split(/[,、]/).map(s => s.trim()).filter(Boolean);
    } else {
      resultStrings = [val.trim()];
    }
  } else if (Array.isArray(val)) {
    resultStrings = val.map(s => String(s).trim()).filter(Boolean);
  } else {
    resultStrings = [String(val).trim()];
  }

  if (isDateCol) {
    resultStrings = resultStrings.map(s => extractYearString(s, true)).filter(Boolean);
  }

  return [...new Set(resultStrings.map(ensureCategoryString))];
};

// Compute Cartesian product of an array of arrays
const cartesianProduct = (arrays) => {
  if (!arrays || arrays.length === 0) return [[]];
  // Filter out any empty dimension arrays (empty values)
  if (arrays.some(arr => !arr || arr.length === 0)) return [];
  return arrays.reduce((acc, curr) => {
    const res = [];
    acc.forEach(a => curr.forEach(b => res.push([...a, b])));
    return res;
  }, [[]]);
};

// Helper to check if a string represents "其他"
const isOtherLabel = (str) => {
  if (!str) return false;
  const s = String(str).trim();
  return s === '其他' || s.startsWith('其他') || s.endsWith('其他');
};

// Main matrix builder with Top-N filtering and natural grouping (Requirement d)
function buildHeatmapMatrix(patents, xDims, yDims, xTopN = 'all', yTopN = 'all') {
  if (!patents || patents.length === 0 || !xDims || xDims.length === 0 || !yDims || yDims.length === 0) {
    return { x: [], y: [], z: [] };
  }

  // 取得專利唯一識別碼 (優先依通配公開公告號去重，無公開號者賦予物件穩定流水號)
  const getPatentId = (p) => {
    const pub = getPatentPubNumber(p);
    if (pub) return pub;
    if (!p.__stable_id) {
      p.__stable_id = 'P_' + Math.random().toString(36).substr(2, 9);
    }
    return p.__stable_id;
  };

  // Extract cartesian product of dimension values for a patent
  const getPatentCombos = (p, dims) => {
    const dimValues = dims.map(d => normalizeDimensionValue(p, d));
    return cartesianProduct(dimValues);
  };

  // Helper to generate sorted axis labels with exact Top-N count (Requirement d)
  const generateSortedAxisLabels = (dims, topNLimit, axisType) => {
    const comboCounts = new Map();

    patents.forEach(p => {
      const pid = getPatentId(p);
      const combos = getPatentCombos(p, dims);
      combos.forEach(combo => {
        if (!combo || combo.length === 0 || combo.some(c => !c)) return;
        const comboStr = combo.join(' > ');
        if (!comboCounts.has(comboStr)) comboCounts.set(comboStr, new Set());
        comboCounts.get(comboStr).add(pid);
      });
    });

    let entries = Array.from(comboCounts.entries()).map(([comboStr, set]) => ({
      comboStr,
      count: set.size
    }));

    // Top-N Filtering by total patent count for the final displayed axis item (Requirement d)
    if (topNLimit !== 'all' && typeof topNLimit === 'number' && topNLimit > 0) {
      entries.sort((a, b) => b.count - a.count);
      entries = entries.slice(0, topNLimit);
    }

    // Sort entries logically for display
    const regularEntries = entries.filter(e => !isOtherLabel(e.comboStr));
    const otherEntries = entries.filter(e => isOtherLabel(e.comboStr));

    regularEntries.sort((a, b) => {
      const partsA = a.comboStr.split(' > ');
      const partsB = b.comboStr.split(' > ');
      const cmpParent = partsA[0].localeCompare(partsB[0], undefined, { numeric: true, sensitivity: 'base' });
      if (cmpParent !== 0 || partsA.length === 1 || partsB.length === 1) return cmpParent;
      return partsA[1].localeCompare(partsB[1], undefined, { numeric: true, sensitivity: 'base' });
    });

    const sortedComboStrs = axisType === 'x'
      ? [...regularEntries.map(e => e.comboStr), ...otherEntries.map(e => e.comboStr)]
      : [...otherEntries.map(e => e.comboStr), ...regularEntries.map(e => e.comboStr)];

    return sortedComboStrs;
  };

  const xArr = generateSortedAxisLabels(xDims, xTopN, 'x');
  const yArr = generateSortedAxisLabels(yDims, yTopN, 'y');

  const matrix = yArr.map(() => xArr.map(() => new Set()));

  patents.forEach(p => {
    const pid = getPatentId(p);
    const xCombos = getPatentCombos(p, xDims).map(c => c.join(' > '));
    const yCombos = getPatentCombos(p, yDims).map(c => c.join(' > '));

    xCombos.forEach(x => {
      yCombos.forEach(y => {
        const xi = xArr.indexOf(x);
        const yi = yArr.indexOf(y);
        if (xi >= 0 && yi >= 0) {
          matrix[yi][xi].add(pid);
        }
      });
    });
  });

  return {
    x: xArr,
    y: yArr,
    z: matrix.map(row => row.map(s => s.size))
  };
}

// ─── Drag-and-drop sub-components ────────────────────────────────────────────

const SortableXChip = ({ dim, theme }) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: dim.id });
  const isDark = theme === 'dark';
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.4 : 1,
        display: 'flex',
        alignItems: 'center',
        gap: '0.4rem',
        padding: '0.45rem 0.75rem',
        background: isDark ? 'rgba(14,165,233,0.2)' : 'rgba(14,165,233,0.1)',
        border: `1px solid ${isDark ? 'rgba(14,165,233,0.5)' : 'rgba(14,165,233,0.3)'}`,
        borderRadius: '0.5rem',
        cursor: 'grab',
        userSelect: 'none',
        fontSize: '0.85rem',
        color: isDark ? '#7dd3fc' : '#0284c7',
        fontWeight: '600',
        backdropFilter: 'blur(4px)',
        wordBreak: 'break-word',
        lineHeight: '1.25',
        width: '100%',
        boxSizing: 'border-box'
      }}
      {...attributes}
      {...listeners}
    >
      <GripVertical size={13} style={{ opacity: 0.6, flexShrink: 0 }} />
      <span style={{ flexShrink: 0 }}>{dim.emoji}</span>
      <span style={{ wordBreak: 'break-word', flex: 1, minWidth: 0 }}>{dim.label}</span>
    </div>
  );
};

const DraggableChip = ({ dim, zone, color = 'cyan', theme }) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `${zone}:${dim.id}`,
    data: { dimId: dim.id, zone }
  });

  const isDark = theme === 'dark';
  const isYAxis = zone === 'yAxis';
  const colors = {
    cyan: {
      bg: isDark ? 'rgba(14,165,233,0.15)' : 'rgba(14,165,233,0.08)',
      border: isDark ? 'rgba(14,165,233,0.4)' : 'rgba(14,165,233,0.25)',
      text: isDark ? '#7dd3fc' : '#0284c7'
    },
    purple: {
      bg: isDark ? 'rgba(168,85,247,0.15)' : 'rgba(168,85,247,0.08)',
      border: isDark ? 'rgba(168,85,247,0.4)' : 'rgba(168,85,247,0.25)',
      text: isDark ? '#d8b4fe' : '#9333ea'
    },
    slate: {
      bg: isDark ? 'rgba(100,116,139,0.15)' : 'rgba(100,116,139,0.08)',
      border: isDark ? 'rgba(100,116,139,0.4)' : 'rgba(100,116,139,0.25)',
      text: isDark ? '#cbd5e1' : '#64748b'
    },
  };
  const c = colors[color] || colors.cyan;

  return (
    <div
      ref={setNodeRef}
      style={{
        opacity: isDragging ? 0.3 : 1,
        display: isYAxis ? 'flex' : 'inline-flex',
        alignItems: 'center',
        gap: '0.4rem',
        padding: isYAxis ? '0.45rem 0.75rem' : '0.4rem 0.7rem',
        background: c.bg,
        border: `1px solid ${c.border}`,
        borderRadius: '0.5rem',
        cursor: 'grab',
        userSelect: 'none',
        fontSize: '0.85rem',
        color: c.text,
        fontWeight: '600',
        backdropFilter: 'blur(4px)',
        whiteSpace: isYAxis ? 'normal' : 'normal',
        wordBreak: 'break-word',
        lineHeight: '1.25',
        width: isYAxis ? '100%' : 'auto',
        boxSizing: 'border-box'
      }}
      {...attributes}
      {...listeners}
    >
      <GripVertical size={13} style={{ opacity: 0.6, flexShrink: 0 }} />
      <span style={{ flexShrink: 0 }}>{dim.emoji}</span>
      <span style={{ wordBreak: 'break-word', flex: 1, minWidth: 0 }}>{dim.label}</span>
    </div>
  );
};

const DroppableZone = ({ id, children, label, hint, isEmpty, accent = 'cyan', theme }) => {
  const { setNodeRef, isOver } = useDroppable({ id });
  const isDark = theme === 'dark';
  const accents = {
    cyan: { over: 'rgba(14,165,233,0.15)', border: 'rgba(14,165,233,0.5)', label: isDark ? '#7dd3fc' : '#0284c7' },
    purple: { over: 'rgba(168,85,247,0.15)', border: 'rgba(168,85,247,0.5)', label: isDark ? '#d8b4fe' : '#9333ea' },
    slate: { over: 'rgba(100,116,139,0.15)', border: 'rgba(100,116,139,0.4)', label: isDark ? '#cbd5e1' : '#64748b' },
  };
  const a = accents[accent] || accents.cyan;

  return (
    <div
      ref={setNodeRef}
      style={{
        padding: '0.75rem',
        borderRadius: '0.6rem',
        border: `1px dashed ${isOver ? a.border : isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)'}`,
        background: isOver ? a.over : isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)',
        transition: 'all 0.2s ease',
        minHeight: '64px',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.5rem'
      }}
    >
      <div style={{ fontSize: '0.78rem', fontWeight: '700', color: a.label, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: '0.1rem' }}>
        {label}
      </div>
      {isEmpty && (
        <div style={{ fontSize: '0.75rem', color: isDark ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.45)', fontStyle: 'italic', padding: '0.25rem 0' }}>
          {hint}
        </div>
      )}
      {children}
    </div>
  );
};

function filterSparseMatrix({ x, y, z }) {
  if (!z || z.length === 0) return { x, y, z, removedCols: 0, removedRows: 0 };

  const activeColIdx = x.reduce((acc, _, ci) => {
    if (z.some(row => row[ci] > 0)) acc.push(ci);
    return acc;
  }, []);

  const activeRowIdx = z.reduce((acc, row, ri) => {
    if (row.some(v => v > 0)) acc.push(ri);
    return acc;
  }, []);

  const filteredX = activeColIdx.map(ci => x[ci]);
  const filteredY = activeRowIdx.map(ri => y[ri]);
  const filteredZ = activeRowIdx.map(ri => activeColIdx.map(ci => z[ri][ci]));

  return {
    x: filteredX,
    y: filteredY,
    z: filteredZ,
    removedCols: x.length - filteredX.length,
    removedRows: y.length - filteredY.length
  };
}

const snapCenterToCursor = ({ activatorEvent, activeNodeRect, transform }) => {
  if (activeNodeRect && activatorEvent) {
    const clientX = activatorEvent.clientX !== undefined
      ? activatorEvent.clientX
      : (activatorEvent.touches && activatorEvent.touches[0] ? activatorEvent.touches[0].clientX : null);
    const clientY = activatorEvent.clientY !== undefined
      ? activatorEvent.clientY
      : (activatorEvent.touches && activatorEvent.touches[0] ? activatorEvent.touches[0].clientY : null);

    if (clientX !== null && clientY !== null) {
      return {
        ...transform,
        x: transform.x - (clientX - activeNodeRect.left - activeNodeRect.width / 2),
        y: transform.y - (clientY - activeNodeRect.top - activeNodeRect.height / 2),
      };
    }
  }
  return transform;
};

// ─── Main HeatmapView component ───────────────────────────────────────────────
const HeatmapView = ({ treeData, onCaptureReady, authState }) => {
  const [theme, setTheme] = useState('light'); // default: light (day) mode
  const [chartType, setChartType] = useState('heatmap'); // 'heatmap' | 'bubble'
  const heatmapContainerRef = useRef(null);

  // Settings Modal visibility (Requirement 4)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  // Extract patents from treeData
  const rawPatents = useMemo(() => {
    if (!treeData) return [];
    let arr = treeData.patents;
    if (!arr || !Array.isArray(arr)) {
      for (const key in treeData) {
        if (Array.isArray(treeData[key])) { arr = treeData[key]; break; }
      }
    }
    return Array.isArray(arr) ? arr : [];
  }, [treeData]);

  // Dynamically extract all available fields (Taxonomy + Excel)
  const allAvailableDimensions = useMemo(() => {
    return getAvailableDimensions(rawPatents);
  }, [rawPatents]);

  // Master Chart Configuration state
  const [chartConfig, setChartConfig] = useState({
    filterField: '',
    filterValues: [],   // string[] — empty = no filter (multi-item)
    xAxisLevels: 2,
    xAxisFields: ['技術1階', '技術2階'],
    xAxisTopN: 'all',
    yAxisLevels: 1,
    yAxisFields: ['功效節點'],
    yAxisTopN: 'all'
  });

  // 判斷當前維度 (X軸、Y軸、篩選欄位) 是否包含技術1-3階、功效節點、應用領域
  const isTaxonomyInvolved = useMemo(() => {
    const activeDims = [
      ...(chartConfig.xAxisFields || []),
      ...(chartConfig.yAxisFields || []),
      chartConfig.filterField
    ].filter(Boolean);
    return isTaxonomyRelated(activeDims);
  }, [chartConfig.xAxisFields, chartConfig.yAxisFields, chartConfig.filterField]);

  // 母體去重分流規則：
  // 1. 若群組交集與技術1-3階、功效節點、應用領域任一相關 -> 不進行 Publication Number 去重 (保留多特徵展開)
  // 2. 若與心智圖 5 大維度均無關 (純 Excel 維度交集) -> 進行公開公告合併 + Publication Number 去重
  const basePatents = useMemo(() => {
    if (isTaxonomyInvolved) {
      return rawPatents;
    }
    return mergePatentsByAppAndPub(rawPatents);
  }, [rawPatents, isTaxonomyInvolved]);

  // Multi-Item Data Filter
  const patents = useMemo(() => {
    const fv = chartConfig.filterValues;
    if (!chartConfig.filterField || !fv || fv.length === 0) {
      return basePatents;
    }
    const f = chartConfig.filterField;
    const vs = new Set(fv);
    return basePatents.filter(p => {
      const vals = normalizeDimensionValue(p, f);
      return vals.some(v => vs.has(v));
    });
  }, [basePatents, chartConfig.filterField, chartConfig.filterValues]);

  // Dimension zone state (synchronized with chartConfig)
  const [zones, setZones] = useState({
    available: ['應用領域', '技術3階'],
    xAxis: ['技術1階', '技術2階'],
    yAxis: ['功效節點']
  });

  // Extra columns drawer panel state (Requirement 2)
  const [isExtraDrawerOpen, setIsExtraDrawerOpen] = useState(false);
  const [extraSearchTerm, setExtraSearchTerm] = useState('');

  // Separate default taxonomy available dimensions from extra user-selected Excel dimensions
  const defaultAvailableIds = useMemo(() => {
    return zones.available.filter(id => BASE_DIMENSION_IDS.has(id));
  }, [zones.available]);

  const extraAvailableIds = useMemo(() => {
    return zones.available.filter(id => !BASE_DIMENSION_IDS.has(id));
  }, [zones.available]);

  const filteredExtraAvailableIds = useMemo(() => {
    if (!extraSearchTerm.trim()) return extraAvailableIds;
    const term = extraSearchTerm.trim().toLowerCase();
    return extraAvailableIds.filter(id => id.toLowerCase().includes(term));
  }, [extraAvailableIds, extraSearchTerm]);

  // Sync zones.available whenever allAvailableDimensions changes (e.g., Excel fields loaded)
  useEffect(() => {
    setZones(prev => {
      const inUse = new Set([...prev.xAxis, ...prev.yAxis]);
      // All known dimension IDs not currently in x or y axis
      const newAvailable = allAvailableDimensions
        .map(d => d.id)
        .filter(id => !inUse.has(id));
      return {
        ...prev,
        available: newAvailable
      };
    });
  }, [allAvailableDimensions]);

  const xAxisDims = chartConfig.xAxisFields;
  const yAxisDims = chartConfig.yAxisFields;

  // Handle modal settings apply (Requirement 4f)
  const handleApplySettings = (newConfig) => {
    setChartConfig(newConfig);

    const used = new Set([...newConfig.xAxisFields, ...newConfig.yAxisFields]);
    const available = allAvailableDimensions.map(d => d.id).filter(id => !used.has(id));

    setZones({
      available,
      xAxis: newConfig.xAxisFields,
      yAxis: newConfig.yAxisFields
    });
  };

  const [showEmpty, setShowEmpty] = useState(false);
  const [activeDrag, setActiveDrag] = useState(null);
  const [selectedCellPatents, setSelectedCellPatents] = useState(null);
  const lastClickRef = useRef({ time: 0, x: null, y: null });

  const handlePlotClick = useCallback((eventData) => {
    if (!eventData || !eventData.points || eventData.points.length === 0) return;
    const point = eventData.points[0];
    const now = Date.now();
    const lastClick = lastClickRef.current;

    if (now - lastClick.time < 300 && lastClick.x === point.x && lastClick.y === point.y) {
      const targetX = point.x;
      const targetY = point.y;

      const matchedPatents = patents.filter(p => {
        const xCombos = cartesianProduct(xAxisDims.map(d => normalizeDimensionValue(p, d))).map(c => c.join(' > '));
        const yCombos = cartesianProduct(yAxisDims.map(d => normalizeDimensionValue(p, d))).map(c => c.join(' > '));
        return xCombos.includes(targetX) && yCombos.includes(targetY);
      });

      const pubMap = new Map();
      const noPubList = [];

      matchedPatents.forEach(p => {
        const pub = getPatentPubNumber(p);
        if (pub) {
          if (!pubMap.has(pub)) {
            pubMap.set(pub, p);
          }
        } else {
          noPubList.push(p);
        }
      });

      const uniquePatents = [...Array.from(pubMap.values()), ...noPubList];

      if (uniquePatents.length > 0) {
        setSelectedCellPatents({
          xLabel: formatComboLabel(targetX, xAxisDims),
          yLabel: formatComboLabel(targetY, yAxisDims),
          patents: uniquePatents
        });
      }
    }

    lastClickRef.current = { time: now, x: point.x, y: point.y };
  }, [patents, xAxisDims, yAxisDims]);

  const captureImage = useCallback(async () => {
    const container = heatmapContainerRef.current;
    if (!container) return;
    try {
      const bgColor = theme === 'dark' ? '#0f172a' : '#ffffff';
      const plotDiv = container.querySelector('.js-plotly-plot');

      let image;
      if (plotDiv) {
        const w = plotDiv.offsetWidth || container.offsetWidth || 1200;
        const h = plotDiv.offsetHeight || container.offsetHeight || 800;

        const dataUrl = await Plotly.toImage(plotDiv, {
          format: 'png',
          scale: 2,
          width: w,
          height: h,
        });

        image = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = bgColor;
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0);
            resolve(canvas.toDataURL('image/png'));
          };
          img.onerror = reject;
          img.src = dataUrl;
        });
      } else {
        const rect = container.getBoundingClientRect();
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(rect.width * 2);
        canvas.height = Math.round(rect.height * 2);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        image = canvas.toDataURL('image/png');
      }

      const now = new Date();
      const timestamp = now.toISOString().replace(/[-:.]/g, '').replace('T', '_').slice(0, 15);
      const prefix = chartType === 'bubble' ? 'bubble' : 'heatmap';
      const a = document.createElement('a');
      a.href = image;
      a.download = `${prefix}_${timestamp}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);

      if (authState?.session_id) {
        const base64Data = image.split(',')[1] || '';
        const padding = (base64Data.endsWith('==') ? 2 : base64Data.endsWith('=') ? 1 : 0);
        const fileSizeBytes = Math.floor((base64Data.length * 3) / 4) - padding;
        fetch('/api/usage/log-png', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session_id: authState.session_id, file_size_bytes: fileSizeBytes })
        }).catch(err => console.error('Failed to log PNG download', err));
      }
    } catch (err) {
      console.error('Failed to capture heatmap image', err);
    }
  }, [theme, chartType, authState]);

  useEffect(() => {
    if (onCaptureReady) {
      onCaptureReady(() => captureImage);
    }
  }, [captureImage, onCaptureReady]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  // Compute raw matrix with Parent-Child Grouping, Top-N & "其他" rules
  const rawMatrix = useMemo(() => {
    if (xAxisDims.length === 0 || yAxisDims.length === 0) return { x: [], y: [], z: [] };
    return buildHeatmapMatrix(patents, xAxisDims, yAxisDims, chartConfig.xAxisTopN, chartConfig.yAxisTopN);
  }, [patents, xAxisDims, yAxisDims, chartConfig.xAxisTopN, chartConfig.yAxisTopN]);

  // Apply sparse filtering
  const { matrixData, removedCols, removedRows } = useMemo(() => {
    if (showEmpty || rawMatrix.z.length === 0) {
      return { matrixData: rawMatrix, removedCols: 0, removedRows: 0 };
    }
    const filtered = filterSparseMatrix(rawMatrix);
    return { matrixData: { x: filtered.x, y: filtered.y, z: filtered.z }, removedCols: filtered.removedCols, removedRows: filtered.removedRows };
  }, [rawMatrix, showEmpty]);

  // Coolwarm colorscale
  const coolwarmScale = [
    [0.0, '#c6fafbff'],
    [0.0001, '#40b4fdff'],
    [0.25, '#50ede3ff'],
    [0.5, '#fbde05ff'],
    [0.75, '#f4a582'],
    [1.0, '#ff001eff']
  ];

  // Annotations (per-cell count labels)
  const cellAnnotations = useMemo(() => {
    if (!matrixData?.z?.length) return [];
    const maxVal = Math.max(...matrixData.z.map(row => Math.max(...row)), 1);
    const list = [];
    matrixData.z.forEach((row, yi) => {
      row.forEach((val, xi) => {
        const vNorm = val / maxVal;
        const textColor = (vNorm >= 0.35 && vNorm <= 0.65) ? '#0f172a' : '#ffffff';
        list.push({
          x: matrixData.x[xi],
          y: matrixData.y[yi],
          text: val > 0 ? String(val) : '',
          showarrow: false,
          font: { size: 14, family: 'Outfit, Inter, system-ui, sans-serif', color: textColor }
        });
      });
    });
    return list;
  }, [matrixData]);

  // Flattened data calculation for Bubble Plot (Requirement 3: 100% synchronized with Heatmap)
  const bubbleData = useMemo(() => {
    if (!matrixData?.z?.length) return { xs: [], ys: [], sizes: [], colors: [], texts: [], customData: [], maxVal: 1 };
    const xs = [];
    const ys = [];
    const sizes = [];
    const colors = [];
    const texts = [];
    const customData = [];

    matrixData.z.forEach((row, yi) => {
      const dispY = formatComboLabel(matrixData.y[yi], yAxisDims);
      row.forEach((val, xi) => {
        if (val > 0 || showEmpty) {
          const dispX = formatComboLabel(matrixData.x[xi], xAxisDims);
          xs.push(matrixData.x[xi]);
          ys.push(matrixData.y[yi]);
          sizes.push(val);
          colors.push(val);
          texts.push(val > 0 ? String(val) : '');
          customData.push([dispX, dispY]);
        }
      });
    });

    const maxVal = Math.max(...sizes, 1);
    return { xs, ys, sizes, colors, texts, customData, maxVal };
  }, [matrixData, showEmpty, xAxisDims, yAxisDims]);

  // ─── Multi-level Axis Label & Separator Helper Functions ───
  const cleanLabelText = useCallback((str) => {
    if (!str) return '';
    let s = String(str).trim();
    if (s.startsWith("['") && s.endsWith("']")) {
      s = s.slice(2, -2).trim();
    } else if (s.startsWith("[\"") && s.endsWith("\"]")) {
      s = s.slice(2, -2).trim();
    } else if (s.startsWith("[") && s.endsWith("]")) {
      s = s.slice(1, -1).replace(/^['"]|['"]$/g, '').trim();
    }
    return s;
  }, []);

  // Wrap label into 2 lines/columns when character count exceeds threshold (default 8)
  const wrapLabel = useCallback((text, threshold = 7) => {
    if (!text || typeof text !== 'string') return text || '';
    if (text.includes('\n') || text.includes('<br>')) return text;
    // Don't split standard IPC codes (e.g. "G06N 3/08", "A47C 1/02", "G06N 20/00") across lines
    if (isFormattedIpcCode(text)) return text;
    if (text.length <= threshold) return text;

    const mid = 7;
    const delimiters = [' ', '、', '/', '-', '_', ':', '：', '(', '（'];

    for (let offset = 0; offset <= 2; offset++) {
      for (const sign of [-1, 1]) {
        const idx = mid + (offset * sign);
        if (idx > 1 && idx < text.length - 1 && delimiters.includes(text[idx])) {
          if (text[idx] === ' ') {
            return `${text.slice(0, idx).trim()}<br>${text.slice(idx + 1).trim()}`;
          }
          if (text[idx] === '(' || text[idx] === '（') {
            return `${text.slice(0, idx).trim()}<br>${text.slice(idx).trim()}`;
          }
          return `${text.slice(0, idx + 1)}<br>${text.slice(idx + 1).trim()}`;
        }
      }
    }
    return `${text.slice(0, mid)}<br>${text.slice(mid)}`;
  }, []);

  const isX2Level = xAxisDims.length === 2;
  const xParsed = useMemo(() => {
    if (!matrixData?.x) return [];
    return matrixData.x.map(fullLabel => {
      const parts = String(fullLabel).split(' > ');
      if (parts.length >= 2) {
        return { parent: parts[0], child: parts.slice(1).join(' > '), fullLabel };
      }
      return { parent: parts[0], child: parts[0], fullLabel };
    });
  }, [matrixData?.x]);

  const xTickText = useMemo(() => {
    if (!matrixData?.x) return [];
    if (!isX2Level) {
      const dim = xAxisDims[0];
      return matrixData.x.map(label => {
        const formatted = formatDimensionValue(label, dim);
        return wrapLabel(cleanLabelText(formatted.replace(/ > /g, '<br>')));
      });
    }
    const childDim = xAxisDims[1];
    return xParsed.map(item => {
      const formatted = formatDimensionValue(item.child, childDim);
      return wrapLabel(cleanLabelText(formatted));
    });
  }, [matrixData?.x, isX2Level, xAxisDims, xParsed, cleanLabelText, wrapLabel]);

  const { xLevel1Annotations, xSeparatorShapes } = useMemo(() => {
    if (!isX2Level || !xParsed.length) {
      return { xLevel1Annotations: [], xSeparatorShapes: [] };
    }

    const annotations = [];
    const shapes = [];

    let groups = [];
    let currentGroup = null;

    xParsed.forEach((item, index) => {
      if (!currentGroup || currentGroup.parent !== item.parent) {
        currentGroup = { parent: item.parent, startIdx: index, endIdx: index };
        groups.push(currentGroup);
      } else {
        currentGroup.endIdx = index;
      }
    });

    const parentDim = xAxisDims[0];
    groups.forEach((g, gIdx) => {
      const midX = (g.startIdx + g.endIdx) / 2;
      const formattedParent = formatDimensionValue(g.parent, parentDim);
      annotations.push({
        x: matrixData.x[Math.round(midX)] !== undefined ? (g.startIdx === g.endIdx ? matrixData.x[g.startIdx] : midX) : midX,
        y: -0.25,
        xref: 'x',
        yref: 'paper',
        text: wrapLabel(cleanLabelText(formattedParent)),
        showarrow: false,
        xanchor: 'center',
        yanchor: 'top',
        font: {
          family: 'Outfit, Inter, system-ui, sans-serif',
          size: 16,
          color: theme === 'dark' ? '#cbd5e1' : '#1e293b',
          weight: 'bold'
        }
      });

      if (gIdx < groups.length - 1) {
        const sepX = g.endIdx + 0.5;
        shapes.push({
          type: 'line',
          xref: 'x',
          x0: sepX,
          x1: sepX,
          yref: 'paper',
          y0: -0.28,
          y1: 0, // Stops exactly at bottom border of plot area (does NOT draw inside chart)
          line: {
            color: theme === 'dark' ? 'rgba(148, 163, 184, 0.45)' : 'rgba(203, 213, 225, 0.9)', // Light gray
            width: 0.5,
            dash: 'solid'
          }
        });
      }
    });

    return { xLevel1Annotations: annotations, xSeparatorShapes: shapes };
  }, [isX2Level, xParsed, matrixData?.x, xAxisDims, theme, cleanLabelText, wrapLabel]);

  const isY2Level = yAxisDims.length === 2;
  const yParsed = useMemo(() => {
    if (!matrixData?.y) return [];
    return matrixData.y.map(fullLabel => {
      const parts = String(fullLabel).split(' > ');
      if (parts.length >= 2) {
        return { parent: parts[0], child: parts.slice(1).join(' > '), fullLabel };
      }
      return { parent: parts[0], child: parts[0], fullLabel };
    });
  }, [matrixData?.y]);

  const yTickText = useMemo(() => {
    if (!matrixData?.y) return [];
    if (!isY2Level) {
      const dim = yAxisDims[0];
      return matrixData.y.map(label => {
        const formatted = formatDimensionValue(label, dim);
        return wrapLabel(cleanLabelText(formatted));
      });
    }
    const childDim = yAxisDims[1];
    return yParsed.map(item => {
      const formatted = formatDimensionValue(item.child, childDim);
      return wrapLabel(cleanLabelText(formatted));
    });
  }, [matrixData?.y, isY2Level, yAxisDims, yParsed, cleanLabelText, wrapLabel]);

  const { yLevel1Annotations, ySeparatorShapes } = useMemo(() => {
    if (!isY2Level || !yParsed.length) {
      return { yLevel1Annotations: [], ySeparatorShapes: [] };
    }

    const annotations = [];
    const shapes = [];

    let groups = [];
    let currentGroup = null;

    yParsed.forEach((item, index) => {
      if (!currentGroup || currentGroup.parent !== item.parent) {
        currentGroup = { parent: item.parent, startIdx: index, endIdx: index };
        groups.push(currentGroup);
      } else {
        currentGroup.endIdx = index;
      }
    });

    const parentDim = yAxisDims[0];
    groups.forEach((g, gIdx) => {
      const midY = (g.startIdx + g.endIdx) / 2;
      const formattedParent = formatDimensionValue(g.parent, parentDim);
      annotations.push({
        x: -0.24,
        y: matrixData.y[Math.round(midY)] !== undefined ? (g.startIdx === g.endIdx ? matrixData.y[g.startIdx] : midY) : midY,
        xref: 'paper',
        yref: 'y',
        text: wrapLabel(cleanLabelText(formattedParent)),
        showarrow: false,
        xanchor: 'left',
        yanchor: 'middle',
        font: {
          family: 'Outfit, Inter, system-ui, sans-serif',
          size: 15,
          color: theme === 'dark' ? '#cbd5e1' : '#1e293b',
          weight: 'bold'
        }
      });

      if (gIdx < groups.length - 1) {
        const sepY = g.endIdx + 0.5;
        shapes.push({
          type: 'line',
          yref: 'y',
          y0: sepY,
          y1: sepY,
          xref: 'paper',
          x0: -0.23,
          x1: 0, // Stops exactly at left border of plot area (does NOT draw inside chart)
          line: {
            color: theme === 'dark' ? 'rgba(148, 163, 184, 0.45)' : 'rgba(203, 213, 225, 0.9)', // Light gray
            width: 0.5,
            dash: 'solid'
          }
        });
      }
    });

    return { yLevel1Annotations: annotations, ySeparatorShapes: shapes };
  }, [isY2Level, yParsed, matrixData?.y, yAxisDims, theme, cleanLabelText, wrapLabel]);

  // DnD handlers
  const handleDragStart = useCallback((event) => {
    const { active } = event;
    let zone, dimId;
    if (String(active.id).includes(':')) {
      [zone, dimId] = active.id.split(':');
    } else {
      zone = 'xAxis';
      dimId = active.id;
    }
    const dim = allAvailableDimensions.find(d => d.id === dimId);
    setActiveDrag({ zone, dim });
  }, [allAvailableDimensions]);

  const handleDragEnd = useCallback((event) => {
    const { active, over } = event;
    setActiveDrag(null);
    if (!over) return;

    let srcZone, dimId;
    if (String(active.id).includes(':')) {
      [srcZone, dimId] = active.id.split(':');
    } else {
      srcZone = 'xAxis';
      dimId = active.id;
    }

    let destZone = over.id;
    if (destZone !== 'available' && destZone !== 'xAxis' && destZone !== 'yAxis') {
      destZone = 'xAxis';
    }

    if (srcZone === destZone) {
      if (srcZone === 'xAxis') {
        setZones(prev => {
          const oldIdx = prev.xAxis.indexOf(dimId);
          const newIdx = prev.xAxis.indexOf(over.id);
          if (oldIdx !== -1 && newIdx !== -1) {
            const nextX = arrayMove(prev.xAxis, oldIdx, newIdx);
            setChartConfig(cfg => ({ ...cfg, xAxisFields: nextX }));
            return { ...prev, xAxis: nextX };
          }
          return prev;
        });
      }
      return;
    }

    setZones(prev => {
      const next = {
        available: [...prev.available],
        xAxis: [...prev.xAxis],
        yAxis: [...prev.yAxis]
      };

      next[srcZone] = next[srcZone].filter(id => id !== dimId);

      if (destZone === 'yAxis') {
        if (next.yAxis.length > 0) {
          const displaced = next.yAxis[0];
          next.available = [...next.available.filter(id => id !== dimId), displaced];
        }
        next.yAxis = [dimId];
      } else if (destZone === 'xAxis') {
        if (!next.xAxis.includes(dimId)) {
          next.xAxis = [...next.xAxis, dimId];
        }
      } else if (destZone === 'available') {
        if (!next.available.includes(dimId)) {
          next.available = [...next.available, dimId];
        }
      }

      setChartConfig(cfg => ({
        ...cfg,
        xAxisFields: next.xAxis,
        xAxisLevels: next.xAxis.length,
        yAxisFields: next.yAxis,
        yAxisLevels: next.yAxis.length
      }));

      return next;
    });
  }, []);

  const removeFromX = useCallback((dimId) => {
    setZones(prev => {
      const nextX = prev.xAxis.filter(id => id !== dimId);
      setChartConfig(cfg => ({ ...cfg, xAxisFields: nextX, xAxisLevels: nextX.length }));
      return {
        ...prev,
        xAxis: nextX,
        available: [...prev.available, dimId]
      };
    });
  }, []);

  const removeFromY = useCallback((dimId) => {
    setZones(prev => {
      const nextY = prev.yAxis.filter(id => id !== dimId);
      setChartConfig(cfg => ({ ...cfg, yAxisFields: nextY, yAxisLevels: nextY.length }));
      return {
        ...prev,
        yAxis: nextY,
        available: [...prev.available, dimId]
      };
    });
  }, []);

  const getDim = (id) => allAvailableDimensions.find(d => d.id === id);

  const hasData = xAxisDims.length > 0 && yAxisDims.length > 0 && matrixData.z.length > 0;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <div style={{
        display: 'flex',
        width: '100%',
        height: '100%',
        minHeight: '80vh',
        overflow: 'hidden',
        background: theme === 'dark' ? '#0f172a' : '#ffffff',
        color: theme === 'dark' ? '#cbd5e1' : '#1e293b',
        transition: 'all 0.3s ease',
        position: 'relative'
      }}>

        {/* ── Left Sidebar: Axis Configuration ── */}
        <div style={{
          width: '230px',
          flexShrink: 0,
          padding: '1.25rem 1rem 80px 1rem',
          borderRight: theme === 'dark' ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(0,0,0,0.1)',
          background: theme === 'dark' ? 'rgba(61, 135, 220, 0.83)' : 'rgba(73, 173, 249, 0.6)',
          display: 'flex',
          flexDirection: 'column',
          gap: '1rem',
          overflowY: 'auto'
        }}>
          <div>
            <h3 style={{ margin: '0 0 0.5rem 0', fontSize: '0.9rem', fontWeight: '700', color: theme === 'dark' ? '#e2e8f0' : '#1e293b', letterSpacing: '0.02em' }}>
              📊 軸維度配置
            </h3>
            <p style={{ margin: 0, fontSize: '0.72rem', color: theme === 'dark' ? 'rgba(255, 255, 255, 0.58)' : 'rgba(0,0,0,0.8)', lineHeight: 1.5 }}>
              拖曳維度標籤或使用上方 ⚙️ 齒輪進行進階繪圖設定
            </p>
          </div>

          {/* Available pool */}
          <DroppableZone
            id="available"
            label="可用維度"
            hint="（預設維度已全部使用）"
            isEmpty={defaultAvailableIds.length === 0}
            accent="slate"
            theme={theme}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
              {defaultAvailableIds.map(id => {
                const dim = getDim(id);
                if (!dim) return null;
                return (
                  <DraggableChip key={id} dim={dim} zone="available" color="slate" theme={theme} />
                );
              })}
            </div>

            {/* Clickable box for extra expanded columns flyout panel */}
            <div
              onClick={() => setIsExtraDrawerOpen(prev => !prev)}
              title="點擊展開/收合擴充選擇欄位面板"
              style={{
                marginTop: '0.5rem',
                padding: '0.5rem 0.65rem',
                borderRadius: '0.6rem',
                background: isExtraDrawerOpen
                  ? (theme === 'dark' ? 'rgba(14, 165, 233, 0.25)' : 'rgba(14, 165, 233, 0.15)')
                  : (theme === 'dark' ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.05)'),
                border: `1px solid ${isExtraDrawerOpen
                  ? (theme === 'dark' ? 'rgba(14, 165, 233, 0.5)' : 'rgba(14, 165, 233, 0.3)')
                  : (theme === 'dark' ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.15)')}`,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                transition: 'all 0.2s ease',
                userSelect: 'none'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <span style={{ fontSize: '0.85rem' }}>📊</span>
                <span style={{ fontSize: '0.76rem', fontWeight: '700', color: theme === 'dark' ? '#7dd3fc' : '#0284c7' }}>
                  擴充可選欄位
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <span style={{
                  fontSize: '0.68rem',
                  fontWeight: '700',
                  padding: '1px 5px',
                  borderRadius: '999px',
                  background: theme === 'dark' ? 'rgba(14, 165, 233, 0.3)' : 'rgba(14, 165, 233, 0.15)',
                  color: theme === 'dark' ? '#38bdf8' : '#0284c7'
                }}>
                  {extraAvailableIds.length} 個可選
                </span>
                <ChevronRight
                  size={14}
                  style={{
                    transform: isExtraDrawerOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                    transition: 'transform 0.2s ease',
                    color: theme === 'dark' ? '#94a3b8' : '#64748b'
                  }}
                />
              </div>
            </div>
          </DroppableZone>

          {/* X Axis drop zone */}
          <DroppableZone
            id="xAxis"
            label="X 軸維度（最多2階）"
            hint="拖曳維度到此處"
            isEmpty={zones.xAxis.length === 0}
            accent="cyan"
            theme={theme}
          >
            <SortableContext items={zones.xAxis} strategy={verticalListSortingStrategy}>
              {zones.xAxis.map(id => {
                const dim = getDim(id);
                if (!dim) return null;
                return (
                  <div key={id} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', width: '100%' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <SortableXChip dim={dim} theme={theme} />
                    </div>
                    <button
                      onClick={() => removeFromX(id)}
                      title="移回可用維度"
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: theme === 'dark' ? 'rgba(255, 255, 255, 0.35)' : 'rgba(0,0,0,0.4)',
                        cursor: 'pointer',
                        padding: '0.2rem',
                        display: 'flex',
                        alignItems: 'center',
                        borderRadius: '50%',
                        transition: 'color 0.2s',
                        flexShrink: 0
                      }}
                      onMouseOver={e => e.currentTarget.style.color = '#ef4444'}
                      onMouseOut={e => e.currentTarget.style.color = theme === 'dark' ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.4)'}
                    >
                      <XIcon size={13} />
                    </button>
                  </div>
                );
              })}
            </SortableContext>
          </DroppableZone>

          {/* Y Axis drop zone */}
          <DroppableZone
            id="yAxis"
            label="Y 軸維度（最多2階）"
            hint="拖曳一個維度到此處"
            isEmpty={zones.yAxis.length === 0}
            accent="purple"
            theme={theme}
          >
            {zones.yAxis.map(id => {
              const dim = getDim(id);
              if (!dim) return null;
              return (
                <div key={id} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', width: '100%' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <DraggableChip dim={dim} zone="yAxis" color="purple" theme={theme} />
                  </div>
                  <button
                    onClick={() => removeFromY(id)}
                    title="移回可用維度"
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: theme === 'dark' ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.4)',
                      cursor: 'pointer',
                      padding: '0.2rem',
                      display: 'flex',
                      alignItems: 'center',
                      borderRadius: '50%',
                      transition: 'color 0.2s',
                      flexShrink: 0
                    }}
                    onMouseOver={e => e.currentTarget.style.color = '#ef4444'}
                    onMouseOut={e => e.currentTarget.style.color = theme === 'dark' ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.4)'}
                  >
                    <XIcon size={13} />
                  </button>
                </div>
              );
            })}
          </DroppableZone>

          {/* Sparse filter toggle */}
          <div style={{
            padding: '0.75rem',
            background: showEmpty
              ? theme === 'dark' ? 'rgba(168,85,247,0.08)' : 'rgba(168,85,247,0.05)'
              : theme === 'dark' ? 'rgba(14,165,233,0.08)' : 'rgba(14,165,233,0.05)',
            borderRadius: '0.6rem',
            border: `1px solid ${showEmpty
              ? theme === 'dark' ? 'rgba(168,85,247,0.25)' : 'rgba(168,85,247,0.2)'
              : theme === 'dark' ? 'rgba(14,165,233,0.25)' : 'rgba(14,165,233,0.2)'}`,
            transition: 'all 0.3s ease'
          }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer', userSelect: 'none' }}>
              <div
                onClick={() => setShowEmpty(v => !v)}
                style={{
                  width: '36px',
                  height: '20px',
                  borderRadius: '999px',
                  background: showEmpty
                    ? theme === 'dark' ? 'rgba(169, 85, 247, 0.7)' : 'rgba(168,85,247,0.8)'
                    : theme === 'dark' ? 'rgba(14,165,233,0.7)' : 'rgba(14,165,233,0.8)',
                  position: 'relative',
                  transition: 'background 0.3s ease',
                  flexShrink: 0,
                  cursor: 'pointer',
                  boxShadow: showEmpty ? '0 0 8px rgba(168,85,247,0.5)' : '0 0 8px rgba(14,165,233,0.5)'
                }}
              >
                <div style={{
                  position: 'absolute',
                  top: '3px',
                  left: showEmpty ? '19px' : '3px',
                  width: '14px',
                  height: '14px',
                  borderRadius: '50%',
                  background: '#fff',
                  transition: 'left 0.25s ease',
                  boxShadow: '0 1px 4px rgba(0,0,0,0.3)'
                }} />
              </div>
              <div>
                <div style={{ fontSize: '0.78rem', fontWeight: '700', color: showEmpty ? (theme === 'dark' ? '#d8b4fe' : '#9333ea') : (theme === 'dark' ? '#7dd3fc' : '#0284c7') }}>
                  {showEmpty ? '顯示全部' : '過濾空行/列'}
                </div>
                <div style={{ fontSize: '0.66rem', color: theme === 'dark' ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.65)', marginTop: '1px' }}>
                  {showEmpty ? '顯示所有零值行列' : '已隱藏全為零的行/列'}
                </div>
              </div>
            </label>
          </div>

          {/* Summary info */}
          <div style={{
            marginTop: 'auto',
            padding: '0.75rem',
            background: theme === 'dark' ? 'rgba(0,0,0,0.2)' : 'rgba(0,0,0,0.03)',
            borderRadius: '0.5rem',
            border: theme === 'dark' ? '1px solid rgba(255,255,255,0.08)' : '1px solid rgba(0,0,0,0.08)',
            fontSize: '0.75rem',
            color: theme === 'dark' ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.7)',
            lineHeight: 1.6
          }}>
            {chartConfig.filterField && chartConfig.filterValues?.length > 0 && (
              <div style={{ color: '#c084fc', fontSize: '0.68rem', fontWeight: 600, marginBottom: '0.3rem' }}>
                🔍 {chartConfig.filterField}：
                {chartConfig.filterValues.length === 1
                  ? chartConfig.filterValues[0]
                  : `${chartConfig.filterValues.slice(0, 2).join('、')}${chartConfig.filterValues.length > 2 ? ` 等 ${chartConfig.filterValues.length} 項` : ''}`
                }
              </div>
            )}
            <div>📄 <strong style={{ color: theme === 'dark' ? '#f6f2cfff' : '#475569' }}>分析專利件數：</strong>{patents.length} / {basePatents.length}{!isTaxonomyInvolved ? ' (已去重)' : ''}</div>
            <div>📐 <strong style={{ color: theme === 'dark' ? '#f6f2cfff' : '#475569' }}>全矩陣：</strong>{rawMatrix.x.length} × {rawMatrix.y.length}</div>
            {!showEmpty && (removedCols > 0 || removedRows > 0) && (
              <div style={{ color: 'rgba(251,191,36,0.7)', fontSize: '0.68rem' }}>
                ✂️ 已過濾 {removedCols > 0 ? `${removedCols} 欄` : ''}{removedCols > 0 && removedRows > 0 ? '、' : ''}{removedRows > 0 ? `${removedRows} 列` : ''}
              </div>
            )}
            <div>📐 <strong style={{ color: theme === 'dark' ? '#f6f2cfff' : '#475569' }}>顯示矩陣：</strong>{matrixData.x.length} × {matrixData.y.length}</div>
            <div style={{ marginTop: '0.4rem', fontSize: '0.68rem', color: theme === 'dark' ? 'rgba(255, 255, 255, 0.62)' : 'rgba(0,0,0,0.45)' }}>
              ✱ 每格為相異專利件數，同一件可計入多格
            </div>
          </div>
        </div>

        {/* ── Extra Available Columns Drawer Panel (Requirement 2) ── */}
        {isExtraDrawerOpen && (
          <div
            style={{
              position: 'absolute',
              left: '240px',
              top: '1.25rem',
              width: '280px',
              maxHeight: 'calc(100% - 2.5rem)',
              backgroundColor: theme === 'dark' ? 'rgba(15, 23, 42, 0.95)' : 'rgba(255, 255, 255, 0.95)',
              backdropFilter: 'blur(16px)',
              WebkitBackdropFilter: 'blur(16px)',
              border: `1px solid ${theme === 'dark' ? 'rgba(56, 189, 248, 0.35)' : 'rgba(2, 132, 199, 0.25)'}`,
              borderRadius: '12px',
              boxShadow: theme === 'dark'
                ? '0 20px 40px rgba(0, 0, 0, 0.6), 0 0 25px rgba(56, 189, 248, 0.2)'
                : '0 15px 35px rgba(0, 0, 0, 0.15)',
              zIndex: 800,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              animation: 'drawerSlideIn 0.2s ease-out'
            }}
          >
            {/* Header */}
            <div style={{
              padding: '10px 14px',
              borderBottom: `1px solid ${theme === 'dark' ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.1)'}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              background: theme === 'dark' ? 'rgba(30, 41, 59, 0.85)' : 'rgba(241, 245, 249, 0.9)'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Sparkles size={15} color={theme === 'dark' ? '#38bdf8' : '#0284c7'} />
                <span style={{ fontSize: '0.82rem', fontWeight: 700, color: theme === 'dark' ? '#f8fafc' : '#0f172a' }}>
                  擴充可選分析欄位抽屜面板
                </span>
              </div>
              <button
                onClick={() => setIsExtraDrawerOpen(false)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: theme === 'dark' ? '#94a3b8' : '#64748b',
                  cursor: 'pointer',
                  padding: '2px',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center'
                }}
              >
                <XIcon size={16} />
              </button>
            </div>

            {/* Search input */}
            {extraAvailableIds.length > 5 && (
              <div style={{ padding: '8px 12px', borderBottom: `1px solid ${theme === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'}` }}>
                <input
                  type="text"
                  placeholder="搜尋擴充欄位..."
                  value={extraSearchTerm}
                  onChange={e => setExtraSearchTerm(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '5px 9px',
                    fontSize: '0.78rem',
                    borderRadius: '6px',
                    border: `1px solid ${theme === 'dark' ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)'}`,
                    backgroundColor: theme === 'dark' ? '#0f172a' : '#ffffff',
                    color: theme === 'dark' ? '#f8fafc' : '#0f172a',
                    outline: 'none'
                  }}
                />
              </div>
            )}

            {/* Scrollable list of draggable extra chips */}
            <div style={{
              padding: '12px',
              maxHeight: '360px',
              overflowY: 'auto',
              display: 'flex',
              flexWrap: 'wrap',
              gap: '0.45rem',
              alignContent: 'flex-start',
              flex: 1
            }}>
              {filteredExtraAvailableIds.length === 0 ? (
                <div style={{ fontSize: '0.75rem', color: theme === 'dark' ? '#64748b' : '#94a3b8', fontStyle: 'italic', padding: '16px 0', width: '100%', textAlign: 'center' }}>
                  {extraSearchTerm ? '未找到相符的擴充欄位' : '無其他未選取的擴充欄位'}
                </div>
              ) : (
                filteredExtraAvailableIds.map(id => {
                  const dim = getDim(id);
                  if (!dim) return null;
                  return (
                    <DraggableChip key={id} dim={dim} zone="available" color="slate" theme={theme} />
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* ── Main Heatmap Area ── */}
        <div ref={heatmapContainerRef} className={`heatmap-theme-${theme}`} style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          padding: '1.25rem',
          background: theme === 'dark' ? '#0f172a' : '#ffffffff',
          position: 'relative',
          transition: 'all 0.3s ease',
          border: `1px solid ${theme === 'dark' ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)'}`
        }}>

          {/* Chart title bar */}
          <div style={{ marginBottom: '0.75rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: '700', color: theme === 'dark' ? '#f1f5f9' : '#0f172a', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                {chartType === 'heatmap' ? '🔥 專利分佈 Heatmap' : '🫧 專利分佈 Bubble Plot (氣泡圖)'}
              </h3>
              <p style={{ margin: 0, fontSize: '0.78rem', color: theme === 'dark' ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.55)' }}>
                {hasData
                  ? `Y: ${yAxisDims.join(' > ')}${chartConfig.yAxisTopN !== 'all' ? ` (前${chartConfig.yAxisTopN}大)` : ''}  &  X: ${xAxisDims.join(' > ')}${chartConfig.xAxisTopN !== 'all' ? ` (前${chartConfig.xAxisTopN}大)` : ''}`
                  : '請在左側配置 X 軸與 Y 軸維度，或使用⚙️進行繪圖進階設定'}
              </p>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              {/* Chart Type Segmented Control */}
              <div style={{
                display: 'inline-flex',
                background: theme === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)',
                borderRadius: '0.5rem',
                padding: '2px',
                border: `1px solid ${theme === 'dark' ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)'}`
              }}>
                <button
                  onClick={() => setChartType('heatmap')}
                  style={{
                    padding: '0.35rem 0.85rem',
                    borderRadius: '0.4rem',
                    background: chartType === 'heatmap' ? '#0ea5e9' : 'transparent',
                    border: 'none',
                    color: chartType === 'heatmap' ? '#ffffff' : (theme === 'dark' ? '#cbd5e1' : '#475569'),
                    fontWeight: '700',
                    fontSize: '0.8rem',
                    cursor: 'pointer',
                    transition: 'all 0.2s ease'
                  }}
                >
                  🔥 熱圖
                </button>
                <button
                  onClick={() => setChartType('bubble')}
                  style={{
                    padding: '0.35rem 0.85rem',
                    borderRadius: '0.4rem',
                    background: chartType === 'bubble' ? '#0ea5e9' : 'transparent',
                    border: 'none',
                    color: chartType === 'bubble' ? '#ffffff' : (theme === 'dark' ? '#cbd5e1' : '#475569'),
                    fontWeight: '700',
                    fontSize: '0.8rem',
                    cursor: 'pointer',
                    transition: 'all 0.2s ease'
                  }}
                >
                  🫧 氣泡圖
                </button>
              </div>

              {/* Requirement 4: Gear Settings Button */}
              <button
                onClick={() => setIsSettingsOpen(true)}
                title="繪圖進階設定"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  padding: '0.35rem 0.75rem',
                  borderRadius: '0.5rem',
                  background: theme === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)',
                  border: `1px solid ${theme === 'dark' ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.12)'}`,
                  color: theme === 'dark' ? '#38bdf8' : '#0284c7',
                  fontWeight: '600',
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                  transition: 'all 0.2s ease'
                }}
              >
                <Settings size={14} />
                <span>繪圖設定</span>
              </button>

              {hasData && !showEmpty && (removedCols > 0 || removedRows > 0) && (
                <div style={{
                  fontSize: '0.72rem',
                  color: 'rgba(251,191,36,0.8)',
                  background: 'rgba(251,191,36,0.08)',
                  border: '1px solid rgba(251,191,36,0.2)',
                  borderRadius: '0.4rem',
                  padding: '0.3rem 0.65rem',
                  whiteSpace: 'nowrap'
                }}>
                  ✂️ 已過濾 {removedCols + removedRows} 個空行/列
                </div>
              )}

              {/* Theme switcher */}
              <div style={{
                background: theme === 'dark' ? 'rgba(0,0,0,0.4)' : 'rgba(0,0,0,0.06)',
                padding: '2px',
                borderRadius: '2rem',
                display: 'flex',
                gap: '0.2rem',
                border: `1px solid ${theme === 'dark' ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)'}`
              }}>
                <button
                  title="夜間模式"
                  onClick={() => setTheme('dark')}
                  style={{
                    background: theme === 'dark' ? '#0ea5e9' : 'transparent',
                    border: 'none',
                    color: theme === 'dark' ? '#fcef7aff' : '#ffffffff',
                    borderRadius: '50%',
                    width: '26px',
                    height: '26px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    transition: 'all 0.2s'
                  }}
                >
                  <Moon size={13} />
                </button>
                <button
                  title="日間模式"
                  onClick={() => setTheme('light')}
                  style={{
                    background: theme === 'light' ? '#0ea5e9' : 'transparent',
                    border: 'none',
                    color: theme === 'light' ? '#fcef7aff' : '#ffffffff',
                    borderRadius: '50%',
                    width: '26px',
                    height: '26px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    transition: 'all 0.2s'
                  }}
                >
                  <Sun size={13} />
                </button>
              </div>
            </div>
          </div>

          {/* Heatmap or empty state */}
          <div style={{
            flex: 1,
            background: theme === 'dark' ? 'rgba(255,255,255,0.02)' : 'rgba(255, 255, 255, 1)',
            borderRadius: '1rem',
            border: theme === 'dark' ? '1px solid rgba(255,255,255,0.07)' : '1px solid rgba(0,0,0,0.05)',
            minHeight: '450px',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            overflow: 'hidden'
          }}>
            {!hasData ? (
              <div style={{ textAlign: 'center', color: theme === 'dark' ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.45)' }}>
                <div style={{ fontSize: '3rem', marginBottom: '0.75rem' }}>📊</div>
                <div style={{ fontSize: '1rem', fontWeight: '600', marginBottom: '0.4rem', color: theme === 'dark' ? '#e2e8f0' : '#1e293b' }}>尚未選擇維度</div>
                <div style={{ fontSize: '0.85rem' }}>請在左側拖曳維度，或點擊右上角 ⚙️【繪圖設定】進行設定。</div>
              </div>
            ) : (() => {
              const maxBubblePx = 42;
              const sizeref = (2 * bubbleData.maxVal) / (maxBubblePx ** 2);

              const heatmapCustomData = matrixData.y.map(rawY => {
                const dispY = formatComboLabel(rawY, yAxisDims);
                return matrixData.x.map(rawX => {
                  const dispX = formatComboLabel(rawX, xAxisDims);
                  return [dispX, dispY];
                });
              });

              const plotData = chartType === 'heatmap' ? [{
                z: matrixData.z,
                x: matrixData.x,
                y: matrixData.y,
                customdata: heatmapCustomData,
                type: 'heatmap',
                colorscale: coolwarmScale,
                showscale: true,
                colorbar: {
                  tickfont: { color: theme === 'dark' ? '#cbd5e1' : '#334155', family: 'Outfit, Inter, sans-serif', size: 10 },
                  thickness: 14,
                  len: 0.8
                },
                hovertemplate:
                  '<b>X 軸 (%{customdata[0]})</b><br>' +
                  '<b>Y 軸 (%{customdata[1]})</b><br>' +
                  '<b>專利件數</b>: %{z} 件<extra></extra>'
              }] : [{
                x: bubbleData.xs,
                y: bubbleData.ys,
                customdata: bubbleData.customData,
                mode: 'markers+text',
                type: 'scatter',
                marker: {
                  size: bubbleData.sizes,
                  sizemode: 'area',
                  sizeref: sizeref > 0 ? sizeref : 1,
                  sizemin: 6,
                  color: bubbleData.colors,
                  colorscale: coolwarmScale,
                  showscale: true,
                  colorbar: {
                    tickfont: { color: theme === 'dark' ? '#cbd5e1' : '#334155', family: 'Outfit, Inter, sans-serif', size: 10 },
                    thickness: 14,
                    len: 0.8
                  },
                  line: {
                    color: theme === 'dark' ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.2)',
                    width: 1
                  }
                },
                text: bubbleData.texts,
                textposition: 'middle center',
                textfont: {
                  size: 13,
                  family: 'Outfit, Inter, system-ui, sans-serif',
                  color: '#ffffff'
                },
                hovertemplate:
                  '<b>X 軸 (%{customdata[0]})</b><br>' +
                  '<b>Y 軸 (%{customdata[1]})</b><br>' +
                  '<b>專利件數</b>: %{marker.size} 件<extra></extra>'
              }];

              const plotLayout = {
                title: {
                  text: `<b>${yAxisDims.join(' > ')} vs ${xAxisDims.join(' >> ')}${chartType === 'bubble' ? ' (氣泡大小表專利件數)' : ''}<b>`,
                  font: { family: 'Outfit, Inter, system-ui, sans-serif', size: 20, color: theme === 'dark' ? '#cbd5e1' : '#1e293b' }
                },
                autosize: true,
                paper_bgcolor: 'rgba(0,0,0,0)',
                plot_bgcolor: 'rgba(0,0,0,0)',
                margin: {
                  l: isY2Level ? 220 : 160,
                  r: 40,
                  t: 60,
                  b: isX2Level ? 220 : 180
                },
                xaxis: {
                  type: 'category',
                  categoryorder: 'array',
                  categoryarray: matrixData.x,
                  tickmode: 'array',
                  tickvals: matrixData.x,
                  ticktext: xTickText,
                  automargin: true,
                  tickangle: isX2Level ? -90 : -45,
                  tickfont: { family: 'Outfit, Inter, system-ui, sans-serif', size: 14, color: theme === 'dark' ? '#94a3b8' : '#334155' },
                  gridcolor: theme === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
                  zeroline: false
                },
                yaxis: {
                  type: 'category',
                  categoryorder: 'array',
                  categoryarray: matrixData.y,
                  tickmode: 'array',
                  tickvals: matrixData.y,
                  ticktext: yTickText,
                  automargin: true,
                  tickfont: { family: 'Outfit, Inter, system-ui, sans-serif', size: 14, color: theme === 'dark' ? '#94a3b8' : '#334155' },
                  gridcolor: theme === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
                  zeroline: false
                },
                annotations: [
                  ...(chartType === 'heatmap' ? cellAnnotations : []),
                  ...xLevel1Annotations,
                  ...yLevel1Annotations
                ],
                shapes: [
                  ...xSeparatorShapes,
                  ...ySeparatorShapes
                ]
              };

              return (
                <Plot
                  key={`plot_${chartType}_${theme}_${matrixData.x.length}_${matrixData.y.length}_${isX2Level}_${isY2Level}`}
                  data={plotData}
                  layout={plotLayout}
                  config={{ responsive: true, displayModeBar: false, doubleClick: false }}
                  onClick={handlePlotClick}
                  useResizeHandler={true}
                  style={{ width: '100%', height: '100%' }}
                />
              );
            })()}
          </div>
        </div>

        {/* Patent details slide-out panel */}
        {selectedCellPatents && (
          <div style={{
            position: 'absolute',
            top: 0,
            right: 0,
            width: '450px',
            height: '100%',
            background: theme === 'dark' ? 'rgba(15, 23, 42, 0.95)' : 'rgba(255, 255, 255, 0.98)',
            borderLeft: `1px solid ${theme === 'dark' ? 'rgba(14, 165, 233, 0.3)' : 'rgba(14, 165, 233, 0.2)'}`,
            zIndex: 20,
            backdropFilter: 'blur(10px)',
            color: theme === 'dark' ? '#f1f5f9' : '#1e293b',
            boxShadow: theme === 'dark' ? '-10px 0 20px rgba(0,0,0,0.5)' : '-10px 0 20px rgba(0,0,0,0.1)',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            transition: 'all 0.3s ease'
          }}>
            {/* Sticky Header Section */}
            <div style={{
              background: theme === 'dark' ? 'rgba(15, 23, 42, 0.98)' : 'rgba(255, 255, 255, 0.98)',
              zIndex: 30,
              padding: '1.5rem 1.5rem 0.5rem 1.5rem',
              borderBottom: `1px solid ${theme === 'dark' ? 'rgba(14, 165, 233, 0.2)' : 'rgba(14, 165, 233, 0.1)'}`
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.8rem' }}>
                <h3 style={{
                  fontSize: '1.2rem',
                  color: theme === 'dark' ? '#38bdf8' : '#0284c7',
                  margin: 0,
                  fontWeight: '700'
                }}>
                  📊 專利分類詳情
                </h3>
                <button
                  onClick={() => setSelectedCellPatents(null)}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: '#ef4444',
                    cursor: 'pointer',
                    fontSize: '1.5rem',
                    lineHeight: 1,
                    padding: '0.2rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: '50%'
                  }}
                >
                  &times;
                </button>
              </div>

              {/* Labels and Patent Count */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '0.8rem' }}>
                <div style={{ fontSize: '0.85rem' }}>
                  <span style={{ fontWeight: '600', color: theme === 'dark' ? '#94a3b8' : '#64748b' }}>X軸分類標籤：</span>
                  <span style={{
                    fontSize: '0.8rem',
                    background: theme === 'dark' ? 'rgba(14, 165, 233, 0.15)' : 'rgba(14, 165, 233, 0.08)',
                    color: theme === 'dark' ? '#38bdf8' : '#0284c7',
                    borderRadius: '0.3rem',
                    padding: '0.15rem 0.4rem',
                    display: 'inline-block',
                    marginTop: '0.2rem',
                    border: `1px solid ${theme === 'dark' ? 'rgba(14, 165, 233, 0.3)' : 'rgba(14, 165, 233, 0.15)'}`
                  }}>
                    {selectedCellPatents.xLabel}
                  </span>
                </div>
                <div style={{ fontSize: '0.85rem' }}>
                  <span style={{ fontWeight: '600', color: theme === 'dark' ? '#94a3b8' : '#64748b' }}>Y軸分類標籤：</span>
                  <span style={{
                    fontSize: '0.8rem',
                    background: theme === 'dark' ? 'rgba(168, 85, 247, 0.15)' : 'rgba(168, 85, 247, 0.08)',
                    color: theme === 'dark' ? '#c084fc' : '#9333ea',
                    borderRadius: '0.3rem',
                    padding: '0.15rem 0.4rem',
                    display: 'inline-block',
                    marginTop: '0.2rem',
                    border: `1px solid ${theme === 'dark' ? 'rgba(168, 85, 247, 0.3)' : 'rgba(168, 85, 247, 0.15)'}`
                  }}>
                    {selectedCellPatents.yLabel}
                  </span>
                </div>
                <div style={{ fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '0.2rem' }}>
                  <span style={{ fontWeight: '600', color: theme === 'dark' ? '#94a3b8' : '#64748b' }}>專利數量：</span>
                  <span style={{
                    fontWeight: '700',
                    color: theme === 'dark' ? '#10b981' : '#059669',
                    background: theme === 'dark' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(16, 185, 129, 0.08)',
                    borderRadius: '0.3rem',
                    padding: '0.15rem 0.5rem',
                    fontSize: '0.8rem'
                  }}>
                    {selectedCellPatents.patents.length} 件
                  </span>
                </div>
              </div>
            </div>

            {/* Scrollable Patent Content Section */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '1.5rem' }}>
              {selectedCellPatents.patents.map((p, i) => (
                <div
                  key={i}
                  style={{
                    padding: '1.2rem',
                    background: theme === 'dark' ? 'rgba(14, 165, 233, 0.03)' : 'rgba(14, 165, 233, 0.01)',
                    marginBottom: '1rem',
                    borderRadius: '0.6rem',
                    border: `1px solid ${theme === 'dark' ? 'rgba(14, 165, 233, 0.12)' : 'rgba(14, 165, 233, 0.08)'}`,
                    boxShadow: '0 2px 8px rgba(0,0,0,0.05)'
                  }}
                >
                  <h4 style={{
                    color: theme === 'dark' ? '#38bdf8' : '#0284c7',
                    margin: '0 0 0.8rem 0',
                    fontSize: '1.05rem',
                    fontWeight: '700',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.4rem'
                  }}>
                    🔖 {i + 1}. {p['專利公開公告號'] || '無號碼'}
                  </h4>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                    <p style={{ fontSize: '0.88rem', margin: 0, color: theme === 'dark' ? '#cbd5e1' : '#475569', lineHeight: '1.6' }}>
                      <strong style={{ color: theme === 'dark' ? '#f1f5f9' : '#0f172a', display: 'block', marginBottom: '0.2rem' }}>💡 AI 技術簡述:</strong>
                      {p['AI技術簡述']}
                    </p>
                    <p style={{ fontSize: '0.88rem', margin: 0, color: theme === 'dark' ? '#cbd5e1' : '#475569', lineHeight: '1.6' }}>
                      <strong style={{ color: theme === 'dark' ? '#f1f5f9' : '#0f172a', display: 'block', marginBottom: '0.2rem' }}>⚙️ 技術特徵手段:</strong>
                      {p['技術特徵手段']}
                    </p>
                    <p style={{ fontSize: '0.88rem', margin: 0, color: theme === 'dark' ? '#cbd5e1' : '#475569', lineHeight: '1.6' }}>
                      <strong style={{ color: theme === 'dark' ? '#f1f5f9' : '#0f172a', display: 'block', marginBottom: '0.2rem' }}>✅ 解決問題/效益:</strong>
                      {p['解決的技術問題或技術效益']}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Requirement 4 Modal Dialog */}
      <HeatmapSettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        onApply={handleApplySettings}
        currentConfig={chartConfig}
        allAvailableFields={allAvailableDimensions}
        patents={rawPatents}
        theme={theme}
      />

      {/* Drag overlay ghost chip */}
      {createPortal(
        <DragOverlay modifiers={[snapCenterToCursor]}>
          {activeDrag?.dim && (
            <div style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              padding: '0.4rem 0.75rem',
              background: theme === 'dark' ? 'rgba(14,165,233,0.35)' : 'rgba(14,165,233,0.2)',
              border: theme === 'dark' ? '1px solid rgba(14,165,233,0.7)' : '1px solid rgba(14,165,233,0.5)',
              borderRadius: '0.5rem',
              fontSize: '0.85rem',
              color: theme === 'dark' ? '#7dd3fc' : '#0369a1',
              fontWeight: '600',
              boxShadow: theme === 'dark' ? '0 8px 20px rgba(14,165,233,0.3)' : '0 8px 20px rgba(14,165,233,0.1)',
              cursor: 'grabbing'
            }}>
              <GripVertical size={13} style={{ opacity: 0.6 }} />
              <span>{activeDrag.dim.emoji}</span>
              <span>{activeDrag.dim.label}</span>
            </div>
          )}
        </DragOverlay>,
        document.body
      )}
    </DndContext>
  );
};

export default HeatmapView;
