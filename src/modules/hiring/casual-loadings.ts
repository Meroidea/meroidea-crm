/**
 * The casual loading, for awards whose casual rate the Commission's pay database does not list.
 * Each is read from the award's own text at the clause named, as consolidated in 2026. An award
 * missing from here, and with no casual rate in the database, has no single loading that settles
 * an hourly rate (rates per kilometre, per performance or per day), and the admin is told so.
 */
export type CasualLoading = { percent: number; clause: string };

const at = (clause: string): CasualLoading => ({ percent: 25, clause });

export const CASUAL_LOADINGS: Readonly<Record<string, CasualLoading>> = {
  MA000001: at('11.2'),
  MA000006: at('12.1'),
  MA000007: at('12.1'),
  MA000016: at('11.1'),
  MA000017: at('11.9'),
  MA000018: at('10.4(b)'),
  MA000020: at('12.4'),
  MA000021: at('11.2'),
  MA000022: at('11.2'),
  MA000024: at('11.1'),
  MA000026: at('11.1'),
  MA000030: at('11.2'),
  MA000031: at('11.1'),
  MA000035: at('11.3'),
  MA000040: at('11.1'),
  MA000043: at('11.4'),
  MA000044: at('11.2'),
  MA000049: at('11.1'),
  MA000050: at('11.1'),
  MA000053: at('11.2'),
  MA000055: at('11.1'),
  MA000056: at('11.1'),
  MA000057: at('11.1'),
  MA000058: at('11.1'),
  MA000060: at('11.2'),
  MA000065: at('11.1'),
  MA000067: at('10.2'),
  MA000070: at('10.1'),
  MA000071: at('12.2'),
  MA000072: at('11.2'),
  MA000080: at('11.4'),
  MA000087: at('10.3'),
  MA000091: at('11.2'),
  MA000093: at('11.2(c)'),
  MA000094: at('12.1'),
  MA000100: at('10.4'),
  MA000107: at('11.3'),
  MA000109: at('11.2'),
  MA000115: at('11.1'),
  MA000116: at('11.1'),
  MA000120: at('10.5(a)'),
  MA000123: at('10.3(b)'),
  MA000125: at('10.4'),
  MA000128: at('11.2'),
  MA000131: at('10.4'),
  MA000133: at('8.5'),
  MA000134: at('8.6'),
  MA000135: at('6.5'),
  MA000136: at('10.3'),
  MA000139: at('11.3'),
  MA000142: at('5.8'),
  MA000149: at('6.6'),
  MA000153: at('9.5'),
  MA000156: at('11.2'),
};

/**
 * Awards whose full-time week is not 38 hours, for the classifications where the database gives
 * only a weekly rate or a salary. Dividing those by 38 would put the hourly minimum too low.
 * `null` where no divisor is right for every classification: the week differs between them, or the
 * amount is one part of a yearly package.
 */
export const WEEKLY_HOURS: Readonly<Record<string, number | null>> = {
  MA000001: 35,
  MA000046: null,
  MA000050: 35,
  MA000053: 35,
  MA000072: 35,
  MA000064: null,
  MA000079: null,
  MA000086: null,
  MA000122: null,
  MA000123: 36.75,
  MA000128: null,
  MA000130: null,
  MA000137: null,
  MA000140: 37,
  MA000144: null,
  MA000147: null,
  MA000148: null,
  MA000153: null,
};
