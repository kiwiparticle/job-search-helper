import { readSeen } from '../lib/seen.js';

export const onRequestGet = async ({ env }) => Response.json(await readSeen(env.DB));
