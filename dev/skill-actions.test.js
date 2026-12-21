import assert from "node:assert/strict";
import { beforeEach, it } from "node:test";
import { generateBasicActions, isUnskilledAttempt, registerTestQuery, rollCommonSkillAction, skillActions } from "../scripts/basic-actions.js";
import { chooseSupportResult, registerSupportQuery } from "../scripts/support.js";
import { bumpsAndBruises, registerBruiseTreatment } from "../scripts/bumps-and-bruises.js";

const player = {id: "player", active: true, isGM: false};
const gm = {id: "gm", active: true, isGM: true};
const skill = {id: "athletics", type: "skill", name: "Athletics", system: {attribute: "agility"}};
const source = {
  uuid: "Actor.source", isOwner: true, items: new Map([[skill.id, skill]]),
  testUserPermission: user => user === player || user === gm,
};
const defender = {
  uuid: "Actor.defender", get isOwner() { return game.user === gm; },
  testUserPermission: user => user === gm,
  system: {attributes: {agility: {}, vigor: {}}},
  items: [skill],
};
const target = {id: "target", uuid: "Scene.scene.Token.target", documentName: "Token", name: "Target", actor: defender};
const trait = (total, id, successes = 1) => ({total, messageId: id, successes, rollType: "trait"});

let calls, messages;
function message(id, author, roll) {
  const flags = new Map();
  const doc = {
    id, uuid: "ChatMessage." + id, author, speaker: {}, rolls: [roll],
    getFlag: (_scope, key) => flags.get(key),
    setFlag: async (_scope, key, value) => flags.set(key, value),
  };
  messages.set(id, doc);
  return doc;
}

beforeEach(() => {
  calls = [];
  messages = new Map();
  const users = Object.assign([player, gm], {activeGM: gm});
  globalThis.game = {
    user: player, users, messages, modules: new Map(),
    i18n: {localize: key => ({"SWADE.AttrAgi": "Agility", "SWADE.AttrVig": "Vigor"})[key] ?? key},
  };
  player.targets = new Set([{document: target}]);
  globalThis.CONFIG = {queries: {}};
  globalThis.CONST = {TOKEN_DISPOSITIONS: {FRIENDLY: 1}};
  globalThis.canvas = {tokens: {placeables: [{...target, document: {...target, disposition: 1}}]}};
  globalThis.ui = {notifications: {warn: reason => assert.fail(reason), info: () => {}}};
  globalThis.ChatMessage = {getSpeakerActor: () => source};
  globalThis.foundry = {
    utils: {escapeHTML: String, fromUuid: async uuid => uuid === target.uuid ? target : messages.get(uuid.split(".")[1])},
    applications: {api: {DialogV2: {}}},
  };
  gm.query = async (query, data) => {
    const user = game.user;
    calls.push([query, user.id]);
    game.user = gm;
    try { return await CONFIG.queries[query](data, {user}); }
    finally { game.user = user; }
  };
  source.rollSkill = async (id, options) => {
    calls.push(["skill", id, options.effectFlags]);
    const roll = trait(8, "sourceRoll", 2);
    message("sourceRoll", player, roll);
    return roll;
  };
  source.items.filter = predicate => [...source.items.values()].filter(predicate);
  source.items.find = predicate => [...source.items.values()].find(predicate);
  defender.effects = [];
  defender.statuses = new Set();
  defender.rollAttribute = async (attribute) => {
    calls.push(["resist", attribute, game.user.id]);
    const roll = trait(4, "resistance");
    message("resistance", gm, roll);
    return roll;
  };
  defender.toggleActiveEffect = async (status, {active}) => {
    assert.equal(active, true);
    defender.statuses.add(status);
  };
  defender.createEmbeddedDocuments = async (type, effects) => {
    assert.equal(game.user, gm);
    assert.equal(type, "ActiveEffect");
    defender.effects.push(...effects);
  };
  registerTestQuery();
  registerSupportQuery();
  registerBruiseTreatment();
});

it("lets a player choose the Test condition and asks the GM to resist for an unowned target", async () => {
  foundry.applications.api.DialogV2.wait = async config => {
    assert.equal(game.user, player);
    assert.deepEqual(config.buttons.map(button => button.label), ["Distracted", "Vulnerable"]);
    return "vulnerable";
  };
  await rollCommonSkillAction(source, skill, "test");
  assert.deepEqual(calls, [["skill", skill.id, ["test"]], ["swade-hud.resolveTest", player.id], ["resist", "agility", gm.id]]);
  assert.ok(defender.statuses.has("vulnerable"));
  assert.equal(messages.get("resistance").getFlag("", "testRaise"), true);
  assert.equal(messages.get("sourceRoll").getFlag("", "testResolved"), true);
});

it("cancels a Test before sending a resistance request", async () => {
  foundry.applications.api.DialogV2.wait = async () => null;
  await rollCommonSkillAction(source, skill, "test");
  assert.deepEqual(calls, [["skill", skill.id, ["test"]]]);
  assert.equal(defender.statuses.size, 0);
});

it("generates and rebinds basic actions for a renamed skill without replacing a customized trait", async () => {
  const medicine = {id:"medicine", name:"Medicine", type:"skill", system:{}};
  const template = {name:"Treat Wounds", type:"action", uuid:"Compendium.swade-core-rules.swade-actions.Item.treat",
    system:{swid:"treat-wounds",actions:{trait:"Healing",additional:{triage:{type:"trait",override:"Healing"}}}}};
  template.toObject = () => ({name:template.name, type:template.type, system:structuredClone(template.system)});
  game.packs = new Map([["swade-core-rules.swade-actions", {getDocuments:async()=>[template]}]]);
  game.modules.set("swade-better-setting", {api:{libraryActions:()=>[template]}});
  let aliases = "";
  game.settings = {get:()=>aliases};
  const actor = {isOwner:true, items:[medicine], createEmbeddedDocuments:async (_type, data)=>{
    for (const action of data) {
      action.update = async (update) => {
        for (const [path,value] of Object.entries(update)) {
          const parts = path.split(".");
          const field = parts.pop();
          parts.reduce((parent,key)=>parent[key],action)[field] = value;
        }
      };
      actor.items.push(action);
    }
    return data;
  }};
  const [original] = await generateBasicActions(actor);
  original.system.actions.additional.triage.override = "Notice";
  aliases = "Healing=Medicine";
  assert.deepEqual(await generateBasicActions(actor), []);
  assert.equal(original.system.actions.trait, "Medicine");
  assert.equal(original.system.actions.additional.triage.override, "Notice");
  assert.equal(skillActions(actor, medicine)[0].item, original);
  actor.items.pop();
  const [fresh] = await generateBasicActions(actor);
  assert.equal(fresh.system.actions.additional.triage.override, "Medicine");
  assert.equal(template.system.actions.trait, "Healing");
});

it("applies Retort to the Test initiator after the defender's raise and uses the original owner's client", async () => {
  const taunt = {...skill, id: "taunt", name: "Taunt", actor: source, system: {attribute: "agility", swid: "taunt"}};
  source.items.set(taunt.id, taunt);
  source.statuses = new Set();
  source.toggleActiveEffect = async (status, {active}) => {
    assert.equal(game.user, player);
    assert.equal(active, true);
    source.statuses.add(status);
  };
  defender.items.push({type: "edge", name: "Retort", system: {swid: "retort"}});
  try {
    defender.rollAttribute = async () => trait(12, "resistance");
    foundry.applications.api.DialogV2.wait = async () => "vulnerable";
    await rollCommonSkillAction(source, taunt, "test");
    assert.ok(source.statuses.has("distracted"));
    assert.equal(defender.statuses.size, 0);
  } finally {
    source.items.delete(taunt.id);
    defender.items.pop();
  }
});

it("Reliable keeps the stronger Support roll except when the reroll critically fails", () => {
  const initial = trait(5, "initial");
  assert.equal(chooseSupportResult(initial, trait(3, "worse")), initial);
  const stronger = trait(8, "stronger");
  assert.equal(chooseSupportResult(initial, stronger), stronger);
  const critical = {...trait(1, "critical"), isCritfail: true};
  assert.equal(chooseSupportResult(initial, critical), critical);
});

it("uses the Reliable reroll before applying one Support bonus and respects the original visibility", async () => {
  const reliable = {id: "reliable", name: "Reliable", type: "edge", system: {swid: "reliable"}};
  source.items.set(reliable.id, reliable);
  try {
    const initial = trait(5, "original");
    initial.rerollMode = "";
    initial.reroll = async () => {
      assert.equal(initial.rerollMode, "free");
      assert.equal(defender.effects.length, 0);
      return {...trait(9, null, 2), toMessage: async (data, options) => {
        assert.deepEqual(data.whisper, [gm.id]);
        assert.equal(options.messageMode, "gm");
        return message("reliable-result", player, rerolled);
      }, setMessageId(id) { this.messageId = id; }};
    };
    let rerolled;
    const reroll = initial.reroll;
    initial.reroll = async () => rerolled = await reroll();
    source.rollSkill = async () => {
      const original = message("original", player, initial);
      original.whisper = [gm.id];
      await original.setFlag("swade", "messageMode", "gm");
      return initial;
    };
    foundry.applications.api.DialogV2.prompt = async () => "attribute:vigor";
    foundry.applications.api.DialogV2.confirm = async ({window}) => window.title === "Reliable";
    assert.equal(await rollCommonSkillAction(source, skill, "support"), rerolled);
    assert.equal(initial.rerollMode, "");
    assert.deepEqual(defender.effects.map(effect => effect.system.changes[0].value), [2]);
    assert.equal(messages.get("original").getFlag("", "supportGrant"), undefined);
    assert.equal(messages.get("reliable-result").getFlag("", "supportApplied"), true);
  } finally {
    source.items.delete(reliable.id);
  }
});

it("stops an Intimidation Test against Fearless but permits Taunt", async () => {
  const intimidation = {...skill, name: "Intimidation", system: {swid: "intimidation", attribute: "spirit"}};
  const taunt = {...skill, name: "Taunt", system: {swid: "taunt", attribute: "agility"}};
  defender.items.push({name: "Undaunted", type: "ability", system: {swid: "fearless"}});
  try {
    await rollCommonSkillAction(source, intimidation, "test");
    assert.equal(calls.length, 0);
    foundry.applications.api.DialogV2.wait = async () => null;
    await rollCommonSkillAction(source, taunt, "test");
    assert.equal(calls.length, 1);
  } finally {
    defender.items.pop();
  }
});

for (const total of [3, 0, -2]) {
  it("resolves an opposed Test with an initiating total of " + total, async () => {
    source.rollSkill = async () => {
      const roll = trait(total, "lowTest", 0);
      message("lowTest", player, roll);
      return roll;
    };
    defender.rollAttribute = async () => {
      const roll = trait(total - 1, "lowResistance", 0);
      message("lowResistance", gm, roll);
      return roll;
    };
    let prompted = false;
    foundry.applications.api.DialogV2.wait = async () => {
      prompted = true;
      assert.equal(game.user, player);
      return "distracted";
    };
    await rollCommonSkillAction(source, skill, "test");
    assert.ok(prompted);
    assert.ok(defender.statuses.has("distracted"));
    assert.equal(messages.get("lowTest").getFlag("", "testResolved"), true);
  });
}

it("lets a player choose an ally and trait before rolling Support, then applies the effect as GM", async () => {
  player.targets.clear();
  const titles = [];
  foundry.applications.api.DialogV2.prompt = async config => {
    assert.equal(game.user, player);
    titles.push(config.window.title);
    assert.equal(calls.length, 0);
    if (titles.length === 1) return target.id;
    assert.match(config.content, /optgroup label="Attributes"/);
    assert.match(config.content, /optgroup label="Skills"/);
    return "attribute:vigor";
  };
  await rollCommonSkillAction(source, skill, "support");
  assert.deepEqual(titles, ["Support", "Support · Target"]);
  assert.deepEqual(calls, [["skill", skill.id, ["support"]], ["swade-hud.applySupport", player.id]]);
  assert.deepEqual(defender.effects[0].system.changes, [
    {key: "system.attributes.vigor.die.modifier", type: "add", value: 2, phase: "initial"},
  ]);
});

it("recognizes the Unskilled Attempt by SWID and by the legacy item name", () => {
  assert.ok(isUnskilledAttempt({name: "Custom name", system: {swid: "unskilled-attempt"}}));
  assert.ok(isUnskilledAttempt({name: "Unskilled Attempt", system: {}}));
  assert.equal(isUnskilledAttempt(skill), false);
});

it("routes a Healing result to an active owner of a patient with Bumps & Bruises", async () => {
  const healing = {...skill, id: "healing", name: "Healing", system: {swid: "healing"}};
  source.items.set(healing.id, healing);
  source.system = {fatigue: {value: 0}};
  foundry.applications.api.DialogV2.wait = async () => "treat";
  game.modules.set("swade-better-setting", {api: {
    recordBruise: () => assert.fail("The healing workflow should not add Fatigue"),
    trackedBruises: actor => ({levels: actor === defender ? 2 : 0, healers: []}),
    treatBruises: (actor, healer, successes) => {
      assert.equal(game.user, gm);
      assert.equal(actor, defender);
      assert.equal(healer, source.uuid);
      assert.equal(successes, 2);
      return 2;
    }
  }});
  try {
    assert.equal(await bumpsAndBruises(source), 2);
    assert.deepEqual(calls, [["skill", healing.id, ["bumps-and-bruises"]], ["swade-hud.treatBruises", player.id]]);
  } finally {
    delete source.system;
    source.items.delete(healing.id);
  }
});

it("lets a Brute choose Strength to resist an Athletics Test", async () => {
  defender.system.attributes.strength = {};
  defender.items.push({type: "edge", name: "Brute", system: {swid: "brute"}});
  foundry.applications.api.DialogV2.wait = async ({buttons}) => {
    if (game.user === player) return "distracted";
    assert.deepEqual(buttons.map(button => button.action), ["agility", "strength"]);
    return "strength";
  };
  try {
    await rollCommonSkillAction(source, skill, "test");
    assert.ok(calls.some(call => call[0] === "resist" && call[1] === "strength"));
  } finally {
    defender.items.pop();
    delete defender.system.attributes.strength;
  }
});
