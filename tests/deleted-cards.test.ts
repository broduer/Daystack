// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  DELETED_CARDS_LIMIT,
  DELETED_CARDS_STORAGE_KEY,
  deletedCardMark,
  deletedCardsFromBackup,
  parseDeletedCards,
  readDeletedCards,
  rememberDeletedCards,
  serializeDeletedCards,
  updateDeletedCards,
} from "../lib/deleted-cards";
import { emptyReset, parseBackup, serializeBackup } from "../lib/storage";

const cards = (...ids: string[]) => ids.map((id) => ({ id }));
beforeEach(() => window.localStorage.clear());

describe("remembering deleted cards", () => {
  it("keeps one mark when the same card is deleted twice", () => {
    rememberDeletedCards(cards("a", "b"), cards("b"));
    // Undo brings it back, and then it is deleted again.
    rememberDeletedCards(cards("b"), cards("a", "b"));
    expect(readDeletedCards()).toEqual([]);
    rememberDeletedCards(cards("a", "b"), cards("b"));
    // A second open tab deletes its own copy of the same card.
    rememberDeletedCards(cards("a", "b"), cards("b"));
    expect(readDeletedCards()).toEqual([deletedCardMark("a")]);
  });

  it("does nothing when no card went away", () => {
    rememberDeletedCards(cards("a"), cards("a", "b"));
    expect(window.localStorage.getItem(DELETED_CARDS_STORAGE_KEY)).toBeNull();
  });

  it("stays small and drops the oldest first", () => {
    const many = Array.from({ length: DELETED_CARDS_LIMIT + 10 }, (_, index) => `card-${index}`);
    let marks: string[] = [];
    for (let index = 0; index < many.length; index += 5) marks = updateDeletedCards(marks, cards(...many.slice(index, index + 5)), []);
    expect(marks).toHaveLength(DELETED_CARDS_LIMIT);
    expect(marks).toContain(deletedCardMark(many.at(-1)!));
    expect(marks).not.toContain(deletedCardMark(many[0]!));
    expect(new Set(many.map(deletedCardMark)).size).toBe(many.length);
    expect(serializeDeletedCards(marks).length).toBeLessThan(32_000);
  });

  it("reads damaged text safely", () => {
    for (const raw of [null, "", "{", "[]", "null", '{"cards":5}']) expect(parseDeletedCards(raw)).toEqual([]);
    expect(parseDeletedCards('{"cards":["ok1",5,"<b>","ok1"]}')).toEqual(["ok1"]);
  });

  it("travels in a backup without changing how it loads", () => {
    const now = new Date(2027, 0, 2);
    const state = { items: [], reset: emptyReset(now) };
    const text = serializeBackup(state, now, { deletedCards: ["abc"] });
    expect(deletedCardsFromBackup(text)).toEqual(["abc"]);
    expect(parseBackup(text, now)).toEqual(parseBackup(serializeBackup(state, now), now));
    expect(deletedCardsFromBackup("{ cut")).toEqual([]);
  });
});
