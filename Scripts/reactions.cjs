'use strict';

const dns = require('node:dns').promises;
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const http = require('node:http');
const net = require('node:net');
const { StringDecoder } = require('node:string_decoder');

const HEADINGS = new Map([
  ['URL', 'url'],
  ['Reaction', 'reaction'],
  ['URL Title (Optional)', 'title'],
]);
const RGI_EMOJI = new Set(fs.readFileSync(path.join(__dirname, 'emoji-test.txt'), 'utf8')
  .split(/\r?\n/u)
  .flatMap((line) => {
    const match = /^([0-9A-F ]+)\s*;\s*fully-qualified\s+#/u.exec(line);
    return match ? [String.fromCodePoint(...match[1].trim().split(/ +/u).map((hex) => Number.parseInt(hex, 16)))] : [];
  }));
const HTML_ENTITIES = JSON.parse(fs.readFileSync(path.join(__dirname, 'html-entities.json'), 'utf8'));

function normalizeUrl(value) {
  if (typeof value !== 'string') throw new Error('URL is required.');
  if (/[\u0000-\u001f\u007f]/u.test(value)) throw new Error('URL cannot contain control characters.');
  const text = value.trim();
  if (!text) throw new Error('URL is required and cannot contain control characters.');
  let url;
  try { url = new URL(text); } catch { throw new Error('Enter an absolute HTTP or HTTPS URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
    throw new Error('Enter an absolute HTTP or HTTPS URL without credentials.');
  }
  return url.href;
}

function isSingleEmoji(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  return RGI_EMOJI.has(value.trim());
}

function parseIssueBody(body) {
  if (typeof body !== 'string') throw new Error('Issue body is missing.');
  const lines = body.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const fields = new Map();
  const headings = [];
  const seenHeadings = new Set();
  lines.forEach((line, index) => {
    const match = /^### (.+?)\s*$/.exec(line);
    if (!match) return;
    const name = match[1];
    if (!HEADINGS.has(name)) throw new Error('Unexpected issue form heading.');
    if (seenHeadings.has(HEADINGS.get(name))) throw new Error('Duplicate issue form heading.');
    seenHeadings.add(HEADINGS.get(name));
    headings.push({ name, key: HEADINGS.get(name), index });
  });
  headings.forEach((heading, index) => {
    const end = index + 1 < headings.length ? headings[index + 1].index : lines.length;
    const content = lines.slice(heading.index + 1, end).map((line) => line.trim()).filter(Boolean);
    const value = content.join('\n');
    if (content.length > 1) throw new Error('Each issue form field must contain one line.');
    fields.set(heading.key, value === '_No response_' ? '' : value);
  });
  const url = normalizeUrl(fields.get('url') || '');
  const reaction = (fields.get('reaction') || '').trim();
  if (!isSingleEmoji(reaction)) throw new Error('Reaction must be one emoji.');
  const title = normalizeTitle(fields.get('title') || '');
  return { url, reaction, title };
}

function looksLikeReactionIssue(issue) {
  if (!issue || typeof issue.title !== 'string' || !issue.title.startsWith('[Reaction] ') || typeof issue.body !== 'string') return false;
  const headings = new Set(issue.body.replace(/\r\n?/gu, '\n').split('\n').flatMap((line) => {
    const match = /^### (URL|Reaction)\s*$/u.exec(line);
    return match ? [match[1]] : [];
  }));
  return headings.has('URL') && headings.has('Reaction');
}

function classifyReactionEvent(payload, ownerLogin = 'lqdev') {
  const issue = payload?.issue;
  if (!issue || !payload.action || issue.user?.login !== ownerLogin || issue.state !== 'open') return { kind: 'ignore' };
  const labeled = Array.isArray(issue.labels) && issue.labels.some((label) => label.name === 'reaction');
  if (payload.action === 'opened') {
    if (labeled) return { kind: 'process' };
    return { kind: looksLikeReactionIssue(issue) ? 'diagnose-missing-label' : 'ignore' };
  }
  if (payload.action === 'labeled' && payload.label?.name === 'reaction' && payload.sender?.login === ownerLogin && labeled) return { kind: 'process' };
  return { kind: 'ignore' };
}

function findOpenReactionPullRequest(pullRequests, issueNumber, repositoryFullName) {
  const branch = new RegExp(`^content/issue-${Number(issueNumber)}/reaction(?:-retry-[1-3]-[0-9a-f]{7})?$`, 'u');
  return (Array.isArray(pullRequests) ? pullRequests : []).filter((pr) => pr.state === 'open'
    && pr.base?.ref === 'main' && pr.head?.repo?.full_name === repositoryFullName && branch.test(pr.head?.ref || ''));
}

function normalizeTitle(value) {
  const title = String(value || '').replace(/\s+/gu, ' ').trim();
  if (Array.from(title).length > 300) throw new Error('Title must be at most 300 Unicode scalar values.');
  return title;
}

function isPublicIpv4(address) {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts;
  return !(a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 192 && b === 0) || (a === 192 && b === 2) || (a === 192 && b === 88 && parts[2] === 99)
    || (a === 198 && (b === 18 || b === 19 || b === 51))
    || (a === 203 && b === 0) || a === 255);
}

async function resolvePublicIpv4(hostname, lookup = dns.lookup) {
  if (net.isIP(hostname) === 4) {
    if (!isPublicIpv4(hostname)) throw new Error('Private network target.');
    return hostname;
  }
  if (net.isIP(hostname) === 6) throw new Error('IPv6 fetch is disabled.');
  const records = await lookup(hostname, { all: true, verbatim: true });
  const ipv4Records = records.filter((record) => record.family === 4);
  if (!ipv4Records.length || ipv4Records.some((record) => !isPublicIpv4(record.address))) {
    throw new Error('Host did not resolve to exclusively public IPv4 addresses.');
  }
  return ipv4Records[0].address;
}

function pinnedIpv4Lookup(address, _hostname, options, callback) {
  if (options?.all) callback(null, [{ address, family: 4 }]);
  else callback(null, address, 4);
}

function decodeHtmlEntities(value) {
  return value.replace(/&(#(?:x[0-9a-f]+|[0-9]+)|[a-z][a-z0-9]+);?/giu, (match, entity) => {
    if (entity[0] === '#') {
      const hex = entity[1]?.toLowerCase() === 'x';
      const number = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(number) && number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : '\ufffd';
    }
    return HTML_ENTITIES[entity] ?? match;
  });
}

function requestHtml(url, address) {
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const request = client.request(url, {
      method: 'GET', timeout: 5000,
      headers: { Accept: 'text/html', 'User-Agent': 'lqdev-reactions-title/1.0' },
      lookup: (hostname, options, callback) => pinnedIpv4Lookup(address, hostname, options, callback),
    }, (response) => {
      const chunks = [];
      let bytes = 0;
      response.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > 262144) { request.destroy(new Error('HTML response exceeded size limit.')); return; }
        chunks.push(chunk);
      });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
      response.on('error', reject);
    });
    request.on('timeout', () => request.destroy(new Error('Title request timed out.')));
    request.on('error', reject);
    request.end();
  });
}

async function discoverTitle(input, dependencies = {}) {
  let url = new URL(normalizeUrl(input));
  const resolve = dependencies.resolvePublicIpv4 || resolvePublicIpv4;
  const request = dependencies.requestHtml || requestHtml;
  for (let redirect = 0; redirect <= 3; redirect += 1) {
    const address = await resolve(url.hostname);
    const response = await request(url, address);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      if (redirect === 3 || !response.headers.location) throw new Error('Redirect limit reached.');
      url = new URL(response.headers.location, url);
      normalizeUrl(url.href);
      continue;
    }
    if (response.status < 200 || response.status >= 300) throw new Error('Title request returned a non-success response.');
    const mediaType = String(response.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
    if (mediaType !== 'text/html') throw new Error('Response was not HTML.');
    const decoder = new StringDecoder('utf8');
    const html = decoder.write(response.body);
    const match = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/iu.exec(html);
    return match ? normalizeTitle(decodeHtmlEntities(match[1].replace(/<[^>]*>/gu, ' '))) : '';
  }
  return '';
}

function validateRows(rows) {
  if (!Array.isArray(rows)) throw new Error('Reaction storage must contain an array.');
  const keys = new Set();
  const checked = rows.map((row) => {
    if (!row || Object.keys(row).sort().join(',') !== 'dateAdded,reaction,title,url') throw new Error('Malformed reaction row.');
    const url = normalizeUrl(row.url);
    const reaction = String(row.reaction || '').trim();
    const title = normalizeTitle(row.title);
    const date = new Date(row.dateAdded);
    if (url !== row.url || !isSingleEmoji(reaction) || reaction !== row.reaction || !title || !Number.isFinite(date.getTime()) || !/[zZ]|[+-]\d\d:\d\d$/u.test(row.dateAdded)) throw new Error('Invalid reaction row.');
    if (keys.has(url)) throw new Error('Duplicate reaction URL key.');
    keys.add(url);
    return { url, title, reaction, dateAdded: date.toISOString() };
  });
  return checked.sort((a, b) => Date.parse(b.dateAdded) - Date.parse(a.dateAdded) || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
}

function applyReaction(rows, request, issueCreatedAt) {
  const existing = validateRows(rows);
  const url = normalizeUrl(request.url);
  const reaction = String(request.reaction || '').trim();
  if (!isSingleEmoji(reaction)) throw new Error('Reaction must be one emoji.');
  const instant = new Date(issueCreatedAt);
  if (!Number.isFinite(instant.getTime())) throw new Error('Issue creation time is invalid.');
  const key = existing.findIndex((row) => row.url === url);
  if (key >= 0 && existing[key].reaction === reaction) return { kind: 'noop', rows: existing };
  if (key >= 0 && Date.parse(instant.toISOString()) < Date.parse(existing[key].dateAdded)) return { kind: 'stale', rows: existing };
  if (key >= 0 && instant.toISOString() === existing[key].dateAdded) throw new Error('Conflicting reaction at the same timestamp.');
  const old = key >= 0 ? existing[key] : null;
  const title = normalizeTitle(request.title) || (old && old.title) || normalizeTitle(request.discoveredTitle) || new URL(url).hostname;
  const next = existing.filter((row) => row.url !== url);
  next.push({ url, title, reaction, dateAdded: instant.toISOString() });
  return { kind: 'changed', rows: validateRows(next) };
}

module.exports = { applyReaction, classifyReactionEvent, decodeHtmlEntities, discoverTitle, findOpenReactionPullRequest, isSingleEmoji, looksLikeReactionIssue, normalizeTitle, normalizeUrl, parseIssueBody, pinnedIpv4Lookup, requestHtml, resolvePublicIpv4, validateRows };
