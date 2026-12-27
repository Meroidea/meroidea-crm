import Link from 'next/link';

import { StackedTable } from '@/components/data/stacked-table';
import { Badge } from '@/components/ui/badge';
import { formatCalendarDate, formatDateTime, formatMoney } from '@/lib/format';
import { PayrollCard } from '@/modules/hiring/components/payroll-card';
import { StpDetailsForm } from '@/modules/hiring/components/stp-details';
import { TaxFileNumberForm } from '@/modules/hiring/components/tax-file-number';
import { listStaffPayslips } from '@/modules/hiring/profile-queries';
import { getEmployeeStp } from '@/modules/hiring/staff-queries';
import type { EmployeeDetail } from '@/modules/hiring/types';
import { hasPermission, type TenantContext } from '@/server/context';

import { Nothing, Panel, Warnings } from './parts';

export async function PayrollSection({
  ctx,
  employee,
  displayName,
}: {
  ctx: TenantContext;
  employee: EmployeeDetail;
  displayName: string;
}) {
  const { contract } = employee;
  const contractor = contract?.employmentType === 'contractor';
  const canSeePayroll = hasPermission(ctx, 'employees.view_sensitive');
  const [stp, payslips] = await Promise.all([
    getEmployeeStp(ctx, employee.id),
    listStaffPayslips(ctx, employee.id),
  ]);
  const warnings: string[] = [];
  if (!employee.payroll?.received) {
    const missing = employee.payroll ? 'bank or super details' : 'tax, bank or super details';
    warnings.push(
      employee.detailsFixed
        ? `No ${missing} yet. They enter these themselves through their offer link, straight after accepting.`
        : `No ${missing} yet. They are collected once the contract is accepted.`,
    );
  } else if (!employee.payroll.hasTaxFileNumber) {
    warnings.push('No tax file number was provided.');
  }
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-5">
        <h2 className="text-lg font-semibold">Payroll details</h2>
        {!canSeePayroll ? (
          <p className="text-sm text-muted-foreground">You do not have access to these details.</p>
        ) : contractor ? (
          <p className="text-sm text-muted-foreground">
            Contractors invoice for their work, so no tax, bank or super details are collected here.
          </p>
        ) : (
          <>
            <Warnings title="Warnings" items={warnings} />
            {employee.payroll?.received && (
              <p className="text-sm text-muted-foreground">
                Entered by {employee.firstName} on{' '}
                {formatDateTime(ctx, employee.payroll.submittedAt)}.
              </p>
            )}
            {employee.payroll && (
              <PayrollCard employeeId={employee.id} summary={employee.payroll} />
            )}
            {employee.detailsFixed && (
              <TaxFileNumberForm
                employeeId={employee.id}
                onFile={employee.payroll?.hasTaxFileNumber ?? false}
              />
            )}
          </>
        )}
      </div>
      {stp && !contractor && (
        <section className="flex flex-col gap-4" aria-labelledby="stp-heading">
          <div className="space-y-1">
            <h2 id="stp-heading" className="text-lg font-semibold">
              Single Touch Payroll details
            </h2>
            <p className="text-sm text-muted-foreground">
              What payroll reports to the ATO about {displayName}
              {stp.status.basis ? `, basis ${stp.status.basis}` : ''}
              {stp.status.taxTreatment
                ? `, taxed as ${stp.status.taxTreatment} (the ATO’s code for how tax is withheld)`
                : ''}
              .
            </p>
          </div>
          {stp.status.missing.length > 0 && (
            <Warnings title="Still needed for STP" items={stp.status.missing} />
          )}
          <StpDetailsForm
            defaults={{ id: employee.id, ...stp.values }}
            derivedBasis={stp.status.basis}
            declaredTaxTreatment={stp.declaredTaxTreatment}
            canSeeTax={stp.canSeeTax}
          />
        </section>
      )}

      {payslips && (
        <Panel title="Payslips" description="The latest 26 pay periods.">
          {payslips.length === 0 ? (
            <Nothing>No payslips yet. They are made from an authorised roster in Payroll.</Nothing>
          ) : (
            <StackedTable
              caption={`Payslips for ${displayName}`}
              columns={[
                { label: 'Period' },
                { label: 'Paid on' },
                { label: 'Gross', numeric: true },
                { label: 'Net', numeric: true },
                { label: 'Super', numeric: true },
                { label: 'Status' },
              ]}
              rows={payslips.map((slip) => ({
                key: slip.id,
                cells: [
                  <Link
                    key="period"
                    href={`/payslips/${slip.id}`}
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {formatCalendarDate(slip.periodStart)} to {formatCalendarDate(slip.periodEnd)}
                  </Link>,
                  formatCalendarDate(slip.paymentDate),
                  formatMoney(slip.gross, slip.currency),
                  formatMoney(slip.net, slip.currency),
                  formatMoney(slip.superAmount, slip.currency),
                  <Badge key="status" variant="outline">
                    {slip.status === 'released' ? 'Released' : 'Draft'}
                  </Badge>,
                ],
              }))}
            />
          )}
        </Panel>
      )}
    </div>
  );
}
