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

test('security headers are not set by Express and are repeated for cache locations', async () => {
  const [config, server] = await Promise.all([
    readFile(resolve(projectDirectory, 'nginx.conf'), 'utf8'),
    readFile(resolve(projectDirectory, 'server/index.js'), 'utf8'),
  ])
  const securityHeaders = [
    ['Strict-Transport-Security', 'max-age=31536000; includeSubDomains'],
    ['Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' https:; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'self';"],
    ['X-Frame-Options', 'SAMEORIGIN'],
    ['X-Content-Type-Options', 'nosniff'],
    ['Referrer-Policy', 'strict-origin-when-cross-origin'],
    ['Permissions-Policy', 'camera=(), microphone=(), geolocation=()'],
  ]
  for (const [header] of securityHeaders) {
    const declarations = config.match(new RegExp(`^ {2}add_header ${header.replaceAll('-', '\\-')}\\b`, 'gm')) || []
    assert.equal(declarations.length, 1, `${header} should have one server-level declaration`)
    assert.equal(server.includes(header), false, `${header} should not also be set by Express`)
  }

  const locationBlocks = [...config.matchAll(/^[ \t]{2}location\b[^{]*\{([\s\S]*?)^[ \t]{2}\}/gm)]
    .map(([, block]) => block)
    .filter((block) => /add_header\b/.test(block))
  assert.equal(locationBlocks.length, 5)
  for (const block of locationBlocks) {
    for (const [header, value] of securityHeaders) {
      assert.match(block, new RegExp(`add_header ${header.replaceAll('-', '\\-')} "${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" always;`))
    }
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

test('homepage hero is eager and high priority while responsive images default to lazy loading', async () => {
  const app = await readFile(resolve(projectDirectory, 'src/App.jsx'), 'utf8')
  const hero = app.match(/<section className="relative h-\[92vh\][\s\S]*?<ResponsiveImage\b[^>]*\/>/)?.[0]
  assert.ok(hero, 'the first home section should contain the hero image')
  assert.match(hero, /loading="eager"/)
  assert.match(hero, /fetchPriority="high"/)
  assert.match(app, /loading = 'lazy'/)
})

test('product share images are absolute and sitemap URLs match product canonicals', async () => {
  const [app, server] = await Promise.all([
    readFile(resolve(projectDirectory, 'src/App.jsx'), 'utf8'),
    readFile(resolve(projectDirectory, 'server/index.js'), 'utf8'),
  ])
  assert.match(app, /const canonicalUrl = productPage[\s\S]*?\$\{window\.location\.origin\}\/\?product=\$\{encodeURIComponent\(productPage\.id\)\}/)
  assert.match(app, /const shareImage = new URL\([\s\S]*?window\.location\.origin,[\s\S]*?\)\.href/)
  assert.match(app, /setMetaContent\('meta\[property="og:image"\]', shareImage\)/)
  assert.match(server, /`\s*<url><loc>\$\{baseUrl\}\/\?product=\$\{id\}<\/loc><\/url>`/)
  assert.match(server, /const baseUrl = getPublicSiteBaseUrl\(request\)/)
})

test('asset and HTML cache policies retain security headers in every cache location', async () => {
  const config = await readFile(resolve(projectDirectory, 'nginx.conf'), 'utf8')
  assert.match(config, /location \^~ \/assets\/ \{[\s\S]*?add_header Cache-Control "public, max-age=31536000, immutable" always;[\s\S]*?try_files \$uri =404;/)
  assert.match(config, /location ~\* \\[\s\S]*?add_header Cache-Control "public, max-age=604800" always;[\s\S]*?try_files \$uri =404;/)
  assert.doesNotMatch(config, /expires (?:1y|7d);/)
  for (const path of ['/', '/admin', '/index.html']) {
    const escapedPath = path.replaceAll('/', '\\/')
    assert.match(config, new RegExp(`location = ${escapedPath} \\{[\\s\\S]*?add_header Cache-Control "no-cache" always;[\\s\\S]*?try_files \\/index\\.html =404;`))
  }
})
