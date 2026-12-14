import React, { useEffect, useState } from 'react';
import { AlertTriangle, Info, X } from 'lucide-react';

export interface ModalRequest {
  mode: 'alert' | 'confirm' | 'prompt' | 'select';
  title: string;
  message: string;
  variant?: 'info' | 'warning' | 'danger';
  defaultValue?: string;
  options?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  resolve: (value: string | boolean | null) => void;
}

export function ModalDialog({
  modal,
  onClose,
}: {
  modal: ModalRequest | null;
  onClose: () => void;
}) {
  const [inputValue, setInputValue] = useState('');

  useEffect(() => {
    if (!modal) return;
    if (modal.mode === 'prompt') {
      setInputValue(modal.defaultValue || '');
    } else if (modal.mode === 'select') {
      setInputValue(modal.options?.[0] || '');
    }
  }, [modal]);

  if (!modal) return null;

  const handleCancel = () => {
    modal.resolve(modal.mode === 'confirm' ? false : null);
    onClose();
  };

  const handleConfirm = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (modal.mode === 'confirm') {
      modal.resolve(true);
    } else if (modal.mode === 'prompt' || modal.mode === 'select') {
      modal.resolve(inputValue);
    } else {
      modal.resolve(true);
    }
    onClose();
  };

  const iconColor =
    modal.variant === 'danger'
      ? 'text-rose-400'
      : modal.variant === 'warning'
        ? 'text-amber-400'
        : 'text-sky-400';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
      <form
        onSubmit={handleConfirm}
        className="glass w-full max-w-lg rounded-xl p-6 shadow-2xl"
      >
        <div className="mb-3 flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            {modal.variant === 'danger' || modal.variant === 'warning' ? (
              <AlertTriangle size={18} className={iconColor} />
            ) : (
              <Info size={18} className={iconColor} />
            )}
            <h3 className="text-[15px] font-semibold text-slate-100">
              {modal.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={handleCancel}
            className="btn-base btn-ghost p-1.5"
            aria-label="Cerrar"
          >
            <X size={16} />
          </button>
        </div>

        <p className="mb-5 max-h-64 overflow-y-auto whitespace-pre-wrap text-[13.5px] leading-relaxed text-slate-300">
          {modal.message}
        </p>

        {modal.mode === 'prompt' && (
          <input
            autoFocus
            type="text"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            className="field-input mb-5 w-full"
          />
        )}

        {modal.mode === 'select' && (
          <select
            autoFocus
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            className="field-input mb-5 w-full"
          >
            {(modal.options || []).map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        )}

        <div className="flex justify-end gap-2.5">
          {modal.mode !== 'alert' && (
            <button type="button" onClick={handleCancel} className="btn-base">
              {modal.cancelLabel || 'Cancelar'}
            </button>
          )}
          <button
            type="submit"
            className={
              modal.variant === 'danger'
                ? 'btn-base btn-danger'
                : 'btn-base btn-primary'
            }
          >
            {modal.confirmLabel ||
              (modal.mode === 'alert' ? 'Aceptar' : 'Confirmar')}
          </button>
        </div>
      </form>
    </div>
  );
}
