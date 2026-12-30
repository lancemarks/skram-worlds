import { SetMetadata } from '@nestjs/common';

// Routes an API token must never reach: minting tokens, credentials, roles and the like.
export const SESSION_ONLY_KEY = 'sessionOnly';
// `SessionOnly(false)` on a handler opens that one route of a session-only controller.
export const SessionOnly = (sessionOnly = true) => SetMetadata(SESSION_ONLY_KEY, sessionOnly);
