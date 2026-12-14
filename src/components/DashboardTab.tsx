import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bot,
  Brain,
  Cpu,
  FileText,
  FolderGit2,
  FolderTree,
  Gift,
  Image as ImageIcon,
  Layers,
  MessageSquare,
  Network,
  Plug,
  ShieldCheck,
} from 'lucide-react';
import type {
  AgentProfile,
  GlobalSession,
  MediaAsset,
  PublicProvider,
  RepoSource,
  StoredDocumentItem,
  StudioSettings,
  TabId,
  TaskRecord,
  UsageSummarySnapshot,
} from '../types';
import { apiFetch, readJsonResponse } from '../utils/http';

interface DashboardTabProps {
  activeProjectPath: string;
  providers: PublicProvider[];
  availableProviders: string[];
  agents: AgentProfile[];
  globalSessions: GlobalSession[];
  tasks: TaskRecord[];
  mediaAssets: MediaAsset[];
  documents: StoredDocumentItem[];
  repos: RepoSource[];
  settings: StudioSettings;
  onNavigate: (tab: TabId) => void;
  onToggleFreeMode: (freeOnly: boolean) => Promise<void>;
  onOpenMemoryManager: () => void;
}

export function DashboardTab({
  activeProjectPath,
  providers,
  availableProviders,
  agents,
  globalSessions,
  tasks,
  mediaAssets,
  documents,
  repos,
  settings,
  onNavigate,
  onToggleFreeMode,
  onOpenMemoryManager,
}: DashboardTabProps) {
  const [usage, setUsage] = useState<UsageSummarySnapshot | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch('/api/studio/usage')
      .then(async (res) => {
        if (!res.ok) return;
        const data = await readJsonResponse<UsageSummarySnapshot>(res, '');
        if (active) setUsage(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const enabledAgents = agents.filter((a) => a.enabled);
  const runningTasks = tasks.filter(
    (t) => t.status === 'running' || t.status === 'queued'
  );
  const recentRuns = globalSessions
    .flatMap((s) => s.runs.map((r) => ({ ...r, sessionTitle: s.title })))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 5);

  const projectName = activeProjectPath
    ? activeProjectPath.split('/').pop() || activeProjectPath
    : 'Sin proyecto activo';

  const quickLaunchers: Array<{
    tab: TabId;
    title: string;
    subtitle: string;
    icon: React.ComponentType<{ size?: number; className?: string }>;
    accent: string;
  }> = [
    {
      tab: 'global-chat',
      title: 'Chat Global Multi-Agente',
      subtitle: 'Ejecuta 4, 8 o más IAs en paralelo con síntesis central.',
      icon: Network,
      accent: 'text-sky-400',
    },
    {
      tab: 'chat',
      title: 'Chat IA Individual',
      subtitle: 'Conversación continua con historial, archivos y @menciones.',
      icon: MessageSquare,
      accent: 'text-indigo-400',
    },
    {
      tab: 'media',
      title: 'Generación Multimedia',
      subtitle: 'Crea y edita imágenes y guárdalas directo al proyecto.',
      icon: ImageIcon,
      accent: 'text-emerald-400',
    },
    {
      tab: 'repos',
      title: 'Repositorios GitHub',
      subtitle: 'Importa código vía HTTPS seguro o diagnostica proyectos.',
      icon: FolderGit2,
      accent: 'text-amber-400',
    },
    {
      tab: 'models',
      title: 'Catálogo de Modelos',
      subtitle: 'Explora capacidades, niveles gratuitos y descubre modelos.',
      icon: Cpu,
      accent: 'text-cyan-400',
    },
    {
      tab: 'agents',
      title: 'Agentes IA y Programador',
      subtitle: 'Configura especialistas ilimitados o aplica diffs seguros.',
      icon: Bot,
      accent: 'text-violet-400',
    },
  ];

  return (
    <div className="surface-canvas h-full min-h-0 overflow-y-auto px-6 py-6">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Hero Operations Banner */}
        <section className="surface-panel flex flex-col justify-between gap-4 rounded-xl border p-5 lg:flex-row lg:items-center">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="brand-gradient text-[20px] font-bold tracking-tight">
                MINATO AI STUDIO 3.1
              </h1>
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11.5px] font-medium ${
                  settings.freeModeOnly
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                    : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                }`}
              >
                {settings.freeModeOnly ? (
                  <>
                    <Gift size={12} />
                    Modo 100% Gratuito activo
                  </>
                ) : (
                  <>
                    <ShieldCheck size={12} />
                    Modo Mixto (Gratis + Pago autorizado)
                  </>
                )}
              </span>
            </div>
            <p className="max-w-2xl text-[13px] leading-relaxed text-slate-300">
              Centro de operaciones multiagente y multiproveedor. Coordina múltiples modelos simultáneamente, comparte memoria por proyecto, analiza documentos y genera código o recursos visuales en un entorno aislado.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onToggleFreeMode(!settings.freeModeOnly)}
              className="btn-base text-[12.5px]"
            >
              {settings.freeModeOnly
                ? 'Permitir modelos de pago'
                : 'Volver a solo gratuitos'}
            </button>
            <button
              type="button"
              onClick={onOpenMemoryManager}
              className="btn-base text-[12.5px] text-sky-300"
            >
              <Brain size={14} />
              Memoria compartida
            </button>
            <button
              type="button"
              onClick={() => onNavigate('global-chat')}
              className="btn-base btn-primary text-[12.5px]"
            >
              <Network size={14} />
              Abrir Chat Global
            </button>
          </div>
        </section>

        {/* Key Operational Metrics */}
        <section className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-6">
          <div className="surface-panel rounded-lg border p-3.5">
            <div className="flex items-center justify-between text-[11.5px] text-slate-400">
              <span>Proveedores activos</span>
              <Plug size={13} className="text-sky-400" />
            </div>
            <div className="tabular-nums mt-1.5 text-[20px] font-bold text-slate-100">
              {availableProviders.length}
              <span className="text-[12px] font-normal text-slate-500">
                {' '}
                / {providers.length}
              </span>
            </div>
          </div>

          <div className="surface-panel rounded-lg border p-3.5">
            <div className="flex items-center justify-between text-[11.5px] text-slate-400">
              <span>Agentes listos</span>
              <Bot size={13} className="text-indigo-400" />
            </div>
            <div className="tabular-nums mt-1.5 text-[20px] font-bold text-slate-100">
              {enabledAgents.length}
              <span className="text-[12px] font-normal text-slate-500">
                {' '}
                / {agents.length}
              </span>
            </div>
          </div>

          <div className="surface-panel rounded-lg border p-3.5">
            <div className="flex items-center justify-between text-[11.5px] text-slate-400">
              <span>Tareas en curso</span>
              <Activity size={13} className="text-emerald-400" />
            </div>
            <div className="tabular-nums mt-1.5 text-[20px] font-bold text-slate-100">
              {runningTasks.length}
            </div>
          </div>

          <div className="surface-panel rounded-lg border p-3.5">
            <div className="flex items-center justify-between text-[11.5px] text-slate-400">
              <span>Documentos</span>
              <FileText size={13} className="text-cyan-400" />
            </div>
            <div className="tabular-nums mt-1.5 text-[20px] font-bold text-slate-100">
              {documents.length}
            </div>
          </div>

          <div className="surface-panel rounded-lg border p-3.5">
            <div className="flex items-center justify-between text-[11.5px] text-slate-400">
              <span>Multimedia</span>
              <ImageIcon size={13} className="text-violet-400" />
            </div>
            <div className="tabular-nums mt-1.5 text-[20px] font-bold text-slate-100">
              {mediaAssets.length}
            </div>
          </div>

          <div className="surface-panel rounded-lg border p-3.5">
            <div className="flex items-center justify-between text-[11.5px] text-slate-400">
              <span>Repositorios</span>
              <FolderTree size={13} className="text-amber-400" />
            </div>
            <div className="tabular-nums mt-1.5 text-[20px] font-bold text-slate-100">
              {repos.length}
            </div>
          </div>
        </section>

        {/* Observability Snapshot */}
        {usage && (
          <section className="surface-panel rounded-lg border p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BarChart3 size={14} className="text-sky-400" />
                <h2 className="text-[13px] font-semibold text-slate-100">
                  Observabilidad y Scorecards en Tiempo Real
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-3 font-mono text-[11.5px] tabular-nums text-slate-300">
                <span>Tokens: {new Intl.NumberFormat('es-ES').format(usage.totals.totalTokens)}</span>
                <span className="text-cyan-300">
                  Coste est.: ${(usage.totals.estimatedCostUsd || 0).toFixed(4)}
                </span>
                <span>Lat. prom.: {usage.totals.avgLatencyMs || 0}ms</span>
                <span>
                  Éxito:{' '}
                  {usage.totals.requests > 0
                    ? `${Math.round((usage.totals.successfulRequests / usage.totals.requests) * 100)}%`
                    : '100%'}
                </span>
              </div>
            </div>
            {usage.byProvider.some((p) => p.requests > 0) && (
              <svg
                viewBox="0 0 640 42"
                className="h-auto w-full"
                role="img"
                aria-label="Resumen de disponibilidad por proveedor"
              >
                {usage.byProvider
                  .filter((p) => p.requests > 0)
                  .slice(0, 4)
                  .map((p, idx) => {
                    const x = idx * 160;
                    const pct = Math.max(0, Math.min(100, p.availabilityPct ?? 100));
                    const fill = pct >= 90 ? '#34d399' : pct >= 60 ? '#fbbf24' : '#fb7185';
                    return (
                      <g key={p.providerName} transform={`translate(${x}, 2)`}>
                        <text x="0" y="12" fill="#cbd5e1" fontSize="10" fontFamily="monospace">
                          {p.providerName.slice(0, 14)} ({pct}%)
                        </text>
                        <rect x="0" y="20" width="144" height="8" rx="3" fill="#1e293b" />
                        <rect
                          x="0"
                          y="20"
                          width={Math.round((pct / 100) * 144)}
                          height="8"
                          rx="3"
                          fill={fill}
                        />
                      </g>
                    );
                  })}
              </svg>
            )}
          </section>
        )}

        {/* Quick Launchers Grid */}
        <section className="space-y-3">
          <h2 className="text-[13.5px] font-semibold text-slate-200">
            Módulos del estudio
          </h2>
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
            {quickLaunchers.map((card) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.tab}
                  type="button"
                  onClick={() => onNavigate(card.tab)}
                  className="surface-panel group flex flex-col justify-between rounded-lg border p-4 text-left transition-colors hover:border-sky-500/40 hover:bg-slate-800/40"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <Icon size={17} className={card.accent} />
                      <ArrowRight
                        size={14}
                        className="text-slate-600 transition-transform group-hover:translate-x-0.5 group-hover:text-sky-400"
                      />
                    </div>
                    <h3 className="mt-2.5 text-[13.5px] font-semibold text-slate-100">
                      {card.title}
                    </h3>
                    <p className="mt-1 text-[12px] leading-relaxed text-slate-400">
                      {card.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Bottom Split: Agents Roster + Recent Global Runs */}
        <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="surface-panel flex flex-col rounded-lg border p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers size={14} className="text-indigo-400" />
                <h3 className="text-[13px] font-semibold text-slate-100">
                  Equipo de agentes configurado ({enabledAgents.length} activos)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('agents')}
                className="text-[12px] font-medium text-sky-400 hover:text-sky-300"
              >
                Administrar
              </button>
            </div>
            <div className="space-y-2">
              {agents.slice(0, 6).map((ag) => (
                <div
                  key={ag.id}
                  className="flex items-center justify-between gap-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-[12px]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: ag.color || '#38bdf8' }}
                      />
                      <span className="truncate font-semibold text-slate-200">
                        {ag.name}
                      </span>
                      <span className="truncate text-[11px] text-slate-500">
                        {ag.specialty}
                      </span>
                    </div>
                  </div>
                  <div className="shrink-0 font-mono text-[11px] text-slate-400">
                    {ag.providerName || 'Auto'}
                    {ag.modelId ? ` · ${ag.modelId.slice(0, 22)}` : ''}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="surface-panel flex flex-col rounded-lg border p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Network size={14} className="text-sky-400" />
                <h3 className="text-[13px] font-semibold text-slate-100">
                  Últimas ejecuciones de Chat Global
                </h3>
              </div>
              <div className="font-mono text-[11px] text-slate-400">
                Proyecto: {projectName}
              </div>
            </div>

            {recentRuns.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center rounded-md border border-dashed border-slate-800 p-6 text-center text-[12.5px] text-slate-500">
                Aún no hay ejecuciones globales registradas. Lanza una instrucción paralela en Chat Global para coordinar varios modelos a la vez.
              </div>
            ) : (
              <div className="space-y-2">
                {recentRuns.map((run) => (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => onNavigate('global-chat')}
                    className="flex w-full items-center justify-between gap-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-left transition-colors hover:border-sky-500/40"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[12.5px] font-medium text-slate-200">
                        {run.instruction}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-500">
                        {run.sessionTitle} · Modo {run.mode} ·{' '}
                        {run.rounds.length} ronda(s)
                      </div>
                    </div>
                    <span
                      className={`shrink-0 font-mono text-[11px] ${
                        run.status === 'completed'
                          ? 'text-emerald-400'
                          : run.status === 'error'
                            ? 'text-rose-400'
                            : run.status === 'cancelled'
                              ? 'text-amber-400'
                              : 'text-sky-400'
                      }`}
                    >
                      {run.status}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
