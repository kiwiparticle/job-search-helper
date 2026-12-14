import { getKitFile } from '../../lib/kits.js';

// Same hardening as handleData: kit files are model-written and must never render as a page here.
const SAFE = { 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'", 'cache-control': 'no-store' };
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export const onRequestGet = async ({ request, env }) => {
    const q = new URL(request.url).searchParams;
    const key = q.get('key') ?? '', name = q.get('name') ?? '';
    if (!/^[a-z0-9][a-z0-9-]{0,150}$/.test(key) || !/^[a-z0-9][a-z0-9.-]{0,80}$/.test(name)) return Response.json({ error: 'Bad key or name.' }, { status: 400 });
    const f = await getKitFile(env.DB, key, name);
    if (!f) return Response.json({ error: 'No such file.' }, { status: 404 });
    if (f.bytes) return new Response(f.bytes, { headers: { ...SAFE, 'content-type': DOCX, 'content-disposition': `attachment; filename="${name}"` } });
    return new Response(f.body, { headers: { ...SAFE, 'content-type': name.endsWith('.json') ? 'application/json' : 'text/markdown; charset=utf-8' } });
};
