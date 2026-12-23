import { deckPitch, setPitchPercent } from '@/stores/pitch';
import { usePerformanceStore } from '@/stores/performance';
import * as tone from '@/stores/tone';

interface Level {
  group: string;
  name: string;
  /** There is one for each deck. */
  perDeck: boolean;
  /** Both go from 0 to 1, with the resting place of a knob that has one in the middle. */
  get: (deck: number) => number;
  set: (deck: number, share: number) => void;
}

/** The value for a place on the way, where `middle` belongs to 0.5. */
export function toValue(share: number, min: number, middle: number, max: number): number {
  return share <= 0.5
    ? min + (middle - min) * share * 2
    : middle + (max - middle) * (share - 0.5) * 2;
}

export function toShare(value: number, min: number, middle: number, max: number): number {
  return value <= middle
    ? (value - min) / (middle - min) / 2
    : 0.5 + (value - middle) / (max - middle) / 2;
}

/** A level between two ends, through a middle that need not be halfway. */
function level(
  group: string,
  name: string,
  [min, middle, max]: readonly [number, number, number],
  get: (deck: number) => number,
  set: (deck: number, value: number) => void,
  perDeck = true,
): Level {
  return {
    group,
    name,
    perDeck,
    get: (deck) => toShare(get(deck), min, middle, max),
    set: (deck, share) => {
      set(deck, toValue(share, min, middle, max));
    },
  };
}

const EQ_RANGE = [-26, 0, 6] as const;
const VOLUME = [-60, -30, 0] as const;
const WHOLE = [0, 0.5, 1] as const;
const BOTH_WAYS = [-1, 0, 1] as const;

/** Every knob and fader a controller can move. */
export const LEVELS = {
  fader: level('Channel', 'Fader', WHOLE, tone.faderLevel, tone.setFader),
  trim: level('Channel', 'Trim', [-12, 0, 12], tone.trimLevel, tone.setTrim),
  eqHigh: level('Channel', 'High', EQ_RANGE, tone.EQ.high[1], tone.EQ.high[2]),
  eqMid: level('Channel', 'Mid', EQ_RANGE, tone.EQ.mid[1], tone.EQ.mid[2]),
  eqLow: level('Channel', 'Low', EQ_RANGE, tone.EQ.low[1], tone.EQ.low[2]),
  filter: level('Channel', 'Filter', BOTH_WAYS, tone.filterPosition, tone.setFilter),
  pitch: {
    group: 'Tempo',
    name: 'Pitch fader',
    perDeck: true,
    get: (deck) => {
      const { percent, range } = deckPitch(deck);
      return toShare(percent, -range, 0, range);
    },
    set: (deck, share) => {
      const { range } = deckPitch(deck);
      setPitchPercent(deck, toValue(share, -range, 0, range));
    },
  },
  crossfader: level(
    'Crossfader',
    'Crossfader',
    BOTH_WAYS,
    () => usePerformanceStore.getState().rest,
    (_, position) => {
      usePerformanceStore.getState().moveRest(position);
    },
    false,
  ),
  fx1Amount: level(
    'Effects and levels',
    'Amount of effect 1',
    WHOLE,
    () => tone.fxAmount(0),
    (_, amount) => {
      tone.setFxAmount(0, amount);
    },
    false,
  ),
  fx2Amount: level(
    'Effects and levels',
    'Amount of effect 2',
    WHOLE,
    () => tone.fxAmount(1),
    (_, amount) => {
      tone.setFxAmount(1, amount);
    },
    false,
  ),
  master: level('Effects and levels', 'Master', VOLUME, tone.masterLevel, tone.setMaster, false),
  phonesMix: level(
    'Effects and levels',
    'Headphone mix',
    WHOLE,
    tone.phonesMix,
    tone.setPhonesMix,
    false,
  ),
  phonesLevel: level(
    'Effects and levels',
    'Headphone level',
    VOLUME,
    tone.phonesLevel,
    tone.setPhonesLevel,
    false,
  ),
} satisfies Record<string, Level>;

export type LevelId = keyof typeof LEVELS;
export const LEVEL_IDS = Object.keys(LEVELS) as LevelId[];
