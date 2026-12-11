// The usage strip's rows (bin/usage.js writes them).
export const onRequestGet = async ({ env }) => {
    const { results } = await env.DB.prepare('SELECT data FROM usage').all();
    return Response.json(results.map((r) => JSON.parse(r.data)));
};
