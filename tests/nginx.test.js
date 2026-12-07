import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('Nginx redirects forwarded HTTP, serves allowed SPA paths, and rejects unknown paths', async () => {
  const config = await readFile(resolve(projectDirectory, 'nginx.conf'), 'utf8')
  assert.match(config, /if \(\$http_x_forwarded_proto != "https"\) \{\s*return 301 https:\/\/\$host\$request_uri;/)
  assert.match(config, /location = \/api\/health \{\s*proxy_pass http:\/\/backend:3001;/)
  assert.match(config, /location = \/admin \{[\s\S]*?try_files \/index\.html =404;/)
  assert.match(config, /location \/ \{[\s\S]*?return 404;/)
  assert.match(config, /Strict-Transport-Security "max-age=31536000; includeSubDomains" always/)
  assert.match(config, /style-src 'self' 'unsafe-inline' https:\/\/fonts\.googleapis\.com/)
  assert.match(config, /font-src 'self' https:\/\/fonts\.gstatic\.com/)
})

test('security headers have a single Nginx source and are not duplicated by Express', async () => {
  const [config, server] = await Promise.all([
    readFile(resolve(projectDirectory, 'nginx.conf'), 'utf8'),
    readFile(resolve(projectDirectory, 'server/index.js'), 'utf8'),
  ])
  for (const header of [
    'Strict-Transport-Security',
    'Content-Security-Policy',
    'X-Frame-Options',
    'X-Content-Type-Options',
    'Referrer-Policy',
    'Permissions-Policy',
  ]) {
    const declarations = config.match(new RegExp(`add_header ${header.replaceAll('-', '\\-')}\\b`, 'g')) || []
    assert.equal(declarations.length, 1, `${header} should be declared once in Nginx`)
    assert.equal(server.includes(header), false, `${header} should not also be set by Express`)
  }
})

test('font loading and default SEO metadata are declared in the document head', async () => {
  const [html, css] = await Promise.all([
    readFile(resolve(projectDirectory, 'index.html'), 'utf8'),
    readFile(resolve(projectDirectory, 'src/index.css'), 'utf8'),
  ])
  assert.doesNotMatch(css, /@import\s+url\(['"]https:\/\/fonts\.googleapis\.com/)
  assert.match(html, /rel="preconnect" href="https:\/\/fonts\.googleapis\.com"/)
  assert.match(html, /rel="preconnect" href="https:\/\/fonts\.gstatic\.com" crossorigin/)
  assert.match(html, /fonts\.googleapis\.com\/css2\?[^"]*display=swap/)
  assert.match(html, /<meta name="description"/)
  assert.match(html, /<link rel="canonical"/)
  assert.match(html, /property="og:title"/)
  assert.match(html, /property="og:description"/)
  assert.match(html, /property="og:image"/)
  assert.match(html, /name="twitter:card"/)
  assert.match(html, /<script type="application\/ld\+json" id="aureve-jsonld"/)
})
