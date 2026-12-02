function mergeLog(prev, next) {
  if (next?.game?.logPatch) {
    const { logPatch, ...game } = next.game;
    return {
      ...next,
      game: {
        ...game,
        log: (prev?.game?.log || []).slice(logPatch.drop).concat(logPatch.add),
      },
    };
  }
  if (next?.game && !('log' in next.game)) {
    return { ...next, game: { ...next.game, log: prev?.game?.log || [] } };
  }
  return next;
}

// VAR reviews arrive apart from stunts so older builds never see them; fold them back in
function foldReviews(state) {
  if (!state?.game?.reviews) return state;
  const { reviews, ...game } = state.game;
  return { ...state, game: { ...game, stunts: [...(game.stunts || []), ...reviews] } };
}

export function mergeRoomState(prev, next) {
  return foldReviews(mergeLog(prev, next));
}
