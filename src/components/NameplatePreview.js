import React from 'react';
import { ITEMS } from '../game/catalog';
import { LocaleContext } from '../i18n';
import { PlayerChip } from './Game';

const plates = Object.values(ITEMS).filter(({ slot }) => slot === 'nameplate');
const player = { name: 'Caramelo Dourado', badges: ['supporter', 'christmas', 'lucky', 'unlucky'], level: 44, isBot: true, connected: true };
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
              <div className="hud"><div className="players-bar nameplate-grid">
                <PlayerChip seat={0} player={{ ...player, cosmetics: { nameplate: id } }} game={game} fullPlate pixel={2} />
              </div></div>
            </React.Fragment>
          ))}
        </section>
      </main>
    </LocaleContext.Provider>
  );
}
