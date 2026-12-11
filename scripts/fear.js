import {t} from "./i18n.mjs";
import {findEdge, isFearless, withActionEdges} from "./basic-actions.js";
import {rollAttribute} from "./swade.js";
import {bennyPool} from "./bennies.js";
import {rerollNativeTrait} from "./reaction-reroll.js";

const text = (key, data) => t(`swade-hud.CoreRules.${key}`, data);

export function fearOutcome(kind, wildCard, critical, successes) {
  if (!critical && successes > 0) return {table: false};
  if (kind === "nausea") return {shaken: true, fatigue: true, table: critical};
  return wildCard ? {table: true, bonus: critical ? 2 : 0} : {panic: true, shaken: true, table: false};
}

async function settleFear(actor, initial) {
  let roll = initial;
  while (roll.isCritfail ? game.settings?.get("swade", "dumbLuck") : !(roll.successes > 0)) {
    const pool = bennyPool(actor);
    const message = game.messages?.get(roll.messageId);
    if (!pool.editable || pool.value === 0 || typeof message?.rolls?.[0]?.reroll !== "function") break;
    const choice = await foundry.applications.api.DialogV2.wait({
      window: {title: text("FearHeading")}, content: `<p>${text("ResolveFear")}</p>`, rejectClose: false,
      buttons: [
        {action: "resolve", label: text("ApplyFearResult"), default: true},
        {action: "reroll", label: text("FearReroll", {count: pool.value})}
      ]
    });
    if (choice !== "reroll") return choice === "resolve" ? roll : null;
    const current = bennyPool(actor);
    if (!current.editable || current.value === 0 || await current.owner.spendBenny() === false) return null;
    const next = await rerollNativeTrait(message, "benny", actor);
    if (!next) return roll;
    if (roll.isCritfail || next.isCritfail || next.total > roll.total) roll = next;
  }
  return roll;
}

function coreFearTable(actor, modifier) {
  const table = game.modules.get("swade-core-rules")?.api?.macros?.coreFearDialog;
  if (!table) return ui.notifications.warn(t("swade-hud.UI.EnableSavageWorldsAdventureEditionCore_32904bdb2c"));
  // The Core Rules macro owns the table and its consequences. Its v14 dialog is
  // the public entry point, so pass the already chosen modifier into that form.
  const cleanup = () => { clearTimeout(timeout); Hooks.off("renderDialogV2", hook); };
  const hook = Hooks.on("renderDialogV2", (app, form) => {
    const modifierInput = form.classList.contains("swade-core-rules") && form.querySelector('input[name="fear"]');
    if (!modifierInput) return;
    cleanup();
    modifierInput.value = modifier;
    app.element.querySelector('button[data-action="ok"]')?.click();
  });
  const timeout = setTimeout(cleanup, 5000);
  try { table(actor); }
  catch (error) { cleanup(); throw error; }
}

export async function fear(actor) {
  if (isFearless(actor)) return ui.notifications.info(text("FearlessFear", {name: actor.name}));
  const title = text("FearHeading");
  const values = await foundry.applications.api.DialogV2.prompt({
    window: {title}, rejectClose: false,
    content: `<div class="standard-form">
      <div class="form-group"><label for="hud-fear-kind">${text("FearKind")}</label><select id="hud-fear-kind" name="kind">
        <option value="terror">${text("FearTerror")}</option><option value="nausea">${text("FearNausea")}</option>
      </select></div>
      <div class="form-group"><label for="hud-fear-penalty">${text("FearPenalty")}</label>
        <input id="hud-fear-penalty" type="number" name="penalty" value="0" max="0" step="1" required>
      </div></div>`,
    ok: {label: title, callback: (_event, button) => ({
      kind: button.form.elements.kind.value, penalty: button.form.elements.penalty.valueAsNumber
    })}
  });
  if (!values || !Number.isSafeInteger(values.penalty) || values.penalty > 0) return;
  const {kind, penalty} = values;
  const brave = findEdge(actor, "brave");
  const additionalMods = penalty ? [{label: text("FearPenalty"), value: penalty}] : [];
  const initial = await withActionEdges(actor, additionalMods, brave ? [[brave, 2]] : [],
    () => rollAttribute(actor, "spirit", {title, flavour: title, additionalMods, effectFlags: ["fear"]}));
  if (!initial) return;
  const roll = await settleFear(actor, initial);
  if (!roll || !actor.isOwner) return;
  const result = fearOutcome(kind, actor.isWildcard, roll.isCritfail, roll.successes);
  if (result.shaken && !actor.statuses.has("shaken")) await actor.toggleActiveEffect("shaken", {active: true});
  if (result.fatigue && actor.system.fatigue) {
    const {value, max} = actor.system.fatigue;
    if (value <= max) {
      await actor.update({"system.fatigue.value": value + 1});
      if (value === max && !actor.statuses.has("incapacitated")) await actor.toggleActiveEffect("incapacitated", {active: true});
    }
  }
  if (result.panic) {
    ui.notifications.info(text("PanicMovement", {name: actor.name}));
    await actor.rollRunningDie?.();
  }
  if (result.table) coreFearTable(actor, -penalty + (result.bonus ?? 0) - (brave ? 2 : 0));
}
