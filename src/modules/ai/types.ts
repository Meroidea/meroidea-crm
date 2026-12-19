/**
 * What the assistant returns (ADR-074). Every artifact is a preview: nothing in it has been saved
 * or sent. The person approves it in the drawer, and only then does an ordinary module service
 * save it, re-validating everything as if they had typed it themselves.
 */

export type ToolName =
  | 'create_draft_invoice'
  | 'generate_staff_roster'
  | 'remove_roster_shifts'
  | 'delete_roster'
  | 'draft_communication'
  | 'analyse_document'
  | 'suggest_next_actions'
  | 'create_task'
  | 'move_opportunity_stage'
  | 'review_tasks';

export type InvoiceDraftArtifact = {
  kind: 'invoice_draft';
  customer: {
    name: string;
    email: string | null;
    address: string | null;
    /** The contact it was matched to, or null when only a name was given. */
    contactId: string | null;
  };
  issueDate: string;
  dueDate: string;
  taxRate: string;
  currency: string;
  fromDetails: string | null;
  notes: string | null;
  lines: { description: string; quantity: string; unitPrice: string; lineTotal: string }[];
  subtotal: string;
  taxTotal: string;
  total: string;
  warnings: string[];
};

export type RosterPreviewShift = {
  date: string;
  startTime: string;
  endTime: string;
  userId: string | null;
  personName: string | null;
  teamId: string | null;
  teamName: string | null;
  breaks: { minutes: number; paid: boolean }[];
  paidMinutes: number;
  note: string | null;
  /** Why nobody could take it, when it is vacant (ADR-079). */
  vacantReason?: 'no_one_in_team' | 'hours_cap' | 'nobody_free';
};

/** MeroAI's ways of building a roster (ADR-076). */
export const ROSTER_STRATEGIES = [
  'copy_last_week',
  'lowest_cost',
  'most_productive',
  'even_hours',
] as const;
export type RosterStrategy = (typeof ROSTER_STRATEGIES)[number];

export const ROSTER_STRATEGY_TEXT: Record<RosterStrategy, { title: string; description: string }> =
  {
    copy_last_week: {
      title: 'Copy last week',
      description:
        'The same shifts with the same people. Anyone now away is swapped for someone free.',
    },
    lowest_cost: {
      title: 'Lowest wage cost',
      description:
        'Covers your trading hours with the cheapest available person for each shift, loadings included.',
    },
    most_productive: {
      title: 'Most productive',
      description:
        'Puts your most reliable people on first: hours actually worked and tasks done on time, last 4 weeks.',
    },
    even_hours: {
      title: 'Even hours',
      description: 'Covers your trading hours and shares the hours out fairly across the team.',
    },
  };

export type RosterPreviewArtifact = {
  kind: 'roster_preview';
  /** How it was built; absent for previews from before strategies existed. */
  strategy?: RosterStrategy;
  /**
   * Where the shifts came from: the person's request, the trading hours, last week, the last
   * four weeks' pattern, or a roster the person chose to copy.
   */
  source?: 'request' | 'trading_hours' | 'last_week' | 'patterns' | 'copy';
  /** Against the trading hours' staff numbers; null when no trading hours are set. */
  coverage?: {
    neededMinutes: number;
    plannedMinutes: number;
    gaps: { date: string; from: string; to: string; short: number }[];
  } | null;
  /** Shifts already in the period that approving removes first (ADR-079). */
  replaces?: string[];
  /** Whether contracted hours were offered first. */
  contractedFirst?: boolean;
  /** How MeroAI read the manager's notes, in words, for the person to check. */
  notesApplied?: string[];
  /** What the rostered shifts would cost, where the viewer may see pay; null otherwise. */
  estimatedCost?: { total: string; currency: string; unpriced: number } | null;
  startsOn: string;
  endsOn: string;
  shifts: RosterPreviewShift[];
  people: {
    userId: string;
    name: string;
    newShifts: number;
    newMinutes: number;
    existingMinutes: number;
  }[];
  unfilled: number;
  warnings: string[];
};

export type CommunicationChannel = 'email' | 'sms' | 'note';

export type CommunicationDraftArtifact = {
  kind: 'communication_draft';
  contactId: string;
  contactName: string;
  channel: CommunicationChannel;
  intent: string;
  /** Null for a text message or a note. */
  subject: string | null;
  body: string;
  /** From the contact's record, for the "open in email / messages" link; never from the model. */
  recipient: { email: string | null; phone: string | null };
};

export type DocumentSummaryArtifact = {
  kind: 'document_summary';
  fileName: string;
  summary: string;
  keyDates: { date: string | null; label: string; description: string }[];
  actionItems: string[];
  risksOrFlags: { severity: 'high' | 'medium' | 'low'; description: string }[];
};

export type NextAction = {
  priority: 'high' | 'medium' | 'low';
  title: string;
  reason: string;
  /** The record to open, built from data the person can see; never a link the model wrote. */
  href: string | null;
  recordLabel: string | null;
};

export type NextActionsArtifact = { kind: 'next_actions'; actions: NextAction[] };

/** A task MeroAI filled in (ADR-115); saved only when the person presses Create task. */
export type TaskDraftArtifact = {
  kind: 'task_draft';
  title: string;
  dueDate: string | null;
  type: 'follow_up' | 'call' | 'email' | 'meeting' | 'document' | 'other';
  priority: 'low' | 'normal' | 'high';
  /** Null: the person asking. */
  assignedTo: string | null;
  assigneeName: string | null;
  contactId: string | null;
  contactName: string | null;
  opportunityId: string | null;
  opportunityName: string | null;
  /** Who else it may go to; empty when the person may only create their own tasks. */
  assignees: { value: string; label: string }[];
  warnings: string[];
};

/** A stage move MeroAI prepared (ADR-115); made only when the person confirms it. */
export type StageMoveArtifact = {
  kind: 'stage_move';
  opportunityId: string;
  opportunityName: string;
  contactName: string | null;
  fromStageName: string;
  toStageId: string;
  toStageName: string;
  toCategory: 'open' | 'won' | 'lost';
  /** A lost stage needs a reason, chosen in the card. */
  lostReasons: { id: string; name: string }[];
  /** The stage asks a manager to approve entering it: confirming sends the request. */
  requiresApproval: boolean;
  warnings: string[];
};

export type TaskReviewItem = {
  id: string;
  title: string;
  dueDate: string | null;
  daysOverdue: number | null;
  priority: 'low' | 'normal' | 'high';
  assigneeName: string | null;
  linkedLabel: string | null;
  /** Built here from the task's own links, never by the model. */
  href: string;
};

/** Tasks MeroAI read for the person (ADR-115), with a summary worked out from them. */
export type TaskReviewArtifact = {
  kind: 'task_review';
  view: 'overdue' | 'today' | 'upcoming' | 'open';
  whose: 'mine' | 'everyone';
  total: number;
  summary: string[];
  tasks: TaskReviewItem[];
};

export type AssistantArtifact =
  | TaskDraftArtifact
  | StageMoveArtifact
  | TaskReviewArtifact
  | InvoiceDraftArtifact
  | RosterPreviewArtifact
  | RemoveShiftsArtifact
  | DeleteRosterArtifact
  | CommunicationDraftArtifact
  | DocumentSummaryArtifact
  | NextActionsArtifact;

export type AssistantResponse = {
  reply: string;
  actionTaken: ToolName | null;
  artifact: AssistantArtifact | null;
};

/** Who could take each vacant shift (ADR-079): proposed, not saved, until the manager approves. */
export type FillVacantArtifact = {
  kind: 'fill_vacant';
  rosterId: string;
  vacant: number;
  assignments: {
    shiftId: string;
    userId: string;
    personName: string;
    teamName: string | null;
    date: string;
    startTime: string;
    endTime: string;
  }[];
  warnings: string[];
};

/** Shifts the roster agent proposes to remove, for the manager to confirm. */
export type RemoveShiftsArtifact = {
  kind: 'remove_shifts';
  rosterId: string;
  shiftIds: string[];
  /** "All 33 shifts", "Sam Lee's 4 shifts": what the manager is confirming. */
  description: string;
  shifts: { date: string; startTime: string; endTime: string; personName: string | null }[];
};

/** A whole roster the manager is asked to confirm deleting, with all its shifts. */
export type DeleteRosterArtifact = {
  kind: 'delete_roster';
  rosterId: string;
  startsOn: string;
  endsOn: string;
  shifts: number;
  /** Staff have been shown it, so deleting takes shifts away they know about. */
  published: boolean;
};

/** One shift the roster agent proposes to give to someone else, or leave vacant. */
export type ChangeShiftArtifact = {
  kind: 'change_shift';
  shiftId: string;
  date: string;
  startTime: string;
  endTime: string;
  fromName: string | null;
  toUserId: string | null;
  toName: string | null;
};

/** What the roster agent can put in front of the manager. */
export type RosterAgentArtifact =
  | RosterPreviewArtifact
  | FillVacantArtifact
  | RemoveShiftsArtifact
  | DeleteRosterArtifact
  | ChangeShiftArtifact;

/** The roster agent's check after a change: what still needs the manager. */
export type RosterCheck = {
  rosterId: string;
  startsOn: string;
  endsOn: string;
  shifts: number;
  vacant: number;
  rosteredMinutes: number;
  /** Person-minutes the trading hours ask for; null when none are set. */
  neededMinutes: number | null;
  gaps: { date: string; from: string; to: string; short: number }[];
  onLeave: number;
  /** In words, most important first. Empty when nothing needs attention. */
  findings: string[];
};

export type RosterApprovalResult = {
  saved: number;
  /** Shifts removed first because the plan replaced them. */
  removed: number;
  /** The rosters the shifts went onto. */
  rosterIds: string[];
  skipped: { date: string; startTime: string; personName: string | null; reason: string }[];
  /** Where to open the roster afterwards. */
  firstDate: string | null;
};

/* MeroAI in documents (ADR-112). */

/** One block of writing for a Word document. Text is plain; `**words**` are bold. */
export type DocumentWordBlock =
  | { kind: 'heading1' | 'heading2' | 'heading3'; text: string }
  | { kind: 'paragraph'; text: string; align: 'left' | 'center' | 'right' | null }
  | { kind: 'bullets' | 'numbered'; items: string[] }
  | { kind: 'table'; rows: string[][] };

/**
 * Where writing goes in a Word document: at the cursor, in place of the selected text, in place
 * of the whole document (a rewrite), or after everything already there.
 */
export type WordPlacement = 'cursor' | 'selection' | 'document' | 'end';

/** What MeroAI writes into the open document; the editor page puts it in, at the person's ask. */
export type DocumentWrite =
  | { format: 'docx'; blocks: DocumentWordBlock[]; placement: WordPlacement }
  | { format: 'xlsx'; rows: string[][]; startCell: string }
  | { format: 'pptx'; slides: { title: string; body: string }[] };

export type DocumentAnswer = {
  /**
   * What MeroAI says in the panel, in plain Markdown (headings, **bold**, lists, tables), shown
   * by the panel as text: never as HTML.
   */
  reply: string;
  write: DocumentWrite | null;
  /**
   * What the writing is, counted here rather than taken from the model: shown once it is in the
   * document, e.g. "replaces the whole document · 2,140 words".
   */
  written: string | null;
};
