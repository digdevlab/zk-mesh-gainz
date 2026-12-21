"use client";

import { useEffect, useState } from "react";

const DISMISS_KEY = "gainz.ipfs-guide.dismissed";

/** CIDv0: base58, 44–57 chars after 'baf'. CIDv1: base36 multi‑base, 58+ chars after 'baf'. */
const CID_V0_REGEX = /^baf[A-Za-z0-9]{44,57}$/;/** CIDv1: base36 multi‑base, 58+ chars after 'baf'. */
const CID_V1_REGEX = /^baf[A-Za-z0-9]{58,}$/;

/**
 * Short, dismissible explainer for the IPFS signals in the UI. Rendered inline
 * with the app's own panel/chip classes (no overlay, no utility framework) so
 * it sits in the page flow instead of covering the workspace.
 */
export default function IPFSStatusExplanation() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      setVisible(window.localStorage.getItem(DISMISS_KEY) !== "1");
    } catch {
      setVisible(true);
    }
  }, []);

  const [cidInput, setCidInput] = useState('');
  const [cidValid, setCidValid] = useState<string | null>(null);
  // 'v0' | 'v1' | null

  const handleInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value.trim();
    if (CID_V0_REGEX.test(value)) {
      setCidValid('v0');
    } else if (CID_V1_REGEX.test(value)) {
      setCidValid('v1');
    } else if (value !== '') {
      setCidValid(null);
    } else {
      setCidValid(null);
    }
  };

  useEffect(() => {
    try {
      setVisible(window.localStorage.getItem(DISMISS_KEY) !== "1");
    } catch {
      setVisible(true);
    }
  }, []);

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* storage unavailable: hide for this view only */
    }
  };

  if (!visible) return null;

  return (
    <section className="panel ipfs-guide" aria-label="IPFS in this project">
      <header className="panel-head">
        <h2>IPFS in this project</h2>
        <div className="chip-row">
          <span className="chip chip-quiet">gateway-only</span>
          <button type="button" className="ghost" onClick={dismiss}>
            got it
          </button>
        </div>
      </header>

      <div className="ipfs-guide-body">
        <p>
          Report hashes are CIDv1 content addresses (<code>bafyreib…</code>). The same bytes always
          produce the same CID, so the CID is the evidence — not a screenshot.
        </p>
        <div style={{ marginTop: 12, padding: 8, background: 'rgba(45,51,61,0.3)', borderRadius: 4, fontSize: 12 }}>
          <span style={{ color: '#8892a2', marginRight: 8 }}>
            Paste a CID to validate format:
          </span>
          <input
            style={{ padding: 6, fontSize: 13, border: '1px solid #2d333d', borderRadius: 4, width: '100%', background: '#16171a', color: '#c5c6c8' }}
            placeholder="bafyreib..."
            autoComplete="off"
            value={cidInput}
            onChange={handleInput}
          />
          {cidValid !== null && (
            <span style={{ color: cidValid === 'v0' ? '#a5d6a7' : cidValid === 'v1' ? '#7dd3fc' : '#ff7a7a' }}>
              {cidValid === 'v0' ? 'CIDv0' : cidValid === 'v1' ? 'CIDv1' : 'Invalid CID'}
            </span>
          )}
        </div>
        <ul>
          <li>
            <strong>Topbar badge</strong> — a real probe of the configured gateway, not of any single
            CID: <span className="chip chip-live">ipfs online</span>,{" "}
            <span className="chip chip-quiet">ipfs limited</span> when it is rate limiting this IP,
            <span className="chip chip-quiet">ipfs not-configured</span> when no gateway URL is set in the environment,
            or <span className="chip chip-bad">ipfs offline</span>.
            <br/>
            <small>
              Set <code>IPFS_GATEWAY_PRIMARY</code> (and optionally <code>IPFS_GATEWAY_FALLBACK</code>)
              in your Vercel environment to enable the reachability check.
            </small>
          </li>
          <li>
            <strong>Report CID</strong> — computed locally from the policy and range seed, so it is
            not uploaded or pinned automatically. It is a content address to reproduce and anchor
            on NEAR; the report panel deliberately shows no pin badge, because it cannot verify a
            pin that has not happened.
          </li>
          <li>
            <strong>Agent data</strong> — manifests are resolved by agent id and project name under
            a pinned root CID: <code>/api/ipfs-status?agentId=…&amp;projectName=GAINZ</code>. No
            local node or key leaves the browser.
          </li>
        </ul>
        <p className="empty">
          Gateways: <code>IPFS_GATEWAY_PRIMARY</code> with <code>IPFS_GATEWAY_FALLBACK</code> as
          backup; agent root: <code>IPFS_AGENT_ROOT_CID</code>.
        </p>
      </div>
    </section>
  );
}
