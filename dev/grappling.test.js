import assert from "node:assert/strict";
import { beforeEach, it } from "node:test";
import { runExtra } from "../scripts/extras.js";
import { applyGrapple, breakFreeLevels, decorateBreakFreeMessage, markBreakFreeRoll, onGrappleEffect, resolveOpposedBreakFree } from "../scripts/grappling.js";
import { isBreakFreeAction, skillActions } from "../scripts/basic-actions.js";

const HUD = "swade-hud", SBE = "swade-better-effects";
const author = {id: "gm"};
const documents = new Map();
let grappler, victim, target, choice, buttons, options, nextId;

function actor(id) {
  const actor = {
    uuid: "Actor." + id, type: "character", isOwner: true, statuses: new Set(), effects: [],
    items: [{id: "ath", name: "Athletics", type: "skill", system: {swid: "athletics"}}],
    testUserPermission: () => true,
    async toggleActiveEffect(status, {active}) {
      if (active) this.statuses.add(status);
      else this.statuses.delete(status);
      if (active && status === "bound") this.statuses.add("entangled");
    },
    async createEmbeddedDocuments(_, [data]) {
      const effect = {...data, parent: this, delete: async () => this.effects.splice(this.effects.indexOf(effect), 1)};
      this.effects.push(effect);
      return [effect];
    },
    async rollAttribute(key, data) {
      options = data;
      assert.equal(key, "strength");
      return {total: 8, successes: 2};
    },
    async rollSkill(key, data) {
      options = data;
      assert.equal(key, "ath");
      return {total: 5, successes: 1};
    },
  };
  documents.set(actor.uuid, actor);
  return actor;
}

beforeEach(() => {
  documents.clear();
  victim = actor("victim");
  grappler = actor("grappler");
  target = {uuid: "Scene.test.Token.grappler", name: "Grappler", actor: grappler};
  documents.set(target.uuid, target);
  choice = "strength"; buttons = null; options = null; nextId = 0;
  globalThis.game = {
    user: {...author, targets: new Set()}, users: {activeGM: author},
    i18n: {localize: key => key},
    modules: new Map([[SBE, {api: {
      openOpposedRoll() {},
      makeRollContext: (_actor, _item, flags) => ({flags}),
      traitAdjustment: context => ({value: context.flags.includes("break-free") ? -2 : 0}),
    }}]]),
  };
  globalThis.CONST = {ACTIVE_EFFECT_SHOW_ICON: {ALWAYS: 2}};
  globalThis.foundry = {
    utils: {
      randomID: () => String(++nextId), fromUuid: async uuid => documents.get(uuid),
      getProperty: (object, path) => path.split(".").reduce((value, key) => value?.[key], object),
    },
    applications: {api: {DialogV2: {wait: async config => { buttons = config.buttons; return choice; }}}},
  };
});

it("applies native Defending and omits the old item from Athletics", async () => {
  const action = {name: "Breaking Free from a Device", type: "action", system: {actions: {trait: "Athletics"}}};
  assert.ok(isBreakFreeAction(action));
  victim.items.push(action);
  assert.deepEqual(skillActions(victim, victim.items[0]), []);
  await runExtra(victim, null, "defend");
  assert.ok(victim.statuses.has("defending"));
});

it("previews the conditional penalty without applying it twice and handles no target or self", async () => {
  await victim.toggleActiveEffect("bound", {active: true});
  await runExtra(victim, null, "break-free");
  assert.deepEqual(buttons.map(button => button.label), ["Strength (−4)", "Athletics (−2)"]);
  assert.deepEqual(options.effectFlags, ["break-free"]);
  assert.equal(options.additionalMods[0].value, -2);
  assert.equal(victim.statuses.size, 0);

  choice = "athletics";
  game.user.targets.add({document: {actor: victim}});
  await victim.toggleActiveEffect("bound", {active: true});
  await runExtra(victim, null, "break-free");
  assert.equal(options.swadeHudBreakFree.targetUuid, null);
  assert.deepEqual(options.additionalMods, []);
  assert.deepEqual([...victim.statuses], ["entangled"]);
});

it("links both grapple markers and cleans up when either marker is deleted", async () => {
  for (const side of [victim, grappler]) {
    assert.equal(await applyGrapple(grappler, victim, "bound"), true);
    assert.equal(grappler.effects[0].name, "Grappler");
    assert.equal(victim.effects[0].name, "Grappled");
    assert.notEqual(grappler.effects[0].img, victim.effects[0].img);
    const removed = side.effects[0];
    await removed.delete();
    await onGrappleEffect(removed, true);
    assert.equal(victim.effects.length + grappler.effects.length, 0);
    assert.equal(victim.statuses.size, 0);
  }
});

it("preserves a Shaken grappler's hold and releases every victim when the grappler is Stunned", async () => {
  const other = actor("other");
  await applyGrapple(grappler, victim, "bound");
  await applyGrapple(grappler, other, "entangled");
  await onGrappleEffect({parent: grappler, statuses: new Set(["shaken"])});
  assert.equal(grappler.effects.length, 2);
  await onGrappleEffect({parent: grappler, statuses: new Set(["stunned"])});
  assert.equal(grappler.effects.length + victim.effects.length + other.effects.length, 0);
  assert.equal(victim.statuses.size + other.statuses.size, 0);
});

it("uses the saved opposed result on the existing card and applies each escape only once", async () => {
  await applyGrapple(grappler, victim, "bound");
  game.user.targets.add({document: target});
  await runExtra(victim, null, "break-free");
  assert.ok(victim.statuses.has("bound"));
  assert.deepEqual(options.effectFlags, ["break-free", "opposed", "opposed-roll"]);
  const roll = {terms: [{}], total: 8};
  markBreakFreeRoll(victim, "strength", roll, [], options);
  const message = {id: "break-free", author, isOwner: true, rolls: [roll], flags: {},
    updateSource(data) { this.flags[HUD] = {breakFree: data[`flags.${HUD}.breakFree`]}; this.targets = data["flags.swade.targets"]; },
    async setFlag(_scope, _path, value) { this.flags[HUD].breakFree.applied = value; },
  };
  decorateBreakFreeMessage(message, {}, {}, author.id);
  assert.deepEqual(message.targets, [{uuid: target.uuid, name: target.name}]);
  message.author = {id: "escaping-player"};
  victim.testUserPermission = user => user === message.author;
  const result = {total: 7, criticalFailure: false};
  message.flags[SBE] = {targetResults: {grappler: {opposed: result}}};
  const changes = {flags: {[SBE]: message.flags[SBE]}};
  await resolveOpposedBreakFree(message, changes, {}, "defending-player");
  assert.deepEqual([...victim.statuses], ["entangled"]);
  assert.ok(message.flags[HUD].breakFree.applied);
  assert.equal(grappler.effects.length + victim.effects.length, 2);
  result.total = 4;
  await resolveOpposedBreakFree(message, changes, {}, author.id);
  assert.deepEqual([...victim.statuses], ["entangled"]);
  assert.equal(breakFreeLevels(roll, result), 2);
  assert.equal(breakFreeLevels(roll, {total: 8}), 0);

  await applyGrapple(grappler, victim, "bound");
  message.flags[HUD].breakFree = {...message.flags[HUD].breakFree, applied: undefined, level: 2};
  await resolveOpposedBreakFree(message, changes, {}, "defending-player");
  assert.equal(victim.statuses.size, 0);
  assert.equal(grappler.effects.length + victim.effects.length, 0);
});
