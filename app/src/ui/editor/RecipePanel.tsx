// The recipe panel (docs/spec/ui.md §2.7): everything needed to redraw the image on any photo, never the photo, in
// four forms (json, link, code, cli). Copy, Paste (any of the four forms), and Save under a name (localStorage).
// Loaded on first use: the first screen does not need it.
import { useId, useState } from 'react';
import type { Recipe } from '@/core/recipe';
import { Button } from '@/ui/components/ui/button';
import { cn } from '@/ui/lib/utils';
import { recipeForms, recipeFromText } from '@/ui/recipe';

const FORMS = ['json', 'link', 'code', 'cli'] as const;
type Form = (typeof FORMS)[number];

interface Props {
  recipe: Recipe;
  /** The page's address without the hash. */
  base: string;
  onApply: (r: Recipe) => void;
  /** Undefined where storage fails (private mode): Save is hidden. */
  onSave?: (name: string) => void;
}

export default function RecipePanel({ recipe, base, onApply, onSave }: Props) {
  const [form, setForm] = useState<Form>('json');
  const [note, setNote] = useState('');
  const [pasting, setPasting] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [name, setName] = useState('');
  const panelId = useId();
  const forms = recipeForms(recipe, base);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(forms[form]);
      setNote(form === 'link' ? 'Link copied. It holds the recipe, never the photo.' : `Copied the ${form}.`);
    } catch {
      setNote('Could not copy: select the text and copy it.');
    }
  };
  const paste = async () => {
    let text = '';
    try {
      text = await navigator.clipboard.readText();
    } catch {
      // no clipboard permission: the user pastes into the field
    }
    setProblems([]);
    setPasting(text);
  };
  const apply = () => {
    const { recipe: r, problems: ps } = recipeFromText(pasting ?? '');
    if (r && !ps.length) {
      onApply(r);
      setPasting(null);
      setNote('Recipe applied.');
    } else setProblems(ps.length ? ps : ['not a recipe']);
  };

  return (
    <section aria-labelledby={`${panelId}-h`} className="flex flex-col gap-3" data-testid="recipe-panel">
      <div className="flex items-end gap-0.5 border-b">
        <h2 id={`${panelId}-h`} className="mr-auto self-center font-medium">
          Recipe
        </h2>
        <div role="tablist" aria-label="Recipe format" className="flex">
          {FORMS.map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={f === form}
              aria-controls={panelId}
              tabIndex={f === form ? 0 : -1}
              onClick={() => setForm(f)}
              onKeyDown={(e) => {
                const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
                if (!step) return;
                const next = FORMS[(FORMS.indexOf(form) + step + FORMS.length) % FORMS.length];
                setForm(next);
                (
                  e.currentTarget.parentElement?.querySelector(`[data-form="${next}"]`) as HTMLElement | null
                )?.focus();
              }}
              data-form={f}
              className={cn(
                'h-8 border-b-2 px-2 font-mono text-xs',
                f === form
                  ? 'border-(--hi) text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {f}
            </button>
          ))}
        </div>
      </div>
      <pre
        id={panelId}
        role="tabpanel"
        tabIndex={0}
        data-testid="recipe-text"
        className="max-h-72 overflow-auto rounded-[4px] border bg-(--panel) p-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap"
      >
        {forms[form]}
      </pre>
      <div className="flex flex-wrap gap-1.5">
        <Button variant="outline" size="sm" onClick={copy}>
          Copy
        </Button>
        <Button variant="outline" size="sm" onClick={paste}>
          Paste
        </Button>
      </div>
      {pasting !== null && (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            A recipe: JSON, a link or a code
            <textarea
              value={pasting}
              onChange={(e) => setPasting(e.target.value)}
              rows={4}
              className="rounded-[3px] border bg-transparent p-2 font-mono text-xs text-foreground"
            />
          </label>
          {problems.length > 0 && (
            <ul role="alert" className="list-disc pl-4 font-mono text-[11px] text-destructive">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          <div className="flex gap-1.5">
            <Button size="sm" onClick={apply}>
              Apply
            </Button>
            <Button variant="outline" size="sm" onClick={() => setPasting(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {onSave && (
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            onSave(name.trim());
            setNote(`Saved as ${name.trim()}.`);
            setName('');
          }}
        >
          <input
            aria-label="Name of the saved recipe"
            placeholder="Name"
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            className="h-8 min-w-0 flex-1 rounded-[3px] border bg-transparent px-2 text-xs"
          />
          <Button variant="outline" size="sm" type="submit" disabled={!name.trim()}>
            Save
          </Button>
        </form>
      )}
      <p role="status" className="min-h-4 text-xs text-muted-foreground">
        {note}
      </p>
    </section>
  );
}
