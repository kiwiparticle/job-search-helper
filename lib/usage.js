// What is left on each model plan, read without running a model (bin/usage.js).
// Every parser returns windows [{ name, left, resetsAt }]: `left` is a whole percent 0-100, `resetsAt` ISO or null.
// A window whose reset has passed is full again, so it reads 100.

export const PLANS = [
    { plan: 'claude', label: 'Claude' },
    { plan: 'codex', label: 'Codex' },
    { plan: 'gemini', label: 'Gemini' },
    { plan: 'glm', label: 'GLM' },
];

// Which plans the enabled registry models use, in PLANS order.
export function plansOf(registry) {
    const on = registry.models.filter((m) => m.enabled !== false);
    const used = new Set(on.map((m) => m.runner === 'agy' ? 'gemini' : m.runner === 'opencode' ? (m.model?.startsWith('zai-coding-plan/') ? 'glm' : null) : m.runner));
    return PLANS.filter((p) => used.has(p.plan));
}

const pct = (n) => (Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : null);
const window = (name, left, resetsAt, now) => {
    const at = resetsAt && Number.isFinite(Date.parse(resetsAt)) ? new Date(resetsAt).toISOString() : null;
    return { name, left: at && Date.parse(at) <= now ? 100 : left, resetsAt: at };
};
const valid = (ws) => (ws.length && ws.every((w) => w.left !== null) ? ws : null);

// Offset of a time zone from UTC at instant t, in ms.
function zoneOffset(t, timeZone) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
        .formatToParts(new Date(t)).map((p) => [p.type, Number(p.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(t / 1000) * 1000;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// "Dec 12, 9am" or "1:10pm" (today) in `timeZone` -> ISO. A date already past by a day means next year.
export function claudeReset(text, timeZone, now) {
    const m = /^(?:([A-Za-z]{3})\w*\s+(\d{1,2}),?\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i.exec(text.trim());
    if (!m) return null;
    try {
        const today = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(now)).map((p) => [p.type, Number(p.value)]));
        const month = m[1] ? MONTHS.indexOf(m[1].toLowerCase()) : today.month - 1;
        if (month < 0) return null;
        const day = m[2] ? Number(m[2]) : today.day;
        const hour = (Number(m[3]) % 12) + (m[5].toLowerCase() === 'pm' ? 12 : 0);
        const at = (year) => {
            const wall = Date.UTC(year, month, day, hour, Number(m[4] ?? 0));
            let t = wall - zoneOffset(wall, timeZone);
            t = wall - zoneOffset(t, timeZone); // second pass settles a DST edge
            return t;
        };
        let t = at(today.year);
        if (!m[1] && t < now - 43200000) t += 86400000; // "1:10am" read at 11pm is tomorrow's, "9am" read at 9:05 just passed
        if (t < now - 86400000) t = at(today.year + 1);
        return new Date(t).toISOString();
    } catch { return null; } // an unknown time zone
}

// `claude -p "/usage"`: "Current session: 27% used · resets Dec 11, 1:10pm (America/New_York)" and "Current week (all models): …".
export function parseClaude(text, now) {
    const read = (label, name) => {
        const m = new RegExp(`^\\s*${label}:\\s*(\\d+)% used(?:\\s*·\\s*resets\\s+(.+?)\\s*\\(([^)]+)\\))?`, 'm').exec(text);
        return m && window(name, pct(100 - Number(m[1])), m[2] ? claudeReset(m[2], m[3], now) : null, now);
    };
    return valid([read('Current session', '5 h'), read('Current week \\(all models\\)', 'week')].filter(Boolean));
}

const windowName = (minutes) => (minutes === 10080 ? 'week' : minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`);

// A Codex session log (JSON Lines): the last token_count event's `rate_limits`.
export function parseCodex(text, now) {
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i].includes('"rate_limits"')) continue;
        let limits;
        try { limits = JSON.parse(lines[i]).payload?.rate_limits; } catch { continue; }
        if (!limits) continue;
        const ws = [limits.primary, limits.secondary].filter((w) => w && Number.isFinite(w.window_minutes))
            .map((w) => window(windowName(w.window_minutes), pct(100 - w.used_percent), Number.isFinite(w.resets_at) ? new Date(w.resets_at * 1000).toISOString() : null, now));
        return valid(ws);
    }
    return null;
}

// `agy usage`: tab-separated "Gemini Models\tWeekly Limit Remaining\t92%\t2026-12-17T12:48:01Z".
export function parseAgy(text, now) {
    const names = { 'Five Hour Limit Remaining': '5 h', 'Weekly Limit Remaining': 'week' };
    const ws = text.split('\n').map((l) => l.split('\t')).filter(([group, kind]) => group === 'Gemini Models' && names[kind])
        .map(([, kind, left, resets]) => window(names[kind], pct(parseFloat(left)), resets || null, now));
    return valid(ws.sort((a, b) => (a.name === 'week') - (b.name === 'week')));
}

// Z.ai's quota reply: data.limits[] with `unit` (3 hours, 6 weeks), `number`, `percentage` used, `nextResetTime` in ms.
export function parseZai(body, now) {
    const units = { 3: (n) => `${n} h`, 6: (n) => (n === 1 ? 'week' : `${n} weeks`) };
    const ws = (body?.data?.limits ?? []).filter((l) => units[l.unit] && Number.isFinite(l.number))
        .map((l) => window(units[l.unit](l.number), pct(100 - l.percentage), Number.isFinite(l.nextResetTime) ? new Date(l.nextResetTime).toISOString() : null, now));
    return valid(ws);
}
