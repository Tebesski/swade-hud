import {isOpposedAction} from "./basic-actions.js";
import {hudControlHidden} from "./settings.js";

export const SUPPRESSIVE_FIRE_ACTION = "better-combat-suppressive-fire";
const BETTER_COMBAT = "swade-better-combat";
const ATTACHMENT_TOGGLE_PREFIX = "bc-toggle-";

export function isRedundantSingleShot(item, action) {
  return item.type === "weapon" && action?.type === "trait"
    && /^single[ -]+shot$/i.test(action.name?.trim() ?? "")
    && Number(action.dice ?? 1) === 1 && Number(action.resourcesUsed ?? 1) === 1
    && !action.override?.trim() && !action.range?.trim() && !Number(action.modifier);
}

export function weaponFiringOptions(item) {
  const modes = [];
  const hiddenKeys = new Set();
  if (item.type !== "weapon") return {modes, hiddenKeys};
  const ranged = item.system.isRanged || [1, 2].includes(item.system.rangeType);
  const combat = game.modules.get(BETTER_COMBAT)?.api;
  const supportsSuppression = combat?.supportsSuppression?.(item);
  const suppressionLabel = label => {
    const costs = combat?.suppressionCosts?.(item);
    return costs?.length ? label + ` (${costs.join(" / ")})` : label;
  };
  let hasSuppression = false;
  for (const [key, action] of Object.entries(item.system.actions?.additional ?? {})) {
    if (isRedundantSingleShot(item, action)) {
      hiddenKeys.add(key);
      continue;
    }
    if (!action || isOpposedAction(action)) continue;
    const suppression = /^suppressive[ -]+fire$/i.test(action.name?.trim() ?? "")
      && ["macro", "trait"].includes(action.type);
    const burst = action.type === "trait" && (Number(action.dice) > 1 || ranged && Number(action.resourcesUsed) > 1);
    if (!suppression && !burst) continue;
    hasSuppression ||= suppression;
    hiddenKeys.add(key);
    const label = suppression && supportsSuppression ? suppressionLabel(action.name) : weaponActionLabel(item, key, action);
    modes.push({key, label});
  }
  if (supportsSuppression && !hasSuppression) modes.push({key: SUPPRESSIVE_FIRE_ACTION, label: suppressionLabel("Suppressive Fire")});
  return {modes, hiddenKeys};
}

export function weaponActionLabel(item, key, action) {
  const rof = item.type === "weapon" && action.type === "trait" && Number(action.dice) > 1;
  const attachmentToggle = key.startsWith(ATTACHMENT_TOGGLE_PREFIX);
  const name = attachmentToggle || key === "bc-gear-toggle" ? action.name?.replace(/^Toggle:\s*/i, "") : action.name;
  const label = name || (rof ? `RoF ${action.dice}` : key);
  if (key === "bc-gear-toggle") {
    const uses = globalThis.game?.modules?.get(BETTER_COMBAT)?.api?.usableItemUses?.(item);
    if (uses) return label + ` (${uses.value ?? "∞"}/${uses.max ?? "∞"})`;
  }
  const shots = Number(action.resourcesUsed ?? (rof ? 1 : 0));
  if (item.type === "weapon" && shots > 0) {
    const cost = ` (${shots})`;
    if (!label.endsWith(cost)) return label + cost;
  }
  if (!attachmentToggle) return label;
  const attachment = item.actor?.items.get(key.slice(ATTACHMENT_TOGGLE_PREFIX.length));
  if (attachment?.type !== `${BETTER_COMBAT}.attachment`) return label;
  return label + (attachment.getFlag(BETTER_COMBAT, "attachmentOff") === true ? " (OFF)" : " (ON)");
}

function ammoDetails(item) {
  const managed = game.modules.get("swade-better-combat")?.api?.loadedAmmoInfo?.(item);
  if (managed) return managed;
  const native = item.getFlag("swade", "loadedAmmo");
  const rounds = Number(item.system.currentShots) || 0;
  const supply = native ?? (rounds && item.actor?.items.find(entry => ["gear", "consumable"].includes(entry.type)
    && entry.name === item.system.ammo));
  return {rounds, capacity: Number(item.system.shots) || 0, name: rounds ? native?.name || item.system.ammo : "",
    img: supply?.img, description: supply?.system?.description};
}

function chargeDetails(item) {
  return game.modules.get("swade-better-combat")?.api?.loadedChargeInfo?.(item);
}

function ammoRowText(info) {
  return {count: `${info.rounds} / ${info.capacity}`, name: info.name || (info.rounds ? "Untyped ammunition" : "Empty")};
}

function chargeRowText(info) {
  return {count: info.name ? (info.capacity ? `${info.rounds} / ${info.capacity}` : info.status) : "",
    name: info.name || "No charge loaded"};
}

export function refreshShortcutAmmoRow(root, item) {
  const detail = root?.querySelector('[data-supply="ammo"] .swade-hud-shortcut-ammo-info');
  if (!detail) return;
  const {count, name} = ammoRowText(ammoDetails(item));
  if (detail.firstElementChild.textContent !== count) detail.firstElementChild.textContent = count;
  if (detail.lastElementChild.textContent !== name) detail.lastElementChild.textContent = name;
}

export function refreshShortcutChargeRow(root, item) {
  const row = root?.querySelector('[data-supply="charge"]');
  const info = row && chargeDetails(item);
  if (!info) return false;
  const detail = row.querySelector(".swade-hud-shortcut-ammo-info");
  const {count, name} = chargeRowText(info);
  const countNode = detail.firstElementChild, nameNode = detail.lastElementChild;
  const actionsChanged = refreshPoweredActions(row, item, info);
  if (countNode.textContent === count && nameNode.textContent === name) return actionsChanged;
  countNode.textContent = count;
  countNode.hidden = !count;
  nameNode.textContent = name;
  return true;
}

function refreshPoweredActions(row, item, info) {
  const list = row.querySelector(".swade-hud-powered-actions");
  const actions = info.status === "Ready" && !hudControlHidden(item)
    ? (game.modules.get(BETTER_COMBAT)?.api?.armedPoweredActions?.(item) ?? [])
      .map(({id, name, cost}) => ({id, name, cost}))
    : [];
  const signature = JSON.stringify(actions);
  if (list.dataset.actions === signature) return false;
  list.dataset.actions = signature;
  list.hidden = !actions.length;
  list.replaceChildren(...actions.map(({id, name, cost}) => {
    const entry = document.createElement("li");
    const detail = document.createElement("button");
    detail.type = "button";
    detail.className = "swade-hud-powered-action-info";
    detail.addEventListener("click", event => {
      event.stopPropagation();
      void game.modules.get(BETTER_COMBAT)?.api?.openPoweredActionDescription?.(item, id)
        ?.catch(error => ui.notifications.error(error.message));
    });
    const indicator = document.createElement("span");
    indicator.className = "swade-hud-powered-action-dot";
    indicator.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.textContent = name;
    const charges = document.createElement("span");
    charges.textContent = `[${cost}]`;
    charges.setAttribute("aria-label", `${cost} ${cost === 1 ? "charge" : "charges"}`);
    detail.append(indicator, label, charges);
    entry.append(detail);
    return entry;
  }));
  return true;
}

function supplyRow(item, canReload, charge) {
  const info = charge ? chargeDetails(item) : ammoDetails(item);
  if (!info || !charge && !info.capacity && !info.rounds) return null;
  const row = document.createElement("div");
  row.className = "swade-hud-shortcut-ammo";
  row.dataset.supply = charge ? "charge" : "ammo";
  const detail = document.createElement("button");
  detail.type = "button";
  detail.className = "swade-hud-shortcut-ammo-info";
  detail.title = charge ? "Charge details" : "Ammunition details";
  const text = charge ? chargeRowText(info) : ammoRowText(info);
  const count = document.createElement("strong");
  count.textContent = text.count;
  count.hidden = !text.count;
  const name = document.createElement("span");
  name.textContent = text.name;
  detail.append(count, name);
  detail.addEventListener("click", event => {
    event.stopPropagation();
    void showSupplyDetails(item, charge).catch(error => ui.notifications.error(error.message));
  });
  row.append(detail);
  if (canReload) {
    const reload = document.createElement("button");
    reload.type = "button";
    reload.className = "swade-hud-shortcut-ammo-reload";
    reload.dataset.popupAction = charge ? "charges" : "reload";
    reload.title = charge ? "Manage charges" : "Manage ammunition";
    reload.setAttribute("aria-label", reload.title);
    const icon = document.createElement("i");
    icon.className = "fa-solid " + (charge ? "fa-battery-full fa-rotate-270" : "fa-arrows-rotate fa-arrows-rotate-reverse");
    icon.setAttribute("aria-hidden", "true");
    reload.append(icon);
    row.append(reload);
  }
  if (charge) {
    const list = document.createElement("ul");
    list.className = "swade-hud-powered-actions";
    list.setAttribute("aria-label", "Active powered actions");
    row.append(list);
    refreshPoweredActions(row, item, info);
  }
  return row;
}

export const shortcutAmmoRow = (item, canReload) => supplyRow(item, canReload, false);
export const shortcutChargeRow = (item, canManage) => supplyRow(item, canManage, true);

function supplyTab(item, charge, trackCharge) {
  const info = charge ? chargeDetails(item) : ammoDetails(item);
  if (!info || !charge && !info.capacity && !info.rounds) return null;
  if (charge && !info.paused && info.profile?.duration > 0) {
    trackCharge?.(() => chargeDetails(item)?.status !== info.status);
  }
  const label = info.name || (charge ? "No charge loaded" : info.rounds ? "Untyped ammunition" : "Empty");
  const slot = document.createElement("span");
  slot.className = "swade-hud-ammo-slot";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "swade-hud-ammo-tab";
  const capacityLabel = info.capacity ? `${info.rounds} / ${info.capacity}` : "";
  button.dataset.tooltipText = [label, capacityLabel, charge && info.name && info.status].filter(Boolean).join(" · ");
  button.dataset.tooltipDirection = "DOWN";
  button.setAttribute("aria-label", `${label}, ${info.rounds} of ${info.capacity} ${charge ? "charges" : "rounds"}. ${charge ? "Charge" : "Ammunition"} details`);
  const count = document.createElement("span");
  count.textContent = info.rounds;
  const capacity = document.createElement("span");
  capacity.className = "swade-hud-ammo-capacity";
  capacity.textContent = info.capacity ? ` / ${info.capacity}` : "";
  button.append(count, capacity);
  button.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    void showSupplyDetails(item, charge).catch(error => ui.notifications.error(error.message));
  });
  slot.append(button);
  return slot;
}

export const ammoTab = item => supplyTab(item, false);
export const chargeTab = (item, trackCharge) => supplyTab(item, true, trackCharge);

async function showSupplyDetails(item, charge) {
  const combat = game.modules.get("swade-better-combat")?.api;
  if (combat?.openSupplyView && (charge || combat.loadedAmmoInfo(item))) return combat.openSupplyView(item, charge);
  const info = charge ? chargeDetails(item) : ammoDetails(item);
  if (!info) return;
  const name = info.name || (charge ? "No charge loaded" : info.rounds ? "Untyped ammunition" : "Empty");
  const content = document.createElement("div");
  const details = document.createElement("section");
  details.className = "standard-form swade-hud-ammo-details";
  content.append(details);
  const header = document.createElement("header");
  const img = document.createElement("img");
  img.src = info.img || "icons/svg/item-bag.svg";
  img.alt = "";
  const heading = document.createElement("strong");
  heading.textContent = name;
  const count = document.createElement("span");
  count.textContent = charge ? [info.status, info.capacity ? `${info.rounds} / ${info.capacity} charges` : "",
    info.timeLeft ? Math.ceil(info.timeLeft / 60) + " min left" : ""].filter(Boolean).join(" · ") : `${info.rounds} / ${info.capacity} rounds`;
  header.append(img, heading, count);
  details.append(header);
  const raw = typeof info.description === "string" ? info.description : info.description?.value;
  if (raw?.trim()) {
    const description = document.createElement("div");
    description.innerHTML = await foundry.applications.ux.TextEditor.implementation.enrichHTML(raw, {relativeTo: item, secrets: item.isOwner});
    details.append(description);
  }
  const p = info.profile;
  if (p) {
    const signed = value => value > 0 ? `+${value}` : String(value);
    const mods = [p.attack && `Attack ${signed(p.attack)}`, p.damage && `Damage ${p.damage}`,
      p.ap && `AP ${signed(p.ap)}`, p.heavy && (charge ? "Heavy Weapon / Armor" : "Heavy Weapon"), p.range && `Range ${p.range}`,
      p.armor && `Armor ${signed(p.armor)}`, p.toughness && `Toughness ${signed(p.toughness)}`, p.raiseDie && `Raise die d${p.raiseDie}`,
      p.flags?.length && `Flags · ${p.flags.join(", ")}`].filter(Boolean);
    if (mods.length) {
      const list = document.createElement("ul");
      for (const modifier of mods) {
        const row = document.createElement("li");
        row.textContent = modifier;
        list.append(row);
      }
      details.append(list);
    }
  }
  return foundry.applications.api.DialogV2.wait({
    classes: ["swade-hud-weapon-dialog"],
    window: {title: charge ? "Charge details" : "Ammunition details"}, position: {width: 370}, content, rejectClose: false,
    buttons: [{action: "close", label: game.i18n.localize("Close"), default: true}]
  });
}
