import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import ChristmasHome from './ChristmasHome';
import './ChristmasDeparture.css';

const DURATION = 860;
const VARIANTS = ['wipe', 'burst', 'swirl'];
const COUNT = { wipe: 54, burst: 46, swirl: 48 };
const scatter = (i, salt) => ((i * (131 + salt * 26) + salt * 43) % 257) / 257;

function Snow({ variant }) {
  return <div className="xmas-departure-snow">
    {Array.from({ length: COUNT[variant] }, (_, i) => {
      const angle = 2 * Math.PI * (i / COUNT[variant] + 0.065 * scatter(i, 1));
      const distance = 12 + 43 * scatter(i, 2);
      const size = 3 + 14 * scatter(i, 3) ** 2;
      const style = {
        '--flake-size': `${size}px`,
        '--flake-alpha': 0.43 + 0.57 * scatter(i, 4),
        '--flake-spin': `${120 + 240 * scatter(i, 5)}deg`,
        '--flake-x': `${Math.cos(angle) * distance}vmax`,
        '--flake-y': `${Math.sin(angle) * distance}vmax`,
        '--flake-angle': `${angle}rad`,
        '--flake-radius': `${25 + 52 * scatter(i, 6)}vmin`,
        '--wipe-x': `${-15 + 26 * scatter(i, 7)}vw`,
        '--wipe-y': `${99 * scatter(i, 8)}%`,
      };
      return <span key={i} className="xmas-departure-flake" style={style}>
        {size >= 8 ? <svg viewBox="0 0 20 20"><path d="M10 1v18M2.2 5.5l15.6 9M2.2 14.5l15.6-9M7.5 3.8 10 6l2.5-2.2M7.5 16.2l2.5-2.2 2.5 2.2" /></svg> : <i />}
      </span>;
    })}
  </div>;
}

export default function ChristmasDeparture({ home, destination, origin }) {
  const maskId = useId();
  const wasHome = useRef(false);
  const variant = useRef('wipe');
  const [departure, setDeparture] = useState(null);

  useLayoutEffect(() => {
    if (home) {
      origin.current = null;
      const requested = new URLSearchParams(window.location.search).get('christmas-transition');
      variant.current = VARIANTS.includes(requested) ? requested : 'wipe';
      setDeparture(null);
    } else if (wasHome.current && destination) {
      const point = origin.current;
      setDeparture({
        variant: variant.current,
        x: point ? `${point.x}px` : '50%',
        y: point ? `${point.y}px` : '56%',
      });
    } else if (!destination) {
      setDeparture(null);
    }
    wasHome.current = home;
  }, [home, destination, origin]);

  useEffect(() => {
    if (!departure) return undefined;
    const timer = setTimeout(() => setDeparture(null), DURATION + 100);
    return () => clearTimeout(timer);
  }, [departure]);

  if (!departure) return null;
  const { variant: art, x, y } = departure;
  return (
    <div
      className={`xmas-departure xmas-departure--${art}`}
      data-testid="christmas-departure"
      data-transition={art}
      aria-hidden="true"
      style={{ '--departure-duration': `${DURATION}ms`, '--departure-x': x, '--departure-y': y }}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) setDeparture(null);
      }}
    >
      {art === 'burst' && (
        <svg className="xmas-departure-mask" width="100%" height="100%">
          <defs>
            <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%">
              <rect width="100%" height="100%" fill="white" />
              <circle cx={x} cy={y} r="0" fill="black" />
            </mask>
          </defs>
        </svg>
      )}
      <div className="xmas-departure-cloth" style={art === 'burst' ? { '--departure-mask': `url("#${maskId}")` } : undefined}>
        <ChristmasHome decorationOnly />
      </div>
      <Snow variant={art} />
    </div>
  );
}
