import type { Metadata } from 'next';
import Link from 'next/link';

import { FormSteps } from '@/components/forms/form-steps';
import { PrintButton } from '@/components/data/print-button';
import { DotBackground } from '@/components/layout/dot-background';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatCalendarDate, formatDateTime } from '@/lib/format';
import { EMPLOYMENT_TYPE_LABELS } from '@/modules/hiring/compliance';
import { ContractDocument } from '@/modules/hiring/components/contract-document';
import { AcceptOffer, Done, PayrollForm } from '@/modules/hiring/components/offer-response';
import { getOfferByToken } from '@/modules/hiring/public';

// The address itself is the secret: keep it out of search engines and out of Referer headers.
export const metadata: Metadata = {
  title: 'Your offer',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function OfferPage({ params }: PageProps<'/offer/[token]'>) {
  const { token } = await params;
  const offer = /^[A-Za-z0-9_-]{40,50}$/.test(token) ? await getOfferByToken(token) : null;

  const when = (at: Date | null) =>
    offer && at ? formatDateTime({ tenant: { timezone: offer.timezone } }, at) : null;

  return (
    <div className="relative isolate flex min-h-svh flex-col items-center px-4 py-10 print:p-0">
      <DotBackground />
      <div className="flex w-full max-w-3xl flex-col gap-5">
        {!offer ? (
          <Card>
            <CardHeader>
              <CardTitle>This link is no longer valid</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              It may have expired, been replaced by a newer one, or been withdrawn. Ask the person
              who sent it to you for a new link.
            </CardContent>
          </Card>
        ) : (
          <>
            {!offer.change && offer.payrollWanted && offer.status !== 'declined' && (
              <FormSteps
                className="no-print"
                steps={['Read and accept', 'Add your tax, bank and super details']}
                current={offer.payrollReceived ? 3 : offer.status === 'accepted' ? 2 : 1}
              />
            )}
            <header className="no-print">
              <p className="text-xs font-semibold text-muted-foreground">{offer.employerName}</p>
              <h1 className="mt-2 text-2xl font-semibold tracking-tight">
                {offer.change
                  ? `${offer.firstName}, here is a change to your pay conditions`
                  : `${offer.firstName}, here is your ${offer.employmentType === 'contractor' ? 'agreement' : 'offer'}`}
              </h1>
              <p className="mt-1 text-muted-foreground">
                {offer.positionTitle}, {EMPLOYMENT_TYPE_LABELS[offer.employmentType]}
                {offer.change && `, from ${formatCalendarDate(offer.change.startDate)}`}
              </p>
              {offer.change?.signedAt && (
                <p className="mt-1 text-sm text-muted-foreground">
                  Signed for {offer.employerName} by {offer.change.signedByName} on{' '}
                  {formatDateTime({ tenant: { timezone: offer.timezone } }, offer.change.signedAt)}.
                </p>
              )}
            </header>

            {offer.status === 'declined' && (
              <Done title={offer.change ? 'You declined this change' : 'You declined this offer'}>
                {offer.employerName} has been told.{' '}
                {offer.change
                  ? 'Your current conditions stay as they are.'
                  : 'There is nothing more to do here.'}
              </Done>
            )}
            {offer.status === 'accepted' && (
              <Done title={offer.change ? 'You signed' : 'You accepted'}>
                Recorded on{' '}
                {formatDateTime({ tenant: { timezone: offer.timezone } }, offer.acceptedAt)}. Keep a
                copy of the wording below for your records.
              </Done>
            )}

            {offer.loginEmail && !offer.change && (
              <Done title={`You have a login for ${offer.employerName}`}>
                We emailed {offer.loginEmail} a link to choose your password. If it has expired or
                not arrived, use “Forgot password” on the{' '}
                <Link href="/login" className="text-primary underline underline-offset-4">
                  sign-in page
                </Link>{' '}
                with that address. You can then see your roster, payslips, time and tasks.
              </Done>
            )}

            {offer.payrollReceived && !offer.change && (
              <Done title="Your tax, bank and super details were received">
                To change them, contact {offer.employerName} directly.
              </Done>
            )}

            {offer.status === 'accepted' && offer.payrollWanted && (
              <Card className="no-print">
                <CardHeader>
                  <CardTitle>One more step: tax, bank and super</CardTitle>
                </CardHeader>
                <CardContent>
                  {offer.payrollAvailable ? (
                    <>
                      <p className="mb-4 text-sm text-muted-foreground">
                        {offer.employerName} needs these to pay you. Your numbers are encrypted
                        before they are stored and can only be seen by people authorised to run
                        payroll.
                      </p>
                      <PayrollForm token={token} />
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {offer.employerName} will collect these from you directly.
                    </p>
                  )}
                </CardContent>
              </Card>
            )}

            <div className="no-print self-end">
              <PrintButton />
            </div>
            <ContractDocument
              letterhead={offer.letterhead}
              body={offer.body}
              signatures={[
                {
                  party: `For ${offer.employerName}`,
                  name: offer.change ? offer.change.signedByName : offer.employerName,
                  did: offer.change ? 'Signed' : 'Offered',
                  when: when(offer.change ? offer.change.signedAt : offer.sentAt),
                },
                {
                  party: offer.employeeName,
                  name: offer.acceptedName,
                  did: offer.change ? 'Signed' : 'Accepted',
                  when: when(offer.acceptedAt),
                },
              ]}
            />

            {offer.status === 'sent' && (
              <Card className="no-print">
                <CardHeader>
                  <CardTitle>Your response</CardTitle>
                </CardHeader>
                <CardContent>
                  <AcceptOffer
                    token={token}
                    statements={offer.statements}
                    contractor={offer.employmentType === 'contractor'}
                    change={offer.change !== null}
                  />
                </CardContent>
              </Card>
            )}
          </>
        )}
      </div>
    </div>
  );
}
