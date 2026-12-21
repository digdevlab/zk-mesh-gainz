/**
 * NEAR/USD spot price from CoinGecko.
 *
 * Feeds `/api/near-price`, which the top-bar price chip reads. Returns `null`
 * instead of throwing so a price outage never breaks the page.
 */

// `near` is CoinGecko's id for NEAR.
const COINGECKO_URL =
  "https://api.coingecko.com/api/v3/simple/price?ids=near&vs_currencies=usd";

/** NEAR/USD spot price, revalidated every 5 minutes. `null` when unavailable. */
export async function getNearPrice(): Promise<number | null> {
  try {
    const response = await fetch(COINGECKO_URL, { next: { revalidate: 300 } });
    if (!response.ok) throw new Error(`CoinGecko responded ${response.status}`);

    const data = await response.json();
    const price = data?.near?.usd;
    if (typeof price !== "number" || price <= 0) {
      throw new Error("response contained no usable price");
    }
    return price;
  } catch (error) {
    console.warn("[oracle] NEAR price unavailable:", error);
    return null;
  }
}
