import {
  BookOpen,
  HandCoins,
  LifeBuoy,
  Star,
  FolderKanban,
  Gauge,
  GraduationCap,
  Inbox,
  Briefcase,
  BarChart3,
  Boxes,
  Building2,
  Calendar,
  CalendarCheck,
  CalendarDays,
  ClipboardList,
  FileCheck2,
  Files,
  Banknote,
  ChartLine,
  ChartPie,
  CircleDollarSign,
  Handshake,
  HeartHandshake,
  Home,
  Package,
  TrendingUp,
  UsersRound,
  IdCard,
  MessageSquareWarning,
  Palmtree,
  Timer,
  KanbanSquare,
  Landmark,
  LayoutDashboard,
  ListChecks,
  Mail,
  MessageSquare,
  MessagesSquare,
  Settings,
  Smartphone,
  FileSignature,
  Receipt,
  Repeat2,
  Send,
  ReceiptText,
  Target,
  Truck,
  Upload,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

import type { FeatureKey } from '@/lib/features';
import type { PermissionKey } from '@/lib/permissions/catalog';
import type { LabelKey, Labels } from '@/lib/tenant/labels';

export type NavItem = {
  href: string;
  icon: LucideIcon;
  /** A renamable object uses the tenant's plural label; everything else has a fixed title. */
  label: { labelKey: LabelKey } | { title: string };
  /** Hidden unless the signed-in person holds this permission. */
  permission?: PermissionKey;
  /**
   * Hidden unless this feature is switched on for the business, or, given several, any of them.
   * A permission alone is not enough where it spans features (the inbox's `social.view` covers
   * social media, email and live chat).
   */
  feature?: FeatureKey | FeatureKey[];
  /** False until the milestone that builds the page ships; rendered disabled, never as a dead link. */
  available: boolean;
};

export type NavGroup = {
  title: string;
  icon: LucideIcon;
  /** Shown as plain links, always in view; every other group opens downwards from its title. */
  pinned?: boolean;
  items: NavItem[];
};

export const NAVIGATION: NavGroup[] = [
  {
    title: 'Home',
    icon: Home,
    pinned: true,
    items: [
      { href: '/dashboard', icon: LayoutDashboard, label: { title: 'Dashboard' }, available: true },
      {
        href: '/my-day',
        icon: CalendarCheck,
        label: { title: 'My Day' },
        available: true,
      },
      {
        href: '/kiosk',
        icon: Smartphone,
        label: { title: 'My shift' },
        feature: ['timesheets', 'roster', 'timeoff', 'training'],
        available: true,
      },
    ],
  },
  {
    title: 'Sales',
    icon: TrendingUp,
    items: [
      {
        href: '/pipeline',
        icon: KanbanSquare,
        label: { title: 'Pipeline' },
        permission: 'opportunities.view',
        feature: 'pipeline',
        available: true,
      },
      {
        href: '/leads',
        icon: Inbox,
        label: { title: 'Leads' },
        permission: 'contacts.view',
        feature: 'leads',
        available: true,
      },
      {
        href: '/contacts',
        icon: Users,
        label: { labelKey: 'contact' },
        permission: 'contacts.view',
        feature: 'contacts',
        available: true,
      },
      {
        href: '/organizations',
        icon: Building2,
        label: { labelKey: 'organization' },
        permission: 'organizations.view',
        feature: 'organizations',
        available: true,
      },
      {
        href: '/opportunities',
        icon: Target,
        label: { labelKey: 'opportunity' },
        permission: 'opportunities.view',
        feature: 'opportunities',
        available: true,
      },
      {
        href: '/checklists',
        icon: FileCheck2,
        label: { title: 'Checklists' },
        permission: 'documents.view',
        feature: 'checklists',
        available: true,
      },
      {
        href: '/partners',
        icon: Handshake,
        label: { labelKey: 'partner' },
        permission: 'partners.view',
        feature: 'partners',
        available: true,
      },
    ],
  },
  {
    // Three areas (ADR-073), named Communication since ADR-088: customers' messages on social media
    // and website chat, customer email, and campaigns, which are planned next.
    title: 'Communication',
    icon: MessageSquare,
    items: [
      {
        href: '/social',
        icon: MessagesSquare,
        label: { title: 'Social inbox' },
        permission: 'social.view',
        feature: ['social', 'live_chat'],
        available: true,
      },
      {
        href: '/email',
        icon: Mail,
        label: { title: 'Email' },
        permission: 'social.view',
        feature: 'email_channel',
        available: true,
      },
      {
        href: '/campaigns',
        icon: Send,
        label: { title: 'Marketing campaigns' },
        permission: 'social.view',
        available: false,
      },
    ],
  },
  {
    title: 'Work',
    icon: FolderKanban,
    items: [
      {
        href: '/projects',
        icon: FolderKanban,
        label: { title: 'Projects' },
        permission: 'projects.view',
        feature: 'projects',
        available: true,
      },
      {
        href: '/tasks',
        icon: ListChecks,
        label: { title: 'Tasks' },
        permission: 'tasks.view',
        feature: 'tasks',
        available: true,
      },
      {
        href: '/calendar',
        icon: Calendar,
        label: { title: 'Calendar' },
        permission: 'calendar.view',
        feature: 'calendar',
        available: true,
      },
      {
        href: '/documents',
        icon: Files,
        label: { title: 'Documents' },
        permission: 'files.view',
        feature: 'files',
        available: true,
      },
    ],
  },
  {
    title: 'Customer care',
    icon: HeartHandshake,
    items: [
      {
        href: '/reviews',
        icon: Star,
        label: { title: 'Reviews' },
        permission: 'reviews.view',
        feature: 'reviews',
        available: true,
      },
      {
        href: '/helpdesk',
        icon: LifeBuoy,
        label: { title: 'Helpdesk' },
        permission: 'tickets.work',
        feature: 'helpdesk',
        available: true,
      },
      {
        href: '/kb',
        icon: BookOpen,
        label: { title: 'Knowledge base' },
        permission: 'kb.manage',
        feature: 'knowledge_base',
        available: true,
      },
    ],
  },
  {
    title: 'People',
    icon: UsersRound,
    items: [
      {
        href: '/roster',
        icon: CalendarDays,
        label: { title: 'Roster' },
        permission: 'rosters.view',
        feature: 'roster',
        available: true,
      },
      {
        href: '/timesheets',
        icon: Timer,
        label: { title: 'Timesheets' },
        permission: 'timesheets.clock',
        feature: 'timesheets',
        available: true,
      },
      {
        href: '/time-off',
        icon: Palmtree,
        label: { title: 'Time off' },
        permission: 'timeoff.request',
        feature: 'timeoff',
        available: true,
      },
      {
        href: '/training',
        icon: GraduationCap,
        label: { title: 'Training' },
        permission: 'training.learn',
        feature: 'training',
        available: true,
      },
      {
        href: '/concerns',
        icon: MessageSquareWarning,
        label: { title: 'Questions & concerns' },
        permission: 'concerns.raise',
        feature: 'concerns',
        available: true,
      },
      {
        href: '/staff',
        icon: IdCard,
        label: { title: 'Staff' },
        permission: 'employees.manage',
        feature: 'staff',
        available: true,
      },
      {
        href: '/recruitment',
        icon: Briefcase,
        label: { title: 'Recruitment' },
        permission: 'recruitment.manage',
        feature: 'recruitment',
        available: true,
      },
    ],
  },
  {
    title: 'Stock',
    icon: Package,
    items: [
      {
        href: '/inventory',
        icon: Boxes,
        label: { title: 'Inventory' },
        permission: 'inventory.view',
        feature: 'inventory',
        available: true,
      },
      {
        href: '/suppliers',
        icon: Truck,
        label: { title: 'Suppliers' },
        permission: 'purchasing.manage',
        feature: 'suppliers',
        available: true,
      },
      {
        href: '/orders',
        icon: ClipboardList,
        label: { title: 'Orders' },
        permission: 'purchasing.manage',
        feature: 'orders',
        available: true,
      },
    ],
  },
  {
    title: 'Finance',
    icon: CircleDollarSign,
    items: [
      {
        href: '/payslips',
        icon: Wallet,
        label: { title: 'My payslips' },
        feature: 'payroll',
        available: true,
      },
      {
        href: '/expenses',
        icon: Receipt,
        label: { title: 'Expenses' },
        permission: 'expenses.submit',
        feature: 'expenses',
        available: true,
      },
      {
        href: '/quotes',
        icon: FileSignature,
        label: { title: 'Quotes' },
        permission: 'quotes.view',
        feature: 'quotes',
        available: true,
      },
      {
        href: '/invoices',
        icon: ReceiptText,
        label: { title: 'Invoices' },
        permission: 'invoices.manage',
        feature: 'invoices',
        available: true,
      },
      {
        href: '/sales',
        icon: HandCoins,
        label: { title: 'Daily sales' },
        permission: 'sales.view',
        feature: 'daily_sales',
        available: true,
      },
      {
        href: '/payroll',
        icon: Banknote,
        label: { title: 'Payroll' },
        permission: 'payroll.manage',
        feature: 'payroll',
        available: true,
      },
      {
        href: '/books',
        icon: Landmark,
        label: { title: 'Books' },
        permission: 'books.view',
        feature: 'books',
        available: true,
      },
    ],
  },
  {
    title: 'Insight',
    icon: ChartPie,
    items: [
      {
        href: '/analytics',
        icon: ChartLine,
        label: { title: 'Analytics' },
        permission: 'reports.library',
        feature: 'reports',
        available: true,
      },
      {
        href: '/reports',
        icon: BarChart3,
        label: { title: 'Reports' },
        permission: 'reports.library',
        feature: 'reports',
        available: true,
      },
      {
        href: '/productivity',
        icon: Gauge,
        label: { title: 'Productivity' },
        permission: 'productivity.view',
        feature: 'productivity',
        available: true,
      },
      {
        href: '/imports',
        icon: Upload,
        label: { title: 'Imports' },
        permission: 'contacts.import',
        feature: 'imports',
        available: true,
      },
    ],
  },
  {
    // A main module of its own (ADR-119): what runs by itself is work, not a setting.
    title: 'Automations',
    icon: Repeat2,
    pinned: true,
    items: [
      {
        href: '/automations',
        icon: Repeat2,
        label: { title: 'Automations' },
        permission: 'automations.manage',
        feature: 'automations',
        available: true,
      },
    ],
  },
];

/**
 * Settings is open to everyone (ADR-119): each person sees there only what their role lets them
 * change, starting with their own profile. It sits apart from the modules, at the sidebar's foot.
 */
export const SETTINGS_NAV_ITEM: NavItem = {
  href: '/settings',
  icon: Settings,
  label: { title: 'Settings' },
  available: true,
};

export function navItemTitle(item: NavItem, labels: Labels): string {
  return 'labelKey' in item.label ? labels[item.label.labelKey].plural : item.label.title;
}

/** Whether a navigation item's feature (or any of its features) is switched on. */
export function navFeatureOn(item: NavItem, features: readonly string[]): boolean {
  if (!item.feature) return true;
  const wanted = Array.isArray(item.feature) ? item.feature : [item.feature];
  return wanted.some((feature) => features.includes(feature));
}
