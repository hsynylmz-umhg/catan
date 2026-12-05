import { useStore } from '../store';
import { useT } from '../hooks';

/** Shown after `join` until the room's host approves (then the lobby opens) or rejects. */
export function Waiting() {
  const t = useT();
  const pending = useStore((s) => s.pending)!;
  const leaveHome = useStore((s) => s.leaveHome);
  return (
    <div className="home waiting">
      <div className="home-inner">
        <section className="lacquer waiting-panel" aria-live="polite">
          <div className="panel-body">
            <span className="spinner" aria-hidden />
            <h2>{t('wait.title')}</h2>
            <p className="muted">{t('wait.body', { code: pending.code })}</p>
            <p className="code-inline big">{pending.name}</p>
            <button className="btn ghost wide" onClick={() => leaveHome(true)}>
              {t('wait.cancel')}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
