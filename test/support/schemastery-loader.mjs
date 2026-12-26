/**
 * Test-only resolve hook: makes `@deepseek-ai/schemastery` resolve to a tiny
 * local stub, so the host-half wiring tests run from a checkout without
 * installing the profile's peer dependency.
 */
const stubUrl = new URL("./schemastery-stub.mjs", import.meta.url).href

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "@deepseek-ai/schemastery") {
    return { url: stubUrl, shortCircuit: true }
  }
  return nextResolve(specifier, context)
}
