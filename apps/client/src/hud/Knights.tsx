// Muhafızlar (Wardens) HUD: the improvement chart (three tracks × five levels with their gates), the invasion track,
// metropolis holders, the knight actions sheet and the small pieces the Dock shows (event die, commodity row).
import { useEffect, useRef, useState } from 'react';
import {
  BARBARIAN_TRACK,
  COMMODITIES,
  KNIGHTS_COSTS,
  KNIGHTS_PER_LEVEL,
  MAX_LEVEL,
  RESOURCES,
  TRACKS,
  TRACK_COMMODITY,
  type Commodity,
  type EventFace,
  type PlayerView,
  type PublicPlayer,
  type Track,
} from '@kervan/shared';
import { useStore, type KnightsMode } from '../store';
import { useNames, useT, useThemeDef } from '../hooks';
import type { Key } from '../i18n';
import { TRACK_COLOR } from '../themes';
import * as eng from '../engineSafe';
import { BagView, ComEmblem, ComIcon, Ico, type IcoName } from '../ui/Icons';
import { Sheet } from '../ui/common';
import { BarbarianShape, KnightShape } from '../ui/Pieces';
import { faceName, trackName } from './logText';
import { TradeBadges } from './TradeStrip';
import type { Draft } from './tradeDraft';

export const TRACK_ICON: Record<Track, IcoName> = { trade: 'trackTrade', politics: 'trackPolitics', science: 'trackScience' };

/** The seat may take a `actions`-step action now (its turn, main phase, nothing pending). */
export function canActNow(view: PlayerView, me: PublicPlayer | null): boolean {
  return !!me && view.phase === 'main' && view.current === me.seat && view.step === 'actions';
}

/** Why `track` cannot be raised now, or null. Mirrors improveFor (the server decides). */
export function improveBlock(view: PlayerView, me: PublicPlayer, track: Track): { key: Key; cost: number } | { key: null; cost: number } {
  const k = view.knights!;
  const level = (k.levels[me.seat]?.[track] ?? 0) + 1;
  const cost = Math.max(0, level - (k.turnFx.crane ? 1 : 0));
  if (level > MAX_LEVEL) return { key: 'ic.max', cost: 0 };
  const anyCity = Object.values(view.buildings).some((b) => b.owner === me.seat && b.kind === 'keep');
  if (level <= 3 && !anyCity) return { key: 'ic.needCity', cost };
  if (level > 3 && eng.metropolisOwner(view, track) !== me.seat && eng.plainCities(view, me.seat).length === 0) return { key: 'ic.needPlain', cost };
  const have = k.commodities[me.seat]?.[TRACK_COMMODITY[track]] ?? 0;
  if (have < cost) return { key: 'build.cantAfford', cost };
  return { key: null, cost };
}

/** The event die: a flat face with the ship or a track's gate in the track colour. */
export function EventDie({ face }: { face: EventFace | null }) {
  const t = useT();
  const names = useNames();
  if (!face) return null;
  const color = face === 'barbarian' ? '#2b2f3a' : TRACK_COLOR[face];
  return (
    <span className="event-die" style={{ ['--ec' as string]: color }} title={`${t('dice.event')}: ${faceName(t, names, face)}`}>
      <Ico name={face === 'barbarian' ? 'ship' : TRACK_ICON[face]} size={18} />
    </span>
  );
}

/** The commodity row under the resource hand (glows when a count goes up). */
function ComCard({ com, n, label, onTap, want, give, hint }: { com: Commodity; n: number; label: string; onTap?: () => void; want?: number; give?: number; hint?: number }) {
  const prev = useRef(n);
  const [gain, setGain] = useState(0);
  useEffect(() => {
    if (n > prev.current) setGain((g) => g + 1);
    prev.current = n;
  }, [n]);
  const Tag = onTap ? 'button' : 'div';
  return (
    <Tag
      className={`ccard${n > 0 ? '' : ' zero'}${gain ? ' bump' : ''}${onTap ? ' tap' : ''}`}
      style={{ ['--rc' as string]: `var(--com-${com})` }}
      role={onTap ? undefined : 'listitem'}
      aria-label={`${label}: ${n}${want ? ` (+${want})` : ''}${give ? ` (−${give})` : ''}`}
      onClick={onTap}
    >
      {gain > 0 && <span key={gain} className="gain" aria-hidden />}
      <TradeBadges want={want} give={give} />
      {onTap && hint && (
        <kbd className="rc-key" aria-hidden>
          {hint}
        </kbd>
      )}
      <span className="ccard-emb" aria-hidden>
        <ComEmblem com={com} size={22} />
      </span>
      <span className="ccard-name" aria-hidden>
        {label}
      </span>
      <b className="ccard-n" aria-hidden key={`c${gain}`}>
        {n}
      </b>
    </Tag>
  );
}

export function CommodityRow({ view, me, onTap, draft }: { view: PlayerView; me: PublicPlayer; onTap?: (g: Commodity) => void; draft?: Draft | null }) {
  const t = useT();
  const names = useNames();
  const bag = view.knights?.commodities[me.seat];
  return (
    <div className="com-row" role="list" aria-label={t('hand.commodities')}>
      {COMMODITIES.map((c, i) => (
        <ComCard key={c} com={c} n={bag?.[c] ?? 0} label={names.com(c)} onTap={onTap && (() => onTap(c))} want={draft?.want[c]} give={draft?.give[c]} hint={RESOURCES.length + i + 1} />
      ))}
    </div>
  );
}

/** Board badge (top left): the mode, the ship's progress and a way into the chart. */
export function KnightsBadge({ view, onOpen }: { view: PlayerView; onOpen: () => void }) {
  const t = useT();
  const names = useNames();
  const k = view.knights!;
  return (
    <button className="mode-badge knights-badge" onClick={onOpen} title={t('inv.open')} aria-label={`${t('kn.badge')} — ${names.barbarian} ${k.barbarian}/${BARBARIAN_TRACK}. ${t('inv.open')}`}>
      <Ico name="shield" size={14} />
      <span className="kb-name">{t('kn.badge')}</span>
      <span className={`kb-ship${k.barbarian >= BARBARIAN_TRACK - 1 ? ' near' : ''}`}>
        <Ico name="ship" size={13} />
        {k.barbarian}/{BARBARIAN_TRACK}
      </span>
    </button>
  );
}

/** The invasion track 0–7 with the ship, the fleet's strength against the defence. */
function InvasionTrack({ view }: { view: PlayerView }) {
  const t = useT();
  const names = useNames();
  const theme = useThemeDef();
  const k = view.knights!;
  const strength = eng.barbarianStrength(view);
  const defence = view.players.reduce((n, p) => n + eng.defenceOf(view, p.seat), 0);
  const mine = view.you !== null ? eng.defenceOf(view, view.you) : 0;
  const winning = defence >= strength;
  return (
    <section className="inv" aria-label={names.barbarian}>
      <div className="inv-head">
        <b>{names.barbarian}</b>
        <span className="chip">{t('inv.track', { n: k.barbarian })}</span>
        {k.attacks > 0 && <span className="muted small">{t('inv.attacks', { n: k.attacks })}</span>}
      </div>
      <ol className="inv-track" aria-label={t('inv.track', { n: k.barbarian })}>
        {Array.from({ length: BARBARIAN_TRACK + 1 }, (_, i) => (
          <li key={i} className={`inv-step${i < k.barbarian ? ' past' : ''}${i === k.barbarian ? ' here' : ''}${i === BARBARIAN_TRACK ? ' goal' : ''}`}>
            {i === k.barbarian ? (
              <svg viewBox="-24 -24 48 36" width="40" height="30" aria-hidden>
                <BarbarianShape space={theme.palette.stars} />
              </svg>
            ) : i === BARBARIAN_TRACK ? (
              <Ico name="swords" size={14} />
            ) : (
              <span>{i}</span>
            )}
          </li>
        ))}
      </ol>
      <div className="inv-sides">
        <span className="inv-side bad">{t('inv.strength', { n: strength })}</span>
        <span className={`inv-vs${winning ? ' ok' : ''}`}>{winning ? '≤' : '>'}</span>
        <span className="inv-side good">{t('inv.defense', { n: defence })}</span>
        {view.you !== null && <span className="muted small">{t('inv.yours', { n: mine })}</span>}
      </div>
      <p className="muted small">{t('inv.hint', { keep: names.piece('keep'), metropolis: names.metropolis, knight: t('kn.knight') })}</p>
    </section>
  );
}

/**
 * The improvement chart: per track five levels (the gate number each level opens), every player's marker, the
 * metropolis holder and, on your turn, the Improve button with its commodity cost.
 */
export function ChartDialog({ view, me, onClose }: { view: PlayerView; me: PublicPlayer | null; onClose: () => void }) {
  const t = useT();
  const names = useNames();
  const act = useStore((s) => s.act);
  const k = view.knights!;
  const now = canActNow(view, me);
  return (
    <Sheet title={t('ic.title')} onClose={onClose} wide>
      <InvasionTrack view={view} />
      <p className="muted small">{t('ic.gateHint')}</p>
      <div className="chart">
        {TRACKS.map((track) => {
          const holder = eng.metropolisOwner(view, track);
          const holderP = view.players.find((p) => p.seat === holder);
          const myLevel = me ? (k.levels[me.seat]?.[track] ?? 0) : 0;
          const block = me ? improveBlock(view, me, track) : null;
          const com = TRACK_COMMODITY[track];
          return (
            <section key={track} className="chart-col" style={{ ['--tc' as string]: TRACK_COLOR[track] }} aria-label={trackName(t, track)}>
              <header className="chart-head">
                <span className="chart-ico">
                  <Ico name={TRACK_ICON[track]} size={18} />
                </span>
                <b>{trackName(t, track)}</b>
                <ComIcon com={com} size={20} />
              </header>
              <ol className="chart-levels">
                {Array.from({ length: MAX_LEVEL }, (_, i) => {
                  const level = i + 1;
                  const here = view.players.filter((p) => (k.levels[p.seat]?.[track] ?? 0) === level);
                  return (
                    <li key={level} className={`chart-cell${myLevel >= level ? ' got' : ''}${level === 3 ? ' ability' : ''}${level === 4 ? ' metro' : ''}`}>
                      <span className="cc-level">{level}</span>
                      <span className="cc-gate" title={t('ic.gate', { n: level + 1 })}>
                        <i className="red-pip" aria-hidden />≤{level + 1}
                      </span>
                      <span className="cc-cost" title={t('ic.cost', { n: level, com: names.com(com) })}>
                        {level}×
                      </span>
                      <span className="cc-who">
                        {here.map((p) => (
                          <i key={p.seat} className="pl-dot" style={{ ['--pc' as string]: p.color }} title={p.name} />
                        ))}
                      </span>
                    </li>
                  );
                })}
              </ol>
              <small className="chart-note">{t(`ic.ability.${track}` as Key, { knight: t('kn.knight') })}</small>
              <small className="chart-note">{t('ic.metro', { metropolis: names.metropolis })}</small>
              <small className={`chart-holder${holderP ? ' has' : ''}`}>
                <Ico name="crown" size={13} />
                {holderP ? t('ic.holder', { metropolis: names.metropolis, name: holderP.name }) : t('ic.noHolder', { metropolis: names.metropolis })}
              </small>
              {me && block && (
                <>
                  {block.key && block.key !== 'ic.max' && now && (
                    <small className="warn">{t(block.key, { keep: names.piece('keep'), metropolis: names.metropolis })}</small>
                  )}
                  <button className="btn small primary" disabled={!now || !!block.key} onClick={() => act({ type: 'improve', track })}>
                    {block.key === 'ic.max' ? (
                      t('ic.max')
                    ) : (
                      <>
                        {t('ic.improve')} <BagView bag={{ [com]: block.cost }} size={16} empty="0" />
                      </>
                    )}
                  </button>
                </>
              )}
            </section>
          );
        })}
      </div>
      {k.turnFx.crane && <p className="chip">{t('fx.crane')}</p>}
    </Sheet>
  );
}

/** Knight actions: hire, promote, activate, act. Each row puts the board into its pick mode. */
export function KnightDialog({ view, me, onClose }: { view: PlayerView; me: PublicPlayer; onClose: () => void }) {
  const t = useT();
  const names = useNames();
  const theme = useThemeDef();
  const setMode = useStore((s) => s.setMode);
  const k = view.knights!;
  const res = me.resources;
  const has = (cost: Partial<Record<(typeof RESOURCES)[number], number>>) => !!res && RESOURCES.every((r) => res[r] >= (cost[r] ?? 0));
  const mine = Object.values(k.knights).filter((kn) => kn.owner === me.seat);
  const basics = mine.filter((kn) => kn.level === 1).length;
  const knight = t('kn.knight');
  const free = k.turnFx.freePromotions;
  const acting = eng.actingKnights(view, me.seat);
  const chaseLocked = k.attacks === 0;
  const rows: { mode: KnightsMode; title: string; desc: string; cost: Partial<Record<string, number>> | null; reason: string | null; extra?: string }[] = [
    {
      mode: 'knight',
      title: t('kd.hire', { knight }),
      desc: t('kd.hireD'),
      cost: KNIGHTS_COSTS.knight,
      reason:
        basics >= KNIGHTS_PER_LEVEL
          ? t('build.noPieces')
          : !has(KNIGHTS_COSTS.knight)
            ? t('build.cantAfford')
            : eng.knightSpots(view, me.seat).length === 0
              ? t('build.noSpot')
              : null,
      extra: t('kd.left', { level: t('kn.level1'), n: basics }),
    },
    {
      mode: 'promote',
      title: t('kd.promote'),
      desc: t('kd.promoteD'),
      cost: free > 0 ? null : KNIGHTS_COSTS.promote,
      reason: eng.promotableKnights(view, me.seat).length === 0 ? t('kd.none', { knight }) : free === 0 && !has(KNIGHTS_COSTS.promote) ? t('build.cantAfford') : null,
      extra: free > 0 ? t('kd.free', { n: free }) : undefined,
    },
    {
      mode: 'activate',
      title: t('kd.activate'),
      desc: t('kd.activateD', { knight, barbarian: names.barbarian }),
      cost: KNIGHTS_COSTS.activate,
      reason: eng.activatableKnights(view, me.seat).length === 0 ? t('kd.none', { knight }) : !has(KNIGHTS_COSTS.activate) ? t('build.cantAfford') : null,
    },
    {
      mode: 'knightAct',
      title: t('kd.act'),
      desc: t('kd.actD', { bandit: names.bandit }),
      cost: null,
      reason: acting.length === 0 ? t('kd.none', { knight }) : null,
      extra: chaseLocked ? t('kd.noChase', { bandit: names.bandit }) : undefined,
    },
  ];
  const levelCount = (l: 1 | 2 | 3) => mine.filter((kn) => kn.level === l).length;
  return (
    <Sheet title={t('kd.title', { knight })} onClose={onClose}>
      <div className="kn-roster" aria-label={t('kd.yours', { knight })}>
        {([1, 2, 3] as const).map((l) => (
          <span key={l} className="kn-slot">
            <svg viewBox="-13 -13 26 26" width="30" height="30" aria-hidden>
              <KnightShape color={me.color} gold={theme.ui.gold} level={l} active />
            </svg>
            <small>
              {t(`kn.level${l}` as Key)} {levelCount(l)}/{KNIGHTS_PER_LEVEL}
            </small>
          </span>
        ))}
      </div>
      <div className="list">
        {rows.map((row) => (
          <div key={row.mode} className={`list-row${row.reason ? ' dim' : ''}`}>
            <span className="piece-ico">
              <Ico name={row.mode === 'knightAct' ? 'swords' : row.mode === 'activate' ? 'star' : 'knight'} size={24} />
            </span>
            <div className="list-main">
              <b>{row.title}</b>
              <small>
                <span>{row.desc}</span>
                {row.extra && <span>{row.extra}</span>}
              </small>
              {row.cost && (
                <div className="list-cost">
                  <BagView bag={row.cost} size={18} />
                </div>
              )}
              {row.reason && <small className="warn">{row.reason}</small>}
            </div>
            <button
              className="btn primary"
              disabled={!!row.reason}
              onClick={() => {
                setMode(row.mode);
                onClose();
              }}
            >
              {t('kd.pick')}
            </button>
          </div>
        ))}
      </div>
    </Sheet>
  );
}
