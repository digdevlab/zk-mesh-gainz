const SHARE_TEXT = [
  "Just tested GAINZ—it found real loss bounds for AI agent policies.",
  "Live on NEAR: https://gainz-near-agent-guard.vercel.app",
  "On-chain + ZK + red-team range.",
].join("\n");

const INTENT_URL = `https://x.com/intent/tweet?text=${encodeURIComponent(SHARE_TEXT)}`;

export default function ShareOnX() {
  return (
    <a className="share-x" href={INTENT_URL} target="_blank" rel="noreferrer">
      <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden>
        <path d="M18.9 2H22l-6.8 7.8L23.3 22h-6.3l-4.9-6.4L6.5 22H3.4l7.3-8.3L1.1 2h6.4l4.5 6L18.9 2Zm-1.1 18.2h1.7L6.3 3.7H4.5l13.3 16.5Z" />
      </svg>
      <span>Share on X</span>
    </a>
  );
}
