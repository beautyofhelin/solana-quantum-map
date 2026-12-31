import test from "node:test";
import assert from "node:assert/strict";
import {
  AFTERGLOW_LATEST_PDA,
  AFTERGLOW_PROGRAM_ID,
  LATEST_DISC,
  LATEST_LEN,
  MAINNET_GENESIS_HASH,
  encodeBase58,
  explorerUrl,
  fetchClusterSnapshot,
  parseLatestAccount,
  renderAfterglowBody,
  afterglowShareUrl,
} from "../src/afterglow.js";

// Base58 decoder for building realistic binary fixtures in tests.
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function decodeBase58(str, expectedLen = 32) {
  let num = 0n;
  for (const ch of str) {
    const idx = B58.indexOf(ch);
    if (idx < 0) throw new Error(`Invalid base58 char ${ch}`);
    num = num * 58n + BigInt(idx);
  }
  const bytes = [];
  while (num > 0n) {
    bytes.push(Number(num & 0xffn));
    num >>= 8n;
  }
  bytes.reverse();
  let leadingZeros = 0;
  for (const ch of str) {
    if (ch === "1") leadingZeros += 1;
    else break;
  }
  const out = new Uint8Array(Math.max(expectedLen, leadingZeros + bytes.length));
  out.set(bytes, out.length - bytes.length);
  return out;
}

function buildLatestFixture({
  slot = 488500032,
  messageSlot = slot,
  quorum = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
  genesisHash = MAINNET_GENESIS_HASH,
  bankHashHex = "ab".repeat(32),
  domain = "afterglow-attestation",
  version = 2,
  bump = 255,
} = {}) {
  const buf = new Uint8Array(LATEST_LEN);
  buf.set(LATEST_DISC, 0);
  const view = new DataView(buf.buffer);
  view.setBigUint64(8, BigInt(slot), true);
  buf.set(decodeBase58(quorum, 32), 16);
  buf.set(new Uint8Array(32).fill(0xcd), 48);
  buf[80] = bump;

  const msgOff = 81;
  for (let i = 0; i < domain.length; i += 1) buf[msgOff + i] = domain.charCodeAt(i);
  buf[msgOff + 21] = version;
  buf.set(decodeBase58(genesisHash, 32), msgOff + 22);
  view.setBigUint64(msgOff + 54, BigInt(messageSlot), true);
  for (let i = 0; i < 32; i += 1) {
    buf[msgOff + 62 + i] = parseInt(bankHashHex.slice(i * 2, i * 2 + 2), 16);
  }
  return Buffer.from(buf).toString("base64");
}

test("parseLatestAccount decodes an empty mainnet Latest PDA accurately", () => {
  // Exact live bytes observed on mainnet Latest PDA before any finalized checkpoint.
  const emptyBuf = new Uint8Array(LATEST_LEN);
  emptyBuf.set(LATEST_DISC, 0);
  emptyBuf[80] = 255;
  const parsed = parseLatestAccount(AFTERGLOW_PROGRAM_ID, Buffer.from(emptyBuf).toString("base64"), MAINNET_GENESIS_HASH);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.initialized, true);
  assert.equal(parsed.hasCheckpoint, false);
  assert.equal(parsed.slot, 0);
  assert.equal(parsed.consistent, true);
});

test("parseLatestAccount decodes a populated Latest checkpoint fixture and checks consistency", () => {
  const quorum = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
  const bankHashHex = "1234567890abcdef".repeat(4);
  const b64 = buildLatestFixture({ slot: 488500032, quorum, bankHashHex });
  const parsed = parseLatestAccount(AFTERGLOW_PROGRAM_ID, b64, MAINNET_GENESIS_HASH);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.hasCheckpoint, true);
  assert.equal(parsed.slot, 488500032);
  assert.equal(parsed.quorum, quorum);
  assert.equal(parsed.genesisHash, MAINNET_GENESIS_HASH);
  assert.equal(parsed.bankHash, bankHashHex);
  assert.equal(parsed.consistent, true);
  assert.equal(encodeBase58(decodeBase58(quorum, 32)), quorum);
});

test("parseLatestAccount rejects bad owner, length, discriminator, and flags genesis/slot mismatch", () => {
  const b64 = buildLatestFixture();
  assert.equal(parseLatestAccount("11111111111111111111111111111111", b64).ok, false);
  assert.equal(parseLatestAccount(AFTERGLOW_PROGRAM_ID, Buffer.alloc(10).toString("base64")).ok, false);

  const badDisc = Buffer.from(b64, "base64");
  badDisc[0] ^= 0xff;
  assert.equal(parseLatestAccount(AFTERGLOW_PROGRAM_ID, badDisc.toString("base64")).ok, false);

  const wrongGenesis = parseLatestAccount(AFTERGLOW_PROGRAM_ID, b64, "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");
  assert.equal(wrongGenesis.ok, true);
  assert.equal(wrongGenesis.genesisMatches, false);
  assert.equal(wrongGenesis.consistent, false);

  const slotMismatch = parseLatestAccount(AFTERGLOW_PROGRAM_ID, buildLatestFixture({ slot: 100, messageSlot: 164 }), MAINNET_GENESIS_HASH);
  assert.equal(slotMismatch.ok, true);
  assert.equal(slotMismatch.slotMatches, false);
  assert.equal(slotMismatch.consistent, false);
});

test("fetchClusterSnapshot merges Blueshift index and direct RPC Latest PDA with graceful fallback", async () => {
  const bankHash = "fe".repeat(32);
  const b64 = buildLatestFixture({ slot: 488500032, bankHashHex: bankHash });

  // 1. Both API and RPC succeed with a populated checkpoint
  const okFetch = async (url, init) => {
    if (String(url).includes("/v1/summary")) {
      return {
        ok: true,
        json: async () => ({
          epoch: 1131,
          registered_validators: 64,
          locked_validators: 42,
          total_validators: 639,
          registered_stake_pct: 63.4,
          locked_stake_pct: 48.2,
          latest_finalized_slot: 488500032,
          latest_pq_final_slot: null,
        }),
      };
    }
    if (String(url).includes("/v1/checkpoints")) {
      return {
        ok: true,
        json: async () => ([
          {
            slot: 488500032,
            epoch: 1131,
            bank_hash: bankHash,
            quorum: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
            signers: 58,
            signed_stake_pct: 61.42,
            locked_stake_pct: 48.2,
            pq_final: false,
            txs: ["5abc1234567890"],
          },
        ]),
      };
    }
    if (String(url).includes("/v1/pending")) return { ok: true, json: async () => ([]) };
    const body = JSON.parse(init.body);
    if (body.method === "getAccountInfo") {
      return {
        ok: true,
        json: async () => ({
          result: {
            context: { slot: 488500050 },
            value: { owner: AFTERGLOW_PROGRAM_ID, data: [b64, "base64"] },
          },
        }),
      };
    }
    if (body.method === "getBlockTime") {
      return { ok: true, json: async () => ({ result: 1798730000 }) };
    }
    throw new Error("Unexpected fetch");
  };

  const snap = await fetchClusterSnapshot("mainnet", okFetch);
  assert.equal(snap.ok, true);
  assert.equal(snap.rpcCrossCheck, "matches");
  assert.equal(snap.latestSlot, 488500032);
  assert.equal(snap.blockTime, 1798730000);

  // 2. RPC fails (429), API still succeeds -> graceful fallback
  const rpcDownFetch = async (url) => {
    if (String(url).includes("publicnode")) return { ok: false, status: 429 };
    return okFetch(url, { body: "{}" });
  };
  const fallbackSnap = await fetchClusterSnapshot("mainnet", rpcDownFetch);
  assert.equal(fallbackSnap.ok, true);
  assert.equal(fallbackSnap.api.ok, true);
  assert.equal(fallbackSnap.rpc.ok, false);
  assert.equal(fallbackSnap.rpcCrossCheck, "unavailable");

  // 3. Both fail -> ok: false, no invented zeros
  const allDown = async () => ({ ok: false, status: 503 });
  const errSnap = await fetchClusterSnapshot("mainnet", allDown);
  assert.equal(errSnap.ok, false);
});

test("renderAfterglowBody renders honest empty mainnet, populated fixture, test network, and error states", () => {
  // Empty mainnet state
  const emptyHtml = renderAfterglowBody({
    clusterId: "mainnet",
    snapshot: {
      ok: true,
      fetchedAt: 1798727000000,
      rpcCrossCheck: "empty",
      api: {
        ok: true,
        summary: {
          epoch: 1130,
          registered_validators: 0,
          locked_validators: 0,
          total_validators: 639,
          registered_stake_pct: 0,
          locked_stake_pct: 0,
        },
        checkpoints: [],
        pending: [],
      },
      rpc: { ok: true, initialized: true, hasCheckpoint: false },
    },
  });
  assert.match(emptyHtml, /Deployed on mainnet. No finalized checkpoints yet./);
  assert.match(emptyHtml, new RegExp('0 <span class="ag-dim">of 639</span>'));
  assert.match(emptyHtml, /Alpenglow\) does not wait for Afterglow/);
  assert.match(emptyHtml, /SIMD-0759/);

  // Populated fixture state
  const liveHtml = renderAfterglowBody({
    clusterId: "mainnet",
    snapshot: {
      ok: true,
      fetchedAt: 1798730010000,
      latestSlot: 488500032,
      blockTime: 1798730000,
      rpcCrossCheck: "matches",
      api: {
        ok: true,
        summary: {
          epoch: 1131,
          registered_validators: 64,
          locked_validators: 42,
          total_validators: 639,
          registered_stake_pct: 63.4,
          locked_stake_pct: 48.2,
        },
        checkpoints: [
          {
            slot: 488500032,
            epoch: 1131,
            bank_hash: "ab".repeat(32),
            quorum: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
            signers: 58,
            signed_stake_pct: 61.42,
            locked_stake_pct: 48.2,
            pq_final: false,
            txs: ["5abc1234567890"],
          },
        ],
        pending: [],
      },
      rpc: { ok: true, initialized: true, hasCheckpoint: true, slot: 488500032, consistent: true },
    },
  });
  assert.match(liveHtml, /488,500,032/);
  assert.match(liveHtml, /61.42%/);
  assert.match(liveHtml, /48.2%/);
  assert.match(liveHtml, /Matches the record on Solana/);
  assert.match(liveHtml, new RegExp("explorer\\.solana\\.com/tx/5abc1234567890"));
  assert.match(liveHtml, /Recent finalized checkpoints/);

  // Error state: must say Data unavailable + last good time, NEVER fake zeros
  const errorHtml = renderAfterglowBody({
    clusterId: "mainnet",
    error: true,
    lastGoodAt: 1798727000000,
  });
  assert.match(errorHtml, /Data unavailable/);
  assert.match(errorHtml, /Last successful update:/);
  assert.doesNotMatch(errorHtml, /Registered validators/);
  assert.doesNotMatch(errorHtml, new RegExp('0 / 639'));

  // Explorer URLs
  assert.equal(explorerUrl("address", AFTERGLOW_LATEST_PDA, "mainnet"), `https://explorer.solana.com/address/${AFTERGLOW_LATEST_PDA}`);
  assert.equal(explorerUrl("block", 539135872, "devnet"), "https://explorer.solana.com/block/539135872?cluster=devnet");
  assert.equal(explorerUrl("block", 3608128, "edgenet"), null);
});

test("round 2: plain-English intro comes before the numbers", () => {
  const html = renderAfterglowBody({ clusterId: "mainnet", loading: true });
  const intro = html.indexOf("optional add-on from Blueshift");
  const loading = html.indexOf("Checking Mainnet");
  assert.ok(intro >= 0 && loading > intro);
  assert.match(html, /Optional · Experimental · Unaudited/);
});

test("round 2: registered validators are listed earliest first with real registration time", () => {
  const html = renderAfterglowBody({
    clusterId: "devnet",
    snapshot: {
      ok: true,
      fetchedAt: 1798730010000,
      rpcCrossCheck: "empty",
      slotTimes: { 538922810: { time: 1798700000, slot: 538922810, exact: true } },
      api: {
        ok: true,
        summary: { epoch: 900, registered_validators: 2, locked_validators: 0, total_validators: 100, registered_stake_pct: 1.2, locked_stake_pct: 0 },
        checkpoints: [],
        pending: [],
        validators: [
          { vote: "LaterVote111111111111111111111111111111111", registered_slot: 538999999, stake_pct: 0.9, locked: true, last_signed_slot: 0 },
          { vote: "shfttEZqZQTYtvAPkScZVh98BSVZYpUvpBQM5ks3LGq", registered_slot: 538922810, stake_pct: 0.289, locked: false, last_signed_slot: 0 },
        ],
      },
      rpc: { ok: true, initialized: true, hasCheckpoint: false },
    },
  });
  assert.ok(html.indexOf("shftt") < html.indexOf("Later"));
  assert.match(html, /538,922,810/);
  assert.match(html, /Key not locked/);
  assert.match(html, /Locked key/);
  assert.match(html, /cluster=devnet/);
  assert.match(html, /UTC/);
});

test("round 2: empty mainnet says nobody has registered, and a missing list is not shown as none", () => {
  const base = {
    ok: true,
    fetchedAt: 1,
    rpcCrossCheck: "empty",
    api: { ok: true, summary: { epoch: 1130, registered_validators: 0, locked_validators: 0, total_validators: 639, registered_stake_pct: 0, locked_stake_pct: 0 }, checkpoints: [], pending: [], validators: [] },
    rpc: { ok: true, initialized: true, hasCheckpoint: false },
  };
  const empty = renderAfterglowBody({ clusterId: "mainnet", snapshot: base });
  assert.match(empty, /None of the 639 validators on Mainnet have registered/);
  const missing = renderAfterglowBody({ clusterId: "mainnet", snapshot: { ...base, api: { ...base.api, validators: null } } });
  assert.match(missing, /list of registered validators is unavailable/);
  assert.doesNotMatch(missing, /None of the 639/);
});

test("round 2: epoch rollover is called out when the index lags the chain", () => {
  const html = renderAfterglowBody({
    clusterId: "mainnet",
    snapshot: {
      ok: true,
      fetchedAt: 1,
      chainEpoch: 1131,
      rpcCrossCheck: "empty",
      api: { ok: true, summary: { epoch: 1130, registered_validators: 0, locked_validators: 0, total_validators: 639, registered_stake_pct: 0, locked_stake_pct: 0 }, checkpoints: [], pending: [], validators: [] },
      rpc: { ok: true, initialized: true, hasCheckpoint: false },
    },
  });
  assert.match(html, /Solana is now in epoch 1131/);
  assert.match(html, /still reports epoch 1130/);
});

test("round 2: a failed refresh keeps the last good data and says so", () => {
  const snapshot = {
    ok: true,
    fetchedAt: 1798727000000,
    rpcCrossCheck: "empty",
    api: { ok: true, summary: { epoch: 1130, registered_validators: 0, locked_validators: 0, total_validators: 639, registered_stake_pct: 0, locked_stake_pct: 0 }, checkpoints: [], pending: [], validators: [] },
    rpc: { ok: true, initialized: true, hasCheckpoint: false },
  };
  const html = renderAfterglowBody({ clusterId: "mainnet", snapshot, error: true, lastGoodAt: 1798727000000 });
  assert.match(html, /Couldn’t refresh/);
  assert.match(html, /Validators joined/);
  assert.doesNotMatch(html, /Data unavailable/);
});

test("round 2: share link points at the panel and drops a star link", () => {
  assert.equal(
    afterglowShareUrl("https://beautyofhelin.github.io/solana-quantum-map/?simd=0772&focus=quantum#x"),
    "https://beautyofhelin.github.io/solana-quantum-map/?focus=quantum&panel=afterglow",
  );
});

test("round 2: a slow request times out, and publicnode 429 falls back to the index", async () => {
  const hang = (url, init) => new Promise((_, reject) => {
    init.signal.addEventListener("abort", () => {
      const err = new Error("aborted");
      err.name = "AbortError";
      reject(err);
    });
  });
  const started = Date.now();
  const timed = await fetchClusterSnapshot("mainnet", hang);
  assert.equal(timed.ok, false);
  assert.ok(Date.now() - started < 12_000);

  const summary = { epoch: 1130, registered_validators: 0, locked_validators: 0, total_validators: 639, registered_stake_pct: 0, locked_stake_pct: 0 };
  const limited = async (url) => {
    const u = String(url);
    if (u.includes("publicnode")) return { ok: false, status: 429, json: async () => ({}) };
    if (u.includes("/v1/summary")) return { ok: true, json: async () => summary };
    if (u.includes("/v1/checkpoints") || u.includes("/v1/pending") || u.includes("/v1/validators")) return { ok: true, json: async () => [] };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const snap = await fetchClusterSnapshot("mainnet", limited);
  assert.equal(snap.ok, true);
  assert.equal(snap.rpc.ok, false);
  assert.equal(snap.api.summary.total_validators, 639);
  assert.equal(snap.chainEpoch, null);
});

test("round 2: validators endpoint failure does not drop the summary", async () => {
  const summary = { epoch: 1130, registered_validators: 0, locked_validators: 0, total_validators: 639, registered_stake_pct: 0, locked_stake_pct: 0 };
  const partial = async (url, init) => {
    const u = String(url);
    if (u.includes("/v1/summary")) return { ok: true, json: async () => summary };
    if (u.includes("/v1/validators")) return { ok: false, status: 500, json: async () => ({}) };
    if (u.includes("/v1/checkpoints") || u.includes("/v1/pending")) return { ok: true, json: async () => [] };
    const body = JSON.parse(init.body);
    if (body.method === "getAccountInfo") return { ok: true, json: async () => ({ result: { context: { slot: 1 }, value: null } }) };
    if (body.method === "getEpochInfo") return { ok: true, json: async () => ({ result: { epoch: 1130 } }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const snap = await fetchClusterSnapshot("mainnet", partial);
  assert.equal(snap.ok, true);
  assert.equal(snap.api.validators, null);
  assert.equal(snap.chainEpoch, 1130);
});

// Night round: endpoint rotation, backoff, deduplication, caching and honest freshness.
import {
  freshnessState,
  refreshButtonState,
  readStoredSnapshot,
  resetRpcState,
  rpcHealthSnapshot,
  storeSnapshot,
} from "../src/afterglow.js";

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
  };
}

const okSummary = { epoch: 1130, registered_validators: 1, locked_validators: 0, total_validators: 639, registered_stake_pct: 0.17, locked_stake_pct: 0 };
function apiOr(url, rpcHandler) {
  const u = String(url);
  if (u.includes("/v1/summary")) return { ok: true, json: async () => okSummary };
  if (u.includes("/v1/checkpoints") || u.includes("/v1/pending") || u.includes("/v1/validators")) return { ok: true, json: async () => [] };
  return rpcHandler(u);
}
const accountOk = () => ({ ok: true, json: async () => ({ result: { context: { slot: 1 }, value: null } }) });
const epochOk = () => ({ ok: true, json: async () => ({ result: { epoch: 1130 } }) });
function answerSingle(init) {
  const body = JSON.parse(init.body);
  if (Array.isArray(body)) return { ok: true, json: async () => body.map((b) => ({ id: b.id, result: b.method === "getEpochInfo" ? { epoch: 1130 } : b.method === "getAccountInfo" ? { context: { slot: 1 }, value: null } : 1798730000 })) };
  if (body.method === "getEpochInfo") return epochOk();
  if (body.method === "getAccountInfo") return accountOk();
  return { ok: true, json: async () => ({ result: 1798730000 }) };
}

test("night: a 429 from the first endpoint fails over to the next public endpoint", async () => {
  resetRpcState();
  const hits = [];
  const f = async (url, init) => apiOr(url, (u) => {
    hits.push(u);
    if (u.includes("publicnode")) return { ok: false, status: 429, headers: { get: () => null } };
    return answerSingle(init);
  });
  const snap = await fetchClusterSnapshot("mainnet", f);
  assert.equal(snap.rpc.ok, true);
  assert.equal(snap.rpc.endpoint, "Tatum");
  assert.equal(snap.chainEpoch, 1130);
  const health = rpcHealthSnapshot().find((h) => h.url.includes("publicnode"));
  assert.ok(health.cooldownUntil > Date.now(), "limited endpoint rests");
});

test("night: a 403 endpoint is skipped on the next refresh while it rests", async () => {
  resetRpcState();
  let tatumHits = 0;
  const f = async (url, init) => apiOr(url, (u) => {
    if (u.includes("tatum")) { tatumHits += 1; return { ok: false, status: 403 }; }
    if (u.includes("publicnode")) return { ok: false, status: 429 };
    return answerSingle(init);
  });
  const first = await fetchClusterSnapshot("mainnet", f);
  assert.equal(first.rpc.endpoint, "Pocket Network");
  const before = tatumHits;
  const second = await fetchClusterSnapshot("mainnet", f);
  assert.equal(second.rpc.ok, true);
  assert.equal(tatumHits, before, "resting endpoint is not asked again");
});

test("night: identical RPC requests in flight share one network call", async () => {
  resetRpcState();
  let calls = 0;
  const f = async (url, init) => apiOr(url, () => { calls += 1; return answerSingle(init); });
  const [a, b] = await Promise.all([fetchClusterSnapshot("mainnet", f), fetchClusterSnapshot("mainnet", f)]);
  assert.equal(a.rpc.ok, true);
  assert.equal(b.rpc.ok, true);
  assert.equal(calls, 1);
});

test("night: snapshots are cached per tab with a time limit", () => {
  const storage = memoryStorage();
  const snap = { ok: true, clusterId: "mainnet", fetchedAt: 1_000_000 };
  assert.equal(storeSnapshot("mainnet", snap, storage), true);
  assert.equal(readStoredSnapshot("mainnet", 1_000_000 + 60_000, storage).snapshot.fetchedAt, 1_000_000);
  assert.equal(readStoredSnapshot("mainnet", 1_000_000 + 31 * 60_000, storage), null);
  assert.equal(readStoredSnapshot("devnet", 1_000_000, storage), null);
  assert.equal(storeSnapshot("mainnet", { ok: false }, storage), false);
  assert.equal(readStoredSnapshot("mainnet", 1_000_000, storage).snapshot.ok, true, "failed results are not stored");
  storage.setItem("sqm.afterglow.snapshot.mainnet", "{broken");
  assert.equal(readStoredSnapshot("mainnet", 1_000_000, storage), null);
});

test("night: freshness says live, cached Xs ago, unavailable or checking", () => {
  const now = 2_000_000;
  assert.equal(freshnessState({ snapshot: { ok: true, fetchedAt: now - 1000 }, live: true, now }).text, "Live");
  assert.equal(freshnessState({ snapshot: { ok: true, fetchedAt: now - 42_000 }, live: false, now }).text, "Cached 42s ago");
  assert.equal(freshnessState({ snapshot: { ok: true, fetchedAt: now - 5000 }, live: true, error: true, now }).text, "Cached 5s ago");
  assert.equal(freshnessState({ snapshot: { ok: true, fetchedAt: now - 180_000 }, live: false, now }).text, "Cached 3 min ago");
  assert.equal(freshnessState({ loading: true, now }).text, "Checking…");
  assert.equal(freshnessState({ error: true, now }).text, "Unavailable");
  const html = renderAfterglowBody({ clusterId: "mainnet", snapshot: { ok: true, fetchedAt: now - 42_000, api: { ok: true, summary: okSummary, checkpoints: [], pending: [], validators: [] }, rpc: { ok: false } }, now });
  assert.match(html, /Cached 42s ago/);
  assert.match(html, /Public RPC unavailable right now \(Publicnode, Tatum, Pocket Network tried\)/);
});

test("refresh cooldown: the button says when it is available again instead of ignoring a press", () => {
  const now = 5_000_000;
  assert.deepEqual(refreshButtonState({ now }), { disabled: false, label: "Refresh", cooling: false });
  assert.equal(refreshButtonState({ loading: true, lastAttemptAt: now, now }).label, "Refreshing…");
  const cooling = refreshButtonState({ lastAttemptAt: now - 500, now });
  assert.equal(cooling.disabled, true);
  assert.equal(cooling.label, "Refreshed 0s ago, available in 2s");
  assert.equal(refreshButtonState({ lastAttemptAt: now - 1_500, now }).label, "Refreshed 1s ago, available in 1s");
  assert.equal(refreshButtonState({ lastAttemptAt: now - 2_000, now }).disabled, false);
  const snap = { ok: true, fetchedAt: now, api: { ok: true, summary: okSummary, checkpoints: [], pending: [], validators: [] }, rpc: { ok: false } };
  const html = renderAfterglowBody({ clusterId: "mainnet", snapshot: snap, lastAttemptAt: Date.now() - 300 });
  assert.match(html, /class="ag-refresh-btn" data-ag-action="refresh" data-ag-cooldown="1" disabled>Refreshed 0s ago, available in 2s</);
  const ready = renderAfterglowBody({ clusterId: "mainnet", snapshot: snap, lastAttemptAt: Date.now() - 5_000 });
  assert.match(ready, /data-ag-cooldown="0">Refresh</);
});
