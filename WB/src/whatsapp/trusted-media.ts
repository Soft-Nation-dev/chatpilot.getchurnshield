import axios from 'axios';

export function trustedOutboundMedia(raw: string): URL {
  const url = new URL(raw);
  if (url.username || url.password || url.hash) throw new Error('Invalid media URL');
  const origins = (rawOrigins: string) => rawOrigins.split(',').flatMap(item => {
    try {
      const configured = new URL(item.trim());
      if (configured.protocol === 'https:' || (process.env.NODE_ENV !== 'production' &&
          configured.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(configured.hostname))) return [configured.origin];
    } catch {}
    return [];
  });
  const frontend = origins(process.env.FRONTEND_URL || 'https://chatpilot.trygetchurnshield.com');
  const api = origins(process.env.PUBLIC_BASE_URL || 'https://api.trygetchurnshield.com');
  const path = decodeURIComponent(url.pathname);
  if (path.includes('\\') || path.includes('%') || path.includes('//') || path.split('/').some(segment => segment === '.' || segment === '..')) {
    throw new Error('Invalid media path');
  }
  if (!(frontend.includes(url.origin) && /^\/media\/companies\/\d+\/[^/]+$/.test(path)) &&
      !(api.includes(url.origin) && /^\/uploads\/company-assets\/\d+\/[^/]+$/.test(path))) {
    throw new Error('Media source is not trusted');
  }
  return url;
}

export async function downloadOutboundMedia(raw: string): Promise<Buffer> {
  const url = trustedOutboundMedia(raw);
  const response = await axios.get<ArrayBuffer>(url.toString(), {
    responseType: 'arraybuffer',
    timeout: 30000,
    maxRedirects: 0,
    maxContentLength: 60 * 1024 * 1024,
  });
  const buffer = Buffer.from(response.data);
  if (!buffer.length || buffer.length > 60 * 1024 * 1024) throw new Error('Invalid media size');
  return buffer;
}
