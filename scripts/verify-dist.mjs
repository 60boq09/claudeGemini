import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const distDir = path.resolve(process.cwd(), 'dist');
const indexPath = path.join(distDir, 'index.html');

const ALLOWED_XML_NS = [
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xhtml',
  'http://www.w3.org/1998/Math/MathML',
  'http://www.w3.org/1999/xlink',
];

function walkFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

const errors = [];

const EXPECTED_CSP_CONTENT =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none';";

// 1. Check dist/index.html: CSP must be first tag inside <head> with exact directive match + zero external https?:// URLs
const indexHtml = readFileSync(indexPath, 'utf8');
const headMatch = indexHtml.match(/<head[^>]*>([\s\S]*?)<\/head>/i);
if (!headMatch) {
  errors.push('dist/index.html: <head> tag not found');
} else {
  const headInner = headMatch[1].trimStart();
  const firstTagMatch = headInner.match(/^<meta\b[^>]*>/i);
  if (!firstTagMatch) {
    errors.push('dist/index.html: First tag in <head> is not a <meta> CSP tag');
  } else {
    const firstTag = firstTagMatch[0]
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&quot;/g, '"');
    if (!/http-equiv=["']Content-Security-Policy["']/i.test(firstTag)) {
      errors.push('dist/index.html: First <meta> tag in <head> is not Content-Security-Policy');
    }
    const contentMatch = firstTag.match(/content="([^"]+)"/i);
    if (!contentMatch || contentMatch[1] !== EXPECTED_CSP_CONTENT) {
      errors.push(
        `dist/index.html: CSP content mismatch.\n  expected: ${EXPECTED_CSP_CONTENT}\n  actual:   ${contentMatch?.[1] ?? '(missing)'}`
      );
    }
  }
}

let htmlForScan = indexHtml;
for (const ns of ALLOWED_XML_NS) {
  htmlForScan = htmlForScan.split(ns).join('');
}
const htmlExternal = htmlForScan.match(/https?:\/\/[^\s"'<>)]+/gi);
if (htmlExternal) {
  errors.push(`dist/index.html: Forbidden external URL(s) found: ${htmlExternal.join(', ')}`);
}

// 2. Scan dist/**/*.{css,js}
const allFiles = walkFiles(distDir);
for (const filePath of allFiles) {
  const rel = path.relative(distDir, filePath);
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.css') {
    const css = readFileSync(filePath, 'utf8');
    const urlMatches = css.match(/url\(\s*['"]?https?:\/\/[^)'"]+/gi);
    const importMatches = css.match(/@import\s+(?:url\(\s*)?['"]?https?:\/\/[^;)'"]+/gi);
    if (urlMatches) {
      errors.push(`${rel}: Forbidden external CSS url(): ${urlMatches.join(', ')}`);
    }
    if (importMatches) {
      errors.push(`${rel}: Forbidden external CSS @import: ${importMatches.join(', ')}`);
    }
  } else if (ext === '.js' || ext === '.mjs') {
    const js = readFileSync(filePath, 'utf8');
    const netMatches = js.match(
      /(?:\b(?:fetch|import|importScripts|sendBeacon)\s*\(|\bnew\s+(?:Worker|WebSocket|EventSource)\s*\(|\bopen\s*\(\s*['"`](?:GET|POST|PUT|DELETE|HEAD|PATCH)['"`]\s*,)\s*['"`](?:https?|wss?):\/\/[^'"`]+/gi
    );
    if (netMatches) {
      errors.push(`${rel}: Forbidden runtime external request: ${netMatches.join(', ')}`);
    }
  }
}

if (errors.length > 0) {
  console.error('[verify:dist] FAILED:');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(`[verify:dist] OK (${allFiles.length} dist files scanned, CSP head-prepend verified, 0 external network URLs).`);
