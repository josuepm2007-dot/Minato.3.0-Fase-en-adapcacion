import React, { useState } from 'react';
import {
  History,
  MessageSquare,
  Network,
  RotateCcw,
} from 'lucide-react';
import type { BackupEntry, Conversation, GlobalSession } from '../types';
import { MarkdownView } from './MarkdownView';
import { RollbackTab } from './RollbackTab';

interface HistoryTabProps {
  globalSessions: GlobalSession[];
  conversations: Conversation[];
  backups: BackupEntry[];
  onRefreshBackups: () => Promise<void>;
  onRefreshWorkspace: () => Promise<void>;
  onOpenConversation: (conversationId: string) => void;
  onOpenGlobalChat: () => void;
  onConfirm: (
    title: string,
    message: string,
    variant?: 'info' | 'warning' | 'danger'
  ) => Promise<boolean>;
  onAlert: (title: string, message: string) => Promise<void>;
}

export function HistoryTab({
  globalSessions,
  conversations,
  backups,
  onRefreshBackups,
  onRefreshWorkspace,
  onOpenConversation,
  onOpenGlobalChat,
  onConfirm,
  onAlert,
}: HistoryTabProps) {
  const [subTab, setSubTab] = useState<'global' | 'chats' | 'rollback'>('global');

  const allRuns = globalSessions
    .flatMap((s) =>
      s.runs.map((r) => ({
        ...r,
        sessionTitle: s.title,
      }))
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <div className="surface-canvas flex h-full min-h-0 flex-col">
      <div className="surface-panel flex flex-wrap items-center justify-between gap-3 border-b px-6 py-2.5">
        <div className="flex items-center gap-2.5">
          <History size={16} className="text-sky-400" />
          <h2 className="text-[14px] font-semibold text-slate-100">
            Historial y Copias de Seguridad
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-0.5">
          <button
            type="button"
            onClick={() => setSubTab('global')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-[12px] font-medium ${
              subTab === 'global'
                ? 'bg-indigo-500/20 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Network size={12} />
            Chat Global ({allRuns.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('chats')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-[12px] font-medium ${
              subTab === 'chats'
                ? 'bg-indigo-500/20 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <MessageSquare size={12} />
            Conversaciones ({conversations.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('rollback')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-[12px] font-medium ${
              subTab === 'rollback'
                ? 'bg-indigo-500/20 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <RotateCcw size={12} />
            Restauración ({backups.length})
          </button>
        </div>
      </div>

      {subTab === 'rollback' ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <RollbackTab
            backups={backups}
            onRefresh={onRefreshBackups}
            onRefreshWorkspace={onRefreshWorkspace}
            onConfirm={onConfirm}
            onAlert={onAlert}
          />
        </div>
      ) : subTab === 'chats' ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="mx-auto max-w-4xl space-y-2.5">
            {conversations.map((conv) => (
              <div
                key={conv.id}
                className="surface-panel flex items-center justify-between gap-4 rounded-xl border p-4"
              >
                <div className="min-w-0">
                  <h3 className="truncate text-[13.5px] font-semibold text-slate-100">
                    {conv.title}
                  </h3>
                  <div className="tabular-nums mt-0.5 text-[12px] text-slate-400">
                    {conv.message_count} mensaje(s) · Actualizada:{' '}
                    {new Date(conv.updated_at).toLocaleString()}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenConversation(conv.id)}
                  className="btn-base btn-primary shrink-0 py-1.5 text-[12px]"
                >
                  Abrir conversación
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {allRuns.length === 0 ? (
            <div className="mx-auto max-w-xl rounded-xl border border-dashed border-slate-800 p-10 text-center text-[13px] text-slate-500">
              Aún no hay ejecuciones guardadas en Chat Global.
            </div>
          ) : (
            <div className="mx-auto max-w-5xl space-y-4">
              {allRuns.map((run) => (
                <article
                  key={run.id}
                  className="surface-panel space-y-3 rounded-xl border p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-slate-400">
                        <span className="font-semibold text-sky-400">
                          {run.sessionTitle}
                        </span>
                        <span>·</span>
                        <span>Modo {run.mode}</span>
                        <span>·</span>
                        <span className="tabular-nums font-mono">
                          {new Date(run.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <h3 className="mt-1 text-[14px] font-semibold text-slate-100">
                        {run.instruction}
                      </h3>
                    </div>

                    <button
                      type="button"
                      onClick={onOpenGlobalChat}
                      className="btn-base py-1 text-[12px]"
                    >
                      Ir a Chat Global
                    </button>
                  </div>

                  {run.finalSynthesis && (
                    <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3.5 text-[12.5px]">
                      <MarkdownView content={run.finalSynthesis} />
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
