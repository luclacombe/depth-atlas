// Contract (docs/spec/README.md §3, M5: docs/spec/engine.md §6.2). Changing it needs a note in the PR and a spec
// update.
import type { SubjectMode } from './engine';
import type { FieldGroup } from './renderer';

export type ParamValue = number | string | boolean;

/**
 * A look id: what the user picks and what a URL names. A string, not a union, because looks arrive over several
 * PRs; ids from outside (URL, CLI) are checked with `isLookId` (effects/meta.ts), completeness by meta.test.ts.
 */
export type LookId = string;
export type FamilyId = string;

/** A label that groups looks for navigation. FAMILIES (effects/meta.ts) lists them in display order. */
export interface Family {
  id: FamilyId;
  label: string;
}

/**
 * One condition of `when`: another (select) param has one of these values, or (M5) the subject mode is one of
 * these (params that only change the area outside the subject do nothing in scene mode, so they hide there).
 */
export type Condition = { param: string; in: string[] } | { subject: SubjectMode[] };

/** A number's unit, appended as is to its readout: short ' px' / '°', long (screen readers) ' pixels' / ' degrees'. */
export interface Unit {
  short: string;
  long: string;
}

interface ParamBase {
  id: string;
  label: string;
  // M3: a list, shown/used only when every condition holds (e.g. style is classic or radial, and ink is ramp).
  // Always an array (never a single condition) so code reading it has one shape to handle.
  when?: Condition[];
  /** M8: one sentence the UI shows as a tooltip. */
  hint?: string;
  /** M8: the maths symbol shown next to the label, e.g. 'λ' or 'K_s' (`_x` is a subscript). */
  symbol?: string;
}

export type Param = ParamBase &
  (
    | { kind: 'number'; min: number; max: number; step: number; default: number; unit?: Unit }
    | { kind: 'color'; default: string } // '#rrggbb'
    // M5: `palette` marks options that are PALETTES ids, so the UI can draw swatches instead of words.
    | { kind: 'select'; options: { value: string; label: string }[]; default: string; palette?: true }
    | { kind: 'boolean'; default: boolean }
  );

export interface Preset {
  id: string;
  label: string;
  params: Record<string, ParamValue>;
} // only what differs from the defaults

/** Metadata only: what the UI, the engine and the CLI need to know about a look. Pure data, DOM-free. */
export interface LookInfo {
  id: LookId;
  label: string;
  family: FamilyId;
  /** Field groups beyond the base set ([] for most looks). Static: never depends on params (engine.md §1). */
  fields: FieldGroup[];
  /** Param ids in priority order; the UI shows the first few that are visible (`when`), how many is its call. */
  main: string[];
  params: Param[]; // Param.default = the default look (the only source of defaults)
  presets: Preset[]; // >= 2; presets[0] is the default look, with params {}
  /** M8: one or two display lines of the look's maths (Unicode, `_x` is a subscript). Display text, not code. */
  formula?: string[];
}

/** @deprecated M5 transition only, removed in M8 when the UI moves to the engine. */
export type EffectInfo = LookInfo;
/** @deprecated M5 transition only, removed in M8 when the UI moves to the engine. */
export type EffectId = LookId;
