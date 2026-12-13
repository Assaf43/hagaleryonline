#!/usr/bin/env node
// Cross-checks of one production / staging / rehearsal env file (spec 9c, NFR-12), run by deploy/deploy.sh as step 1b
// inside nesto-app:<tag> before anything changes, with the script on stdin:
//   docker run --rm -i --pull never --network none --read-only --cap-drop ALL --user "$(id -u):$(id -g)" \
//     -v <env-file>:/env:ro -v <repo>/docker-compose.prod.yml:/compose.yml:ro \
//     -v <repo>/deploy/cloudflare-ips.txt:/cloudflare-ips.txt:ro \
//     [-v <overlay>:/compose-2.yml:ro ...] [-e EDGE_MODE] \
//     nesto-app:<tag> node - /env /compose.yml /cloudflare-ips.txt [/compose-2.yml ...] < deploy/check-env.mjs
// or from the host: node deploy/check-env.mjs <env-file> [compose-file [cloudflare-ips-file [overlay ...]]]
// (defaults: the docker-compose.prod.yml at the repo root and deploy/cloudflare-ips.txt beside this script; run from
// stdin without a third argument, CF_TRUSTED_RANGES is checked for CIDR syntax only). The overlays are the further
// `-f` files of DEPLOY_COMPOSE_ARGS, in order, merged as Compose merges them (for the keys read here). Plain Node with
// no dependencies and no import / export, so it runs from stdin as well as from a file.
// EDGE_MODE (decision 113): cloudflare-ip (default: Cloudflare connects to a public origin, the 9c-1 rules) or tunnel
// (staging on the home computer: cloudflared in the overlay is Caddy's only client). The env file's value is the
// source of truth; when the process has EDGE_MODE too (deploy.sh forwards the caller's) the two must agree.
// It never prints a value, only variable names and rules. Exit 0 = ok, 1 = problems (all listed), 2 = usage or
// unreadable input. The API checks each value on its own at startup (apps/api/src/config/production-env.ts); this
// file checks what only the whole file can tell: the hosts agree, TRUST_PROXY is the edge network, the Caddy mode and
// TLS source fit the app, and STAGING_AUTH_HASH survives Compose's `$` interpolation.

const fs = process.getBuiltinModule('node:fs');
const path = process.getBuiltinModule('node:path');

const CADDY_ENVS = ['production', 'staging', 'rehearsal'];
const CADDY_TLS_MODES = ['origin', 'auto', 'internal'];
const EDGE_MODES = ['cloudflare-ip', 'tunnel'];

/** The CIDRs of a cloudflare-ips file (one per line, `#` comments). */
function parseCidrList(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

/** `a.b.c.d/n` (n 0-32) or an IPv6 `x:y::z/n` (n 0-128): syntax only. */
function isCidr(value) {
  const match = /^([0-9A-Fa-f.:]+)\/(\d{1,3})$/.exec(value);
  if (!match) return false;
  const bits = Number(match[2]);
  if (match[1].includes(':')) return bits <= 128 && /^[0-9A-Fa-f:]+$/.test(match[1]);
  const parts = match[1].split('.');
  return bits <= 32 && parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}

/**
 * Compose env-file syntax: `NAME=value`, `export NAME=value`, `#` comments, '…' / "…" quotes, ` #` after a value.
 * Returns the values (quotes removed, `$` left as written) and, per name, the quote it was written in ('', "'" or
 * '"'): Compose interpolates `$` in unquoted and double-quoted values only.
 */
function parseEnvFile(text) {
  const env = {};
  const quotes = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2];
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.indexOf(quote, 1) > 0) {
      value = value.slice(1, value.indexOf(quote, 1));
      quotes[match[1]] = quote;
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
      quotes[match[1]] = '';
    }
    env[match[1]] = value;
  }
  return { env, quotes };
}

/**
 * The value a container receives for a value Compose interpolates, or null when Compose would expand part of it:
 * single-quoted is literal; unquoted or double-quoted, `$$` is one `$` and any other `$` starts a variable.
 */
function composeValue(value, quote) {
  if (quote === "'") return value;
  if (value.replace(/\$\$/g, '').includes('$')) return null;
  return value.replace(/\$\$/g, '$');
}

/** A bcrypt hash as `caddy hash-password` prints it: $2a$ / $2b$ / $2y$, a cost of 04-31, 53 more characters. */
const BCRYPT = /^\$2[aby]\$(0[4-9]|[12]\d|3[01])\$[./A-Za-z0-9]{53}$/;

/** `localhost` or a name ending in `.localhost`. */
const isLocalhost = (host) => /^(?:[a-z0-9-]+\.)*localhost$/i.test(host);

/*
 * A small reader for the few compose keys checked here, by indentation (no YAML parser, no dependency). It reads
 * block mappings, `- ` sequences and one-line flow lists; anything else under a key it needs (anchors, aliases, merge
 * keys, `extends`, unknown tags) is reported as unreadable, so the check fails closed instead of guessing.
 */

/** The lines of a compose file without comments (a `#` at the start or after a space) and trailing blanks. */
function composeLines(text) {
  return text.split(/\r?\n/).map((line) => (/^\s*#/.test(line) ? '' : line.replace(/\s+#.*$/, '').replace(/\s+$/, '')));
}
const indentOf = (line) => /^ */.exec(line)[0].length;

/**
 * The entry `key:` among the direct children of the block [from, to) (the first non-empty line sets the child
 * indent). Returns { rest, from, to } (rest: the text after the colon; from / to: the entry's own children), or null.
 */
function entry(lines, from, to, key) {
  let childIndent = -1;
  for (let i = from; i < to; i++) {
    if (!lines[i].trim()) continue;
    if (childIndent < 0) childIndent = indentOf(lines[i]);
    if (indentOf(lines[i]) !== childIndent) continue;
    const match = /^\s*(['"]?)([^'":]+)\1\s*:(?:\s+(.*))?$/.exec(lines[i]);
    if (!match || match[2] !== key) continue;
    let end = i + 1;
    while (end < to && (!lines[end].trim() || indentOf(lines[end]) > childIndent)) end++;
    return { rest: (match[3] ?? '').trim(), from: i + 1, to: end };
  }
  return null;
}

/** The entry at a key path from the top of the file, or null. */
function at(lines, keys) {
  let block = { rest: '', from: 0, to: lines.length };
  for (const key of keys) {
    block = entry(lines, block.from, block.to, key);
    if (!block) return null;
  }
  return block;
}

/** True when the entry has child lines. */
const hasChildren = (lines, block) => lines.slice(block.from, block.to).some((line) => line.trim());

/** A plain scalar, quotes removed, or null when it is not one (empty, flow collection, anchor, alias, tag). */
function scalar(text) {
  const value = text.trim();
  if (!value || /^[[{&*!|>]/.test(value)) return null;
  const quoted = /^(['"])(.*)\1$/.exec(value);
  return quoted ? quoted[2] : value;
}

/** The subnet of `networks: <name>: ... subnet:` (the first `subnet:` line under it), or null. */
function networkSubnet(lines, name) {
  const network = at(lines, ['networks', name]);
  if (!network) return null;
  for (let i = network.from; i < network.to; i++) {
    const subnet = /^\s+(?:-\s+)?subnet:\s*['"]?([0-9A-Fa-f.:/]+)['"]?\s*$/.exec(lines[i]);
    if (subnet) return subnet[1];
  }
  return null;
}
const edgeSubnet = (lines) => networkSubnet(lines, 'edge');

/**
 * One file's `services.caddy.ports`: null when the file does not set it, { error } when it cannot be read, else
 * { mode: 'append' | 'replace', count }. Compose appends a later file's `ports` to the earlier ones; only `!reset`
 * (back to none) or `!override` (this list only) replace them.
 */
function caddyPorts(lines) {
  const caddy = at(lines, ['services', 'caddy']);
  if (!caddy) return null;
  if (caddy.rest) return { error: true };
  for (const key of ['<<', 'extends']) if (entry(lines, caddy.from, caddy.to, key)) return { error: true };
  const ports = entry(lines, caddy.from, caddy.to, 'ports');
  if (!ports) return null;
  const tag = /^(!\S+)\s*(.*)$/.exec(ports.rest);
  const name = tag?.[1] ?? '';
  const value = tag ? tag[2] : ports.rest;
  if (name && name !== '!reset' && name !== '!override') return { error: true };
  let count;
  if (value) {
    if (hasChildren(lines, ports)) return { error: true };
    const flow = /^\[(.*)\]$/.exec(value);
    if (!flow || /[[\]{}&*]/.test(flow[1])) return { error: true };
    count = flow[1].trim() ? flow[1].split(',').length : 0;
  } else if (hasChildren(lines, ports)) {
    const items = lines.slice(ports.from, ports.to).filter((line) => line.trim());
    const itemIndent = indentOf(items[0]);
    if (!/^\s*-(\s|$)/.test(items[0]) || items.some((line) => indentOf(line) < itemIndent)) return { error: true };
    if (items.some((line) => /(^|\s)[&*][^\s]/.test(line) || /^\s*-?\s*<</.test(line))) return { error: true };
    count = items.filter((line) => indentOf(line) === itemIndent && /^\s*-(\s|$)/.test(line)).length;
  } else {
    // `ports:` alone is null: only `!reset` gives it a meaning.
    if (name !== '!reset') return { error: true };
    count = 0;
  }
  if (name === '!reset') return { mode: 'replace', count: 0 };
  return { mode: name === '!override' ? 'replace' : 'append', count };
}

/**
 * The network names of `services.<service>.networks` in one file (list, flow list or map form): null when the file
 * does not set them, ['?'] when they cannot be read. Compose merges a service's networks over the files (a union).
 */
function serviceNetworks(lines, service) {
  const networks = at(lines, ['services', service, 'networks']);
  if (!networks) return null;
  if (networks.rest) {
    const flow = /^\[(.*)\]$/.exec(networks.rest);
    if (!flow || /[[\]{}&*]/.test(flow[1])) return ['?'];
    return flow[1]
      .split(',')
      .map((name) => scalar(name) ?? '?')
      .filter((name) => name !== '');
  }
  const items = lines.slice(networks.from, networks.to).filter((line) => line.trim());
  if (!items.length) return ['?'];
  const childIndent = indentOf(items[0]);
  return items
    .filter((line) => indentOf(line) === childIndent)
    .map((line) => {
      const listed = /^\s*-\s+(\S+)$/.exec(line);
      if (listed) return scalar(listed[1]) ?? '?';
      const keyed = /^\s*(['"]?)([A-Za-z0-9_.-]+)\1\s*:/.exec(line);
      return keyed ? keyed[2] : '?';
    });
}

/**
 * `services.cloudflared.networks.tunnel.ipv4_address` of one file: undefined when the file does not touch cloudflared's
 * networks, null when it does but gives no readable fixed address on `tunnel`, else the address.
 */
function cloudflaredAddress(lines) {
  const networks = at(lines, ['services', 'cloudflared', 'networks']);
  if (!networks) return undefined;
  if (networks.rest) return null;
  const tunnel = entry(lines, networks.from, networks.to, 'tunnel');
  if (!tunnel || tunnel.rest) return null;
  const address = entry(lines, tunnel.from, tunnel.to, 'ipv4_address');
  return address ? scalar(address.rest) : null;
}

/** What check() needs from the compose files, merged in order. */
function readCompose(texts) {
  const files = texts.map(composeLines);
  const subnets = files.map(edgeSubnet);
  let ports = 0;
  let portsUnreadable = false;
  let cloudflared;
  let tunnelSubnet = null;
  const cloudflaredNetworks = new Set();
  const caddyNetworks = new Set();
  for (const lines of files) {
    const own = caddyPorts(lines);
    if (own?.error) portsUnreadable = true;
    else if (own) ports = own.mode === 'replace' ? own.count : ports + own.count;
    const address = cloudflaredAddress(lines);
    if (address !== undefined) cloudflared = address;
    tunnelSubnet = networkSubnet(lines, 'tunnel') ?? tunnelSubnet;
    for (const name of serviceNetworks(lines, 'cloudflared') ?? []) cloudflaredNetworks.add(name);
    for (const name of serviceNetworks(lines, 'caddy') ?? []) caddyNetworks.add(name);
  }
  return {
    subnet: subnets[0],
    subnetsAgree: subnets.every((subnet) => subnet === null || subnet === subnets[0]),
    caddyPorts: portsUnreadable ? null : ports,
    cloudflared: cloudflared ?? null,
    tunnelSubnet,
    cloudflaredNetworks: [...cloudflaredNetworks],
    caddyNetworks: [...caddyNetworks],
  };
}

/** An IPv4 address as a number, or null. */
function ipv4(value) {
  const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value ?? '');
  if (!parts || parts.slice(1).some((p) => Number(p) > 255)) return null;
  return parts.slice(1).reduce((n, p) => n * 256 + Number(p), 0);
}

/** True when an IPv4 address lies inside an IPv4 CIDR. */
function inSubnet(address, cidr) {
  const [base, bitsText] = (cidr ?? '').split('/');
  const ip = ipv4(address);
  const net = ipv4(base);
  const bits = Number(bitsText);
  if (ip === null || net === null || !(bits >= 0 && bits <= 32)) return false;
  const size = 2 ** (32 - bits);
  return Math.floor(ip / size) === Math.floor(net / size);
}

/** True when two IPv4 CIDRs share any address. */
function overlaps(a, b) {
  const [baseA, bitsA] = (a ?? '').split('/');
  const [baseB, bitsB] = (b ?? '').split('/');
  if (ipv4(baseA) === null || ipv4(baseB) === null) return false;
  return Number(bitsA) <= Number(bitsB) ? inSubnet(baseB, a) : inSubnet(baseA, b);
}

/** The lower-case host name of an URL, or null. */
function hostOf(value) {
  try {
    return new URL(value).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** One line per problem (names and rules only). */
function check({ env, quotes }, compose, cloudflare, processEdgeMode) {
  const { subnet } = compose;
  const problems = [];
  const get = (name) => (env[name] ?? '').trim();
  const need = (name) => {
    if (get(name)) return true;
    problems.push(`${name}: missing`);
    return false;
  };
  const sameHost = (hostName, urlName) => {
    if (!need(urlName)) return;
    const host = hostOf(get(urlName));
    if (!host) problems.push(`${urlName}: not a URL`);
    else if (get(hostName) && host !== get(hostName).toLowerCase())
      problems.push(`${hostName}: must be the host of ${urlName}`);
  };

  // Hosts: Caddy's site names, the URLs the API builds and the SSR's allowed hosts must be one and the same.
  const siteHost = need('SITE_HOST');
  if (need('NG_ALLOWED_HOSTS') && siteHost) {
    const allowed = get('NG_ALLOWED_HOSTS')
      .split(',')
      .map((host) => host.trim().toLowerCase());
    if (!allowed.includes(get('SITE_HOST').toLowerCase())) problems.push('NG_ALLOWED_HOSTS: must list SITE_HOST');
  }
  sameHost('SITE_HOST', 'SITE_URL');
  sameHost('SITE_HOST', 'STOREFRONT_URL');
  need('ADMIN_HOST');
  sameHost('ADMIN_HOST', 'ADMIN_URL');

  // Only Caddy's network may set X-Forwarded-For.
  if (need('TRUST_PROXY') && get('TRUST_PROXY') !== subnet)
    problems.push('TRUST_PROXY: must be the edge subnet of docker-compose.prod.yml (networks.edge)');
  if (!compose.subnetsAgree) problems.push('networks.edge: the compose files disagree on the edge subnet');

  // How Cloudflare reaches Caddy. The env file decides; a deploy that asks for another mode stops here.
  const edgeMode = get('EDGE_MODE') || 'cloudflare-ip';
  if (!EDGE_MODES.includes(edgeMode)) problems.push('EDGE_MODE: must be cloudflare-ip or tunnel');
  if (processEdgeMode && processEdgeMode !== edgeMode)
    problems.push("EDGE_MODE: the deploy's EDGE_MODE differs from the env file (the env file decides)");
  const tunnel = edgeMode === 'tunnel';

  // The Caddy mode, the app mode and indexing move together (Compose defaults APP_ENV to production, SEO_INDEXING to
  // false).
  const appProduction = (get('APP_ENV') || 'production') === 'production';
  if (need('CADDY_ENV')) {
    const caddy = get('CADDY_ENV');
    if (!CADDY_ENVS.includes(caddy)) problems.push('CADDY_ENV: must be production, staging or rehearsal');
    else if ((caddy === 'production') !== appProduction)
      problems.push('CADDY_ENV, APP_ENV: production on both or on neither');
    if (tunnel && caddy === 'production')
      problems.push('EDGE_MODE: tunnel is refused with CADDY_ENV=production (9f decides how production connects)');
    else if (tunnel && caddy !== 'staging') problems.push('EDGE_MODE: tunnel only with CADDY_ENV=staging');
    if (tunnel && caddy === 'staging') {
      // Behind the tunnel Caddy's only client is the cloudflared container: Caddy trusts its CF-Connecting-IP from
      // that one fixed address, serves its own internal certificate (cloudflared verifies it) and publishes nothing.
      const ranges = get('CF_TRUSTED_RANGES').split(/\s+/).filter(Boolean);
      // cloudflared sits alone with Caddy on the `tunnel` network (never on `edge`, where it could reach the API, the
      // storefront and MinIO directly); Caddy joins it too. TRUST_PROXY stays the edge subnet: the API sees Caddy there.
      const tunnelNet = compose.tunnelSubnet;
      if (!tunnelNet || !isCidr(tunnelNet) || ipv4(tunnelNet.split('/')[0]) === null)
        problems.push('networks.tunnel: needs an IPv4 subnet (in the overlay)');
      else if (overlaps(tunnelNet, subnet)) problems.push('networks.tunnel: its subnet overlaps the edge subnet');
      if (!compose.cloudflared || ipv4(compose.cloudflared) === null)
        problems.push('services.cloudflared: needs a fixed ipv4_address on the tunnel network (in the overlay)');
      else if (tunnelNet && !inSubnet(compose.cloudflared, tunnelNet))
        problems.push('services.cloudflared: ipv4_address must be inside the tunnel subnet');
      if (compose.cloudflaredNetworks.some((name) => name !== 'tunnel'))
        problems.push('services.cloudflared: must be on the tunnel network only');
      if (!compose.caddyNetworks.includes('tunnel'))
        problems.push('services.caddy: must join the tunnel network (cloudflared reaches it there)');
      if (!ranges.length) problems.push('CF_TRUSTED_RANGES: missing');
      else if (ranges.some((range) => !isCidr(range))) problems.push('CF_TRUSTED_RANGES: every entry must be a CIDR');
      else if (ranges.length !== 1 || !compose.cloudflared || ranges[0] !== `${compose.cloudflared}/32`)
        problems.push(
          'CF_TRUSTED_RANGES: must be exactly the cloudflared address as one /32 when EDGE_MODE=tunnel (services.cloudflared.networks.tunnel.ipv4_address)',
        );
      if (get('CADDY_TLS') !== 'internal') problems.push('CADDY_TLS: must be internal when EDGE_MODE=tunnel');
      if (!get('CLOUDFLARED_TOKEN')) problems.push('CLOUDFLARED_TOKEN: required when EDGE_MODE=tunnel');
      if (compose.caddyPorts === null)
        problems.push('services.caddy: cannot read its ports from the compose files (EDGE_MODE=tunnel needs none)');
      else if (compose.caddyPorts > 0)
        problems.push("services.caddy: publishes ports; EDGE_MODE=tunnel needs none (the overlay's ports: !reset [])");
    } else if (caddy === 'production' || caddy === 'staging') {
      // Caddy believes the client IP header only from these ranges; staging and production sit behind Cloudflare,
      // and the set must be exactly deploy/cloudflare-ips.txt (a refreshed list means a regenerated env file).
      const ranges = get('CF_TRUSTED_RANGES').split(/\s+/).filter(Boolean);
      if (!ranges.length) problems.push('CF_TRUSTED_RANGES: missing');
      else if (ranges.some((range) => !isCidr(range))) problems.push('CF_TRUSTED_RANGES: every entry must be a CIDR');
      else if (cloudflare) {
        const given = new Set(ranges.map((range) => range.toLowerCase()));
        const listed = new Set(cloudflare.map((range) => range.toLowerCase()));
        if ([...given].some((range) => !listed.has(range)))
          problems.push('CF_TRUSTED_RANGES: every entry must be listed in deploy/cloudflare-ips.txt');
        if ([...listed].some((range) => !given.has(range)))
          problems.push('CF_TRUSTED_RANGES: must hold every range of deploy/cloudflare-ips.txt');
      }
      // Cloudflare (Full strict) talks to the origin with its Origin CA certificate, never Caddy's own.
      if (get('CADDY_TLS') !== 'origin') problems.push(`CADDY_TLS: must be origin when CADDY_ENV=${caddy}`);
      const originDir = get('CADDY_ORIGIN_DIR').replace(/[\\/]+$/, '');
      if (!originDir || /(^|[\\/])no-origin$/.test(originDir))
        problems.push(`CADDY_ORIGIN_DIR: must be the Origin CA folder when CADDY_ENV=${caddy}`);
    }
    // The rehearsal is local only: localhost names and Caddy's own (local) certificates.
    if (caddy === 'rehearsal') {
      for (const name of ['SITE_HOST', 'ADMIN_HOST'])
        if (get(name) && !isLocalhost(get(name)))
          problems.push(`${name}: must be localhost or end in .localhost when CADDY_ENV=rehearsal`);
      if (get('CADDY_TLS') && get('CADDY_TLS') !== 'auto')
        problems.push('CADDY_TLS: must be auto (or empty) when CADDY_ENV=rehearsal');
    }
    if (caddy === 'staging')
      for (const name of ['STAGING_AUTH_USER', 'STAGING_AUTH_HASH'])
        if (!get(name)) problems.push(`${name}: required when CADDY_ENV=staging`);
  }
  if (get('CADDY_TLS') && !CADDY_TLS_MODES.includes(get('CADDY_TLS')))
    problems.push('CADDY_TLS: must be origin, auto or internal');
  // A bcrypt hash is full of `$`: unquoted or in double quotes Compose expands `$2a`, `$14`, ... and Caddy gets a
  // stub. It must be in single quotes (or have every `$` doubled).
  if (get('STAGING_AUTH_HASH')) {
    const hash = composeValue(get('STAGING_AUTH_HASH'), quotes.STAGING_AUTH_HASH ?? '');
    if (hash === null)
      problems.push("STAGING_AUTH_HASH: Compose would expand its '$': write it in single quotes, or every '$' as '$$'");
    else if (!BCRYPT.test(hash)) problems.push('STAGING_AUTH_HASH: must be a bcrypt hash (caddy hash-password)');
  }
  if ((get('SEO_INDEXING') === 'true') !== appProduction)
    problems.push('SEO_INDEXING: true exactly when APP_ENV is production');
  return problems;
}

function main(argv) {
  const [envFile, composeArg, cloudflareArg, ...overlays] = argv;
  if (!envFile) {
    process.stderr.write(
      'Usage: node deploy/check-env.mjs <env-file> [compose-file [cloudflare-ips-file [overlay-compose-file ...]]]\n',
    );
    return 2;
  }
  // From a file: the compose file beside the repo root; from stdin (`node -`): the working directory's.
  const script = process.argv[1];
  const fromFile = script && script !== '-' && script.endsWith('check-env.mjs');
  const composeFile =
    composeArg ??
    (fromFile ? path.join(path.dirname(script), '..', 'docker-compose.prod.yml') : 'docker-compose.prod.yml');

  const cloudflareFile = cloudflareArg ?? (fromFile ? path.join(path.dirname(script), 'cloudflare-ips.txt') : null);

  let envText;
  const composeTexts = [];
  let cloudflare = null;
  try {
    envText = fs.readFileSync(envFile, 'utf8');
  } catch {
    process.stderr.write('check-env: cannot read the env file\n');
    return 2;
  }
  for (const file of [composeFile, ...overlays]) {
    try {
      composeTexts.push(fs.readFileSync(file, 'utf8'));
    } catch {
      process.stderr.write('check-env: cannot read the compose file\n');
      return 2;
    }
  }
  if (cloudflareFile) {
    try {
      cloudflare = parseCidrList(fs.readFileSync(cloudflareFile, 'utf8'));
    } catch {
      process.stderr.write('check-env: cannot read the Cloudflare ranges file\n');
      return 2;
    }
  }
  const compose = readCompose(composeTexts);
  if (!compose.subnet) {
    process.stderr.write('check-env: could not read the edge subnet (networks.edge ... subnet:) of the compose file\n');
    return 2;
  }

  const problems = check(parseEnvFile(envText), compose, cloudflare, (process.env.EDGE_MODE ?? '').trim());
  if (problems.length) {
    process.stderr.write(`check-env: the env file has ${problems.length} problem(s):\n`);
    for (const line of problems) process.stderr.write(`- ${line}\n`);
    return 1;
  }
  process.stdout.write('check-env: ok\n');
  return 0;
}

process.exitCode = main(process.argv.slice(2));
