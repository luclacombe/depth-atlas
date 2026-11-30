// ?dev=looks (docs/spec/engine.md §5.1): the test bench for every look, built on the engine. A stub until unit U5
// fills it; it composes its own engine (createEngine with signals, store and renderer), so main.tsx passes nothing.
export default function LooksDev() {
  return (
    <main data-testid="looks-dev">
      <h1>Looks</h1>
      <p>Not built yet (M5 unit U5).</p>
    </main>
  );
}
