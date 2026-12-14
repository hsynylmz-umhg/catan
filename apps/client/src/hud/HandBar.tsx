import { COSTS, RESOURCES, type Buyable, type Resource, type ResourceBag } from '@kervan/shared';
import { useNames, useT } from '../hooks';
import { useStore } from '../store';
import { CostView, Ico, ResIcon } from '../ui/Icons';
import { bagText } from './logText';

/**
 * Your five resource counts, and — while a trade or discard is being composed — what they become ("4 → 2").
 * Shown at the top of the bank, trade and discard sheets so nobody has to close a dialog to check their hand.
 */
export function HandPreview({ bag, after }: { bag: ResourceBag; after?: ResourceBag }) {
  const t = useT();
  const names = useNames();
  return (
    <div className="hand-bar" role="list" aria-label={t('hand.title')}>
      {RESOURCES.map((r) => {
        const now = bag[r];
        const next = after ? after[r] : now;
        const d = next - now;
        return (
          <div
            key={r}
            role="listitem"
            className={`hb-item${d < 0 ? ' down' : d > 0 ? ' up' : ''}${now === 0 && next === 0 ? ' zero' : ''}`}
            aria-label={d === 0 ? t('hand.aria', { res: names.res(r), now }) : t('hand.ariaAfter', { res: names.res(r), now, after: next })}
          >
            <ResIcon res={r} size={26} />
            <span className="hb-n" aria-hidden>
              <b className="hb-now">{now}</b>
              {d !== 0 && (
                <>
                  <span className="hb-arrow">→</span>
                  <b className="hb-after">{next}</b>
                </>
              )}
            </span>
            <small className="hb-name" aria-hidden>
              {names.res(r)}
            </small>
          </div>
        );
      })}
    </div>
  );
}

const NEEDS: Buyable[] = ['road', 'outpost', 'keep', 'card'];
const NEEDS_SEA: Buyable[] = ['road', 'ship', 'outpost', 'keep', 'card'];

/** What each purchase costs and whether the (previewed) hand covers it — or which resources are still missing. */
export function NeedsStrip({ bag, before }: { bag: ResourceBag; before?: ResourceBag }) {
  const t = useT();
  const names = useNames();
  const sea = useStore((s) => !!s.view?.sea);
  const knights = useStore((s) => !!s.view?.knights); // Wardens: no decree cards to buy
  const covers = (b: ResourceBag, item: Buyable) => RESOURCES.every((r) => b[r] >= (COSTS[item][r] ?? 0));
  return (
    <section className="needs" aria-label={t('need.title')}>
      <h3 className="needs-title">{t('need.title')}</h3>
      <ul className="needs-list">
        {(sea ? NEEDS_SEA : NEEDS).filter((item) => !(knights && item === 'card')).map((item) => {
          const ok = covers(bag, item);
          const gained = ok && !!before && !covers(before, item);
          const lost = !ok && !!before && covers(before, item);
          const missing: Partial<Record<Resource, number>> = {};
          for (const r of RESOURCES) {
            const lack = (COSTS[item][r] ?? 0) - bag[r];
            if (lack > 0) missing[r] = lack;
          }
          const label = item === 'card' ? names.decree : names.piece(item);
          return (
            <li key={item} className={`need${ok ? ' ok' : ' miss'}${gained ? ' gained' : ''}${lost ? ' lost' : ''}`}>
              <div className="need-head">
                <b>{label}</b>
                {ok && (
                  <span className="need-check" role="img" aria-label={t('need.ok')}>
                    <Ico name="check" size={14} />
                  </span>
                )}
              </div>
              <CostView item={item} size={16} />
              {!ok && <small className="need-miss">{t('need.missing', { list: bagText(missing, names) })}</small>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** `bag` with `delta` added (negative entries remove). */
export function addBag(bag: ResourceBag, delta: Partial<ResourceBag>, sign = 1): ResourceBag {
  const out = { ...bag };
  for (const r of RESOURCES) out[r] += sign * (delta[r] ?? 0);
  return out;
}
