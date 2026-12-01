import React from 'react';
import { ITEMS } from '../game/catalog';
import { LocaleContext } from '../i18n';
import { PlayerChip } from './Game';

const plates = Object.values(ITEMS).filter(({ slot }) => slot === 'nameplate');
const player = { name: 'Caramelo Dourado', badges: ['supporter', 'christmas', 'lucky'], level: 44, connected: true };
const game = {
  phase: 'move',
  placements: [1, 0],
  marbles: [Array.from({ length: 5 }, () => ({ zone: 'home' }))],
};

export default function NameplatePreview({ locale }) {
  return (
    <LocaleContext.Provider value={locale}>
      <main className="app mode-game flat-glass plate-catalog">
        <section className="plate-catalog-grid">
          <h1>Nameplate catalog</h1>
          {plates.map(({ id, name }) => (
            <React.Fragment key={id}>
              <strong>{name}</strong>
              <div className="hud"><div className="players-bar">
                <PlayerChip seat={0} player={{ ...player, cosmetics: { nameplate: id } }} game={game} />
              </div></div>
            </React.Fragment>
          ))}
        </section>
      </main>
    </LocaleContext.Provider>
  );
}
