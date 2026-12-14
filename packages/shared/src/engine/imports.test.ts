import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

/** Relative value imports (not `import type`) of a source file, resolved to absolute .ts paths. */
function valueImports(file: string): string[] {
  const src = readFileSync(file, 'utf8');
  const out: string[] = [];
  for (const m of src.matchAll(/^import\s+(?!type\b)[^;]*?from\s+'(\.[^']+)';/gms)) out.push(resolve(dirname(file), `${m[1]}.ts`));
  return out;
}

/** Every module reachable from `start` through relative value imports. */
function reachable(start: string): Set<string> {
  const seen = new Set<string>();
  const todo = [...valueImports(start)];
  while (todo.length > 0) {
    const f = todo.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    todo.push(...valueImports(f));
  }
  return seen;
}

describe('module graph', () => {
  it('rules.ts does not pull in the knights roll/pending graph (no rules → setup → roll → build → rules cycle)', () => {
    const deps = reachable(resolve(here, 'rules.ts'));
    for (const m of ['knights/setup.ts', 'knights/roll.ts', 'knights/pending.ts', 'build.ts']) expect(deps.has(resolve(here, m)), m).toBe(false);
  });
});
