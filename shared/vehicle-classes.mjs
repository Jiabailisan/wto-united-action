/**
 * Vehicle class -> tech-tree branch, shared by tools/generate.mjs (client data) and
 * server/index.ts (panel filtering). The branch only has the five pages in BRANCH_ORDER, so
 * generate.mjs leaves a class that is missing here out of the tree instead of inventing a page.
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

/**
 * Panel branch of a unit class. A class this branch has no page for - the client's exp_human and
 * exp_transport, whose firearms / transport pages exist only when another mod adds them - is
 * 'other', never 'army': calling it Ground would list infantry as a line-up candidate and let the
 * panel write a rifle into a country_un crew slot.
 */
export function branchOfClass(unitClass) {
  return Object.hasOwn(BRANCH_OF_CLASS, unitClass) ? BRANCH_OF_CLASS[unitClass] : 'other';
}
