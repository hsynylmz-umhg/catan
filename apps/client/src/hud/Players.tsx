import { TRACKS, type PlayerView, type RoomInfo } from '@kervan/shared';
import * as eng from '../engineSafe';
import { trackName } from './logText';
import { useNames, useT } from '../hooks';
import { Ico } from '../ui/Icons';
import { isRush, useCountdown } from '../rush';
import { useStore } from '../store';

/** One heraldic banner per player: colour pennant, name, points medallion, counts. */
export function PlayersStrip({ view, room }: { view: PlayerView; room: RoomInfo | null }) {
  const t = useT();
  const names = useNames();
  const rush = isRush(view) ? view.rush! : null;
  const left = useCountdown(useStore((s) => s.rushClock?.banditDeadline));
  const shakeSeat = useStore((s) => s.shakeSeat);
  return (
    <div className="players" role="list">
      {view.players.map((p) => {
        const me = p.seat === view.you;
        const member = room?.members.find((m) => m.seat === p.seat);
        const connected = member?.connected ?? true;
        const turn = !rush && view.phase !== 'finished' && view.current === p.seat;
        const next = rush?.banditNext === p.seat;
        const mover = rush?.banditMover === p.seat;
        const owes = rush && view.step === 'discard' ? view.discards?.[p.seat] ?? 0 : 0;
        const points = p.totalPoints ?? p.publicPoints;
        const hidden = me && p.totalPoints !== null && p.totalPoints !== p.publicPoints;
        return (
          <div
            key={p.seat}
            role="listitem"
            aria-current={turn ? 'true' : undefined}
            className={`pl${turn ? ' turn' : ''}${mover ? ' mover' : ''}${owes > 0 ? ' owes' : ''}${me ? ' me' : ''}${connected ? '' : ' offline'}`}
            style={{ ['--pc' as string]: p.color }}
            tabIndex={0}
            title={t('pl.shake')}
            onClick={() => shakeSeat(p.seat)}
            onKeyDown={(e) => e.key === 'Enter' && shakeSeat(p.seat)}
          >
            <span className="pl-flag" aria-hidden />
            <div className="pl-body">
              <div className="pl-top">
                <span className="pl-name">{p.name}</span>
                {me && <span className="tag">{t('common.you')}</span>}
                {member?.bot && <span className="tag info">{t('common.bot')}</span>}
                {(next || mover) && (
                  <span
                    className={`bandit-mark${mover ? ' now' : ''}`}
                    title={mover ? t('rush.banditNow', { bandit: names.bandit, n: Math.ceil(left ?? 0) }) : t('rush.banditNext', { bandit: names.bandit })}
                  >
                    <Ico name="bandit" size={15} />
                    {mover && left !== null && <b>{Math.ceil(left)}</b>}
                    <span className="sr-only">{mover ? t('rush.banditNow', { bandit: names.bandit, n: Math.ceil(left ?? 0) }) : t('rush.banditNext', { bandit: names.bandit })}</span>
                  </span>
                )}
                {!connected && <span className="sr-only">{t('pl.offline')}</span>}
              </div>
              <div className="pl-stats">
                <span title={t('pl.resources')}>
                  <Ico name="hand" size={13} />
                  {p.resourceCount}
                </span>
                {view.knights ? (
                  <>
                    <span title={t('pl.commodities')}>
                      <Ico name="trade" size={13} />
                      {view.knights.commodityCounts[p.seat] ?? 0}
                    </span>
                    <span title={t('pl.progress')}>
                      <Ico name="scroll" size={13} />
                      {view.knights.handCounts[p.seat] ?? 0}
                    </span>
                    <span title={t('pl.defense', { knight: t('kn.knight') })}>
                      <Ico name="knight" size={13} />
                      {eng.defenceOf(view, p.seat)}
                    </span>
                    {TRACKS.filter((tr) => eng.metropolisOwner(view, tr) === p.seat).map((tr) => (
                      <span key={tr} className="pl-bonus" title={t('pl.metro', { metropolis: names.metropolis, track: trackName(t, tr) })}>
                        <Ico name="crown" size={13} />+2
                      </span>
                    ))}
                    {view.knights.merchant?.owner === p.seat && (
                      <span className="pl-bonus" title={t('kn.merchant')}>
                        <Ico name="bank" size={13} />+1
                      </span>
                    )}
                    {(view.knights.vp[p.seat]?.cards ?? 0) > 0 && (
                      <span className="pl-bonus" title={t('pg.vp', { n: view.knights.vp[p.seat].cards })}>
                        <Ico name="star" size={13} />+{view.knights.vp[p.seat].cards}
                      </span>
                    )}
                    {(view.knights.vp[p.seat]?.saviour ?? 0) > 0 && (
                      <span className="pl-bonus" title={t('pl.saviour')}>
                        <Ico name="shield" size={13} />+{view.knights.vp[p.seat].saviour}
                      </span>
                    )}
                  </>
                ) : (
                  <span title={t('pl.cards')}>
                    <Ico name="scroll" size={13} />
                    {p.cardCount}
                  </span>
                )}
                {p.raidersPlayed > 0 && (
                  <span title={t('pl.raiders', { card: names.card('raider') })}>
                    <Ico name="swords" size={13} />
                    {p.raidersPlayed}
                  </span>
                )}
                {owes > 0 && (
                  <span className="pl-owes" title={t('rush.discarding', { n: owes })}>
                    −{owes}
                  </span>
                )}
                {(view.sea?.islandBonus[p.seat]?.length ?? 0) > 0 && (
                  <span className="pl-bonus" title={t('pl.islands', { n: view.sea!.islandBonus[p.seat].length, p: 2 * view.sea!.islandBonus[p.seat].length })}>
                    <Ico name="island" size={13} />+{2 * view.sea!.islandBonus[p.seat].length}
                  </span>
                )}
                {view.longestRoute.owner === p.seat && (
                  <span className="pl-bonus" title={t('bonus.longestRoute')}>
                    <Ico name="route" size={13} />+2
                  </span>
                )}
                {view.strongestGuard.owner === p.seat && (
                  <span className="pl-bonus" title={t('bonus.strongestGuard')}>
                    <Ico name="shield" size={13} />+2
                  </span>
                )}
              </div>
            </div>
            <span className="medal" title={hidden ? t('pl.pointsHidden', { n: p.publicPoints }) : t('pl.points')}>
              {points}
            </span>
          </div>
        );
      })}
    </div>
  );
}
