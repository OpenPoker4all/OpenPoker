// Minutes from flight A in the observed PLAYGG Romania hourly cycle.
export const FLIP_OFFSETS = Object.freeze([0,10,20,30,35,40,45,55]);
export const flipFlightClosesAt = (t,flight) => Date.parse(t.start_at) + FLIP_OFFSETS[flight-1]*60_000;
export const flipGoStartsAt = t => Date.parse(t.start_at) + 60*60_000;
