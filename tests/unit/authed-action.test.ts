import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { AppError } from '@/lib/errors';

// Only the framework's edges are replaced: the session, Next's after() and revalidation, and the
// background runners. The wrapper's own order and error handling run for real.
vi.mock('@/server/context', () => ({
  getTenantContext: async () => ({
    tenantId: 't1',
    isSupport: false,
    tenant: { status: 'active' },
  }),
  workspaceClosedReason: () => null,
  requirePermission: () => undefined,
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('next/server', () => ({ after: () => undefined }));
vi.mock('@/modules/automations/runner', () => ({ runPendingAutomations: async () => undefined }));
vi.mock('@/modules/webhooks/outbound', () => ({ drainWebhookDeliveries: async () => undefined }));

const { authedAction } = await import('@/server/action');

const action = (work: () => Promise<unknown>) =>
  authedAction(
    { permission: null, input: z.object({ name: z.string().min(1, 'Give it a name') }) },
    work,
  );

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => logged.mockRestore());

describe('authedAction errors', () => {
  it('answers input that fails its schema as VALIDATION without logging it as a fault', async () => {
    const result = await action(async () => 'saved')({ name: '' });
    expect(result).toEqual({
      ok: false,
      error: expect.objectContaining({
        code: 'VALIDATION',
        fieldErrors: { name: ['Give it a name'] },
      }),
    });
    expect(logged).not.toHaveBeenCalled();
  });

  it('answers a refused rule with its own words without logging it', async () => {
    const result = await action(async () => {
      throw new AppError('CONFLICT', 'That name is taken.');
    })({ name: 'x' });
    expect(result).toEqual({
      ok: false,
      error: { code: 'CONFLICT', message: 'That name is taken.' },
    });
    expect(logged).not.toHaveBeenCalled();
  });

  it('logs a real fault by its kind only and answers it as INTERNAL', async () => {
    const result = await action(async () => {
      throw new Error('duplicate key (jane@example.com)');
    })({ name: 'x' });
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'INTERNAL',
        message: 'That didn’t go through on our side. Wait a moment, then try again.',
      },
    });
    expect(logged).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logged.mock.calls)).not.toContain('jane@example.com');
  });

  it('passes valid input through', async () => {
    await expect(action(async () => 'saved')({ name: 'x' })).resolves.toEqual({
      ok: true,
      data: 'saved',
    });
  });
});
