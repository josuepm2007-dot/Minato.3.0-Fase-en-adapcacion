import React from 'react';
import {
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { PublicBackupKey } from '../../types';
import { sanitizeClientApiKey } from '../../utils/providerStorage';

interface BackupKeysSectionProps {
  providerName: string;
  savedBackups: PublicBackupKey[];
  rotatingKey: boolean;
  backupLabel: string;
  onBackupLabelChange: (val: string) => void;
  backupKeyInput: string;
  onBackupKeyInputChange: (val: string) => void;
  showBackupKey: boolean;
  onToggleShowBackupKey: () => void;
  onRotateKey: (input: {
    name: string;
    backupIndex?: number;
    archiveOldKey?: boolean;
    markOldExhausted?: boolean;
    reactivateBackupIndex?: number;
    deleteBackupIndex?: number;
  }) => Promise<void>;
  onAddBackupKey: () => void;
}

export function BackupKeysSection({
  providerName,
  savedBackups,
  rotatingKey,
  backupLabel,
  onBackupLabelChange,
  backupKeyInput,
  onBackupKeyInputChange,
  showBackupKey,
  onToggleShowBackupKey,
  onRotateKey,
  onAddBackupKey,
}: BackupKeysSectionProps) {
  return (
    <section className="surface-panel space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-[13px] font-semibold text-slate-100">
            <KeyRound size={14} className="text-sky-400" />
            Claves de respaldo y rotación automática
          </h3>
          <p className="mt-0.5 text-[12px] text-slate-400">
            Guarda varias claves para este proveedor; si una se agota, el sistema rotará automáticamente o podrás cambiarla con 1 clic.
          </p>
        </div>
      </div>

      {savedBackups.length > 0 && (
        <div className="space-y-1.5">
          {savedBackups.map((b, idx) => (
            <div
              key={`${b.keyPreview}-${idx}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-[12px]"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium text-slate-200">
                    {b.label}
                  </span>
                  <span
                    className={`text-[11px] ${
                      b.exhausted ? 'text-amber-400' : 'text-emerald-400'
                    }`}
                  >
                    {b.exhausted ? 'Agotada' : 'Disponible'}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-slate-500">
                  {b.keyPreview}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {b.exhausted && (
                  <button
                    type="button"
                    disabled={rotatingKey}
                    onClick={() =>
                      onRotateKey({
                        name: providerName,
                        reactivateBackupIndex: idx,
                      })
                    }
                    className="btn-base py-1 text-[11.5px]"
                    title="Marcar como disponible nuevamente"
                  >
                    <RotateCcw size={12} />
                    Reactivar
                  </button>
                )}
                <button
                  type="button"
                  disabled={rotatingKey}
                  onClick={() =>
                    onRotateKey({
                      name: providerName,
                      backupIndex: idx,
                      archiveOldKey: true,
                      markOldExhausted: false,
                    })
                  }
                  className="btn-base py-1 text-[11.5px] text-sky-300"
                >
                  <Check size={12} />
                  Usar ahora
                </button>
                <button
                  type="button"
                  disabled={rotatingKey}
                  onClick={() =>
                    onRotateKey({
                      name: providerName,
                      deleteBackupIndex: idx,
                    })
                  }
                  aria-label="Eliminar clave de respaldo"
                  className="btn-base btn-danger p-1.5 text-[11.5px]"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <input
          type="text"
          value={backupLabel}
          onChange={(e) => onBackupLabelChange(e.target.value)}
          placeholder="Etiqueta (ej. Cuenta 2)"
          className="field-input w-36 text-[12px]"
        />
        <div className="flex min-w-[200px] flex-1 items-center gap-1.5">
          <input
            type={showBackupKey ? 'text' : 'password'}
            value={backupKeyInput}
            onChange={(e) => onBackupKeyInputChange(e.target.value)}
            placeholder="Pega otra API Key para activar y guardar la actual..."
            className="field-input min-w-0 flex-1 font-mono text-[12px]"
          />
          <button
            type="button"
            onClick={onToggleShowBackupKey}
            className="btn-base px-2 py-2 text-[12px]"
            aria-label={showBackupKey ? 'Ocultar' : 'Mostrar'}
          >
            {showBackupKey ? <EyeOff size={13} /> : <Eye size={13} />}
          </button>
        </div>
        <button
          type="button"
          disabled={rotatingKey || !sanitizeClientApiKey(backupKeyInput)}
          onClick={onAddBackupKey}
          className="btn-base py-1.5 text-[12px] text-sky-300"
        >
          <Plus size={13} />
          Activar nueva y guardar respaldo
        </button>
      </div>
    </section>
  );
}
