import { redirect } from 'next/navigation';

import { NOTICES_PARAM } from '@/modules/notifications/events';

/**
 * Notifications open under the bell, over whatever page someone is on (ADR-151). Emails and saved
 * links still point here, so this opens that panel over My Day, which every business has.
 */
export default function NotificationsPage() {
  redirect(`/my-day?${NOTICES_PARAM}=open`);
}
