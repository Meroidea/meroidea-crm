'use client';

import { Search } from 'lucide-react';
import { useState, useTransition } from 'react';

import { Field, fieldA11y } from '@/components/forms/field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { formatAbn, isNameOnRegister, type RegisterRecord } from '@/lib/abn';
import { formatCalendarDate } from '@/lib/format';
import { findOnRegisterAction } from '@/modules/platform/actions';
import type { RegisterAnswer } from '@/modules/platform/register';

type Named = { companyName: string; legalName: string; businessNumber: string };

/** Business names a large company can hold run to hundreds. */
const NAMES_SHOWN = 8;

const place = (at: { state: string | null; postcode: string | null }) =>
  [at.state, at.postcode].filter(Boolean).join(' ');

function StatusBadge({ active, status }: { active: boolean; status: string }) {
  return <Badge variant={active ? 'secondary' : 'destructive'}>{status}</Badge>;
}

/**
 * Finds a business on the Australian Business Register by ABN, ACN or name, shows what the
 * register says, and fills the form's name and ABN from it (ADR-152). Sits inside a form, so it
 * never submits it.
 */
export function RegisterLookup({
  id,
  values,
  onUse,
}: {
  id: string;
  /** The form as typed so far, to say when its names are not this ABN's. */
  values: Named;
  onUse: (details: Named) => void;
}) {
  const [query, setQuery] = useState('');
  const [answer, setAnswer] = useState<RegisterAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const find = (wanted: string) => {
    if (isPending || !wanted.trim()) return;
    startTransition(async () => {
      setError(null);
      const result = await findOnRegisterAction({ query: wanted });
      if (!result.ok) {
        setAnswer(null);
        return setError(result.error.fieldErrors?.query?.[0] ?? result.error.message);
      }
      setAnswer(result.data);
    });
  };

  return (
    <div className="flex flex-col gap-3 sm:col-span-2">
      <Field
        name={id}
        label="Find it on the Australian Business Register"
        hint="Type an ABN, an ACN or a name"
      >
        <div className="flex gap-2">
          <Input
            type="search"
            autoComplete="off"
            maxLength={200}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              find(query);
            }}
            {...fieldA11y(id)}
          />
          <Button
            type="button"
            variant="outline"
            disabled={isPending || !query.trim()}
            onClick={() => find(query)}
          >
            <Search aria-hidden /> {isPending ? 'Looking…' : 'Look up'}
          </Button>
        </div>
      </Field>
      {error && (
        <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
      <div aria-live="polite">
        {answer?.kind === 'matches' &&
          (answer.matches.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing on the register has a name like that.
            </p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {answer.matches.map((match) => (
                <li key={match.abn} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="font-medium break-words">{match.name}</p>
                    <p className="text-muted-foreground">
                      {[formatAbn(match.abn), match.nameType, place(match)]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <StatusBadge
                    active={match.active}
                    status={match.active ? 'Active' : 'Not active'}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isPending}
                    aria-label={`See ${match.name}, ${formatAbn(match.abn)}`}
                    onClick={() => find(match.abn)}
                  >
                    See details
                  </Button>
                </li>
              ))}
            </ul>
          ))}
        {answer?.kind === 'record' && (
          <RecordCard record={answer.record} values={values} onUse={onUse} />
        )}
      </div>
    </div>
  );
}

function RecordCard({
  record,
  values,
  onUse,
}: {
  record: RegisterRecord;
  values: Named;
  onUse: (details: Named) => void;
}) {
  const same = values.businessNumber.replace(/\D/g, '') === record.abn;
  const typed = [values.companyName, values.legalName].filter((name) => name.trim());
  const mismatch = same && typed.length > 0 && !isNameOnRegister(typed, record);
  const hidden = record.businessNames.length - NAMES_SHOWN;
  const rows: [string, string][] = [
    ['ABN', formatAbn(record.abn)],
    ['ACN', record.acn?.replace(/(\d{3})(?=\d)/g, '$1 ') ?? 'None'],
    ['Kind', record.entityType ?? 'Not given'],
    ['GST', record.gstFrom ? `Since ${formatCalendarDate(record.gstFrom)}` : 'Not registered'],
    ['Main location', place(record) || 'Not given'],
    [
      'Trades as',
      record.businessNames.length === 0
        ? 'No names registered'
        : record.businessNames.slice(0, NAMES_SHOWN).join(', ') +
          (hidden > 0 ? ` and ${hidden} more` : ''),
    ],
  ];
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-medium break-words">{record.entityName || 'No name given'}</p>
        <StatusBadge active={record.active} status={record.status} />
        {record.statusFrom && (
          <span className="text-muted-foreground">
            since {formatCalendarDate(record.statusFrom)}
          </span>
        )}
      </div>
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {!record.active && (
        <Notice tone="error">
          This ABN is not active, so the business cannot be saved with it.
        </Notice>
      )}
      {mismatch && (
        <Notice tone="warning">
          Neither name in the form is on the register for this number. Check it is the right
          business before saving.
        </Notice>
      )}
      {record.active && (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => {
            // The name they trade under is the owner's to choose, so one already typed stays.
            const companyName =
              values.companyName.trim() || record.businessNames[0] || record.entityName;
            onUse({
              companyName,
              legalName: record.entityName === companyName ? '' : record.entityName,
              businessNumber: formatAbn(record.abn),
            });
          }}
        >
          Use these details
        </Button>
      )}
    </div>
  );
}
