import { useEffect, useState } from 'react';
import {
  RESOURCES,
  bagTotal,
  emptyBag,
  type DecreeCard,
  type PlayerView,
  type PublicPlayer,
  type Resource,
  type ResourceBag,
} from '@kervan/shared';
import { useStore, type BuildMode } from '../store';
import { useNames, useT, useThemeDef } from '../hooks';
import type { Key } from '../i18n';
import * as eng from '../engineSafe';
import { CostView, Ico, ResIcon, type IcoName } from '../ui/Icons';
import { ResourcePicker, Sheet } from '../ui/common';
import { PieceIcon } from '../ui/Pieces';
import { freeRoadsOf } from '../rush';
import { HandPreview, NeedsStrip, addBag } from './HandBar';

const CARD_ICON: Record<DecreeCard, IcoName> = { raider: 'swords', caravan: 'route', bounty: 'hand', bargain: 'bank', glory: 'crown', levy: 'scroll' };

interface Props {
  view: PlayerView;
  me: PublicPlayer;
  onClose: () => void;
}

const toPair = (bag: ResourceBag): [Resource, Resource] => {
  const list: Resource[] = [];
  for (const r of RESOURCES) for (let i = 0; i < bag[r]; i++) list.push(r);
  return [list[0], list[1]];
};

export function BuildDialog({ view, me, onClose }: Props) {
  const t = useT();
  const names = useNames();
  const setMode = useStore((s) => s.setMode);
  const theme = useThemeDef();
  const upgrades = eng.upgradeVertices(view, me.seat).length;
  const free = freeRoadsOf(view, me.seat) > 0;
  const rows: { kind: Exclude<BuildMode, 'moveShip'>; spots: number; free?: boolean; points: number }[] = [
    { kind: 'road', spots: eng.roadEdges(view, me.seat).length, free, points: 0 },
    // sea: ships share the caravan's free pieces with roads
    ...(view.sea ? [{ kind: 'ship' as const, spots: eng.shipEdges(view, me.seat).length, free, points: 0 }] : []),
    { kind: 'outpost', spots: eng.outpostVertices(view, me.seat).length, points: 1 },
    { kind: 'keep', spots: upgrades, points: 2 },
  ];
  const ship = names.piece('ship');
  const movable = view.sea ? eng.movableShips(view, me.seat).length : 0;
  const moveReason = view.sea?.shipMoved ? t('build.shipMoved') : movable === 0 ? t('build.noShipToMove', { ship }) : null;
  return (
    <Sheet title={t('build.title')} onClose={onClose}>
      <div className="list">
        {rows.map((row) => {
          const left = row.kind === 'ship' ? eng.shipsLeft(view, me.seat) : me.piecesLeft[row.kind];
          const afford = row.free || eng.canAfford(view, me.seat, row.kind);
          const reason = left <= 0 ? t('build.noPieces') : !afford ? t('build.cantAfford') : row.spots === 0 ? t('build.noSpot') : null;
          const isUpgrade = row.kind === 'keep';
          return (
            <div key={row.kind} className={`list-row${reason ? ' dim' : ''}`}>
              <span className="piece-ico">
                <PieceIcon kind={row.kind} color={me.color} gold={theme.ui.gold} theme={theme.id} />
              </span>
              <div className="list-main">
                <b>{names.piece(row.kind)}</b>
                <small>
                  {isUpgrade && <span>{t('build.upgradeOf', { outpost: names.piece('outpost') })}</span>}
                  {row.points > 0 && <span>{t('build.points', { n: row.points })}</span>}
                  <span>{t('build.left', { n: left })}</span>
                </small>
                <div className="list-cost">{row.free ? <span className="chip">{t('build.free')}</span> : <CostView item={row.kind} />}</div>
                {reason && <small className="warn">{reason}</small>}
              </div>
              <button
                className="btn primary"
                disabled={!!reason}
                onClick={() => {
                  setMode(row.kind);
                  onClose();
                }}
              >
                {isUpgrade ? t('build.upgrade') : t('build.place')}
              </button>
            </div>
          );
        })}
        {view.sea && (
          <div className={`list-row${moveReason ? ' dim' : ''}`}>
            <span className="piece-ico">
              <Ico name="ship" size={24} />
            </span>
            <div className="list-main">
              <b>{t('build.moveShip', { ship })}</b>
              <small>
                <span>{t('build.moveShipD', { ship })}</span>
              </small>
              {moveReason && <small className="warn">{moveReason}</small>}
            </div>
            <button
              className="btn primary"
              disabled={!!moveReason}
              onClick={() => {
                setMode('moveShip');
                onClose();
              }}
            >
              {t('build.move')}
            </button>
          </div>
        )}
      </div>
    </Sheet>
  );
}

export function CardsDialog({ view, me, onClose, canAct }: Props & { canAct: boolean }) {
  const t = useT();
  const names = useNames();
  const act = useStore((s) => s.act);
  const [bounty, setBounty] = useState<ResourceBag | null>(null);
  /** undefined = picker closed, null = open with nothing chosen yet */
  const [levy, setLevy] = useState<Resource | null | undefined>(undefined);
  // RUSH has no turns: `canAct` already says whether this seat may act right now.
  const rush = !!view.rush;
  const myTurn = canAct && (rush || view.current === me.seat) && view.phase === 'main';
  const playStep = rush ? view.step === 'running' : view.step === 'roll' || view.step === 'actions';
  const canPlayNow = myTurn && playStep && !me.playedCardThisTurn && !(rush && view.rush!.banditMover !== null);
  const canBuy = myTurn && (rush ? view.step === 'running' : view.step === 'actions') && view.deckCount > 0 && eng.canAfford(view, me.seat, 'card');
  const counts = new Map<DecreeCard, number>();
  for (const c of me.cards ?? []) counts.set(c, (counts.get(c) ?? 0) + 1);
  const fresh = new Map<DecreeCard, number>();
  for (const c of me.newCards ?? []) fresh.set(c, (fresh.get(c) ?? 0) + 1);

  const play = (card: DecreeCard) => {
    if (card === 'bounty') return setBounty(emptyBag());
    if (card === 'levy') return setLevy(null);
    if (card === 'glory') return;
    act({ type: 'playCard', card });
    onClose();
  };

  if (levy !== undefined) {
    return (
      <Sheet title={`${names.card('levy')} — ${t('cards.pickLevy')}`} onClose={() => setLevy(undefined)}>
        <div className="dice-opts" role="radiogroup" aria-label={t('cards.pickLevy')}>
          {RESOURCES.map((r) => (
            <button key={r} role="radio" aria-checked={levy === r} className={`dice-opt${levy === r ? ' on' : ''}`} onClick={() => setLevy(r)}>
              <span className="dice-opt-ico" aria-hidden>
                <ResIcon res={r} size={30} />
              </span>
              <span className="dice-opt-text">
                <b>{names.res(r)}</b>
              </span>
            </button>
          ))}
        </div>
        <div className="sheet-foot">
          <span />
          <button
            className="btn primary"
            disabled={levy === null}
            onClick={() => {
              if (levy === null) return;
              act({ type: 'playCard', card: 'levy', resource: levy });
              onClose();
            }}
          >
            {t('cards.play')}
          </button>
        </div>
      </Sheet>
    );
  }

  if (bounty) {
    return (
      <Sheet title={`${names.card('bounty')} — ${t('cards.pick2')}`} onClose={() => setBounty(null)}>
        <ResourcePicker value={bounty} onChange={setBounty} total={2} />
        <div className="sheet-foot">
          <span className="muted">{t('pick.count', { n: bagTotal(bounty), total: 2 })}</span>
          <button
            className="btn primary"
            disabled={bagTotal(bounty) !== 2}
            onClick={() => {
              act({ type: 'playCard', card: 'bounty', resources: toPair(bounty) });
              onClose();
            }}
          >
            {t('cards.play')}
          </button>
        </div>
      </Sheet>
    );
  }

  // sea: the caravan's free pieces may be roads or ships
  const cardText = (card: string) =>
    card === 'caravan' && view.sea
      ? t('card.caravan.dSea', { road: names.piece('road'), ship: names.piece('ship') })
      : t(`card.${card}.d` as Key, { bandit: names.bandit });

  return (
    <Sheet title={t('cards.title', { decree: names.decree })} onClose={onClose}>
      <div className="list-row buy-row">
        <span className="piece-ico">
          <Ico name="scroll" size={22} />
        </span>
        <div className="list-main">
          <b>{t('cards.buy', { decree: names.decree })}</b>
          <div className="list-cost">
            <CostView item="card" />
          </div>
          <small className={view.deckCount === 0 ? 'warn' : ''}>
            <span>{view.deckCount > 0 ? t('cards.deck', { n: view.deckCount }) : t('cards.deckEmpty')}</span>
            {myTurn && !rush && view.step === 'roll' && <span>{t('cards.afterRoll')}</span>}
          </small>
        </div>
        <button className="btn primary" disabled={!canBuy} onClick={() => act({ type: 'buyCard' })}>
          {t('cards.buyBtn')}
        </button>
      </div>
      {me.playedCardThisTurn && myTurn && <p className="muted">{t('cards.played')}</p>}
      {counts.size + fresh.size === 0 && <p className="muted">{t('cards.none')}</p>}
      <div className="cards">
        {[...counts.entries()].map(([card, n]) => (
          <div key={card} className={`decree-c decree-${card}`}>
            <div className="decree-head">
              <span className="seal">
                <Ico name={CARD_ICON[card]} size={16} />
              </span>
              <b>{names.card(card)}</b>
              {n > 1 && <span className="count">×{n}</span>}
            </div>
            <p>{cardText(card)}</p>
            {card !== 'glory' && (
              <button className="btn small primary" disabled={!canPlayNow} onClick={() => play(card)}>
                {t('cards.play')}
              </button>
            )}
          </div>
        ))}
        {[...fresh.entries()].map(([card, n]) => (
          <div key={`n-${card}`} className={`decree-c decree-${card} fresh`}>
            <div className="decree-head">
              <span className="seal">
                <Ico name={CARD_ICON[card]} size={16} />
              </span>
              <b>{names.card(card)}</b>
              {n > 1 && <span className="count">×{n}</span>}
            </div>
            <p>{cardText(card)}</p>
            <small className="muted">{t('cards.new')}</small>
          </div>
        ))}
      </div>
    </Sheet>
  );
}

export function BankDialog({ view, me, onClose }: Props) {
  const t = useT();
  const names = useNames();
  const act = useStore((s) => s.act);
  const [give, setGive] = useState<Resource | null>(null);
  const [want, setWant] = useState<Resource | null>(null);
  const bag = me.resources ?? emptyBag();
  const rate = (r: Resource) => eng.bankRate(view, me.seat, r);
  const ok = give !== null && want !== null && give !== want && bag[give] >= rate(give);
  const after = ok ? addBag(addBag(bag, { [give!]: rate(give!) }, -1), { [want!]: 1 }) : undefined;
  return (
    <Sheet title={t('bank.title')} onClose={onClose}>
      <HandPreview bag={bag} after={after} />
      <NeedsStrip bag={after ?? bag} before={after && bag} />
      <p className="muted small">{t('bank.hint')}</p>
      <h3>{t('bank.give')}</h3>
      <div className="res-grid">
        {RESOURCES.map((r) => {
          const rt = rate(r);
          return (
            <button key={r} className={`res-opt${give === r ? ' on' : ''}`} disabled={bag[r] < rt} onClick={() => { setGive(r); if (want === r) setWant(null); }}>
              <ResIcon res={r} size={34} />
              <b>{rt}:1</b>
              <small>{names.res(r)}</small>
              <small>{t('bank.have', { n: bag[r] })}</small>
            </button>
          );
        })}
      </div>
      <h3>{t('bank.want')}</h3>
      <div className="res-grid">
        {RESOURCES.map((r) => (
          <button key={r} className={`res-opt${want === r ? ' on' : ''}`} disabled={r === give} onClick={() => setWant(r)}>
            <ResIcon res={r} size={34} />
            <b>+1</b>
            <small>{names.res(r)}</small>
          </button>
        ))}
      </div>
      <div className="sheet-foot">
        <span className="muted">
          {give && want ? t('bank.summary', { n: rate(give), give: names.res(give), want: names.res(want) }) : ''}
        </span>
        <button className="btn primary" disabled={!ok} onClick={() => ok && act({ type: 'bankTrade', give: give!, want: want! })}>
          {t('bank.do')}
        </button>
      </div>
    </Sheet>
  );
}

export function TradeDialog({ me, onClose }: Props) {
  const t = useT();
  const act = useStore((s) => s.act);
  const [give, setGive] = useState<ResourceBag>(emptyBag());
  const [want, setWant] = useState<ResourceBag>(emptyBag());
  const bag = me.resources ?? emptyBag();
  const overlap = RESOURCES.some((r) => give[r] > 0 && want[r] > 0);
  const ok = bagTotal(give) > 0 && bagTotal(want) > 0 && !overlap;
  const changed = bagTotal(give) + bagTotal(want) > 0;
  const after = changed ? addBag(addBag(bag, give, -1), want) : undefined;
  return (
    <Sheet title={t('trade.title')} onClose={onClose} wide>
      <HandPreview bag={bag} after={after} />
      <NeedsStrip bag={after ?? bag} before={after && bag} />
      <div className="two-col">
        <div>
          <h3>{t('trade.give')}</h3>
          <ResourcePicker value={give} onChange={setGive} max={(r) => bag[r]} />
        </div>
        <div>
          <h3>{t('trade.want')}</h3>
          <ResourcePicker value={want} onChange={setWant} total={12} />
        </div>
      </div>
      <div className="sheet-foot">
        <span className={overlap ? 'warn' : 'muted'}>{!ok ? t('trade.invalid') : ''}</span>
        <button
          className="btn primary"
          disabled={!ok}
          onClick={() => {
            act({ type: 'offerTrade', give, want });
            onClose();
          }}
        >
          {t('trade.offer')}
        </button>
      </div>
    </Sheet>
  );
}

/**
 * After a 7: everyone holding more than 7 cards throws away `need` of them. Not dismissible — the game waits for it.
 * Shown to every seat that owes cards, whether or not it is their turn.
 */
export function DiscardDialog({ me, need }: { me: PublicPlayer; need: number }) {
  const t = useT();
  const act = useStore((s) => s.act);
  const [pick, setPick] = useState<ResourceBag>(emptyBag());
  const [sent, setSent] = useState(false);
  const bag = me.resources ?? emptyBag();
  const n = bagTotal(pick);
  useEffect(() => {
    // If the server rejects the discard the dialog stays open: let the player try again.
    if (!sent) return;
    const id = setTimeout(() => setSent(false), 4000);
    return () => clearTimeout(id);
  }, [sent]);
  return (
    <Sheet title={t('discard.title')}>
      <p>{t('discard.text', { have: me.resourceCount, n: need })}</p>
      <HandPreview bag={bag} after={n > 0 ? addBag(bag, pick, -1) : undefined} />
      <ResourcePicker value={pick} onChange={setPick} max={(r) => bag[r]} total={need} />
      <NeedsStrip bag={addBag(bag, pick, -1)} />
      <div className="sheet-foot">
        <span className={`pick-count${n === need ? ' done' : ''}`} aria-live="polite">
          {t('pick.count', { n, total: need })}
        </span>
        <button
          className="btn primary"
          disabled={n !== need || sent}
          onClick={() => {
            setSent(true);
            act({ type: 'discard', resources: pick });
          }}
        >
          {sent ? t('discard.sending') : t('discard.do')}
        </button>
      </div>
    </Sheet>
  );
}

/**
 * Sea: a gold field produced. Every seat owing picks chooses `need` resources of any kind. Not dismissible — the
 * turn waits for it, like a discard.
 */
export function GoldDialog({ me, need }: { me: PublicPlayer; need: number }) {
  const t = useT();
  const names = useNames();
  const act = useStore((s) => s.act);
  const [pick, setPick] = useState<ResourceBag>(emptyBag());
  const [sent, setSent] = useState(false);
  const bag = me.resources ?? emptyBag();
  const n = bagTotal(pick);
  const gold = names.terrain('gold');
  useEffect(() => {
    if (!sent) return;
    const id = setTimeout(() => setSent(false), 4000);
    return () => clearTimeout(id);
  }, [sent]);
  return (
    <Sheet title={t('gold.title', { gold })}>
      <p>{t('gold.text', { gold, n: need })}</p>
      <HandPreview bag={bag} after={n > 0 ? addBag(bag, pick) : undefined} />
      <ResourcePicker value={pick} onChange={setPick} total={need} />
      <div className="sheet-foot">
        <span className={`pick-count${n === need ? ' done' : ''}`} aria-live="polite">
          {t('pick.count', { n, total: need })}
        </span>
        <button
          className="btn primary"
          disabled={n !== need || sent}
          onClick={() => {
            setSent(true);
            act({ type: 'pickGold', resources: pick });
          }}
        >
          {sent ? t('discard.sending') : t('gold.do')}
        </button>
      </div>
    </Sheet>
  );
}

export function StealDialog({ view }: { view: PlayerView }) {
  const t = useT();
  const act = useStore((s) => s.act);
  return (
    <Sheet title={t('steal.title')}>
      <div className="choice">
        {view.stealCandidates.map((seat) => {
          const p = view.players.find((x) => x.seat === seat);
          if (!p) return null;
          return (
            <button key={seat} className="btn big victim" style={{ ['--pc' as string]: p.color }} onClick={() => act({ type: 'steal', victim: seat })}>
              <i className="pl-dot big" />
              <b>{p.name}</b>
              <small>{t('steal.cards', { n: p.resourceCount })}</small>
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}
