import { describe, expect, it } from "vitest";
import { cleanName, readContent, readProfile } from "../src/lib/content.ts";
import { makeKey, open, openBytes, readKey, seal, sealBytes } from "../src/lib/crypto.ts";
import { duration, isJustEmoji, nameList, parse } from "../src/lib/format.ts";

describe("encryption", () => {
  it("only opens with the right key, and never repeats itself", async () => {
    const [key, other] = [await readKey(makeKey()), await readKey(makeKey())];
    const [one, two] = [await seal(key, { text: "héllo 👀" }), await seal(key, { text: "héllo 👀" })];
    expect(await open(key, one)).toEqual({ text: "héllo 👀" });
    expect(await open(other, one)).toBe(null);
    expect(one).not.toBe(two);
    expect(one).not.toContain("llo");
  });

  it("notices when something was changed on the way", async () => {
    const key = await readKey(makeKey());
    const sealed = await seal(key, "pay ana");
    const flipped = sealed.slice(0, -1) + (sealed.endsWith("A") ? "B" : "A");
    expect(await open(key, sealed.slice(0, 20) + (sealed[20] === "x" ? "y" : "x") + sealed.slice(21))).toBe(null);
    expect([null, "pay ana"]).toContain(await open(key, flipped)); // the last character has spare bits
  });

  it("handles pictures", async () => {
    const key = (await readKey(makeKey()))!;
    const bytes = crypto.getRandomValues(new Uint8Array(1000));
    expect(new Uint8Array(await openBytes(key, await sealBytes(key, bytes)))).toEqual(bytes);
  });

  it("spots a key that got cut off", async () => {
    expect(await readKey(makeKey().slice(0, -3))).toBe(null);
    expect(await readKey("%%%")).toBe(null);
    expect(await readKey("")).toBe(null);
  });
});

describe("things other people send", () => {
  it("are cleaned up before they're shown", () => {
    expect(readContent("just a string")).toBe(null);
    expect(readContent({ text: 5 })).toBe(null);
    expect(readContent({ text: "x", picture: { type: "image/svg+xml", width: 1, height: 1 } })).toEqual({ text: "x" });
    expect(readContent({ text: "q", options: Array(50).fill({}) })!.options).toHaveLength(6);
    expect(readProfile({ name: "\u202Eevil\n\n", look: { color: 999, shape: -1, eyes: "x" } })).toEqual({
      name: "evil",
      look: { color: 9, shape: 1, eyes: 0 },
    });
    expect(readProfile(null).name).toBe("Nobody");
    expect(cleanName("a" + "\u0301".repeat(30)).length).toBeLessThan(5);
  });
});

describe("formatting", () => {
  it("knows bold, italic, code, spoilers and strikethrough", () => {
    expect(parse("a **b _c_** `**d**` ||e|| ~~f~~")).toEqual([
      "a ",
      { type: "bold", children: ["b ", { type: "italic", children: ["c"] }] },
      " ",
      { type: "code", text: "**d**" },
      " ",
      { type: "spoiler", children: ["e"] },
      " ",
      { type: "strike", children: ["f"] },
    ]);
    expect(parse("```js\nlet a = **1**\n```")).toEqual([{ type: "block", text: "let a = **1**" }]);
  });

  it("leaves ordinary text alone", () => {
    for (const text of ["2 * 3 * 4", "snake_case_name", "* not a list", "5 ** 2", "<b>hi</b>"]) expect(parse(text)).toEqual([text]);
  });

  it("links web addresses and nothing else", () => {
    const link = (text: string) => parse(text).find((piece) => typeof piece === "object");
    expect(link("see https://a.com/x_y_z).")).toEqual({ type: "link", url: "https://a.com/x_y_z" });
    expect(link("https://en.wikipedia.org/wiki/Eye_(film)")).toEqual({ type: "link", url: "https://en.wikipedia.org/wiki/Eye_(film)" });
    expect(link("javascript:alert(1)")).toBe(undefined);
  });

  it("doesn't hang on hostile input", () => {
    const start = Date.now();
    for (const piece of ["**", "||", "~~", "_a", "*a", "`", "```", "https://", "("]) parse(piece.repeat(4000 / piece.length));
    expect(Date.now() - start).toBeLessThan(500);
  });

  it("writes durations, lists and big emoji", () => {
    expect([3600, 86_400, 7 * 86_400, 90, 5].map(duration)).toEqual(["1 hour", "1 day", "1 week", "1 minute", "under a minute"]);
    expect(nameList(["Ana"])).toBe("Ana");
    expect(nameList(["Ana", "Ben", "Cat"])).toBe("Ana, Ben and Cat");
    expect(nameList(["Ana", "Ben", "Cat", "Dan"])).toBe("Ana, Ben and 2 others");
    expect([isJustEmoji("🔥🔥"), isJustEmoji("👨‍👩‍👧"), isJustEmoji("12"), isJustEmoji("hi 🔥")]).toEqual([true, true, false, false]);
  });
});
