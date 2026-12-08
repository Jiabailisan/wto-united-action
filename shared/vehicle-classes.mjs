/**
 * Vehicle class -> tech-tree branch, shared by tools/generate.mjs (client data) and
 * server/index.ts (panel filtering), so the two can never drift apart.
 */
export const BRANCH_OF_CLASS = {
  exp_fighter: 'aviation', exp_assault: 'aviation', exp_bomber: 'aviation',
  exp_tank: 'army', exp_heavy_tank: 'army', exp_tank_destroyer: 'army', exp_SPAA: 'army',
  exp_helicopter: 'helicopters',
  exp_ship: 'ships', exp_destroyer: 'ships', exp_cruiser: 'ships',
  exp_torpedo_boat: 'boats', exp_gun_boat: 'boats', exp_torpedo_gun_boat: 'boats',
  exp_submarine_chaser: 'boats', exp_naval_ferry_barge: 'boats',
};

/** Column order inside the generated branch. */
export const CLASS_ORDER = [
  'exp_tank', 'exp_heavy_tank', 'exp_tank_destroyer', 'exp_SPAA',
  'exp_fighter', 'exp_assault', 'exp_bomber', 'exp_helicopter',
  'exp_ship', 'exp_destroyer', 'exp_cruiser',
  'exp_torpedo_boat', 'exp_gun_boat', 'exp_torpedo_gun_boat', 'exp_submarine_chaser', 'exp_naval_ferry_barge',
];

/** Page order of the branch. */
export const BRANCH_ORDER = ['army', 'aviation', 'helicopters', 'ships', 'boats'];

export function branchOfClass(unitClass) {
  return BRANCH_OF_CLASS[unitClass] ?? 'army';
}
