// Prints the changelog of one version: `node scripts/release-notes.mjs v1.0.0`. Fails if the tag,
// package.json, Cargo.toml and the changelog do not name the same version.
import { readFileSync } from 'node:fs';

const fail = (why) => {
  console.error(why);
  process.exit(1);
};
const version = (process.argv[2] ?? '').replace(/^v/, '');
if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`Not a version tag: ${process.argv[2]}`);

const inPackage = JSON.parse(readFileSync('package.json', 'utf8')).version;
const inCargo = /^version = "(.+)"$/m.exec(readFileSync('Cargo.toml', 'utf8'))?.[1];
if (inPackage !== version) fail(`package.json has ${inPackage}, the tag ${version}`);
if (inCargo !== version) fail(`Cargo.toml has ${inCargo}, the tag ${version}`);

const parts = readFileSync('CHANGELOG.md', 'utf8').replace(/\r\n/g, '\n').split(/^## /m);
const part = parts.find((text) => text.startsWith(`[${version}]`));
const notes = part?.slice(part.indexOf('\n')).trim();
if (!notes) fail(`CHANGELOG.md has nothing about ${version}`);
console.log(notes);
