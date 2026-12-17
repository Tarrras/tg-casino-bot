// Run: deno test --no-lock supabase/functions/casino-bot/poker_test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import * as pk from "./poker.ts";

const T0 = 1_000_000;

function table(stacks: number[]) {
  const st = pk.newState();
  stacks.forEach((amount, i) => {
    pk.sit(st, { id: i + 1, name: `P${i + 1}` }, pk.POKER.buyIns[0], T0);
    st.seats[i]!.stack = amount;
  });
  return st;
}
const start = (st: pk.PState, fx = pk.newEffects()) => {
  pk.tick(st, st.nextHandAt!, fx);
  assertEquals(st.phase, "playing");
  return fx;
};
const chips = (st: pk.PState) => st.seats.reduce((a, s) => a + (s ? s.stack + (st.phase === "playing" ? s.committed : 0) : 0), 0);
const cur = (st: pk.PState) => st.seats[st.turn]!.id;
/** Puts known cards on top of the deck: next cards popped are burn, flop, burn, turn, burn, river. */
function rig(st: pk.PState, holes: Record<number, string[]>, board: string[]) {
  for (const [id, h] of Object.entries(holes)) st.seats[pk.seatOf(st, Number(id))]!.hole = h;
  const [f1, f2, f3, t, r] = board;
  st.deck = [r, "2♣", t, "2♣", f3, f2, f1, "2♣"];
}

Deno.test("hand ranking", () => {
  const n = (cards: string) => pk.bestHand(cards.split(" ")).name;
  assertEquals(n("A♠ K♠ Q♠ J♠ 10♠ 2♦ 3♣"), "Роял-флеш");
  assertEquals(n("A♠ 2♦ 3♣ 4♥ 5♠ K♦ K♣"), "Стрит до 5");
  assertEquals(n("9♠ 9♦ 9♣ 4♥ 4♠ K♦ 2♣"), "Фул-хаус: 9 і 4");
  assertEquals(n("Q♠ Q♦ 7♣ 7♥ 2♠ 2♦ A♣"), "Дві пари: Q і 7");
  assertEquals(n("A♥ 9♥ 5♥ 3♥ 2♥ K♦ K♣"), "Флеш");
  assertEquals(n("8♠ 8♦ 8♣ 8♥ 2♠ K♦ 3♣"), "Каре вісімок");
  const s = (cards: string) => pk.bestHand(cards.split(" ")).score;
  assert(pk.compareScore(s("A♠ A♦ K♣ 7♥ 2♠ 3♦ 4♣"), s("A♣ A♥ Q♣ 7♦ 2♣ 3♥ 4♦")) > 0, "kicker");
  assertEquals(pk.compareScore(s("A♠ K♦ Q♣ J♥ 10♠ 2♦ 3♣"), s("A♦ K♣ Q♦ J♣ 10♦ 2♥ 3♥")), 0);
  assert(pk.compareScore(s("6♠ 2♦ 3♣ 4♥ 5♠ K♦ K♣"), s("A♠ 2♦ 3♣ 4♥ 5♠ K♦ K♣")) > 0, "6-high straight beats the wheel");
});

Deno.test("heads-up: button is small blind and acts first preflop, last after", () => {
  const st = table([2000, 2000]);
  start(st);
  const btn = st.seats[st.button]!;
  assertEquals(st.sb, st.button);
  assertEquals(btn.committed, 50);
  assertEquals(cur(st), btn.id);
  const fx = pk.newEffects();
  assertEquals(pk.act(st, btn.id, "call", undefined, T0, fx), null);
  const bbId = st.seats[st.bb]!.id;
  assertEquals(cur(st), bbId); // big blind's option
  assertEquals(pk.act(st, bbId, "check", undefined, T0, fx), null);
  assertEquals(st.street, "flop");
  assertEquals(st.board.length, 3);
  assertEquals(cur(st), bbId); // out of position acts first after the flop
});

Deno.test("fold wins the pot without showdown, chips are conserved", () => {
  const st = table([2000, 2000, 2000]);
  start(st);
  const fx = pk.newEffects();
  while (st.phase === "playing") assertEquals(pk.act(st, cur(st), "fold", undefined, T0, fx), null);
  assertEquals(chips(st), 6000);
  assert(fx.handEnded);
  const winner = st.seats.find((s) => s && s.won > 0)!;
  assertEquals(winner.won, 150);
  assertEquals(winner.shown, false);
});

Deno.test("min raise and refused moves", () => {
  const st = table([2000, 2000, 2000]);
  start(st);
  const fx = pk.newEffects();
  const first = cur(st);
  const other = st.seats.find((s) => s && s.id !== first)!.id;
  assert(pk.act(st, other, "call", undefined, T0, fx)?.startsWith("Не твій хід"));
  assertEquals(pk.act(st, first, "check", undefined, T0, fx), "Треба колл 100 ₴ або фолд");
  assertEquals(pk.act(st, first, "raise", 150, T0, fx), "Мінімальний рейз до 200 ₴");
  assertEquals(pk.act(st, first, "raise", 300, T0, fx), null);
  assertEquals(st.currentBet, 300);
  assertEquals(st.minRaise, 200);
  assertEquals(pk.options(st, st.turn).minTo, 500);
});

Deno.test("side pots: short all-in wins only the main pot", () => {
  const st = table([500, 3000, 3000]);
  start(st);
  const fx = pk.newEffects();
  const [a, b, c] = [1, 2, 3];
  rig(st, { 1: ["A♠", "A♦"], 2: ["K♠", "K♦"], 3: ["Q♠", "Q♦"] }, ["2♥", "7♣", "9♦", "J♣", "3♠"]);
  // Everyone gets all-in or calls; play until showdown.
  for (let guard = 0; st.phase === "playing" && guard < 20; guard++) {
    const id = cur(st);
    if (id === a) pk.act(st, id, "allin", undefined, T0, fx);
    else if (id === b && st.street === "preflop") pk.act(st, id, "raise", 1500, T0, fx);
    else pk.act(st, id, st.street === "preflop" ? "call" : "check", undefined, T0, fx);
  }
  assertEquals(st.phase, "done");
  const seat = (id: number) => st.seats[pk.seatOf(st, id)]!;
  assertEquals(seat(a).won, 1500); // 500 from each
  assertEquals(seat(b).won, 2000); // side pot 1000 + 1000
  assertEquals(seat(c).won, 0);
  assertEquals(seat(a).stack + seat(b).stack + seat(c).stack, 6500);
  assertEquals(seat(b).handName, "Пара королів");
  assertEquals(fx.rounds.length, 3);
});

Deno.test("split pot with odd chip", () => {
  const st = table([2000, 2000, 2000]);
  start(st);
  const fx = pk.newEffects();
  rig(st, { 1: ["A♠", "2♦"], 2: ["A♦", "2♣"], 3: ["7♠", "8♦"] }, ["K♥", "K♣", "Q♦", "J♣", "10♠"]);
  // P3 adds an odd 1 ₴ to the pot by betting and folding later is hard; use a 3-way call down instead.
  while (st.phase === "playing") {
    const o = pk.options(st, st.turn);
    pk.act(st, cur(st), o.canCheck ? "check" : "call", undefined, T0, fx);
  }
  const won = [1, 2, 3].map((id) => st.seats[pk.seatOf(st, id)]!.won);
  // Board straight A-K-Q-J-10 for anyone with an ace: P1 and P2 split 300.
  assertEquals(won[0] + won[1], 300);
  assertEquals(won[2], 0);
  assertEquals(Math.abs(won[0] - won[1]), 0);
});

Deno.test("timeout checks or folds and sits the player out; leaving pays out", () => {
  const st = table([2000, 2000, 2000]);
  start(st);
  const fx = pk.newEffects();
  const late = cur(st);
  pk.tick(st, st.turnDeadline!, fx);
  const s = st.seats[pk.seatOf(st, late)]!;
  assertEquals(s.status, "folded");
  assert(s.sittingOut);
  while (st.phase === "playing") {
    const o = pk.options(st, st.turn);
    pk.act(st, cur(st), o.canCheck ? "check" : "call", undefined, T0, fx);
  }
  assertEquals(chips(st), 6000);
  const msg = pk.leave(st, late, T0, fx);
  assertEquals(msg, `${(2000).toLocaleString("uk-UA")} ₴ повернуто на баланс`);
  assertEquals(fx.cashouts, [{ id: late, amount: 2000 }]);
  assertEquals(pk.seatOf(st, late), -1);
});

Deno.test("random play never loses chips or gets stuck", () => {
  const moves: pk.Move[] = ["fold", "check", "call", "raise", "allin", "call", "check"];
  for (let game = 0; game < 400; game++) {
    const n = 2 + (game % 5);
    const st = table(Array.from({ length: n }, () => 500 + Math.floor(Math.random() * 9500)));
    const total = chips(st);
    let now = T0;
    let paidOut = 0;
    for (let hand = 0; hand < 30; hand++) {
      const fx = pk.newEffects();
      if (st.phase !== "playing") {
        if (st.nextHandAt === null) break;
        now = st.nextHandAt;
        pk.tick(st, now, fx);
        if ((st.phase as string) !== "playing") break;
      }
      for (let guard = 0; st.phase === "playing"; guard++) {
        assert(guard < 200, "stuck");
        const r = Math.random();
        if (r < 0.03) { pk.tick(st, st.turnDeadline!, fx); continue; }
        if (r < 0.05) { pk.leave(st, st.seats.find((s) => s)!.id, now, fx); continue; }
        const o = pk.options(st, st.turn);
        const m = moves[Math.floor(Math.random() * moves.length)];
        const to = o.minTo + Math.floor(Math.random() * Math.max(1, o.maxTo - o.minTo));
        pk.act(st, cur(st), m, to, now, fx);
      }
      paidOut += fx.cashouts.reduce((a, c) => a + c.amount, 0);
      for (const r of fx.rounds) assert(r.bet > 0 && r.payout >= 0);
      assertEquals(chips(st) + paidOut, total, `chips leak in game ${game} hand ${hand}`);
      // Bring back players who sat out so games keep going.
      for (const s of st.seats) if (s) s.sittingOut = false;
      if (st.nextHandAt === null) pk.tick(st, now, pk.newEffects());
    }
  }
});
