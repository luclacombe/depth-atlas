// ?cli=1 (docs/spec/local.md §9): the page the CLI drives in headless Chrome, one render function over the real
// engine. A stub until unit P2 fills it; it composes its own engine, so main.tsx passes nothing.
export default function CliPage() {
  return <main data-testid="cli-page">Not built yet (M7 unit P2).</main>;
}
