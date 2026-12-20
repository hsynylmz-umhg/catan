// Platform-neutral helpers shared by the Node (ws) and Cloudflare (Durable Object) transports. No node:* imports.

/** Close code sent to a socket whose seat was taken over by a newer connection (client should NOT auto-reconnect). */
export const CLOSE_REPLACED = 4000;
/** Largest accepted text frame. */
export const MAX_FRAME = 64 * 1024;

/** JSON text frame -> object; undefined when binary, longer than MAX_FRAME or malformed. */
export function parseFrame(data: string | ArrayBuffer | Uint8Array): unknown | undefined {
  if (typeof data !== 'string' || data.length > MAX_FRAME) return undefined;
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
}

/** Rough, privacy-friendly device label for the host's approval list (no version numbers or IDs). */
export function describeDevice(ua: string): string {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android telefon' : 'Android tablet')
    : /Windows/.test(ua) ? 'Windows bilgisayar' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Bilinmeyen cihaz';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${os} · ${br}` : os;
}
