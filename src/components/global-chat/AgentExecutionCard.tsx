import React from 'react';
import { Loader2, RefreshCw, ShieldAlert } from 'lucide-react';
import type { AgentProfile, GlobalAgentExecution } from '../../types';
import { MarkdownView } from '../MarkdownView';

interface AgentExecutionCardProps {
  execution: GlobalAgentExecution;
  agentProfile?: AgentProfile;
  badge: { label: string; colorClass: string };
  running: boolean;
  onCancelAgent: (agentId: string) => void;
}

export function AgentExecutionCard({
  execution: ex,
  agentProfile,
  badge,
  running,
  onCancelAgent,
}: AgentExecutionCardProps) {
  const accent = agentProfile?.color || '#38bdf8';
  const isWorking = ex.status === 'working' || ex.status === 'connecting';

  return (
    <article
      className="surface-panel flex max-h-[430px] flex-col rounded-xl border"
      style={{ borderTopColor: accent, borderTopWidth: '2px' }}
    >
      {/* Card Header */}
      <div className="border-b border-[var(--border-hairline)] p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: accent }}
              />
              <h4 className="truncate text-[13.5px] font-semibold text-slate-100">
                {ex.agentName}
              </h4>
            </div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
              {ex.providerName}
              {ex.modelId ? ` · ${ex.modelId}` : ''}
            </div>
            {ex.routingReason && (
              <div className="mt-0.5 truncate text-[10px] text-sky-300/90">
                {ex.routingReason}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {ex.diversityApplied && (
              <span
                title="Modelo/proveedor diversificado respecto a otros agentes"
                className="rounded border border-indigo-400/30 bg-indigo-500/15 px-1 text-[9.5px] text-indigo-200"
              >
                Diverso
              </span>
            )}
            <span className={`text-[11px] font-semibold ${badge.colorClass}`}>
              {badge.label}
            </span>
            {running && isWorking && (
              <button
                type="button"
                onClick={() => onCancelAgent(ex.agentId)}
                title="Cancelar solo este agente"
                className="btn-base btn-danger px-1.5 py-0.5 text-[10.5px]"
              >
                ×
              </button>
            )}
          </div>
        </div>

        {/* Progress bar */}
        <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className={`h-full transition-all duration-300 ${
              ex.status === 'error'
                ? 'bg-rose-500'
                : ex.status === 'cancelled'
                  ? 'bg-amber-400'
                  : ex.status === 'completed'
                    ? 'bg-emerald-400'
                    : 'bg-sky-400'
            }`}
            style={{ width: `${Math.max(4, ex.progress)}%` }}
          />
        </div>

        <p className="mt-2 line-clamp-2 text-[11.5px] text-slate-300">
          {ex.task}
        </p>
      </div>

      {/* Card Body */}
      <div className="min-h-[140px] flex-1 space-y-2 overflow-y-auto p-3 text-[12.5px]">
        {ex.recoveryEvents && ex.recoveryEvents.length > 0 && (
          <div className="space-y-1 rounded border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-200">
            {ex.recoveryEvents.map((rec) => (
              <div key={rec.id} className="flex items-start gap-1.5">
                <RefreshCw size={11} className="mt-0.5 shrink-0" />
                <span>
                  Fallback ({rec.errorCategory}): {rec.fromProvider}/{rec.fromModel} →{' '}
                  <strong>
                    {rec.toProvider}/{rec.toModel}
                  </strong>
                </span>
              </div>
            ))}
          </div>
        )}

        {ex.toolLogs && ex.toolLogs.length > 0 && (
          <div className="space-y-1 rounded border border-sky-500/25 bg-sky-500/5 p-2 text-[11px]">
            {ex.toolLogs.map((tl) => (
              <div
                key={tl.id}
                className="flex items-start justify-between gap-1.5"
              >
                <span className="font-mono text-sky-300">[{tl.tool}]</span>
                <span className="flex-1 truncate text-slate-300">
                  {tl.summary}
                </span>
                <span
                  className={
                    tl.status === 'ok'
                      ? 'text-emerald-400'
                      : tl.status === 'blocked'
                        ? 'text-amber-300'
                        : 'text-rose-400'
                  }
                >
                  {tl.status}
                </span>
              </div>
            ))}
          </div>
        )}

        {ex.generatedAssetUrls && ex.generatedAssetUrls.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {ex.generatedAssetUrls.map((url, idx) => (
              <img
                key={idx}
                src={url}
                alt={`Recurso generado por ${ex.agentName}`}
                className="h-20 w-20 rounded border border-slate-700 object-cover"
              />
            ))}
          </div>
        )}

        {ex.touchedFiles && ex.touchedFiles.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 text-[10.5px]">
            <span className="text-slate-400">Archivos:</span>
            {ex.touchedFiles.map((f) => (
              <span
                key={f}
                className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-emerald-300"
              >
                {f}
              </span>
            ))}
          </div>
        )}

        {ex.error ? (
          <div className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 p-2.5 text-[12px] text-rose-200">
            <ShieldAlert size={14} className="mt-0.5 shrink-0" />
            <span>{ex.error}</span>
          </div>
        ) : ex.output ? (
          <MarkdownView content={ex.output} />
        ) : (
          <div className="flex items-center gap-2 text-[12px] text-slate-500">
            {isWorking && (
              <Loader2 size={13} className="animate-spin text-sky-400" />
            )}
            <span>
              {isWorking
                ? 'Generando respuesta independiente...'
                : 'Sin salida.'}
            </span>
          </div>
        )}
      </div>

      {/* Card Footer */}
      <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] px-3 py-1.5 text-[11px] text-slate-500">
        <span className="truncate">{ex.specialty}</span>
        <div className="flex shrink-0 items-center gap-2 font-mono tabular-nums">
          {ex.usage && (
            <span
              title={
                ex.usage.source === 'provider_reported'
                  ? 'Tokens reportados por proveedor'
                  : 'Tokens estimados por MINATO'
              }
              className={
                ex.usage.source === 'provider_reported'
                  ? 'text-emerald-300'
                  : 'text-amber-300'
              }
            >
              {ex.usage.totalTokens}t
            </span>
          )}
          <span>
            {ex.durationMs
              ? `${(ex.durationMs / 1000).toFixed(1)}s`
              : `Ronda ${ex.round}`}
          </span>
        </div>
      </div>
    </article>
  );
}
