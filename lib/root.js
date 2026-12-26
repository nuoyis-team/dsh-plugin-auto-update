/**
 * Root-context lookup that works on strict Cordis contexts.
 *
 * A Cordis context is a proxy: reading a name that is not an injected service
 * throws `cannot get property "<name>" without inject`. The root context is
 * therefore not reached through `ctx.root` — Cordis 4 exposes it under the
 * global symbol `Symbol.for("cordis.root")` (`Context.root`), inherited by
 * every child context. Reading that symbol never needs an injection.
 */

/** Global symbol holding the application's root context (`Context.root`). */
export const ROOT = Symbol.for("cordis.root")

/**
 * The root context whose events a plugin may listen to across sibling rows.
 * Falls back to the given context for runtimes without the root symbol (and
 * for plain test doubles).
 * @param {object} ctx a Cordis context or a compatible test double.
 */
export function rootContextOf(ctx) {
  return ctx?.[ROOT] ?? ctx
}
