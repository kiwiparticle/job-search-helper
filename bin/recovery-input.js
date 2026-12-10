// Dispatch values also become GitHub step outputs. Reject newlines and shell syntax before doing any work.
export function recoveryInputs(env = process.env) {
    const raw = env.RECOVERY_BATCHES ?? '29';
    if (!/^(?:[0-9]|[12][0-9])$/.test(raw)) throw new Error('Recovery batches must be an integer from 0 to 29');
    const session = env.RECOVERY_SESSION ?? '';
    if (session && !/^[a-zA-Z0-9][a-zA-Z0-9:_.-]{0,199}$/.test(session)) throw new Error('Invalid recovery session');
    const at = env.RECOVERY_AT ?? '';
    if (at && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(at) || !Number.isFinite(Date.parse(at)))) throw new Error('Invalid recovery time');
    const ghRun = env.GITHUB_RUN_ID ?? '';
    if (ghRun && !/^\d{1,20}$/.test(ghRun)) throw new Error('Invalid GitHub run id');
    const model = env.MODEL ?? '';
    if (model && !/^[a-z0-9][a-z0-9-]{0,29}$/.test(model)) throw new Error('Invalid recovery model');
    return { at, session, ghRun, model, batches: Number(raw) };
}
