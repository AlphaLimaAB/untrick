// Forminit webhook: each website form submission (free check or contact message) becomes a lead.
// Signature: HMAC-SHA256 over "v1.{webhook id}.{timestamp}." + the raw body, with the whsec_ secret.
// Only what the work needs is stored; IP address, browser and location in the payload are dropped.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function loadSecret() {
  if (process.env.FORMINIT_SECRET) return process.env.FORMINIT_SECRET.trim();
  try {
    return readFileSync(process.env.FORMINIT_SECRET_FILE || '/run/forminit-secret', 'utf8').trim();
  } catch (e) {
    return '';
  }
}

export function verify(secret, headers, raw) {
  const id = headers['forminit-webhook-id'];
  const ts = headers['forminit-webhook-timestamp'];
  const sig = String(headers['forminit-webhook-signature'] || '');
  if (!secret || !id || !ts || !sig) return false;
  const t = Number(ts);
  const ms = t > 1e12 ? t : t * 1000;
  if (!Number.isFinite(ms) || Math.abs(Date.now() - ms) > 5 * 60 * 1000) return false;
  const expected = createHmac('sha256', secret).update(`v1.${id}.${ts}.`).update(raw).digest('hex');
  return sig.split(/[\s,]+/).some((part) => {
    const hex = part.startsWith('v1=') ? part.slice(3) : '';
    return hex.length === 64 && timingSafeEqual(Buffer.from(hex, 'hex'), Buffer.from(expected, 'hex'));
  });
}

// Field names arrive with or without the fi-{type}- prefix; match on the end of the name.
function field(data, name) {
  for (const [k, v] of Object.entries(data || {})) {
    if (k === name || k.endsWith('-' + name)) return v;
  }
  return undefined;
}
const yes = (v) => v === true || v === 'yes' || v === 'on' || (Array.isArray(v) && v.includes('yes'));

export function toLead(payload, webhookId) {
  const data = payload.data || payload.submission?.blocks || {};
  const sender = data.sender || {};
  const isContact = String(field(data, 'form') || '') === 'contact';
  return {
    id: String(payload.id || payload.submission?.hashId || webhookId).slice(0, 80),
    received: data.submissionDateISO || payload.submission?.date || new Date().toISOString(),
    kind: isContact ? 'contact' : 'check',
    website: String(field(data, 'website') || '').slice(0, 300),
    email: String(sender.email || field(data, 'email') || '').slice(0, 200),
    language: String(field(data, 'language') || '').slice(0, 5),
    checkout: yes(field(data, 'checkout')),
    testorder: yes(field(data, 'testorder')),
    topic: String(field(data, 'topic') || '').slice(0, 40),
    message: String(field(data, 'message') || '').slice(0, 2000)
  };
}
