import { isAttackWeapon, MODULE_ID, SWADE_TOOLS_SETTING, SWADE_TOOLS_GLOBAL_SETTING } from "./swade.js";
import { TARGETED_DAMAGE_SOAK_SETTING } from "./targeted-damage.js";

const playerVisibilitySettings = [
  "hidePowerActions", "hideWeaponActions", "hideItemActions", "hidePowerDamage",
  "hidePowerTemplates", "hideWeaponDamage", "hideWeaponTemplates",
];

export function hudControlHidden(item, category = "Actions") {
  if (globalThis.game?.user?.isGM !== false) return false;
  const kind = item.type === "power" ? "Power" : isAttackWeapon(item) ? "Weapon" : "Item";
  if (kind === "Item" && category !== "Actions") return false;
  return game.settings.get(MODULE_ID, "hide" + kind + category) === true;
}

export function hudActionHidden(item, action) {
  const damage = isAttackWeapon(item) || item.type === "power";
  return hudControlHidden(item, damage && action?.type === "damage" ? "Damage" : "Actions");
}

export function registerSettings() {
  for (const key of playerVisibilitySettings) {
    game.settings.register(MODULE_ID, key, {
      name: "SWADEHUD.settings." + key + ".name",
      hint: "SWADEHUD.settings.hidePlayerControlsHint",
      scope: "world", config: true, type: Boolean, default: false, requiresReload: false,
      onChange: () => {
        const hud = game.modules.get(MODULE_ID)?.api;
        if (hud?.description?.shortcutItemUuid) hud.closeDescription();
        hud?.schedule();
      },
    });
  }
  game.settings.register(MODULE_ID, "basicActionSkillNames", {
    name: "SWADEHUD.settings.basicActionSkillNames.name",
    hint: "SWADEHUD.settings.basicActionSkillNames.hint",
    scope: "world", config: true, type: String, default: "", requiresReload: false,
  });
  game.settings.register(MODULE_ID, SWADE_TOOLS_SETTING, {
    name: "SWADEHUD.settings.disableSwadeToolsDialogs.name",
    hint: "SWADEHUD.settings.disableSwadeToolsDialogs.hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    requiresReload: false,
  });
  game.settings.register(MODULE_ID, SWADE_TOOLS_GLOBAL_SETTING, {
    name: "SWADEHUD.settings.disableSwadeToolsDialogsGlobally.name",
    hint: "SWADEHUD.settings.disableSwadeToolsDialogsGlobally.hint",
    scope: "client", config: true, type: Boolean, default: false, requiresReload: false,
  });
  for (const key of ["tokenDistance", "successRates"]) {
    game.settings.register(MODULE_ID, key, {
      name: "SWADEHUD.settings." + key + ".name",
      hint: "SWADEHUD.settings." + key + ".hint",
      scope: "client", config: true, type: Boolean, default: true, requiresReload: false,
      onChange: () => game.modules.get(MODULE_ID)?.api?.refreshFeatures?.(),
    });
  }
  game.settings.register(MODULE_ID, TARGETED_DAMAGE_SOAK_SETTING, {
    name: "SWADEHUD.settings.fixTargetedDamageSoak.name",
    hint: "SWADEHUD.settings.fixTargetedDamageSoak.hint",
    scope: "client", config: true, type: Boolean, default: true, requiresReload: false,
  });
}

export async function migrateSettings() {
  const storage = game.settings.storage?.get("client");
  if (!storage || storage.getItem(MODULE_ID + "." + SWADE_TOOLS_SETTING) !== null) return;
  // Preserve the previous dialog choice when changing from an opt-in setting
  // to an opt-out setting. An explicitly saved new preference always wins.
  const legacy = storage.getItem(MODULE_ID + ".useSwadeToolsDialogs");
  if (legacy === "true" || legacy === "false") {
    await game.settings.set(MODULE_ID, SWADE_TOOLS_SETTING, legacy === "false");
  }
}
