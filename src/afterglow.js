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

async function fetchBlueshiftIndex(cluster, fetchImpl) {
  try {
    const [summary, checkpoints, pending] = await Promise.all([
      fetchJsonWithTimeout(`${cluster.apiBase}/v1/summary`, { method: "GET" }, fetchImpl),
      fetchJsonWithTimeout(`${cluster.apiBase}/v1/checkpoints?limit=6`, { method: "GET" }, fetchImpl),
      fetchJsonWithTimeout(`${cluster.apiBase}/v1/pending`, { method: "GET" }, fetchImpl),
    ]);
    if (!summary || typeof summary !== "object" || typeof summary.total_validators !== "number") {
      throw new Error("Malformed summary payload");
    }
    return {
      ok: true,
      summary,
      checkpoints: Array.isArray(checkpoints) ? checkpoints : [],
      pending: Array.isArray(pending) ? pending : [],
    };
  } catch (err) {
    return { ok: false, error: err?.message || "Index unavailable" };
  }
}

/**
 * Fetches live Afterglow state for a cluster from Blueshift's read-only API
 * and (where available) directly from the Latest PDA over public RPC.
 */
export async function fetchClusterSnapshot(clusterId = "mainnet", fetchImpl = fetch) {
  const cluster = CLUSTERS[clusterId] || CLUSTERS.mainnet;
  const [api, rpc] = await Promise.all([
    fetchBlueshiftIndex(cluster, fetchImpl),
    fetchRpcLatest(cluster, fetchImpl),
  ]);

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

  const blockTime = latestSlot ? await fetchRpcBlockTime(cluster, latestSlot, fetchImpl) : null;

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
    latestSlot,
    blockTime,
    rpcCrossCheck,
  };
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
  availableSimds = new Set(["0759", "0772", "0791"]),
}) {
  const cluster = CLUSTERS[clusterId] || CLUSTERS.mainnet;

  const testBanner = cluster.isTest
    ? `<p class="ag-test-banner"><strong>Test network (${escapeHtml(cluster.label)})</strong> — test activity here is separate from mainnet finality.</p>`
    : "";

  let mainHtml = "";

  if (loading && !snapshot) {
    mainHtml = `
      <div class="ag-state ag-state-loading" role="status">
        <p class="ag-state-title">Reading live ${escapeHtml(cluster.label)} state…</p>
        <p class="ag-state-sub">Checking Blueshift’s index and the onchain Latest account.</p>
      </div>
    `;
  } else if (error || !snapshot || !snapshot.ok) {
    const lastText = lastGoodAt
      ? `Last successful update: ${escapeHtml(formatUpdatedTime(lastGoodAt))}.`
      : "No successful update recorded in this session.";
    mainHtml = `
      <div class="ag-state ag-state-error" role="alert">
        <p class="ag-state-title">Data unavailable</p>
        <p class="ag-state-sub">Could not reach Blueshift’s ${escapeHtml(cluster.label)} index or the public RPC. ${lastText}</p>
        <button type="button" class="ag-retry-btn" data-ag-action="refresh">Retry now</button>
      </div>
    `;
  } else {
    const apiOk = snapshot.api?.ok;
    const rpcOk = snapshot.rpc?.ok;
    const summary = apiOk ? snapshot.api.summary : null;
    const checkpoints = apiOk ? snapshot.api.checkpoints : [];
    const pending = apiOk ? snapshot.api.pending : [];
    const latestCp = checkpoints[0] || null;
    const hasCheckpoint = Boolean(latestCp || (rpcOk && snapshot.rpc.hasCheckpoint));

    const registeredValidators = summary?.registered_validators;
    const totalValidators = summary?.total_validators;
    const registeredPct = summary?.registered_stake_pct;
    const lockedPct = summary?.locked_stake_pct;
    const lockedValidators = summary?.locked_validators;
    const epoch = summary?.epoch;

    // Status block
    if (!hasCheckpoint) {
      const headline = cluster.id === "mainnet"
        ? "Deployed on mainnet. No finalized checkpoints yet."
        : `Deployed on ${escapeHtml(cluster.label)}. No finalized checkpoints yet.`;
      let sub = "";
      if (apiOk && pending.length > 0) {
        const p = pending[0];
        const signerWord = p.signers === 1 ? "validator" : "validators";
        sub = `${p.signers} ${signerWord} sending offchain signatures (${formatPct(p.signed_stake_pct)} stake at slot ${formatSlot(p.slot)}) — below the ${QUORUM_THRESHOLD_PCT}% finality threshold.`;
      } else if (apiOk && registeredValidators === 0) {
        sub = `No validators have registered a Falcon-512 key on ${cluster.label} yet. A checkpoint finalizes only once ${QUORUM_THRESHOLD_PCT}% of epoch stake signs.`;
      } else if (!apiOk && rpcOk) {
        sub = "Direct onchain read confirms the Latest account exists and is empty. Blueshift’s index is currently unreachable.";
      } else {
        sub = `Waiting for ${QUORUM_THRESHOLD_PCT}% of epoch stake to sign a checkpoint.`;
      }

      mainHtml += `
        <div class="ag-state ag-state-empty">
          <p class="ag-state-title">${headline}</p>
          <p class="ag-state-sub">${escapeHtml(sub)}</p>
        </div>
      `;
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

      const consistencyBadge = snapshot.rpcCrossCheck === "matches"
        ? `<span class="ag-pill ag-pill-ok">Matches onchain Latest account</span>`
        : snapshot.rpcCrossCheck === "rpc-only"
          ? `<span class="ag-pill">Read directly from onchain Latest account</span>`
          : snapshot.rpcCrossCheck === "lagging"
            ? `<span class="ag-pill">Latest account at slot ${escapeHtml(formatSlot(snapshot.rpc?.slot))}</span>`
            : "";

      const pqBadge = pqFinal
        ? `<span class="ag-pill ag-pill-ok">PQ-final (≥60% locked)</span>`
        : lockedCpPct != null
          ? `<span class="ag-pill">Not yet PQ-final (&lt;60% locked)</span>`
          : "";

      mainHtml += `
        <div class="ag-state ag-state-live">
          <div class="ag-state-row">
            <p class="ag-state-title">Latest finalized checkpoint</p>
            <div class="ag-pills">${consistencyBadge}${pqBadge}</div>
          </div>
          <dl class="ag-kv">
            <div>
              <dt>Slot</dt>
              <dd>${blockUrl ? `<a href="${escapeHtml(blockUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(formatSlot(slot))}</a>` : escapeHtml(formatSlot(slot))}</dd>
            </div>
            <div>
              <dt>Attested block time</dt>
              <dd>${escapeHtml(formatBlockTime(snapshot.blockTime))}</dd>
            </div>
            <div>
              <dt>Signers</dt>
              <dd>${signers != null ? escapeHtml(String(signers)) : "Index unavailable"}</dd>
            </div>
            <div>
              <dt>Signed stake</dt>
              <dd>${signedPct != null ? escapeHtml(formatPct(signedPct)) : "Index unavailable"}</dd>
            </div>
            <div>
              <dt>Locked stake</dt>
              <dd>${lockedCpPct != null ? escapeHtml(formatPct(lockedCpPct)) : "Unknown"}</dd>
            </div>
            ${quorumAddr ? `<div><dt>Quorum account</dt><dd>${quorumUrl ? `<a href="${escapeHtml(quorumUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(shortKey(quorumAddr, 6, 6))}</a>` : escapeHtml(shortKey(quorumAddr, 6, 6))}</dd></div>` : ""}
            ${bankHash ? `<div class="ag-kv-wide"><dt>Bank hash</dt><dd class="ag-mono" title="${escapeHtml(bankHash)}">${escapeHtml(shortKey(bankHash, 10, 10))}</dd></div>` : ""}
          </dl>
          <p class="ag-micro">Consistency checks compare the onchain Latest account with Blueshift’s index; browsers do not independently re-verify Falcon-512 signatures from stored accounts.</p>
        </div>
      `;
    }

    // Progress toward 60% quorum (only when API summary is available — never invent zeros)
    if (apiOk) {
      const regBar = Math.max(0, Math.min(100, Number(registeredPct) || 0));
      const lockBar = Math.max(0, Math.min(100, Number(lockedPct) || 0));
      mainHtml += `
        <section class="ag-section" aria-label="Progress toward 60% quorum">
          <div class="ag-sec-head">
            <h3>Progress toward 60% quorum</h3>
            ${typeof epoch === "number" ? `<span class="ag-epoch">Epoch ${escapeHtml(String(epoch))}</span>` : ""}
          </div>
          <div class="ag-meter" role="img" aria-label="Registered stake ${escapeHtml(formatPct(registeredPct))} of 60% threshold, locked stake ${escapeHtml(formatPct(lockedPct))}">
            <span class="ag-meter-tick" style="left:20%"></span>
            <span class="ag-meter-tick" style="left:40%"></span>
            <span class="ag-meter-tick" style="left:80%"></span>
            <div class="ag-meter-fill" style="width:${regBar}%"></div>
            <div class="ag-meter-locked" style="width:${lockBar}%"></div>
            <span class="ag-meter-mark" style="left:60%" title="60% quorum threshold"></span>
          </div>
          <div class="ag-meter-scale">
            <span class="ag-scale-0">0%</span>
            <span class="ag-meter-threshold" style="left:60%">60% quorum</span>
            <span class="ag-scale-100">100%</span>
          </div>
          <div class="ag-meter-legend">
            <span><i class="ag-swatch ag-swatch-reg"></i>Registered</span>
            <span><i class="ag-swatch ag-swatch-lock"></i>Locked (BLS recovery off)</span>
          </div>
          <dl class="ag-stats">
            <div class="ag-stat-tile">
              <dt>Validators</dt>
              <dd>${escapeHtml(String(registeredValidators))} <span class="ag-dim">/ ${escapeHtml(String(totalValidators))}</span></dd>
            </div>
            <div class="ag-stat-tile">
              <dt>Registered stake</dt>
              <dd>${escapeHtml(formatPct(registeredPct))}</dd>
            </div>
            <div class="ag-stat-tile">
              <dt>Locked stake</dt>
              <dd>${escapeHtml(formatPct(lockedPct))} <span class="ag-dim">(${escapeHtml(String(lockedValidators))})</span></dd>
            </div>
          </dl>
        </section>
      `;
    } else {
      mainHtml += `
        <section class="ag-section">
          <h3>Progress toward 60% quorum</h3>
          <p class="ag-micro">Validator registration counts are unavailable because Blueshift’s index did not respond.</p>
        </section>
      `;
    }

    // Recent finalized checkpoints
    if (checkpoints.length > 0) {
      const rows = checkpoints.slice(0, 6).map((cp) => {
        const blockUrl = explorerUrl("block", cp.slot, cluster.id);
        const firstTx = Array.isArray(cp.txs) && cp.txs.length ? cp.txs[0] : null;
        const txUrl = explorerUrl("tx", firstTx, cluster.id);
        const slotEl = blockUrl
          ? `<a href="${escapeHtml(blockUrl)}" target="_blank" rel="noopener noreferrer">Slot ${escapeHtml(formatSlot(cp.slot))}</a>`
          : `Slot ${escapeHtml(formatSlot(cp.slot))}`;
        const txEl = txUrl
          ? `<a href="${escapeHtml(txUrl)}" target="_blank" rel="noopener noreferrer">Explorer tx</a>`
          : "";
        return `
          <li class="ag-cp-row">
            <div class="ag-cp-top">
              <strong>${slotEl}</strong>
              <span class="ag-cp-meta">${escapeHtml(String(cp.signers))} signers · ${escapeHtml(formatPct(cp.signed_stake_pct))} signed · ${escapeHtml(formatPct(cp.locked_stake_pct))} locked</span>
            </div>
            <div class="ag-cp-sub">
              <span>Epoch ${escapeHtml(String(cp.epoch))}</span>
              ${txEl}
            </div>
          </li>
        `;
      }).join("");
      mainHtml += `
        <section class="ag-section">
          <h3>Recent finalized checkpoints</h3>
          <ol class="ag-cp-list">${rows}</ol>
        </section>
      `;
    }

    // Pending offchain signatures (mostly relevant on devnet/edgenet right now)
    if (apiOk && pending.length > 0) {
      const items = pending.slice(0, 3).map((p) => `
        <li class="ag-pending-row">
          <span>Slot ${escapeHtml(formatSlot(p.slot))}</span>
          <span>${escapeHtml(String(p.signers))} ${p.signers === 1 ? "signer" : "signers"} · ${escapeHtml(formatPct(p.signed_stake_pct))} (${escapeHtml(p.state || "pending")})</span>
        </li>
      `).join("");
      mainHtml += `
        <section class="ag-section">
          <h3>Offchain signatures collecting (not final)</h3>
          <ol class="ag-pending-list">${items}</ol>
        </section>
      `;
    }

    // Sources & verification strip
    const apiSourceStatus = apiOk
      ? `${escapeHtml(cluster.id)}.afterglow.blueshift.gg/api`
      : "Unavailable";
    let rpcSourceStatus = "No public browser RPC for this cluster";
    if (cluster.rpcUrl) {
      if (!rpcOk) {
        rpcSourceStatus = `${cluster.rpcLabel} unavailable (using index)`;
      } else if (!snapshot.rpc.initialized) {
        rpcSourceStatus = `${cluster.rpcLabel}: Latest account not created`;
      } else if (!snapshot.rpc.hasCheckpoint) {
        rpcSourceStatus = `${cluster.rpcLabel}: Latest account verified empty`;
      } else if (snapshot.rpcCrossCheck === "matches") {
        rpcSourceStatus = `${cluster.rpcLabel}: Latest account matches index`;
      } else {
        rpcSourceStatus = `${cluster.rpcLabel}: Latest account at slot ${formatSlot(snapshot.rpc.slot)}`;
      }
    }
    const programUrl = explorerUrl("address", AFTERGLOW_PROGRAM_ID, cluster.id);
    const latestUrl = explorerUrl("address", AFTERGLOW_LATEST_PDA, cluster.id);
    const updatedLabel = formatUpdatedTime(snapshot.fetchedAt);

    mainHtml += `
      <section class="ag-section ag-sources">
        <div class="ag-sec-head">
          <h3>Live sources</h3>
          <button type="button" class="ag-refresh-btn" data-ag-action="refresh">Refresh</button>
        </div>
        <ul class="ag-source-list">
          <li><i class="ag-dot ${apiOk ? "ag-dot-ok" : "ag-dot-warn"}"></i><span><strong>Blueshift index:</strong> ${apiSourceStatus}</span></li>
          <li><i class="ag-dot ${rpcOk ? "ag-dot-ok" : "ag-dot-warn"}"></i><span><strong>Onchain check:</strong> ${escapeHtml(rpcSourceStatus)}</span></li>
          <li><i class="ag-dot ag-dot-dim"></i><span><strong>Program:</strong> ${programUrl ? `<a href="${escapeHtml(programUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(shortKey(AFTERGLOW_PROGRAM_ID, 6, 6))}</a>` : escapeHtml(shortKey(AFTERGLOW_PROGRAM_ID, 6, 6))} · <strong>Latest PDA:</strong> ${latestUrl ? `<a href="${escapeHtml(latestUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(shortKey(AFTERGLOW_LATEST_PDA, 5, 5))}</a>` : escapeHtml(shortKey(AFTERGLOW_LATEST_PDA, 5, 5))}</span></li>
        </ul>
        <p class="ag-micro">Updated ${escapeHtml(updatedLabel || "just now")} · refreshes every 20s while open.</p>
      </section>
    `;
  }

  // Quantum trail tie-in & honest caveats
  const trailLinks = [
    { id: "0759", label: "SIMD-0759", note: "Typed signers (co-authored by Dean Little)" },
    { id: "0772", label: "SIMD-0772", note: "Post-quantum consensus safety" },
    { id: "0791", label: "SIMD-0791", note: "12 KiB transactions" },
  ].filter((item) => availableSimds.has(item.id));

  const trailHtml = trailLinks.length
    ? `
      <div class="ag-trail-links">
        <p class="ag-trail-label">On this map’s quantum trail</p>
        <div class="ag-trail-chips">
          ${trailLinks.map((item) => `<button type="button" class="ag-chip" data-id="${escapeHtml(item.id)}"><strong>${escapeHtml(item.label)}</strong> <span>${escapeHtml(item.note)}</span></button>`).join("")}
        </div>
      </div>
    `
    : "";

  const caveatHtml = `
    <section class="ag-section ag-caveat">
      <h3>What Afterglow is — and is not</h3>
      <p>Afterglow is an optional, experimental, unaudited validator sidecar by Blueshift that writes Falcon-512 finality checkpoints onchain. <strong>Alpenglow does not wait for Afterglow</strong>, and Afterglow does not replace Solana’s planned post-quantum protocol upgrade. Both Afterglow and Epoch Stakes currently share a single Ed25519 upgrade authority.</p>
      ${trailHtml}
      <p class="ag-ext-links">
        <a href="https://afterglow.blueshift.gg/status.html" target="_blank" rel="noopener noreferrer">Blueshift status</a>
        ·
        <a href="https://github.com/blueshift-gg/afterglow" target="_blank" rel="noopener noreferrer">Source on GitHub</a>
      </p>
    </section>
  `;

  return `${testBanner}${mainHtml}${caveatHtml}`;
}
