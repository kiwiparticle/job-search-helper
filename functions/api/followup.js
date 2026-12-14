import { latestFollowUp } from '../../lib/followups.js';

export const onRequestGet = async ({ request, env }) => {
    const id = new URL(request.url).searchParams.get('id') ?? '';
    if (!/^[a-z0-9][a-z0-9-]{0,200}$/.test(id)) return Response.json({ error: 'Bad id.' }, { status: 400 });
    return Response.json({ text: await latestFollowUp(env.DB, id) });
};
