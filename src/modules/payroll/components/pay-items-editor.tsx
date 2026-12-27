'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MessageNotice } from '@/components/ui/notice';
import { succeeded, warned, type NoticeMessage } from '@/lib/notice-message';

import { updatePayItemsAction } from '../actions';
import type { PayslipLine } from '../lines';
import type { PayItemInput } from '../schemas';
import {
  ALLOWANCE_TYPES,
  DEDUCTION_TYPES,
  LEAVE_KINDS,
  PAID_LEAVE_TYPES,
  SALARY_SACRIFICE_TYPES,
  suggestAllowanceType,
} from '../stp';

type Kind = PayItemInput['kind'];

const KIND_LABELS: Record<Kind, string> = {
  leave: 'Leave',
  bonus: 'Bonus or commission',
  directors_fees: 'Directors’ fees',
  other_earning: 'Other pay',
  allowance: 'Allowance',
  salary_sacrifice: 'Salary sacrifice (before tax)',
  deduction: 'Deduction (after tax)',
};

/** One item as edited: every field as text, turned into a typed item when saved. */
type Draft = {
  kind: Kind;
  title: string;
  amount: string;
  hours: string;
  rate: string;
  code: string;
  leaveKind: string;
  superable: 'default' | 'yes' | 'no';
};

function fromLine(line: PayslipLine): Draft {
  return {
    kind: line.kind as Kind,
    title: line.title,
    amount: line.amount,
    hours: line.minutes !== null ? String(line.minutes / 60) : '',
    rate: line.rate,
    code: line.stpCode ?? '',
    leaveKind: line.leaveKind ?? 'annual',
    superable: line.superable ? 'yes' : 'no',
  };
}

function toItem(draft: Draft): PayItemInput {
  const superable = draft.superable === 'default' ? undefined : draft.superable === 'yes';
  switch (draft.kind) {
    case 'leave':
      return {
        kind: 'leave',
        stpCode: (draft.code || 'O') as 'O',
        leaveKind: draft.leaveKind as 'annual',
        title: draft.title,
        hours: draft.hours,
        rate: draft.rate,
        ...(superable === undefined ? {} : { superable }),
      };
    case 'allowance':
      return {
        kind: 'allowance',
        stpCode: (draft.code || suggestAllowanceType(draft.title)) as 'OD',
        title: draft.title,
        amount: draft.amount,
        ...(superable === undefined ? {} : { superable }),
      };
    case 'salary_sacrifice':
      return {
        kind: 'salary_sacrifice',
        stpCode: (draft.code || 'S') as 'S',
        title: draft.title,
        amount: draft.amount,
      };
    case 'deduction':
      return {
        kind: 'deduction',
        stpCode: draft.code ? (draft.code as 'F') : null,
        title: draft.title,
        amount: draft.amount,
      };
    default:
      return {
        kind: draft.kind,
        title: draft.title,
        amount: draft.amount,
        ...(superable === undefined ? {} : { superable }),
      };
  }
}

const blank = (kind: Kind): Draft => ({
  kind,
  title: kind === 'leave' ? 'Annual leave' : '',
  amount: '',
  hours: '',
  rate: '',
  code: kind === 'leave' ? 'O' : kind === 'salary_sacrifice' ? 'S' : '',
  leaveKind: 'annual',
  superable: 'default',
});

/**
 * Pay items on a draft payslip (ADR-097): leave, bonuses, allowances, salary sacrifice and
 * deductions, each with its Single Touch Payroll category, and the category of allowances worked
 * out from the award. Saving works every total out again.
 */
export function PayItemsEditor({
  payslipId,
  lines,
  ordinaryRate,
}: {
  payslipId: string;
  lines: PayslipLine[];
  ordinaryRate: string | null;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [items, setItems] = useState<Draft[]>(lines.filter((line) => line.manual).map(fromLine));
  const worked = lines.filter((line) => !line.manual);
  const [allowanceCodes, setAllowanceCodes] = useState<Record<string, string>>(
    Object.fromEntries(
      worked.flatMap((line, index) =>
        line.kind === 'allowance'
          ? [[String(index), line.stpCode ?? suggestAllowanceType(line.title)]]
          : [],
      ),
    ),
  );
  const [note, setNote] = useState<NoticeMessage | null>(null);
  const update = (index: number, patch: Partial<Draft>) =>
    setItems((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));

  return (
    <section className="no-print flex flex-col gap-4 rounded-xl border bg-card p-4">
      <div className="space-y-1">
        <h2 className="font-medium">Pay items</h2>
        <p className="text-sm text-muted-foreground">
          Add leave, bonuses, allowances, salary sacrifice or deductions before releasing. Each has
          the category Single Touch Payroll reports it under.
        </p>
      </div>

      {worked.some((line) => line.kind === 'allowance') && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Allowances from the award</h3>
          {worked.map((line, index) =>
            line.kind === 'allowance' ? (
              <label key={index} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-0 flex-1">{line.title}</span>
                <NativeSelect
                  aria-label={`ATO category for ${line.title}`}
                  className="w-auto"
                  value={allowanceCodes[String(index)] ?? 'OD'}
                  onChange={(event) =>
                    setAllowanceCodes((current) => ({
                      ...current,
                      [String(index)]: event.target.value,
                    }))
                  }
                >
                  {Object.entries(ALLOWANCE_TYPES).map(([code, type]) => (
                    <option key={code} value={code}>
                      {code} – {type.label}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            ) : null,
          )}
        </div>
      )}

      {items.map((item, index) => (
        <div key={index} className="grid gap-2 border-t py-3 first:border-t-0 sm:grid-cols-6">
          <p className="text-sm font-medium sm:col-span-5">{KIND_LABELS[item.kind]}</p>
          <div className="sm:text-right">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Remove this item"
              onClick={() => setItems((current) => current.filter((_, i) => i !== index))}
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
          <Input
            aria-label="Description"
            placeholder="Description"
            className="sm:col-span-2"
            maxLength={80}
            value={item.title}
            onChange={(event) => update(index, { title: event.target.value })}
          />
          {item.kind === 'leave' ? (
            <>
              <NativeSelect
                aria-label="Leave"
                value={item.leaveKind}
                onChange={(event) => update(index, { leaveKind: event.target.value })}
              >
                {Object.entries(LEAVE_KINDS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
              <NativeSelect
                aria-label="STP leave type"
                value={item.code}
                onChange={(event) => update(index, { code: event.target.value })}
              >
                {Object.entries(PAID_LEAVE_TYPES).map(([code, type]) => (
                  <option key={code} value={code}>
                    {code} – {type.label}
                  </option>
                ))}
              </NativeSelect>
              <Input
                aria-label="Hours"
                placeholder="Hours"
                inputMode="decimal"
                value={item.hours}
                onChange={(event) => update(index, { hours: event.target.value })}
              />
              <Input
                aria-label="Rate per hour"
                placeholder={ordinaryRate ? `Rate (${ordinaryRate})` : 'Rate per hour'}
                inputMode="decimal"
                value={item.rate}
                onChange={(event) => update(index, { rate: event.target.value })}
              />
            </>
          ) : (
            <>
              {(item.kind === 'allowance' ||
                item.kind === 'salary_sacrifice' ||
                item.kind === 'deduction') && (
                <NativeSelect
                  aria-label="STP category"
                  className="sm:col-span-2"
                  value={item.code}
                  onChange={(event) => update(index, { code: event.target.value })}
                >
                  {item.kind === 'deduction' && <option value="">Not reported to the ATO</option>}
                  {item.kind === 'allowance' && (
                    <option value="">Suggest from the description</option>
                  )}
                  {Object.entries(
                    item.kind === 'allowance'
                      ? Object.fromEntries(
                          Object.entries(ALLOWANCE_TYPES).map(([c, t]) => [c, t.label]),
                        )
                      : item.kind === 'salary_sacrifice'
                        ? SALARY_SACRIFICE_TYPES
                        : DEDUCTION_TYPES,
                  ).map(([code, label]) => (
                    <option key={code} value={code}>
                      {code} – {label}
                    </option>
                  ))}
                </NativeSelect>
              )}
              <Input
                aria-label="Amount"
                placeholder="Amount"
                inputMode="decimal"
                value={item.amount}
                onChange={(event) => update(index, { amount: event.target.value })}
              />
            </>
          )}
          {item.kind !== 'salary_sacrifice' && item.kind !== 'deduction' && (
            <NativeSelect
              aria-label="Super"
              value={item.superable}
              onChange={(event) =>
                update(index, { superable: event.target.value as Draft['superable'] })
              }
            >
              <option value="default">Super: usual rule</option>
              <option value="yes">Super applies</option>
              <option value="no">No super</option>
            </NativeSelect>
          )}
        </div>
      ))}

      <div className="flex flex-wrap gap-2">
        {(Object.keys(KIND_LABELS) as Kind[]).map((kind) => (
          <Button
            key={kind}
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setItems((current) => [
                ...current,
                { ...blank(kind), rate: kind === 'leave' ? (ordinaryRate ?? '') : '' },
              ])
            }
          >
            <Plus aria-hidden /> {KIND_LABELS[kind]}
          </Button>
        ))}
      </div>

      <ErrorNote error={error} onDismiss={() => setError(null)} />
      {!error && <MessageNotice message={note} onDismiss={() => setNote(null)} />}
      <p className="text-xs text-muted-foreground">
        Tax is worked out again on the pay after salary sacrifice, using the regular tax table,
        unless it was typed by hand. Bonuses, back pay and leave paid on termination can need a
        different method (ATO Schedule 5 or 7): type the tax by hand where it does.
      </p>
      <div>
        <Button
          type="button"
          disabled={isPending}
          onClick={() =>
            run(
              () =>
                updatePayItemsAction({
                  id: payslipId,
                  items: items.map(toItem),
                  allowanceCodes: allowanceCodes as Record<string, 'OD'>,
                }),
              (data) =>
                setNote(
                  data.taxRecalculated
                    ? succeeded('Saved. Gross, tax, super and net were worked out again.')
                    : warned(
                        `Saved. Tax was kept as it was${data.taxReason ? `: ${data.taxReason}` : '.'}`,
                      ),
                ),
            )
          }
        >
          {isPending ? 'Saving…' : 'Save pay items'}
        </Button>
      </div>
    </section>
  );
}
