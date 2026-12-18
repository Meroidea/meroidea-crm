import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { DocumentEditor } from '@/modules/files/components/document-editor';
import { documentEditorOrigin } from '@/modules/files/editor-site';
import { getDocument } from '@/modules/files/queries';
import { documentIdSchema } from '@/modules/files/schemas';
import { isAiConfigured } from '@/server/ai';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Edit document' };

// MeroAI's long writing (ADR-112) runs in this page's server action and can take a few minutes.
export const maxDuration = 300;

export default async function EditDocumentPage({ params }: PageProps<'/documents/[id]/edit'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'files.view');
  const parsed = documentIdSchema.safeParse(await params);
  const document = parsed.success ? await getDocument(ctx, parsed.data.id) : null;
  if (!document) notFound();
  const editorOrigin = documentEditorOrigin();
  // Without the editor site there is nothing to open: show the document's page instead.
  if (!editorOrigin) redirect(`/documents/${document.id}`);

  return (
    <DocumentEditor
      key={document.id}
      id={document.id}
      name={document.name}
      extension={document.extension}
      editorOrigin={editorOrigin}
      folder={document.folder}
      canEdit={hasPermission(ctx, 'files.edit')}
      // A PDF copy is a new document in the library, so it needs the right to add one.
      canSaveCopy={hasPermission(ctx, 'files.manage') && document.extension !== 'pdf'}
      // ai.use counts as granted only when the business has MeroAI switched on (ADR-038).
      canUseAi={hasPermission(ctx, 'ai.use') && isAiConfigured()}
    />
  );
}
