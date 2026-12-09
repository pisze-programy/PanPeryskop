#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');
const BACKEND = join(ROOT, 'backend');
const OUT_DIR = join(BACKEND, 'dist');
const ESBUILD = join(BACKEND, 'node_modules', '.bin', 'esbuild');

mkdirSync(OUT_DIR, { recursive: true });

function build(entry, out) {
  execFileSync(
    ESBUILD,
    [entry, '--bundle', '--platform=node', '--format=esm', '--external:node:*', `--outfile=${out}`],
    { stdio: 'inherit' },
  );
  console.log(`built ${out}`);
}

const VPS_DIR = join(BACKEND, 'src', 'seed', 'executors', 'vps');

build(join(VPS_DIR, 'seedJob.ts'), join(OUT_DIR, 'seed-job.mjs'));
build(join(VPS_DIR, 'contentJob.ts'), join(OUT_DIR, 'content-job.mjs'));
build(join(VPS_DIR, 'viatorJob.ts'), join(OUT_DIR, 'viator-job.mjs'));
build(join(VPS_DIR, 'cleanupJob.ts'), join(OUT_DIR, 'cleanup-job.mjs'));
build(join(VPS_DIR, 'travelCli.ts'), join(OUT_DIR, 'travel.mjs'));
build(join(VPS_DIR, 'holidaysJob.ts'), join(OUT_DIR, 'holidays-job.mjs'));
