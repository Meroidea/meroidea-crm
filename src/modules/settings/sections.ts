import {
  BookOpenCheck,
  Building,
  CalendarClock,
  FileCheck2,
  FileInput,
  Gauge,
  History,
  Inbox,
  KanbanSquare,
  ListPlus,
  Mail,
  MessagesSquare,
  Palette,
  PenLine,
  KeyRound,
  UserRound,
  Users,
  Webhook,
  type LucideIcon,
} from 'lucide-react';

import type { FeatureKey } from '@/lib/features';
import type { PermissionKey } from '@/lib/permissions/catalog';

/**
 * Every page of Settings, in the order people see them (ADR-119). Each says who may open it, so
 * the overview, the side menu, the command bar and the pages themselves always agree: a person
 * sees only what their role lets them change, and only for the parts of Meroidea their business
 * has switched on.
 */
export type SettingsAccess = {
  permissions: ReadonlySet<string> | readonly string[];
  features: readonly string[];
  /** The business's Admin role (`owner`): the only one that sees the audit log. */
  isAdmin: boolean;
};

export type SettingsGroupKey =
  'account' | 'business' | 'people' | 'sales' | 'messaging' | 'money' | 'connections' | 'security';

export const SETTINGS_GROUPS: { key: SettingsGroupKey; title: string }[] = [
  { key: 'account', title: 'Your account' },
  { key: 'business', title: 'Your business' },
  { key: 'people', title: 'People and access' },
  { key: 'sales', title: 'Sales and customers' },
  { key: 'messaging', title: 'Messaging' },
  { key: 'money', title: 'Money' },
  { key: 'connections', title: 'Connections' },
  { key: 'security', title: 'Security' },
];

type Rule = {
  /** Needs this permission. */
  permission?: PermissionKey;
  /** Needs this feature, or, given several, any of them. */
  feature?: FeatureKey | readonly FeatureKey[];
  /** The business's Admin only. */
  adminOnly?: true;
};

export type SettingsSectionDef = Rule & {
  key: string;
  group: SettingsGroupKey;
  href: string;
  icon: LucideIcon;
  title: string;
  /** One plain sentence: what you can do there. */
  description: string;
  /** Other words people might look for it by. */
  keywords?: string;
  /** A different title while a related feature is off. */
  titleWhen?: { feature: FeatureKey; off: string };
};

export const SETTINGS_SECTIONS: readonly SettingsSectionDef[] = [
  {
    key: 'profile',
    group: 'account',
    href: '/settings/profile',
    icon: UserRound,
    title: 'Profile and password',
    description: 'Your name and phone number, and how you sign in.',
    keywords: 'me my details name phone password security',
  },
  {
    key: 'signature',
    group: 'account',
    href: '/settings/signature',
    icon: PenLine,
    title: 'Email signature',
    description: 'Added under the emails you write.',
    keywords: 'sign off footer',
    permission: 'social.reply',
    feature: 'email_channel',
  },
  {
    key: 'business',
    group: 'business',
    href: '/settings/business',
    icon: Building,
    title: 'Business details',
    description: 'Contact details printed on your documents, your time zone and currency.',
    keywords: 'address phone website abn time zone timezone currency country payslip',
    permission: 'settings.manage',
  },
  {
    key: 'branding',
    group: 'business',
    href: '/settings/branding',
    icon: Palette,
    title: 'Logo and colour',
    description: 'Your logo and colour on the workspace, the sign-in page and emails.',
    keywords: 'brand branding sign-in page login',
    permission: 'settings.manage',
  },
  {
    key: 'hours',
    group: 'business',
    href: '/settings/hours',
    icon: CalendarClock,
    title: 'Opening hours',
    description: 'When you are open and how many people you need on.',
    keywords: 'trading hours business hours roster',
    permission: 'settings.manage',
  },
  {
    key: 'team',
    group: 'people',
    href: '/settings/team',
    icon: Users,
    title: 'Team members',
    description: 'Who can sign in, their role and their team.',
    keywords: 'users staff logins invite add person seats deactivate',
    permission: 'users.manage',
  },
  {
    key: 'roles',
    group: 'people',
    href: '/settings/roles',
    icon: KeyRound,
    title: 'Roles and permissions',
    description: 'What each role can see and do.',
    keywords: 'access rights manager staff admin',
    permission: 'roles.manage',
  },
  {
    key: 'leads',
    group: 'sales',
    href: '/settings/leads',
    icon: Inbox,
    title: 'Leads and sources',
    titleWhen: { feature: 'leads', off: 'Sources' },
    description: 'Where people come from, lead statuses, reasons and who gets new leads.',
    keywords: 'lead source sub-source statuses routing round robin assign disqualify',
    permission: 'settings.manage',
    feature: 'contacts',
  },
  {
    key: 'pipelines',
    group: 'sales',
    href: '/settings/pipelines',
    icon: KanbanSquare,
    title: 'Pipelines and stages',
    description: 'The steps a deal goes through, and why deals are lost.',
    keywords: 'opportunity deal stage lost reasons approval gates',
    permission: 'settings.manage',
    feature: 'opportunities',
  },
  {
    key: 'checklists',
    group: 'sales',
    href: '/settings/checklists',
    icon: FileCheck2,
    title: 'Document checklists',
    description: 'The documents you collect, and which stages need them.',
    keywords: 'document types requirements expiry',
    permission: 'settings.manage',
    feature: 'checklists',
  },
  {
    key: 'fields',
    group: 'sales',
    href: '/settings/fields',
    icon: ListPlus,
    title: 'Fields and names',
    description: 'Your own fields, and what you call people, companies and deals.',
    keywords: 'custom fields labels rename terminology',
    permission: 'settings.manage',
    feature: 'contacts',
  },
  {
    key: 'email-templates',
    group: 'sales',
    href: '/settings/email-templates',
    icon: Mail,
    title: 'Email templates and sequences',
    description: 'Ready-made emails, and follow-ups sent in steps.',
    keywords: 'outreach follow up drip',
    permission: 'settings.manage',
    feature: 'contacts',
  },
  {
    key: 'forms',
    group: 'sales',
    href: '/settings/forms',
    icon: FileInput,
    title: 'Website forms',
    description: 'Forms for your website that bring enquiries in as leads.',
    keywords: 'web form enquiry contact form embed',
    permission: 'settings.manage',
    feature: 'leads',
  },
  {
    key: 'channels',
    group: 'messaging',
    href: '/settings/channels',
    icon: MessagesSquare,
    title: 'Connected accounts',
    description: 'Facebook, Instagram, WhatsApp, TikTok, email and live chat.',
    keywords: 'social inbox connect mailbox imap whatsapp facebook instagram tiktok live chat',
    permission: 'social.manage',
    feature: ['social', 'live_chat', 'email_channel'],
  },
  {
    key: 'whatsapp-templates',
    group: 'messaging',
    href: '/settings/whatsapp-templates',
    icon: MessagesSquare,
    title: 'WhatsApp templates',
    description:
      'Messages Meta has approved for sending more than 24 hours after a customer last wrote.',
    keywords: 'meta approved message',
    permission: 'social.manage',
    feature: 'social',
  },
  {
    key: 'helpdesk',
    group: 'messaging',
    href: '/settings/helpdesk',
    icon: Gauge,
    title: 'Helpdesk response times',
    description: 'How quickly tickets should be answered and solved.',
    keywords: 'sla targets tickets priority',
    permission: 'tickets.manage',
    feature: 'helpdesk',
  },
  {
    key: 'books',
    group: 'money',
    href: '/settings/books',
    icon: BookOpenCheck,
    title: 'Bookkeeping',
    description: 'Your financial year, lock date, opening balances and tax codes.',
    keywords: 'gst bas tax codes lock date opening balances financial year books',
    permission: 'books.view',
    feature: 'books',
  },
  {
    key: 'webhooks',
    group: 'connections',
    href: '/settings/webhooks',
    icon: Webhook,
    title: 'Webhooks',
    description: 'Connect your point of sale, accounting and other systems.',
    keywords: 'integration api pos point of sale keys endpoints',
    permission: 'webhooks.manage',
    feature: 'webhooks',
  },
  {
    key: 'audit-log',
    group: 'security',
    href: '/settings/audit-log',
    icon: History,
    title: 'Audit log',
    description: 'Who changed what, and when.',
    keywords: 'history activity changes security record',
    permission: 'audit.view',
    adminOnly: true,
  },
];

export type SettingsSection = Omit<SettingsSectionDef, 'titleWhen'>;

function holds(access: SettingsAccess, permission: PermissionKey): boolean {
  const permissions = access.permissions;
  return 'has' in permissions
    ? (permissions as ReadonlySet<string>).has(permission)
    : (permissions as readonly string[]).includes(permission);
}

export function sectionAllowed(section: Rule, access: SettingsAccess): boolean {
  if (section.adminOnly && !access.isAdmin) return false;
  if (section.permission && !holds(access, section.permission)) return false;
  if (section.feature) {
    const wanted = Array.isArray(section.feature) ? section.feature : [section.feature];
    if (!wanted.some((key) => access.features.includes(key))) return false;
  }
  return true;
}

/** The pages this person may open, with titles fitted to the business's features. */
export function settingsSectionsFor(access: SettingsAccess): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((section) => sectionAllowed(section, access)).map(
    ({ titleWhen, ...section }) => ({
      ...section,
      title:
        titleWhen && !access.features.includes(titleWhen.feature) ? titleWhen.off : section.title,
    }),
  );
}

/** The same pages, under their group titles, leaving out empty groups. */
export function groupedSettingsSections(access: SettingsAccess) {
  const sections = settingsSectionsFor(access);
  return SETTINGS_GROUPS.map((group) => ({
    ...group,
    sections: sections.filter((section) => section.group === group.key),
  })).filter((group) => group.sections.length > 0);
}

export function settingsSection(key: string): SettingsSectionDef {
  const section = SETTINGS_SECTIONS.find((candidate) => candidate.key === key);
  if (!section) throw new Error(`Unknown settings section ${key}`);
  return section;
}
