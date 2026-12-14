import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Columns2,
  Edit3,
  Eye,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  GitCompare,
  Globe,
  Hammer,
  Maximize2,
  Minimize2,
  Monitor,
  Network,
  PanelBottomClose,
  PanelBottomOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  RefreshCw,
  Save,
  Search,
  Smartphone,
  Tablet,
  Terminal,
  TestTube2,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BackupEntry,
  FileChangeAttribution,
  LiveStudioActivityEvent,
  LiveStudioStateSnapshot,
  WorkspaceFile,
  WorkspaceSearchMatch,
} from '../types';
import { apiFetch, readJsonResponse, requestServerApproval } from '../utils/http';
import {
  buildFileTree,
  detectLanguageLabel,
  DiffBackupModal,
  highlightLineTokens,
  type TreeNode,
} from './live-studio/codeUtils';

interface LiveStudioTabProps {
  activeProjectPath: string;
  onRefreshWorkspace: () => Promise<void>;
  onRefreshBackups: () => Promise<void>;
  onNavigateToGlobalChat: () => void;
  onAlert: (title: string, message: string) => Promise<void>;
  onConfirm: (
    title: string,
    message: string,
    variant?: 'info' | 'warning' | 'danger'
  ) => Promise<boolean>;
  onPrompt: (
    title: string,
    message: string,
    defaultValue?: string
  ) => Promise<string | null>;
  onStatusMessage: (msg: string) => void;
}

type StudioViewMode = 'split' | 'preview' | 'code';
type ViewportSize = 'desktop' | 'tablet' | 'mobile';
type ConsoleTabId = 'activity' | 'errors' | 'build' | 'tests' | 'terminal';

interface OpenEditorTab {
  path: string;
  content: string;
  savedContent: string;
  loading?: boolean;
}

interface DiagnosticIssue {
  file: string;
  line: number;
  message: string;
  severity?: 'error' | 'warning';
}

interface PreviewRuntimeMessage {
  id: string;
  kind: 'error' | 'warn';
  message: string;
  detail?: string;
  timestamp: string;
}

export function LiveStudioTab({
  activeProjectPath,
  onRefreshWorkspace,
  onRefreshBackups,
  onNavigateToGlobalChat,
  onAlert,
  onConfirm,
  onPrompt,
  onStatusMessage,
}: LiveStudioTabProps) {
  const [snapshot, setSnapshot] = useState<LiveStudioStateSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<StudioViewMode>('split');
  const [viewport, setViewport] = useState<ViewportSize>('desktop');
  const [explorerOpen, setExplorerOpen] = useState(true);
  const [consoleOpen, setConsoleOpen] = useState(true);
  const [consoleTab, setConsoleTab] = useState<ConsoleTabId>('activity');
  const [consoleHeight, setConsoleHeight] = useState(210);
  const [explorerWidth, setExplorerWidth] = useState(255);
  const [splitRatio, setSplitRatio] = useState(0.5);
  const [previewFullscreen, setPreviewFullscreen] = useState(false);

  // Explorer & search
  const [fileFilter, setFileFilter] = useState('');
  const [searchMode, setSearchMode] = useState<'files' | 'code'>('files');
  const [codeMatches, setCodeMatches] = useState<WorkspaceSearchMatch[]>([]);
  const [searchingCode, setSearchingCode] = useState(false);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});

  // Code Editor tabs & find
  const [openTabs, setOpenTabs] = useState<OpenEditorTab[]>([]);
  const [activeTabPath, setActiveTabPath] = useState('');
  const [savingPath, setSavingPath] = useState('');
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [cursorInfo, setCursorInfo] = useState({ line: 1, col: 1 });

  // Diff / Backup compare modal
  const [diffModalOpen, setDiffModalOpen] = useState(false);
  const [diffBackupId, setDiffBackupId] = useState('');
  const [diffPatch, setDiffPatch] = useState('');
  const [diffLoading, setDiffLoading] = useState(false);

  // Console execution outputs
  const [buildOutput, setBuildOutput] = useState('');
  const [buildOk, setBuildOk] = useState<boolean | null>(null);
  const [testsOutput, setTestsOutput] = useState('');
  const [testsOk, setTestsOk] = useState<boolean | null>(null);
  const [diagnostics, setDiagnostics] = useState<DiagnosticIssue[]>([]);
  const [previewErrors, setPreviewErrors] = useState<PreviewRuntimeMessage[]>([]);
  const [runningAction, setRunningAction] = useState<string>('');
  const [terminalCmd, setTerminalCmd] = useState('git status');
  const [terminalOutput, setTerminalOutput] = useState('');
  const [runningTerminal, setRunningTerminal] = useState(false);

  // Preview iframe reload, isolated token & entry selection
  const [previewVersion, setPreviewVersion] = useState(1);
  const [selectedPreviewEntry, setSelectedPreviewEntry] = useState('');
  const [previewIframeSrc, setPreviewIframeSrc] = useState('');
  const previewBridgeNonceRef = useRef<string>('');
  const reloadTimerRef = useRef<number | null>(null);
  const codeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const codeHighlightRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  const schedulePreviewReload = useCallback(() => {
    if (reloadTimerRef.current) {
      window.clearTimeout(reloadTimerRef.current);
    }
    reloadTimerRef.current = window.setTimeout(() => {
      setPreviewErrors([]);
      setPreviewVersion((v) => v + 1);
    }, 350);
  }, []);

  const refreshState = useCallback(async () => {
    try {
      const res = await apiFetch('/api/live-studio/state');
      if (!res.ok) return;
      const data = await readJsonResponse<LiveStudioStateSnapshot>(
        res,
        'Error cargando estado de Live Studio.'
      );
      setSnapshot(data);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshState();
  }, [refreshState, activeProjectPath]);

  // Real-time SSE activity feed
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    const connectSse = async () => {
      try {
        const res = await apiFetch('/api/live-studio/events', {
          signal: controller.signal,
        });
        if (!res.ok || !res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            for (const rawLine of frame.split(/\r?\n/)) {
              const line = rawLine.trim();
              if (!line.startsWith('data:')) continue;
              const jsonStr = line.slice(5).trim();
              if (!jsonStr) continue;
              try {
                const payload = JSON.parse(jsonStr) as {
                  event?: string;
                  activity?: LiveStudioActivityEvent;
                };
                if (payload.event === 'activity' && payload.activity) {
                  const act = payload.activity;
                  setSnapshot((prev) =>
                    prev
                      ? {
                          ...prev,
                          activityLog: [act, ...prev.activityLog].slice(0, 80),
                        }
                      : prev
                  );
                  if (
                    act.type === 'file_created' ||
                    act.type === 'file_modified' ||
                    act.type === 'folder_created' ||
                    act.type === 'path_renamed' ||
                    act.type === 'path_deleted' ||
                    act.type === 'backup_restored' ||
                    act.type === 'build'
                  ) {
                    refreshState().catch(() => {});
                    schedulePreviewReload();
                    if (
                      (act.type === 'file_modified' || act.type === 'backup_restored') &&
                      act.path
                    ) {
                      const modifiedPath = act.path;
                      apiFetch(
                        `/api/workspace/file?path=${encodeURIComponent(modifiedPath)}`
                      )
                        .then((r) => (r.ok ? r.json() : null))
                        .then((data: { content?: string } | null) => {
                          if (!data || typeof data.content !== 'string') return;
                          setOpenTabs((prev) =>
                            prev.map((t) =>
                              t.path === modifiedPath && t.content === t.savedContent
                                ? {
                                    ...t,
                                    content: data.content!,
                                    savedContent: data.content!,
                                  }
                                : t
                            )
                          );
                        })
                        .catch(() => {});
                    }
                  }
                }
              } catch {
                // ignore malformed frame
              }
            }
          }
        }
      } catch {
        // ignore abort on unmount
      }
    };

    connectSse();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [refreshState, schedulePreviewReload]);

  // Listen to preview iframe postMessage runtime errors/warnings (verified by bridgeNonce from opaque sandbox origin)
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== 'null' && ev.origin !== window.location.origin) return;
      const data = ev.data as {
        type?: string;
        nonce?: string;
        kind?: 'error' | 'warn';
        message?: string;
        detail?: string;
        timestamp?: string;
      };
      if (!data || data.type !== 'minato-preview-event') return;
      if (
        !previewBridgeNonceRef.current ||
        data.nonce !== previewBridgeNonceRef.current
      ) {
        return;
      }
      setPreviewErrors((prev) => [
        {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          kind: data.kind === 'warn' ? 'warn' : 'error',
          message: String(data.message || 'Error en vista previa'),
          detail: data.detail,
          timestamp: data.timestamp || new Date().toISOString(),
        },
        ...prev.slice(0, 50),
      ]);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const openFileInEditor = useCallback(
    async (relPath: string) => {
      const existing = openTabs.find((t) => t.path === relPath);
      if (existing) {
        setActiveTabPath(relPath);
        return;
      }
      setOpenTabs((prev) => [
        ...prev,
        { path: relPath, content: '', savedContent: '', loading: true },
      ]);
      setActiveTabPath(relPath);
      try {
        const res = await apiFetch(
          `/api/workspace/file?path=${encodeURIComponent(relPath)}`
        );
        const data = await readJsonResponse<{ content?: string }>(
          res,
          'No se pudo leer el archivo.'
        );
        const content = data.content || '';
        setOpenTabs((prev) =>
          prev.map((t) =>
            t.path === relPath
              ? { ...t, content, savedContent: content, loading: false }
              : t
          )
        );
      } catch (err: unknown) {
        setOpenTabs((prev) => prev.filter((t) => t.path !== relPath));
        await onAlert('Editor', err instanceof Error ? err.message : String(err));
      }
    },
    [onAlert, openTabs]
  );

  // Auto-open entry file when project switches or has no open tabs
  useEffect(() => {
    if (!snapshot || snapshot.files.length === 0) return;
    const stillValid = openTabs.some((t) =>
      snapshot.files.some((f) => f.path === t.path)
    );
    if (openTabs.length === 0 || !stillValid) {
      const preferred =
        (snapshot.previewEntry &&
          snapshot.files.find((f) => f.path === snapshot.previewEntry)) ||
        snapshot.files.find((f) => f.path === 'index.html') ||
        snapshot.files.find((f) => /(?:^|\/)index\.html?$/i.test(f.path)) ||
        snapshot.files.find((f) => /src\/(App|main)\.(tsx|ts|jsx|js)$/.test(f.path)) ||
        snapshot.files[0];
      if (preferred) {
        openFileInEditor(preferred.path);
      }
    }
  }, [snapshot, openTabs, openFileInEditor]);

  const activePreviewEntry = useMemo(() => {
    if (!snapshot) return '';
    if (
      selectedPreviewEntry &&
      snapshot.htmlEntries?.includes(selectedPreviewEntry)
    ) {
      return selectedPreviewEntry;
    }
    return snapshot.previewEntry || '';
  }, [snapshot, selectedPreviewEntry]);

  useEffect(() => {
    if (!snapshot?.activePath || !snapshot.hasIndexHtml) {
      setPreviewIframeSrc('');
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch('/api/live-studio/preview-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ entry: activePreviewEntry }),
        });
        const data = await readJsonResponse<{
          previewUrl?: string;
          bridgeNonce?: string;
        }>(res, 'No se pudo autenticar la vista previa.');
        if (!cancelled && data.previewUrl) {
          previewBridgeNonceRef.current = data.bridgeNonce || '';
          const sep = data.previewUrl.includes('?') ? '&' : '?';
          setPreviewIframeSrc(`${data.previewUrl}${sep}v=${previewVersion}`);
        }
      } catch {
        if (!cancelled) {
          setPreviewIframeSrc('');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [snapshot?.activePath, snapshot?.hasIndexHtml, activePreviewEntry, previewVersion]);

  const activeTab = useMemo(
    () => openTabs.find((t) => t.path === activeTabPath) || null,
    [openTabs, activeTabPath]
  );

  const isDirty = Boolean(activeTab && activeTab.content !== activeTab.savedContent);

  const handleSaveActiveFile = useCallback(async () => {
    if (!activeTab || activeTab.loading) return;
    setSavingPath(activeTab.path);
    try {
      const approvalToken = await requestServerApproval('workspace_file_save', {
        path: activeTab.path,
        content: activeTab.content,
      });
      const res = await apiFetch('/api/workspace/file/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: activeTab.path,
          content: activeTab.content,
          approvalToken,
        }),
      });
      await readJsonResponse(res, 'Error guardando archivo.');
      setOpenTabs((prev) =>
        prev.map((t) =>
          t.path === activeTab.path ? { ...t, savedContent: t.content } : t
        )
      );
      await Promise.all([refreshState(), onRefreshWorkspace(), onRefreshBackups()]);
      schedulePreviewReload();
      onStatusMessage(`Guardado: ${activeTab.path}`);
    } catch (err: unknown) {
      await onAlert('Guardar archivo', err instanceof Error ? err.message : String(err));
    } finally {
      setSavingPath('');
    }
  }, [
    activeTab,
    onAlert,
    onRefreshBackups,
    onRefreshWorkspace,
    onStatusMessage,
    refreshState,
    schedulePreviewReload,
  ]);

  // Global keyboard shortcuts inside Live Studio (Ctrl+S, Ctrl+F)
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
        if (activeTab) {
          ev.preventDefault();
          handleSaveActiveFile();
        }
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'f') {
        if (viewMode !== 'preview' && activeTab) {
          ev.preventDefault();
          setFindOpen(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, handleSaveActiveFile, viewMode]);

  const handleSwitchProject = async (folderPath: string) => {
    if (!folderPath) return;
    try {
      const res = await apiFetch('/api/workspace/projects/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderPath }),
      });
      await readJsonResponse(res, 'No se pudo cambiar de proyecto.');
      setOpenTabs([]);
      setActiveTabPath('');
      setPreviewErrors([]);
      await Promise.all([refreshState(), onRefreshWorkspace(), onRefreshBackups()]);
      schedulePreviewReload();
      onStatusMessage(`Proyecto activo: ${folderPath.split('/').pop()}`);
    } catch (err: unknown) {
      await onAlert('Proyecto', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateWebTemplate = async () => {
    const name = await onPrompt(
      'Nuevo proyecto web en vivo',
      'Nombre de la carpeta sandbox (se creará index.html, styles.css y app.js):',
      `minato-web-${Date.now().toString().slice(-4)}`
    );
    if (!name || !name.trim()) return;
    try {
      const res = await apiFetch('/api/live-studio/template/web', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sandboxName: name.trim() }),
      });
      const data = await readJsonResponse<LiveStudioStateSnapshot>(
        res,
        'No se pudo crear la plantilla web.'
      );
      setSnapshot(data);
      setOpenTabs([]);
      setActiveTabPath('');
      setPreviewErrors([]);
      await Promise.all([onRefreshWorkspace(), onRefreshBackups()]);
      schedulePreviewReload();
      onStatusMessage(`Proyecto web "${name.trim()}" listo en Live Studio`);
    } catch (err: unknown) {
      await onAlert('Plantilla Web', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateFile = async () => {
    const rel = await onPrompt(
      'Crear archivo',
      'Ruta relativa del nuevo archivo (ej: src/utils.ts):',
      'src/nuevo.ts'
    );
    if (!rel || !rel.trim()) return;
    const cleanRel = rel.trim();
    try {
      const approvalToken = await requestServerApproval('workspace_file_create', {
        path: cleanRel,
        content: '',
      });
      const res = await apiFetch('/api/workspace/file/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: cleanRel, content: '', approvalToken }),
      });
      await readJsonResponse(res, 'Error creando archivo.');
      await Promise.all([refreshState(), onRefreshWorkspace()]);
      await openFileInEditor(cleanRel);
    } catch (err: unknown) {
      await onAlert('Crear archivo', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateFolder = async () => {
    const rel = await onPrompt(
      'Crear carpeta',
      'Ruta de la nueva carpeta (ej: src/components):',
      'src/components'
    );
    if (!rel || !rel.trim()) return;
    const cleanRel = rel.trim();
    try {
      const approvalToken = await requestServerApproval('workspace_folder_create', {
        path: cleanRel,
      });
      const res = await apiFetch('/api/live-studio/folder/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: cleanRel, approvalToken }),
      });
      const data = await readJsonResponse<LiveStudioStateSnapshot>(
        res,
        'Error creando carpeta.'
      );
      setSnapshot(data);
      setExpandedDirs((prev) => ({ ...prev, [cleanRel]: true }));
      await onRefreshWorkspace();
    } catch (err: unknown) {
      await onAlert('Crear carpeta', err instanceof Error ? err.message : String(err));
    }
  };

  const handleRenamePath = async (oldPath: string) => {
    const newPath = await onPrompt(
      'Renombrar o mover',
      `Nueva ruta para "${oldPath}":`,
      oldPath
    );
    if (!newPath || !newPath.trim() || newPath.trim() === oldPath) return;
    const cleanNew = newPath.trim();
    try {
      const approvalToken = await requestServerApproval('workspace_rename', {
        oldPath,
        newPath: cleanNew,
      });
      const res = await apiFetch('/api/live-studio/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldPath, newPath: cleanNew, approvalToken }),
      });
      const data = await readJsonResponse<LiveStudioStateSnapshot>(
        res,
        'Error renombrando ruta.'
      );
      setSnapshot(data);
      setOpenTabs((prev) =>
        prev.map((t) => (t.path === oldPath ? { ...t, path: cleanNew } : t))
      );
      if (activeTabPath === oldPath) setActiveTabPath(cleanNew);
      await onRefreshWorkspace();
      schedulePreviewReload();
    } catch (err: unknown) {
      await onAlert('Renombrar', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeletePath = async (targetPath: string) => {
    const ok = await onConfirm(
      'Eliminar del proyecto',
      `¿Eliminar "${targetPath}"? (Si es un archivo se creará un backup automático antes de eliminarlo).`,
      'danger'
    );
    if (!ok) return;
    try {
      const approvalToken = await requestServerApproval('workspace_delete', {
        path: targetPath,
      });
      const res = await apiFetch('/api/live-studio/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: targetPath, approvalToken }),
      });
      const data = await readJsonResponse<LiveStudioStateSnapshot>(
        res,
        'Error eliminando elemento.'
      );
      setSnapshot(data);
      setOpenTabs((prev) => prev.filter((t) => t.path !== targetPath));
      if (activeTabPath === targetPath) setActiveTabPath('');
      await Promise.all([onRefreshWorkspace(), onRefreshBackups()]);
      schedulePreviewReload();
    } catch (err: unknown) {
      await onAlert('Eliminar', err instanceof Error ? err.message : String(err));
    }
  };

  const handleControlledAction = async (
    action: 'build' | 'tests' | 'diagnostics' | 'typecheck'
  ) => {
    setRunningAction(action);
    setConsoleOpen(true);
    if (action === 'build' || action === 'typecheck') setConsoleTab('build');
    else if (action === 'tests') setConsoleTab('tests');
    else setConsoleTab('errors');

    try {
      const approvalToken = await requestServerApproval('live_studio_exec', {
        action,
        target: '',
      });
      const res = await apiFetch('/api/live-studio/exec', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, target: '', approvalToken }),
      });
      const data = await readJsonResponse<{
        ok: boolean;
        command: string;
        stdout: string;
        stderr: string;
        returncode: number;
        issues?: DiagnosticIssue[];
        snapshot?: LiveStudioStateSnapshot;
      }>(res, `Error ejecutando ${action}.`);

      if (data.snapshot) setSnapshot(data.snapshot);
      const formatted = `$ ${data.command}\n${data.stdout || ''}${data.stderr ? `\n${data.stderr}` : ''}\n[exit ${data.returncode}]`;

      if (action === 'build' || action === 'typecheck') {
        setBuildOutput(formatted);
        setBuildOk(data.ok);
        if (data.ok) schedulePreviewReload();
      } else if (action === 'tests') {
        setTestsOutput(formatted);
        setTestsOk(data.ok);
      } else if (action === 'diagnostics') {
        setDiagnostics(data.issues || []);
      }
      onStatusMessage(
        `${action.toUpperCase()}: ${data.ok ? 'completado sin errores' : `con incidencias (exit ${data.returncode})`}`
      );
    } catch (err: unknown) {
      await onAlert(
        'Ejecución Live Studio',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setRunningAction('');
    }
  };

  const handleRunTerminal = async (cmdOverride?: string) => {
    const cmd = (cmdOverride ?? terminalCmd).trim();
    if (!cmd) return;
    setRunningTerminal(true);
    setConsoleOpen(true);
    setConsoleTab('terminal');
    try {
      const approvalToken = await requestServerApproval('agent_command', {
        command: cmd,
      });
      const res = await apiFetch('/api/agent/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: cmd, approvalToken }),
      });
      const data = await readJsonResponse<{
        command: string;
        stdout: string;
        stderr: string;
        returncode: number;
      }>(res, 'Error ejecutando comando.');
      setTerminalOutput(
        (prev) =>
          `${prev ? `${prev}\n\n` : ''}$ ${data.command}\n${data.stdout || ''}${data.stderr ? `\n${data.stderr}` : ''}\n[exit ${data.returncode}]`
      );
    } catch (err: unknown) {
      setTerminalOutput(
        (prev) =>
          `${prev ? `${prev}\n\n` : ''}$ ${cmd}\nError: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setRunningTerminal(false);
    }
  };

  const handleGlobalSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = fileFilter.trim();
    if (!q) {
      setCodeMatches([]);
      return;
    }
    setSearchingCode(true);
    try {
      const res = await apiFetch(
        `/api/live-studio/search?q=${encodeURIComponent(q)}`
      );
      const data = await readJsonResponse<{ matches?: WorkspaceSearchMatch[] }>(
        res,
        'Error buscando en código.'
      );
      setCodeMatches(data.matches || []);
    } catch (err: unknown) {
      await onAlert('Búsqueda', err instanceof Error ? err.message : String(err));
    } finally {
      setSearchingCode(false);
    }
  };

  const activeFileBackups = useMemo<BackupEntry[]>(() => {
    if (!snapshot || !activeTab) return [];
    return snapshot.backups.filter((b) => b.relative_path === activeTab.path);
  }, [snapshot, activeTab]);

  const loadBackupDiff = async (backupId: string) => {
    if (!activeTab || !backupId) return;
    setDiffBackupId(backupId);
    setDiffLoading(true);
    try {
      const res = await apiFetch(
        `/api/live-studio/diff?path=${encodeURIComponent(activeTab.path)}&backupId=${encodeURIComponent(backupId)}`
      );
      const data = await readJsonResponse<{ patch: string }>(
        res,
        'No se pudo comparar el backup.'
      );
      setDiffPatch(data.patch);
    } catch (err: unknown) {
      await onAlert('Comparar Backup', err instanceof Error ? err.message : String(err));
    } finally {
      setDiffLoading(false);
    }
  };

  const handleRestoreBackupFromDiff = async () => {
    if (!diffBackupId || !activeTab) return;
    const ok = await onConfirm(
      'Restaurar versión anterior',
      `¿Restaurar "${activeTab.path}" a la versión ${diffBackupId.split('/')[0]}? Se guardará un respaldo de seguridad del estado actual.`,
      'warning'
    );
    if (!ok) return;
    try {
      const approvalToken = await requestServerApproval('backup_restore', {
        backupId: diffBackupId,
      });
      const res = await apiFetch('/api/backups/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backupId: diffBackupId, approvalToken }),
      });
      await readJsonResponse(res, 'Error restaurando backup.');
      const reloadedRes = await apiFetch(
        `/api/workspace/file?path=${encodeURIComponent(activeTab.path)}`
      );
      const reloaded = await readJsonResponse<{ content: string }>(reloadedRes);
      setOpenTabs((prev) =>
        prev.map((t) =>
          t.path === activeTab.path
            ? { ...t, content: reloaded.content, savedContent: reloaded.content }
            : t
        )
      );
      setDiffModalOpen(false);
      await Promise.all([refreshState(), onRefreshWorkspace(), onRefreshBackups()]);
      schedulePreviewReload();
      onStatusMessage(`Versión restaurada: ${activeTab.path}`);
    } catch (err: unknown) {
      await onAlert('Restaurar', err instanceof Error ? err.message : String(err));
    }
  };

  const attributionByPath = useMemo(() => {
    const map = new Map<string, FileChangeAttribution>();
    for (const att of snapshot?.attributions || []) {
      map.set(att.path, att);
    }
    return map;
  }, [snapshot?.attributions]);

  const filteredFiles = useMemo(() => {
    const list = snapshot?.files || [];
    if (searchMode !== 'files' || !fileFilter.trim()) return list;
    const needle = fileFilter.trim().toLowerCase();
    return list.filter((f) => f.path.toLowerCase().includes(needle));
  }, [snapshot?.files, searchMode, fileFilter]);

  const fileTree = useMemo(() => buildFileTree(filteredFiles), [filteredFiles]);

  const findMatchCount = useMemo(() => {
    if (!findQuery || !activeTab) return 0;
    const lower = activeTab.content.toLowerCase();
    const needle = findQuery.toLowerCase();
    let count = 0;
    let idx = 0;
    while ((idx = lower.indexOf(needle, idx)) !== -1) {
      count += 1;
      idx += needle.length;
    }
    return count;
  }, [activeTab, findQuery]);

  const activeLanguage = activeTab ? detectLanguageLabel(activeTab.path) : 'Texto';
  const activeLines = useMemo(
    () => (activeTab ? activeTab.content.split('\n') : []),
    [activeTab]
  );

  const totalErrorCount =
    diagnostics.filter((d) => d.severity !== 'warning').length +
    previewErrors.filter((e) => e.kind === 'error').length;

  const syncEditorScroll = () => {
    const ta = codeTextareaRef.current;
    if (!ta) return;
    if (codeHighlightRef.current) {
      codeHighlightRef.current.scrollTop = ta.scrollTop;
      codeHighlightRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  };

  const updateCursorFromEvent = (ta: HTMLTextAreaElement) => {
    const pos = ta.selectionStart || 0;
    const before = ta.value.slice(0, pos);
    const lines = before.split('\n');
    setCursorInfo({
      line: lines.length,
      col: (lines[lines.length - 1]?.length || 0) + 1,
    });
  };

  const renderTreeNodes = (nodes: TreeNode[], depth = 0): React.ReactNode =>
    nodes.map((node) => {
      if (node.isDir) {
        const expanded =
          expandedDirs[node.path] !== undefined
            ? expandedDirs[node.path]
            : depth < 2 || Boolean(fileFilter.trim());
        return (
          <div key={node.path}>
            <div
              className="group flex items-center justify-between rounded px-1.5 py-1 text-[12px] text-slate-300 hover:bg-slate-800/60"
              style={{ paddingLeft: `${depth * 12 + 6}px` }}
            >
              <button
                type="button"
                onClick={() =>
                  setExpandedDirs((prev) => ({
                    ...prev,
                    [node.path]: !expanded,
                  }))
                }
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              >
                {expanded ? (
                  <ChevronDown size={12} className="shrink-0 text-slate-500" />
                ) : (
                  <ChevronRight size={12} className="shrink-0 text-slate-500" />
                )}
                {expanded ? (
                  <FolderOpen size={13} className="shrink-0 text-sky-400" />
                ) : (
                  <Folder size={13} className="shrink-0 text-sky-400" />
                )}
                <span className="truncate font-medium">{node.name}</span>
              </button>
              <div className="hidden items-center gap-0.5 group-hover:flex">
                <button
                  type="button"
                  title="Renombrar carpeta"
                  onClick={() => handleRenamePath(node.path)}
                  className="rounded p-0.5 text-slate-400 hover:text-sky-300"
                >
                  <Edit3 size={11} />
                </button>
                <button
                  type="button"
                  title="Eliminar carpeta"
                  onClick={() => handleDeletePath(node.path)}
                  className="rounded p-0.5 text-slate-400 hover:text-rose-400"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            </div>
            {expanded && renderTreeNodes(node.children, depth + 1)}
          </div>
        );
      }

      const active = activeTabPath === node.path;
      const att = attributionByPath.get(node.path);
      const tabDirty = openTabs.some(
        (t) => t.path === node.path && t.content !== t.savedContent
      );

      return (
        <div
          key={node.path}
          className={`group flex items-center justify-between rounded px-1.5 py-1 text-[12px] transition-colors ${
            active
              ? 'bg-indigo-500/20 text-sky-200 border border-sky-400/25'
              : 'border border-transparent text-slate-300 hover:bg-slate-800/50'
          }`}
          style={{ paddingLeft: `${depth * 12 + 14}px` }}
        >
          <button
            type="button"
            onClick={() => openFileInEditor(node.path)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            <FileCode2
              size={13}
              className={active ? 'shrink-0 text-sky-400' : 'shrink-0 text-slate-500'}
            />
            <span className="truncate font-mono text-[11.5px]">{node.name}</span>
            {tabDirty && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />}
          </button>

          <div className="flex shrink-0 items-center gap-1">
            {att && (
              <span
                title={`${att.agentName}: ${att.summary || att.status}`}
                className={`rounded px-1 text-[9.5px] font-bold ${
                  att.status === 'created'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : att.status === 'restored'
                      ? 'bg-purple-500/20 text-purple-300'
                      : 'bg-sky-500/20 text-sky-300'
                }`}
              >
                {att.status === 'created' ? 'N' : att.status === 'restored' ? 'R' : 'M'}
              </span>
            )}
            <div className="hidden items-center gap-0.5 group-hover:flex">
              <button
                type="button"
                title="Renombrar archivo"
                onClick={() => handleRenamePath(node.path)}
                className="rounded p-0.5 text-slate-400 hover:text-sky-300"
              >
                <Edit3 size={11} />
              </button>
              <button
                type="button"
                title="Eliminar archivo"
                onClick={() => handleDeletePath(node.path)}
                className="rounded p-0.5 text-slate-400 hover:text-rose-400"
              >
                <Trash2 size={11} />
              </button>
            </div>
          </div>
        </div>
      );
    });

  return (
    <div className="surface-canvas flex h-full min-h-0 flex-col">
      {/* Top Studio Header Bar (AI Studio inspired) */}
      <div className="surface-panel flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Segmented Mode Switcher: Preview | Split | Code */}
          <div className="flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-0.5 text-[11.5px]">
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition-colors ${
                viewMode === 'preview'
                  ? 'bg-indigo-500/25 text-sky-200 border border-sky-400/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Eye size={13} />
              Preview
            </button>
            <button
              type="button"
              onClick={() => setViewMode('split')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition-colors ${
                viewMode === 'split'
                  ? 'bg-indigo-500/25 text-sky-200 border border-sky-400/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Columns2 size={13} />
              Split
            </button>
            <button
              type="button"
              onClick={() => setViewMode('code')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition-colors ${
                viewMode === 'code'
                  ? 'bg-indigo-500/25 text-sky-200 border border-sky-400/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Code2 size={13} />
              Code
            </button>
          </div>

          {/* Project Selector */}
          <select
            value={snapshot?.activePath || ''}
            onChange={(e) => handleSwitchProject(e.target.value)}
            aria-label="Proyecto activo en Live Studio"
            className="field-input max-w-[200px] py-1 text-[12px]"
          >
            {(snapshot?.projects || []).map((p) => (
              <option key={p.path} value={p.path}>
                {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleCreateWebTemplate}
            className="btn-base py-1 text-[11.5px] text-sky-300"
            title="Crear plantilla web HTML/CSS/JS lista para vista previa"
          >
            <Globe size={13} />
            Nuevo Web App
          </button>

          <button
            type="button"
            onClick={() => setExplorerOpen((v) => !v)}
            className="btn-base btn-ghost px-2 py-1 text-[11.5px]"
            title="Mostrar/ocultar explorador de archivos"
          >
            {explorerOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
          </button>
        </div>

        {/* Center/Right: Viewport + Actions + Status */}
        <div className="flex flex-wrap items-center gap-2">
          {viewMode !== 'code' && (
            <div className="flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-0.5">
              <button
                type="button"
                onClick={() => setViewport('desktop')}
                title="Escritorio (100%)"
                className={`rounded p-1 ${
                  viewport === 'desktop'
                    ? 'bg-indigo-500/25 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Monitor size={13} />
              </button>
              <button
                type="button"
                onClick={() => setViewport('tablet')}
                title="Tablet (768px)"
                className={`rounded p-1 ${
                  viewport === 'tablet'
                    ? 'bg-indigo-500/25 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Tablet size={13} />
              </button>
              <button
                type="button"
                onClick={() => setViewport('mobile')}
                title="Móvil (390px)"
                className={`rounded p-1 ${
                  viewport === 'mobile'
                    ? 'bg-indigo-500/25 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Smartphone size={13} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewErrors([]);
                  setPreviewVersion((v) => v + 1);
                }}
                title="Recargar vista previa"
                className="rounded p-1 text-slate-400 hover:text-sky-300"
              >
                <RefreshCw size={13} />
              </button>
              <button
                type="button"
                onClick={() => setPreviewFullscreen((v) => !v)}
                title="Ampliar vista previa"
                className="rounded p-1 text-slate-400 hover:text-sky-300"
              >
                {previewFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={Boolean(runningAction)}
            onClick={() => handleControlledAction('diagnostics')}
            className="btn-base py-1 text-[11.5px]"
          >
            <AlertTriangle size={12} className="text-amber-300" />
            {runningAction === 'diagnostics' ? 'Analizando...' : 'Diagnóstico'}
          </button>

          <button
            type="button"
            disabled={Boolean(runningAction)}
            onClick={() => handleControlledAction('build')}
            className="btn-base py-1 text-[11.5px]"
          >
            <Hammer size={12} className="text-sky-300" />
            {runningAction === 'build' ? 'Compilando...' : 'Build'}
          </button>

          <button
            type="button"
            disabled={Boolean(runningAction)}
            onClick={() => handleControlledAction('tests')}
            className="btn-base py-1 text-[11.5px]"
          >
            <TestTube2 size={12} className="text-emerald-300" />
            {runningAction === 'tests' ? 'Probando...' : 'Tests'}
          </button>

          <button
            type="button"
            onClick={onNavigateToGlobalChat}
            className="btn-base btn-primary py-1 text-[11.5px]"
            title="Abrir orquestación multiagente"
          >
            <Network size={12} />
            Chat Global
          </button>

          <span
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium ${
              totalErrorCount > 0
                ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
            }`}
          >
            {totalErrorCount > 0 ? (
              <>
                <AlertTriangle size={11} />
                {totalErrorCount} error(es)
              </>
            ) : (
              <>
                <CheckCircle2 size={11} />
                En vivo
              </>
            )}
          </span>
        </div>
      </div>

      {/* Main Studio Body (Explorer + Editor/Preview + Collapsible Console) */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          ref={splitContainerRef}
          className="flex min-h-0 flex-1 overflow-hidden"
        >
          {/* Left File Explorer */}
          {explorerOpen && !previewFullscreen && viewMode !== 'preview' && (
            <aside
              className="surface-panel flex shrink-0 flex-col border-r"
              style={{ width: `${explorerWidth}px` }}
            >
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-2.5 py-2">
                <span className="text-[11.5px] font-semibold uppercase tracking-wider text-slate-400">
                  Explorador
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleCreateFile}
                    title="Nuevo archivo"
                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-sky-300"
                  >
                    <FilePlus2 size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateFolder}
                    title="Nueva carpeta"
                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-sky-300"
                  >
                    <FolderPlus size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => refreshState()}
                    title="Refrescar archivos"
                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                  >
                    <RefreshCw size={12} />
                  </button>
                </div>
              </div>

              {/* Search bar (Files vs Global Code Search) */}
              <div className="space-y-1.5 border-b border-[var(--border-hairline)] p-2">
                <div className="flex gap-1 text-[10.5px]">
                  <button
                    type="button"
                    onClick={() => setSearchMode('files')}
                    className={`flex-1 rounded py-0.5 font-semibold ${
                      searchMode === 'files'
                        ? 'bg-indigo-500/20 text-sky-200'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Archivos
                  </button>
                  <button
                    type="button"
                    onClick={() => setSearchMode('code')}
                    className={`flex-1 rounded py-0.5 font-semibold ${
                      searchMode === 'code'
                        ? 'bg-indigo-500/20 text-sky-200'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    En código
                  </button>
                </div>
                <form onSubmit={handleGlobalSearch} className="relative">
                  <Search
                    size={12}
                    className="pointer-events-none absolute top-2 left-2.5 text-slate-500"
                  />
                  <input
                    type="text"
                    value={fileFilter}
                    onChange={(e) => setFileFilter(e.target.value)}
                    placeholder={
                      searchMode === 'files'
                        ? 'Filtrar archivos...'
                        : 'Buscar texto y Enter...'
                    }
                    className="field-input w-full py-1 pr-2 pl-7 text-[11.5px]"
                  />
                </form>
              </div>

              {/* File Tree or Global Code Search Results */}
              <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
                {loading ? (
                  <div className="p-3 text-[12px] text-slate-500">
                    Cargando proyecto...
                  </div>
                ) : searchMode === 'code' ? (
                  <div className="space-y-1">
                    {searchingCode ? (
                      <div className="p-2 text-[11.5px] text-slate-400">
                        Buscando en archivos...
                      </div>
                    ) : codeMatches.length === 0 ? (
                      <div className="p-2 text-[11.5px] text-slate-500">
                        Escribe un término y presiona Enter para buscar en todo el proyecto.
                      </div>
                    ) : (
                      codeMatches.map((m, idx) => (
                        <button
                          key={`${m.path}-${m.line}-${idx}`}
                          type="button"
                          onClick={() => openFileInEditor(m.path)}
                          className="w-full rounded border border-transparent px-2 py-1 text-left hover:border-sky-500/30 hover:bg-slate-800/60"
                        >
                          <div className="flex items-center justify-between font-mono text-[10.5px] text-sky-300">
                            <span className="truncate">{m.path}</span>
                            <span className="shrink-0 text-slate-500">:{m.line}</span>
                          </div>
                          <div className="truncate font-mono text-[11px] text-slate-400">
                            {m.preview}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                ) : fileTree.length === 0 ? (
                  <div className="p-3 text-[12px] text-slate-500">
                    Sin archivos que coincidan.
                  </div>
                ) : (
                  renderTreeNodes(fileTree)
                )}
              </div>

              {/* Explorer Footer attribution legend */}
              <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-2.5 py-1.5 text-[10.5px] text-slate-500">
                <span>{snapshot?.files.length || 0} archivos</span>
                <span>N=Nuevo · M=Editado</span>
              </div>
            </aside>
          )}

          {/* Explorer resize handle */}
          {explorerOpen && !previewFullscreen && viewMode !== 'preview' && (
            <div
              role="separator"
              aria-orientation="vertical"
              onMouseDown={(e) => {
                const startX = e.clientX;
                const startW = explorerWidth;
                const onMove = (ev: MouseEvent) => {
                  setExplorerWidth(
                    Math.max(180, Math.min(440, startW + (ev.clientX - startX)))
                  );
                };
                const onUp = () => {
                  window.removeEventListener('mousemove', onMove);
                  window.removeEventListener('mouseup', onUp);
                };
                window.addEventListener('mousemove', onMove);
                window.addEventListener('mouseup', onUp);
              }}
              className="w-1 cursor-col-resize bg-transparent transition-colors hover:bg-sky-500/40"
            />
          )}

          {/* Center Code Editor Pane */}
          {!previewFullscreen && viewMode !== 'preview' && (
            <section
              className="flex min-w-0 flex-1 flex-col bg-[#080b13]"
              style={
                viewMode === 'split'
                  ? { flexBasis: `${Math.round(splitRatio * 100)}%`, flexGrow: splitRatio }
                  : undefined
              }
            >
              {/* Tabs Strip + Save/Diff/Find Actions */}
              <div className="surface-panel flex items-center justify-between gap-2 border-b px-2 py-1">
                <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                  {openTabs.map((tab) => {
                    const active = tab.path === activeTabPath;
                    const dirty = tab.content !== tab.savedContent;
                    return (
                      <div
                        key={tab.path}
                        className={`flex max-w-[210px] shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11.5px] ${
                          active
                            ? 'border-sky-400/35 bg-indigo-500/18 text-slate-100'
                            : 'border-transparent bg-slate-900/50 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveTabPath(tab.path)}
                          className="flex min-w-0 items-center gap-1.5 truncate font-mono"
                        >
                          <span className="truncate">{tab.path.split('/').pop()}</span>
                          {dirty && (
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const remaining = openTabs.filter(
                              (t) => t.path !== tab.path
                            );
                            setOpenTabs(remaining);
                            if (activeTabPath === tab.path) {
                              setActiveTabPath(remaining[0]?.path || '');
                            }
                          }}
                          className="rounded p-0.5 text-slate-500 hover:text-rose-300"
                          aria-label={`Cerrar ${tab.path}`}
                        >
                          <X size={11} />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {activeTab && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFindOpen((v) => !v)}
                      className="btn-base px-2 py-1 text-[11px]"
                      title="Buscar en archivo (Ctrl+F)"
                    >
                      <Search size={12} />
                    </button>
                    <button
                      type="button"
                      disabled={activeFileBackups.length === 0}
                      onClick={() => {
                        setDiffModalOpen(true);
                        if (activeFileBackups[0]) {
                          loadBackupDiff(activeFileBackups[0].id);
                        }
                      }}
                      className="btn-base px-2 py-1 text-[11px]"
                      title={
                        activeFileBackups.length > 0
                          ? `Comparar con backups (${activeFileBackups.length})`
                          : 'Sin backups previos para este archivo'
                      }
                    >
                      <GitCompare size={12} />
                      Diff ({activeFileBackups.length})
                    </button>
                    <button
                      type="button"
                      disabled={!isDirty || savingPath === activeTab.path}
                      onClick={handleSaveActiveFile}
                      className="btn-base btn-primary px-2.5 py-1 text-[11.5px]"
                      title="Guardar cambios con backup automático (Ctrl+S)"
                    >
                      <Save size={12} />
                      {savingPath === activeTab.path ? 'Guardando...' : 'Guardar'}
                    </button>
                  </div>
                )}
              </div>

              {/* In-file Find Bar */}
              {findOpen && activeTab && (
                <div className="flex items-center gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-1.5 text-[12px]">
                  <Search size={13} className="text-sky-400" />
                  <input
                    type="text"
                    autoFocus
                    value={findQuery}
                    onChange={(e) => setFindQuery(e.target.value)}
                    placeholder="Buscar dentro de este archivo..."
                    className="field-input flex-1 py-0.5 text-[12px]"
                  />
                  <span className="tabular-nums text-[11px] text-slate-400">
                    {findQuery ? `${findMatchCount} coincidencia(s)` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setFindOpen(false);
                      setFindQuery('');
                    }}
                    className="text-slate-400 hover:text-slate-200"
                  >
                    <X size={13} />
                  </button>
                </div>
              )}

              {/* Editor Canvas with Line Numbers + Syntax Highlight Overlay */}
              {activeTab ? (
                <div className="relative flex min-h-0 flex-1 overflow-hidden">
                  {/* Line Numbers Gutter */}
                  <div
                    ref={gutterRef}
                    aria-hidden="true"
                    className="w-12 shrink-0 select-none overflow-hidden border-r border-[var(--border-hairline)] bg-[#060911] py-3 pr-2 text-right font-mono text-[12px] leading-[1.6] text-slate-600 tabular-nums"
                  >
                    {activeLines.map((_, idx) => (
                      <div key={idx}>{idx + 1}</div>
                    ))}
                  </div>

                  {/* Highlighted layer + Transparent Editable Textarea */}
                  <div className="relative min-w-0 flex-1 overflow-hidden">
                    <pre
                      ref={codeHighlightRef}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre p-3 font-mono text-[12.5px] leading-[1.6] text-slate-200"
                    >
                      {activeLines.map((line, idx) => (
                        <div key={idx}>{highlightLineTokens(line, activeLanguage)}</div>
                      ))}
                    </pre>
                    <textarea
                      ref={codeTextareaRef}
                      value={activeTab.content}
                      disabled={activeTab.loading}
                      spellCheck={false}
                      wrap="off"
                      onScroll={syncEditorScroll}
                      onClick={(e) => updateCursorFromEvent(e.currentTarget)}
                      onKeyUp={(e) => updateCursorFromEvent(e.currentTarget)}
                      onChange={(e) => {
                        const val = e.target.value;
                        setOpenTabs((prev) =>
                          prev.map((t) =>
                            t.path === activeTab.path ? { ...t, content: val } : t
                          )
                        );
                        updateCursorFromEvent(e.currentTarget);
                      }}
                      className="relative z-10 h-full w-full resize-none overflow-auto whitespace-pre border-0 bg-transparent p-3 font-mono text-[12.5px] leading-[1.6] text-transparent caret-sky-400 outline-none selection:bg-sky-500/30"
                    />
                  </div>
                </div>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-slate-400">
                  <FileCode2 size={32} className="mb-2 text-slate-600" />
                  <p className="text-[13px] font-medium text-slate-300">
                    Selecciona un archivo en el explorador para editarlo
                  </p>
                  <p className="mt-1 text-[12px] text-slate-500">
                    Los cambios realizados por agentes o manualmente crean respaldos automáticos.
                  </p>
                </div>
              )}

              {/* Editor Status Bar */}
              {activeTab && (
                <div className="surface-panel flex items-center justify-between border-t px-3 py-1 font-mono text-[11px] text-slate-400">
                  <span className="truncate">{activeTab.path}</span>
                  <div className="flex shrink-0 items-center gap-3 tabular-nums">
                    <span>
                      Ln {cursorInfo.line}, Col {cursorInfo.col}
                    </span>
                    <span>{activeLanguage}</span>
                    {isDirty ? (
                      <span className="text-amber-300">Sin guardar</span>
                    ) : (
                      <span className="text-emerald-400">Sincronizado</span>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Split resize handle */}
          {!previewFullscreen && viewMode === 'split' && (
            <div
              role="separator"
              aria-orientation="vertical"
              onMouseDown={(e) => {
                const container = splitContainerRef.current;
                if (!container) return;
                const rect = container.getBoundingClientRect();
                const usable = rect.width - (explorerOpen ? explorerWidth : 0);
                const leftOffset = rect.left + (explorerOpen ? explorerWidth : 0);
                const onMove = (ev: MouseEvent) => {
                  if (usable <= 0) return;
                  const ratio = (ev.clientX - leftOffset) / usable;
                  setSplitRatio(Math.max(0.25, Math.min(0.75, ratio)));
                };
                const onUp = () => {
                  window.removeEventListener('mousemove', onMove);
                  window.removeEventListener('mouseup', onUp);
                };
                window.addEventListener('mousemove', onMove);
                window.addEventListener('mouseup', onUp);
              }}
              className="w-1.5 cursor-col-resize bg-[var(--border-hairline)] transition-colors hover:bg-sky-400/50"
            />
          )}

          {/* Right Live Preview Pane */}
          {(viewMode === 'preview' || viewMode === 'split' || previewFullscreen) && (
            <section
              className="flex min-w-0 flex-1 flex-col bg-[#06080f]"
              style={
                !previewFullscreen && viewMode === 'split'
                  ? {
                      flexBasis: `${Math.round((1 - splitRatio) * 100)}%`,
                      flexGrow: 1 - splitRatio,
                    }
                  : undefined
              }
            >
              <div className="surface-panel flex items-center justify-between gap-2 border-b px-3 py-1.5 text-[11.5px]">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
                  <span className="shrink-0 font-semibold text-slate-200">Vista previa en vivo</span>
                  {snapshot?.htmlEntries && snapshot.htmlEntries.length > 1 ? (
                    <select
                      value={activePreviewEntry}
                      onChange={(e) => {
                        setSelectedPreviewEntry(e.target.value);
                        setPreviewErrors([]);
                        setPreviewVersion((v) => v + 1);
                      }}
                      aria-label="Punto de entrada HTML en vista previa"
                      className="field-input max-w-[220px] py-0.5 font-mono text-[11px]"
                    >
                      {snapshot.htmlEntries.map((entry) => (
                        <option key={entry} value={entry}>
                          /{entry}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="truncate font-mono text-[11px] text-slate-500">
                      /live-preview/{activePreviewEntry} · {snapshot?.projectType || 'empty'}
                    </span>
                  )}
                </div>
                <span className="shrink-0 text-[11px] text-slate-400">
                  {viewport === 'desktop'
                    ? 'Desktop 100%'
                    : viewport === 'tablet'
                      ? 'Tablet 768px'
                      : 'Mobile 390px'}
                </span>
              </div>

              <div className="flex min-h-0 flex-1 items-stretch justify-center overflow-auto bg-[radial-gradient(circle_at_top,rgba(56,189,248,0.06),transparent_60%)] p-3">
                {snapshot?.hasIndexHtml ? (
                  <div
                    className={`flex flex-col overflow-hidden rounded-xl border border-slate-700/60 bg-white shadow-2xl transition-all duration-200 ${
                      viewport === 'desktop' ? 'w-full' : ''
                    }`}
                    style={
                      viewport === 'tablet'
                        ? { width: '768px', maxWidth: '100%' }
                        : viewport === 'mobile'
                          ? { width: '390px', maxWidth: '100%' }
                          : undefined
                    }
                  >
                    {previewIframeSrc ? (
                      <iframe
                        key={`${snapshot.activePath}_${activePreviewEntry}_${previewVersion}`}
                        src={previewIframeSrc}
                        title="MINATO Live Preview"
                        sandbox="allow-scripts allow-forms allow-modals"
                        referrerPolicy="no-referrer"
                        className="h-full min-h-[280px] w-full flex-1 border-0 bg-white"
                      />
                    ) : (
                      <div className="flex h-full min-h-[280px] w-full flex-1 items-center justify-center bg-slate-950 text-xs text-slate-400">
                        Preparando entorno aislado de vista previa...
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex max-w-lg flex-col items-center justify-center self-center rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center shadow-xl">
                    <Globe size={34} className="mb-3 text-sky-400" />
                    <h3 className="text-[15px] font-semibold text-slate-100">
                      Proyecto {snapshot?.projectType === 'python' ? 'Python / Backend' : 'Node / CLI'}:{' '}
                      {snapshot?.projectName || 'Sin proyecto'}
                    </h3>
                    <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-400">
                      Este proyecto no contiene un punto de entrada <code className="text-sky-300">index.html</code> para renderizar en navegador. Puedes ejecutar sus pruebas o crear una aplicación web interactiva.
                    </p>
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleControlledAction('tests')}
                        className="btn-base py-1.5 text-[12px]"
                      >
                        <Play size={12} />
                        Ejecutar Pruebas
                      </button>
                      <button
                        type="button"
                        onClick={() => handleControlledAction('diagnostics')}
                        className="btn-base py-1.5 text-[12px]"
                      >
                        <AlertTriangle size={12} />
                        Diagnóstico estático
                      </button>
                      <button
                        type="button"
                        onClick={handleCreateWebTemplate}
                        className="btn-base btn-primary py-1.5 text-[12px]"
                      >
                        <Globe size={12} />
                        Crear Web App Demo
                      </button>
                    </div>
                    {testsOutput && (
                      <pre className="mt-4 max-h-40 w-full overflow-auto rounded-lg border border-[var(--border-hairline)] bg-[#060911] p-3 text-left font-mono text-[11px] text-slate-300">
                        {testsOutput}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}
        </div>

        {/* Bottom Console Drawer Resize Handle */}
        {consoleOpen && !previewFullscreen && (
          <div
            role="separator"
            aria-orientation="horizontal"
            onMouseDown={(e) => {
              const startY = e.clientY;
              const startH = consoleHeight;
              const onMove = (ev: MouseEvent) => {
                setConsoleHeight(
                  Math.max(120, Math.min(460, startH - (ev.clientY - startY)))
                );
              };
              const onUp = () => {
                window.removeEventListener('mousemove', onMove);
                window.removeEventListener('mouseup', onUp);
              };
              window.addEventListener('mousemove', onMove);
              window.addEventListener('mouseup', onUp);
            }}
            className="h-1.5 cursor-row-resize bg-[var(--border-hairline)] transition-colors hover:bg-sky-400/50"
          />
        )}

        {/* Collapsible Bottom Console Drawer */}
        {!previewFullscreen && (
          <div
            className="surface-panel flex shrink-0 flex-col border-t"
            style={{ height: consoleOpen ? `${consoleHeight}px` : '34px' }}
          >
            {/* Console Tabs Header */}
            <div className="flex h-[34px] shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-3 text-[11.5px]">
              <div className="flex items-center gap-1 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => {
                    setConsoleTab('activity');
                    setConsoleOpen(true);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium ${
                    consoleTab === 'activity' && consoleOpen
                      ? 'bg-indigo-500/20 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Activity size={12} />
                  Actividad de agentes ({snapshot?.activityLog.length || 0})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConsoleTab('errors');
                    setConsoleOpen(true);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium ${
                    consoleTab === 'errors' && consoleOpen
                      ? 'bg-indigo-500/20 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <AlertTriangle size={12} />
                  Errores y advertencias ({diagnostics.length + previewErrors.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConsoleTab('build');
                    setConsoleOpen(true);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium ${
                    consoleTab === 'build' && consoleOpen
                      ? 'bg-indigo-500/20 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Hammer size={12} />
                  Build
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConsoleTab('tests');
                    setConsoleOpen(true);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium ${
                    consoleTab === 'tests' && consoleOpen
                      ? 'bg-indigo-500/20 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <TestTube2 size={12} />
                  Pruebas
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConsoleTab('terminal');
                    setConsoleOpen(true);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium ${
                    consoleTab === 'terminal' && consoleOpen
                      ? 'bg-indigo-500/20 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Terminal size={12} />
                  Terminal controlada
                </button>
              </div>

              <button
                type="button"
                onClick={() => setConsoleOpen((v) => !v)}
                className="rounded p-1 text-slate-400 hover:text-slate-200"
                title={consoleOpen ? 'Contraer consola' : 'Expandir consola'}
              >
                {consoleOpen ? <PanelBottomClose size={14} /> : <PanelBottomOpen size={14} />}
              </button>
            </div>

            {/* Console Content */}
            {consoleOpen && (
              <div className="min-h-0 flex-1 overflow-y-auto bg-[#060911] p-2.5 font-mono text-[11.5px]">
                {consoleTab === 'activity' && (
                  <div className="space-y-1">
                    {!snapshot || snapshot.activityLog.length === 0 ? (
                      <div className="text-slate-500">
                        Sin eventos recientes. Cuando los agentes o tú editen archivos o ejecuten builds/pruebas, aparecerán aquí en tiempo real.
                      </div>
                    ) : (
                      snapshot.activityLog.map((ev) => (
                        <div
                          key={ev.id}
                          className="flex items-center justify-between gap-3 rounded px-2 py-1 hover:bg-slate-900/70"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                ev.status === 'error'
                                  ? 'bg-rose-400'
                                  : ev.status === 'warning'
                                    ? 'bg-amber-400'
                                    : ev.status === 'running'
                                      ? 'bg-sky-400'
                                      : 'bg-emerald-400'
                              }`}
                            />
                            <span className="shrink-0 font-semibold text-sky-300">
                              {ev.agentName || 'Sistema'}
                            </span>
                            <span className="truncate text-slate-300">{ev.message}</span>
                          </div>
                          <div className="flex shrink-0 items-center gap-2 text-[10.5px] text-slate-500">
                            {ev.path && (
                              <button
                                type="button"
                                onClick={() => openFileInEditor(ev.path!)}
                                className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-sky-300 hover:bg-sky-500/20"
                              >
                                Abrir {ev.path}
                              </button>
                            )}
                            <span>{new Date(ev.timestamp).toLocaleTimeString()}</span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {consoleTab === 'errors' && (
                  <div className="space-y-1.5">
                    {previewErrors.map((err) => (
                      <div
                        key={err.id}
                        className={`rounded border px-2.5 py-1.5 ${
                          err.kind === 'error'
                            ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                            : 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                        }`}
                      >
                        <span className="font-semibold">[Preview {err.kind}]</span>{' '}
                        {err.message} {err.detail ? `(${err.detail})` : ''}
                      </div>
                    ))}
                    {diagnostics.map((d, idx) => (
                      <button
                        key={`${d.file}-${d.line}-${idx}`}
                        type="button"
                        onClick={() => openFileInEditor(d.file)}
                        className="flex w-full items-center justify-between rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-left text-amber-200 hover:bg-amber-500/15"
                      >
                        <span>
                          <span className="font-semibold text-sky-300">
                            {d.file}:{d.line}
                          </span>{' '}
                          — {d.message}
                        </span>
                        <span className="text-[10px] uppercase">{d.severity || 'error'}</span>
                      </button>
                    ))}
                    {previewErrors.length === 0 && diagnostics.length === 0 && (
                      <div className="text-emerald-400">
                        Sin errores de runtime ni diagnósticos pendientes. Pulsa "Diagnóstico" para analizar TypeScript, JS, HTML, CSS y Python.
                      </div>
                    )}
                  </div>
                )}

                {consoleTab === 'build' && (
                  <div>
                    {buildOutput ? (
                      <pre
                        className={`whitespace-pre-wrap ${
                          buildOk ? 'text-emerald-300' : 'text-rose-200'
                        }`}
                      >
                        {buildOutput}
                      </pre>
                    ) : (
                      <div className="text-slate-500">
                        Pulsa "Build" en la barra superior para compilar y verificar el proyecto activo.
                      </div>
                    )}
                  </div>
                )}

                {consoleTab === 'tests' && (
                  <div>
                    {testsOutput ? (
                      <pre
                        className={`whitespace-pre-wrap ${
                          testsOk ? 'text-emerald-300' : 'text-rose-200'
                        }`}
                      >
                        {testsOutput}
                      </pre>
                    ) : (
                      <div className="text-slate-500">
                        Pulsa "Tests" para ejecutar las pruebas reales del proyecto.
                      </div>
                    )}
                  </div>
                )}

                {consoleTab === 'terminal' && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {['git status', 'git diff', 'ls -la', 'python3 -m unittest'].map(
                        (preset) => (
                          <button
                            key={preset}
                            type="button"
                            disabled={runningTerminal}
                            onClick={() => {
                              setTerminalCmd(preset);
                              handleRunTerminal(preset);
                            }}
                            className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:border-sky-500/40 hover:text-sky-200"
                          >
                            {preset}
                          </button>
                        )
                      )}
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleRunTerminal();
                      }}
                      className="flex gap-2"
                    >
                      <input
                        type="text"
                        value={terminalCmd}
                        onChange={(e) => setTerminalCmd(e.target.value)}
                        placeholder="Comando permitido (git status, ls, pytest, python3 -m unittest, node --check...)"
                        className="field-input flex-1 py-1 font-mono text-[11.5px]"
                      />
                      <button
                        type="submit"
                        disabled={runningTerminal}
                        className="btn-base btn-primary py-1 text-[11.5px]"
                      >
                        <Play size={11} />
                        Ejecutar
                      </button>
                    </form>
                    {terminalOutput && (
                      <pre className="whitespace-pre-wrap rounded border border-[var(--border-hairline)] bg-slate-950 p-2 text-slate-200">
                        {terminalOutput}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Backup Diff & Restore Modal */}
      {activeTab && (
        <DiffBackupModal
          open={diffModalOpen}
          filePath={activeTab.path}
          backups={activeFileBackups}
          selectedBackupId={diffBackupId}
          diffLoading={diffLoading}
          diffPatch={diffPatch}
          onSelectBackup={loadBackupDiff}
          onRestoreBackup={handleRestoreBackupFromDiff}
          onClose={() => setDiffModalOpen(false)}
        />
      )}
    </div>
  );
}
