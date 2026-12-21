import { SwadeHUD, isOwnedPlayerCharacter } from "./hud.js";
import { MODULE_ID, useItem } from "./swade.js";
import { initializePrototypeSize, onActorSizeChange, onSizeEffectChange, preparePrototypeSizeUpdate } from "./scale.js";
import { registerSettings, migrateSettings } from "./settings.js";
import { bennyPool } from "./bennies.js";
import { decorateToolsChatMessage } from "./tools-chat.js";
import { DistanceOverlay } from "./distance.js";
import { RollInsights } from "./roll-insights.js";
import { installToolsDialogOverride } from "./tools-dialogs.js";
import { decoratePowerCastMessage, renderPowerCastCard, trackPowerCastDialog } from "./power-chat.js";
import { patchTargetedDamageDialog } from "./targeted-damage.js";
import { decorateWeaponMessage, renderWeaponMessage } from "./attack-options.js";
import { adjustChaseAttackModifiers, registerTestQuery, renderTestRaiseNote } from "./basic-actions.js";
import { registerMountedStatus } from "./effects.js";
import { consumeSupport, installToolsSupport, markSupportRoll, registerSupportQuery } from "./support.js";
import { renderGrappleCard } from "./grapple-chat.js";
import { decorateBreakFreeMessage, markBreakFreeRoll, onGrappleEffect, renderBreakFreeResult, resolveOpposedBreakFree } from "./grappling.js";
import { installToolsRunning } from "./running.js";
import { registerBruiseTreatment } from "./bumps-and-bruises.js";

const hud = new SwadeHUD();
for (const type of ["dragover", "drop"])
  document.addEventListener(type, event => hud.guardNativeHotbarDrop(event), true);
let advancedTargeting = false;
const distance = new DistanceOverlay(() => hud.resolveToken(), () => !advancedTargeting && game.settings.get(MODULE_ID, "tokenDistance"));
Hooks.on("sbsAdvancedTargeting", active => {
  advancedTargeting = active;
  distance.refresh();
});
const insights = new RollInsights();
insights.start();
hud.refreshFeatures = () => { distance.refresh(); insights.refreshDialogs(); };
Hooks.on("hoverToken", (token, hovered) => distance.hover(token, hovered));
Hooks.on("canvasTearDown", () => distance.reset());
Hooks.on("preCreateChatMessage", decorateToolsChatMessage);
Hooks.on("preCreateChatMessage", decoratePowerCastMessage);
Hooks.on("preCreateChatMessage", decorateWeaponMessage);
Hooks.on("preCreateChatMessage", decorateBreakFreeMessage);
Hooks.on("swadePreRollAttribute", markBreakFreeRoll);
Hooks.on("swadePreRollSkill", markBreakFreeRoll);
Hooks.on("updateChatMessage", (...args) => resolveOpposedBreakFree(...args).catch(error => hud.report(error)));
Hooks.on("swadeCalculateDefaultAttackMods", adjustChaseAttackModifiers);
Hooks.on("swadePreRollAttribute", (actor, attribute, roll) => markSupportRoll(actor, "attribute", attribute, roll));
Hooks.on("swadePreRollSkill", (actor, skill, roll) => markSupportRoll(actor, "skill", skill.id, roll));
Hooks.on("createChatMessage", (message, _options, userId) => consumeSupport(message, userId).catch(error => hud.report(error)));
Hooks.on("renderChatMessageHTML", (message, html) => {
  renderGrappleCard(message, html).catch(error => hud.report(error));
  renderTestRaiseNote(message, html);
  renderWeaponMessage(message, html, useItem);
  renderBreakFreeResult(message, html);
  renderPowerCastCard(message, html, useItem).catch((error) => console.error("SWADE HUD | Power cast card", error));
});
Hooks.on("renderApplicationV2", (app, html) => {
  trackPowerCastDialog(app);
  if (!game.modules.get("swade-better-combat")?.active) patchTargetedDamageDialog(app, html);
});
const syncSizeEffect = (effect, userId) => onSizeEffectChange(effect, userId).catch((error) => hud.report(error));
Hooks.on("preCreateActor", initializePrototypeSize);
Hooks.on("preUpdateActor", preparePrototypeSizeUpdate);
Hooks.on("updateActor", (actor, changes, options, userId) => {
  onActorSizeChange(actor, changes, options, userId).catch((error) => hud.report(error));
});
const checkGrappleEffect = (effect, removed) => onGrappleEffect(effect, removed).catch(error => hud.report(error));
Hooks.on("createActiveEffect", (effect, _options, userId) => {
  syncSizeEffect(effect, userId);
  checkGrappleEffect(effect);
});
Hooks.on("updateActiveEffect", (effect, _changed, _options, userId) => {
  syncSizeEffect(effect, userId);
  checkGrappleEffect(effect);
});
Hooks.on("deleteActiveEffect", (effect, options, userId) => {
  syncSizeEffect(effect, userId);
  if (!options?.swadeHudGrappleRollback) checkGrappleEffect(effect, true);
});
Hooks.once("init", () => {
  registerSettings();
  registerSupportQuery();
  registerTestQuery();
  registerBruiseTreatment();
  game.modules.get(MODULE_ID).api = hud;
});
Hooks.once("setup", registerMountedStatus);
Hooks.once("ready", async () => {
  await migrateSettings().catch((error) => hud.report(error));
  installToolsDialogOverride().catch((error) => hud.report(error));
  installToolsSupport().catch((error) => hud.report(error));
  installToolsRunning().catch((error) => hud.report(error));
  hud.render();
});
Hooks.on("updateSetting", setting => {
  const key = setting.key ?? setting._source?.key;
  if (key === "swade.noPowerPoints" || (hud.activeSidebar === "items" && [
    "swade-grid-inventory.bulkEnabled", "swade-grid-inventory.equippedWeight",
    "swade-better-money.catalog", "swade.weightUnit",
  ].includes(key))) hud.schedule();
});
Hooks.on("controlToken", (token, controlled) => {
  if (controlled) hud.rememberToken(token);
  hud.schedule();
});
Hooks.on("updateWorldTime", () => hud.refreshEffectTime());
for (const hook of ["canvasReady", "renderHotbar", "createToken", "deleteToken",
  "updateCombat", "deleteCombat", "createCombatant", "deleteCombatant"]) Hooks.on(hook, () => hud.schedule());
Hooks.on("updateCombatant", (combatant, changes) => {
  if (combatant.token !== hud.token?.document && combatant.actor !== hud.actor) return;
  if (["defeated", "group", "groupId", "actorId", "tokenId"].some(key => Object.hasOwn(changes, key))
    || ["roundHeld", "turnLost"].some(key => Object.hasOwn(changes.system ?? {}, key))) hud.schedule();
});
const spatialTokenFields = new Set(["_id", "x", "y", "elevation", "rotation", "movement"]);
Hooks.on("updateToken", (token, changes) => {
  if (token.parent !== canvas.scene || !Object.keys(changes).some(key => !spatialTokenFields.has(key))) return;
  if (token === hud.token?.document || token.object?.controlled) hud.schedule();
});
Hooks.on("canvasTearDown", () => { hud.forgetToken(); hud.hide(); });
Hooks.on("createActor", actor => { if (!actor.pack && isOwnedPlayerCharacter(actor)) hud.schedule(); });
for (const hook of ["updateActor", "deleteActor", "createItem", "updateItem", "deleteItem",
  "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
  Hooks.on(hook, (document, changed) => {
    const actor = document.documentName === "Actor" ? document
      : document.actor ?? document.parent?.actor ?? document.parent;
    if (actor && (actor.uuid === hud.actor?.uuid || actor.uuid === hud.effectPanels.actor?.uuid)) return hud.schedule();
    if (document.documentName === "Actor" && !document.pack && !document.isToken
      && (document.type === "character" || Object.hasOwn(changed ?? {}, "type"))
      && (!hud.actor || hook === "deleteActor" || changed?.ownership || changed?.type)) return hud.schedule();
    const item = document.documentName === "Item" ? document
      : document.documentName === "ActiveEffect" && document.parent?.documentName === "Item" ? document.parent : null;
    if ((changed?.ownership && globalThis.canvas?.tokens?.controlled.some(token => token.actor?.id === actor?.id))
      || (item && hud.actor && hud.shortcuts().some(entry => entry?.uuid === item.uuid))) hud.schedule();
  });
}
Hooks.on("updateUser", (user, changed) => {
  if (user.id === game.user.id && (changed.flags?.[MODULE_ID] || Object.hasOwn(changed, "character"))) hud.schedule();
  if (bennyPool(hud.actor).owner?.id === user.id
    && (changed.flags?.swade || Object.hasOwn(changed, "flags.swade.bennies"))) hud.schedule();
});
window.addEventListener("resize", () => {
  hud.reservePlayersSpace();
  hud.positionSidebar();
  hud.description?.positionAtShortcut?.();
  hud.effectPanels.positionTooltip();
});
