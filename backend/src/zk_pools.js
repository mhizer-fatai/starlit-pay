// The real-ZK private pools (SPP contracts) on testnet, one per asset.
// ZK_POOL_XLM / ZK_POOL_USDC override them.
export const ZK_POOLS = {
  XLM: process.env.ZK_POOL_XLM || "CCTL7DLL2FUQOYHJNWLKBAOFD6WI5J3XBCXJNW4443JZVU65VULF4S3G",
  USDC: process.env.ZK_POOL_USDC || "CBSEEL3TH2JOVTGE27BAIELRLOPYW7EAVRICESCOSF4BXDI7RJYSINQY",
};

// The pools' deposit limits (set at deployment), in stroops.
export const ZK_DEPOSIT_LIMITS = { minDeposit: 1_000_000n, maxDeposit: 500_000_000_000n };
