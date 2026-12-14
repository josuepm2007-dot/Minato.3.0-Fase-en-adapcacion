import crypto from 'node:crypto';
import type { AgentProfile } from '../types.ts';

export type BusMessageType =
  | 'plan'
  | 'proposal'
  | 'critique'
  | 'evidence'
  | 'decision'
  | 'warning';

export interface AgentBusMessage {
  id: string;
  runId: string;
  round: number;
  fromAgentId: string;
  fromAgentName: string;
  toAgentId: string | 'broadcast';
  type: BusMessageType;
  summary: string;
  referencedFiles: string[];
  timestamp: string;
}

export interface AgentDagStep {
  agentId: string;
  dependsOnAgentIds: string[];
  layer: number;
}

export class MultiAgentMessageBus {
  private messagesByRun = new Map<string, AgentBusMessage[]>();

  publish(input: Omit<AgentBusMessage, 'id' | 'timestamp'>): AgentBusMessage {
    const msg: AgentBusMessage = {
      ...input,
      id: `bus-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
    };
    const list = this.messagesByRun.get(input.runId) || [];
    list.push(msg);
    if (list.length > 200) list.shift();
    this.messagesByRun.set(input.runId, list);
    return msg;
  }

  listForRun(runId: string): AgentBusMessage[] {
    return [...(this.messagesByRun.get(runId) || [])];
  }

  buildContextForAgent(runId: string, agentId: string, maxItems = 12): string {
    const relevant = (this.messagesByRun.get(runId) || [])
      .filter((m) => m.toAgentId === 'broadcast' || m.toAgentId === agentId || m.fromAgentId === agentId)
      .slice(-maxItems);
    if (relevant.length === 0) return '';
    return relevant
      .map(
        (m) =>
          `[Ronda ${m.round} · ${m.type.toUpperCase()} · ${m.fromAgentName} → ${m.toAgentId}]: ${m.summary}`
      )
      .join('\n');
  }
}

export function buildAgentExecutionDag(agents: AgentProfile[]): AgentDagStep[] {
  const byRole = new Map<string, string[]>();
  for (const a of agents) {
    const arr = byRole.get(a.role) || [];
    arr.push(a.id);
    byRole.set(a.role, arr);
  }
  const architects = [...(byRole.get('architect') || []), ...(byRole.get('researcher') || []), ...(byRole.get('analyst') || [])];
  const builders = [...(byRole.get('developer') || []), ...(byRole.get('designer') || [])];

  return agents.map((a) => {
    if (a.role === 'architect' || a.role === 'researcher' || a.role === 'analyst' || a.role === 'creative') {
      return { agentId: a.id, dependsOnAgentIds: [], layer: 0 };
    }
    if (a.role === 'developer' || a.role === 'designer') {
      const deps = architects.filter((id) => id !== a.id);
      return { agentId: a.id, dependsOnAgentIds: deps, layer: deps.length > 0 ? 1 : 0 };
    }
    if (a.role === 'auditor' || a.role === 'documenter') {
      const deps = [...architects, ...builders].filter((id) => id !== a.id);
      return { agentId: a.id, dependsOnAgentIds: deps, layer: deps.length > 0 ? 2 : 0 };
    }
    return { agentId: a.id, dependsOnAgentIds: [], layer: 0 };
  });
}
