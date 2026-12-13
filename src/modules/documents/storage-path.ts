import 'server-only';

/**
 * Whether saving a file failed because a document already names its storage path, i.e. the
 * finish step was sent again for a file that is already recorded. The object then belongs to
 * that document and must not be deleted with the failed attempt.
 */
export function pathAlreadyRecorded(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string; constraint_name?: string } } | null)?.cause;
  return cause?.code === '23505' && cause.constraint_name === 'documents_storage_path_key';
}
