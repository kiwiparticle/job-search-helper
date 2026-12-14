import { listKits } from '../../lib/kits.js';

export const onRequestGet = async ({ request, env }) => {
    const company = new URL(request.url).searchParams.get('company');
    return Response.json(await listKits(env.DB, company === null ? {} : { companyKey: company }));
};
