// A reading aid only. It never promotes a job, overrides an owner decision or changes a verdict.
export function worthAnotherLook(posting) {
    const fit = posting.fit ?? posting.triage?.fit;
    if (fit >= 3) return true;
    if (posting.filteredBy != null || posting.triage?.keep === false || fit === 1) return false;
    return Object.values(posting.verdicts ?? {}).some((v) => /^near miss/i.test(v));
}
