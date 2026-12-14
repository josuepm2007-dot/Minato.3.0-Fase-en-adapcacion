import React, { useState } from 'react';
import { RefreshCw, RotateCcw } from 'lucide-react';
import type { BackupEntry } from '../types';
import { apiFetch, readJsonResponse, requestServerApproval } from '../utils/http';

interface RollbackTabProps {
  backups: BackupEntry[];
  onRefresh: () => Promise<void>;
  onRefreshWorkspace: () => Promise<void>;
  onConfirm: (
    title: string,
    message: string,
    variant?: 'info' | 'warning' | 'danger'
  ) => Promise<boolean>;
  onAlert: (title: string, message: string) => Promise<void>;
}

export function RollbackTab({
  backups,
  onRefresh,
  onRefreshWorkspace,
  onConfirm,
  onAlert,
}: RollbackTabProps) {
  const [selectedId, setSelectedId] = useState('');
  const effectiveSelectedId = backups.some((b) => b.id === selectedId)
    ? selectedId
    : '';

  const handleRestore = async () => {
    if (!effectiveSelectedId) return;
    const ok = await onConfirm(
      'Confirmar restauración',
      `Se restaurará esta copia y se guardará la versión actual como respaldo de seguridad. ¿Continuar?\n\n${effectiveSelectedId}`,
      'warning'
    );
    if (!ok) return;

    try {
      const approvalToken = await requestServerApproval('backup_restore', {
        backupId: effectiveSelectedId,
      });
      const res = await apiFetch('/api/backups/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backupId: effectiveSelectedId, approvalToken }),
      });
      const data = await readJsonResponse<{ restored: string }>(
        res,
        'Error restaurando backup.'
      );
      await onAlert('Minato AI', `Archivo restaurado:\n${data.restored}`);
      await onRefresh();
      await onRefreshWorkspace();
    } catch (err: unknown) {
      await onAlert('Error', err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="surface-canvas flex h-full min-h-0 flex-col">
      {/* Header */}
      <div className="surface-panel flex flex-wrap items-center justify-between gap-4 border-b px-6 py-3">
        <div>
          <h2 className="text-[14px] font-semibold text-slate-100">
            Historial de copias de seguridad
          </h2>
          <p className="tabular-nums text-[12px] text-slate-400">
            {backups.length} respaldo(s) registrado(s) en el proyecto activo
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            className="btn-base py-1.5 text-[12px]"
          >
            <RefreshCw size={13} />
            Actualizar
          </button>
          <button
            type="button"
            disabled={!effectiveSelectedId}
            onClick={handleRestore}
            className="btn-base btn-primary py-1.5 text-[12px]"
          >
            <RotateCcw size={13} />
            Restaurar seleccionado
          </button>
        </div>
      </div>

      {/* Table / Empty State */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {backups.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-6 py-16 text-center">
            <RotateCcw size={24} className="mb-3 text-slate-600" />
            <h3 className="text-[14px] font-semibold text-slate-300">
              Sin copias de seguridad registradas
            </h3>
            <p className="mt-1.5 max-w-md text-[13px] text-slate-500">
              Cada edición guardada desde Workspace o aplicada por el Agente crea automáticamente un respaldo reversible aquí.
            </p>
          </div>
        ) : (
          <table className="w-full border-collapse text-left">
            <thead className="surface-panel sticky top-0 border-b text-[12px] font-medium text-slate-400 backdrop-blur-md">
              <tr>
                <th className="px-6 py-2.5">Marca temporal</th>
                <th className="px-4 py-2.5">Archivo</th>
                <th className="px-6 py-2.5 text-right">Tamaño</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono text-[12.5px]">
              {backups.map((b) => {
                const selected = effectiveSelectedId === b.id;
                return (
                  <tr
                    key={b.id}
                    onClick={() => setSelectedId(b.id)}
                    className={`cursor-pointer transition-colors ${
                      selected
                        ? 'bg-indigo-500/15 text-slate-100'
                        : 'text-slate-300 hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="tabular-nums whitespace-nowrap px-6 py-2.5 text-slate-400">
                      {b.timestamp}
                    </td>
                    <td className="px-4 py-2.5 text-sky-300">
                      {b.relative_path}
                    </td>
                    <td className="tabular-nums whitespace-nowrap px-6 py-2.5 text-right text-slate-400">
                      {b.size.toLocaleString('es-ES')} B
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
