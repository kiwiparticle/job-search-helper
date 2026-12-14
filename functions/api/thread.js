import { handleThread } from '../lib/handlers.js';

export const onRequestGet = ({ request, env }) =>
    handleThread(new URL(request.url).searchParams.get('company'), { db: env.DB });
