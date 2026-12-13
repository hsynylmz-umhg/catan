import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { useT, useThemeDef } from '../hooks';
import * as eng from '../engineSafe';
import Board2D from '../board/Board2D';
import { NO_HIGHLIGHTS, webglAvailable, type Highlights, type PickKind } from '../board/types';
import { PlayersStrip } from '../hud/Players';
import { Dock, type DialogName } from '../hud/Dock';
import { SidePanel } from '../hud/SidePanel';
import { BankDialog, BuildDialog, CardsDialog, DiscardDialog, GoldDialog, StealDialog, TradeDialog } from '../hud/Dialogs';
import { FinishedOverlay, MenuDialog, PausedOverlay } from '../hud/Menu';
import { Ico } from '../ui/Icons';
import { discardDebt, freeRoadsOf, isRush } from '../rush';

const Board3D = lazy(() => import('../board/Board3D'));

export function Game() {
  const t = useT();
  const theme = useThemeDef();
  const view = useStore((s) => s.view);
  const room = useStore((s) => s.room);
  const mode = useStore((s) => s.mode);
  const setMode = useStore((s) => s.setMode);
  const moveFrom = useStore((s) => s.moveFrom);
  const setMoveFrom = useStore((s) => s.setMoveFrom);
  const act = useStore((s) => s.act);
  const lastBuilt = useStore((s) => s.lastBuilt);
  const boardMode = useStore((s) => s.settings.boardMode);
  const muted = useStore((s) => s.settings.muted);
  const setSetting = useStore((s) => s.setSetting);
  const pushToast = useStore((s) => s.pushToast);
  const setPanel = useStore((s) => s.setPanel);
  const unread = useStore((s) => s.unreadChat);
  const unreadLog = useStore((s) => s.unreadLog);

  const [dialog, setDialog] = useState<DialogName>(null);
  const [no3d, setNo3d] = useState(() => !webglAvailable());
  const [hideFinished, setHideFinished] = useState(false);

  const fail3d = useCallback(() => {
    setNo3d(true);
    pushToast({ kind: 'info', key: 'board.no3d' });
  }, [pushToast]);

  const me = view && view.you !== null ? view.players.find((p) => p.seat === view.you) ?? null : null;
  const paused = room?.status === 'paused';
  const finished = view?.phase === 'finished';
  const rush = !!view && isRush(view);
  // RUSH has no turns: a seat may act whenever the game is running (not paused, no discard lock; debtors may only discard).
  const myTurn = !!view && !!me && !finished && !paused && (rush ? view.step === 'running' : view.current === me.seat);
  const moverNow = !!view && !!me && rush && view.rush!.banditMover === me.seat && !paused;
  const isHost = !!room && !!me && room.hostSeat === me.seat;
  const tabletop = room?.config.dice === 'tabletop';
  const myDiscard = view && me ? discardDebt(view, me.seat) : 0;
  const sea = !!view?.sea;
  const myGold = view && me && view.phase === 'main' && view.step === 'goldPick' ? view.sea?.goldPicks[me.seat] ?? 0 : 0;

  // Close action dialogs when the situation changes under them.
  const sig = view ? `${view.phase}|${view.current}|${view.step}|${view.rush?.banditStep ?? ''}` : '';
  useEffect(() => {
    setDialog((d) => (d === 'menu' || d === 'cards' ? d : null));
  }, [sig]);

  const highlights: Highlights = useMemo(() => {
    if (!view || !me) return NO_HIGHLIGHTS;
    if (rush) {
      if (moverNow && view.step === 'running' && view.rush!.banditStep === 'moveBandit') return { ...NO_HIGHLIGHTS, hexes: eng.banditHexes(view) };
      if (!myTurn || view.step !== 'running' || !mode) return NO_HIGHLIGHTS;
    } else if (!myTurn) return NO_HIGHLIGHTS;
    if (view.phase === 'setup') {
      if (view.setup?.expecting !== 'road') return { ...NO_HIGHLIGHTS, vertices: eng.outpostVertices(view, me.seat) };
      // sea: a ship may replace the setup road (the Dock switches between the two)
      const roads = eng.roadEdges(view, me.seat);
      return { ...NO_HIGHLIGHTS, edges: sea && (mode === 'ship' || roads.length === 0) ? eng.shipEdges(view, me.seat) : roads };
    }
    if (!rush) {
      if (view.step === 'moveBandit') return { ...NO_HIGHLIGHTS, hexes: eng.banditHexes(view) };
      if (view.step !== 'actions' || !mode) return NO_HIGHLIGHTS;
    }
    if (mode === 'road') return { ...NO_HIGHLIGHTS, edges: eng.roadEdges(view, me.seat) };
    if (mode === 'ship') return { ...NO_HIGHLIGHTS, edges: eng.shipEdges(view, me.seat) };
    if (mode === 'moveShip') {
      if (moveFrom === null) return { ...NO_HIGHLIGHTS, edges: eng.movableShips(view, me.seat) };
      // lifted ship (white ring, tap = put back), the other movable ships (tap = switch) and where it may go
      return { ...NO_HIGHLIGHTS, edges: [...eng.movableShips(view, me.seat), ...eng.shipTargets(view, me.seat, moveFrom)], selected: moveFrom };
    }
    if (mode === 'outpost') return { ...NO_HIGHLIGHTS, vertices: eng.outpostVertices(view, me.seat) };
    return { ...NO_HIGHLIGHTS, vertices: eng.upgradeVertices(view, me.seat) };
  }, [view, me, myTurn, mode, rush, moverNow, sea, moveFrom]);

  const onPick = useCallback(
    (kind: PickKind, id: number) => {
      if (!view || !me) return;
      if (kind === 'hex') return (moverNow && view.step === 'running' && view.rush!.banditStep === 'moveBandit') || (!rush && myTurn) ? act({ type: 'moveBandit', hex: id }) : undefined;
      if (!myTurn) return;
      if (kind === 'edge') {
        if (mode === 'moveShip') {
          // first pick lifts a ship, the second puts it down
          if (moveFrom === null) return setMoveFrom(id);
          if (id === moveFrom) return setMoveFrom(null);
          if (eng.movableShips(view, me.seat).includes(id)) return setMoveFrom(id);
          act({ type: 'moveShip', from: moveFrom, to: id });
          return setMode(null);
        }
        const ship =
          sea &&
          (view.phase === 'setup' ? mode === 'ship' || !eng.roadEdges(view, me.seat).includes(id) : mode === 'ship');
        act(ship ? { type: 'buildShip', edge: id } : { type: 'buildRoad', edge: id });
        // setup: the ship/road choice does not carry over to the next placement (snake end places twice in a row)
        if (view.phase === 'setup' || (view.phase === 'main' && freeRoadsOf(view, me.seat) <= 1)) setMode(null);
        return;
      }
      if (view.phase === 'setup' || mode === 'outpost') act({ type: 'buildOutpost', vertex: id });
      else if (mode === 'keep') act({ type: 'upgrade', vertex: id, to: 'keep' });
      if (view.phase === 'main') setMode(null);
    },
    [view, me, myTurn, moverNow, rush, sea, mode, moveFrom, act, setMode, setMoveFrom],
  );

  if (!view) {
    return (
      <div className="center-screen">
        <span className="spinner" /> {t('common.loading')}
      </div>
    );
  }

  const use3d = boardMode === '3d' && !no3d;
  const boardProps = { view, theme, highlights, onPick, lastBuilt };

  return (
    <div className={`game${myTurn ? ' mine' : ''}`}>
      <header className="top">
        <PlayersStrip view={view} room={room} />
      </header>

      <main className="board-wrap">
        {use3d ? (
          <Suspense fallback={<div className="board-loading"><span className="spinner" aria-hidden /></div>}>
            <Board3D {...boardProps} onFail={fail3d} />
          </Suspense>
        ) : (
          <Board2D {...boardProps} />
        )}
        {sea && (
          <span className="mode-badge sea-badge">
            <Ico name="ship" size={14} />
            {t('sea.badge')}
          </span>
        )}
        {rush && (
          <span className="mode-badge rush-badge">
            <Ico name="dice" size={14} />
            {t('rush.badge')}
          </span>
        )}
        {tabletop && (
          <span className="mode-badge" title={t('dice.tabletopHint')}>
            <Ico name="dice" size={14} />
            {t('dice.tabletop')}
            <span className="sr-only">{t('dice.tabletopHint')}</span>
          </span>
        )}
        <div className="board-tools">
          <button className="tool" onClick={() => setDialog('menu')} aria-label={t('menu.title')}>
            <Ico name="menu" />
          </button>
          <button
            className="tool"
            disabled={no3d}
            onClick={() => setSetting('boardMode', boardMode === '3d' ? '2d' : '3d')}
            aria-label={use3d ? t('menu.board2d') : t('menu.board3d')}
          >
            <Ico name={use3d ? 'flat' : 'cube'} />
            <small>{use3d ? '2D' : '3D'}</small>
          </button>
          <button className="tool" onClick={() => setSetting('muted', !muted)} aria-label={t('menu.sound')}>
            <Ico name={muted ? 'soundOff' : 'soundOn'} />
          </button>
          <button className="tool only-narrow" onClick={() => setPanel(true)} aria-label={t('panel.chat')}>
            <Ico name="chat" />
            {unread > 0 ? <span className="badge-n">{unread}</span> : unreadLog > 0 ? <span className="dot" /> : null}
          </button>
        </div>
        {finished && hideFinished && (
          <button className="btn primary show-scores" onClick={() => setHideFinished(false)}>
            {t('fin.showScores')}
          </button>
        )}
      </main>

      <Dock view={view} me={me} room={room} paused={!!paused} open={setDialog} />
      <SidePanel />

      {me && myTurn && !rush && view.phase === 'main' && view.step === 'steal' && <StealDialog view={view} />}
      {me && moverNow && view.step === 'running' && view.rush!.banditStep === 'steal' && <StealDialog view={view} />}
      {me && dialog === 'build' && myTurn && <BuildDialog view={view} me={me} onClose={() => setDialog(null)} />}
      {me && dialog === 'cards' && <CardsDialog view={view} me={me} canAct={myTurn} onClose={() => setDialog(null)} />}
      {me && dialog === 'bank' && myTurn && <BankDialog view={view} me={me} onClose={() => setDialog(null)} />}
      {me && dialog === 'trade' && myTurn && <TradeDialog view={view} me={me} onClose={() => setDialog(null)} />}
      {me && myGold > 0 && !paused && <GoldDialog key={`g${view.turn}-${view.dice?.join('')}`} me={me} need={myGold} />}
      {me && myDiscard > 0 && !paused && <DiscardDialog key={`d${view.turn}-${view.rush?.rolls ?? 0}`} me={me} need={myDiscard} />}
      {dialog === 'menu' && <MenuDialog view={view} room={room} isHost={isHost} onClose={() => setDialog(null)} />}

      {paused && room && !finished && <PausedOverlay room={room} isHost={isHost} />}
      {finished && !hideFinished && <FinishedOverlay view={view} onHide={() => setHideFinished(true)} />}
    </div>
  );
}
