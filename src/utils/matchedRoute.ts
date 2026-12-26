import { Request } from 'express';

// Matched on the mounted path, never on originalUrl: the query string is caller-controlled.
export function matchedRoute(request: Request): string {
  return `${request.baseUrl ?? ''}${request.path ?? ''}`.replace(/\/+$/, '');
}
