import { useState, useEffect } from "react";
import {
  ShieldCheck,
  Code2,
  ArrowUpRight,
  KeyRound,
  Check,
  Copy,
  Download,
  Layers,
  Wallet,
} from "lucide-react";
import { createWalletClient, custom } from "viem";
import { giwaSepolia } from "../shared/chain";
import { ADDRESS_SCHEMA, CODE_SCHEMA } from "../sdk";
const pretty = (d: unknown) => JSON.stringify(d, null, 2);
async function api(route: string, body?: any, token?: string) {
  const r = await fetch("api/" + route, {
    method: body ? "POST" : "GET",
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await r.json();
  if (!r.ok)
    throw new Error(
      data.error +
        (data.fields
          ? " · " + data.fields.map((i: any) => i.message).join("; ")
          : ""),
    );
  return data;
}
export default function App() {
  const [name, setName] = useState("GIWA builders"),
    [id, setId] = useState("giwa-builders"),
    [issuer, setIssuer] = useState(""),
    [kind, setKind] = useState("verified-address"),
    [domain, setDomain] = useState(""),
    [origin, setOrigin] = useState(location.origin),
    [admin, setAdmin] = useState(""),
    [catalog, setCatalog] = useState<any>(null),
    [policies, setPolicies] = useState<any[]>([]),
    [selected, setSelected] = useState(""),
    [proof, setProof] = useState(""),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [session, setSession] = useState<any>(null),
    [tab, setTab] = useState("Widget");
  const policy = {
    id,
    name,
    schema: kind === "verified-address" ? ADDRESS_SCHEMA : CODE_SCHEMA,
    issuers: issuer ? [issuer] : [],
    kind,
    ...(kind === "verified-code" ? { domain } : {}),
    origins: origin
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean),
    sessionSeconds: 300,
  };
  const base = location.href.split("#")[0].replace(/\/$/, "");
  const snippet = `<script type="module" src="${base}/widget.js"></script>\n<dojang-gate policy="${id}" endpoint="${base}"></dojang-gate>\n<script>\n  document.querySelector('dojang-gate')\n    .addEventListener('dojang-access', async ({detail}) => {\n      // Send detail.token to your own server.\n      // Validate it using GET ${base}/api/session?policyId=${id}\n      // with Authorization: Bearer <token>, and require policyId === '${id}'.\n      // Return protected content only after server-side validation.\n    });\n</script>`;
  useEffect(() => {
    void api("catalog")
      .then((c) => {
        setCatalog(c);
        const suggested =
          c.issuers.find((i: any) => i.name === "testnetfaucet") ||
          c.issuers[0];
        if (suggested) setIssuer(suggested.address);
      })
      .catch((e) => setError(e.message));
    void api("policies")
      .then((p) => {
        setPolicies(p);
        if (p[0]) setSelected(p[0].id);
      })
      .catch((e) => setError(e.message));
  }, []);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const p = await api("policies", policy, admin);
      setPolicies(await api("policies"));
      setSelected(p.id);
      setMessage(
        "Gate saved. Only its registered issuers and origins can grant access.",
      );
      setAdmin("");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function verify() {
    setBusy(true);
    setError("");
    setSession(null);
    try {
      const provider = (window as any).ethereum;
      if (!provider)
        throw new Error(
          "Install or open an EVM browser wallet to test your gate.",
        );
      const wallet = createWalletClient({
        chain: giwaSepolia,
        transport: custom(provider),
      });
      const [address] = await wallet.requestAddresses();
      if ((await wallet.getChainId()) !== 91342) {
        try {
          await wallet.switchChain({ id: 91342 });
        } catch (e: any) {
          if (e.code === 4902 || e.cause?.code === 4902) {
            await wallet.addChain({ chain: giwaSepolia });
            await wallet.switchChain({ id: 91342 });
          } else throw e;
        }
      }
      const c = await api("challenge", {
        policyId: selected,
        address,
        origin: location.origin,
      });
      const signature = await wallet.signMessage({
        account: address,
        message: c.message,
      });
      setSession(await api("verify", { id: c.id, signature, uid: proof }));
      setMessage("Wallet and attestation verified.");
    } catch (e: any) {
      setError(e.shortMessage || e.message);
    } finally {
      setBusy(false);
    }
  }
  async function recheck() {
    setBusy(true);
    setError("");
    try {
      const result = await api(
        "session?policyId=" + encodeURIComponent(session.policyId),
        undefined,
        session.token,
      );
      setMessage(
        "Session rechecked against current on-chain attestation. Block " +
          result.block,
      );
    } catch (e: any) {
      setSession(null);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function download() {
    const u = URL.createObjectURL(
      new Blob([pretty(policy)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = u;
    a.download = id + ".json";
    a.click();
    URL.revokeObjectURL(u);
  }
  return (
    <div className="shell">
      <aside className="sidebar">
        <a className="brand" href="./">
          <span className="mark" />
          <span>
            DOJANG<small>ACCESS KIT</small>
          </span>
        </a>
        <nav className="nav" aria-label="Primary">
          <a className="active" href="#configure">
            <ShieldCheck />
            Gate builder
          </a>
          <a href="#playground">
            <Wallet />
            Try your gate
          </a>
          <a href="#embed">
            <Code2 />
            Integration
          </a>
          <a
            href="https://github.com/vincenzofamoso/dojang-access-kit"
            target="_blank"
            rel="noreferrer"
          >
            <ArrowUpRight />
            Source & docs
          </a>
        </nav>
        <div className="sidebar-bottom">
          <span className="pill">
            <span className="dot" />
            Server-enforced access
          </span>
          <p>
            Trust a credential.
            <br />
            <strong>Keep control of your policy.</strong>
          </p>
          Independent community tooling.
        </div>
      </aside>
      <main>
        <header className="topbar">
          <span className="crumb">
            Workspace / <strong>Access policies</strong>
          </span>
          <span className="pill">
            <span className="dot" />
            GIWA Sepolia · 91342
          </span>
        </header>
        <div className="content">
          <section className="hero">
            <div>
              <span className="eyebrow">A VERIFIED WAY IN</span>
              <h1>Build a gate. Choose your trust.</h1>
              <p>
                Give your app access rules backed by Dojang attestations.
                <br />
                Your users prove wallet ownership with a signature.
              </p>
            </div>
            <button className="button secondary" onClick={download}>
              <Download />
              Export policy
            </button>
          </section>
          {error && (
            <div className="notice error" role="alert">
              {error}
            </div>
          )}
          {message && (
            <div className="notice success" role="status">
              {message}
            </div>
          )}
          <section className="stats">
            <div className="stat">
              <label>Saved gates</label>
              <strong>{policies.length}</strong>
              <small>Policies enforced by this workspace</small>
            </div>
            <div className="stat">
              <label>Credential types</label>
              <strong>02</strong>
              <small>Verified address or domain code</small>
            </div>
            <div className="stat">
              <label>Session lifetime</label>
              <strong>5 min</strong>
              <small>Revalidated on protected access</small>
            </div>
            <div className="stat">
              <label>Wallet custody</label>
              <strong>Always yours</strong>
              <small>A login signature grants no spend</small>
            </div>
          </section>
          <div className="grid-two">
            <section className="panel" id="configure">
              <div className="panel-head">
                <h2>Configure access</h2>
                <span>01 / Define a policy</span>
              </div>
              <form className="panel-body" onSubmit={save}>
                <div className="form-row">
                  <div className="field">
                    <label htmlFor="gate-name">Gate name</label>
                    <input
                      id="gate-name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                      maxLength={80}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="gate-id">Gate ID</label>
                    <input
                      id="gate-id"
                      value={id}
                      onChange={(e) => setId(e.target.value)}
                      required
                      pattern="[a-z0-9][a-z0-9-]{1,47}"
                    />
                  </div>
                </div>
                <br />
                <div className="field">
                  <label htmlFor="credential">Required credential</label>
                  <select
                    id="credential"
                    value={kind}
                    onChange={(e) => setKind(e.target.value)}
                  >
                    <option value="verified-address">
                      Verified wallet address
                    </option>
                    <option value="verified-code">
                      Verified code for a domain
                    </option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="issuer">Trusted issuer address</label>
                  <input
                    id="issuer"
                    value={issuer}
                    onChange={(e) => setIssuer(e.target.value)}
                    placeholder="0x…"
                    required
                    pattern="0x[0-9a-fA-F]{40}"
                    list="issuers"
                  />
                  <datalist id="issuers">
                    {catalog?.issuers.map((i: any) => (
                      <option key={i.id} value={i.address}>
                        {i.name}
                      </option>
                    ))}
                  </datalist>
                  <span className="hint">
                    Published issuer IDs are resolved from the current Dojang
                    attester book. Select the issuer you intend to trust.
                  </span>
                </div>
                {kind === "verified-code" && (
                  <div className="field">
                    <label htmlFor="domain">Required verification domain</label>
                    <input
                      id="domain"
                      value={domain}
                      onChange={(e) => setDomain(e.target.value)}
                      required
                      placeholder="community.example"
                    />
                  </div>
                )}
                <div className="field">
                  <label htmlFor="origins">
                    Allowed website origins, separated by commas
                  </label>
                  <input
                    id="origins"
                    value={origin}
                    onChange={(e) => setOrigin(e.target.value)}
                    required
                    placeholder="https://community.example"
                  />
                </div>
                <div className="field">
                  <label htmlFor="admin">Workspace admin key</label>
                  <input
                    type="password"
                    id="admin"
                    value={admin}
                    onChange={(e) => setAdmin(e.target.value)}
                    autoComplete="off"
                    placeholder="Required to save this policy"
                    required
                  />
                  <span className="hint">
                    Workspace operators configure this key on the server.
                    Exporting a policy needs no key.
                  </span>
                </div>
                <button className="button accent" disabled={busy}>
                  <ShieldCheck />
                  Save gate
                </button>
              </form>
            </section>
            <div>
              <section className="panel">
                <div className="panel-head">
                  <h2>What this gate checks</h2>
                  <KeyRound size={16} />
                </div>
                <div className="panel-body">
                  {[
                    [
                      "Wallet ownership",
                      "A one-use, origin-bound sign-in challenge.",
                    ],
                    ["Trusted claim", "Matching recipient, issuer and schema."],
                    [
                      "Current validity",
                      "Unexpired, unrevoked and checked on-chain.",
                    ],
                    [
                      "Protected session",
                      "Short-lived access, checked again on every use.",
                    ],
                  ].map(([a, b], i) => (
                    <div className="step" key={a}>
                      <b>{String(i + 1).padStart(2, "0")}</b>
                      <div>
                        <strong>{a}</strong>
                        <p>{b}</p>
                      </div>
                    </div>
                  ))}
                  <p className="hint">
                    Credentials come from their issuers. This toolkit reads
                    attestations and does not issue identity claims.
                  </p>
                </div>
              </section>
              <section className="panel" id="playground">
                <div className="panel-head">
                  <h2>Try your gate</h2>
                  <span>02 / Verify a wallet</span>
                </div>
                <div className="panel-body">
                  <div className="field">
                    <label htmlFor="saved-gate">Saved gate</label>
                    <select
                      id="saved-gate"
                      value={selected}
                      onChange={(e) => setSelected(e.target.value)}
                    >
                      <option value="">Select a saved gate</option>
                      {policies.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="uid">Attestation UID</label>
                    <input
                      id="uid"
                      value={proof}
                      onChange={(e) => setProof(e.target.value)}
                      placeholder="0x…"
                    />
                  </div>
                  <button
                    className="button"
                    onClick={verify}
                    disabled={
                      busy || !selected || !/^0x[0-9a-fA-F]{64}$/.test(proof)
                    }
                  >
                    <Wallet />
                    Connect & verify
                  </button>
                  {session && (
                    <div className="notice success">
                      <Check size={15} /> Access verified for{" "}
                      {session.address.slice(0, 8)}…<br />
                      <button
                        className="button secondary"
                        onClick={recheck}
                        disabled={busy}
                      >
                        Recheck session
                      </button>
                    </div>
                  )}
                  <p className="hint">
                    The gate must allow this page’s origin to use the
                    playground.
                  </p>
                </div>
              </section>
            </div>
          </div>
          <section className="panel" id="embed">
            <div className="panel-head">
              <h2>Connect it to your application</h2>
              <span>03 / Embed & enforce</span>
            </div>
            <div className="tabs">
              {["Widget", "Policy JSON"].map((t) => (
                <button
                  key={t}
                  className={tab === t ? "active" : ""}
                  onClick={() => setTab(t)}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="panel-body">
              <pre>{tab === "Widget" ? snippet : pretty(policy)}</pre>
              <p className="hint">
                Validate access on your server before returning protected
                content. Browser events are for UI updates; your server must
                check the session and require the intended gate ID.
              </p>
              <button
                className="button secondary"
                onClick={() =>
                  navigator.clipboard
                    .writeText(tab === "Widget" ? snippet : pretty(policy))
                    .then(() => setMessage("Copied to clipboard."))
                    .catch(() =>
                      setError(
                        "Clipboard unavailable. Select and copy the code above.",
                      ),
                    )
                }
              >
                <Copy />
                Copy {tab === "Widget" ? "integration" : "policy"}
              </button>
            </div>
          </section>
        </div>
        <footer>
          <span>Dojang Access Kit · Independent & open source</span>
          <span>GIWA Sepolia testnet · Uses EAS & Dojang</span>
        </footer>
      </main>
    </div>
  );
}
