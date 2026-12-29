import {t as sbsI18n} from "./i18n.mjs";
import { powerTemplates, placePowerTemplate, isBoostLowerTrait, powerCostPresentation } from "./powers.js";
import { ATTRIBUTES, isAttackWeapon, localize, rollSkill, useItem } from "./swade.js";
import { basicActionLabel, COMMON_SKILL_ACTIONS, commonSkillActionLabel, isOpposedAction, rollCommonSkillAction } from "./basic-actions.js";

import {isRedundantSingleShot, shortcutAmmoRow, shortcutChargeRow, weaponActionLabel, weaponFiringOptions} from "./weapon-actions.js";
import {hudActionHidden, hudControlHidden} from "./settings.js";

// Include the base trait action as well as the item's configured alternatives.
export function itemShortcutActions(actor, item, { includeResistance = false } = {}) {
  const actions = item.system.actions;
  if (!actions) return [];
  if (!isAttackWeapon(item) && item.type !== "power" && hudControlHidden(item)) return [];
  const traitLabel = (name) => {
    const value = String(name ?? "").trim();
    const attribute = ATTRIBUTES.find(([key, label]) => [key, localize(label, key)]
      .some((candidate) => candidate.toLowerCase() === value.toLowerCase()));
    if (attribute) return localize(attribute[1], attribute[0]);
    return actor.items.find((entry) => entry.type === "skill"
      && [entry.id, entry.name, entry.system.swid].some((candidate) => candidate
        && candidate.toLowerCase() === value.toLowerCase()))?.name ?? value;
  };
  const result = [];
  if (String(actions.trait ?? "").trim()) {
    result.push({ key: "formula", label: basicActionLabel(item) + " (" + traitLabel(actions.trait) + ")", icon: "fa-dice" });
  }
  for (const [key, action] of Object.entries(actions.additional ?? {})) {
    if (!action || hudActionHidden(item, action) || isRedundantSingleShot(item, action)
      || !["trait", "damage", "macro", ...(includeResistance ? ["resist"] : [])].includes(action.type)
      || (!includeResistance && isOpposedAction(action))) continue;
    const trait = ["trait", "resist"].includes(action.type) ? traitLabel(action.override || actions.trait) : "";
    result.push({ key, label: weaponActionLabel(item, key, action) + (trait ? " (" + trait + ")" : ""),
      icon: action.type === "damage" ? "fa-burst" : "fa-play" });
  }
  return result;
}

// Retain PF2e HUD's item-summary button group; use SWADE's configured actions.
export function renderItemActions(actor, item, refresh, { compact = false, configuredOnly = false, attackOnly = false } = {}) {
  const actionsHidden = hudControlHidden(item);
  const usable = !actionsHidden && !configuredOnly && compact && item.type === "consumable"
    ? game.modules.get("swade-better-usables")?.api?.getShortcutControls?.(item)
    : null;
  const group = document.createElement("div");
  group.className = "button-group shortcut-actions";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", item.name + " actions");
  let destination = group;
  const row = (name) => {
    if (!compact) return;
    destination = document.createElement("div");
    destination.className = "action-row " + name;
    group.append(destination);
  };
  const system = item.system;
  const weapon = isAttackWeapon(item);
  const combat = game.modules.get("swade-better-combat")?.api;
  const managesAmmo = combat?.canManageAmmo?.(item);
  const managesCharge = combat?.canManageCharge?.(item);
  const charge = compact && !attackOnly && !configuredOnly ? shortcutChargeRow(item, managesCharge) : null;
  if (charge) group.append(charge);
  const reloadLabel = Number(system.shots) > 0 && system.currentShots != null && system.currentShots !== "" && Number.isFinite(Number(system.currentShots))
    ? "Reload (" + system.currentShots + " / " + system.shots + ")" : sbsI18n("swade-hud.UI.Reload_bdc090ec61");
  const {modes: firingModes, hiddenKeys} = weaponFiringOptions(item);
  const modes = actionsHidden ? [] : firingModes;
  const extra = attackOnly ? [] : Object.entries(system.actions?.additional ?? {}).filter(([key, action]) =>
    !hiddenKeys.has(key) && !hudActionHidden(item, action)
    && !(isBoostLowerTrait(item) && (action.type === "resist" || /^resist$/i.test(action.name ?? ""))));
  const throwing = item.type === "weapon" ? extra.find(([,action]) =>
    action.type === "trait" && /throw/i.test(action.name ?? "")) : null;
  const damage = hudControlHidden(item, "Damage") ? "" : String(system.damage ?? "").replace(/@str\b/g, "Strength");
  const templates = !configuredOnly && !attackOnly && ["weapon", "power"].includes(item.type)
    && !hudControlHidden(item, "Templates") ? powerTemplates(item) : [];
  const button = (label, glyph, action, { title, preset } = {}) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "blue";
    el.dataset.popupAction = action;
    if (preset) el.dataset.preset = preset;
    if (title) el.title = title;
    if (glyph) {
      const icon = document.createElement("i");
      icon.className = "fa-solid " + glyph;
      icon.setAttribute("aria-hidden", "true");
      el.append(icon);
    }
    const text = document.createElement("span");
    text.textContent = label;
    el.append(text);
    destination.append(el);
    return el;
  };
  const addTemplates = () => {
    if (!templates.length) return;
    row("template-actions");
    for (const template of templates) {
      button((compact ? "" : sbsI18n("swade-hud.UI.Place_8ea753e07d")) + template.label,
        "fa-ruler-combined", "template", {title: template.title, preset: template.preset});
    }
  };
  if (configuredOnly) {
    for (const action of itemShortcutActions(actor, item, {includeResistance: true})) {
      const configured = item.system.actions.additional?.[action.key];
      button(configured ? weaponActionLabel(item, action.key, configured) : item.name, action.icon, action.key);
    }
  } else if (usable) {
    row("usable-actions");
    for (const action of usable.actions) {
      button(action.label, action.icon, action.key).disabled = action.disabled;
    }
    if (usable.summary) {
      const summary = document.createElement("small");
      summary.className = "usable-shortcut-summary";
      summary.textContent = usable.summary;
      group.append(summary);
    }
  } else if (item.type === "skill") {
    row("skill-roll-action");
    button(sbsI18n("swade-hud.UI.Roll_4464105f25"), "fa-dice", "roll");
    row("skill-common-actions");
    for (const kind of Object.keys(COMMON_SKILL_ACTIONS)) {
      button(commonSkillActionLabel(kind), "", kind);
    }
  } else if (weapon) {
    const ammo = compact && !attackOnly && managesAmmo ? shortcutAmmoRow(item, true) : null;
    if (ammo) group.append(ammo);
    row("attack-actions");
    button(sbsI18n("swade-hud.UI.Attack_4cd548f3cc"), "fa-sword", "formula");
    if (!ammo && !attackOnly && compact && (managesAmmo || system.hasReloadButton)) button(managesAmmo ? "Ammo" : reloadLabel, "fa-rotate", "reload");
    if (!attackOnly && damage && !compact) button("Damage: " + damage, "fa-burst", "damage");
    if (throwing) {
      const label = "Throw" + (system.range ? " (" + system.range + ")" : "");
      button(weaponActionLabel(item, throwing[0], {...throwing[1], name: label}), "fa-bullseye", throwing[0],
        { title: throwing[1].name + (system.range ? " · Range " + system.range : "") });
    } else if (!actionsHidden && !attackOnly && /\bathletics\b/i.test(system.actions?.trait ?? "") && system.range) {
      button("Throw (" + system.range + ")", "fa-bullseye", "formula", { title: "Range " + system.range });
    }
    if (!attackOnly && !compact && (managesAmmo || system.hasReloadButton)) button(managesAmmo ? "Ammo" : reloadLabel, "fa-rotate", "reload");
  } else if (item.type === "power") {
    row("cast-actions");
    button((compact ? sbsI18n("swade-hud.UI.Cast_4f9319edf0") : sbsI18n("swade-hud.UI.Castpower_475529669f")) + powerCostPresentation(item, actor).text + ")", "fa-wand-magic-sparkles", "formula");
    if (damage) button("Damage: " + damage, "fa-burst", "damage");
    addTemplates();
  } else {
    row("additional-actions");
    for (const action of itemShortcutActions(actor, item)) button(action.label, action.icon, action.key);
  }
  if (!configuredOnly && (weapon || item.type === "power")) {
    if (modes.length || extra.some(([key]) => key !== throwing?.[0])) row("additional-actions");
    for (const mode of modes) button(mode.label, "fa-play", mode.key);
    for (const [key,action] of extra) {
      if (key === throwing?.[0]) continue;
      button(weaponActionLabel(item, key, action), action.type === "damage" ? "fa-burst" : "fa-play", key);
    }
    if (!attackOnly && compact && weapon && damage) {
      row("damage-actions");
      button("Damage: " + damage, "fa-burst", "damage");
    }
  }
  if (item.type === "weapon") addTemplates();
  const fantasy = !actionsHidden && !configuredOnly && !usable
    ? game.modules.get("swade-better-setting")?.api?.fantasyItemActions?.(item) ?? [] : [];
  if (fantasy.length) {
    row("fantasy-actions");
    for (const action of fantasy) button(action.label, action.icon.replace(/^fa-solid /, ""), action.id).disabled = !!action.disabled;
  }
  group.addEventListener("click", async (event) => {
    const target = event.target.closest("button[data-popup-action]");
    if (!target || target.disabled || !actor.isOwner || item.parent?.uuid !== actor.uuid) return;
    event.preventDefault();
    event.stopPropagation();
    target.disabled = true;
    try {
      const action = fantasy.find(entry => entry.id === target.dataset.popupAction);
      if (action) await action.execute();
      else if (usable) {
        await usable.actions.find(action => action.key === target.dataset.popupAction)?.execute();
      } else if (item.type === "skill") {
        if (target.dataset.popupAction === "roll") await rollSkill(actor, item.id);
        else await rollCommonSkillAction(actor, item, target.dataset.popupAction);
      } else if (target.dataset.preset) await placePowerTemplate(target.dataset.preset, item);
      else if (managesAmmo && target.dataset.popupAction === "reload") await combat.openReload(item);
      else if (managesCharge && target.dataset.popupAction === "charges") await combat.openChargeManager(item);
      else await useItem(actor, item, target.dataset.popupAction, event, {castCard: true});
      await refresh();
    } catch (error) {
      console.error("SWADE HUD", error);
      ui.notifications.error("SWADE HUD: " + (error.message ?? error));
    } finally { target.disabled = false; }
  });
  return group;
}
