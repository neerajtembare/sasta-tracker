import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';

const distDir = path.resolve(import.meta.dirname, '..', 'dist');
const indexHtmlPath = path.join(distDir, 'index.html');

assert.ok(fs.existsSync(distDir), 'dist/ directory does not exist. Run "npm run build" first.');
assert.ok(fs.existsSync(indexHtmlPath), 'dist/index.html is missing.');

const html = fs.readFileSync(indexHtmlPath, 'utf8');
assert.ok(html.includes('<div id="root"></div>'), 'dist/index.html is missing #root mount point.');

// Verify every local module script & stylesheet emitted by Vite exists inside dist/
const localAssetMatches = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map(m => m[1]);
assert.ok(localAssetMatches.length > 0, 'No local assets found referenced in dist/index.html.');

let entryScriptPath = null;
for (const assetUrl of localAssetMatches) {
  const cleanRel = assetUrl.replace(/^\/+/, '');
  const fullPath = path.join(distDir, cleanRel);
  assert.ok(fs.existsSync(fullPath), `Referenced dist asset missing: ${assetUrl}`);
  if (cleanRel.startsWith('assets/') && cleanRel.endsWith('.js')) {
    entryScriptPath = cleanRel;
  }
}

assert.ok(entryScriptPath, 'Expected a built Vite entry module script under dist/assets/*.js');

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const filePath = path.resolve(distDir, relPath);
  if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

try {
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const htmlResp = await fetch(`${baseUrl}/`);
  assert.equal(htmlResp.status, 200, 'Expected HTTP 200 from dist root');
  const body = await htmlResp.text();
  assert.ok(body.includes('<title>ThrottleLog'), 'Served HTML did not contain ThrottleLog title');

  const jsResp = await fetch(`${baseUrl}/${entryScriptPath}`);
  assert.equal(jsResp.status, 200, `Expected HTTP 200 from /${entryScriptPath}`);
  const jsBody = await jsResp.text();
  assert.ok(jsBody.length > 1000, 'Built entry bundle looks unexpectedly empty');

  console.log(`Smoke check passed: ${localAssetMatches.length} dist assets verified & served cleanly over HTTP (${baseUrl}).`);
} finally {
  await new Promise((resolve) => server.close(resolve));
}
