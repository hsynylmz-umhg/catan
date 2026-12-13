import { useEffect, useRef, useState } from 'react';
import { RESOURCES, type PlayerView, type TradeOffer, type PublicPlayer, type Resource, type RoomInfo } from '@kervan/shared';
import { useStore } from '../store';
import { useNames, useT } from '../hooks';
import { BagView, Ico, ResEmblem, Star8 } from '../ui/Icons';
import { freeRoadsOf, hasBargain, isRush, useCountdown } from '../rush';
import * as eng from '../engineSafe';

export type DialogName = 'build' | 'cards' | 'bank' | 'trade' | 'menu' | null;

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

function Die({ n }: { n: number }) {
  const [fx, fy] = FACE_TURN[n] ?? [0, 0];
  return (
    <span className="die3d" style={{ ['--fx' as string]: `${fx}deg`, ['--fy' as string]: `${fy}deg` }} aria-hidden>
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

export function Dice({ dice }: { dice: [number, number] | null }) {
  const t = useT();
  const tick = useStore((s) => s.diceTick);
  if (!dice) return <span className="dice dice-empty" />;
  const sum = dice[0] + dice[1];
  return (
    <span className="dice" key={tick} role="img" aria-label={t('dice.aria', { a: dice[0], b: dice[1], sum })}>
      <Die n={dice[0]} />
      <Die n={dice[1]} />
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
  const pickText = (): string | null => {
    if (mode === 'road') return t('exp.pickRoad', { piece: names.piece('road') });
    if (mode === 'ship') return t('exp.pickRoad', { piece: ship });
    if (mode === 'moveShip') return moveFrom === null ? t('exp.pickShip', { ship }) : t('exp.pickShipTo', { ship });
    if (mode) return t('exp.pickVertex', { piece: names.piece(mode) });
    return null;
  };
  const rush = isRush(view) ? view.rush! : null;
  const mine = !rush && !!me && view.current === me.seat && view.phase !== 'finished';
  if (view.phase === 'finished') return { mine: false, text: '' };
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
  const can = !!me.resources && RESOURCES.every((r) => me.resources![r] >= offer.want[r]);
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

/** One illustrated resource card; glows briefly whenever its count goes up. */
function ResCard({ res, n, label }: { res: Resource; n: number; label: string }) {
  const prev = useRef(n);
  const [gain, setGain] = useState(0);
  useEffect(() => {
    if (n > prev.current) setGain((g) => g + 1);
    prev.current = n;
  }, [n]);
  return (
    <div className={`rcard${n > 0 ? '' : ' zero'}${gain ? ' bump' : ''}`} style={{ ['--rc' as string]: `var(--res-${res})` }} role="listitem" aria-label={`${label}: ${n}`}>
      {gain > 0 && <span key={gain} className="gain" aria-hidden />}
      <span className="rcard-count" aria-hidden key={`c${gain}`}>
        {n}
      </span>
      <ResEmblem res={res} />
      <span className="rcard-name" aria-hidden>
        {label}
      </span>
    </div>
  );
}

function Hand({ me, open }: { me: PublicPlayer; open: (d: DialogName) => void }) {
  const t = useT();
  const names = useNames();
  const bag = me.resources;
  return (
    <div className="hand" role="list" aria-label={t('pl.resources')}>
      {RESOURCES.map((r) => (
        <ResCard key={r} res={r} n={bag ? bag[r] : 0} label={names.res(r)} />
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
}: {
  view: PlayerView;
  me: PublicPlayer | null;
  room: RoomInfo | null;
  paused: boolean;
  open: (d: DialogName) => void;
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

  const endTurn = () => act({ type: 'endTurn' });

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
        {rush ? <RushDice view={view} room={room} /> : <Dice dice={view.dice} />}
      </div>

      {me && view.phase === 'main' && !locked && (view.trade || hasOffers) && <TradePanel view={view} me={me} />}
      {hostEntry && <DiceEntry key={`${view.turn}-${view.current}`} view={view} me={me} />}
      {me && <Hand me={me} open={open} />}

      {!hostEntry && (
      <div className={`actions${locked ? ' locked' : ''}`}>
        {myRoll && (
          <button className="btn primary big grow" onClick={() => act({ type: 'roll' })}>
            <Ico name="dice" size={22} /> {t('act.roll')}
          </button>
        )}
        {myActions && mode && (
          <button className="btn grow" onClick={() => setMode(null)}>
            {t('act.cancelPick')}
          </button>
        )}
        {myActions && !mode && (
          <>
            <button className="btn" onClick={() => open('build')}>
              <Ico name="build" /> {t('act.build')}
            </button>
            <button className="btn" onClick={() => open('bank')}>
              <Ico name="bank" /> {t('act.bank')}
            </button>
            <button className="btn" onClick={() => open('trade')}>
              <Ico name="trade" /> {t('act.trade')}
            </button>
            {!rush && (
              <button className="btn primary" onClick={endTurn}>
                <Ico name="end" /> {t('act.end')}
              </button>
            )}
          </>
        )}
        {locked && (
          <>
            <button className="btn" disabled>
              <Ico name="build" /> {t('act.build')}
            </button>
            <button className="btn" disabled>
              <Ico name="bank" /> {t('act.bank')}
            </button>
            <button className="btn" disabled>
              <Ico name="trade" /> {t('act.trade')}
            </button>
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
        {!myRoll && !myActions && !locked && !(setupPiece && setupPiece.roads > 0 && setupPiece.ships > 0) && (
          <span className="actions-idle">
            <span>{view.phase === 'setup' ? t('game.setup') : rush ? t('rush.rolls', { n: rush.rolls }) : t('game.turn', { n: view.turn })}</span>
            <Star8 size={10} />
            <span>{t('game.target', { n: view.config.targetPoints })}</span>
          </span>
        )}
        {(status.mine || rushActs) && view.phase === 'main' && (free > 0 || bargain) && (
          <span className="chips">
            {free > 0 && <span className="chip">{t('exp.freeRoads', { piece: freePiece, n: free })}</span>}
            {bargain && <span className="chip">{t('exp.bargain')}</span>}
          </span>
        )}
      </div>
      )}
    </section>
  );
}
