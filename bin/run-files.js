// Passes folders between the jobs of one workflow run through a private R2 bucket (GitHub's artifact quota is too small).
//   put <name> <dir> [file]   upload a folder, or one file of it
//   get <name> <dir>          download it; get-if does nothing when it was never uploaded
//   link GET|PUT <name>       a link to one file, for model jobs: they never hold the key
//   run-links <searchers> <reviewers>   search.yml's links as JSON; a job with them in LINKS can `get` without the key
import { execFileSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const hmac = (key, text) => createHmac('sha256', key).update(text).digest();

// AWS signature v4 in the query string, which R2 accepts with region "auto". `path` must need no escaping.
export function presign({ method, host, path, keyId, secret, expires, region = 'auto', now = new Date() }) {
    const at = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
    const scope = `${at.slice(0, 8)}/${region}/s3/aws4_request`;
    const query = Object.entries({
        'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${keyId}/${scope}`, 'X-Amz-Date': at,
        'X-Amz-Expires': expires, 'X-Amz-SignedHeaders': 'host',
    }).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    const request = [method, path, query, `host:${host}`, '', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
    const toSign = ['AWS4-HMAC-SHA256', at, scope, createHash('sha256').update(request).digest('hex')].join('\n');
    const key = scope.split('/').reduce(hmac, `AWS4${secret}`);
    return `https://${host}${path}?${query}&X-Amz-Signature=${hmac(key, toSign).toString('hex')}`;
}

export function linkFor(method, name, env = process.env, now) {
    if (env.LINKS) {
        const link = JSON.parse(env.LINKS)[`${method} ${name}`];
        if (!link) throw new Error(`no link for ${method} ${name}`);
        return link;
    }
    const names = ['CLOUDFLARE_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'GITHUB_RUN_ID'];
    const missing = names.filter((n) => !env[n]);
    if (missing.length) throw new Error(`Missing environment variable(s): ${missing.join(', ')}`);
    if (!['GET', 'PUT'].includes(method)) throw new Error(`bad method: ${method}`);
    if (!/^[\w-][\w.-]*$/.test(name ?? '')) throw new Error(`bad name: ${name}`);
    return presign({
        method, host: `${env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`, path: `/${env.R2_BUCKET}/${env.GITHUB_RUN_ID}/${name}.tgz`,
        keyId: env.R2_ACCESS_KEY_ID, secret: env.R2_SECRET_ACCESS_KEY, expires: 86400, now, // a day: a model job can wait hours for a runner
    });
}

export function runLinks(searchers, reviewers, env = process.env) {
    const outs = searchers.map((m) => `out-${m}`);
    const wanted = [['GET', 'in'], ...outs.map((n) => ['PUT', n]), ...(reviewers.length ? outs.map((n) => ['GET', n]) : []), ...reviewers.map((m) => ['PUT', `review-${m}`])];
    return Object.fromEntries(wanted.map(([method, name]) => [`${method} ${name}`, linkFor(method, name, env)]));
}

export function pack(dir, file, only = '.') {
    if (!readdirSync(dir).length) throw new Error(`nothing to upload in ${dir}`);
    execFileSync('tar', ['-czf', file, '-C', dir, only]);
}

// A model job can upload any archive it likes, so only plain files and folders are unpacked.
export function unpack(file, dir) {
    const list = execFileSync('tar', ['-tvzf', file], { encoding: 'utf8', maxBuffer: 1 << 26 });
    if (list.split('\n').some((l) => l && !/^[-d]/.test(l))) throw new Error('refused: the archive holds a link or special file');
    mkdirSync(dir, { recursive: true });
    execFileSync('tar', ['-xzf', file, '-C', dir, '--no-same-owner']);
}

export async function send(url, options, { fetchImpl = fetch, wait = 2000 } = {}) {
    for (let left = 2; ; left--) {
        let res, error;
        try { res = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(120_000) }); } catch (e) { error = e; }
        if (res?.ok || res?.status === 404) return res;
        if (!left || (res && res.status < 500 && res.status !== 429)) throw error ?? new Error(`R2 answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
        await new Promise((r) => setTimeout(r, wait));
    }
}

async function main([cmd, a, b, only]) {
    if (cmd === 'link') return console.log(linkFor(a, b));
    if (cmd === 'run-links') return console.log(JSON.stringify(runLinks(JSON.parse(a), JSON.parse(b))));
    if (!['put', 'get', 'get-if'].includes(cmd) || !b) throw new Error('usage: run-files.js put|get|get-if <name> <dir> | link GET|PUT <name> | run-links <searchers> <reviewers>');
    const tmp = mkdtempSync(join(tmpdir(), 'run-files-'));
    const file = join(tmp, 'f.tgz');
    try {
        if (cmd === 'put') pack(b, file, only);
        const res = await (cmd === 'put' ? send(linkFor('PUT', a), { method: 'PUT', body: readFileSync(file) }) : send(linkFor('GET', a)));
        if (res.status === 404) {
            if (cmd === 'get-if') return console.log(`${a}: not there`);
            throw new Error(`R2 has no ${cmd === 'put' ? 'such bucket' : `${a} for this run (files last a day)`}`);
        }
        if (cmd === 'put') return;
        writeFileSync(file, new Uint8Array(await res.arrayBuffer()));
        unpack(file, b);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
    main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
}
