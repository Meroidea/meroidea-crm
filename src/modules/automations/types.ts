import type { ActionType, Trigger } from './catalog';
import type { ActionInput, Conditions } from './schemas';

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
  conditions: Conditions;
  isActive: boolean;
  runAsName: string;
  updatedAt: Date;
  actions: ActionInput[];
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

/** An email an automation prepared, for the person looking at it to approve or not. */
export type EmailApproval = {
  runId: string;
  automationName: string;
  about: string;
  href: string;
  to: string | null;
  toName: string | null;
  subject: string;
  body: string;
  /** Why it can no longer go (paid since, out of this person's reach); then it can only be dismissed. */
  problem: string | null;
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
  sources: { id: string; name: string }[];
  members: { userId: string; fullName: string }[];
  roles: { id: string; name: string }[];
  /** The business has a review page to link to. */
  hasReviewLink: boolean;
  /** The business's own words, lower case. */
  labels: { opportunity: string; contact: string };
};
