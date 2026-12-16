import test from "node:test";
import assert from "node:assert/strict";
import {
  findDuplicateGroupsFromRows,
  titlesLooselyMatch,
  type DedupeScanRow,
} from "@/lib/tx-dedupe";

function row(
  partial: Partial<DedupeScanRow> &
    Pick<DedupeScanRow, "id" | "date" | "title" | "amount" | "account" | "external_id">,
): DedupeScanRow {
  return {
    original_title: partial.original_title ?? partial.title,
    notes: partial.notes ?? "",
    created_at: partial.created_at ?? partial.id,
    pending: partial.pending ?? 0,
    category_id: partial.category_id ?? null,
    category_name: partial.category_name ?? null,
    ...partial,
  };
}

function groupIds(groups: { members: { id: number }[] }[]) {
  return groups
    .map((g) => g.members.map((m) => m.id).sort((a, b) => a - b).join(","))
    .sort();
}

test("titlesLooselyMatch: multi-weak location/legal suffixes", () => {
  assert.equal(
    titlesLooselyMatch("J.k. Kabab. Llc Naperville Us", "J K Kabab Naperville"),
    true,
  );
  assert.equal(titlesLooselyMatch("Aaina Salon Naperville Il", "Aaina Salon"), true);
});

test("titlesLooselyMatch: payment fillers including credit/card/online", () => {
  assert.equal(
    titlesLooselyMatch("Citi Card Online Payment", "Citi Credit Card Payment"),
    true,
  );
});

test("Pass 1 groups Citi Card Online Payment with SimpleFIN twin", () => {
  const rows = [
    row({
      id: 10030,
      date: "2026-12-07",
      title: "Citi Card Online Payment",
      amount: -2684.47,
      account: "Ally-K",
      external_id: "copilot:2026-12-07|Citi Card Online Payment|2684.47|Ally-K",
    }),
    row({
      id: 7763,
      date: "2026-12-07",
      title: "Citi Credit Card Payment",
      amount: -2684.47,
      account: "Ally-K",
      external_id: "sf:ACT-1:TRN-a",
    }),
  ];
  const { groups, groupCount } = findDuplicateGroupsFromRows(rows);
  assert.equal(groupCount, 1);
  assert.deepEqual(groupIds(groups), ["7763,10030"]);
});

test("Pass 1 groups Citi Autopay Payment with SimpleFIN twin", () => {
  const rows = [
    row({
      id: 10028,
      date: "2026-12-07",
      title: "Citi Autopay Payment",
      amount: -1575,
      account: "Ally-K",
      external_id: "copilot:2026-12-07|Citi Autopay Payment|1575|Ally-K",
    }),
    row({
      id: 7764,
      date: "2026-12-07",
      title: "Citi Credit Card Payment",
      amount: -1575,
      account: "Ally-K",
      external_id: "sf:ACT-1:TRN-b",
    }),
  ];
  const { groups, groupCount } = findDuplicateGroupsFromRows(rows);
  assert.equal(groupCount, 1);
  assert.deepEqual(groupIds(groups), ["7764,10028"]);
});

test("Pass 1 groups Rocket Mortgage across adjacent days (cross-import)", () => {
  const rows = [
    row({
      id: 10029,
      date: "2026-12-07",
      title: "Rocket Mortgage Loan",
      amount: -1611.43,
      account: "Ally-K",
      external_id: "copilot:2026-12-07|Rocket Mortgage Loan|1611.43|Ally-K",
    }),
    row({
      id: 7765,
      date: "2026-12-06",
      title: "Rocket Mortgage",
      amount: -1611.43,
      account: "Ally-K",
      external_id: "sf:ACT-1:TRN-c",
    }),
  ];
  const { groups, groupCount } = findDuplicateGroupsFromRows(rows);
  assert.equal(groupCount, 1);
  assert.deepEqual(groupIds(groups), ["7765,10029"]);
});

test("Pass 1 does not group same-source unrelated titles", () => {
  const rows = [
    row({
      id: 1,
      date: "2026-12-07",
      title: "Coffee Shop A",
      amount: -5,
      account: "Ally-K",
      external_id: "sf:ACT-1:TRN-1",
    }),
    row({
      id: 2,
      date: "2026-12-07",
      title: "Parking Garage B",
      amount: -5,
      account: "Ally-K",
      external_id: "sf:ACT-1:TRN-2",
    }),
  ];
  const { groupCount } = findDuplicateGroupsFromRows(rows);
  assert.equal(groupCount, 0);
});
