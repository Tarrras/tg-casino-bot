// Texas Hold'em (no limit) for one table per group. Pure game logic: no database, no Telegram.
// The table state is a plain JSON object; every function takes `now` (ms) so timers are testable.
// Money moves (balance ⇄ chips at the table) are returned as effects for the caller to apply.

import { newShoe } from "./cards.ts";

export const POKER = {
  maxSeats: 6,
  smallBlind: 50,
  bigBlind: 100,
  buyIns: [2000, 5000, 10000],
  maxBuyIn: 10000, // a top-up may not take the stack above this
  turnSec: 30,
  startSec: 5, // pause before the first hand once two players sit
  nextHandSec: 7, // time to look at the showdown before the next hand
  logSize: 8,
};

export type Street = "preflop" | "flop" | "turn" | "river";
export type SeatStatus = "out" | "active" | "folded" | "allin";

export interface PSeat {
  id: number;
  name: string;
  stack: number; // chips in front of the player (not yet bet)
  bet: number; // chips put in on this street
  committed: number; // chips put in during this hand
  hole: string[];
  status: SeatStatus; // "out" = not dealt into this hand
  acted: boolean;
  mayRaise: boolean; // false after an incomplete all-in raise to a player who already acted
  sittingOut: boolean;
  leaving: boolean;
  lastAction: string | null;
  won: number;
  handName: string | null;
  shown: boolean;
}

export interface Pot { amount: number; winners: number[]; handName: string | null }

export interface PState {
  phase: "waiting" | "playing" | "done";
  seats: (PSeat | null)[];
  button: number; // seat index of the dealer button
  sb: number; // seat indexes of the blinds in the current hand
  bb: number;
  deck: string[];
  board: string[];
  street: Street;
  turn: number; // seat index to act, -1 if nobody
  currentBet: number;
  minRaise: number;
  handNo: number;
  turnDeadline: number | null;
  nextHandAt: number | null;
  pots: Pot[];
  log: string[];
}

export interface RoundRecord { id: number; bet: number; payout: number; result: unknown }
export interface Effects {
  cashouts: { id: number; amount: number }[];
  rounds: RoundRecord[];
  handEnded: boolean;
}

export const newEffects = (): Effects => ({ cashouts: [], rounds: [], handEnded: false });

export function newState(): PState {
  return {
    phase: "waiting", seats: Array(POKER.maxSeats).fill(null), button: -1, sb: -1, bb: -1, deck: [], board: [],
    street: "preflop", turn: -1, currentBet: 0, minRaise: POKER.bigBlind, handNo: 0, turnDeadline: null,
    nextHandAt: null, pots: [], log: [],
  };
}

const fmt = (n: number) => n.toLocaleString("uk-UA");

function log(st: PState, line: string) {
  st.log.push(line);
  if (st.log.length > POKER.logSize) st.log.splice(0, st.log.length - POKER.logSize);
}

export const seatOf = (st: PState, id: number) => st.seats.findIndex((s) => s?.id === id);
const inHand = (s: PSeat | null): s is PSeat => !!s && (s.status === "active" || s.status === "allin");
const canBeDealt = (s: PSeat | null): s is PSeat => !!s && !s.sittingOut && !s.leaving && s.stack > 0;

/** Next seat index after `from` (clockwise) that matches `pred`, or -1. */
function nextSeat(st: PState, from: number, pred: (s: PSeat | null) => boolean): number {
  const n = st.seats.length;
  for (let k = 1; k <= n; k++) {
    const i = (((from + k) % n) + n) % n;
    if (pred(st.seats[i])) return i;
  }
  return -1;
}

// ---------- sitting down, standing up ----------

/** Why the player can't sit with `amount`, or null if they can. Check before taking their money. */
export function sitError(st: PState, id: number, amount: number): string | null {
  if (seatOf(st, id) !== -1) return "Ти вже за столом";
  if (!POKER.buyIns.includes(amount)) return "Некоректний бай-ін";
  if (!st.seats.some((s) => s === null)) return "Стіл заповнений";
  return null;
}

export function sit(st: PState, player: { id: number; name: string }, amount: number, now: number) {
  const i = st.seats.findIndex((s) => s === null);
  st.seats[i] = {
    id: player.id, name: player.name, stack: amount, bet: 0, committed: 0, hole: [], status: "out", acted: false,
    mayRaise: true, sittingOut: false, leaving: false, lastAction: null, won: 0, handName: null, shown: false,
  };
  log(st, `${player.name} сідає з ${fmt(amount)} ₴`);
  armNextHand(st, now, POKER.startSec);
}

/** Why the player can't add `amount` chips now, or null. */
export function topUpError(st: PState, id: number, amount: number): string | null {
  const s = st.seats[seatOf(st, id)];
  if (!s) return "Ти не за столом";
  if (!POKER.buyIns.includes(amount)) return "Некоректна сума";
  if (st.phase === "playing" && s.status !== "out") return "Докупити можна між роздачами";
  if (s.stack + amount > POKER.maxBuyIn) return `Разом за столом не більше ${fmt(POKER.maxBuyIn)} ₴`;
  return null;
}

export function topUp(st: PState, id: number, amount: number, now: number) {
  const s = st.seats[seatOf(st, id)]!;
  s.stack += amount;
  s.sittingOut = false;
  log(st, `${s.name} докуповує ${fmt(amount)} ₴`);
  armNextHand(st, now, POKER.startSec);
}

/** Leaves the table. Out of a hand the chips go back at once; in a hand the player folds and is paid out at its end. */
export function leave(st: PState, id: number, now: number, fx: Effects): string {
  const i = seatOf(st, id);
  const s = st.seats[i];
  if (!s) return "Ти не за столом";
  if (st.phase === "playing" && s.status !== "out") { // folded players' chips are still in the pot
    s.leaving = true;
    if (s.status === "active") {
      s.status = "folded";
      s.lastAction = "фолд";
      log(st, `${s.name} скидає й іде`);
      if (st.turn === i) progress(st, now, fx);
      else if (contenders(st).length === 1) progress(st, now, fx);
    }
    return "Встанеш після цієї роздачі";
  }
  st.seats[i] = null;
  if (s.stack > 0) fx.cashouts.push({ id: s.id, amount: s.stack });
  log(st, `${s.name} встає з-за столу`);
  return s.stack > 0 ? `${fmt(s.stack)} ₴ повернуто на баланс` : "Ти встав з-за столу";
}

export function setSittingOut(st: PState, id: number, out: boolean, now: number): string {
  const s = st.seats[seatOf(st, id)];
  if (!s) return "Ти не за столом";
  s.sittingOut = out;
  if (!out) armNextHand(st, now, POKER.startSec);
  return out ? "Пропускаєш наступні роздачі" : "Ти знову в грі";
}

function armNextHand(st: PState, now: number, sec: number) {
  if (st.phase === "playing") return;
  if (st.seats.filter(canBeDealt).length < 2) { st.nextHandAt = null; return; }
  if (st.nextHandAt === null) st.nextHandAt = now + sec * 1000;
}

// ---------- the hand ----------

function startHand(st: PState, now: number, fx: Effects) {
  if (st.seats.filter(canBeDealt).length < 2) { st.phase = st.phase === "done" ? "done" : "waiting"; st.nextHandAt = null; return; }
  for (const s of st.seats) {
    if (!s) continue;
    Object.assign(s, { bet: 0, committed: 0, hole: [], acted: false, mayRaise: true, lastAction: null, won: 0, handName: null, shown: false });
    s.status = canBeDealt(s) ? "active" : "out";
  }
  const dealt = st.seats.filter((s) => s?.status === "active").length;

  st.phase = "playing";
  st.handNo++;
  st.nextHandAt = null;
  st.pots = [];
  st.board = [];
  st.street = "preflop";
  st.deck = newShoe(1); // fresh, crypto-shuffled 52-card deck every hand
  const active = (s: PSeat | null) => s?.status === "active";
  st.button = nextSeat(st, st.button, active);
  // Heads-up: the button posts the small blind and acts first before the flop.
  st.sb = dealt === 2 ? st.button : nextSeat(st, st.button, active);
  st.bb = nextSeat(st, st.sb, active);
  log(st, `Роздача #${st.handNo}`);
  post(st, st.sb, POKER.smallBlind, "SB");
  post(st, st.bb, POKER.bigBlind, "BB");
  st.currentBet = POKER.bigBlind;
  st.minRaise = POKER.bigBlind;
  // Deal two cards each, one at a time, starting left of the button.
  for (let round = 0; round < 2; round++) {
    let i = st.sb;
    for (let k = 0; k < dealt; k++) {
      st.seats[i]!.hole.push(st.deck.pop()!);
      i = nextSeat(st, i, (s) => !!s && s.status !== "out");
    }
  }
  st.turn = st.bb; // progress() moves to the first player after the big blind
  progress(st, now, fx);
}

function post(st: PState, i: number, amount: number, label: string) {
  const s = st.seats[i]!;
  const a = Math.min(amount, s.stack);
  s.stack -= a;
  s.bet += a;
  s.committed += a;
  s.lastAction = label;
  if (s.stack === 0) s.status = "allin";
}

const contenders = (st: PState) => st.seats.filter(inHand);
const needsToAct = (st: PState, s: PSeat | null) => !!s && s.status === "active" && (!s.acted || s.bet < st.currentBet);

export interface Options {
  canCheck: boolean;
  call: number; // chips needed to call (capped by the stack)
  canRaise: boolean;
  minTo: number; // smallest "raise to" total for this street
  maxTo: number; // all-in total for this street
}

/** What the seat may do now (only meaningful on their turn). */
export function options(st: PState, i: number): Options {
  const s = st.seats[i]!;
  const toCall = Math.max(0, st.currentBet - s.bet);
  const maxTo = s.bet + s.stack;
  const minTo = Math.min(maxTo, st.currentBet === 0 ? POKER.bigBlind : st.currentBet + st.minRaise);
  const othersCanAct = st.seats.some((o, j) => j !== i && o?.status === "active");
  return {
    canCheck: toCall === 0,
    call: Math.min(toCall, s.stack),
    canRaise: s.mayRaise && othersCanAct && maxTo > st.currentBet,
    minTo,
    maxTo,
  };
}

export type Move = "fold" | "check" | "call" | "raise" | "allin";

/** A player's move. Returns an alert text if it is refused. */
export function act(st: PState, id: number, move: Move, raiseTo: number | undefined, now: number, fx: Effects): string | null {
  if (st.phase !== "playing") return "Роздача ще не почалась";
  const i = seatOf(st, id);
  if (i === -1) return "Ти не за столом";
  const s = st.seats[i]!;
  if (st.turn !== i) {
    const cur = st.seats[st.turn];
    return cur ? `Не твій хід! Зараз ходить ${cur.name}` : "Зачекай";
  }
  const o = options(st, i);
  switch (move) {
    case "fold":
      s.status = "folded";
      s.lastAction = "фолд";
      log(st, `${s.name}: фолд`);
      break;
    case "check":
      if (!o.canCheck) return `Треба колл ${fmt(o.call)} ₴ або фолд`;
      s.lastAction = "чек";
      log(st, `${s.name}: чек`);
      break;
    case "call": {
      if (o.canCheck) return act(st, id, "check", undefined, now, fx);
      put(s, o.call);
      s.lastAction = s.status === "allin" ? "ва-банк" : `колл ${fmt(s.bet)}`;
      log(st, `${s.name}: ${s.status === "allin" ? `ва-банк ${fmt(s.bet)}` : `колл ${fmt(o.call)}`}`);
      break;
    }
    case "allin":
    case "raise": {
      const to = move === "allin" ? o.maxTo : Math.floor(Number(raiseTo));
      if (!Number.isFinite(to) || to <= st.currentBet) {
        if (move === "allin" && o.maxTo <= st.currentBet) return act(st, id, "call", undefined, now, fx); // all-in for a call
        return "Некоректна сума";
      }
      if (!o.canRaise) return "Рейз зараз неможливий";
      if (to > o.maxTo) return "Недостатньо фішок";
      if (to < o.minTo && to !== o.maxTo) return `Мінімальний рейз до ${fmt(o.minTo)} ₴`;
      const raiseBy = to - st.currentBet;
      const full = raiseBy >= st.minRaise;
      const wasBet = st.currentBet === 0;
      put(s, to - s.bet);
      st.currentBet = to;
      if (full) st.minRaise = Math.max(st.minRaise, raiseBy);
      for (const o2 of st.seats) {
        if (!o2 || o2 === s || o2.status !== "active") continue;
        if (full) { o2.acted = false; o2.mayRaise = true; }
        else if (o2.acted) { o2.acted = false; o2.mayRaise = false; }
      }
      const what = s.status === "allin" ? "ва-банк" : wasBet ? "бет" : "рейз до";
      s.lastAction = `${what} ${fmt(to)}`;
      log(st, `${s.name}: ${what} ${fmt(to)}`);
      break;
    }
    default:
      return "Невідомий хід";
  }
  s.acted = true;
  progress(st, now, fx);
  return null;
}

function put(s: PSeat, amount: number) {
  const a = Math.min(amount, s.stack);
  s.stack -= a;
  s.bet += a;
  s.committed += a;
  if (s.stack === 0) s.status = "allin";
}

/** After any change: next player, next street, or the end of the hand. */
function progress(st: PState, now: number, fx: Effects) {
  for (let guard = 0; guard < 50; guard++) {
    if (contenders(st).length <= 1) return endByFold(st, now, fx);
    const next = nextSeat(st, st.turn, (s) => needsToAct(st, s));
    if (next !== -1) {
      const s = st.seats[next]!;
      if (s.sittingOut) { // away: check if free, otherwise fold, without waiting
        if (st.currentBet > s.bet) { s.status = "folded"; s.lastAction = "фолд"; }
        else s.lastAction = "чек";
        s.acted = true;
        st.turn = next;
        continue;
      }
      st.turn = next;
      st.turnDeadline = now + POKER.turnSec * 1000;
      return;
    }
    // Betting round over.
    for (const s of st.seats) if (s) s.bet = 0;
    st.currentBet = 0;
    st.minRaise = POKER.bigBlind;
    if (st.street === "river") return showdown(st, now, fx);
    const streetCards = st.street === "preflop" ? 3 : 1;
    st.street = st.street === "preflop" ? "flop" : st.street === "flop" ? "turn" : "river";
    st.deck.pop(); // burn
    for (let k = 0; k < streetCards; k++) st.board.push(st.deck.pop()!);
    for (const s of st.seats) if (s?.status === "active") { s.acted = false; s.mayRaise = true; s.lastAction = null; }
    // Only one player (or none) can still bet: show the rest of the board.
    if (st.seats.filter((s) => s?.status === "active").length <= 1) {
      for (const s of st.seats) if (s?.status === "active") s.acted = true;
    }
    st.turn = st.button;
  }
  throw new Error("poker: progress loop did not settle");
}

/** Bot-side timer: the player whose turn ran out checks if free, otherwise folds, and sits out after that. */
export function tick(st: PState, now: number, fx: Effects): boolean {
  if (st.phase === "playing" && st.turnDeadline !== null && now >= st.turnDeadline) {
    const s = st.seats[st.turn];
    if (s && s.status === "active") {
      s.sittingOut = true;
      const free = st.currentBet <= s.bet;
      if (!free) s.status = "folded";
      s.lastAction = free ? "чек (час)" : "фолд (час)";
      s.acted = true;
      log(st, `${s.name}: ${s.lastAction}, відійшов`);
    }
    progress(st, now, fx);
    return true;
  }
  if (st.phase !== "playing") {
    // Players without chips or away don't hold the table; start when two are ready.
    if (st.nextHandAt === null) {
      const before = st.nextHandAt;
      armNextHand(st, now, POKER.startSec);
      if (before !== st.nextHandAt) return true;
    } else if (now >= st.nextHandAt) {
      startHand(st, now, fx);
      return true;
    }
  }
  return false;
}

// ---------- end of the hand ----------

function endByFold(st: PState, now: number, fx: Effects) {
  const [w] = contenders(st);
  const pot = st.seats.reduce((a, s) => a + (s?.committed ?? 0), 0);
  // Runs only when everyone else folded, so the board need not be finished.
  w.won = pot;
  w.stack += pot;
  st.pots = [{ amount: pot, winners: [w.id], handName: null }];
  log(st, `${w.name} забирає ${fmt(pot)} ₴`);
  finishHand(st, now, fx);
}

function showdown(st: PState, now: number, fx: Effects) {
  const players = contenders(st);
  const ranks = new Map<number, Ranked>();
  for (const s of players) {
    const r = bestHand([...s.hole, ...st.board]);
    ranks.set(s.id, r);
    s.handName = r.name;
    s.shown = true;
  }
  const all = st.seats.filter((s): s is PSeat => !!s && s.committed > 0);
  const levels = [...new Set(all.map((s) => s.committed))].sort((a, b) => a - b);
  // Order for odd chips: first winner left of the button.
  const order = (ids: number[]) => ids.sort((a, b) => distFromButton(st, a) - distFromButton(st, b));
  let prev = 0;
  st.pots = [];
  for (const level of levels) {
    const amount = all.reduce((a, s) => a + Math.min(s.committed, level) - Math.min(s.committed, prev), 0);
    let eligible = players.filter((s) => s.committed >= level);
    if (!eligible.length) eligible = players; // only folded money above this level
    prev = level;
    if (amount <= 0) continue;
    let best: Ranked | null = null;
    let winners: PSeat[] = [];
    for (const s of eligible) {
      const r = ranks.get(s.id)!;
      const c = best ? compareScore(r.score, best.score) : 1;
      if (c > 0) { best = r; winners = [s]; } else if (c === 0) winners.push(s);
    }
    const ids = order(winners.map((w) => w.id));
    const share = Math.floor(amount / ids.length);
    let odd = amount - share * ids.length;
    for (const id of ids) {
      const w = st.seats[seatOf(st, id)]!;
      const got = share + (odd-- > 0 ? 1 : 0);
      w.won += got;
      w.stack += got;
    }
    // Merge with the previous pot when the same players win it (e.g. a returned uncalled bet).
    const last = st.pots[st.pots.length - 1];
    if (last && last.winners.join() === ids.join()) last.amount += amount;
    else st.pots.push({ amount, winners: ids, handName: best!.name });
  }
  for (const p of st.pots) {
    const names = p.winners.map((id) => st.seats[seatOf(st, id)]!.name).join(", ");
    log(st, `${names} ${p.winners.length > 1 ? "ділять" : "забирає"} ${fmt(p.amount)} ₴ · ${p.handName}`);
  }
  finishHand(st, now, fx);
}

function distFromButton(st: PState, id: number) {
  const n = st.seats.length;
  return ((seatOf(st, id) - st.button - 1) % n + n) % n;
}

function finishHand(st: PState, now: number, fx: Effects) {
  st.phase = "done";
  st.turn = -1;
  st.turnDeadline = null;
  st.deck = [];
  fx.handEnded = true;
  for (const s of st.seats) {
    if (!s) continue;
    if (s.committed > 0) {
      fx.rounds.push({
        id: s.id, bet: s.committed, payout: s.won,
        result: { hand: st.handNo, hole: s.hole, board: st.board, status: s.status, handName: s.handName },
      });
    }
  }
  st.seats.forEach((s, i) => {
    if (s?.leaving) {
      if (s.stack > 0) fx.cashouts.push({ id: s.id, amount: s.stack });
      st.seats[i] = null;
    }
  });
  st.nextHandAt = null;
  armNextHand(st, now, POKER.nextHandSec);
}

/** Pays everyone's chips back (abandoned table). Only between hands. */
export function closeAll(st: PState, fx: Effects) {
  st.seats.forEach((s, i) => {
    if (s && s.stack > 0) fx.cashouts.push({ id: s.id, amount: s.stack });
    st.seats[i] = null;
  });
  st.phase = "waiting";
  st.nextHandAt = null;
  st.log = [];
}

// ---------- hand ranking ----------

const RANK_VALUE: Record<string, number> = { "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9, "10": 10, J: 11, Q: 12, K: 13, A: 14 };
const PLURAL: Record<number, string> = {
  2: "двійок", 3: "трійок", 4: "четвірок", 5: "п'ятірок", 6: "шісток", 7: "сімок", 8: "вісімок", 9: "дев'яток",
  10: "десяток", 11: "вальтів", 12: "дам", 13: "королів", 14: "тузів",
};
const HIGH: Record<number, string> = { 11: "J", 12: "Q", 13: "K", 14: "A" };
const rankName = (v: number) => HIGH[v] ?? String(v);

export interface Ranked { score: number[]; name: string; cards: string[] }

export function compareScore(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** Scores exactly five cards: [category, tie-breakers...]. 8 straight flush … 0 high card. */
export function score5(cards: string[]): number[] {
  const vals = cards.map((c) => RANK_VALUE[c.slice(0, -1)]).sort((a, b) => b - a);
  const flush = cards.every((c) => c.slice(-1) === cards[0].slice(-1));
  const uniq = [...new Set(vals)];
  let straightHigh = 0;
  if (uniq.length === 5) {
    if (vals[0] - vals[4] === 4) straightHigh = vals[0];
    else if (vals.join() === "14,5,4,3,2") straightHigh = 5; // A-2-3-4-5
  }
  const counts = new Map<number, number>();
  for (const v of vals) counts.set(v, (counts.get(v) ?? 0) + 1);
  // Groups ordered by size, then by rank.
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const byGroup = groups.map(([v]) => v);
  if (straightHigh && flush) return [8, straightHigh];
  if (groups[0][1] === 4) return [7, ...byGroup];
  if (groups[0][1] === 3 && groups[1][1] === 2) return [6, ...byGroup];
  if (flush) return [5, ...vals];
  if (straightHigh) return [4, straightHigh];
  if (groups[0][1] === 3) return [3, ...byGroup];
  if (groups[0][1] === 2 && groups[1][1] === 2) return [2, ...byGroup];
  if (groups[0][1] === 2) return [1, ...byGroup];
  return [0, ...vals];
}

export function handName(score: number[]): string {
  const [cat, a, b] = score;
  switch (cat) {
    case 8: return a === 14 ? "Роял-флеш" : "Стрит-флеш";
    case 7: return `Каре ${PLURAL[a]}`;
    case 6: return `Фул-хаус: ${rankName(a)} і ${rankName(b)}`;
    case 5: return `Флеш`;
    case 4: return `Стрит до ${rankName(a)}`;
    case 3: return `Трійка ${PLURAL[a]}`;
    case 2: return `Дві пари: ${rankName(a)} і ${rankName(b)}`;
    case 1: return `Пара ${PLURAL[a]}`;
    default: return `Старша карта ${rankName(a)}`;
  }
}

/** Best five of 5–7 cards. */
export function bestHand(cards: string[]): Ranked {
  let best: Ranked | null = null;
  const pick = (start: number, chosen: string[]) => {
    if (chosen.length === 5) {
      const s = score5(chosen);
      if (!best || compareScore(s, best.score) > 0) best = { score: s, name: handName(s), cards: [...chosen] };
      return;
    }
    for (let i = start; i <= cards.length - (5 - chosen.length); i++) pick(i + 1, [...chosen, cards[i]]);
  };
  pick(0, []);
  return best!;
}

/** Name of the player's current hand on the board so far (for their own screen). */
export function currentHandName(hole: string[], board: string[]): string | null {
  if (hole.length < 2) return null;
  if (board.length === 0) {
    const [x, y] = hole.map((c) => RANK_VALUE[c.slice(0, -1)]);
    return x === y ? `Пара ${PLURAL[x]}` : `Старша карта ${rankName(Math.max(x, y))}`;
  }
  return bestHand([...hole, ...board]).name;
}
