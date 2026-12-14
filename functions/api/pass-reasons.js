export const onRequestGet = async ({ env }) => {
    const { results } = await env.DB.prepare('SELECT posting_id, reason FROM pass_reasons').all();
    return Response.json(Object.fromEntries(results.map((r) => [r.posting_id, r.reason])));
};
