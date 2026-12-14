import { companyKey } from './keys.js';

// The general thread: questions about the search as a whole, asked from the page's Ask view. No company key is empty, so it can't collide.
export const GENERAL = '*';

export const threadPath = (company) => `asks/${company === GENERAL ? '_general' : companyKey(company)}.json`;

export const contextMessages = (thread) => (thread?.messages ?? []).slice(-20);

const FAILED = {
    limit: 'Didn\'t answer: hit its subscription usage limit. Ask again after it resets.',
    auth: 'Didn\'t answer: its login expired. Log in again on your PC, then ask again.',
    failed: 'Didn\'t answer: the job failed. Ask again, or check it on GitHub.',
};

// One model's reply: text only. Its proposal (if any) lives on the company record in D1, not in the thread.
function buildReply({ model, answer, status = 'ok' }, at) {
    const reply = { by: model, at };
    if (answer?.trim()) {
        reply.text = answer.trim();
    } else {
        reply.text = FAILED[status] ?? FAILED.failed;
        reply.failed = true;
    }
    return reply;
}

// Adds one question and each model's reply to it. A message already there with the same author and `at`
// is skipped, so redoing a finish never doubles it.
// `about` names the job the question was asked about, if any.
export function appendAskMany(thread, { question, replies, at, about }) {
    const have = new Set(thread.messages.map((m) => `${m.by}|${m.at}`));
    const messages = [{ by: 'owner', text: question, at, ...(about && { about }) }, ...replies.map((r) => buildReply(r, at))].filter((m) => !have.has(`${m.by}|${m.at}`));
    return { ...thread, messages: [...thread.messages, ...messages] };
}
