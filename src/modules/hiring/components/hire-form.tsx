'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Field, fieldA11y } from '@/components/forms/field';
import { FormSection } from '@/components/forms/form-section';
import { NativeSelect } from '@/components/forms/native-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice, MessageNotice } from '@/components/ui/notice';
import { failed, informed, warned, type NoticeMessage } from '@/lib/notice-message';
import { formatCalendarDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  createHireAction,
  createPayChangeAction,
  getAwardRatesAction,
  listClassificationsAction,
  searchAwardsAction,
} from '@/modules/hiring/actions';
import type { AwardRateSchedule } from '@/modules/hiring/award-rates';
import { AwardRateTable } from '@/modules/hiring/components/award-rate-table';
import {
  EMPLOYMENT_TYPE_HINTS,
  EMPLOYMENT_TYPE_LABELS,
  EMPLOYMENT_TYPES,
  isBelowMinimum,
  type EmploymentType,
} from '@/modules/hiring/compliance';
import { createHireSchema, type HireFormValues } from '@/modules/hiring/schemas';

type Option = { value: string; label: string };

/** Changing the conditions of someone who already works here (ADR-135), instead of hiring. */
export type PayChangeMode = {
  employeeId: string;
  contractor: boolean;
  /** The first day a change could start. */
  earliest: string;
  /** Pay cycles a change could start with, when the roster shows how long they are. */
  cycles: { from: string; to: string }[];
  current: Partial<HireFormValues> & { employmentType: EmploymentType };
  onDone: () => void;
  onCancel: () => void;
};

export function HireForm({
  fairWorkConnected,
  currency,
  initial,
  loginRoles,
  change,
}: {
  /** The Fair Work pay database is connected, so awards and minimums are looked up, not typed. */
  fairWorkConnected: boolean;
  currency: string;
  /**
   * Roles a login made on acceptance can have, Staff first (ADR-048). Absent when the person
   * hiring may not give logins, and then no login is made.
   */
  loginRoles?: { id: string; name: string }[];
  /** Set to change someone's pay conditions; the person themselves is then not asked about. */
  change?: PayChangeMode;
  /** Carried over from a successful applicant, so nothing is typed twice. */
  initial?: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    positionTitle: string;
    employmentType: 'casual' | 'part_time' | 'full_time' | 'fixed_term' | 'contractor';
  };
}) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [awardQuery, setAwardQuery] = useState('');
  const [awards, setAwards] = useState<Option[]>(() =>
    change?.current.awardCode
      ? [
          {
            value: change.current.awardCode,
            label: change.current.awardName ?? change.current.awardCode,
          },
        ]
      : [],
  );
  const [classifications, setClassifications] = useState<Option[]>(() =>
    change?.current.classificationRef
      ? [
          {
            value: change.current.classificationRef,
            label: change.current.classification ?? change.current.classificationRef,
          },
        ]
      : [],
  );
  /** A pay cycle's first day, or "date" for a day picked by hand. */
  const [starts, setStarts] = useState(change?.cycles[0]?.from ?? 'date');
  const [changeReason, setChangeReason] = useState('');
  const [reasonError, setReasonError] = useState<string>();
  const [lookupNote, setLookupNote] = useState<NoticeMessage | null>(null);
  const [schedule, setSchedule] = useState<AwardRateSchedule | null>(null);
  const [isLooking, startLookup] = useTransition();
  const {
    register,
    handleSubmit,
    control,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<HireFormValues, unknown, HireFormValues>({
    // Submits what was typed; the Server Action parses it with the same schema.
    resolver: zodResolver(createHireSchema, undefined, { raw: true }),
    defaultValues: {
      firstName: initial?.firstName ?? '',
      lastName: initial?.lastName ?? '',
      email: initial?.email ?? '',
      loginRoleId: loginRoles?.[0]?.id ?? '',
      phone: initial?.phone ?? '',
      employmentType: initial?.employmentType ?? 'full_time',
      positionTitle: initial?.positionTitle ?? '',
      startDate: '',
      endDate: '',
      hoursPerWeek: '38',
      payBasis: 'hourly',
      payRate: '',
      awardCode: '',
      awardName: '',
      classification: '',
      classificationRef: '',
      minimumRate: '',
      belowMinimumReason: '',
      contractorAbn: '',
      probationMonths: '',
      ...change?.current,
      ...(change ? { startDate: change.cycles[0]?.from ?? change.earliest } : {}),
    },
  });

  // The other levels of the award they are on, so a change of level needs no new search.
  const currentAward = change?.current.awardCode;
  useEffect(() => {
    if (!fairWorkConnected || !currentAward) return;
    let left = false;
    void listClassificationsAction({ awardCode: currentAward }).then((result) => {
      if (left || !result.ok || result.data.length === 0) return;
      setClassifications(result.data.map((item) => ({ value: item.ref, label: item.label })));
    });
    return () => {
      left = true;
    };
  }, [fairWorkConnected, currentAward]);

  const [type, payBasis, payRate, hoursPerWeek, minimumRate, awardCode, classificationRef] =
    useWatch({
      control,
      name: [
        'employmentType',
        'payBasis',
        'payRate',
        'hoursPerWeek',
        'minimumRate',
        'awardCode',
        'classificationRef',
      ],
    });
  const contractor = type === 'contractor';
  const endsOnDate = type === 'fixed_term' || contractor;
  const validMoney = (value: unknown): value is string =>
    typeof value === 'string' && /^\d{1,9}(\.\d{1,2})?$/.test(value);
  const below =
    !contractor &&
    validMoney(payRate) &&
    validMoney(minimumRate) &&
    isBelowMinimum({
      employmentType: type,
      startDate: '',
      endDate: null,
      hoursPerWeek: typeof hoursPerWeek === 'string' && hoursPerWeek ? hoursPerWeek : null,
      payBasis,
      payRate,
      awardCode: null,
      classification: null,
      minimumRate,
      belowMinimumReason: null,
      contractorAbn: null,
    });

  const findAwards = () =>
    startLookup(async () => {
      setLookupNote(null);
      const result = await searchAwardsAction({ name: awardQuery });
      if (!result.ok) return setLookupNote(failed(result.error.message));
      setAwards(result.data.map((award) => ({ value: award.code, label: award.name })));
      if (result.data.length === 0)
        setLookupNote(informed('No award matched. Try a shorter word.'));
    });

  /** The minimum depends on the kind of employment, so it is read again when either changes. */
  const loadRates = (code: string, ref: string, employment: EmploymentType) => {
    setValue('minimumRate', '');
    setSchedule(null);
    if (!code || !ref || employment === 'contractor') return;
    startLookup(async () => {
      setLookupNote(null);
      const result = await getAwardRatesAction({
        awardCode: code,
        classificationRef: ref,
        employmentType: employment,
      });
      if (!result.ok) return setLookupNote(failed(result.error.message));
      setSchedule(result.data);
      if (result.data?.minimumHourly) setValue('minimumRate', result.data.minimumHourly);
      else {
        setLookupNote(
          warned(
            result.data?.minimumBasis ??
              'No minimum rate is published for that classification. Check the award.',
          ),
        );
      }
    });
  };

  const chooseAward = (code: string) => {
    const award = awards.find((option) => option.value === code);
    setValue('awardCode', code);
    setValue('awardName', award?.label ?? '');
    setValue('classification', '');
    setValue('classificationRef', '');
    setValue('minimumRate', '');
    setSchedule(null);
    setClassifications([]);
    if (!code) return;
    startLookup(async () => {
      const result = await listClassificationsAction({ awardCode: code });
      if (!result.ok) return setLookupNote(failed(result.error.message));
      setClassifications(result.data.map((item) => ({ value: item.ref, label: item.label })));
    });
  };

  const chooseClassification = (ref: string) => {
    const picked = classifications.find((option) => option.value === ref);
    setValue('classificationRef', ref);
    setValue('classification', picked?.label ?? '');
    loadRates(typeof awardCode === 'string' ? awardCode : '', ref, type);
  };

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    if (change && !changeReason.trim()) {
      setReasonError('Say why the conditions change');
      return;
    }
    setReasonError(undefined);
    const result = change
      ? await createPayChangeAction({ ...values, employeeId: change.employeeId, changeReason })
      : await createHireAction(values);
    if (!result.ok) {
      for (const [field, messages] of Object.entries(result.error.fieldErrors ?? {})) {
        setError(field as keyof HireFormValues, { message: messages[0] });
      }
      setFormError(result.error.message);
      return;
    }
    if (change) change.onDone();
    else if ('employeeId' in result.data) {
      router.push(`/staff/${result.data.employeeId}?section=contract`);
    }
    router.refresh();
  });

  const input = (name: keyof HireFormValues) => ({
    ...fieldA11y(name, errors[name]?.message),
    ...register(name),
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      {!change && (
        <FormSection
          title="Person"
          description="Who you are hiring. The offer is sent to this email."
        >
          <Field name="firstName" label="First name" error={errors.firstName?.message} required>
            <Input autoComplete="off" {...input('firstName')} />
          </Field>
          <Field name="lastName" label="Last name" error={errors.lastName?.message} required>
            <Input autoComplete="off" {...input('lastName')} />
          </Field>
          <Field name="email" label="Email" error={errors.email?.message} required>
            <Input type="email" autoComplete="off" {...input('email')} />
          </Field>
          <Field name="phone" label="Phone" error={errors.phone?.message}>
            <Input type="tel" autoComplete="off" {...input('phone')} />
          </Field>
          {loginRoles && (
            <Field
              name="loginRoleId"
              label="Login when they accept"
              hint="Once they accept the offer they get a login and an email to choose their password. Managers also see everyone’s roster and assign tasks."
              error={errors.loginRoleId?.message}
              className="sm:col-span-2"
            >
              <NativeSelect {...input('loginRoleId')}>
                {loginRoles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name}
                  </option>
                ))}
                <option value="">No login</option>
              </NativeSelect>
            </Field>
          )}
        </FormSection>
      )}

      {change && (
        <FormSection
          title="When and why"
          description="Days that have passed or been paid can’t be changed."
        >
          {change.cycles.length > 0 && (
            <Field
              name="starts"
              label="Starts with"
              hint="A new pay cycle keeps each payslip on one set of conditions."
            >
              <NativeSelect
                id="starts"
                value={starts}
                onChange={(event) => {
                  setStarts(event.target.value);
                  setValue(
                    'startDate',
                    event.target.value === 'date' ? change.earliest : event.target.value,
                  );
                }}
              >
                {change.cycles.map((cycle) => (
                  <option key={cycle.from} value={cycle.from}>
                    Pay cycle {formatCalendarDate(cycle.from)} to {formatCalendarDate(cycle.to)}
                  </option>
                ))}
                <option value="date">A specific date</option>
              </NativeSelect>
            </Field>
          )}
          {starts === 'date' && (
            <Field name="startDate" label="Start date" error={errors.startDate?.message} required>
              <Input type="date" min={change.earliest} {...input('startDate')} />
            </Field>
          )}
          <Field
            name="changeReason"
            label="Reason for the change"
            hint="Kept in their history and shown to them"
            error={reasonError}
            className="sm:col-span-2"
            required
          >
            <Input
              {...fieldA11y('changeReason', reasonError)}
              value={changeReason}
              maxLength={300}
              placeholder="Such as moving to regular hours, or a pay rise"
              onChange={(event) => setChangeReason(event.target.value)}
            />
          </Field>
        </FormSection>
      )}

      <FormSection
        title="Engagement"
        description="The kind of work arrangement decides which rules apply."
      >
        <fieldset className="sm:col-span-2">
          <legend className="text-sm font-medium">Type</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {EMPLOYMENT_TYPES.filter(
              (option) => !change || (option === 'contractor') === change.contractor,
            ).map((option) => (
              <label
                key={option}
                className={cn(
                  'flex cursor-pointer flex-col rounded-lg border px-3 py-2.5 transition-colors',
                  type === option
                    ? 'border-primary bg-accent text-accent-foreground'
                    : 'hover:bg-muted',
                )}
              >
                <input
                  type="radio"
                  value={option}
                  className="sr-only"
                  {...register('employmentType', {
                    onChange: (event: { target: { value: string } }) =>
                      loadRates(
                        typeof awardCode === 'string' ? awardCode : '',
                        typeof classificationRef === 'string' ? classificationRef : '',
                        event.target.value as EmploymentType,
                      ),
                  })}
                />
                <span className="text-sm font-medium">{EMPLOYMENT_TYPE_LABELS[option]}</span>
                <span className="text-xs text-muted-foreground">
                  {EMPLOYMENT_TYPE_HINTS[option]}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <Field name="positionTitle" label="Position" error={errors.positionTitle?.message} required>
          <Input {...input('positionTitle')} />
        </Field>
        {!change && (
          <Field name="startDate" label="Start date" error={errors.startDate?.message} required>
            <Input type="date" {...input('startDate')} />
          </Field>
        )}
        {endsOnDate && (
          <Field name="endDate" label="End date" error={errors.endDate?.message} required>
            <Input type="date" {...input('endDate')} />
          </Field>
        )}
        {type !== 'casual' && !contractor && (
          <Field
            name="hoursPerWeek"
            label="Hours per week"
            error={errors.hoursPerWeek?.message}
            required={type === 'part_time'}
          >
            <Input inputMode="decimal" {...input('hoursPerWeek')} />
          </Field>
        )}
        {!contractor && !change && (
          <Field
            name="probationMonths"
            label="Probation (months)"
            hint="Leave blank for none"
            error={errors.probationMonths?.message}
          >
            <Input inputMode="numeric" {...input('probationMonths')} />
          </Field>
        )}
        {contractor && (
          <Field
            name="contractorAbn"
            label="Contractor’s ABN"
            error={errors.contractorAbn?.message}
            required
          >
            <Input inputMode="numeric" {...input('contractorAbn')} />
          </Field>
        )}
      </FormSection>

      {!contractor && (
        <FormSection
          title="Award"
          description={
            fairWorkConnected
              ? 'Looked up from the Fair Work Commission’s pay database.'
              : 'The Fair Work pay database is not connected, so these are typed in and not checked.'
          }
        >
          {fairWorkConnected ? (
            <>
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <label htmlFor="award-search" className="text-sm font-medium">
                  Find the award
                </label>
                <div className="flex gap-2">
                  <Input
                    id="award-search"
                    value={awardQuery}
                    onChange={(event) => setAwardQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        if (awardQuery.trim().length >= 3) findAwards();
                      }
                    }}
                    placeholder="Part of the award’s name, such as “clerks” or “retail”"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={findAwards}
                    disabled={isLooking || awardQuery.trim().length < 3}
                  >
                    <Search aria-hidden /> Search
                  </Button>
                </div>
              </div>
              <Field name="awardCode" label="Award" error={errors.awardCode?.message}>
                <NativeSelect
                  {...fieldA11y('awardCode', errors.awardCode?.message)}
                  value={typeof awardCode === 'string' ? awardCode : ''}
                  onChange={(event) => chooseAward(event.target.value)}
                  disabled={awards.length === 0}
                >
                  <option value="">{awards.length ? 'Choose an award' : 'Search first'}</option>
                  {awards.map((award) => (
                    <option key={award.value} value={award.value}>
                      {award.label} ({award.value})
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field
                name="classification"
                label="Classification"
                error={errors.classification?.message}
              >
                <NativeSelect
                  {...fieldA11y('classification', errors.classification?.message)}
                  value={typeof classificationRef === 'string' ? classificationRef : ''}
                  onChange={(event) => chooseClassification(event.target.value)}
                  disabled={classifications.length === 0}
                >
                  <option value="">
                    {classifications.length ? 'Choose a classification' : '—'}
                  </option>
                  {classifications.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <MessageNotice
                message={lookupNote}
                onDismiss={() => setLookupNote(null)}
                className="sm:col-span-2"
              />
              {schedule && (
                <details className="rounded-lg border px-3 py-2 sm:col-span-2" open>
                  <summary className="cursor-pointer text-sm font-medium">
                    Award rates for this classification
                  </summary>
                  <div className="mt-3">
                    <AwardRateTable schedule={schedule} currency={currency} />
                  </div>
                </details>
              )}
            </>
          ) : (
            <>
              <Field
                name="awardName"
                label="Award name"
                hint="Leave blank if award-free"
                error={errors.awardName?.message}
              >
                <Input {...input('awardName')} />
              </Field>
              <Field
                name="awardCode"
                label="Award code"
                hint="Such as MA000002"
                error={errors.awardCode?.message}
              >
                <Input {...input('awardCode')} />
              </Field>
              <Field
                name="classification"
                label="Classification"
                error={errors.classification?.message}
              >
                <Input {...input('classification')} />
              </Field>
              <Field
                name="minimumRate"
                label={`Minimum hourly rate (${currency})`}
                hint="From the award’s current pay guide"
                error={errors.minimumRate?.message}
              >
                <Input inputMode="decimal" {...input('minimumRate')} />
              </Field>
            </>
          )}
        </FormSection>
      )}

      <FormSection
        title={contractor ? 'Fees' : 'Pay'}
        description="Before tax. Superannuation is on top."
      >
        <Field name="payBasis" label="Paid" error={errors.payBasis?.message} required>
          <NativeSelect {...input('payBasis')}>
            <option value="hourly">By the hour</option>
            <option value="annual">Annual salary</option>
          </NativeSelect>
        </Field>
        <Field
          name="payRate"
          label={`${payBasis === 'annual' ? 'Salary' : 'Hourly rate'} (${currency})`}
          error={errors.payRate?.message}
          required
        >
          <Input inputMode="decimal" {...input('payRate')} />
        </Field>
        {!contractor && validMoney(minimumRate) && (
          <Notice tone={below ? 'warning' : 'info'} className="sm:col-span-2">
            Minimum for this classification
            {type === 'casual' && schedule ? ', including the casual loading' : ''}: ${minimumRate}{' '}
            an hour
            {fairWorkConnected ? ' (Fair Work pay database)' : ' (entered by you, not verified)'}.
            {below && ' The pay you entered is below it.'}
          </Notice>
        )}
        {below && (
          <Field
            name="belowMinimumReason"
            label="Why a lower rate lawfully applies"
            hint="For example a junior, apprentice, trainee or supported wage rate"
            error={errors.belowMinimumReason?.message}
            className="sm:col-span-2"
            required
          >
            <Input {...input('belowMinimumReason')} />
          </Field>
        )}
      </FormSection>

      {formError && (
        <Notice tone="error" role="alert" onDismiss={() => setFormError(null)}>
          {formError}
        </Notice>
      )}
      <div className="flex justify-end gap-2 border-t pt-4">
        <Button
          type="button"
          variant="outline"
          onClick={() => (change ? change.onCancel() : router.push('/hiring'))}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {change ? 'Save and review' : 'Save and review contract'}
        </Button>
      </div>
    </form>
  );
}
