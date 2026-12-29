import {
  COMMODITIES,
  type Commodity,
  type CommodityBag,
  type EventFace,
  type GameEvent,
  type PlayerView,
  type ProgressCard,
  RESOURCES,
  type ResourceBag,
  type Track,
} from '@kervan/shared';
import type { Key, TFn } from '../i18n';
import type { Names } from '../hooks';

/** "2 Wood, 1 Paper": resources, then (knights) commodities, in the theme's words. */
export function bagText(bag: Partial<ResourceBag> & Partial<CommodityBag>, names: Names): string {
  const res = RESOURCES.filter((r) => (bag[r] ?? 0) > 0).map((r) => `${bag[r]} ${names.res(r)}`);
  const com = COMMODITIES.filter((c) => (bag[c] ?? 0) > 0).map((c) => `${bag[c]} ${names.com(c as Commodity)}`);
  return [...res, ...com].join(', ');
}

/** Wardens: a progress card's name (theme-independent). */
export const progressName = (t: TFn, card: ProgressCard): string => t(`pc.${card}` as Key);
export const trackName = (t: TFn, track: Track): string => t(`track.${track}` as Key);
/** The event die face: the invading fleet or a track gate. */
export const faceName = (t: TFn, names: Names, face: EventFace): string => (face === 'barbarian' ? names.barbarian : t('kn.gate', { track: trackName(t, face) }));

/** Localized one-line description of a game event. `seat` is the main actor (for the colour dot). */
export function eventLine(
  ev: GameEvent,
  view: PlayerView | null,
  t: TFn,
  names: Names,
): { text: string; seat: number | null; strong?: boolean } {
  const nameOf = (seat: number) => view?.players.find((p) => p.seat === seat)?.name ?? `#${seat + 1}`;
  switch (ev.type) {
    case 'rolled':
      if (ev.seat < 0) {
        // RUSH: rolled by the server clock
        return { seat: null, text: t('ev.rolledAuto', { a: ev.dice[0], b: ev.dice[1], sum: ev.dice[0] + ev.dice[1] }) };
      }
      return { seat: ev.seat, text: t('ev.rolled', { name: nameOf(ev.seat), a: ev.dice[0], b: ev.dice[1], sum: ev.dice[0] + ev.dice[1] }) };
    case 'produced': {
      const parts = Object.entries(ev.gains)
        .map(([seat, bag]) => ({ seat: Number(seat), txt: bagText(bag, names) }))
        .filter((p) => p.txt)
        .map((p) => `${nameOf(p.seat)}: ${p.txt}`);
      return { seat: null, text: parts.length ? t('ev.produced', { list: parts.join('; ') }) : t('ev.producedNone') };
    }
    case 'startingGoods':
      return { seat: ev.seat, text: t('ev.startingGoods', { name: nameOf(ev.seat), n: ev.count }) };
    case 'mustDiscard': {
      const list = Object.entries(ev.counts)
        .filter(([, n]) => n > 0)
        .map(([seat, n]) => t('ev.discardEntry', { name: nameOf(Number(seat)), n }))
        .join(', ');
      return { seat: null, text: list ? t('ev.mustDiscard', { list }) : t('ev.mustDiscardNone') };
    }
    case 'banditMoved': {
      const hex = view?.board.hexes[ev.hex];
      return {
        seat: ev.seat,
        text: t('ev.banditMoved', {
          name: nameOf(ev.seat),
          bandit: names.bandit,
          terrain: hex ? names.terrain(hex.terrain) + (hex.number ? ` ${hex.number}` : '') : '?',
        }),
      };
    }
    case 'banditTurn':
      return { seat: ev.seat, text: t('ev.banditTurn', { name: nameOf(ev.seat), bandit: names.bandit }), strong: true };
    case 'stole':
      return { seat: ev.seat, text: t('ev.stole', { name: nameOf(ev.seat), victim: nameOf(ev.victim) }) };
    case 'built':
      if (ev.kind === 'ship') return { seat: ev.seat, text: t('ev.builtShip', { name: nameOf(ev.seat), ship: names.piece('ship') }) };
      return { seat: ev.seat, text: t('ev.built', { name: nameOf(ev.seat), piece: names.piece(ev.kind) }) };
    case 'shipMoved':
      return { seat: ev.seat, text: t('ev.shipMoved', { name: nameOf(ev.seat), ship: names.piece('ship') }) };
    case 'pirateMoved':
      return { seat: ev.seat, text: t('ev.pirateMoved', { name: nameOf(ev.seat), pirate: names.pirate }) };
    case 'goldOwed': {
      const list = Object.entries(ev.counts)
        .map(([seat, n]) => t('ev.goldEntry', { name: nameOf(Number(seat)), n }))
        .join(', ');
      return { seat: null, text: t('ev.goldOwed', { list, gold: names.terrain('gold') }) };
    }
    case 'goldPicked':
      return { seat: ev.seat, text: t('ev.goldPicked', { name: nameOf(ev.seat), list: bagText(ev.resources, names), gold: names.terrain('gold') }) };
    case 'islandBonus':
      return { seat: ev.seat, text: t('ev.islandBonus', { name: nameOf(ev.seat) }), strong: true };
    case 'boughtCard':
      return { seat: ev.seat, text: t('ev.boughtCard', { name: nameOf(ev.seat), decree: names.decree }) };
    case 'playedCard':
      return { seat: ev.seat, text: t('ev.playedCard', { name: nameOf(ev.seat), card: names.card(ev.card) }) };
    case 'levied':
      return { seat: ev.seat, text: t('ev.levied', { name: nameOf(ev.seat), res: names.res(ev.resource), n: ev.total }) };
    case 'bankTraded':
      return {
        seat: ev.seat,
        text: t('ev.bankTraded', { name: nameOf(ev.seat), n: ev.giveCount, give: names.good(ev.give), want: names.good(ev.want) }),
      };
    case 'tradeOffered':
      return { seat: ev.seat, text: t('ev.tradeOffered', { name: nameOf(ev.seat) }) };
    case 'tradeCompleted':
      return {
        seat: ev.seat,
        text: t('ev.tradeCompleted', {
          name: nameOf(ev.seat),
          other: nameOf(ev.with),
          give: bagText(ev.give, names),
          want: bagText(ev.want, names),
        }),
      };
    case 'tradeCancelled':
      return { seat: ev.seat, text: t('ev.tradeCancelled', { name: nameOf(ev.seat) }) };
    case 'discarded':
      return { seat: ev.seat, text: t('ev.discarded', { name: nameOf(ev.seat), n: ev.count }) };
    case 'bonusChanged': {
      const bonus = t(ev.bonus === 'longestRoute' ? 'bonus.longestRoute' : 'bonus.strongestGuard');
      return ev.owner === null
        ? { seat: null, text: t('ev.bonusLost', { bonus }) }
        : { seat: ev.owner, text: t('ev.bonusTaken', { bonus, name: nameOf(ev.owner) }), strong: true };
    }
    case 'turnStarted':
      return { seat: ev.seat, text: t('ev.turnStarted', { n: ev.turn, name: nameOf(ev.seat) }), strong: true };
    case 'gameWon':
      return { seat: ev.seat, text: t('ev.gameWon', { name: nameOf(ev.seat), n: ev.points }), strong: true };
    // ---- Muhafızlar (Wardens)
    case 'eventDie':
      return { seat: ev.seat, text: t('ev.eventDie', { name: nameOf(ev.seat), face: faceName(t, names, ev.face) }) };
    case 'barbarianMoved':
      return { seat: null, text: t('ev.barbarianMoved', { barbarian: names.barbarian, n: ev.position }) };
    case 'barbarianAttack': {
      const head = t(ev.won ? 'ev.attackWon' : 'ev.attackLost', { barbarian: names.barbarian, s: ev.strength, d: ev.defense });
      const tail: string[] = [];
      if (ev.losers.length) tail.push(t('ev.attackLosers', { keep: names.piece('keep'), list: ev.losers.map(nameOf).join(', ') }));
      if (ev.saviour !== null) tail.push(t('ev.attackSaviour', { name: nameOf(ev.saviour) }));
      return { seat: null, text: [head, ...tail].join(' '), strong: true };
    }
    case 'cityLost':
      return { seat: ev.seat, text: t('ev.cityLost', { name: nameOf(ev.seat), keep: names.piece('keep') }) };
    case 'commodityProduced': {
      const parts = Object.entries(ev.gains)
        .map(([seat, bag]) => ({ seat: Number(seat), txt: bagText(bag, names) }))
        .filter((p) => p.txt)
        .map((p) => `${nameOf(p.seat)}: ${p.txt}`);
      return parts.length ? { seat: null, text: t('ev.commodityProduced', { list: parts.join('; ') }) } : { seat: null, text: '' };
    }
    case 'aqueduct':
      return { seat: ev.seat, text: t('ev.aqueduct', { name: nameOf(ev.seat), res: names.res(ev.resource) }) };
    case 'improved':
      return { seat: ev.seat, text: t('ev.improved', { name: nameOf(ev.seat), track: trackName(t, ev.track), n: ev.level }) };
    case 'metropolis':
      return ev.from === null || ev.from === ev.seat
        ? { seat: ev.seat, text: t('ev.metropolis', { name: nameOf(ev.seat), track: trackName(t, ev.track), metropolis: names.metropolis }), strong: true }
        : {
            seat: ev.seat,
            text: t('ev.metropolisTaken', { name: nameOf(ev.seat), track: trackName(t, ev.track), metropolis: names.metropolis, other: nameOf(ev.from) }),
            strong: true,
          };
    case 'wallBuilt':
      return { seat: ev.seat, text: t('ev.wallBuilt', { name: nameOf(ev.seat), wall: t('kn.wall') }) };
    case 'knightBuilt':
      return { seat: ev.seat, text: t('ev.knightBuilt', { name: nameOf(ev.seat), knight: t('kn.knight') }) };
    case 'knightPromoted':
      return { seat: ev.seat, text: t('ev.knightPromoted', { name: nameOf(ev.seat), knight: t('kn.knight'), level: t(`kn.level${ev.level}` as Key) }) };
    case 'knightActivated':
      return { seat: ev.seat, text: t('ev.knightActivated', { name: nameOf(ev.seat), knight: t('kn.knight') }) };
    case 'knightMoved':
      return { seat: ev.seat, text: t('ev.knightMoved', { name: nameOf(ev.seat), knight: t('kn.knight') }) };
    case 'knightDisplaced':
      return { seat: ev.seat, text: t('ev.knightDisplaced', { name: nameOf(ev.seat), victim: nameOf(ev.victim), knight: t('kn.knight') }) };
    case 'knightRemoved':
      return { seat: ev.seat, text: t('ev.knightRemoved', { name: nameOf(ev.seat), knight: t('kn.knight') }) };
    case 'banditChased':
      return { seat: ev.seat, text: t('ev.banditChased', { name: nameOf(ev.seat), knight: t('kn.knight'), bandit: names.bandit }) };
    case 'progressDrawn': {
      const vp = ev.card === 'printing' || ev.card === 'constitution';
      if (vp) return { seat: ev.seat, text: t('ev.progressVp', { name: nameOf(ev.seat), card: progressName(t, ev.card!) }), strong: true };
      return ev.card
        ? { seat: ev.seat, text: t('ev.progressDrawnCard', { name: nameOf(ev.seat), track: trackName(t, ev.track), card: progressName(t, ev.card) }) }
        : { seat: ev.seat, text: t('ev.progressDrawn', { name: nameOf(ev.seat), track: trackName(t, ev.track) }) };
    }
    case 'progressDiscarded':
      return { seat: ev.seat, text: t('ev.progressDiscarded', { name: nameOf(ev.seat) }) };
    case 'progressPlayed':
      return { seat: ev.seat, text: t('ev.progressPlayed', { name: nameOf(ev.seat), card: progressName(t, ev.card) }) };
    case 'progressGained':
      return { seat: ev.seat, text: t('ev.progressGained', { name: nameOf(ev.seat), list: bagText(ev.resources, names) }) };
    case 'numbersSwapped': {
      const num = (h: number) => view?.board.hexes[h]?.number ?? '?';
      return { seat: ev.seat, text: t('ev.numbersSwapped', { name: nameOf(ev.seat), a: num(ev.hexes[0]), b: num(ev.hexes[1]) }) };
    }
    case 'merchantPlaced': {
      const hex = view?.board.hexes[ev.hex];
      return { seat: ev.seat, text: t('ev.merchantPlaced', { name: nameOf(ev.seat), terrain: hex ? names.terrain(hex.terrain) : '?' }) };
    }
    case 'cardsMoved':
      return { seat: ev.to, text: t('ev.cardsMoved', { from: nameOf(ev.from), to: nameOf(ev.to), n: ev.count }) };
    case 'roadRemoved':
      return { seat: ev.seat, text: t('ev.roadRemoved', { name: nameOf(ev.seat), owner: nameOf(ev.owner), road: names.piece('road') }) };
    case 'progressTaken':
      return ev.card
        ? { seat: ev.seat, text: t('ev.progressTakenCard', { name: nameOf(ev.seat), from: nameOf(ev.from), card: progressName(t, ev.card) }) }
        : { seat: ev.seat, text: t('ev.progressTaken', { name: nameOf(ev.seat), from: nameOf(ev.from) }) };
    case 'monopolized':
      return { seat: ev.seat, text: t('ev.monopolized', { name: nameOf(ev.seat), good: names.good(ev.good), n: ev.total }) };
    default:
      return { seat: null, text: '' };
  }
}
