import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';

export const metadata: Metadata = { title: 'Page not found' };

/**
 * Every address no other page answers. The same "not found" page as anywhere else, but made for
 * each visit so its scripts carry that visit's number (ADR-144); the one built once can't. Asking
 * for that in not-found.tsx itself would stop the home page being built once as well.
 */
export default async function MissingPage() {
  await connection();
  notFound();
}
