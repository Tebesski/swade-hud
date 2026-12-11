import {t} from "./i18n.mjs";
import {actionTarget} from "./basic-actions.js";
import {traitActionReceiver} from "./support.js";
import {MODULE_ID, rollSkill} from "./swade.js";

const text = (key, data) => t(`swade-hud.CoreRules.${key}`, data);
const skillId = (actor, key) => actor.items.find(item =>
  item.type === "skill" && (item.system.swid === key || item.name.toLowerCase() === key))?.id;
const query = `${MODULE_ID}.treatBruises`;
const setting = () => game.modules.get("swade-better-setting")?.api;

export function registerBruiseTreatment() {
  CONFIG.queries[query] = async ({messageUuid}, {user}) => {
    const message = await foundry.utils.fromUuid(messageUuid);
    const request = message?.getFlag(MODULE_ID, "bruiseTreatment");
    if (!request || message.author?.id !== user.id || message.isContentVisible === false) return false;
    const healer = ChatMessage.getSpeakerActor(message.speaker);
    const roll = message.rolls?.[0];
    if (!healer?.testUserPermission(user, "OWNER") || roll?.rollType !== "trait") return false;
    const token = await foundry.utils.fromUuid(request.tokenUuid);
    if (token?.documentName !== "Token" || !token.actor?.isOwner || (token.hidden && !token.testUserPermission(user, "OWNER"))) return false;
    return setting()?.treatBruises(token.actor, healer.uuid, roll.isCritfail ? 0 : roll.successes, {retry: request.retry && user.isGM});
  };
}

export async function bumpsAndBruises(actor) {
  const api = setting();
  if (!api?.recordBruise) return;
  const title = text("BumpsAndBruises");
  const target = actionTarget();
  const patient = target?.actor ?? actor;
  const current = api.trackedBruises(actor);
  const treatment = api.trackedBruises(patient);
  const retry = treatment.healers.includes(actor.uuid);
  const choices = [
    {action: "check", label: text("CheckTerrain"), default: true},
    {action: "record", label: text("RecordBruise")},
    {action: "track", label: text("TrackExistingBruise"), disabled: current.levels >= actor.system.fatigue.value},
    {action: "treat", label: retry && game.user.isGM ? text("RetryBruiseTreatment") : text("TreatBruises"),
      disabled: !traitActionReceiver(patient) || !treatment.levels || retry && !game.user.isGM}
  ];
  const escape = foundry.utils.escapeHTML;
  const choice = await foundry.applications.api.DialogV2.wait({
    window: {title}, rejectClose: false, buttons: choices,
    content: `<p>${escape(text("TrackedBruises", {name: patient.name, count: treatment.levels}))}</p>`
  });
  if (choice === "record" || choice === "track") return api.recordBruise(actor, {existing: choice === "track"});
  if (choice === "check") {
    const roll = await rollSkill(actor, skillId(actor, "athletics"), {title, flavour: title, effectFlags: ["bumps-and-bruises"]});
    if (roll && (roll.isCritfail || roll.successes < 1)) await api.recordBruise(actor);
  }
  if (choice === "treat" && treatment.levels && (!retry || game.user.isGM)) {
    const label = text("TreatBruises");
    const roll = await rollSkill(actor, skillId(actor, "healing"), {title: label, flavour: label, effectFlags: ["bumps-and-bruises"]});
    if (!roll) return;
    if (patient.isOwner) return api.treatBruises(patient, actor.uuid, roll.isCritfail ? 0 : roll.successes, {retry});
    const message = game.messages.get(roll.messageId);
    const receiver = message && traitActionReceiver(patient, message);
    if (!receiver) return ui.notifications.warn(text("ShareBruiseTreatment"));
    await message.setFlag(MODULE_ID, "bruiseTreatment", {tokenUuid: target.uuid, retry});
    return receiver.query(query, {messageUuid: message.uuid});
  }
}
