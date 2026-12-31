import { escapeHtml } from "./safe-html.js";

export const AFTERGLOW_PROGRAM_ID = "Afterg1owgMvi2UpoXsuQUsFYPEXR7MXJQfv3T5B1xGQ";
export const AFTERGLOW_LATEST_PDA = "4CMuo1Av846ucgabiWVtL7Kyub6SGjhfXNz1RoZyfXMk";
export const EPOCH_STAKES_PROGRAM_ID = "Stakes3chUwJJn6hX3Ts5oBP9nJCjd6HRRLyFa1mzYH";
export const MAINNET_GENESIS_HASH = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
export const QUORUM_THRESHOLD_PCT = 60;
export const REFRESH_INTERVAL_MS = 20_000;
const REQUEST_TIMEOUT_MS = 8_500;

export const LATEST_LEN = 175;
export const LATEST_DISC = new Uint8Array([0xee, 0x54, 0x39, 0x5b, 0xde, 0x0a, 0xe5, 0xa7]);
export const MESSAGE_LEN = 94;
const MESSAGE_DOMAIN = "afterglow-attestation";
const MESSAGE_VERSION = 2;

export const CLUSTERS = {
  mainnet: {
    id: "mainnet",
    label: "Mainnet",
    apiBase: "https://mainnet.afterglow.blueshift.gg/api",
    rpcUrl: "https://solana-rpc.publicnode.com",
    rpcLabel: "Publicnode RPC",
    explorerCluster: null,
    genesisHash: MAINNET_GENESIS_HASH,
    isTest: false,
  },
  devnet: {
    id: "devnet",
    label: "Devnet",
    apiBase: "https://devnet.afterglow.blueshift.gg/api",
    rpcUrl: "https://api.devnet.solana.com",
    rpcLabel: "Solana Devnet RPC",
    explorerCluster: "devnet",
    genesisHash: null,
    isTest: true,
  },
  testnet: {
    id: "testnet",
    label: "Testnet",
    apiBase: "https://testnet.afterglow.blueshift.gg/api",
    rpcUrl: "https://api.testnet.solana.com",
    rpcLabel: "Solana Testnet RPC",
    explorerCluster: "testnet",
    genesisHash: null,
    isTest: true,
  },
  edgenet: {
    id: "edgenet",
    label: "Edgenet",
    apiBase: "https://edgenet.afterglow.blueshift.gg/api",
    rpcUrl: null,
    rpcLabel: null,
    explorerCluster: null,
    genesisHash: null,
    isTest: true,
  },
};

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function encodeBase58(bytes) {
  if (!bytes || !bytes.length) return "";
  const digits = [0];
  for (let i = 0; i < bytes.length; i += 1) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j += 1) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let out = "";
  for (let i = 0; i < bytes.length && bytes[i] === 0; i += 1) out += "1";
  for (let i = digits.length - 1; i >= 0; i -= 1) out += BASE58_ALPHABET[digits[i]];
  return out;
}

export function decodeBase64(b64) {
  if (typeof b64 !== "string") throw new Error("Expected base64 string");
  if (typeof atob === "function") {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, "base64"));
}

function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

function readU64LE(bytes, offset) {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
  const value = view.getBigUint64(0, true);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("u64 exceeds safe integer range");
  }
  return Number(value);
}

/**
 * Parses the 175-byte Afterglow Latest PDA account.
 * Layout (little-endian):
 *   0..8   discriminator (sha256("account:Latest")[..8])
 *   8..16  slot u64
 *   16..48 quorum pubkey [u8; 32]
 *   48..80 message_hash [u8; 32]
 *   80     bump u8
 *   81..175 message [u8; 94]:
 *     0..21  "afterglow-attestation"
 *     21     version (2)
 *     22..54 genesis_hash [u8; 32]
 *     54..62 slot u64
 *     62..94 bank_hash [u8; 32]
 */
export function parseLatestAccount(owner, base64Data, expectedGenesisHash = null) {
  if (owner !== AFTERGLOW_PROGRAM_ID) {
    return { ok: false, error: "Unexpected account owner" };
  }
  let bytes;
  try {
    bytes = base64Data instanceof Uint8Array ? base64Data : decodeBase64(base64Data);
  } catch {
    return { ok: false, error: "Invalid base64 data" };
  }
  if (bytes.length !== LATEST_LEN) {
    return { ok: false, error: `Unexpected account length (${bytes.length})` };
  }
  for (let i = 0; i < 8; i += 1) {
    if (bytes[i] !== LATEST_DISC[i]) {
      return { ok: false, error: "Bad Latest discriminator" };
    }
  }

  const slot = readU64LE(bytes, 8);
  const quorumBytes = bytes.subarray(16, 48);
  const messageHashBytes = bytes.subarray(48, 80);
  const bump = bytes[80];
  const message = bytes.subarray(81, 81 + MESSAGE_LEN);

  let messageAllZero = true;
  for (let i = 0; i < message.length; i += 1) {
    if (message[i] !== 0) {
      messageAllZero = false;
      break;
    }
  }

  if (messageAllZero) {
    return {
      ok: true,
      initialized: true,
      hasCheckpoint: false,
      slot: 0,
      quorum: null,
      messageHash: null,
      bump,
      genesisHash: null,
      bankHash: null,
      consistent: slot === 0,
    };
  }

  const domainBytes = message.subarray(0, 21);
  let domain = "";
  for (let i = 0; i < domainBytes.length; i += 1) domain += String.fromCharCode(domainBytes[i]);
  const version = message[21];
  const genesisHash = encodeBase58(message.subarray(22, 54));
  const messageSlot = readU64LE(message, 54);
  const bankHash = bytesToHex(message.subarray(62, 94));
  const quorum = encodeBase58(quorumBytes);
  const messageHash = bytesToHex(messageHashBytes);

  const headerOk = domain === MESSAGE_DOMAIN && version === MESSAGE_VERSION;
  const slotMatches = slot === messageSlot && slot > 0;
  const genesisMatches = expectedGenesisHash ? genesisHash === expectedGenesisHash : true;

  return {
    ok: true,
    initialized: true,
    hasCheckpoint: true,
    slot,
    messageSlot,
    quorum,
    messageHash,
    bump,
    version,
    genesisHash,
    bankHash,
    headerOk,
    slotMatches,
    genesisMatches,
    consistent: headerOk && slotMatches && genesisMatches,
  };
}

export function explorerUrl(kind, value, clusterId = "mainnet") {
  if (!value) return null;
  const cluster = CLUSTERS[clusterId];
  if (!cluster) return null;
  if (clusterId === "edgenet") return null;
  const clean = encodeURIComponent(String(value));
  const path = kind === "tx" ? `tx/${clean}` : kind === "block" ? `block/${clean}` : `address/${clean}`;
  const suffix = cluster.explorerCluster ? `?cluster=${encodeURIComponent(cluster.explorerCluster)}` : "";
  return `https://explorer.solana.com/${path}${suffix}`;
}

export function shortKey(value, head = 4, tail = 4) {
  const s = String(value || "");
  if (s.length <= head + tail + 1) return s;
  return `${s.slice(0, head)}…${s.slice(-tail)}`;
}

export function formatPct(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  if (value === 0) return "0%";
  if (value < 0.01) return "<0.01%";
  return `${Number(value.toFixed(2))}%`;
}

export function formatSlot(slot) {
  if (typeof slot !== "number" || !Number.isFinite(slot) || slot <= 0) return "—";
  return slot.toLocaleString("en-US");
}

export function formatBlockTime(unixSeconds) {
  if (typeof unixSeconds !== "number" || !Number.isFinite(unixSeconds) || unixSeconds <= 0) return "Unavailable";
  const date = new Date(unixSeconds * 1000);
  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: "UTC",
  }) + " UTC";
}

export function formatUpdatedTime(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return null;
  return new Date(ms).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

async function fetchJsonWithTimeout(url, init, fetchImpl, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { ...init, signal: controller.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRpcLatest(cluster, fetchImpl) {
  if (!cluster.rpcUrl) return { ok: false, skipped: true, error: "No public browser RPC for this cluster" };
  try {
    const payload = await fetchJsonWithTimeout(
      cluster.rpcUrl,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getAccountInfo",
          params: [AFTERGLOW_LATEST_PDA, { encoding: "base64", commitment: "finalized" }],
        }),
      },
      fetchImpl,
    );
    if (payload?.error) {
      return { ok: false, error: payload.error.message || "RPC error" };
    }
    const account = payload?.result?.value;
    if (!account) {
      return { ok: true, initialized: false, hasCheckpoint: false, contextSlot: payload?.result?.context?.slot ?? null };
    }
    const parsed = parseLatestAccount(account.owner, account.data?.[0], cluster.genesisHash);
    if (!parsed.ok) return parsed;
    return { ...parsed, contextSlot: payload?.result?.context?.slot ?? null };
  } catch (err) {
    return { ok: false, error: err?.message || "RPC request failed" };
  }
}

async function fetchRpcBlockTime(cluster, slot, fetchImpl) {
  if (!cluster.rpcUrl || !slot || slot <= 0) return null;
  try {
    const payload = await fetchJsonWithTimeout(
      cluster.rpcUrl,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "getBlockTime",
          params: [slot],
        }),
      },
      fetchImpl,
      5_000,
    );
    return typeof payload?.result === "number" ? payload.result : null;
  } catch {
    return null;
  }
}


function isCount(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

async function fetchBlueshiftIndex(cluster, fetchImpl) {
  const get = (path) => fetchJsonWithTimeout(cluster.apiBase + path, { method: "GET" }, fetchImpl)
    .then((value) => ({ ok: true, value }))
    .catch((err) => ({ ok: false, error: err?.name === "AbortError" ? "Timed out" : (err?.message || "Unavailable") }));
  const [summary, checkpoints, pending, validators] = await Promise.all([
    get("/v1/summary"),
    get("/v1/checkpoints?limit=6"),
    get("/v1/pending"),
    get("/v1/validators"),
  ]);
  const summaryOk = summary.ok && summary.value && typeof summary.value === "object"
    && isCount(summary.value.total_validators) && isCount(summary.value.registered_validators);
  if (!summaryOk) {
    return { ok: false, error: summary.ok ? "Malformed summary payload" : summary.error };
  }
  return {
    ok: true,
    summary: summary.value,
    checkpoints: checkpoints.ok && Array.isArray(checkpoints.value) ? checkpoints.value : [],
    checkpointsOk: checkpoints.ok && Array.isArray(checkpoints.value),
    pending: pending.ok && Array.isArray(pending.value) ? pending.value : [],
    pendingOk: pending.ok && Array.isArray(pending.value),
    validators: validators.ok && Array.isArray(validators.value)
      ? validators.value.filter((v) => v && typeof v.vote === "string")
      : null,
  };
}

async function rpcCall(cluster, method, params, fetchImpl, timeoutMs = REQUEST_TIMEOUT_MS) {
  const payload = await fetchJsonWithTimeout(
    cluster.rpcUrl,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 3, method, params }) },
    fetchImpl,
    timeoutMs,
  );
  if (payload?.error) throw new Error(payload.error.message || "RPC error");
  return payload?.result ?? null;
}

async function fetchRpcEpoch(cluster, fetchImpl) {
  if (!cluster.rpcUrl) return null;
  try {
    const info = await rpcCall(cluster, "getEpochInfo", [{ commitment: "finalized" }], fetchImpl, 5_000);
    return isCount(info?.epoch) ? info.epoch : null;
  } catch {
    return null;
  }
}

/**
 * Block time for a slot. getBlockTime fails once a slot leaves the RPC's ledger window,
 * so fall back to the nearest produced block at or after it (bounded scan).
 */
async function fetchSlotTime(cluster, slot, fetchImpl) {
  if (!cluster.rpcUrl || !isCount(slot) || slot <= 0) return null;
  const direct = await fetchRpcBlockTime(cluster, slot, fetchImpl);
  if (direct) return { time: direct, slot, exact: true };
  try {
    const blocks = await rpcCall(cluster, "getBlocks", [slot, slot + 150, { commitment: "finalized" }], fetchImpl, 5_000);
    const near = Array.isArray(blocks) ? blocks.find((b) => isCount(b) && b >= slot) : null;
    if (!near) return null;
    const time = await fetchRpcBlockTime(cluster, near, fetchImpl);
    return time ? { time, slot: near, exact: near === slot } : null;
  } catch {
    return null;
  }
}


function parseLatestPayload(payload, cluster) {
  if (payload?.error) {
    return { ok: false, error: payload.error.message || "RPC error" };
  }
  const account = payload?.result?.value;
  if (!account) {
    return { ok: true, initialized: false, hasCheckpoint: false, contextSlot: payload?.result?.context?.slot ?? null };
  }
  const parsed = parseLatestAccount(account.owner, account.data?.[0], cluster.genesisHash);
  if (!parsed.ok) return parsed;
  return { ...parsed, contextSlot: payload?.result?.context?.slot ?? null };
}

/** One HTTP request for the Latest account and the finalized epoch, so public RPCs see fewer calls. */
async function fetchRpcLatestAndEpoch(cluster, fetchImpl) {
  if (!cluster.rpcUrl) {
    return [{ ok: false, skipped: true, error: "No public browser RPC for this cluster" }, null];
  }
  try {
    const payload = await fetchJsonWithTimeout(
      cluster.rpcUrl,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify([
          { jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [AFTERGLOW_LATEST_PDA, { encoding: "base64", commitment: "finalized" }] },
          { jsonrpc: "2.0", id: 2, method: "getEpochInfo", params: [{ commitment: "finalized" }] },
        ]),
      },
      fetchImpl,
    );
    if (!Array.isArray(payload)) {
      const [rpc, chainEpoch] = await Promise.all([fetchRpcLatest(cluster, fetchImpl), fetchRpcEpoch(cluster, fetchImpl)]);
      return [rpc, chainEpoch];
    }
    const latest = payload.find((item) => item && item.id === 1) || null;
    const epochItem = payload.find((item) => item && item.id === 2) || null;
    const rpc = latest ? parseLatestPayload(latest, cluster) : { ok: false, error: "Missing account result" };
    const chainEpoch = isCount(epochItem?.result?.epoch) ? epochItem.result.epoch : null;
    return [rpc, chainEpoch];
  } catch (err) {
    // A mock or an RPC that rejects batch requests still gets the two single calls.
    // A rate limit or timeout is not retried, so a limited RPC is not asked again.
    const message = err?.message || "";
    if (err?.name !== "AbortError" && !/HTTP 429|HTTP 5\d\d/.test(message)) {
      try {
        const [rpc, chainEpoch] = await Promise.all([fetchRpcLatest(cluster, fetchImpl), fetchRpcEpoch(cluster, fetchImpl)]);
        return [rpc, chainEpoch];
      } catch {
        // fall through
      }
    }
    return [{ ok: false, error: message || "RPC request failed" }, null];
  }
}

/**
 * Fetches live Afterglow state for a cluster from Blueshift's read-only API
 * and (where available) directly from the Latest PDA over public RPC.
 */
export async function fetchClusterSnapshot(clusterId = "mainnet", fetchImpl = fetch) {
  const cluster = CLUSTERS[clusterId] || CLUSTERS.mainnet;
  const [api, rpcPair] = await Promise.all([
    fetchBlueshiftIndex(cluster, fetchImpl),
    fetchRpcLatestAndEpoch(cluster, fetchImpl),
  ]);
  const [rpc, chainEpoch] = rpcPair;

  if (!api.ok && !rpc.ok) {
    return {
      ok: false,
      clusterId: cluster.id,
      fetchedAt: Date.now(),
      api,
      rpc,
      error: "Both Blueshift index and direct RPC are unreachable.",
    };
  }

  const latestSlot = api.ok && api.checkpoints.length
    ? api.checkpoints[0].slot
    : rpc.ok && rpc.hasCheckpoint
      ? rpc.slot
      : api.ok && typeof api.summary.latest_finalized_slot === "number"
        ? api.summary.latest_finalized_slot
        : null;

  const validators = api.ok && Array.isArray(api.validators) ? api.validators : null;
  const registrationSlots = validators
    ? [...new Set(validators.map((v) => v.registered_slot).filter((n) => isCount(n) && n > 0))].sort((a, b) => a - b).slice(0, 8)
    : [];

  const [blockTime, ...registrationTimes] = await Promise.all([
    latestSlot ? fetchRpcBlockTime(cluster, latestSlot, fetchImpl) : Promise.resolve(null),
    ...registrationSlots.map((slot) => fetchSlotTime(cluster, slot, fetchImpl)),
  ]);
  const slotTimes = {};
  registrationSlots.forEach((slot, index) => {
    if (registrationTimes[index]) slotTimes[slot] = registrationTimes[index];
  });

  let rpcCrossCheck = "unavailable";
  if (rpc.ok) {
    if (!rpc.initialized) {
      rpcCrossCheck = "uninitialized";
    } else if (!rpc.hasCheckpoint) {
      rpcCrossCheck = latestSlot ? "mismatch" : "empty";
    } else if (!rpc.consistent) {
      rpcCrossCheck = "inconsistent";
    } else if (!api.ok || !latestSlot) {
      rpcCrossCheck = "rpc-only";
    } else if (rpc.slot === latestSlot) {
      const apiHash = api.checkpoints[0]?.bank_hash;
      rpcCrossCheck = !apiHash || apiHash === rpc.bankHash ? "matches" : "mismatch";
    } else {
      rpcCrossCheck = "lagging";
    }
  }

  return {
    ok: true,
    clusterId: cluster.id,
    fetchedAt: Date.now(),
    api,
    rpc,
    chainEpoch,
    latestSlot,
    blockTime,
    slotTimes,
    rpcCrossCheck,
  };
}

export function formatDateTime(unixSeconds) {
  if (typeof unixSeconds !== "number" || !Number.isFinite(unixSeconds) || unixSeconds <= 0) return null;
  return new Date(unixSeconds * 1000).toLocaleString("en-GB", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC",
  }) + " UTC";
}


function pctWidth(value) {
  return Math.max(0, Math.min(100, Number(value) || 0));
}

function linkOrText(url, text, title = null) {
  const t = escapeHtml(text);
  const ti = title ? ' title="' + escapeHtml(title) + '"' : "";
  return url ? '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer"' + ti + ">" + t + "</a>" : "<span" + ti + ">" + t + "</span>";
}

function renderIntro() {
  return [
    '<div class="ag-intro">',
    '<p class="ag-lede"><strong>Afterglow</strong> is an optional add-on from Blueshift: validators that join it add a quantum-safe signature to regular “checkpoints” of Solana’s history, so there is a record a future quantum computer could not forge.</p>',
    '<p class="ag-intro-meta">Built by Blueshift · <span class="ag-flags">Optional · Experimental · Unaudited</span></p>',
    "</div>",
  ].join("\n");
}

function renderRegistrations(cluster, snapshot, validators, summary) {
  const label = escapeHtml(cluster.label);
  if (!validators) {
    return '<section class="ag-section"><h3>Registered validators</h3><p class="ag-micro">The list of registered validators is unavailable because Blueshift’s index did not return it.</p></section>';
  }
  if (!validators.length) {
    const total = isCount(summary?.total_validators) ? " of the " + escapeHtml(String(summary.total_validators)) + " validators" : "";
    return '<section class="ag-section"><h3>Registered validators</h3><p class="ag-micro">None' + total + " on " + label + " " + (total ? "have" : "has") + " registered a quantum-safe key yet.</p></section>";
  }
  const sorted = [...validators].sort((a, b) => (a.registered_slot || 0) - (b.registered_slot || 0));
  const shown = sorted.slice(0, 8);
  const rows = shown.map((v) => {
    const when = snapshot.slotTimes?.[v.registered_slot];
    const whenText = when ? formatDateTime(when.time) : null;
    const slotUrl = explorerUrl("block", v.registered_slot, cluster.id);
    const voteUrl = explorerUrl("address", v.vote, cluster.id);
    const lockText = v.locked === true ? "Locked key" : v.locked === false ? "Key not locked" : "Lock state unknown";
    const signed = isCount(v.last_signed_slot) && v.last_signed_slot > 0
      ? "Last signed slot " + formatSlot(v.last_signed_slot)
      : "No finalized checkpoint signed yet";
    return '<li class="ag-reg-row">'
      + '<div class="ag-reg-top"><strong>' + linkOrText(voteUrl, shortKey(v.vote, 5, 5), v.vote) + '</strong><span class="ag-reg-stake">' + escapeHtml(formatPct(v.stake_pct)) + " of stake</span></div>"
      + '<div class="ag-reg-sub"><span>Registered ' + (whenText ? escapeHtml(whenText) + " · " : "") + linkOrText(slotUrl, "slot " + formatSlot(v.registered_slot)) + "</span>"
      + "<span>" + escapeHtml(lockText) + " · " + escapeHtml(signed) + "</span></div>"
      + "</li>";
  }).join("");
  const more = sorted.length > shown.length
    ? '<p class="ag-micro">Showing the first ' + shown.length + " of " + sorted.length + " registered validators, earliest first.</p>"
    : "";
  return '<section class="ag-section"><div class="ag-sec-head"><h3>Registered validators</h3><span class="ag-epoch">Earliest first</span></div>'
    + '<ol class="ag-reg-list">' + rows + "</ol>" + more
    + '<p class="ag-micro">From Blueshift’s index. Registration times are the Solana block time of the registration slot.</p></section>';
}

/**
 * Renders the inner HTML of the Afterglow panel body from a snapshot state.
 * Pure function so it can be unit-tested with live and fixture payloads.
 */
export function renderAfterglowBody({
  clusterId = "mainnet",
  snapshot = null,
  loading = false,
  lastGoodAt = null,
  error = false,
  refreshing = false,
  availableSimds = new Set(["0759", "0772", "0791"]),
}) {
  const cluster = CLUSTERS[clusterId] || CLUSTERS.mainnet;
  const label = escapeHtml(cluster.label);

  const testBanner = cluster.isTest
    ? '<p class="ag-test-banner"><strong>Test network (' + label + ")</strong> — activity here is separate from Solana mainnet.</p>"
    : "";

  let mainHtml = renderIntro();

  if (loading && !snapshot && !error) {
    mainHtml += '<div class="ag-state ag-state-loading" role="status"><p class="ag-state-title">Checking ' + label + '…</p><p class="ag-state-sub">Reading Blueshift’s index and the Afterglow record on Solana.</p></div>';
  } else if ((error && !snapshot) || !snapshot || !snapshot.ok) {
    const lastText = lastGoodAt
      ? "Last successful update: " + escapeHtml(formatUpdatedTime(lastGoodAt)) + "."
      : "Nothing has loaded yet in this visit.";
    mainHtml += '<div class="ag-state ag-state-error" role="alert"><p class="ag-state-title">Data unavailable</p><p class="ag-state-sub">Could not reach Blueshift’s ' + label + " index or the public Solana RPC. " + lastText + '</p><button type="button" class="ag-retry-btn" data-ag-action="refresh">Retry now</button></div>';
  } else {
    const apiOk = snapshot.api?.ok;
    const rpcOk = snapshot.rpc?.ok;
    const summary = apiOk ? snapshot.api.summary : null;
    const checkpoints = apiOk ? snapshot.api.checkpoints : [];
    const pending = apiOk ? snapshot.api.pending : [];
    const validators = apiOk ? snapshot.api.validators : null;
    const latestCp = checkpoints[0] || null;
    const hasCheckpoint = Boolean(latestCp || (rpcOk && snapshot.rpc.hasCheckpoint));

    const registeredValidators = summary?.registered_validators;
    const totalValidators = summary?.total_validators;
    const registeredPct = summary?.registered_stake_pct;
    const lockedPct = summary?.locked_stake_pct;
    const lockedValidators = summary?.locked_validators;
    const epoch = summary?.epoch;
    const chainEpoch = snapshot.chainEpoch;

    if (error) {
      mainHtml += '<div class="ag-stale" role="status"><p><strong>Couldn’t refresh.</strong> Showing the last good data'
        + (lastGoodAt ? " from " + escapeHtml(formatUpdatedTime(lastGoodAt)) : "")
        + '.</p><button type="button" class="ag-retry-btn" data-ag-action="refresh">Retry now</button></div>';
    }

    if (!hasCheckpoint) {
      const headline = cluster.id === "mainnet"
        ? "Deployed on mainnet. No finalized checkpoints yet."
        : "Deployed on " + label + ". No finalized checkpoints yet.";
      let sub = "";
      if (apiOk && pending.length > 0) {
        const p = pending[0];
        const signerWord = p.signers === 1 ? "validator is" : "validators are";
        sub = p.signers + " " + signerWord + " sending signatures for slot " + formatSlot(p.slot) + " (" + formatPct(p.signed_stake_pct) + " of stake). A checkpoint is finalized only when signers hold at least " + QUORUM_THRESHOLD_PCT + "% of stake.";
      } else if (apiOk && registeredValidators === 0) {
        sub = "No validator on " + cluster.label + " has registered a quantum-safe key yet, so there is nothing to count toward a checkpoint.";
      } else if (!apiOk && rpcOk) {
        sub = "The Afterglow record on Solana exists and holds no checkpoint yet. Blueshift’s index is not responding right now.";
      } else {
        sub = "A checkpoint is finalized only when validators holding at least " + QUORUM_THRESHOLD_PCT + "% of stake sign it.";
      }
      mainHtml += '<div class="ag-state ag-state-empty"><p class="ag-state-title">' + headline + '</p><p class="ag-state-sub">' + escapeHtml(sub) + "</p></div>";
    } else {
      const slot = latestCp?.slot ?? snapshot.rpc?.slot;
      const signers = latestCp?.signers ?? null;
      const signedPct = latestCp?.signed_stake_pct ?? null;
      const lockedCpPct = latestCp?.locked_stake_pct ?? null;
      const pqFinal = latestCp?.pq_final === true;
      const quorumAddr = latestCp?.quorum ?? snapshot.rpc?.quorum ?? null;
      const bankHash = latestCp?.bank_hash ?? snapshot.rpc?.bankHash ?? null;
      const blockUrl = explorerUrl("block", slot, cluster.id);
      const quorumUrl = explorerUrl("address", quorumAddr, cluster.id);

      let consistencyBadge = "";
      if (snapshot.rpcCrossCheck === "matches") consistencyBadge = '<span class="ag-pill ag-pill-ok">Matches the record on Solana</span>';
      else if (snapshot.rpcCrossCheck === "rpc-only") consistencyBadge = '<span class="ag-pill">Read directly from Solana</span>';
      else if (snapshot.rpcCrossCheck === "lagging") consistencyBadge = '<span class="ag-pill">Solana record at slot ' + escapeHtml(formatSlot(snapshot.rpc?.slot)) + "</span>";
      else if (snapshot.rpcCrossCheck === "mismatch" || snapshot.rpcCrossCheck === "inconsistent") consistencyBadge = '<span class="ag-pill ag-pill-warn">Index and Solana record differ</span>';

      const pqBadge = pqFinal
        ? '<span class="ag-pill ag-pill-ok">Quantum-safe majority: 60%+ locked</span>'
        : lockedCpPct != null
          ? '<span class="ag-pill">Locked signers below 60%</span>'
          : "";

      mainHtml += '<div class="ag-state ag-state-live"><div class="ag-state-row"><p class="ag-state-title">Latest finalized checkpoint</p><div class="ag-pills">' + consistencyBadge + pqBadge + "</div></div>"
        + '<dl class="ag-kv">'
        + "<div><dt>Slot</dt><dd>" + linkOrText(blockUrl, formatSlot(slot)) + "</dd></div>"
        + "<div><dt>Block time</dt><dd>" + escapeHtml(formatBlockTime(snapshot.blockTime)) + "</dd></div>"
        + "<div><dt>Validators that signed</dt><dd>" + (signers != null ? escapeHtml(String(signers)) : "Index unavailable") + "</dd></div>"
        + "<div><dt>Stake that signed</dt><dd>" + (signedPct != null ? escapeHtml(formatPct(signedPct)) : "Index unavailable") + "</dd></div>"
        + "<div><dt>Locked stake that signed</dt><dd>" + (lockedCpPct != null ? escapeHtml(formatPct(lockedCpPct)) : "Unknown") + "</dd></div>"
        + (quorumAddr ? "<div><dt>Checkpoint record</dt><dd>" + linkOrText(quorumUrl, shortKey(quorumAddr, 6, 6), quorumAddr) + "</dd></div>" : "")
        + (bankHash ? '<div class="ag-kv-wide"><dt>Block fingerprint (bank hash)</dt><dd class="ag-mono" title="' + escapeHtml(bankHash) + '">' + escapeHtml(shortKey(bankHash, 10, 10)) + "</dd></div>" : "")
        + "</dl>"
        + '<p class="ag-micro">“Matches the record on Solana” means Blueshift’s index and the onchain record name the same slot and block. This page does not re-check the quantum-safe signatures itself.</p></div>';
    }

    if (apiOk) {
      const regBar = pctWidth(registeredPct);
      const lockBar = pctWidth(lockedPct);
      let epochNote = "";
      if (isCount(chainEpoch) && isCount(epoch) && chainEpoch > epoch) {
        epochNote = '<p class="ag-micro ag-note">Solana is now in epoch ' + escapeHtml(String(chainEpoch)) + ", but Blueshift’s index still reports epoch " + escapeHtml(String(epoch)) + ". The counts below are for epoch " + escapeHtml(String(epoch)) + ".</p>";
      } else if (isCount(chainEpoch) && isCount(epoch) && epoch > chainEpoch) {
        epochNote = '<p class="ag-micro ag-note">Blueshift’s index reports epoch ' + escapeHtml(String(epoch)) + ", ahead of the finalized epoch " + escapeHtml(String(chainEpoch)) + " read from Solana.</p>";
      }
      mainHtml += '<section class="ag-section" aria-label="Progress toward a 60% checkpoint">'
        + '<div class="ag-sec-head"><h3>How close to a checkpoint?</h3>' + (typeof epoch === "number" ? '<span class="ag-epoch">Epoch ' + escapeHtml(String(epoch)) + "</span>" : "") + "</div>"
        + '<p class="ag-micro ag-lead">A checkpoint counts only when validators holding at least 60% of all stake have joined and signed it.</p>'
        + epochNote
        + '<div class="ag-meter" role="img" aria-label="Stake of validators that joined: ' + escapeHtml(formatPct(registeredPct)) + ". Locked stake: " + escapeHtml(formatPct(lockedPct)) + '. Checkpoint threshold: 60%.">'
        + '<span class="ag-meter-tick" style="left:20%"></span><span class="ag-meter-tick" style="left:40%"></span><span class="ag-meter-tick" style="left:80%"></span>'
        + '<div class="ag-meter-fill" style="width:' + regBar + '%"></div><div class="ag-meter-locked" style="width:' + lockBar + '%"></div>'
        + '<span class="ag-meter-mark" style="left:60%" title="60% threshold"></span></div>'
        + '<div class="ag-meter-scale"><span class="ag-scale-0">0%</span><span class="ag-meter-threshold" style="left:60%">60% needed</span><span class="ag-scale-100">100%</span></div>'
        + '<div class="ag-meter-legend"><span><i class="ag-swatch ag-swatch-reg"></i>Stake of validators that joined</span><span><i class="ag-swatch ag-swatch-lock"></i>Of that, stake with a locked key</span></div>'
        + '<dl class="ag-stats">'
        + '<div class="ag-stat-tile"><dt>Validators joined</dt><dd>' + escapeHtml(String(registeredValidators)) + ' <span class="ag-dim">of ' + escapeHtml(String(totalValidators)) + "</span></dd></div>"
        + '<div class="ag-stat-tile"><dt>Their stake</dt><dd>' + escapeHtml(formatPct(registeredPct)) + "</dd></div>"
        + '<div class="ag-stat-tile"><dt>Locked stake</dt><dd>' + escapeHtml(formatPct(lockedPct)) + ' <span class="ag-dim">(' + escapeHtml(String(lockedValidators)) + (lockedValidators === 1 ? " validator)" : " validators)") + "</span></dd></div>"
        + "</dl>"
        + '<details class="ag-explain"><summary>What does “locked” mean?</summary><p>A validator joins by registering a quantum-safe key. At first, its older key can still replace that key after a delay. The validator can switch this off, which “locks” the key so the older key can no longer replace it. Locked stake is the stronger measure.</p></details>'
        + "</section>";
      mainHtml += renderRegistrations(cluster, snapshot, validators, summary);
    } else {
      mainHtml += '<section class="ag-section"><h3>How close to a checkpoint?</h3><p class="ag-micro">How many validators joined is unavailable because Blueshift’s index did not respond.</p></section>';
    }

    if (checkpoints.length > 0) {
      const rows = checkpoints.slice(0, 6).map((cp) => {
        const blockUrl = explorerUrl("block", cp.slot, cluster.id);
        const firstTx = Array.isArray(cp.txs) && cp.txs.length ? cp.txs[0] : null;
        const txUrl = explorerUrl("tx", firstTx, cluster.id);
        return '<li class="ag-cp-row"><div class="ag-cp-top"><strong>' + linkOrText(blockUrl, "Slot " + formatSlot(cp.slot)) + '</strong><span class="ag-cp-meta">'
          + escapeHtml(String(cp.signers)) + " signed · " + escapeHtml(formatPct(cp.signed_stake_pct)) + " of stake · " + escapeHtml(formatPct(cp.locked_stake_pct)) + " locked</span></div>"
          + '<div class="ag-cp-sub"><span>Epoch ' + escapeHtml(String(cp.epoch)) + "</span>"
          + (txUrl ? '<a href="' + escapeHtml(txUrl) + '" target="_blank" rel="noopener noreferrer">Transaction on Explorer</a>' : "")
          + "</div></li>";
      }).join("");
      mainHtml += '<section class="ag-section"><h3>Recent finalized checkpoints</h3><ol class="ag-cp-list">' + rows + "</ol></section>";
    }

    if (apiOk && pending.length > 0) {
      const items = pending.slice(0, 3).map((p) => '<li class="ag-pending-row"><span>Slot ' + escapeHtml(formatSlot(p.slot)) + "</span><span>"
        + escapeHtml(String(p.signers)) + " " + (p.signers === 1 ? "signer" : "signers") + " · " + escapeHtml(formatPct(p.signed_stake_pct)) + " of stake</span></li>").join("");
      mainHtml += '<section class="ag-section"><h3>Signatures still being collected (not final)</h3><ol class="ag-pending-list">' + items + "</ol></section>";
    }

    const apiSourceStatus = apiOk ? escapeHtml(cluster.id) + ".afterglow.blueshift.gg/api" : "Unavailable";
    let rpcSourceStatus = "No public RPC used for this test network";
    if (cluster.rpcUrl) {
      if (!rpcOk) rpcSourceStatus = cluster.rpcLabel + " unavailable, showing Blueshift’s index only";
      else if (!snapshot.rpc.initialized) rpcSourceStatus = cluster.rpcLabel + ": record not created yet";
      else if (!snapshot.rpc.hasCheckpoint) rpcSourceStatus = cluster.rpcLabel + ": record checked, no checkpoint yet";
      else if (snapshot.rpcCrossCheck === "matches") rpcSourceStatus = cluster.rpcLabel + ": record matches the index";
      else rpcSourceStatus = cluster.rpcLabel + ": record at slot " + formatSlot(snapshot.rpc.slot);
    }
    const programUrl = explorerUrl("address", AFTERGLOW_PROGRAM_ID, cluster.id);
    const latestUrl = explorerUrl("address", AFTERGLOW_LATEST_PDA, cluster.id);
    const updatedLabel = formatUpdatedTime(snapshot.fetchedAt);

    mainHtml += '<section class="ag-section ag-sources"><div class="ag-sec-head"><h3>Where these numbers come from</h3>'
      + '<button type="button" class="ag-refresh-btn" data-ag-action="refresh">' + (refreshing ? "Refreshing…" : "Refresh") + "</button></div>"
      + '<ul class="ag-source-list">'
      + '<li><i class="ag-dot ' + (apiOk ? "ag-dot-ok" : "ag-dot-warn") + '"></i><span><strong>Blueshift’s index:</strong> ' + apiSourceStatus + "</span></li>"
      + '<li><i class="ag-dot ' + (rpcOk ? "ag-dot-ok" : "ag-dot-warn") + '"></i><span><strong>Direct read from Solana:</strong> ' + escapeHtml(rpcSourceStatus) + "</span></li>"
      + '<li><i class="ag-dot ag-dot-dim"></i><span><strong>Program:</strong> ' + linkOrText(programUrl, shortKey(AFTERGLOW_PROGRAM_ID, 6, 6), AFTERGLOW_PROGRAM_ID)
      + " · <strong>Latest record:</strong> " + linkOrText(latestUrl, shortKey(AFTERGLOW_LATEST_PDA, 5, 5), AFTERGLOW_LATEST_PDA) + "</span></li>"
      + "</ul>"
      + '<p class="ag-micro">Updated ' + escapeHtml(updatedLabel || "just now") + " · refreshes every 20 seconds while this panel is open.</p></section>";
  }

  const trailLinks = [
    { id: "0759", label: "SIMD-0759", note: "Typed signers (co-authored by Dean Little)" },
    { id: "0772", label: "SIMD-0772", note: "Post-quantum consensus safety" },
    { id: "0791", label: "SIMD-0791", note: "12 KiB transactions" },
  ].filter((item) => availableSimds.has(item.id));

  const trailHtml = trailLinks.length
    ? '<div class="ag-trail-links"><p class="ag-trail-label">Related proposals on this map’s quantum trail</p><div class="ag-trail-chips">'
      + trailLinks.map((item) => '<button type="button" class="ag-chip" data-id="' + escapeHtml(item.id) + '"><strong>' + escapeHtml(item.label) + "</strong> <span>" + escapeHtml(item.note) + "</span></button>").join("")
      + "</div></div>"
    : "";

  mainHtml += '<section class="ag-section ag-caveat"><h3>What Afterglow does not do</h3><ul class="ag-caveat-list">'
    + "<li>Solana’s own finality (Alpenglow) does not wait for Afterglow.</li>"
    + "<li>It does not replace Solana’s planned post-quantum upgrade.</li>"
    + "<li>It is optional, experimental and not audited.</li>"
    + "<li>One ordinary key can still upgrade the Afterglow program and the stake list it relies on.</li>"
    + "</ul>" + trailHtml
    + '<div class="ag-actions"><button type="button" class="ag-share-btn" data-ag-action="copy-link">Copy link to this panel</button>'
    + '<span class="ag-ext-links"><a href="https://afterglow.blueshift.gg/status.html" target="_blank" rel="noopener noreferrer">Blueshift status</a> · <a href="https://github.com/blueshift-gg/afterglow" target="_blank" rel="noopener noreferrer">Source on GitHub</a></span></div>'
    + "</section>";

  if (testBanner) {
    const introEnd = mainHtml.indexOf("</div>") + 6;
    mainHtml = mainHtml.slice(0, introEnd) + "\n" + testBanner + mainHtml.slice(introEnd);
  }
  return mainHtml;
}

/** Builds the shareable address for the panel, keeping any other query settings except a star link. */
export function afterglowShareUrl(href) {
  const url = new URL(href);
  url.searchParams.set("panel", "afterglow");
  url.searchParams.delete("simd");
  url.hash = "";
  return url.toString();
}
