/** Validate the structured report without loading browser tooling in the Worker. */
export function playabilityProblems(proof) {
  if (!proof || typeof proof !== "object" || Array.isArray(proof)) return ["playability_proof is required"];
  const problems = [];
  if (proof.passed !== true) problems.push("passed must be true");
  for (const key of ["broken_images", "console_errors", "page_errors", "desktop_overflow_px"]) {
    if (proof[key] !== 0) problems.push(`${key} must be 0`);
  }
  for (const [key, minimum] of Object.entries({ images_checked: 0, mobile_overflow_px: 0, interactive_checks_passed: 1 })) {
    if (!Number.isSafeInteger(proof[key]) || proof[key] < minimum) problems.push(`${key} must be an integer >= ${minimum}`);
  }
  if (typeof proof.checked_at !== "string" || !Number.isFinite(Date.parse(proof.checked_at))) {
    problems.push("checked_at must be a timestamp");
  }
  return problems;
}
