import { handleIntake } from '../lib/intake.js';

export const onRequestGet = ({ env }) => handleIntake({ db: env.DB });
