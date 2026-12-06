// Writes app/src/lib/permissions.generated.ts from the Cedar policies, so the UI
// shows exactly the pages the policy allows. Run by `npm run build`; the test
// suite fails if the committed file is stale.
import { writeFileSync } from 'node:fs';
import { APP_ACTIONS, pageMatrix, validatePolicies } from './cedar.mjs';

export const OUT = new URL('../app/src/lib/permissions.generated.ts', import.meta.url);

export function render() {
  const problems = validatePolicies();
  if (problems.length) throw new Error(`policies/ does not validate:\n${problems.join('\n')}`);
  const matrix = pageMatrix();
  return `// Generated from policies/policies.cedar by scripts/gen-permissions.mjs. Do not edit.

export type PageAction =
${APP_ACTIONS.map((a) => `  | '${a}'`).join('\n')};

export type AccessKind = ${Object.keys(matrix).map((k) => `'${k}'`).join(' | ')};

export const PAGE_PERMISSIONS: Record<AccessKind, readonly PageAction[]> = ${JSON.stringify(matrix, null, 2)
    .replace(/"/g, "'").replace(/'(\w+)':/g, '$1:').replace(/\]\n/g, '],\n')};
`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  writeFileSync(OUT, render());
  console.log('wrote', OUT.pathname);
}
