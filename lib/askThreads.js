// Ask threads in D1: an `ask_threads` row per thread and an `ask_messages` row per message.
import { companyKey } from './keys.js';
import { GENERAL } from './ask.js';

export const threadKey = (company) => (company === GENERAL ? '_general' : companyKey(company));

const messageOf = ({ by, at, text, extra }) => ({ by, at, text, ...(extra && JSON.parse(extra)) });

async function readThread(db, thread, company) {
    const head = await db.prepare('SELECT company FROM ask_threads WHERE thread = ?').bind(thread).first();
    const { results } = await db.prepare('SELECT by, at, text, extra FROM ask_messages WHERE thread = ? ORDER BY n').bind(thread).all();
    return { company: head?.company ?? company, messages: results.map(messageOf) };
}

export const loadThread = (db, company) => readThread(db, threadKey(company), company);

// UNIQUE(thread, by, at) makes a rerun of the same finish add nothing.
export async function appendMessages(db, company, messages, { thread = threadKey(company) } = {}) {
    const stmts = [db.prepare('INSERT OR IGNORE INTO ask_threads (thread, company) VALUES (?, ?)').bind(thread, company)];
    for (const { by, at, text, ...rest } of messages) {
        stmts.push(db.prepare('INSERT OR IGNORE INTO ask_messages (thread, n, by, at, text, extra) VALUES (?, (SELECT COALESCE(MAX(n),0)+1 FROM ask_messages WHERE thread = ?), ?, ?, ?, ?)')
            .bind(thread, thread, by, at, text, Object.keys(rest).length ? JSON.stringify(rest) : null));
    }
    await db.batch(stmts);
}

export async function exportThreads(db, dir) {
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    mkdirSync(dir, { recursive: true });
    const { results } = await db.prepare('SELECT thread, company FROM ask_threads').all();
    for (const { thread, company } of results) {
        writeFileSync(join(dir, `${thread}.json`), JSON.stringify(await readThread(db, thread, company), null, 2) + '\n');
    }
}
