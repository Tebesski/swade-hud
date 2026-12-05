import assert from "node:assert/strict";
import { it } from "node:test";
import { showCoverDialog } from "../scripts/effects.js";

it("applies the selected ranged cover penalty, replaces it, and removes only HUD cover", async () => {
  const selections = ["light", "medium", "heavy", "near-total", null, "remove"];
  globalThis.CONFIG = {statusEffects: {cover: {id: "cover", img: "cover.svg"}}};
  globalThis.game = {i18n: {localize: key => ({
    "SWADE.Cover.Light": "Light Cover", "SWADE.Cover.Medium": "Medium Cover", "SWADE.Cover.Heavy": "Heavy Cover",
  })[key] ?? key}};
  globalThis.foundry = {applications: {api: {DialogV2: {
    wait: async ({buttons, classes, position}) => {
      assert.deepEqual(classes, ["swade-hud-cover-dialog"]);
      assert.equal(position.width, "auto");
      assert.deepEqual(buttons.slice(0, 4).map(button => button.label), [
        "Light Cover (−2)", "Medium Cover (−4)", "Heavy Cover (−6)", "Near Total Cover (−8)",
      ]);
      assert.equal(buttons.some(button => button.action === "remove"), selections[0] !== "light");
      return selections.shift();
    },
  }}}};

  const shield = {name: "Cover - Shield"};
  const actor = {name: "Defender", isOwner: true, effects: [shield]};
  actor.createEmbeddedDocuments = async (type, [effect]) => {
    assert.equal(type, "ActiveEffect");
    effect.update = async changes => {
      effect.name = changes.name;
      effect.system.changes = changes["system.changes"];
      effect.flags["swade-hud"].coverLevel = changes["flags.swade-hud.coverLevel"];
      effect.flags["swade-better-effects"].tags = changes["flags.swade-better-effects.tags"];
    };
    effect.delete = async () => actor.effects.splice(actor.effects.indexOf(effect), 1);
    actor.effects.push(effect);
  };

  for (const [level, value] of [["light", -2], ["medium", -4], ["heavy", -6], ["near-total", -8]]) {
    await showCoverDialog(actor);
    assert.equal(actor.effects.length, 2);
    const [, cover] = actor.effects;
    assert.deepEqual(cover.statuses, ["cover"]);
    assert.deepEqual(cover.system.changes, [{key: "system.stats.globalMods.targetAttackRanged", type: "add", phase: "initial", value}]);
    assert.deepEqual(cover.flags["swade-better-effects"].tags, [level + "-cover"]);
  }
  const cover = actor.effects[1];
  await showCoverDialog(actor);
  assert.equal(actor.effects[1], cover);
  await showCoverDialog(actor);
  assert.deepEqual(actor.effects, [shield]);
});
