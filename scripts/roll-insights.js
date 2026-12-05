import {t as sbsI18n} from "./i18n.mjs";
import { rollStatistics } from "./roll-statistics.js";
import { toolsForecastContext, toolsForecast } from "./tools-forecast.js";
import { incomingModifiers, attackKind, nativeAttackSnapshot, targetedForecasts } from "./target-forecast.js";

const MODULE = "swade-hud";
const enabled = (key) => game.settings.get(MODULE, key) === true;
const rootOf = (html, app) => html instanceof HTMLElement ? html : html?.[0] ?? app?.element?.[0] ?? app?.element;
const node = (tag, className, text) => { const el = document.createElement(tag); el.className = className; if (text !== undefined) el.textContent = text; return el; };
const sameDocument = (a, b) => a && b && (a === b || (a.uuid && a.uuid === b.uuid));
export function resolveRollFormula(formula, data = {}) {
  let result = String(formula ?? "");
  for (let i = 0; i < 8 && result.includes("@"); i++) {
    const previous = result;
    result = result.replace(/@([\w.]+)/g, (match, path) => {
      const value = path.split(".").reduce((value, key) => value?.[key], data);
      return typeof value === "string" || typeof value === "number" ? "(" + value + ")" : match;
    });
    if (result === previous) break;
  }
  return result;
}
export class RollInsights {
  dialogs = new Map();
  nativeContexts = new WeakMap();
  start() {
    const capture = (actor, skill, roll, _mods, options, attribute) => {
      if (!enabled("successRates")) return;
      const target = game.user.targets?.values().next().value;
      const kind = attackKind(options?.item, skill);
      this.nativeContexts.set(roll, { skill, attribute, target,
        incoming: kind ? incomingModifiers(target?.actor, kind, target) : [] });
    };
    Hooks.on("swadePreRollSkill", (actor, skill, roll, mods, options) => capture(actor, skill, roll, mods, options));
    Hooks.on("swadePreRollAttribute", (actor, attribute, roll, mods, options) => capture(actor, null, roll, mods, options, attribute));
    Hooks.on("renderApplicationV2", (app, html) => this.dialog(app, rootOf(html, app), !app.ctx?.roll));
    Hooks.on("renderDialog", (app, html) => this.dialog(app, rootOf(html, app), true));
    Hooks.on("closeApplicationV2", (app) => this.forgetDialog(app));
    Hooks.on("closeDialog", (app) => this.forgetDialog(app));
    Hooks.on("targetToken", (user) => { if (user.id === game.user.id) this.refreshDialogs(); });
    for (const hook of ["updateActor", "updateItem", "createItem", "deleteItem",
      "createActiveEffect", "updateActiveEffect", "deleteActiveEffect", "updateToken"]) {
      Hooks.on(hook, document => this.refreshDialogs(document));
    }
  }
  forgetDialog(app) {
    const state = this.dialogs.get(app);
    if (!state) return;
    state.abort.abort();
    if (state.frame != null) cancelAnimationFrame(state.frame);
    this.dialogs.delete(app);
  }
  scheduleDialog(app, state) {
    // Drop stale async forecasts as soon as their inputs change.
    state.version++;
    if (state.frame != null) return;
    state.frame = requestAnimationFrame(() => {
      state.frame = null;
      if (state.root.isConnected) void this.updateDialog(app, state);
    });
  }
  dialog(app, root, tools) {
    if (!root || (tools && (!game.modules.get("swade-tools")?.active
      || !root.querySelector(".swadetools-itemfulldata,.swadetools-dialog-item")))) return;
    if (!tools && !(app.ctx?.roll && (app.isTraitRoll ?? app.ctx.roll.options?.rollType === "trait"))) return;
    const previous = this.dialogs.get(app);
    this.forgetDialog(app);
    const state = { root, tools, version: 0, abort: new AbortController(), target: previous?.target ?? (Number(app.ctx?.roll?.targetNumber) || 4),
      toolsExpanded: previous?.toolsExpanded,
      targets: previous?.targets ?? new Map(), snapshot: previous?.snapshot };
    this.dialogs.set(app, state);
    const schedule = () => this.scheduleDialog(app, state);
    root.addEventListener("input", (event) => { if (!event.target.closest(".success-target")) schedule(); }, { signal: state.abort.signal });
    root.addEventListener("change", schedule, { signal: state.abort.signal });
    root.addEventListener("click", (event) => {
      if (!event.target.closest(".swade-hud-roll-insights, .submit-roll")) schedule();
    }, { signal: state.abort.signal });
    if (tools) for (const name of ["pointerover", "focusin"]) root.addEventListener(name, (event) => {
      const button = event.target.closest(".dialog-button[data-button]");
      if (button && button.dataset.button !== state.toolsAction) { state.toolsAction = button.dataset.button; schedule(); }
    }, { signal: state.abort.signal });
    // The roll controls can paint before the optional forecast is calculated.
    state.frame = requestAnimationFrame(() => {
      state.frame = null;
      this.scheduleDialog(app, state);
    });
  }
  sizeToolsDialog(app, state, expanded) {
    if (!state.tools) return;
    const { root } = state;
    const wasExpanded = root.classList.contains("swade-hud-tools-insights") || state.toolsExpanded;
    root.classList.toggle("swade-hud-tools-insights", expanded);
    if (!expanded && !wasExpanded) return;
    // Re-measure the actual content, including the probabilities. A fixed multiple of
    // the original window height leaves large empty areas in short dialogs.
    app.setPosition({ height: "auto" });
    const bounds = root.getBoundingClientRect(), scale = app.position?.scale || 1;
    const height = Math.min(bounds.height / scale, Math.max(100, innerHeight - 16) / scale);
    const top = Math.max(8, Math.min(bounds.top, innerHeight - height * scale - 8));
    app.setPosition({ height, top });
    state.toolsExpanded = expanded;
  }
  async updateDialog(app, state) {
    const version = ++state.version, { root } = state;
    let panel = root.querySelector(".swade-hud-roll-insights");
    if (!enabled("successRates")) { panel?.remove(); this.sizeToolsDialog(app, state, false); return; }
    let forecasts = [];
    try {
      let forecast;
      if (state.tools) {
        const context = toolsForecastContext(app, root);
        if (!context) return;
        forecast = await toolsForecast(context, root, state.toolsAction);
      } else {
        const roll = app.ctx.roll;
        state.snapshot ??= nativeAttackSnapshot(app, this.nativeContexts.get(roll));
        const formulaText = root.querySelector(".formula textarea")?.value ?? roll.formula;
        const pending = root.querySelector(".new-modifier-value")?.value?.trim();
        const data = formulaText.includes("@") || pending?.includes("@")
          ? app.ctx.actor?.getRollData?.(false) ?? app.ctx.item?.actor?.getRollData?.(false) ?? roll.data ?? {} : {};
        let formula = resolveRollFormula(formulaText, data);
        if (pending) formula += "+(" + resolveRollFormula(pending, data) + ")";
        const map = Number(root.querySelector('[name="map"]:checked')?.value) || 0;
        if (map) formula += "+(" + map + ")";
        forecast = { formula, actor: app.ctx.actor, item: app.ctx.item, skill: state.snapshot?.skill, attribute: state.snapshot?.attribute,
          extra: !app.ctx.actor?.isWildcard && !/dw\d*/i.test(formula),
          bestShot: /\}kh[2-9]/.test(formula), label: /\}kh[2-9]/.test(formula) ? sbsI18n("swade-hud.UI.Bestshotinvolley_000f8c9311") : "" };
      }
      if (forecast) forecasts = await targetedForecasts(forecast, state.snapshot);
    } catch { forecasts = [{ unavailable: true }]; }
    if (version !== state.version || this.dialogs.get(app) !== state) return;
    if (!panel) {
      panel = node("section", "swade-hud-roll-insights");
      const footer = root.querySelector(".form-footer,.dialog-buttons");
      if (footer) { if (state.tools) footer.after(panel); else footer.before(panel); }
      else (root.querySelector(".window-content,.dialog-content") ?? root).append(panel);
    }
    const scrollTop = panel.scrollTop;
    panel.replaceChildren();
    for (const forecast of forecasts) {
      const revealTarget = forecast.revealDefense !== false;
      const targetNumber = forecast.targetKey ? (revealTarget ? state.targets.get(forecast.targetKey) : undefined) ?? forecast.target : state.target;
      const statistics = forecast.unavailable ? null : rollStatistics(forecast.formula, { trait: true, target: targetNumber, bestShot: forecast.bestShot });
      if (!statistics) { panel.append(node("p", "insight-unavailable", sbsI18n("swade-hud.UI.Estimateunavailableforthisformula_0f5f91f7aa"))); continue; }
      const heading = node(revealTarget ? "label" : "div", "success-heading", forecast.targetName ? forecast.targetName + (revealTarget ? " · " + forecast.defense : "") : forecast.label || sbsI18n("swade-hud.UI.Successrate_49da60f8a2"));
      // Do not put an enemy's TN in hidden inputs, tooltips or ARIA text.
      // Players retain the probability preview without its defense breakdown.
      if (revealTarget) {
        const target = node("input", "success-target"); target.type = "number"; target.step = "1"; target.value = targetNumber;
        target.setAttribute("aria-label", sbsI18n("swade-hud.UI.Previewtargetnumber_02545ee211")); target.title = sbsI18n("swade-hud.UI.Previewtargetnumberthisdoesnot_4fad634b42");
        target.addEventListener("change", () => { const value = Number(target.value); if (Number.isFinite(value)) { if (forecast.targetKey) state.targets.set(forecast.targetKey, value); else state.target = value; } });
        heading.append(node("span", "", sbsI18n("swade-hud.UI.TN_57adf80633")), target);
      }
      const bar = node("div", "success-bar"), legend = node("div", "success-legend");
      [forecast.extra ? sbsI18n("swade-hud.UI.CritFail_1285ad3d44") : sbsI18n("swade-hud.UI.CritFail_c4b1523d74"), sbsI18n("swade-hud.UI.Fail_09230b3dbc"), sbsI18n("swade-hud.UI.Success_c88a0b9074"), sbsI18n("swade-hud.UI.Raise_0fd3685adc")].forEach((name, i) => {
        const probability = i === 3 ? statistics.outcomes[3] + statistics.outcomes[4] : statistics.outcomes[i];
        const segment = node("span", "outcome outcome-" + i); segment.style.width = (probability * 100) + "%";
        const description = name + ": " + (probability * 100).toFixed(1) + "%";
        segment.title = description; segment.setAttribute("aria-label", description);
        bar.append(segment);
        const label = node("span", "outcome-label outcome-" + i, name + " " + (probability * 100).toFixed(1) + "%"); legend.append(label);
      });
      bar.setAttribute("role", "img"); bar.setAttribute("aria-label", [...legend.children].map((el) => el.textContent).join(", "));
      panel.append(heading, bar, legend);
      if (revealTarget && forecast.defenseDetails) panel.append(node("small", "insight-note", forecast.defenseDetails));
      if (forecast.extra) panel.append(node("small", "insight-note", sbsI18n("swade-hud.UI.Criticalfailurecandidatenativeconfirmationstill_6bbcc8767a")));
    }
    panel.scrollTop = scrollTop;
    if (!panel.children.length) panel.remove();
    this.sizeToolsDialog(app, state, panel.children.length > 0);
  }
  refreshDialogs(changed) {
    if (!this.dialogs.size) return;
    const actor = changed?.documentName === "Actor" ? changed : changed?.actor ?? changed?.parent?.actor;
    const targetChanged = changed && Array.from(game.user.targets ?? []).some(token =>
      sameDocument(token.document, changed) || sameDocument(token.actor, actor));
    for (const [app, state] of this.dialogs) {
      if (!state.root.isConnected) {
        this.forgetDialog(app);
        continue;
      }
      const context = state.tools ? toolsForecastContext(app, state.root) : app.ctx;
      if (!changed || targetChanged || sameDocument(context?.actor, actor) || sameDocument(context?.item, changed)) {
        this.scheduleDialog(app, state);
      }
    }
  }
}
