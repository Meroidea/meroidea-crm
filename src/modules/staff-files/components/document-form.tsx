'use client';

import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';

import { Field, fieldA11y } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote } from '@/components/forms/use-action-runner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { RECORD_FILE_ACCEPT } from '@/modules/documents/formats';
import { updateStaffDocumentAction } from '@/modules/staff-files/actions';
import {
  CATEGORY_LABELS,
  DOCUMENT_CATEGORIES,
  STAFF_DOCUMENT_TYPES,
  staffDocumentType,
  type StaffDocumentCategory,
} from '@/modules/staff-files/catalog';
import { saveStaffDocumentSchema, updateStaffDocumentSchema } from '@/modules/staff-files/schemas';

import { saveWithFile } from './save-with-file';

export type FormSubject = {
  id: string;
  documentType: string;
  title: string;
  issuer: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
};

/**
 * One form for adding a document, renewing one, and correcting its details. `employeeId: null`
 * is the signed-in person sending in their own.
 */
export function DocumentForm({
  mode,
  employeeId,
  categories,
  subject,
  onClose,
  onSaved,
}: {
  mode: 'add' | 'renew' | 'edit';
  employeeId: string | null;
  categories: readonly StaffDocumentCategory[];
  subject?: FormSubject;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const router = useRouter();
  const formId = useId();
  const own = employeeId === null;
  const [documentType, setDocumentType] = useState(subject?.documentType ?? '');
  const [title, setTitle] = useState(subject?.title ?? '');
  const [issuer, setIssuer] = useState(subject?.issuer ?? '');
  const [issuedOn, setIssuedOn] = useState(mode === 'edit' ? (subject?.issuedOn ?? '') : '');
  const [expiresOn, setExpiresOn] = useState(mode === 'edit' ? (subject?.expiresOn ?? '') : '');
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const type = documentType ? staffDocumentType(documentType) : null;
  const heading =
    mode === 'edit'
      ? 'Edit details'
      : mode === 'renew'
        ? `Renew ${subject?.title}`
        : 'Add a document';

  async function submit() {
    setError(null);
    const values = { title, issuer, issuedOn, expiresOn };
    const input = {
      ...values,
      employeeId,
      documentType: documentType as keyof typeof STAFF_DOCUMENT_TYPES,
      replacesId: mode === 'renew' ? (subject?.id ?? null) : null,
    };
    // Checked before the file is sent, so a wrong date does not cost an upload.
    const parsed =
      mode === 'edit'
        ? updateStaffDocumentSchema.safeParse({ ...values, id: subject?.id })
        : saveStaffDocumentSchema.safeParse({ ...input, file: null });
    const found: Record<string, string> = {};
    for (const issue of parsed.error?.issues ?? []) {
      found[String(issue.path[0])] ??= issue.message;
    }
    if (own && !file) found.file = 'Choose the file to send';
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    let problem: string | null;
    if (mode === 'edit') {
      const result = await updateStaffDocumentAction({ ...values, id: subject?.id ?? '' }).catch(
        () => null,
      );
      problem = result?.ok ? null : (result?.error.message ?? 'That did not save. Try again.');
    } else {
      problem = await saveWithFile(input, file);
    }
    setBusy(false);
    if (problem) return setError(problem);
    onSaved(
      own
        ? 'Sent. An admin will check it.'
        : mode === 'edit'
          ? 'Details saved.'
          : `${title.trim() || type?.label || 'Document'} added.`,
    );
    onClose();
    router.refresh();
  }

  const a11y = (name: string) => fieldA11y(`doc-${name}`, errors[name]);
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{heading}</DialogTitle>
          <DialogDescription>
            {mode === 'edit'
              ? 'The file itself does not change. To replace it, renew the document.'
              : own
                ? 'Only you and the people who manage staff can open it.'
                : 'Only people who manage staff can open it, and the staff member for their own.'}
          </DialogDescription>
        </DialogHeader>
        <form
          id={formId}
          noValidate
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {mode === 'add' && (
            <Field
              name="doc-documentType"
              label="What is it?"
              error={errors.documentType}
              required
              className="sm:col-span-2"
            >
              <NativeSelect
                {...a11y('documentType')}
                value={documentType}
                onChange={(event) => setDocumentType(event.target.value)}
              >
                <option value="">Choose…</option>
                {DOCUMENT_CATEGORIES.filter((key) => categories.includes(key)).map((category) => (
                  <optgroup key={category} label={CATEGORY_LABELS[category]}>
                    {Object.entries(STAFF_DOCUMENT_TYPES)
                      .filter(([, info]) => info.category === category)
                      .map(([key, info]) => (
                        <option key={key} value={key}>
                          {info.label}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field
            name="doc-title"
            label="Name"
            error={errors.title}
            required={mode === 'edit' || Boolean(type?.named)}
            hint={
              mode !== 'edit' && type && !type.named
                ? `Leave empty to use “${type.label}”`
                : undefined
            }
          >
            <Input
              {...a11y('title')}
              maxLength={120}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>
          <Field name="doc-issuer" label="Issued by" error={errors.issuer}>
            <Input
              {...a11y('issuer')}
              maxLength={120}
              value={issuer}
              onChange={(event) => setIssuer(event.target.value)}
            />
          </Field>
          <Field name="doc-issuedOn" label="Issue date" error={errors.issuedOn}>
            <Input
              {...a11y('issuedOn')}
              type="date"
              value={issuedOn}
              onChange={(event) => setIssuedOn(event.target.value)}
            />
          </Field>
          <Field
            name="doc-expiresOn"
            label="Expiry date"
            error={errors.expiresOn}
            hint={
              type?.expires && !expiresOn
                ? 'Add it so reminders can be sent before it expires'
                : 'Reminders go out 60, 30 and 7 days before'
            }
          >
            <Input
              {...a11y('expiresOn')}
              type="date"
              value={expiresOn}
              onChange={(event) => setExpiresOn(event.target.value)}
            />
          </Field>
          {mode !== 'edit' && (
            <Field
              name="doc-file"
              label="File"
              error={errors.file}
              required={own}
              hint="PDF, Word or a photo, up to 15 MB"
              className="sm:col-span-2"
            >
              <Input
                {...a11y('file')}
                type="file"
                accept={RECORD_FILE_ACCEPT}
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
            </Field>
          )}
        </form>
        <ErrorNote error={error} onDismiss={() => setError(null)} />
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={busy}>
            {busy ? 'Saving…' : own ? 'Send' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
