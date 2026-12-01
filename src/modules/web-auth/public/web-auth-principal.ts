import type { WebProfile } from '../domain/web-auth.repository';

/** Authenticated storefront account data attached to a Web request. */
export type WebAuthPrincipal = WebProfile & { sessionId: string };
