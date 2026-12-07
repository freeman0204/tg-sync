"use strict";
// Формат chat.md на двух языках. Язык файла выбирается при сборке (язык интерфейса)
// и дальше не меняется: новые сообщения дописываются на языке заголовка файла.
const { tl } = require("../ui/i18n");

const HEAD = { ru: "# Переписка: ", en: "# Chat: " };

// язык уже существующего chat.md по заголовку
function mdLang(head) {
  if (String(head).startsWith(HEAD.en)) return "en";
  if (String(head).startsWith(HEAD.ru)) return "ru";
  return null;
}
const isChatHead = (head, name) => Object.values(HEAD).some((h) => String(head).startsWith(`${h}${name}\n`));

// «Сообщения с 24.10.2026 00:00.» / «Messages since 24.10.2026 00:00.»
function mdFromDate(head) {
  const m = /(?:Сообщения с|Messages since) (\d\d)\.(\d\d)\.(\d{4}) (\d\d):(\d\d)\./.exec(head);
  return m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) : null;
}
const sinceLine = (L, dmy) => tl(L, "Сообщения с {from}.", { from: dmy });

function header(L, name, dmy, hideSecrets) {
  const note = hideSecrets ? " " + tl(L, "Пароли, ключи и номера карт заменены пометкой [🔒 скрыто: …] — если нужен доступ, попроси владельца переписки.") : "";
  return `${HEAD[L]}${name}\n\n${tl(L, "Сообщения с {from}. Новые дописываются в конец, `#N` — номер сообщения в Telegram.", { from: dmy })}${note}\n\n`;
}

const KIND = { video_note: "Кружок", video: "Видео", voice: "Голосовое", audio: "Аудио", photo: "Фото", file: "Файл" };
const kindLabel = (L, kind) => tl(L, KIND[kind] || "Файл");

// строки-разметка, которые не являются текстом сообщения (для перепроверки на пароли)
const SPECIAL = /^(### #|📎 |🖼 |🗣|↪ (?:ответ на|reply to) #|_\((?:пересланное|forwarded)\)_|_\((?:изменено|edited) |# (?:Переписка|Chat): |(?:Сообщения с|Messages since) )/;
const ME = new Set(["Я", "Me"]);

module.exports = { mdLang, isChatHead, mdFromDate, sinceLine, header, kindLabel, SPECIAL, ME };
