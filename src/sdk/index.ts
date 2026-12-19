import {
  decodeAbiParameters,
  getAddress,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import { z } from "zod";
const address = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/)
  .transform((a) => getAddress(a));
export const policySchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,47}$/),
    name: z.string().min(2).max(80),
    schema: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
    issuers: z.array(address).min(1).max(20),
    kind: z.enum(["verified-address", "verified-code"]),
    domain: z.string().max(253).optional(),
    origins: z
      .array(
        z
          .string()
          .url()
          .refine((s) => {
            const u = new URL(s);
            return (
              u.origin === s &&
              (u.protocol === "https:" ||
                ["localhost", "127.0.0.1"].includes(u.hostname))
            );
          }, "Use an HTTPS origin, or localhost for development."),
      )
      .min(1)
      .max(20),
    sessionSeconds: z.number().int().min(30).max(3600).default(300),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.kind === "verified-code" && !p.domain)
      ctx.addIssue({
        code: "custom",
        path: ["domain"],
        message: "A verified-code policy requires its expected domain.",
      });
  });
export type GatePolicy = z.infer<typeof policySchema>;
export type Attestation = {
  uid: Hex;
  schema: Hex;
  time: bigint;
  expirationTime: bigint;
  revocationTime: bigint;
  recipient: Address;
  attester: Address;
  data: Hex;
};
export function evaluateAttestation(
  a: Attestation,
  p: GatePolicy,
  wallet: Address,
  chainTime: bigint,
): { allowed: boolean; reason: string } {
  if (a.uid === zeroHash)
    return { allowed: false, reason: "Attestation not found" };
  if (a.schema.toLowerCase() !== p.schema.toLowerCase())
    return {
      allowed: false,
      reason: "The attestation uses a different schema",
    };
  if (a.recipient.toLowerCase() !== wallet.toLowerCase())
    return {
      allowed: false,
      reason: "The attestation belongs to another wallet",
    };
  if (!p.issuers.some((i) => i.toLowerCase() === a.attester.toLowerCase()))
    return { allowed: false, reason: "Issuer is not trusted by this gate" };
  if (a.revocationTime !== 0n)
    return { allowed: false, reason: "Attestation has been revoked" };
  if (a.time === 0n || a.time > chainTime)
    return { allowed: false, reason: "Invalid issuance time" };
  if (a.expirationTime !== 0n && a.expirationTime <= chainTime)
    return { allowed: false, reason: "Attestation has expired" };
  try {
    if (p.kind === "verified-address") {
      // bool isVerified is exactly one ABI word; rejecting trailing bytes also
      // avoids accepting a different schema's prefix as a verified-address claim.
      if (
        a.data.length !== 66 ||
        decodeAbiParameters([{ type: "bool" }], a.data)[0] !== true
      )
        return { allowed: false, reason: "The address is not verified" };
    } else {
      const [codeHash, domain] = decodeAbiParameters(
        [{ type: "bytes32" }, { type: "string" }],
        a.data,
      );
      if (codeHash === zeroHash || domain !== p.domain)
        return {
          allowed: false,
          reason: "The verification code does not match the required domain",
        };
    }
  } catch {
    return { allowed: false, reason: "Malformed attestation data" };
  }
  return {
    allowed: true,
    reason: "Trusted, active attestation for this wallet",
  };
}
export const EAS = "0x4200000000000000000000000000000000000021" as const;
export const ADDRESS_SCHEMA =
  "0x072d75e18b2be4f89a13a7147240477481c4b526d5795802acba59046b426e08" as const;
export const CODE_SCHEMA =
  "0x55ac1369dac97522d062b89ffdc4e752b48fbeba86915fdb956c7c2d0501d280" as const;
