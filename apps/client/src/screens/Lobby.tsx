import { BOT_MAX_TARGET, DEFAULT_RUSH, KNIGHTS_TARGETS, PLAYER_COLORS, RUSH_DISCARD_OVER, RUSH_INTERVALS, type MapSize, type RoomInfo } from '@kervan/shared';
import { useStore } from '../store';
import { useNames, useT, useThemeDef } from '../hooks';
import { ThemePicker } from '../hud/Menu';
import { Ico, Star8 } from '../ui/Icons';
import { CodePlate } from '../ui/common';
import { SceneBackdrop } from '../ui/Scene';

export function Lobby({ room }: { room: RoomInfo }) {
  const t = useT();
  const names = useNames();
  const theme = useThemeDef();
  const { seat, send, leaveHome, pushToast } = useStore();
  const isHost = seat === room.hostSeat;
  const n = room.members.length;
  const maxFor = (s: MapSize) => (s === 'standard' ? 4 : 6);
  const startBlock = n < 2 ? t('lobby.needMore') : n > maxFor(room.config.mapSize) ? t('lobby.tooMany') : null;
  const link = `${location.origin}/?room=${room.code}`;
  const taken = new Set(room.members.filter((m) => m.seat !== seat).map((m) => m.color));
  const myColor = room.members.find((m) => m.seat === seat)?.color;
  const free = Math.max(0, room.maxPlayers - n);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      pushToast({ kind: 'info', key: 'lobby.copied' });
    } catch {
      window.prompt('', link);
    }
  };
  const share = async () => {
    try {
      await navigator.share({ title: 'Kervan Yolu', text: t('lobby.shareText', { code: room.code }), url: link });
    } catch {
      /* cancelled */
    }
  };
  const rushOn = room.config.variant === 'rush';
  const seaOn = room.config.variant === 'sea';
  // Wardens: digital dice only (the server rolls the event die), no quick start, target 10–16
  const knightsOn = room.config.variant === 'knights';
  const [minTarget, maxTarget] = knightsOn ? KNIGHTS_TARGETS : seaOn ? [10, 16] : [8, room.members.some((m) => m.bot) ? BOT_MAX_TARGET : 14];
  const rushCfg = room.config.rush ?? DEFAULT_RUSH;
  const hasBots = room.members.some((m) => m.bot);
  const botsFit = room.config.variant === 'classic' && room.config.dice === 'digital' && room.config.targetPoints <= BOT_MAX_TARGET;
  // the pressed button may go away with its row: keep the keyboard in the list
  const bots = (msg: { t: 'addBot' } | { t: 'removeBot'; seat: number }, last: boolean) => {
    send(msg);
    if (last) document.getElementById('players-title')?.focus();
  };
  const cfg = (c: Partial<RoomInfo['config']>) => send({ t: 'config', config: c });

  return (
    <div className="home lobby">
      <SceneBackdrop theme={theme} dim />
      <div className="home-inner">
        <div className="home-top">
          <span className="brand-mark">
            <Star8 size={22} />
            {t('app.title')}
          </span>
          <button className="btn ghost small" onClick={() => leaveHome(true)}>
            {t('lobby.leave')}
          </button>
        </div>

        <div className="lobby-grid">
          <div className="lobby-col">
            <section className="lacquer code-panel" aria-labelledby="code-title">
              <div className="panel-body pattern">
                <span id="code-title" className="code-label">
                  {t('lobby.codeHint')}
                </span>
                <CodePlate code={room.code} />
                <div className="row-btns">
                  <button className="btn" onClick={copy}>
                    <Ico name="link" /> {t('lobby.copy')}
                  </button>
                  {typeof navigator.share === 'function' && (
                    <button className="btn" onClick={share}>
                      <Ico name="share" /> {t('lobby.share')}
                    </button>
                  )}
                </div>
              </div>
            </section>

            {isHost && (room.requests?.length ?? 0) > 0 && (
              <section className="lacquer requests" aria-labelledby="req-title" aria-live="polite">
                <header className="panel-head strip">
                  <h2 id="req-title">{t('req.title')}</h2>
                </header>
                <div className="panel-body">
                  <p className="muted small">{t('req.hint')}</p>
                  <ul className="req-list">
                    {room.requests!.map((r) => (
                      <li key={r.id} className="req-row">
                        <div className="req-who">
                          <b>{r.name}</b>
                          <span className="muted small">{r.device}</span>
                        </div>
                        <button className="btn ghost small" onClick={() => send({ t: 'reject', id: r.id })}>
                          {t('req.reject')}
                        </button>
                        <button className="btn primary small" onClick={() => send({ t: 'approve', id: r.id })}>
                          {t('req.approve')}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            )}
            {!isHost && (room.requests?.length ?? 0) > 0 && <p className="muted small center">{t('req.waiting', { n: room.requests!.length })}</p>}

            <section className="lacquer" aria-labelledby="players-title">
              <header className="panel-head strip">
                <h2 id="players-title" tabIndex={-1}>{t('lobby.players', { n, max: room.maxPlayers })}</h2>
              </header>
              <div className="panel-body">
                <ul className="banners">
                  {room.members.map((m) => (
                    <li key={m.seat} className="banner" style={{ ['--pc' as string]: m.color }}>
                      <span className="banner-flag" aria-hidden />
                      <span className="banner-name">{m.name}</span>
                      {m.seat === seat && <span className="tag gold">{t('common.you')}</span>}
                      {m.seat === room.hostSeat && <span className="tag">{t('common.host')}</span>}
                      {m.bot && <span className="tag info">{t('common.bot')}</span>}
                      <span className="grow" />
                      {m.bot && isHost && (
                        <button className="btn ghost small" aria-label={t('lobby.removeBotN', { name: m.name })} onClick={() => bots({ t: 'removeBot', seat: m.seat }, true)}>
                          {t('lobby.removeBot')}
                        </button>
                      )}
                      <span className={`conn-dot${m.connected ? ' on' : ''}`} title={m.connected ? '' : t('pl.offline')} />
                      {!m.connected && <span className="sr-only">{t('pl.offline')}</span>}
                    </li>
                  ))}
                  {Array.from({ length: free }, (_, i) => (
                    <li key={`free-${i}`} className="banner empty">
                      <span className="banner-flag" aria-hidden />
                      <span className="banner-name">{t('lobby.free')}</span>
                      <span className="grow" />
                      {i === 0 && isHost && (
                        <button className="btn small" disabled={!botsFit} aria-describedby={botsFit ? undefined : 'bot-why'} onClick={() => bots({ t: 'addBot' }, free === 1)}>
                          {t('lobby.addBot')}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                {isHost && free > 0 && !botsFit && (
                  <p id="bot-why" className="muted small">
                    {t('lobby.botsClassicOnly')}
                  </p>
                )}
                <div className="field">
                  <span>{t('lobby.color')}</span>
                  <div className="colors" role="radiogroup" aria-label={t('lobby.color')}>
                    {PLAYER_COLORS.map((c, i) => (
                      <button
                        key={c}
                        role="radio"
                        aria-checked={c === myColor}
                        className={`color-opt${c === myColor ? ' on' : ''}`}
                        style={{ background: c }}
                        disabled={taken.has(c)}
                        aria-label={t('lobby.colorN', { n: i + 1 })}
                        onClick={() => c !== myColor && send({ t: 'color', color: c })}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </section>
          </div>

          <div className="lobby-col">
            <section className="lacquer" aria-labelledby="settings-title">
              <header className="panel-head strip">
                <h2 id="settings-title">{t('lobby.settings')}</h2>
                {!isHost && <span className="tag">{t('lobby.hostOnlyShort')}</span>}
              </header>
              <div className="panel-body">
                <div className="setting-row">
                  <span>{t('lobby.mapSize')}</span>
                  <div className="seg" role="group" aria-label={t('lobby.mapSize')}>
                    {(['standard', 'large'] as MapSize[]).map((s) => (
                      <button
                        key={s}
                        className={room.config.mapSize === s ? 'on' : ''}
                        aria-pressed={room.config.mapSize === s}
                        disabled={!isHost}
                        onClick={() => cfg({ mapSize: s })}
                      >
                        {t(s === 'standard' ? 'lobby.standard' : 'lobby.large')}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="setting-row">
                  <span>{t('lobby.target')}</span>
                  <div className="stepper">
                    <button
                      className="step-btn"
                      aria-label={`${t('lobby.target')} −1`}
                      disabled={!isHost || room.config.targetPoints <= minTarget}
                      onClick={() => cfg({ targetPoints: room.config.targetPoints - 1 })}
                    >
                      −
                    </button>
                    <b aria-live="polite">{room.config.targetPoints}</b>
                    <button
                      className="step-btn"
                      aria-label={`${t('lobby.target')} +1`}
                      disabled={!isHost || room.config.targetPoints >= maxTarget}
                      onClick={() => cfg({ targetPoints: room.config.targetPoints + 1 })}
                    >
                      +
                    </button>
                  </div>
                </div>
                <div className="field">
                  <span id="mode-label">{t('lobby.mode')}</span>
                  <div className="dice-opts" role="radiogroup" aria-labelledby="mode-label">
                    {(['classic', 'rush', 'sea', 'knights'] as const).map((m) => {
                      const on = m === (room.config.variant ?? 'classic');
                      return (
                        <button
                          key={m}
                          role="radio"
                          aria-checked={on}
                          className={`dice-opt${on ? ' on' : ''}`}
                          disabled={!isHost || (hasBots && m !== 'classic')}
                          onClick={() =>
                            !on &&
                            cfg(
                              m === 'rush'
                                ? { variant: 'rush', dice: 'digital', rush: rushCfg }
                                : m === 'knights'
                                  ? { variant: 'knights', dice: 'digital', quickStart: false }
                                  : { variant: m },
                            )
                          }
                        >
                          <span className="dice-opt-ico" aria-hidden>
                            <Ico name={m === 'rush' ? 'end' : m === 'sea' ? 'ship' : m === 'knights' ? 'shield' : 'star'} size={20} />
                          </span>
                          <span className="dice-opt-text">
                            <b>{t(m === 'rush' ? 'lobby.modeRush' : m === 'sea' ? 'lobby.modeSea' : m === 'knights' ? 'lobby.modeKnights' : 'lobby.modeClassic')}</b>
                            <small>
                              {t(m === 'rush' ? 'lobby.modeRushD' : m === 'sea' ? 'lobby.modeSeaD' : m === 'knights' ? 'lobby.modeKnightsD' : 'lobby.modeClassicD', { ship: names.piece('ship') })}
                            </small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                {isHost && hasBots && <p className="muted small">{t('lobby.botsFirst')}</p>}
                {seaOn && <p className="muted small">{t('lobby.seaTarget')}</p>}
                {knightsOn && <p className="muted small">{t('lobby.knightsTarget')}</p>}
                {rushOn && (
                  <>
                    <div className="field">
                      <span id="rush-int-label">{t('lobby.rushInterval')}</span>
                      <div className="seg seg-wrap" role="group" aria-labelledby="rush-int-label">
                        {RUSH_INTERVALS.map((n) => (
                          <button
                            key={n}
                            className={rushCfg.intervalSec === n ? 'on' : ''}
                            aria-pressed={rushCfg.intervalSec === n}
                            disabled={!isHost}
                            onClick={() => cfg({ rush: { ...rushCfg, intervalSec: n } })}
                          >
                            {t('lobby.rushSec', { n })}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="field">
                      <span id="rush-lim-label">{t('lobby.rushDiscard')}</span>
                      <div className="seg" role="group" aria-labelledby="rush-lim-label">
                        {RUSH_DISCARD_OVER.map((n) => (
                          <button
                            key={n}
                            className={rushCfg.discardOver === n ? 'on' : ''}
                            aria-pressed={rushCfg.discardOver === n}
                            disabled={!isHost}
                            onClick={() => cfg({ rush: { ...rushCfg, discardOver: n } })}
                          >
                            {n}
                          </button>
                        ))}
                      </div>
                      <small className="muted">{t('lobby.rushDiscardD')}</small>
                    </div>
                  </>
                )}
                <div className="field">
                  <span id="dice-label">{t('lobby.dice')}</span>
                  <div className="dice-opts" role="radiogroup" aria-labelledby="dice-label">
                    {(['digital', 'tabletop'] as const).map((d) => {
                      const on = (room.config.dice ?? 'digital') === d;
                      return (
                        <button
                          key={d}
                          role="radio"
                          aria-checked={on}
                          className={`dice-opt${on ? ' on' : ''}`}
                          disabled={!isHost || ((rushOn || knightsOn || hasBots) && d === 'tabletop')}
                          onClick={() => !on && cfg({ dice: d })}
                        >
                          <span className="dice-opt-ico" aria-hidden>
                            <Ico name={d === 'digital' ? 'phone' : 'dice'} size={20} />
                          </span>
                          <span className="dice-opt-text">
                            <b>{t(d === 'digital' ? 'lobby.diceDigital' : 'lobby.diceTabletop')}</b>
                            <small>{t(d === 'digital' ? 'lobby.diceDigitalD' : 'lobby.diceTabletopD')}</small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                {rushOn && <p className="muted small">{t('lobby.rushNoTabletop')}</p>}
                {knightsOn && <p className="muted small">{t('lobby.knightsDice')}</p>}
                <div className="field">
                  <button
                    role="switch"
                    aria-checked={!!room.config.quickStart && !knightsOn}
                    className={`dice-opt${room.config.quickStart && !knightsOn ? ' on' : ''}`}
                    disabled={!isHost || knightsOn}
                    onClick={() => cfg({ quickStart: !room.config.quickStart })}
                  >
                    <span className="dice-opt-ico" aria-hidden>
                      <Ico name="route" size={20} />
                    </span>
                    <span className="dice-opt-text">
                      <b>{t('lobby.quickStart')}</b>
                      <small>{t('lobby.quickStartD', { outpost: names.piece('outpost'), keep: names.piece('keep') })}</small>
                    </span>
                  </button>
                </div>
                <div className="field">
                  <button
                    role="switch"
                    aria-checked={!!room.config.hidden}
                    className={`dice-opt${room.config.hidden ? ' on' : ''}`}
                    disabled={!isHost}
                    onClick={() => cfg({ hidden: !room.config.hidden })}
                  >
                    <span className="dice-opt-ico" aria-hidden>
                      <Ico name="island" size={20} />
                    </span>
                    <span className="dice-opt-text">
                      <b>{t('lobby.hidden')}</b>
                      <small>{t('lobby.hiddenD')}</small>
                    </span>
                  </button>
                </div>
                {room.config.hidden && room.config.variant === 'sea' && <p className="muted small">{t('lobby.hiddenSea')}</p>}
                <div className="field">
                  <span>{t('lobby.roomTheme')}</span>
                  <ThemePicker value={room.config.theme} onChange={(v) => v && cfg({ theme: v })} disabled={!isHost} />
                </div>
                {!isHost && <p className="muted small">{t('lobby.hostOnly')}</p>}
              </div>
            </section>

            <section className="start-zone lacquer">
              {isHost ? (
                <>
                  <button className="btn primary big wide" disabled={!!startBlock} onClick={() => send({ t: 'start' })}>
                    {t('lobby.start')}
                  </button>
                  {startBlock && <p className="warn small center">{startBlock}</p>}
                </>
              ) : (
                <p className="wait-host">
                  <span className="spinner" aria-hidden /> {t('lobby.waitHost')}
                </p>
              )}
              <p className="muted small center">{t('lobby.order')}</p>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
