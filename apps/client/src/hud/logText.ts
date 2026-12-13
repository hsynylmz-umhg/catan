import { type Commodity, RESOURCES, type GameEvent, type PlayerView, type Resource, type ResourceBag } from '@kervan/shared';
import type { TFn } from '../i18n';
import type { Names } from '../hooks';

export function bagText(bag: Partial<ResourceBag>, names: Names): string {
  return RESOURCES.filter((r) => (bag[r] ?? 0) > 0)
    .map((r) => `${bag[r]} ${names.res(r)}`)
    .join(', ');
}

/** A resource's themed name; commodities (knights) show their id until the knights UI names them (Task 11). */
function cardName(x: Resource | Commodity, names: Names): string {
  return (RESOURCES as readonly string[]).includes(x) ? names.res(x as Resource) : x;
}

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
        text: t('ev.bankTraded', { name: nameOf(ev.seat), n: ev.giveCount, give: cardName(ev.give, names), want: cardName(ev.want, names) }),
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
    default:
      return { seat: null, text: '' };
  }
}
