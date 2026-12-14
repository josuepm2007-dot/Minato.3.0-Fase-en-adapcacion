import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Clock,
  RefreshCw,
  Square,
  XCircle,
} from 'lucide-react';
import type { TaskRecord, TaskStatus, TaskType } from '../types';
import { apiFetch, readJsonResponse } from '../utils/http';

interface TasksTabProps {
  tasks: TaskRecord[];
  onRefreshTasks: () => Promise<void>;
  onAlert: (title: string, message: string) => Promise<void>;
}

const STATUS_META: Record<
  TaskStatus,
  { label: string; colorClass: string }
> = {
  queued: { label: 'En cola', colorClass: 'text-slate-300' },
  running: { label: 'En ejecución', colorClass: 'text-sky-400' },
  completed: { label: 'Completada', colorClass: 'text-emerald-400' },
  failed: { label: 'Fallida', colorClass: 'text-rose-400' },
  cancelled: { label: 'Cancelada', colorClass: 'text-amber-400' },
};

const TYPE_LABELS: Record<TaskType, string> = {
  global_chat: 'Chat Global',
  image_gen: 'Multimedia',
  repo_import: 'Repositorio',
  doc_analysis: 'Documento',
  agent_task: 'Agente',
};

export function TasksTab({ tasks, onRefreshTasks, onAlert }: TasksTabProps) {
  const [statusFilter, setStatusFilter] = useState<TaskStatus | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<TaskType | 'all'>('all');
  const [refreshing, setRefreshing] = useState(false);

  const hasActive = tasks.some(
    (t) => t.status === 'running' || t.status === 'queued'
  );

  // Auto-poll every 3s while tasks are running
  useEffect(() => {
    if (!hasActive) return;
    const timer = window.setInterval(() => {
      onRefreshTasks().catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [hasActive, onRefreshTasks]);

  const filtered = useMemo(() => {
    return tasks.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (typeFilter !== 'all' && t.type !== typeFilter) return false;
      return true;
    });
  }, [tasks, statusFilter, typeFilter]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshTasks();
    } finally {
      setRefreshing(false);
    }
  };

  const handleCancel = async (task: TaskRecord) => {
    try {
      const res = await apiFetch(
        `/api/tasks/${encodeURIComponent(task.id)}/cancel`,
        { method: 'POST' }
      );
      await readJsonResponse(res, 'No se pudo cancelar la tarea.');
      await onRefreshTasks();
    } catch (err: unknown) {
      await onAlert('Centro de tareas', err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="surface-canvas flex h-full min-h-0 flex-col">
      <div className="surface-panel flex flex-wrap items-center justify-between gap-3 border-b px-6 py-3">
        <div className="flex items-center gap-2.5">
          <Activity size={16} className="text-emerald-400" />
          <div>
            <h2 className="text-[14px] font-semibold text-slate-100">
              Centro de Tareas y Automatización
            </h2>
            <p className="text-[12px] text-slate-400">
              Seguimiento de ejecuciones paralelas, generaciones multimedia e importaciones
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as TaskStatus | 'all')
            }
            aria-label="Filtrar por estado"
            className="field-input py-1.5 text-[12px]"
          >
            <option value="all">Todos los estados</option>
            <option value="running">En ejecución</option>
            <option value="completed">Completadas</option>
            <option value="failed">Fallidas</option>
            <option value="cancelled">Canceladas</option>
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as TaskType | 'all')}
            aria-label="Filtrar por tipo"
            className="field-input py-1.5 text-[12px]"
          >
            <option value="all">Todos los tipos</option>
            <option value="global_chat">Chat Global</option>
            <option value="image_gen">Multimedia</option>
            <option value="repo_import">Repositorios</option>
            <option value="agent_task">Agentes</option>
          </select>

          <button
            type="button"
            onClick={handleManualRefresh}
            className="btn-base py-1.5 text-[12px]"
          >
            <RefreshCw
              size={12}
              className={refreshing ? 'animate-spin' : ''}
            />
            Actualizar
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        {filtered.length === 0 ? (
          <div className="mx-auto max-w-xl rounded-xl border border-dashed border-slate-800 p-10 text-center text-[13px] text-slate-500">
            No hay tareas registradas con los filtros actuales.
          </div>
        ) : (
          <div className="mx-auto max-w-5xl space-y-3">
            {filtered.map((task) => {
              const st = STATUS_META[task.status] || STATUS_META.queued;
              return (
                <article
                  key={task.id}
                  className="surface-panel rounded-xl border p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10.5px] text-indigo-300">
                          {TYPE_LABELS[task.type]}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[12px] font-semibold ${st.colorClass}`}
                        >
                          {task.status === 'completed' ? (
                            <CheckCircle2 size={13} />
                          ) : task.status === 'failed' ? (
                            <XCircle size={13} />
                          ) : (
                            <Clock size={13} />
                          )}
                          {st.label}
                        </span>
                        <span className="tabular-nums font-mono text-[11px] text-slate-500">
                          {new Date(task.startedAt).toLocaleString()}
                        </span>
                      </div>

                      <h3 className="text-[13.5px] font-semibold text-slate-100">
                        {task.title}
                      </h3>
                      {task.resultSummary && (
                        <p className="text-[12px] text-slate-300">
                          {task.resultSummary}
                        </p>
                      )}
                      {task.error && (
                        <p className="text-[12px] text-rose-300">
                          {task.error}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      <span className="tabular-nums font-mono text-[12px] text-slate-400">
                        {task.durationMs
                          ? `${(task.durationMs / 1000).toFixed(1)}s`
                          : `${task.progress}%`}
                      </span>
                      {(task.status === 'running' ||
                        task.status === 'queued') && (
                        <button
                          type="button"
                          onClick={() => handleCancel(task)}
                          className="btn-base btn-danger py-1 text-[11.5px]"
                        >
                          <Square size={11} />
                          Cancelar
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full transition-all ${
                        task.status === 'failed'
                          ? 'bg-rose-500'
                          : task.status === 'cancelled'
                            ? 'bg-amber-400'
                            : task.status === 'completed'
                              ? 'bg-emerald-400'
                              : 'bg-sky-400'
                      }`}
                      style={{ width: `${Math.max(4, task.progress)}%` }}
                    />
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
