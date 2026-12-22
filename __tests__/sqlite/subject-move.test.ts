import {
  createPartyStore,
  migratePartySchema,
} from "@handijitcom/domain-party/sqlite";
import {
  auditPartyMerge,
  findPartyReferences,
} from "@handijitcom/domain-party/testing";
import { describe, expect, test } from "vitest";

import type { SubjectMover } from "../../lib/sqlite";
import type { AccountId } from "@handijitcom/domain-party";
import { openStock } from "../support/db";

// Two cards of domain-party become one: what this module keeps about them follows, inside the
// merge's own transaction.

/** The module beside the real cards, wired as a program does; `refuse` stops a merge at its end. */
const open = (refuse = false) => {
  const w = openStock();
  migratePartySchema(w.db);
  const modules = [w.stock, w.card];
  const moveSubject = (...move: Parameters<SubjectMover["moveSubject"]>) => {
    for (const one of modules) one.moveSubject(...move);
  };
  const party = createPartyStore(w.data, {
    onContactMerge: (from, to) => {
      moveSubject("party.contact", from, to, "Aynı kişi");
    },
    onAccountMerge: (from, to) => {
      moveSubject("party.account", from, to);
      if (refuse) throw new Error("refused at the end");
    },
  });
  const card = (name: string) => {
    const contact = party.contacts.save({ kind: "customer", name }).id;
    return { contact, account: party.accounts.ensure(contact).id };
  };
  type Card = ReturnType<typeof card>;
  const merge = (keep: Card, gone: Card) =>
    party.contacts.merge({
      keepId: keep.contact,
      mergeId: gone.contact,
      mergeVersion: party.contacts.get(gone.contact)?.version as number,
    });
  return { ...w, party, card, merge };
};

/** Real records naming a card and its account. */
const fill = (
  w: ReturnType<typeof open>,
  { contact, account }: { contact: string; account: string }
): void => {
  const warehouseId = w.warehouse("MRK");
  const { variantId } = w.product("FREN");
  w.stock.policies.save({
    variantId,
    warehouseId,
    supplierId: account as AccountId,
  });
  void contact;
};

describe("moveSubject", () => {
  test("no column of the module is left on the card that went", () => {
    const w = open();
    const { checked, problems } = auditPartyMerge({
      data: w.data,
      party: w.party,
      exempt: {
        "stock_reservation.source_id":
          "the order line that reserved, one reservation each",
      },
    });
    expect(checked).not.toEqual([]);
    expect(problems).toEqual([]);
  });

  test("moves real records in the merge and journals each", () => {
    const w = open();
    const [keep, gone] = [w.card("Ali Yılmaz"), w.card("Ali Yilmaz")];
    fill(w, gone);
    const named = () =>
      [gone.contact, gone.account]
        .flatMap((id) => findPartyReferences(w.db, id))
        .filter((column) => !column.startsWith("party_"));
    expect(named()).not.toEqual([]);
    w.merge(keep, gone);
    expect(named()).toEqual([]);
    expect(w.data.journal.verify().ok).toBe(true);
  });

  test("a merge refused at its end leaves every row where it was", () => {
    const w = open(true);
    const [keep, gone] = [w.card("Ali Yılmaz"), w.card("Ali Yilmaz")];
    fill(w, gone);
    const named = () =>
      [gone.contact, gone.account, keep.contact, keep.account].map((id) =>
        findPartyReferences(w.db, id)
      );
    const before = named();
    expect(() => w.merge(keep, gone)).toThrow("refused at the end");
    expect(named()).toEqual(before);
  });

  test("refuses to move a record to itself", () => {
    const w = open();
    expect(() => w.stock.moveSubject("party.contact", "a", "a")).toThrow(
      TypeError
    );
  });
});
