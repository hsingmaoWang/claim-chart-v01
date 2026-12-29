import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import html2canvas from 'html2canvas';
import { Download, Sun, Moon, Layers } from 'lucide-react';
import { DndContext, closestCenter } from '@dnd-kit/core';
import { SortableContext, arrayMove, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Transformer } from 'markmap-lib';
import { Markmap } from 'markmap-view';
import { mergePatentsByAppAndPub } from '../utils/patentUtils';

const transformer = new Transformer();

const SortableItem = ({ id, name }) => {
    const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id });
    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
        padding: '0.5rem 0.85rem',
        margin: '0.2rem 0',
        background: 'rgba(6, 182, 212, 0.8)',
        color: 'white',
        borderRadius: '0.5rem',
        cursor: 'grab',
        userSelect: 'none',
        boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.5)',
        border: '1px solid rgba(103, 232, 249, 0.5)',
        fontSize: '0.9rem',
        textAlign: 'center',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative'
    };
    return (
        <div ref={setNodeRef} style={style} {...attributes} {...listeners}>
            <span>{name}</span>
            <span style={{ position: 'absolute', right: '0.85rem', fontSize: '0.75rem', opacity: 0.6 }}>::</span>
        </div>
    );
};

const wrapTitle = (title, charsPerLine = 12) => {
    if (!title || title.length <= charsPerLine) return title;
    const lines = [];
    for (let i = 0; i < title.length; i += charsPerLine) {
        lines.push(title.slice(i, i + charsPerLine));
    }
    return lines.join('\n');
};

const buildTreeData = (patents, levels, title, showOtherCategories = true) => {
    const wrappedTitle = wrapTitle(title || '專利類別心智圖');
    const root = { name: wrappedTitle, children: [], patents: [], isRoot: true };
    if (!patents || !Array.isArray(patents)) return root;

    const addPatentToTree = (currentNode, patent, levelsIdx) => {
        // 不針對專利公開公告號合併去重，保留每筆資料列 (僅避免同一資料物件重複寫入同一節點)
        if (!currentNode.patents.includes(patent)) {
            currentNode.patents.push(patent);
        }

        if (levelsIdx >= levels.length) return;

        const levelKey = levels[levelsIdx].key;
        let nodeValues = patent[levelKey];

        // Normalize to array
        if (!nodeValues || (Array.isArray(nodeValues) && nodeValues.length === 0)) {
            nodeValues = ['其他'];
        } else if (typeof nodeValues === 'string') {
            if (nodeValues.includes(',') || nodeValues.includes('、')) {
                nodeValues = nodeValues.split(/[,、]/).map(s => s.trim()).filter(Boolean);
            } else {
                nodeValues = [nodeValues.trim()];
            }
        } else if (!Array.isArray(nodeValues)) {
            nodeValues = [String(nodeValues)];
        }

        // Deduplicate the chosen categories for this level
        nodeValues = [...new Set(nodeValues)];

        // Filter out "其他" if showOtherCategories is false
        if (!showOtherCategories) {
            nodeValues = nodeValues.filter(v => v !== '其他');
        }

        nodeValues.forEach(val => {
            let childNode = currentNode.children.find(c => c.name === val);
            if (!childNode) {
                childNode = { name: val, children: [], patents: [] };
                currentNode.children.push(childNode);
            }
            addPatentToTree(childNode, patent, levelsIdx + 1);
        });
    };

    patents.forEach(patent => addPatentToTree(root, patent, 0));

    const updateCountsAndIds = (node, pathId) => {
        node._id = pathId;
        // 在各單一分類節點內部獨立進行專利公開公告號合併去重統計（上階與下階互相獨立）
        node.patents = mergePatentsByAppAndPub(node.patents || []);
        node.count = node.patents.length;

        if (node.children && node.children.length > 0) {
            node.children.forEach((child, i) => updateCountsAndIds(child, `${pathId}-${i}`));
        }
    };
    updateCountsAndIds(root, 'root');
    return root;
};

const generateMarkdown = (node, depth = 0) => {
    let result = '';
    // For root node (depth=0), preserve \n for multi-line rendering
    const safeName = (depth === 0)
        ? (node.name ? node.name.replace(/#/g, '') : '未命名')
        : (node.name ? node.name.replace(/\n/g, ' ').replace(/#/g, '') : '未命名');
    const countText = (node.count && depth > 0) ? `(${node.count})` : '';
    const idSpan = `<span data-nodeid="${node._id}" style="display:none"></span>`;

    if (depth === 0) {
        result += `# ${idSpan}${safeName}\n`;
        if (node.children) {
            node.children.forEach(c => {
                result += generateMarkdown(c, 1);
            });
        }
    } else {
        const indent = '  '.repeat(depth - 1);
        result += `${indent}- ${idSpan}${safeName} ${countText}\n`;
        if (node.children) {
            node.children.forEach(c => {
                result += generateMarkdown(c, depth + 1);
            });
        }
    }
    return result;
};

const MindMapTree = ({
    treeData,
    levelHierarchy,
    setLevelHierarchy,
    onCaptureReady,
    authState,
    showOtherCategories = true,
    setShowOtherCategories,
    theme: propTheme,
    setTheme: propSetTheme
}) => {
    const treeContainerRef = useRef(null);
    const svgRef = useRef(null);
    const markmapRef = useRef(null);
    const [selectedPatents, setSelectedPatents] = useState(null);
    const [localTheme, setLocalTheme] = useState('light');
    const theme = propTheme !== undefined ? propTheme : localTheme;
    const setTheme = propSetTheme || setLocalTheme;

    const handleDragEnd = (event) => {
        const { active, over } = event;
        if (over && active.id !== over.id) {
            setLevelHierarchy((items) => {
                const oldIndex = items.findIndex((i) => i.id === active.id);
                const newIndex = items.findIndex((i) => i.id === over.id);
                return arrayMove(items, oldIndex, newIndex);
            });
        }
    };

    const hierarchyData = useMemo(() => {
        if (!treeData) return null;
        let patentsArray = treeData.patents;
        if (!patentsArray || !Array.isArray(patentsArray)) {
            for (const key in treeData) {
                if (Array.isArray(treeData[key])) {
                    patentsArray = treeData[key];
                    break;
                }
            }
        }
        if (!patentsArray || !Array.isArray(patentsArray)) patentsArray = [];
        return buildTreeData(patentsArray, levelHierarchy, treeData.summary_title || treeData.mind_map_title || "專利類別心智圖", showOtherCategories);
    }, [treeData, levelHierarchy, showOtherCategories]);

    const captureImage = useCallback(async () => {
        const svgEl = svgRef.current;
        if (!svgEl) return;
        try {
            const bgColor = theme === 'dark' ? '#0f172a' : '#ffffff';

            // Clone SVG element to avoid mutating visible DOM
            const clonedSvg = svgEl.cloneNode(true);

            // Calculate SVG content bounding box
            let bbox;
            try {
                bbox = svgEl.getBBox();
            } catch (e) {
                bbox = { x: 0, y: 0, width: svgEl.clientWidth || 1000, height: svgEl.clientHeight || 800 };
            }

            const padding = 40;
            const minX = bbox.x - padding;
            const minY = bbox.y - padding;
            const width = Math.max(bbox.width + padding * 2, 200);
            const height = Math.max(bbox.height + padding * 2, 200);

            clonedSvg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
            clonedSvg.setAttribute('viewBox', `${minX} ${minY} ${width} ${height}`);
            clonedSvg.setAttribute('width', width);
            clonedSvg.setAttribute('height', height);
            clonedSvg.style.position = 'static';
            clonedSvg.style.transform = 'none';

            // Insert background rectangle as first element
            const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
            bgRect.setAttribute('x', minX);
            bgRect.setAttribute('y', minY);
            bgRect.setAttribute('width', width);
            bgRect.setAttribute('height', height);
            bgRect.setAttribute('fill', bgColor);
            clonedSvg.insertBefore(bgRect, clonedSvg.firstChild);

            // Convert <foreignObject> tags (containing HTML text labels) to SVG <text> elements
            const originalFos = Array.from(svgEl.querySelectorAll('foreignObject'));
            const clonedFos = Array.from(clonedSvg.querySelectorAll('foreignObject'));

            clonedFos.forEach((fo, idx) => {
                const origFo = originalFos[idx] || fo;
                const rawText = (origFo.innerText || origFo.textContent || '').trim();

                const foX = parseFloat(fo.getAttribute('x') || '0');
                const foY = parseFloat(fo.getAttribute('y') || '0');

                const textEl = document.createElementNS('http://www.w3.org/2000/svg', 'text');
                textEl.setAttribute('x', foX + 4);
                textEl.setAttribute('y', foY + 4);
                textEl.setAttribute('dominant-baseline', 'hanging');
                textEl.setAttribute('font-family', 'Inter, Roboto, system-ui, sans-serif');
                textEl.setAttribute('font-size', '13px');
                textEl.setAttribute('font-weight', '600');
                textEl.setAttribute('fill', theme === 'dark' ? '#ffffff' : '#000000');

                const lines = rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
                if (lines.length === 0) {
                    lines.push('');
                }

                lines.forEach((lineText, lIdx) => {
                    const tspan = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
                    tspan.setAttribute('x', foX + 4);
                    if (lIdx > 0) {
                        tspan.setAttribute('dy', '1.3em');
                    }
                    tspan.textContent = lineText;
                    textEl.appendChild(tspan);
                });

                if (fo.parentNode) {
                    fo.parentNode.replaceChild(textEl, fo);
                }
            });

            // Copy computed stroke styles for link paths
            const originalPaths = Array.from(svgEl.querySelectorAll('path'));
            const clonedPaths = Array.from(clonedSvg.querySelectorAll('path'));
            clonedPaths.forEach((path, idx) => {
                const origPath = originalPaths[idx];
                if (origPath) {
                    const compStyle = window.getComputedStyle(origPath);
                    if (compStyle.stroke && compStyle.stroke !== 'none') {
                        path.setAttribute('stroke', compStyle.stroke);
                    }
                    if (compStyle.strokeWidth) {
                        path.setAttribute('stroke-width', compStyle.strokeWidth);
                    }
                    path.setAttribute('fill', 'none');
                }
            });

            // Copy computed stroke & fill styles for node circles
            const originalCircles = Array.from(svgEl.querySelectorAll('circle'));
            const clonedCircles = Array.from(clonedSvg.querySelectorAll('circle'));
            clonedCircles.forEach((circle, idx) => {
                const origCircle = originalCircles[idx];
                if (origCircle) {
                    const compStyle = window.getComputedStyle(origCircle);
                    if (compStyle.stroke && compStyle.stroke !== 'none') {
                        circle.setAttribute('stroke', compStyle.stroke);
                    }
                    circle.setAttribute('fill', theme === 'dark' ? '#0f172a' : '#ffffff');
                }
            });

            // Copy computed stroke styles for line elements (underlines)
            const originalLines = Array.from(svgEl.querySelectorAll('line'));
            const clonedLines = Array.from(clonedSvg.querySelectorAll('line'));
            clonedLines.forEach((line, idx) => {
                const origLine = originalLines[idx];
                if (origLine) {
                    const compStyle = window.getComputedStyle(origLine);
                    if (compStyle.stroke && compStyle.stroke !== 'none') {
                        line.setAttribute('stroke', compStyle.stroke);
                    }
                    if (compStyle.strokeWidth) {
                        line.setAttribute('stroke-width', compStyle.strokeWidth);
                    }
                }
            });

            // Serialize SVG to data URL & draw onto Canvas
            const svgString = new XMLSerializer().serializeToString(clonedSvg);
            const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
            const url = URL.createObjectURL(svgBlob);

            const img = new Image();
            img.onload = () => {
                const scale = 2; // High-resolution render
                const canvas = document.createElement('canvas');
                canvas.width = Math.round(width * scale);
                canvas.height = Math.round(height * scale);
                const ctx = canvas.getContext('2d');

                ctx.fillStyle = bgColor;
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                URL.revokeObjectURL(url);

                const image = canvas.toDataURL('image/png');
                const a = document.createElement('a');
                a.href = image;
                const now = new Date();
                const timestamp = now.toISOString().replace(/[-:.]/g, '').replace('T', '_').slice(0, 15);
                a.download = `markmap_cyber_${timestamp}.png`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);

                // Log PNG download usage event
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
            };
            img.onerror = (err) => {
                console.error('Failed to load cloned SVG into Image', err);
                URL.revokeObjectURL(url);
            };
            img.src = url;
        } catch (err) {
            console.error('Failed to capture image', err);
        }
    }, [theme, authState]);

    // Expose captureImage to parent via callback
    useEffect(() => {
        if (onCaptureReady) {
            onCaptureReady(() => captureImage);
        }
    }, [captureImage, onCaptureReady]);

    const getAllPatents = (node) => {
        let pats = [];
        if (node.patents) pats = pats.concat(node.patents);
        if (node.children) {
            node.children.forEach(c => {
                pats = pats.concat(getAllPatents(c));
            });
        }
        return pats;
    };

    // Setup Markmap
    useEffect(() => {
        if (svgRef.current && hierarchyData) {
            if (!markmapRef.current) {
                markmapRef.current = Markmap.create(svgRef.current, {
                    autoFit: true,
                    initialExpandLevel: 2,
                    style: (id) => `
              .markmap-node { 
                 cursor: pointer; 
                 font-weight: bold; 
                 padding: 4px;
                 border-radius: 4px;
                 transition: text-shadow 0.2s ease-in-out;
              }

              .markmap-node:hover {
                 text-shadow: 0 0 8px var(--glow-color, #0ea5e9), 0 0 12px var(--glow-color, #0ea5e9) !important;
              }
              
              .mindmap-theme-dark .markmap-node { color: #ffffff !important; user-select: none; }
              .mindmap-theme-light .markmap-node { color: #000000 !important; user-select: none; }

              .mindmap-theme-dark .markmap-foreign { color: white !important; font-family: inherit; }
              .mindmap-theme-light .markmap-foreign { color: black !important; font-family: inherit; }

              .mindmap-theme-dark .markmap-circle { stroke-width: 2px !important; fill: #0f172a !important; }
              .mindmap-theme-light .markmap-circle { stroke-width: 2px !important; fill: #ffffff !important; }

              path.markmap-link, .markmap-link { 
                  fill: none !important; 
                  stroke-width: 2px !important; 
              }
           `
                });
            }

            const mkd = generateMarkdown(hierarchyData, 0);
            const { root } = transformer.transform(mkd);

            markmapRef.current.setData(root);
            markmapRef.current.fit();
        }
    }, [hierarchyData]);

    // Handle Markmap Mouse Over Dynamic Glow Color
    useEffect(() => {
        const handleMouseOver = (e) => {
            const nodeG = e.target.closest('g.markmap-node');
            if (nodeG) {
                let glowColor = '#0ea5e9'; // fallback
                const underline = nodeG.querySelector('line');
                if (underline) {
                    const comp = window.getComputedStyle(underline);
                    if (comp.stroke && comp.stroke !== 'none') {
                        glowColor = comp.stroke;
                    }
                }
                nodeG.style.setProperty('--glow-color', glowColor);
            }
        };

        const svgElem = svgRef.current;
        if (svgElem) {
            svgElem.addEventListener('mouseover', handleMouseOver);
        }
        return () => {
            if (svgElem) svgElem.removeEventListener('mouseover', handleMouseOver);
        };
    }, [hierarchyData]);

    // Handle Markmap Double Click
    useEffect(() => {
        const handleDoubleClick = (e) => {
            const path = e.composedPath ? e.composedPath() : [];
            let nodeG = path.find(el => el.tagName && el.tagName.toLowerCase() === 'g' && el.classList && el.classList.contains('markmap-node'));

            if (!nodeG) {
                let node = e.target;
                while (node && node !== svgRef.current) {
                    if (node.tagName && node.tagName.toLowerCase() === 'g') {
                        nodeG = node;
                        break;
                    }
                    node = node.parentNode;
                }
            }

            if (nodeG && hierarchyData) {
                let clickedId = null;
                // Find the injected span for accurate node identification
                const span = nodeG.querySelector('span[data-nodeid]');
                if (span) {
                    clickedId = span.getAttribute('data-nodeid');
                } else if (nodeG.__data__ && nodeG.__data__.data && nodeG.__data__.data.content) {
                    // Fallback: markmap might store the raw content in D3 data
                    const contentMatch = nodeG.__data__.data.content.match(/data-nodeid="([^"]+)"/);
                    if (contentMatch) clickedId = contentMatch[1];
                }

                if (clickedId) {
                    const findNodeById = (node, id, currentPath = []) => {
                        const newPath = node.isRoot ? [] : [...currentPath, node.name];
                        if (node._id === id) return { node, path: newPath };
                        if (node.children) {
                            for (let c of node.children) {
                                const found = findNodeById(c, id, newPath);
                                if (found) return found;
                            }
                        }
                        return null;
                    };

                    const res = findNodeById(hierarchyData, clickedId);
                    if (res && res.node && !res.node.isRoot) {
                        const foundNode = res.node;
                        const pats = getAllPatents(foundNode);
                        // Deduplicate by Pub Number
                        const uniquePats = Array.from(new Map(pats.map(p => [p["專利公開公告號"], p])).values());
                        if (uniquePats.length > 0) {
                            setSelectedPatents({
                                category: foundNode.name,
                                path: res.path,
                                patents: uniquePats
                            });
                        }
                    }
                    return; // Successfully used exact match
                }

                // --- FALLBACK LOGIC ---
                const rawText = (nodeG.textContent || "").trim();
                if (!rawText) return;

                // Extract all valid names from tree
                const findAllNames = (node, list = []) => {
                    list.push(node.name ? node.name.replace(/\n/g, ' ').replace(/#/g, '') : "未命名");
                    if (node.children) node.children.forEach(c => findAllNames(c, list));
                    return list;
                };

                const allNames = findAllNames(hierarchyData).sort((a, b) => b.length - a.length);

                let matchedName = null;
                for (let n of allNames) {
                    if (rawText.includes(n)) {
                        matchedName = n;
                        break;
                    }
                }

                if (matchedName) {
                    const findNode = (node, name, currentPath = []) => {
                        const newPath = node.isRoot ? [] : [...currentPath, node.name];
                        const safeName = node.name ? node.name.replace(/\n/g, ' ').replace(/#/g, '') : "未命名";
                        if (safeName === name) return { node, path: newPath };
                        if (node.children) {
                            for (let c of node.children) {
                                const found = findNode(c, name, newPath);
                                if (found) return found;
                            }
                        }
                        return null;
                    };

                    const res = findNode(hierarchyData, matchedName);
                    if (res && res.node && !res.node.isRoot) {
                        const foundNode = res.node;
                        const pats = getAllPatents(foundNode);
                        const uniquePats = Array.from(new Map(pats.map(p => [p["專利公開公告號"], p])).values());
                        if (uniquePats.length > 0) {
                            setSelectedPatents({
                                category: foundNode.name,
                                path: res.path,
                                patents: uniquePats
                            });
                        }
                    }
                }
            }
        };

        const svgElem = svgRef.current;
        if (svgElem) {
            svgElem.addEventListener('dblclick', handleDoubleClick, true);
        }

        // Specifically disable D3's double-click zoom on the markmap instance to prevent conflict
        if (markmapRef.current && markmapRef.current.svg) {
            markmapRef.current.svg.on('dblclick.zoom', null);
        }

        return () => {
            if (svgElem) svgElem.removeEventListener('dblclick', handleDoubleClick, true);
        };
    }, [hierarchyData]);

    return (
        <div style={{ display: 'flex', width: '100%', minHeight: '80vh' }}>

            {/* Sidebar for hierarchy Drag & Drop */}
            <div style={{
                width: '250px',
                padding: '1rem 1rem 4.5rem 1rem',
                borderRight: theme === 'dark' ? '1px solid rgba(255, 255, 255, 0.1)' : '1px solid rgba(0, 0, 0, 0.1)',
                background: theme === 'dark' ? 'rgba(48, 129, 172, 0.83)' : 'rgba(73, 173, 249, 0.6)',
                zIndex: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: '1rem',
                overflowY: 'auto'
            }}>
                <h3 style={{
                    fontSize: '0.95rem',
                    fontWeight: '700',
                    color: theme === 'dark' ? '#f1f5f9' : '#0f172a',
                    marginBottom: '1rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.4rem'
                }}>
                    <Layers size={16} color={theme === 'dark' ? '#38bdf8' : '#0284c7'} />
                    心智圖階層順序 (拖曳調整)
                </h3>
                <DndContext collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                    <SortableContext items={levelHierarchy.map(i => i.id)} strategy={verticalListSortingStrategy}>
                        {levelHierarchy.map((lvl) => (
                            <SortableItem key={lvl.id} id={lvl.id} name={lvl.name} />
                        ))}
                    </SortableContext>
                </DndContext>

                {setShowOtherCategories && (
                    <div style={{
                        marginTop: '1rem',
                        padding: '0.75rem',
                        borderRadius: '0.6rem',
                        background: theme === 'dark' ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.04)',
                        border: `1px solid ${theme === 'dark' ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.08)'}`
                    }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer', userSelect: 'none' }}>
                            <input
                                type="checkbox"
                                checked={showOtherCategories}
                                onChange={(e) => setShowOtherCategories(e.target.checked)}
                                style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: '#0ea5e9' }}
                            />
                            <div>
                                <div style={{ fontSize: '0.82rem', fontWeight: '700', color: theme === 'dark' ? '#e2e8f0' : '#1e293b' }}>
                                    顯示「其他」類別
                                </div>
                                <div style={{ fontSize: '0.75rem', color: theme === 'dark' ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.55)', marginTop: '2px' }}>
                                    {showOtherCategories ? '顯示未分類之「其他」節點' : '已隱藏未分類之「其他」節點'}
                                </div>
                            </div>
                        </label>
                    </div>
                )}
            </div>

            {/* Main Tree Canvas using Markmap */}
            <div ref={treeContainerRef} className={`mindmap-theme-${theme}`} style={{ flex: 1, position: 'relative', background: theme === 'dark' ? '#0f172a' : '#ffffff', overflow: 'hidden', border: `1px solid ${theme === 'dark' ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)'}` }}>

                {!propSetTheme && (
                    <div style={{ position: 'absolute', top: '1rem', left: '1rem', zIndex: 5, background: 'rgba(0,0,0,0.5)', padding: '0.5rem', borderRadius: '2rem', display: 'flex', gap: '0.5rem' }}>
                        <button title="夜間模式" onClick={() => setTheme('dark')} style={{ background: theme === 'dark' ? '#0ea5e9' : 'transparent', border: 'none', color: theme === 'dark' ? '#fcef7aff' : '#ffffffff', borderRadius: '50%', width: '32px', height: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                            <Moon size={16} />
                        </button>
                        <button title="日間模式" onClick={() => setTheme('light')} style={{ background: theme === 'light' ? '#0ea5e9' : 'transparent', border: 'none', color: theme === 'light' ? '#fcef7aff' : '#ffffffff', borderRadius: '50%', width: '32px', height: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                            <Sun size={16} />
                        </button>
                    </div>
                )}

                <svg ref={svgRef} style={{ width: '100%', height: '100%', position: 'absolute', top: 0, left: 0 }} />
            </div>

            {/* Patent List Modal / Panel */}
            {selectedPatents && (
                <div style={{
                    position: 'absolute',
                    top: 0,
                    right: 0,
                    width: '450px',
                    height: '100%',
                    background: theme === 'dark' ? 'rgba(15, 23, 42, 0.96)' : 'rgba(255, 255, 255, 0.98)',
                    borderLeft: `1px solid ${theme === 'dark' ? 'rgba(56, 189, 248, 0.35)' : 'rgba(2, 132, 199, 0.25)'}`,
                    zIndex: 30,
                    backdropFilter: 'blur(12px)',
                    color: theme === 'dark' ? '#f1f5f9' : '#1e293b',
                    boxShadow: theme === 'dark' ? '-10px 0 25px rgba(0,0,0,0.6)' : '-10px 0 20px rgba(0,0,0,0.15)',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden'
                }}>

                    {/* Sticky Header Section */}
                    <div style={{
                        background: theme === 'dark' ? 'rgba(15, 23, 42, 0.98)' : 'rgba(255, 255, 255, 0.98)',
                        zIndex: 35,
                        padding: '1.25rem 1.25rem 0.5rem 1.25rem',
                        borderBottom: `1px solid ${theme === 'dark' ? 'rgba(56, 189, 248, 0.2)' : 'rgba(2, 132, 199, 0.15)'}`
                    }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
                            <h3 style={{
                                fontSize: '1.15rem',
                                color: theme === 'dark' ? '#38bdf8' : '#0284c7',
                                margin: 0,
                                fontWeight: '700',
                                textShadow: theme === 'dark' ? '0 0 5px rgba(56, 189, 248, 0.5)' : 'none'
                            }}>
                                🧠 分類: {selectedPatents.category}
                            </h3>
                            <button
                                onClick={() => setSelectedPatents(null)}
                                style={{
                                    background: 'transparent',
                                    border: 'none',
                                    color: '#ef4444',
                                    cursor: 'pointer',
                                    fontSize: '1.5rem',
                                    lineHeight: 1,
                                    padding: '0.2rem'
                                }}
                            >
                                &times;
                            </button>
                        </div>

                        {/* Global Hierarchy Path Tags */}
                        <div style={{
                            marginBottom: '0.8rem',
                            display: 'flex',
                            flexWrap: 'wrap',
                            gap: '0.35rem',
                            alignItems: 'center'
                        }}>
                            {selectedPatents.path && selectedPatents.path.map((step, si) => (
                                <React.Fragment key={si}>
                                    <span style={{
                                        fontSize: '0.75rem',
                                        background: theme === 'dark' ? 'rgba(14, 165, 233, 0.18)' : 'rgba(14, 165, 233, 0.1)',
                                        color: theme === 'dark' ? '#38bdf8' : '#0284c7',
                                        border: `1px solid ${theme === 'dark' ? 'rgba(14, 165, 233, 0.35)' : 'rgba(14, 165, 233, 0.2)'}`,
                                        borderRadius: '0.3rem',
                                        padding: '0.15rem 0.45rem',
                                        fontWeight: '600'
                                    }}>
                                        {step}
                                    </span>
                                    {si < selectedPatents.path.length - 1 && (
                                        <span style={{ color: theme === 'dark' ? '#94a3b8' : '#64748b', fontSize: '0.75rem' }}>&gt;</span>
                                    )}
                                </React.Fragment>
                            ))}
                            <span style={{
                                fontSize: '0.75rem',
                                fontWeight: '700',
                                color: '#10b981',
                                background: 'rgba(16, 185, 129, 0.15)',
                                padding: '0.15rem 0.5rem',
                                borderRadius: '0.3rem',
                                marginLeft: 'auto'
                            }}>
                                共 {selectedPatents.patents.length} 件
                            </span>
                        </div>
                    </div>

                    {/* Scrollable Patent content Section */}
                    <div style={{ flex: 1, overflowY: 'auto', padding: '1.25rem' }}>
                        {selectedPatents.patents.map((p, i) => (
                            <div
                                key={i}
                                style={{
                                    padding: '1.1rem',
                                    background: theme === 'dark' ? 'rgba(14, 165, 233, 0.04)' : 'rgba(14, 165, 233, 0.02)',
                                    marginBottom: '1rem',
                                    borderRadius: '0.6rem',
                                    border: `1px solid ${theme === 'dark' ? 'rgba(14, 165, 233, 0.15)' : 'rgba(14, 165, 233, 0.1)'}`,
                                    boxShadow: '0 2px 6px rgba(0,0,0,0.05)'
                                }}
                            >
                                <h4 style={{
                                    color: theme === 'dark' ? '#38bdf8' : '#0284c7',
                                    margin: '0 0 0.75rem 0',
                                    fontSize: '1rem',
                                    fontWeight: '700'
                                }}>
                                    🔖 {i + 1}. {p['專利公開公告號'] || '無號碼'}
                                </h4>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                                    <p style={{ fontSize: '0.85rem', margin: 0, color: theme === 'dark' ? '#cbd5e1' : '#475569', lineHeight: '1.5' }}>
                                        <strong style={{ color: theme === 'dark' ? '#f1f5f9' : '#0f172a', display: 'block', marginBottom: '0.15rem' }}>💡 AI 技術簡述:</strong>
                                        {p['AI技術簡述']}
                                    </p>
                                    <p style={{ fontSize: '0.85rem', margin: 0, color: theme === 'dark' ? '#cbd5e1' : '#475569', lineHeight: '1.5' }}>
                                        <strong style={{ color: theme === 'dark' ? '#f1f5f9' : '#0f172a', display: 'block', marginBottom: '0.15rem' }}>⚙️ 技術特徵手段:</strong>
                                        {p['技術特徵手段']}
                                    </p>
                                    <p style={{ fontSize: '0.85rem', margin: 0, color: theme === 'dark' ? '#cbd5e1' : '#475569', lineHeight: '1.5' }}>
                                        <strong style={{ color: theme === 'dark' ? '#f1f5f9' : '#0f172a', display: 'block', marginBottom: '0.15rem' }}>✅ 解決問題/效益:</strong>
                                        {p['解決的技術問題或技術效益']}
                                    </p>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
};

export default MindMapTree;

