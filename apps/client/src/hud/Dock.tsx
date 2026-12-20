import { useEffect, useRef, useState } from 'react';
import { COMMODITIES, PROGRESS_HAND_LIMIT, RESOURCES, type PlayerView, type TradeOffer, type PublicPlayer, type Resource, type RoomInfo } from '@kervan/shared';
import { useStore } from '../store';
import { useNames, useT } from '../hooks';
import type { Key } from '../i18n';
import { BagView, Ico, ResEmblem, Star8 } from '../ui/Icons';
import { CommodityRow, EventDie } from './Knights';
import { faceName } from './logText';
import { freeRoadsOf, hasBargain, isRush, useCountdown } from '../rush';
import * as eng from '../engineSafe';
import { TradeBadges, TradeStrip, submitDraft, tradeCounts } from './TradeStrip';
import { BuildTiles, TILE_KEYS, buildTiles, type Tile } from './BuildTiles';
import { type Draft, type Good, addGive, addWant, isReady, newDraft, setTab } from './tradeDraft';

export type DialogName = 'build' | 'cards' | 'menu' | 'progress' | 'knight' | 'chart' | null;

const PIPS: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

/** Cube rotation that brings face n to the front (faces are laid out in .face.f1..f6). */
const FACE_TURN: Record<number, [number, number]> = { 1: [0, 0], 2: [0, -90], 3: [-90, 0], 4: [90, 0], 5: [0, 90], 6: [0, 180] };

function Die({ n, tone }: { n: number; tone?: 'red' | 'yellow' }) {
  const [fx, fy] = FACE_TURN[n] ?? [0, 0];
  return (
    <span className={`die3d${tone ? ` ${tone}` : ''}`} style={{ ['--fx' as string]: `${fx}deg`, ['--fy' as string]: `${fy}deg` }} aria-hidden>
      {[1, 2, 3, 4, 5, 6].map((f) => (
        <span key={f} className={`face f${f}`}>
          {Array.from({ length: 9 }, (_, i) => (
            <i key={i} className={PIPS[f].includes(i) ? 'on' : ''} />
          ))}
        </span>
      ))}
    </span>
  );
}

export function Dice({ dice, view }: { dice: [number, number] | null; view?: PlayerView }) {
  const t = useT();
  const names = useNames();
  const tick = useStore((s) => s.diceTick);
  if (!dice) return <span className="dice dice-empty" />;
  const sum = dice[0] + dice[1];
  // Wardens: a red and a yellow die (red opens the gates) and the event die
  const knights = view?.knights;
  const label = knights?.event
    ? t('dice.ariaKnights', { a: dice[0], b: dice[1], sum, event: faceName(t, names, knights.event) })
    : t('dice.aria', { a: dice[0], b: dice[1], sum });
  return (
    <span className="dice" key={tick} role="img" aria-label={label}>
      {knights && <EventDie face={knights.event} />}
      <Die n={dice[0]} tone={knights ? 'red' : undefined} />
      <Die n={dice[1]} tone={knights ? 'yellow' : undefined} />
      <b className={`dice-sum${sum === 7 ? ' seven' : ''}`} aria-hidden>
        {sum}
      </b>
    </span>
  );
}

/** RUSH: the dice sit in a ring that drains until the server rolls; with reduced motion only the number shows. */
function RushDice({ view, room }: { view: PlayerView; room: RoomInfo | null }) {
  const t = useT();
  const at = useStore((s) => s.rushClock?.nextRollAt);
  const secs = useCountdown(at);
  const total = (room?.config.rush?.intervalSec ?? 10) * 1000;
  const held = at == null;
  const pct = held || secs === null ? 100 : Math.min(100, (secs * 1000 * 100) / total);
  const shown = secs === null ? null : Math.ceil(secs);
  return (
    <span
      className={`rush-dice${held ? ' held' : ''}`}
      style={{ ['--p' as string]: `${pct}%` }}
      title={held ? t('rush.waiting') : t('rush.next', { n: shown ?? 0 })}
    >
      <span className="rush-in">
        <Dice dice={view.dice} />
        <b className="rush-secs" aria-hidden>
          {held ? <Ico name="pause" size={14} /> : shown}
        </b>
        <span className="sr-only" role="timer">
          {held ? t('rush.waiting') : t('rush.next', { n: shown ?? 0 })}
        </span>
      </span>
    </span>
  );
}

function useStatus(view: PlayerView, me: PublicPlayer | null, room: RoomInfo | null): { mine: boolean; text: string } {
  const t = useT();
  const names = useNames();
  const mode = useStore((s) => s.mode);
  const moveFrom = useStore((s) => s.moveFrom);
  const cur = view.players.find((p) => p.seat === view.current);
  const name = cur?.name ?? '?';
  const sea = view.sea;
  const ship = names.piece('ship');
  // sea: a 7 moves the bandit (land) or the pirate (sea)
  const bandit = sea ? `${names.bandit} / ${names.pirate}` : names.bandit;
  const knight = t('kn.knight');
  const pickText = (): string | null => {
    if (mode === 'road') return t('exp.pickRoad', { piece: names.piece('road') });
    if (mode === 'knight') return t('exp.pickKnight', { knight });
    if (mode === 'promote') return t('exp.pickPromote', { knight });
    if (mode === 'activate') return t('exp.pickActivate', { knight });
    if (mode === 'knightAct') return moveFrom === null ? t('exp.pickActor', { knight }) : t('exp.pickAct', { bandit: names.bandit });
    if (mode === 'wall') return t('exp.pickWall', { wall: t('kn.wall'), keep: names.piece('keep') });
    if (mode === 'inventor') return t('exp.pickCard.inventor', { n: moveFrom === null ? 0 : 1 });
    if (mode === 'merchant') return t('exp.pickCard.merchant');
    if (mode === 'judge') return t('exp.pickCard.judge', { bandit: names.bandit });
    if (mode === 'intrigue') return t('exp.pickCard.intrigue', { knight });
    if (mode === 'envoy') return moveFrom === null ? t('exp.pickCard.envoy', { road: names.piece('road') }) : t('exp.pickCard.envoyTo', { road: names.piece('road') });
    if (mode === 'ship') return t('exp.pickRoad', { piece: ship });
    if (mode === 'moveShip') return moveFrom === null ? t('exp.pickShip', { ship }) : t('exp.pickShipTo', { ship });
    if (mode === 'outpost' || mode === 'keep') return t('exp.pickVertex', { piece: names.piece(mode) });
    return null;
  };
  const rush = isRush(view) ? view.rush! : null;
  const mine = !rush && !!me && view.current === me.seat && view.phase !== 'finished';
  if (view.phase === 'finished') return { mine: false, text: '' };
  // Wardens: somebody owes a decision (only that seat may act)
  const head = view.step === 'pending' ? view.knights?.pending[0] : undefined;
  if (head) {
    if (me && head.seat === me.seat) return { mine: true, text: t('pd.open') + ' — ' + t(`pt.${head.kind}` as Key, { keep: names.piece('keep'), metropolis: names.metropolis, knight }) };
    const who = view.players.find((p) => p.seat === head.seat)?.name ?? '?';
    return { mine: false, text: t('wait.pending', { name: who, what: t(`pk.${head.kind}` as Key, { keep: names.piece('keep'), metropolis: names.metropolis, knight }) }) };
  }
  if (view.phase === 'main' && view.step === 'discard') {
    const owing = view.players.filter((p) => (view.discards?.[p.seat] ?? 0) > 0);
    const myDebt = me ? view.discards?.[me.seat] ?? 0 : 0;
    if (myDebt > 0) return { mine, text: t('exp.discard', { n: myDebt }) };
    const list = owing.map((p) => p.name).join(', ');
    return { mine, text: owing.length === 1 ? t('wait.discardOne', { names: list }) : t('wait.discard', { n: owing.length, names: list }) };
  }
  if (rush && view.step === 'running') {
    if (rush.banditMover !== null) {
      const mover = view.players.find((p) => p.seat === rush.banditMover)?.name ?? '?';
      if (me && rush.banditMover === me.seat) return { mine, text: rush.banditStep === 'steal' ? t('exp.steal') : t('exp.moveBandit', { bandit: names.bandit }) };
      return { mine, text: rush.banditStep === 'steal' ? t('wait.steal', { name: mover }) : t('wait.moveBandit', { name: mover, bandit: names.bandit }) };
    }
    return { mine, text: pickText() ?? t('exp.rush') };
  }
  if (view.phase === 'main' && view.step === 'goldPick') {
    const gold = names.terrain('gold');
    const myPick = me ? sea?.goldPicks[me.seat] ?? 0 : 0;
    if (myPick > 0) return { mine, text: t('exp.goldPick', { gold, n: myPick }) };
    const owing = view.players.filter((p) => (sea?.goldPicks[p.seat] ?? 0) > 0).map((p) => p.name);
    return { mine, text: t('wait.goldPick', { names: owing.join(', '), gold }) };
  }
  if (view.phase === 'main' && view.step === 'roll' && room?.config.dice === 'tabletop') {
    const isHost = !!me && room.hostSeat === me.seat;
    const host = view.players.find((p) => p.seat === room.hostSeat)?.name ?? '?';
    if (mine) return { mine, text: isHost ? t('exp.rollHost') : t('exp.rollTabletop', { host }) };
    return { mine, text: isHost ? t('wait.rollEnter', { name }) : t('wait.rollTabletop', { name }) };
  }
  if (view.phase === 'setup') {
    if (!mine) return { mine, text: t('wait.setup', { name }) };
    return {
      mine,
      text:
        view.setup?.expecting === 'road'
          ? view.setup.lastRoad !== null && view.setup.lastRoad !== undefined
            ? t('setup.placeRoad2', { piece: sea ? `${names.piece('road')} / ${ship}` : names.piece('road') })
            : sea
              ? t('exp.setupRoadSea', { road: names.piece('road'), ship, outpost: names.piece(view.setup.round === 2 && (view.config.quickStart || view.config.variant === 'knights') ? 'keep' : 'outpost') })
              : t('exp.setupRoad', { piece: names.piece('road'), outpost: names.piece(view.setup.round === 2 && (view.config.quickStart || view.config.variant === 'knights') ? 'keep' : 'outpost') })
          : view.setup?.expecting === 'keep'
            ? t('setup.placeKeep', { piece: names.piece('keep') })
            : t('exp.setupOutpost', { piece: names.piece('outpost') }),
    };
  }
  if (!mine) {
    const key = ({ roll: 'wait.roll', discard: 'wait.actions', moveBandit: 'wait.moveBandit', steal: 'wait.steal', goldPick: 'wait.actions', actions: 'wait.actions', running: 'wait.actions', pending: 'wait.actions' } as const)[view.step];
    return { mine, text: t(key, { name, bandit }) };
  }
  switch (view.step) {
    case 'roll':
      return { mine, text: t('exp.roll') };
    case 'moveBandit':
      return { mine, text: sea ? t('exp.moveBanditSea', { bandit: names.bandit, pirate: names.pirate }) : t('exp.moveBandit', { bandit: names.bandit }) };
    case 'steal':
      return { mine, text: t('exp.steal') };
    default: {
      const pick = pickText();
      if (pick) return { mine, text: pick };
      const hand = me ? view.knights?.hands[me.seat] : null;
      if (hand && hand.length > PROGRESS_HAND_LIMIT) return { mine, text: t('exp.handLimit', { n: hand.length }) };
      if (view.trade?.from === me?.seat) return { mine, text: t('exp.tradeOpen') };
      return { mine, text: t('exp.actions') };
    }
  }
}

/** Classic: the one open offer. RUSH: every seat's open offer, mine with confirm/cancel, the others with accept/decline. */
function TradePanel({ view, me }: { view: PlayerView; me: PublicPlayer }) {
  const t = useT();
  const offers = view.rush ? (Object.values(view.rush.offers) as TradeOffer[]).sort((x, y) => (x.from === me.seat ? -1 : y.from === me.seat ? 1 : x.from - y.from)) : view.trade ? [view.trade] : [];
  if (offers.length === 0) return null;
  if (!view.rush) return <OfferBlock view={view} me={me} offer={offers[0]} />;
  return (
    <div className="trade-list" role="group" aria-label={t('trade.offersTitle')}>
      {offers.map((o) => (
        <OfferBlock key={o.from} view={view} me={me} offer={o} />
      ))}
    </div>
  );
}

function OfferBlock({ view, me, offer }: { view: PlayerView; me: PublicPlayer; offer: TradeOffer }) {
  const t = useT();
  const act = useStore((s) => s.act);
  const from0 = view.rush ? { from: offer.from } : {};
  if (offer.from === me.seat) {
    return (
      <div className="trade-panel">
        <div className="trade-sum">
          <b>{t('trade.yourOffer')}</b>
          <BagView bag={offer.give} />
          <span className="swap-ico" role="img" aria-label={t('trade.for')}>
            <Ico name="trade" size={16} />
          </span>
          <BagView bag={offer.want} />
          <button className="btn small ghost" onClick={() => act({ type: 'cancelTrade' })}>
            {t('trade.cancel')}
          </button>
        </div>
        <div className="trade-resp">
          {view.players
            .filter((p) => p.seat !== me.seat)
            .map((p) => {
              const r = offer.responses[p.seat];
              return (
                <span key={p.seat} className={`resp resp-${r ?? 'wait'}`} style={{ ['--pc' as string]: p.color }}>
                  <i className="pl-dot" />
                  {p.name}
                  {r === 'accept' ? (
                    <button className="btn small primary" onClick={() => act({ type: 'confirmTrade', with: p.seat })}>
                      {t('trade.confirm')}
                    </button>
                  ) : (
                    <small>{r === 'decline' ? t('trade.declined') : t('trade.waiting')}</small>
                  )}
                </span>
              );
            })}
        </div>
      </div>
    );
  }
  const from = view.players.find((p) => p.seat === offer.from);
  const mine = offer.responses[me.seat];
  const com = view.knights?.commodities[me.seat];
  const can = !!me.resources && RESOURCES.every((r) => me.resources![r] >= offer.want[r]) && COMMODITIES.every((c) => (offer.want[c] ?? 0) <= (com?.[c] ?? 0));
  return (
    <div className="trade-panel incoming">
      <div className="trade-sum">
        <b>{t('trade.offerFrom', { name: from?.name ?? '?' })}</b>
      </div>
      <div className="trade-sum">
        <span className="muted">{t('trade.youGet')}</span> <BagView bag={offer.give} />
        <span className="muted">{t('trade.youGive')}</span> <BagView bag={offer.want} />
      </div>
      <div className="trade-resp">
        {mine === 'accept' && <small>{t('trade.youAccepted')}</small>}
        {mine === 'decline' && <small>{t('trade.youDeclined')}</small>}
        {!can && mine !== 'decline' && <small className="warn">{t('trade.cant')}</small>}
        <span className="grow" />
        {mine !== 'decline' && (
          <button className="btn small ghost" onClick={() => act({ type: 'respondTrade', accept: false, ...from0 })}>
            {t('trade.decline')}
          </button>
        )}
        {mine !== 'accept' && (
          <button className="btn small primary" disabled={!can} onClick={() => act({ type: 'respondTrade', accept: true, ...from0 })}>
            {t('trade.accept')}
          </button>
        )}
      </div>
    </div>
  );
}

function PipFace({ n }: { n: number }) {
  return (
    <>
      {Array.from({ length: 9 }, (_, i) => (
        <i key={i} className={PIPS[n].includes(i) ? 'on' : ''} />
      ))}
    </>
  );
}

/** Tabletop mode, host only: tap the faces the real dice show, then send the roll for the current player. */
function DiceEntry({ view, me }: { view: PlayerView; me: PublicPlayer | null }) {
  const t = useT();
  const act = useStore((s) => s.act);
  const [dice, setDice] = useState<[number | null, number | null]>([null, null]);
  const cur = view.players.find((p) => p.seat === view.current);
  const [a, b] = dice;
  const ready = a !== null && b !== null;
  const sum = ready ? a + b : null;
  return (
    <section className="dice-entry" aria-labelledby="de-title">
      <div className="de-head">
        <b id="de-title">{t('entry.title')}</b>
        <span className="de-who" style={{ ['--pc' as string]: cur?.color ?? 'var(--muted)' }}>
          <i className="pl-dot" />
          {cur && me && cur.seat === me.seat ? t('entry.forYou') : t('entry.for', { name: cur?.name ?? '?' })}
        </span>
      </div>
      {([0, 1] as const).map((d) => (
        <div key={d} className="de-row" role="group" aria-label={t('entry.die', { n: d + 1 })}>
          <span className="de-label" aria-hidden>
            {d + 1}
          </span>
          {[1, 2, 3, 4, 5, 6].map((n) => {
            const on = dice[d] === n;
            return (
              <button
                key={n}
                className={`pipface${on ? ' on' : ''}${dice[d] !== null && !on ? ' off' : ''}`}
                aria-pressed={on}
                aria-label={t('entry.face', { die: d + 1, n })}
                onClick={() => setDice((cur2) => (d === 0 ? [n, cur2[1]] : [cur2[0], n]))}
              >
                <PipFace n={n} />
              </button>
            );
          })}
        </div>
      ))}
      <div className="de-foot">
        <span className="de-total">
          <small>{t('entry.total')}</small>
          <b className={sum === 7 ? 'seven' : ''} aria-live="polite">
            {sum ?? '–'}
          </b>
        </span>
        <button
          className="btn primary big grow"
          disabled={!ready}
          onClick={() => {
            if (!ready) return;
            act({ type: 'roll', dice: [a, b] });
            setDice([null, null]);
          }}
        >
          <Ico name="dice" size={22} /> {t('entry.do')}
        </button>
      </div>
    </section>
  );
}

/** One illustrated resource card; glows briefly whenever its count goes up. With `onTap` it is a button (want one more). */
function ResCard({ res, n, label, onTap, want, give, hint }: { res: Resource; n: number; label: string; onTap?: () => void; want?: number; give?: number; hint?: number }) {
  const prev = useRef(n);
  const [gain, setGain] = useState(0);
  useEffect(() => {
    if (n > prev.current) setGain((g) => g + 1);
    prev.current = n;
  }, [n]);
  const Tag = onTap ? 'button' : 'div';
  return (
    <Tag
      className={`rcard${n > 0 ? '' : ' zero'}${gain ? ' bump' : ''}${onTap ? ' tap' : ''}`}
      style={{ ['--rc' as string]: `var(--res-${res})` }}
      role={onTap ? undefined : 'listitem'}
      aria-label={`${label}: ${n}${want ? ` (+${want})` : ''}${give ? ` (−${give})` : ''}`}
      onClick={onTap}
    >
      {gain > 0 && <span key={gain} className="gain" aria-hidden />}
      <span className="rcard-count" aria-hidden key={`c${gain}`}>
        {n}
      </span>
      <TradeBadges want={want} give={give} />
      {onTap && hint && (
        <kbd className="rc-key" aria-hidden>
          {hint}
        </kbd>
      )}
      <ResEmblem res={res} />
      <span className="rcard-name" aria-hidden>
        {label}
      </span>
    </Tag>
  );
}

function Hand({ me, view, open, onTap, draft }: { me: PublicPlayer; view: PlayerView; open: (d: DialogName) => void; onTap?: (g: Good) => void; draft: Draft | null }) {
  const t = useT();
  const names = useNames();
  const bag = me.resources;
  const kn = view.knights;
  if (kn) {
    // Wardens: the progress hand replaces the decree cards
    const n = kn.hands[me.seat]?.length ?? kn.handCounts[me.seat] ?? 0;
    return (
      <div className="hand" role="list" aria-label={t('pl.resources')}>
        {RESOURCES.map((r, i) => (
          <ResCard key={r} res={r} n={bag ? bag[r] : 0} label={names.res(r)} onTap={onTap && (() => onTap(r))} want={draft?.want[r]} give={draft?.give[r]} hint={i + 1} />
        ))}
        <button className={`rcard decree progress${n > PROGRESS_HAND_LIMIT ? ' over' : ''}`} onClick={() => open('progress')} aria-label={`${t('pg.title')}: ${n}`}>
          <span className="rcard-count" aria-hidden>
            {n}
          </span>
          <span className="seal" aria-hidden>
            <Ico name="scroll" size={20} />
          </span>
          <span className="rcard-name" aria-hidden>
            {t('kn.cards')}
          </span>
        </button>
      </div>
    );
  }
  return (
    <div className="hand" role="list" aria-label={t('pl.resources')}>
      {RESOURCES.map((r, i) => (
        <ResCard key={r} res={r} n={bag ? bag[r] : 0} label={names.res(r)} onTap={onTap && (() => onTap(r))} want={draft?.want[r]} give={draft?.give[r]} hint={i + 1} />
      ))}
      <button
        className="rcard decree"
        onClick={() => open('cards')}
        aria-label={`${t('cards.title', { decree: names.decree })}: ${me.cardCount}`}
      >
        <span className="rcard-count" aria-hidden>
          {me.cardCount}
        </span>
        <span className="seal" aria-hidden>
          <Ico name="scroll" size={20} />
        </span>
        <span className="rcard-name" aria-hidden>
          {names.decree}
        </span>
      </button>
    </div>
  );
}

export function Dock({
  view,
  me,
  room,
  paused,
  open,
  pendingClosed,
  openPending,
}: {
  view: PlayerView;
  me: PublicPlayer | null;
  room: RoomInfo | null;
  paused: boolean;
  open: (d: DialogName) => void;
  /** Wardens: my pending decision's window was closed (offer to reopen it). */
  pendingClosed?: boolean;
  openPending?: () => void;
}) {
  const t = useT();
  const names = useNames();
  const act = useStore((s) => s.act);
  const mode = useStore((s) => s.mode);
  const setMode = useStore((s) => s.setMode);
  const status = useStatus(view, me, room);
  const rush = isRush(view) ? view.rush! : null;
  const cur = view.players.find((p) => p.seat === view.current);
  const tabletop = !rush && room?.config.dice === 'tabletop';
  const isHost = !!me && !!room && room.hostSeat === me.seat;
  const rollStep = !rush && view.phase === 'main' && view.step === 'roll' && !paused;
  const locked = !!rush && view.step === 'discard' && !paused; // debtors may only discard, everyone else waits
  // RUSH: nobody has a turn; everyone may act while the game runs. During a discard lock debtors may only discard.
  const rushActs = !!rush && !!me && !paused && view.step === 'running';
  const myActions = rush ? rushActs : status.mine && view.phase === 'main' && view.step === 'actions' && !paused;
  const myRoll = status.mine && rollStep && !tabletop;
  // Face-to-face dice: the host types in every roll, whoever's turn it is.
  const hostEntry = rollStep && tabletop && isHost;
  const free = me ? freeRoadsOf(view, me.seat) : 0;
  const bargain = me ? hasBargain(view, me.seat) : false;
  const hasOffers = !!rush && Object.keys(rush.offers).length > 0;
  // sea setup: the piece after a building may be a road or a ship; offer the switch when both are possible
  const setupPiece =
    !!view.sea && !!me && status.mine && view.phase === 'setup' && view.setup?.expecting === 'road' && !paused
      ? { roads: eng.roadEdges(view, me.seat).length, ships: eng.shipEdges(view, me.seat).length }
      : null;
  const freePiece = view.sea ? `${names.piece('road')} / ${names.piece('ship')}` : names.piece('road');
  const moveFrom = useStore((s) => s.moveFrom);
  const kn = view.knights;
  const fx = kn?.turnFx;
  const myHead = !!me && !paused && eng.myPendingHead(view, me.seat) !== undefined; // never once the game is over
  const fxChips: string[] = [];
  if (kn && fx && status.mine && view.phase === 'main') {
    if (fx.crane) fxChips.push(t('fx.crane'));
    if (fx.medicine) fxChips.push(t('fx.medicine', { keep: names.piece('keep'), ore: names.res('ore'), grain: names.res('grain') }));
    if (fx.freeWalls > 0) fxChips.push(t('fx.walls', { wall: t('kn.wall'), n: fx.freeWalls }));
    if (fx.freePromotions > 0) fxChips.push(t('fx.promotions', { n: fx.freePromotions }));
    if (fx.fleet.length > 0) fxChips.push(t('fx.fleet', { list: fx.fleet.map((g) => names.good(g)).join(', ') }));
    if (fx.fixedDice && view.step === 'roll') fxChips.push(t('fx.dice', { a: fx.fixedDice[0], b: fx.fixedDice[1] }));
  }

  // Wardens: over the progress hand limit the turn cannot end; the card window offers "put back" instead
  const overLimit = !!kn && !!me && (kn.hands[me.seat]?.length ?? 0) > PROGRESS_HAND_LIMIT;
  const endTurn = () => (overLimit ? open('progress') : act({ type: 'endTurn' }));

  // the 4-row trade panel: tapping a hand card wants one more of it; it closes whenever acting stops
  const pushToast = useStore((s) => s.pushToast);
  const [draft, setDraft] = useState<Draft | null>(null);
  const canTrade = myActions && !mode;
  useEffect(() => {
    if (!canTrade) setDraft(null);
  }, [canTrade]);
  const tapHand = (g: Good) => {
    if (!draft) return setDraft(newDraft({ [g]: 1 }));
    const next = addWant(draft, g);
    if (next === 'inGive') pushToast({ kind: 'info', key: 'ts.inGive' });
    else setDraft(next);
  };
  const handTap = canTrade ? tapHand : undefined;
  // build tiles: ready = place / buy; short of cards = trade for exactly what is missing (tap again to close)
  // sea gold pick: the tiles stay in view, read-only, so the player sees which card a purchase still lacks
  const goldPick = !!me && view.step === 'goldPick' && (view.sea?.goldPicks[me.seat] ?? 0) > 0;
  const tiles = me && (canTrade || goldPick) ? buildTiles(view, me) : [];
  const tapTile = (tile: Tile) => {
    if (tile.state === 'ready') {
      setDraft(null);
      if (tile.kind === 'card') act({ type: 'buyCard' });
      else setMode(tile.kind);
    } else if (tile.state === 'missing') setDraft(draft?.fromBuild === tile.kind ? null : newDraft(tile.missing, tile.kind));
  };
  const more = kn || view.sea ? () => open('build') : undefined;

  // PC keys (the latest closure runs, the listener is added once):
  // 1–5 want a resource (6–8 a Wardens commodity), Shift+digit gives it, B bank/players, Enter send, Esc close,
  // Q W E R T Y the build tiles from the left (then "More"), Space rolls or ends the turn.
  const onKey = useRef<(e: KeyboardEvent) => void>();
  onKey.current = (e) => {
    const el = e.target;
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || !me) return;
    if ((el instanceof Element && el.closest('input, textarea, select, [contenteditable="true"]')) || document.querySelector('.sheet-backdrop')) return;
    const goods: Good[] = kn ? [...RESOURCES, ...COMMODITIES] : [...RESOURCES];
    const digit = /^Digit([1-9])$/.exec(e.code);
    let done = true;
    if (digit && canTrade && goods[Number(digit[1]) - 1]) {
      const g = goods[Number(digit[1]) - 1]!;
      if (!e.shiftKey) tapHand(g);
      else if (draft) {
        const { have, rate } = tradeCounts(view, me);
        const next = addGive(draft, g, have, rate);
        if (next === 'inWant') pushToast({ kind: 'info', key: 'ts.inWant' });
        else if (next !== 'none') setDraft(next);
      } else done = false;
    } else if (e.code === 'KeyB' && draft) setDraft(setTab(draft, draft.tab === 'bank' ? 'players' : 'bank'));
    else if ((e.code === 'Enter' || e.code === 'NumpadEnter') && draft && isReady(draft, tradeCounts(view, me).rate)) {
      if (submitDraft(view, me, draft, act)) setDraft(null);
    } else if (e.code === 'Escape' && (draft || mode)) {
      if (draft) setDraft(null);
      else setMode(null);
    } else if (canTrade && TILE_KEYS.includes(e.code)) {
      const i = TILE_KEYS.indexOf(e.code);
      const tile = tiles[i];
      if (tile && (tile.state === 'ready' || tile.state === 'missing')) tapTile(tile);
      else if (i === tiles.length && more) more();
      else done = false;
    } else if (e.code === 'Space' && myRoll) act({ type: 'roll' });
    else if (e.code === 'Space' && myActions && !mode && !rush && !draft) endTurn();
    else done = false;
    // also stops a focused button from being pressed by the same Space / Enter
    if (done) e.preventDefault();
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => onKey.current?.(e);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  return (
    <section className={`dock${status.mine ? ' mine' : ''}${rush ? ' rush' : ''}`} aria-label={t('game.dock')}>
      <div className="status" aria-live="polite">
        {view.phase !== 'finished' &&
          (rush ? (
            <span className="turn-ribbon rush-ribbon">
              <Ico name="dice" size={15} />
              {t('rush.rolls', { n: rush.rolls })}
            </span>
          ) : status.mine ? (
            <span className="turn-ribbon mine">
              <Star8 size={16} />
              {t('game.yourTurn')}
            </span>
          ) : (
            <span className="turn-ribbon" style={{ ['--pc' as string]: cur?.color ?? 'var(--muted)' }}>
              <i className="pl-dot" />
              <span>{cur?.name}</span>
            </span>
          ))}
        <span className="status-text">{status.text}</span>
        {rush ? <RushDice view={view} room={room} /> : <Dice dice={view.dice} view={view} />}
      </div>

      {me && view.phase === 'main' && !locked && (view.trade || hasOffers) && <TradePanel view={view} me={me} />}
      {hostEntry && <DiceEntry key={`${view.turn}-${view.current}`} view={view} me={me} />}
      {me && draft && canTrade && <TradeStrip view={view} me={me} draft={draft} setDraft={setDraft} />}
      {me && tiles.length > 0 && (canTrade ? <BuildTiles view={view} me={me} tiles={tiles} draft={draft} onTap={tapTile} onMore={more} /> : <BuildTiles view={view} me={me} tiles={tiles} draft={null} peek />)}
      {me && <Hand me={me} view={view} open={open} onTap={handTap} draft={draft} />}
      {me && kn && <CommodityRow view={view} me={me} onTap={handTap} draft={draft} />}

      {!hostEntry && (
      <div className={`actions${locked ? ' locked' : ''}`}>
        {myRoll && (
          <button className="btn primary big grow" onClick={() => act({ type: 'roll' })}>
            <Ico name="dice" size={22} /> {t('act.roll')}
          </button>
        )}
        {myRoll && kn && (kn.hands[me!.seat]?.includes('alchemy') ?? false) && !fx?.fixedDice && (
          <button className="btn" onClick={() => open('progress')}>
            <Ico name="scroll" /> {t('pc.alchemy')}
          </button>
        )}
        {myHead && pendingClosed && (
          <button className="btn primary big grow" onClick={openPending}>
            <Ico name="hand" size={20} /> {t('pd.open')}
          </button>
        )}
        {myActions && mode === 'envoy' && moveFrom !== null && (
          <button className="btn primary grow" onClick={() => { act({ type: 'playProgress', card: 'envoy', args: { edge: moveFrom } }); setMode(null); }}>
            {t('act.envoyDone')}
          </button>
        )}
        {myActions && mode && (
          <button className="btn grow" onClick={() => setMode(null)}>
            {t('act.cancelPick')}
          </button>
        )}
        {myActions && !mode && (
          <>
            {kn && (
              <>
                <button className="btn" onClick={() => open('knight')}>
                  <Ico name="knight" /> {t('act.knight')}
                </button>
                <button className="btn" onClick={() => open('chart')}>
                  <Ico name="trackScience" /> {t('act.improve')}
                </button>
              </>
            )}
            {!rush && (
              <button className="btn primary" onClick={endTurn}>
                <Ico name="end" /> {t('act.end')}
              </button>
            )}
          </>
        )}
        {locked && (
          <>
            <div className="lock-veil" role="status">
              <Ico name="hand" size={18} />
              <span>
                <b>{t('rush.locked')}</b>
                <small>{t('rush.lockedD')}</small>
              </span>
            </div>
          </>
        )}
        {setupPiece && setupPiece.roads > 0 && setupPiece.ships > 0 && (
          <div className="seg setup-piece" role="group" aria-label={t('game.setup')}>
            {(['road', 'ship'] as const).map((k) => {
              const on = (mode === 'ship') === (k === 'ship');
              return (
                <button key={k} className={on ? 'on' : ''} aria-pressed={on} onClick={() => setMode(k === 'ship' ? 'ship' : null)}>
                  <Ico name={k === 'ship' ? 'ship' : 'route'} size={16} />
                  {t(k === 'ship' ? 'setup.asShip' : 'setup.asRoad', { road: names.piece('road'), ship: names.piece('ship') })}
                </button>
              );
            })}
          </div>
        )}
        {!myRoll && !myActions && !locked && !(myHead && pendingClosed) && !(setupPiece && setupPiece.roads > 0 && setupPiece.ships > 0) && (
          <span className="actions-idle">
            <span>{view.phase === 'setup' ? t('game.setup') : rush ? t('rush.rolls', { n: rush.rolls }) : t('game.turn', { n: view.turn })}</span>
            <Star8 size={10} />
            <span>{t('game.target', { n: view.config.targetPoints })}</span>
          </span>
        )}
        {(status.mine || rushActs) && view.phase === 'main' && (free > 0 || bargain || fxChips.length > 0) && (
          <span className="chips">
            {free > 0 && <span className="chip">{t('exp.freeRoads', { piece: freePiece, n: free })}</span>}
            {bargain && <span className="chip">{t('exp.bargain')}</span>}
            {fxChips.map((c) => (
              <span key={c} className="chip">
                {c}
              </span>
            ))}
          </span>
        )}
      </div>
      )}
    </section>
  );
}
