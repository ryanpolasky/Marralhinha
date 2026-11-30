import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import ChristmasHome from './ChristmasHome';
import './ChristmasDeparture.css';

const DURATION = 860;
const scatter = (i, salt) => ((i * (131 + salt * 26) + salt * 43) % 257) / 257;

function Snow() {
  return <div className="xmas-departure-snow">
    {Array.from({ length: 54 }, (_, i) => {
      const size = 3 + 14 * scatter(i, 3) ** 2;
      const style = {
        '--flake-size': `${size}px`,
        '--flake-alpha': 0.43 + 0.57 * scatter(i, 4),
        '--flake-spin': `${120 + 240 * scatter(i, 5)}deg`,
        '--wipe-x': `${-15 + 26 * scatter(i, 7)}vw`,
        '--wipe-y': `${99 * scatter(i, 8)}%`,
      };
      return <span key={i} className="xmas-departure-flake" style={style}>
        {size >= 8 ? <svg viewBox="0 0 20 20"><path d="M10 1v18M2.2 5.5l15.6 9M2.2 14.5l15.6-9M7.5 3.8 10 6l2.5-2.2M7.5 16.2l2.5-2.2 2.5 2.2" /></svg> : <i />}
      </span>;
    })}
  </div>;
}

export default function ChristmasDeparture({ home, destination }) {
  const wasHome = useRef(false);
  const [departing, setDeparting] = useState(false);

  useLayoutEffect(() => {
    if (home || !destination) setDeparting(false);
    else if (wasHome.current) setDeparting(true);
    wasHome.current = home;
  }, [home, destination]);

  useEffect(() => {
    if (!departing) return undefined;
    const timer = setTimeout(() => setDeparting(false), DURATION + 100);
    return () => clearTimeout(timer);
  }, [departing]);

  if (!departing) return null;
  return (
    <div
      className="xmas-departure"
      data-testid="christmas-departure"
      aria-hidden="true"
      style={{ '--departure-duration': `${DURATION}ms` }}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) setDeparting(false);
      }}
    >
      <div className="xmas-departure-cloth">
        <ChristmasHome decorationOnly />
      </div>
      <Snow />
    </div>
  );
}
