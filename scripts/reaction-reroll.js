export async function rerollNativeTrait(message, mode, actor) {
  let roll = message?.rolls?.[0];
  if (typeof roll?.reroll !== "function") return;
  if (mode === "benny" && typeof roll.applyReroll === "function") {
    roll = Roll.fromData(roll.toJSON());
    roll.applyReroll(actor);
  }
  const previous = roll.rerollMode;
  roll.rerollMode = mode;
  let next;
  try { next = await roll.reroll(); }
  finally { roll.rerollMode = previous; }
  const created = await next.toMessage({
    speaker: message.speaker, flavor: message.flavor, flags: message.flags, whisper: message.whisper, blind: message.blind
  }, {messageMode: message.getFlag("swade", "messageMode") ?? message.getFlag("swade", "rollMode") ?? game.settings.get("core", "messageMode")});
  next.setMessageId(created?.id);
  return next;
}
