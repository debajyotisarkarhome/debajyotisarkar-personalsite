// Pure helper for naming duplicated notes.

// Returns the first of "<base> copy", "<base> copy 2", "<base> copy 3", ...
// that is not already in existingNames. Comparison is case-insensitive.
export function duplicateName(baseName, existingNames) {
  const taken = new Set(existingNames.map((name) => name.toLowerCase()))
  let candidate = `${baseName} copy`
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) {
    candidate = `${baseName} copy ${n}`
  }
  return candidate
}
