'use client';

import { Save, Send } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import { MessageNotice } from '@/components/ui/notice';
import { failed, succeeded, type NoticeMessage } from '@/lib/notice-message';
import { saveContractDetailsAction, sendContractAction } from '@/modules/hiring/actions';
import type { ContractDetails } from '@/modules/hiring/contract-fields';
import { renderContract, shapeOf, type ContractData } from '@/modules/hiring/templates';
import type { Letterhead } from '@/modules/hiring/types';

import { ContractDetailsForm, detailProblems, focusFirst } from './contract-details-form';
import { ContractDocument } from './contract-document';

export type Sent = { emailed: true } | { emailed: false; link: string };

/** Fills in a drafted contract beside a live preview, then sends it. */
export function ContractEditor({
  contractId,
  data,
  initial,
  letterhead,
  onSent,
}: {
  contractId: string;
  data: ContractData;
  initial: ContractDetails;
  letterhead: Letterhead;
  onSent: (sent: Sent) => void;
}) {
  const router = useRouter();
  const [details, setDetails] = useState(initial);
  const [checked, setChecked] = useState(false);
  const [message, setMessage] = useState<NoticeMessage | null>(null);
  const [isPending, startTransition] = useTransition();
  const shape = shapeOf(data);
  const found = detailProblems(shape, details);
  const problems = checked ? found : {};

  const save = async () => {
    const result = await saveContractDetailsAction({ id: contractId, details });
    if (!result.ok) setMessage(failed(result.error.message));
    return result.ok;
  };
  const saveOnly = () =>
    startTransition(async () => {
      setMessage(null);
      // Blank placeholders can wait, but a term half written can't be kept.
      const unfinished = Object.keys(found).filter((key) => key.startsWith('term-'));
      if (unfinished.length > 0) {
        setChecked(true);
        document.getElementById(unfinished[0] ?? '')?.focus();
        return;
      }
      if (await save()) {
        setMessage(succeeded('Contract saved. Nothing has been sent.'));
        router.refresh();
      }
    });
  const send = () => {
    setChecked(true);
    setMessage(null);
    if (Object.keys(found).length > 0) {
      setMessage(failed('Fill in the details marked below before sending.'));
      focusFirst(found);
      return;
    }
    startTransition(async () => {
      if (!(await save())) return;
      const result = await sendContractAction({ id: contractId });
      if (!result.ok) return setMessage(failed(result.error.message));
      onSent(result.data);
      router.refresh();
    });
  };

  return (
    <div className="@container flex flex-col gap-5">
      <div className="grid items-start gap-6 @4xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <section aria-labelledby="contract-details-title" className="flex flex-col gap-4">
          <div>
            <h3 id="contract-details-title" className="font-semibold">
              Fill in the contract
            </h3>
            <p className="text-sm text-muted-foreground">
              Names, pay, award and dates come from the hire. Marked gaps in the preview are what is
              left.
            </p>
          </div>
          <ContractDetailsForm
            shape={shape}
            details={details}
            problems={problems}
            onChange={setDetails}
          />
        </section>
        <section aria-label="Contract preview" className="min-w-0">
          <ContractDocument
            letterhead={letterhead}
            body={renderContract({ ...data, details })}
            signatures={[
              { party: `For ${letterhead.name}`, name: null, did: 'Offered', when: null },
              { party: data.employeeName, name: null, did: 'Accepted', when: null },
            ]}
          />
        </section>
      </div>
      <MessageNotice message={message} onDismiss={() => setMessage(null)} />
      <div className="flex flex-wrap gap-2 border-t pt-4">
        <Button onClick={send} disabled={isPending}>
          <Send aria-hidden /> Send for acceptance
        </Button>
        <Button variant="outline" onClick={saveOnly} disabled={isPending}>
          <Save aria-hidden /> Save draft
        </Button>
      </div>
    </div>
  );
}
