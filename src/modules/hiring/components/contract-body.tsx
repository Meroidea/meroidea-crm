import { parseContract, splitBlanks } from '@/modules/hiring/contract-format';

/** Text with any detail still to be filled in standing out. */
function Words({ text }: { text: string }) {
  return splitBlanks(text).map((part, index) =>
    index % 2 === 1 ? (
      <mark
        key={index}
        className="rounded bg-warning px-1.5 py-0.5 text-warning-text ring-1 ring-warning-border"
      >
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

/** Renders contract wording from the marks described in contract-format.ts. */
export function ContractBody({ body }: { body: string }) {
  return (
    <div className="space-y-3 text-sm leading-relaxed wrap-anywhere">
      {parseContract(body).map((block, index) => {
        switch (block.kind) {
          case 'title':
            return (
              <h2 key={index} className="pb-1 text-xl font-semibold tracking-tight text-balance">
                {block.text}
              </h2>
            );
          case 'heading':
            return (
              <h3 key={index} className="break-after-avoid pt-4 text-base font-semibold first:pt-0">
                {block.text}
              </h3>
            );
          case 'list':
            return (
              <ul key={index} className="list-disc space-y-1 pl-5 text-foreground/85">
                {block.items.map((item, at) => (
                  <li key={at}>
                    <Words text={item} />
                  </li>
                ))}
              </ul>
            );
          case 'terms':
            return (
              <dl key={index} className="divide-y rounded-lg border">
                {block.rows.map((row, at) => (
                  <div
                    key={at}
                    className="grid break-inside-avoid gap-x-4 px-3 py-2 sm:grid-cols-[11rem_1fr] print:grid-cols-[11rem_1fr]"
                  >
                    <dt className="text-muted-foreground">{row.label}</dt>
                    <dd className="font-medium">
                      <Words text={row.value} />
                    </dd>
                  </div>
                ))}
              </dl>
            );
          default:
            return (
              <p key={index} className="text-foreground/85">
                <Words text={block.text} />
              </p>
            );
        }
      })}
    </div>
  );
}
