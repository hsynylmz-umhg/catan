import { COSTS, KNIGHTS_COSTS, RESOURCES, emptyBag, type Buyable, type PlayerView, type PublicPlayer, type ResourceBag } from '@kervan/shared';
import { useNames, useT, useThemeDef } from '../hooks';
import { Ico } from '../ui/Icons';
import { PieceIcon } from '../ui/Pieces';
import { freeRoadsOf } from '../rush';
import * as eng from '../engineSafe';
import { addBag } from './HandBar';
import { bagText } from './logText';
import { type Draft, missingFor } from './tradeDraft';

/** PC keys for the tiles, left to right along the top letter row (the "More" tile takes the next one). */
export const TILE_KEYS = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU'];
const keyHint = (i: number) => (
  <kbd className="bt-key" aria-hidden>
    {TILE_KEYS[i]?.slice(3)}
  </kbd>
);

export type TileState = 'ready' | 'missing' | 'noPieces' | 'noSpot' | 'noDeck';
export interface Tile {
  kind: Buyable;
  state: TileState;
  /** What it costs now (Wardens Medicine makes a keep cheaper). */
  cost: Partial<ResourceBag>;
  missing: Partial<ResourceBag>;
  /** Free caravan roads / ships. */
  free: boolean;
}

/** The purchases waiting in the dock, checked in the same order as the build sheet: pieces, resources, a legal spot. */
export function buildTiles(view: PlayerView, me: PublicPlayer): Tile[] {
  const bag = me.resources ?? emptyBag();
  const freeRoads = freeRoadsOf(view, me.seat) > 0;
  const medicine = !!view.knights?.turnFx.medicine;
  const kinds: Buyable[] = ['road', ...(view.sea ? (['ship'] as const) : []), 'outpost', 'keep', ...(view.knights ? [] : (['card'] as const))];
  return kinds.map((kind) => {
    const cost = kind === 'keep' && medicine ? KNIGHTS_COSTS.medicine : COSTS[kind];
    const free = freeRoads && (kind === 'road' || kind === 'ship');
    const afford = free || eng.canAfford(view, me.seat, kind);
    let state: TileState;
    if (kind === 'card') state = view.deckCount === 0 ? 'noDeck' : afford ? 'ready' : 'missing';
    else {
      const left = kind === 'ship' ? eng.shipsLeft(view, me.seat) : me.piecesLeft[kind];
      const spots =
        kind === 'road' ? eng.roadEdges(view, me.seat) : kind === 'ship' ? eng.shipEdges(view, me.seat) : kind === 'outpost' ? eng.outpostVertices(view, me.seat) : eng.upgradeVertices(view, me.seat);
      state = left <= 0 ? 'noPieces' : !afford ? 'missing' : spots.length === 0 ? 'noSpot' : 'ready';
    }
    return { kind, state, cost, free, missing: state === 'missing' ? missingFor(bag, kind, cost) : {} };
  });
}

/** A cost as small coloured pips, one per card (keeps six tiles side by side on a phone). */
function CostPips({ cost }: { cost: Partial<ResourceBag> }) {
  return (
    <span className="pips" aria-hidden>
      {RESOURCES.flatMap((r) => Array.from({ length: cost[r] ?? 0 }, (_, i) => <i key={`${r}${i}`} style={{ ['--rc' as string]: `var(--res-${r})` }} />))}
    </span>
  );
}

const covers = (bag: ResourceBag, cost: Partial<ResourceBag>) => RESOURCES.every((r) => bag[r] >= (cost[r] ?? 0));

/**
 * Build tiles in the dock: a ready tile places (or buys a decree), a tile short of cards opens the trade panel
 * wanting exactly what it lacks (tap again to close). While a trade is drafted they show whether it would cover them.
 */
export function BuildTiles({
  view,
  me,
  tiles,
  draft,
  onTap,
  onMore,
  peek = false,
}: {
  view: PlayerView;
  me: PublicPlayer;
  tiles: Tile[];
  draft: Draft | null;
  onTap?: (t: Tile) => void;
  onMore?: () => void;
  /** Shown only for reference (a gold pick is under way): nothing can be tapped. */
  peek?: boolean;
}) {
  const t = useT();
  const names = useNames();
  const theme = useThemeDef();
  const bag = me.resources ?? emptyBag();
  const after = draft ? addBag(addBag(bag, draft.give, -1), draft.want) : null;
  return (
    <div className={`build-tiles${onMore ? ' more' : ''}${peek ? ' peek' : ''}`} role="group" aria-label={t('build.title')}>
      {tiles.map((tile, i) => {
        const label = tile.kind === 'card' ? names.decree : names.piece(tile.kind);
        const withTrade = tile.state === 'missing' && !!after && covers(after, tile.cost);
        // the drafted trade would spend what this ready purchase needs
        const lost = tile.state === 'ready' && !tile.free && !!after && !covers(after, tile.cost);
        const line = lost
          ? t('bt.lostTrade')
          : tile.state === 'ready'
            ? t(tile.kind === 'card' ? 'bt.buyable' : 'bt.ready')
            : withTrade
              ? t('bt.withTrade')
              : tile.state === 'missing'
                ? t('need.missing', { list: bagText(tile.missing, names) })
                : t(tile.state === 'noDeck' ? 'bt.noDeck' : tile.state === 'noPieces' ? 'build.noPieces' : 'build.noSpot');
        const off = tile.state !== 'ready' && tile.state !== 'missing';
        return (
          <button
            key={tile.kind}
            className={`bt bt-${tile.state}${withTrade ? ' bt-trade' : ''}${lost ? ' bt-lost' : ''}${draft?.fromBuild === tile.kind ? ' on' : ''}`}
            disabled={off || peek}
            aria-pressed={draft?.fromBuild === tile.kind}
            aria-label={`${label} (${tile.free ? t('build.free') : bagText(tile.cost, names)}): ${line}`}
            onClick={() => onTap?.(tile)}
          >
            {keyHint(i)}
            <span className="bt-ico" aria-hidden>
              {tile.kind === 'card' ? <Ico name="scroll" size={22} /> : <PieceIcon kind={tile.kind} color={me.color} gold={theme.ui.gold} theme={theme.id} size={28} />}
            </span>
            <b className="bt-name">{label}</b>
            <span className="bt-cost" aria-hidden>
              {tile.free ? <span className="chip">{t('build.free')}</span> : <CostPips cost={tile.cost} />}
            </span>
            <small className="bt-line" aria-hidden>
              {line}
            </small>
          </button>
        );
      })}
      {onMore && (
        <button className="bt bt-more" onClick={onMore}>
          {keyHint(tiles.length)}
          <span className="bt-ico" aria-hidden>
            <Ico name={view.knights ? 'wall' : 'ship'} size={22} />
          </span>
          <b className="bt-name">{t('bt.more')}</b>
          <small className="bt-line">{[view.knights && t('kn.wall'), view.sea && t('build.moveShip', { ship: names.piece('ship') })].filter(Boolean).join(' · ')}</small>
        </button>
      )}
    </div>
  );
}
