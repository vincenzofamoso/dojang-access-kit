// Minimal framework-independent widget. Applications must validate the issued
// session on their server before returning protected content.
class DojangGate extends HTMLElement {
  connectedCallback() {
    const shadow = this.attachShadow({ mode: "open" });
    shadow.innerHTML =
      '<style>:host{display:block;font:14px system-ui;color:#172b3c}section{border:1px solid #d9ded4;border-radius:8px;padding:22px;background:#fffef9}label{display:block;margin:12px 0 6px}input{padding:10px;width:100%;box-sizing:border-box;border:1px solid #cad1c4;border-radius:4px}button{padding:11px 18px;background:#172b3c;color:white;border:0;border-radius:4px;margin-top:14px;cursor:pointer}p{font-size:12px;line-height:1.6}</style><section><strong>Verify access with Dojang</strong><label for="proof">Attestation UID</label><input id="proof" placeholder="0x…"/><button>Connect & verify</button><p role="status">Your wallet signs a login message. No transaction is sent.</p></section>';
    shadow.querySelector("button")!.onclick = async () => {
      const button = shadow.querySelector("button")!,
        status = shadow.querySelector("p")!;
      button.disabled = true;
      try {
        const ethereum = (window as any).ethereum;
        if (!ethereum)
          throw new Error("Open this page with an EVM browser wallet.");
        const base = this.getAttribute("endpoint") || location.origin,
          policyId = this.getAttribute("policy") || "";
        const post = async (route: string, body: any) => {
          const r = await fetch(
            base.replace(/\/$/, "") +
              route +
              "?policyId=" +
              encodeURIComponent(policyId),
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            },
          );
          const d = await r.json();
          if (!r.ok) throw new Error(d.error);
          return d;
        };
        const [address] = await ethereum.request({
          method: "eth_requestAccounts",
        });
        const chain = await ethereum.request({ method: "eth_chainId" });
        if (Number(chain) !== 91342)
          throw new Error("Switch your wallet to GIWA Sepolia (91342).");
        const challenge = await post("/api/challenge", {
          policyId,
          address,
          origin: location.origin,
        });
        const encoded =
          "0x" +
          Array.from(new TextEncoder().encode(challenge.message))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");
        const signature = await ethereum.request({
          method: "personal_sign",
          params: [encoded, address],
        });
        const result = await post("/api/verify", {
          id: challenge.id,
          signature,
          uid: (shadow.querySelector("input") as HTMLInputElement).value.trim(),
        });
        status.textContent =
          "Access verified. Your application can now validate the session.";
        this.dispatchEvent(
          new CustomEvent("dojang-access", {
            detail: result,
            bubbles: true,
            composed: true,
          }),
        );
      } catch (e: any) {
        status.textContent = e.message || "Verification failed.";
      } finally {
        button.disabled = false;
      }
    };
  }
}
if (!customElements.get("dojang-gate"))
  customElements.define("dojang-gate", DojangGate);
export { DojangGate };
