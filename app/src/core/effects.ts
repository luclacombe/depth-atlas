// Contract (docs/spec/README.md §3). Changing it after M1 needs a note in the PR and a spec update.

export type ParamValue = number | string | boolean;

interface ParamBase {
  id: string;
  label: string;
  when?: { param: string; in: string[] }; // shown/used only when another param (e.g. style) has one of these values
}

export type Param = ParamBase &
  (
    | { kind: 'number'; min: number; max: number; step: number; default: number }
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
