import React, { useEffect, useState } from 'react';
import { Brain, RefreshCw, Save, ShieldCheck } from 'lucide-react';
import type { StudioSettings, SystemStatus } from '../types';

interface SettingsTabProps {
  status: SystemStatus | null;
  cloudUserEmail: string | null;
  localOnlyCloudKeys: boolean;
  studioSettings: StudioSettings;
  onUpdateStudioSettings: (
    patch: Partial<StudioSettings>
  ) => Promise<void>;
  onOpenMemoryManager: () => void;
  onRefreshWorkspace: () => Promise<void>;
  onRefreshProviders: () => Promise<void>;
  onRefreshBackups: () => Promise<void>;
}

export function SettingsTab({
  status,
  cloudUserEmail,
  localOnlyCloudKeys,
  studioSettings,
  onUpdateStudioSettings,
  onOpenMemoryManager,
  onRefreshWorkspace,
  onRefreshProviders,
  onRefreshBackups,
}: SettingsTabProps) {
  const [freeModeOnly, setFreeModeOnly] = useState(studioSettings.freeModeOnly);
  const [defaultMaxRounds, setDefaultMaxRounds] = useState(
    studioSettings.defaultMaxRounds
  );
  const [defaultMaxConcurrentAgents, setDefaultMaxConcurrentAgents] = useState(
    studioSettings.defaultMaxConcurrentAgents
  );
  const [defaultAgentTimeoutSec, setDefaultAgentTimeoutSec] = useState(
    studioSettings.defaultAgentTimeoutSec
  );
  const [maxCallsPerRun, setMaxCallsPerRun] = useState(
    studioSettings.maxCallsPerRun
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setFreeModeOnly(studioSettings.freeModeOnly);
    setDefaultMaxRounds(studioSettings.defaultMaxRounds);
    setDefaultMaxConcurrentAgents(studioSettings.defaultMaxConcurrentAgents);
    setDefaultAgentTimeoutSec(studioSettings.defaultAgentTimeoutSec);
    setMaxCallsPerRun(studioSettings.maxCallsPerRun);
  }, [studioSettings]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onUpdateStudioSettings({
        freeModeOnly,
        defaultMaxRounds,
        defaultMaxConcurrentAgents,
        defaultAgentTimeoutSec,
        maxCallsPerRun,
      });
    } finally {
      setSaving(false);
    }
  };

  const rows = [
    {
      label: 'Persistencia en la nube',
      value: cloudUserEmail
        ? `Firebase Firestore activo (${cloudUserEmail})`
        : 'Inactivo — inicia sesión con Google para respaldar también en Firestore',
      mono: false,
    },
    {
      label: 'Modo de almacenamiento local',
      value:
        status?.paths.storageMode ||
        'Navegador (localStorage) + Sandbox (~/.minato o /tmp)',
      mono: false,
    },
    {
      label: 'Chats y proveedores',
      value: cloudUserEmail
        ? localOnlyCloudKeys
          ? 'Chats y metadatos en Firestore · API Keys solo en este navegador (modo privado)'
          : 'Chats y claves guardadas en navegador + colección privada de Firebase Firestore'
        : 'Claves guardadas permanentemente en el navegador (localStorage); chats en sesión hasta iniciar con Google',
      mono: false,
    },
    {
      label: 'Sandbox de proyectos',
      value: status?.paths.sandboxRoot || '/tmp/minato-workspaces',
      mono: true,
    },
    {
      label: 'Directorio de respaldos',
      value: status?.paths.backupsRoot || '/tmp/minato-backups',
      mono: true,
    },
    {
      label: 'Proyecto activo',
      value: status?.activeProject?.path || 'Ninguno',
      mono: true,
    },
    {
      label: 'Proveedores activos',
      value: status?.availableProviders.length
        ? status.availableProviders.join(' · ')
        : 'Ninguno configurado',
      mono: false,
    },
  ];

  return (
    <div className="surface-canvas flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-hairline)] px-6 py-3">
        <div>
          <h2 className="text-[14px] font-semibold text-slate-100">
            Configuración del entorno
          </h2>
          <p className="text-[12px] text-slate-400">
            Rutas de ejecución, orquestación multiagente 3.0 y sincronización manual
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenMemoryManager}
            className="btn-base py-1.5 text-[12px] text-sky-300"
          >
            <Brain size={13} />
            Memoria compartida
          </button>
          <button
            type="button"
            onClick={onRefreshWorkspace}
            className="btn-base py-1.5 text-[12px]"
          >
            <RefreshCw size={13} />
            Explorador
          </button>
          <button
            type="button"
            onClick={onRefreshProviders}
            className="btn-base py-1.5 text-[12px]"
          >
            <RefreshCw size={13} />
            Proveedores
          </button>
          <button
            type="button"
            onClick={onRefreshBackups}
            className="btn-base py-1.5 text-[12px]"
          >
            <RefreshCw size={13} />
            Respaldos
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-3xl space-y-8">
          {/* Interactive 3.0 Orchestration & Guardrails Form */}
          <form
            onSubmit={handleSaveSettings}
            className="surface-panel space-y-4 rounded-xl border p-5"
          >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck size={16} className="text-emerald-400" />
                <div>
                  <h3 className="text-[13.5px] font-semibold text-slate-100">
                    Orquestación Multi-Agente y Límites de Seguridad
                  </h3>
                  <p className="text-[12px] text-slate-400">
                    Controla el modo gratuito por defecto, concurrencia paralela y presupuesto de llamadas.
                  </p>
                </div>
              </div>
              <button
                type="submit"
                disabled={saving}
                className="btn-base btn-primary py-1.5 text-[12px]"
              >
                <Save size={13} />
                {saving ? 'Guardando...' : 'Guardar ajustes'}
              </button>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 py-2.5 text-[13px] text-slate-200">
              <input
                type="checkbox"
                checked={freeModeOnly}
                onChange={(e) => setFreeModeOnly(e.target.checked)}
                className="h-4 w-4 accent-emerald-400"
              />
              <div>
                <div className="font-medium">
                  Modo 100% Gratuito / Comunidad por defecto
                </div>
                <div className="text-[11.5px] text-slate-400">
                  Bloquea accidentalmente modelos de pago (OpenAI, Anthropic, Pro/Neon o rutas de pago) salvo autorización explícita.
                </div>
              </div>
            </label>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-[12px] font-medium text-slate-300">
                  Rondas máximas por defecto (1–5)
                </label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={defaultMaxRounds}
                  onChange={(e) =>
                    setDefaultMaxRounds(
                      Math.max(1, Math.min(5, Number(e.target.value) || 2))
                    )
                  }
                  className="field-input tabular-nums w-full text-[13px]"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[12px] font-medium text-slate-300">
                  Concurrencia paralela máxima (1–12)
                </label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={defaultMaxConcurrentAgents}
                  onChange={(e) =>
                    setDefaultMaxConcurrentAgents(
                      Math.max(1, Math.min(12, Number(e.target.value) || 6))
                    )
                  }
                  className="field-input tabular-nums w-full text-[13px]"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[12px] font-medium text-slate-300">
                  Timeout por agente (segundos, 15–300)
                </label>
                <input
                  type="number"
                  min={15}
                  max={300}
                  value={defaultAgentTimeoutSec}
                  onChange={(e) =>
                    setDefaultAgentTimeoutSec(
                      Math.max(15, Math.min(300, Number(e.target.value) || 90))
                    )
                  }
                  className="field-input tabular-nums w-full text-[13px]"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[12px] font-medium text-slate-300">
                  Límite de llamadas por ejecución (4–40)
                </label>
                <input
                  type="number"
                  min={4}
                  max={40}
                  value={maxCallsPerRun}
                  onChange={(e) =>
                    setMaxCallsPerRun(
                      Math.max(4, Math.min(40, Number(e.target.value) || 24))
                    )
                  }
                  className="field-input tabular-nums w-full text-[13px]"
                />
              </div>
            </div>
          </form>

          {/* Environment Rows */}
          <dl className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
            {rows.map((row) => (
              <div
                key={row.label}
                className="grid grid-cols-1 gap-1 py-4 sm:grid-cols-[220px_1fr] sm:items-center sm:gap-4"
              >
                <dt className="text-[13px] font-medium text-slate-400">
                  {row.label}
                </dt>
                <dd
                  className={`truncate text-[13px] ${
                    row.mono ? 'font-mono text-sky-300' : 'text-slate-100'
                  }`}
                >
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </div>
  );
}
