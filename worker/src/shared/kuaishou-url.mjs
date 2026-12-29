// Check the original path before URL normalization can remove dot segments or backslashes.
export function kuaishouRoute(raw) {
  if (typeof raw !== 'string' || raw.length > 4096 || /[\s\\#\x00-\x1f\x7f]/.test(raw)) return null;
  const parts = /^https:\/\/(www|v)\.kuaishou\.com(?::443)?(\/[^?]*)(?:\?.*)?$/i.exec(raw);
  if (!parts) return null;
  if (parts[1].toLowerCase() === 'v')
    return /^\/[A-Za-z0-9_-]{1,64}\/?$/.test(parts[2]) ? { short:true } : null;
  if (/^\/f\/[A-Za-z0-9_-]{1,64}\/?$/.test(parts[2])) return { short:true };
  const direct = /^\/(short-video|photo)\/([A-Za-z0-9_-]{1,64})\/?$/.exec(parts[2]);
  return direct ? { id:direct[2], url:'https://www.kuaishou.com/'+direct[1]+'/'+direct[2] } : null;
}

// Candidate CDN boundary, also used for each manual redirect in downloadAsset.
// A matching hostname never grants permission by itself.
export function trustedKuaishouMedia(raw) {
  if (typeof raw !== 'string' || raw.length > 8192 || /[\s\\#\x00-\x1f\x7f]/.test(raw)) return false;
  try {
    // Reject authority tricks (including empty credentials) before URL canonicalization.
    if (!/^https:\/\/[a-z0-9.-]+(?::443)?(?:[/?]|$)/i.test(raw)) return false;
    const u = new URL(raw);
    return u.protocol==='https:' && !u.username && !u.password && !u.port &&
      (u.hostname==='www.kuaishou.com' || /^(?:[a-z0-9-]+\.)+(?:kwimgs|yximgs|kwaicdn)\.com$/.test(u.hostname));
  } catch { return false; }
}
