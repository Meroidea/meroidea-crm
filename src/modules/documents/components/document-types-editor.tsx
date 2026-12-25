'use client';

import { Pencil, Plus } from 'lucide-react';
import { useId, useState } from 'react';

import { FormActions } from '@/components/forms/form-actions';
import { Field } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { Badge } from '@/components/ui/badge';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { addDocumentTypeAction, updateDocumentTypeAction } from '@/modules/documents/actions';
import type { DocumentLevel, DocumentTypeRow } from '@/modules/documents/types';

type Names = { contact: string; opportunity: string; item: string };
type Draft = {
  name: string;
  description: string;
  level: DocumentLevel;
  pipelineId: string;
  isRequired: boolean;
  isSensitive: boolean;
};

const EMPTY: Draft = {
  name: '',
  description: '',
  level: 'contact',
  pipelineId: '',
  isRequired: false,
  isSensitive: true,
};

function levelHelp(names: Names): Record<DocumentLevel, string> {
  return {
    contact: `Once per ${names.contact.toLowerCase()}, shared by all their ${names.opportunity.toLowerCase()}s`,
    opportunity: `Once per ${names.opportunity.toLowerCase()}`,
    item: `Once per ${names.item.toLowerCase()}`,
  };
}

function TypeForm({
  initial,
  pipelines,
  names,
  submitLabel,
  onSubmit,
  onCancel,
  pending,
}: {
  initial: Draft;
  pipelines: { id: string; name: string }[];
  names: Names;
  submitLabel: string;
  onSubmit: (draft: Draft) => void;
  onCancel?: () => void;
  pending: boolean;
}) {
  const [draft, setDraft] = useState(initial);
  const ids = useId();
  const help = levelHelp(names);
  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(draft);
      }}
    >
      <Field name={`${ids}-name`} label="Name" required>
        <Input
          id={`${ids}-name`}
          maxLength={100}
          placeholder="e.g. Signed agreement"
          value={draft.name}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        />
      </Field>
      <Field name={`${ids}-level`} label="Belongs to" hint={help[draft.level]}>
        <NativeSelect
          id={`${ids}-level`}
          value={draft.level}
          onChange={(event) => setDraft({ ...draft, level: event.target.value as DocumentLevel })}
        >
          <option value="contact">{names.contact}</option>
          <option value="opportunity">{names.opportunity}</option>
          <option value="item">{names.item}</option>
        </NativeSelect>
      </Field>
      <Field name={`${ids}-pipeline`} label="Pipeline">
        <NativeSelect
          id={`${ids}-pipeline`}
          value={draft.pipelineId}
          onChange={(event) => setDraft({ ...draft, pipelineId: event.target.value })}
        >
          <option value="">Every pipeline</option>
          {pipelines.map((pipeline) => (
            <option key={pipeline.id} value={pipeline.id}>
              {pipeline.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field name={`${ids}-description`} label="Description">
        <Input
          id={`${ids}-description`}
          maxLength={500}
          value={draft.description}
          onChange={(event) => setDraft({ ...draft, description: event.target.value })}
        />
      </Field>
      <div className="flex flex-col gap-2 sm:col-span-2">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={draft.isRequired}
            onChange={(event) => setDraft({ ...draft, isRequired: event.target.checked })}
          />
          Required: added to the checklist of every new {names.opportunity.toLowerCase()} it applies
          to
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={draft.isSensitive}
            onChange={(event) => setDraft({ ...draft, isSensitive: event.target.checked })}
          />
          Sensitive: downloading needs the “Download documents” permission
        </label>
      </div>
      <FormActions className="sm:col-span-2">
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <ActionButton
          type="submit"
          size="sm"
          disabled={pending}
          reason={!draft.name.trim() && 'Enter the document’s name first'}
        >
          {submitLabel}
        </ActionButton>
      </FormActions>
    </form>
  );
}

function TypeRow({
  type,
  pipelines,
  names,
}: {
  type: DocumentTypeRow;
  pipelines: { id: string; name: string }[];
  names: Names;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [editing, setEditing] = useState(false);
  const save = (fields: Partial<DocumentTypeRow> & Partial<Draft>) =>
    run(
      () =>
        updateDocumentTypeAction({
          id: type.id,
          name: fields.name ?? type.name,
          description: fields.description ?? type.description,
          level: fields.level ?? type.level,
          pipelineId: fields.pipelineId ?? type.pipelineId,
          isRequired: fields.isRequired ?? type.isRequired,
          isSensitive: fields.isSensitive ?? type.isSensitive,
          isActive: fields.isActive ?? type.isActive,
        }),
      () => setEditing(false),
    );
  const levelName = { contact: names.contact, opportunity: names.opportunity, item: names.item };

  return (
    <li className="flex flex-col gap-2 border-b py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className={type.isActive ? 'font-medium' : 'font-medium text-muted-foreground'}>
          {type.name}
        </span>
        <Badge variant="secondary">{levelName[type.level]}</Badge>
        {type.pipelineName && <Badge variant="outline">{type.pipelineName}</Badge>}
        {type.isRequired && <Badge variant="outline">Required</Badge>}
        {!type.isSensitive && <Badge variant="outline">Not sensitive</Badge>}
        {!type.isActive && <Badge variant="outline">Off</Badge>}
        <span className="ml-auto flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={isPending}
            onClick={() => save({ isActive: !type.isActive })}
          >
            {type.isActive ? 'Turn off' : 'Turn on'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`Edit ${type.name}`}
            onClick={() => setEditing(!editing)}
          >
            <Pencil aria-hidden />
          </Button>
        </span>
      </div>
      {type.description && !editing && (
        <p className="text-xs text-muted-foreground">{type.description}</p>
      )}
      {editing && (
        <TypeForm
          initial={{
            name: type.name,
            description: type.description ?? '',
            level: type.level,
            pipelineId: type.pipelineId ?? '',
            isRequired: type.isRequired,
            isSensitive: type.isSensitive,
          }}
          pipelines={pipelines}
          names={names}
          submitLabel="Save"
          pending={isPending}
          onCancel={() => setEditing(false)}
          onSubmit={(draft) => save(draft)}
        />
      )}
      <ErrorNote error={error} onDismiss={() => setError(null)} />
    </li>
  );
}

/** Settings → Documents: what the business collects, where it belongs and whether it is required. */
export function DocumentTypesEditor({
  types,
  pipelines,
  names,
}: {
  types: DocumentTypeRow[];
  pipelines: { id: string; name: string }[];
  names: Names;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [adding, setAdding] = useState(false);
  const [formKey, setFormKey] = useState(0);
  return (
    <div className="flex flex-col gap-3">
      {types.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No document types yet. Add the documents you collect, such as an identity document, a
          signed agreement or a proof of address.
        </p>
      ) : (
        <ul>
          {types.map((type) => (
            <TypeRow key={type.id} type={type} pipelines={pipelines} names={names} />
          ))}
        </ul>
      )}
      {adding ? (
        <div className="rounded-lg border p-3">
          <TypeForm
            key={formKey}
            initial={EMPTY}
            pipelines={pipelines}
            names={names}
            submitLabel="Add document type"
            pending={isPending}
            onCancel={() => setAdding(false)}
            onSubmit={(draft) =>
              run(
                () => addDocumentTypeAction(draft),
                () => setFormKey(formKey + 1),
              )
            }
          />
        </div>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="w-fit"
          onClick={() => setAdding(true)}
        >
          <Plus aria-hidden /> Add a document type
        </Button>
      )}
      <ErrorNote error={error} onDismiss={() => setError(null)} />
    </div>
  );
}
