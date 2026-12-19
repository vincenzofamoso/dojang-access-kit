import {
  createPublicClient,
  http,
  parseAbi,
  keccak256,
  toHex,
  type Hex,
} from "viem";
import { giwaSepolia } from "../shared/chain";
import { EAS, type Attestation } from "../sdk";
export const client = createPublicClient({
  chain: giwaSepolia,
  transport: http(
    process.env.GIWA_RPC_URL || giwaSepolia.rpcUrls.default.http[0],
    { timeout: 10000, retryCount: 1 },
  ),
});
const abi = parseAbi([
  "function getAttestation(bytes32 uid) view returns ((bytes32 uid,bytes32 schema,uint64 time,uint64 expirationTime,uint64 revocationTime,bytes32 refUID,address recipient,address attester,bool revocable,bytes data))",
]);
export class Chain {
  async ensure() {
    if ((await client.getChainId()) !== 91342) throw new Error("WRONG_CHAIN");
  }
  async attestation(uid: Hex) {
    await this.ensure();
    const block = await client.getBlock({ blockTag: "latest" });
    if (Math.abs(Date.now() / 1000 - Number(block.timestamp)) > 30)
      throw new Error("STALE_RPC");
    const a = await client.readContract({
      address: EAS,
      abi,
      functionName: "getAttestation",
      args: [uid],
      blockNumber: block.number,
    });
    return {
      attestation: a as Attestation,
      time: block.timestamp,
      block: block.number,
    };
  }
  async signature(address: Hex, message: string, signature: Hex) {
    await this.ensure();
    return client.verifyMessage({ address, message, signature });
  }
  async issuers() {
    await this.ensure();
    const book = "0xDA282E89244424E297Ce8e78089B54D043FB28B6" as const;
    return Promise.all(
      ["upbitkorea", "testnetfaucet"].map(async (name) => {
        const id = keccak256(toHex("dojang.dojangattesterids." + name));
        const address = await client.readContract({
          address: book,
          abi: parseAbi([
            "function getAttester(bytes32) view returns (address)",
          ]),
          functionName: "getAttester",
          args: [id],
        });
        return { name, id, address };
      }),
    );
  }
}
