/**
 * Whether a message from a business's own mailbox may be trusted to come from its From address
 * (ADR-117), from the Authentication-Results header its receiving server added (RFC 8601).
 *
 * Only the topmost header counts: the receiving server adds its own on top, and anything below
 * it could have been written by the sender. Trusted when DMARC passed for the From domain, or
 * DKIM passed with a signing domain aligned to it (the same domain or a parent of it).
 */
export function senderVerified(authenticationResults: string[], fromAddress: string): boolean {
  const top = authenticationResults[0];
  const fromDomain = fromAddress.split('@')[1]?.trim().toLowerCase();
  if (!top || !fromDomain) return false;
  // Comments in parentheses carry no results; drop them before reading.
  const text = top.replace(/\([^)]*\)/g, ' ').toLowerCase();
  const clauses = text.split(';').map((clause) => clause.trim());
  // A bare top-level domain ("com") never counts as a parent.
  const aligned = (domain: string | undefined) =>
    Boolean(domain?.includes('.')) && (fromDomain === domain || fromDomain.endsWith(`.${domain}`));
  for (const clause of clauses) {
    const method = /^(dmarc|dkim)\s*=\s*([a-z]+)/.exec(clause);
    if (!method || method[2] !== 'pass') continue;
    if (method[1] === 'dmarc') {
      const domain = /header\.from\s*=\s*([a-z0-9.-]+)/.exec(clause)?.[1];
      if (domain === fromDomain) return true;
    } else {
      const domain =
        /header\.d\s*=\s*([a-z0-9.-]+)/.exec(clause)?.[1] ??
        /header\.i\s*=\s*[^@\s]*@([a-z0-9.-]+)/.exec(clause)?.[1];
      if (aligned(domain)) return true;
    }
  }
  return false;
}
