// Passes folders between the jobs of one workflow run through a private R2 bucket (GitHub's artifact quota is too small).
//   put <name> <dir>    upload a folder        get <name> <dir>    download it
//   link GET|PUT <name>  a link to one file, for model jobs: they never hold the key
import { execFileSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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

export function pack(dir, file) {
    if (!readdirSync(dir).length) throw new Error(`nothing to upload in ${dir}`);
    execFileSync('tar', ['-czf', file, '-C', dir, '.']);
}

// A model job can upload any archive it likes, so only plain files and folders are unpacked.
export function unpack(file, dir) {
    const list = execFileSync('tar', ['-tvzf', file], { encoding: 'utf8', maxBuffer: 1 << 26 });
    if (list.split('\n').some((l) => l && !/^[-d]/.test(l))) throw new Error('refused: the archive holds a link or special file');
    mkdirSync(dir, { recursive: true });
    execFileSync('tar', ['-xzf', file, '-C', dir, '--no-same-owner']);
}

async function send(url, options) {
    const res = await fetch(url, { ...options, signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`R2 answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res;
}

async function main([cmd, a, b]) {
    if (cmd === 'link') return console.log(linkFor(a, b));
    if (!['put', 'get'].includes(cmd) || !b) throw new Error('usage: run-files.js put|get <name> <dir> | link GET|PUT <name>');
    const tmp = mkdtempSync(join(tmpdir(), 'run-files-'));
    const file = join(tmp, 'f.tgz');
    try {
        if (cmd === 'put') {
            pack(b, file);
            await send(linkFor('PUT', a), { method: 'PUT', body: readFileSync(file) });
        } else {
            writeFileSync(file, Buffer.from(await (await send(linkFor('GET', a))).arrayBuffer()));
            unpack(file, b);
        }
    } finally { rmSync(tmp, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
}
