import { getKit } from '../../lib/kits.js';

export const onRequestGet = async ({ request, env }) => {
    const key = new URL(request.url).searchParams.get('key') ?? '';
    if (!/^[a-z0-9][a-z0-9-]{0,150}$/.test(key)) return Response.json({ error: 'Bad key.' }, { status: 400 });
    const kit = await getKit(env.DB, key);
    return kit ? Response.json(kit) : Response.json({ error: 'No such kit.' }, { status: 404 });
};
