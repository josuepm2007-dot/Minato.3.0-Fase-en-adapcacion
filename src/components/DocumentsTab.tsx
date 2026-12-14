import React, { useMemo, useRef, useState } from 'react';
import {
  Database,
  FileCheck2,
  FileText,
  MessageSquare,
  Network,
  Paperclip,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type { StoredDocumentItem } from '../types';
import { apiFetch, readJsonResponse } from '../utils/http';
import {
  FileDetailsModal,
  FormatCatalogModal,
  formatBytes,
  getValidationMeta,
} from './FileInspectorModal';

interface DocumentsTabProps {
  documents: StoredDocumentItem[];
  onRefreshDocuments: () => Promise<void>;
  onSendToChat: (doc: StoredDocumentItem) => void;
  onSendToGlobalChat: (doc: StoredDocumentItem) => void;
  onAlert: (title: string, message: string) => Promise<void>;
  onConfirm: (
    title: string,
    message: string,
    variant?: 'info' | 'warning' | 'danger'
  ) => Promise<boolean>;
  onStatusMessage: (msg: string) => void;
}

export function DocumentsTab({
  documents,
  onRefreshDocuments,
  onSendToChat,
  onSendToGlobalChat,
  onAlert,
  onConfirm,
  onStatusMessage,
}: DocumentsTabProps) {
  const [search, setSearch] = useState('');
  const [uploading, setUploading] = useState(false);
  const [inspecting, setInspecting] = useState<StoredDocumentItem | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return documents;
    return documents.filter((d) =>
      `${d.filename} ${d.formatName} ${d.categoryName} ${d.extractedPreview}`
        .toLowerCase()
        .includes(q)
    );
  }, [documents, search]);

  const handleUpload = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setUploading(true);
    onStatusMessage(`Analizando e indexando ${files.length} documento(s)...`);
    try {
      const formData = new FormData();
      for (const f of files.slice(0, 10)) {
        formData.append('files', f);
      }
      const res = await apiFetch('/api/files/analyze', {
        method: 'POST',
        body: formData,
      });
      await readJsonResponse(res, 'Error analizando documentos.');
      await onRefreshDocuments();
      onStatusMessage(`${files.length} documento(s) agregados a la biblioteca`);
    } catch (err: unknown) {
      await onAlert('Documentos', err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDelete = async (doc: StoredDocumentItem) => {
    const ok = await onConfirm(
      'Eliminar documento',
      `¿Eliminar "${doc.filename}" de la biblioteca de documentos?`,
      'danger'
    );
    if (!ok) return;
    try {
      const res = await apiFetch(`/api/documents/${encodeURIComponent(doc.id)}`, {
        method: 'DELETE',
      });
      await readJsonResponse(res, 'No se pudo eliminar.');
      await onRefreshDocuments();
    } catch (err: unknown) {
      await onAlert('Documentos', err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="surface-canvas flex h-full min-h-0 flex-col">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) handleUpload(e.target.files);
        }}
      />

      <div className="surface-panel flex flex-wrap items-center justify-between gap-3 border-b px-6 py-3">
        <div className="flex items-center gap-2.5">
          <FileText size={16} className="text-cyan-400" />
          <div>
            <h2 className="text-[14px] font-semibold text-slate-100">
              Biblioteca y Análisis de Documentos
            </h2>
            <p className="text-[12px] text-slate-400">
              {documents.length} documento(s) validados por firma binaria e indexados para Chat IA y Chat Global
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCatalogOpen(true)}
            className="btn-base py-1.5 text-[12px]"
          >
            <Database size={13} />
            Catálogo de formatos
          </button>
          <button
            type="button"
            onClick={onRefreshDocuments}
            className="btn-base py-1.5 text-[12px]"
          >
            <RefreshCw size={13} />
            Actualizar
          </button>
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="btn-base btn-primary py-1.5 text-[12px]"
          >
            <Paperclip size={13} />
            {uploading ? 'Procesando...' : 'Subir documentos'}
          </button>
        </div>
      </div>

      <div className="surface-panel border-b px-6 py-2.5">
        <div className="relative max-w-md">
          <Search
            size={13}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-500"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre, tipo o contenido extraído..."
            className="field-input w-full py-1.5 pl-8 text-[12.5px]"
          />
        </div>
      </div>

      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files?.length) handleUpload(e.dataTransfer.files);
        }}
        className="min-h-0 flex-1 overflow-y-auto px-6 py-5"
      >
        {filtered.length === 0 ? (
          <div className="mx-auto flex max-w-xl flex-col items-center rounded-xl border border-dashed border-slate-800 p-10 text-center">
            <FileCheck2 size={28} className="mb-3 text-slate-600" />
            <h3 className="text-[14px] font-semibold text-slate-200">
              Sin documentos en la biblioteca
            </h3>
            <p className="mt-1.5 text-[12.5px] text-slate-400">
              Sube o arrastra aquí PDFs, hojas de cálculo, archivos ZIP, SQLite, imágenes o código fuente. Quedarán disponibles para reutilizarlos en cualquier sesión.
            </p>
          </div>
        ) : (
          <div className="mx-auto grid max-w-6xl grid-cols-1 gap-3.5 md:grid-cols-2">
            {filtered.map((doc) => {
              const val = getValidationMeta(doc.validationStatus);
              return (
                <article
                  key={doc.id}
                  className="surface-panel flex flex-col justify-between gap-3 rounded-xl border p-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate font-mono text-[13px] font-semibold text-slate-100">
                          {doc.filename}
                        </h3>
                        <div className="tabular-nums mt-0.5 text-[11.5px] text-slate-400">
                          {doc.formatName} · {doc.categoryName} ·{' '}
                          {formatBytes(doc.size)} ·{' '}
                          <span className={val.colorClass}>{val.label}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDelete(doc)}
                        title="Eliminar documento"
                        className="btn-base btn-ghost p-1 text-slate-400 hover:text-rose-400"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>

                    <p className="line-clamp-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2.5 font-mono text-[11.5px] leading-relaxed text-slate-300">
                      {doc.extractedPreview || doc.extractedText || 'Sin vista previa textual.'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5">
                    <button
                      type="button"
                      onClick={() => setInspecting(doc)}
                      className="btn-base py-1 text-[11.5px] text-sky-300"
                    >
                      Inspeccionar
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSendToChat(doc)}
                        className="btn-base py-1 text-[11.5px]"
                      >
                        <MessageSquare size={12} />
                        Enviar a Chat IA
                      </button>
                      <button
                        type="button"
                        onClick={() => onSendToGlobalChat(doc)}
                        className="btn-base btn-primary py-1 text-[11.5px]"
                      >
                        <Network size={12} />
                        Chat Global
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      <FileDetailsModal
        attachment={inspecting}
        onClose={() => setInspecting(null)}
      />
      <FormatCatalogModal
        open={catalogOpen}
        onClose={() => setCatalogOpen(false)}
      />
    </div>
  );
}
