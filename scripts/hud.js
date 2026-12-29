import { t as sbsI18n } from "./i18n.mjs"
import {
   MODULE_ID,
   ATTRIBUTES,
   SIDEBARS,
   PHYSICAL,
   localize,
   itemsOf,
   sorted,
   canRollSkills,
   dieLabel,
   powerPools,
   statusDefinitions,
   hasStatus,
   useItem,
   adjustResource,
   updatePool,
   rollAttribute,
   rollSkill,
   rollRunning,
   recoverShaken,
   hasSwadeToolsItemDialog,
   openSwadeToolsItemDialog,
   isAttackWeapon,
} from "./swade.js"
import { createItemPopup } from "./popup.js"
import { raiseHudPanel } from "./panel-focus.js"
import {
   EffectPanels,
   activeEffects,
   actorEffects,
   confirmEffectDeletion,
   nonSystemEffects,
   effectDuration,
   findStatusEffect,
   openStatusEffect,
   statusEffectDocument,
   showCoverDialog,
   showTimedStatusDialog,
   toggleHudStatus,
   reactionEffect,
   toggleReactionEffect,
} from "./effects.js"
import { dispositionDetails, showDispositionDialog } from "./disposition.js"
import {
   powerTemplates,
   placePowerTemplate,
   isTemplateRange,
   isBoostLowerTrait,
   powerPoolUsesNoPP,
   powerCostPresentation,
} from "./powers.js"
import { showModifierDialog } from "./modifiers.js"
import {
   actionKind,
   actionUsesSkill,
   basicActionLabel,
   COMMON_SKILL_ACTIONS,
   commonSkillActionLabel,
   coreSkillDocument,
   generateBasicActions,
   isChaseAction,
   isBreakFreeAction,
   isResistanceOnlyAction,
   isOpposedAction,
   isUnskilledAttempt,
   rollCommonSkillAction,
   skillActions,
} from "./basic-actions.js"
import {
   holdCombatant,
   naturalHealingCooldown,
   runExtra,
   EXTRAS,
} from "./extras.js"
import {
   attackOptions,
   attackOptionState,
   setAttackOption,
} from "./attack-options.js"
import { itemShortcutActions } from "./item-actions.js"
import { hudActionHidden, hudControlHidden } from "./settings.js"
import { ammoTab, chargeTab, weaponActionLabel, weaponFiringOptions } from "./weapon-actions.js"
import { bennyPool } from "./bennies.js"
import {
   actorSize,
   adjustScale,
   applySizeChange,
   showSizeDialog,
   showSizeReference,
} from "./scale.js"

const ITEM_CONTEXT_TARGET = ".item[data-item-id], .variants[data-item-id]"
export const isOwnedPlayerCharacter = actor => actor?.type === "character" && actor.isOwner

const validShortcutSlot = index => Number.isInteger(index) && index >= 0 && index < 18
function toggleFavorite(saved, id) {
   const favorites = new Set(saved ?? [])
   if (favorites.has(id)) favorites.delete(id)
   else favorites.add(id)
   return [...favorites]
}

const EQUIPMENT_MODES = [
   [0, "Stored", "fa-archive"],
   [1, "Carried", "fa-shopping-bag"],
   [2, "OffHand", "fa-hand-paper"],
   [3, "Equipped", "fa-tshirt"],
   [4, "MainHand", "fa-hand-paper fa-flip-horizontal"],
   [5, "TwoHands", "fa-sign-language"],
]
const PORTRAITS_PER_PAGE = 3
const HUD_DRAG_TYPE = "application/x-swade-hud"

function styleTier(item, parts) {
   game.modules?.get?.("swade-better-money")?.api?.styleItemTier?.(item, parts)
}

function node(tag, className, text) {
   const el = document.createElement(tag)
   if (className) el.className = className
   if (text !== undefined) el.textContent = String(text)
   return el
}

function coatingIcons(item, hoverable = false) {
   const effects = game.modules
      .get("swade-better-usables")
      ?.api?.getCoatingEffects?.(item)
   if (!effects?.length) return
   const icons = node("span", "swade-hud-coatings")
   if (!hoverable) icons.setAttribute("aria-hidden", "true")
   for (const effect of effects) {
      const image = node("img")
      image.src = effect.img
      image.alt = hoverable ? effect.name : ""
      image.draggable = false
      if (hoverable) image.title = effect.name
      icons.append(image)
   }
   return icons
}
function icon(name, classes = "") {
   const el = node("i", "fa-solid " + name + (classes ? " " + classes : ""))
   el.setAttribute("aria-hidden", "true")
   return el
}
function link(parent, action, glyph, text, title, data = {}) {
   const el = node("a")
   el.tabIndex = 0
   el.setAttribute("role", "button")
   el.dataset.action = action
   Object.assign(el.dataset, data)
   if (title) {
      el.title = title
      el.setAttribute("aria-label", title)
   }
   if (glyph) el.append(icon(glyph))
   if (text !== undefined && text !== "") el.append(node("span", "", text))
   parent.append(el)
   return el
}
function panel(root, name) {
   const el = node("div")
   el.dataset.panel = name
   root.append(el)
   return el
}
function input(parent, value, data = {}, small = false) {
   const el = node("input", small ? "small text-number" : "text-number")
   el.type = "number"
   el.min = "0"
   el.value = String(value ?? 0)
   Object.assign(el.dataset, data)
   parent.append(el)
   return el
}
function header(parent, label) {
   const el = node("header")
   el.append(node("div", "name", label))
   parent.append(el)
   return el
}
function weightLabel(value) {
   if (
      value === null ||
      value === undefined ||
      value === "" ||
      !Number.isFinite(Number(value))
   )
      return "—"
   return String(Math.round(Number(value) * 10) / 10)
}

export class SwadeHUD {
   actor = null
   token = null
   element = null
   characterPicker = null
   characterPickerPage = 0
   pickerHotbar = null
   pickedActorId = null
   pickerForced = false
   sidebar = null
   activeSidebar = null
   description = null
   page = 0
   showEffects = true
   queued = false
   hotbarHome = null
   shortcutDropTarget = null
   layoutObserver = null
   layoutHost = null
   tooltip = null
   sidebarContextMenu = null
   equipmentContextMenu = null
   effectPanels = new EffectPanels((error) => this.report(error))
   lastOwnedTokenId = null
   lastScene = null
   canvasPointer = null
   pendingSkillExpansion = new Map()
   skillExpansionWrite = Promise.resolve()
   profileWrite = Promise.resolve()
   filteredSkillExpansion = new Map()
   timedListEffects = new Map()
   timedChargeChecks = []

   constructor() {
      document.addEventListener("keydown", (event) => this.onKey(event))
      document.addEventListener(
         "pointerdown",
         (event) => this.onCanvasPointerDown(event),
         true,
      )
      document.addEventListener(
         "pointermove",
         (event) => this.onCanvasPointerMove(event),
         true,
      )
      document.addEventListener(
         "pointerup",
         (event) => this.onCanvasPointerUp(event),
         true,
      )
      document.addEventListener(
         "pointercancel",
         (event) => {
            if (event.pointerId === this.canvasPointer?.id)
               this.canvasPointer = null
         },
         true,
      )
   }
   onCanvasPointerDown(event) {
      // Token clicks use the same PIXI board. Dialogs and other Foundry UI can
      // contain their own canvases, so only the scene's board should dismiss us.
      const board = document.getElementById("board")
      if (!board || !event.composedPath().includes(board)) return
      this.canvasPointer = {
         id: event.pointerId,
         x: event.clientX,
         y: event.clientY,
         board,
      }
   }
   onCanvasPointerMove(event) {
      const pointer = this.canvasPointer
      if (
         pointer?.id === event.pointerId &&
         Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 4
      ) {
         this.canvasPointer = null
      }
   }
   onCanvasPointerUp(event) {
      this.onCanvasPointerMove(event)
      const pointer = this.canvasPointer
      if (!pointer || pointer.id !== event.pointerId) return
      this.canvasPointer = null
      if (!event.composedPath().includes(pointer.board)) return
      this.dismissCanvasPanels()
   }
   dismissCanvasPanels() {
      this.closeSidebar()
      this.closeDescription()
      this.hideTooltip()
      this.effectPanels.hideTooltip()
   }
   schedule() {
      if (this.queued) return
      this.queued = true
      requestAnimationFrame(() => {
         this.queued = false
         this.render()
      })
   }
   get profileKey() {
      return this.actor?.token
         ? this.actor.id + "-" + this.actor.token.id
         : this.actor?.id
   }
   get profiles() {
      return game.user.getFlag(MODULE_ID, "profiles") ?? {}
   }
   get profile() {
      return this.profiles[this.profileKey] ?? {}
   }
   effectFavoriteKey(effect) {
      return game.user.isGM
         ? "effect-name:" + effect.name.normalize("NFKC").trim().toLocaleLowerCase()
         : "effect:" + effect.uuid
   }
   get effectFavorites() {
      if (!game.user.isGM) return this.profile.effectFavorites ?? []
      const saved = game.user.getFlag(MODULE_ID, "gmEffectFavorites")
      if (saved) return saved
      // Collect pre-existing GM stars when first switching to shared favorites.
      return Object.values(this.profiles).flatMap(profile =>
         (profile.effectFavorites ?? []).map(key => {
            if (!key.startsWith("effect:")) return key
            const effect = fromUuidSync(key.slice("effect:".length))
            return effect ? this.effectFavoriteKey(effect) : key
         }),
      )
   }
   get owned() {
      return Boolean(this.actor?.isOwner)
   }
   get appearance() {
      return game.user.getFlag(MODULE_ID, "appearance") ?? {}
   }

   resolveToken() {
      if (this.pickerForced) return null
      if (this.pickedActorId) {
         const actor = this.pickedActor
         if (!actor) return null
         const layer = globalThis.canvas?.tokens
         const matches = token => this.ownsToken(token) && token.actor.uuid === actor.uuid
         return layer?.controlled?.find(matches) ?? layer?.placeables?.find(matches) ?? null
      }
      const scene = globalThis.canvas?.scene?.id ?? "canvas"
      if (this.lastScene !== scene) this.forgetToken()
      const controlled = (globalThis.canvas?.tokens?.controlled ?? []).filter(
         (token) => this.ownsToken(token),
      )
      const selected =
         controlled.find((token) => token.id === this.lastOwnedTokenId) ??
         controlled.at(-1)
      if (selected) this.rememberToken(selected)
      if (selected) return selected
      const retained = this.lastOwnedTokenId
         ? globalThis.canvas?.tokens?.get(this.lastOwnedTokenId)
         : null
      if (this.ownsToken(retained)) return retained
      this.forgetToken()
      return null
   }
   ownsToken(token) {
      return Boolean(token?.actor?.isOwner && token.document?.isOwner !== false)
   }
   rememberToken(token) {
      if (!this.ownsToken(token)) return
      this.pickedActorId = null
      this.pickerForced = false
      this.lastOwnedTokenId = token.id
      this.lastScene = globalThis.canvas?.scene?.id ?? "canvas"
   }
   forgetToken() {
      this.lastOwnedTokenId = null
      this.lastScene = globalThis.canvas?.scene?.id ?? "canvas"
   }
   get pickedActor() {
      const actor = this.pickedActorId && game.actors?.get(this.pickedActorId)
      return isOwnedPlayerCharacter(actor) ? actor : null
   }
   openCharacter(actorId, focus) {
      if (!isOwnedPlayerCharacter(game.actors?.get(actorId))) return this.render()
      this.pickedActorId = actorId
      this.pickerForced = false
      this.forgetToken()
      this.render()
      if (focus) this.element?.querySelector('[data-action="show-character-picker"]')?.focus()
   }
   showCharacterPicker(focus) {
      const actorId = this.pickedActorId ?? this.token?.document?.actorId ?? this.actor?.id
      this.pickedActorId = null
      this.pickerForced = true
      this.forgetToken()
      this.render()
      if (focus && this.characterPicker) {
         const portrait = actorId && this.characterPicker.querySelector(`[data-actor-id="${CSS.escape(actorId)}"]`)
         const focusTarget = portrait || this.characterPicker.querySelector("button")
         focusTarget?.focus()
      }
   }
   render() {
      if (!Number.isInteger(this.page) || this.page < 0 || this.page > 2)
         this.page = 0
      const token = this.resolveToken()
      const actor = token?.actor ?? this.pickedActor
      if (!actor?.isOwner || !["character", "npc", "vehicle", "group"].includes(actor.type)) {
         if (this.element || !this.characterPicker) this.hide()
         else this.effectPanels.renderSidebar(game.user.character?.isOwner ? game.user.character : null)
         return this.renderCharacterPicker()
      }
      this.removeCharacterPicker()
      if (this.actor?.uuid !== actor.uuid) {
         this.page = 0
         this.closeSidebar()
         this.closeDescription()
      }
      this.actor = actor
      this.token = token
      const root = this.element ?? node("div", "swade-hud-element advanced")
      root.id = "swade-hud-persistent"
      root.classList.toggle("cleaned", Boolean(this.appearance.cleanPortrait))
      if (!this.element) this.bind(root)
      this.element = root
      const content = document.createDocumentFragment()
      this.buildMenu(content)
      this.buildPortrait(content)
      this.buildStatistics(content)
      this.buildSidebars(content)
      this.buildShortcutMenu(content)
      const effects = activeEffects(actor)
      if (this.showEffects) this.effectPanels.buildDock(content, actor, effects)
      const hotbar = document.getElementById("hotbar")
      if (hotbar && hotbar.parentElement !== root) {
         this.hotbarHome = { parent: hotbar.parentElement, next: hotbar.nextSibling }
         root.append(hotbar)
      }
      // Keep the trash transition and native hotbar inputs alive during refreshes.
      this.highlightShortcutDropTarget(null)
      const grid = this.buildShortcuts(root, hotbar)
      for (const child of [...root.children]) if (child !== hotbar && child !== grid) child.remove()
      root.insertBefore(content, grid)
      root.dataset.dock = "left"
      const parent = document.getElementById("interface") ?? document.body
      if (root.parentElement !== parent) parent.append(root)
      this.reservePlayersSpace()
      if (!this.layoutObserver) {
         this.layoutObserver = new ResizeObserver(() =>
            this.reservePlayersSpace(),
         )
         this.layoutObserver.observe(root)
      }
      this.effectPanels.renderSidebar(actor, effects)
      if (this.activeSidebar) this.renderSidebar()
      this.description?.refreshAmmo?.()
      this.description?.refreshCharge?.()
      this.description?.refreshUses?.()
      this.description?.positionAtShortcut?.()
   }

   refreshEffectTime() {
      if (this.effectPanels.durationsChanged() || this.effectPanels.durationsChanged(this.timedListEffects)
         || this.timedChargeChecks.some(changed => changed()))
         this.schedule()
      else if (this.description?.refreshCharge?.())
         this.description.positionAtShortcut()
   }

   hide() {
      this.clearShortcutDrag()
      this.removeCharacterPicker()
      this.layoutObserver?.disconnect()
      this.layoutObserver = null
      this.layoutHost?.style.removeProperty("--swade-hud-players-space")
      this.layoutHost = null
      this.closeSidebar()
      this.closeDescription()
      this.hideTooltip()
      const hotbar = this.element?.querySelector("#hotbar")
      if (hotbar) {
         const home = this.hotbarHome
         const parent = home?.parent?.isConnected
            ? home.parent
            : document.getElementById("ui-bottom")
         parent?.insertBefore(
            hotbar,
            home?.next?.parentElement === parent ? home.next : null,
         )
      }
      this.hotbarHome = null
      this.element?.remove()
      this.element = null
      this.actor = null
      this.token = null
      this.effectPanels.renderSidebar(
         game.user.character?.isOwner ? game.user.character : null,
      )
   }

   renderCharacterPicker(pageChange = 0) {
      const actors = game.actors?.filter(isOwnedPlayerCharacter) ?? []
      if (!actors.length) return this.removeCharacterPicker()
      actors.sort((a, b) => a.name.localeCompare(b.name))
      const picker = this.characterPicker ?? node("div", "swade-hud-element advanced")
      if (!this.characterPicker) {
         picker.id = "swade-hud-character-picker"
         picker.setAttribute("role", "group")
         picker.setAttribute("aria-label", sbsI18n("swade-hud.UI.OwnedCharacters"))
         this.bind(picker)
         const parent = document.getElementById("interface") ?? document.body
         parent.append(picker)
         this.characterPicker = picker
         this.layoutObserver = new ResizeObserver(() => this.reservePlayersSpace())
         this.layoutObserver.observe(picker)
      }
      const focusedId = picker.contains(document.activeElement) && document.activeElement.dataset.actorId
      const lastPage = Math.ceil(actors.length / PORTRAITS_PER_PAGE) - 1
      this.characterPickerPage = Math.max(0, Math.min(lastPage, this.characterPickerPage + pageChange))
      const start = this.characterPickerPage * PORTRAITS_PER_PAGE
      const strip = node("div", "character-cards")
      const cards = actors.slice(start, start + PORTRAITS_PER_PAGE).map(actor => {
         const button = node("button", "character-card")
         button.type = "button"
         button.dataset.action = "open-character-hud"
         button.dataset.actorId = actor.id
         const image = node("img", "character-image")
         image.src = actor.img || "icons/svg/mystery-man.svg"
         image.alt = ""
         button.append(image, node("span", "character-name", actor.name))
         return button
      })
      strip.append(...cards)
      picker.replaceChildren(strip)
      if (lastPage > 0) {
         const navigation = node("div", "character-picker-navigation")
         if (this.characterPickerPage > 0)
            link(navigation, "previous-character-page", "fa-chevron-left", "", sbsI18n("swade-hud.UI.PreviousCharacters"))
         if (this.characterPickerPage < lastPage)
            link(navigation, "next-character-page", "fa-chevron-right", "", sbsI18n("swade-hud.UI.NextCharacters"))
         picker.append(navigation)
      }
      const focusTarget = pageChange ? cards[0] : cards.find(card => card.dataset.actorId === focusedId)
      focusTarget?.focus({preventScroll: true})
      this.reservePlayersSpace()
   }

   removeCharacterPicker() {
      if (!this.characterPicker) return
      this.characterPicker.remove()
      this.characterPicker = null
      this.pickerHotbar = null
      this.layoutObserver?.disconnect()
      this.layoutObserver = null
      this.layoutHost?.style.removeProperty("--swade-hud-players-space")
      this.layoutHost = null
   }

   reservePlayersSpace() {
      const host = document.getElementById("interface")
      const dock = this.element ?? this.characterPicker
      if (!dock?.isConnected) return
      if (!host) return
      let lift = 0
      if (dock === this.characterPicker) {
         const hotbar = document.getElementById("hotbar")
         if (hotbar !== this.pickerHotbar) {
            if (this.pickerHotbar) this.layoutObserver?.unobserve(this.pickerHotbar)
            if (hotbar) this.layoutObserver?.observe(hotbar)
            this.pickerHotbar = hotbar
         }
         const picker = dock.getBoundingClientRect()
         const bar = hotbar?.getBoundingClientRect()
         const bottom = window.innerHeight - 5
         if (bar?.width && bar.height && bar.left < picker.right + 5 &&
             bar.right > picker.left && bar.top < bottom + 5 && bar.bottom > bottom - picker.height) {
            lift = Math.ceil(bottom - bar.top + 5)
         }
         dock.style.setProperty("--swade-hud-picker-lift", lift + "px")
      }
      const space = Math.ceil(dock.offsetHeight + lift + 8) + "px"
      if (host.style.getPropertyValue("--swade-hud-players-space") !== space)
         host.style.setProperty("--swade-hud-players-space", space)
      this.layoutHost = host
   }

   buildMenu(root) {
      const menu = panel(root, "menu")
      const effects = node("div", "group single")
      link(
         effects,
         "toggle-effects",
         "fa-person-rays",
         "",
         "Show / hide active effects",
      )
      menu.append(effects)
      const group = node("div", "group")
      if (game.actors?.some(isOwnedPlayerCharacter))
         link(group, "show-character-picker", "fa-arrow-turn-left", "", sbsI18n("swade-hud.UI.BackToCharacters"))
      link(
         group,
         "toggle-avatar",
         "fa-image-user",
         "",
         sbsI18n("swade-hud.UI.Useactortokenportrait_468f2a306b"),
      )
      link(
         group,
         "toggle-clean",
         "fa-chart-bar",
         "",
         sbsI18n("swade-hud.UI.Showportraitstatisticsonhover_22fbe4849e"),
      )
      menu.append(group)
      const bottom = node("div", "group bottom")
      link(
         bottom,
         "hotbar-lock",
         ui.hotbar?.locked ? "fa-lock" : "fa-lock-open",
         "",
         "Lock / unlock hotbar",
      )
      link(
         bottom,
         "hotbar-mute",
         game.audio?.globalMute ? "fa-volume-xmark" : "fa-volume",
         "",
         "Mute / unmute audio",
      )
      link(
         bottom,
         "hotbar-clear",
         "fa-trash",
         "",
         sbsI18n("swade-hud.UI.Clearhotbar_496ee3fc7a"),
      )
      menu.append(bottom)
   }

   buildPortrait(root) {
      const actor = this.actor
      const portrait = panel(root, "portrait")
      const avatar = node("div", "avatar")
      avatar.dataset.action = "open-actor"
      avatar.title = sbsI18n("swade-hud.UI.Opencharactersheet_d9a9cd7e5d")
      const source =
         (this.appearance.tokenAvatar
            ? this.token?.document?.texture?.src
            : actor.img) ||
         actor.img ||
         "icons/svg/mystery-man.svg"
      const media = node(
         /\.(webm|mp4)(\?|$)/i.test(source) ? "video" : "img",
         "image",
      )
      media.src = source
      media.alt = actor.name
      if (media.tagName === "VIDEO")
         Object.assign(media, {
            autoplay: true,
            muted: true,
            loop: true,
            playsInline: true,
         })
      avatar.append(media)
      portrait.append(avatar, node("div", "flash"))
      const name = panel(root, "name")
      const title = node("div", "full")
      title.dataset.section = "name"
      title.append(node("span", "", this.token?.name || actor.name))
      name.append(title)
      const stats = panel(root, "stats")
      this.statInput(
         stats,
         "wounds",
         "fa-heart-crack",
         actor.system.wounds,
         "Wounds",
         true,
      )
      this.statInput(
         stats,
         "fatigue",
         "fa-battery-three-quarters",
         actor.system.fatigue,
         "Fatigue",
         true,
      )
      link(
         stats, "cover", "fa-swords", actor.system.stats?.parry?.value ?? "—",
         sbsI18n("swade-hud.UI.ParryCoverTooltip"),
         { section: "parry", modifier: "parry" },
      )
      const toughness = node("div")
      toughness.dataset.section = "toughness"
      toughness.dataset.modifier = "toughness"
      toughness.title = sbsI18n("swade-hud.UI.ToughnessArmour_9e8caf20ac")
      toughness.append(icon("fa-shield-halved"))
      const values = node("span", "toughness-values")
      const value = node(
         "span",
         "",
         actor.system.stats?.toughness?.value ?? "—",
      )
      value.dataset.modifier = "toughness"
      value.title = sbsI18n(
         "swade-hud.UI.ToughnessRightclickforatemporary_6a53322cd2",
      )
      const armour = node(
         "span",
         "",
         "(" + (actor.system.stats?.toughness?.armor ?? 0) + ")",
      )
      armour.dataset.modifier = "armour"
      armour.title = sbsI18n(
         "swade-hud.UI.ArmourRightclickforatemporary_ccf63267d5",
      )
      values.append(value, document.createTextNode(" "), armour)
      toughness.append(values)
      stats.append(toughness)
   }
   statInput(parent, key, glyph, data, title, double) {
      const section = node("div")
      section.dataset.section = key
      section.title = title
      const adjust = link(
         section,
         "resource-adjust",
         glyph,
         "",
         title + " · Left-click +1 · Right-click −1",
         { key },
      )
      adjust.className = "stat-resource-icon"
      if (key === "wounds") {
         adjust.title += sbsI18n(
            "swade-hud.UI.ShiftLeftclicktoggleShakenShift_0d938cbc6a",
         )
         adjust.setAttribute("aria-label", adjust.title)
      }
      if (double) {
         const numbers = node("div", "numbers")
         const field = input(numbers, data?.value ?? 0, {
            path: "system." + key + ".value",
         })
         field.disabled = !this.owned || !data
         field.setAttribute("aria-label", title)
         numbers.append(
            node("span", "separator", "/"),
            node("span", "max", data?.max ?? "—"),
         )
         section.append(numbers)
      } else {
         const field = input(
            section,
            data?.value ?? 0,
            { path: "system." + key + ".value" },
            true,
         )
         field.disabled = !this.owned || !data
         field.setAttribute("aria-label", title)
      }
      parent.append(section)
   }
   buildStatistics(root) {
      const actor = this.actor
      const details = panel(root, "details")
      this.statLink(
         details,
         "advance",
         "fa-user-graduate",
         actor.system.advances?.value ?? "—",
         "Advances",
      )
      this.statLink(
         details,
         "running",
         "fa-shoe-prints",
         actor.system.pace?.default ?? actor.system.pace?.ground ?? "—",
         sbsI18n("swade-hud.UI.Pacerollrunning_ac22b4dc7b"),
      )
      const statistics = panel(root, "statistics")
      for (const [key, label, glyph] of ATTRIBUTES) {
         const data = actor.system.attributes?.[key]
         if (!data) continue
         const el = this.statLink(
            statistics,
            "attribute",
            glyph,
            dieLabel(data.die),
            localize(label, key),
            { attribute: key },
         )
         el.draggable = true
         el.dataset.dragType = "attribute"
      }
      const notice = itemsOf(actor, "skill").find(
         (item) => item.system.swid === "notice",
      )
      this.statLink(
         statistics,
         "skill",
         "fa-eye",
         notice ? dieLabel(notice.system.die, notice.modifier) : "—",
         "Notice",
         { itemId: notice?.id },
      )
      const disposition = panel(root, "alliance")
      const detailsValue = dispositionDetails(this.token?.document?.disposition)
      const dispositionControl = this.statLink(
         disposition,
         "disposition",
         detailsValue.icon,
         this.token ? detailsValue.letter : "—",
         "Disposition",
      )
      if (!this.token) {
         dispositionControl.classList.add("disabled")
         dispositionControl.setAttribute("aria-disabled", "true")
         dispositionControl.tabIndex = -1
         disposition.title = sbsI18n("swade-hud.UI.DispositionNeedsToken")
      }
      const resources = panel(root, "resources")
      const pools = powerPools(actor).filter(
         ([name]) => !powerPoolUsesNoPP(actor, name),
      )
      const [poolName, pool] =
         pools.find(([name]) => name === "general") ?? pools[0] ?? []
      if (!game.settings.get("swade", "noPowerPoints") && pool)
         this.slider(
            resources,
            "powerPoints",
            "fa-sparkles",
            pool.value,
            sbsI18n("swade-hud.UI.PowerPoints_844847817f"),
            { pool: poolName },
         )
      const bennies = bennyPool(actor)
      const bennyRow = this.slider(
         resources,
         "bennies",
         bennies.icon,
         bennies.value,
         bennies.label,
      )
      resources.classList.toggle(
         "bennies-only",
         !resources.querySelector('[data-section="powerPoints"]'),
      )
      if (!bennies.editable)
         for (const control of bennyRow.querySelectorAll("a")) {
            control.classList.add("disabled")
            control.setAttribute("aria-disabled", "true")
         }
   }
   statLink(parent, action, glyph, value, title, data = {}) {
      const el = link(parent, action, glyph, value, title, data)
      el.dataset.section = action
      return el
   }
   slider(parent, key, glyph, value, title, extra = {}) {
      const row = node("div")
      row.dataset.section = key
      row.title = title
      const resourceIcon = link(
         row,
         "resource-adjust",
         glyph,
         "",
         title + " · Left-click +1 · Right-click −1",
         { key, ...extra },
      )
      resourceIcon.className = "resource-icon"
      const slider = node("div", "slider")
      const amount = link(
         slider,
         "resource-adjust",
         "",
         value,
         title + " · Left-click +1 · Right-click −1",
         { key, ...extra },
      )
      amount.className = "value resource-value"
      if (key === "powerPoints") {
         row.dataset.modifier = "powerPoints"
         row.dataset.pool = extra.pool ?? ""
         amount.title += sbsI18n(
            "swade-hud.UI.Shiftrightclickforatemporary_226df1efaa",
         )
         resourceIcon.title = amount.title
      }
      row.append(slider)
      parent.append(row)
      return row
   }
   buildSidebars(root) {
      const bar = panel(root, "sidebars")
      for (const [key, title, glyph] of SIDEBARS) {
         const el = link(bar, "sidebar", glyph, "", sbsI18n(title), { sidebar: key })
         if (key === this.activeSidebar) el.classList.add("active")
      }
   }
   shortcuts() {
      const stored = this.profile.pages?.[this.page]
      if (stored) return stored
      return Array(18).fill(null)
   }
   resolveShortcut(shortcut) {
      if (!shortcut) return null
      if (shortcut.type === "attribute") {
         const attribute = ATTRIBUTES.find(([key]) => key === shortcut.key)
         if (!attribute) return null
         return {
            name: localize(attribute[1], shortcut.key),
            img: "icons/svg/dice-target.svg",
            label: dieLabel(this.actor.system.attributes?.[shortcut.key]?.die),
            icon: attribute[2],
         }
      }
      const doc = fromUuidSync(shortcut.uuid)
      if (!doc) return null
      const item = doc.documentName === "Item"
      const traitName = doc.type === "weapon" && doc.system?.actions?.trait
      const trait = traitName && (this.actor.itemTypes?.skill ?? itemsOf(this.actor, "skill"))
         .find((skill) => skill.id === traitName || skill.name === traitName || skill.system.swid === traitName)
      return {
         doc,
         name: doc.name,
         img: doc.img,
         icon: !item
            ? "fa-play"
            : doc.type === "weapon"
              ? "fa-sword"
              : doc.type === "power"
                ? "fa-wand-magic-sparkles"
                : "fa-play",
         label:
            doc.type === "weapon" && trait
               ? dieLabel(trait.system.die, trait.modifier)
               : "",
         count:
            doc.type === "weapon" && doc.system.shots
               ? doc.system.currentShots
               : item && (doc.isPhysicalItem || PHYSICAL.includes(doc.type))
                 ? doc.system.quantity
                 : null,
         cost:
            doc.type === "power"
               ? (doc.system.ppModifiers?.cost ?? doc.system.pp)
               : null,
      }
   }
   buildShortcuts(root, hotbar) {
      let grid = root.querySelector('[data-panel="shortcuts"]')
      if (!grid) {
         grid = node("div")
         grid.dataset.panel = "shortcuts"
         root.insertBefore(grid, hotbar)
         const bin = panel(grid, "shortcut-bin")
         bin.title = sbsI18n("swade-hud.UI.RemoveShortcutDrop")
         const image = node("img")
         image.alt = ""
         image.draggable = false
         image.src = `modules/${MODULE_ID}/assets/trash.gif`
         bin.append(image)
      }
      const bin = grid.lastElementChild
      for (const slot of grid.querySelectorAll("[data-slot]")) slot.remove()
      const shortcuts = this.shortcuts()
      for (let index = 0; index < 18; index++) {
         const slot = node("div", "shortcut")
         slot.dataset.slot = String(index)
         const shortcut = shortcuts[index]
         const info = this.resolveShortcut(shortcut)
         if (!info) slot.classList.add("empty")
         else {
            slot.classList.add("item")
            slot.dataset.action = "shortcut"
            slot.draggable = true
            slot.title = info.name
            slot.setAttribute("aria-label", info.name)
            slot.tabIndex = 0
            const image = node("div", "image")
            image.style.backgroundImage =
               "url(" + JSON.stringify(info.img) + ")"
            styleTier(info.doc, { icon: image })
            slot.append(image)
            const glyph = node("div", "icon")
            glyph.append(icon(info.icon))
            slot.append(glyph, node("div", "overlay"))
            const coatings = coatingIcons(info.doc)
            if (coatings) slot.append(coatings)
            slot.addEventListener("mouseenter", () =>
               this.showTooltip(slot, info),
            )
            slot.addEventListener("mouseleave", () => this.hideTooltip())
         }
         grid.insertBefore(slot, bin)
      }
      return grid
   }
   buildShortcutMenu(root) {
      const menu = panel(root, "shortcuts-menu")
      const tabs = node("div", "tabs")
      const title = sbsI18n(
         "swade-hud.UI.ShortcutpageLeftclicknextRight_f69d18107c",
      )
      link(tabs, "shortcut-page", "fa-grid-2", "", title, {
         delta: 1,
      }).className = "shortcut-page-icon"
      const slider = node("div", "slider")
      link(slider, "shortcut-page", "", this.page + 1, title, {
         delta: 1,
      }).className = "value"
      tabs.append(slider)
      menu.append(tabs)
      const used = Boolean(reactionEffect(this.actor))
      const reaction = link(
         menu,
         "reaction",
         "fa-rotate-right",
         "",
         used
            ? sbsI18n("swade-hud.UI.RemoveReactionused_8fdf41998d")
            : sbsI18n("swade-hud.UI.MarkReactionused1round_611e3011d0"),
      )
      reaction.classList.toggle("active", used)
      reaction.setAttribute("aria-pressed", String(used))
      link(
         menu,
         "prototype-token",
         "fa-user-pen",
         "",
         sbsI18n("swade-hud.UI.PrototypeToken_d09ca5b5c7"),
      )
      link(
         menu,
         "scale",
         "fa-expand",
         actorSize(this.actor),
         sbsI18n("swade-hud.UI.ScaleLeftclick1Rightclick_4320aa025c"),
      )
   }

   renderSidebar() {
      this.timedListEffects.clear()
      this.timedChargeChecks.length = 0
      this.effectPanels.hideListTooltip()
      const zIndex = this.sidebar?.style.zIndex
      const scroll = this.sidebar?.querySelector(".inner")?.scrollTop ?? 0
      const previousSearch = this.sidebar?.querySelector('[data-panel="filter"] input')
      const search = previousSearch?.value ?? ""
      const filterVisible = this.sidebar
         ?.querySelector('[data-panel="filter"]')
         ?.classList.contains("visible")
      const focused = document.activeElement
      const focusedSearch = !!previousSearch && focused === previousSearch
      const focusedSkill =
         this.sidebar?.contains(focused) &&
         focused.matches(".skill-actions-toggle")
            ? focused.dataset.itemId
            : null
      this.closeSidebarContextMenu()
      this.sidebar?.remove()
      const sidebar = node("div", "swade-hud-element")
      sidebar.id = "swade-hud-sidebar"
      sidebar.dataset.type = this.activeSidebar
      sidebar.dataset.hud = "persistent"
      this.bind(sidebar)
      const inner = node("div", "inner")
      const list = node("div", "item-list")
      switch (this.activeSidebar) {
         case "actions":
            this.actionSidebar(list)
            break
         case "items":
            this.inventorySidebar(list)
            break
         case "spells":
            this.powerSidebar(list)
            break
         case "skills":
            this.skillSidebar(list)
            break
         case "feats":
            this.featureSidebar(list)
            break
         case "extras":
            this.extrasSidebar(list)
            break
         case "utilities":
            this.utilitiesSidebar(list)
            break
      }
      inner.append(list)
      sidebar.append(inner)
      const filter = panel(sidebar, "filter")
      filter.classList.toggle("visible", Boolean(search) || !!filterVisible)
      const field = node("input")
      field.type = "text"
      field.placeholder = sbsI18n("swade-hud.UI.Filter_638e249f4a")
      field.value = search
      field.addEventListener("input", () => {
         this.filteredSkillExpansion.clear()
         this.filterSidebar(field.value)
      })
      filter.append(field)
      document.body.append(sidebar)
      this.sidebar = sidebar
      if (zIndex) sidebar.style.zIndex = zIndex
      else raiseHudPanel(sidebar)
      sidebar.addEventListener("pointerdown", event => {
         const attack = event.target.closest("[data-choose-rof]")
         const popup = this.description
         if (attack && popup?.shortcutPlacement === "below" && popup.element?.isConnected &&
            this.actor?.items.get(attack.dataset.itemId)?.uuid === popup.shortcutItemUuid) return
         raiseHudPanel(sidebar)
      }, {capture: true})
      if (this.activeSidebar === "extras") {
         this.bindEffectContextMenu(sidebar)
         sidebar.addEventListener(
            "scroll",
            () => this.effectPanels.positionTooltip(),
            true,
         )
      } else this.bindItemContextMenu(sidebar)
      this.positionSidebar()
      inner.scrollTop = scroll
      if (search) this.filterSidebar(search)
      if (focusedSearch) {
         field.focus({ preventScroll: true })
         field.setSelectionRange(previousSearch.selectionStart, previousSearch.selectionEnd, previousSearch.selectionDirection)
      } else if (focusedSkill)
         sidebar
            .querySelector(
               `#swade-hud-skill-toggle-${CSS.escape(focusedSkill)}`,
            )
            ?.focus({ preventScroll: true })
   }
   positionSidebar() {
      if (!this.sidebar || !this.element) return
      const active = this.element.querySelector(
         '[data-sidebar="' + this.activeSidebar + '"]',
      )
      if (!active) return
      const anchor = active.getBoundingClientRect()
      const scale =
         this.element.getBoundingClientRect().width /
            this.element.offsetWidth || 1
      const arrowSize =
         2 *
         parseFloat(
            getComputedStyle(this.element).getPropertyValue(
               "--sidebar-external-padding",
            ),
         ) *
         scale
      const available = Math.min(
         Math.max(80, (anchor.top - arrowSize) / scale),
         this.activeSidebar === "actions" ? 550 / scale : Infinity,
      )
      const sidebar = this.sidebar
      sidebar.style.setProperty("--ui-scale", scale)
      sidebar.style.setProperty("--max-height", available + "px")
      const inner = sidebar.querySelector(".inner")
      const list = sidebar.querySelector(".item-list")
      sidebar.style.left = "0px"
      sidebar.style.top = "0px"
      sidebar.style.setProperty("--nb-columns", "1")
      const style = getComputedStyle(sidebar)
      const em = parseFloat(style.fontSize)
      let columnWidth =
         parseFloat(style.getPropertyValue("--max-column-width")) * em
      list.style.width = columnWidth + "px"
      if (this.activeSidebar === "actions") {
         const attachmentRows = list.querySelectorAll('.weapon-primary:has([data-action="manage-attachments"])')
         let requiredWidth = columnWidth
         for (const row of attachmentRows) {
            requiredWidth = Math.max(requiredWidth, row.offsetWidth + 2)
         }
         if (requiredWidth > columnWidth) {
            const availableWidth = Math.max(columnWidth, innerWidth / scale - 28)
            columnWidth = Math.min(availableWidth, requiredWidth)
            list.style.width = columnWidth + "px"
         }
      }
      const maxColumns = Math.max(
         1,
         Math.min(5, Math.floor((innerWidth / scale - 28) / columnWidth)),
      )
      let contentHeight = this.activeSidebar === "actions" ? 0 : list.scrollHeight
      let columnHeight = Math.max(50, available - 30)
      if (this.activeSidebar === "skills") {
         const sections = [
            ...list.querySelectorAll(".skill-section:not([hidden])"),
         ]
         const height = (section) =>
            section.offsetHeight +
            parseFloat(getComputedStyle(section).marginBottom)
         const footer = sections.find((section) =>
            section.classList.contains("unskilled-attempt"),
         )
         const heights = sections
            .filter((section) => section !== footer)
            .map(height)
         // Skill accordions stay together. A tall accordion sets the minimum
         // column height, while Unskilled Attempt spans below all columns.
         contentHeight = heights.reduce((total, value) => total + value, 0)
         columnHeight = Math.max(
            50,
            columnHeight - (footer ? height(footer) : 0),
            ...heights,
         )
      }
      // Effects have two explicit columns, rather than flowing across CSS columns.
      const columns =
         this.activeSidebar === "extras"
            ? Math.max(
                 1,
                 list.querySelectorAll(".effect-column:not([hidden])").length,
              )
            : Math.min(
                 maxColumns,
                 Math.max(1, Math.ceil(contentHeight / columnHeight)),
              )
      sidebar.style.setProperty("--nb-columns", String(columns))
      const listWidth = columns * columnWidth + (columns - 1) * 4
      list.style.width =
         (this.activeSidebar === "extras"
            ? Math.min(
                 listWidth,
                 innerWidth / scale - 2 * parseFloat(style.paddingLeft) - 12,
              )
            : listWidth) + "px"
      if (this.activeSidebar === "extras") {
         inner.style.width = list.style.width
         list.style.width = "100%"
      }
      if (this.activeSidebar === "actions") {
         // Measure the complete layout, including headers spanning the columns.
         // Use the narrowest layout that fits the panel's height limit.
         for (let count = 1; count <= maxColumns; count++) {
            sidebar.style.setProperty("--nb-columns", String(count))
            list.style.width = count * columnWidth + (count - 1) * 4 + "px"
            if (inner.scrollHeight <= inner.clientHeight + 1) break
         }
      }
      sidebar.style.position = "fixed"
      const bounds = sidebar.getBoundingClientRect()
      sidebar.style.left =
         Math.max(
            0,
            Math.min(
               anchor.left + anchor.width / 2 - bounds.width / 2,
               innerWidth - bounds.width,
            ),
         ) + "px"
      const bottomPadding = parseFloat(style.paddingBottom) * scale
      sidebar.style.top =
         Math.max(0, anchor.top - arrowSize + bottomPadding - bounds.height) +
         "px"
      if (this.effectPanels.tooltipPanel === sidebar)
         this.effectPanels.positionTooltip()
   }
   closeSidebar() {
      this.timedListEffects.clear()
      this.timedChargeChecks.length = 0
      this.effectPanels.hideListTooltip()
      this.closeSidebarContextMenu()
      this.sidebarContextMenu = null
      this.filteredSkillExpansion.clear()
      this.sidebar?.remove()
      this.sidebar = null
      this.activeSidebar = null
      this.element
         ?.querySelectorAll("[data-sidebar]")
         .forEach((el) => el.classList.remove("active"))
   }
   filterSidebar(value) {
      this.effectPanels.hideListTooltip()
      this.closeSidebarContextMenu()
      const query = value.trim().toLocaleLowerCase()
      const entries = this.sidebar.querySelectorAll("[data-filter-value]")
      entries.forEach((el) => {
         el.classList.remove("filtered")
         el.hidden = Boolean(query) && !el.dataset.filterValue.includes(query)
      })
      const visibleEntry = (el) =>
         [...el.querySelectorAll("[data-filter-value]")].some(
            (entry) => !entry.hidden,
         )
      this.sidebar
         .querySelectorAll(".effect-group,.effect-column,.skill-section")
         .forEach((el) => {
            el.hidden = Boolean(query) && !visibleEntry(el)
         })
      for (const section of this.sidebar.querySelectorAll(
         ".skill-section:not([hidden])",
      )) {
         const heading = section.querySelector(".skill-heading")
         heading.hidden = false
         const actions = section.querySelector(".skill-actions")
         if (!actions) continue
         const id = heading.dataset.itemId
         const expanded =
            this.isSkillExpanded(id) ||
            (Boolean(query) && visibleEntry(actions))
         this.setSkillActionsExpanded(
            section,
            this.filteredSkillExpansion.get(id) ?? expanded,
         )
      }
      this.sidebar.querySelectorAll("header").forEach((heading) => {
         const members = []
         for (
            let next = heading.nextElementSibling;
            next && next.tagName !== "HEADER";
            next = next.nextElementSibling
         ) {
            if (next.matches("[data-filter-value]")) members.push(next)
            members.push(...next.querySelectorAll("[data-filter-value]"))
         }
         heading.hidden =
            Boolean(query) &&
            !heading.closest(".skill-section") &&
            !members.some((entry) => !entry.hidden)
      })
      let empty = this.sidebar.querySelector(".search-empty")
      if (!empty) {
         empty = node(
            "p",
            "empty search-empty",
            sbsI18n("swade-hud.UI.Nomatches_2df01a03ff"),
         )
         this.sidebar.querySelector(".item-list").append(empty)
      }
      empty.hidden = !query || [...entries].some((entry) => !entry.hidden)
      this.positionSidebar()
   }
   itemShell(
      parent,
      item,
      className = "",
      tag = sbsI18n("swade-hud.UI.div_cd35a24260"),
   ) {
      const row = node(tag, "item " + className)
      row.dataset.itemId = item.id
      row.dataset.filterValue = item.name.toLocaleLowerCase()
      row.draggable = true
      parent.append(row)
      return row
   }
   itemImage(parent, item) {
      const image = link(
         parent,
         "item-description",
         "",
         "",
         "Read " + item.name + " · Shift-click to send to chat",
      )
      image.className = "image"
      image.dataset.itemChatGesture = ""
      const img = node("img")
      img.src = item.img || "icons/svg/item-bag.svg"
      img.alt = ""
      image.append(img, icon("fa-book-open", "chat"))
      styleTier(item, { icon: image })
   }
   itemName(parent, item) {
      const name = node("div", "name")
      const label = link(
         name,
         "item-description",
         "",
         item.name,
         item.name + " · Shift-click to send to chat",
      )
      label.dataset.itemChatGesture = ""
      styleTier(item, { name: label })
      parent.append(name)
      return name
   }
   variant(parent, item, label, action, className = "") {
      const el = link(parent, "item-action", "", label, label, {
         itemId: item.id,
         itemAction: action,
      })
      el.className = "variant " + className
      return el
   }
   actionVariants(parent, item, { baseDamage = false, container, excluded } = {}) {
      const actions = Object.entries(
         item.system.actions?.additional ?? {},
      ).filter(
         ([key, action]) =>
            !excluded?.has(key) && !hudActionHidden(item, action) &&
            !(isAttackWeapon(item) && isOpposedAction(action)) &&
            !(
               isBoostLowerTrait(item) &&
               (action.type === "resist" || /^resist$/i.test(action.name ?? ""))
            ),
      )
      const showBaseDamage = baseDamage && item.system.damage && !hudControlHidden(item, "Damage")
      if (!actions.length && !showBaseDamage) return
      const variants = container ?? node("div", "variants controls")
      variants.dataset.itemId = item.id
      variants.dataset.filterValue = item.name.toLocaleLowerCase()
      if (showBaseDamage)
         this.variant(
            variants,
            item,
            "Damage (" + item.system.damage + ")",
            "damage",
            "damage",
         )
      for (const [key, action] of actions) {
         const label = weaponActionLabel(item, key, action)
         if (
            item.type === "weapon" &&
            item.system.rangeType !== 1 &&
            String(action.range ?? "").trim()
         ) {
            const line = node("div", "variants ranged-action")
            const ranged = icon("fa-bow-arrow", "category")
            ranged.title =
               localize("SWADE.Range._name", "Range") + ": " + action.range
            line.append(ranged)
            const button = this.variant(line, item, label, key)
            button.title = label + " · " + ranged.title
            parent.append(line)
         } else
            this.variant(
               variants,
               item,
               label,
               key,
               action.type === "damage" ? "damage" : "",
            )
      }
      if (!container) parent.append(variants)
   }
   actionSidebar(list) {
      const toggles = node("div", "hud-attack-options")
      for (const option of attackOptions(this.actor).filter(option =>
         !["wild", "nonlethal", "flatBlade", "desperate2", "desperate4"].includes(option.id))) {
         const label = node("label")
         const field = node("input")
         field.type = "checkbox"
         field.checked = attackOptionState(this.actor, option.id)
         label.title = option.help
         field.addEventListener("change", () => {
            setAttackOption(this.actor, option.id, field.checked)
            this.schedule()
         })
         label.append(field, node("span", "", option.label))
         toggles.append(label)
      }
      if (toggles.childElementCount) list.append(toggles)
      if (this.owned)
         link(
            list,
            "generate-actions",
            "fa-list-check",
            sbsI18n("swade-hud.UI.Generatebasicactions_f3bcac1a6c"),
            sbsI18n("swade-hud.UI.Generatebasicactions_f3bcac1a6c"),
         )
      const weapons = sorted(
         itemsOf(this.actor, "weapon", "shield").filter((item) => {
            if (!isAttackWeapon(item)) return false
            const system = item.system
            const natural =
               system.isNaturalWeapon ||
               /\bnatural weapons?\b/i.test(
                  [system.category, system.notes].join(" "),
               ) ||
               /^(unarmed|claws?|bite)$/i.test(system.swid || item.name)
            return natural || Number(system.equipStatus) >= 2
         }),
      )
      header(list, "Attacks")
      for (const item of weapons) {
         const row = this.itemShell(list, item, "attack ready")
         const name = node("div", "name weapon-heading")
         this.itemImage(name, item)
         const label = link(
            name,
            "item-description",
            "",
            item.name,
            item.name + " · Shift-click to send to chat",
         )
         label.dataset.itemChatGesture = ""
         styleTier(item, { name: label })
         const coatings = coatingIcons(item, true)
         if (coatings) name.append(coatings)
         const ammo = ammoTab(item)
         if (ammo) name.append(ammo)
         const charge = chargeTab(item, check => this.timedChargeChecks.push(check))
         if (charge) name.append(charge)
         row.append(name)
         const primary = node("div", "weapon-primary")
         const variants = node("div", "variants")
         const ranged =
            item.system.rangeType === 1 ||
            (item.system.isRanged && !item.system.isMelee)
         const category = icon(ranged ? "fa-bow-arrow" : "fa-sword", "category")
         if (ranged && item.system.range)
            category.title =
               localize("SWADE.Range._name", "Range") + ": " + item.system.range
         primary.append(category, variants)
         const { modes, hiddenKeys } = weaponFiringOptions(item)
         const attack = this.variant(variants, item, "Attack", "formula", "attack")
         if (modes.length && !hudControlHidden(item)) {
            attack.dataset.chooseRof = ""
            attack.setAttribute("aria-haspopup", "dialog")
            label.setAttribute("aria-haspopup", "dialog")
            attack.append(icon("fa-chevron-down", "rof-chevron"))
         }
         Object.assign(label.dataset, attack.dataset)
         if (item.system.damage && !hudControlHidden(item, "Damage"))
            this.variant(variants, item, "Damage", "damage", "damage")
         const combat = game.modules.get("swade-better-combat")?.api
         if (combat?.canManageAmmo?.(item))
            link(variants, "item-action", "fa-arrows-rotate", "", "Manage ammunition",
               { itemId: item.id, itemAction: "reload" }).className = "variant auxiliary weapon-supply-control"
         else if (item.system.hasReloadButton)
            this.variant(variants, item, "Reload", "reload", "auxiliary")
         if (combat?.canManageAttachments?.(item)) {
            const attachments = link(variants, "manage-attachments", "fa-wrench", "", "Attachments", { itemId: item.id })
            attachments.className = "variant auxiliary weapon-supply-control"
            combat.bindAttachmentPreload?.(attachments, item)
         }
         if (combat?.canManageCharge?.(item))
            link(variants, "item-action", "fa-battery-full fa-rotate-270", "", "Manage charges",
               { itemId: item.id, itemAction: "charges" }).className = "variant auxiliary weapon-supply-control"
         row.append(primary)
         const stats = node("div", "variants controls")
         this.actionVariants(row, item, { container: stats, excluded: hiddenKeys })
         if (!hudControlHidden(item, "Templates")) {
            for (const template of powerTemplates(item)) {
               link(stats, "place-template", "fa-ruler-combined", template.label, template.title,
                  { itemId: item.id, preset: template.preset }).className = "variant auxiliary"
            }
         }
         if (stats.childElementCount) row.append(stats)
      }
      if (!weapons.length)
         list.append(
            node("p", "empty", sbsI18n("swade-hud.UI.Noweapons_0097db6895")),
         )
      this.actionItems(
         list,
         itemsOf(this.actor, "action", "ability")
            .filter(
               (item) =>
                  !item.system.hidden &&
                  !isChaseAction(item) &&
                  !isBreakFreeAction(item) &&
                  !isResistanceOnlyAction(item) &&
                  !actionUsesSkill(item),
            )
            .filter(
               (item) =>
                  ![actionKind(item), item.system.swid, item.name].some(
                     (value) =>
                        /^(natural[ -]healing|wild[ -]attack)$/i.test(
                           value ?? "",
                        ),
                  ),
            ),
         "Actions & Abilities",
      )
   }
   actionItems(list, items, title) {
      if (!items.length) return
      header(list, title)
      for (const item of this.favoriteActions(items)) {
         const row = this.actionRow(list, item)
         const coatings = coatingIcons(item, true)
         if (coatings) row.append(coatings)
      }
   }
   actionRow(parent, item) {
      const row = this.itemShell(parent, item, "action trait-action-row")
      this.itemImage(row, item)
      const label = basicActionLabel(item)
      const hidden = hudControlHidden(item)
      row.dataset.filterValue += " " + label.toLocaleLowerCase()
      const name = link(
         row,
         hidden ? "item-description" : "choose-action",
         "",
         label,
         (hidden ? "Read " : "Use ") + label + " · Shift-click to send to chat",
      )
      name.dataset.itemChatGesture = ""
      styleTier(item, { name })
      this.actionStar(row, item)
      return row
   }
   async chooseItemAction(item, event) {
      const actor = this.actor
      const actions = itemShortcutActions(actor, item)
      if (
         !actions.length &&
         ["chase-evade", "chase-steady"].includes(actionKind(item))
      ) {
         return useItem(actor, item, "formula", event)
      }
      if (!actions.length) return this.showDescription(item)
      const choice =
         actions.length === 1
            ? actions[0].key
            : await foundry.applications.api.DialogV2.wait({
                 window: { title: basicActionLabel(item) },
                 classes: ["swade-hud-action-choices"],
                 rejectClose: false,
                 buttons: actions.map(({ key, label }) => ({
                    action: key,
                    label: foundry.utils.escapeHTML(label),
                 })),
              })
      if (choice && this.actor === actor && actor.items.get(item.id) === item) {
         return useItem(actor, item, choice, event, { nativeOnly: true })
      }
   }
   favoriteActions(items) {
      const favorites = new Set(this.profile.actionFavorites ?? [])
      return sorted(items).sort(
         (a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)),
      )
   }
   actionStar(parent, item) {
      const starred = this.profile.actionFavorites?.includes(item.id) ?? false
      const button = link(
         parent,
         "action-favorite",
         starred ? "fa-star" : "fa-star fa-regular",
         "",
         (starred
            ? sbsI18n("swade-hud.UI.Unstar_053662946a")
            : sbsI18n("swade-hud.UI.Star_0bb8478a5e")) + item.name,
         { itemId: item.id },
      )
      const glyph = button.querySelector("i")
      if (!starred) glyph.classList.remove("fa-solid")
      button.className = "action-star" + (starred ? " starred" : "")
      button.setAttribute("aria-pressed", String(starred))
   }
   skillSidebar(list) {
      const skills = sorted(itemsOf(this.actor, "skill"))
      const unskilled = skills.find(isUnskilledAttempt)
      for (const item of [
         ...skills.filter((skill) => !isUnskilledAttempt(skill)),
         ...(unskilled ? [unskilled] : []),
      ]) {
         const section = node("section", "skill-section")
         if (item === unskilled) section.classList.add("unskilled-attempt")
         list.append(section)
         const row = this.itemShell(
            section,
            item,
            "statistic proficient skill-heading",
            "h3",
         )
         row.dataset.modifier = "skill"
         row.title = sbsI18n(
            "swade-hud.UI.RightclickEditDeleteShiftRight_7ac4ad51ae",
         )
         this.itemImage(row, item)
         const name = node("div", "name")
         const roll = link(name, "skill", "", "", "Roll " + item.name, {
            itemId: item.id,
         })
         roll.dataset.itemChatGesture = ""
         roll.append(
            node("span", "skill-title", item.name),
            node("span", "skill-die", dieLabel(item.system.die, item.modifier)),
         )
         row.append(name)
         const attr = ATTRIBUTES.find(([key]) => key === item.system.attribute)
         if (attr) {
            const attribute = node(
               "span",
               "attribute-name",
               localize(attr[1], attr[0]),
            )
            attribute.dataset.modifier = "attribute"
            attribute.dataset.attribute = attr[0]
            attribute.title = sbsI18n(
               "swade-hud.UI.Rightclickforatemporaryattribute_a804eb6898",
            )
            row.append(attribute)
         }
         if (item === unskilled) continue
         const common = node("div", "skill-common")
         common.dataset.filterValue = (
            "support test earn " +
            commonSkillActionLabel("earn") +
            " " +
            item.name
         ).toLocaleLowerCase()
         for (const kind of Object.keys(COMMON_SKILL_ACTIONS)) {
            const label = commonSkillActionLabel(kind)
            link(
               common,
               "skill-common",
               "",
               label,
               label + " with " + item.name,
               { itemId: item.id, kind },
            )
         }
         section.append(common)
         const toggle = link(
            section,
            "toggle-skill-actions",
            "fa-chevron-right",
            "Actions",
            "Actions for " + item.name,
            { itemId: item.id },
         )
         toggle.className = "skill-actions-toggle"
         toggle.id = "swade-hud-skill-toggle-" + item.id
         toggle.setAttribute(
            "aria-controls",
            "swade-hud-skill-actions-" + item.id,
         )
         const body = node("div", "skill-actions")
         body.id = toggle.getAttribute("aria-controls")
         section.append(body)
         this.setSkillActionsExpanded(section, this.isSkillExpanded(item.id))
         const actions = Map.groupBy(
            skillActions(this.actor, item),
            (entry) => entry.item,
         )
         const entries = [...actions.keys()].filter(
            (action) =>
               !["support", "test", "earn"].includes(actionKind(action)),
         )
         for (const action of this.favoriteActions(entries)) {
            const actionRow = this.actionRow(body, action)
            actionRow.dataset.filterValue +=
               " " +
               item.name.toLocaleLowerCase() +
               " " +
               actions
                  .get(action)
                  .map((entry) => entry.variant ?? "")
                  .join(" ")
                  .toLocaleLowerCase()
         }
      }
      if (!unskilled && canRollSkills(this.actor)) {
         const title = localize(
            "SWADE.Unskilled",
            sbsI18n("swade-hud.UI.UnskilledAttempt_63ecc95eac"),
         )
         const section = node("section", "skill-section unskilled-attempt")
         const row = node("h3", "item statistic proficient skill-heading")
         row.dataset.filterValue = title.toLocaleLowerCase()
         const name = node("div", "name")
         const roll = link(name, "unskilled", "fa-dice-d4", "", "Roll " + title)
         roll.append(
            node("span", "skill-title", title),
            node("span", "skill-die", sbsI18n("swade-hud.UI.d42_273b8b713a")),
         )
         row.append(name)
         section.append(row)
         list.append(section)
      }
   }
   setSkillActionsExpanded(section, expanded) {
      section.querySelector(".skill-actions").hidden = !expanded
      section
         .querySelector(".skill-actions-toggle")
         .setAttribute("aria-expanded", String(expanded))
   }
   isSkillExpanded(skillId) {
      return (
         this.pendingSkillExpansion.get(this.profileKey)?.get(skillId)
            ?.expanded ??
         this.profile.expandedSkills?.includes(skillId) ??
         false
      )
   }
   toggleSkillActions(target, skillId) {
      const section = target.closest(".skill-section")
      const expanded = section.querySelector(".skill-actions").hidden
      const searching = Boolean(
         this.sidebar.querySelector('[data-panel="filter"] input').value.trim(),
      )
      this.setSkillActionsExpanded(section, expanded)
      this.positionSidebar()
      if (searching) this.filteredSkillExpansion.set(skillId, expanded)
      return this.saveSkillExpansion(skillId, expanded)
   }
   saveSkillExpansion(skillId, expanded) {
      const profileKey = this.profileKey
      const pending = this.pendingSkillExpansion.get(profileKey) ?? new Map()
      const change = { expanded }
      pending.set(skillId, change)
      this.pendingSkillExpansion.set(profileKey, pending)
      const write = this.skillExpansionWrite
         .catch(() => {})
         .then(async () => {
            try {
               if (pending.get(skillId) !== change) return
               const openSkills = new Set(
                  this.profiles[profileKey]?.expandedSkills ?? [],
               )
               if (expanded) openSkills.add(skillId)
               else openSkills.delete(skillId)
               await game.user.update({
                  [`flags.${MODULE_ID}.profiles.${profileKey}.expandedSkills`]:
                     [...openSkills],
               })
            } catch (error) {
               this.schedule()
               throw error
            } finally {
               if (pending.get(skillId) === change) pending.delete(skillId)
               if (!pending.size) this.pendingSkillExpansion.delete(profileKey)
            }
         })
      this.skillExpansionWrite = write
      return write
   }
   utilitiesSidebar(list) {
      header(list, "Extras")
      for (const [key, label, glyph] of EXTRAS) {
         if (key === "end-berserk" && !this.actor?.statuses?.has("berserk"))
            continue
         const row = node("div", "row")
         row.dataset.filterValue = label.toLocaleLowerCase()
         const control = link(row, "extra", glyph, label, label, { extra: key })
         if (key === "natural-healing" && naturalHealingCooldown(this.actor)) {
            control.classList.add("disabled")
            control.setAttribute("aria-disabled", "true")
            control.title = sbsI18n(
               "swade-hud.UI.NaturalHealingisoncooldown_14e59d7bbf",
            )
         }
         if (key === "hold") {
            const held = Boolean(
               holdCombatant(this.actor, this.token?.document)?.roundHeld,
            )
            control.setAttribute("aria-pressed", String(held))
            control.title = held
               ? sbsI18n("swade-hud.UI.LeftclickActNowRightclick_7b8ae2e472")
               : sbsI18n("swade-hud.UI.Holdonthiscombatantsturn_c61449ed9a")
         }
         list.append(row)
      }
   }
   featureSidebar(list) {
      for (const [type, title] of [
         ["ancestry", sbsI18n("swade-hud.UI.Ancestry_65a0468287")],
         ["edge", sbsI18n("swade-hud.UI.Edges_658b158af9")],
         ["hindrance", sbsI18n("swade-hud.UI.Hindrances_6276d146ad")],
         ["ability", sbsI18n("swade-hud.UI.SpecialAbilities_baea04bd44")],
      ]) {
         const items = sorted(itemsOf(this.actor, type))
         if (!items.length) continue
         header(list, title)
         for (const item of items) {
            const row = this.itemShell(list, item, "feat")
            this.itemImage(row, item)
            this.itemName(row, item)
         }
      }
      if (!list.childElementCount)
         list.append(
            node(
               "p",
               "empty",
               sbsI18n("swade-hud.UI.NoEdgesorHindrances_60557964f6"),
            ),
         )
   }
   inventorySidebar(list) {
      const actor = this.actor
      const wealth = node("div", "inventory-wealth")
      const money = game.modules.get("swade-better-money")?.api
      const balances = money?.balances?.(actor) ?? []
      if (balances.length) {
         wealth.classList.add("inventory-balances")
         const held = balances.filter(({ units }) => units !== 0)
         for (const { currency, amount } of held.length ? held : balances.slice(0, 1)) {
            const balance = node("div", "inventory-balance")
            balance.title = currency.name
            balance.setAttribute("aria-label", currency.name + " " + amount)
            if (currency.symbol) balance.textContent = currency.symbol + amount
            else {
               balance.append(money.currencyMark?.(document, currency) ?? icon("fa-coins"))
               balance.append(String(amount))
            }
            wealth.append(balance)
         }
      } else {
         const coins = node("div", "coins")
         coins.append(
            icon("fa-coins"),
            node("span", "", "Wealth: " + (actor.system.details?.currency ?? 0)),
         )
         wealth.append(coins)
      }
      list.append(wealth)
      const grid = game.modules.get("swade-grid-inventory")?.api
      const bulkLoad = grid?.getBulkLoad?.(actor)
      const enc = bulkLoad ?? actor.system.details?.encumbrance
      if (enc) {
         const bulk = node("div", "inventory-bulk")
         if (bulkLoad) bulk.title = localize("swade-grid-inventory.Bulk.Label", "Bulk")
         bulk.append(icon("fa-weight-hanging"))
         const meter = node("div", "encumbrance")
         const bar = node(
            "div",
            "encumbrance-bar" + (enc.value > enc.max ? " over-limit" : ""),
         )
         bar.style.width =
            Math.min(100, enc.max > 0 ? (enc.value / enc.max) * 100 : 0) + "%"
         meter.append(
            bar,
            node(
               "div",
               "left",
               weightLabel(enc.value) + " / " + weightLabel(enc.max),
            ),
            node(
               "div",
               "right",
               bulkLoad ? localize("swade-grid-inventory.Bulk.Label", "Bulk")
                  : game.settings.get("swade", "weightUnit") === "imperial" ? "lb" : "kg",
            ),
         )
         bulk.append(meter)
         list.append(bulk)
      }
      for (const [types, title] of [
         [
            ["weapon", "shield"],
            sbsI18n("swade-hud.UI.WeaponsShields_1775a3ab1b"),
         ],
         [["armor"], sbsI18n("swade-hud.UI.Armor_a592855d05")],
         [["gear"], sbsI18n("swade-hud.UI.Equipment_7f2465ac7c")],
         [["consumable"], sbsI18n("swade-hud.UI.Consumables_7cb53ac085")],
      ]) {
         const items = sorted(itemsOf(actor, ...types))
         if (!items.length) continue
         header(list, title)
         for (const item of items) this.inventoryItem(list, item)
      }
   }
   inventoryItem(list, item) {
      const row = this.itemShell(list, item)
      this.itemImage(row, item)
      const details = node("div", "details")
      const name = this.itemName(details, item)
      if (["armor", "shield"].includes(item.type)) {
         const charge = chargeTab(item, check => this.timedChargeChecks.push(check))
         if (charge) {
            name.classList.add("charge-heading")
            name.append(charge)
         }
      }
      const extras = node("div", "extras")
      const stats = node("div", "stats")
      const quantity = node("div", "quantity")
      input(quantity, item.system.quantity ?? 1, {
         itemId: item.id,
         itemProperty: "system.quantity",
      })
      const weight = node("div", "bulk")
      weight.append(
         icon("fa-scale-balanced"),
         node("span", "", weightLabel(item.system.weight)),
      )
      stats.append(quantity, weight)
      const controls = node("div", "item-controls")
      const combat = game.modules.get("swade-better-combat")?.api
      if (combat?.canManageAmmo?.(item))
         link(controls, "manage-ammo", "fa-arrows-rotate fa-arrows-rotate-reverse", "", "Manage ammunition", {itemId: item.id})
      if (combat?.canManageAttachments?.(item)) {
         const attachments = link(controls, "manage-attachments", "fa-wrench", "", "Attachments", {itemId: item.id})
         combat.bindAttachmentPreload?.(attachments, item)
      }
      if (combat?.canManageCharge?.(item))
         link(controls, "manage-charges", "fa-battery-full fa-rotate-270", "", "Manage charges", {itemId: item.id})
      const gearControls = game.modules.get("swade-allods")?.api?.hasGearControls?.(item)
      if (gearControls)
         link(controls, "gear-controls", "fa-play", "", `Open Gear Controls for ${item.name}`, {itemId: item.id})
      const actions = itemShortcutActions(this.actor, item, {includeResistance: true})
      if ((item.type === "consumable" && !hudControlHidden(item)) || actions.length) {
         const direct = actions.length === 1 ? actions[0] : null
         const toggle = direct?.key === "bc-gear-toggle"
         const use = link(
            controls,
            actions.length ? "inventory-action" : "consume",
            gearControls ? "fa-bolt" : "fa-play",
            "",
            toggle ? (item.flags["swade-better-combat"]?.gearToggle?.usable ? direct.label : item.system.actions.additional[direct.key].name)
               : gearControls && direct ? direct.label : sbsI18n("swade-hud.UI.Useitem_1e14a7f3be"),
            { itemId: item.id, itemAction: "formula" },
         )
         Object.assign(name.querySelector("a").dataset, use.dataset)
         if (toggle && !item.flags["swade-better-combat"]?.gearToggle?.usable)
            use.setAttribute("aria-pressed", Boolean(item.flags["swade-better-combat"]?.gearToggleState?.id))
      }
      if ("equipStatus" in item.system) {
         const [, mode, glyph] =
            EQUIPMENT_MODES.find(
               ([state]) => state === Number(item.system.equipStatus),
            ) ?? EQUIPMENT_MODES[1]
         const equip = link(
            controls,
            "equip",
            glyph,
            "",
            localize("SWADE.ItemEquipStatus." + mode, mode),
            { itemId: item.id },
         )
         equip.className =
            "item-carry-type worn" +
            (item.system.equipStatus >= 2 ? " active" : "")
      }
      link(
         controls,
         "item-description",
         "fa-circle-question",
         "",
         sbsI18n("swade-hud.UI.Itemdescription_89ed70057c"),
         { itemId: item.id },
      )
      link(
         controls,
         "edit-item",
         "fa-pen-to-square",
         "",
         sbsI18n("swade-hud.UI.Edititem_9f84eeebf8"),
         { itemId: item.id },
      )
      link(
         controls,
         "delete-item",
         "fa-trash",
         "",
         sbsI18n("swade-hud.UI.Deleteitem_a12c385440"),
         { itemId: item.id },
      ).className = "delete"
      extras.append(stats, controls)
      details.append(extras)
      row.append(details)
   }
   powerSidebar(list) {
      if (
         this.owned &&
         game.modules.get("swade-better-powers")?.api?.openPowerTimers
      ) {
         link(
            header(list, "").firstElementChild,
            "power-timers",
            "fa-hourglass-half",
            sbsI18n("swade-hud.UI.PowerTimers_967db5e745"),
            sbsI18n("swade-hud.UI.PowerTimers_967db5e745"),
         )
      }
      const powers = sorted(itemsOf(this.actor, "power"))
      const groups = Map.groupBy(
         powers,
         (item) => item.system.arcane || "general",
      )
      for (const [key, items] of groups) {
         const title = header(
            list,
            key === "general" ? sbsI18n("swade-hud.UI.Powers_3286cc91e5") : key,
         )
         const pool = this.actor.system.powerPoints?.[key]
         if (pool && !powerPoolUsesNoPP(this.actor, key)) {
            const controls = node("div", "controls power-pool")
            controls.dataset.modifier = "powerPoints"
            controls.dataset.pool = key
            input(controls, pool.value, { pool: key }, true).setAttribute(
               "aria-label",
               key + " Power Points",
            )
            controls.append(node("span", "", "/ " + pool.max))
            title.append(controls)
         }
         for (const item of items) {
            const row = this.itemShell(list, item, "chat-card power-row")
            this.itemImage(row, item)
            const details = node("div", "details")
            const name = this.itemName(details, item)
            const extras = node("div", "extras")
            const category = node("div")
            category.dataset.section = "category"
            category.className = "power-range"
            const templates = hudControlHidden(item, "Templates") ? [] : powerTemplates(item)
            if (!isTemplateRange(item.system.range) || !templates.length) {
               const distance = node("span", "power-distance")
               distance.append(
                  icon("fa-ruler"),
                  node("span", "", item.system.range || "—"),
               )
               distance.title = sbsI18n("swade-hud.UI.Range_5de74a81b1")
               category.append(distance)
            }
            templates.forEach((template, index) => {
               if (index) category.append(document.createTextNode(", "))
               link(
                  category,
                  "place-template",
                  "fa-ruler-combined",
                  template.label,
                  template.title,
                  { itemId: item.id, preset: template.preset },
               ).className = "template-option"
            })
            const actions = node("div", "actions")
            const presentation = powerCostPresentation(item, this.actor)
            const cost = node("span", "pp-cost", presentation.text)
            cost.title = presentation.title
            actions.append(cost)
            const cast = link(
               actions,
               "item-action",
               "fa-play",
               "",
               sbsI18n("swade-hud.UI.Castpower_eb8ed5b2f2"),
               { itemId: item.id, itemAction: "formula" },
            )
            cast.className = "cast"
            Object.assign(name.querySelector("a").dataset, cast.dataset)
            extras.append(category, actions)
            details.append(extras)
            row.append(details)
            this.actionVariants(list, item, { baseDamage: true })
         }
      }
      if (!powers.length)
         list.append(
            node("p", "empty", sbsI18n("swade-hud.UI.Nopowers_901a19c71a")),
         )
   }
   extrasSidebar(list) {
      list.classList.add("effects-columns")
      const favorites = new Set(this.effectFavorites)
      const actorColumn = node("section", "effect-column actor-effect-list")
      header(actorColumn, sbsI18n("swade-hud.UI.ActorEffects_3ca787fbee"))
      const effects = nonSystemEffects(this.actor)
      const starred = effects.filter((effect) =>
         favorites.has(this.effectFavoriteKey(effect)),
      )
      const remaining = effects.filter(
         (effect) => !favorites.has(this.effectFavoriteKey(effect)),
      )
      const temporary = (effect) =>
         Boolean(effect.flags?.[MODULE_ID]?.support) ||
         (effect.isTemporary ?? Number.isFinite(effect.duration?.value))
      for (const [label, entries] of [
         [sbsI18n("swade-hud.UI.Starred_07a2d579c3"), starred],
         [
            sbsI18n("swade-hud.UI.TemporaryEffects_fb4833a441"),
            remaining.filter(temporary),
         ],
         [
            sbsI18n("swade-hud.UI.PermanentEffects_2f38cd5b6d"),
            remaining.filter((effect) => !temporary(effect)),
         ],
      ]) {
         if (!entries.length) continue
         const group = node("div", "effect-group")
         group.append(node("h3", "effect-group-title", label))
         for (const effect of entries) {
            const active = effect.active !== false && !effect.disabled
            const duration = temporary(effect) ? effectDuration(effect) : null
            if (duration && Number.isFinite(effect.duration?.value))
               this.timedListEffects.set(effect, duration.label)
            const source =
               effect.parent?.documentName === "Item" ? effect.parent.name : ""
            const detail = [
               active ? "" : sbsI18n("swade-hud.UI.Disabled_75081b593d"),
               duration?.label ?? sbsI18n("swade-hud.UI.Permanent_455a95491f"),
               source,
            ]
               .filter(Boolean)
               .join(" · ")
            this.effectListRow(group, {
               name: effect.name,
               img: effect.img,
               active,
               detail,
               action: "effect-toggle",
               data: { effectUuid: effect.uuid },
               favoriteKey: this.effectFavoriteKey(effect),
               favorites,
            })
         }
         actorColumn.append(group)
      }
      if (!effects.length)
         actorColumn.append(
            node(
               "p",
               "empty",
               sbsI18n("swade-hud.UI.Noactoreffects_743c546daa"),
            ),
         )
      const systemColumn = node("section", "effect-column system-effect-list")
      header(systemColumn, sbsI18n("swade-hud.UI.SystemEffects_29098b9904"))
      const statuses = node("div", "status-list")
      const definitions = [...statusDefinitions()].sort(
         (a, b) =>
            Number(favorites.has("status:" + b.id)) -
               Number(favorites.has("status:" + a.id)) ||
            localize(a.name).localeCompare(localize(b.name)),
      )
      for (const definition of definitions) {
         this.effectListRow(statuses, {
            name: localize(definition.name),
            img: definition.img,
            active: hasStatus(this.actor, definition.id),
            action: "status",
            data: { status: definition.id },
            favoriteKey: "status:" + definition.id,
            favorites,
         })
      }
      systemColumn.append(statuses)
      list.append(actorColumn, systemColumn)
   }
   effectListRow(
      parent,
      { name, img, active, action, data, detail, favoriteKey, favorites },
   ) {
      const row = node("div", "row effect-row" + (active ? " selected" : ""))
      Object.assign(row.dataset, data)
      row.dataset.filterValue = name.toLocaleLowerCase()
      const control = link(
         row,
         action,
         "",
         "",
         name +
            " · Left-click: toggle" +
            (action === "status"
               ? sbsI18n("swade-hud.UI.ShiftLeftclickapplyfora_8836bb0e76")
               : "") +
            " · Right-click: Edit / Delete · Shift+Right-click: description",
         data,
      )
      control.className = "effect-toggle"
      control.setAttribute("aria-pressed", String(active))
      const image = node("img")
      image.src = img || "icons/svg/aura.svg"
      image.alt = ""
      const details = node("span", "effect-details")
      details.append(node("span", "effect-name", name))
      if (detail) details.append(node("span", "effect-detail", detail))
      control.append(image, details)
      const betterEffects = game.modules.get("swade-better-effects")?.api
      const effect = this.effectForRow(row)
      if (effect) {
         betterEffects?.decorateEffectIcon?.(image, effect)
         control.addEventListener("click", event => betterEffects?.onEffectIconClick?.(effect, event), true)
      }
      this.effectPanels.bindListTooltip(this.actor, row, () => this.sidebar)
      row.addEventListener(
         "contextmenu",
         (event) => {
            this.effectPanels.hideListTooltip()
            if (effect && betterEffects?.onEffectIconClick?.(effect, event)) {
               this.closeSidebarContextMenu()
               return
            }
            if (!event.shiftKey) return
            event.preventDefault()
            event.stopPropagation()
            this.closeSidebarContextMenu()
            this.showEffectDescription(row).catch((error) => this.report(error))
         },
         true,
      )
      const starred = favorites.has(favoriteKey)
      const star = link(
         row,
         "effect-favorite",
         "fa-star",
         "",
         (starred
            ? sbsI18n("swade-hud.UI.Unstar_053662946a")
            : sbsI18n("swade-hud.UI.Star_0bb8478a5e")) + name,
         { favoriteKey },
      )
      star.className = "effect-star" + (starred ? " starred" : "")
      star.setAttribute("aria-pressed", String(starred))
      if (!starred) star.firstChild.className = "fa-regular fa-star"
      parent.append(row)
      return row
   }
   bindEffectContextMenu(sidebar) {
      const ContextMenu = foundry.applications.ux.ContextMenu.implementation
      this.sidebarContextMenu = new ContextMenu(
         sidebar,
         ".effect-row",
         [
            {
               label: sbsI18n("swade-hud.UI.Edit_464c4ffd01"),
               icon: "fa-solid fa-pen-to-square",
               visible: () => this.owned,
               onClick: (_event, row) =>
                  this.onEffectContextAction(row, "edit").catch((error) =>
                     this.report(error),
                  ),
            },
            {
               label: sbsI18n("swade-hud.UI.Delete_e2d0a54968"),
               icon: "fa-solid fa-trash",
               visible: (row) => this.owned && Boolean(this.effectForRow(row)),
               onClick: (event, row) => {
                  const effects = game.modules.get("swade-better-effects")?.api
                  if (effects?.removeLinkedDocument?.(this.effectForRow(row), event)) return
                  return this.onEffectContextAction(row, "delete").catch(error => this.report(error))
               },
            },
         ],
         { jQuery: false, fixed: true, classes: ["swade-hud-effect-context"] },
      )
   }
   bindItemContextMenu(sidebar) {
      const ContextMenu = foundry.applications.ux.ContextMenu.implementation
      const itemForRow = (row) =>
         this.owned && this.sidebar === sidebar && sidebar.contains(row)
            ? this.actor.items.get(row.dataset.itemId)
            : undefined
      const visible = (row) => Boolean(itemForRow(row))
      const select = (action) => async (event, row) => {
         try {
            const item = itemForRow(row)
            if (item) await action(item, event)
         } catch (error) {
            this.report(error)
         }
      }
      this.sidebarContextMenu = new ContextMenu(
         sidebar,
         ITEM_CONTEXT_TARGET,
         [
            {
               label: sbsI18n("swade-hud.UI.Edit_464c4ffd01"),
               icon: "fa-solid fa-pen-to-square",
               visible,
               onClick: select((item) => item.sheet.render({ force: true })),
            },
            {
               label: sbsI18n("swade-hud.UI.Delete_e2d0a54968"),
               icon: "fa-solid fa-trash",
               visible,
               onClick: select((item, event) => {
                  const effects = game.modules.get("swade-better-effects")?.api
                  if (!effects?.removeLinkedDocument?.(item, event)) return item.deleteDialog()
               }),
            },
         ],
         { jQuery: false, fixed: true, classes: ["swade-hud-item-context"] },
      )
      this.equipmentContextMenu = new ContextMenu(
         sidebar,
         '[data-action="equip"]',
         EQUIPMENT_MODES.map(([state, mode, glyph]) => ({
            label: localize("SWADE.ItemEquipStatus." + mode, mode),
            icon: "fa-solid " + glyph,
            visible: (control) => {
               const item =
                  this.owned && this.actor.items.get(control.dataset.itemId)
               return Boolean(
                  item &&
                  (["weapon", "shield"].includes(item.type) || ![2, 4, 5].includes(state)),
               )
            },
            onClick: async (_event, control) => {
               try {
                  const item =
                     this.owned && this.actor.items.get(control.dataset.itemId)
                  if (item && this.sidebar === sidebar) {
                     const previousState = item.system.equipStatus
                     await item.setEquipState(state)
                     if (
                        ["weapon", "shield"].includes(item.type) &&
                        previousState !== state &&
                        item.system.equipStatus === state
                     ) {
                        const inventory = game.modules.get("swade-grid-inventory")?.api
                        void inventory?.playSound?.(item, "equip")
                     }
                     this.schedule()
                  }
               } catch (error) {
                  this.report(error)
               }
            },
         })),
         {
            eventName: "click",
            jQuery: false,
            fixed: true,
            classes: ["swade-hud-equipment-context"],
         },
      )
   }
   effectForRow(row) {
      return row.dataset.effectUuid
         ? actorEffects(this.actor).find(
              (effect) => effect.uuid === row.dataset.effectUuid,
           )
         : findStatusEffect(this.actor, row.dataset.status)
   }
   async onEffectContextAction(row, action) {
      if (!this.owned || !this.sidebar?.contains(row)) return
      const effect = this.effectForRow(row)
      if (action === "edit") {
         if (effect) return effect.sheet.render({ force: true })
         if (row.dataset.status)
            return openStatusEffect(this.actor, row.dataset.status)
      } else if (action === "delete" && effect) {
         if (await confirmEffectDeletion(effect)) this.schedule()
      }
   }
   closeSidebarContextMenu() {
      if (this.sidebarContextMenu?.element?.isConnected)
         this.sidebarContextMenu.close({ animate: false })
      if (this.equipmentContextMenu?.element?.isConnected)
         this.equipmentContextMenu.close({ animate: false })
   }

   bind(root) {
      root.addEventListener("click", (event) => {
         // Keep native hotbar listeners and actions intact.
         if (this.isNativeHotbarEvent(event)) return
         this.onClick(event).catch((error) => this.report(error))
      })
      root.addEventListener("change", (event) =>
         this.onChange(event).catch((error) => this.report(error)),
      )
      root.addEventListener("keydown", (event) => {
         if (this.isNativeHotbarEvent(event)) return
         if (event.key === "Enter" && event.target instanceof HTMLInputElement)
            event.target.blur()
         else if (
            (event.key === "Enter" || event.key === " ") &&
            event.target.matches("a,[data-action=shortcut]")
         ) {
            event.preventDefault()
            event.target.click()
         }
      })
      root.addEventListener("focusin", (event) => {
         if (!this.isNativeHotbarEvent(event) && event.target.type === "number")
            event.target.select()
      })
      root.addEventListener("contextmenu", (event) => this.onContext(event))
      root.addEventListener("dragstart", (event) => this.onDragStart(event))
      const acceptHudDrop = (event) => {
         if (this.isNativeHotbarEvent(event)) return
         const transfer = event.dataTransfer
         const target = this.owned && transfer?.types.includes("text/plain")
            ? this.shortcutDropDestination(event)
            : null
         if (target) {
            event.preventDefault()
            if (target.closest('[data-panel="shortcuts"]')) {
               if (this.element.classList.contains("drag-active")) transfer.dropEffect = "move"
               else if (transfer.effectAllowed === "copy") transfer.dropEffect = "copy"
            }
         }
         if (root === this.element)
            this.highlightShortcutDropTarget(target)
      }
      root.addEventListener("dragenter", acceptHudDrop)
      root.addEventListener("dragover", acceptHudDrop)
      root.addEventListener("dragleave", (event) => {
         const target = this.shortcutDropTarget
         const region = target?.closest('[data-panel="shortcuts"]')
         if ((target?.contains(event.target) || event.target === region) && !region?.contains(event.relatedTarget))
            this.highlightShortcutDropTarget(null)
      })
      root.addEventListener("drop", (event) =>
         this.onDrop(event).catch((error) => this.report(error)),
      )
      root.addEventListener("dragend", (event) => {
         if (!this.isNativeHotbarEvent(event))
            this.clearShortcutDrag()
      })
   }
   isNativeHotbarEvent(event) {
      // Foundry can replace hotbar parts during the click. The original event
      // path still identifies its source after the clicked node is detached.
      return (
         event
            .composedPath?.()
            .some((node) => node instanceof Element && node.id === "hotbar") ||
         Boolean(event.target.closest?.("#hotbar"))
      )
   }
   guardNativeHotbarDrop(event) {
      if (game.user?.isGM !== false || !event.dataTransfer?.types.includes(HUD_DRAG_TYPE)
         || !this.isNativeHotbarEvent(event)) return

      // Allow the browser to deliver the drop event so we can show the warning.
      event.preventDefault()
      if (event.type !== "drop") return
      event.stopImmediatePropagation()
      this.clearShortcutDrag()
      ui.notifications.warn(sbsI18n("swade-hud.UI.UseHudHotbar"))
   }
   changeShortcutPage(delta) {
      if (delta !== -1 && delta !== 1) return
      if (this.description?.shortcutItemUuid) this.closeDescription()
      this.page = Math.min(
         2,
         Math.max(0, (Number.isInteger(this.page) ? this.page : 0) + delta),
      )
      return this.render()
   }
   async onClick(event) {
      if (this.isNativeHotbarEvent(event)) return
      const target = event.target.closest("[data-action]")
      if (!target || target.classList.contains("disabled")) return
      event.preventDefault()
      event.stopPropagation()
      const data = target.dataset
      const action = data.action
      if (action === "open-character-hud") return this.openCharacter(data.actorId, event.detail === 0)
      if (action === "show-character-picker") return this.showCharacterPicker(event.detail === 0)
      if (action === "previous-character-page" || action === "next-character-page")
         return this.renderCharacterPicker(action === "next-character-page" ? 1 : -1)
      if (!this.actor) return
      const item = this.actor.items.get(
         data.itemId ?? target.closest("[data-item-id]")?.dataset.itemId,
      )
      if (action === "sidebar") {
         if (data.sidebar === this.activeSidebar) this.closeSidebar()
         else {
            this.closeSidebar()
            this.activeSidebar = data.sidebar
            target.classList.add("active")
            this.renderSidebar()
         }
         return
      }
      if (action === "open-actor")
         return this.actor.sheet.render({ force: true })
      if (action === "advance") {
         const sheet = this.actor.sheet
         await sheet.render({ force: true })
         sheet.changeTab("about", "primary")
         sheet.changeTab("advances", "about")
         return
      }
      if (action === "shortcut-page") {
         return this.changeShortcutPage(Number(data.delta))
      }
      if (action === "toggle-effects") {
         this.showEffects = !this.showEffects
         return this.render()
      }
      if (action === "toggle-avatar")
         return this.toggleAppearance("tokenAvatar")
      if (action === "toggle-clean")
         return this.toggleAppearance("cleanPortrait")
      if (action.startsWith("hotbar-")) {
         document
            .querySelector(
               "#hotbar [data-action=" +
                  {
                     "hotbar-lock": "lock",
                     "hotbar-mute": "mute",
                     "hotbar-clear": "clear",
                  }[action] +
                  "]",
            )
            ?.click()
         return this.schedule()
      }
      if (event.shiftKey && "itemChatGesture" in data && item)
         return item.show()
      if (action === "item-description") {
         const actor = this.actor
         const document =
            item?.type === "skill" ? await coreSkillDocument(item) : item
         if (this.actor === actor) return this.showDescription(document)
         return
      }
      if (action === "close-description") return this.closeDescription()
      if (action === "edit-item") return item?.sheet.render({ force: true })
      if (action === "effect-sheet")
         return this.actor.effects
            .get(data.effectId)
            ?.sheet.render({ force: true })
      if (!this.owned) return
      switch (action) {
         case "cover":
            return showCoverDialog(this.actor)
         case "manage-ammo":
            return item && game.modules.get("swade-better-combat")?.api?.openReload(item)
         case "manage-attachments":
            return item && game.modules.get("swade-better-combat")?.api?.openAttachments?.(item)
         case "manage-charges":
            return item && game.modules.get("swade-better-combat")?.api?.openChargeManager(item)
         case "gear-controls": {
            const allods = game.modules.get("swade-allods")?.api
            if (allods?.hasGearControls?.(item)) return allods.openGearControls(item).catch(error => this.report(error))
            break
         }
         case "power-timers":
            return game.modules
               .get("swade-better-powers")
               ?.api?.openPowerTimers?.(this.actor)
         case "item-chat":
            return item?.show()
         case "generate-actions":
            await generateBasicActions(this.actor)
            return this.schedule()
         case "action-favorite": {
            if (!item) return
            return this.updateProfileField("actionFavorites", favorites => toggleFavorite(favorites, item.id))
         }
         case "skill-common":
            return item && rollCommonSkillAction(this.actor, item, data.kind)
         case "toggle-skill-actions":
            return item && this.toggleSkillActions(target, item.id)
         case "choose-action":
            return item && this.chooseItemAction(item, event)
         case "extra":
            return runExtra(this.actor, this.token?.document, data.extra)
         case "item-action": {
            if (!item) return
            if (data.itemAction === "charges") return game.modules.get("swade-better-combat")?.api?.openChargeManager(item)
            if ("chooseRof" in data) {
               if (this.description?.shortcutItemUuid === item.uuid &&
                  this.description.shortcutPlacement === "below" && this.description.element?.isConnected)
                  return this.closeDescription()
               return this.showDescription(item, {
                  actions: true, attackOnly: true, placement: "below",
                  anchor: () => this.sidebar?.querySelector('.variant[data-choose-rof][data-item-id="' + CSS.escape(item.id) + '"]'),
               })
            }
            return useItem(this.actor, item, data.itemAction, event, {castCard: true})
         }
         case "inventory-action": {
            if (!item) return
            const actions = itemShortcutActions(this.actor, item, {includeResistance: true})
            if (actions.length === 1) return useItem(this.actor, item, actions[0].key, event, {castCard: true})
            if (!actions.length) return
            if (this.description?.shortcutItemUuid === item.uuid && this.description.element?.isConnected) {
               this.closeDescription()
               return
            }
            return this.showDescription(item, {
               actions: true, configuredOnly: true,
               anchor: () => this.sidebar?.querySelector('.item-controls [data-action="inventory-action"][data-item-id="' + CSS.escape(item.id) + '"]'),
            })
         }
         case "attribute":
            return rollAttribute(this.actor, data.attribute)
         case "skill":
            if (canRollSkills(this.actor) && item)
               return rollSkill(this.actor, item.id)
            break
         case "unskilled":
            if (canRollSkills(this.actor)) return rollSkill(this.actor, null)
            break
         case "running":
            return rollRunning(this.actor)
         case "place-template":
            return placePowerTemplate(data.preset, item)
         case "resource-adjust":
            if (data.key === "wounds" && event.shiftKey)
               return this.actor.toggleActiveEffect("shaken")
            return this.adjustCounter(data.key, data.pool, 1)
         case "disposition":
            return showDispositionDialog(this.token?.document, target)
         case "status":
            return event.shiftKey && target.closest(".system-effect-list")
               ? showTimedStatusDialog(
                    this.actor,
                    data.status,
                    this.token?.document,
                 )
               : toggleHudStatus(this.actor, this.token?.document, data.status)
         case "effect-toggle": {
            const effect = actorEffects(this.actor).find(
               (effect) => effect.uuid === data.effectUuid,
            )
            if (effect && !effect.isSuppressed) {
               await effect.update({ disabled: !effect.disabled })
               this.schedule()
            }
            break
         }
         case "effect-favorite": {
            if (game.user.isGM) {
               await game.user.setFlag(MODULE_ID, "gmEffectFavorites", toggleFavorite(this.effectFavorites, data.favoriteKey))
               this.schedule()
               return
            }
            return this.updateProfileField("effectFavorites", favorites => toggleFavorite(favorites, data.favoriteKey))
         }
         case "adjust":
            if (data.key === "powerPoints") {
               const pool = this.actor.system.powerPoints?.[data.pool]
               if (pool)
                  return updatePool(
                     this.actor,
                     data.pool,
                     pool.value + Number(data.delta),
                  )
            } else
               return adjustResource(this.actor, data.key, Number(data.delta))
            break
         case "equip":
            return // The equipment context menu handles this click.
         case "consume":
            return item?.consume()
         case "delete-item":
            if (game.modules.get("swade-better-effects")?.api?.removeLinkedDocument?.(item, event)) return
            return item?.deleteDialog()
         case "reaction":
            await toggleReactionEffect(this.actor)
            return this.schedule()
         case "prototype-token": {
            const actor = this.actor.token?.baseActor ?? this.actor
            if (actor?.isOwner && actor.prototypeToken) {
               return new CONFIG.Token.prototypeSheetClass({
                  prototype: actor.prototypeToken,
               }).render({ force: true })
            }
            break
         }
         case "scale":
            return event.shiftKey ? this.editScale() : this.changeScale(1)
         case "shortcut":
            return this.useShortcut(Number(data.slot), event)
         case "recover-shaken":
            return recoverShaken(this.actor)
         case "soak":
            return rollAttribute(this.actor, "vigor", {
               additionalMods: [
                  {
                     label: sbsI18n("swade-hud.UI.Soakbonus_b8f7a18e3a"),
                     value: this.actor.system.attributes.vigor.soakBonus ?? 0,
                  },
               ],
            })
         case "macro":
            return fromUuidSync(data.macroUuid)?.execute({
               actor: this.actor,
               token: this.token,
            }, {promptApproval: true})
         case "edit-macro":
            return fromUuidSync(data.macroUuid)?.sheet.render({ force: true })
         case "remove-macro":
            return this.updateProfileField("macros", macros => (macros ?? []).filter(uuid => uuid !== data.macroUuid))
      }
   }
   async onChange(event) {
      if (this.isNativeHotbarEvent(event)) return
      const field = event.target
      if (
         !(field instanceof HTMLInputElement) ||
         !this.owned ||
         field.type !== "number"
      )
         return
      const value = Math.max(0, field.valueAsNumber)
      if (!Number.isFinite(value)) return
      if (field.dataset.path)
         await this.actor.update({ [field.dataset.path]: value })
      if (field.dataset.itemProperty)
         await this.actor.items
            .get(field.dataset.itemId)
            ?.update({ [field.dataset.itemProperty]: value })
      if (field.dataset.pool)
         await updatePool(this.actor, field.dataset.pool, value)
      this.schedule()
   }
   onContext(event) {
      if (this.isNativeHotbarEvent(event)) return
      if (event.target.closest('[data-action="shortcut-page"]')) {
         event.preventDefault()
         event.stopPropagation()
         return this.changeShortcutPage(-1)
      }
      if (!this.owned) return
      if (game.user.isGM && this.actor.img && event.target.closest('[data-panel="portrait"] .avatar')) {
         event.preventDefault()
         event.stopPropagation()
         const actor = this.actor
         return new foundry.applications.apps.ImagePopout({
            src: actor.img,
            uuid: actor.uuid,
            window: { title: actor.name },
            shareable: actor.isOwner,
         }).render({ force: true }).catch(error => this.report(error))
      }
      if (event.target.closest('[data-action="extra"][data-extra="hold"]')) {
         event.preventDefault()
         event.stopPropagation()
         return runExtra(this.actor, this.token?.document, "hold", {
            after: true,
         }).catch((error) => this.report(error))
      }
      if (event.target.closest(".effect-row")) return // Handled by the native context menu.
      const itemRow = event.target.closest(ITEM_CONTEXT_TARGET)
      if (itemRow && this.sidebar?.contains(itemRow)) {
         const skillModifier =
            itemRow.dataset.modifier === "skill" &&
            (event.shiftKey || event.target.closest(".attribute-name"))
         if (!skillModifier) return // Let the native item menu handle the row.
         event.stopImmediatePropagation()
         this.closeSidebarContextMenu()
      }
      if (event.target.closest('[data-action="scale"]')) {
         event.preventDefault()
         const result = event.shiftKey
            ? showSizeReference()
            : this.changeScale(-1)
         Promise.resolve(result).catch((error) => this.report(error))
         return
      }
      const resource = event.target.closest('[data-action="resource-adjust"]')
      if (resource?.dataset.key === "wounds" && event.shiftKey) {
         event.preventDefault()
         Promise.resolve(recoverShaken(this.actor)).catch((error) =>
            this.report(error),
         )
         return
      }
      if (resource && !event.shiftKey) {
         event.preventDefault()
         this.adjustCounter(
            resource.dataset.key,
            resource.dataset.pool,
            -1,
         ).catch((error) => this.report(error))
         return
      }
      const slot = event.target.closest(".shortcut")
      if (slot) {
         event.preventDefault()
         const index = Number(slot.dataset.slot)
         const shortcut = this.shortcuts()[index]
         if (event.shiftKey) {
            this.setShortcut(index, null).catch((error) => this.report(error))
            return
         }
         if (shortcut?.type === "attribute")
            return this.openModifier({ kind: "attribute", key: shortcut.key })
         const info = this.resolveShortcut(shortcut)
         if (info?.doc?.type === "skill")
            return this.openModifier({ kind: "skill", itemId: info.doc.id })
         if (info?.doc?.documentName === "Item") this.showDescription(info.doc)
         return
      }
      const target = event.target.closest(
         "[data-modifier],[data-action=attribute],[data-action=skill],[data-action=running]",
      )
      if (!target) return
      event.preventDefault()
      const data = target.dataset
      this.openModifier({
         kind:
            data.modifier ?? (data.action === "running" ? "pace" : data.action),
         key: data.attribute,
         itemId:
            data.itemId ?? target.closest("[data-item-id]")?.dataset.itemId,
         pool: data.pool ?? target.closest("[data-pool]")?.dataset.pool,
      })
   }
   openModifier(spec) {
      return showModifierDialog(this.actor, this.token?.document, spec).catch(
         (error) => this.report(error),
      )
   }
   async adjustCounter(key, poolName, delta) {
      if (!this.owned) return
      if (key === "powerPoints") {
         const pool = this.actor.system.powerPoints?.[poolName]
         if (pool) return updatePool(this.actor, poolName, pool.value + delta)
      } else return adjustResource(this.actor, key, delta)
   }
   async useShortcut(index, event) {
      this.hideTooltip()
      const shortcut = this.shortcuts()[index]
      if (!shortcut) return
      if (shortcut.type === "attribute")
         return rollAttribute(this.actor, shortcut.key)
      const doc = fromUuidSync(shortcut.uuid)
      if (doc?.documentName === "Macro")
         return doc.execute({ actor: this.actor, token: this.token }, {promptApproval: true})
      if (!doc || doc.parent?.uuid !== this.actor.uuid) return
      if (!["weapon", "power", "skill"].includes(doc.type) && hudControlHidden(doc))
         return this.showDescription(doc)
      const usable = doc.type === "consumable"
      if (
         usable &&
         !game.modules.get("swade-better-usables")?.api?.getShortcutControls
      )
         return doc.consume()
      const skill = doc.type === "skill"
      const charged = game.modules.get("swade-better-combat")?.api?.canManageCharge?.(doc)
      const actions =
         skill || usable ? [] : itemShortcutActions(this.actor, doc)
      if (
         !skill &&
         !usable &&
         !charged &&
         !actionKind(doc) &&
         hasSwadeToolsItemDialog(doc) &&
         (["weapon", "power"].includes(doc.type) || actions.length)
      ) {
         this.closeDescription()
         if (
            doc.type === "weapon" &&
            attackOptions(this.actor).some((option) =>
               attackOptionState(this.actor, option.id),
            )
         ) {
            return useItem(this.actor, doc, "formula", event)
         }
         return openSwadeToolsItemDialog(this.actor, doc, {
            castCard: doc.type === "power",
         })
      }
      if (
         usable ||
         skill ||
         charged ||
         isAttackWeapon(doc) ||
         doc.type === "power" ||
         actions.length > 1
      ) {
         if (
            this.description?.shortcutItemUuid === doc.uuid &&
            this.description.element?.isConnected
         ) {
            this.closeDescription()
            return
         }
         return this.showDescription(doc, {
            actions: true,
            anchor: () =>
               this.element?.querySelector('[data-slot="' + index + '"]'),
         })
      }
      if (actions.length === 1)
         return useItem(this.actor, doc, actions[0].key, event)
      return doc.show()
   }
   runExtra(
      key,
      actor = this.actor,
      token = actor === this.actor ? this.token?.document : actor?.token,
   ) {
      return runExtra(actor, token, key)
   }
   changeScale(delta) {
      const actor = this.actor,
         token = this.token?.document
      return this.queueScaleUpdate(() => adjustScale(actor, token, delta))
   }
   async editScale() {
      const actor = this.actor,
         token = this.token?.document
      await this.scaleUpdate?.catch(() => {})
      return showSizeDialog(actor, (size, timing) =>
         this.queueScaleUpdate(() =>
            applySizeChange(actor, token, size, timing),
         ),
      )
   }
   queueScaleUpdate(update) {
      this.scaleUpdate = (this.scaleUpdate ?? Promise.resolve())
         .catch(() => {})
         .then(async () => {
            await update()
            this.schedule()
         })
      return this.scaleUpdate
   }
   async saveProfile(profile) {
      const { expandedSkills, ...data } = profile
      await game.user.update({
         [`flags.${MODULE_ID}.profiles.${this.profileKey}`]: data,
      })
      this.schedule()
   }
   updateProfileField(field, update, profileKey = this.profileKey) {
      const write = this.profileWrite.catch(() => {}).then(async () => {
         if (!profileKey) return
         const value = update(this.profiles[profileKey]?.[field])
         await game.user.update({ [`flags.${MODULE_ID}.profiles.${profileKey}.${field}`]: value })
         this.schedule()
      })
      this.profileWrite = write
      return write
   }
   async toggleAppearance(key) {
      await game.user.setFlag(MODULE_ID, "appearance", {
         ...this.appearance,
         [key]: !this.appearance[key],
      })
      this.schedule()
   }
   savePage(page) {
      return this.updateShortcutPage(() => page)
   }
   updateShortcutPage(update, pageIndex = this.page, profileKey = this.profileKey) {
      if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex > 2) return
      return this.updateProfileField("pages", value => {
         const pages = Array.from({ length: Math.max(value?.length ?? 0, pageIndex + 1) }, (_, index) => value?.[index] ?? null)
         pages[pageIndex] = update([...(pages[pageIndex] ?? Array(18).fill(null))])
         return pages
      }, profileKey)
   }
   setShortcut(index, shortcut, pageIndex, profileKey) {
      if (!validShortcutSlot(index)) return
      return this.updateShortcutPage(page => {
         page[index] = shortcut
         return page
      }, pageIndex, profileKey)
   }
   highlightShortcutDropTarget(target) {
      if (target === this.shortcutDropTarget) return
      this.shortcutDropTarget?.classList.remove("drop-target")
      target?.classList.add("drop-target")
      this.shortcutDropTarget = target
   }
   shortcutDropDestination(event) {
      const target = event.target.closest("[data-slot],[data-panel=shortcut-bin],.no-macro")
      if (target) return target
      const grid = event.target.closest('[data-panel="shortcuts"]')
      if (!grid) return null

      // The grid flows down two rows before advancing to the next column.
      // Split each gutter at its midpoint so the highlight and drop agree.
      const bounds = grid.getBoundingClientRect()
      const slot = grid.firstElementChild.getBoundingClientRect()
      const columns = (grid.childElementCount - 1) / 2
      const columnPitch = (bounds.width - slot.width) / (columns - 1)
      const column = Math.round((event.clientX - slot.left - slot.width / 2) / columnPitch)
      const row = Number(event.clientY >= bounds.top + bounds.height / 2)
      return grid.children[column * 2 + row] ?? null
   }
   clearShortcutDrag() {
      this.highlightShortcutDropTarget(null)
      this.element?.classList.remove("drag-active")
   }
   onDragStart(event) {
      if (this.isNativeHotbarEvent(event)) return
      const source = event.target.closest("[draggable=true]")
      if (!source || !this.owned) return
      let data
      if (source.dataset.slot !== undefined)
         data = {
            ...this.shortcuts()[Number(source.dataset.slot)],
            swadeHudSlot: Number(source.dataset.slot),
            swadeHudPage: this.page,
            swadeHudProfile: this.profileKey,
         }
      else if (source.dataset.dragType === "attribute")
         data = { type: "attribute", key: source.dataset.attribute }
      else {
         const item = this.actor.items.get(source.dataset.itemId)
         if (item) data = { type: "Item", uuid: item.uuid }
      }
      if (!data) return
      const fromShortcut = validShortcutSlot(data.swadeHudSlot)
      event.dataTransfer.setData("text/plain", JSON.stringify(data))
      event.dataTransfer.setData(HUD_DRAG_TYPE, "1")
      event.dataTransfer.effectAllowed = fromShortcut ? "copyMove" : "copy"
      // Give the browser a small image instead of rasterizing an entire item row.
      const info = this.resolveShortcut(data)
      const image = node("div", "swade-hud-drag-image")
      if (info?.img)
         image.style.backgroundImage = "url(" + JSON.stringify(info.img) + ")"
      else image.append(icon(info?.icon ?? "fa-dice"))
      document.body.append(image)
      event.dataTransfer.setDragImage(image, 24, 24)
      requestAnimationFrame(() => image.remove())
      if (fromShortcut)
         this.element?.classList.add("drag-active")
      this.hideTooltip()
   }
   async onDrop(event) {
      if (this.isNativeHotbarEvent(event)) return
      this.clearShortcutDrag()
      const target = this.shortcutDropDestination(event)
      if (!target || !this.owned) return
      event.preventDefault()
      event.stopPropagation()
      let data
      try {
         data = JSON.parse(event.dataTransfer.getData("text/plain"))
      } catch {
         return
      }
      if (!data || typeof data !== "object") return
      const actor = this.actor, profileKey = this.profileKey, pageIndex = this.page
      const fromSlot = validShortcutSlot(data.swadeHudSlot) && data.swadeHudProfile === profileKey
      if (
         target.dataset.panel === "shortcut-bin" &&
         fromSlot
      ) {
         return this.setShortcut(data.swadeHudSlot, null, data.swadeHudPage, profileKey)
      }
      const doc = data.uuid ? await fromUuid(data.uuid) : null
      if (!actor.isOwner) return
      if (target.classList.contains("no-macro")) {
         if (doc?.documentName === "Macro")
            return this.updateProfileField("macros", macros => [...new Set([...(macros ?? []), doc.uuid])], profileKey)
         return
      }
      if (target.dataset.slot === undefined) return
      const shortcut =
         data.type === "attribute" &&
         ATTRIBUTES.some(([key]) => key === data.key)
            ? { type: "attribute", key: data.key }
            : doc?.documentName === "Macro"
              ? { type: "Macro", uuid: doc.uuid }
              : doc?.documentName === "Item" &&
                  doc.parent?.uuid === actor.uuid
                ? { type: "Item", uuid: doc.uuid }
                : null
      if (!shortcut) return
      const index = Number(target.dataset.slot)
      if (!validShortcutSlot(index)) return
      return this.updateShortcutPage(page => {
         if (fromSlot && data.swadeHudPage === pageIndex) page[data.swadeHudSlot] = page[index] ?? null
         page[index] = shortcut
         return page
      }, pageIndex, profileKey)
   }
   onKey(event) {
      const application = event.target.closest(".application,dialog")
      if (application && application !== this.sidebar) return
      if (event.key === "Escape") {
         this.closeDescription()
         this.closeSidebar()
         return
      }
      if (
         !this.sidebar ||
         event.ctrlKey ||
         event.metaKey ||
         event.altKey ||
         event.key.length !== 1
      )
         return
      if (event.target.closest("input,textarea,[contenteditable=true]")) return
      const filter = this.sidebar.querySelector('[data-panel="filter"]')
      filter.classList.add("visible")
      const field = filter.querySelector("input")
      field.focus()
   }
   async showDescription(item, options = {}) {
      if (!item) return
      return this.openDescription(() =>
         createItemPopup(this.actor, item, options),
      )
   }
   async showEffectDescription(row) {
      if (!this.owned || !this.sidebar?.contains(row)) return
      const actor = this.actor
      const effect = row.dataset.effectUuid
         ? this.effectForRow(row)
         : await statusEffectDocument(actor, row.dataset.status)
      if (!effect || actor !== this.actor) return
      this.effectPanels.hideTooltip()
      return this.openDescription(() =>
         this.effectPanels.createDescription(actor, effect, row.dataset.status),
      )
   }
   async openDescription(createPopup) {
      this.closeDescription()
      const popup = createPopup()
      this.description = popup
      await popup.render({ force: true })
      if (this.description !== popup) {
         popup.close({ animate: false })
         return
      }
      if (popup.shortcutItemUuid) raiseHudPanel(popup.element)
      popup.positionAtShortcut?.()
   }
   closeDescription() {
      this.description?.close({ animate: false })
      this.description = null
   }
   showTooltip(slot, info) {
      this.hideTooltip()
      const tooltip = node("div", "swade-hud-element")
      tooltip.id = "swade-hud-shortcut-tooltip"
      const content = node("div", "content")
      const heading = node("div", "header")
      const image = node("div", "image")
      image.style.backgroundImage = "url(" + JSON.stringify(info.img) + ")"
      const title = node("div", "title", info.name)
      styleTier(info.doc, { icon: image, name: title })
      heading.append(
         image,
         title,
         node(
            "div",
            "subtitle",
            info.doc
               ? localize(
                    "TYPES.Item." + info.doc.type,
                    info.doc.type || "Macro",
                 )
               : sbsI18n("swade-hud.UI.Attribute_1d289028b7"),
         ),
      )
      content.append(heading)
      if (info.count !== null && info.count !== undefined)
         content.append(node("div", "details left", "Available: " + info.count))
      if (info.cost !== null && info.cost !== undefined)
         content.append(node("div", "details right", info.cost + " PP"))
      tooltip.append(content)
      document.body.append(tooltip)
      const rect = slot.getBoundingClientRect()
      tooltip.style.left =
         Math.max(0, Math.min(rect.left, innerWidth - tooltip.offsetWidth)) +
         "px"
      tooltip.style.top =
         Math.max(0, rect.top - tooltip.offsetHeight - 10) + "px"
      this.tooltip = tooltip
   }
   hideTooltip() {
      this.tooltip?.remove()
      this.tooltip = null
   }
   report(error) {
      console.error("SWADE HUD", error)
      ui.notifications.error("SWADE HUD: " + error.message)
   }
}
