/*
 * The Meroidea logo as vector art (ADR-121): two folded ribbons, warm orange over navy, and the
 * lettering. Rebuilt from the owner's picture, so it is sharp at any size, and
 * recoloured at the owner's request (ADR-126). The colours belong to
 * the artwork and never follow a business's theme. `src/app/icon.svg` and the files in
 * `public/icons` and `public/brand` are drawn from the same shapes: change them together.
 */

export type LogoFace = {
  /** Which ribbon the face belongs to; `blend` is where the two ribbons overlap. */
  ribbon: 'orange' | 'navy' | 'blend';
  /** The part of the fold, which decides the edge it opens from when animated. */
  fold: 'bowl' | 'floor' | 'ribbon' | 'roof' | 'cap' | 'lens';
  d: string;
  /** Gradient line: x1, y1, x2, y2, in the mark's own units. */
  line: readonly [number, number, number, number];
  stops: readonly [string, string, string, string];
};

/** The mark's own size, before the one-unit margin that keeps its edges from being clipped. */
export const MARK_WIDTH = 400;
export const MARK_HEIGHT = 209;
export const MARK_VIEW_BOX = '-1 -1 402.2 211.2';

/** The lettering: MERO in the ribbon's orange, IDEA in navy. `--logo-orange` is the same orange. */
const WORD_ORANGE = '#e8690f';
const WORD_NAVY = '#0b3f7a';
export const letterColor = (index: number) => (index < 4 ? WORD_ORANGE : WORD_NAVY);

export const WORD_WIDTH = 1471;
export const WORD_HEIGHT = 186;
export const WORD_VIEW_BOX = '51 36 1471 186';

export const STOP_OFFSETS = [0, 0.33, 0.67, 1] as const;

/** Back to front. */
export const LOGO_FACES: readonly LogoFace[] = [
  {
    ribbon: 'orange',
    fold: 'bowl',
    d: 'M0 104.6C7.5 120.12 24.05 156.9 53.55 156.9C83.05 156.9 99.6 120.12 107.1 104.6Z',
    line: [16.06, 148.19, 110.36, 113.45],
    stops: ['#ef7718', '#f4831f', '#f8952e', '#faa339'],
  },
  {
    ribbon: 'orange',
    fold: 'floor',
    d: 'M53.55 156.9C83.05 156.9 99.6 120.12 107.1 104.6C114.6 120.12 131.15 156.9 160.65 156.9Z',
    line: [93.8, 171.5, 116.78, 108.11],
    stops: ['#d4530b', '#e96b10', '#f58420', '#faa239'],
  },
  {
    ribbon: 'orange',
    fold: 'ribbon',
    d: 'M107.1 104.6L132.4 52.3C139.9 36.77 156.45 0 185.95 0C215.45 0 232 36.77 239.5 52.3L214.2 104.6C206.7 120.12 190.15 156.9 160.65 156.9C131.15 156.9 114.6 120.12 107.1 104.6Z',
    line: [106.5, 102.96, 240.11, 53.96],
    stops: ['#e2630e', '#ef7718', '#f78e28', '#fba63c'],
  },
  {
    ribbon: 'orange',
    fold: 'roof',
    d: 'M185.95 0C215.45 0 232 36.77 239.5 52.3C247 36.77 263.55 0 293.05 0Z',
    line: [198.1, 36.04, 294.27, 3.62],
    stops: ['#ed7416', '#f68823', '#fa9f36', '#fba53c'],
  },
  {
    ribbon: 'orange',
    fold: 'cap',
    d: 'M239.5 52.3C247 36.77 263.55 0 293.05 0C322.55 0 339.1 36.77 346.6 52.3Z',
    line: [236.28, 43.64, 330.36, 8.64],
    stops: ['#cf4d0a', '#df5f0d', '#ec7014', '#f4811e'],
  },
  {
    ribbon: 'navy',
    fold: 'bowl',
    d: 'M53.55 156.9C61.05 172.42 77.6 209.2 107.1 209.2C136.6 209.2 153.15 172.42 160.65 156.9Z',
    line: [69.19, 200.33, 163.99, 166.18],
    stops: ['#0a3b73', '#0f4580', '#15508c', '#1e5c9b'],
  },
  {
    ribbon: 'navy',
    fold: 'floor',
    d: 'M107.1 209.2C136.6 209.2 153.15 172.42 160.65 156.9C168.15 172.42 184.7 209.2 214.2 209.2Z',
    line: [106.36, 207.2, 200.57, 172.35],
    stops: ['#072b57', '#0a3c74', '#144d89', '#2361a3'],
  },
  {
    ribbon: 'navy',
    fold: 'ribbon',
    d: 'M160.65 156.9L185.95 104.6C193.45 89.07 210 52.3 239.5 52.3C269 52.3 285.55 89.07 293.05 104.6L267.75 156.9C260.25 172.42 243.7 209.2 214.2 209.2C184.7 209.2 168.15 172.43 160.65 156.9Z',
    line: [160.12, 155.47, 293.59, 106.05],
    stops: ['#0a386d', '#0c407b', '#114985', '#17528f'],
  },
  {
    ribbon: 'navy',
    fold: 'roof',
    d: 'M239.5 52.3C269 52.3 285.55 89.07 293.05 104.6C300.55 89.07 317.1 52.3 346.6 52.3Z',
    line: [252.86, 89.01, 347.43, 54.59],
    stops: ['#072b58', '#0b3f7a', '#185390', '#2b6cb0'],
  },
  {
    ribbon: 'navy',
    fold: 'cap',
    d: 'M293.05 104.6C300.55 89.07 317.1 52.3 346.6 52.3C376.1 52.3 392.65 89.07 400.15 104.6Z',
    line: [289.74, 95.48, 384.35, 61.11],
    stops: ['#072b57', '#0a3970', '#114884', '#1c5998'],
  },
  {
    ribbon: 'blend',
    fold: 'lens',
    d: 'M160.65 156.9L185.95 104.6C193.45 89.07 210 52.3 239.5 52.3L214.2 104.6C206.7 120.12 190.15 156.9 160.65 156.9Z',
    line: [177.88, 163.36, 221.98, 45.73],
    stops: ['#8f3a12', '#5f3530', '#2f3a5c', '#0b3f7a'],
  },
];

/** M, E, R, O, I, D, E, A. */
export const LOGO_LETTERS: readonly string[] = [
  'M51 218V41H98L145 191L190 41H236V218H207V72L161 218H127L81 72V218Z',
  'M303 218V41H425V63H333V118H418V141H333V195H428V218Z',
  'M483 218V41H547C592 41 615 58 615 88C615 110 603 126 584 132C600 138 606 151 608 172C610 197 613 210 619 218H587C583 211 581 197 579 178C576 153 568 143 545 143H513V218ZM513 122H546C572 122 585 111 585 91C585 71 572 63 547 63H513Z',
  'M747 36C799 36 833 73 833 129C833 185 799 222 747 222C694 222 660 185 660 129C660 73 694 36 747 36ZM747 59C713 59 692 86 692 129C692 172 713 199 747 199C780 199 802 172 802 129C802 86 780 59 747 59Z',
  'M890 41H920V218H890Z',
  'M987 218V41H1048C1107 41 1140 73 1140 128C1140 184 1107 218 1048 218ZM1016 195H1046C1089 195 1110 172 1110 129C1110 85 1089 63 1046 63H1016Z',
  'M1198 218V41H1320V63H1228V118H1312V141H1228V195H1322V218Z',
  'M1359 218L1423 41H1460L1522 218H1491L1471 160H1410L1390 218ZM1417 137H1464L1441 65Z',
];
