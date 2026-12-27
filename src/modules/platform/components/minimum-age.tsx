'use client';

import { Cake } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { YOUNGEST_USER_AGE } from '@/lib/age';
import type { NoticeTone } from '@/lib/notice-message';
import { clearBirthDateAction, setBusinessMinimumAgeAction } from '@/modules/platform/actions';
import type { PersonTooYoung } from '@/modules/platform/service';

const refusedCount = (count: number) =>
  count === 0
    ? 'Nobody there is known to be younger.'
    : `${count} ${count === 1 ? 'person is' : 'people are'} now too young to sign in.`;

/** How old people must be to use the business's workspace, and who is refused (ADR-131). */
export function BusinessMinimumAge({
  tenantId,
  minimumUserAge,
  tooYoung,
}: {
  tenantId: string;
  minimumUserAge: number;
  tooYoung: PersonTooYoung[];
}) {
  const router = useRouter();
  const [value, setValue] = useState(String(minimumUserAge));
  const [note, setNote] = useState<{ tone: NoticeTone; title: string; text?: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  return (
    <section className="flex flex-col gap-4 rounded-xl border bg-card p-5">
      <div>
        <h2 className="flex items-center gap-2 font-medium">
          <Cake aria-hidden className="size-4" /> Minimum age
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Everyone gives their date of birth when they first sign in. Anyone younger than this can’t
          open the workspace until their birthday. It can’t be under {YOUNGEST_USER_AGE}, and only
          you can change it.
        </p>
      </div>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          startTransition(async () => {
            const result = await setBusinessMinimumAgeAction({ tenantId, minimumUserAge: value });
            if (!result.ok) {
              setNote({
                tone: 'error',
                title: result.error.fieldErrors?.minimumUserAge?.[0] ?? result.error.message,
              });
              return;
            }
            setNote({
              tone: 'success',
              title: 'Minimum age saved',
              text: refusedCount(result.data.tooYoung),
            });
            router.refresh();
          });
        }}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="minimum-age">Minimum age</Label>
          <Input
            id="minimum-age"
            inputMode="numeric"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className="w-32"
          />
        </div>
        <Button type="submit" disabled={isPending}>
          Save
        </Button>
      </form>
      {note && (
        <Notice
          tone={note.tone}
          role={note.tone === 'error' ? 'alert' : 'status'}
          title={note.title}
          onDismiss={() => setNote(null)}
        >
          {note.text}
        </Notice>
      )}
      {tooYoung.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Too young to sign in</h3>
          <ul className="flex flex-col divide-y rounded-lg border">
            {tooYoung.map((person) => (
              <li
                key={person.userId}
                className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"
              >
                <div className="min-w-0 text-sm" data-sensitive>
                  <p className="font-medium">{person.name}</p>
                  <p className="wrap-anywhere text-muted-foreground">{person.email}</p>
                  {person.staffRecord && (
                    <p className="text-muted-foreground">
                      Their staff record says so. The business can correct it there.
                    </p>
                  )}
                </div>
                {person.canAskAgain && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isPending}
                    onClick={() =>
                      startTransition(async () => {
                        const result = await clearBirthDateAction({
                          tenantId,
                          userId: person.userId,
                        });
                        setNote(
                          result.ok
                            ? {
                                tone: 'success',
                                title: `${person.name} will be asked again`,
                                text: 'They give their date of birth the next time they sign in.',
                              }
                            : { tone: 'error', title: result.error.message },
                        );
                        router.refresh();
                      })
                    }
                  >
                    Ask for it again
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
