'use client';

import { Plus, Trash2 } from 'lucide-react';

import { Field, fieldA11y } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  clausesFor,
  EXTRA_MAX,
  FIELD_MAX,
  fieldsFor,
  missingDetails,
  termRisks,
  type ContractDetails,
  type ContractShape,
} from '@/modules/hiring/contract-fields';

/** What to put right before sending, by control id; empty when the contract is complete. */
export function detailProblems(
  shape: ContractShape,
  details: ContractDetails,
): Record<string, string> {
  const problems: Record<string, string> = Object.fromEntries(
    missingDetails(shape, details).map((field) => [`detail-${field.key}`, 'Fill this in']),
  );
  details.extra.forEach((term, index) => {
    if (!term.heading.trim()) problems[`term-${index}-heading`] = 'Give this term a heading';
    if (!term.text.trim()) problems[`term-${index}-text`] = 'Write the term, or remove it';
  });
  return problems;
}

/** Moves to the first control with a problem, so it is found without scrolling for it. */
export function focusFirst(problems: Record<string, string>) {
  const first = Object.keys(problems)[0];
  if (first) document.getElementById(first)?.focus();
}

/** The placeholders, optional clauses and the business's own terms for one contract (ADR-138). */
export function ContractDetailsForm({
  shape,
  details,
  problems,
  onChange,
}: {
  shape: ContractShape;
  details: ContractDetails;
  problems: Record<string, string>;
  onChange: (details: ContractDetails) => void;
}) {
  const fields = fieldsFor(shape, details.clauses);
  const clauses = clausesFor(shape);
  const setTerm = (index: number, change: Partial<ContractDetails['extra'][number]>) =>
    onChange({
      ...details,
      extra: details.extra.map((term, at) => (at === index ? { ...term, ...change } : term)),
    });

  return (
    <div className="flex flex-col gap-6">
      {fields.length > 0 && (
        <div className="flex flex-col gap-4">
          {fields.map((field) => {
            const id = `detail-${field.key}`;
            const value = details.fields[field.key] ?? '';
            const control = {
              ...fieldA11y(id, problems[id]),
              value,
              onChange: (event: { target: { value: string } }) =>
                onChange({
                  ...details,
                  fields: { ...details.fields, [field.key]: event.target.value },
                }),
            };
            return (
              <Field
                key={field.key}
                name={id}
                label={field.label}
                hint={field.hint}
                error={problems[id]}
                required={field.required}
              >
                {field.options ? (
                  <NativeSelect {...control}>
                    <option value="">Choose one</option>
                    {field.options.map((option) => (
                      <option key={option}>{option}</option>
                    ))}
                  </NativeSelect>
                ) : field.multiline ? (
                  <Textarea rows={4} maxLength={FIELD_MAX} {...control} />
                ) : (
                  <Input maxLength={FIELD_MAX} autoComplete="off" {...control} />
                )}
              </Field>
            );
          })}
        </div>
      )}

      {clauses.length > 0 && (
        <fieldset>
          <legend className="text-sm font-medium">Clauses to include</legend>
          <p className="text-xs text-muted-foreground">
            Everything the law requires is always in the contract.
          </p>
          <ul className="mt-2 divide-y rounded-lg border">
            {clauses.map((clause) => (
              <li key={clause.key}>
                <label className="flex cursor-pointer gap-3 px-3 py-2.5">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0 accent-primary"
                    checked={details.clauses.includes(clause.key)}
                    onChange={(event) =>
                      onChange({
                        ...details,
                        clauses: event.target.checked
                          ? [...details.clauses, clause.key]
                          : details.clauses.filter((key) => key !== clause.key),
                      })
                    }
                  />
                  <span>
                    <span className="block text-sm font-medium">{clause.label}</span>
                    <span className="block text-xs text-muted-foreground">{clause.hint}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      <fieldset className="flex flex-col gap-3">
        <legend className="text-sm font-medium">Your own terms</legend>
        <p className="text-xs text-muted-foreground">
          Anything else you have agreed. Terms can’t take away what the law or an award gives.
        </p>
        {details.extra.map((term, index) => {
          const heading = `term-${index}-heading`;
          const wording = `term-${index}-text`;
          const risks = termRisks(`${term.heading} ${term.text}`);
          return (
            <div key={index} className="flex flex-col gap-3 rounded-lg border p-3">
              <Field name={heading} label="Heading" error={problems[heading]} required>
                <Input
                  {...fieldA11y(heading, problems[heading])}
                  maxLength={80}
                  value={term.heading}
                  onChange={(event) => setTerm(index, { heading: event.target.value })}
                />
              </Field>
              <Field name={wording} label="Term" error={problems[wording]} required>
                <Textarea
                  {...fieldA11y(wording, problems[wording])}
                  rows={3}
                  maxLength={FIELD_MAX}
                  value={term.text}
                  onChange={(event) => setTerm(index, { text: event.target.value })}
                />
              </Field>
              {risks.length > 0 && (
                <ul
                  aria-live="polite"
                  className="flex flex-col gap-1 rounded-md bg-warning px-3 py-2 text-sm text-warning-text ring-1 ring-warning-border"
                >
                  {risks.map((risk) => (
                    <li key={risk}>{risk}</li>
                  ))}
                </ul>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() =>
                  onChange({ ...details, extra: details.extra.filter((_, at) => at !== index) })
                }
              >
                <Trash2 aria-hidden /> Remove term
              </Button>
            </div>
          );
        })}
        {details.extra.length < EXTRA_MAX && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() =>
              onChange({ ...details, extra: [...details.extra, { heading: '', text: '' }] })
            }
          >
            <Plus aria-hidden /> Add a term
          </Button>
        )}
      </fieldset>
    </div>
  );
}
