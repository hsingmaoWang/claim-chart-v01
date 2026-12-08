import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Settings, X as XIcon, Sparkles, Filter, Layers, BarChart2, Check, ChevronDown } from 'lucide-react';
import { isIpcSubgroupDimension, formatIpcSubgroupLabel } from '../utils/ipcUtils';

const HeatmapSettingsModal = ({
  isOpen,
  onClose,
  onApply,
  currentConfig,
  allAvailableFields = [],
  patents = [],
  theme = 'dark'
}) => {
  if (!isOpen) return null;

  const isDark = theme === 'dark';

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

  // Helper to strictly ensure core required columns are excluded from dropdowns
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

  const sanitizedAvailableFields = useMemo(() => {
    return allAvailableFields.filter(f => !isCoreRequiredColumn(f.id) && !isExcludedHeatmapColumn(f.id));
  }, [allAvailableFields]);

  // Local state for modal settings
  const [filterField, setFilterField] = useState(currentConfig?.filterField || '');
  // filterValues: string[] — empty array means "no filter / all"
  const [filterValues, setFilterValues] = useState(() => {
    if (currentConfig?.filterValues?.length) return currentConfig.filterValues;
    // backward compat: migrate old single filterValue string
    if (currentConfig?.filterValue && currentConfig.filterValue !== '__ALL__') return [currentConfig.filterValue];
    return [];
  });
  const [filterDropdownOpen, setFilterDropdownOpen] = useState(false);
  const filterDropdownRef = useRef(null);

  const [xAxisLevels, setXAxisLevels] = useState(currentConfig?.xAxisLevels || 1);
  const [xAxisField1, setXAxisField1] = useState(currentConfig?.xAxisFields?.[0] || '技術1階');
  const [xAxisField2, setXAxisField2] = useState(currentConfig?.xAxisFields?.[1] || '');
  const [xAxisTopN, setXAxisTopN] = useState(currentConfig?.xAxisTopN || 'all');

  const [yAxisLevels, setYAxisLevels] = useState(currentConfig?.yAxisLevels || 1);
  const [yAxisField1, setYAxisField1] = useState(currentConfig?.yAxisFields?.[0] || '功效節點');
  const [yAxisField2, setYAxisField2] = useState(currentConfig?.yAxisFields?.[1] || '');
  const [yAxisTopN, setYAxisTopN] = useState(currentConfig?.yAxisTopN || 'all');

  // Sync state when modal opens or currentConfig changes
  useEffect(() => {
    if (currentConfig) {
      setFilterField(currentConfig.filterField || '');
      // Backward compat: support old filterValue string format
      if (currentConfig.filterValues?.length) {
        setFilterValues(currentConfig.filterValues);
      } else if (currentConfig.filterValue && currentConfig.filterValue !== '__ALL__') {
        setFilterValues([currentConfig.filterValue]);
      } else {
        setFilterValues([]);
      }
      setFilterDropdownOpen(false);

      setXAxisLevels(currentConfig.xAxisLevels || (currentConfig.xAxisFields?.length > 1 ? 2 : 1));
      setXAxisField1(currentConfig.xAxisFields?.[0] || '技術1階');
      setXAxisField2(currentConfig.xAxisFields?.[1] || '');
      setXAxisTopN(currentConfig.xAxisTopN || 'all');

      setYAxisLevels(currentConfig.yAxisLevels || (currentConfig.yAxisFields?.length > 1 ? 2 : 1));
      setYAxisField1(currentConfig.yAxisFields?.[0] || '功效節點');
      setYAxisField2(currentConfig.yAxisFields?.[1] || '');
      setYAxisTopN(currentConfig.yAxisTopN || 'all');
    }
  }, [currentConfig, isOpen]);

  // Close dropdown when clicking outside
  useEffect(() => {
    if (!filterDropdownOpen) return;
    const handler = (e) => {
      if (filterDropdownRef.current && !filterDropdownRef.current.contains(e.target)) {
        setFilterDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [filterDropdownOpen]);

  // Helper: toggle a single value in filterValues
  const toggleFilterValue = (val) => {
    setFilterValues(prev =>
      prev.includes(val) ? prev.filter(v => v !== val) : [...prev, val]
    );
  };

  // Helper: select all / clear all
  const selectAllFilterValues = () => setFilterValues(filterValueOptions.map(o => o.value));
  const clearFilterValues = () => setFilterValues([]);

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

  // Compute unique filter values with patent counts when filterField changes (Requirement c & a)
  const filterValueOptions = useMemo(() => {
    if (!filterField || filterField === '__NONE__') return [];
    const map = new Map();
    const isDateCol = isDateField(filterField);

    patents.forEach(p => {
      const pid = p['專利公開公告號'] || String(Math.random());
      let raw = p[filterField];
      if (!raw && filterField === 'Optimized Assignee') raw = p['專利權人'] || p['權利人'] || p['申請人'];
      if (!raw && (filterField === '申請年' || filterField === '申請日' || String(filterField).toLowerCase().includes('application date'))) {
        raw = p['Application Date'] || p['application date'] || p['申請年'] || p['申請日'];
      }
      if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
        let valStrs = [];
        const strVal = String(raw).trim();
        if (strVal.includes(',') || strVal.includes('、')) {
          valStrs = strVal.split(/[,、]/).map(v => v.trim()).filter(Boolean);
        } else {
          valStrs = [strVal];
        }

        if (isDateCol) {
          valStrs = valStrs.map(v => extractYearString(v, true)).filter(Boolean);
        }

        valStrs.forEach(v => {
          if (!map.has(v)) map.set(v, new Set());
          map.get(v).add(pid);
        });
      }
    });

    const result = Array.from(map.entries()).map(([value, pidSet]) => ({
      value,
      count: pidSet.size
    }));

    result.sort((a, b) => a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: 'base' }));
    return result;
  }, [filterField, patents]);

  // Handle preset templates (Requirement e)
  const applyPresetKeyTechVsYear = () => {
    // X-axis: Application Date / 申請日 / 申請年 (1 level)
    // Y-axis: Top 5 Tech Level 1 (1 level)
    let yearField = sanitizedAvailableFields.find(f => {
      const idLower = String(f.id).toLowerCase();
      return idLower.includes('application date') || idLower === 'application date';
    })?.id;

    if (!yearField) {
      yearField = sanitizedAvailableFields.find(f => f.id === '申請日' || f.id === '申請年')?.id || 'Application Date';
    }

    let tech1Field = sanitizedAvailableFields.find(f => f.id === '技術1階')?.id || '技術1階';

    setXAxisLevels(1);
    setXAxisField1(yearField);
    setXAxisField2('');
    setXAxisTopN('all');

    setYAxisLevels(1);
    setYAxisField1(tech1Field);
    setYAxisField2('');
    setYAxisTopN(5);
  };

  const applyPresetKeyTechVsCompany = () => {
    // X-axis: Top 10 Tech Level 1 > Tech Level 2 (2 levels)
    // Y-axis: Top 10 Optimized Assignee (1 level)
    let tech1Field = sanitizedAvailableFields.find(f => f.id === '技術1階')?.id || '技術1階';
    let tech2Field = sanitizedAvailableFields.find(f => f.id === '技術2階')?.id || '技術2階';
    let companyField = sanitizedAvailableFields.find(f =>
      ['Optimized Assignee', '專利權人', '權利人', '申請人'].includes(f.id)
    )?.id || 'Optimized Assignee';

    setXAxisLevels(2);
    setXAxisField1(tech1Field);
    setXAxisField2(tech2Field);
    setXAxisTopN(10);

    setYAxisLevels(1);
    setYAxisField1(companyField);
    setYAxisField2('');
    setYAxisTopN(10);
  };

  // Check which fields are selected on X or Y for mutual exclusion (Requirement 4c)
  const isSelectedInX = (fieldId) => {
    if (!fieldId) return false;
    return xAxisField1 === fieldId || (xAxisLevels === 2 && xAxisField2 === fieldId);
  };

  const isSelectedInY = (fieldId) => {
    if (!fieldId) return false;
    return yAxisField1 === fieldId || (yAxisLevels === 2 && yAxisField2 === fieldId);
  };

  const handleApply = () => {
    const xFields = xAxisLevels === 2 && xAxisField2 ? [xAxisField1, xAxisField2] : [xAxisField1];
    const yFields = yAxisLevels === 2 && yAxisField2 ? [yAxisField1, yAxisField2] : [yAxisField1];

    onApply({
      filterField: filterField === '__NONE__' ? '' : filterField,
      filterValues: filterValues,   // string[] — empty = no filter
      xAxisLevels,
      xAxisFields: xFields,
      xAxisTopN,
      yAxisLevels,
      yAxisFields: yFields,
      yAxisTopN
    });
    onClose();
  };

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'transparent',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: '20px'
      }}
      onClick={onClose}
    >
      {/* Outer frosted glass backdrop box ~5% larger with matching rounded corners */}
      <div
        style={{
          padding: '8px',
          borderRadius: '24px',
          backgroundColor: isDark ? 'rgba(98, 124, 166, 0.75)' : 'rgba(233, 233, 233, 0.65)',
          backdropFilter: 'blur(12px)',
          WebkitBackdropFilter: 'blur(12px)',
          border: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(255, 255, 255, 0.8)'}`,
          boxShadow: isDark
            ? '0 25px 50px -12px rgba(0, 0, 0, 0.6), 0 0 30px rgba(255, 255, 255, 0.1)'
            : '0 20px 40px -10px rgba(0, 0, 0, 0.12)',
          maxWidth: '820px',
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{
          backgroundColor: isDark ? '#4a6a9eff' : '#ffffffff',
          border: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.12)'}`,
          borderRadius: '16px',
          width: '100%',
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: isDark ? '0 10px 30px rgba(0, 0, 0, 0.5)' : '0 10px 25px rgba(0,0,0,0.08)',
          overflow: 'hidden',
          color: isDark ? '#f8fafc' : '#0f172a'
        }}>
          {/* Modal Header */}
          <div style={{
            padding: '20px 24px',
            borderBottom: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.08)'}`,
            background: isDark
              ? 'linear-gradient(135deg, #0d69c4ff 0%, rgba(15, 23, 42, 1) 100%)'
              : 'linear-gradient(135deg, #c1defbff 0%, #f1f5f9 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{
                width: '38px',
                height: '38px',
                borderRadius: '10px',
                background: 'linear-gradient(135deg, #0ea5e9 0%, #0284c7 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#ffffff',
                boxShadow: '0 4px 12px rgba(14, 165, 233, 0.3)'
              }}>
                <Settings size={20} />
              </div>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 700, color: isDark ? '#ffffff' : '#0f172a' }}>
                  ⚙️ 熱圖與氣泡圖繪圖進階設定
                </h3>
                <p style={{ margin: '2px 0 0 0', fontSize: '0.78rem', color: isDark ? '#94a3b8' : '#64748b' }}>
                  自訂 X / Y 軸分析維度、階層深度、Top-N 統計數量與全域資料篩選
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              style={{
                background: 'transparent',
                border: 'none',
                color: isDark ? '#94a3b8' : '#64748b',
                cursor: 'pointer',
                padding: '6px',
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <XIcon size={20} />
            </button>
          </div>

          {/* Modal Body */}
          <div style={{ padding: '20px 24px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>

            {/* Preset Templates Section (4e) */}
            <div style={{
              padding: '14px 16px',
              borderRadius: '12px',
              background: isDark ? 'rgba(14, 165, 233, 0.08)' : 'rgba(14, 165, 233, 0.05)',
              border: `1px solid ${isDark ? 'rgba(14, 165, 233, 0.25)' : 'rgba(14, 165, 233, 0.15)'}`
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '10px' }}>
                <Sparkles size={16} color={isDark ? '#38bdf8' : '#0284c7'} />
                <span style={{ fontSize: '0.88rem', fontWeight: 700, color: isDark ? '#7dd3fc' : '#0284c7' }}>
                  模板快捷選項 (Presets)
                </span>
              </div>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={applyPresetKeyTechVsYear}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '8px',
                    background: isDark ? 'rgba(30, 41, 59, 0.8)' : '#ffffff',
                    border: `1px solid ${isDark ? 'rgba(56, 189, 248, 0.4)' : 'rgba(2, 132, 199, 0.3)'}`,
                    color: isDark ? '#e2e8f0' : '#1e293b',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    transition: 'all 0.15s ease'
                  }}
                >
                  <span>📅 關鍵技術 vs. 申請年</span>
                  <span style={{ fontSize: '0.72rem', opacity: 0.7 }}>(X: 申請年 / Y: 前5大技術1階)</span>
                </button>

                <button
                  type="button"
                  onClick={applyPresetKeyTechVsCompany}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '8px',
                    background: isDark ? 'rgba(30, 41, 59, 0.8)' : '#ffffff',
                    border: `1px solid ${isDark ? 'rgba(168, 85, 247, 0.4)' : 'rgba(147, 51, 234, 0.3)'}`,
                    color: isDark ? '#e2e8f0' : '#1e293b',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    transition: 'all 0.15s ease'
                  }}
                >
                  <span>🏢 關鍵技術 vs. 公司</span>
                  <span style={{ fontSize: '0.72rem', opacity: 0.7 }}>(X: 前10大技術1&gt;2階 / Y: 前10大公司)</span>
                </button>
              </div>
            </div>

            {/* Global Multi-Item Filter Section */}
            <div style={{
              padding: '14px 16px',
              borderRadius: '12px',
              background: isDark ? 'rgba(15, 23, 42, 0.5)' : 'rgba(241, 245, 249, 0.8)',
              border: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.08)'}`
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '10px' }}>
                <Filter size={16} color={isDark ? '#a855f7' : '#9333ea'} />
                <span style={{ fontSize: '0.88rem', fontWeight: 700, color: isDark ? '#e2e8f0' : '#1e293b' }}>
                  整體資料篩選器 (Multi-Item Filter)
                </span>
                {filterValues.length > 0 && (
                  <span style={{
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    padding: '1px 7px',
                    borderRadius: '999px',
                    background: 'linear-gradient(135deg, #a855f7, #7c3aed)',
                    color: '#fff'
                  }}>
                    已選 {filterValues.length} 項
                  </span>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                {/* Column selector */}
                <div>
                  <label style={{ display: 'block', fontSize: '0.78rem', color: isDark ? '#94a3b8' : '#64748b', marginBottom: '4px' }}>
                    選擇篩選欄位：
                  </label>
                  <select
                    value={filterField || '__NONE__'}
                    onChange={e => {
                      const val = e.target.value;
                      setFilterField(val === '__NONE__' ? '' : val);
                      setFilterValues([]);
                      setFilterDropdownOpen(false);
                    }}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: '8px',
                      backgroundColor: isDark ? '#0f172a' : '#ffffff',
                      color: isDark ? '#f8fafc' : '#0f172a',
                      border: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.15)'}`,
                      fontSize: '0.85rem'
                    }}
                  >
                    <option value="__NONE__">不篩選 (包含全部資料)</option>
                    {sanitizedAvailableFields.map(f => (
                      <option key={f.id} value={f.id}>
                        {f.emoji} {f.label} {f.isExcel ? '(Excel擴充欄位)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Multi-value Checkbox Dropdown */}
                <div style={{ position: 'relative' }} ref={filterDropdownRef}>
                  <label style={{ display: 'block', fontSize: '0.78rem', color: isDark ? '#94a3b8' : '#64748b', marginBottom: '4px' }}>
                    選擇篩選數值：
                    {filterValues.length > 0 && (
                      <span style={{ marginLeft: '6px', color: isDark ? '#c084fc' : '#7c3aed', fontWeight: 600 }}>
                        {filterValues.length}/{filterValueOptions.length} 項已選
                      </span>
                    )}
                  </label>

                  {/* Trigger button */}
                  <button
                    type="button"
                    disabled={!filterField || filterField === '__NONE__'}
                    onClick={() => setFilterDropdownOpen(o => !o)}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: '8px',
                      backgroundColor: (!filterField || filterField === '__NONE__')
                        ? (isDark ? '#1e293b' : '#f1f5f9')
                        : (isDark ? '#0f172a' : '#ffffff'),
                      color: isDark ? '#f8fafc' : '#0f172a',
                      border: `1px solid ${
                        filterDropdownOpen
                          ? (isDark ? 'rgba(168, 85, 247, 0.7)' : 'rgba(124, 58, 237, 0.5)')
                          : (isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.15)')
                      }`,
                      fontSize: '0.85rem',
                      opacity: (!filterField || filterField === '__NONE__') ? 0.5 : 1,
                      cursor: (!filterField || filterField === '__NONE__') ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      textAlign: 'left',
                      transition: 'border-color 0.15s ease'
                    }}
                  >
                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {filterValues.length === 0
                        ? '全部數值 (不限定篩選項目)'
                        : filterValues.length === 1
                          ? (isIpcSubgroupDimension(filterField) ? formatIpcSubgroupLabel(filterValues[0]) : filterValues[0])
                          : `已選 ${filterValues.length} 個項目`
                      }
                    </span>
                    <ChevronDown
                      size={14}
                      style={{
                        flexShrink: 0,
                        transition: 'transform 0.2s ease',
                        transform: filterDropdownOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                        color: isDark ? '#94a3b8' : '#64748b'
                      }}
                    />
                  </button>

                  {/* Dropdown panel */}
                  {filterDropdownOpen && filterValueOptions.length > 0 && (
                    <div style={{
                      position: 'absolute',
                      top: 'calc(100% + 4px)',
                      left: 0,
                      right: 0,
                      zIndex: 9999,
                      borderRadius: '10px',
                      backgroundColor: isDark ? '#1e293b' : '#ffffff',
                      border: `1px solid ${isDark ? 'rgba(168, 85, 247, 0.4)' : 'rgba(124, 58, 237, 0.25)'}`,
                      boxShadow: isDark
                        ? '0 8px 24px rgba(0,0,0,0.5)'
                        : '0 8px 24px rgba(0,0,0,0.12)',
                      overflow: 'hidden'
                    }}>
                      {/* Select all / Clear all toolbar */}
                      <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '7px 10px',
                        borderBottom: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.07)'}`,
                        background: isDark ? 'rgba(168, 85, 247, 0.1)' : 'rgba(124, 58, 237, 0.05)'
                      }}>
                        <button
                          type="button"
                          onClick={selectAllFilterValues}
                          style={{
                            fontSize: '0.74rem',
                            fontWeight: 600,
                            color: isDark ? '#c084fc' : '#7c3aed',
                            background: 'transparent',
                            border: 'none',
                            cursor: 'pointer',
                            padding: '2px 4px',
                            borderRadius: '4px'
                          }}
                        >
                          ☑ 全選 ({filterValueOptions.length})
                        </button>
                        <button
                          type="button"
                          onClick={clearFilterValues}
                          style={{
                            fontSize: '0.74rem',
                            fontWeight: 600,
                            color: isDark ? '#94a3b8' : '#64748b',
                            background: 'transparent',
                            border: 'none',
                            cursor: 'pointer',
                            padding: '2px 4px',
                            borderRadius: '4px'
                          }}
                        >
                          🗑 清除
                        </button>
                        <span style={{ fontSize: '0.7rem', color: isDark ? '#64748b' : '#94a3b8' }}>
                          已選 {filterValues.length} / {filterValueOptions.length}
                        </span>
                      </div>

                      {/* Checkbox list */}
                      <div style={{
                        maxHeight: '200px',
                        overflowY: 'auto',
                        padding: '4px 0'
                      }}>
                        {filterValueOptions.map(item => {
                          const isChecked = filterValues.includes(item.value);
                          return (
                            <label
                              key={item.value}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                padding: '5px 10px',
                                cursor: 'pointer',
                                background: isChecked
                                  ? (isDark ? 'rgba(168, 85, 247, 0.15)' : 'rgba(124, 58, 237, 0.07)')
                                  : 'transparent',
                                transition: 'background 0.12s ease'
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleFilterValue(item.value)}
                                style={{
                                  accentColor: '#a855f7',
                                  width: '14px',
                                  height: '14px',
                                  flexShrink: 0,
                                  cursor: 'pointer'
                                }}
                              />
                              <span style={{
                                flex: 1,
                                fontSize: '0.82rem',
                                color: isDark ? '#e2e8f0' : '#1e293b',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap'
                              }}>
                                {isIpcSubgroupDimension(filterField) ? formatIpcSubgroupLabel(item.value) : item.value}
                              </span>
                              <span style={{
                                fontSize: '0.72rem',
                                color: isDark ? '#64748b' : '#94a3b8',
                                flexShrink: 0
                              }}>
                                ({item.count})
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* X Axis and Y Axis Cards (4b, 4c, 4d) */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>

              {/* X Axis Config Card */}
              <div style={{
                padding: '16px',
                borderRadius: '12px',
                background: isDark ? 'rgba(14, 165, 233, 0.05)' : 'rgba(14, 165, 233, 0.03)',
                border: `1px solid ${isDark ? 'rgba(14, 165, 233, 0.3)' : 'rgba(14, 165, 233, 0.2)'}`
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Layers size={16} color={isDark ? '#38bdf8' : '#0284c7'} />
                    <span style={{ fontSize: '0.92rem', fontWeight: 700, color: isDark ? '#7dd3fc' : '#0284c7' }}>
                      X 軸維度與數量設定
                    </span>
                  </div>

                  {/* Level Toggle (4b) */}
                  <div style={{ display: 'flex', background: isDark ? 'rgba(0,0,0,0.3)' : 'rgba(0,0,0,0.06)', borderRadius: '6px', padding: '2px' }}>
                    <button
                      type="button"
                      onClick={() => setXAxisLevels(1)}
                      style={{
                        padding: '2px 8px',
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        borderRadius: '4px',
                        border: 'none',
                        background: xAxisLevels === 1 ? '#0ea5e9' : 'transparent',
                        color: xAxisLevels === 1 ? '#fff' : (isDark ? '#94a3b8' : '#64748b'),
                        cursor: 'pointer'
                      }}
                    >
                      1階
                    </button>
                    <button
                      type="button"
                      onClick={() => setXAxisLevels(2)}
                      style={{
                        padding: '2px 8px',
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        borderRadius: '4px',
                        border: 'none',
                        background: xAxisLevels === 2 ? '#0ea5e9' : 'transparent',
                        color: xAxisLevels === 2 ? '#fff' : (isDark ? '#94a3b8' : '#64748b'),
                        cursor: 'pointer'
                      }}
                    >
                      2階
                    </button>
                  </div>
                </div>

                {/* X Field 1 (4c) */}
                <div style={{ marginBottom: '10px' }}>
                  <label style={{ display: 'block', fontSize: '0.76rem', color: isDark ? '#94a3b8' : '#64748b', marginBottom: '3px' }}>
                    X 軸第 1 階項目：
                  </label>
                  <select
                    value={xAxisField1}
                    onChange={e => setXAxisField1(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      backgroundColor: isDark ? '#0f172a' : '#ffffff',
                      color: isDark ? '#f8fafc' : '#0f172a',
                      border: `1px solid ${isDark ? 'rgba(14, 165, 233, 0.4)' : 'rgba(14, 165, 233, 0.3)'}`,
                      fontSize: '0.85rem'
                    }}
                  >
                    {sanitizedAvailableFields.map(f => {
                      const disabledInY = isSelectedInY(f.id);
                      return (
                        <option key={f.id} value={f.id} disabled={disabledInY}>
                          {f.emoji} {f.label} {disabledInY ? '(Y軸已選)' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {/* X Field 2 (4c) */}
                {xAxisLevels === 2 && (
                  <div style={{ marginBottom: '10px' }}>
                    <label style={{ display: 'block', fontSize: '0.76rem', color: isDark ? '#94a3b8' : '#64748b', marginBottom: '3px' }}>
                      X 軸第 2 階項目：
                    </label>
                    <select
                      value={xAxisField2}
                      onChange={e => setXAxisField2(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '8px 10px',
                        borderRadius: '8px',
                        backgroundColor: isDark ? '#0f172a' : '#ffffff',
                        color: isDark ? '#f8fafc' : '#0f172a',
                        border: `1px solid ${isDark ? 'rgba(14, 165, 233, 0.4)' : 'rgba(14, 165, 233, 0.3)'}`,
                        fontSize: '0.85rem'
                      }}
                    >
                      <option value="">(請選擇第二階欄位)</option>
                      {sanitizedAvailableFields.map(f => {
                        const disabledInY = isSelectedInY(f.id);
                        const isSameAsX1 = f.id === xAxisField1;
                        return (
                          <option key={f.id} value={f.id} disabled={disabledInY || isSameAsX1}>
                            {f.emoji} {f.label} {isSameAsX1 ? '(X軸1階已選)' : disabledInY ? '(Y軸已選)' : ''}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                )}

                {/* X Top-N Count (4d) */}
                <div>
                  <label style={{ display: 'block', fontSize: '0.76rem', color: isDark ? '#94a3b8' : '#64748b', marginBottom: '3px' }}>
                    X 軸呈現數量排序 (Top-N)：
                  </label>
                  <select
                    value={xAxisTopN}
                    onChange={e => {
                      const val = e.target.value;
                      setXAxisTopN(val === 'all' ? 'all' : Number(val));
                    }}
                    style={{
                      width: '100%',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      backgroundColor: isDark ? '#0f172a' : '#ffffff',
                      color: isDark ? '#f8fafc' : '#0f172a',
                      border: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.15)'}`,
                      fontSize: '0.85rem'
                    }}
                  >
                    <option value={5}>i. 前 5 大專利件數項目</option>
                    <option value={10}>ii. 前 10 大專利件數項目</option>
                    <option value={20}>iii. 前 20 大專利件數項目</option>
                    <option value="all">iv. 全部數目</option>
                  </select>
                </div>
              </div>

              {/* Y Axis Config Card */}
              <div style={{
                padding: '16px',
                borderRadius: '12px',
                background: isDark ? 'rgba(168, 85, 247, 0.05)' : 'rgba(168, 85, 247, 0.03)',
                border: `1px solid ${isDark ? 'rgba(168, 85, 247, 0.3)' : 'rgba(168, 85, 247, 0.2)'}`
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Layers size={16} color={isDark ? '#c084fc' : '#9333ea'} />
                    <span style={{ fontSize: '0.92rem', fontWeight: 700, color: isDark ? '#d8b4fe' : '#9333ea' }}>
                      Y 軸維度與數量設定
                    </span>
                  </div>

                  {/* Level Toggle (4b) */}
                  <div style={{ display: 'flex', background: isDark ? 'rgba(0,0,0,0.3)' : 'rgba(0,0,0,0.06)', borderRadius: '6px', padding: '2px' }}>
                    <button
                      type="button"
                      onClick={() => setYAxisLevels(1)}
                      style={{
                        padding: '2px 8px',
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        borderRadius: '4px',
                        border: 'none',
                        background: yAxisLevels === 1 ? '#a855f7' : 'transparent',
                        color: yAxisLevels === 1 ? '#fff' : (isDark ? '#94a3b8' : '#64748b'),
                        cursor: 'pointer'
                      }}
                    >
                      1階
                    </button>
                    <button
                      type="button"
                      onClick={() => setYAxisLevels(2)}
                      style={{
                        padding: '2px 8px',
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        borderRadius: '4px',
                        border: 'none',
                        background: yAxisLevels === 2 ? '#a855f7' : 'transparent',
                        color: yAxisLevels === 2 ? '#fff' : (isDark ? '#94a3b8' : '#64748b'),
                        cursor: 'pointer'
                      }}
                    >
                      2階
                    </button>
                  </div>
                </div>

                {/* Y Field 1 (4c) */}
                <div style={{ marginBottom: '10px' }}>
                  <label style={{ display: 'block', fontSize: '0.76rem', color: isDark ? '#94a3b8' : '#64748b', marginBottom: '3px' }}>
                    Y 軸第 1 階項目：
                  </label>
                  <select
                    value={yAxisField1}
                    onChange={e => setYAxisField1(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      backgroundColor: isDark ? '#0f172a' : '#ffffff',
                      color: isDark ? '#f8fafc' : '#0f172a',
                      border: `1px solid ${isDark ? 'rgba(168, 85, 247, 0.4)' : 'rgba(168, 85, 247, 0.3)'}`,
                      fontSize: '0.85rem'
                    }}
                  >
                    {sanitizedAvailableFields.map(f => {
                      const disabledInX = isSelectedInX(f.id);
                      return (
                        <option key={f.id} value={f.id} disabled={disabledInX}>
                          {f.emoji} {f.label} {disabledInX ? '(X軸已選)' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {/* Y Field 2 (4c) */}
                {yAxisLevels === 2 && (
                  <div style={{ marginBottom: '10px' }}>
                    <label style={{ display: 'block', fontSize: '0.76rem', color: isDark ? '#94a3b8' : '#64748b', marginBottom: '3px' }}>
                      Y 軸第 2 階項目：
                    </label>
                    <select
                      value={yAxisField2}
                      onChange={e => setYAxisField2(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '8px 10px',
                        borderRadius: '8px',
                        backgroundColor: isDark ? '#0f172a' : '#ffffff',
                        color: isDark ? '#f8fafc' : '#0f172a',
                        border: `1px solid ${isDark ? 'rgba(168, 85, 247, 0.4)' : 'rgba(168, 85, 247, 0.3)'}`,
                        fontSize: '0.85rem'
                      }}
                    >
                      <option value="">(請選擇第二階欄位)</option>
                      {sanitizedAvailableFields.map(f => {
                        const disabledInX = isSelectedInX(f.id);
                        const isSameAsY1 = f.id === yAxisField1;
                        return (
                          <option key={f.id} value={f.id} disabled={disabledInX || isSameAsY1}>
                            {f.emoji} {f.label} {isSameAsY1 ? '(Y軸1階已選)' : disabledInX ? '(X軸已選)' : ''}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                )}

                {/* Y Top-N Count (4d) */}
                <div>
                  <label style={{ display: 'block', fontSize: '0.76rem', color: isDark ? '#94a3b8' : '#64748b', marginBottom: '3px' }}>
                    Y 軸呈現數量排序 (Top-N)：
                  </label>
                  <select
                    value={yAxisTopN}
                    onChange={e => {
                      const val = e.target.value;
                      setYAxisTopN(val === 'all' ? 'all' : Number(val));
                    }}
                    style={{
                      width: '100%',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      backgroundColor: isDark ? '#0f172a' : '#ffffff',
                      color: isDark ? '#f8fafc' : '#0f172a',
                      border: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.15)'}`,
                      fontSize: '0.85rem'
                    }}
                  >
                    <option value={5}>i. 前 5 大專利件數項目</option>
                    <option value={10}>ii. 前 10 大專利件數項目</option>
                    <option value={20}>iii. 前 20 大專利件數項目</option>
                    <option value="all">iv. 全部數目</option>
                  </select>
                </div>
              </div>

            </div>

          </div>

          {/* Modal Footer (4f) */}
          <div style={{
            padding: '16px 24px',
            borderTop: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.08)'}`,
            background: isDark
              ? 'linear-gradient(135deg, rgba(15, 23, 42, 1) 0%, #0d69c4ff 100%)'
              : 'linear-gradient(135deg, #f1f5f9 0%, #c1defbff 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: '12px'
          }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: '8px 18px',
                borderRadius: '8px',
                backgroundColor: 'transparent',
                color: isDark ? '#94a3b8' : '#64748b',
                border: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.15)'}`,
                fontSize: '0.85rem',
                fontWeight: 500,
                cursor: 'pointer'
              }}
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleApply}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 20px',
                borderRadius: '8px',
                background: 'linear-gradient(135deg, #0ea5e9 0%, #0284c7 100%)',
                color: '#ffffff',
                border: 'none',
                fontSize: '0.85rem',
                fontWeight: 600,
                cursor: 'pointer',
                boxShadow: '0 4px 12px rgba(14, 165, 233, 0.3)'
              }}
            >
              <Check size={16} />
              <span>確定並套用繪圖</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default HeatmapSettingsModal;
