#!/usr/bin/env node
/**
 * Reference pictures for the diner's visual tests (P3-T02.c) are made on CI's Linux machine,
 * because fonts and anti-aliasing differ elsewhere. A test whose reference is missing keeps its
 * picture in `test-results/new-references/`; CI then prints it into the job's log, and this
 * script saves it from that log into the repository.
 *
 *   node scripts/visual-references.mjs print           (CI) prints every new picture
 *   node scripts/visual-references.mjs save job.log    saves the pictures found in a job log
 *
 * A job's log: `gh api repos/{owner}/{repo}/actions/jobs/{job_id}/logs > job.log`.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.join('test-results', 'new-references');
const BEGIN = 'VISUAL-REFERENCE-BEGIN ';
const END = 'VISUAL-REFERENCE-END ';
const LINE = 'VR ';
const CHUNK = 8000;

function files(directory) {
  let found = [];
  let entries;
  try {
    entries = readdirSync(directory);
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(directory, entry);
    if (statSync(full).isDirectory()) found = found.concat(files(full));
    else if (entry.endsWith('.png')) found.push(full);
  }
  return found;
}

function print() {
  const pictures = files(ROOT);
  if (pictures.length === 0) {
    console.log('No new reference pictures.');
    return;
  }
  for (const file of pictures) {
    const target = path.relative(ROOT, file).split(path.sep).join('/');
    const base64 = readFileSync(file).toString('base64');
    console.log(`${BEGIN}${target}`);
    for (let at = 0; at < base64.length; at += CHUNK) {
      console.log(`${LINE}${base64.slice(at, at + CHUNK)}`);
    }
    console.log(`${END}${target}`);
  }
  console.log(`${String(pictures.length)} new reference picture(s) printed above.`);
}

/** Saves only paths under e2e/, ending in .png, with no way out of it. */
function safeTarget(target) {
  const normal = path.posix.normalize(target);
  if (!normal.startsWith('e2e/') || !normal.endsWith('.png') || normal.includes('..')) {
    throw new Error(`refusing to write ${target}`);
  }
  return normal;
}

function save(logFile) {
  // Each line of a job log starts with a timestamp and a space.
  const lines = readFileSync(logFile, 'utf8')
    .split('\n')
    .map((line) => line.replace(/^\S+Z /, '').trimEnd());
  let current = null;
  let saved = 0;
  for (const line of lines) {
    if (line.startsWith(BEGIN)) {
      current = { target: safeTarget(line.slice(BEGIN.length)), parts: [] };
    } else if (current && line.startsWith(LINE)) {
      current.parts.push(line.slice(LINE.length));
    } else if (current && line.startsWith(END)) {
      mkdirSync(path.dirname(current.target), { recursive: true });
      writeFileSync(current.target, Buffer.from(current.parts.join(''), 'base64'));
      console.log(`saved ${current.target}`);
      saved += 1;
      current = null;
    }
  }
  console.log(`${String(saved)} picture(s) saved.`);
}

const [command, argument] = process.argv.slice(2);
if (command === 'print') print();
else if (command === 'save' && argument) save(argument);
else {
  console.error('usage: visual-references.mjs print | save <job.log>');
  process.exit(2);
}
