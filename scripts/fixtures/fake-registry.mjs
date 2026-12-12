#!/usr/bin/env node
// Fake `curl` for scripts/nesto-pull.spec.mjs and scripts/home-kit.spec.mjs (a `curl` shim on PATH runs
// `node fake-registry.mjs "$@"`). It answers two kinds of URL from the JSON state file $FAKE_REGISTRY:
//   - https://ghcr.io/token and /v2/assaf43/<repo>/{manifests,blobs}/<ref>: an anonymous-token registry, like GHCR.
//     Each image is an OCI index (linux/amd64 + an attestation entry) -> a manifest -> a config blob whose label
//     org.opencontainers.image.revision is the image's revision. Every digest is the sha256 of the body it names.
//   - https://download.docker.com/...: a stand-in for Docker's signing key (setup-wsl.sh).
//   - https://staging.hagaleryonline.co.il/... and https://admin-staging.hagaleryonline.co.il/...: the smoke test.
// State: { repos: { <repo>: { <tag>: <revision> } }, labels?: { "<repo>:<revision>": <label> },
//          fail?: 'token' | 'registry', smoke?: { "<path>": <status> } }.
// Every call appends its argv (never stdin) as one JSON line to $FAKE_CURL_LOG, plus whether a Bearer header came
// on stdin (-K -). The registry answers 401 without that header.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const OWNER = 'assaf43';
export const REGISTRY_TOKEN = 'sentinel-registry-token';
const sha = (body) => `sha256:${createHash('sha256').update(body).digest('hex')}`;

/** The bodies of one image: { index, manifest, config } with their digests. */
export function imageOf(repo, revision, label = revision) {
  const config = Buffer.from(
    JSON.stringify({
      architecture: 'amd64',
      os: 'linux',
      config: { Labels: { 'org.opencontainers.image.revision': label, 'org.opencontainers.image.title': repo } },
    }),
  );
  const manifest = Buffer.from(
    JSON.stringify({
      schemaVersion: 2,
      mediaType: 'application/vnd.oci.image.manifest.v1+json',
      config: { mediaType: 'application/vnd.oci.image.config.v1+json', digest: sha(config), size: config.length },
      layers: [],
    }),
  );
  const attestation = Buffer.from(JSON.stringify({ schemaVersion: 2, attestation: repo + revision }));
  const index = Buffer.from(
    JSON.stringify({
      schemaVersion: 2,
      mediaType: 'application/vnd.oci.image.index.v1+json',
      manifests: [
        {
          mediaType: 'application/vnd.oci.image.manifest.v1+json',
          digest: sha(attestation),
          size: attestation.length,
          platform: { architecture: 'unknown', os: 'unknown' },
        },
        {
          mediaType: 'application/vnd.oci.image.manifest.v1+json',
          digest: sha(manifest),
          size: manifest.length,
          platform: { architecture: 'amd64', os: 'linux' },
        },
      ],
    }),
  );
  return {
    index: { body: index, digest: sha(index) },
    manifest: { body: manifest, digest: sha(manifest) },
    attestation: { body: attestation, digest: sha(attestation) },
    config: { body: config, digest: sha(config) },
  };
}

/** The digest `docker pull <repo>@<digest>` would use for a tag: the index digest. */
export function digestOf(state, repo, tag) {
  const revision = state.repos?.[repo]?.[tag];
  if (!revision) return null;
  return imageOf(repo, revision, state.labels?.[`${repo}:${revision}`] ?? revision).index.digest;
}

/** Every body of a repo by tag or digest. */
function lookup(state, repo, ref, kind) {
  const tags = state.repos?.[repo] ?? {};
  const revisions = [...new Set(Object.values(tags))];
  const images = revisions.map((r) => imageOf(repo, r, state.labels?.[`${repo}:${r}`] ?? r));
  if (kind === 'manifests') {
    if (tags[ref]) return images[revisions.indexOf(tags[ref])].index.body;
    for (const image of images)
      for (const part of [image.index, image.manifest, image.attestation]) if (part.digest === ref) return part.body;
    return null;
  }
  for (const image of images) if (image.config.digest === ref) return image.config.body;
  return null;
}

function smokeAnswer(state, host, path) {
  const status = state.smoke?.[path] ?? state.smoke?.['*'] ?? 200;
  let body = '<!doctype html><html lang="he"><body>ok</body></html>';
  if (path === '/api/health') body = JSON.stringify({ status: 'ok', db: 'up' });
  if (path.startsWith('/api/products')) body = JSON.stringify({ items: [{ slug: 'alba-sofa' }], total: 1 });
  const headers = [`HTTP/2 ${status}`, 'content-type: text/html'];
  if (!state.smokeNoRobots) headers.push('x-robots-tag: noindex, nofollow');
  return { status, body: Buffer.from(body), headers: `${headers.join('\r\n')}\r\n\r\n` };
}

function main(argv) {
  const statePath = process.env.FAKE_REGISTRY;
  const state = statePath && existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : {};
  let out = null;
  let dump = null;
  let write = null;
  let config = null;
  let url = null;
  const resolves = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-o') out = argv[++i];
    else if (arg === '-D') dump = argv[++i];
    else if (arg === '-w') write = argv[++i];
    else if (arg === '-K') config = argv[++i];
    else if (arg === '--resolve') resolves.push(argv[++i]);
    else if (['-H', '--max-time', '--cacert'].includes(arg)) i++;
    else if (/^https?:\/\//.test(arg)) url = arg;
  }
  let stdinConfig = '';
  if (config === '-') stdinConfig = readFileSync(0, 'utf8');
  const bearer = /^header = "Authorization: Bearer ([^"]+)"$/m.exec(stdinConfig)?.[1] ?? null;
  if (process.env.FAKE_CURL_LOG)
    appendFileSync(process.env.FAKE_CURL_LOG, `${JSON.stringify({ argv, bearer: bearer !== null })}\n`);
  if (!url) return 2;
  const { hostname, pathname, search } = new URL(url);

  const send = (body) => {
    if (out) writeFileSync(out, body);
    else process.stdout.write(body);
  };

  if (hostname === 'ghcr.io') {
    if (state.fail === 'registry') return 7;
    if (pathname === '/token') {
      if (state.fail === 'token') return 22;
      send(JSON.stringify({ token: REGISTRY_TOKEN }));
      return 0;
    }
    if (bearer !== REGISTRY_TOKEN) return 22;
    const match = new RegExp(`^/v2/${OWNER}/([a-z0-9-]+)/(manifests|blobs)/([^/]+)$`).exec(pathname);
    const body = match ? lookup(state, match[1], decodeURIComponent(match[3]), match[2]) : null;
    if (!body) return 22;
    send(body);
    return 0;
  }

  if (hostname === 'staging.hagaleryonline.co.il' || hostname === 'admin-staging.hagaleryonline.co.il') {
    // Like real curl inside Caddy's namespace: only `--resolve <this host>:443:127.0.0.1` reaches Caddy; without it
    // the public name does not resolve there (exit 6, http_code 000).
    if (!resolves.includes(`${hostname}:443:127.0.0.1`)) {
      if (write) process.stdout.write(write.replace('%{http_code}', '000'));
      return 6;
    }
    // The staging gate: the -K file must hold the login.
    const login = config && config !== '-' && existsSync(config) ? readFileSync(config, 'utf8') : '';
    const answer = /^user = "/m.test(login)
      ? smokeAnswer(state, hostname, `${pathname}${search}`)
      : { status: 401, body: Buffer.from(''), headers: 'HTTP/2 401\r\n\r\n' };
    send(answer.body);
    if (dump) writeFileSync(dump, answer.headers);
    if (write) process.stdout.write(write.replace('%{http_code}', String(answer.status)));
    return 0;
  }
  // setup-wsl.sh downloads Docker's signing key (the fake gpg reads no key, it prints the fingerprint).
  if (hostname === 'download.docker.com') {
    send('-----BEGIN PGP PUBLIC KEY BLOCK-----\nfake\n-----END PGP PUBLIC KEY BLOCK-----\n');
    return 0;
  }
  return 6;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]))
  process.exitCode = main(process.argv.slice(2));
