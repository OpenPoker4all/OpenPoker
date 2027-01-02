// SPDX-License-Identifier: AGPL-3.0-only
// Run from the trainer host. Only the operator's existing SSH path accepts writes.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { project } from '../app/server/academy/checkpoint.js';

const [source, host, folder, target] = process.argv.slice(2);
if (
  !source ||
  !/^[-\w.]+$/.test(host || '') ||
  host.startsWith('-') ||
  !/^\w[\w-]*$/.test(folder || '') ||
  !['production', 'staging'].includes(target)
)
  throw Error('Usage: node tools/academy-sync.mjs SOURCE SSH_ALIAS APP_DIRECTORY staging|production');
const data = project(JSON.parse(readFileSync(source, 'utf8')));
const age = Date.now() - data.saved;
if (age < -60000 || age > 900000) throw Error('Trainer checkpoint is stale or future dated');
const bytes = Buffer.from(JSON.stringify(data));
if (bytes.length > 16000000) throw Error('Checkpoint too large');
const hash = createHash('sha256').update(bytes).digest('hex');
const compose = target === 'production' ? 'compose.yml' : 'compose.staging.yml';
const receiver = `
const fs=require("node:fs");
const path=process.env.DANGG_ACADEMY_FILE;
if(path!=="/data/academy-profiles.json")throw Error("Unexpected destination");
const bytes=require("node:zlib").gunzipSync(fs.readFileSync(0),{maxOutputLength:16000000});
if(require("node:crypto").createHash("sha256").update(bytes).digest("hex")!=="${hash}")throw Error("Checksum mismatch");
const old=JSON.parse(fs.readFileSync(path));
const next=JSON.parse(bytes);
if(old.saved>=next.saved||old.bots[0].events>next.bots[0].events)throw Error("Refusing replay or regression");
const tmp=path+"."+require("node:crypto").randomUUID();
try{
fs.writeFileSync(tmp,bytes,{mode:0o600,flag:"wx",flush:true});
fs.renameSync(tmp,path);
}finally{fs.rmSync(tmp,{force:true})}
console.log("Published",next.saved,next.bots[0].events);
`;
const command =
  'cd ~/' +
  folder +
  '/deploy && flock -n .maintenance.lock docker compose -f ' +
  compose +
  " exec -T game node -e '" +
  receiver +
  "'";
const result = spawnSync(
  'ssh',
  [
    '-oBatchMode=yes',
    '-oConnectTimeout=12',
    '-oServerAliveInterval=10',
    '-oServerAliveCountMax=2',
    host,
    command,
  ],
  { input: gzipSync(bytes), timeout: 90000, stdio: ['pipe', 'inherit', 'inherit'] },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
