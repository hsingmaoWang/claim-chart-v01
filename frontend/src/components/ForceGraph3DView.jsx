import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import ForceGraph3D from 'react-force-graph-3d';
import * as THREE from 'three';
import SpriteText from 'three-spritetext';
import {
  Layers, Search, X, RotateCcw, Eye, EyeOff, Sparkles,
  FileText, ArrowRight, Compass, Focus, Maximize, Minimize, Sun, Moon,
  Filter, CheckSquare, Square, AlertTriangle, ChevronRight, ChevronDown, Minus
} from 'lucide-react';
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  buildForceGraphData,
  applyGraphThemeColors,
  summarizePatentGroups,
  filterPatentsByGroups
} from '../utils/graphUtils';

// 3D 圖譜節點數量分級門檻
const LABEL_OFF_THRESHOLD = 400;      // > 400 節點：預設關閉常駐標題 (效能保護)
const LOW_POLY_THRESHOLD = 600;       // > 600 節點：簡化球體細分數與非焦點光暈
const GROUP_GATE_THRESHOLD = 800;     // > 800 節點：預設顯示群組勾選啟動畫面
const RECOMMENDED_MAX_NODES = 800;

const SortableHierarchyItem = ({ id, name, theme, isColoringTarget, onSelectColoring }) => {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id });
  const isDark = theme === 'dark';
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    padding: '0.5rem 0.85rem',
    margin: '0.75rem 0',
    background: isColoringTarget
      ? (isDark ? 'linear-gradient(135deg, rgba(245, 158, 11, 0.9), rgba(217, 119, 6, 0.92))' : 'linear-gradient(135deg, #f59e0b, #d97706)')
      : (isDark ? 'rgba(14, 165, 233, 0.22)' : '#2c98ceff'),
    color: '#ffffff',
    borderRadius: '0.5rem',
    cursor: 'pointer',
    userSelect: 'none',
    boxShadow: isColoringTarget
      ? '0 4px 12px rgba(245, 158, 11, 0.35)'
      : '0 3px 8px rgba(0, 0, 0, 0.2)',
    border: isColoringTarget
      ? '1.5px solid #fde68a'
      : '1px solid rgba(56, 189, 248, 0.4)',
    fontWeight: '600',
    fontSize: '0.9rem',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    textAlign: 'center',
    position: 'relative'
  };
  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={() => onSelectColoring && onSelectColoring(id)}
      title="點擊設為群組Node著色依據；拖曳可調整語意權重順序"
    >
      {isColoringTarget && (
        <span style={{
          position: 'absolute',
          left: '0.55rem',
          fontSize: '0.65rem',
          fontWeight: '700',
          padding: '1px 5px',
          borderRadius: '999px',
          background: 'rgba(255, 255, 255, 0.24)',
          color: '#ffffff'
        }}>
          Node
        </span>
      )}
      <span>{name}</span>
      <span style={{ position: 'absolute', right: '0.75rem', fontSize: '0.72rem', opacity: 0.65, cursor: 'grab' }}>::</span>
    </div>
  );
};

const ForceGraph3DView = ({
  treeData,
  levelHierarchy,
  setLevelHierarchy,
  showOtherCategories = true,
  setShowOtherCategories,
  onCaptureReady,
  authState,
  theme = 'light',
  setTheme
}) => {
  const isDark = theme === 'dark';
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;
  const containerRef = useRef(null);
  const canvasWrapperRef = useRef(null);
  const fgRef = useRef(null);
  const preFullscreenDimsRef = useRef({ width: 900, height: 680 });
  const wasFullscreenRef = useRef(false);

  const [dims, setDims] = useState({ width: 900, height: 680 });
  const [hoverNode, setHoverNode] = useState(null);
  const [selectedNode, setSelectedNode] = useState(null);
  const [showLabels, setShowLabels] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeGroupFilter, setActiveGroupFilter] = useState(null);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isFallbackFullscreen, setIsFallbackFullscreen] = useState(false);

  const isFullscreen = isNativeFullscreen || isFallbackFullscreen;

  // 監聽原生全螢幕狀態變化 (支援 ESC 鍵退出同步)
  useEffect(() => {
    const handleFsChange = () => {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      const nowNativeFs = Boolean(fsEl && fsEl === containerRef.current);
      if (!nowNativeFs && wasFullscreenRef.current) {
        // 退出全螢幕瞬間立即還原進入前尺寸，避免舊 canvas 尺寸撐住容器造成漸進式縮小
        setDims(preFullscreenDimsRef.current);
      }
      setIsNativeFullscreen(nowNativeFs);
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
    };
  }, []);

  // 當退出全螢幕 (包含原生 ESC 或 CSS 滿版模式) 時，同步還原並校正尺寸
  useEffect(() => {
    if (wasFullscreenRef.current && !isFullscreen) {
      setDims(preFullscreenDimsRef.current);
      const rafId = requestAnimationFrame(() => {
        const el = canvasWrapperRef.current;
        if (el) {
          const rect = el.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            setDims({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
          }
        }
        if (fgRef.current && !selectedNode) {
          fgRef.current.zoomToFit(350, 45);
        }
      });
      wasFullscreenRef.current = false;
      return () => cancelAnimationFrame(rafId);
    }
    wasFullscreenRef.current = isFullscreen;
  }, [isFullscreen, selectedNode]);

  // 切換全螢幕模式 (優先使用原生 Fullscreen API，失敗時降級為 CSS 滿版模式)
  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;

    if (isFullscreen) {
      // 退出前先將 dims 立即復原為進入全螢幕前尺寸
      setDims(preFullscreenDimsRef.current);
      if (isNativeFullscreen) {
        try {
          if (document.exitFullscreen) await document.exitFullscreen();
          else if (document.webkitExitFullscreen) await document.webkitExitFullscreen();
        } catch (err) {
          console.warn('Exit fullscreen error:', err);
        }
      }
      setIsFallbackFullscreen(false);
    } else {
      // 進入全螢幕前記錄目前原始容器尺寸
      const wrapper = canvasWrapperRef.current;
      if (wrapper) {
        const rect = wrapper.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          preFullscreenDimsRef.current = {
            width: Math.floor(rect.width),
            height: Math.floor(rect.height)
          };
        }
      } else {
        preFullscreenDimsRef.current = dims;
      }

      try {
        if (el.requestFullscreen) {
          await el.requestFullscreen();
        } else if (el.webkitRequestFullscreen) {
          await el.webkitRequestFullscreen();
        } else {
          setIsFallbackFullscreen(true);
        }
      } catch (err) {
        console.warn('Fullscreen API blocked, using fallback CSS fullscreen:', err);
        setIsFallbackFullscreen(true);
      }
    }
  }, [isFullscreen, isNativeFullscreen, dims]);

  // 監測容器尺寸變化，使 3D Canvas 自動適應視窗
  useEffect(() => {
    const el = canvasWrapperRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setDims({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 萃取專利清單
  const rawPatents = useMemo(() => {
    if (!treeData) return [];
    if (Array.isArray(treeData.patents)) return treeData.patents;
    for (const key in treeData) {
      if (Array.isArray(treeData[key])) return treeData[key];
    }
    return [];
  }, [treeData]);

  // 群組著色依據 (預設為 3D 圖譜階層順序第一層，使用者可點擊左側欄位變更)
  const [coloringLevelKey, setColoringLevelKey] = useState(() => levelHierarchy?.[0]?.key || '應用領域');

  // 當階層順序清單更換且不含當前鍵值時，回退第一層
  const activeColoringLevelKey = useMemo(() => {
    if (levelHierarchy && levelHierarchy.some(l => l.key === coloringLevelKey)) {
      return coloringLevelKey;
    }
    return levelHierarchy?.[0]?.key || '應用領域';
  }, [levelHierarchy, coloringLevelKey]);

  // DnD 感測器：拖曳超過 6px 才啟動排序，避免干擾點擊切換著色依據
  const dndSensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 }
    })
  );

  // 快速統計群組分佈 (O(N)，不依賴 theme，切換日/夜模式不重算；若非第一層著色則帶出前置階層樹狀筆數)
  const baseGroupSummary = useMemo(() => {
    return summarizePatentGroups(rawPatents, levelHierarchy, {
      theme: isDarkRef.current ? 'dark' : 'light',
      showOtherCategories,
      coloringLevelKey: activeColoringLevelKey
    });
  }, [rawPatents, levelHierarchy, showOtherCategories, activeColoringLevelKey]);

  const groupIndexMap = useMemo(() => {
    return new Map(baseGroupSummary.groups.map(g => [g.name, g.groupIndex]));
  }, [baseGroupSummary]);

  const groupSummary = useMemo(() => {
    const themed = applyGraphThemeColors({ nodes: [], links: [], groups: baseGroupSummary.groups }, theme);
    return {
      ...baseGroupSummary,
      groups: themed.groups
    };
  }, [baseGroupSummary, theme]);

  const isLargeDataset = rawPatents.length > GROUP_GATE_THRESHOLD;

  // 群組勾選狀態：null 代表尚未確認篩選 (超過 800 節點時先呈現選擇畫面)；'ALL' 代表繪製全部；Set 代表指定 Leaf Keys
  const [confirmedSelection, setConfirmedSelection] = useState(null);
  const [draftSelectedGroups, setDraftSelectedGroups] = useState(() => new Set());
  const [expandedGatePaths, setExpandedGatePaths] = useState(() => new Set());
  const [isGroupGateOpen, setIsGroupGateOpen] = useState(false);

  // 當資料集或著色依據異動時，初始化群組選擇與預設常駐標題狀態
  useEffect(() => {
    const preselected = new Set();
    if (rawPatents.length > GROUP_GATE_THRESHOLD) {
      let acc = 0;
      for (const g of groupSummary.groups) {
        if (acc === 0 || acc + g.count <= 500) {
          (g.leafKeys || [g.pathKey]).forEach(k => preselected.add(k));
          acc += g.count;
        }
      }
      setConfirmedSelection(null);
      setIsGroupGateOpen(true);
    } else {
      // <= 800 筆：預設全部預選，可直接繪製，亦可開啟「群組篩選」進行微調
      (groupSummary.allLeafKeys || []).forEach(k => preselected.add(k));
      setConfirmedSelection('ALL');
      setIsGroupGateOpen(false);
    }
    setDraftSelectedGroups(preselected);
    setExpandedGatePaths(new Set());
    setSelectedNode(null);
    setActiveGroupFilter(null);
  }, [rawPatents, groupSummary.primaryLevelKey, showOtherCategories]);

  // 實際送入 3D 圖譜計算的專利子集
  const activePatentsForGraph = useMemo(() => {
    if (isLargeDataset && confirmedSelection === null) {
      return [];
    }
    if (confirmedSelection === 'ALL') {
      return rawPatents;
    }
    if (confirmedSelection === null) {
      return [];
    }
    return filterPatentsByGroups(
      rawPatents,
      levelHierarchy,
      confirmedSelection,
      showOtherCategories,
      activeColoringLevelKey
    );
  }, [rawPatents, levelHierarchy, showOtherCategories, isLargeDataset, confirmedSelection, activeColoringLevelKey]);

  const activeNodeCount = activePatentsForGraph.length;
  const isPerfModeLabelsOff = activeNodeCount > LABEL_OFF_THRESHOLD;
  const isLowPolyMode = activeNodeCount > LOW_POLY_THRESHOLD;

  // 401 ~ 800 節點（或強制繪製 > 400）：預設自動關閉常駐標題以維持 60 FPS；<= 400 則預設開啟
  useEffect(() => {
    if (activeNodeCount > 0) {
      setShowLabels(activeNodeCount <= LABEL_OFF_THRESHOLD);
    }
  }, [activeNodeCount]);

  // 建構基礎 3D 圖譜拓撲 (Nodes, Groups, Links) — 參考位址在日/夜切換時保持不變，不重跑 warmupTicks
  const baseGraphData = useMemo(() => {
    if (activePatentsForGraph.length === 0) {
      return { nodes: [], links: [], groups: [] };
    }
    // 沿用全體群組統計的固定 groupIndex，確保篩選部分群組後節點與左側圖例顏色與選擇畫面完全一致
    return buildForceGraphData(activePatentsForGraph, levelHierarchy, {
      theme: isDarkRef.current ? 'dark' : 'light',
      showOtherCategories,
      minScorePct: 18,
      maxLinksPerNode: 6,
      groupIndexMap,
      coloringLevelKey: activeColoringLevelKey
    });
  }, [activePatentsForGraph, levelHierarchy, showOtherCategories, groupIndexMap, activeColoringLevelKey]);

  // 依主題快速套用群組與節點顏色 (僅更新 node.color 與圖例陣列，不改變 baseGraphData 參考位址)
  const themedGroups = useMemo(() => {
    return applyGraphThemeColors(baseGraphData, theme).groups;
  }, [baseGraphData, theme]);

  const graphData = baseGraphData;

  // 依關鍵字與群組篩選計算搜尋結果
  const matchedSearchNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return graphData.nodes
      .filter(n =>
        n.title.toLowerCase().includes(q) ||
        n.pubNo.toLowerCase().includes(q) ||
        n.group.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [graphData.nodes, searchQuery]);

  // 計算當前高亮節點與連線集合 (懸停優先，若無懸停則看已點擊節點或群組篩選)
  const activeFocusNode = hoverNode || selectedNode;

  const { highlightNodes, highlightLinks } = useMemo(() => {
    const hNodes = new Set();
    const hLinks = new Set();

    if (activeFocusNode) {
      hNodes.add(activeFocusNode.id);
      graphData.links.forEach((link) => {
        const sId = typeof link.source === 'object' ? link.source.id : link.source;
        const tId = typeof link.target === 'object' ? link.target.id : link.target;
        if (sId === activeFocusNode.id) {
          hNodes.add(tId);
          hLinks.add(link);
        } else if (tId === activeFocusNode.id) {
          hNodes.add(sId);
          hLinks.add(link);
        }
      });
    } else if (activeGroupFilter) {
      graphData.nodes.forEach((n) => {
        if (n.group === activeGroupFilter) hNodes.add(n.id);
      });
      graphData.links.forEach((link) => {
        const sId = typeof link.source === 'object' ? link.source.id : link.source;
        const tId = typeof link.target === 'object' ? link.target.id : link.target;
        if (hNodes.has(sId) && hNodes.has(tId)) {
          hLinks.add(link);
        }
      });
    }

    return { highlightNodes: hNodes, highlightLinks: hLinks };
  }, [activeFocusNode, activeGroupFilter, graphData]);

  // 計算右側滑出面板所需之「相關專利／主題關聯度分數列表」
  const relatedNodesList = useMemo(() => {
    if (!selectedNode) return [];
    const nodeById = new Map(graphData.nodes.map(n => [n.id, n]));
    const related = [];

    graphData.links.forEach((link) => {
      const sId = typeof link.source === 'object' ? link.source.id : link.source;
      const tId = typeof link.target === 'object' ? link.target.id : link.target;
      let otherId = null;
      if (sId === selectedNode.id) otherId = tId;
      else if (tId === selectedNode.id) otherId = sId;

      if (otherId) {
        const otherNode = nodeById.get(otherId);
        if (otherNode) {
          related.push({
            node: otherNode,
            scorePct: link.scorePct,
            sharedTopics: link.sharedTopics || []
          });
        }
      }
    });

    related.sort((a, b) => b.scorePct - a.scorePct);
    return related;
  }, [selectedNode, graphData]);

  // 平滑移動鏡頭聚焦至指定節點
  const focusCameraOnNode = useCallback((node) => {
    if (!node || !fgRef.current) return;
    const distance = 115;
    const x = node.x || 0;
    const y = node.y || 0;
    const z = node.z || 0;
    const hypot = Math.hypot(x, y, z) || 1;
    const distRatio = 1 + distance / hypot;

    fgRef.current.cameraPosition(
      { x: x * distRatio, y: y * distRatio, z: z * distRatio },
      { x, y, z },
      900
    );
  }, []);

  const stopIntroRotationRef = useRef(null);

  const handleNodeClick = useCallback((node) => {
    if (!node) return;
    if (stopIntroRotationRef.current) {
      stopIntroRotationRef.current();
    }
    setSelectedNode(node);
    focusCameraOnNode(node);
  }, [focusCameraOnNode]);

  const handleResetCamera = useCallback(() => {
    if (!fgRef.current) return;
    if (stopIntroRotationRef.current) {
      stopIntroRotationRef.current();
    }
    fgRef.current.zoomToFit(700, 40);
  }, []);

  // 當 graphData 首次載入或切換階層後自動適配視野，並執行 4 秒平滑減速水平旋轉動畫
  useEffect(() => {
    if (graphData.nodes.length === 0) return;

    let rafId = null;
    let controls = null;
    let isStopped = false;

    const stopIntroRotation = () => {
      if (isStopped) return;
      isStopped = true;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (controls) {
        controls.autoRotate = false;
        controls.autoRotateSpeed = 0;
        controls.removeEventListener('start', stopIntroRotation);
      }
    };
    stopIntroRotationRef.current = stopIntroRotation;

    const fitTimer = setTimeout(() => {
      if (fgRef.current && graphData.nodes.length > 0) {
        fgRef.current.zoomToFit(700, 45);
      }
    }, 500);

    const startRotateTimer = setTimeout(() => {
      if (!fgRef.current || isStopped) return;
      controls = typeof fgRef.current.controls === 'function' ? fgRef.current.controls() : null;
      if (!controls) return;

      const initialSpeed = 2.6;
      const durationMs = 4000;
      const startTime = performance.now();

      controls.autoRotate = true;
      controls.autoRotateSpeed = initialSpeed;
      controls.addEventListener('start', stopIntroRotation);

      const animateDecel = (now) => {
        if (isStopped) return;
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / durationMs);
        // 平滑減速曲線 (由轉動慢慢減速到完全靜止)
        const factor = Math.pow(1 - progress, 2.2);
        controls.autoRotateSpeed = initialSpeed * factor;

        if (progress < 1) {
          rafId = requestAnimationFrame(animateDecel);
        } else {
          stopIntroRotation();
        }
      };

      rafId = requestAnimationFrame(animateDecel);
    }, 150);

    return () => {
      clearTimeout(fitTimer);
      clearTimeout(startRotateTimer);
      stopIntroRotation();
      if (stopIntroRotationRef.current === stopIntroRotation) {
        stopIntroRotationRef.current = null;
      }
    };
  }, [graphData.nodes.length, levelHierarchy]);

  // 左側階層拖曳結束處理
  const handleDragEnd = (event) => {
    const { active, over } = event;
    if (active && over && active.id !== over.id && setLevelHierarchy) {
      setLevelHierarchy((items) => {
        const oldIdx = items.findIndex((i) => i.id === active.id);
        const newIdx = items.findIndex((i) => i.id === over.id);
        return arrayMove(items, oldIdx, newIdx);
      });
    }
  };

  // PNG 截圖下載功能：直接從 WebGL Canvas 擷取合成，避免 html2canvas 複製頁面導致網頁底圖閃失與 WebGL 空白
  const captureImage = useCallback(async () => {
    const wrapper = canvasWrapperRef.current;
    if (!wrapper) return;
    try {
      const webglCanvas = wrapper.querySelector('canvas');
      if (!webglCanvas) return;

      // 強制 Three.js 立即繪製最新一幀，確保緩衝區內容完整
      if (fgRef.current && typeof fgRef.current.renderer === 'function') {
        const renderer = fgRef.current.renderer();
        const scene = typeof fgRef.current.scene === 'function' ? fgRef.current.scene() : null;
        const camera = typeof fgRef.current.camera === 'function' ? fgRef.current.camera() : null;
        if (renderer && scene && camera) {
          renderer.render(scene, camera);
        }
      }

      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = webglCanvas.width || dims.width * 2;
      exportCanvas.height = webglCanvas.height || dims.height * 2;
      const ctx = exportCanvas.getContext('2d');
      ctx.fillStyle = isDark ? '#050816' : '#f8fafc';
      ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
      ctx.drawImage(webglCanvas, 0, 0, exportCanvas.width, exportCanvas.height);

      const dataUrl = exportCanvas.toDataURL('image/png');
      const now = new Date();
      const timestamp = now.toISOString().replace(/[-:.]/g, '').replace('T', '_').slice(0, 15);
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `patent_3d_knowledge_graph_${timestamp}.png`;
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
        }).catch((err) => console.error('Failed to log PNG download', err));
      }
    } catch (err) {
      console.error('Failed to capture 3D graph image', err);
    }
  }, [isDark, authState, dims]);

  useEffect(() => {
    if (onCaptureReady) {
      onCaptureReady(() => captureImage);
    }
  }, [onCaptureReady, captureImage]);

  // 共用單位球體幾何 (依節點量自動調整細分數：一般 14x14，> 600 節點降載為 10x10)
  const sharedSphereGeoStandard = useMemo(() => new THREE.SphereGeometry(1, 14, 14), []);
  const sharedSphereGeoLowPoly = useMemo(() => new THREE.SphereGeometry(1, 10, 10), []);
  const sharedSphereGeo = isLowPolyMode ? sharedSphereGeoLowPoly : sharedSphereGeoStandard;

  // 日間模式節點霓虹光暈共用貼圖 (僅建立一次，透過 SpriteMaterial color 著色)
  const glowTexture = useMemo(() => {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const half = size / 2;
    const grad = ctx.createRadialGradient(half, half, half * 0.15, half, half, half);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    grad.addColorStop(0.38, 'rgba(255, 255, 255, 0.55)');
    grad.addColorStop(0.7, 'rgba(255, 255, 255, 0.18)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }, []);

  // 節點 3D 物件渲染：僅在資料或標籤開關變更時建立，不依賴 isDark 或 hoverNode，避免切換主題或懸停時整張圖重建
  const nodeThreeObject = useCallback((node) => {
    const darkNow = isDarkRef.current;
    const group = new THREE.Group();
    const baseRadius = Math.max(3.2, Math.sqrt(node.val || 4) * 1.65);
    const nodeHex = node.color || (darkNow ? '#00f5ff' : '#0284c7');
    const baseColor = new THREE.Color(nodeHex);
    const brighterNeonColor = baseColor.clone().lerp(new THREE.Color('#ffffff'), 0.28);

    const material = new THREE.MeshLambertMaterial({
      color: nodeHex,
      transparent: true,
      opacity: 0.96,
      emissive: darkNow ? baseColor : brighterNeonColor,
      emissiveIntensity: darkNow ? 0.42 : 0.28
    });
    const sphere = new THREE.Mesh(sharedSphereGeo, material);
    sphere.scale.setScalar(baseRadius);
    group.add(sphere);

    // 預先建立霓虹外光暈 (夜間先隱藏、日間顯示，切換主題無須重建 Sprite)
    const glowMat = new THREE.SpriteMaterial({
      map: glowTexture,
      color: brighterNeonColor,
      transparent: true,
      opacity: 0.65,
      depthWrite: false
    });
    const glowSprite = new THREE.Sprite(glowMat);
    const glowSize = baseRadius * 3.8;
    glowSprite.scale.set(glowSize, glowSize, 1);
    glowSprite.visible = !darkNow;
    group.add(glowSprite);

    let labelSprite = null;
    if (showLabels) {
      labelSprite = new SpriteText(node.floatingLabel || node.pubNo);
      labelSprite.fontSize = 48; // 降低單張 Canvas 貼圖解析度以大幅加速首次建立與 GPU 上傳
      labelSprite.color = darkNow ? '#f8fafc' : '#0f172a';
      labelSprite.textHeight = 2.9;
      labelSprite.fontFace = 'Inter, "Microsoft JhengHei", system-ui, sans-serif';
      labelSprite.fontWeight = '500';
      labelSprite.backgroundColor = darkNow
        ? 'rgba(15, 23, 42, 0.72)'
        : 'rgba(180, 236, 242, 0.72)';
      labelSprite.padding = 1.4;
      labelSprite.borderRadius = 2;
      labelSprite.position.set(0, baseRadius + 4.2, 0);
      group.add(labelSprite);
    }

    group.userData = {
      sphere,
      glowSprite,
      labelSprite,
      baseRadius,
      nodeHex
    };

    return group;
  }, [showLabels, glowTexture, sharedSphereGeo]);

  // 原地更新節點主題色彩、光暈與高亮/淡化狀態 (完全不重建 3D 幾何與物理佈局)
  useEffect(() => {
    const hasFilter = Boolean(activeFocusNode || activeGroupFilter);
    const targetBg = isDark ? 'rgba(15, 23, 42, 0.72)' : 'rgba(180, 236, 242, 0.72)';

    graphData.nodes.forEach((node) => {
      const obj = node.__threeObj;
      if (!obj || !obj.userData) return;
      const { sphere, glowSprite, labelSprite, baseRadius } = obj.userData;
      const isDimmed = hasFilter && !highlightNodes.has(node.id);
      const isSelected = Boolean(selectedNode && selectedNode.id === node.id);
      const effectiveRadius = isSelected ? baseRadius * 1.28 : baseRadius;

      const nodeHex = node.color || (isDark ? '#00f5ff' : '#0284c7');
      const baseColor = new THREE.Color(nodeHex);
      const brighterNeonColor = baseColor.clone().lerp(new THREE.Color('#ffffff'), 0.28);

      if (sphere) {
        sphere.scale.setScalar(effectiveRadius);
        if (sphere.material) {
          sphere.material.color.set(nodeHex);
          sphere.material.emissive.copy(isDark ? baseColor : brighterNeonColor);
          sphere.material.opacity = isDimmed ? 0.16 : 0.96;
          sphere.material.emissiveIntensity = isDark
            ? (isSelected ? 0.8 : (isDimmed ? 0.06 : 0.42))
            : (isSelected ? 0.55 : (isDimmed ? 0.04 : 0.28));
        }
      }

      if (glowSprite) {
        // > 600 節點效能保護模式：日間光暈僅在焦點/選中/相關節點時顯示，降低 WebGL Overdraw
        const showGlow = !isDark && (!isLowPolyMode || (hasFilter && (highlightNodes.has(node.id) || isSelected)));
        glowSprite.visible = showGlow;
        if (showGlow) {
          const glowSize = effectiveRadius * 3.8;
          glowSprite.scale.set(glowSize, glowSize, 1);
          if (glowSprite.material) {
            glowSprite.material.color.copy(brighterNeonColor);
            glowSprite.material.opacity = isDimmed ? 0.08 : (isSelected ? 0.92 : 0.65);
          }
        }
      }

      if (labelSprite) {
        labelSprite.visible = !isDimmed || isSelected;
        const targetColor = isDark
          ? (isSelected ? '#ffe600' : '#f8fafc')
          : (isSelected ? '#0369a1' : '#0f172a');
        if (labelSprite.color !== targetColor) {
          labelSprite.color = targetColor;
        }
        if (labelSprite.backgroundColor !== targetBg) {
          labelSprite.backgroundColor = targetBg;
        }
        const targetHeight = isSelected ? 3.8 : 2.9;
        if (labelSprite.textHeight !== targetHeight) {
          labelSprite.textHeight = targetHeight;
        }
      }
    });
  }, [graphData, themedGroups, activeFocusNode, activeGroupFilter, highlightNodes, selectedNode, isDark, isLowPolyMode]);

  // 關聯度進度條顏色輔助
  const getScoreBarColor = (pct) => {
    if (pct >= 70) return 'linear-gradient(90deg, #10b981, #34d399)';
    if (pct >= 45) return 'linear-gradient(90deg, #0ea5e9, #38bdf8)';
    return 'linear-gradient(90deg, #f59e0b, #fbbf24)';
  };

  return (
    <div
      ref={containerRef}
      style={{
        display: 'flex',
        width: isFallbackFullscreen ? '100vw' : '100%',
        minHeight: isFullscreen ? '100vh' : '80vh',
        height: isFullscreen ? '100vh' : '80vh',
        position: isFallbackFullscreen ? 'fixed' : 'relative',
        ...(isFallbackFullscreen ? { top: 0, left: 0, right: 0, bottom: 0, zIndex: 9999 } : {}),
        background: isDark ? '#050816' : '#f8fafc',
        overflow: 'hidden'
      }}
    >
      {/* 左側邊欄：心智圖階層順序控制 + 群組色塊圖例 */}
      <div
        style={{
          width: '260px',
          flexShrink: 0,
          padding: '1.15rem 1.15rem 4.5rem 1.15rem',
          borderRight: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.1)'}`,
          background: isDark ? 'rgba(39, 59, 104, 0.92)' : 'rgba(241, 245, 249, 0.95)',
          zIndex: 10,
          display: 'flex',
          flexDirection: 'column',
          gap: '0.9rem',
          overflowY: 'auto'
        }}
      >
        {/* 階層順序拖曳區 */}
        <div>
          <h3
            style={{
              fontSize: '0.95rem',
              fontWeight: '700',
              color: isDark ? '#f1f5f9' : '#0f172a',
              margin: '0 0 0.3rem 0',
              display: 'flex',
              alignItems: 'center',
              gap: '0.4rem'
            }}
          >
            <Layers size={16} color={isDark ? '#38bdf8' : '#0284c7'} /> 3D圖譜階層順序
          </h3>
          <p style={{ fontSize: '0.73rem', color: isDark ? '#94a3b8' : '#64748b', margin: '0 0 0.6rem 0', lineHeight: '1.4' }}>
            點選項目可切換群組Node著色依據；拖曳可調整語意權重順序。
          </p>

          <DndContext sensors={dndSensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={(levelHierarchy || []).map(l => l.id)} strategy={verticalListSortingStrategy}>
              {(levelHierarchy || []).map((lvl) => (
                <SortableHierarchyItem
                  key={lvl.id}
                  id={lvl.id}
                  name={lvl.name}
                  theme={theme}
                  isColoringTarget={lvl.key === activeColoringLevelKey}
                  onSelectColoring={() => setColoringLevelKey(lvl.key)}
                />
              ))}
            </SortableContext>
          </DndContext>
        </div>

        {/* 顯示其他分類切換 */}
        {setShowOtherCategories && (
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '0.8rem',
              color: isDark ? '#cbd5e1' : '#334155',
              cursor: 'pointer',
              padding: '0.45rem 0.6rem',
              borderRadius: '0.45rem',
              background: isDark ? 'rgba(30, 41, 59, 0.7)' : 'rgba(255, 255, 255, 0.8)',
              border: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : '#e2e8f0'}`
            }}
          >
            <span>包含「其他」分類</span>
            <input
              type="checkbox"
              checked={showOtherCategories}
              onChange={(e) => setShowOtherCategories(e.target.checked)}
              style={{ accentColor: '#0ea5e9', cursor: 'pointer' }}
            />
          </label>
        )}

        {/* 群組色盤圖例 (可點擊過濾特定群組) */}
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.45rem' }}>
            <span style={{ fontSize: '0.82rem', fontWeight: '700', color: isDark ? '#e2e8f0' : '#1e293b' }}>
              分類群組圖例 ({themedGroups.length})
            </span>
            {activeGroupFilter && (
              <button
                onClick={() => setActiveGroupFilter(null)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#0ea5e9',
                  fontSize: '0.72rem',
                  cursor: 'pointer',
                  padding: 0
                }}
              >
                顯示全部
              </button>
            )}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', overflowY: 'auto', paddingRight: '2px' }}>
            {themedGroups.map((grp) => {
              const isActive = activeGroupFilter === grp.name;
              return (
                <button
                  key={grp.name}
                  onClick={() => setActiveGroupFilter(isActive ? null : grp.name)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.45rem',
                    padding: '0.38rem 0.55rem',
                    borderRadius: '0.4rem',
                    border: `1px solid ${isActive ? grp.color : 'transparent'}`,
                    background: isActive
                      ? (isDark ? 'rgba(56, 189, 248, 0.14)' : 'rgba(14, 165, 233, 0.12)')
                      : (isDark ? 'rgba(30, 41, 59, 0.45)' : 'rgba(255, 255, 255, 0.65)'),
                    color: isDark ? '#e2e8f0' : '#1e293b',
                    fontSize: '0.78rem',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.15s'
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minWidth: 0 }}>
                    <span style={{
                      width: '10px',
                      height: '10px',
                      borderRadius: '50%',
                      background: grp.color,
                      flexShrink: 0,
                      boxShadow: `0 0 6px ${grp.color}88`
                    }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={grp.name}>
                      {grp.name}
                    </span>
                  </span>
                  <span style={{ fontSize: '0.72rem', opacity: 0.7, flexShrink: 0 }}>{grp.count}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 中央 3D 畫布區域 */}
      <div
        ref={canvasWrapperRef}
        style={{
          flex: 1,
          position: 'relative',
          minWidth: 0,
          minHeight: 0,
          height: isFullscreen ? '100vh' : '80vh',
          overflow: 'hidden'
        }}
      >
        {/* 左上角搜尋與控制列 */}
        <div
          style={{
            position: 'absolute',
            top: '1rem',
            left: '1rem',
            zIndex: 15,
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            flexWrap: 'wrap'
          }}
        >
          {/* 搜尋定位框 */}
          <div style={{ position: 'relative' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.4rem',
                background: isDark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.92)',
                backdropFilter: 'blur(8px)',
                border: `1px solid ${isDark ? 'rgba(56, 189, 248, 0.35)' : '#cbd5e1'}`,
                borderRadius: '0.5rem',
                padding: '0.35rem 0.65rem',
                boxShadow: '0 4px 12px rgba(0,0,0,0.12)'
              }}
            >
              <Search size={14} color={isDark ? '#38bdf8' : '#64748b'} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜尋專利標題或公開號..."
                style={{
                  background: 'transparent',
                  border: 'none',
                  outline: 'none',
                  color: isDark ? '#f8fafc' : '#0f172a',
                  fontSize: '0.82rem',
                  width: '180px'
                }}
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 0, color: '#94a3b8', display: 'flex' }}
                >
                  <X size={13} />
                </button>
              )}
            </div>

            {matchedSearchNodes.length > 0 && (
              <div
                style={{
                  position: 'absolute',
                  top: '100%',
                  left: 0,
                  marginTop: '0.35rem',
                  width: '300px',
                  maxHeight: '240px',
                  overflowY: 'auto',
                  background: isDark ? '#1e293b' : '#ffffff',
                  border: `1px solid ${isDark ? 'rgba(56, 189, 248, 0.35)' : '#cbd5e1'}`,
                  borderRadius: '0.5rem',
                  boxShadow: '0 10px 25px rgba(0,0,0,0.25)',
                  zIndex: 30
                }}
              >
                {matchedSearchNodes.map((n) => (
                  <button
                    key={n.id}
                    onClick={() => {
                      handleNodeClick(n);
                      setSearchQuery('');
                    }}
                    style={{
                      width: '100%',
                      padding: '0.5rem 0.75rem',
                      background: 'transparent',
                      border: 'none',
                      borderBottom: `1px solid ${isDark ? 'rgba(255,255,255,0.06)' : '#f1f5f9'}`,
                      color: isDark ? '#f1f5f9' : '#0f172a',
                      textAlign: 'left',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.15rem'
                    }}
                  >
                    <span style={{ fontSize: '0.78rem', fontWeight: '600', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {n.title}
                    </span>
                    <span style={{ fontSize: '0.7rem', color: n.color }}>
                      {n.pubNo} · {n.group}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 顯示/隱藏節點懸浮標題 */}
          <button
            onClick={() => setShowLabels(v => !v)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              padding: '0.4rem 0.75rem',
              borderRadius: '0.5rem',
              border: `1px solid ${isDark ? 'rgba(56, 189, 248, 0.35)' : '#cbd5e1'}`,
              background: isDark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.92)',
              color: isDark ? '#e2e8f0' : '#334155',
              fontSize: '0.8rem',
              fontWeight: '600',
              cursor: 'pointer',
              backdropFilter: 'blur(8px)',
              boxShadow: '0 4px 12px rgba(0,0,0,0.1)'
            }}
          >
            {showLabels ? <Eye size={14} color="#0ea5e9" /> : <EyeOff size={14} />}
            <span>{showLabels ? '隱藏標題' : '顯示標題'}</span>
          </button>

          {/* 重置視角 / 全覽 */}
          <button
            onClick={handleResetCamera}
            title="重置 3D 鏡頭至全覽視角"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              padding: '0.4rem 0.75rem',
              borderRadius: '0.5rem',
              border: `1px solid ${isDark ? 'rgba(0, 245, 255, 0.4)' : '#cbd5e1'}`,
              background: isDark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.92)',
              color: isDark ? '#e2e8f0' : '#334155',
              fontSize: '0.8rem',
              fontWeight: '600',
              cursor: 'pointer',
              backdropFilter: 'blur(8px)',
              boxShadow: '0 4px 12px rgba(0,0,0,0.1)'
            }}
          >
            <Focus size={14} />
            <span>全覽視角</span>
          </button>

          {/* 全螢幕切換按鈕 */}
          <button
            onClick={toggleFullscreen}
            title={isFullscreen ? '退出全螢幕 (ESC)' : '放大至全螢幕顯示'}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              padding: '0.4rem 0.75rem',
              borderRadius: '0.5rem',
              border: `1px solid ${isFullscreen ? '#00f5ff' : (isDark ? 'rgba(0, 245, 255, 0.4)' : '#cbd5e1')}`,
              background: isFullscreen
                ? (isDark ? 'rgba(14, 165, 233, 0.28)' : '#e0f2fe')
                : (isDark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.92)'),
              color: isFullscreen
                ? (isDark ? '#00f5ff' : '#0284c7')
                : (isDark ? '#e2e8f0' : '#334155'),
              fontSize: '0.8rem',
              fontWeight: '600',
              cursor: 'pointer',
              backdropFilter: 'blur(8px)',
              boxShadow: '0 4px 12px rgba(0,0,0,0.1)'
            }}
          >
            {isFullscreen ? <Minimize size={14} /> : <Maximize size={14} />}
            <span>{isFullscreen ? '退出全螢幕' : '全螢幕'}</span>
          </button>

          {/* 群組篩選按鈕 (常駐顯示，支援任何資料筆數與非第1層前置階層展開勾選) */}
          <button
            onClick={() => setIsGroupGateOpen(true)}
            title="選擇或依前置階層展開勾選要繪製的群組範圍"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              padding: '0.4rem 0.75rem',
              borderRadius: '0.5rem',
              border: `1px solid ${isDark ? 'rgba(251, 191, 36, 0.5)' : '#f59e0b'}`,
              background: isDark ? 'rgba(245, 158, 11, 0.16)' : 'rgba(254, 243, 199, 0.92)',
              color: isDark ? '#fbbf24' : '#b45309',
              fontSize: '0.8rem',
              fontWeight: '600',
              cursor: 'pointer',
              backdropFilter: 'blur(8px)',
              boxShadow: '0 4px 12px rgba(0,0,0,0.1)'
            }}
          >
            <Filter size={14} />
            <span>群組篩選 ({confirmedSelection === 'ALL' ? '全部' : `${activeNodeCount}筆`})</span>
          </button>
        </div>

        {/* 全螢幕狀態下：右上角顯示日／夜間模式切換按鈕 */}
        {isFullscreen && setTheme && (
          <div
            style={{
              position: 'absolute',
              top: '1rem',
              right: selectedNode ? '416px' : '1rem',
              zIndex: 20,
              background: isDark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.9)',
              backdropFilter: 'blur(8px)',
              padding: '3px',
              borderRadius: '2rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.2rem',
              border: `1px solid ${isDark ? 'rgba(0, 245, 255, 0.4)' : 'rgba(0, 0, 0, 0.12)'}`,
              boxShadow: '0 4px 15px rgba(0,0,0,0.2)',
              transition: 'right 0.28s cubic-bezier(0.16, 1, 0.3, 1)'
            }}
          >
            <button
              title="夜間模式"
              onClick={() => setTheme('dark')}
              style={{
                background: isDark ? '#0ea5e9' : 'transparent',
                border: 'none',
                color: isDark ? '#fcef7a' : '#64748b',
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
                background: !isDark ? '#0ea5e9' : 'transparent',
                border: 'none',
                color: !isDark ? '#fcef7a' : '#94a3b8',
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
        )}

        {/* 左下角操作提示與統計資訊 */}
        <div
          style={{
            position: 'absolute',
            bottom: '1rem',
            left: '1rem',
            zIndex: 15,
            padding: '0.45rem 0.85rem',
            borderRadius: '0.5rem',
            background: isDark ? 'rgba(15, 23, 42, 0.78)' : 'rgba(255, 255, 255, 0.88)',
            border: `1px solid ${isDark ? 'rgba(255,255,255,0.1)' : '#e2e8f0'}`,
            color: isDark ? '#94a3b8' : '#475569',
            fontSize: '0.75rem',
            backdropFilter: 'blur(6px)',
            pointerEvents: 'none'
          }}
        >
          <span>
            節點：{graphData.nodes.length} 件次專利 ｜ 語意連線：{graphData.links.length} 條
            {isPerfModeLabelsOff ? ' ｜ 已啟用效能保護模式' : ''}
            {' ｜ '}左鍵旋轉・滾輪縮放・右鍵平移・點擊節點聚焦&展開分析
          </span>
        </div>

        {/* > 800 節點：大數據量群組勾選啟動畫面 */}
        {isGroupGateOpen && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 22,
              background: isDark ? 'rgba(5, 8, 22, 0.88)' : 'rgba(241, 245, 249, 0.9)',
              backdropFilter: 'blur(10px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '1.5rem'
            }}
          >
            <div
              style={{
                width: '100%',
                maxWidth: '580px',
                maxHeight: '90%',
                background: isDark ? '#0f172a' : '#ffffff',
                border: `1px solid ${isDark ? 'rgba(56, 189, 248, 0.35)' : '#cbd5e1'}`,
                borderRadius: '1rem',
                boxShadow: '0 20px 50px rgba(0, 0, 0, 0.3)',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden'
              }}
            >
              {/* Header */}
              <div
                style={{
                  padding: '1.1rem 1.35rem',
                  borderBottom: `1px solid ${isDark ? 'rgba(255,255,255,0.1)' : '#e2e8f0'}`,
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  background: isDark ? 'rgba(30, 41, 59, 0.6)' : '#f8fafc'
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: isDark ? '#fbbf24' : '#d97706', fontWeight: '700', fontSize: '1rem' }}>
                    {isLargeDataset ? <AlertTriangle size={18} /> : <Filter size={18} color={isDark ? '#38bdf8' : '#0284c7'} />}
                    <span>
                      {isLargeDataset
                        ? `資料量較大 (${groupSummary.totalCount} 筆)：請選擇要繪製的群組`
                        : `群組篩選 (${groupSummary.totalCount} 筆)：依「${groupSummary.primaryLevelName}」著色分群`}
                    </span>
                  </div>
                  <p style={{ margin: '0.35rem 0 0 0', fontSize: '0.8rem', color: isDark ? '#94a3b8' : '#475569', lineHeight: '1.5' }}>
                    {groupSummary.precedingLevels && groupSummary.precedingLevels.length > 0
                      ? `目前著色依據為「${groupSummary.primaryLevelName}」，可點擊各群組展開前置階層（${groupSummary.precedingLevels.map(l => l.name).join(' → ')}）細分勾選；建議單次不超過 ${RECOMMENDED_MAX_NODES} 筆。`
                      : `為避免節點過多造成 WebGL 畫面卡頓，建議單次選取不超過 ${RECOMMENDED_MAX_NODES} 筆（以「${groupSummary.primaryLevelName}」分群）。`}
                  </p>
                </div>
                {confirmedSelection !== null && (
                  <button
                    onClick={() => setIsGroupGateOpen(false)}
                    title="返回目前圖譜"
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: isDark ? '#94a3b8' : '#64748b',
                      cursor: 'pointer',
                      padding: '0.2rem'
                    }}
                  >
                    <X size={18} />
                  </button>
                )}
              </div>

              {/* Quick actions */}
              {(() => {
                let draftCount = 0;
                draftSelectedGroups.forEach((k) => {
                  draftCount += (groupSummary.leafCountMap?.get(k) || 0);
                });
                const overRecommended = draftCount > RECOMMENDED_MAX_NODES;

                const toggleTreeKeys = (leafKeys, shouldSelect) => {
                  setDraftSelectedGroups((prev) => {
                    const next = new Set(prev);
                    leafKeys.forEach((k) => {
                      if (shouldSelect) next.add(k);
                      else next.delete(k);
                    });
                    return next;
                  });
                };

                const toggleExpandPath = (pathKey) => {
                  setExpandedGatePaths((prev) => {
                    const next = new Set(prev);
                    if (next.has(pathKey)) next.delete(pathKey);
                    else next.add(pathKey);
                    return next;
                  });
                };

                const renderGroupNode = (node, depth = 0, parentColor = null) => {
                  const nodeColor = node.color || parentColor || '#0ea5e9';
                  const leafKeys = node.leafKeys || [node.pathKey];
                  const selectedLeafCount = leafKeys.filter(k => draftSelectedGroups.has(k)).length;
                  const isAllChecked = leafKeys.length > 0 && selectedLeafCount === leafKeys.length;
                  const isPartial = selectedLeafCount > 0 && selectedLeafCount < leafKeys.length;
                  const hasChildren = Array.isArray(node.children) && node.children.length > 0;
                  const isExpanded = expandedGatePaths.has(node.pathKey);

                  return (
                    <div key={node.pathKey} style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: depth === 0 ? '0.55rem 0.75rem' : '0.42rem 0.65rem',
                          marginLeft: `${depth * 20}px`,
                          borderRadius: '0.5rem',
                          border: `1px solid ${(isAllChecked || isPartial) ? nodeColor : (isDark ? 'rgba(255,255,255,0.08)' : '#e2e8f0')}`,
                          background: (isAllChecked || isPartial)
                            ? (isDark ? 'rgba(56, 189, 248, 0.1)' : 'rgba(14, 165, 233, 0.06)')
                            : (isDark ? 'rgba(30, 41, 59, 0.45)' : '#f8fafc'),
                          color: isDark ? '#f1f5f9' : '#0f172a',
                          gap: '0.5rem'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minWidth: 0, flex: 1 }}>
                          {hasChildren ? (
                            <button
                              type="button"
                              onClick={() => toggleExpandPath(node.pathKey)}
                              title={isExpanded ? '收合前置階層' : '展開前置階層細分筆數'}
                              style={{
                                background: 'transparent',
                                border: 'none',
                                color: isDark ? '#94a3b8' : '#64748b',
                                cursor: 'pointer',
                                padding: '2px',
                                display: 'flex',
                                alignItems: 'center',
                                flexShrink: 0
                              }}
                            >
                              {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                            </button>
                          ) : (
                            depth > 0 && <span style={{ width: '20px', flexShrink: 0 }} />
                          )}

                          <button
                            type="button"
                            onClick={() => toggleTreeKeys(leafKeys, !isAllChecked)}
                            style={{
                              background: 'transparent',
                              border: 'none',
                              padding: 0,
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '0.5rem',
                              color: 'inherit',
                              minWidth: 0,
                              flex: 1,
                              textAlign: 'left'
                            }}
                          >
                            {isAllChecked ? (
                              <CheckSquare size={16} color={nodeColor} style={{ flexShrink: 0 }} />
                            ) : isPartial ? (
                              <span style={{
                                width: '16px',
                                height: '16px',
                                borderRadius: '3px',
                                background: nodeColor,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0
                              }}>
                                <Minus size={12} color="#ffffff" />
                              </span>
                            ) : (
                              <Square size={16} color={isDark ? '#64748b' : '#94a3b8'} style={{ flexShrink: 0 }} />
                            )}

                            {depth === 0 && (
                              <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: nodeColor, flexShrink: 0 }} />
                            )}

                            <span style={{
                              fontSize: depth === 0 ? '0.85rem' : '0.8rem',
                              fontWeight: depth === 0 ? '600' : '500',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap'
                            }}>
                              {depth > 0 && node.levelName ? `[${node.levelName}] ` : ''}{node.name}
                            </span>
                          </button>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
                          {hasChildren && (
                            <button
                              type="button"
                              onClick={() => toggleExpandPath(node.pathKey)}
                              style={{
                                background: isDark ? 'rgba(56, 189, 248, 0.14)' : '#e0f2fe',
                                border: 'none',
                                color: isDark ? '#38bdf8' : '#0369a1',
                                borderRadius: '4px',
                                padding: '2px 6px',
                                fontSize: '0.7rem',
                                fontWeight: '600',
                                cursor: 'pointer'
                              }}
                            >
                              {isExpanded ? '收合' : `展開 (${node.children.length})`}
                            </button>
                          )}
                          <span style={{ fontSize: '0.8rem', fontWeight: '700', color: isDark ? '#94a3b8' : '#64748b' }}>
                            {node.count} 筆
                          </span>
                        </div>
                      </div>

                      {hasChildren && isExpanded && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.32rem' }}>
                          {node.children.map(child => renderGroupNode(child, depth + 1, nodeColor))}
                        </div>
                      )}
                    </div>
                  );
                };

                return (
                  <>
                    <div
                      style={{
                        padding: '0.75rem 1.35rem',
                        borderBottom: `1px solid ${isDark ? 'rgba(255,255,255,0.06)' : '#f1f5f9'}`,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: '0.5rem'
                      }}
                    >
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <button
                          onClick={() => {
                            const next = new Set();
                            let acc = 0;
                            for (const g of groupSummary.groups) {
                              if (acc === 0 || acc + g.count <= 500) {
                                (g.leafKeys || [g.pathKey]).forEach(k => next.add(k));
                                acc += g.count;
                              }
                            }
                            setDraftSelectedGroups(next);
                          }}
                          style={{
                            padding: '0.3rem 0.65rem',
                            borderRadius: '0.4rem',
                            border: `1px solid ${isDark ? 'rgba(56,189,248,0.35)' : '#bae6fd'}`,
                            background: isDark ? 'rgba(14,165,233,0.15)' : '#e0f2fe',
                            color: isDark ? '#38bdf8' : '#0369a1',
                            fontSize: '0.75rem',
                            fontWeight: '600',
                            cursor: 'pointer'
                          }}
                        >
                          預選前幾大群組 (≤500)
                        </button>
                        <button
                          onClick={() => setDraftSelectedGroups(new Set(groupSummary.allLeafKeys || []))}
                          style={{
                            padding: '0.3rem 0.65rem',
                            borderRadius: '0.4rem',
                            border: `1px solid ${isDark ? 'rgba(255,255,255,0.15)' : '#cbd5e1'}`,
                            background: 'transparent',
                            color: isDark ? '#cbd5e1' : '#334155',
                            fontSize: '0.75rem',
                            cursor: 'pointer'
                          }}
                        >
                          全選
                        </button>
                        <button
                          onClick={() => setDraftSelectedGroups(new Set())}
                          style={{
                            padding: '0.3rem 0.65rem',
                            borderRadius: '0.4rem',
                            border: `1px solid ${isDark ? 'rgba(255,255,255,0.15)' : '#cbd5e1'}`,
                            background: 'transparent',
                            color: isDark ? '#cbd5e1' : '#334155',
                            fontSize: '0.75rem',
                            cursor: 'pointer'
                          }}
                        >
                          清除
                        </button>
                      </div>
                      <span
                        style={{
                          fontSize: '0.8rem',
                          fontWeight: '700',
                          color: overRecommended ? '#f59e0b' : (isDark ? '#34d399' : '#059669')
                        }}
                      >
                        已選取：{draftCount} / {groupSummary.totalCount} 筆
                      </span>
                    </div>

                    {/* Group Checkbox Tree List */}
                    <div style={{ flex: 1, overflowY: 'auto', padding: '0.85rem 1.35rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                      {groupSummary.groups.map((grp) => renderGroupNode(grp, 0, grp.color))}
                    </div>

                    {/* Footer Buttons */}
                    <div
                      style={{
                        padding: '0.9rem 1.35rem',
                        borderTop: `1px solid ${isDark ? 'rgba(255,255,255,0.1)' : '#e2e8f0'}`,
                        background: isDark ? 'rgba(30, 41, 59, 0.5)' : '#f8fafc',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: '0.6rem'
                      }}
                    >
                      <button
                        onClick={() => {
                          setConfirmedSelection('ALL');
                          setIsGroupGateOpen(false);
                          setSelectedNode(null);
                          setActiveGroupFilter(null);
                        }}
                        style={{
                          padding: '0.5rem 0.9rem',
                          borderRadius: '0.5rem',
                          border: `1px solid ${isDark ? 'rgba(245, 158, 11, 0.45)' : '#f59e0b'}`,
                          background: 'transparent',
                          color: isDark ? '#fbbf24' : '#b45309',
                          fontSize: '0.8rem',
                          fontWeight: '600',
                          cursor: 'pointer'
                        }}
                      >
                        強制繪製全部（效能保護模式）
                      </button>

                      <button
                        disabled={draftCount === 0}
                        onClick={() => {
                          setConfirmedSelection(new Set(draftSelectedGroups));
                          setIsGroupGateOpen(false);
                          setSelectedNode(null);
                          setActiveGroupFilter(null);
                        }}
                        style={{
                          padding: '0.55rem 1.25rem',
                          borderRadius: '0.5rem',
                          border: 'none',
                          background: draftCount === 0 ? '#64748b' : '#0ea5e9',
                          color: '#ffffff',
                          fontSize: '0.85rem',
                          fontWeight: '700',
                          cursor: draftCount === 0 ? 'not-allowed' : 'pointer',
                          boxShadow: draftCount === 0 ? 'none' : '0 4px 12px rgba(14, 165, 233, 0.35)'
                        }}
                      >
                        產生 3D 圖譜 ({draftCount} 筆)
                      </button>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        )}

        {/* 3D Force Graph 畫布 (絕對定位隔離尺寸，避免 WebGL Canvas 反向撐住 Flex 容器) */}
        <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
          {graphData.nodes.length > 0 ? (
            <ForceGraph3D
              ref={fgRef}
              width={dims.width}
              height={dims.height}
              graphData={graphData}
              backgroundColor={isDark ? '#050816' : '#cbfdffff'}
              rendererConfig={{ preserveDrawingBuffer: true, antialias: true }}
              nodeThreeObject={nodeThreeObject}
              nodeThreeObjectExtend={false}
              nodeLabel={(node) =>
                `<div style="padding:7px 11px;border-radius:7px;background:${isDark ? 'rgba(15,23,42,0.94)' : 'rgba(255,255,255,0.97)'};color:${isDark ? '#f8fafc' : '#0f172a'};font-size:12px;max-width:270px;line-height:1.45;border:1.5px solid ${node.color};box-shadow:${isDark ? '0 8px 20px rgba(0,0,0,0.45)' : '0 6px 18px rgba(15,23,42,0.16)'};">` +
                `<div style="font-weight:700;color:${node.color};margin-bottom:3px;">${node.pubNo} (${node.group})</div>` +
                `<div style="color:${isDark ? '#f1f5f9' : '#1e293b'};font-weight:500;">${node.title}</div>` +
                `</div>`
              }
              linkColor={(link) => {
                if (highlightLinks.has(link)) {
                  return isDark ? '#ffe600' : '#00b4ff';
                }
                if (activeFocusNode || activeGroupFilter) {
                  return isDark ? 'rgba(0, 245, 255, 0.08)' : 'rgba(14, 165, 233, 0.14)';
                }
                return isDark ? 'rgba(0, 245, 255, 0.42)' : 'rgba(14, 165, 233, 0.42)';
              }}
              linkWidth={(link) => (highlightLinks.has(link) ? 2.6 : (isDark ? 0.9 : 0.8))}
              linkOpacity={0.9}
              linkDirectionalParticles={(link) => (highlightLinks.has(link) ? 4 : 0)}
              linkDirectionalParticleWidth={2.6}
              linkDirectionalParticleSpeed={0.009}
              linkDirectionalParticleColor={() => (isDark ? '#00f5ff' : '#38bdf8')}
              onNodeHover={(node) => setHoverNode(node || null)}
              onNodeClick={handleNodeClick}
              onBackgroundClick={() => setSelectedNode(null)}
              warmupTicks={5}
              d3AlphaDecay={0.04}
              d3VelocityDecay={0.35}
            />
          ) : (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%', color: isDark ? '#94a3b8' : '#64748b' }}>
              尚無足夠專利資料可建立 3D 知識圖譜
            </div>
          )}
        </div>
      </div>

      {/* 右側滑出面板：專利內容摘要 & 關聯度分數進度條 */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          height: '100%',
          width: '400px',
          maxWidth: '90vw',
          background: isDark ? 'rgba(15, 23, 42, 0.96)' : 'rgba(255, 255, 255, 0.98)',
          backdropFilter: 'blur(12px)',
          borderLeft: `1px solid ${isDark ? 'rgba(56, 189, 248, 0.25)' : '#e2e8f0'}`,
          boxShadow: '-8px 0 30px rgba(0, 0, 0, 0.25)',
          zIndex: 25,
          transform: selectedNode ? 'translateX(0)' : 'translateX(105%)',
          transition: 'transform 0.28s cubic-bezier(0.16, 1, 0.3, 1)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden'
        }}
      >
        {selectedNode && (
          <>
            {/* 面板頂部標題列 */}
            <div
              style={{
                padding: '1rem 1.25rem',
                borderBottom: `1px solid ${isDark ? 'rgba(255,255,255,0.1)' : '#e2e8f0'}`,
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: '0.75rem',
                background: isDark ? 'rgba(30, 41, 59, 0.65)' : '#f8fafc'
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', marginBottom: '0.35rem', flexWrap: 'wrap' }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.3rem',
                      padding: '0.15rem 0.55rem',
                      borderRadius: '999px',
                      fontSize: '0.72rem',
                      fontWeight: '700',
                      background: `${selectedNode.color}22`,
                      color: selectedNode.color,
                      border: `1px solid ${selectedNode.color}55`
                    }}
                  >
                    <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: selectedNode.color }} />
                    {selectedNode.group}
                  </span>
                  <span style={{ fontSize: '0.78rem', fontWeight: '700', color: isDark ? '#38bdf8' : '#0284c7' }}>
                    {selectedNode.pubNo}
                  </span>
                </div>
                <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: '700', color: isDark ? '#f8fafc' : '#0f172a', lineHeight: '1.4' }}>
                  {selectedNode.title}
                </h3>
              </div>
              <button
                onClick={() => setSelectedNode(null)}
                title="關閉面板"
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: isDark ? '#94a3b8' : '#64748b',
                  cursor: 'pointer',
                  padding: '0.25rem',
                  borderRadius: '0.35rem',
                  flexShrink: 0
                }}
              >
                <X size={18} />
              </button>
            </div>

            {/* 面板內容滾動區 */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '1.1rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
              {/* 操作按鈕：重新聚焦鏡頭 */}
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button
                  onClick={() => focusCameraOnNode(selectedNode)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.35rem',
                    padding: '0.35rem 0.75rem',
                    borderRadius: '0.4rem',
                    border: 'none',
                    background: '#0ea5e9',
                    color: '#ffffff',
                    fontSize: '0.78rem',
                    fontWeight: '600',
                    cursor: 'pointer'
                  }}
                >
                  <Compass size={14} /> 鏡頭定位至此專利
                </button>
                {selectedNode.date && (
                  <span style={{
                    fontSize: '0.76rem',
                    padding: '0.35rem 0.65rem',
                    borderRadius: '0.4rem',
                    background: isDark ? 'rgba(30,41,59,0.8)' : '#f1f5f9',
                    color: isDark ? '#cbd5e1' : '#475569'
                  }}>
                    申請日：{selectedNode.date}
                  </span>
                )}
              </div>

              {/* 專利分類標籤 (依左側心智圖階層順序) */}
              {selectedNode.hierarchyTags.length > 0 && (
                <div>
                  <div style={{ fontSize: '0.78rem', fontWeight: '700', color: isDark ? '#94a3b8' : '#64748b', marginBottom: '0.45rem' }}>
                    📌 心智圖分類特徵
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                    {selectedNode.hierarchyTags.map((tag, idx) => (
                      <span
                        key={idx}
                        style={{
                          fontSize: '0.73rem',
                          padding: '0.2rem 0.55rem',
                          borderRadius: '0.35rem',
                          background: isDark ? 'rgba(56, 189, 248, 0.12)' : '#e0f2fe',
                          color: isDark ? '#7dd3fc' : '#0369a1',
                          border: `1px solid ${isDark ? 'rgba(56, 189, 248, 0.25)' : '#bae6fd'}`
                        }}
                      >
                        <strong>{tag.levelName}</strong>: {tag.value}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* 專利內容摘要區 */}
              <div
                style={{
                  padding: '0.9rem',
                  borderRadius: '0.6rem',
                  background: isDark ? 'rgba(30, 41, 59, 0.55)' : '#f8fafc',
                  border: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : '#e2e8f0'}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.6rem'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.84rem', fontWeight: '700', color: isDark ? '#f1f5f9' : '#0f172a' }}>
                  <FileText size={15} color="#0ea5e9" /> 專利內容摘要
                </div>
                <p style={{ margin: 0, fontSize: '0.82rem', color: isDark ? '#cbd5e1' : '#334155', lineHeight: '1.6' }}>
                  {selectedNode.summary}
                </p>
                {selectedNode.aiBrief && selectedNode.aiBrief !== selectedNode.summary && (
                  <p style={{ margin: 0, fontSize: '0.8rem', color: isDark ? '#94a3b8' : '#475569', lineHeight: '1.5' }}>
                    <strong style={{ color: isDark ? '#e2e8f0' : '#1e293b' }}>AI 技術簡述：</strong>{selectedNode.aiBrief}
                  </p>
                )}
                {selectedNode.techMeans && (
                  <p style={{ margin: 0, fontSize: '0.8rem', color: isDark ? '#94a3b8' : '#475569', lineHeight: '1.5' }}>
                    <strong style={{ color: isDark ? '#e2e8f0' : '#1e293b' }}>技術特徵手段：</strong>{selectedNode.techMeans}
                  </p>
                )}
                {selectedNode.techEffect && (
                  <p style={{ margin: 0, fontSize: '0.8rem', color: isDark ? '#94a3b8' : '#475569', lineHeight: '1.5' }}>
                    <strong style={{ color: isDark ? '#e2e8f0' : '#1e293b' }}>解決問題/效益：</strong>{selectedNode.techEffect}
                  </p>
                )}
                {selectedNode.assignee && (
                  <div style={{ fontSize: '0.75rem', color: isDark ? '#94a3b8' : '#64748b', marginTop: '0.2rem' }}>
                    專利權人：{selectedNode.assignee}
                  </div>
                )}
              </div>

              {/* 關聯主題／專利『關聯度分數』進度條 */}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.6rem' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.84rem', fontWeight: '700', color: isDark ? '#f1f5f9' : '#0f172a' }}>
                    <Sparkles size={15} color="#f59e0b" /> 相關主題關聯度分析 ({relatedNodesList.length})
                  </span>
                  <span style={{ fontSize: '0.72rem', color: isDark ? '#94a3b8' : '#64748b' }}>點擊項目可飛躍聚焦</span>
                </div>

                {relatedNodesList.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                    {relatedNodesList.map(({ node: relNode, scorePct, sharedTopics }) => (
                      <button
                        key={relNode.id}
                        onClick={() => handleNodeClick(relNode)}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          padding: '0.7rem 0.8rem',
                          borderRadius: '0.55rem',
                          background: isDark ? 'rgba(30, 41, 59, 0.5)' : '#ffffff',
                          border: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : '#e2e8f0'}`,
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '0.4rem',
                          transition: 'all 0.15s'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', width: '100%' }}>
                          <span style={{
                            fontSize: '0.8rem',
                            fontWeight: '600',
                            color: isDark ? '#f1f5f9' : '#0f172a',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            flex: 1
                          }}>
                            {relNode.title}
                          </span>
                          <span style={{
                            fontSize: '0.82rem',
                            fontWeight: '800',
                            color: scorePct >= 70 ? '#10b981' : (scorePct >= 45 ? '#0ea5e9' : '#f59e0b'),
                            flexShrink: 0
                          }}>
                            {scorePct}%
                          </span>
                        </div>

                        {/* 關聯度分數百分比進度條 */}
                        <div
                          style={{
                            width: '100%',
                            height: '6px',
                            borderRadius: '999px',
                            background: isDark ? 'rgba(255,255,255,0.1)' : '#e2e8f0',
                            overflow: 'hidden'
                          }}
                        >
                          <div
                            style={{
                              width: `${scorePct}%`,
                              height: '100%',
                              borderRadius: '999px',
                              background: getScoreBarColor(scorePct),
                              transition: 'width 0.35s ease'
                            }}
                          />
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.71rem', color: isDark ? '#94a3b8' : '#64748b', width: '100%' }}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '85%' }}>
                            {relNode.pubNo} {sharedTopics.length > 0 ? `· ${sharedTopics[0]}` : ''}
                          </span>
                          <ArrowRight size={12} />
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div style={{ fontSize: '0.8rem', color: isDark ? '#94a3b8' : '#64748b', padding: '0.75rem', textAlign: 'center', borderRadius: '0.5rem', border: `1px dashed ${isDark ? '#334155' : '#cbd5e1'}` }}>
                    此專利暫無超過門檻的強關聯主題
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default ForceGraph3DView;

