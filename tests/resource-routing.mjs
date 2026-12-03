import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const scratch = mkdtempSync(path.join(os.tmpdir(), 'mod-utils-resource-routing-'));
const image = path.join(root, 'exampleSite/assets/http-logo.jpg');
const requests = new Map();
const server = createServer((request, response) => {
	const count = (requests.get(request.url) || 0) + 1;
	requests.set(request.url, count);
	if (request.url === '/missing.txt') {
		response.writeHead(404).end();
	} else if (request.url === '/never.txt' || (request.url === '/retry.txt' && count === 1)) {
		response.writeHead(418).end();
	} else if (request.url === '/remote-image') {
		response.writeHead(200, {'content-type': 'image/jpeg'}).end(readFileSync(image));
	} else {
		response.writeHead(200, {'content-type': 'text/plain'}).end(request.url.slice(1));
	}
});
let result;

before(async () => {
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	const origin = `http://127.0.0.1:${server.address().port}`;
	const layouts = path.join(scratch, 'layouts');
	const utilities = path.join(layouts, '_partials/utilities');
	const bundle = path.join(scratch, 'content/probe');
	mkdirSync(utilities, {recursive: true});
	mkdirSync(bundle, {recursive: true});
	mkdirSync(path.join(scratch, 'assets'));
	cpSync(path.join(root, 'layouts/_partials/utilities'), utilities, {recursive: true});
	cpSync(path.join(root, 'data'), path.join(scratch, 'data'), {recursive: true});
	writeFileSync(path.join(bundle, 'index.md'), '---\ntitle: Resource fixture\n---\n');
	writeFileSync(path.join(bundle, 'http-shared.txt'), 'bundle');
	writeFileSync(path.join(scratch, 'assets/http-shared.txt'), 'global');
	copyFileSync(image, path.join(bundle, 'http-image.jpg'));
	writeFileSync(path.join(scratch, 'hugo.toml'), `baseURL = 'https://example.org/'
[security.http]
urls = ['(?i)^http://127[.]0[.]0[.]1:${server.address().port}/']
`);
	writeFileSync(path.join(layouts, 'home.html'), `
{{- $bundle := site.GetPage "/probe" -}}
{{- $origin := "${origin}" -}}
{{- $values := dict -}}
{{- range slice
    (dict "key" "bundle" "url" "http-shared.txt")
    (dict "key" "absoluteAsset" "url" "/assets/http-shared.txt")
    (dict "key" "success" "url" (print $origin "/success.txt"))
    (dict "key" "uppercase" "url" (print (replace $origin "http:" "HTTP:") "/uppercase.txt"))
    (dict "key" "retry" "url" (print $origin "/retry.txt"))
    (dict "key" "never" "url" (print $origin "/never.txt"))
    (dict "key" "missing" "url" (print $origin "/missing.txt"))
-}}
    {{- $value := "" -}}
    {{- with partial "utilities/GetResource.html" (dict "page" $bundle "url" .url) -}}
        {{- $value = .Content -}}
    {{- end -}}
    {{- $values = merge $values (dict .key $value) -}}
{{- end -}}
{{- $local := partial "utilities/GetImage.html" (dict "page" $bundle "url" "http-image.jpg") -}}
{{- $remote := partial "utilities/GetImage.html" (dict "page" $bundle "url" (print $origin "/remote-image")) -}}
{{- $localName := "" -}}
{{- with $local.resource }}{{ $localName = .Name }}{{ end -}}
{{- $remoteName := "" -}}
{{- with $remote.resource }}{{ $remoteName = .Name }}{{ end -}}
{{- jsonify (merge $values (dict "localImage" $localName "remoteImage" $remoteName)) -}}
`);
	const child = spawn('hugo', [], {
		cwd: scratch,
		env: {...process.env, HUGO_CACHEDIR: path.join(scratch, 'cache')},
		shell: process.platform === 'win32',
	});
	let output = '';
	for (const stream of [child.stdout, child.stderr]) {
		stream.setEncoding('utf8').on('data', chunk => { output += chunk; });
	}
	const [code] = await once(child, 'close');
	assert.equal(code, 0, output);
	result = JSON.parse(readFileSync(path.join(scratch, 'public/index.html'), 'utf8'));
});

after(async () => {
	await new Promise(resolve => server.close(resolve));
	rmSync(scratch, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
});

test('bare HTTP-prefixed names use the bundle before a global resource', () => {
	assert.equal(result.bundle, 'bundle');
	assert.equal(result.absoluteAsset, 'global');
	assert.equal(result.localImage, 'http-image.jpg');
});

test('HTTP success and the cache-key retry retain their request counts', () => {
	assert.equal(result.success, 'success.txt');
	assert.equal(result.uppercase, 'uppercase.txt');
	assert.equal(result.retry, 'retry.txt');
	assert.equal(result.never, '');
	assert.equal(result.missing, '');
	assert.equal(result.remoteImage, '/img/remote-image.jpeg');
	assert.deepEqual(Object.fromEntries(requests), {
		'/success.txt': 1,
		'/uppercase.txt': 1,
		'/retry.txt': 2,
		'/never.txt': 2,
		'/missing.txt': 1,
		'/remote-image': 1,
	});
});
