import {t as sbsI18n} from "./i18n.mjs";
// PF2e HUD's item popup uses the native ApplicationV2 window frame. Retain that
// frame and its item-summary container while enriching SWADE's description.
import { renderItemSummary } from "./item-summary.js";
import { showModifierDialog } from "./modifiers.js";
import { renderItemActions } from "./item-actions.js";
import { refreshShortcutAmmoRow, refreshShortcutChargeRow, weaponActionLabel } from "./weapon-actions.js";
import { raiseHudPanel } from "./panel-focus.js";
export function createItemPopup(actor, item, { actions = false, anchor, configuredOnly = false, placement, attackOnly = false } = {}) {
  if (actions) return createShortcutPopup(actor, item, anchor, configuredOnly, placement, attackOnly);
  const modify = (spec) => showModifierDialog(actor, actor.token, spec)
    .catch((error) => ui.notifications.error(error.message ?? String(error)));
  class ItemPopup extends foundry.applications.api.ApplicationV2 {
    static DEFAULT_OPTIONS = {
      classes: ["swade-hud-popup"],
      position: { width: 550 },
      window: { resizable: false, minimizable: false },
      actions: {
        "send-to-chat": () => item.show(),
      },
    };
    async _renderFrame(options) {
      const frame = await super._renderFrame(options);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "header-control";
      button.dataset.action = "send-to-chat";
      button.title = sbsI18n("swade-hud.UI.Sendtochat_6798b9b16e");
      button.setAttribute("aria-label", sbsI18n("swade-hud.UI.Sendtochat_6798b9b16e"));
      button.innerHTML = `<i class="fa-solid fa-message" aria-hidden="true"></i>`;
      frame.querySelector(".window-title")?.insertAdjacentElement("afterend", button);
      if (item.type === "skill") frame.querySelector(".window-title")?.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        modify({kind:"skill",itemId:item.id});
      });
      return frame;
    }
    async _renderHTML() {
      const summary = await renderItemSummary(actor, item);
      summary.addEventListener("contextmenu",(event)=>{
        const target = event.target.closest("[data-modifier]");
        if (!target) return;
        event.preventDefault();
        modify({kind:target.dataset.modifier,itemId:target.dataset.itemId,key:target.dataset.attribute});
      });
      return summary;
    }
    _replaceHTML(result, content) { content.replaceChildren(result); }
  }
  return new ItemPopup({
    id: "swade-hud-item-" + item.id,
    window: { title: actor.name + " - " + item.name },
  });
}

function createShortcutPopup(actor, item, anchor, configuredOnly, placement, attackOnly) {
  class ShortcutPopup extends foundry.applications.api.ApplicationV2 {
    shortcutItemUuid = item.uuid;
    shortcutPlacement = placement;
    static DEFAULT_OPTIONS = {
      classes: ["application", "swade-hud-popup", "swade-hud-shortcut-popup"],
      window: { frame: false, positioned: true, resizable: false, minimizable: false },
      position: { width: "auto", height: "auto" },
    };
    async _renderFrame(options) {
      const frame = await super._renderFrame(options);
      frame.addEventListener("pointerdown", () => raiseHudPanel(frame), { capture: true });
      return frame;
    }
    async _renderHTML() {
      return renderItemActions(actor, item, async () => {
        if (!this.element?.isConnected) return;
        if (!actor.items.has(item.id)) return this.close({ animate: false });
        await this.render({ force: true });
        this.positionAtShortcut();
      }, { compact: true, configuredOnly, attackOnly });
    }
    _replaceHTML(result, content) { content.replaceChildren(result); }
    close(options = {}) {
      if (this.element) this.element.style.visibility = "hidden";
      return super.close({...options, animate: false});
    }
    refreshAmmo() { refreshShortcutAmmoRow(this.element, item); }
    refreshCharge() { return refreshShortcutChargeRow(this.element, item); }
    refreshUses() {
      const key = "bc-gear-toggle";
      const label = this.element?.querySelector(`[data-popup-action="${key}"] > span`);
      const action = item.system.actions?.additional?.[key];
      if (label && action) {
        const text = weaponActionLabel(item, key, action);
        if (label.textContent !== text) label.textContent = text;
      }
    }
    positionAtShortcut() {
      const target = typeof anchor === "function" ? anchor() : anchor;
      if (!target?.isConnected || !this.element?.isConnected) return;
      const bounds = target.getBoundingClientRect();
      const panel = this.element.getBoundingClientRect();
      const left = Math.max(5, Math.min(innerWidth - panel.width - 5, bounds.left + (bounds.width - panel.width) / 2));
      const above = bounds.top - panel.height - 8;
      const below = bounds.bottom + 8;
      const fitsBelow = below + panel.height <= innerHeight - 5;
      const top = (placement === "below" && fitsBelow) || above < 5
        ? Math.max(5, Math.min(innerHeight - panel.height - 5, below)) : above;
      this.setPosition({ left, top });
    }
  }
  return new ShortcutPopup({ id: "swade-hud-shortcut-" + item.id });
}
