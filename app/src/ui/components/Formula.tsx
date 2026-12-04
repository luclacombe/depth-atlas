// Formula text (engine.md §6.2: Unicode, `_x` a subscript) in STIX Two italic, the way the inspector and the param
// rows show the maths (ui.md §2.4).
import { formulaRuns } from '@/ui/look';
import { cn } from '@/ui/lib/utils';

export function MathText({ text, className }: { text: string; className?: string }) {
  return (
    <span className={cn('formula', className)}>
      {formulaRuns(text).map((r, i) =>
        r.kind === 'sub' ? (
          <sub key={i}>{r.text}</sub>
        ) : r.kind === 'sup' ? (
          <sup key={i}>{r.text}</sup>
        ) : (
          <span key={i}>{r.text}</span>
        ),
      )}
    </span>
  );
}

/** A look's one or two formula lines; nothing when the look has none. */
export function Formula({ lines, className, id }: { lines?: string[]; className?: string; id?: string }) {
  if (!lines?.length) return null;
  return (
    <div
      id={id}
      className={cn('flex flex-col gap-0.5 text-[17px] leading-snug', className)}
      data-testid="formula"
    >
      {lines.map((l) => (
        <MathText key={l} text={l} className="break-words" />
      ))}
    </div>
  );
}
