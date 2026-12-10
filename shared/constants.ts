export const BUILD_ID = 'bs-1.1.0-mobile';

export const TICK_RATE = 30;              // server world ticks / second
export const INPUT_RATE = 60;             // fixed movement sub-steps / second (client & server)
export const INPUT_DT = 1 / INPUT_RATE;
export const SNAPSHOT_RATE = 20;          // snapshots / second
export const LAG_COMP_MAX_MS = 250;

export enum Team { Attack = 0, Defend = 1 }
export const otherTeam = (t: Team) => (t === Team.Attack ? Team.Defend : Team.Attack);

// ---- Player physics ----
export const PLAYER_HALF_W = 0.35;
export const PLAYER_HEIGHT = 1.8;
export const PLAYER_CROUCH_HEIGHT = 1.25;
export const EYE_HEIGHT = 1.62;
export const EYE_CROUCH = 1.1;
export const GRAVITY = 20;
export const JUMP_VEL = 6.7;
export const STEP_HEIGHT = 0.45;
export const RUN_SPEED = 6.75;
export const WALK_MULT = 0.55;
export const CROUCH_MULT = 0.45;
export const GROUND_ACCEL = 70;
export const AIR_ACCEL = 12;
export const FRICTION = 11;

// ---- Round rules ----
export const BUY_TIME = 30;
export const ROUND_TIME = 100;
export const SPIKE_TIME = 45;
export const PLANT_TIME = 4;
export const DEFUSE_TIME = 7;
export const DEFUSE_HALF = 3.5;
export const ROUND_END_TIME = 6;
export const MATCH_END_TIME = 20;

// ---- Economy ----
export const START_CREDITS = 800;
export const MAX_CREDITS = 9000;
export const WIN_REWARD = 3000;
export const LOSS_REWARDS = [1900, 2400, 2900];
export const KILL_REWARD = 200;
export const PLANT_REWARD = 300;
export const DEFUSE_REWARD = 300;
export const OT_CREDITS = 5000;
export const LIGHT_SHIELD = { cost: 400, amount: 25 };
export const HEAVY_SHIELD = { cost: 1000, amount: 50 };

export const MAX_HP = 100;

export type GameMode = 'competitive' | 'unrated' | 'swift' | 'practice' | 'custom';

export interface MatchRules {
  roundsToWin: number;
  halfLength: number;     // rounds before side swap
  overtime: boolean;      // win by two after (roundsToWin-1) each
  buyTime: number;
  roundTime: number;
}

export function rulesForMode(mode: GameMode, custom?: Partial<MatchRules>): MatchRules {
  switch (mode) {
    case 'competitive': return { roundsToWin: 13, halfLength: 12, overtime: true, buyTime: BUY_TIME, roundTime: ROUND_TIME };
    case 'unrated': return { roundsToWin: 13, halfLength: 12, overtime: false, buyTime: BUY_TIME, roundTime: ROUND_TIME };
    case 'swift': return { roundsToWin: 5, halfLength: 4, overtime: false, buyTime: 20, roundTime: ROUND_TIME };
    case 'practice': return { roundsToWin: 99, halfLength: 99, overtime: false, buyTime: 9999, roundTime: 9999 };
    case 'custom':
    default:
      return { roundsToWin: 13, halfLength: 12, overtime: true, buyTime: BUY_TIME, roundTime: ROUND_TIME, ...custom };
  }
}

export type BotDifficulty = 'easy' | 'normal' | 'hard' | 'expert';
