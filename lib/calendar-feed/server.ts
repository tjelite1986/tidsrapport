import { sqlite } from '../db';
import { createFeedLimiters } from './limiter';
import { ensureCalendarFeedTables } from './schema';

// Binds the calendar feed to the app's shared connection (Calendar Connect 2.2, phase C).
// Importing this module applies migration v31 (CREATE TABLE IF NOT EXISTS), like the other
// stores do, so a deploy works before scripts/migrate-v31.ts has been run by hand. The
// user-deletion cascade in /api/users imports it, so the tables exist before it deletes.
ensureCalendarFeedTables(sqlite);

export const feedDb = sqlite;

// One set of limiters per server process; the app runs as a single Next.js process.
export const feedLimiters = createFeedLimiters();
