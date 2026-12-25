import test from "node:test";
import assert from "node:assert/strict";
import { assetCodesConflict, extractTxAssetCode } from "@/lib/tx-asset";

test("extractTxAssetCode prefers extra.symbol", () => {
  assert.equal(
    extractTxAssetCode({
      memo: "Stock Lending",
      extra: { symbol: "aapl" },
      holdingSymbols: ["MSFT"],
    }),
    "AAPL",
  );
});

test("extractTxAssetCode reads a holdings ticker from memo", () => {
  assert.equal(
    extractTxAssetCode({
      memo: "AAPL",
      description: "Stock Lending",
      holdingSymbols: ["AAPL", "MSFT", "USD"],
    }),
    "AAPL",
  );
  assert.equal(
    extractTxAssetCode({
      memo: "Stock lending MSFT credit",
      description: "Stock Lending",
      holdingSymbols: ["AAPL", "MSFT"],
    }),
    "MSFT",
  );
});

test("extractTxAssetCode accepts a ticker-shaped memo", () => {
  assert.equal(extractTxAssetCode({ memo: "voo", description: "Stock Lending" }), "VOO");
  assert.equal(extractTxAssetCode({ memo: "Stock Lending", description: "Stock Lending" }), "");
});

test("assetCodesConflict only when both codes exist and differ", () => {
  assert.equal(assetCodesConflict("AAPL", "MSFT"), true);
  assert.equal(assetCodesConflict("AAPL", "aapl"), false);
  assert.equal(assetCodesConflict("AAPL", ""), false);
});
