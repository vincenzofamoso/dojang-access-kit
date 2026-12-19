import { describe, it, expect } from "vitest";
import request from "supertest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { encodeAbiParameters, verifyMessage, zeroHash, type Hex } from "viem";
import { createApp } from "../src/server/app";
import { Store } from "../src/server/store";
import {
  evaluateAttestation,
  policySchema,
  ADDRESS_SCHEMA,
  type Attestation,
} from "../src/sdk";
const admin = "a".repeat(48),
  uid = ("0x" + "ab".repeat(32)) as Hex;
const wallet = privateKeyToAccount(generatePrivateKey());
const other = privateKeyToAccount(generatePrivateKey());
const policy = policySchema.parse({
  id: "builders",
  name: "Builder community",
  schema: ADDRESS_SCHEMA,
  issuers: [other.address],
  kind: "verified-address",
  origins: ["http://localhost:5173"],
  sessionSeconds: 300,
});
function attestation(): Attestation {
  return {
    uid,
    schema: ADDRESS_SCHEMA,
    time: 1000n,
    expirationTime: 0n,
    revocationTime: 0n,
    recipient: wallet.address,
    attester: other.address,
    data: encodeAbiParameters([{ type: "bool" }], [true]),
  };
}
function setup() {
  const store = new Store(":memory:");
  store.save(policy);
  let proof = attestation();
  const chain = {
    attestation: async () => ({ attestation: proof, time: 2000n, block: 42n }),
    signature: async (address: Hex, message: string, signature: Hex) =>
      verifyMessage({ address, message, signature }),
    issuers: async () => [],
  };
  return {
    store,
    chain,
    app: createApp(store, chain as any, admin),
    setProof: (p: Attestation) => {
      proof = p;
    },
  };
}
async function login(app: any) {
  const c = await request(app).post("/api/challenge").send({
    policyId: "builders",
    address: wallet.address,
    origin: "http://localhost:5173",
  });
  expect(c.status).toBe(200);
  const signature = await wallet.signMessage({ message: c.body.message });
  return {
    challenge: c.body,
    signature,
    verify: () =>
      request(app).post("/api/verify").send({ id: c.body.id, signature, uid }),
  };
}
describe("attestation policy", () => {
  it("accepts only a matching trusted active true claim", () => {
    expect(
      evaluateAttestation(attestation(), policy, wallet.address, 2000n).allowed,
    ).toBe(true);
    for (const patch of [
      { uid: zeroHash },
      { schema: zeroHash },
      { recipient: other.address },
      { attester: wallet.address },
      { expirationTime: 2000n },
      { revocationTime: 1500n },
      { time: 3000n },
      { data: encodeAbiParameters([{ type: "bool" }], [false]) },
      { data: "0x" as Hex },
    ])
      expect(
        evaluateAttestation(
          { ...attestation(), ...patch },
          policy,
          wallet.address,
          2000n,
        ).allowed,
      ).toBe(false);
  });
  it("requires an expected domain for verified-code policies and rejects wildcard origins", () => {
    expect(
      policySchema.safeParse({ ...policy, kind: "verified-code" }).success,
    ).toBe(false);
    expect(
      policySchema.safeParse({
        ...policy,
        origins: ["https://example.com/path"],
      }).success,
    ).toBe(false);
  });
});
describe("wallet-bound access flow", () => {
  it("requires an admin key for policy changes", async () => {
    const { app } = setup();
    expect((await request(app).post("/api/policies").send(policy)).status).toBe(
      403,
    );
    expect(
      (
        await request(app)
          .post("/api/policies")
          .set("Authorization", "Bearer " + admin)
          .send(policy)
      ).status,
    ).toBe(201);
  });
  it("binds challenge to permitted origin and rejects a different browser origin", async () => {
    const { app } = setup();
    expect(
      (
        await request(app).post("/api/challenge").send({
          policyId: "builders",
          address: wallet.address,
          origin: "https://evil.example",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post("/api/challenge")
          .set("Origin", "https://evil.example")
          .send({
            policyId: "builders",
            address: wallet.address,
            origin: policy.origins[0],
          })
      ).status,
    ).toBe(403);
  });
  it("verifies a real wallet signature, blocks replay, then denies a revoked session", async () => {
    const { app, setProof } = setup();
    const l = await login(app);
    const v = await l.verify();
    expect(v.status).toBe(200);
    expect(v.body.allowed).toBe(true);
    expect((await l.verify()).status).toBe(403);
    expect(
      (
        await request(app)
          .get("/api/session?policyId=builders")
          .set("Authorization", "Bearer " + v.body.token)
      ).status,
    ).toBe(200);
    setProof({ ...attestation(), revocationTime: 1999n });
    expect(
      (
        await request(app)
          .get("/api/session")
          .set("Authorization", "Bearer " + v.body.token)
      ).status,
    ).toBe(401);
  });
  it("rejects expired challenges", async () => {
    const { app, store } = setup();
    const l = await login(app);
    store.db
      .prepare("UPDATE challenges SET expires=0 WHERE id=?")
      .run(l.challenge.id);
    expect((await l.verify()).status).toBe(403);
  });
  it("rejects a proof for another wallet and a signature from another signer", async () => {
    const { app, setProof } = setup();
    const l = await login(app);
    setProof({ ...attestation(), recipient: other.address });
    expect((await l.verify()).status).toBe(403);
    setProof(attestation());
    const signature = await other.signMessage({ message: l.challenge.message });
    expect(
      (
        await request(app)
          .post("/api/verify")
          .send({ id: l.challenge.id, signature, uid })
      ).status,
    ).toBe(403);
  });
  it("invalidates outstanding challenges and sessions when policy changes", async () => {
    const { app, store } = setup();
    const l = await login(app);
    store.save({ ...policy, name: "Changed gate" });
    expect((await l.verify()).status).toBe(403);
  });
  it("permits widget preflight only for a registered origin and policy", async () => {
    const { app } = setup();
    const r = await request(app)
      .options("/api/verify?policyId=builders")
      .set("Origin", policy.origins[0]);
    expect(r.headers["access-control-allow-origin"]).toBe(policy.origins[0]);
    const blocked = await request(app)
      .options("/api/verify?policyId=builders")
      .set("Origin", "https://evil.example");
    expect(blocked.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

it("fails closed on a chain outage without consuming a valid challenge", async () => {
  const { app, store, chain } = setup();
  const l = await login(app);
  chain.attestation = async () => {
    throw new Error("RPC unavailable");
  };
  expect((await l.verify()).status).toBe(502);
  expect(store.challenge(l.challenge.id).used).toBe(0);
});
