import { useEffect, useState, type ReactNode } from 'react';
import {
  COMMODITIES,
  KNIGHTS_COSTS,
  PROGRESS_HAND_LIMIT,
  RESOURCES,
  TRACKS,
  WALL_LIMIT,
  bagTotal,
  emptyBag,
  emptyCommodities,
  progressTrack,
  type Commodity,
  type CommodityBag,
  type DecreeCard,
  type Pending,
  type PlayerView,
  type ProgressArgs,
  type ProgressCard,
  type PublicPlayer,
  type Resource,
  type ResourceBag,
  type Seat,
} from '@kervan/shared';
import { useStore, type BuildMode } from '../store';
import { useNames, useT, useThemeDef } from '../hooks';
import type { Key } from '../i18n';
import * as eng from '../engineSafe';
import { BagView, ComIcon, CostView, GoodIcon, Ico, ResIcon, type IcoName } from '../ui/Icons';
import { GoodsPicker, ResourcePicker, Sheet, emptyGoods, goodsTotal, splitGoods, type Goods } from '../ui/common';
import { TRACK_COLOR } from '../themes';
import { TRACK_ICON } from './Knights';
import { progressName, trackName } from './logText';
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
  const rows: { kind: Extract<BuildMode, 'road' | 'ship' | 'outpost' | 'keep'>; spots: number; free?: boolean; points: number }[] = [
    { kind: 'road', spots: eng.roadEdges(view, me.seat).length, free, points: 0 },
    // sea: ships share the caravan's free pieces with roads
    ...(view.sea ? [{ kind: 'ship' as const, spots: eng.shipEdges(view, me.seat).length, free, points: 0 }] : []),
    { kind: 'outpost', spots: eng.outpostVertices(view, me.seat).length, points: 1 },
    { kind: 'keep', spots: upgrades, points: 2 },
  ];
  const ship = names.piece('ship');
  const kn = view.knights;
  const medicine = !!kn?.turnFx.medicine;
  const freeWalls = kn?.turnFx.freeWalls ?? 0;
  const wallLeft = WALL_LIMIT - eng.wallCount(view, me.seat);
  const wallReason = !kn
    ? null
    : wallLeft <= 0
      ? t('build.noPieces')
      : freeWalls === 0 && !RESOURCES.every((r) => (me.resources?.[r] ?? 0) >= (KNIGHTS_COSTS.wall[r] ?? 0))
        ? t('build.cantAfford')
        : eng.wallSpots(view, me.seat).length === 0
          ? t('build.noSpot')
          : null;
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
                <div className="list-cost">
                  {row.free ? (
                    <span className="chip">{t('build.free')}</span>
                  ) : row.kind === 'keep' && medicine ? (
                    <>
                      <BagView bag={KNIGHTS_COSTS.medicine} size={18} />
                      <span className="chip">{t('build.medicine')}</span>
                    </>
                  ) : (
                    <CostView item={row.kind} />
                  )}
                </div>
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
        {kn && (
          <div className={`list-row${wallReason ? ' dim' : ''}`}>
            <span className="piece-ico">
              <Ico name="wall" size={26} />
            </span>
            <div className="list-main">
              <b>{t('kn.wall')}</b>
              <small>
                <span>{t('build.wallD', { keep: names.piece('keep') })}</span>
                <span>{t('build.left', { n: wallLeft })}</span>
              </small>
              <div className="list-cost">
                {freeWalls > 0 ? <span className="chip">{t('kd.free', { n: freeWalls })}</span> : <BagView bag={KNIGHTS_COSTS.wall} size={18} />}
              </div>
              {wallReason && <small className="warn">{wallReason}</small>}
            </div>
            <button
              className="btn primary"
              disabled={!!wallReason}
              onClick={() => {
                setMode('wall');
                onClose();
              }}
            >
              {t('build.place')}
            </button>
          </div>
        )}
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
  type Good = Resource | Commodity;
  const [give, setGive] = useState<Good | null>(null);
  const [want, setWant] = useState<Good | null>(null);
  const bag = me.resources ?? emptyBag();
  // Wardens: commodities trade with the bank too (4:1, 3:1 harbour, 2:1 from trade level 3)
  const com: CommodityBag = view.knights?.commodities[me.seat] ?? emptyCommodities();
  const goods: Good[] = view.knights ? [...RESOURCES, ...COMMODITIES] : [...RESOURCES];
  const isRes = (g: Good): g is Resource => (RESOURCES as readonly string[]).includes(g);
  const have = (g: Good) => (isRes(g) ? bag[g] : com[g]);
  const rate = (g: Good) => eng.bankRate(view, me.seat, g);
  const ok = give !== null && want !== null && give !== want && have(give) >= rate(give);
  const after = ok ? addBag(addBag(bag, isRes(give!) ? { [give!]: rate(give!) } : {}, -1), isRes(want!) ? { [want!]: 1 } : {}) : undefined;
  return (
    <Sheet title={t('bank.title')} onClose={onClose}>
      <HandPreview bag={bag} after={after} />
      <NeedsStrip bag={after ?? bag} before={after && bag} />
      <p className="muted small">{t('bank.hint')}</p>
      <h3>{t('bank.give')}</h3>
      <div className="res-grid">
        {goods.map((r) => {
          const rt = rate(r);
          return (
            <button key={r} className={`res-opt${give === r ? ' on' : ''}`} disabled={have(r) < rt} onClick={() => { setGive(r); if (want === r) setWant(null); }}>
              <GoodIcon good={r} size={34} />
              <b>{rt}:1</b>
              <small>{names.good(r)}</small>
              <small>{t('bank.have', { n: have(r) })}</small>
            </button>
          );
        })}
      </div>
      <h3>{t('bank.want')}</h3>
      <div className="res-grid">
        {goods.map((r) => (
          <button key={r} className={`res-opt${want === r ? ' on' : ''}`} disabled={r === give} onClick={() => setWant(r)}>
            <GoodIcon good={r} size={34} />
            <b>+1</b>
            <small>{names.good(r)}</small>
          </button>
        ))}
      </div>
      <div className="sheet-foot">
        <span className="muted">
          {give && want ? t('bank.summary', { n: rate(give), give: names.good(give), want: names.good(want) }) : ''}
        </span>
        <button className="btn primary" disabled={!ok} onClick={() => ok && act({ type: 'bankTrade', give: give!, want: want! })}>
          {t('bank.do')}
        </button>
      </div>
    </Sheet>
  );
}

export function TradeDialog({ view, me, onClose }: Props) {
  const t = useT();
  const act = useStore((s) => s.act);
  const knights = !!view.knights;
  const [give, setGive] = useState<Goods>(emptyGoods());
  const [want, setWant] = useState<Goods>(emptyGoods());
  const bag = me.resources ?? emptyBag();
  const com: CommodityBag = view.knights?.commodities[me.seat] ?? emptyCommodities();
  const goods = [...RESOURCES, ...(knights ? COMMODITIES : [])];
  const overlap = goods.some((r) => give[r] > 0 && want[r] > 0);
  const ok = goodsTotal(give) > 0 && goodsTotal(want) > 0 && !overlap;
  const changed = goodsTotal(give) + goodsTotal(want) > 0;
  const after = changed ? addBag(addBag(bag, give, -1), want) : undefined;
  const resOnly = (g: Goods): ResourceBag => splitGoods(g).resources;
  return (
    <Sheet title={t('trade.title')} onClose={onClose} wide>
      <HandPreview bag={bag} after={after} />
      <NeedsStrip bag={after ?? bag} before={after && bag} />
      <div className="two-col">
        <div>
          <h3>{t('trade.give')}</h3>
          {knights ? (
            <GoodsPicker value={give} onChange={setGive} max={(g) => ((RESOURCES as readonly string[]).includes(g) ? bag[g as Resource] : com[g as Commodity])} />
          ) : (
            <ResourcePicker value={resOnly(give)} onChange={(b) => setGive({ ...give, ...b })} max={(r) => bag[r]} />
          )}
        </div>
        <div>
          <h3>{t('trade.want')}</h3>
          {knights ? (
            <GoodsPicker value={want} onChange={setWant} total={12} />
          ) : (
            <ResourcePicker value={resOnly(want)} onChange={(b) => setWant({ ...want, ...b })} total={12} />
          )}
        </div>
      </div>
      <div className="sheet-foot">
        <span className={overlap ? 'warn' : 'muted'}>{!ok ? t('trade.invalid') : ''}</span>
        <button
          className="btn primary"
          disabled={!ok}
          onClick={() => {
            act(knights ? { type: 'offerTrade', give, want } : { type: 'offerTrade', give: resOnly(give), want: resOnly(want) });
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
export function DiscardDialog({ me, need, commodities }: { me: PublicPlayer; need: number; commodities?: CommodityBag | null }) {
  const t = useT();
  const act = useStore((s) => s.act);
  const [pick, setPick] = useState<Goods>(emptyGoods());
  const [sent, setSent] = useState(false);
  const bag = me.resources ?? emptyBag();
  const com = commodities ?? null; // Wardens: commodities count towards the hand and may be thrown away
  const n = goodsTotal(pick);
  const res = splitGoods(pick).resources;
  useEffect(() => {
    // If the server rejects the discard the dialog stays open: let the player try again.
    if (!sent) return;
    const id = setTimeout(() => setSent(false), 4000);
    return () => clearTimeout(id);
  }, [sent]);
  const comTotal = com ? COMMODITIES.reduce((a, c) => a + com[c], 0) : 0;
  return (
    <Sheet title={t('discard.title')}>
      <p>{com ? t('discard.textKnights', { have: me.resourceCount + comTotal, n: need }) : t('discard.text', { have: me.resourceCount, n: need })}</p>
      <HandPreview bag={bag} after={n > 0 ? addBag(bag, res, -1) : undefined} />
      {com ? (
        <GoodsPicker value={pick} onChange={setPick} max={(g) => ((RESOURCES as readonly string[]).includes(g) ? bag[g as Resource] : com[g as Commodity])} total={need} />
      ) : (
        <ResourcePicker value={res} onChange={(b) => setPick({ ...pick, ...b })} max={(r) => bag[r]} total={need} />
      )}
      <NeedsStrip bag={addBag(bag, res, -1)} />
      <div className="sheet-foot">
        <span className={`pick-count${n === need ? ' done' : ''}`} aria-live="polite">
          {t('pick.count', { n, total: need })}
        </span>
        <button
          className="btn primary"
          disabled={n !== need || sent}
          onClick={() => {
            setSent(true);
            act(com ? { type: 'discard', ...splitGoods(pick) } : { type: 'discard', resources: res });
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

// ---------------------------------------------------------------- Muhafızlar (Wardens)

/** Vars every progress card text may use. */
function useCardVars() {
  const t = useT();
  const names = useNames();
  return {
    wall: t('kn.wall'),
    knight: t('kn.knight'),
    keep: names.piece('keep'),
    road: names.piece('road'),
    bandit: names.bandit,
    field: names.terrain('field'),
    mine: names.terrain('mine'),
    grain: names.res('grain'),
    ore: names.res('ore'),
  };
}

/** One progress card: track-coloured seal, name, effect; `children` are its buttons. */
export function ProgressCardView({ card, count, children, dim }: { card: ProgressCard; count?: number; children?: ReactNode; dim?: boolean }) {
  const t = useT();
  const vars = useCardVars();
  const track = progressTrack(card);
  return (
    <div className={`decree-c progress-c${dim ? ' fresh' : ''}`} style={{ ['--tc' as string]: TRACK_COLOR[track] }}>
      <div className="decree-head">
        <span className="seal" aria-hidden>
          <Ico name={TRACK_ICON[track]} size={16} />
        </span>
        <b>{progressName(t, card)}</b>
        {count !== undefined && count > 1 && <span className="count">×{count}</span>}
      </div>
      <p>{t(`pc.${card}.d` as Key, vars)}</p>
      {children}
    </div>
  );
}

type ArgKind = 'none' | 'dice' | 'board' | 'resource' | 'commodity' | 'good' | 'richer' | 'withKnights' | 'rival' | 'harbor';
const CARD_ARGS: Record<ProgressCard, ArgKind> = {
  alchemy: 'dice',
  inventor: 'board',
  crane: 'none',
  engineer: 'none',
  irrigation: 'none',
  medicine: 'none',
  mining: 'none',
  printing: 'none',
  roadwork: 'none',
  smith: 'none',
  harborTrade: 'harbor',
  masterMerchant: 'richer',
  merchant: 'board',
  merchantFleet: 'good',
  resourceMonopoly: 'resource',
  commodityMonopoly: 'commodity',
  judge: 'board',
  constitution: 'none',
  deserter: 'withKnights',
  envoy: 'board',
  intrigue: 'board',
  saboteur: 'none',
  spy: 'rival',
  commander: 'none',
  wedding: 'none',
};

/** Wardens board picks a card may need (also used by Game.tsx for the highlights). */
export function inventorHexes(view: PlayerView): number[] {
  return view.board.hexes.filter((h) => h.number !== null && ![2, 12, 6, 8].includes(h.number)).map((h) => h.id);
}
export function merchantHexes(view: PlayerView, seat: Seat): number[] {
  return view.board.hexes.filter((h) => h.terrain !== 'sea' && h.vertices.some((v) => view.buildings[v]?.owner === seat)).map((h) => h.id);
}
export function judgeHexes(view: PlayerView): number[] {
  return view.board.hexes.filter((h) => h.terrain !== 'sea' && h.id !== view.bandit).map((h) => h.id);
}
export function intrigueTargets(view: PlayerView, seat: Seat): number[] {
  const ks = view.knights?.knights ?? {};
  return Object.keys(ks)
    .map(Number)
    .filter((v) => ks[v].owner !== seat && view.board.vertices[v]?.edges.some((e) => view.roads[e] === seat));
}

/** The progress hand: play a card (with its argument picker), or put one back while over the hand limit. */
export function ProgressDialog({ view, me, onClose }: Props) {
  const t = useT();
  const names = useNames();
  const act = useStore((s) => s.act);
  const setMode = useStore((s) => s.setMode);
  const k = view.knights!;
  const hand = k.hands[me.seat] ?? [];
  const fx = k.turnFx;
  const [picking, setPicking] = useState<ProgressCard | null>(null);
  const myTurn = view.phase === 'main' && view.current === me.seat;
  const over = hand.length > PROGRESS_HAND_LIMIT;
  const rivals = view.players.filter((p) => p.seat !== me.seat);
  const myPoints = me.publicPoints;

  /** Why `card` cannot be played now, or null. */
  const reason = (card: ProgressCard): string | null => {
    if (!myTurn) return null; // the button is simply disabled off-turn
    if (card === 'alchemy') return view.step !== 'roll' ? t('pg.beforeRoll') : fx.fixedDice ? t('pg.beforeRoll') : null;
    if (view.step !== 'actions') return view.step === 'roll' ? t('pg.afterRoll') : ' ';
    if (card === 'crane' && fx.crane) return t('fx.crane');
    if (card === 'medicine' && fx.medicine) return t('fx.medicine', { keep: names.piece('keep'), ore: names.res('ore'), grain: names.res('grain') });
    if (card === 'judge' && k.attacks === 0) return t('pg.judgeWait');
    if (card === 'inventor' && inventorHexes(view).length < 2) return t('build.noSpot');
    if (card === 'merchant' && merchantHexes(view, me.seat).length === 0) return t('build.noSpot');
    if (card === 'intrigue' && intrigueTargets(view, me.seat).length === 0) return t('kd.none', { knight: t('kn.knight') });
    if (card === 'envoy' && eng.openRoads(view).length === 0) return t('build.noSpot');
    if (card === 'deserter' && !Object.values(k.knights).some((kn) => kn.owner !== me.seat)) return t('pg.noKnights', { knight: t('kn.knight') });
    if (card === 'masterMerchant' && !rivals.some((p) => p.publicPoints > myPoints)) return t('pg.noRicher');
    return null;
  };

  const play = (card: ProgressCard, args: ProgressArgs = {}) => {
    act({ type: 'playProgress', card, args });
    setPicking(null);
    onClose();
  };
  const start = (card: ProgressCard) => {
    const kind = CARD_ARGS[card];
    if (kind === 'none') return play(card);
    if (kind === 'board') {
      setMode(card as 'inventor' | 'merchant' | 'judge' | 'intrigue' | 'envoy');
      return onClose();
    }
    setPicking(card);
  };

  if (picking) return <ProgressArgsSheet view={view} me={me} card={picking} onBack={() => setPicking(null)} onPlay={(args) => play(picking, args)} />;

  const counts = new Map<ProgressCard, number>();
  for (const c of hand) counts.set(c, (counts.get(c) ?? 0) + 1);
  const vpCards = k.vp[me.seat]?.cards ?? 0;
  return (
    <Sheet title={t('pg.title')} onClose={onClose} wide>
      <div className="deck-row" aria-label={t('pg.decks')}>
        <small className="muted">{t('pg.decks')}</small>
        {TRACKS.map((tr) => (
          <span key={tr} className="deck-chip" style={{ ['--tc' as string]: TRACK_COLOR[tr] }}>
            <Ico name={TRACK_ICON[tr]} size={14} />
            {trackName(t, tr)} <b>{k.deckCounts[tr]}</b>
          </span>
        ))}
      </div>
      {vpCards > 0 && <p className="chip">{t('pg.vp', { n: vpCards })}</p>}
      {over && myTurn && <p className="warn-box">{t('pg.limit', { n: hand.length })}</p>}
      {hand.length === 0 && <p className="muted">{t('pg.none')}</p>}
      <div className="cards">
        {[...counts.entries()].map(([card, n]) => {
          const why = reason(card);
          return (
            <ProgressCardView key={card} card={card} count={n}>
              {why && why.trim() && <small className="warn">{why}</small>}
              <div className="pc-btns">
                {over && myTurn && view.step === 'actions' && (
                  <button className="btn small ghost" onClick={() => act({ type: 'resolve', choice: { card } })}>
                    {t('pg.drop')}
                  </button>
                )}
                <button className="btn small primary" disabled={!myTurn || !!why} onClick={() => start(card)}>
                  {CARD_ARGS[card] === 'board' ? t('pd.pickMap') : t('cards.play')}
                </button>
              </div>
            </ProgressCardView>
          );
        })}
      </div>
    </Sheet>
  );
}

/** Argument pickers for the cards that need a choice off the board. */
function ProgressArgsSheet({ view, me, card, onBack, onPlay }: { view: PlayerView; me: PublicPlayer; card: ProgressCard; onBack: () => void; onPlay: (a: ProgressArgs) => void }) {
  const t = useT();
  const names = useNames();
  const k = view.knights!;
  const kind = CARD_ARGS[card];
  const [dice, setDice] = useState<[number, number]>([3, 4]);
  const [good, setGood] = useState<Resource | Commodity | null>(null);
  const [seat, setSeat] = useState<Seat | null>(null);
  const [give, setGive] = useState<Partial<Record<Seat, Resource>>>({});
  const rivals = view.players.filter((p) => p.seat !== me.seat);
  const title = `${progressName(t, card)} — `;
  const foot = (ok: boolean, args: () => ProgressArgs, note?: ReactNode) => (
    <div className="sheet-foot">
      <span>{note}</span>
      <button className="btn primary" disabled={!ok} onClick={() => ok && onPlay(args())}>
        {t('cards.play')}
      </button>
    </div>
  );
  const goodOpts = (list: readonly (Resource | Commodity)[]) => (
    <div className="dice-opts" role="radiogroup">
      {list.map((g) => (
        <button key={g} role="radio" aria-checked={good === g} className={`dice-opt${good === g ? ' on' : ''}`} onClick={() => setGood(g)}>
          <span className="dice-opt-ico" aria-hidden>
            <GoodIcon good={g} size={30} />
          </span>
          <span className="dice-opt-text">
            <b>{names.good(g)}</b>
          </span>
        </button>
      ))}
    </div>
  );
  const seatOpts = (ok: (p: PublicPlayer) => string | null, sub: (p: PublicPlayer) => string) => (
    <div className="choice">
      {rivals.map((p) => {
        const why = ok(p);
        return (
          <button
            key={p.seat}
            className={`btn big victim${seat === p.seat ? ' on' : ''}`}
            aria-pressed={seat === p.seat}
            disabled={!!why}
            style={{ ['--pc' as string]: p.color }}
            onClick={() => setSeat(p.seat)}
          >
            <i className="pl-dot big" />
            <b>{p.name}</b>
            <small>{why ?? sub(p)}</small>
          </button>
        );
      })}
    </div>
  );

  if (kind === 'dice') {
    return (
      <Sheet title={title + t('pg.pickDice')} onClose={onBack}>
        {([0, 1] as const).map((d) => (
          <div key={d} className="de-row" role="group" aria-label={d === 0 ? t('pg.red') : t('pg.yellow')}>
            <span className={`de-label die-tag ${d === 0 ? 'red' : 'yellow'}`}>{d === 0 ? t('pg.red') : t('pg.yellow')}</span>
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <button key={n} className={`pipface small${dice[d] === n ? ' on' : ''}`} aria-pressed={dice[d] === n} onClick={() => setDice((x) => (d === 0 ? [n, x[1]] : [x[0], n]))}>
                {n}
              </button>
            ))}
          </div>
        ))}
        {foot(true, () => ({ dice }), <b className={dice[0] + dice[1] === 7 ? 'warn' : ''}>{t('entry.total')}: {dice[0] + dice[1]}</b>)}
      </Sheet>
    );
  }
  if (kind === 'resource' || kind === 'commodity' || kind === 'good') {
    const list = kind === 'resource' ? RESOURCES : kind === 'commodity' ? COMMODITIES : [...RESOURCES, ...COMMODITIES];
    const isRes = (g: Resource | Commodity) => (RESOURCES as readonly string[]).includes(g);
    return (
      <Sheet title={title + t(kind === 'resource' ? 'pg.pickRes' : kind === 'commodity' ? 'pg.pickCom' : 'pg.pickGood')} onClose={onBack}>
        {goodOpts(list)}
        {foot(good !== null, () => (kind === 'good' ? (isRes(good!) ? { resource: good as Resource } : { commodity: good as Commodity }) : kind === 'resource' ? { resource: good as Resource } : { commodity: good as Commodity }))}
      </Sheet>
    );
  }
  if (kind === 'richer' || kind === 'withKnights' || kind === 'rival') {
    const hasKnight = (p: PublicPlayer) => Object.values(k.knights).some((kn) => kn.owner === p.seat);
    const ok = (p: PublicPlayer): string | null =>
      kind === 'richer' ? (p.publicPoints > me.publicPoints ? null : t('pg.noRicher')) : kind === 'withKnights' ? (hasKnight(p) ? null : t('pg.noKnights', { knight: t('kn.knight') })) : null;
    const sub = (p: PublicPlayer) =>
      kind === 'rival'
        ? (k.handCounts[p.seat] ?? 0) > 0
          ? t('pg.cards', { n: k.handCounts[p.seat] ?? 0 })
          : t('pg.noHand')
        : kind === 'richer'
          ? `${t('pg.richer', { n: p.publicPoints })} · ${t('pg.goods', { n: p.resourceCount + (k.commodityCounts[p.seat] ?? 0) })}`
          : t('pg.richer', { n: p.publicPoints });
    return (
      <Sheet title={title + t('pg.pickSeat')} onClose={onBack}>
        {seatOpts(ok, sub)}
        {foot(seat !== null && !ok(view.players.find((p) => p.seat === seat)!), () => ({ seat: seat! }))}
      </Sheet>
    );
  }
  // harborTrade: one resource per rival; rivals without commodities give nothing back (their card share is lost)
  const bag = me.resources ?? emptyBag();
  const need = emptyBag();
  for (const p of rivals) {
    const r = give[p.seat];
    if (r && (k.commodityCounts[p.seat] ?? 0) > 0) need[r] += 1;
  }
  const affordable = RESOURCES.every((r) => bag[r] >= need[r]);
  const chosen = rivals.filter((p) => give[p.seat]);
  const allEmpty = chosen.length > 0 && chosen.every((p) => (k.commodityCounts[p.seat] ?? 0) === 0);
  return (
    <Sheet title={progressName(t, card)} onClose={onBack} wide>
      <p className="muted small">{t('pg.harborHint')}</p>
      <div className="harbor-rows">
        {rivals.map((p) => {
          const goods = k.commodityCounts[p.seat] ?? 0;
          return (
            <div key={p.seat} className="harbor-row" style={{ ['--pc' as string]: p.color }}>
              <span className="harbor-who">
                <i className="pl-dot" />
                <b>{p.name}</b>
                <small className={goods === 0 ? 'warn' : 'muted'}>{goods === 0 ? t('pg.noGoods') : t('pg.goods', { n: goods })}</small>
              </span>
              <span className="harbor-res" role="radiogroup" aria-label={p.name}>
                {RESOURCES.map((r) => (
                  <button
                    key={r}
                    role="radio"
                    aria-checked={give[p.seat] === r}
                    className={`res-chip${give[p.seat] === r ? ' on' : ''}`}
                    title={names.res(r)}
                    onClick={() => setGive((g) => ({ ...g, [p.seat]: g[p.seat] === r ? undefined : r }))}
                  >
                    <ResIcon res={r} size={26} />
                  </button>
                ))}
              </span>
            </div>
          );
        })}
      </div>
      {allEmpty && <p className="warn-box">{t('pg.allEmpty')}</p>}
      {!affordable && <p className="warn">{t('build.cantAfford')}</p>}
      {foot(chosen.length > 0 && affordable, () => {
        const g: Partial<Record<Seat, Resource>> = {};
        for (const p of chosen) g[p.seat] = give[p.seat];
        return { give: g };
      })}
    </Sheet>
  );
}

/** Which pending kinds are answered by a pick on the board. */
export const MAP_PENDING: ReadonlySet<Pending['kind']> = new Set(['loseCity', 'placeMetropolis', 'removeKnight', 'placeKnight', 'relocateKnight']);

/** Board spots for a map-picked pending decision (Game.tsx highlights the same list). */
export function pendingSpots(view: PlayerView, head: Pending): number[] {
  const seat = head.seat;
  switch (head.kind) {
    case 'loseCity':
    case 'placeMetropolis':
      return eng.plainCities(view, seat);
    case 'removeKnight':
      return Object.entries(view.knights?.knights ?? {})
        .filter(([, k]) => k.owner === seat)
        .map(([v]) => Number(v));
    case 'placeKnight':
      return eng.knightSpots(view, seat);
    case 'relocateKnight':
      return eng.connectedFree(view, seat, head.from);
    default:
      return [];
  }
}

/**
 * The window for every pending decision of yours. Closable (to look at the board); the Dock reopens it.
 * Map decisions explain themselves here and are answered by tapping a highlighted corner.
 */
export function PendingDialog({ view, me, head, onClose }: { view: PlayerView; me: PublicPlayer; head: Pending; onClose: () => void }) {
  const t = useT();
  const names = useNames();
  const act = useStore((s) => s.act);
  const k = view.knights!;
  const [res, setRes] = useState<Resource | null>(null);
  const [pick, setPick] = useState<Goods>(emptyGoods());
  const nameOf = (s: Seat) => view.players.find((p) => p.seat === s)?.name ?? '?';
  const resolve = (choice: unknown) => act({ type: 'resolve', choice: choice as never });
  const knight = t('kn.knight');
  const titleVars = { keep: names.piece('keep'), metropolis: names.metropolis, knight };
  const title = t(`pt.${head.kind}` as Key, titleVars);
  const textVars = {
    ...titleVars,
    outpost: names.piece('outpost'),
    barbarian: names.barbarian,
    track: head.kind === 'placeMetropolis' ? trackName(t, head.track) : '',
    name: 'from' in head ? nameOf(head.from) : 'to' in head ? nameOf(head.to) : head.kind === 'removeKnight' ? nameOf(head.for) : '',
    n: 'count' in head ? head.count : 0,
    level: head.kind === 'placeKnight' || head.kind === 'relocateKnight' ? t(`kn.level${head.level}` as Key) : '',
  };
  const text = t(`exp.pk.${head.kind}` as Key, textVars);
  const hand = k.hands[me.seat] ?? [];
  const sendGoods = () => resolve(splitGoods(pick));

  const body = (() => {
    switch (head.kind) {
      case 'discardProgress':
        return (
          <div className="cards">
            {hand.map((c, i) => (
              <ProgressCardView key={`${c}${i}`} card={c}>
                <button className="btn small primary" onClick={() => resolve({ card: c })}>
                  {t('pg.drop')}
                </button>
              </ProgressCardView>
            ))}
          </div>
        );
      case 'takeProgress': {
        const theirs = k.hands[head.from] ?? [];
        return (
          <>
            <h3>{t('pd.theirHand', { name: nameOf(head.from) })}</h3>
            <div className="cards">
              {theirs.map((c, i) => (
                <ProgressCardView key={`${c}${i}`} card={c}>
                  <button className="btn small primary" onClick={() => resolve({ card: c })}>
                    {t('pd.do')}
                  </button>
                </ProgressCardView>
              ))}
            </div>
          </>
        );
      }
      case 'pickDeck': {
        const allEmpty = TRACKS.every((tr) => k.deckCounts[tr] === 0);
        return (
          <div className="dice-opts" role="group">
            {TRACKS.map((tr) => (
              <button
                key={tr}
                className="dice-opt"
                style={{ ['--tc' as string]: TRACK_COLOR[tr] }}
                disabled={k.deckCounts[tr] === 0 && !allEmpty}
                onClick={() => resolve({ track: tr })}
              >
                <span className="dice-opt-ico track-ico" aria-hidden>
                  <Ico name={TRACK_ICON[tr]} size={20} />
                </span>
                <span className="dice-opt-text">
                  <b>{trackName(t, tr)}</b>
                  <small>{k.deckCounts[tr] > 0 ? t('pd.deckLeft', { n: k.deckCounts[tr] }) : t('pd.deckEmpty')}</small>
                </span>
              </button>
            ))}
          </div>
        );
      }
      case 'aqueduct':
        return (
          <>
            <div className="dice-opts" role="radiogroup">
              {RESOURCES.map((r) => (
                <button key={r} role="radio" aria-checked={res === r} className={`dice-opt${res === r ? ' on' : ''}`} onClick={() => setRes(r)}>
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
              <button className="btn primary" disabled={!res} onClick={() => res && resolve({ resource: res })}>
                {t('pd.do')}
              </button>
            </div>
          </>
        );
      case 'giveCommodity': {
        const mine = k.commodities[me.seat] ?? emptyCommodities();
        return (
          <div className="dice-opts" role="group">
            {COMMODITIES.map((c) => (
              <button key={c} className="dice-opt" disabled={mine[c] === 0} onClick={() => resolve({ commodity: c })}>
                <span className="dice-opt-ico" aria-hidden>
                  <ComIcon com={c} size={30} />
                </span>
                <span className="dice-opt-text">
                  <b>{names.com(c)}</b>
                  <small>{t('bank.have', { n: mine[c] })}</small>
                </span>
              </button>
            ))}
          </div>
        );
      }
      case 'takeFromHand':
      case 'giveCards':
      case 'halveHand': {
        // Master Merchant: the rival's hand (revealed to us); Wedding / Saboteur: our own
        const from = head.kind === 'takeFromHand' ? head.from : me.seat;
        const fromP = view.players.find((p) => p.seat === from);
        const resBag = fromP?.resources ?? emptyBag();
        const comBag = k.commodities[from] ?? emptyCommodities();
        const max = (g: Resource | Commodity) => ((RESOURCES as readonly string[]).includes(g) ? resBag[g as Resource] : comBag[g as Commodity]);
        const n = goodsTotal(pick);
        return (
          <>
            {head.kind === 'takeFromHand' && <h3>{t('pd.theirHand', { name: nameOf(from) })}</h3>}
            <GoodsPicker value={pick} onChange={setPick} max={max} total={head.count} />
            <div className="sheet-foot">
              <span className={`pick-count${n === head.count ? ' done' : ''}`} aria-live="polite">
                {t('pick.count', { n, total: head.count })}
              </span>
              <button className="btn primary" disabled={n !== head.count} onClick={sendGoods}>
                {t('pd.do')}
              </button>
            </div>
          </>
        );
      }
      default: {
        const spots = pendingSpots(view, head).length;
        return (
          <div className="sheet-foot">
            <span className="muted">{t('pd.spots', { n: spots })}</span>
            <button className="btn primary" onClick={onClose}>
              <Ico name="home" size={16} /> {t('pd.pickMap')}
            </button>
          </div>
        );
      }
    }
  })();

  return (
    <Sheet title={title} onClose={onClose} wide={head.kind === 'discardProgress' || head.kind === 'takeProgress'}>
      <p>{text}</p>
      {body}
    </Sheet>
  );
}
