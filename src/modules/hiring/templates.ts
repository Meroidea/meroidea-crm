import { formatCalendarDate } from '@/lib/format';

import type { AwardRateSchedule } from './award-rates';
import { EMPLOYMENT_TYPE_LABELS, type EmploymentType, type Statement } from './compliance';
import {
  emptyDetails,
  fieldsFor,
  type ContractDetails,
  type ContractShape,
  type FieldKey,
} from './contract-fields';
import { blank, plainLines, plainText } from './contract-format';

export type ContractData = {
  employerName: string;
  /** The registered name and business number, when the platform owner has recorded them. */
  employerLegalName?: string | null;
  employerNumber?: string | null;
  /** The country whose employment law the wording follows; Australia's is the only one written. */
  country?: string | null;
  employeeName: string;
  employmentType: EmploymentType;
  positionTitle: string;
  startDate: string;
  endDate: string | null;
  hoursPerWeek: string | null;
  payBasis: 'hourly' | 'annual';
  payRate: string;
  currency: string;
  awardName: string | null;
  awardCode: string | null;
  classification: string | null;
  contractorAbn: string | null;
  probationMonths: number | null;
  statements: Statement[];
  /** The award's published rates when the offer was prepared, if they were looked up. */
  rateSchedule?: AwardRateSchedule | null;
  /** What the business filled in and chose (ADR-138). */
  details?: ContractDetails | null;
};

/** Paragraphs, lists ("- " lines) and term tables ("| " lines), as contract-format.ts reads them. */
export type Section = { heading: string; blocks: string[] };

const money = (amount: string, currency: string) =>
  new Intl.NumberFormat('en-AU', { style: 'currency', currency }).format(Number(amount));

const list = (items: string[]) => items.map((item) => `- ${item}`).join('\n');
const terms = (rows: [string, string | null | false | undefined][]) =>
  rows.flatMap(([label, value]) => (value ? [`| ${label} | ${value}`] : [])).join('\n');

export const shapeOf = (data: ContractData, change = false): ContractShape => ({
  employmentType: data.employmentType,
  payBasis: data.payBasis,
  awardCode: data.awardCode,
  change,
});

/** Reads the filled-in details, leaving a marked blank where a required one is missing. */
export function detailReader(shape: ContractShape, details: ContractDetails) {
  const defs = fieldsFor(shape, details.clauses);
  const def = (key: FieldKey) => defs.find((field) => field.key === key);
  return {
    one: (key: FieldKey): string | null => {
      const value = plainText(details.fields[key] ?? '');
      const field = def(key);
      if (!field) return null;
      return value || (field.required ? blank(field.placeholder) : null);
    },
    many: (key: FieldKey): string[] => {
      const lines = plainLines(details.fields[key] ?? '');
      const field = def(key);
      if (!field) return [];
      return lines.length > 0 ? lines : field.required ? [blank(field.placeholder)] : [];
    },
  };
}

/** The terms on an annual salary under an award, which most awards want in writing. */
export function salarySection(read: ReturnType<typeof detailReader>): Section {
  return {
    heading: 'What your salary covers',
    blocks: [
      'Your salary is paid instead of these payments under the award:',
      list(read.many('salaryCovers')),
      'It was worked out like this:',
      list(read.many('salaryMethod')),
      `The most overtime and penalty hours your salary covers in a pay period: ${read.one('salaryHours')}. Hours beyond that are paid on top, at the award rate.`,
      'We keep a record of when you start and finish and of your unpaid breaks. If the award would have paid you more than your salary for the hours you worked in a pay period, we pay you the difference for that pay period.',
    ],
  };
}

const extraSections = (details: ContractDetails): Section[] =>
  details.extra.flatMap((term) => {
    const lines = plainLines(term.text);
    return lines.length > 0
      ? [{ heading: plainText(term.heading) || 'Additional term', blocks: lines }]
      : [];
  });

const NOTICE = list([
  'Not more than 1 year: 1 week',
  'More than 1 year and up to 3 years: 2 weeks',
  'More than 3 years and up to 5 years: 3 weeks',
  'More than 5 years: 4 weeks',
]);

/** The award's own figures for this classification, so the offer shows what it was checked against. */
function awardRates(schedule: AwardRateSchedule, currency: string): Section[] {
  const table = schedule.groups[0];
  if (!schedule.minimumHourly || !table) return [];
  return [
    {
      heading: 'Schedule: award rates at the date of this offer',
      blocks: [
        `These are the rates the Fair Work Commission publishes for your classification and type of employment${
          schedule.operativeFrom
            ? `, in force from ${formatCalendarDate(schedule.operativeFrom)}`
            : ''
        }. They change when the award changes. You are always paid at least the rate the award requires for the hours you work.`,
        terms([
          ['Minimum for an ordinary hour', `${money(schedule.minimumHourly, currency)} an hour`],
          ...table.lines.map((line): [string, string] => [
            plainText(line.description),
            `${money(line.hourly, currency)} an hour`,
          ]),
        ]),
      ],
    },
  ];
}

/** Joins sections into the stored text, numbering each clause. */
export function assemble(title: string, opening: string[], sections: Section[]): string {
  let number = 0;
  const numbered = sections.map(({ heading, blocks }) => {
    // What frames the agreement is not a clause of it.
    const plain = /^(?:Key terms|Schedule|Statements)/.test(heading);
    return [`## ${plain ? heading : `${(number += 1)}. ${heading}`}`, ...blocks.filter(Boolean)];
  });
  return [`# ${title}`, ...opening, ...numbered.flat()].join('\n\n');
}

export const statementSection = (statements: Statement[], what: string): Section[] =>
  statements.length > 0
    ? [
        {
          heading: `Statements given to you with this ${what}`,
          blocks: [list(statements.map((statement) => `${statement.title}: ${statement.url}`))],
        },
      ]
    : [];

/** The name the business contracts under, with its trading name when that is different. */
export function employerParty(data: {
  employerName: string;
  employerLegalName?: string | null;
}): string {
  const trading = plainText(data.employerName);
  const legal = plainText(data.employerLegalName ?? '');
  return legal && legal.toLowerCase() !== trading.toLowerCase()
    ? `${legal}, trading as ${trading}`
    : trading;
}

function contractorAgreement(data: ContractData, details: ContractDetails): string {
  const read = detailReader(shapeOf(data), details);
  const party = employerParty(data);
  const name = plainText(data.employeeName);
  const pay = `${money(data.payRate, data.currency)} ${data.payBasis === 'hourly' ? 'per hour' : 'per year'}`;
  const has = (key: ContractDetails['clauses'][number]) => details.clauses.includes(key);
  const sections: Section[] = [
    {
      heading: 'Key terms',
      blocks: [
        terms([
          ['Business', party],
          ['Business ABN', data.employerNumber && plainText(data.employerNumber)],
          ['Contractor', name],
          ['Contractor ABN', data.contractorAbn],
          ['Services', plainText(data.positionTitle)],
          ['Starts', formatCalendarDate(data.startDate)],
          ['Ends', data.endDate ? formatCalendarDate(data.endDate) : 'When the services are done'],
          ['Where', read.one('workLocation')],
          ['Fee', pay],
          ['Invoices paid', read.one('paymentTerms')],
          ['Insurance', read.one('insurance')],
        ]),
      ],
    },
    {
      heading: 'The services',
      blocks: [
        `We engage you to provide services as ${plainText(data.positionTitle)}. You will provide:`,
        list(read.many('services')),
        'You will provide them with reasonable skill and care, and in line with the law. Any change to the services or the fee is agreed in writing first.',
      ],
    },
    {
      heading: 'Your independence',
      blocks: [
        'You run your own business. You are not our employee, partner or agent, and nothing in this agreement makes you one.',
        list([
          'You decide how and when the work is done, so long as the agreed results and dates are met.',
          'You use your own tools and equipment unless we agree otherwise.',
          'You are free to work for others.',
          'You may have someone else with the right skills do the work. You stay responsible for it, and tell us first.',
        ]),
        'If the way we really work together is that of an employer and employee, the law on employees applies whatever this agreement says.',
      ],
    },
    {
      heading: 'Fees and invoices',
      blocks: [
        `We will pay you ${pay} for services provided, on receipt of a valid tax invoice quoting ABN ${data.contractorAbn ?? blank('contractor ABN')}.`,
        `${read.one('gst')}`,
        `Invoices are paid: ${read.one('paymentTerms')}. If we dispute part of an invoice we pay the rest on time and tell you why.`,
        'You pay your own income tax and business costs. If the law treats this as a contract mainly for your labour, we also pay the superannuation the law requires.',
      ],
    },
    {
      heading: 'Insurance and safety',
      blocks: [
        `You will hold this insurance for as long as you provide the services: ${read.one('insurance')}. You will show us proof when we ask.`,
        'We both follow work health and safety law, and tell each other promptly about any hazard, injury or incident.',
      ],
    },
  ];
  if (has('ip')) {
    sections.push({
      heading: 'Ownership of work',
      blocks: [
        'We own what you create for us under this agreement once we have paid for it. You keep what you owned before or develop separately, and give us permission to use it as part of the work.',
      ],
    });
  }
  if (has('confidentiality')) sections.push(confidentiality('agreement'));
  sections.push({
    heading: 'Ending the agreement',
    blocks: [
      `Either of us can end this agreement early by giving notice: ${read.one('contractorNotice')}. Either of us can end it at once if the other seriously breaks it and, where it can be put right, has not done so within 7 days of being asked in writing.`,
      'We pay for services properly provided up to the day it ends.',
      ...(has('property') ? ['You return anything of ours when it ends.'] : []),
    ],
  });
  sections.push(...extraSections(details));
  sections.push(
    {
      heading: 'If we disagree',
      blocks: [
        'We first try to settle it by talking. If that does not work within 14 days, we try mediation before going to court, unless something urgent needs an order.',
      ],
    },
    {
      heading: 'General',
      blocks: [
        'This is the whole agreement between us about these services. It changes only in writing that both of us accept. If part of it can’t be enforced, the rest still stands. The law of the state or territory where the services are mainly provided applies.',
      ],
    },
    ...statementSection(data.statements, 'agreement'),
  );
  return assemble(
    'Contractor agreement',
    [`Between ${party} (“we”, “us”) and ${name} (“you”).`],
    sections,
  );
}

const confidentiality = (what: 'contract' | 'agreement'): Section => ({
  heading: 'Confidential information',
  blocks: [
    'You may learn things about our business, customers and suppliers that are not public. During and after this work you will keep them private, use them only for the work, and return or delete them when we ask.',
    `This does not cover information that is already public, anything the law requires or lets you disclose, legal advice, a complaint to a regulator${
      what === 'contract'
        ? ', or your own pay and conditions, which you are free to talk about'
        : ''
    }.`,
  ],
});

function employmentContract(data: ContractData, details: ContractDetails): string {
  const read = detailReader(shapeOf(data), details);
  const australian = (data.country ?? 'AU') === 'AU';
  const type = data.employmentType;
  const casual = type === 'casual';
  const party = employerParty(data);
  const name = plainText(data.employeeName);
  const position = plainText(data.positionTitle);
  const rate = `${money(data.payRate, data.currency)} ${data.payBasis === 'hourly' ? 'per hour' : 'per year'}`;
  const hours = data.hoursPerWeek ? String(Number(data.hoursPerWeek)) : '38';
  const award =
    data.awardName || data.awardCode
      ? [
          plainText(data.awardName ?? ''),
          data.awardCode && (data.awardName ? `(${data.awardCode})` : data.awardCode),
        ]
          .filter(Boolean)
          .join(' ')
      : null;
  const pattern = read.many('workPattern');
  const cycle = read.one('payCycle');
  const paid = cycle?.startsWith('[[') ? cycle : cycle?.toLowerCase();
  const fund = read.one('superFund');
  const has = (key: ContractDetails['clauses'][number]) => details.clauses.includes(key);
  const minimum = data.rateSchedule?.minimumHourly;
  const nes = australian ? 'the National Employment Standards' : 'the law where you work';

  const sections: Section[] = [
    {
      heading: 'Key terms',
      blocks: [
        terms([
          ['Employer', party],
          [
            australian ? 'ABN' : 'Business number',
            data.employerNumber && plainText(data.employerNumber),
          ],
          ['Employee', name],
          ['Position', position],
          ['Employment type', EMPLOYMENT_TYPE_LABELS[type]],
          ['Starts', formatCalendarDate(data.startDate)],
          ['Ends', data.endDate && formatCalendarDate(data.endDate)],
          [
            'Probation',
            data.probationMonths
              ? `${data.probationMonths} ${data.probationMonths === 1 ? 'month' : 'months'}`
              : null,
          ],
          ['Work location', read.one('workLocation')],
          ['Reports to', read.one('reportsTo')],
          ['Ordinary hours', casual ? 'As offered and accepted' : `${hours} a week`],
          ['Pay', `${rate}, before tax${casual ? ', casual loading included' : ''}`],
          ['Paid', cycle],
          ['Award', award ?? 'None recorded'],
          ['Classification', award && plainText(data.classification ?? 'To be confirmed')],
          [
            'Award minimum',
            minimum && `${money(minimum, data.currency)} an hour when this offer was made`,
          ],
        ]),
      ],
    },
    {
      heading: 'Your position',
      blocks: [
        `You are employed as ${position}, reporting to ${read.one('reportsTo') ?? 'the manager we name to you'}. Your main duties are:`,
        list(read.many('duties')),
        'We may ask you to do other reasonable work that fits your skills and classification.',
        `You mainly work at ${read.one('workLocation')}. We may ask you to work at another of our sites if that is reasonable, and will talk with you first.`,
      ],
    },
  ];

  if (casual) {
    sections.push({
      heading: 'Casual employment',
      blocks: [
        'You are a casual employee. There is no firm advance commitment to continuing and indefinite work, and no promise of a set number of hours or a regular pattern.',
        'We offer shifts as work is available. You may accept or decline any shift. Once you accept one, please tell us as early as you can if you can’t work it.',
        ...(australian
          ? [
              'If you have worked for us for at least 6 months (12 months if we have fewer than 15 employees) and believe you are no longer a casual, you can tell us in writing that you want to become permanent. We answer in writing within 21 days, and can refuse only for the reasons the law allows.',
            ]
          : []),
      ],
    });
  } else {
    sections.push({
      heading: 'Length of employment',
      blocks: [
        ...(data.endDate
          ? [
              `Your employment starts on ${formatCalendarDate(data.startDate)} and ends on ${formatCalendarDate(data.endDate)}, unless it is ended earlier under this contract.`,
              ...(type === 'fixed_term'
                ? [`It is for a fixed term because: ${read.many('fixedTermReason').join(' ')}`]
                : []),
              ...(australian
                ? [
                    'The law limits how long fixed-term employment can last and how often it can be renewed. A term that goes past those limits does not end your employment.',
                  ]
                : []),
            ]
          : [
              `Your employment starts on ${formatCalendarDate(data.startDate)} and continues until one of us ends it under this contract.`,
            ]),
        ...(data.probationMonths
          ? [
              `The first ${data.probationMonths === 1 ? 'month is' : `${data.probationMonths} months are`} a probation period, when we both see whether the job suits you. You have the same pay, leave and notice during it.`,
            ]
          : []),
      ],
    });
  }

  sections.push({
    heading: 'Hours of work',
    blocks: [
      ...(casual
        ? [
            `Your hours are set shift by shift on the roster.${award ? ' Each shift is at least as long as the award’s minimum for a casual, or is paid as if it were.' : ''}`,
          ]
        : [
            `Your ordinary hours are ${hours} a week${award ? ', averaged as the award allows' : ''}.`,
            ...(pattern.length > 0
              ? [
                  type === 'part_time'
                    ? 'These are your agreed days, start and finish times and meal breaks:'
                    : 'You normally work:',
                  list(pattern),
                ]
              : ['We tell you your start and finish times on the roster.']),
            type === 'part_time'
              ? `This pattern changes only if we both agree in writing${award ? ', or in another way the award allows. Hours beyond it are paid as the award requires' : ''}.`
              : `We may ask you to work reasonable extra hours. You may refuse if they are unreasonable.${award && data.payBasis === 'hourly' ? ' Overtime is paid as the award requires.' : ''}`,
          ]),
      `You get the meal and rest breaks ${award ? 'the award sets' : 'the law requires, and never fewer than are safe'}.`,
      ...(australian
        ? [
            'You may refuse to read or answer contact from work outside your working hours, unless refusing is unreasonable.',
          ]
        : []),
      ...(has('timekeeping')
        ? [
            'Record the start and finish of each shift and your breaks yourself, in the way we show you. Never record time for someone else. Tell us straight away about a mistake so you are paid correctly.',
          ]
        : []),
    ],
  });

  sections.push({
    heading: 'Pay',
    blocks: [
      `You are paid ${rate}, before tax.${
        casual
          ? ' This rate includes the casual loading, which is paid instead of entitlements that casuals do not get, such as paid annual leave and paid personal leave.'
          : ''
      }`,
      ...(award && data.payBasis === 'hourly'
        ? [
            'You are also paid any overtime, penalty rates and allowances the award requires for the hours you work.',
          ]
        : []),
      ...(!award && data.payBasis === 'annual'
        ? ['Your salary covers your ordinary hours and reasonable extra hours.']
        : []),
      `You are paid ${paid}, into the bank account you choose, with a payslip within one working day of being paid.`,
      'If we ever pay you too much, we talk with you and agree in writing how it is put right. We take money from your pay only where you have agreed in writing or the law or an award allows it, and a parent or guardian must also agree if you are under 18.',
      ...(australian
        ? ['You are free to share, or not share, your pay and conditions with anyone.']
        : []),
    ],
  });
  if (data.payBasis === 'annual' && award) sections.push(salarySection(read));

  if (australian) {
    sections.push({
      heading: 'Superannuation',
      blocks: [
        `On top of your pay we pay superannuation at the rate the law sets, which is 12% of your qualifying earnings when this offer was made. It goes to the complying fund you choose. If you choose none, it goes to your existing “stapled” fund${fund ? `, or if you have none, to ${fund}` : ', or if you have none, to our default fund'}.`,
        'We pay it so your fund receives it within the time the law allows after each payday.',
      ],
    });
  }

  sections.push({
    heading: 'Award and minimum conditions',
    blocks: [
      award
        ? `Your employment is covered by the ${award}, classification: ${plainText(data.classification ?? 'to be confirmed')}. The award applies as it changes from time to time. It is not part of this contract.`
        : 'No award is recorded as covering this position. If one does, or later comes to, it applies.',
      `Nothing in this contract gives you less than ${nes}${award ? ' or the award' : ''}. If they give you more, they apply.`,
    ],
  });

  sections.push({
    heading: 'Leave and public holidays',
    blocks: australian
      ? [
          casual
            ? `As a casual you are entitled, under ${nes}, to:`
            : `Under ${nes}${award ? ' and the award' : ''} you are entitled to:`,
          list(
            casual
              ? [
                  '10 days of paid family and domestic violence leave each year',
                  '2 days of unpaid carer’s leave and 2 days of unpaid compassionate leave each time you need them',
                  'Community service leave',
                  'Unpaid parental leave and long service leave, once you qualify',
                  'Reasonable refusal of work on a public holiday',
                ]
              : [
                  `4 weeks of paid annual leave each year${type === 'part_time' ? ', in proportion to your ordinary hours' : ''}, or 5 weeks for some shift workers`,
                  `10 days of paid personal and carer’s leave each year${type === 'part_time' ? ', in proportion to your ordinary hours' : ''}`,
                  '10 days of paid family and domestic violence leave each year',
                  '2 days of paid compassionate leave each time you need it',
                  'Community service leave, and unpaid parental leave once you qualify',
                  'Paid public holidays that fall on days you normally work, and long service leave under the law of your state or territory',
                ],
          ),
          ...(data.endDate && !casual
            ? ['Leave builds up over the time you actually work for us.']
            : []),
        ]
      : ['You are entitled to the leave and public holidays the law where you work gives you.'],
  });

  sections.push({
    heading: 'How we work together',
    blocks: [
      'We provide a safe workplace, free from bullying, harassment and discrimination, and pay you correctly and on time.',
      'You do your work with care, follow lawful and reasonable directions, look after your own and others’ safety, and report hazards, injuries and incidents promptly.',
      ...(has('policies')
        ? [
            'You follow our workplace policies as we give them to you. They may change, and are not part of this contract.',
          ]
        : []),
    ],
  });
  if (has('confidentiality')) sections.push(confidentiality('contract'));
  if (has('ip')) {
    sections.push({
      heading: 'Ownership of work',
      blocks: [
        'We own what you create as part of your job. This does not include anything you make in your own time without our information or equipment.',
      ],
    });
  }
  if (has('socialMedia')) {
    sections.push({
      heading: 'Photos and social media',
      blocks: [
        'Ask us before you take or share photos or recordings of customers or colleagues at work, or speak publicly for the business. This does not limit your right to talk about your own pay and conditions, raise a concern, or take part in lawful industrial activity.',
      ],
    });
  }
  if (has('surveillance')) {
    sections.push({
      heading: 'Cameras and monitoring',
      blocks: [
        'This is written notice, given before you start work, of the monitoring at our workplace:',
        list(read.many('surveillance')),
        'There are no cameras in toilets, change rooms or other private areas. We use records only for safety, security, checking hours and other lawful purposes.',
      ],
    });
  }

  sections.push({
    heading: 'Right to work and your information',
    blocks: [
      'This offer depends on you having the right to do this work, and keeping it while you work here. Show us proof before you start, and tell us straight away if your permission to work or its conditions change.',
      'We collect and keep the personal information we need to employ and pay you, and protect it as the law requires.',
    ],
  });

  sections.push({
    heading: 'Ending employment',
    blocks: [
      ...(casual
        ? [
            `Either of us can end your casual employment at any time by telling the other${award ? ', unless the award requires notice' : ''}. You are paid for the hours you have worked and for any minimum the award sets.`,
          ]
        : [
            ...(type === 'fixed_term'
              ? [
                  'Your employment ends on the end date without notice. Either of us can end it earlier by giving notice.',
                ]
              : ['Either of us can end your employment by giving notice in writing.']),
            ...(australian
              ? [
                  'The notice depends on how long you have worked for us without a break:',
                  NOTICE,
                  'We give you one more week if you are over 45 and have worked for us for at least 2 years. We may pay you for the notice instead of having you work it.',
                  'If your job is no longer needed, you get any redundancy pay the law or the award gives you.',
                ]
              : ['The notice is what the law where you work requires.']),
          ]),
      'We can end your employment without notice for serious misconduct. You are paid for the time you have worked and for the entitlements the law gives you.',
      ...(has('property')
        ? ['On your last day, return keys, uniforms, devices, records and anything else of ours.']
        : []),
    ],
  });
  sections.push(...extraSections(details));
  sections.push(
    {
      heading: 'If there is a problem',
      blocks: [
        `Talk to your manager first, or to someone else senior here if it is about your manager.${award ? ' If that does not settle it, the award sets out the next steps.' : ''}${australian ? ' You can get free help from the Fair Work Ombudsman at fairwork.gov.au or on 13 13 94 at any time.' : ''}`,
      ],
    },
    {
      heading: 'General',
      blocks: [
        'This contract replaces anything we said or agreed before about your employment. It changes only in writing that both of us accept. If part of it can’t be enforced, the rest still stands. The law of the state or territory where you mainly work applies.',
      ],
    },
    ...statementSection(data.statements, 'contract'),
    ...(data.rateSchedule ? awardRates(data.rateSchedule, data.currency) : []),
  );

  const kind = EMPLOYMENT_TYPE_LABELS[type].toLowerCase();
  return assemble(
    'Letter of offer and employment contract',
    [
      `Dear ${name},`,
      `We are pleased to offer you ${kind} employment with ${party} (“we”, “us”) as ${position}. This letter is your employment contract. The key terms come first and the rest of the contract explains them.`,
      'Please read all of it. Ask us about anything that is not clear, and take the time to get advice if you want it. If you are happy with it, accept it online with your full name before the link we sent you expires.',
    ],
    sections,
  );
}

/** The wording a new hire is asked to accept, in the marks contract-format.ts describes. */
export function renderContract(data: ContractData): string {
  const details = data.details ?? emptyDetails(shapeOf(data));
  return data.employmentType === 'contractor'
    ? contractorAgreement(data, details)
    : employmentContract(data, details);
}
