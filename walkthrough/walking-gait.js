const walkStep = .72;
const sprintStep = .96;

export function createWalkingGait(playFootstep) {
  let phase = .5;
  return {
    get phase() { return phase; },
    advance(distance, sprint) {
      if (distance <= 0) {
        return;
      }
      const next = phase + distance / (sprint ? sprintStep : walkStep);
      for (let contact = Math.floor(phase) + 1; contact <= next; contact++) {
        playFootstep(contact % 2, sprint);
      }
      phase = next % 2;
    },
    reset() { phase = .5; },
  };
}
