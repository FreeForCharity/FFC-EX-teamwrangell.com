#!/usr/bin/env node
/**
 * Make the static clone work at ANY base path: the github.io preview
 * (https://freeforcharity.github.io/FFC-EX-teamwrangell.com/) and the real
 * domain (https://teamwrangell.com/).
 *
 * Why: the 702 clone writes root-absolute URLs (`srcset="/_ffc-assets/..."`,
 * `href="/cookie-policy/"`). On the github.io preview "/" is
 * freeforcharity.github.io, so every one of them 404s: the logo, the hero and
 * section photos (srcset wins over src), and the footer policy links.
 *
 * What, for every .html/.css file in out/ (run after ffc-wrap-policy-pages):
 *  - root-absolute URLs that point at something this site serves (a top-level
 *    entry of out/) become page-relative (`../../_ffc-assets/x.png`);
 *  - the WordPress import map, whose URLs are relative to the page the clone
 *    copied them from, is re-anchored to the page it now sits in;
 *  - <link> tags that point at the dead WordPress back end (wp-json, xmlrpc,
 *    RSS feeds) are removed;
 *  - 404.html (the template's FFC page) is rebuilt from the clone's own home
 *    page, with a tiny <base> script because a 404 is served at any depth.
 *
 *   node scripts/ffc-relativize-clone.mjs [outDir]   (default: out)
 */
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

const outDir = resolve(process.argv[2] || 'out')
if (!existsSync(join(outDir, 'index.html'))) {
  console.log(`ffc-relativize-clone: no ${outDir}/index.html, nothing to do`)
  process.exit(0)
}

const roots = readdirSync(outDir).filter((n) => !n.startsWith('.') || n === '.well-known')
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const rootAlt = roots.map(esc).join('|')
// "/root..." right after an attribute quote, a srcset comma/space or url(
const ROOT_ABS = new RegExp(`(["'(\\s,])/(?=(?:${rootAlt})(?:[/"'?#)\\s,]|$))`, 'g')
const DEAD_LINK =
  /<link\b[^>]*\shref=["'][^"']*(?:\/wp-json\/|\/xmlrpc\.php|\/feed\/)[^"']*["'][^>]*>\s*/gi
const IMPORTMAP = /(<script\b[^>]*type=["']importmap["'][^>]*>)([\s\S]*?)(<\/script>)/gi

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) walk(p, files)
    else if (/\.(html|css)$/i.test(name)) files.push(p)
  }
  return files
}

function prefixFor(file) {
  const rel = relative(outDir, file).split(sep)
  const depth = rel.length - 1
  return depth ? '../'.repeat(depth) : './'
}

export function relativize(html, pre, isHtml = true) {
  let s = html.replace(ROOT_ABS, (_, lead) => lead + pre)
  if (isHtml) {
    s = s.replace(DEAD_LINK, '')
    // Policy pages come out of Next as "X | Site"; the WordPress pages say "X – Site".
    s = s.replace(/<title>([^<|]+?) \| ([^<]+)<\/title>/i, '<title>$1 &#8211; $2</title>')
    s = s.replace(
      IMPORTMAP,
      (_, open, body, close) =>
        open +
        body.replace(
          /"(?:\.\/|(?:\.\.\/)+)?(?:\/)?(wp-content|wp-includes)\//g,
          (_m, r) => `"${pre}${r}/`
        ) +
        close
    )
  }
  return s
}

/** Drop the "you are here" marking the home page's menu carries. */
export function unmarkCurrent(html) {
  return html
    .replace(/\s+aria-current=["']page["']/gi, '')
    .replace(/(class=["'][^"']*?)\s*\bcurrent-menu-item\b/gi, '$1')
}

let changed = 0
for (const file of walk(outDir)) {
  if (file === join(outDir, '404.html')) continue
  const src = readFileSync(file, 'utf8')
  let out = relativize(src, prefixFor(file), /\.html$/i.test(file))
  // Policy pages are built from the home page's shell, which marks Home as current.
  if (out.includes('ffc-policy-content')) out = unmarkCurrent(out)
  if (out !== src) {
    writeFileSync(file, out)
    changed++
  }
}

// 404: the clone's home page with its content swapped for a not-found message.
const home = readFileSync(join(outDir, 'index.html'), 'utf8')
const main = /<main\b[^>]*>/i.exec(home)
const mainEnd = home.lastIndexOf('</main>')
if (main && mainEnd > main.index) {
  const body = `${main[0]}
<div class="wp-block-group has-global-padding is-layout-constrained" style="padding:80px 20px;text-align:center">
<h1 class="wp-block-heading">Page not found</h1>
<p>Sorry, we could not find that page.</p>
<p><a href="./">Go to the Team Wrangell home page</a></p>
</div>
`
  // A 404 is served at any URL depth, so pin relative URLs to the site root.
  const base = `<script>(function(){var m=location.pathname.match(/^\\/FFC-EX-[^/]+\\//i);document.write('<base href="'+(m?m[0]:'/')+'">')})();</script>`
  let notFound = home.slice(0, main.index) + body + home.slice(mainEnd)
  notFound = notFound
    .replace(/<head>/i, `<head>\n${base}`)
    .replace(/<title>[\s\S]*?<\/title>/i, '<title>Page Not Found &#8211; Team Wrangell</title>')
    .replace(/<link rel=["']canonical["'][^>]*>\s*/i, '')
    .replace(/<meta name=["']robots["'][^>]*>/i, '<meta name="robots" content="noindex" />')
  writeFileSync(join(outDir, '404.html'), unmarkCurrent(notFound))
  // Next's own copies of its template 404 page.
  for (const d of ['404', '_not-found']) rmSync(join(outDir, d), { recursive: true, force: true })
  console.log('ffc-relativize-clone: rebuilt 404.html from the home page')
}
console.log(`ffc-relativize-clone: rewrote ${changed} files in ${outDir}`)
