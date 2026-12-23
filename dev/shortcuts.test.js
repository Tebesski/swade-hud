import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { itemShortcutActions } from "../scripts/item-actions.js";
import { SwadeHUD } from "../scripts/hud.js";
import { actorSize, adjustScale, setActorSize, tokenFootprint } from "../scripts/scale.js";
import { SUPPRESSIVE_FIRE_ACTION, weaponActionLabel, weaponFiringOptions } from "../scripts/weapon-actions.js";

globalThis.game = { i18n: { localize: (key) => key === "SWADE.AttrAgi" ? "Agility" : key } };

it("serializes shortcut changes and keeps a delayed drop on its original profile and page", async (context) => {
  const previousUser = game.user;
  const previousResolver = globalThis.fromUuid;
  context.after(() => { game.user = previousUser; globalThis.fromUuid = previousResolver; });
  const profiles = { pc: { expandedSkills: ["notice"] } };
  game.user = {
    getFlag: () => profiles,
    async update(fields) {
      const [path, value] = Object.entries(fields)[0];
      const [profile, field] = path.split(".").slice(-2);
      (profiles[profile] ??= {})[field] = value;
    },
  };
  const actor = {id: "pc", uuid: "Actor.pc", isOwner: true};
  const hud = Object.assign(Object.create(SwadeHUD.prototype), {
    actor, page: 0, profileWrite: Promise.resolve(), schedule() {}, isNativeHotbarEvent: () => false,
  });
  const target = {dataset: {slot: "2"}, classList: {contains: () => false}};
  let finish;
  globalThis.fromUuid = () => new Promise(resolve => { finish = resolve; });
  const drop = hud.onDrop({target: {closest: () => target}, preventDefault() {}, stopPropagation() {},
    dataTransfer: {getData: () => JSON.stringify({uuid: "Macro.later"})}});
  const first = hud.setShortcut(0, {type: "attribute", key: "vigor"});
  const second = hud.setShortcut(1, {type: "attribute", key: "spirit"});
  hud.actor = {id: "other", uuid: "Actor.other", isOwner: true};
  hud.page = 1;
  finish({documentName: "Macro", uuid: "Macro.later"});
  await Promise.all([first, second, drop]);
  assert.deepEqual(profiles.pc.pages[0].slice(0, 3), [
    {type: "attribute", key: "vigor"}, {type: "attribute", key: "spirit"}, {type: "Macro", uuid: "Macro.later"},
  ]);
  assert.deepEqual(profiles.pc.expandedSkills, ["notice"]);
  assert.equal(profiles.other, undefined);
});

describe("configured shortcut actions", () => {
  const actor = { items: [{ id:"notice-id", name:"Notice", type:"skill", system:{swid:"notice"} }] };
  for (const type of ["action", "gear", "edge", "hindrance", "ability"]) {
    it("finds an additional-only action on " + type, () => {
      const item = { type, name:"Ability", system:{actions:{additional:{scan:{name:"Scan", type:"trait", override:"notice-id"}}}} };
      assert.deepEqual(itemShortcutActions(actor,item), [{key:"scan",label:"Scan (Notice)",icon:"fa-play"}]);
    });
  }
  it("includes base and additional actions with effective traits", () => {
    const item = { name:"Lookout", system:{actions:{trait:"notice", additional:{
      evade:{name:"Evade",type:"trait",override:"agility"},
      search:{name:"Search",type:"trait"},
      effect:{name:"Apply",type:"macro"},
    }}} };
    assert.deepEqual(itemShortcutActions(actor,item).map(({key,label})=>[key,label]),[
      ["formula","Lookout (Notice)"],["evade","Evade (Agility)"],["search","Search (Notice)"],["effect","Apply"],
    ]);
  });
  it("does not invent actions for a passive item", () => {
    assert.deepEqual(itemShortcutActions(actor,{system:{actions:{trait:"",additional:{}}}}),[]);
    assert.deepEqual(itemShortcutActions(actor,{system:{}}),[]);
  });
});

describe("weapon firing options", () => {
  const combat = "swade-better-combat";
  const suppressorKey = "bc-toggle-suppressor";
  const additional = {
    burst: {name: "Three-Round Burst", type: "trait", dice: 1, resourcesUsed: 3, modifier: "+1"},
    single: {name: "Single Shot", type: "trait", dice: 1, resourcesUsed: 1},
    rof2: {name: "RoF 2", type: "trait", dice: 2},
    [suppressorKey]: {name: "Toggle: Suppressor", type: "macro"},
  };
  const weapon = {type: "weapon", system: {isRanged: true, actions: {trait: "Shooting", additional}}};

  it("puts additional firing modes in Attack and leaves the suppressor toggle inline", (context) => {
    const previousModules = game.modules;
    context.after(() => { game.modules = previousModules; });
    game.modules = new Map([[combat, {api: {supportsSuppression: () => true}}]]);
    const {modes, hiddenKeys} = weaponFiringOptions(weapon);
    assert.deepEqual(modes.map(({key}) => key), ["burst", "rof2", SUPPRESSIVE_FIRE_ACTION]);
    assert.deepEqual(Object.keys(additional).filter(key => !hiddenKeys.has(key)), [suppressorKey]);
    assert.ok(!itemShortcutActions({items: []}, weapon).some(({key}) => key === "single"));

    const configured = {...weapon, system: {...weapon.system, actions: {additional: {
      ...additional, suppress: {name: "Suppressive Fire", type: "macro"},
    }}}};
    assert.deepEqual(weaponFiringOptions(configured).modes.map(({key}) => key), ["burst", "rof2", "suppress"]);
  });

  it("reads a mounted suppressor's current state when labeling its button", () => {
    let off;
    const attachment = {type: combat + ".attachment",
      getFlag: (scope, key) => scope === combat && key === "attachmentOff" ? off : undefined};
    const item = {...weapon, actor: {items: new Map([["suppressor", attachment]])}};
    assert.equal(weaponActionLabel(item, suppressorKey, additional[suppressorKey]), "Suppressor (ON)");
    off = true;
    assert.equal(weaponActionLabel(item, suppressorKey, additional[suppressorKey]), "Suppressor (OFF)");
  });

  it("labels Usable actions with the latest remaining and maximum uses", (context) => {
    const previousModules = game.modules;
    context.after(() => { game.modules = previousModules; });
    const action = {name: "Use: Flamberge", type: "macro"};
    let uses = {value: 1, max: 1};
    game.modules = new Map([[combat, {api: {usableItemUses: () => uses}}]]);
    assert.equal(weaponActionLabel(weapon, "bc-gear-toggle", action), "Use: Flamberge (1/1)");
    uses.value = 0;
    assert.equal(weaponActionLabel(weapon, "bc-gear-toggle", action), "Use: Flamberge (0/1)");
    uses = {value: null, max: null};
    assert.equal(weaponActionLabel(weapon, "bc-gear-toggle", action), "Use: Flamberge (∞/∞)");
    uses = null;
    assert.equal(weaponActionLabel(weapon, "bc-gear-toggle", {name: "Toggle: Flamberge", type: "macro"}), "Flamberge");
  });
});

describe("actor scale and grid footprints", () => {
  it("sets an entered size directly, retaining active-effect contributions", async()=>{
    const changes=[];
    const actor={type:"npc",isOwner:true,system:{stats:{size:2}},_source:{system:{stats:{size:0}}},update:async(data)=>changes.push(data)};
    const token={isOwner:true,update:async(data)=>changes.push(data)};
    await setActorSize(actor,token,12);
    assert.deepEqual(changes,[{"system.stats.size":10},{width:5,height:5}]);
  });
  it("accepts negative entered sizes and rejects fractional or non-finite values", async()=>{
    const changes=[];
    const actor={type:"character",isOwner:true,system:{stats:{size:2}},update:async(data)=>changes.push(data)};
    const token={update:async(data)=>changes.push(data)};
    for(const value of [NaN,Infinity,2.5]) await setActorSize(actor,token,value);
    assert.equal(changes.length,0);
    await setActorSize(actor,token,-2);
    assert.deepEqual(changes,[{"system.stats.size":-2},{width:.8,height:.8}]);
  });
  it("uses every requested boundary, including values beyond the reference table", () => {
    for (const [size,footprint] of [[-10,.5],[-4,.5],[-3,.5],[-2,.8],[-1,1],[0,1],[1,1],
      [2,2],[5,2],[6,3],[8,3],[9,4],[11,4],[12,5],[13,6],[20,6],[30,6]]) {
      assert.equal(tokenFootprint(size),footprint,"Size "+size);
    }
  });
  it("updates Size and the actual token footprint", async () => {
    const changes=[];
    const actor={type:"character",isOwner:true,system:{stats:{size:1}},update:async(data)=>changes.push(data)};
    const token={isOwner:true,update:async(data)=>changes.push(data)};
    await adjustScale(actor,token,1);
    assert.deepEqual(changes,[{"system.stats.size":2},{width:2,height:2}]);
  });
  it("preserves active-effect size contributions and handles vehicle storage", async () => {
    const changes=[];
    const actor={type:"vehicle",isOwner:true,system:{size:6},_source:{system:{size:4}},update:async(data)=>changes.push(data)};
    const token={update:async(data)=>changes.push(data)};
    assert.equal(actorSize(actor),6);
    await adjustScale(actor,token,-1);
    assert.deepEqual(changes,[{"system.size":3},{width:2,height:2}]);
  });
  it("does not change unowned actors, unowned tokens, groups, or invalid deltas", async () => {
    const update=async()=>assert.fail("Unexpected update");
    const actor={type:"character",isOwner:true,system:{stats:{size:0}},update};
    await adjustScale({...actor,isOwner:false},{update},1);
    await adjustScale(actor,{isOwner:false,update},1);
    await adjustScale({...actor,type:"group"},{update},1);
    await adjustScale(actor,{update},NaN);
    await adjustScale(null,null,1);
  });
});
