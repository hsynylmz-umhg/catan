import { COMMODITIES, RESOURCES, type Action, type PlayerView, type PublicPlayer } from '@kervan/shared';
import { useStore } from '../store';
import { useNames, useT } from '../hooks';
import { GoodIcon, Ico } from '../ui/Icons';
import { goodsTotal } from '../ui/common';
import * as eng from '../engineSafe';
import { type CountOf, type Draft, type Good, addGive, bankActions, credits, isReady, offerAction, removeGive, removeWant, setTab } from './tradeDraft';

/** Trade badges on a hand card: turquoise +n wanted, coral −n given. */
export function TradeBadges({ want, give }: { want?: number; give?: number }) {
  return (
    <>
      {!!want && (
        <span className="tb-want" aria-hidden>
          +{want}
        </span>
      )}
      {!!give && (
        <span className="tb-give" aria-hidden>
          −{give}
        </span>
      )}
    </>
  );
}

/** The goods the seat trades (Wardens adds the commodities), its hand count and its bank rate. */
export function tradeCounts(view: PlayerView, me: PublicPlayer): { goods: Good[]; have: CountOf; rate: CountOf } {
  const com = view.knights?.commodities[me.seat];
  return {
    goods: view.knights ? [...RESOURCES, ...COMMODITIES] : [...RESOURCES],
    have: (g) => ((RESOURCES as readonly string[]).includes(g) ? me.resources?.[g as keyof typeof me.resources] ?? 0 : com?.[g as keyof typeof com] ?? 0),
    rate: (g) => eng.bankRate(view, me.seat, g),
  };
}

/** Sends the draft (an offer to everyone, or one bankTrade per wanted card). False when it is not ready. */
export function submitDraft(view: PlayerView, me: PublicPlayer, draft: Draft, act: (a: Action) => void): boolean {
  const { rate } = tradeCounts(view, me);
  if (!isReady(draft, rate)) return false;
  if (draft.tab === 'players') act(offerAction(draft, !!view.knights));
  else for (const a of bankActions(draft, rate)) act({ type: 'bankTrade', ...a });
  return true;
}

/**
 * The 4-row trade panel above the hand (rows bottom to top: hand, want, give, pick).
 * Tapping a card in the want / give rows takes one back; tapping the pick row gives one (bank: a whole rate chunk).
 */
export function TradeStrip({ view, me, draft, setDraft }: { view: PlayerView; me: PublicPlayer; draft: Draft; setDraft: (d: Draft | null) => void }) {
  const t = useT();
  const names = useNames();
  const act = useStore((s) => s.act);
  const pushToast = useStore((s) => s.pushToast);
  const { goods, have, rate } = tradeCounts(view, me);
  const bank = draft.tab === 'bank';
  const wants = goodsTotal(draft.want);
  const got = credits(draft, rate);
  const ready = isReady(draft, rate);

  const give = (g: Good) => {
    const r = addGive(draft, g, have, rate);
    if (r === 'inWant') pushToast({ kind: 'info', key: 'ts.inWant' });
    else if (r !== 'none') setDraft(r);
  };
  const row = (side: 'want' | 'give') => goods.filter((g) => draft[side][g] > 0);
  const note = !bank
    ? null
    : got > wants
      ? t('ts.overGive')
      : got === wants && wants > 0 && ready
        ? t('ts.rateOk')
        : wants > 0
          ? t('ts.credits', { n: wants - got })
          : null;

  return (
    <section className={`trade-strip${bank ? ' bank' : ''}`} aria-label={t('ts.title')}>
      <div className="ts-head">
        <div className="seg mini" role="group" aria-label={t('ts.title')}>
          {(['players', 'bank'] as const).map((tab) => (
            <button key={tab} className={draft.tab === tab ? 'on' : ''} aria-pressed={draft.tab === tab} onClick={() => draft.tab !== tab && setDraft(setTab(draft, tab))}>
              <Ico name={tab === 'bank' ? 'bank' : 'trade'} size={15} /> {t(tab === 'bank' ? 'ts.bank' : 'ts.players')}
            </button>
          ))}
        </div>
        <button className="ts-x" onClick={() => setDraft(null)} aria-label={t('ts.close')}>
          <Ico name="close" size={16} />
        </button>
      </div>

      <div className="ts-row" role="group" aria-label={t('ts.rowPick')}>
        <small className="ts-label">{t('ts.rowPick')}</small>
        <div className="ts-cards">
          {goods.map((g) => {
            const left = have(g) - draft.give[g];
            const off = addGive(draft, g, have, rate) === 'none';
            return (
              <button key={g} className={`ts-card${off ? ' off' : ''}`} disabled={off} onClick={() => give(g)} aria-label={`${names.good(g)}: ${left}${bank ? `, ${rate(g)}:1` : ''}`}>
                <GoodIcon good={g} size={24} />
                <b aria-hidden>{left}</b>
                {bank && <small aria-hidden>{rate(g)}:1</small>}
              </button>
            );
          })}
        </div>
      </div>

      {(['give', 'want'] as const).map((side) => (
        <div key={side} className={`ts-row ts-${side}`} role="group" aria-label={t(side === 'give' ? 'ts.rowGive' : 'ts.rowWant')}>
          <small className="ts-label">{t(side === 'give' ? 'ts.rowGive' : 'ts.rowWant')}</small>
          <div className="ts-cards">
            {row(side).length === 0 && <span className="ts-empty">{side === 'want' ? t('ts.tapHand') : '—'}</span>}
            {row(side).map((g) => (
              <button
                key={g}
                className="ts-card picked"
                onClick={() => setDraft(side === 'want' ? removeWant(draft, g) : removeGive(draft, g, rate))}
                aria-label={`${names.good(g)}: ${draft[side][g]}`}
              >
                <GoodIcon good={g} size={24} />
                <b aria-hidden>{draft[side][g]}</b>
              </button>
            ))}
          </div>
        </div>
      ))}

      <div className="ts-foot">
        <span className={`ts-note${got > wants ? ' warn' : ''}`} aria-live="polite">
          {note}
        </span>
        <button
          className="btn primary"
          disabled={!ready}
          onClick={() => {
            if (submitDraft(view, me, draft, act)) setDraft(null);
          }}
        >
          <Ico name={bank ? 'bank' : 'trade'} size={16} /> {t(bank ? 'ts.bankDo' : 'ts.send')}
        </button>
      </div>
    </section>
  );
}
