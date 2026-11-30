// Contract (docs/spec/README.md §3). Changing it after M1 needs a note in the PR and a spec update.

export type ParamValue = number | string | boolean;

/** One condition of `when`: another (select) param has one of these values. */
export interface Condition {
  param: string;
  in: string[];
}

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
}

export type Param = ParamBase &
  (
    | { kind: 'number'; min: number; max: number; step: number; default: number; unit?: Unit }
    | { kind: 'color'; default: string } // '#rrggbb'
    | { kind: 'select'; options: { value: string; label: string }[]; default: string }
    | { kind: 'boolean'; default: boolean }
  );

export interface Preset {
  id: string;
  label: string;
  params: Record<string, ParamValue>;
} // only what differs from the defaults

export interface EffectInfo {
  // metadata only: what the UI needs to build controls
  id: 'depth' | 'moire' | 'bands' | 'topo';
  label: string;
  params: Param[]; // Param.default = the default look (the only source of defaults)
  presets: Preset[]; // presets[0] is the default look, with params {}
}
