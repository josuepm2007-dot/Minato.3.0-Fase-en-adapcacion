import React, { useState } from 'react';
import {
  CheckCircle2,
  FolderGit2,
  FolderOpen,
  GitBranch,
  Loader2,
  Network,
  ShieldCheck,
  Stethoscope,
  Trash2,
} from 'lucide-react';
import type { RepoSource } from '../types';
import {
  apiFetch,
  readJsonResponse,
  requestServerApproval,
} from '../utils/http';

interface ReposTabProps {
  repos: RepoSource[];
  activeProjectPath: string;
  onRefreshRepos: () => Promise<void>;
  onRefreshWorkspace: () => Promise<void>;
  onOpenInWorkspace: () => void;
  onAnalyzeInGlobalChat: (repo: RepoSource, summaryText: string) => void;
  onConfirm: (
    title: string,
    message: string,
    variant?: 'info' | 'warning' | 'danger'
  ) => Promise<boolean>;
  onAlert: (title: string, message: string) => Promise<void>;
  onStatusMessage: (msg: string) => void;
}

export function ReposTab({
  repos,
  activeProjectPath,
  onRefreshRepos,
  onRefreshWorkspace,
  onOpenInWorkspace,
  onAnalyzeInGlobalChat,
  onConfirm,
  onAlert,
  onStatusMessage,
}: ReposTabProps) {
  const [url, setUrl] = useState('');
  const [branch, setBranch] = useState('');
  const [name, setName] = useState('');
  const [importing, setImporting] = useState(false);
  const [diagnosingPath, setDiagnosingPath] = useState('');
  const [diagnosisOutput, setDiagnosisOutput] = useState<{
    repoName: string;
    report: string;
  } | null>(null);

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = url.trim();
    if (!cleanUrl) {
      await onAlert('Repositorios', 'Ingresa la URL HTTPS del repositorio en GitHub.');
      return;
    }
    const ok = await onConfirm(
      'Importar repositorio desde GitHub',
      `Se descargará de forma segura el snapshot ZIP de:\n${cleanUrl}\n\nNo se ejecutará ningún script automático (postinstall/build). ¿Continuar?`,
      'info'
    );
    if (!ok) return;

    setImporting(true);
    onStatusMessage('Descargando e inspeccionando repositorio en sandbox...');
    try {
      const approvalToken = await requestServerApproval('repo_import', {
        url: cleanUrl,
        branch: branch.trim(),
      });
      const res = await apiFetch('/api/repos/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: cleanUrl,
          branch: branch.trim() || undefined,
          name: name.trim() || undefined,
          approvalToken,
        }),
      });
      const data = await readJsonResponse<{ repo: RepoSource }>(
        res,
        'No se pudo importar el repositorio.'
      );
      setUrl('');
      setBranch('');
      setName('');
      await onRefreshRepos();
      await onRefreshWorkspace();
      onStatusMessage(
        `Repositorio importado y activado: ${data.repo.name} (${data.repo.fileCount} archivos)`
      );
    } catch (err: unknown) {
      await onAlert(
        'Importar repositorio',
        err instanceof Error ? err.message : String(err)
      );
      onStatusMessage('Error importando repositorio');
    } finally {
      setImporting(false);
    }
  };

  const handleActivate = async (repo: RepoSource) => {
    try {
      const res = await apiFetch('/api/repos/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localPath: repo.localPath }),
      });
      await readJsonResponse(res, 'No se pudo activar el proyecto.');
      await onRefreshWorkspace();
      await onRefreshRepos();
      onStatusMessage(`Proyecto activo: ${repo.name}`);
      onOpenInWorkspace();
    } catch (err: unknown) {
      await onAlert('Repositorios', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDiagnose = async (repo: RepoSource) => {
    setDiagnosingPath(repo.localPath);
    try {
      const res = await apiFetch('/api/repos/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localPath: repo.localPath }),
      });
      const data = await readJsonResponse<{ report: string }>(
        res,
        'Error ejecutando diagnóstico estático.'
      );
      setDiagnosisOutput({
        repoName: repo.name,
        report: data.report,
      });
    } catch (err: unknown) {
      await onAlert('Diagnóstico', err instanceof Error ? err.message : String(err));
    } finally {
      setDiagnosingPath('');
    }
  };

  const handleDeleteRecord = async (repo: RepoSource) => {
    if (repo.sourceType === 'local') return;
    const ok = await onConfirm(
      'Quitar registro de repositorio',
      `¿Quitar "${repo.name}" de la lista de repositorios importados? (Los archivos en el sandbox se conservan).`,
      'warning'
    );
    if (!ok) return;
    try {
      const res = await apiFetch(`/api/repos/${encodeURIComponent(repo.id)}`, {
        method: 'DELETE',
      });
      await readJsonResponse(res, 'No se pudo quitar el registro.');
      await onRefreshRepos();
    } catch (err: unknown) {
      await onAlert('Repositorios', err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="surface-canvas flex h-full min-h-0 flex-col">
      <div className="surface-panel flex flex-wrap items-center justify-between gap-3 border-b px-6 py-3">
        <div className="flex items-center gap-2.5">
          <FolderGit2 size={16} className="text-amber-400" />
          <div>
            <h2 className="text-[14px] font-semibold text-slate-100">
              Gestión de Repositorios y Código Fuente
            </h2>
            <p className="text-[12px] text-slate-400">
              Importación estática desde GitHub HTTPS sin ejecución automática de scripts
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11.5px] text-emerald-300">
          <ShieldCheck size={13} />
          Sandbox aislado · Sin scripts automáticos
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-5xl space-y-6">
          {/* Import Form */}
          <form
            onSubmit={handleImport}
            className="surface-panel space-y-4 rounded-xl border p-5"
          >
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-slate-100">
              <GitBranch size={15} className="text-sky-400" />
              Importar repositorio público desde GitHub
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-[2fr_1fr_1fr]">
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://github.com/usuario/repositorio"
                className="field-input font-mono text-[12.5px]"
              />
              <input
                type="text"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="Rama (opcional: main)"
                className="field-input font-mono text-[12.5px]"
              />
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nombre local (opcional)"
                className="field-input text-[12.5px]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[12px] text-slate-400">
                Descarga protegida contra zip-bombs, traversal y archivos secretos (.env, claves).
              </span>
              <button
                type="submit"
                disabled={importing}
                className="btn-base btn-primary text-[12.5px]"
              >
                {importing ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    Importando...
                  </>
                ) : (
                  <>
                    <FolderGit2 size={13} />
                    Importar al Workspace
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Diagnosis Report Panel */}
          {diagnosisOutput && (
            <section className="surface-panel rounded-xl border border-sky-500/35 p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-semibold text-sky-300">
                  Diagnóstico estático: {diagnosisOutput.repoName}
                </h3>
                <button
                  type="button"
                  onClick={() => setDiagnosisOutput(null)}
                  className="text-[12px] text-slate-400 hover:text-slate-200"
                >
                  Cerrar
                </button>
              </div>
              <pre className="max-h-60 overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3 font-mono text-[11.5px] leading-relaxed text-slate-300 whitespace-pre-wrap">
                {diagnosisOutput.report}
              </pre>
            </section>
          )}

          {/* Repositories List */}
          <section className="space-y-3">
            <h3 className="text-[13px] font-semibold text-slate-200">
              Proyectos y repositorios disponibles ({repos.length})
            </h3>
            {repos.length === 0 ? (
              <div className="surface-panel rounded-xl border border-dashed p-8 text-center text-[13px] text-slate-500">
                No hay repositorios todavía. Importa uno desde GitHub arriba o crea un proyecto en Proyectos (Workspace).
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                {repos.map((repo) => {
                  const isActive = repo.localPath === activeProjectPath;
                  return (
                    <article
                      key={repo.id}
                      className={`surface-panel flex flex-col justify-between gap-3 rounded-xl border p-4 ${
                        isActive ? 'border-sky-500/45' : ''
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <h4 className="truncate text-[14px] font-semibold text-slate-100">
                                {repo.name}
                              </h4>
                              {isActive && (
                                <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10.5px] text-emerald-300">
                                  <CheckCircle2 size={11} />
                                  Activo
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
                              {repo.remoteUrl || repo.localPath}
                            </div>
                          </div>

                          {repo.sourceType === 'github_https' && (
                            <button
                              type="button"
                              onClick={() => handleDeleteRecord(repo)}
                              title="Quitar de lista"
                              className="btn-base btn-ghost p-1 text-slate-400 hover:text-rose-400"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>

                        <div className="tabular-nums text-[12px] text-slate-300">
                          {repo.fileCount} archivo(s) ·{' '}
                          {repo.branch ? `Rama: ${repo.branch}` : 'Local sandbox'}
                        </div>
                        {repo.summary && (
                          <p className="text-[12px] text-slate-400">
                            {repo.summary}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-hairline)] pt-2.5">
                        <button
                          type="button"
                          onClick={() => handleActivate(repo)}
                          className="btn-base py-1 text-[11.5px]"
                        >
                          <FolderOpen size={12} />
                          Abrir en Proyectos
                        </button>
                        <button
                          type="button"
                          disabled={diagnosingPath === repo.localPath}
                          onClick={() => handleDiagnose(repo)}
                          className="btn-base py-1 text-[11.5px] text-sky-300"
                        >
                          <Stethoscope size={12} />
                          {diagnosingPath === repo.localPath
                            ? 'Analizando...'
                            : 'Diagnosticar'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onAnalyzeInGlobalChat(
                              repo,
                              `Analiza en profundidad el repositorio "${repo.name}" (${repo.fileCount} archivos, ruta ${repo.localPath}). Propón arquitectura, detección de riesgos y mejoras prioritarias.`
                            )
                          }
                          className="btn-base btn-primary py-1 text-[11.5px]"
                        >
                          <Network size={12} />
                          Analizar en Chat Global
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
