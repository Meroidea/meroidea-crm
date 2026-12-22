import { BarChart3, FolderCheck, Users, Workflow, type LucideIcon } from 'lucide-react';

import { Reveal } from '@/components/motion/reveal';

type Feature = { icon: LucideIcon; title: string; body: string };

const FEATURES: Feature[] = [
  {
    icon: Users,
    title: 'Customer records',
    body: 'See a customer’s details, calls, notes, documents and quotes on one page.',
  },
  {
    icon: Workflow,
    title: 'Sales pipeline',
    body: 'Move each deal through stages you name, and see which ones have had no contact lately.',
  },
  {
    icon: FolderCheck,
    title: 'Tasks and documents',
    body: 'Set follow-up dates, assign work, collect files and send documents for signature.',
  },
  {
    icon: BarChart3,
    title: 'Reports',
    body: 'Check sales, staff hours and unpaid invoices, then print or download the figures.',
  },
];

export function FeatureRow() {
  return (
    <section id="features" className="mx-auto w-full max-w-6xl px-4 pb-24 sm:px-8 sm:pb-32">
      <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
        {FEATURES.map(({ icon: Icon, title, body }, index) => (
          <Reveal key={title} delay={index * 90}>
            <Icon aria-hidden className="size-6 text-logo-orange" />
            <h3 className="mt-3 font-medium">{title}</h3>
            <p className="mt-2 text-sm text-muted-foreground">{body}</p>
          </Reveal>
        ))}
      </div>
    </section>
  );
}
