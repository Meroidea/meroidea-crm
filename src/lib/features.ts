import type { PermissionKey } from '@/lib/permissions/catalog';

/**
 * What a business's workspace can contain, arranged as the sidebar arranges it: modules, each
 * holding sub-modules (ADR-118). The platform owner switches sub-modules on per business when
 * onboarding it (ADR-029); inside a workspace, roles and permissions then decide who may use each
 * one. A permission that belongs to a switched-off sub-module is treated as not granted, so every
 * existing page, menu item and action respects the switch without its own check (ADR-038).
 *
 * Dashboard, My Day, Settings and the audit log are not here: every business always has them.
 */
export const MODULES = [
  {
    key: 'sales',
    label: 'Sales',
    features: [
      {
        key: 'contacts',
        label: 'Contacts',
        description:
          'Customers and other people: their details, history, custom fields, lead sources, and email templates and sequences.',
      },
      {
        key: 'leads',
        label: 'Leads',
        description:
          'New enquiries to follow up: the lead queue, lead lists, routing to the right person and website forms.',
        requires: ['contacts'],
      },
      {
        key: 'organizations',
        label: 'Organizations',
        description: 'Companies and institutions, and the contacts who belong to them.',
        requires: ['contacts'],
      },
      {
        key: 'opportunities',
        label: 'Opportunities',
        description:
          'Deals or cases moving through pipeline stages, with values, products and lost reasons.',
        requires: ['contacts'],
      },
      {
        key: 'pipeline',
        label: 'Pipeline',
        description: 'The pipeline board: opportunities as cards dragged from stage to stage.',
        requires: ['opportunities'],
      },
      {
        key: 'checklists',
        label: 'Checklists',
        description:
          'Documents kept on contacts and opportunities, the checklists of what each stage needs, expiry reminders and customer upload links.',
        requires: ['contacts'],
      },
      {
        key: 'partners',
        label: 'Partners',
        description: 'Agents and referrers who bring in contacts, and their commission.',
        requires: ['contacts'],
      },
      {
        key: 'client_portal',
        label: 'Client portal',
        description:
          'A private link for each customer to follow their opportunities and projects, accept quotes and upload requested documents, without an account.',
        requires: ['contacts'],
      },
    ],
  },
  {
    key: 'communication',
    label: 'Communication',
    features: [
      {
        key: 'social',
        label: 'Social inbox',
        description:
          'Connect Facebook, Instagram, WhatsApp and TikTok business accounts and answer customers’ messages from one inbox.',
      },
      {
        key: 'live_chat',
        label: 'Live chat',
        description:
          'A chat widget for the business’s own website, whose conversations arrive in the social inbox.',
      },
      {
        key: 'email_channel',
        label: 'Email',
        description:
          'A shared email address or the business’s own mailbox, with replies sent from it, threaded, and linked to contacts and tickets.',
      },
    ],
  },
  {
    key: 'work',
    label: 'Work',
    features: [
      {
        key: 'projects',
        label: 'Projects',
        description: 'Projects, a task board, assignments and time logged on tasks.',
      },
      {
        key: 'tasks',
        label: 'Tasks',
        description: 'Follow-ups and the task list, also shown in My Day.',
      },
      {
        key: 'calendar',
        label: 'Calendar',
        description:
          'Events, meetings, birthdays and other dates, private or shared with people, roles or everyone, beside shifts, leave and tasks.',
      },
      {
        key: 'files',
        label: 'Documents',
        description:
          'A shared document library with in-browser editing of Word, Excel, PowerPoint and PDF files, and electronic signatures.',
      },
    ],
  },
  {
    key: 'customer_care',
    label: 'Customer care',
    features: [
      {
        key: 'reviews',
        label: 'Reviews',
        description: 'Review links and QR codes for customers, and an inbox for what they say.',
      },
      {
        key: 'helpdesk',
        label: 'Helpdesk',
        description:
          'Support tickets with a public contact form, replies, priorities and response targets.',
      },
      {
        key: 'knowledge_base',
        label: 'Knowledge base',
        description:
          'A public help portal of articles, with search and “Was this helpful?”, and links to articles sent from replies.',
      },
    ],
  },
  {
    key: 'people',
    label: 'People',
    features: [
      { key: 'roster', label: 'Roster', description: 'Weekly and fortnightly staff rosters.' },
      {
        key: 'timesheets',
        label: 'Timesheets',
        description: 'Clocking in and out, approving worked hours, and paying from them.',
      },
      {
        key: 'timeoff',
        label: 'Time off',
        description: 'Leave requests, approvals and who is away.',
      },
      {
        key: 'training',
        label: 'Training',
        description:
          'Courses and modules staff complete online, with quizzes, assigned by role, department or person, and everyone’s progress.',
      },
      {
        key: 'concerns',
        label: 'Questions & concerns',
        description:
          'Staff ask a manager or the admin about pay, hours, shifts, leave or anything else, and get an answer.',
      },
      {
        key: 'staff',
        label: 'Staff',
        description:
          'Hiring with contracts accepted online, the staff directory, departments and employee profiles.',
      },
      {
        key: 'recruitment',
        label: 'Recruitment',
        description: 'Job openings, a public apply page and tracking applicants through to hiring.',
      },
    ],
  },
  {
    key: 'stock',
    label: 'Stock',
    features: [
      {
        key: 'inventory',
        label: 'Inventory',
        description: 'Stock items, levels and stock history.',
      },
      { key: 'suppliers', label: 'Suppliers', description: 'Suppliers and their price lists.' },
      {
        key: 'orders',
        label: 'Orders',
        description: 'Purchase orders to suppliers, sent by email and received into stock.',
        requires: ['suppliers'],
      },
    ],
  },
  {
    key: 'finance',
    label: 'Finance',
    features: [
      {
        key: 'expenses',
        label: 'Expenses',
        description: 'Staff expense claims with receipts, approval and reimbursement.',
      },
      {
        key: 'quotes',
        label: 'Quotes',
        description: 'Quotes for contacts that customers accept or decline online.',
        requires: ['contacts'],
      },
      {
        key: 'invoices',
        label: 'Invoices',
        description: 'Customer invoices, payments, credit notes and what is owed.',
      },
      {
        key: 'daily_sales',
        label: 'Daily sales',
        description:
          'Each day’s takings by location, from a point of sale or typed in, posted to the books when bookkeeping is on.',
      },
      {
        key: 'payroll',
        label: 'Payroll',
        description:
          'Authorising rosters for pay and payslips, which staff then see in My payslips.',
      },
      {
        key: 'books',
        label: 'Books',
        description:
          'A chart of accounts and double-entry ledger: money in and out, journals and GST, posted from invoices and payroll. Its Profit and Loss, Balance Sheet and Trial Balance are in the report library, which comes with it.',
        // The statements live only in the report library (ADR-120): books without it have none.
        requires: ['reports'],
      },
    ],
  },
  {
    key: 'insight',
    label: 'Insight',
    features: [
      {
        key: 'reports',
        label: 'Reports',
        description:
          'The report library: financial, human resources, inventory, compliance and sales reports for a chosen period, viewed in Meroidea or downloaded as PDF or CSV, with MeroAI and a permanent access log. Each report shows only with the features it reads.',
      },
      {
        key: 'productivity',
        label: 'Productivity',
        description: 'Hours rostered, clocked and logged, and tasks finished, per person.',
      },
      {
        key: 'imports',
        label: 'Imports',
        description: 'Bringing contacts in from a spreadsheet, with duplicates checked.',
        requires: ['contacts'],
      },
    ],
  },
  {
    key: 'tools',
    label: 'Admin tools',
    features: [
      {
        key: 'automations',
        label: 'Automations',
        description:
          'Describe a repeated job in plain words and it is done from then on: reminders, follow-ups, tasks, summaries and draft orders.',
      },
      {
        key: 'webhooks',
        label: 'Webhooks',
        description:
          'Keys for other systems, such as a point of sale or accounting software, to send events in, and addresses Meroidea posts events to.',
      },
      {
        key: 'ai_assistant',
        label: 'MeroAI',
        description:
          'Drafts invoices, rosters and replies, summarises documents and suggests next steps, for a person to review and approve. Uses Google Gemini (ADR-074).',
      },
    ],
  },
] as const satisfies readonly {
  key: string;
  label: string;
  features: readonly {
    key: string;
    label: string;
    description: string;
    requires?: readonly string[];
  }[];
}[];

/** What every business has, whatever is switched on. */
export const ALWAYS_INCLUDED = ['Dashboard', 'My Day', 'Settings', 'Audit log'] as const;

export type ModuleKey = (typeof MODULES)[number]['key'];
type ModuleFeature = (typeof MODULES)[number]['features'][number];
export type FeatureKey = ModuleFeature['key'];

export type Feature = {
  key: FeatureKey;
  label: string;
  description: string;
  module: ModuleKey;
  /** Sub-modules this one cannot work without; switching it on switches them on. */
  requires: readonly FeatureKey[];
};

export const FEATURES: readonly Feature[] = MODULES.flatMap((module) =>
  module.features.map((feature): Feature => ({
    key: feature.key,
    label: feature.label,
    description: feature.description,
    module: module.key,
    requires: ('requires' in feature ? feature.requires : []) as readonly FeatureKey[],
  })),
);
export const FEATURE_KEYS = FEATURES.map((feature) => feature.key);

const FEATURE_BY_KEY = new Map(FEATURES.map((feature) => [feature.key, feature]));

export const isFeatureKey = (value: string): value is FeatureKey =>
  FEATURE_BY_KEY.has(value as FeatureKey);

export function featureLabel(key: FeatureKey): string {
  return FEATURE_BY_KEY.get(key)?.label ?? key;
}

/**
 * The features with everything they need added (and their needs, in turn), in catalogue order.
 * Saving never leaves a sub-module switched on without what it depends on.
 */
export function withPrerequisites(keys: readonly FeatureKey[]): FeatureKey[] {
  const wanted = new Set<FeatureKey>();
  const add = (key: FeatureKey) => {
    if (wanted.has(key)) return;
    wanted.add(key);
    for (const needed of FEATURE_BY_KEY.get(key)?.requires ?? []) add(needed);
  };
  keys.forEach(add);
  return FEATURE_KEYS.filter((key) => wanted.has(key));
}

/** The features left on once `removed` goes, taking with it everything that depends on it. */
export function withoutDependents(keys: readonly FeatureKey[], removed: FeatureKey): FeatureKey[] {
  const gone = new Set<FeatureKey>([removed]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const key of keys) {
      if (gone.has(key)) continue;
      if ((FEATURE_BY_KEY.get(key)?.requires ?? []).some((needed) => gone.has(needed))) {
        gone.add(key);
        grew = true;
      }
    }
  }
  return keys.filter((key) => !gone.has(key));
}

/** Which feature each permission family belongs to. Families not listed are always available. */
const FAMILY_FEATURE: Record<string, FeatureKey> = {
  contacts: 'contacts',
  activities: 'contacts',
  opportunities: 'opportunities',
  revenue: 'opportunities',
  products: 'opportunities',
  documents: 'checklists',
  partners: 'partners',
  organizations: 'organizations',
  reports: 'reports',
  tasks: 'tasks',
  calendar: 'calendar',
  rosters: 'roster',
  timeoff: 'timeoff',
  timesheets: 'timesheets',
  employees: 'staff',
  recruitment: 'recruitment',
  reviews: 'reviews',
  tickets: 'helpdesk',
  projects: 'projects',
  productivity: 'productivity',
  inventory: 'inventory',
  purchasing: 'suppliers',
  files: 'files',
  invoices: 'invoices',
  quotes: 'quotes',
  sales: 'daily_sales',
  webhooks: 'webhooks',
  automations: 'automations',
  portal: 'client_portal',
  expenses: 'expenses',
  payroll: 'payroll',
  concerns: 'concerns',
  training: 'training',
  books: 'books',
  kb: 'knowledge_base',
  ai: 'ai_assistant',
};

/** Single permissions that belong to a different sub-module from the rest of their family. */
const PERMISSION_FEATURE: Record<string, FeatureKey> = {
  'contacts.import': 'imports',
};

/**
 * Groups of features of which any one switches a family on (ADR-070): the inbox's permissions
 * serve social media and email alike, so they count as granted while either is on, and each
 * account then follows its own channel's feature in the database. The group's name is what
 * `app.permission_feature` returns for the family, and `app.feature_enabled` understands it.
 */
export const FEATURE_GROUPS = {
  inbox: ['social', 'email_channel', 'live_chat'],
} as const satisfies Record<string, readonly FeatureKey[]>;

const FAMILY_GROUP: Record<string, keyof typeof FEATURE_GROUPS> = { social: 'inbox' };

/**
 * The feature (or feature group) a permission needs, as the database names it, or null for
 * workspace basics such as settings and users.
 */
export function featureForPermission(
  permission: PermissionKey | string,
): FeatureKey | keyof typeof FEATURE_GROUPS | null {
  const exact = PERMISSION_FEATURE[permission];
  if (exact) return exact;
  const family = permission.split('.')[0] ?? '';
  return FAMILY_FEATURE[family] ?? FAMILY_GROUP[family] ?? null;
}

/** Whether a permission is usable with these features switched on. */
export function permissionAvailable(
  permission: PermissionKey | string,
  features: readonly string[],
): boolean {
  const needed = featureForPermission(permission);
  if (!needed) return true;
  const group = (FEATURE_GROUPS as Record<string, readonly string[]>)[needed];
  return group ? group.some((feature) => features.includes(feature)) : features.includes(needed);
}

/**
 * Features named before sub-modules (ADR-118), and what each now means. The database keeps
 * these on businesses that had them until a later release removes them, so a server still
 * running the previous code during a release sees no change.
 */
export const LEGACY_FEATURES: Record<string, readonly FeatureKey[]> = {
  crm: [
    'contacts',
    'leads',
    'organizations',
    'opportunities',
    'pipeline',
    'checklists',
    'partners',
    'reports',
    'imports',
  ],
  purchasing: ['suppliers', 'orders'],
  staff: ['staff'],
  // Hiring had its own switch until it became part of Staff (ADR-136).
  hiring: ['staff'],
};

/** Rostered, clocked-in workplaces share the same people features. */
const PEOPLE = [
  'roster',
  'timeoff',
  'timesheets',
  'staff',
  'recruitment',
  'concerns',
  'training',
] as const satisfies readonly FeatureKey[];

/** The whole of Sales, as a consultancy or service business uses it. */
const SALES = [
  'contacts',
  'leads',
  'organizations',
  'opportunities',
  'pipeline',
  'checklists',
  'partners',
  'reports',
  'imports',
] as const satisfies readonly FeatureKey[];

const SHOP = [
  ...PEOPLE,
  'calendar',
  'inventory',
  'suppliers',
  'orders',
  'daily_sales',
  'payroll',
  'expenses',
  'reviews',
  'helpdesk',
  'files',
  'automations',
  'reports',
] as const satisfies readonly FeatureKey[];

/**
 * A starting set of features for each kind of business; the platform owner adjusts from here.
 * `award` is the one hiring suggests first (ADR-137). It is only a suggestion: which award covers
 * someone depends on the business and the job, and whoever hires them can choose another.
 */
export const BUSINESS_TYPES = [
  {
    key: 'restaurant',
    label: 'Restaurant or cafe',
    features: [...SHOP],
    award: { code: 'MA000119', name: 'Restaurant Industry Award 2020' },
  },
  {
    key: 'grocery',
    label: 'Grocery store',
    features: [...SHOP],
    award: { code: 'MA000004', name: 'General Retail Industry Award 2020' },
  },
  {
    key: 'retail',
    label: 'Retail shop',
    features: [...SHOP, 'invoices'],
    award: { code: 'MA000004', name: 'General Retail Industry Award 2020' },
  },
  {
    key: 'consultancy',
    label: 'Education or migration consultancy',
    award: { code: 'MA000002', name: 'Clerks—Private Sector Award 2020' },
    features: [
      ...SALES,
      'tasks',
      'calendar',
      'timeoff',
      'staff',
      'recruitment',
      'concerns',
      'training',
      'projects',
      'productivity',
      'quotes',
      'invoices',
      'expenses',
      'reviews',
      'helpdesk',
      'files',
      'automations',
    ],
  },
  {
    key: 'services',
    label: 'Service business',
    award: { code: 'MA000002', name: 'Clerks—Private Sector Award 2020' },
    features: [
      ...SALES,
      'tasks',
      'calendar',
      ...PEOPLE,
      'projects',
      'productivity',
      'quotes',
      'invoices',
      'payroll',
      'expenses',
      'reviews',
      'helpdesk',
      'files',
      'automations',
    ],
  },
  { key: 'other', label: 'Something else', features: [], award: null },
] as const satisfies readonly {
  key: string;
  label: string;
  features: readonly FeatureKey[];
  award: { code: string; name: string } | null;
}[];

export type BusinessTypeKey = (typeof BUSINESS_TYPES)[number]['key'];
