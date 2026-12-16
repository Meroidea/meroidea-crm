/** How every refused file is explained, shared by the scanner and the upload screens. */
export const BLOCKED_PREFIX = 'This file was blocked for your safety: ';
export const BLOCKED_ADVICE =
  'Remove that and upload it again, or ask the sender for a clean copy.';

export type UploadProblem = {
  /** True when the scanner found something dangerous, as opposed to a size, type or network problem. */
  blocked: boolean;
  /** One sentence saying why, starting with a capital letter. */
  reason: string;
  /** What the person can do about it, when there is something. */
  advice: string | null;
};

/** Turns a refusal message from the server (or the browser's own checks) into its parts. */
export function describeUploadProblem(message: string): UploadProblem {
  if (message.startsWith(BLOCKED_PREFIX)) {
    const rest = message.slice(BLOCKED_PREFIX.length);
    const cut = rest.indexOf(`. ${BLOCKED_ADVICE}`);
    const reason = cut === -1 ? rest : rest.slice(0, cut);
    return { blocked: true, reason: `${capitalise(reason)}.`, advice: BLOCKED_ADVICE };
  }
  return { blocked: false, reason: message, advice: null };
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
