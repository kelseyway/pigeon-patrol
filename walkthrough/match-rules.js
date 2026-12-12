export const teams = ['Amber', 'Blue'];
export const defaultRoomCode = 'PIGEON';
export const buySeconds = 15;
export const roundSeconds = 110;
export const resultsSeconds = 5;
export const startingCredits = 800;
export const maxCredits = 4500;
export const playerLimit = 8;
export const birdReward = 75;
export const eliminationReward = 300;

export const arsenal = Object.freeze({
  sidearm: { name: 'Sidearm', cost: 0, capacity: 12, interval: .29, reload: 1.15,
    damage: 27, spread: .003, range: 34, pellets: 1, detail: '12 rounds · precise at short range' },
  compact: { name: 'Compact SMG', cost: 450, capacity: 25, interval: .088, reload: 1.45,
    damage: 17, spread: .012, range: 26, pellets: 1, detail: '25 rounds · quick bursts' },
  carbine: { name: 'Patrol carbine', cost: 850, capacity: 30, interval: .118, reload: 1.60,
    damage: 31, spread: .006, range: 43, pellets: 1, detail: '30 rounds · reliable at a distance' },
  scatter: { name: 'Scattergun', cost: 650, capacity: 6, interval: .68, reload: 1.75,
    damage: 16, spread: .062, range: 17, pellets: 7, detail: '6 shells · wide spread up close' },
});

export const movementPace = (sprint, fleetFeet = false) => (sprint ? 4.4 : 2.75) * (fleetFeet ? 1.25 : 1);

// Nine pose values, state, flags (including breed), and a 16-bit flock ID.
export const birdWords = 12;
export const birdStates = ['flight', 'landing', 'perched', 'down', 'ground', 'running', 'frozen'];
export const angleUnit = 2048;
export const coordinatesUnit = 256;
