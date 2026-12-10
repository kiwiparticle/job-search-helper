// Recovery has no search report file. Prefer its saved assessment only until a newer full review arrives.
export function recoveredWriteUp(posting, report) {
    const review = posting?.recovery?.review;
    if (posting?.recovery?.state !== 'recovered' || !review?.by || !review.at) return null;
    if (Date.parse(report?.finishedAt) >= Date.parse(review.at)) return null;
    return { key: posting.leadKey, role: posting.role, url: posting.url, overview: review.overview,
        foundBy: review.by, reviewed: true, questions: review.questions ?? [],
        opinions: { [review.by]: { verdict: review.verdict, note: review.note || posting.recovery.reason,
            checks: review.checks ?? [], assessment: review.assessment } } };
}
