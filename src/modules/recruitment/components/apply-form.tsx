'use client';

import { CheckCircle2 } from 'lucide-react';
import { useState, useTransition } from 'react';

import { Field } from '@/components/forms/field';
import { uploadScan } from '@/components/upload/upload-scan';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import { BLOCKED_PREFIX } from '@/lib/upload-problem';
import { MAX_RESUME_BYTES, RESUME_ACCEPT } from '@/modules/recruitment/resumes';

type Reply = { ok: boolean; error?: { message: string; fieldErrors?: Record<string, string[]> } };

/**
 * Posts the form and says when the last byte has gone, so the page can show the résumé being
 * scanned while the server checks it. fetch() cannot report that; XMLHttpRequest can.
 */
function post(url: string, data: FormData, onSent: () => void): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', url);
    request.responseType = 'json';
    request.upload.onload = onSent;
    request.onload = () =>
      request.response && typeof request.response === 'object'
        ? resolve(request.response as Reply)
        : reject(new Error('No reply'));
    request.onerror = () => reject(new Error('Network'));
    request.send(data);
  });
}

/** The public application form. Posts as multipart so a résumé can travel with it. */
export function ApplyForm({ token }: { token: string }) {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [isPending, startTransition] = useTransition();

  if (done) {
    return (
      <div role="status" className="flex flex-col items-center gap-2 py-6 text-center">
        <CheckCircle2 aria-hidden className="size-10 text-primary" />
        <p className="text-lg font-semibold">Application received</p>
        <p className="text-sm text-muted-foreground">
          Thank you. The team will be in touch if they would like to take it further.
        </p>
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const picked = data.get('resume');
        // An empty file input still sends a nameless, empty file.
        const resume = picked instanceof File && picked.size > 0 ? picked : null;
        if (resume && resume.size > MAX_RESUME_BYTES) {
          setError('The résumé was not sent.');
          void uploadScan.refused(resume.name, 'The résumé can be up to 5 MB.');
          return;
        }
        startTransition(async () => {
          setError(null);
          setFieldErrors({});
          if (resume) uploadScan.uploading(resume.name);
          try {
            const reply = await post(`/api/jobs/${token}/apply`, data, () => {
              // Received: the server now checks and scans the résumé before keeping anything.
              if (resume) uploadScan.scanning(resume.name);
            });
            if (reply.ok) {
              if (resume) await uploadScan.clean(resume.name);
              return setDone(true);
            }
            const message =
              reply.error?.message ??
              'That didn’t go through. Check your connection, then try again.';
            const fileProblem = reply.error?.fieldErrors?.resume?.[0];
            if (resume && (message.startsWith(BLOCKED_PREFIX) || fileProblem)) {
              setError('Your application was not sent because of the résumé.');
              setFieldErrors(reply.error?.fieldErrors ?? {});
              return uploadScan.refused(
                resume.name,
                message.startsWith(BLOCKED_PREFIX) ? message : (fileProblem ?? message),
              );
            }
            if (resume) uploadScan.clear();
            setFieldErrors(reply.error?.fieldErrors ?? {});
            setError(message);
          } catch {
            const message = 'Could not send your application. Check your connection and try again.';
            if (resume) await uploadScan.refused(resume.name, message);
            setError(message);
          }
        });
      }}
    >
      <Field name="fullName" label="Full name" required error={fieldErrors.fullName?.[0]}>
        <Input id="fullName" name="fullName" autoComplete="name" required maxLength={120} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="email" label="Email" required error={fieldErrors.email?.[0]}>
          <Input id="email" name="email" type="email" autoComplete="email" required />
        </Field>
        <Field name="phone" label="Phone (optional)" error={fieldErrors.phone?.[0]}>
          <Input id="phone" name="phone" type="tel" autoComplete="tel" maxLength={40} />
        </Field>
      </div>
      <Field
        name="coverNote"
        label="Why are you a good fit? (optional)"
        error={fieldErrors.coverNote?.[0]}
      >
        <Textarea id="coverNote" name="coverNote" rows={5} maxLength={3000} />
      </Field>
      <Field
        name="resume"
        label="Résumé (optional)"
        hint="PDF or Word (.docx), up to 5 MB."
        error={fieldErrors.resume?.[0]}
      >
        <Input id="resume" name="resume" type="file" accept={RESUME_ACCEPT} />
      </Field>
      {/* Hidden from people; scripts that fill every field give themselves away. */}
      <div aria-hidden className="absolute -left-[9999px] size-px overflow-hidden">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      {error && (
        <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
      <Button type="submit" size="lg" disabled={isPending}>
        {isPending ? 'Sending…' : 'Send application'}
      </Button>
      <p className="text-xs text-muted-foreground">
        Your details go only to this employer, to consider you for this job.
      </p>
    </form>
  );
}
