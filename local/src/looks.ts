// What the CLI says about looks, generated from the app's look index (app/src/effects/meta.ts), so a new look,
// param or preset shows up here with no change to the CLI (docs/spec/local.md §9).
import type { LookInfo, Param } from '@/core/effects';
import { FAMILIES, LOOKS } from '@/effects/meta';

/** `looks --json`: the look index as the app has it, every field included. */
export function looksDoc() {
  return { schemaVersion: 1 as const, families: FAMILIES, looks: LOOKS };
}

function describeParam(p: Param): string {
  // a param shown only under another's value says so: setting it alone changes nothing
  const only = (p.when ?? []).flatMap((c) => ('param' in c ? [`${c.param} = ${c.in.join(' or ')}`] : []));
  const when = only.length ? ` (used when ${only.join(' and ')})` : '';
  return describeKind(p) + when;
}

function describeKind(p: Param): string {
  switch (p.kind) {
    case 'number': {
      const unit = p.unit ? ` (${p.unit.long.trim()})` : '';
      return `number ${p.min}..${p.max} step ${p.step}${unit}, default ${p.default}`;
    }
    case 'select':
      return `one of ${p.options.map((o) => o.value).join(', ')}; default ${p.default}`;
    case 'color':
      return `colour #rrggbb, default ${p.default}`;
    case 'boolean':
      return `true or false, default ${p.default}`;
  }
}

const familyLabel = (look: LookInfo) => FAMILIES.find((f) => f.id === look.family)?.label ?? look.family;

/** The look reference every `--help` ends with: looks, their params and presets. */
export function looksReference(): string {
  const lines = [`Looks (${LOOKS.length}), their params and presets:`];
  for (const look of LOOKS) {
    lines.push('', `  ${look.id}: ${look.label} (${familyLabel(look)})`);
    const width = Math.max(...look.params.map((p) => p.id.length));
    for (const p of look.params) lines.push(`    ${p.id.padEnd(width)}  ${p.label}: ${describeParam(p)}`);
    lines.push(`    presets: ${look.presets.map((p) => p.id).join(', ')}`);
  }
  return lines.join('\n');
}

/** `looks` without --json: one line per look. */
export function looksTable(): string {
  const width = Math.max(...LOOKS.map((l) => l.id.length));
  return LOOKS.map(
    (l) =>
      `${l.id.padEnd(width)}  ${l.label} (${familyLabel(l)}); presets: ${l.presets.map((p) => p.id).join(', ')}`,
  ).join('\n');
}
