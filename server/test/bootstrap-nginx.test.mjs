import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { insertIncludes, INCLUDE_LINES } from '../deploy/nginx-insert.mjs'

const CONTENT = `server {
    listen 443 ssl http2;
    listen [::]:443 ssl;
    server_name debajyotisarkar.online;
    root /var/www/site;
    location / {
        try_files $uri $uri/ /index.html;
    }
}`
const REDIRECT = `server {
    listen 80;
    server_name debajyotisarkar.online;
    return 301 https://$host$request_uri;
}`
const API = 'include snippets/dsnotes-api.conf;'
const SPA = 'include snippets/dsnotes-spa.conf;'
const count = (s, needle) => s.split(needle).length - 1

test('inserts into the 443 block, leaves the redirect block untouched', () => {
  for (const vhost of [`${CONTENT}\n\n${REDIRECT}\n`, `${REDIRECT}\n\n${CONTENT}\n`]) {
    const out = insertIncludes(vhost, INCLUDE_LINES)
    assert.ok(out.includes(REDIRECT), 'redirect block unchanged')
    const idx = out.indexOf('listen 443')
    const blockStart = out.lastIndexOf('server {', idx)
    const blockEnd = out.indexOf('\n}', idx)
    const block = out.slice(blockStart, blockEnd)
    assert.ok(block.includes(API) && block.includes(SPA))
    assert.equal(count(out, API), 1)
    assert.equal(count(out, SPA), 1)
    // inserted at server level, not inside the nested location
    assert.ok(out.indexOf(API) < out.indexOf('location / {'))
  }
})

test('single 443 block gets the includes', () => {
  const out = insertIncludes(CONTENT, INCLUDE_LINES)
  assert.equal(count(out, API), 1)
  assert.equal(count(out, SPA), 1)
})

test('idempotent: second run does not duplicate', () => {
  const once = insertIncludes(`${CONTENT}\n${REDIRECT}\n`, INCLUDE_LINES)
  assert.equal(insertIncludes(once, INCLUDE_LINES), once)
})

test('throws when there is no 443 ssl block', () => {
  assert.throws(() => insertIncludes(REDIRECT, INCLUDE_LINES), /443/)
})

test('dsnotes-api.conf snippet raises the upload limit', () => {
  const sh = readFileSync(fileURLToPath(new URL('../deploy/bootstrap.sh', import.meta.url)), 'utf8')
  const api = sh.split("<<'EOF'").find((p) => p.includes('location /api/'))
  assert.match(api, /client_max_body_size 64m;/)
})

const CERTBOT = `server {
    server_name debajyotisarkar.online;
    root /var/www/site;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location /assets/ {
        expires 30d;
    }

    listen [::]:443 ssl ipv6only=on; # managed by Certbot
    listen 443 ssl; # managed by Certbot
    ssl_certificate /etc/letsencrypt/live/x/fullchain.pem; # managed by Certbot
    ssl_certificate_key /etc/letsencrypt/live/x/privkey.pem; # managed by Certbot
}

server {
    if ($host = debajyotisarkar.online) {
        return 301 https://$host$request_uri;
    } # managed by Certbot

    listen 80;
    server_name debajyotisarkar.online;
    return 404; # managed by Certbot
}
`

test('Certbot layout: listen 443 ssl after location blocks is detected', () => {
  const out = insertIncludes(CERTBOT, INCLUDE_LINES)
  const first = out.indexOf('server {')
  const second = out.indexOf('server {', first + 1)
  assert.ok(out.indexOf(API) > first && out.indexOf(API) < second)
  assert.ok(out.indexOf(API) < out.indexOf('location / {'))
  assert.equal(count(out, API), 1)
  assert.ok(out.slice(second).indexOf('include snippets') < 0, 'redirect block untouched')
})

test('IPv4-only listen 443 ssl following a location block is detected', () => {
  const v = `server {
    server_name x;
    location / {
        try_files $uri /index.html;
    }
    listen 443 ssl; # managed by Certbot
}
server {
    listen 80;
    server_name x;
    return 301 https://x;
}
`
  const out = insertIncludes(v, INCLUDE_LINES)
  assert.equal(count(out, API), 1)
  assert.ok(out.indexOf(API) < out.indexOf('location / {'))
  assert.equal(insertIncludes(out, INCLUDE_LINES), out)
})
