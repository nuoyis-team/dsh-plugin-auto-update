/**
 * The slice of @deepseek-ai/schemastery's builder the plugin's Config uses:
 * object fields, defaults, and `.volatile()` markers.
 */
function field(kind, tuple) {
  const node = { kind, tuple, defaultValue: undefined, isVolatile: false }
  node.default = (value) => { node.defaultValue = value; return node }
  node.volatile = () => { node.isVolatile = true; return node }
  return node
}

export const z = {
  boolean: () => field("boolean", []),
  number: () => field("number", []),
  string: () => field("string", []),
  array: (item) => field("array", [item]),
  union: (items) => field("union", items),
  const: (value) => field("const", [value]),
  object: (shape) => ({ kind: "object", shape, defaultValue: undefined, default(value) { this.defaultValue = value; return this }, volatile() { return this } }),
}

export default z
