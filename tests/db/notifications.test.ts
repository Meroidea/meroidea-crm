import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { countUnread, listNotifications } from '@/modules/notifications/queries';
import { markRead } from '@/modules/notifications/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

// The panel under the bell (ADR-151): a person sees and dismisses their own notices only.

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
let alpha: { tenantId: string; userIds: string[] };
let beta: { tenantId: string; userIds: string[] };
let owner: TenantContext;
let staff: TenantContext;
let outsider: TenantContext;

async function leave(ctx: TenantContext, title: string, minutesAgo: number, read = false) {
  const [row] = (await adminDb().execute(sql`
    insert into notifications (tenant_id, user_id, type, title, created_at, read_at)
    values (${ctx.tenantId}, ${ctx.userId}, 'task_overdue', ${title},
      now() - make_interval(mins => ${minutesAgo}), case when ${read} then now() end)
    returning id`)) as unknown as { id: string }[];
  return row!.id;
}

beforeAll(async () => {
  const [a, b] = await Promise.all([
    createWorkspace(`Notices Alpha ${stamp}`, mail('notices-alpha')),
    createWorkspace(`Notices Beta ${stamp}`, mail('notices-beta')),
  ]);
  const staffId = await addMember(a.tenantId, mail('notices-staff'), 'Sam Staff', 'member');
  alpha = { tenantId: a.tenantId, userIds: [a.ownerId, staffId] };
  beta = { tenantId: b.tenantId, userIds: [b.ownerId] };
  owner = await contextFor(a.ownerId, a.tenantId);
  staff = await contextFor(staffId, a.tenantId);
  outsider = await contextFor(b.ownerId, b.tenantId);
});

afterAll(async () => {
  await destroyWorkspace(alpha.tenantId, alpha.userIds);
  await destroyWorkspace(beta.tenantId, beta.userIds);
});

describe('a person’s notices', () => {
  it('lists every unread one ahead of those already read, and nobody else’s', async () => {
    await leave(owner, 'Old but unread', 600);
    await leave(owner, 'New and read', 1, true);
    await leave(owner, 'New and unread', 5);
    await leave(staff, 'For staff', 1);
    const titles = async (ctx: TenantContext) =>
      (await listNotifications(ctx)).map((item) => item.title);
    expect(await titles(owner)).toEqual(['New and unread', 'Old but unread', 'New and read']);
    expect(await titles(staff)).toEqual(['For staff']);
    expect(await titles(outsider)).toEqual([]);
  });

  it('dismisses only the ones named, and only the person’s own', async () => {
    const first = await leave(staff, 'First', 3);
    await leave(staff, 'Arrived since', 0);
    const before = await countUnread(staff);
    await markRead(owner, [first]);
    await markRead(outsider, [first]);
    expect(await countUnread(staff)).toBe(before);
    await markRead(staff, [first]);
    const unread = (await listNotifications(staff)).filter((item) => !item.readAt);
    expect(unread.map((item) => item.title)).toEqual(['Arrived since', 'For staff']);
  });
});
