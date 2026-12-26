import {
  BellRing,
  Clock,
  ClipboardList,
  FolderKanban,
  Hourglass,
  Mail,
  ReceiptText,
  ShoppingCart,
  Sunrise,
  Zap,
  type LucideIcon,
} from 'lucide-react';

import { cn } from '@/lib/utils';

import type { ActionType, Trigger } from '../catalog';
import { describeStep, describeTrigger, readable } from '../describe';
import type { ActionInput, Conditions } from '../schemas';
import type { AutomationEditorOptions } from '../types';

const ICONS: Record<ActionType, LucideIcon> = {
  send_email: Mail,
  remind_invoice: ReceiptText,
  create_task: ClipboardList,
  create_project: FolderKanban,
  notify: BellRing,
  send_summary: Sunrise,
  draft_purchase_order: ShoppingCart,
  wait: Hourglass,
};

/**
 * An automation as a line of steps in plain English (ADR-148), written from the rule itself, so
 * what a person reads is what will run. `full` shows the words of each email.
 */
export function AutomationFlow({
  trigger,
  conditions,
  actions,
  options,
  runAs,
  full = false,
}: {
  trigger: Trigger;
  conditions: Conditions;
  actions: ActionInput[];
  options: AutomationEditorOptions;
  runAs?: string;
  full?: boolean;
}) {
  const StartIcon = trigger === 'schedule' ? Clock : Zap;
  return (
    <ol className="automation-flow flex flex-col">
      <li className="relative flex gap-3 pb-4">
        <span className="automation-node bg-primary text-primary-foreground">
          <StartIcon aria-hidden className="size-4" />
        </span>
        <p className="min-w-0 pt-1.5 text-sm font-medium text-pretty">
          {describeTrigger(trigger, conditions, options)}
        </p>
      </li>
      {actions.map((action, index) => {
        const Icon = ICONS[action.type];
        const { title, detail } = describeStep(action, trigger, options, runAs);
        return (
          <li key={index} className="relative flex gap-3 pb-4 last:pb-0">
            <span
              className={cn(
                'automation-node border bg-card text-primary',
                action.type === 'wait' && 'border-dashed text-muted-foreground',
              )}
            >
              <Icon aria-hidden className="size-4" />
            </span>
            <div className="min-w-0 flex-1 pt-1.5">
              <p className="text-sm text-pretty break-words">{title}</p>
              {detail && <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>}
              {full && action.type === 'send_email' && (
                <details className="mt-1.5 text-sm">
                  <summary className="w-fit cursor-pointer text-xs font-medium text-primary underline-offset-4 hover:underline">
                    Read the email
                  </summary>
                  <p className="mt-2 rounded-lg border bg-muted/40 p-3 text-sm break-words whitespace-pre-line">
                    {readable(action.config.body, trigger)}
                  </p>
                </details>
              )}
              {full && action.type === 'create_project' && action.config.tasks.length > 0 && (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {action.config.tasks.join(', ')}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
