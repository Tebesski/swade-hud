import { t } from "./i18n.mjs";
import { ATTRIBUTES, canRollSkills, localize } from "./swade.js";

const MODULE = "swade-hud";
const SBE = "swade-better-effects";
const FLAG = "break-free";
const ending = new Map();
const resolving = new Set();
const applying = new WeakMap();
const linkOf = effect => effect.flags?.[MODULE]?.grappleLink;
const victimLink = actor => actor.effects.find(effect => linkOf(effect)?.role === "victim");
const linkId = actor => linkOf(victimLink(actor) ?? {})?.id ?? null;
const restraint = actor => actor.statuses.has("bound") ? 2 : actor.statuses.has("entangled") ? 1 : 0;

function label(name) {
  return t("swade-hud.UI." + name);
}

function controlsCleanup(actor) {
  const users = game.users;
  if (users?.activeGM) return users.activeGM.id === game.user.id;
  if (!actor?.isOwner) return false;
  const owner = users?.find(user => user.active && actor.testUserPermission(user, "OWNER"));
  return !owner || owner.id === game.user.id;
}

export function applyGrapple(grappler, victim, status) {
  if (!victim?.isOwner || !["bound", "entangled"].includes(status)) return false;
  const operation = (applying.get(victim) ?? Promise.resolve()).catch(() => {})
    .then(() => createGrapple(grappler, victim, status));
  applying.set(victim, operation);
  operation.finally(() => { if (applying.get(victim) === operation) applying.delete(victim); }).catch(() => {});
  return operation;
}

async function createGrapple(grappler, victim, status) {
  if (!grappler?.isOwner || !victim?.isOwner || grappler.uuid === victim.uuid || grappler.statuses.has("stunned")) return false;
  const existing = victimLink(victim);
  if (existing && linkOf(existing).grapplerUuid !== grappler.uuid) return false;
  if (!existing) {
    const pair = { id: foundry.utils.randomID(), grapplerUuid: grappler.uuid, victimUuid: victim.uuid };
    const create = async (actor, role, name, img, other) => (await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: label(name), img, type: "base", showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS,
      origin: other.uuid, transfer: false, flags: {[MODULE]: {grappleLink: {...pair, role}}},
    }]))[0];
    const grapplerEffect = await create(grappler, "grappler", "Grappler", "icons/svg/anchor.svg", victim);
    if (!grapplerEffect) throw new Error(label("GrappleIncomplete"));
    try {
      if (!await create(victim, "victim", "Grappled", "icons/svg/net.svg", grappler))
        throw new Error(label("GrappleIncomplete"));
    } catch (error) {
      await grapplerEffect.delete({swadeHudGrappleRollback: true});
      throw error;
    }
  }
  // SWADE adds Entangled as a related status whenever Bound is applied.
  if (!victim.statuses.has(status)) await victim.toggleActiveEffect(status, {active: true});
  return true;
}

async function removeRestraints(actor) {
  for (const status of ["bound", "entangled"]) {
    if (actor.statuses.has(status)) await actor.toggleActiveEffect(status, {active: false});
  }
}

function endGrapple(link) {
  if (ending.has(link.id)) return ending.get(link.id);
  const operation = (async () => {
    const [grappler, victim] = await Promise.all([
      foundry.utils.fromUuid(link.grapplerUuid), foundry.utils.fromUuid(link.victimUuid),
    ]);
    if (controlsCleanup(victim) && victim?.isOwner) {
      const existing = victimLink(victim);
      // A delayed deletion of an old marker must leave a new grapple alone.
      if (!existing || linkOf(existing).id === link.id) {
        await removeRestraints(victim);
        if (existing) await existing.delete();
      }
    }
    if (controlsCleanup(grappler) && grappler?.isOwner) {
      const marker = grappler.effects.find(effect => linkOf(effect)?.id === link.id);
      if (marker) await marker.delete();
    }
  })();
  ending.set(link.id, operation);
  operation.finally(() => ending.delete(link.id)).catch(() => {});
  return operation;
}

export async function onGrappleEffect(effect, removed = false) {
  const gm = game.users?.activeGM;
  if (gm && gm.id !== game.user.id) return;
  const link = linkOf(effect);
  if (link && (removed || effect.disabled)) return endGrapple(link);
  if (removed || effect.disabled || effect.active === false || !effect.statuses?.has("stunned")) return;
  const actor = effect.actor ?? effect.parent;
  if (!actor?.effects) return;
  await Promise.all(actor.effects.filter(entry => linkOf(entry)?.role === "grappler")
    .map(entry => endGrapple(linkOf(entry))));
}

export function breakFreeLevels(victimRoll, opposition) {
  if (!Number.isFinite(victimRoll?.total) || victimRoll.isCritfail) return 0;
  if (!opposition) return Math.min(2, Math.max(0, victimRoll.successes ?? 0));
  if (!Number.isFinite(opposition.total) || victimRoll.total < 4) return 0;
  if (!opposition.criticalFailure && victimRoll.total <= opposition.total) return 0;
  const defense = opposition.criticalFailure ? 4 : Math.max(4, opposition.total);
  return victimRoll.total - defense >= 4 ? 2 : 1;
}

async function improveRestraint(victim, levels) {
  const remaining = Math.max(0, restraint(victim) - levels);
  if (remaining === 1) {
    await victim.toggleActiveEffect("bound", {active: false});
    if (!victim.statuses.has("entangled")) await victim.toggleActiveEffect("entangled", {active: true});
  } else {
    const marker = victimLink(victim);
    if (marker && controlsCleanup(victim)) await endGrapple(linkOf(marker));
    else {
      await removeRestraints(victim);
      if (marker) await marker.delete();
    }
  }
  return remaining === 1 ? label("BreakFreeEntangled") : label("BreakFreeReleased");
}

export async function breakFree(actor, token) {
  if (!canRollSkills(actor)) return;
  const targets = Array.from(game.user.targets ?? []);
  if (targets.length > 1) return ui.notifications.warn(label("BreakFreeOneTarget"));
  const selected = targets[0]?.document;
  const target = selected?.actor && selected.actor.uuid !== actor.uuid ? selected : null;
  const api = game.modules.get(SBE)?.api;
  if (target && !api?.openOpposedRoll) return ui.notifications.warn(label("BreakFreeNeedsEffects"));
  const marker = victimLink(actor);
  if (target && marker && linkOf(marker).grapplerUuid !== target.actor.uuid)
    return ui.notifications.warn(label("BreakFreeWrongGrappler"));

  const athletics = actor.items.find(item => item.type === "skill" && (
    item.system.swid === "athletics" || item.name === localize("SWADE.SkillAthletics", "Athletics")
  ));
  const strength = localize(ATTRIBUTES.find(([key]) => key === "strength")[1], "Strength");
  const flags = target ? [FLAG, "opposed", "opposed-roll"] : [FLAG];
  const choices = [
    {action: "strength", name: strength, base: -2, trait: {attribute: "strength"}},
    {action: "athletics", name: athletics?.name ?? "Athletics", base: 0, trait: {skill: athletics}},
  ];
  const buttons = choices.map(({action, name, base, trait}) => {
    const context = api?.makeRollContext?.(actor, undefined, flags, {kind: "trait", token, ...trait});
    const modifier = base + (context && api.traitAdjustment ? Number(api.traitAdjustment(context, selected)?.value) || 0 : 0);
    return {action, label: modifier ? `${name} (${modifier < 0 ? "−" : "+"}${Math.abs(modifier)})` : name, default: action === "athletics"};
  });
  const action = await foundry.applications.api.DialogV2.wait({
    window: {title: label("BreakFree") + (target ? " · " + target.name : "")},
    buttons, rejectClose: false,
  });
  const choice = choices.find(entry => entry.action === action);
  if (!choice || !actor.isOwner) return;
  const state = {actorUuid: actor.uuid, targetUuid: target?.uuid ?? null, targetName: target?.name,
    linkId: linkId(actor), level: restraint(actor)};
  const options = {title: label("BreakFree"), flavour: label("BreakFree"), effectFlags: flags,
    swadeHudBreakFree: state, additionalMods: choice.base ? [{label: label("BreakFree"), value: choice.base}] : []};
  const roll = choice.action === "strength" ? await actor.rollAttribute("strength", options) : await actor.rollSkill(athletics?.id, options);
  const levels = breakFreeLevels(roll);
  if (!target && levels && state.level && state.level === restraint(actor) && state.linkId === linkId(actor) && actor.isOwner)
    await improveRestraint(actor, levels);
  return roll;
}

export function markBreakFreeRoll(_actor, _trait, roll, _modifiers, options) {
  if (options?.swadeHudBreakFree && roll.terms?.[0])
    (roll.terms[0].options ??= {}).swadeHudBreakFree = options.swadeHudBreakFree;
}

export function decorateBreakFreeMessage(message, _data, _options, userId) {
  if (userId !== game.user.id) return;
  const state = message.rolls?.[0]?.terms?.[0]?.options?.swadeHudBreakFree;
  if (!state) return;
  message.updateSource({
    [`flags.${MODULE}.breakFree`]: state,
    "flags.swade.targets": state.targetUuid ? [{uuid: state.targetUuid, name: state.targetName}] : [],
  });
}

export async function resolveOpposedBreakFree(message, changes, _options, userId) {
  const state = message.flags?.[MODULE]?.breakFree;
  if (!state?.targetUuid || !state.level || state.applied || !message.isOwner || resolving.has(message.id)) return;
  if (game.users?.activeGM ? game.users.activeGM.id !== game.user.id : userId !== game.user.id) return;
  const id = state.targetUuid.split(".").at(-1);
  const path = `flags.${SBE}.targetResults.${id}.opposed`;
  const changed = changes[path] ?? foundry.utils.getProperty(changes, path);
  if (!changed) return;
  const opposing = message.flags?.[SBE]?.targetResults?.[id]?.opposed;
  const levels = opposing && breakFreeLevels(message.significantRoll ?? message.rolls?.[0], opposing);
  if (!levels) return;
  resolving.add(message.id);
  try {
    const [victim, target] = await Promise.all([
      foundry.utils.fromUuid(state.actorUuid), foundry.utils.fromUuid(state.targetUuid),
    ]);
    if (!victim?.isOwner || !victim.testUserPermission(message.author, "OWNER")
      || state.linkId !== linkId(victim) || state.level !== restraint(victim)) return;
    const link = linkOf(victimLink(victim) ?? {});
    if (link && link.grapplerUuid !== target?.actor?.uuid) return;
    const result = await improveRestraint(victim, levels);
    await message.setFlag(MODULE, "breakFree.applied", result);
  } finally { resolving.delete(message.id); }
}

export function renderBreakFreeResult(message, html) {
  const result = message.flags?.[MODULE]?.breakFree?.applied;
  if (!message.isContentVisible || !result || html.querySelector(".swade-hud-break-free")) return;
  const note = document.createElement("p");
  note.className = "swade-hud-break-free";
  note.textContent = result;
  (html.querySelector(".message-content") ?? html).append(note);
}
