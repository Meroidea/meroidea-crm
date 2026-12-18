import type { ActionType, Trigger } from './catalog';

export type RunStep = {
  type: string;
  status: string;
  message: string | null;
  recordType: string | null;
  recordId: string | null;
};

export type AutomationRow = {
  id: string;
  name: string;
  trigger: Trigger;
  conditions: Record<string, unknown>;
  isActive: boolean;
  runAsName: string;
  updatedAt: Date;
  actions: { type: ActionType; config: Record<string, unknown> }[];
  lastRun: { status: string; at: Date } | null;
};

export type AutomationRunRow = {
  id: string;
  automationName: string;
  status: string;
  startedAt: Date;
  subjectHref: string | null;
  steps: RunStep[];
};

export type AutomationEditorOptions = {
  triggers: Trigger[];
  actions: ActionType[];
  pipelines: {
    id: string;
    name: string;
    stages: { id: string; name: string; category: string; checklistCount: number }[];
  }[];
  categories: { id: string; name: string }[];
  members: { userId: string; fullName: string }[];
  roles: { id: string; name: string }[];
};
