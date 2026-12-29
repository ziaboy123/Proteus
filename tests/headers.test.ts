// The web server has its own copy of the security headers. If the two ever drift apart, the live site breaks or loosens.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { headers, officeHeaders } from '../vite.config.ts';

const http = fs.readFileSync(new URL('../nginx/proteus-http.conf', import.meta.url), 'utf8'), site = fs.readFileSync(new URL('../nginx/proteus-site.conf', import.meta.url), 'utf8');
const csp = 'Content-Security-Policy';

test('nginx sends the same headers as the ones the site was tested with', () => {
  assert.equal(http.match(/default\s+"(default-src[^"]+)";/)?.[1], headers[csp]);
  assert.equal(http.match(/engines\/office\/\s+"([^"]+)";/)?.[1], officeHeaders[csp]);
  assert.match(site, /add_header Content-Security-Policy \$proteus_csp always;/);
  for (const [name, value] of Object.entries(headers)) if (name !== csp) assert.ok(site.includes(`add_header ${name} "${value}" always;`), name);
});
