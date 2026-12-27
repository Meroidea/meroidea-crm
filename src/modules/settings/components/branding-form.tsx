'use client';

import { Check, Copy, ImageUp, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';

import { FormActions } from '@/components/forms/form-actions';
import { BrandMark } from '@/components/brand/brand-mark';
import { uploadScan } from '@/components/upload/upload-scan';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MessageNotice } from '@/components/ui/notice';
import { failed, succeeded, type NoticeMessage } from '@/lib/notice-message';
import { brandColorWorksAsTheme, normalizeBrandColor } from '@/lib/tenant/brand';
import {
  removeLogoAction,
  setBrandColorAction,
  uploadLogoAction,
} from '@/modules/settings/actions';

type Props = {
  name: string;
  slug: string;
  logoVersion: string | null;
  color: string | null;
  /** The business's own sign-in page, as a full address. */
  signInUrl: string;
};

/** The colour picker's starting value when the business has none: Meroidea's own. */
const DEFAULT_PICKER = '#0b3f7a';

export function BrandingForm({ name, slug, logoVersion, color, signInUrl }: Props) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(color ?? '');
  const [message, setMessage] = useState<NoticeMessage | null>(null);
  const [copied, setCopied] = useState(false);
  const [isPending, startTransition] = useTransition();
  const preview = normalizeBrandColor(draft);
  const tooLight = preview !== null && !brandColorWorksAsTheme(preview);

  const done = (result: { ok: true } | { ok: false; error: { message: string } }, text: string) => {
    setMessage(result.ok ? succeeded(text) : failed(result.error.message));
    if (result.ok) router.refresh();
  };

  const upload = (file: File) =>
    startTransition(async () => {
      setMessage(null);
      uploadScan.scanning(file.name);
      const result = await uploadLogoAction({ file });
      if (!result.ok) {
        await uploadScan.refused(file.name, result.error.message);
        return;
      }
      void uploadScan.clean(file.name);
      done(result, 'Logo saved.');
    });

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <div className="flex flex-wrap items-center gap-4">
        <BrandMark
          name={name}
          slug={slug}
          logoVersion={logoVersion}
          color={preview ?? color}
          className="size-16 border bg-card text-2xl"
        />
        <div className="flex min-w-56 flex-1 flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={() => fileInput.current?.click()}
            >
              <ImageUp aria-hidden /> {logoVersion ? 'Replace logo' : 'Upload logo'}
            </Button>
            {logoVersion && (
              <Button
                type="button"
                variant="ghost"
                disabled={isPending}
                onClick={() =>
                  startTransition(async () => done(await removeLogoAction({}), 'Logo removed.'))
                }
              >
                <Trash2 aria-hidden /> Remove
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            PNG, JPEG or WebP, up to 1 MB. A square picture looks best.
            {!logoVersion &&
              !color &&
              ' Until you add a logo or a colour, Meroidea’s logo is shown.'}
          </p>
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            tabIndex={-1}
            aria-label="Logo file"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) upload(file);
            }}
          />
        </div>
      </div>

      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          startTransition(async () =>
            done(
              await setBrandColorAction({ color: draft }),
              draft ? 'Colour saved.' : 'Colour reset.',
            ),
          );
        }}
      >
        <Label htmlFor="brand-color">Brand colour</Label>
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label="Pick a brand colour"
            value={preview ?? DEFAULT_PICKER}
            onChange={(event) => setDraft(event.target.value)}
            className="h-9 w-12 cursor-pointer rounded-md border bg-card p-1"
          />
          <Input
            id="brand-color"
            value={draft}
            placeholder="#1d4ed8"
            maxLength={7}
            onChange={(event) => setDraft(event.target.value)}
            className="w-32 font-mono"
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {tooLight
            ? 'This colour is too light for buttons and links to stay readable, so it will mark your logo and emails only.'
            : 'Used for buttons, links and the menu in your workspace, on your sign-in page and in emails to your team.'}
        </p>
        <FormActions>
          <ActionButton
            type="submit"
            disabled={isPending}
            reason={draft !== '' && !preview && 'Enter a colour code like #0B3F7A'}
          >
            Save colour
          </ActionButton>
          {color && (
            <Button
              type="button"
              variant="ghost"
              disabled={isPending}
              onClick={() => {
                setDraft('');
                startTransition(async () =>
                  done(await setBrandColorAction({ color: '' }), 'Colour reset.'),
                );
              }}
            >
              Use Meroidea’s
            </Button>
          )}
        </FormActions>
      </form>

      <div className="flex flex-col gap-2">
        <Label htmlFor="sign-in-url">Your team’s sign-in page</Label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="sign-in-url"
            readOnly
            value={signInUrl}
            className="max-w-md font-mono text-xs"
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void navigator.clipboard.writeText(signInUrl).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              });
            }}
          >
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Shows your logo and name, never Meroidea’s website. Emails to your team link here.
        </p>
      </div>

      <MessageNotice message={message} onDismiss={() => setMessage(null)} />
    </div>
  );
}
