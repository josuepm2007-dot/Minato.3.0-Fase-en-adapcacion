import React, { useMemo, useState } from 'react';
import {
  Brain,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderGit2,
  FolderPlus,
  GitBranch,
  Plus,
  Save,
  SendToBack,
  Trash2,
} from 'lucide-react';
import type { OperationLog, WorkspaceFile, WorkspaceProject } from '../types';
import { apiFetch, readJsonResponse, requestServerApproval } from '../utils/http';

interface WorkspaceTabProps {
  activePath: string;
  projects: WorkspaceProject[];
  files: WorkspaceFile[];
  operations: OperationLog[];
  onRefresh: (query?: string) => Promise<void>;
  onRefreshBackups: () => Promise<void>;
  onSendSelectionToChat: (fileRef: string, snippet: string) => void;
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
  onAlert: (title: string, message: string) => Promise<void>;
  onOpenProjectMemory?: () => void;
  onOpenRepos?: () => void;
}

interface TreeNode {
  name: string;
  path: string;
  isFile: boolean;
  children: TreeNode[];
}

function buildTree(files: WorkspaceFile[]): TreeNode[] {
  const root: TreeNode[] = [];
  const dirMap = new Map<string, TreeNode>();

  for (const file of files) {
    const parts = file.path.split('/');
    let parentChildren = root;
    let prefix = '';

    for (let i = 0; i < parts.length - 1; i++) {
      prefix = prefix ? `${prefix}/${parts[i]}` : parts[i];
      let dirNode = dirMap.get(prefix);
      if (!dirNode) {
        dirNode = {
          name: parts[i],
          path: prefix,
          isFile: false,
          children: [],
        };
        dirMap.set(prefix, dirNode);
        parentChildren.push(dirNode);
      }
      parentChildren = dirNode.children;
    }

    parentChildren.push({
      name: parts[parts.length - 1],
      path: file.path,
      isFile: true,
      children: [],
    });
  }
  return root;
}

export function WorkspaceTab({
  activePath,
  projects,
  files,
  operations,
  onRefresh,
  onRefreshBackups,
  onSendSelectionToChat,
  onConfirm,
  onPrompt,
  onAlert,
  onOpenProjectMemory,
  onOpenRepos,
}: WorkspaceTabProps) {
  const [filter, setFilter] = useState('');
  const [currentFile, setCurrentFile] = useState<string | null>(null);
  const [editorText, setEditorText] = useState('');
  const [savedText, setSavedText] = useState('');
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set());

  const tree = useMemo(() => buildTree(files), [files]);
  const isDirty = currentFile !== null && editorText !== savedText;

  const handleFilterChange = async (val: string) => {
    setFilter(val);
    await onRefresh(val);
  };

  const handleSelectProject = async (folderPath: string) => {
    if (!folderPath || folderPath === activePath) return;
    try {
      const res = await apiFetch('/api/workspace/projects/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderPath }),
      });
      await readJsonResponse(res, 'Error cambiando proyecto.');
      setCurrentFile(null);
      setEditorText('');
      setSavedText('');
      await onRefresh(filter);
      await onRefreshBackups();
    } catch (err: unknown) {
      await onAlert(
        'Workspace',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleNewSandboxProject = async () => {
    const name = await onPrompt(
      'Nuevo proyecto en sandbox',
      'Nombre del proyecto dentro del entorno sandbox:'
    );
    if (!name || !name.trim()) return;
    try {
      const res = await apiFetch('/api/workspace/projects/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sandboxName: name.trim() }),
      });
      await readJsonResponse(res, 'Error creando proyecto.');
      setCurrentFile(null);
      setEditorText('');
      setSavedText('');
      await onRefresh(filter);
      await onRefreshBackups();
    } catch (err: unknown) {
      await onAlert(
        'Seguridad Workspace',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleRemoveProject = async () => {
    if (!activePath) return;
    const ok = await onConfirm(
      'Quitar proyecto',
      `¿Quitar este proyecto de la lista de acceso?\n\n${activePath}\n\nLos archivos en disco no se eliminarán.`,
      'warning'
    );
    if (!ok) return;
    try {
      const res = await apiFetch('/api/workspace/projects/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderPath: activePath }),
      });
      await readJsonResponse(res, 'Error quitando proyecto.');
      setCurrentFile(null);
      setEditorText('');
      setSavedText('');
      await onRefresh(filter);
      await onRefreshBackups();
    } catch (err: unknown) {
      await onAlert(
        'Workspace',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleOpenFile = async (relPath: string) => {
    try {
      const res = await apiFetch(
        `/api/workspace/file?path=${encodeURIComponent(relPath)}`
      );
      const data = await readJsonResponse<{ content: string }>(
        res,
        'No se pudo abrir.'
      );
      setCurrentFile(relPath);
      setEditorText(data.content);
      setSavedText(data.content);
    } catch (err: unknown) {
      await onAlert(
        'Archivo',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleCreateFile = async () => {
    if (!activePath) {
      await onAlert('Minato AI', 'Autoriza primero una carpeta.');
      return;
    }
    const rel = await onPrompt(
      'Nuevo archivo',
      'Ruta relativa dentro del proyecto:'
    );
    if (!rel || !rel.trim()) return;
    const cleanRel = rel.trim();
    const ok = await onConfirm(
      'Confirmar creación',
      `¿Crear el archivo?\n\n${cleanRel}`,
      'info'
    );
    if (!ok) return;

    try {
      const approvalToken = await requestServerApproval(
        'workspace_file_create',
        { path: cleanRel, content: '' }
      );
      const res = await apiFetch('/api/workspace/file/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: cleanRel, content: '', approvalToken }),
      });
      await readJsonResponse(res, 'Error creando archivo.');
      setCurrentFile(cleanRel);
      setEditorText('');
      setSavedText('');
      await onRefresh(filter);
    } catch (err: unknown) {
      await onAlert('Error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveFile = async () => {
    if (!currentFile) return;
    const ok = await onConfirm(
      'Confirmar modificación',
      `¿Crear una copia de seguridad y modificar?\n\n${currentFile}`,
      'warning'
    );
    if (!ok) return;

    try {
      const approvalToken = await requestServerApproval(
        'workspace_file_save',
        { path: currentFile, content: editorText }
      );
      const res = await apiFetch('/api/workspace/file/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: currentFile,
          content: editorText,
          approvalToken,
        }),
      });
      const data = await readJsonResponse<{ backup?: string }>(
        res,
        'Error guardando archivo.'
      );
      setSavedText(editorText);
      await onAlert('Minato AI', `Archivo guardado.\nBackup:\n${data.backup}`);
      await onRefresh(filter);
      await onRefreshBackups();
    } catch (err: unknown) {
      await onAlert('Error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleGit = async (cmd: string) => {
    if (!activePath) {
      await onAlert('Git', 'Autoriza primero una carpeta.');
      return;
    }
    try {
      const approvalToken = await requestServerApproval('agent_command', {
        command: cmd,
      });
      const res = await apiFetch('/api/agent/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: cmd, approvalToken }),
      });
      const data = await readJsonResponse<{ stdout?: string; stderr?: string }>(
        res,
        'Error git.'
      );
      const out = (data.stdout || data.stderr || '(sin cambios)').trim();
      await onAlert(cmd, out.slice(0, 3500));
    } catch (err: unknown) {
      await onAlert('Git', err instanceof Error ? err.message : String(err));
    }
  };

  const toggleDir = (dirPath: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const renderNodes = (nodes: TreeNode[], depth = 0): React.ReactNode =>
    nodes.map((node) => {
      if (!node.isFile) {
        const isCollapsed = !filter.trim() && collapsedDirs.has(node.path);
        return (
          <div key={node.path}>
            <button
              type="button"
              onClick={() => toggleDir(node.path)}
              style={{ paddingLeft: `${10 + depth * 14}px` }}
              className="flex w-full items-center gap-1.5 rounded-md py-1.5 pr-2 text-left text-[12.5px] text-slate-300 hover:bg-slate-800/50"
            >
              {isCollapsed ? (
                <ChevronRight size={13} className="shrink-0 text-slate-500" />
              ) : (
                <ChevronDown size={13} className="shrink-0 text-slate-500" />
              )}
              <Folder size={13} className="shrink-0 text-sky-400" />
              <span className="truncate">{node.name}</span>
            </button>
            {!isCollapsed && renderNodes(node.children, depth + 1)}
          </div>
        );
      }
      const selected = currentFile === node.path;
      return (
        <button
          key={node.path}
          type="button"
          onClick={() => handleOpenFile(node.path)}
          style={{ paddingLeft: `${26 + depth * 14}px` }}
          className={`flex w-full items-center gap-1.5 rounded-md py-1.5 pr-2 text-left text-[12.5px] ${
            selected
              ? 'bg-indigo-500/20 font-medium text-slate-100'
              : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
          }`}
        >
          <FileCode2 size={13} className="shrink-0 text-indigo-400" />
          <span className="truncate">{node.name}</span>
        </button>
      );
    });

  return (
    <div className="flex h-full min-h-0">
      {/* Left Explorer */}
      <aside className="surface-panel flex w-72 shrink-0 flex-col border-r">
        <div className="space-y-2.5 border-b border-slate-800/80 p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-semibold text-slate-300">
              Explorador de proyecto
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleNewSandboxProject}
                title="Nuevo proyecto"
                aria-label="Nuevo proyecto"
                className="btn-base btn-ghost p-1.5 text-sky-400"
              >
                <FolderPlus size={14} />
              </button>
              <button
                type="button"
                onClick={handleRemoveProject}
                title="Quitar proyecto"
                aria-label="Quitar proyecto"
                className="btn-base btn-ghost p-1.5 text-slate-400 hover:text-rose-400"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>

          <select
            value={activePath}
            onChange={(e) => handleSelectProject(e.target.value)}
            aria-label="Seleccionar proyecto autorizado"
            className="field-input w-full py-1.5 text-[12.5px]"
          >
            {projects.length === 0 ? (
              <option value="">Ninguna carpeta autorizada</option>
            ) : (
              projects.map((p) => (
                <option key={p.path} value={p.path}>
                  {p.name}
                </option>
              ))
            )}
          </select>

          <input
            type="text"
            value={filter}
            onChange={(e) => handleFilterChange(e.target.value)}
            placeholder="Filtrar archivos..."
            className="field-input w-full py-1.5 text-[12.5px]"
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {tree.length === 0 ? (
            <p className="p-3 text-[12.5px] text-slate-500">Sin archivos.</p>
          ) : (
            renderNodes(tree)
          )}
        </div>

        <div className="space-y-2 border-t border-slate-800/80 p-3">
          <button
            type="button"
            onClick={handleCreateFile}
            className="btn-base w-full py-1.5 text-[12px]"
          >
            <Plus size={13} />
            Nuevo archivo
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleGit('git status')}
              className="btn-base min-w-0 justify-center px-2.5 py-1.5 text-[12px]"
            >
              <GitBranch size={12} className="shrink-0" />
              <span className="truncate">Git status</span>
            </button>
            <button
              type="button"
              onClick={() => handleGit('git diff')}
              className="btn-base min-w-0 justify-center px-2.5 py-1.5 text-[12px]"
            >
              <GitBranch size={12} className="shrink-0" />
              <span className="truncate">Git diff</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Right Code Editor + Operations Log */}
      <div className="surface-canvas flex min-w-0 flex-1 flex-col">
        <div className="surface-panel flex min-h-12 flex-wrap items-center justify-between gap-3 border-b px-5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-mono text-[13px] font-medium text-sky-300">
              {currentFile || 'Sin archivo abierto'}
            </span>
            {isDirty && (
              <>
                <span className="text-slate-600" aria-hidden="true">
                  ·
                </span>
                <span className="shrink-0 text-[12px] font-medium text-amber-400">
                  Sin guardar
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenProjectMemory && (
              <button
                type="button"
                onClick={onOpenProjectMemory}
                className="btn-base py-1.5 text-[12px] text-sky-300"
              >
                <Brain size={13} />
                Memoria proyecto
              </button>
            )}
            {onOpenRepos && (
              <button
                type="button"
                onClick={onOpenRepos}
                className="btn-base py-1.5 text-[12px]"
              >
                <FolderGit2 size={13} />
                Repositorios
              </button>
            )}
            <button
              type="button"
              disabled={!editorText.trim()}
              onClick={() =>
                onSendSelectionToChat(
                  currentFile || 'fragmento',
                  editorText.trim()
                )
              }
              className="btn-base py-1.5 text-[12px]"
            >
              <SendToBack size={13} />
              Enviar al chat
            </button>
            <button
              type="button"
              disabled={!currentFile}
              onClick={handleSaveFile}
              className="btn-base btn-primary py-1.5 text-[12px]"
            >
              <Save size={13} />
              Guardar cambios
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-[3] p-4">
          {currentFile ? (
            <textarea
              value={editorText}
              onChange={(e) => setEditorText(e.target.value)}
              spellCheck={false}
              className="field-input h-full w-full resize-none bg-[#070a11] p-4 font-mono text-[13px] leading-relaxed [tab-size:2]"
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center rounded-lg border border-dashed border-slate-800/80 bg-[#070a11]/60 px-6 text-center">
              <FileCode2 size={24} className="mb-3 text-slate-600" />
              <h3 className="text-[14px] font-semibold text-slate-300">
                Ningún archivo abierto
              </h3>
              <p className="mt-1.5 max-w-sm text-[13px] text-slate-500">
                Selecciona cualquier archivo del explorador lateral para inspeccionarlo, editarlo o enviarlo al chat.
              </p>
            </div>
          )}
        </div>

        <div className="surface-panel border-t px-5 py-3">
          <div className="mb-1.5 text-[12px] font-semibold text-slate-400">
            Registro de operaciones
          </div>
          <div className="h-24 overflow-y-auto font-mono text-[11.5px] leading-relaxed text-slate-400">
            {operations.length === 0 ? (
              <span className="text-slate-600">
                Sin operaciones registradas.
              </span>
            ) : (
              operations.map((op, i) => (
                <div key={i} className="truncate">
                  <span className="tabular-nums text-slate-500">
                    {op.timestamp}
                  </span>{' '}
                  · <span className="text-slate-300">{op.action}</span> ·{' '}
                  {op.target} · {op.detail}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
