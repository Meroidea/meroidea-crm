import { CircleSlash, FileUp } from 'lucide-react';
import type { Metadata } from 'next';

import { DotBackground } from '@/components/layout/dot-background';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CustomerUpload } from '@/modules/documents/components/customer-upload';
import { getCustomerUploadView } from '@/modules/documents/public';
import { requestTokenSchema } from '@/modules/documents/schemas';

// The address itself is the secret: keep it out of search engines and out of Referer headers.
export const metadata: Metadata = {
  title: 'Upload documents',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function UploadPage({ params }: PageProps<'/upload/[token]'>) {
  const { token } = await params;
  const view = requestTokenSchema.safeParse(token).success
    ? await getCustomerUploadView(token)
    : null;

  return (
    <div className="relative isolate flex min-h-svh flex-col items-center px-4 py-8">
      <DotBackground />
      <div className="flex w-full max-w-xl flex-col gap-5">
        {view ? (
          <>
            <header>
              <p className="text-xs font-semibold tracking-[0.18em] text-muted-foreground uppercase">
                {view.businessName}
              </p>
              <h1 className="mt-2 flex items-start gap-2 text-2xl font-semibold tracking-tight">
                <FileUp aria-hidden className="mt-1 size-6 shrink-0 text-primary" />
                Upload your documents
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {view.businessName} has asked for the documents below. Open until{' '}
                {new Intl.DateTimeFormat('en-AU', {
                  timeZone: view.timezone,
                  dateStyle: 'long',
                }).format(view.expiresAt)}
                .
              </p>
              {view.message && (
                <p className="mt-3 rounded-lg border bg-card px-4 py-3 text-sm whitespace-pre-line">
                  {view.message}
                </p>
              )}
            </header>
            <CustomerUpload token={token} items={view.items} />
          </>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CircleSlash aria-hidden className="size-5" />
                This link is no longer valid
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              It may have expired or been withdrawn, or everything it asked for may be settled. Ask
              the business that sent it to you for a new link.
            </CardContent>
          </Card>
        )}
        <p className="text-center text-xs text-muted-foreground">
          Files go straight to private storage. You can add files here, but nobody can open them
          through this page.
        </p>
      </div>
    </div>
  );
}
