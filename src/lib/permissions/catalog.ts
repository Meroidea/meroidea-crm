/**
 * The permission catalog lives in code and is versioned with the features that check it
 * (ADR-004). The database stores only grants, in role_permissions.
 * Mirrors docs/permissions.md.
 */

export const PERMISSIONS = {
  'contacts.view': { scoped: true },
  'contacts.create': { scoped: false },
  'contacts.edit': { scoped: true },
  'contacts.delete': { scoped: true },
  'contacts.assign': { scoped: true },
  'contacts.view_sensitive': { scoped: false },
  'contacts.import': { scoped: false },
  'contacts.export': { scoped: false },
  /** Fold a duplicate into another record (moves its history, removes the duplicate). */
  'contacts.merge': { scoped: false },
  /** Erase a person's details on request (privacy law); history stays without them. */
  'contacts.anonymize': { scoped: false },
  'opportunities.view': { scoped: true },
  'opportunities.create': { scoped: false },
  'opportunities.edit': { scoped: true },
  'opportunities.delete': { scoped: true },
  'opportunities.assign': { scoped: true },
  'opportunities.export': { scoped: false },
  /** Approve moving an opportunity into a stage that needs approval. */
  'opportunities.approve': { scoped: false },
  'revenue.view': { scoped: true },
  'activities.create': { scoped: false },
  'activities.edit_any': { scoped: false },
  'tasks.view': { scoped: true },
  'tasks.manage': { scoped: true },
  'tasks.assign_others': { scoped: false },
  'documents.view': { scoped: false },
  'documents.upload': { scoped: false },
  'documents.download': { scoped: false },
  'documents.verify': { scoped: false },
  'documents.delete': { scoped: false },
  'partners.view': { scoped: false },
  'partners.manage': { scoped: false },
  'partners.view_commission': { scoped: false },
  'organizations.view': { scoped: false },
  'organizations.manage': { scoped: false },
  /** Fold a duplicate organization into another, moving its people and records (ADR-117). */
  'organizations.merge': { scoped: false },
  'products.manage': { scoped: false },
  'calendar.view': { scoped: false },
  'calendar.create': { scoped: false },
  'calendar.manage': { scoped: false },
  'calendar.birthdays': { scoped: false },
  'files.view': { scoped: false },
  'files.edit': { scoped: false },
  'files.manage': { scoped: false },
  /** Send library PDFs out for electronic signature and follow them (ADR-094). */
  'files.request_signatures': { scoped: false },
  'invoices.manage': { scoped: false },
  /** Quotes (ADR-116): see and prepare quotes, at the scope of the person who looks after each. */
  'quotes.view': { scoped: true },
  'quotes.manage': { scoped: true },
  /** Send and withdraw client portal links for the people the sender can see (ADR-116). */
  'portal.share': { scoped: false },
  'payroll.manage': { scoped: false },
  /** Daily sales (ADR-117): see the day's takings from a point of sale or typed in. */
  'sales.view': { scoped: false },
  /** Type in, correct and remove a day's takings, and post them to the books. */
  'sales.record': { scoped: false },
  /** Bookkeeping (ADR-060): accounts, entries and reports. */
  'books.view': { scoped: false },
  /** See entries posted from payroll: wages, tax withheld and super. */
  'books.view_payroll': { scoped: false },
  /** Record money in, money out and transfers, and void them. */
  'books.record': { scoped: false },
  /** Manual and adjusting journals (accountant level). */
  'books.journal': { scoped: false },
  /** Download reports and the ledger as files (audited). */
  'books.export': { scoped: false },
  /** Set up the books, the chart of accounts, tax codes, opening balances and the lock date. */
  'books.manage': { scoped: false },
  /** Prepare the Business Activity Statement and record it as lodged, which locks the period (ADR-095). */
  'books.tax': { scoped: false },
  'purchasing.manage': { scoped: false },
  'inventory.view': { scoped: false },
  'inventory.manage': { scoped: false },
  'employees.manage': { scoped: false },
  'recruitment.manage': { scoped: false },
  'employees.view_sensitive': { scoped: false },
  'rosters.view': { scoped: false },
  'rosters.view_all': { scoped: false },
  'rosters.manage': { scoped: false },
  'timeoff.request': { scoped: false },
  'timeoff.manage': { scoped: false },
  'timesheets.clock': { scoped: false },
  'timesheets.manage': { scoped: false },
  'expenses.submit': { scoped: false },
  'expenses.manage': { scoped: false },
  'concerns.raise': { scoped: false },
  'concerns.handle': { scoped: false },
  'concerns.handle_all': { scoped: false },
  'training.learn': { scoped: false },
  'training.view_all': { scoped: false },
  'training.manage': { scoped: false },
  /** Social inbox (ADR-064): read customers' messages from connected accounts. */
  'social.view': { scoped: false },
  /** Answer them from Meroidea and link a conversation to a contact. */
  'social.reply': { scoped: false },
  /** Connect and disconnect the business's social media accounts. */
  'social.manage': { scoped: false },
  /** Write and change the saved replies the whole team shares (ADR-068). */
  'social.canned_manage': { scoped: false },
  'reviews.view': { scoped: false },
  'reviews.manage': { scoped: false },
  'tickets.work': { scoped: false },
  'tickets.manage': { scoped: false },
  /** Write, publish and organise the knowledge base, and run its public portal (ADR-071). */
  'kb.manage': { scoped: false },
  /**
   * Use the AI assistant (ADR-074). Each of its tools also needs the permission of what it reads
   * or drafts (invoices.manage, rosters.manage, contacts.view, …), at the person's own scope.
   */
  'ai.use': { scoped: false },
  'projects.view': { scoped: false },
  'projects.manage': { scoped: false },
  'productivity.view': { scoped: false },
  'reports.view': { scoped: true },
  /** Download a report as a PDF or CSV file (audited, and kept in the report access log). */
  'reports.export': { scoped: false },
  /**
   * Open Insight → Reports, the report library (ADR-120). Each report there also needs the
   * features and permissions of what it reads (books.view, books.view_payroll, inventory.view…).
   */
  'reports.library': { scoped: false },
  'settings.manage': { scoped: false },
  /**
   * Set up automations (ADR-114). A rule runs with the permissions of the person who last saved
   * it, so each of its steps also needs that person's permission for what it creates.
   */
  'automations.manage': { scoped: false },
  /**
   * Webhooks (ADR-117): keys other systems send events in with, and addresses events are posted
   * to. A key and an endpoint act with the permissions of the person who made them.
   */
  'webhooks.manage': { scoped: false },
  'users.manage': { scoped: false },
  'roles.manage': { scoped: false },
  'audit.view': { scoped: false },
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;
export type Scope = 'own' | 'team' | 'all';
/** A grant is a scope for record permissions, or `true` for the unscoped ones. */
export type Grant = Scope | true;

export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

/**
 * Permissions only the business's Admin role (`owner`) ever holds (ADR-119). They are never
 * offered in the roles editor, `saveRole` refuses them, the context drops them from any other
 * role, and the database refuses the grant (`role_permissions_admin_only`).
 */
export const ADMIN_ONLY_PERMISSIONS = ['audit.view'] as const satisfies readonly PermissionKey[];

export function isAdminOnly(key: string): boolean {
  return (ADMIN_ONLY_PERMISSIONS as readonly string[]).includes(key);
}

export function isScoped(key: PermissionKey): boolean {
  return PERMISSIONS[key].scoped;
}

export type RoleDefinition = {
  key: string;
  name: string;
  description: string;
  isSystem: boolean;
  grants: Partial<Record<PermissionKey, Grant>>;
};

/**
 * Default roles applied when a workspace is provisioned: the business's Admin and its two staff
 * levels, Manager and Staff (ADR-048). The keys are what code and the database refer to and
 * never change; the names are what people see.
 */
export const DEFAULT_ROLES: RoleDefinition[] = [
  {
    key: 'owner',
    name: 'Admin',
    description:
      'Runs the business: every feature switched on for it, settings, people, hiring and pay.',
    isSystem: true,
    grants: Object.fromEntries(
      PERMISSION_KEYS.map((key) => [key, isScoped(key) ? 'all' : true]),
    ) as Partial<Record<PermissionKey, Grant>>,
  },
  {
    key: 'manager',
    name: 'Manager',
    description:
      'Runs the team day to day: sees everyone’s roster, assigns tasks, approves time and leave. Not pay, hiring or settings.',
    isSystem: false,
    grants: {
      'contacts.view': 'team',
      'contacts.create': true,
      'contacts.edit': 'team',
      'contacts.delete': 'team',
      'contacts.assign': 'team',
      'contacts.view_sensitive': true,
      'contacts.import': true,
      'contacts.export': true,
      'opportunities.view': 'team',
      'opportunities.create': true,
      'opportunities.edit': 'team',
      'opportunities.delete': 'team',
      'opportunities.assign': 'team',
      'opportunities.export': true,
      'opportunities.approve': true,
      'contacts.merge': true,
      'revenue.view': 'team',
      'activities.create': true,
      'tasks.view': 'team',
      'tasks.manage': 'team',
      'tasks.assign_others': true,
      'documents.view': true,
      'documents.upload': true,
      'documents.download': true,
      'documents.verify': true,
      'quotes.view': 'team',
      'quotes.manage': 'team',
      'portal.share': true,
      'partners.view': true,
      'partners.view_commission': true,
      'organizations.view': true,
      'organizations.manage': true,
      'organizations.merge': true,
      'sales.view': true,
      'sales.record': true,
      'calendar.view': true,
      'calendar.create': true,
      'calendar.manage': true,
      'calendar.birthdays': true,
      'files.view': true,
      'files.edit': true,
      'files.manage': true,
      'files.request_signatures': true,
      'inventory.view': true,
      'inventory.manage': true,
      'rosters.view': true,
      'rosters.view_all': true,
      'recruitment.manage': true,
      'reviews.view': true,
      'reviews.manage': true,
      'social.view': true,
      'social.reply': true,
      'social.canned_manage': true,
      'tickets.work': true,
      'tickets.manage': true,
      'kb.manage': true,
      'ai.use': true,
      'automations.manage': true,
      'projects.view': true,
      'projects.manage': true,
      'productivity.view': true,
      'timeoff.request': true,
      'timeoff.manage': true,
      'timesheets.clock': true,
      'timesheets.manage': true,
      'expenses.submit': true,
      'expenses.manage': true,
      'concerns.raise': true,
      'concerns.handle': true,
      'training.learn': true,
      'training.view_all': true,
      'reports.view': 'team',
      'reports.export': true,
      'reports.library': true,
    },
  },
  {
    key: 'member',
    name: 'Staff',
    description:
      'Their own roster, payslips, time, leave, tasks and expenses, and the records they work on.',
    isSystem: false,
    grants: {
      'contacts.view': 'own',
      'contacts.create': true,
      'contacts.edit': 'own',
      'contacts.view_sensitive': true,
      'opportunities.view': 'own',
      'opportunities.create': true,
      'opportunities.edit': 'own',
      'revenue.view': 'own',
      'activities.create': true,
      'tasks.view': 'own',
      'tasks.manage': 'own',
      'documents.view': true,
      'documents.upload': true,
      'documents.download': true,
      'quotes.view': 'own',
      'quotes.manage': 'own',
      'portal.share': true,
      'partners.view': true,
      'organizations.view': true,
      'calendar.view': true,
      'calendar.create': true,
      'files.view': true,
      'files.edit': true,
      'inventory.view': true,
      'rosters.view': true,
      'timeoff.request': true,
      'timesheets.clock': true,
      'expenses.submit': true,
      'concerns.raise': true,
      'training.learn': true,
      'projects.view': true,
      'tickets.work': true,
      'reports.view': 'own',
    },
  },
];

/**
 * Starting points for the roles a sales team usually needs (docs/leads.md §6.2). Not created
 * automatically: an admin adds one from Settings → Roles and adjusts it.
 */
export const ROLE_TEMPLATES: {
  key: string;
  name: string;
  description: string;
  grants: Partial<Record<PermissionKey, Grant>>;
}[] = [
  {
    key: 'sdr',
    name: 'SDR / BDR',
    description: 'Researches, enriches and warms up their leads, then hands them to a sales rep.',
    grants: {
      'contacts.view': 'own',
      'contacts.create': true,
      'contacts.edit': 'own',
      'contacts.import': true,
      'activities.create': true,
      'tasks.view': 'own',
      'tasks.manage': 'own',
      'organizations.view': true,
      'reports.view': 'own',
    },
  },
  {
    key: 'sales-rep',
    name: 'Sales rep',
    description: 'Accepts handed-over leads and owns the opportunities through to close.',
    grants: {
      'contacts.view': 'own',
      'contacts.create': true,
      'contacts.edit': 'own',
      'opportunities.view': 'own',
      'opportunities.create': true,
      'opportunities.edit': 'own',
      'revenue.view': 'own',
      'activities.create': true,
      'tasks.view': 'own',
      'tasks.manage': 'own',
      'organizations.view': true,
      'organizations.manage': true,
      'documents.view': true,
      'documents.upload': true,
      'reports.view': 'own',
    },
  },
  {
    key: 'customer-relations',
    name: 'Customer relations',
    description: 'Works B2C leads directly, from first contact to conversion.',
    grants: {
      'contacts.view': 'own',
      'contacts.create': true,
      'contacts.edit': 'own',
      'opportunities.view': 'own',
      'opportunities.create': true,
      'opportunities.edit': 'own',
      'activities.create': true,
      'tasks.view': 'own',
      'tasks.manage': 'own',
      'documents.view': true,
      'documents.upload': true,
      'reports.view': 'own',
    },
  },
  {
    key: 'stage-staff',
    name: 'Stage team (e.g. delivery)',
    description: 'Works opportunities in the stages they own, such as onboarding after a win.',
    grants: {
      'contacts.view': 'own',
      'opportunities.view': 'own',
      'opportunities.edit': 'own',
      'activities.create': true,
      'tasks.view': 'own',
      'tasks.manage': 'own',
      'documents.view': true,
    },
  },
  {
    key: 'bookkeeper',
    name: 'Bookkeeper',
    description:
      'Day-to-day bookkeeping: records money in and out and reads the reports. Cannot change the chart, settings or lock date.',
    grants: {
      'books.view': true,
      'books.record': true,
      'books.export': true,
    },
  },
  {
    key: 'accountant',
    name: 'Accountant or tax agent',
    description:
      'An outside accountant: reads the books and reports, adds adjusting journals, prepares and records the BAS, and exports for tax time.',
    grants: {
      'books.view': true,
      'books.view_payroll': true,
      'books.journal': true,
      'books.export': true,
      'books.tax': true,
    },
  },
  {
    key: 'books-viewer',
    name: 'Books viewer',
    description: 'Reads the books and reports, changes nothing.',
    grants: { 'books.view': true },
  },
  {
    key: 'read-only',
    name: 'Read only',
    description: 'Sees every record and report, changes nothing.',
    grants: {
      'contacts.view': 'all',
      'opportunities.view': 'all',
      'revenue.view': 'all',
      'tasks.view': 'all',
      'organizations.view': true,
      'partners.view': true,
      'documents.view': true,
      'reports.view': 'all',
    },
  },
];
