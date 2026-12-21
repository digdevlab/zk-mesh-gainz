import { ImageResponse } from "next/og";

export const alt =
  "GAINZ — on-chain GuardVault, Noir ZK proofs and a red-team range that puts a number on an AI agent's worst-case loss on NEAR";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const METRICS = ["7 hard checks", "9 policy rules", "CIDv1 report", "Rust / TS parity"];

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: "#05070a",
          backgroundImage:
            "radial-gradient(760px 420px at 12% -10%, rgba(200,247,81,0.16), transparent 70%), radial-gradient(620px 360px at 96% -14%, rgba(106,168,255,0.14), transparent 72%)",
          padding: "60px 72px",
          color: "#e9eff5",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 46,
              height: 46,
              borderRadius: 12,
              border: "1px solid rgba(200,247,81,0.45)",
              backgroundColor: "rgba(200,247,81,0.10)",
              color: "#c8f751",
              fontSize: 24,
              fontWeight: 700,
              letterSpacing: "-0.04em",
            }}
          >
            G
          </div>
          <div style={{ display: "flex", fontSize: 26, fontWeight: 700, letterSpacing: "0.18em" }}>
            GAINZ
          </div>
          <div
            style={{
              display: "flex",
              fontSize: 19,
              color: "#8d9aa7",
              paddingLeft: 16,
              borderLeft: "1px solid rgba(255,255,255,0.14)",
            }}
          >
            Guard AI NEAR ZK
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column" }}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              fontSize: 66,
              fontWeight: 700,
              lineHeight: 1.05,
              letterSpacing: "-0.03em",
            }}
          >
            Your agent&apos;s spending policy is{" "}
            <span style={{ color: "#c8f751" }}>not a loss bound.</span>
          </div>
          <div
            style={{
              display: "flex",
              marginTop: 24,
              fontSize: 27,
              lineHeight: 1.35,
              color: "#a3b2c1",
            }}
          >
            On-chain GuardVault + Noir ZK + red-team range on NEAR. Declared cap, analytic bound and
            observed loss in one anchored report.
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          {METRICS.map((label) => (
            <div
              key={label}
              style={{
                display: "flex",
                fontSize: 21,
                color: "#c8f751",
                border: "1px solid rgba(200,247,81,0.30)",
                backgroundColor: "rgba(200,247,81,0.07)",
                borderRadius: 9,
                padding: "7px 14px",
              }}
            >
              {label}
            </div>
          ))}
          <div style={{ display: "flex", flexGrow: 1 }} />
          <div
            style={{ display: "flex", fontSize: 18, color: "#7f8c99", whiteSpace: "nowrap" }}
          >
            gainz-near-agent-guard.vercel.app
          </div>
        </div>
      </div>
    ),
    { width: size.width, height: size.height },
  );
}
