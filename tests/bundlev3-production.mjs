import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

test('equal production bundle inputs share an output and distinct inputs retain their bytes', t => {
	const scratch = mkdtempSync(path.join(os.tmpdir(), 'mod-utils-bundlev3-production-'));
	t.after(() => rmSync(scratch, {recursive: true, force: true, maxRetries: 5, retryDelay: 100}));
	const languages = {
		en: {entry: 'shared-entry', options: 'shared-options'},
		fr: {entry: 'shared-entry', options: 'french-options'},
		nl: {entry: 'shared-entry', options: 'shared-options'},
		de: {entry: 'german-entry', options: 'shared-options'},
	};
	let config = `baseURL = 'https://example.org/stage/'
defaultContentLanguage = 'en'
defaultContentLanguageInSubdir = true
disableKinds = ['404', 'RSS', 'taxonomy', 'term', 'sitemap']
`;
	for (const [language, {entry, options}] of Object.entries(languages)) {
		const content = path.join(scratch, 'content', language);
		mkdirSync(content, {recursive: true});
		writeFileSync(path.join(content, '_index.md'), `+++\ntitle = "${language}"\n+++\n`);
		config += `
[languages.${language}]
contentDir = 'content/${language}'
[languages.${language}.params]
entry = '${entry}'
options = '${options}'
`;
	}
	writeFileSync(path.join(scratch, 'hugo.toml'), config);
	const layouts = path.join(scratch, 'layouts');
	const utilities = path.join(layouts, '_partials/utilities');
	const assets = path.join(scratch, 'assets/js');
	mkdirSync(utilities, {recursive: true});
	mkdirSync(assets, {recursive: true});
	cpSync(path.join(root, 'layouts/_partials/utilities'), utilities, {recursive: true});
	cpSync(path.join(root, 'data'), path.join(scratch, 'data'), {recursive: true});
	writeFileSync(path.join(assets, 'probe.js'), `import * as params from '@params';
document.documentElement.dataset.entry = {{ .Site.Params.entry | jsonify }};
document.documentElement.dataset.options = params.variant;
`);
	writeFileSync(path.join(layouts, 'home.html'), `
{{- $bundle := partial "utilities/bundlev3.html" (dict "page" . "match" "js/probe.js"
    "filename" "js/probe.bundle.js" "params" (dict "variant" site.Params.options)) -}}
{{- $script := $bundle.bundle | fingerprint -}}
{{- jsonify (dict "src" $script.RelPermalink "integrity" $script.Data.Integrity) -}}
`);

	const result = spawnSync('hugo', ['--environment', 'production', '--printPathWarnings'], {
		cwd: scratch,
		encoding: 'utf8',
		env: {...process.env, HUGO_CACHEDIR: path.join(scratch, 'cache')},
		shell: process.platform === 'win32',
	});
	if (result.error) throw result.error;
	const log = result.stdout + result.stderr;
	assert.equal(result.status, 0, log);
	assert.doesNotMatch(log, /Duplicate target paths:[^\r\n]*[\\/]js[\\/]probe\.bundle\./, log);

	const output = path.join(scratch, 'public');
	const references = {};
	for (const [language, {entry, options}] of Object.entries(languages)) {
		const ref = JSON.parse(readFileSync(path.join(output, language, 'index.html'), 'utf8'));
		assert.match(ref.src, /^\/stage\/js\/probe\.bundle\.[0-9a-f]{64}\.js$/);
		const bytes = readFileSync(path.join(output, ref.src.slice('/stage/'.length)));
		const hash = createHash('sha256').update(bytes).digest();
		assert.equal(ref.src, `/stage/js/probe.bundle.${hash.toString('hex')}.js`);
		assert.equal(ref.integrity, `sha256-${hash.toString('base64')}`);
		assert.ok(bytes.includes(entry), `${language}: rendered entry text missing`);
		assert.ok(bytes.includes(options), `${language}: build parameters missing`);
		references[language] = ref;
	}
	assert.deepEqual(references.en, references.nl);
	assert.equal(new Set(Object.values(references).map(ref => ref.src)).size, 3);
});
