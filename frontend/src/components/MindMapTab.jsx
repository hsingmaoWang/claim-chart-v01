import React, { useState, useRef, useCallback, useEffect, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import Loader from './Loader';
import MindMapTree from './MindMapTree';
import ColumnSelectionModal from './ColumnSelectionModal';
import ClassificationSettingsModal from './ClassificationSettingsModal';
import PublicationConflictModal from './PublicationConflictModal';
import { Upload, Download, Plus, Trash2, RotateCcw, ArrowLeft, Check, Sparkles, Search, Layers, HelpCircle, Edit2, X, Settings, TrendingUp, BarChart2, Sun, Moon, Globe } from 'lucide-react';

const HeatmapView = lazy(() => import('./HeatmapView'));
const SunburstView = lazy(() => import('./SunburstView'));
const preloadForceGraph3D = () => import('./ForceGraph3DView');
const ForceGraph3DView = lazy(preloadForceGraph3D);
const LifeCycleChart = lazy(() => import('./LifeCycleChart'));
const PatentTrendChart = lazy(() => import('./PatentTrendChart'));
const IpcCirclePackingChart = lazy(() => import('./IpcCirclePackingChart'));
const CountryAnalysisChart = lazy(() => import('./CountryAnalysisChart'));

const MindMapTab = ({ authState, getAuthHeaders }) => {
  const [appState, setAppState] = useState('idle'); // idle, processing, review_stage1, processing_stage2, tree
  const chartContainerRef = useRef(null);
  const prevAppStateRef = useRef('idle');
  const [viewMode, setViewMode] = useState('tree'); // 'tree', 'heatmap', 'lifecycle', 'country', 'trend', or 'ipc'
  const [hierarchyType, setHierarchyType] = useState('mindmap'); // 'mindmap' or 'sunburst'
  const [hasOpened3DGraph, setHasOpened3DGraph] = useState(false);
  const [treeTheme, setTreeTheme] = useState('light'); // default: light (day) mode for tree & sunburst
  const [showOtherCategories, setShowOtherCategories] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [fileInfo, setFileInfo] = useState(null);
  const [treeData, setTreeData] = useState(null);
  const [loaderMessage, setLoaderMessage] = useState('AI is analyzing and modeling patent taxonomy tree (Stage 1)...');
  const [loaderProgress, setLoaderProgress] = useState(null);

  useEffect(() => {
    if (viewMode === 'tree' && hierarchyType === '3d-graph') {
      setHasOpened3DGraph(true);
    }
  }, [viewMode, hierarchyType]);

  // 最先進入繪圖頁面時，自動將繪圖容器捲動至視窗上下置中位置，並於瀏覽器閒置時預載 3D 圖譜模組
  useEffect(() => {
    if (prevAppStateRef.current !== 'tree' && appState === 'tree' && treeData) {
      const timer = setTimeout(() => {
        if (chartContainerRef.current) {
          chartContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 100);

      let idleId = null;
      let fallbackTimer = null;
      if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(() => preloadForceGraph3D(), { timeout: 2500 });
      } else {
        fallbackTimer = setTimeout(() => preloadForceGraph3D(), 800);
      }

      prevAppStateRef.current = appState;
      return () => {
        clearTimeout(timer);
        if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(idleId);
        }
        if (fallbackTimer !== null) {
          clearTimeout(fallbackTimer);
        }
      };
    }
    prevAppStateRef.current = appState;
  }, [appState, treeData]);

  // Classification Settings Modal State
  const [isClassificationModalOpen, setIsClassificationModalOpen] = useState(false);

  // Column Selection Modal States
  const [columnModalData, setColumnModalData] = useState(null);
  const [isColumnModalOpen, setIsColumnModalOpen] = useState(false);
  const [pendingFile, setPendingFile] = useState(null);
  const [selectedColumnsState, setSelectedColumnsState] = useState([]);

  // Publication Conflict Modal States (專利公開公告號 vs Publication Number 比對與校正)
  const [publicationConflictData, setPublicationConflictData] = useState(null);
  const [isConflictModalOpen, setIsConflictModalOpen] = useState(false);

  const [config, setConfig] = useState({
    app_area_count: '3~7',
    tech1_count: '3~5',
    tech2_count: '3~7',
    tech3_count: '3~5',
    efficacy_count: '3~5'
  });

  // order of levels for the tree. user can drag and drop these to reorder in MindMapTree
  const [levelHierarchy, setLevelHierarchy] = useState([
    { id: '1', name: '應用領域', key: '應用領域' },
    { id: '2', name: '技術1階', key: '技術1階' },
    { id: '3', name: '技術2階', key: '技術2階' },
    { id: '4', name: '技術3階', key: '技術3階' },
    { id: '5', name: '功效節點', key: '功效節點' }
  ]);

  const [isDragging, setIsDragging] = useState(false);
  const [captureImage, setCaptureImage] = useState(null);
  // IPC 分類統計：用 useRef 兒存，不觸發 re-render（僅於匯出時讀取）
  const ipcStatsRef = useRef(null);
  const handleIpcStatsReady = useCallback((stats) => {
    ipcStatsRef.current = stats;
  }, []);

  // 國別手動標註修改記錄 (useRef 不觸發 re-render，僅匯出時讀取)
  // 格式: [{ pub_num, field_name, old_value, new_value, mode }]
  const countryEditsRef = useRef([]);

  const handleUpdatePatents = useCallback((updatedPatents, countryEditRecords) => {
    setTreeData(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        patents: updatedPatents
      };
    });
    // 若有傳入國別標註修改記錄，累積儲存（用於匯出時標記藍色字體）
    if (countryEditRecords && countryEditRecords.length > 0) {
      countryEditsRef.current = [
        ...countryEditsRef.current,
        ...countryEditRecords
      ];
    }
  }, []); // 穩定引用，不造成子元件 re-render

  // Stage 1 Taxonomy States
  const [stage1Taxonomy, setStage1Taxonomy] = useState(null);
  const [stage1Patents, setStage1Patents] = useState([]);
  const [stage1Backup, setStage1Backup] = useState(null); // to allow resets

  const [warningMessage, setWarningMessage] = useState('');

  // Definition Modal States
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState('view'); // 'view', 'edit', 'add'
  const [modalData, setModalData] = useState({
    type: '', // '應用領域', '功效節點', '技術1階', '技術2階'
    index: -1,
    parentIndex: -1,
    name: '',
    definition: ''
  });
  const [tempName, setTempName] = useState('');
  const [tempDef, setTempDef] = useState('');

  // Resume / Restart dialog state
  const [resumeDialog, setResumeDialog] = useState(null); // null = 尚未顯示; { s1Count, s2Count } = 顯示中
  const [bypassDialog, setBypassDialog] = useState(null); // null = 尚未顯示; { tree_data } = 顯示中

  // Preprocessing States
  const [enableScreening, setEnableScreening] = useState(false);
  const [screeningCriteria, setScreeningCriteria] = useState('');
  const [selectedTemplate, setSelectedTemplate] = useState('');
  const [preprocessResult, setPreprocessResult] = useState(null);
  const [proceedToClassification, setProceedToClassification] = useState(true);

  const templates = [
    {
      id: 'fishbone',
      name: '技術魚骨1-2階節點'
    },
    {
      id: 'di_query',
      name: 'DI檢索式 (Derwent Innovation)'
    },
    {
      id: 'keywords',
      name: '技術Keywords'
    }
  ];

  const [isGeneratingCriteria, setIsGeneratingCriteria] = useState(false);

  const handleTemplateChange = (e) => {
    setSelectedTemplate(e.target.value);
  };

  const handleAIAssist = async () => {
    if (!selectedTemplate) {
      alert('請先選擇準則類型！');
      return;
    }
    if (!screeningCriteria.trim()) return;
    setIsGeneratingCriteria(true);
    try {
      const response = await fetch('/api/mindmap/ai_assist_criteria', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(getAuthHeaders ? getAuthHeaders() : {})
        },
        body: JSON.stringify({
          criteria_type: selectedTemplate,
          user_input: screeningCriteria
        })
      });
      if (!response.ok) {
        throw new Error('AI 輔助生成描述失敗');
      }
      const data = await response.json();
      if (data.generated_text) {
        setScreeningCriteria(data.generated_text);
      }
    } catch (err) {
      console.error(err);
      alert(err.message || 'AI 輔助生成描述失敗，請稍後再試。');
    } finally {
      setIsGeneratingCriteria(false);
    }
  };

  const processFile = async (file) => {
    if (!file) return;

    setAppState('preprocessing');
    setLoaderProgress(null);
    setLoaderMessage('正在讀取專利 Excel 欄位資訊...');
    setErrorMessage('');

    const formData = new FormData();
    formData.append('file', file);

    try {
      const response = await fetch('/api/mindmap/preview_columns', {
        method: 'POST',
        body: formData
      });

      if (!response.ok) {
        let errMessage = `Server error: ${response.status}`;
        try {
          const errData = await response.json();
          if (errData && errData.detail) errMessage = errData.detail;
        } catch (e) { }
        throw new Error(errMessage);
      }

      const columnData = await response.json();

      // 最優先檢查：是否同時包含「專利公開公告號」與「Publication Number」兩欄位且有衝突
      if (columnData && columnData.has_publication_conflicts) {
        setPublicationConflictData(columnData);
        setPendingFile(file);
        setIsConflictModalOpen(true);
        setAppState('idle');
        return;
      }

      setColumnModalData(columnData);
      setPendingFile(file);
      setIsColumnModalOpen(true);
      setAppState('idle');

    } catch (err) {
      console.error(err);
      if (err.message && err.message.includes("上傳檔案無相關資料")) {
        setWarningMessage(err.message);
      } else {
        setErrorMessage(err.message || '無法解析 Excel 欄位資訊。');
      }
      setAppState('idle');
    }
  };

  const handleConfirmPublicationConflicts = async (resolutions) => {
    if (!publicationConflictData) return;
    setAppState('preprocessing');
    setLoaderProgress(null);
    setLoaderMessage('正在校正專利公開公告號並標記藍色字體...');
    setIsConflictModalOpen(false);

    try {
      const response = await fetch('/api/mindmap/resolve_publication_conflicts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(getAuthHeaders ? getAuthHeaders() : {})
        },
        body: JSON.stringify({
          file_id: publicationConflictData.file_id,
          resolutions: resolutions
        })
      });

      if (!response.ok) {
        let errMessage = `Server error: ${response.status}`;
        try {
          const errData = await response.json();
          if (errData && errData.detail) errMessage = errData.detail;
        } catch (e) { }
        throw new Error(errMessage);
      }

      const columnData = await response.json();
      setPublicationConflictData(null);
      setColumnModalData(columnData);
      setIsColumnModalOpen(true);
      setAppState('idle');
    } catch (err) {
      console.error(err);
      setErrorMessage(err.message || '校正公開公告號失敗，請重新嘗試。');
      setAppState('idle');
    }
  };

  const handleCancelPublicationConflicts = () => {
    setIsConflictModalOpen(false);
    setPublicationConflictData(null);
    setPendingFile(null);
    setAppState('idle');
  };

  const executePreprocess = async (selectedCols, isScreeningEnabled, criteriaText) => {
    setAppState('preprocessing');
    setLoaderProgress(0);
    setLoaderMessage('AI 正在啟動專利讀取與預處理任務...');
    setErrorMessage('');

    const formData = new FormData();
    formData.append('file_id_form', columnModalData?.file_id || '');
    if (pendingFile) {
      formData.append('file', pendingFile);
    }
    formData.append('selected_columns', JSON.stringify(selectedCols || []));
    formData.append('enable_screening', isScreeningEnabled);
    formData.append('screening_criteria', criteriaText || '');
    if (authState?.session_id) {
      formData.append('x_session_id', authState.session_id);
    }

    try {
      const response = await fetch('/api/mindmap/preprocess', {
        method: 'POST',
        body: formData
      });

      if (!response.ok) {
        let errMessage = `Server error: ${response.status}`;
        try {
          const errData = await response.json();
          if (errData && errData.detail) errMessage = errData.detail;
        } catch (e) { }
        throw new Error(errMessage);
      }

      const data = await response.json();
      const taskId = data.task_id;
      const fileId = data.file_id;
      setFileInfo({ file_id: fileId, filename: columnModalData?.filename || pendingFile?.name });

      const pollInterval = setInterval(async () => {
        try {
          const statusResp = await fetch(`/api/mindmap/preprocess_status?task_id=${taskId}`);
          if (!statusResp.ok) return;
          const statusData = await statusResp.json();

          if (statusData.status === 'processing') {
            const pct = statusData.total_count > 0
              ? Math.min(100, Math.round((statusData.completed_count / statusData.total_count) * 100))
              : 0;
            setLoaderProgress(pct);
            setLoaderMessage('AI 正在進行專利資料讀取與 AI 預處理...');
          } else if (statusData.status === 'completed') {
            clearInterval(pollInterval);
            setLoaderProgress(100);
            if (statusData.result && statusData.result.is_bypass) {
              setBypassDialog({ tree_data: statusData.result.tree_data });
            } else {
              setPreprocessResult(statusData.result);
              setAppState('review_preprocess');
            }
          } else if (statusData.status === 'failed') {
            clearInterval(pollInterval);
            setErrorMessage(`預處理失敗: ${statusData.error}`);
            setAppState('idle');
          }
        } catch (pollErr) {
          console.error("Preprocessing polling error:", pollErr);
        }
      }, 2000);

    } catch (err) {
      console.error(err);
      if (err.message && err.message.includes("上傳檔案無相關資料")) {
        setWarningMessage(err.message);
      } else {
        setErrorMessage(err.message || 'Error occurred during preprocessing.');
      }
      setAppState('idle');
    }
  };

  const handleConfirmColumnSelection = async (selectedColumns, enableScreeningChoice) => {
    setIsColumnModalOpen(false);
    if (!columnModalData) return;

    setSelectedColumnsState(selectedColumns);
    setEnableScreening(enableScreeningChoice);

    if (enableScreeningChoice) {
      // Step 2: Show Scope Screening Settings setup page
      setAppState('screening_setup');
    } else {
      // Skip screening setup page and launch preprocess immediately
      await executePreprocess(selectedColumns, false, '');
    }
  };

  const handleUpload = async (e) => {
    const file = e.target.files?.[0];
    if (file) {
      await processFile(file);
    }
    if (e.target) {
      e.target.value = '';
    }
  };

  const handleExportPreprocessExcel = async () => {
    if (!fileInfo) return;
    // Set wait cursor class and allow the browser to repaint before the fetch starts
    document.body.classList.add('downloading-excel');
    document.body.style.cursor = 'wait';
    await new Promise(r => setTimeout(r, 50));
    try {
      const response = await fetch(`/api/mindmap/export_preprocessed?file_id=${fileInfo.file_id}`, {
        headers: getAuthHeaders ? getAuthHeaders() : {}
      });
      if (!response.ok) throw new Error('Failed to export preprocessed Excel');

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `preprocessed_${fileInfo.filename}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);

      // Log Excel download usage event (including actual file size)
      if (authState?.session_id) {
        fetch('/api/usage/log-excel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session_id: authState.session_id, file_size_bytes: blob.size })
        }).catch(err => console.error('Failed to log Excel download', err));
      }
    } catch (err) {
      console.error(err);
      alert('匯出預處理 Excel 失敗。');
    } finally {
      document.body.classList.remove('downloading-excel');
      document.body.style.cursor = 'default';
    }
  };

  const handleProceedNext = async () => {
    if (!proceedToClassification) {
      handleStartNew();
      return;
    }

    setAppState('processing');
    setLoaderProgress(null);
    setLoaderMessage('AI 正在依據初篩落入專利分析並建模全域分類樹 (Stage 1)...');
    setErrorMessage('');

    try {
      const response = await fetch('/api/mindmap/start_from_preprocess', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(getAuthHeaders ? getAuthHeaders() : {}) },
        body: JSON.stringify({
          file_id: fileInfo.file_id,
          config: config
        })
      });

      if (!response.ok) {
        let errMessage = `Server error: ${response.status}`;
        try {
          const errData = await response.json();
          if (errData && errData.detail) errMessage = errData.detail;
        } catch (e) { }
        throw new Error(errMessage);
      }

      const data = await response.json();
      setTreeData(data);

      if (data.is_stage1) {
        const taxonomy = {
          summary_title: data.summary_title || '專利分類心智圖',
          應用領域: data.應用領域 || [],
          功效節點: data.功效節點 || [],
          技術樹: data.技術樹 || [],
          定義說明: data.定義說明 || {}
        };
        setStage1Taxonomy(taxonomy);
        setStage1Patents([]);
        setStage1Backup(JSON.parse(JSON.stringify({ taxonomy, patents: [] })));
        setAppState('review_stage1');
      } else {
        setAppState('tree');
      }
    } catch (err) {
      console.error(err);
      setErrorMessage(err.message || '無法接續生成專利分類心智圖。');
      setAppState('review_preprocess');
    }
  };

  const handleDrag = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setIsDragging(true);
    } else if (e.type === 'dragleave') {
      setIsDragging(false);
    }
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await processFile(e.dataTransfer.files[0]);
    }
  };

  const handleReprocess = async (overrideConfig = null) => {
    if (!fileInfo) return;
    const activeConfig = overrideConfig || config;
    setAppState('processing');
    setLoaderMessage('AI is analyzing and modeling patent taxonomy tree (Stage 1)...');
    setErrorMessage('');

    try {
      const response = await fetch('/api/mindmap/reprocess', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(getAuthHeaders ? getAuthHeaders() : {}) },
        body: JSON.stringify({ ...activeConfig, file_id: fileInfo.file_id })
      });

      if (!response.ok) {
        let errMessage = `Server error: ${response.status}`;
        try {
          const errData = await response.json();
          if (errData && errData.detail) errMessage = errData.detail;
        } catch (e) { }
        throw new Error(errMessage);
      }
      const data = await response.json();
      setTreeData(data);

      if (data.is_stage1) {
        const taxonomy = {
          summary_title: data.summary_title || '專利分類心智圖',
          應用領域: data.應用領域 || [],
          功效節點: data.功效節點 || [],
          技術樹: data.技術樹 || [],
          定義說明: data.定義說明 || {}
        };
        setStage1Taxonomy(taxonomy);
        setStage1Patents([]);
        setStage1Backup(JSON.parse(JSON.stringify({ taxonomy, patents: [] })));
        setAppState('review_stage1');
      } else {
        setAppState('tree');
      }
    } catch (err) {
      console.error(err);
      setErrorMessage(err.message || 'Error occurred during reprocessing.');
      setAppState('tree');
    }
  };

  const handleConfirmClassificationSettings = (newConfig) => {
    setConfig(newConfig);
    setIsClassificationModalOpen(false);
    handleReprocess(newConfig);
  };

  const handleGenerateStage2 = async () => {
    if (!fileInfo) return;
    setErrorMessage('');

    // Step 0: 先查詢是否有未完成的 checkpoint
    try {
      const cpResp = await fetch(`/api/mindmap/check_checkpoint?file_id=${fileInfo.file_id}`);
      if (cpResp.ok) {
        const cpData = await cpResp.json();
        if (cpData.has_checkpoint && (cpData.stage1_completed_count > 0 || cpData.stage2_completed_count > 0)) {
          // 顯示接續/重新執行對話框
          setResumeDialog({
            s1Count: cpData.stage1_completed_count,
            s2Count: cpData.stage2_completed_count,
          });
          return;
        }
      }
    } catch (e) {
      // check_checkpoint 失敗就跟沒有 checkpoint 一樣，直接開始
    }

    await doLaunchStage2(true);
  };

  const doLaunchStage2 = async (resume) => {
    if (!fileInfo) return;
    setResumeDialog(null);
    setAppState('processing_stage2');
    setLoaderProgress(0);
    setLoaderMessage('AI 正在啟動專利分類與映射任務...');
    setErrorMessage('');

    try {
      // Step 1: 呼叫 map_stage1 啟動背景任務
      const mapResponse = await fetch('/api/mindmap/map_stage1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(getAuthHeaders ? getAuthHeaders() : {}) },
        body: JSON.stringify({
          file_id: fileInfo.file_id,
          taxonomy: stage1Taxonomy,
          resume: resume
        })
      });

      if (!mapResponse.ok) {
        throw new Error('無法啟動專利分類背景任務。');
      }

      const initData = await mapResponse.json();
      const taskId = initData.task_id;

      // Step 2: 開始每 2 秒輪詢一次任務狀態
      const pollInterval = setInterval(async () => {
        try {
          const statusResp = await fetch(`/api/mindmap/task_status?task_id=${taskId}`);
          if (!statusResp.ok) return;
          const statusData = await statusResp.json();

          if (statusData.status === 'processing') {
            const pct = statusData.total_count > 0
              ? Math.min(100, Math.round((statusData.completed_count / statusData.total_count) * 100))
              : 0;
            const stageLabel = statusData.stage === 2
              ? `階段 2/2 技術3階細分映射`
              : `階段 1/2 全域分類標籤映射`;
            setLoaderProgress(pct);
            setLoaderMessage(`AI 正在進行${stageLabel}...`);
          } else if (statusData.status === 'completed') {
            clearInterval(pollInterval);

            // 任務完成！向後端拿取最終結果
            setLoaderProgress(100);
            setLoaderMessage('正在載入最終心智圖結構...');
            const finalResp = await fetch('/api/mindmap/generate_stage2', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...(getAuthHeaders ? getAuthHeaders() : {}) },
              body: JSON.stringify({ file_id: fileInfo.file_id })
            });

            if (!finalResp.ok) throw new Error('無法載入最終專利映射結果。');

            const finalData = await finalResp.json();
            setTreeData(finalData);
            setAppState('tree');
          } else if (statusData.status === 'failed') {
            clearInterval(pollInterval);
            setErrorMessage(`背景任務執行失敗: ${statusData.error}`);
            setAppState('review_stage1');
          }
        } catch (pollErr) {
          console.error("Polling error:", pollErr);
        }
      }, 2000);

    } catch (err) {
      console.error(err);
      setErrorMessage(err.message || '執行階段 2 時發生錯誤。');
      setAppState('review_stage1');
    }
  };

  const handleExportExcel = async () => {
    // Set wait cursor class and allow the browser to repaint before the fetch starts
    document.body.classList.add('downloading-excel');
    document.body.style.cursor = 'wait';
    await new Promise(r => setTimeout(r, 50));
    try {
      // Merge stage1Taxonomy definitions or treeData for complete export
      // 若有 IPC 主目統計（由 IpcCirclePackingChart 回傳）則一併包含，後端將寫入「IPC分類」工作表
      const payload = {
        ...treeData,
        stage1_taxonomy: stage1Taxonomy,
        ...(ipcStatsRef.current ? { ipc_stats: ipcStatsRef.current } : {}),
        file_id: fileInfo?.file_id,
        modified_publication_numbers: columnModalData?.modified_publication_numbers || [],
        country_edit_records: countryEditsRef.current || []
      };

      const response = await fetch('/api/mindmap/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(getAuthHeaders ? getAuthHeaders() : {}) },
        body: JSON.stringify(payload)
      });

      if (!response.ok) throw new Error('Failed to export Excel');

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      let filename = 'mind_map_export.xlsx';
      const rawFilename = (fileInfo && fileInfo.filename) || (treeData && treeData.filename);
      if (rawFilename) {
        const lastDotIndex = rawFilename.lastIndexOf('.');
        const baseName = lastDotIndex !== -1 ? rawFilename.substring(0, lastDotIndex) : rawFilename;
        filename = `${baseName}_分類結果.xlsx`;
      }
      const disposition = response.headers.get('Content-Disposition');
      if (disposition && disposition.indexOf('filename=') !== -1) {
        const matches = disposition.match(/filename="?([^"]+)"?/);
        if (matches != null && matches[1]) {
          try {
            filename = decodeURIComponent(matches[1]);
          } catch (e) {
            filename = matches[1];
          }
        }
      }
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);

      // Log Excel download usage event (including actual file size)
      if (authState?.session_id) {
        fetch('/api/usage/log-excel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session_id: authState.session_id, file_size_bytes: blob.size })
        }).catch(err => console.error('Failed to log Excel download', err));
      }
    } catch (err) {
      console.error(err);
      alert('Failed to export.');
    } finally {
      // Restore cursor regardless of success or failure
      document.body.classList.remove('downloading-excel');
      document.body.style.cursor = 'default';
    }
  };

  const handleConfigChange = (e) => {
    setConfig({ ...config, [e.target.name]: e.target.value });
  };

  const handleStartNew = () => {
    setAppState('idle');
    setTreeData(null);
    setFileInfo(null);
    setErrorMessage('');
    setHasOpened3DGraph(false);
  };

  const handleResetStage1 = () => {
    if (!stage1Backup) return;
    setStage1Taxonomy(JSON.parse(JSON.stringify(stage1Backup.taxonomy)));
    setStage1Patents(JSON.parse(JSON.stringify(stage1Backup.patents)));
  };

  // --- Category Synchronization Helper Functions ---

  const addDomain = (name, def = '') => {
    if (stage1Taxonomy.應用領域.includes(name)) return;
    const updatedDefs = { ...stage1Taxonomy.定義說明, [name]: def };
    setStage1Taxonomy({
      ...stage1Taxonomy,
      應用領域: [...stage1Taxonomy.應用領域, name],
      定義說明: updatedDefs
    });
  };

  const deleteDomain = (index) => {
    const name = stage1Taxonomy.應用領域[index];
    const filtered = stage1Taxonomy.應用領域.filter((_, i) => i !== index);
    const updatedDefs = { ...stage1Taxonomy.定義說明 };
    delete updatedDefs[name];
    setStage1Taxonomy({ ...stage1Taxonomy, 應用領域: filtered, 定義說明: updatedDefs });
    setStage1Patents(stage1Patents.map(p => {
      const remaining = p.應用領域.filter(d => d !== name);
      return {
        ...p,
        應用領域: remaining.length > 0 ? remaining : ['其他']
      };
    }));
  };

  const renameDomain = (index, newName) => {
    const oldName = stage1Taxonomy.應用領域[index];
    if (oldName === newName) return;
    const updated = [...stage1Taxonomy.應用領域];
    updated[index] = newName;

    const updatedDefs = { ...stage1Taxonomy.定義說明 };
    if (updatedDefs[oldName] !== undefined) {
      updatedDefs[newName] = updatedDefs[oldName];
      delete updatedDefs[oldName];
    }

    setStage1Taxonomy({ ...stage1Taxonomy, 應用領域: updated, 定義說明: updatedDefs });
    setStage1Patents(stage1Patents.map(p => ({
      ...p,
      應用領域: p.應用領域.map(d => d === oldName ? newName : d)
    })));
  };

  const addEfficacy = (name, def = '') => {
    if (stage1Taxonomy.功效節點.includes(name)) return;
    const updatedDefs = { ...stage1Taxonomy.定義說明, [name]: def };
    setStage1Taxonomy({
      ...stage1Taxonomy,
      功效節點: [...stage1Taxonomy.功效節點, name],
      定義說明: updatedDefs
    });
  };

  const deleteEfficacy = (index) => {
    const name = stage1Taxonomy.功效節點[index];
    const filtered = stage1Taxonomy.功效節點.filter((_, i) => i !== index);
    const updatedDefs = { ...stage1Taxonomy.定義說明 };
    delete updatedDefs[name];
    setStage1Taxonomy({ ...stage1Taxonomy, 功效節點: filtered, 定義說明: updatedDefs });
    setStage1Patents(stage1Patents.map(p => {
      const remaining = p.功效節點.filter(e => e !== name);
      return {
        ...p,
        功效節點: remaining.length > 0 ? remaining : ['其他']
      };
    }));
  };

  const renameEfficacy = (index, newName) => {
    const oldName = stage1Taxonomy.功效節點[index];
    if (oldName === newName) return;
    const updated = [...stage1Taxonomy.功效節點];
    updated[index] = newName;

    const updatedDefs = { ...stage1Taxonomy.定義說明 };
    if (updatedDefs[oldName] !== undefined) {
      updatedDefs[newName] = updatedDefs[oldName];
      delete updatedDefs[oldName];
    }

    setStage1Taxonomy({ ...stage1Taxonomy, 功效節點: updated, 定義說明: updatedDefs });
    setStage1Patents(stage1Patents.map(p => ({
      ...p,
      功效節點: p.功效節點.map(e => e === oldName ? newName : e)
    })));
  };

  const addT1 = (name, def = '') => {
    if (stage1Taxonomy.技術樹.some(item => item.技術1階 === name)) return;
    const updatedDefs = { ...stage1Taxonomy.定義說明, [name]: def };
    setStage1Taxonomy({
      ...stage1Taxonomy,
      技術樹: [...stage1Taxonomy.技術樹, { 技術1階: name, 技術2階: [] }],
      定義說明: updatedDefs
    });
  };

  const deleteT1 = (t1Index) => {
    const oldName = stage1Taxonomy.技術樹[t1Index].技術1階;
    const updated = stage1Taxonomy.技術樹.filter((_, i) => i !== t1Index);
    const updatedDefs = { ...stage1Taxonomy.定義說明 };
    delete updatedDefs[oldName];
    // Also clean up nested T2 definitions
    stage1Taxonomy.技術樹[t1Index].技術2階.forEach(t2Name => {
      delete updatedDefs[t2Name];
    });

    setStage1Taxonomy({ ...stage1Taxonomy, 技術樹: updated, 定義說明: updatedDefs });
    setStage1Patents(stage1Patents.map(p => {
      const remainingPaths = p.技術路徑.filter(path => path[0] !== oldName);
      return {
        ...p,
        技術路徑: remainingPaths.length > 0 ? remainingPaths : [['其他', '其他']]
      };
    }));
  };

  const renameT1 = (t1Index, newName) => {
    const oldName = stage1Taxonomy.技術樹[t1Index].技術1階;
    if (oldName === newName) return;
    const updated = [...stage1Taxonomy.技術樹];
    updated[t1Index].技術1階 = newName;

    const updatedDefs = { ...stage1Taxonomy.定義說明 };
    if (updatedDefs[oldName] !== undefined) {
      updatedDefs[newName] = updatedDefs[oldName];
      delete updatedDefs[oldName];
    }

    setStage1Taxonomy({ ...stage1Taxonomy, 技術樹: updated, 定義說明: updatedDefs });
    setStage1Patents(stage1Patents.map(p => ({
      ...p,
      技術路徑: p.技術路徑.map(path => path[0] === oldName ? [newName, path[1]] : path)
    })));
  };

  const addT2 = (t1Index, name, def = '') => {
    if (stage1Taxonomy.技術樹[t1Index].技術2階.includes(name)) return;
    const updated = [...stage1Taxonomy.技術樹];
    updated[t1Index].技術2階 = [...updated[t1Index].技術2階, name];
    const updatedDefs = { ...stage1Taxonomy.定義說明, [name]: def };
    setStage1Taxonomy({ ...stage1Taxonomy, 技術樹: updated, 定義說明: updatedDefs });
  };

  const deleteT2 = (t1Index, t2Index) => {
    const t1Name = stage1Taxonomy.技術樹[t1Index].技術1階;
    const oldT2Name = stage1Taxonomy.技術樹[t1Index].技術2階[t2Index];
    const updated = [...stage1Taxonomy.技術樹];
    updated[t1Index].技術2階 = updated[t1Index].技術2階.filter((_, i) => i !== t2Index);
    const updatedDefs = { ...stage1Taxonomy.定義說明 };
    delete updatedDefs[oldT2Name];

    setStage1Taxonomy({ ...stage1Taxonomy, 技術樹: updated, 定義說明: updatedDefs });
    setStage1Patents(stage1Patents.map(p => {
      const remainingPaths = p.技術路徑.filter(path => !(path[0] === t1Name && path[1] === oldT2Name));
      return {
        ...p,
        技術路徑: remainingPaths.length > 0 ? remainingPaths : [[t1Name, '其他']]
      };
    }));
  };

  const renameT2 = (t1Index, t2Index, newName) => {
    const t1Name = stage1Taxonomy.技術樹[t1Index].技術1階;
    const oldT2Name = stage1Taxonomy.技術樹[t1Index].技術2階[t2Index];
    if (oldT2Name === newName) return;
    const updated = [...stage1Taxonomy.技術樹];
    updated[t1Index].技術2階[t2Index] = newName;

    const updatedDefs = { ...stage1Taxonomy.定義說明 };
    if (updatedDefs[oldT2Name] !== undefined) {
      updatedDefs[newName] = updatedDefs[oldT2Name];
      delete updatedDefs[oldT2Name];
    }

    setStage1Taxonomy({ ...stage1Taxonomy, 技術樹: updated, 定義說明: updatedDefs });
    setStage1Patents(stage1Patents.map(p => ({
      ...p,
      技術路徑: p.技術路徑.map(path => (path[0] === t1Name && path[1] === oldT2Name) ? [t1Name, newName] : path)
    })));
  };

  // --- Modal Open Helper Functions ---
  const openViewModal = (type, name) => {
    const def = stage1Taxonomy.定義說明[name] || '';
    setModalData({ type, index: -1, parentIndex: -1, name, definition: def });
    setTempName(name);
    setTempDef(def);
    setModalMode('view');
    setIsModalOpen(true);
  };

  const openEditModal = (type, name, index, parentIndex = -1) => {
    const def = stage1Taxonomy.定義說明[name] || '';
    setModalData({ type, index, parentIndex, name, definition: def });
    setTempName(name);
    setTempDef(def);
    setModalMode('edit');
    setIsModalOpen(true);
  };

  const openAddModal = (type, parentIndex = -1) => {
    setModalData({ type, index: -1, parentIndex, name: '', definition: '' });
    setTempName('');
    setTempDef('');
    setModalMode('add');
    setIsModalOpen(true);
  };

  const handleSaveModal = () => {
    const cleanName = tempName.trim();
    const cleanDef = tempDef.trim();
    if (!cleanName) return;

    if (modalMode === 'add') {
      if (modalData.type === '應用領域') {
        addDomain(cleanName, cleanDef);
      } else if (modalData.type === '功效節點') {
        addEfficacy(cleanName, cleanDef);
      } else if (modalData.type === '技術1階') {
        addT1(cleanName, cleanDef);
      } else if (modalData.type === '技術2階') {
        addT2(modalData.parentIndex, cleanName, cleanDef);
      }
    } else if (modalMode === 'edit') {
      if (modalData.type === '應用領域') {
        renameDomain(modalData.index, cleanName);
        // update definition
        setStage1Taxonomy(prev => ({
          ...prev,
          定義說明: { ...prev.定義說明, [cleanName]: cleanDef }
        }));
      } else if (modalData.type === '功效節點') {
        renameEfficacy(modalData.index, cleanName);
        setStage1Taxonomy(prev => ({
          ...prev,
          定義說明: { ...prev.定義說明, [cleanName]: cleanDef }
        }));
      } else if (modalData.type === '技術1階') {
        renameT1(modalData.index, cleanName);
        setStage1Taxonomy(prev => ({
          ...prev,
          定義說明: { ...prev.定義說明, [cleanName]: cleanDef }
        }));
      } else if (modalData.type === '技術2階') {
        renameT2(modalData.parentIndex, modalData.index, cleanName);
        setStage1Taxonomy(prev => ({
          ...prev,
          定義說明: { ...prev.定義說明, [cleanName]: cleanDef }
        }));
      }
    }
    setIsModalOpen(false);
  };

  return (
    <div className="mindmap-container animate-fade-in" style={{ padding: '1.5rem', height: '100%', display: 'flex', flexDirection: 'column', gap: '1rem', width: '100%', alignItems: 'center' }}>

      {appState === 'idle' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', maxWidth: '800px', margin: '2rem auto', width: '100%' }}>
          <div
            className={`upload-container glass-panel ${isDragging ? 'dragging' : ''}`}
            style={{
              position: 'relative',
              textAlign: 'center',
              padding: '4rem 2rem',
              borderRadius: '1.5rem',
              border: isDragging ? '15px solid var(--color-primary)' : '15px solid rgba(142, 210, 227, 0.6)',
              background: isDragging ? 'rgb(172, 227, 229)' : 'rgba(228, 251, 250, 0.995)',
              transition: 'all 0.3s ease',
              cursor: 'pointer'
            }}
            onDragEnter={handleDrag}
            onDragLeave={handleDrag}
            onDragOver={handleDrag}
            onDrop={handleDrop}
          >
            <Upload size={52} color={'var(--color-primary)'} style={{ marginBottom: '1rem' }} />
            <h2 style={{ fontSize: '1.8rem', marginBottom: '0.8rem' }}>Upload Excel Data for Patent Map</h2>
            <p style={{ color: 'var(--color-text-muted)', marginBottom: '2rem' }}>Drag and drop your file here, or click to browse. Excel formats are supported.</p>
            <div>
              <label className="btn-primary" style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', padding: '0.75rem 2rem', borderRadius: '0.75rem', background: 'var(--color-primary)', color: 'white', fontWeight: 'bold' }}>
                Choose File
                <input type="file" accept=".xlsx, .xls, .pdf" style={{ display: 'none' }} onChange={handleUpload} />
              </label>
            </div>
            <a
              href="/templates/專利分析平台_初始上傳範本.xlsx"
              download="專利分析平台_初始上傳範本.xlsx"
              onClick={(e) => e.stopPropagation()}
              className="btn-secondary"
              title="下載 DI Template 初始上傳 Excel 範本"
              style={{
                position: 'absolute',
                right: '1.25rem',
                bottom: '1.25rem',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                padding: '0.5rem 1rem',
                borderRadius: '0.65rem',
                background: 'rgba(255, 255, 255, 0.92)',
                color: '#0369a1',
                border: '1.5px solid #38bdf8',
                fontSize: '0.85rem',
                fontWeight: 'bold',
                textDecoration: 'none',
                cursor: 'pointer',
                boxShadow: '0 2px 8px rgba(14, 165, 233, 0.15)'
              }}
            >
              <Download size={16} />
              <span>DI Template</span>
            </a>
            {errorMessage && <p style={{ color: 'var(--color-error)', marginTop: '1.5rem', fontWeight: '500' }}>{errorMessage}</p>}
          </div>
        </div>
      )}

      {appState === 'screening_setup' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', maxWidth: '800px', margin: '2rem auto', width: '100%' }}>
          <div className="glass-panel" style={{ padding: '2rem 2.5rem', borderRadius: '1.5rem', border: '1px solid #60a5fa', background: '#6ebfd3ff', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--color-border)', paddingBottom: '1rem' }}>
              <h3 style={{ fontSize: '1.3rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '0.5rem', margin: 0, color: '#0a6ce4ff' }}>
                🔍 落入範圍初篩設定 (Scope Screening Settings)
              </h3>
              <span style={{ fontSize: '0.8rem', color: '#2366b9ff', background: 'rgba(59, 130, 246, 0.15)', padding: '4px 10px', borderRadius: '12px', border: '1px solid rgba(59, 130, 246, 0.3)' }}>
                步驟 2 / 2
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.9rem', fontWeight: 'bold', color: 'var(--color-text-muted)', marginBottom: '0.5rem' }}>
                  選擇初篩準則類型 (Select Screening Criteria Type)
                </label>
                <select
                  value={selectedTemplate}
                  onChange={handleTemplateChange}
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.8rem',
                    borderRadius: '0.5rem',
                    border: '1px solid var(--color-border)',
                    background: 'rgba(153, 227, 245, 0.91)',
                    color: '#4b4a4aff',
                    outline: 'none',
                    fontSize: '0.95rem'
                  }}
                >
                  <option value="" style={{ background: '#085b82ff' }}>-- 請選擇準則類型或自行輸入 --</option>
                  {templates.map(t => (
                    <option key={t.id} value={t.id} style={{ background: '#085b82ff' }}>{t.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                  <label style={{ fontSize: '0.9rem', fontWeight: 'bold', color: 'var(--color-text-muted)', margin: 0 }}>
                    篩選準則內容 (Screening Criteria)
                  </label>
                  <button
                    onClick={handleAIAssist}
                    disabled={!screeningCriteria.trim() || isGeneratingCriteria}
                    style={{
                      padding: '0.4rem 1.2rem',
                      borderRadius: '0.5rem',
                      background: (!screeningCriteria.trim() || isGeneratingCriteria)
                        ? 'rgba(255,255,255,0.2)'
                        : 'linear-gradient(135deg, #0891b2, #1d4ed8)',
                      color: (!screeningCriteria.trim() || isGeneratingCriteria)
                        ? 'rgba(255,255,255,0.5)'
                        : 'white',
                      border: 'none',
                      cursor: (!screeningCriteria.trim() || isGeneratingCriteria)
                        ? 'not-allowed'
                        : 'pointer',
                      fontWeight: 'bold',
                      fontSize: '0.85rem',
                      whiteSpace: 'nowrap',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '0.4rem',
                      boxShadow: (!screeningCriteria.trim() || isGeneratingCriteria)
                        ? 'none'
                        : '0 4px 10px rgba(8,145,178,0.3)',
                      transition: 'all 200ms ease'
                    }}
                  >
                    {isGeneratingCriteria ? '生成中...' : '🪄 AI輔助'}
                  </button>
                </div>
                <textarea
                  rows={8}
                  value={screeningCriteria}
                  onChange={(e) => setScreeningCriteria(e.target.value)}
                  placeholder="請依據準則類型，輸入初篩判定準則；或可輸入技術Keywords後，點擊AI輔助按鈕生成技術描述內容..."
                  style={{
                    width: '100%',
                    padding: '0.75rem',
                    borderRadius: '0.5rem',
                    border: '1px solid var(--color-border)',
                    background: 'rgba(153, 227, 245, 0.91)',
                    color: '#4b4a4aff',
                    outline: 'none',
                    fontSize: '0.95rem',
                    resize: 'none',
                    lineHeight: 1.5
                  }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--color-border)' }}>
              <button
                onClick={() => {
                  setIsColumnModalOpen(true);
                  setAppState('idle');
                }}
                className="btn-secondary"
                style={{ padding: '0.6rem 1.4rem', borderRadius: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.9rem' }}
              >
                <ArrowLeft size={16} /> 上一步 (重新選取欄位)
              </button>

              <button
                onClick={() => executePreprocess(selectedColumnsState, true, screeningCriteria)}
                className="btn-primary"
                style={{ padding: '0.65rem 2rem', borderRadius: '0.5rem', fontSize: '0.95rem', background: 'var(--color-primary)', border: 'none', color: 'white', fontWeight: 'bold', boxShadow: '0 4px 10px var(--color-primary-glow)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem' }}
              >
                <Sparkles size={16} /> 🚀 開始預處理與初篩
              </button>
            </div>
          </div>
        </div>
      )}

      {appState === 'preprocessing' && (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div className="processing-section glass-panel" style={{ padding: '5rem 3rem', borderRadius: '1.5rem', border: '1px solid var(--color-border)', background: 'var(--color-surface)', textAlign: 'center', width: '100%', maxWidth: '600px' }}>
            <Loader statusMessage={loaderMessage} progress={loaderProgress} />
          </div>
        </div>
      )}

      {appState === 'review_preprocess' && preprocessResult && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', width: '115%', height: 'calc(100vh - 8rem)', overflow: 'hidden', transform: 'translateX(140px)' }}>
          <div className="glass-panel" style={{ padding: '1.5rem', borderRadius: '1rem', border: '1px solid var(--color-border)', background: 'rgba(132, 213, 242, 0.91)', display: 'flex', flexWrap: 'wrap', gap: '2rem', justifyItems: 'center', alignItems: 'center' }}>
            <div style={{ flex: 1, minWidth: '200px' }}>
              <h2 style={{ fontSize: '1.4rem', fontWeight: 'bold', margin: '0 0 0.5rem 0', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                📊 預處理與初篩結果統計
              </h2>
              <p style={{ color: 'var(--color-text-muted)', margin: 0, fontSize: '0.9rem' }}>
                檔案名稱: <strong style={{ color: 'var(--color-text)' }}>{preprocessResult.filename}</strong>
              </p>
            </div>

            <div style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap' }}>
              <div style={{ background: 'rgba(255, 255, 255, 0.19)', padding: '0.75rem 1.5rem', borderRadius: '0.75rem', textAlign: 'center', minWidth: '100px', border: '1px solid var(--color-border)' }}>
                <div style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>總專利件數</div>
                <div style={{ fontSize: '1.8rem', fontWeight: 'bold', color: 'var(--color-text)' }}>{preprocessResult.patents.length}</div>
              </div>
              <div style={{ background: 'rgba(255, 255, 255, 0.19)', padding: '0.75rem 1.5rem', borderRadius: '0.75rem', textAlign: 'center', minWidth: '100px', border: '1px solid rgba(27, 102, 181, 0.3)' }}>
                <div style={{ fontSize: '0.85rem', color: '#3f90faff' }}>落入專利件數 (Y)</div>
                <div style={{ fontSize: '1.8rem', fontWeight: 'bold', color: '#308ef9ff' }}>{preprocessResult.y_count}</div>
              </div>
              <div style={{ background: 'rgba(255, 255, 255, 0.19)', padding: '0.75rem 1.5rem', borderRadius: '0.75rem', textAlign: 'center', minWidth: '100px', border: '1px solid rgba(239, 68, 68, 0.3)' }}>
                <div style={{ fontSize: '0.85rem', color: '#f98080ff' }}>不落入專利件數 (N)</div>
                <div style={{ fontSize: '1.8rem', fontWeight: 'bold', color: '#ef4444' }}>{preprocessResult.n_count}</div>
              </div>
              <div style={{ background: 'rgba(255, 255, 255, 0.19)', padding: '0.75rem 1.5rem', borderRadius: '0.75rem', textAlign: 'center', minWidth: '100px', border: '1px solid rgba(168, 85, 247, 0.3)' }}>
                <div style={{ fontSize: '0.85rem', color: '#9f45d6ff' }}>篩選命中率</div>
                <div style={{ fontSize: '1.8rem', fontWeight: 'bold', color: '#bc55f7ff' }}>{preprocessResult.hit_rate}</div>
              </div>
            </div>
          </div>

          <div className="glass-panel" style={{ flex: 1, padding: '1.5rem', borderRadius: '1rem', border: '3px solid var(--color-border)', background: 'rgba(168, 223, 243, 0.91)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <h3 style={{ fontSize: '1.1rem', margin: '0 0 1rem 0', color: 'var(--color-text)', borderBottom: '1px solid var(--color-border)', paddingBottom: '0.5rem' }}>
              📋 預處理明細預覽 (顯示前 50 件)
            </h3>

            <div style={{ flex: 1, overflowY: 'auto', background: 'rgba(180, 230, 249, 0.91)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem', textAlign: 'left' }}>
                <thead>
                  <tr style={{ borderBottom: '2px solid var(--color-border)', color: 'var(--color-text-muted)' }}>
                    <th style={{ padding: '0.75rem 0.5rem' }}>專利號</th>
                    <th style={{ padding: '0.75rem 0.5rem' }}>標題</th>
                    <th style={{ padding: '0.75rem 0.5rem' }}>AI技術簡述</th>
                    <th style={{ padding: '0.75rem 0.5rem' }}>技術特徵手段</th>
                    <th style={{ padding: '0.75rem 0.5rem' }}>解決的技術問題/效益</th>
                    <th style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>初篩結果</th>
                  </tr>
                </thead>
                <tbody>
                  {preprocessResult.patents.slice(0, 50).map((p, idx) => (
                    <tr key={idx} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                      <td style={{ padding: '0.75rem 0.5rem', fontWeight: '500', color: 'rgba(0, 153, 255, 0.91)', whiteSpace: 'nowrap' }}>{p.專利公開公告號}</td>
                      <td style={{ padding: '0.75rem 0.5rem', maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={p.標題}>{p.標題}</td>
                      <td style={{ padding: '0.75rem 0.5rem', maxWidth: '250px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={p.AI技術簡述}>{p.AI技術簡述}</td>
                      <td style={{ padding: '0.75rem 0.5rem', maxWidth: '250px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={p.技術特徵手段}>{p.技術特徵手段}</td>
                      <td style={{ padding: '0.75rem 0.5rem', maxWidth: '250px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={p.解決的技術問題或技術效益}>{p.解決的技術問題或技術效益}</td>
                      <td style={{ padding: '0.75rem 0.5rem', textAlign: 'center' }}>
                        <span style={{
                          background: p.初篩結果 === 'Y' ? 'rgba(56, 206, 252, 0.86)' : 'rgba(239, 68, 68, 0.2)',
                          color: p.初篩結果 === 'Y' ? '#eee722ff' : '#ef4444',
                          border: p.初篩結果 === 'Y' ? '1px solid rgba(42, 168, 247, 1)' : '1px solid rgba(239, 68, 68, 0.4)',
                          padding: '0.2rem 0.6rem',
                          borderRadius: '0.5rem',
                          fontSize: '0.8rem',
                          fontWeight: 'bold'
                        }}>
                          {p.初篩結果}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '1.5rem', paddingTop: '1rem', borderTop: '1px solid var(--color-border)' }}>
              <div>
                <button onClick={handleStartNew} className="btn-secondary" style={{ padding: '0.6rem 1.5rem', borderRadius: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.95rem' }}>
                  <ArrowLeft size={16} /> 重新上傳
                </button>
              </div>

              <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', cursor: 'pointer', gap: '0.5rem', marginRight: '1rem' }}>
                  <input
                    type="checkbox"
                    checked={proceedToClassification}
                    onChange={(e) => setProceedToClassification(e.target.checked)}
                    style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                  />
                  <span style={{ fontWeight: 'bold', fontSize: '0.95rem', color: 'var(--color-text)' }}>接續進行專利分類心智圖</span>
                </label>

                <button
                  onClick={handleExportPreprocessExcel}
                  className="btn-secondary"
                  style={{ padding: '0.6rem 1.5rem', borderRadius: '0.5rem', fontSize: '0.95rem', fontWeight: 'bold' }}
                >
                  📥 匯出預處理 Excel
                </button>

                <button
                  onClick={handleProceedNext}
                  disabled={proceedToClassification && preprocessResult.y_count === 0}
                  className="btn-primary"
                  style={{
                    padding: '0.6rem 2rem',
                    borderRadius: '0.5rem',
                    fontSize: '0.95rem',
                    background: (proceedToClassification && preprocessResult.y_count === 0) ? 'var(--color-text-muted)' : 'var(--color-primary)',
                    border: 'none',
                    color: 'white',
                    fontWeight: 'bold',
                    boxShadow: (proceedToClassification && preprocessResult.y_count === 0) ? 'none' : '0 4px 10px var(--color-primary-glow)',
                    cursor: (proceedToClassification && preprocessResult.y_count === 0) ? 'not-allowed' : 'pointer'
                  }}
                >
                  {proceedToClassification ? '🚀 開始心智圖分類' : '完成結束'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {appState === 'processing' && (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div className="processing-section glass-panel" style={{ padding: '5rem 3rem', borderRadius: '1.5rem', border: '1px solid var(--color-border)', background: 'var(--color-surface)', textAlign: 'center', width: '100%', maxWidth: '600px' }}>
            <Loader statusMessage={loaderMessage} progress={loaderProgress} />
          </div>
        </div>
      )}

      {appState === 'processing_stage2' && (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div className="processing-section glass-panel" style={{ padding: '5rem 3rem', borderRadius: '1.5rem', border: '1px solid var(--color-border)', background: 'var(--color-surface)', textAlign: 'center', width: '100%', maxWidth: '600px' }}>
            <Loader statusMessage={loaderMessage} progress={loaderProgress} />
          </div>
        </div>
      )}

      {/* Bypass AI 確認對話框 (Overlay) */}
      {bypassDialog && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 200,
          background: 'var(--color-surface)', backdropFilter: 'blur(1px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center'
        }}>
          <div className="glass-panel" style={{
            padding: '3.5rem 2rem', borderRadius: '1.5rem',
            border: '2px solid rgba(154, 156, 157, 0.4)',
            background: 'rgba(218, 243, 239, 0.97)',
            maxWidth: '480px', width: '90%',
            textAlign: 'center', boxShadow: '0 20px 60px rgba(0,0,0,0.5)'
          }}>
            <div style={{ fontSize: '2.5rem', marginBottom: '0.75rem' }}>📋</div>
            <h3 style={{ fontSize: '1.3rem', fontWeight: 'bold', marginBottom: '1rem', color: 'rgba(58, 129, 199, 0.99)' }}>
              偵測到已分析之 Excel 檔案
            </h3>
            <p style={{ color: 'rgba(10, 161, 194, 0.99)', marginBottom: '1.5rem', lineHeight: 1.6 }}>
              啟動直接生成分類心智圖 (Bypass) 流程。
            </p>
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <button
                onClick={() => {
                  setTreeData(bypassDialog.tree_data);
                  setStage1Taxonomy(bypassDialog.tree_data.stage1_taxonomy);
                  if (bypassDialog.tree_data) {
                    setFileInfo({
                      file_id: bypassDialog.tree_data.file_id,
                      filename: bypassDialog.tree_data.filename
                    });
                  }
                  setAppState('tree');
                  setBypassDialog(null);
                }}
                className="btn-primary"
                style={{ padding: '0.75rem 2.5rem', borderRadius: '0.75rem', fontWeight: 'bold' }}
              >
                確定
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Resume / Restart 確認對話框 (Overlay) */}
      {resumeDialog && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 200,
          background: 'var(--color-surface)', backdropFilter: 'blur(1px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center'
        }}>
          <div className="glass-panel" style={{
            padding: '2.5rem 2rem', borderRadius: '1.5rem',
            border: '1px solid var(--color-border)',
            background: 'rgba(204, 217, 217, 0.97)',
            maxWidth: '480px', width: '90%',
            textAlign: 'center', boxShadow: '0 20px 60px rgba(0,0,0,0.5)'
          }}>
            <div style={{ fontSize: '2.5rem', marginBottom: '0.75rem' }}>⚡</div>
            <h3 style={{ fontSize: '1.3rem', fontWeight: 'bold', marginBottom: '0.5rem', color: 'var(--color-text)' }}>
              偵測到上次未完成的進度
            </h3>
            <p style={{ color: 'var(--color-text-muted)', marginBottom: '1.5rem', lineHeight: 1.6 }}>
              Stage 1（全域映射）已完成 <strong style={{ color: 'var(--color-primary)' }}>{resumeDialog.s1Count}</strong> 件
              {resumeDialog.s2Count > 0 && <>，Stage 2（技術3階）已完成 <strong style={{ color: 'var(--color-secondary)' }}>{resumeDialog.s2Count}</strong> 件</>}。
              <br />要從中斷處繼續，還是全部重新開始？
            </p>
            <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center' }}>
              <button
                onClick={() => doLaunchStage2(true)}
                className="btn-primary"
                style={{ padding: '0.75rem 1.75rem', borderRadius: '0.75rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '0.5rem' }}
              >
                🔄 接續上次進度
              </button>
              <button
                onClick={() => doLaunchStage2(false)}
                className="btn-secondary"
                style={{ padding: '0.75rem 1.75rem', borderRadius: '0.75rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '0.5rem' }}
              >
                ♻️ 全部重新執行
              </button>
            </div>
            <button
              onClick={() => setResumeDialog(null)}
              style={{ marginTop: '1rem', background: 'none', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer', fontSize: '0.85rem' }}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {appState === 'review_stage1' && stage1Taxonomy && (
        <div className="taxonomy-review-workspace" style={{ display: 'flex', flexDirection: 'column', gap: '1rem', width: '120%', margin: '0 auto', height: 'calc(100vh - 8rem)', maxHeight: 'calc(100vh - 8rem)', overflow: 'hidden', transform: 'translateX(60px)' }}>
          {/* Header Action Bar */}
          <div className="glass-panel" style={{ padding: '1rem 1.5rem', borderRadius: '1rem', border: '1px solid var(--color-border)', background: 'rgba(98, 219, 240, 0.61)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flex: 1, minWidth: '300px' }}>
              <Layers size={24} color="var(--color-primary)" />
              <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
                <span style={{ fontSize: '0.75rem', fontWeight: 'bold', color: 'rgba(3, 62, 198, 1)', textTransform: 'uppercase' }}>第一階段分類心智圖名稱</span>
                <input
                  value={stage1Taxonomy.summary_title}
                  onChange={(e) => setStage1Taxonomy({ ...stage1Taxonomy, summary_title: e.target.value })}
                  style={{ background: 'transparent', border: 'none', borderBottom: '1px solid var(--color-border)', fontSize: '1.25rem', fontWeight: 'bold', color: 'var(--color-text)', outline: 'none', padding: '2px 0', width: '90%' }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
              <button
                onClick={handleResetStage1}
                className="btn-secondary"
                style={{ padding: '0.5rem 1rem', borderRadius: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.9rem' }}
              >
                <RotateCcw size={16} /> 重置
              </button>
              <button
                onClick={handleStartNew}
                className="btn-secondary"
                style={{ padding: '0.5rem 1rem', borderRadius: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.9rem' }}
              >
                <ArrowLeft size={16} /> 重新上傳
              </button>
              <button
                onClick={handleGenerateStage2}
                className="btn-primary"
                style={{ padding: '0.6rem 1.5rem', borderRadius: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.95rem', background: 'rgba(4, 169, 251, 0.79)', border: 'none', color: 'white', fontWeight: 'bold', boxShadow: '0 4px 10px var(--color-primary-glow)' }}
              >
                <Sparkles size={16} /> 🚀 生成技術 3 階
              </button>
            </div>
          </div>

          {/* Grid Columns - Two Columns instead of Three */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr', gap: '1rem', flex: 1, overflow: 'hidden', height: '100%' }}>

            {/* Column 1: Domain & Efficacy */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', height: '100%', overflow: 'hidden' }}>
              {/* Domain Card */}
              <div className="glass-panel" style={{ padding: '1.5rem', borderRadius: '1rem', border: '1px solid var(--color-border)', background: 'rgba(135, 205, 237, 1)', flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                <h3 style={{ fontSize: '1.1rem', marginBottom: '1rem', color: 'var(--color-text)', borderBottom: '1px solid var(--color-border)', paddingBottom: '0.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>🎯 1. 應用領域校正</span>
                  <span style={{ fontSize: '0.75rem', background: 'DodgerBlue', color: 'White', padding: '2px 8px', borderRadius: '0.5rem' }}>
                    {stage1Taxonomy.應用領域.length} 個
                  </span>
                </h3>
                <div style={{ flex: 1, overflowY: 'auto', paddingRight: '0.2rem', marginBottom: '1rem' }}>
                  {stage1Taxonomy.應用領域.map((domain, index) => (
                    <div key={index} style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem', alignItems: 'center' }}>
                      <input
                        value={domain}
                        onChange={(e) => renameDomain(index, e.target.value)}
                        style={{ flex: 1, padding: '0.4rem 0.6rem', borderRadius: '0.4rem', border: '1px solid var(--color-border)', background: 'rgba(255,255,255,0.4)', color: 'var(--color-text)', fontSize: '0.9rem' }}
                      />
                      <button
                        onClick={() => openViewModal('應用領域', domain)}
                        style={{ border: 'none', background: 'transparent', color: 'rgba(248, 250, 196, 1)', cursor: 'pointer', padding: '0.2rem' }}
                        title="查看/編輯定義"
                      >
                        <HelpCircle size={16} />
                      </button>
                      <button
                        onClick={() => openEditModal('應用領域', domain, index)}
                        style={{ border: 'none', background: 'transparent', color: 'rgba(3, 124, 168, 0.38)', cursor: 'pointer', padding: '0.2rem' }}
                        title="詳細修改"
                      >
                        <Edit2 size={15} />
                      </button>
                      <button
                        onClick={() => deleteDomain(index)}
                        style={{ border: 'none', background: 'transparent', color: 'rgba(255, 4, 4, 0.38)', cursor: 'pointer', padding: '0.2rem' }}
                        title="刪除"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  onClick={() => openAddModal('應用領域')}
                  className="btn-secondary"
                  style={{ padding: '0.4rem 1rem', borderRadius: '0.4rem', width: '100%', fontSize: '0.85rem', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.4rem' }}
                >
                  <Plus size={14} /> 新增應用領域
                </button>
              </div>

              {/* Efficacy Card */}
              <div className="glass-panel" style={{ padding: '1.5rem', borderRadius: '1rem', border: '1px solid var(--color-border)', background: 'rgba(135, 205, 237, 1)', flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                <h3 style={{ fontSize: '1.1rem', marginBottom: '1rem', color: 'var(--color-text)', borderBottom: '1px solid var(--color-border)', paddingBottom: '0.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>⚡ 2. 功效節點校正</span>
                  <span style={{ fontSize: '0.75rem', background: 'DodgerBlue', color: 'White', padding: '2px 8px', borderRadius: '0.5rem' }}>
                    {stage1Taxonomy.功效節點.length} 個
                  </span>
                </h3>
                <div style={{ flex: 1, overflowY: 'auto', paddingRight: '0.2rem', marginBottom: '1rem' }}>
                  {stage1Taxonomy.功效節點.map((eff, index) => (
                    <div key={index} style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem', alignItems: 'center' }}>
                      <input
                        value={eff}
                        onChange={(e) => renameEfficacy(index, e.target.value)}
                        style={{ flex: 1, padding: '0.4rem 0.6rem', borderRadius: '0.4rem', border: '1px solid var(--color-border)', background: 'rgba(255,255,255,0.4)', color: 'var(--color-text)', fontSize: '0.9rem' }}
                      />
                      <button
                        onClick={() => openViewModal('功效節點', eff)}
                        style={{ border: 'none', background: 'transparent', color: 'rgba(248, 250, 196, 1)', cursor: 'pointer', padding: '0.2rem' }}
                        title="查看/編輯定義"
                      >
                        <HelpCircle size={16} />
                      </button>
                      <button
                        onClick={() => openEditModal('功效節點', eff, index)}
                        style={{ border: 'none', background: 'transparent', color: 'rgba(3, 124, 168, 0.38)', cursor: 'pointer', padding: '0.2rem' }}
                        title="詳細修改"
                      >
                        <Edit2 size={15} />
                      </button>
                      <button
                        onClick={() => deleteEfficacy(index)}
                        style={{ border: 'none', background: 'transparent', color: 'rgba(255, 4, 4, 0.38)', cursor: 'pointer', padding: '0.2rem' }}
                        title="刪除"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  onClick={() => openAddModal('功效節點')}
                  className="btn-secondary"
                  style={{ padding: '0.4rem 1rem', borderRadius: '0.4rem', width: '100%', fontSize: '0.85rem', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.4rem' }}
                >
                  <Plus size={14} /> 新增功效節點
                </button>
              </div>
            </div>

            {/* Column 2: Tech Levels 1-2 */}
            <div className="glass-panel" style={{ padding: '1.5rem', borderRadius: '1rem', border: '1px solid var(--color-border)', background: 'rgba(135, 205, 237, 1)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <h3 style={{ fontSize: '1.1rem', marginBottom: '1rem', color: 'var(--color-text)', borderBottom: '1px solid var(--color-border)', paddingBottom: '0.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>🛠️ 3. 技術 1-2 階分類校正</span>
                <span style={{ fontSize: '0.75rem', background: 'DodgerBlue', color: 'White', padding: '2px 8px', borderRadius: '0.5rem' }}>
                  {stage1Taxonomy.技術樹.length} 個
                </span>
              </h3>
              <div style={{ flex: 1, overflowY: 'auto', paddingRight: '0.2rem', marginBottom: '1rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                {stage1Taxonomy.技術樹.map((t1Item, t1Idx) => (
                  <div key={t1Idx} style={{ border: '1px solid rgba(255,255,255,0.2)', borderRadius: '0.75rem', padding: '0.8rem', background: 'rgba(255,255,255,0.15)' }}>
                    {/* T1 Header */}
                    <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.6rem', alignItems: 'center' }}>
                      <span style={{ fontSize: '0.75rem', background: 'var(--color-primary)', color: 'white', padding: '2px 6px', borderRadius: '0.25rem', fontWeight: 'bold' }}>1階</span>
                      <input
                        value={t1Item.技術1階}
                        onChange={(e) => renameT1(t1Idx, e.target.value)}
                        style={{ flex: 1, padding: '0.4rem 0.6rem', borderRadius: '0.4rem', border: '1px solid var(--color-border)', background: 'rgba(255,255,255,0.5)', color: 'var(--color-text)', fontSize: '0.9rem', fontWeight: 'bold' }}
                      />
                      <button
                        onClick={() => openViewModal('技術1階', t1Item.技術1階)}
                        style={{ border: 'none', background: 'transparent', color: 'rgba(248, 250, 196, 1)', cursor: 'pointer', padding: '0.2rem' }}
                        title="查看/編輯定義"
                      >
                        <HelpCircle size={16} />
                      </button>
                      <button
                        onClick={() => openEditModal('技術1階', t1Item.技術1階, t1Idx)}
                        style={{ border: 'none', background: 'transparent', color: 'rgba(3, 124, 168, 0.38)', cursor: 'pointer', padding: '0.2rem' }}
                        title="詳細修改"
                      >
                        <Edit2 size={15} />
                      </button>
                      <button
                        onClick={() => deleteT1(t1Idx)}
                        style={{ border: 'none', background: 'transparent', color: 'rgba(255, 4, 4, 0.38)', cursor: 'pointer', padding: '0.2rem' }}
                        title="刪除整條分支"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>

                    {/* T2 List */}
                    <div style={{ paddingLeft: '1.25rem', borderLeft: '2px dashed rgba(255,255,255,0.3)', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                      {t1Item.技術2階.map((t2Item, t2Idx) => (
                        <div key={t2Idx} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                          <span style={{ fontSize: '0.7rem', background: 'rgba(34, 211, 238, 0.8)', color: '#083344', padding: '1px 5px', borderRadius: '0.25rem', fontWeight: 'bold' }}>2階</span>
                          <input
                            value={t2Item}
                            onChange={(e) => renameT2(t1Idx, t2Idx, e.target.value)}
                            style={{ flex: 1, padding: '0.3rem 0.5rem', borderRadius: '0.3rem', border: '1px solid var(--color-border)', background: 'rgba(255,255,255,0.4)', color: 'var(--color-text)', fontSize: '0.85rem' }}
                          />
                          <button
                            onClick={() => openViewModal('技術2階', t2Item)}
                            style={{ border: 'none', background: 'transparent', color: 'rgba(248, 250, 196, 1)', cursor: 'pointer', padding: '0.2rem' }}
                            title="查看/編輯定義"
                          >
                            <HelpCircle size={14} />
                          </button>
                          <button
                            onClick={() => openEditModal('技術2階', t2Item, t2Idx, t1Idx)}
                            style={{ border: 'none', background: 'transparent', color: 'rgba(3, 124, 168, 0.38)', cursor: 'pointer', padding: '0.1rem' }}
                            title="詳細修改"
                          >
                            <Edit2 size={13} />
                          </button>
                          <button
                            onClick={() => deleteT2(t1Idx, t2Idx)}
                            style={{ border: 'none', background: 'transparent', color: 'rgba(255, 4, 4, 0.38)', cursor: 'pointer', padding: '0.1rem' }}
                            title="刪除"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                      <button
                        onClick={() => openAddModal('技術2階', t1Idx)}
                        className="btn-secondary"
                        style={{ padding: '0.25rem 0.6rem', borderRadius: '0.3rem', alignSelf: 'flex-start', fontSize: '0.75rem', marginTop: '0.2rem', display: 'flex', alignItems: 'center', gap: '0.2rem' }}
                      >
                        <Plus size={12} /> 新增 2 階
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <button
                onClick={() => openAddModal('技術1階')}
                className="btn-secondary"
                style={{ padding: '0.5rem 1rem', borderRadius: '0.5rem', width: '100%', fontSize: '0.9rem', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.4rem' }}
              >
                <Plus size={16} /> 新增技術 1 階類別
              </button>
            </div>

          </div>
        </div>
      )
      }

      {
        appState === 'tree' && treeData && (
          <div ref={chartContainerRef} className="mindmap-workspace" style={{ display: 'flex', flexDirection: 'column', flex: 1, gap: '1rem', height: '100%', minWidth: '70vw', width: '100%', margin: '0 auto', transform: 'translateX(120px)' }}>

            <div className="mindmap-controls glass-panel" style={{ padding: '0.75rem 1rem', borderRadius: '1rem', border: '1px solid var(--color-border)', background: 'linear-gradient(135deg, rgba(44, 139, 255, 0.7), rgba(86, 221, 251, 0.7))', display: 'flex', gap: '0.85rem', flexWrap: 'wrap', alignItems: 'center' }}>
              {/* Requirement 1: Gear button moved to the far left to open settings modal */}
              <button
                onClick={() => setIsClassificationModalOpen(true)}
                className="btn-secondary"
                style={{
                  padding: '0.45rem 1rem',
                  borderRadius: '0.5rem',
                  background: 'rgba(255, 255, 255, 0.95)',
                  color: '#0369a1',
                  border: '1px solid rgba(14, 165, 233, 0.4)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                  fontWeight: 600,
                  fontSize: '0.85rem',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
                  transition: 'all 0.2s'
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = '#ffffff'; e.currentTarget.style.transform = 'translateY(-1px)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(255, 255, 255, 0.95)'; e.currentTarget.style.transform = 'translateY(0)'; }}
              >
                <Settings size={15} />
                重新分類設定
              </button>

              {/* Primary Segmented View Mode Toggle: Trend (Left) -> LifeCycle -> Tree -> Heatmap */}
              <div style={{ display: 'inline-flex', background: 'rgba(126, 190, 250, 0.06)', borderRadius: '0.5rem', padding: '2px', border: '1px solid rgba(255,255,255,0.1)', marginLeft: '0.5rem', gap: '0.5rem' }}>
                <button
                  onClick={() => setViewMode('trend')}
                  style={{
                    padding: '0.4rem 1rem',
                    borderRadius: '0.4rem',
                    background: viewMode === 'trend' ? 'rgba(82, 152, 245, 1)' : 'rgba(144, 212, 226, 1)',
                    border: 'none',
                    color: '#fff',
                    fontWeight: 'bold',
                    fontSize: '0.85rem',
                    cursor: 'pointer',
                    transition: 'all 0.2s',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.35rem'
                  }}
                >
                  <BarChart2 size={14} />
                  專利趨勢圖
                </button>
                <button
                  onClick={() => setViewMode('lifecycle')}
                  style={{
                    padding: '0.4rem 1rem',
                    borderRadius: '0.4rem',
                    background: viewMode === 'lifecycle' ? 'rgba(82, 152, 245, 1)' : 'rgba(144, 212, 226, 1)',
                    border: 'none',
                    color: '#fff',
                    fontWeight: 'bold',
                    fontSize: '0.85rem',
                    cursor: 'pointer',
                    transition: 'all 0.2s',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.35rem'
                  }}
                >
                  <TrendingUp size={14} />
                  技術生命週期圖
                </button>
                <button
                  onClick={() => setViewMode('country')}
                  style={{
                    padding: '0.4rem 1rem',
                    borderRadius: '0.4rem',
                    background: viewMode === 'country' ? 'rgba(82, 152, 245, 1)' : 'rgba(144, 212, 226, 1)',
                    border: 'none',
                    color: '#fff',
                    fontWeight: 'bold',
                    fontSize: '0.85rem',
                    cursor: 'pointer',
                    transition: 'all 0.2s',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.35rem'
                  }}
                >
                  <Globe size={14} />
                  國別分析圖
                </button>
                <button
                  onClick={() => setViewMode('ipc')}
                  style={{
                    padding: '0.4rem 1rem',
                    borderRadius: '0.4rem',
                    background: viewMode === 'ipc' ? 'rgba(82, 152, 245, 1)' : 'rgba(144, 212, 226, 1)',
                    border: 'none',
                    color: '#fff',
                    fontWeight: 'bold',
                    fontSize: '0.85rem',
                    cursor: 'pointer',
                    transition: 'all 0.2s',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.35rem'
                  }}
                >
                  <Layers size={14} />
                  IPC分類圖
                </button>
                <button
                  onClick={() => setViewMode('tree')}
                  style={{
                    padding: '0.4rem 1rem',
                    borderRadius: '0.4rem',
                    background: viewMode === 'tree' ? 'rgba(82, 152, 245, 1)' : 'rgba(144, 212, 226, 1)',
                    border: 'none',
                    color: '#fff',
                    fontWeight: 'bold',
                    fontSize: '0.85rem',
                    cursor: 'pointer',
                    transition: 'all 0.2s'
                  }}
                >
                  分類階層圖
                </button>
                <button
                  onClick={() => setViewMode('heatmap')}
                  style={{
                    padding: '0.4rem 1rem',
                    borderRadius: '0.4rem',
                    background: viewMode === 'heatmap' ? 'rgba(82, 152, 245, 1)' : 'rgba(144, 212, 226, 1)',
                    border: 'none',
                    color: '#fff',
                    fontWeight: 'bold',
                    fontSize: '0.85rem',
                    cursor: 'pointer',
                    transition: 'all 0.2s'
                  }}
                >
                  進階分析圖
                </button>
              </div>

              <div style={{ flex: 1 }} />
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button onClick={() => captureImage && captureImage()} className="btn-primary" style={{ padding: '0.5rem 1rem', borderRadius: '0.5rem', background: 'rgba(6, 158, 185, 0.8)', color: 'white', cursor: 'pointer', border: '1px solid #67e8f9' }}>下載 PNG</button>
                <button onClick={handleExportExcel} className="btn-primary" style={{ padding: '0.5rem 1rem', borderRadius: '0.5rem', background: 'rgba(6, 158, 185, 0.8)', color: 'white', cursor: 'pointer' }}>下載 Excel</button>
              </div>
            </div>

            <div className="mindmap-tree-container glass-panel" style={{ flex: 1, position: 'relative', borderRadius: '1rem', border: '1px solid var(--color-border)', background: 'var(--color-surface)', overflow: (viewMode === 'lifecycle' || viewMode === 'ipc' || viewMode === 'country') ? 'visible' : 'hidden', minHeight: (viewMode === 'lifecycle' || viewMode === 'ipc' || viewMode === 'country') ? '880px' : '600px' }}>
              {/* Segmented control for Mindmap vs Sunburst and Day/Night Theme Switcher inside graph area upper right */}
              {viewMode === 'tree' && (
                <div style={{
                  position: 'absolute',
                  top: '1rem',
                  right: '1rem',
                  zIndex: 20,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.5rem'
                }}>
                  {/* Segmented control for Mindmap vs Sunburst */}
                  <div style={{
                    display: 'inline-flex',
                    background: treeTheme === 'dark' ? 'rgba(15, 23, 42, 0.75)' : 'rgba(255, 255, 255, 0.85)',
                    backdropFilter: 'blur(8px)',
                    borderRadius: '0.6rem',
                    padding: '3px',
                    border: `1px solid ${treeTheme === 'dark' ? 'rgba(14, 165, 233, 0.4)' : 'rgba(0, 0, 0, 0.12)'}`,
                    boxShadow: '0 4px 15px rgba(0,0,0,0.15)'
                  }}>
                    <button
                      onClick={() => setHierarchyType('mindmap')}
                      style={{
                        padding: '0.4rem 0.95rem',
                        borderRadius: '0.45rem',
                        background: hierarchyType === 'mindmap' ? '#0ea5e9' : 'transparent',
                        border: 'none',
                        color: hierarchyType === 'mindmap' ? '#ffffff' : (treeTheme === 'dark' ? '#94a3b8' : '#64748b'),
                        fontWeight: 'bold',
                        fontSize: '0.82rem',
                        cursor: 'pointer',
                        transition: 'all 0.2s ease'
                      }}
                    >
                      🌳 心智圖
                    </button>
                    <button
                      onClick={() => setHierarchyType('sunburst')}
                      style={{
                        padding: '0.4rem 0.95rem',
                        borderRadius: '0.45rem',
                        background: hierarchyType === 'sunburst' ? '#0ea5e9' : 'transparent',
                        border: 'none',
                        color: hierarchyType === 'sunburst' ? '#ffffff' : (treeTheme === 'dark' ? '#94a3b8' : '#64748b'),
                        fontWeight: 'bold',
                        fontSize: '0.82rem',
                        cursor: 'pointer',
                        transition: 'all 0.2s ease'
                      }}
                    >
                      🍩 旭日圖
                    </button>
                    <button
                      onMouseEnter={preloadForceGraph3D}
                      onClick={() => setHierarchyType('3d-graph')}
                      style={{
                        padding: '0.4rem 0.95rem',
                        borderRadius: '0.45rem',
                        background: hierarchyType === '3d-graph' ? '#0ea5e9' : 'transparent',
                        border: 'none',
                        color: hierarchyType === '3d-graph' ? '#ffffff' : (treeTheme === 'dark' ? '#94a3b8' : '#64748b'),
                        fontWeight: 'bold',
                        fontSize: '0.82rem',
                        cursor: 'pointer',
                        transition: 'all 0.2s ease'
                      }}
                    >
                      🕸️ 3D圖譜
                    </button>
                  </div>

                  {/* Day/Night Theme Switcher (similar to Heatmap layout, located to the right) */}
                  <div style={{
                    background: treeTheme === 'dark' ? 'rgba(15, 23, 42, 0.75)' : 'rgba(255, 255, 255, 0.85)',
                    backdropFilter: 'blur(8px)',
                    padding: '3px',
                    borderRadius: '2rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.2rem',
                    border: `1px solid ${treeTheme === 'dark' ? 'rgba(14, 165, 233, 0.4)' : 'rgba(0, 0, 0, 0.12)'}`,
                    boxShadow: '0 4px 15px rgba(0,0,0,0.15)'
                  }}>
                    <button
                      title="夜間模式"
                      onClick={() => setTreeTheme('dark')}
                      style={{
                        background: treeTheme === 'dark' ? '#0ea5e9' : 'transparent',
                        border: 'none',
                        color: treeTheme === 'dark' ? '#fcef7a' : (treeTheme === 'light' ? '#64748b' : '#ffffff'),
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
                      onClick={() => setTreeTheme('light')}
                      style={{
                        background: treeTheme === 'light' ? '#0ea5e9' : 'transparent',
                        border: 'none',
                        color: treeTheme === 'light' ? '#fcef7a' : '#94a3b8',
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
              )}
              {/* Classification Hierarchy View: MindMap vs Sunburst */}
              <div style={{ display: (viewMode === 'tree' && hierarchyType === 'mindmap') ? 'block' : 'none', width: '100%', height: '100%' }}>
                <MindMapTree
                  treeData={treeData}
                  levelHierarchy={levelHierarchy}
                  setLevelHierarchy={setLevelHierarchy}
                  onCaptureReady={(viewMode === 'tree' && hierarchyType === 'mindmap') ? setCaptureImage : undefined}
                  authState={authState}
                  showOtherCategories={showOtherCategories}
                  setShowOtherCategories={setShowOtherCategories}
                  theme={treeTheme}
                  setTheme={setTreeTheme}
                />
              </div>

              <div style={{ display: (viewMode === 'tree' && hierarchyType === 'sunburst') ? 'block' : 'none', width: '100%', height: '100%' }}>
                <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%', minHeight: '600px', color: 'var(--color-text-muted)', fontSize: '1rem' }}>Loading Sunburst Chart...</div>}>
                  <SunburstView
                    treeData={treeData}
                    levelHierarchy={levelHierarchy}
                    showOtherCategories={showOtherCategories}
                    setShowOtherCategories={setShowOtherCategories}
                    onCaptureReady={(viewMode === 'tree' && hierarchyType === 'sunburst') ? setCaptureImage : undefined}
                    authState={authState}
                    theme={treeTheme}
                    setTheme={setTreeTheme}
                  />
                </Suspense>
              </div>

              {hasOpened3DGraph && (
                <div style={{ display: (viewMode === 'tree' && hierarchyType === '3d-graph') ? 'block' : 'none', width: '100%', height: '100%' }}>
                  <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%', minHeight: '600px', color: 'var(--color-text-muted)', fontSize: '1rem' }}>載入 3D 知識圖譜中...</div>}>
                    <ForceGraph3DView
                      treeData={treeData}
                      levelHierarchy={levelHierarchy}
                      setLevelHierarchy={setLevelHierarchy}
                      showOtherCategories={showOtherCategories}
                      setShowOtherCategories={setShowOtherCategories}
                      onCaptureReady={(viewMode === 'tree' && hierarchyType === '3d-graph') ? setCaptureImage : undefined}
                      authState={authState}
                      theme={treeTheme}
                      setTheme={setTreeTheme}
                    />
                  </Suspense>
                </div>
              )}

              <div style={{ display: viewMode === 'heatmap' ? 'block' : 'none', width: '100%', height: '100%' }}>
                <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%', minHeight: '600px', color: 'var(--color-text-muted)', fontSize: '1rem' }}>Loading Heatmap...</div>}>
                  <HeatmapView treeData={treeData} onCaptureReady={viewMode === 'heatmap' ? setCaptureImage : undefined} authState={authState} />
                </Suspense>
              </div>

              <div style={{ display: viewMode === 'lifecycle' ? 'block' : 'none', width: '100%', height: '100%' }}>
                <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%', minHeight: '600px', color: 'var(--color-text-muted)', fontSize: '1rem' }}>載入技術生命週期圖...</div>}>
                  <LifeCycleChart treeData={treeData} onCaptureReady={viewMode === 'lifecycle' ? setCaptureImage : undefined} authState={authState} />
                </Suspense>
              </div>

              <div style={{ display: viewMode === 'country' ? 'block' : 'none', width: '100%', height: '100%' }}>
                <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%', minHeight: '600px', color: 'var(--color-text-muted)', fontSize: '1rem' }}>載入國別分析圖...</div>}>
                  <CountryAnalysisChart
                    treeData={treeData}
                    onCaptureReady={viewMode === 'country' ? setCaptureImage : undefined}
                    authState={authState}
                    onUpdatePatents={handleUpdatePatents}
                  />
                </Suspense>
              </div>

              <div style={{ display: viewMode === 'ipc' ? 'block' : 'none', width: '100%', height: '100%' }}>
                <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%', minHeight: '600px', color: 'var(--color-text-muted)', fontSize: '1rem' }}>載入 IPC 分類圖...</div>}>
                  <IpcCirclePackingChart
                    treeData={treeData}
                    onCaptureReady={viewMode === 'ipc' ? setCaptureImage : undefined}
                    authState={authState}
                    onIpcStatsReady={handleIpcStatsReady}
                  />
                </Suspense>
              </div>

              <div style={{ display: viewMode === 'trend' ? 'block' : 'none', width: '100%', height: '100%' }}>
                <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%', minHeight: '600px', color: 'var(--color-text-muted)', fontSize: '1rem' }}>載入專利趨勢圖...</div>}>
                  <PatentTrendChart treeData={treeData} onCaptureReady={viewMode === 'trend' ? setCaptureImage : undefined} authState={authState} />
                </Suspense>
              </div>
            </div>

            {/* Requirement 1: Unified Start New Button adjacent left to top right user info block */}
            {typeof document !== 'undefined' && document.getElementById('top-bar-actions') && createPortal(
              <button
                id="mindmap-start-new-btn"
                onClick={handleStartNew}
                title={
                  ((fileInfo && fileInfo.filename) || (treeData && treeData.filename) || (preprocessResult && preprocessResult.filename) || (columnModalData && columnModalData.filename) || (pendingFile && pendingFile.name))
                    ? `開始新分析 / 重新上傳\n目前檔案：${(fileInfo && fileInfo.filename) || (treeData && treeData.filename) || (preprocessResult && preprocessResult.filename) || (columnModalData && columnModalData.filename) || (pendingFile && pendingFile.name)}`
                    : '開始新分析 / 重新上傳'
                }
                style={{
                  padding: '0.7rem 1.3rem',
                  borderRadius: '0.5rem',
                  background: 'linear-gradient(135deg, rgba(6, 182, 212, 0.95), rgba(14, 165, 233, 0.95))',
                  border: '1px solid rgba(255, 255, 255, 0.35)',
                  color: '#ffffff',
                  fontWeight: 'bold',
                  fontSize: '0.9rem',
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(14, 165, 233, 0.35)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.2rem',
                  transition: 'all 0.2s ease',
                  backdropFilter: 'blur(8px)'
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.transform = 'translateY(-1px)';
                  e.currentTarget.style.boxShadow = '0 6px 16px rgba(14, 165, 233, 0.5)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.transform = 'translateY(0)';
                  e.currentTarget.style.boxShadow = '0 4px 12px rgba(14, 165, 233, 0.35)';
                }}
              >
                <RotateCcw size={14} />
                Start New
              </button>,
              document.getElementById('top-bar-actions')
            )}
          </div>
        )
      }

      {/* --- Warning Modal --- */}
      {
        warningMessage && (
          <div style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'var(--color-surface)',
            backdropFilter: 'blur(1px)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            zIndex: 10000,
            animation: 'fadeIn 0.2s ease-out'
          }}>
            <div className="glass-panel" style={{
              width: '90%',
              maxWidth: '450px',
              background: 'rgba(204, 217, 217, 0.97)',
              border: '1px solid var(--color-border)',
              borderRadius: '1.25rem',
              padding: '2.5rem 2rem',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.3), 0 10px 10px -5px rgba(0, 0, 0, 0.3)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '1.5rem',
              textAlign: 'center',
              position: 'relative'
            }}>
              <button
                onClick={() => setWarningMessage('')}
                style={{
                  position: 'absolute',
                  top: '1.25rem',
                  right: '1.25rem',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--color-text-muted)',
                  cursor: 'pointer'
                }}
              >
                <X size={20} />
              </button>

              <div style={{
                width: '60px',
                height: '60px',
                borderRadius: '50%',
                background: 'rgba(239, 68, 68, 0.1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: '1px solid rgba(239, 68, 68, 0.3)'
              }}>
                <span style={{ fontSize: '2rem' }}>⚠️</span>
              </div>

              <h3 style={{ fontSize: '1.4rem', fontWeight: 'bold', margin: 0, color: 'var(--color-text)' }}>
                上傳檔案警告
              </h3>

              <p style={{
                fontSize: '1rem',
                color: '#047acfb9',
                margin: 0,
                lineHeight: 1.6
              }}>
                {warningMessage}
              </p>

              <div style={{ width: '100%', display: 'flex', justifyContent: 'center', marginTop: '0.5rem' }}>
                <button
                  onClick={() => setWarningMessage('')}
                  className="btn-primary"
                  style={{
                    padding: '0.75rem 2.5rem',
                    borderRadius: '0.75rem',
                    fontWeight: 'bold',
                    fontSize: '0.95rem',
                    border: 'none',
                    cursor: 'pointer',
                    width: '100%',
                    background: 'var(--color-primary)'
                  }}
                >
                  我知道了，重新上傳
                </button>
              </div>
            </div>
          </div>
        )
      }

      {/* --- Definition Modal --- */}
      {
        isModalOpen && (
          <div style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'var(--color-surface)',
            backdropFilter: 'blur(1px)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            zIndex: 9999,
            animation: 'fadeIn 0.2s ease-out',
            width: '130%'
          }}>
            <div className="glass-panel" style={{
              width: '90%',
              maxWidth: '500px',
              background: 'rgba(204, 217, 217, 0.95)',
              border: '1px solid var(--color-border)',
              borderRadius: '1.25rem',
              padding: '2rem',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.3), 0 10px 10px -5px rgba(0, 0, 0, 0.3)',
              display: 'flex',
              flexDirection: 'column',
              gap: '1.25rem',
              position: 'relative'
            }}>
              <button
                onClick={() => setIsModalOpen(false)}
                style={{
                  position: 'absolute',
                  top: '1.25rem',
                  right: '1.25rem',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--color-text-muted)',
                  cursor: 'pointer'
                }}
              >
                <X size={20} />
              </button>

              <h3 style={{ fontSize: '1.3rem', fontWeight: 'bold', borderBottom: '1px solid var(--color-border)', paddingBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                {modalMode === 'view' ? '📖 ' : modalMode === 'edit' ? '✍️ ' : '➕ '}
                {modalMode === 'view' ? '定義說明' : modalMode === 'edit' ? '修改分類標籤' : `新增${modalData.type}`}
              </h3>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 'bold', color: 'var(--color-text-muted)', marginBottom: '0.4rem' }}>
                    分類標籤名稱
                  </label>
                  {modalMode === 'view' ? (
                    <div style={{ padding: '0.6rem 0.8rem', borderRadius: '0.5rem', background: 'rgba(255,255,255,0.2)', border: '1px solid var(--color-border)', fontSize: '0.95rem', fontWeight: '500' }}>
                      {modalData.name}
                    </div>
                  ) : (
                    <input
                      type="text"
                      value={tempName}
                      onChange={(e) => setTempName(e.target.value)}
                      placeholder="請輸入名稱"
                      style={{
                        width: '100%',
                        padding: '0.6rem 0.8rem',
                        borderRadius: '0.5rem',
                        border: '1px solid var(--color-border)',
                        background: 'rgba(255,255,255,0.4)',
                        color: 'var(--color-text)',
                        outline: 'none',
                        fontSize: '0.95rem'
                      }}
                    />
                  )}
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 'bold', color: 'var(--color-text-muted)', marginBottom: '0.4rem' }}>
                    定義說明 (約 60 字繁中)
                  </label>
                  {modalMode === 'view' ? (
                    <div style={{
                      padding: '0.8rem 1rem',
                      borderRadius: '0.5rem',
                      background: 'rgba(255,255,255,0.2)',
                      border: '1px solid var(--color-border)',
                      fontSize: '0.95rem',
                      lineHeight: '1.6',
                      minHeight: '100px',
                      whiteSpace: 'pre-wrap'
                    }}>
                      {tempDef || '尚無定義說明。'}
                    </div>
                  ) : (
                    <textarea
                      rows={4}
                      value={tempDef}
                      onChange={(e) => setTempDef(e.target.value)}
                      placeholder="請輸入該分類標籤的繁體中文定義說明 (約 60 字)..."
                      style={{
                        width: '100%',
                        padding: '0.6rem 0.8rem',
                        borderRadius: '0.5rem',
                        border: '1px solid var(--color-border)',
                        background: 'rgba(255,255,255,0.4)',
                        color: 'var(--color-text)',
                        outline: 'none',
                        fontSize: '0.95rem',
                        resize: 'none',
                        lineHeight: '1.5'
                      }}
                    />
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '0.75rem' }}>
                {modalMode === 'view' ? (
                  <>
                    <button
                      onClick={() => {
                        setModalMode('edit');
                      }}
                      className="btn-secondary"
                      style={{ padding: '0.5rem 1.25rem', borderRadius: '0.5rem' }}
                    >
                      編輯
                    </button>
                    <button
                      onClick={() => setIsModalOpen(false)}
                      className="btn-primary"
                      style={{ padding: '0.5rem 1.25rem', borderRadius: '0.5rem' }}
                    >
                      關閉
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      onClick={() => setIsModalOpen(false)}
                      className="btn-secondary"
                      style={{ padding: '0.5rem 1.25rem', borderRadius: '0.5rem' }}
                    >
                      取消
                    </button>
                    <button
                      onClick={handleSaveModal}
                      className="btn-primary"
                      style={{ padding: '0.5rem 1.25rem', borderRadius: '0.5rem' }}
                    >
                      儲存
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )
      }
      <ColumnSelectionModal
        isOpen={isColumnModalOpen}
        onClose={() => setIsColumnModalOpen(false)}
        onConfirm={handleConfirmColumnSelection}
        columnData={columnModalData}
      />
      <ClassificationSettingsModal
        isOpen={isClassificationModalOpen}
        onClose={() => setIsClassificationModalOpen(false)}
        onConfirm={handleConfirmClassificationSettings}
        currentConfig={config}
      />
      <PublicationConflictModal
        isOpen={isConflictModalOpen}
        data={publicationConflictData}
        onConfirm={handleConfirmPublicationConflicts}
        onCancel={handleCancelPublicationConflicts}
        isDark={treeTheme === 'dark'}
      />
    </div >
  );
};

export default MindMapTab;
