import { z } from 'zod';
import setup from './ops/setup.mjs';
import clients from './ops/clients.mjs';
import images from './ops/images.mjs';
import decks from './ops/decks.mjs';
import research from './ops/research.mjs';
import google from './ops/google.mjs';
export { summarize } from './ops/shared.mjs';

// The studio's operations, defined once. The MCP server, the CLI (`studio run <op>`) and the
// Workbench all call these, so every interface behaves the same. Model knowledge lives in skills;
// these stay few and general.
// Each area keeps its operations in core/ops/<area>.mjs; this is the one list of them all.

export const OPS = { ...setup, ...clients, ...images, ...decks, ...research, ...google };

/** Validates input with the op's schema, then runs it. */
export async function runOp(name, args = {}) {
  const op = OPS[name];
  if (!op) throw new Error(`Unknown operation "${name}". Known: ${Object.keys(OPS).join(', ')}.`);
  const parsed = z.object(op.input).safeParse(args);
  if (!parsed.success) throw new Error(`Bad input for ${name}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`);
  return op.run(parsed.data);
}
