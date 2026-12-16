import {
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  Presentation,
  type LucideIcon,
} from 'lucide-react';

import { cn } from '@/lib/utils';

type Kind = 'word' | 'excel' | 'powerpoint' | 'pdf' | 'image' | 'other';

const KINDS: Record<Kind, { icon: LucideIcon; label: string; className: string }> = {
  word: { icon: FileText, label: 'Word', className: 'bg-file-word/12 text-file-word' },
  excel: { icon: FileSpreadsheet, label: 'Excel', className: 'bg-file-excel/12 text-file-excel' },
  powerpoint: {
    icon: Presentation,
    label: 'PowerPoint',
    className: 'bg-file-powerpoint/12 text-file-powerpoint',
  },
  pdf: { icon: FileText, label: 'PDF', className: 'bg-file-pdf/12 text-file-pdf' },
  image: { icon: FileImage, label: 'Image', className: 'bg-file-image/12 text-file-image' },
  other: { icon: File, label: 'File', className: 'bg-muted text-muted-foreground' },
};

const BY_EXTENSION: Record<string, Kind> = {
  docx: 'word',
  doc: 'word',
  xlsx: 'excel',
  xls: 'excel',
  csv: 'excel',
  pptx: 'powerpoint',
  ppt: 'powerpoint',
  pdf: 'pdf',
  jpg: 'image',
  jpeg: 'image',
  png: 'image',
  webp: 'image',
  heic: 'image',
  gif: 'image',
};

/** The lower-case extension of a file name or a bare extension ("Report.PDF" and "pdf" alike). */
function extensionOf(value: string): string {
  const trimmed = value.trim().toLowerCase();
  const dot = trimmed.lastIndexOf('.');
  return dot === -1 ? trimmed : trimmed.slice(dot + 1);
}

export function fileTypeLabel(value: string): string {
  return KINDS[BY_EXTENSION[extensionOf(value)] ?? 'other'].label;
}

/**
 * A small sign of what kind of file something is: a tinted tile with the type's icon and its
 * extension, so a Word file, a spreadsheet, a deck and a PDF can be told apart at a glance.
 */
export function FileTypeIcon({
  extension,
  size = 'md',
  className,
}: {
  /** A bare extension ("docx") or a whole file name ("Offer.docx"). */
  extension: string;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}) {
  const ext = extensionOf(extension);
  const kind = KINDS[BY_EXTENSION[ext] ?? 'other'];
  const Icon = kind.icon;
  const tag = ext && ext.length <= 4 ? ext.toUpperCase() : null;
  if (size === 'xs') {
    return (
      <span
        title={kind.label}
        className={cn(
          'inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-px text-[0.625rem] leading-none font-semibold',
          kind.className,
          className,
        )}
      >
        <Icon aria-hidden className="size-3" />
        {tag ?? kind.label}
        <span className="sr-only"> file</span>
      </span>
    );
  }
  return (
    <span
      title={kind.label}
      className={cn(
        'relative flex shrink-0 items-center justify-center rounded-lg',
        size === 'sm' ? 'size-7' : 'size-10',
        kind.className,
        className,
      )}
    >
      <Icon aria-hidden className={size === 'sm' ? 'size-4' : 'size-5'} />
      {tag && size === 'md' && (
        <span
          aria-hidden
          className="absolute -right-1.5 -bottom-1 rounded bg-card px-1 text-[0.5625rem] leading-[0.875rem] font-bold tracking-wide shadow-xs ring-1 ring-current/25"
        >
          {tag}
        </span>
      )}
      <span className="sr-only">{kind.label} file</span>
    </span>
  );
}
