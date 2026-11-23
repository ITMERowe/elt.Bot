import * as path from 'path';

// The rules that keep other web pages away from the dashboard's server, kept apart from the server so a test can hold them.

// Only the dashboard's own address. Blocks DNS rebinding, where another site's name points at 127.0.0.1.
export const isLocalHost = (host: string | undefined): boolean => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host || '');

// A request that may change things: a localhost Host and the dashboard's own header, which another site cannot send without a CORS preflight.
export const isTrusted = (host: string | undefined, header: string | string[] | undefined): boolean => isLocalHost(host) && header === '1';

// Is `file` inside `root`? The separator matters: "public-old" starts with "public" but is not inside it.
export const isInside = (root: string, file: string): boolean => file.startsWith(root + path.sep);
