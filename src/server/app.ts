import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { timingSafeEqual } from "node:crypto";
import path from "node:path";
import { SiweMessage } from "siwe";
import { getAddress, type Hex } from "viem";
import { z } from "zod";
import {
  policySchema,
  evaluateAttestation,
  ADDRESS_SCHEMA,
  CODE_SCHEMA,
} from "../sdk";
import { Store, token, digest } from "./store";
import { Chain } from "./chain";
const address = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/)
  .transform((a) => getAddress(a));
const uid = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
function denied(message: string, status = 403) {
  return Object.assign(new Error(message), { publicMessage: message, status });
}
export function createApp(
  store = new Store(),
  chain = new Chain(),
  admin = process.env.ADMIN_TOKEN,
) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback");
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
    }),
  );
  app.use(express.json({ limit: "32kb" }));
  app.use(
    "/api",
    rateLimit({
      windowMs: 60000,
      limit: 80,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  // Cross-origin access is granted only for the server-registered gate named
  // in the request. The browser Origin is checked again during verification.
  app.use("/api", (req, res, next) => {
    const origin = req.get("Origin");
    const id = String(req.body?.policyId || req.query.policyId || "");
    const policy = store.policy(id);
    if (origin && policy?.origins.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type, Authorization",
      );
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    }
    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }
    next();
  });
  app.get("/health", (_req, res) =>
    res.json({ ok: true, service: "dojang-access-kit", chainId: 91342 }),
  );
  app.get("/api/catalog", async (_req, res) =>
    res.json({
      chainId: 91342,
      schemas: { address: ADDRESS_SCHEMA, code: CODE_SCHEMA },
      issuers: await chain.issuers(),
    }),
  );
  app.get("/api/policies", (_req, res) => res.json(store.policies()));
  app.post("/api/policies", (req, res) => {
    const supplied = req.get("Authorization")?.replace(/^Bearer /, "") || "";
    if (
      !admin ||
      admin.length < 32 ||
      supplied.length !== admin.length ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(admin))
    )
      throw denied("A workspace admin key is required to save a gate.");
    const policy = policySchema.parse(req.body);
    store.save(policy);
    res.status(201).json(policy);
  });
  app.post("/api/challenge", (req, res) => {
    store.clean();
    const body = z
      .object({ policyId: z.string(), address, origin: z.string().url() })
      .strict()
      .parse(req.body);
    const policy = store.policy(body.policyId);
    if (!policy) throw denied("Gate not found", 404);
    if (
      !policy.origins.includes(body.origin) ||
      (req.get("Origin") && req.get("Origin") !== body.origin)
    )
      throw denied("This origin is not allowed by the gate.");
    const now = Date.now(),
      id = token(),
      origin = new URL(body.origin);
    const message = new SiweMessage({
      domain: origin.host,
      address: body.address,
      statement: `Sign in to ${policy.name}. This does not authorize a transaction.`,
      uri: body.origin,
      version: "1",
      chainId: 91342,
      nonce: token(),
      issuedAt: new Date(now).toISOString(),
      expirationTime: new Date(now + 300000).toISOString(),
      resources: [`urn:dojang-gate:${policy.id}:${store.policyHash(policy)}`],
    }).prepareMessage();
    store.db
      .prepare(
        "INSERT INTO challenges(id,policy_id,policy_hash,address,origin,message,expires) VALUES(?,?,?,?,?,?,?)",
      )
      .run(
        id,
        policy.id,
        store.policyHash(policy),
        body.address,
        body.origin,
        message,
        now + 300000,
      );
    res.json({ id, message, expiresAt: now + 300000 });
  });
  app.post("/api/verify", async (req, res) => {
    const body = z
      .object({
        id: z.string().length(64),
        signature: z
          .string()
          .regex(/^0x[0-9a-fA-F]+$/)
          .max(20000),
        uid,
      })
      .strict()
      .parse(req.body);
    const c = store.challenge(body.id);
    if (!c || c.used || c.expires <= Date.now())
      throw denied("Challenge is missing, expired or already used.");
    if (req.get("Origin") && req.get("Origin") !== c.origin)
      throw denied("Origin does not match the challenge.");
    const policy = store.policy(c.policy_id);
    if (!policy || store.policyHash(policy) !== c.policy_hash)
      throw denied("Gate policy changed. Request a fresh challenge.");
    if (!(await chain.signature(c.address, c.message, body.signature as Hex)))
      throw denied("The signature does not prove control of this wallet.");
    const proof = await chain.attestation(body.uid as Hex);
    if (proof.attestation.uid.toLowerCase() !== body.uid.toLowerCase())
      throw denied("The RPC returned a different attestation.");
    const decision = evaluateAttestation(
      proof.attestation,
      policy,
      c.address,
      proof.time,
    );
    if (!decision.allowed) throw denied(decision.reason);
    if (!store.consume(c.id)) throw denied("Challenge was already used.");
    const session = token(),
      expires = Math.min(
        Date.now() + policy.sessionSeconds * 1000,
        proof.attestation.expirationTime
          ? Number(proof.attestation.expirationTime) * 1000
          : Number.MAX_SAFE_INTEGER,
      );
    store.db
      .prepare(
        "INSERT INTO sessions(hash,policy_id,policy_hash,address,uid,origin,expires) VALUES(?,?,?,?,?,?,?)",
      )
      .run(
        digest(session),
        policy.id,
        c.policy_hash,
        c.address,
        body.uid,
        c.origin,
        expires,
      );
    res.json({
      allowed: true,
      token: session,
      expiresAt: expires,
      address: c.address,
      policyId: policy.id,
      block: proof.block.toString(),
      reason: decision.reason,
    });
  });
  app.get("/api/session", async (req, res) => {
    const credential = req.get("Authorization")?.replace(/^Bearer /, "") || "";
    const s = store.db
      .prepare("SELECT * FROM sessions WHERE hash=?")
      .get(digest(credential)) as any;
    if (!s || s.expires <= Date.now())
      throw denied("Session expired or unavailable.", 401);
    const p = store.policy(s.policy_id);
    if (!p || store.policyHash(p) !== s.policy_hash)
      throw denied("The gate policy changed.", 401);
    if (req.query.policyId && req.query.policyId !== s.policy_id)
      throw denied("This session belongs to another gate.", 401);
    if (req.get("Origin") && req.get("Origin") !== s.origin)
      throw denied("Origin does not match the session.", 401);
    const proof = await chain.attestation(s.uid);
    if (proof.attestation.uid.toLowerCase() !== s.uid.toLowerCase())
      throw denied("The RPC returned a different attestation.", 401);
    const decision = evaluateAttestation(
      proof.attestation,
      p,
      s.address,
      proof.time,
    );
    if (!decision.allowed) throw denied(decision.reason, 401);
    res.json({
      allowed: true,
      address: s.address,
      policyId: s.policy_id,
      expiresAt: s.expires,
      block: proof.block.toString(),
    });
  });
  app.use("/api", (_req, res) =>
    res.status(404).json({ error: "Unknown API route" }),
  );
  app.use(express.static(path.resolve("dist/web")));
  app.get("/{*path}", (_req, res) =>
    res.sendFile(path.resolve("dist/web/index.html")),
  );
  app.use(
    (
      e: any,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (e instanceof z.ZodError)
        return res.status(400).json({
          error: "Invalid request",
          fields: e.issues.map((i) => ({ path: i.path, message: i.message })),
        });
      res.status(e.status || 502).json({
        error:
          e.publicMessage ||
          "Chain verification is unavailable. Access remains closed; try again shortly.",
      });
    },
  );
  return app;
}
