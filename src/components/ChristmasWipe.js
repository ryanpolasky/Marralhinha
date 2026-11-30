import React, { useCallback, useEffect, useState } from 'react';
import ChristmasHome from './ChristmasHome';
import './ChristmasWipe.css';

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

function Wipe({ returning, onDone }) {
  useEffect(() => {
    const timer = setTimeout(onDone, DURATION + 100);
    return () => clearTimeout(timer);
  }, [onDone]);

  return (
    <div
      className={`xmas-departure${returning ? ' xmas-return' : ''}`}
      data-testid={returning ? 'christmas-return' : 'christmas-departure'}
      aria-hidden="true"
      style={{ '--departure-duration': `${DURATION}ms` }}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) onDone();
      }}
    >
      <div className="xmas-departure-cloth">
        <ChristmasHome decorationOnly />
      </div>
      <Snow />
    </div>
  );
}

export default function ChristmasWipe({ home, destination, children }) {
  const [state, setState] = useState(() => ({
    home, destination, direction: null, roomScreen: destination ? children : null,
  }));
  if (home !== state.home || destination !== state.destination || (destination && children !== state.roomScreen)) {
    let { direction } = state;
    if (home && state.destination) direction = 'return';
    else if (destination && state.home) direction = 'departure';
    else if (home !== state.home || destination !== state.destination) direction = null;
    setState({ home, destination, direction, roomScreen: destination ? children : direction === 'return' ? state.roomScreen : null });
  }

  const returning = state.direction === 'return';
  const renderScreen = returning ? state.roomScreen : children;
  const finish = useCallback(() => setState((current) => ({
    ...current, direction: null, roomScreen: current.destination ? current.roomScreen : null,
  })), []);
  return renderScreen(
    state.direction && <Wipe key={state.direction} returning={returning} onDone={finish} />,
    returning,
  );
}
