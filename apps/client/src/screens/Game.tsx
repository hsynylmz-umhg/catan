import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { useT, useThemeDef } from '../hooks';
import * as eng from '../engineSafe';
import Board2D from '../board/Board2D';
import { NO_HIGHLIGHTS, webglAvailable, type Highlights, type PickKind } from '../board/types';
import { PlayersStrip } from '../hud/Players';
import { Dock, type DialogName } from '../hud/Dock';
import { SidePanel } from '../hud/SidePanel';
import {
  BankDialog,
  BuildDialog,
  CardsDialog,
  DiscardDialog,
  GoldDialog,
  MAP_PENDING,
  PendingDialog,
  ProgressDialog,
  StealDialog,
  TradeDialog,
  intrigueTargets,
  inventorHexes,
  judgeHexes,
  merchantHexes,
  pendingSpots,
} from '../hud/Dialogs';
import { ChartDialog, KnightDialog, KnightsBadge } from '../hud/Knights';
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
  const kn = view?.knights;
  // Wardens: the head decision of the pending queue, when it is ours
  const head = view && me && view.step === 'pending' && !paused ? kn?.pending[0] : undefined;
  const myHead = head && me && head.seat === me.seat ? head : undefined;
  const headSig = myHead ? JSON.stringify(myHead) : '';
  const [pendingClosed, setPendingClosed] = useState(false);
  useEffect(() => setPendingClosed(false), [headSig]);

  // Close action dialogs when the situation changes under them.
  const sig = view ? `${view.phase}|${view.current}|${view.step}|${view.rush?.banditStep ?? ''}` : '';
  useEffect(() => {
    setDialog((d) => (d === 'menu' || d === 'cards' || d === 'chart' ? d : null));
  }, [sig]);

  const highlights: Highlights = useMemo(() => {
    if (!view || !me) return NO_HIGHLIGHTS;
    // Wardens: a decision answered on the board (lose a city, place a metropolis or a knight, …)
    if (myHead) return MAP_PENDING.has(myHead.kind) ? { ...NO_HIGHLIGHTS, vertices: pendingSpots(view, myHead) } : NO_HIGHLIGHTS;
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
    if (mode === 'keep') return { ...NO_HIGHLIGHTS, vertices: eng.upgradeVertices(view, me.seat) };
    // ---- Wardens
    if (mode === 'knight') return { ...NO_HIGHLIGHTS, vertices: eng.knightSpots(view, me.seat) };
    if (mode === 'promote') return { ...NO_HIGHLIGHTS, vertices: eng.promotableKnights(view, me.seat) };
    if (mode === 'activate') return { ...NO_HIGHLIGHTS, vertices: eng.activatableKnights(view, me.seat) };
    if (mode === 'wall') return { ...NO_HIGHLIGHTS, vertices: eng.wallSpots(view, me.seat) };
    if (mode === 'knightAct') {
      const actors = eng.actingKnights(view, me.seat);
      if (moveFrom === null) return { ...NO_HIGHLIGHTS, vertices: actors };
      return {
        ...NO_HIGHLIGHTS,
        vertices: [...actors, ...eng.knightMoves(view, me.seat, moveFrom), ...eng.displaceTargets(view, me.seat, moveFrom)],
        hexes: eng.chaseHexes(view, me.seat, moveFrom),
        selectedVertex: moveFrom,
      };
    }
    if (mode === 'inventor') return { ...NO_HIGHLIGHTS, hexes: inventorHexes(view), selectedHex: moveFrom };
    if (mode === 'merchant') return { ...NO_HIGHLIGHTS, hexes: merchantHexes(view, me.seat) };
    if (mode === 'judge') return { ...NO_HIGHLIGHTS, hexes: judgeHexes(view) };
    if (mode === 'intrigue') return { ...NO_HIGHLIGHTS, vertices: intrigueTargets(view, me.seat) };
    if (mode === 'envoy') {
      if (moveFrom === null) return { ...NO_HIGHLIGHTS, edges: eng.openRoads(view) };
      // an own road was lifted: where it may go again (with the old spot free)
      const roads = { ...view.roads };
      delete roads[moveFrom];
      return { ...NO_HIGHLIGHTS, edges: [moveFrom, ...eng.roadEdges({ ...view, roads }, me.seat).filter((e) => e !== moveFrom)], selected: moveFrom };
    }
    return NO_HIGHLIGHTS;
  }, [view, me, myTurn, mode, rush, moverNow, sea, moveFrom, myHead]);

  /** Wardens picks; true when handled. */
  const knightsPick = (kind: PickKind, id: number): boolean => {
    if (!view || !me || !view.knights) return false;
    if (myHead) {
      if (kind === 'vertex' && MAP_PENDING.has(myHead.kind)) act({ type: 'resolve', choice: { vertex: id } });
      return true;
    }
    if (!myTurn || view.step !== 'actions') return false;
    const done = () => setMode(null);
    switch (mode) {
      case 'knight':
        act({ type: 'buildKnight', vertex: id });
        done();
        return true;
      case 'promote':
        act({ type: 'promoteKnight', vertex: id });
        done();
        return true;
      case 'activate':
        act({ type: 'activateKnight', vertex: id });
        done();
        return true;
      case 'wall':
        act({ type: 'buildWall', vertex: id });
        done();
        return true;
      case 'knightAct': {
        const actors = eng.actingKnights(view, me.seat);
        if (kind === 'vertex' && (moveFrom === null || actors.includes(id))) {
          setMoveFrom(id === moveFrom ? null : id);
          return true;
        }
        if (moveFrom === null) return true;
        if (kind === 'hex') act({ type: 'chaseBandit', from: moveFrom, hex: id });
        else if (eng.displaceTargets(view, me.seat, moveFrom).includes(id)) act({ type: 'displaceKnight', from: moveFrom, target: id });
        else act({ type: 'moveKnight', from: moveFrom, to: id });
        done();
        return true;
      }
      case 'inventor':
        if (kind !== 'hex') return true;
        if (moveFrom === null || moveFrom === id) {
          setMoveFrom(moveFrom === id ? null : id);
          return true;
        }
        act({ type: 'playProgress', card: 'inventor', args: { hexes: [moveFrom, id] } });
        done();
        return true;
      case 'merchant':
      case 'judge':
        act({ type: 'playProgress', card: mode, args: { hex: id } });
        done();
        return true;
      case 'intrigue':
        act({ type: 'playProgress', card: 'intrigue', args: { vertex: id } });
        done();
        return true;
      case 'envoy': {
        if (kind !== 'edge') return true;
        if (moveFrom === null) {
          // a rival's road just goes; an own road may be put down again elsewhere
          if (view.roads[id] === me.seat) setMoveFrom(id);
          else {
            act({ type: 'playProgress', card: 'envoy', args: { edge: id } });
            done();
          }
          return true;
        }
        if (id === moveFrom) {
          setMoveFrom(null);
          return true;
        }
        act({ type: 'playProgress', card: 'envoy', args: { edge: moveFrom, to: id } });
        done();
        return true;
      }
      default:
        return false;
    }
  };

  const onPick = useCallback(
    (kind: PickKind, id: number) => {
      if (!view || !me) return;
      if (knightsPick(kind, id)) return;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [view, me, myTurn, moverNow, rush, sea, mode, moveFrom, act, setMode, setMoveFrom, myHead],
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
        {kn && <KnightsBadge view={view} onOpen={() => setDialog('chart')} />}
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

      <Dock view={view} me={me} room={room} paused={!!paused} open={setDialog} pendingClosed={pendingClosed} openPending={() => setPendingClosed(false)} />
      <SidePanel />

      {me && myTurn && !rush && view.phase === 'main' && view.step === 'steal' && <StealDialog view={view} />}
      {me && moverNow && view.step === 'running' && view.rush!.banditStep === 'steal' && <StealDialog view={view} />}
      {me && dialog === 'build' && myTurn && <BuildDialog view={view} me={me} onClose={() => setDialog(null)} />}
      {me && dialog === 'cards' && <CardsDialog view={view} me={me} canAct={myTurn} onClose={() => setDialog(null)} />}
      {me && dialog === 'bank' && myTurn && <BankDialog view={view} me={me} onClose={() => setDialog(null)} />}
      {me && dialog === 'trade' && myTurn && <TradeDialog view={view} me={me} onClose={() => setDialog(null)} />}
      {me && myGold > 0 && !paused && <GoldDialog key={`g${view.turn}-${view.dice?.join('')}`} me={me} need={myGold} />}
      {me && myDiscard > 0 && !paused && <DiscardDialog key={`d${view.turn}-${view.rush?.rolls ?? 0}`} me={me} need={myDiscard} commodities={kn?.commodities[me.seat]} />}
      {me && kn && dialog === 'progress' && <ProgressDialog view={view} me={me} onClose={() => setDialog(null)} />}
      {me && kn && dialog === 'knight' && myTurn && <KnightDialog view={view} me={me} onClose={() => setDialog(null)} />}
      {kn && dialog === 'chart' && <ChartDialog view={view} me={me} onClose={() => setDialog(null)} />}
      {me && myHead && !pendingClosed && <PendingDialog key={headSig} view={view} me={me} head={myHead} onClose={() => setPendingClosed(true)} />}
      {dialog === 'menu' && <MenuDialog view={view} room={room} isHost={isHost} onClose={() => setDialog(null)} />}

      {paused && room && !finished && <PausedOverlay room={room} isHost={isHost} />}
      {finished && !hideFinished && <FinishedOverlay view={view} onHide={() => setHideFinished(true)} />}
    </div>
  );
}
