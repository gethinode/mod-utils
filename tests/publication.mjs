#!/usr/bin/env node
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

assert.deepEqual(readFileSync('exampleSite/public/probe.txt'), readFileSync('exampleSite/assets/probe.txt'));

const errorDestination = mkdtempSync(path.join(os.tmpdir(), 'mod-utils-publication-error-'));
const errorConfig = path.join(errorDestination, 'config');
mkdirSync(errorConfig);
try {
	const failure = spawnSync('hugo', [
		'-s', 'exampleSite', '--config', 'hugo.toml,publication-error.toml',
		'--destination', errorDestination, '--configDir', errorConfig, '--noBuildLock'
	], {encoding: 'utf8', shell: process.platform === 'win32'});
	if (failure.error) throw failure.error;
	assert.notEqual(failure.status, 0);
	assert.match(failure.stdout + failure.stderr, /publication-test/);
	assert.match(failure.stdout + failure.stderr, /missing\.txt/);
	assert.match(failure.stdout + failure.stderr, /\//);
} finally {
	rmSync(errorDestination, {recursive: true, force: true});
}

console.log('publication check passed (exact bytes and unmatched-pattern error)');
